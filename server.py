#!/usr/bin/env python3
import json
import logging
import math
import mimetypes
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from market_store import Manifold, MarketStore
from history import History
from review import ReviewBoard

ROOT = Path(__file__).resolve().parent

MAX_QUESTION_LENGTH = 120
MAX_ANSWER_LENGTH = 240
MAX_DESCRIPTION_LENGTH = 16000
MAX_ANSWERS = 100
MAX_GROUPS_PER_MARKET = 5
BINARY_CREATION_COST_MANA = 100
MULTI_ANSWER_COST_MANA = 25
MULTI_MIN_COST_MANA = 100
VALID_ADD_ANSWERS_MODES = ('DISABLED', 'ONLY_CREATOR', 'ANYONE')


def load_settings() -> dict:
    path = ROOT / 'settings.json'
    if not path.exists():
        raise SystemExit('Create settings.json from settings.example.json before starting.')
    settings = json.loads(path.read_text())
    if not 1024 <= settings['port'] <= 65535 or settings['refresh_seconds'] < 30 or settings['request_interval_seconds'] < 0.15:
        raise SystemExit('Invalid settings: port must be 1024–65535, refresh >= 30s, request interval >= 0.15s.')
    return settings


def parse_group_ids(raw) -> list[str]:
    if raw is None or raw == '':
        return []
    if isinstance(raw, str):
        items = [part.strip() for part in raw.split(',') if part.strip()]
    elif isinstance(raw, list):
        items = [str(part).strip() for part in raw if str(part).strip()]
    else:
        raise ValueError('groupIds must be a list of topic IDs or comma-separated string.')
    if len(items) > MAX_GROUPS_PER_MARKET:
        raise ValueError(f'At most {MAX_GROUPS_PER_MARKET} topic groupIds are allowed (got {len(items)}).')
    if len(items) != len(set(items)):
        raise ValueError('Duplicate topic groupIds are not allowed.')
    return items


