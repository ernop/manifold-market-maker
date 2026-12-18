import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock

from server import (
    Application,
    MAX_ANSWER_LENGTH,
    MAX_QUESTION_LENGTH,
    ROOT,
    build_create_market_payload,
    evaluate_draft,
    list_drafts,
    make_handler,
    read_draft,
)

FUTURE_CLOSE_MS = 1900000000000


class MultipleChoiceValidationTests(unittest.TestCase):
    def test_independent_multiple_choice_payload_and_cost(self):
        payload, cost = build_create_market_payload(
            {
                'outcomeType': 'MULTIPLE_CHOICE',
                'question': 'Test multi-choice?',
                'description': 'Resolves YES or NO before 2028 UTC per https://example.com.',
                'closeTime': FUTURE_CLOSE_MS,
                'answers': ['First option', 'Second option', 'Third option', 'Fourth option', 'Fifth option'],
                'shouldAnswersSumToOne': False,
                'addAnswersMode': 'DISABLED',
                'groupIds': ['g1', 'g2'],
            },
            now_ms=1700000000000,
        )
        self.assertEqual(cost, 125)
        self.assertEqual(payload['outcomeType'], 'MULTIPLE_CHOICE')
        self.assertFalse(payload['shouldAnswersSumToOne'])
        self.assertEqual(payload['addAnswersMode'], 'DISABLED')
        self.assertEqual(payload['groupIds'], ['g1', 'g2'])

    def test_minimum_cost_and_other_answer_charge(self):
        _, min_cost = build_create_market_payload(
            {
                'outcomeType': 'MULTIPLE_CHOICE',
                'question': 'Small market?',
                'description': 'Criteria',
                'closeTime': FUTURE_CLOSE_MS,
                'answers': ['A', 'B'],
                'shouldAnswersSumToOne': False,
            },
            now_ms=1700000000000,
        )
        self.assertEqual(min_cost, 100)

        _, with_other_cost = build_create_market_payload(
            {
                'outcomeType': 'MULTIPLE_CHOICE',
                'question': 'Sum-to-one with Other?',
                'description': 'Criteria',
                'closeTime': FUTURE_CLOSE_MS,
                'answers': ['A', 'B', 'C', 'D', 'E'],
                'shouldAnswersSumToOne': True,
                'addAnswersMode': 'ONLY_CREATOR',
            },
            now_ms=1700000000000,
        )
        self.assertEqual(with_other_cost, 150)

    def test_rejects_invalid_limits_and_ambiguous_fields(self):
        base = {
            'outcomeType': 'MULTIPLE_CHOICE',
            'question': 'Valid question?',
            'description': 'Valid description',
            'closeTime': FUTURE_CLOSE_MS,
            'answers': ['A', 'B'],
            'shouldAnswersSumToOne': False,
        }
        bad_cases = [
            {**base, 'question': 'x' * (MAX_QUESTION_LENGTH + 1)},
            {**base, 'answers': ['Only one']},
            {**base, 'answers': ['Dup', 'Dup']},
            {**base, 'answers': ['A', 'x' * (MAX_ANSWER_LENGTH + 1)]},
            {k: v for k, v in base.items() if k != 'shouldAnswersSumToOne'},
            {**base, 'addAnswersMode': 'EVERYONE'},
            {**base, 'groupIds': ['1', '2', '3', '4', '5', '6']},
            {**base, 'groupIds': ['dup', 'dup']},
            {**base, 'shouldAnswersSumToOne': True, 'answerProbs': [60, 60]},
        ]
        for case in bad_cases:
            with self.subTest(case=case):
                with self.assertRaises(ValueError):
                    build_create_market_payload(case, now_ms=1700000000000)

    def test_prepare_creates_multiple_choice_token_without_writing_upstream(self):
        app = Application.__new__(Application)
        app.settings = {'username': 'ernie'}
        app.api = Mock()
        app.previews = {}
        app.identity = Mock(return_value={'id': 'ernie-id', 'username': 'Ernie'})
        preview = app.prepare(
            {
                'kind': 'create',
                'outcomeType': 'MULTIPLE_CHOICE',
                'question': 'How will @eigenrobot resolve?',
                'description': 'Criteria text',
                'closeTime': FUTURE_CLOSE_MS,
                'answers': ['One', 'Two', 'Three', 'Four', 'Five'],
                'shouldAnswersSumToOne': False,
                'addAnswersMode': 'DISABLED',
                'groupIds': ['yEWvvwFFIqzf8JklMewp'],
            }
        )
        self.assertEqual(preview['summary']['creationCostMana'], 125)
        self.assertEqual(app.previews[preview['token']]['path'], 'market')
        app.api.request.assert_not_called()


