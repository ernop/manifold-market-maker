#!/usr/bin/env python3
"""Refresh live Manifold Markets data, unique traders, sparklines, and hourly volume
for fuseki.net/eigenrobot-2027/.

Uses only Python standard library. Queries Manifold's public read-only API at
<= 0.35s intervals with incremental per-market bet caching so steady-state runs
make only 2 requests when no new bets arrived. Writes data.json atomically.

Usage:
  python3 scripts/refresh_eigenrobot_2027.py --build-site data/eigenrobot_2027_site
  python3 scripts/refresh_eigenrobot_2027.py --data-out /srv/fuseki-static/eigenrobot-2027/data.json --cache /var/lib/eigenrobot-2027/cache.json
"""
from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import re
import shutil
import time
import unicodedata
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

API_BASE = 'https://api.manifold.markets/v0/'
USER_AGENT = 'fuseki-eigenrobot-2027/1.0 (+https://fuseki.net/eigenrobot-2027/)'
DEFAULT_MIN_INTERVAL_SEC = 0.35
MAX_SPARKLINE_POINTS = 120
CACHE_SCHEMA_VERSION = 4
HOUR_MS = 3_600_000
DAY_MS = 24 * HOUR_MS


def normalize_question(text: str) -> str:
    return ' '.join(re.findall(r'\w+', unicodedata.normalize('NFKD', text).casefold()))


class ManifoldReader:
    def __init__(self, min_interval_sec: float = DEFAULT_MIN_INTERVAL_SEC):
        self.min_interval_sec = max(0.25, float(min_interval_sec))
        self._last_request = 0.0
        self.request_count = 0

    def get_json(self, path: str, params: dict | None = None) -> dict | list:
        url = API_BASE + path + ('?' + urlencode(params) if params else '')
        elapsed = time.monotonic() - self._last_request
        if elapsed < self.min_interval_sec:
            time.sleep(self.min_interval_sec - elapsed)
        self._last_request = time.monotonic()
        self.request_count += 1
        req = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
        try:
            with urlopen(req, timeout=30) as resp:
                return json.load(resp)
        except HTTPError as err:
            if err.code == 429 and err.headers.get('Retry-After'):
                delay = min(60.0, max(1.0, float(err.headers['Retry-After'])))
                time.sleep(delay)
                self._last_request = time.monotonic()
                self.request_count += 1
                with urlopen(req, timeout=30) as resp:
                    return json.load(resp)
            body = err.read().decode('utf-8', errors='replace')[:400]
            raise RuntimeError(f'Manifold GET {url} failed with HTTP {err.code}: {body}') from err

    def fetch_creator_markets(self, user_id: str) -> list[dict]:
        markets: list[dict] = []
        before: str | None = None
        while True:
            params: dict[str, object] = {'userId': user_id, 'limit': 1000}
            if before:
                params['before'] = before
            page = self.get_json('markets', params)
            if not isinstance(page, list):
                raise RuntimeError('Unexpected non-list response from /v0/markets')
            if not page:
                break
            markets.extend(page)
            if len(page) < 1000:
                break
            next_before = page[-1].get('id')
            if not next_before or next_before == before:
                break
            before = str(next_before)
        return markets

    def fetch_bets_since(self, contract_id: str, after_time_ms: int | None = None) -> list[dict]:
        all_bets: list[dict] = []
        cursor_after = after_time_ms
        while True:
            params: dict[str, object] = {
                'contractId': contract_id,
                'order': 'asc',
                'limit': 1000,
            }
            if cursor_after is not None:
                params['afterTime'] = int(cursor_after)
            page = self.get_json('bets', params)
            if not isinstance(page, list):
                raise RuntimeError(f'Unexpected non-list response from /v0/bets for {contract_id}')
            if not page:
                break
            all_bets.extend(page)
            if len(page) < 1000:
                break
            last_ts = page[-1].get('createdTime')
            if last_ts is None or (cursor_after is not None and int(last_ts) <= int(cursor_after)):
                break
            cursor_after = int(last_ts)
        return all_bets

    def fetch_user_meta(self, user_id: str) -> dict:
        user = self.get_json(f'user/by-id/{quote(user_id, safe="")}')
        if not isinstance(user, dict):
            raise RuntimeError(f'Unexpected non-dict response from /v0/user/by-id/{user_id}')
        return {'bot': bool(user.get('isBot'))}