def build_create_market_payload(data: dict, now_ms: float | None = None) -> tuple[dict, int]:
    now = time.time() * 1000 if now_ms is None else now_ms
    question = str(data.get('question', '')).strip()
    description = str(data.get('description', '')).strip()
    if not question:
        raise ValueError('A question is required.')
    if len(question) > MAX_QUESTION_LENGTH:
        raise ValueError(f'Question exceeds Manifold limit of {MAX_QUESTION_LENGTH} characters ({len(question)}).')
    if not description:
        raise ValueError('Resolution criteria are required.')
    if len(description) > MAX_DESCRIPTION_LENGTH:
        raise ValueError(f'Description exceeds Manifold limit of {MAX_DESCRIPTION_LENGTH} characters ({len(description)}).')
    try:
        close_time = int(data['closeTime'])
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError('A valid future closeTime (milliseconds since epoch) is required.') from error
    if close_time <= now:
        raise ValueError('closeTime must be in the future.')

    group_ids = parse_group_ids(data.get('groupIds'))
    outcome_type = str(data.get('outcomeType', 'BINARY')).strip()
    if outcome_type == 'BINARY':
        raw_prob = data.get('initialProb')
        if raw_prob in (None, '') or isinstance(raw_prob, bool):
            raise ValueError('Initial YES probability of 1–99 is required for binary markets.')
        try:
            probability = int(raw_prob)
        except (TypeError, ValueError) as error:
            raise ValueError('Initial YES probability must be an integer from 1 to 99.') from error
        if not 1 <= probability <= 99:
            raise ValueError('Initial YES probability must be between 1 and 99.')
        payload = {
            'outcomeType': 'BINARY',
            'question': question,
            'descriptionMarkdown': description,
            'closeTime': close_time,
            'initialProb': probability,
            'visibility': 'public',
        }
        cost = BINARY_CREATION_COST_MANA
    elif outcome_type == 'MULTIPLE_CHOICE':
        raw_answers = data.get('answers')
        if not isinstance(raw_answers, list):
            raise ValueError('Multiple-choice markets require a list of answers.')
        answers = []
        for idx, entry in enumerate(raw_answers, 1):
            text = str(entry).strip()
            if not text:
                raise ValueError(f'Answer #{idx} is empty.')
            if len(text) > MAX_ANSWER_LENGTH:
                raise ValueError(f'Answer #{idx} exceeds Manifold limit of {MAX_ANSWER_LENGTH} characters ({len(text)}).')
            answers.append(text)
        if not 2 <= len(answers) <= MAX_ANSWERS:
            raise ValueError(f'Multiple-choice markets require 2 to {MAX_ANSWERS} answers (got {len(answers)}).')
        if len(answers) != len(set(answers)):
            raise ValueError('Multiple-choice answers must be unique.')

        should_sum = data.get('shouldAnswersSumToOne')
        if not isinstance(should_sum, bool):
            raise ValueError('Multiple-choice markets must explicitly set shouldAnswersSumToOne to true or false.')
        add_mode = str(data.get('addAnswersMode', 'DISABLED')).strip()
        if add_mode not in VALID_ADD_ANSWERS_MODES:
            raise ValueError(f'addAnswersMode must be one of {", ".join(VALID_ADD_ANSWERS_MODES)}.')

        payload = {
            'outcomeType': 'MULTIPLE_CHOICE',
            'question': question,
            'descriptionMarkdown': description,
            'closeTime': close_time,
            'answers': answers,
            'shouldAnswersSumToOne': should_sum,
            'addAnswersMode': add_mode,
            'visibility': 'public',
        }
        raw_probs = data.get('answerProbs')
        if raw_probs is not None:
            if not isinstance(raw_probs, list) or len(raw_probs) != len(answers):
                raise ValueError('answerProbs must have one integer (1–99) per answer.')
            probs = []
            for idx, entry in enumerate(raw_probs, 1):
                if isinstance(entry, bool):
                    raise ValueError(f'answerProbs[{idx}] must be an integer from 1 to 99.')
                try:
                    value = int(entry)
                except (TypeError, ValueError) as error:
                    raise ValueError(f'answerProbs[{idx}] must be an integer from 1 to 99.') from error
                if not 1 <= value <= 99:
                    raise ValueError(f'answerProbs[{idx}] must be between 1 and 99.')
                probs.append(value)
            if should_sum:
                total_prob = sum(probs)
                if add_mode == 'DISABLED' and total_prob != 100:
                    raise ValueError(f'answerProbs must sum to 100 when shouldAnswersSumToOne is true (got {total_prob}).')
                if add_mode != 'DISABLED' and total_prob >= 100:
                    raise ValueError(f'answerProbs must sum to less than 100 when Other answer is enabled (got {total_prob}).')
            payload['answerProbs'] = probs

        has_other = add_mode != 'DISABLED' and should_sum
        charged_answers = len(answers) + (1 if has_other else 0)
        cost = max(charged_answers * MULTI_ANSWER_COST_MANA, MULTI_MIN_COST_MANA)
    else:
        raise ValueError(f'Unsupported outcomeType: {outcome_type}. Use BINARY or MULTIPLE_CHOICE.')

    if group_ids:
        payload['groupIds'] = group_ids
    return payload, cost


def evaluate_draft(draft: dict) -> list:
    question = str(draft.get('question', '')).strip()
    description = str(draft.get('description', '')).strip()
    text = description.lower()
    checks = [
        ('Explicit YES condition', 'yes' in text),
        ('Explicit NO condition', 'no' in text),
        ('Deadline and timezone in criteria', bool(re.search(r'202[6-9]', text)) and any(z in text for z in ['utc', 'pacific', 'eastern'])),
        ('Named source of evidence', any(z in text for z in ['https://', 'http://'])),
        ('Partial results / edge cases addressed', any(z in text for z in ['partial', 'does not count', 'do not count'])),
        ('Disputes / retractions addressed', any(z in text for z in ['dispute', 'retract', 'withdraw'])),
        (f'Question length <= {MAX_QUESTION_LENGTH} characters ({len(question)})', 0 < len(question) <= MAX_QUESTION_LENGTH),
        (f'Description length <= {MAX_DESCRIPTION_LENGTH} characters ({len(description)})', 0 < len(description) <= MAX_DESCRIPTION_LENGTH),
    ]
    if str(draft.get('outcomeType', 'BINARY')).strip() == 'MULTIPLE_CHOICE':
        raw_answers = draft.get('answers') or []
        answers = [str(item).strip() for item in raw_answers if str(item).strip()] if isinstance(raw_answers, list) else []
        longest = max((len(item) for item in answers), default=0)
        checks.extend([
            (f'Multiple-choice answers 2–{MAX_ANSWERS} ({len(answers)})', 2 <= len(answers) <= MAX_ANSWERS),
            (f'Every answer <= {MAX_ANSWER_LENGTH} characters (max {longest})', bool(answers) and longest <= MAX_ANSWER_LENGTH),
            ('No duplicate answers', bool(answers) and len(answers) == len(set(answers))),
        ])
    raw_groups = draft.get('groupIds')
    if raw_groups:
        try:
            groups = parse_group_ids(raw_groups)
            checks.append((f'Topic groupIds valid ({len(groups)}/{MAX_GROUPS_PER_MARKET})', True))
        except ValueError:
            checks.append((f'Topic groupIds valid (max {MAX_GROUPS_PER_MARKET}, unique)', False))
    return [{'label': label, 'present': present} for label, present in checks]