class EigenrobotDraftSeriesTests(unittest.TestCase):
    EXPECTED_MULTI = [
        ('eigenrobot-2027-01-ai-breakthroughs', 13, 325),
        ('eigenrobot-2027-02-academic-bloodbath', 11, 275),
        ('eigenrobot-2027-03-politics-government', 12, 300),
        ('eigenrobot-2027-04-private-sector', 9, 225),
        ('eigenrobot-2027-05-death-of-pseudonymity', 11, 275),
        ('eigenrobot-2027-06-sex-kinship-domestic', 9, 225),
        ('eigenrobot-2027-07-historical-record', 12, 300),
        ('eigenrobot-2027-08-unpleasant-society', 12, 300),
    ]

    def test_all_nine_drafts_exist_are_indexed_and_pass_validation(self):
        draft_names = {item['name'] for item in list_drafts()}
        readme = (ROOT / 'drafts' / 'README.md').read_text()
        agents_doc = (ROOT / 'AGENTS.md').read_text()
        self.assertIn('docs/eigenrobot-2027-markets.md', agents_doc)

        # Pilot binary market
        meta_name = 'eigenrobot-2027-00-meta-grading'
        self.assertIn(meta_name, draft_names)
        self.assertIn(f'({meta_name}.md)', readme)
        meta = read_draft(meta_name)
        lines = meta['markdown'].splitlines()
        question = lines[0].lstrip('# ').strip()
        description = '\n'.join(lines[1:]).strip()
        payload, cost = build_create_market_payload(
            {
                'outcomeType': 'BINARY',
                'question': question,
                'description': description,
                'closeTime': meta['spec']['closeTime'],
                'initialProb': 50,
                'groupIds': meta['spec']['groupIds'],
            }
        )
        self.assertEqual(cost, 100)
        self.assertEqual(payload['outcomeType'], 'BINARY')
        checks = evaluate_draft({'question': question, 'description': description, 'outcomeType': 'BINARY', 'groupIds': meta['spec']['groupIds']})
        self.assertTrue(all(check['present'] for check in checks), checks)

        # All 8 independent multiple-choice section markets
        total_answers = 0
        total_cost = 0
        for name, expected_count, expected_cost in self.EXPECTED_MULTI:
            with self.subTest(draft=name):
                self.assertIn(name, draft_names)
                self.assertIn(f'({name}.md)', readme)
                draft = read_draft(name)
                spec = draft['spec']
                self.assertIsNotNone(spec)
                self.assertEqual(spec['outcomeType'], 'MULTIPLE_CHOICE')
                self.assertFalse(spec['shouldAnswersSumToOne'])
                self.assertEqual(spec['addAnswersMode'], 'DISABLED')
                self.assertEqual(len(spec['answers']), expected_count)

                lines = draft['markdown'].splitlines()
                question = lines[0].lstrip('# ').strip()
                description = '\n'.join(lines[1:]).strip()
                payload, cost = build_create_market_payload(
                    {
                        'outcomeType': spec['outcomeType'],
                        'question': question,
                        'description': description,
                        'closeTime': spec['closeTime'],
                        'answers': spec['answers'],
                        'shouldAnswersSumToOne': spec['shouldAnswersSumToOne'],
                        'addAnswersMode': spec['addAnswersMode'],
                        'groupIds': spec['groupIds'],
                    }
                )
                self.assertEqual(cost, expected_cost)
                self.assertEqual(len(payload['answers']), expected_count)
                checks = evaluate_draft(
                    {
                        'question': question,
                        'description': description,
                        'outcomeType': 'MULTIPLE_CHOICE',
                        'answers': spec['answers'],
                        'groupIds': spec['groupIds'],
                    }
                )
                self.assertTrue(all(check['present'] for check in checks), checks)
                total_answers += expected_count
                total_cost += cost

        self.assertEqual(total_answers, 89)
        self.assertEqual(total_cost, 2225)

    def test_http_drafts_endpoints_serve_specs_and_error_codes(self):
        app = Mock()
        app.settings = {'hostname': 'mm.localhost', 'port': 8790}
        server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(app))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def get_json(path, host='mm.localhost'):
                conn = HTTPConnection('127.0.0.1', server.server_port)
                conn.request('GET', path, headers={'Host': host})
                resp = conn.getresponse()
                body = json.loads(resp.read().decode())
                conn.close()
                return resp.status, body

            status, listing = get_json('/api/drafts')
            self.assertEqual(status, 200)
            names = {item['name'] for item in listing['drafts']}
            self.assertIn('eigenrobot-2027-05-death-of-pseudonymity', names)

            status, draft = get_json('/api/draft?name=eigenrobot-2027-05-death-of-pseudonymity')
            self.assertEqual(status, 200)
            self.assertEqual(draft['spec']['outcomeType'], 'MULTIPLE_CHOICE')
            self.assertEqual(len(draft['spec']['answers']), 11)

            status, err = get_json('/api/draft?name=../settings')
            self.assertEqual(status, 400)
            self.assertEqual(err['code'], 'invalid_request')

            app.api.search_groups.return_value = [{'id': 'g1', 'name': 'ai journalism', 'slug': 'ai-journalism', 'totalMembers': 1}]
            status, groups = get_json('/api/groups?q=journalism&limit=5')
            self.assertEqual(status, 200)
            self.assertEqual(groups['groups'][0]['slug'], 'ai-journalism')
            app.api.search_groups.assert_called_once_with('journalism', limit=5)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_add_liquidity_prepare_validates_and_never_writes_upstream(self):
        app = Application.__new__(Application)
        app.settings = {'username': 'ernie'}
        app.api = Mock()
        app.previews = {}
        app.identity = Mock(return_value={'id': 'ernie-id', 'username': 'Ernie'})
        app.detail = Mock(return_value={'id': 'm1', 'question': 'Test?', 'token': 'MANA', 'isResolved': False, 'closeTime': FUTURE_CLOSE_MS})
        preview = app.prepare({'kind': 'add_liquidity', 'marketId': 'm1', 'amount': 900})
        self.assertEqual(app.previews[preview['token']]['path'], 'market/m1/add-liquidity')
        self.assertEqual(app.previews[preview['token']]['payload'], {'amount': 900})
        app.api.request.assert_not_called()

        with self.assertRaises(ValueError):
            app.prepare({'kind': 'add_liquidity', 'marketId': 'm1', 'amount': 0})


if __name__ == '__main__':
    unittest.main()