def extract_prob_points(bets: list[dict]) -> list[list[float | int]]:
    """Keep real probability transitions from raw Manifold bet records."""
    points: list[list[float | int]] = []
    for bet in bets:
        ts = bet.get('createdTime')
        p_after = bet.get('probAfter')
        p_before = bet.get('probBefore')
        if ts is None or p_after is None:
            continue
        if p_before is not None and abs(float(p_after) - float(p_before)) < 1e-6:
            continue
        pct = round(float(p_after) * 100.0, 1)
        ts_i = int(ts)
        if points and points[-1][0] == ts_i:
            points[-1][1] = pct
        else:
            points.append([ts_i, pct])
    return points


def extract_bet_metrics(bets: list[dict]) -> tuple[set[str], dict[int, float], dict[str, float]]:
    """Extract unique trader userIds, hourly mana volume, and signed net YES-NO shares."""
    traders: set[str] = set()
    vol_by_hour: dict[int, float] = {}
    net_shares: dict[str, float] = {}
    for bet in bets:
        if bet.get('isRedemption'):
            continue
        amt = abs(float(bet.get('amount') or 0.0))
        uid = bet.get('userId')
        if uid and amt > 0:
            uid_s = str(uid)
            traders.add(uid_s)
            sh = float(bet.get('shares') or 0.0)
            outcome = bet.get('outcome')
            if sh != 0.0 and outcome in ('YES', 'NO'):
                sign = 1.0 if outcome == 'YES' else -1.0
                net_shares[uid_s] = net_shares.get(uid_s, 0.0) + sign * sh
        ts = bet.get('createdTime')
        if ts is not None and amt > 0:
            bucket = (int(ts) // HOUR_MS) * HOUR_MS
            vol_by_hour[bucket] = vol_by_hour.get(bucket, 0.0) + amt
    return traders, vol_by_hour, net_shares


def extract_price_moves(bets: list[dict]) -> dict[str, float]:
    """Sum each account's price changes in percentage points. Together they equal price minus opening price."""
    moves: dict[str, float] = {}
    for bet in bets:
        uid = str(bet['userId'])
        moves[uid] = moves.get(uid, 0.0) + (float(bet['probAfter']) - float(bet['probBefore'])) * 100.0
    return moves


def downsample_sparkline(points: list[list[float | int]], max_points: int = MAX_SPARKLINE_POINTS) -> list[list[float | int]]:
    """Bucket min-max downsampling that always preserves start, end, and extrema."""
    if len(points) <= max_points:
        return points
    first = points[0]
    last = points[-1]
    interior = points[1:-1]
    bucket_count = max(1, (max_points - 2) // 2)
    step = len(interior) / bucket_count
    sampled: list[list[float | int]] = [first]
    for i in range(bucket_count):
        start = int(i * step)
        end = int((i + 1) * step) if i + 1 < bucket_count else len(interior)
        chunk = interior[start:end]
        if not chunk:
            continue
        lo = min(chunk, key=lambda pt: pt[1])
        hi = max(chunk, key=lambda pt: pt[1])
        if lo[0] <= hi[0]:
            sampled.append(lo)
            if hi is not lo:
                sampled.append(hi)
        else:
            sampled.append(hi)
            if lo is not hi:
                sampled.append(lo)
    sampled.append(last)
    return sampled


def sample_step_value(
    created_time_ms: int,
    initial_prob_pct: float,
    bet_points: list[list[float | int]],
    target_ms: int,
) -> float | None:
    """Return exact step-after probability at target_ms, or None before market creation."""
    if target_ms < created_time_ms:
        return None
    val = round(float(initial_prob_pct), 1)
    for ts, pct in bet_points:
        if ts < created_time_ms:
            continue
        if ts > target_ms:
            break
        val = float(pct)
    return val


def sum_volume_since(vol_buckets: dict[int, float], cutoff_ms: int) -> float:
    """Sum hourly mana volume buckets overlapping [cutoff_ms, now]."""
    min_bucket = (int(cutoff_ms) // HOUR_MS) * HOUR_MS
    return sum(amt for b_ms, amt in vol_buckets.items() if b_ms >= min_bucket)


def compute_median(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2 == 1:
        return round(ordered[mid], 1)
    return round((ordered[mid - 1] + ordered[mid]) / 2.0, 1)


def build_sparkline(
    created_time_ms: int,
    initial_prob_pct: float,
    bet_points: list[list[float | int]],
    current_prob_pct: float,
    now_ms: int,
) -> list[list[float | int]]:
    series: list[list[float | int]] = [[int(created_time_ms), round(float(initial_prob_pct), 1)]]
    for ts, pct in bet_points:
        if ts < created_time_ms:
            continue
        if series[-1][0] == ts:
            series[-1][1] = pct
        else:
            series.append([ts, pct])
    cur_rounded = round(float(current_prob_pct), 1)
    if now_ms > series[-1][0]:
        series.append([int(now_ms), cur_rounded])
    else:
        series[-1][1] = cur_rounded
    return downsample_sparkline(series)


def build_snapshot(
    catalog: dict,
    live_markets: list[dict],
    bet_cache: dict,
    reader: ManifoldReader | None,
    now_ms: int | None = None,
) -> tuple[dict, dict]:
    """Join canonical 89-item catalog with live Manifold market state and cached bet series."""
    now = int(now_ms if now_ms is not None else time.time() * 1000)
    by_norm_q: dict[str, dict] = {}
    by_url: dict[str, dict] = {}
    for m in live_markets:
        q = m.get('question') or ''
        if q:
            by_norm_q[normalize_question(q)] = m
        u = m.get('url') or ''
        if u:
            by_url[u.rstrip('/')] = m

    # A schema change refetches every market's bets once. Account flags do not depend on the schema.
    if bet_cache.get('_schema') == CACHE_SCHEMA_VERSION:
        updated_cache: dict = dict(bet_cache)
    else:
        updated_cache = {'_schema': CACHE_SCHEMA_VERSION, '_users': bet_cache.get('_users') or {}}
    users_cache: dict[str, dict] = dict(updated_cache.get('_users') or {})

    rows = []
    live_count = 0
    open_count = 0
    closed_count = 0
    resolved_count = 0
    resolved_yes = 0
    resolved_no = 0
    resolved_mkt = 0
    traded_count = 0
    traded_24h_count = 0
    traded_7d_count = 0
    moved_24h_count = 0
    cov_24h_count = 0
    cov_7d_count = 0
    cov_30d_count = 0
    total_volume = 0.0
    total_vol_24h = 0.0
    total_vol_7d = 0.0
    total_vol_30d = 0.0
    total_liquidity = 0.0
    sum_traders = 0
    gaps: list[float] = []
    abs_gaps: list[float] = []
    # Map opaque Manifold userIds to anonymous 0..N-1 indices for exact client-side
    # deduplication and faction analysis without exposing any userIds in data.json.
    trader_index_map: dict[str, int] = {}
    # uid -> section -> [yesCnt, noCnt, yesMtm, noMtm, yesQuad, noQuad]
    trader_sec_agg: dict[str, dict[str, list[float | int]]] = {}

    for item in catalog['items']:
        matched = by_norm_q.get(normalize_question(item['marketQuestion']))
        if not matched and item.get('knownUrl'):
            matched = by_url.get(str(item['knownUrl']).rstrip('/'))

        astra_latest = float(item['astraLatest'])
        base = {
            'id': item['id'],
            'section': item['section'],
            'title': item['title'],
            'displayTitle': item.get('displayTitle') or item['title'],
            'verbatim': item['verbatim'],
            'tags': item.get('tags', []),
            'astraInitial': float(item['astraInitial']),
            'astraLatest': astra_latest,
            'astraHistory': item.get('astraHistory', []),
        }

        if not matched:
            rows.append({
                **base,
                'live': False,
                'status': 'unlaunched',
                'marketId': None,
                'slug': None,
                'url': None,
                'probability': None,
                'gap': None,
                'absGap': None,
                'change24h': None,
                'change7d': None,
                'change30d': None,
                'traders': None,
                'openTraders': 0,
                'traderIdx': [],
                'traderMoves': [],
                'volume': None,
                'vol24h': None,
                'vol7d': None,
                'vol30d': None,
                'liquidity': None,
                'createdTime': None,
                'lastBetTime': None,
                'closeTime': None,
                'resolvedTime': None,
                'isResolved': False,
                'resolution': None,
                'resolutionProbability': None,
                'moveCount': 0,
                'sparkline': [],
                'volSeries': [],
            })
            continue

        live_count += 1
        market_id = str(matched['id'])
        created_ms = int(matched.get('createdTime') or now)
        last_bet_ms = matched.get('lastBetTime')
        last_bet_ms = int(last_bet_ms) if last_bet_ms is not None else None
        close_ms = matched.get('closeTime')
        close_ms = int(close_ms) if close_ms is not None else None
        resolved_ms = matched.get('resolutionTime')
        resolved_ms = int(resolved_ms) if resolved_ms is not None else None
        traders = int(matched.get('uniqueBettorCount') or 0)
        volume = round(float(matched.get('volume') or 0.0), 1)
        liquidity = round(float(matched.get('totalLiquidity') or 0.0), 1)
        is_resolved = bool(matched.get('isResolved'))
        resolution = matched.get('resolution')
        res_prob = matched.get('resolutionProbability')

        if is_resolved:
            status = 'resolved'
            resolved_count += 1
            if resolution == 'YES':
                resolved_yes += 1
            elif resolution == 'NO':
                resolved_no += 1
            elif resolution == 'MKT':
                resolved_mkt += 1
        elif close_ms is not None and close_ms <= now:
            status = 'closed'
            closed_count += 1
        else:
            status = 'open'
            open_count += 1

        if is_resolved and resolution == 'YES':
            prob_pct = 100.0
        elif is_resolved and resolution == 'NO':
            prob_pct = 0.0
        elif is_resolved and resolution == 'MKT' and res_prob is not None:
            prob_pct = round(float(res_prob) * 100.0, 1)
        else:
            prob_pct = round(float(matched.get('probability') or 0.0) * 100.0, 1)

        gap = round(prob_pct - astra_latest, 1)
        abs_gap = round(abs(gap), 1)
        if not is_resolved:
            gaps.append(gap)
            abs_gaps.append(abs_gap)
        total_volume += volume
        total_liquidity += liquidity
        sum_traders += traders
        if traders > 0:
            traded_count += 1
        if last_bet_ms is not None:
            if last_bet_ms >= now - DAY_MS:
                traded_24h_count += 1
            if last_bet_ms >= now - 7 * DAY_MS:
                traded_7d_count += 1

        cached_entry = updated_cache.get(market_id)
        if not isinstance(cached_entry, dict):
            cached_entry = {'lastBetTime': None, 'points': [], 'traders': [], 'volBuckets': {}, 'userShares': {}, 'userMoves': {}}
        points: list[list[float | int]] = list(cached_entry.get('points') or [])
        trader_set: set[str] = set(cached_entry.get('traders') or [])
        vol_buckets: dict[int, float] = {
            int(k): float(v) for k, v in (cached_entry.get('volBuckets') or {}).items()
        }
        user_shares: dict[str, float] = {
            str(k): float(v) for k, v in (cached_entry.get('userShares') or {}).items()
        }
        user_moves: dict[str, float] = dict(cached_entry['userMoves'])
        cached_last_bet = cached_entry.get('lastBetTime')

        needs_bets = (
            reader is not None
            and (traders > 0 or volume > 0)
            and (last_bet_ms is None or cached_last_bet is None or last_bet_ms > int(cached_last_bet))
        )
        if needs_bets:
            fetched_bets = reader.fetch_bets_since(market_id, after_time_ms=cached_last_bet)
            new_bets = [
                b for b in fetched_bets
                if cached_last_bet is None or int(b.get('createdTime') or 0) > int(cached_last_bet)
            ]
            new_pts = extract_prob_points(new_bets)
            if new_pts:
                last_ts = points[-1][0] if points else -1
                for pt in new_pts:
                    if pt[0] > last_ts:
                        points.append(pt)
                        last_ts = pt[0]
                    elif pt[0] == last_ts and points:
                        points[-1][1] = pt[1]
            new_traders, new_vol, new_shares = extract_bet_metrics(new_bets)
            trader_set.update(new_traders)
            for b_ms, amt in new_vol.items():
                vol_buckets[b_ms] = vol_buckets.get(b_ms, 0.0) + amt
            for uid_s, sh in new_shares.items():
                user_shares[uid_s] = user_shares.get(uid_s, 0.0) + sh
            for uid_s, move in extract_price_moves(new_bets).items():
                user_moves[uid_s] = user_moves.get(uid_s, 0.0) + move
            max_seen = last_bet_ms
            if new_bets:
                max_seen = max(
                    [int(b['createdTime']) for b in new_bets if b.get('createdTime') is not None]
                    + ([max_seen] if max_seen else [0])
                )
            updated_cache[market_id] = {
                'lastBetTime': max_seen,
                'points': points,
                'traders': sorted(trader_set),
                'volBuckets': {str(k): round(v, 2) for k, v in sorted(vol_buckets.items())},
                'userShares': {k: round(v, 3) for k, v in sorted(user_shares.items()) if abs(v) >= 1e-4},
                'userMoves': {k: round(v, 4) for k, v in sorted(user_moves.items())},
            }
        elif market_id not in updated_cache:
            updated_cache[market_id] = {
                'lastBetTime': last_bet_ms,
                'points': points,
                'traders': sorted(trader_set),
                'volBuckets': {str(k): round(v, 2) for k, v in sorted(vol_buckets.items())},
                'userShares': {k: round(v, 3) for k, v in sorted(user_shares.items()) if abs(v) >= 1e-4},
                'userMoves': {k: round(v, 4) for k, v in sorted(user_moves.items())},
            }

        trader_indices: list[int] = []
        open_traders_mkt = 0
        p_frac = prob_pct / 100.0
        sec_name = item['section']
        for uid in sorted(trader_set):
            idx = trader_index_map.get(uid)
            if idx is None:
                idx = len(trader_index_map)
                trader_index_map[uid] = idx
            trader_indices.append(idx)
            sh = user_shares.get(uid, 0.0)
            if abs(sh) >= 0.5:
                mtm = (sh * 0.5) if is_resolved else (sh * p_frac if sh > 0 else sh * (1.0 - p_frac))
                abs_mtm = abs(mtm)
                if abs_mtm >= 0.5:
                    open_traders_mkt += 1
                    sec_map = trader_sec_agg.setdefault(uid, {})
                    acc = sec_map.get(sec_name)
                    if acc is None:
                        acc = [0, 0, 0.0, 0.0, 0.0, 0.0]
                        sec_map[sec_name] = acc
                    if mtm > 0:
                        acc[0] += 1
                        acc[2] += abs_mtm
                        acc[4] += math.sqrt(abs_mtm)
                    else:
                        acc[1] += 1
                        acc[3] += abs_mtm
                        acc[5] += math.sqrt(abs_mtm)

        # Exact period changes from un-downsampled bet points (None before market existed)
        init_pct = float(item['astraInitial'])
        p_24h = sample_step_value(created_ms, init_pct, points, now - DAY_MS)
        p_7d = sample_step_value(created_ms, init_pct, points, now - 7 * DAY_MS)
        p_30d = sample_step_value(created_ms, init_pct, points, now - 30 * DAY_MS)
        change_24h = round(prob_pct - p_24h, 1) if p_24h is not None else None
        change_7d = round(prob_pct - p_7d, 1) if p_7d is not None else None
        change_30d = round(prob_pct - p_30d, 1) if p_30d is not None else None
        if change_24h is not None:
            cov_24h_count += 1
            if not is_resolved and abs(change_24h) >= 5.0:
                moved_24h_count += 1
        if change_7d is not None:
            cov_7d_count += 1
        if change_30d is not None:
            cov_30d_count += 1

        vol_24h = round(sum_volume_since(vol_buckets, now - DAY_MS), 1)
        vol_7d = round(sum_volume_since(vol_buckets, now - 7 * DAY_MS), 1)
        vol_30d = round(sum_volume_since(vol_buckets, now - 30 * DAY_MS), 1)
        total_vol_24h += vol_24h
        total_vol_7d += vol_7d
        total_vol_30d += vol_30d

        vol_series = [[b_ms, round(amt, 1)] for b_ms, amt in sorted(vol_buckets.items()) if amt >= 0.1]
        sparkline = build_sparkline(created_ms, init_pct, points, prob_pct, now)

        rows.append({
            **base,
            'live': True,
            'status': status,
            'marketId': market_id,
            'slug': matched.get('slug'),
            'url': matched.get('url'),
            'probability': prob_pct,
            'gap': gap,
            'absGap': abs_gap,
            'change24h': change_24h,
            'change7d': change_7d,
            'change30d': change_30d,
            'traders': traders,
            'openTraders': open_traders_mkt,
            'traderIdx': trader_indices,
            'traderMoves': [round(user_moves.get(uid, 0.0), 2) for uid in sorted(trader_set)],
            'volume': volume,
            'vol24h': vol_24h,
            'vol7d': vol_7d,
            'vol30d': vol_30d,
            'liquidity': liquidity,
            'createdTime': created_ms,
            'lastBetTime': last_bet_ms,
            'closeTime': close_ms,
            'resolvedTime': resolved_ms,
            'isResolved': is_resolved,
            'resolution': resolution,
            'resolutionProbability': round(float(res_prob) * 100.0, 1) if res_prob is not None else None,
            'moveCount': len(points),
            'sparkline': sparkline,
            'volSeries': vol_series,
        })

    # Fetch bot flags once per newly seen userId and emit strictly anonymous trader profiles
    for uid in trader_index_map:
        if uid not in users_cache and reader is not None:
            users_cache[uid] = reader.fetch_user_meta(uid)
    updated_cache['_users'] = users_cache

    trader_profiles = []
    open_humans = 0
    open_bots = 0
    flat_traders = 0
    for uid, idx in sorted(trader_index_map.items(), key=lambda kv: kv[1]):
        is_bot = bool((users_cache.get(uid) or {}).get('bot'))
        sec_map = trader_sec_agg.get(uid) or {}
        sec_compact = {
            sec: [int(v[0]), int(v[1]), round(float(v[2]), 1), round(float(v[3]), 1), round(float(v[4]), 2), round(float(v[5]), 2)]
            for sec, v in sorted(sec_map.items())
        }
        open_mkts = sum(int(v[0]) + int(v[1]) for v in sec_compact.values())
        if open_mkts > 0:
            if is_bot:
                open_bots += 1
            else:
                open_humans += 1
        else:
            flat_traders += 1
        trader_profiles.append({
            'idx': idx,
            'bot': is_bot,
            'openMkts': open_mkts,
            'sec': sec_compact,
        })

    open_positions = sum(int(t['openMkts']) for t in trader_profiles)

    snapshot = {
        'generatedAt': datetime.datetime.fromtimestamp(now / 1000.0, datetime.timezone.utc).isoformat(),
        'generatedAtMs': now,
        'series': catalog['series'],
        'sourceTweetUrl': catalog['sourceTweetUrl'],
        'trackerTweetUrl': catalog['trackerTweetUrl'],
        'manifoldTopicUrl': catalog['manifoldTopicUrl'],
        'summary': {
            'liveCount': live_count,
            'openCount': open_count,
            'closedCount': closed_count,
            'resolvedCount': resolved_count,
            'resolvedYes': resolved_yes,
            'resolvedNo': resolved_no,
            'resolvedMkt': resolved_mkt,
            'totalCount': len(catalog['items']),
            'tradedCount': traded_count,
            'traded24hCount': traded_24h_count,
            'traded7dCount': traded_7d_count,
            'moved24hCount': moved_24h_count,
            'coverage24hCount': cov_24h_count,
            'coverage7dCount': cov_7d_count,
            'coverage30dCount': cov_30d_count,
            'uniqueTraders': len(trader_index_map),
            'openTraders': open_humans + open_bots,
            'openHumans': open_humans,
            'openBots': open_bots,
            'flatTraders': flat_traders,
            'openPositions': open_positions,
            'sumTraders': sum_traders,
            'totalVolume': round(total_volume, 1),
            'vol24h': round(total_vol_24h, 1),
            'vol7d': round(total_vol_7d, 1),
            'vol30d': round(total_vol_30d, 1),
            'totalLiquidity': round(total_liquidity, 1),
            'avgGap': round(sum(gaps) / len(gaps), 1) if gaps else None,
            'medianGap': compute_median(gaps),
            'avgAbsGap': round(sum(abs_gaps) / len(abs_gaps), 1) if abs_gaps else None,
        },
        'items': rows,
        'traders': trader_profiles,
    }
    return snapshot, updated_cache


def write_json_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f'.tmp.{os.getpid()}')
    tmp.write_text(json.dumps(payload, separators=(',', ':')) + '\n', encoding='utf-8')
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    default_src = repo_root / 'public_pages' / 'eigenrobot-2027'

    parser = argparse.ArgumentParser(description='Refresh live Manifold data for fuseki.net/eigenrobot-2027/')
    parser.add_argument('--catalog', type=Path, default=default_src / 'catalog.json')
    parser.add_argument('--source-dir', type=Path, default=default_src)
    parser.add_argument('--build-site', type=Path, help='Copy the page files and write data.json into this directory')
    parser.add_argument('--data-out', type=Path, help='Write only data.json to this path')
    parser.add_argument('--cache', type=Path, default=repo_root / 'data' / 'eigenrobot_2027_bet_cache.json')
    parser.add_argument('--min-interval', type=float, default=DEFAULT_MIN_INTERVAL_SEC)
    args = parser.parse_args()

    if not args.build_site and not args.data_out:
        parser.error('Provide --build-site <dir> or --data-out <path>')

    catalog = json.loads(args.catalog.read_text(encoding='utf-8'))
    bet_cache = json.loads(args.cache.read_text(encoding='utf-8')) if args.cache.exists() else {}

    reader = ManifoldReader(min_interval_sec=args.min_interval)
    live_markets = reader.fetch_creator_markets(catalog['creatorUserId'])
    snapshot, updated_cache = build_snapshot(catalog, live_markets, bet_cache, reader)

    args.cache.parent.mkdir(parents=True, exist_ok=True)
    tmp_cache = args.cache.with_suffix(args.cache.suffix + f'.tmp.{os.getpid()}')
    tmp_cache.write_text(json.dumps(updated_cache, separators=(',', ':')) + '\n', encoding='utf-8')
    os.replace(tmp_cache, args.cache)

    if args.build_site:
        args.build_site.mkdir(parents=True, exist_ok=True)
        for asset in ('index.html', 'about.html', 'app.css', 'app.js', 'preview.png'):
            src_file = args.source_dir / asset
            dst_file = args.build_site / asset
            if not src_file.exists():
                continue
            shutil.copy2(src_file, dst_file)
            os.chmod(dst_file, 0o644)
        write_json_atomic(args.build_site / 'data.json', snapshot)
        print(f"Built static site in {args.build_site}")

    if args.data_out:
        write_json_atomic(args.data_out, snapshot)
        print(f"Wrote live data to {args.data_out}")

    s = snapshot['summary']
    print(
        f"Live: {s['liveCount']}/{s['totalCount']} ({s['tradedCount']} traded) | "
        f"uniqueTraders={s['uniqueTraders']} (sum={s['sumTraders']}) | vol=M{s['totalVolume']:.0f} | "
        f"avgGap={s['avgGap']}% | API requests={reader.request_count}"
    )


if __name__ == '__main__':
    main()