class Application:
    def __init__(self, settings: dict):
        self.settings = settings
        self.api = Manifold(settings)
        self.store = MarketStore(ROOT / 'data', self.api)
        self.history = History(self.api)
        self.review = ReviewBoard(ROOT / 'resolutions', self.store, self.api, settings['username'])
        self.previews = {}
        self.action_lock = threading.Lock()
        self.draft_lock = threading.Lock()

    def identity(self) -> dict:
        user = self.api.request('me', authenticated=True)
        if user['username'].casefold() != self.settings['username'].casefold():
            raise ValueError(f"Connected account is {user['username']}; expected {self.settings['username']}.")
        return {key: user.get(key) for key in ['id', 'username', 'name', 'balance']}

    def detail(self, market_id: str) -> dict:
        if not re.fullmatch(r'[A-Za-z0-9_-]+', market_id):
            raise ValueError('Invalid market ID')
        market = self.api.request('market/' + market_id)
        self.store.save([market])
        self.review.remember(market)
        return market

    def prepare(self, data: dict) -> dict:
        account = self.identity()
        kind = data['kind']
        if kind == 'bet':
            market = self.detail(data['marketId'])
            if market.get('token', 'MANA') != 'MANA' or market['outcomeType'] != 'BINARY':
                raise ValueError('Local betting supports binary mana markets. Open Manifold for other market types.')
            if market.get('isResolved') or (market.get('closeTime') or float('inf')) <= time.time() * 1000:
                raise ValueError('This market is closed or resolved.')
            amount = float(data['amount'])
            if not math.isfinite(amount) or amount <= 0 or data['outcome'] not in ['YES', 'NO']:
                raise ValueError('Enter a positive finite mana amount and YES or NO.')
            payload = {'contractId': market['id'], 'amount': amount, 'outcome': data['outcome']}
            simulation = self.api.request('bet', body={**payload, 'dryRun': True}, authenticated=True)
            path = 'bet'
            summary = {'question': market['question'], 'amount': amount, 'outcome': data['outcome'], 'simulation': simulation}
        elif kind == 'create':
            payload, creation_cost = build_create_market_payload(data)
            path = 'market'
            summary = {**payload, 'creationCostMana': creation_cost}
        elif kind == 'add_liquidity':
            market = self.detail(data['marketId'])
            if market.get('token', 'MANA') != 'MANA':
                raise ValueError('Only mana markets support local liquidity top-up.')
            if market.get('isResolved') or (market.get('closeTime') or float('inf')) <= time.time() * 1000:
                raise ValueError('This market is closed or resolved.')
            amount = float(data['amount'])
            if not math.isfinite(amount) or amount < 1:
                raise ValueError('Enter a finite mana amount of at least 1.')
            payload = {'amount': int(amount) if amount.is_integer() else amount}
            path = 'market/' + market['id'] + '/add-liquidity'
            summary = {'question': market['question'], 'marketId': market['id'], 'amount': payload['amount']}
        elif kind == 'resolve':
            market = self.detail(data['marketId'])
            if market['creatorId'] != account['id'] or market['outcomeType'] != 'BINARY' or market.get('isResolved'):
                raise ValueError('Only your own unresolved binary markets can be resolved here.')
            if data['outcome'] not in ['YES', 'NO', 'CANCEL'] or not data.get('evidence', '').strip():
                raise ValueError('Choose YES, NO, or CANCEL and record your evidence first.')
            payload = {'outcome': data['outcome']}
            path = 'market/' + market['id'] + '/resolve'
            summary = {'question': market['question'], 'outcome': data['outcome'], 'evidence': data['evidence']}
        else:
            raise ValueError('Unknown action')
        token = uuid.uuid4().hex
        self.previews = {key: value for key, value in self.previews.items() if value['expires'] > time.time()}
        self.previews[token] = {'kind': kind, 'path': path, 'payload': payload, 'summary': summary,
                                'expires': time.time() + 300, 'account': account['id']}
        return {'token': token, 'kind': kind, 'account': account['username'], 'summary': summary, 'expiresInSeconds': 300}

    def execute(self, token: str) -> dict:
        preview = self.previews.pop(token, None)
        if not preview or preview['expires'] < time.time():
            raise ValueError('Preview expired or already submitted. Prepare a new preview.')
        if self.identity()['id'] != preview['account']:
            raise ValueError('Account changed after preview')
        # Journal the intent before the one-shot remote request: a timeout can mean success.
        log = ROOT / 'data' / 'actions.jsonl'
        with log.open('a') as stream:
            stream.write(json.dumps({'time': time.time(), 'token': token, 'state': 'submitting', **preview}) + '\n')
        result = self.api.request(preview['path'], body=preview['payload'], authenticated=True)
        with log.open('a') as stream:
            stream.write(json.dumps({'time': time.time(), 'token': token, 'state': 'completed', 'result': result}) + '\n')
        self.store.wake.set()
        return result


def list_drafts(drafts_dir: Path = ROOT / 'drafts') -> list[dict]:
    items = []
    if not drafts_dir.exists():
        return items
    for md_path in sorted(drafts_dir.glob('*.md')):
        if md_path.name.casefold() == 'readme.md':
            continue
        name = md_path.stem
        spec_path = drafts_dir / f'{name}.json'
        outcome_type = 'BINARY'
        answer_count = None
        if spec_path.exists():
            spec = json.loads(spec_path.read_text())
            outcome_type = spec.get('outcomeType', 'BINARY')
            if isinstance(spec.get('answers'), list):
                answer_count = len(spec['answers'])
        items.append({'name': name, 'outcomeType': outcome_type, 'answerCount': answer_count})
    return items


def read_draft(name: str, drafts_dir: Path = ROOT / 'drafts') -> dict:
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', name):
        raise ValueError('Invalid draft name')
    draft_path = drafts_dir / f'{name}.md'
    spec_path = drafts_dir / f'{name}.json'
    spec = json.loads(spec_path.read_text()) if spec_path.exists() else None
    return {'name': name, 'markdown': draft_path.read_text() if draft_path.exists() else '', 'spec': spec}


def make_handler(app: Application):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            logging.info('%s %s', self.address_string(), format % args)

        def trusted_host(self) -> bool:
            return self.headers.get('Host', '') in {app.settings['hostname'], f"127.0.0.1:{app.settings['port']}", f"localhost:{app.settings['port']}"}

        def respond(self, value, status: int = 200, content_type: str = 'application/json') -> None:
            body = value if isinstance(value, bytes) else json.dumps(value).encode()
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'")
            self.end_headers()
            self.wfile.write(body)

        def reject(self, status: int, code: str, message: str) -> None:
            path = urlsplit(self.path).path
            logging.warning('HTTP %s code=%s method=%s path=%s reason=%s', status, code, self.command, path, message[:200])
            self.respond({'error': message, 'code': code}, status)

        def do_GET(self) -> None:
            try:
                if not self.trusted_host():
                    return self.reject(403, 'untrusted_host', 'Unrecognized host')
                parsed = urlsplit(self.path)
                query = {key: values[0] for key, values in parse_qs(parsed.query, keep_blank_values=True).items()}
                path = parsed.path
                if path == '/api/status':
                    return self.respond({**app.store.status(), 'username': app.settings['username'], 'connected': bool(app.settings.get('api_key'))})
                if path == '/api/search':
                    return self.respond(app.store.search(query.get('q', '')[:500], query.get('state', 'all'), query.get('creator', ''), query.get('sort', 'volume'), max(0, min(1000000, int(query.get('offset', 0)))), market_type=query.get('type', 'all'), resolution=query.get('resolution', 'all'), sorts=query.get('sorts')))
                if path.startswith('/api/history/'):
                    return self.respond(app.history.get(path.split('/')[-1]))
                if path.startswith('/api/market/'):
                    return self.respond(app.detail(path.split('/')[-1]))
                if path == '/api/review':
                    return self.respond(app.review.board())
                if path == '/api/groups':
                    term = query.get('q', '')[:120]
                    limit = max(1, min(50, int(query.get('limit', 15))))
                    return self.respond({'groups': app.api.search_groups(term, limit=limit)})
                if path == '/api/account':
                    return self.respond(app.identity())
                if path == '/api/drafts':
                    return self.respond({'drafts': list_drafts()})
                if path == '/api/draft':
                    return self.respond(read_draft(query.get('name', 'navier-stokes-2026')))
                static = {'/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css', '/favicon.svg': 'favicon.svg',
                          '/review': 'review.html', '/review.js': 'review.js', '/review.css': 'review.css'}
                if path in static:
                    file = ROOT / 'static' / static[path]
                    return self.respond(file.read_bytes(), content_type=mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
                self.reject(404, 'not_found', 'Not found')
            except (ValueError, KeyError) as error:
                self.reject(400, 'invalid_request', str(error))
            except Exception:
                logging.exception('GET failed: %s', self.path)
                self.reject(500, 'server_error', 'Local server error; see the service log.')

        def do_POST(self) -> None:
            try:
                if not self.trusted_host() or self.headers.get('X-Requested-With') != 'mm-local':
                    return self.reject(403, 'forbidden_origin', 'Same-origin application request required')
                origin = self.headers.get('Origin')
                if origin and origin != 'http://' + self.headers.get('Host', ''):
                    return self.reject(403, 'origin_mismatch', 'Origin mismatch')
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 100000:
                    raise ValueError('Invalid request size')
                data = json.loads(self.rfile.read(length))
                path = urlsplit(self.path).path
                if path == '/api/sync':
                    app.store.wake.set()
                    return self.respond({'queued': True})
                if path == '/api/draft':
                    name = data.get('name', 'navier-stokes-2026')
                    if not re.fullmatch(r'[a-zA-Z0-9_-]+', name):
                        raise ValueError('Draft names use letters, digits, underscores and hyphens')
                    spec = data.get('spec')
                    if spec is not None and not isinstance(spec, dict):
                        raise ValueError('Draft spec must be a JSON object')
                    with app.draft_lock:
                        file = ROOT / 'drafts' / (name + '.md')
                        file.write_text(data['markdown'])
                        if spec is not None:
                            (ROOT / 'drafts' / (name + '.json')).write_text(json.dumps(spec, indent=2) + '\n')
                        index = ROOT / 'drafts' / 'README.md'
                        link = f'- [{name}]({name}.md)'
                        text = index.read_text()
                        if link not in text:
                            index.write_text(text + '\n' + link + '\n')
                    return self.respond({'saved': True})
                if path == '/api/evaluate':
                    return self.respond({'checks': evaluate_draft(data), 'note': 'Text and API-limit checks only. They do not establish that a market is unambiguous or that a proof is correct.'})
                with app.action_lock:
                    if path == '/api/connect':
                        previous = app.settings['api_key']
                        app.settings['api_key'] = str(data['apiKey']).strip()
                        try:
                            account = app.identity()
                        except Exception:
                            app.settings['api_key'] = previous
                            raise
                        target = ROOT / 'settings.json'
                        temporary = target.with_suffix('.tmp')
                        temporary.touch(mode=0o600, exist_ok=True)
                        temporary.chmod(0o600)
                        temporary.write_text(json.dumps(app.settings, indent=2) + '\n')
                        temporary.replace(target)
                        return self.respond(account)
                    if path == '/api/prepare':
                        return self.respond(app.prepare(data))
                    if path == '/api/execute':
                        return self.respond(app.execute(data['token']))
                self.reject(404, 'not_found', 'Not found')
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                self.reject(400, 'invalid_request', str(error))
            except Exception:
                logging.exception('POST failed: %s', self.path)
                self.reject(500, 'server_error', 'Local server error; check Manifold before retrying a submitted action.')
    return Handler


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    application = Application(load_settings())
    threading.Thread(target=application.store.run, daemon=True).start()
    server = ThreadingHTTPServer(('127.0.0.1', application.settings['port']), make_handler(application))
    server.daemon_threads = True
    logging.info('Serving http://%s on port %s', application.settings['hostname'], application.settings['port'])
    server.serve_forever()
