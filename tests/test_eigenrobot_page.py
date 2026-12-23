"""Tests for the fuseki.net/eigenrobot-2027/ live tracker page and refresher."""
import json
import re
import sys
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / 'scripts'))

import build_eigenrobot_about as about  # noqa: E402
import refresh_eigenrobot_2027 as ref  # noqa: E402


class FakeReader:
    def __init__(self, bets_by_id: dict[str, list[dict]], user_meta: dict[str, dict] | None = None):
        self.bets_by_id = bets_by_id
        self.user_meta = user_meta or {}
        self.calls: list[tuple[str, int | None]] = []
        self.user_calls: list[str] = []

    def fetch_bets_since(self, contract_id: str, after_time_ms: int | None = None) -> list[dict]:
        self.calls.append((contract_id, after_time_ms))
        bets = self.bets_by_id.get(contract_id, [])
        if after_time_ms is None:
            return list(bets)
        return [b for b in bets if int(b['createdTime']) > int(after_time_ms)]

    def fetch_user_meta(self, user_id: str) -> dict:
        self.user_calls.append(user_id)
        return dict(self.user_meta.get(user_id, {'bot': False}))


class EigenrobotPageTests(unittest.TestCase):
    def setUp(self):
        self.page_dir = REPO_ROOT / 'public_pages' / 'eigenrobot-2027'
        self.catalog = json.loads((self.page_dir / 'catalog.json').read_text(encoding='utf-8'))

    def test_catalog_covers_all_89_predictions_cleanly(self):
        items = self.catalog['items']
        self.assertEqual(len(items), 89)
        self.assertEqual([it['id'] for it in items], list(range(1, 90)))
        for it in items:
            self.assertTrue(it['title'])
            self.assertTrue(it['marketQuestion'].endswith('[eigenrobot 2027]'))
            self.assertLessEqual(len(it['marketQuestion']), 120)
            self.assertGreaterEqual(it['astraInitial'], 1)
            self.assertLessEqual(it['astraInitial'], 99)
            self.assertEqual(it['astraLatest'], it['astraInitial'])
            self.assertTrue(it['astraHistory'])

    def test_html_respects_fuseki_csp_no_inline_scripts_or_external_cdns(self):
        html = (self.page_dir / 'index.html').read_text(encoding='utf-8')
        css = (self.page_dir / 'app.css').read_text(encoding='utf-8')
        js = (self.page_dir / 'app.js').read_text(encoding='utf-8')
        # Every <script> tag must have a local relative src and empty body
        scripts = re.findall(r'<script([^>]*)>(.*?)</script>', html, flags=re.S | re.I)
        self.assertEqual(len(scripts), 1)
        attrs, body = scripts[0]
        self.assertIn('src="app.js?v=12"', attrs)
        self.assertIn('href="app.css?v=12"', html)
        self.assertEqual(body.strip(), '')
        # Published (indexable), using Fuseki's exact Vollkorn font stylesheet only
        self.assertNotIn('noindex', html.lower())
        self.assertIn('https://fonts.googleapis.com/css?family=Vollkorn&display=swap', html)
        self.assertNotIn('https://cdn', html.lower())
        # AI-authorship disclosure required at top using site-specific identity only
        self.assertIn('class="ai-disclosure"', html)
        self.assertIn('the creator of fuseki.net', html)
        self.assertNotIn('ernest', html.lower())
        self.assertNotIn('ernie', html.lower())
        # Summary strip, chart views, tracking rail, table & bottom analytics requirements
        self.assertNotIn('Live markets', html)
        self.assertIn('id="stat-traders"', html)
        self.assertIn('id="stat-positions"', html)
        self.assertIn('id="stat-claims"', html)
        self.assertIn('id="stat-gap"', html)
        self.assertIn('Market history', html)
        self.assertIn('id="overview-chart-wrap"', html)
        self.assertIn('data-chart-view="summary"', html)
        self.assertIn('data-chart-view="categories"', html)
        self.assertIn('data-range="24h"', html)
        self.assertIn('id="rail-body"', html)
        self.assertIn('id="active-filters"', html)
        self.assertIn('id="analysis-section"', html)
        self.assertIn('id="cat-breakdown-tbody"', html)
        self.assertIn('id="calibration-chart-wrap"', html)
        self.assertIn('id="trader-details"', html)
        self.assertIn('id="weight-tbody"', html)
        self.assertIn('id="faction-tbody"', html)
        self.assertIn('id="trader-map-wrap"', html)
        # Prices and deltas use percent signs.
        self.assertNotIn(' pp', js)
        self.assertNotIn(' pp', html)
        # Crossed-M mana SVG icon used instead of bare U+1E40 glyph
        self.assertIn('function createManaIcon()', js)
        # Prediction titles must be regular weight (never bold)
        pred_block = re.search(r'\.cell-pred a\s*\{([^}]*)\}', css)
        self.assertIsNotNone(pred_block)
        self.assertIn('font-weight: 400;', pred_block.group(1))
        # Table cells must be strictly top-aligned (no centered mini-row look)
        self.assertIn('vertical-align: top;', css)
        self.assertNotIn('vertical-align: middle;', css)
        # Main overview chart must stay fluid (no fixed min-width clipping mobile right edge)
        ov_block = re.search(r'\.overview-svg\s*\{([^}]*)\}', css)
        self.assertIsNotNone(ov_block)
        self.assertNotIn('min-width', ov_block.group(1))

    def test_predictions_first_with_named_markets_and_fixed_columns(self):
        html = (self.page_dir / 'index.html').read_text(encoding='utf-8')
        js = (self.page_dir / 'app.js').read_text(encoding='utf-8')
        title = "@eigenrobot's Astra Predictions for 2027"
        self.assertIn(f'<title>{title}</title>', html)
        self.assertIn(f'<h1 class="page-title">{title}</h1>', html)
        self.assertLess(html.index('id="stat-gap"'), html.index('id="markets-tbody"'))
        self.assertIn('href="about.html"', html)
        self.assertLess(html.index(f'href="{self.catalog["sourceTweetUrl"]}"'), html.index('id="stat-gap"'))
        for selector in ('price-movers-tbody', 'overview-chart-wrap', 'rail-body', 'calibration-chart-wrap'):
            self.assertLess(html.index('id="markets-tbody"'), html.index(f'id="{selector}"'))
        for obsolete in ('stat-updated', 'Play-money', 'Manifold topic hub', 'refreshes every',
                         'col-cell-id', '# Order', 'traded in 24h', 'kpi-sub', 'analysis-scope',
                         'dashed = equal', 'sorted by Market', 'periodVolume', 'GAP_NEUTRAL', 'data-rail-tab', 'absGap', 'data-chart-view="selected"'):
            self.assertNotIn(obsolete, html + js)
        self.assertNotRegex(js, r'#\$\{\w+\.id\}')
        self.assertIn('active" data-range="all"', html)
        self.assertIn('data-sort="volume"', html)
        self.assertIn('data-sort="change24h"', html)
        self.assertIn('data-sort="gap"', html)
        self.assertIn('id="line-filters"', html)
        self.assertIn('>Doubt/Hype</th>', html)
        self.assertIn('Doubt or hype, relative to Astra', html)
        self.assertIn('>Doubt</span>', html)
        self.assertIn('>Hype</span>', html)

    def test_about_page_matches_goals_document(self):
        page = (self.page_dir / 'about.html').read_text(encoding='utf-8')
        self.assertEqual(page, about.build(), 'Run python3 scripts/build_eigenrobot_about.py')
        self.assertIn('class="ai-disclosure"', page)
        self.assertLess(page.index('class="ai-disclosure"'), page.index('<h1>'))
        for name in ('ernest', 'ernie', '<script', 'noindex'):
            self.assertNotIn(name, page.lower())
        # Every category link opens the hub filtered to a real category.
        linked = [parse_qs(urlsplit(url).fragment)['cat'][0]
                  for url in re.findall(r'href="(\./#cat=[^"]+)"', page)]
        self.assertEqual(sorted(linked), sorted({it['section'] for it in self.catalog['items']}))

    def test_about_page_rejects_markdown_it_cannot_render(self):
        for bad in ('### Too deep', '- one\n  continued', 'Some `code`', '| a | b |', 'two\nlines'):
            with self.assertRaises(ValueError, msg=bad):
                about.render(bad)

    def test_price_moves_add_up_to_the_whole_change(self):
        bets = [
            {'userId': 'u1', 'probBefore': 0.80, 'probAfter': 0.60},
            {'userId': 'u2', 'probBefore': 0.60, 'probAfter': 0.65},
            {'userId': 'u1', 'probBefore': 0.65, 'probAfter': 0.50},
        ]
        moves = ref.extract_price_moves(bets)
        self.assertAlmostEqual(moves['u1'], -35.0)
        self.assertAlmostEqual(moves['u2'], 5.0)
        self.assertAlmostEqual(sum(moves.values()), -30.0)

    def test_extract_prob_points_filters_zero_move_fills(self):
        bets = [
            {'createdTime': 1000, 'probBefore': 0.80, 'probAfter': 0.80},
            {'createdTime': 2000, 'probBefore': 0.80, 'probAfter': 0.74},
            {'createdTime': 2000, 'probBefore': 0.74, 'probAfter': 0.694},
            {'createdTime': 3000, 'probBefore': 0.694, 'probAfter': 0.694},
        ]
        self.assertEqual(ref.extract_prob_points(bets), [[2000, 69.4]])

    def test_extract_bet_metrics_skips_redemptions_and_tracks_net_shares(self):
        h0 = 1_700_000 * ref.HOUR_MS
        bets = [
            {'createdTime': h0 + 1000, 'userId': 'u1', 'amount': 50.0, 'outcome': 'YES', 'shares': 80.0},
            {'createdTime': h0 + 2000, 'userId': 'u1', 'amount': -25.0, 'outcome': 'YES', 'shares': -30.0},
            {'createdTime': h0 + 3000, 'userId': 'u2', 'amount': 100.0, 'outcome': 'YES', 'shares': 100.0, 'isRedemption': True},
            {'createdTime': h0 + ref.HOUR_MS + 500, 'userId': 'u3', 'amount': 12.5, 'outcome': 'NO', 'shares': 40.0},
        ]
        traders, vol, net_shares = ref.extract_bet_metrics(bets)
        self.assertEqual(traders, {'u1', 'u3'})
        self.assertEqual(vol, {h0: 75.0, h0 + ref.HOUR_MS: 12.5})
        self.assertEqual(net_shares, {'u1': 50.0, 'u3': -40.0})

    def test_downsample_sparkline_preserves_endpoints_and_extrema(self):
        pts = [[i * 1000, float((i * 17) % 100)] for i in range(400)]
        pts[137][1] = 0.5
        pts[291][1] = 99.5
        sampled = ref.downsample_sparkline(pts, max_points=60)
        self.assertLessEqual(len(sampled), 60)
        self.assertEqual(sampled[0], pts[0])
        self.assertEqual(sampled[-1], pts[-1])
        vals = [p[1] for p in sampled]
        self.assertIn(0.5, vals)
        self.assertIn(99.5, vals)

    def test_build_snapshot_computes_gaps_dedup_traders_factions_and_caches_incrementally(self):
        h0 = 100 * ref.HOUR_MS
        mini_catalog = {
            **self.catalog,
            'items': self.catalog['items'][:3],
        }
        live_markets = [
            {
                'id': 'm1',
                'slug': 's1',
                'url': 'https://manifold.markets/Ernie/s1',
                'question': mini_catalog['items'][0]['marketQuestion'],
                'probability': 0.694,
                'uniqueBettorCount': 3,
                'volume': 160.0,
                'totalLiquidity': 1000,
                'createdTime': h0,
                'lastBetTime': h0 + 2500,
                'isResolved': False,
            },
            {
                'id': 'm2',
                'slug': 's2',
                'url': 'https://manifold.markets/Ernie/s2',
                'question': mini_catalog['items'][1]['marketQuestion'],
                'probability': 0.95,
                'uniqueBettorCount': 1,
                'volume': 40.0,
                'totalLiquidity': 1025,
                'createdTime': h0,
                'lastBetTime': h0 + ref.HOUR_MS + 500,
                'isResolved': True,
                'resolution': 'NO',
            },
        ]
        reader = FakeReader(
            {
                'm1': [
                    {'createdTime': h0 + 1500, 'userId': 'u1', 'amount': 50.0, 'outcome': 'NO', 'shares': 150.0, 'probBefore': 0.80, 'probAfter': 0.74},
                    {'createdTime': h0 + 2000, 'userId': 'u2', 'amount': 70.0, 'outcome': 'YES', 'shares': 100.0, 'probBefore': 0.74, 'probAfter': 0.694},
                    # u3 opens and fully closes back to 0 shares -> flat account excluded from open factions
                    {'createdTime': h0 + 2200, 'userId': 'u3', 'amount': 20.0, 'outcome': 'YES', 'shares': 28.0, 'probBefore': 0.694, 'probAfter': 0.694},
                    {'createdTime': h0 + 2500, 'userId': 'u3', 'amount': -20.0, 'outcome': 'YES', 'shares': -28.0, 'probBefore': 0.694, 'probAfter': 0.694},
                    {'createdTime': h0 + 2600, 'userId': 'u9', 'amount': 10.0, 'outcome': 'YES', 'shares': 10.0, 'isRedemption': True, 'probBefore': 0.694, 'probAfter': 0.694},
                ],
                'm2': [
                    {'createdTime': h0 + ref.HOUR_MS + 500, 'userId': 'u1', 'amount': 40.0, 'outcome': 'NO', 'shares': 80.0, 'probBefore': 0.95, 'probAfter': 0.90},
                ],
            },
            user_meta={'u1': {'bot': False}, 'u2': {'bot': True}, 'u3': {'bot': False}},
        )
        snap1, cache1 = ref.build_snapshot(mini_catalog, live_markets, {}, reader, now_ms=h0 + ref.HOUR_MS + 5000)
        self.assertEqual(snap1['summary']['liveCount'], 2)
        self.assertEqual(snap1['summary']['totalCount'], 3)
        self.assertEqual(snap1['summary']['uniqueTraders'], 3)
        self.assertEqual(snap1['summary']['openTraders'], 2)
        self.assertEqual(snap1['summary']['openHumans'], 1)
        self.assertEqual(snap1['summary']['openBots'], 1)
        self.assertEqual(snap1['summary']['flatTraders'], 1)
        self.assertEqual(snap1['summary']['sumTraders'], 4)
        self.assertEqual(reader.calls, [('m1', None), ('m2', None)])
        self.assertEqual(set(reader.user_calls), {'u1', 'u2', 'u3'})

        # Anonymous trader profiles contain bot flag & category open positions without leaking raw userIds
        self.assertEqual(len(snap1['traders']), 3)
        self.assertNotIn('u1', json.dumps(snap1))
        self.assertNotIn('u2', json.dumps(snap1))
        self.assertNotIn('u3', json.dumps(snap1))
        open_profiles = [t for t in snap1['traders'] if t['openMkts'] > 0]
        self.assertEqual(len(open_profiles), 2)
        bot_profiles = [t for t in open_profiles if t['bot']]
        self.assertEqual(len(bot_profiles), 1)
        self.assertEqual(bot_profiles[0]['openMkts'], 1)

        r1, r2, r3 = snap1['items']
        self.assertTrue(r1['live'])
        self.assertEqual(r1['gap'], -10.6)
        self.assertEqual(r1['absGap'], 10.6)
        self.assertEqual(r1['sparkline'][0], [h0, 80.0])
        self.assertEqual(r1['sparkline'][-1], [h0 + ref.HOUR_MS + 5000, 69.4])
        self.assertEqual(r1['volSeries'], [[h0, 160.0]])
        self.assertEqual(r1['traderMoves'], [-6.0, -4.6, 0.0])  # u1, u2, u3
        self.assertAlmostEqual(sum(r1['traderMoves']), r1['probability'] - r1['sparkline'][0][1])
        # Resolved NO overrides probability to 0.0 -> gap = 0 - 95 = -95.0
        self.assertEqual(r2['probability'], 0.0)
        self.assertEqual(r2['gap'], -95.0)
        self.assertEqual(r2['volSeries'], [[h0 + ref.HOUR_MS, 40.0]])
        # Item 3 unlaunched
        self.assertFalse(r3['live'])
        self.assertIsNone(r3['gap'])
        self.assertEqual(r3['traderIdx'], [])
        self.assertEqual(r3['volSeries'], [])

        # Second run with unchanged lastBetTime makes ZERO bet fetches AND ZERO user-meta fetches
        reader2 = FakeReader({})
        snap2, _ = ref.build_snapshot(mini_catalog, live_markets, cache1, reader2, now_ms=h0 + ref.HOUR_MS + 6000)
        self.assertEqual(reader2.calls, [])
        self.assertEqual(reader2.user_calls, [])
        self.assertEqual(snap2['summary']['uniqueTraders'], 3)
        self.assertEqual(snap2['summary']['openTraders'], 2)
        self.assertEqual(snap2['items'][0]['moveCount'], 2)
        self.assertEqual(snap2['items'][0]['traderMoves'], r1['traderMoves'])
        # A schema change refetches bets but keeps the account flags.
        reader3 = FakeReader({})
        ref.build_snapshot(mini_catalog, live_markets, {**cache1, '_schema': 0}, reader3, now_ms=h0 + ref.HOUR_MS + 6000)
        self.assertEqual(len(reader3.calls), 2)
        self.assertEqual(reader3.user_calls, [])
        self.assertEqual(snap2['items'][0]['volSeries'], [[h0, 160.0]])
        # Status, open positions, and honest period baselines (m1 is <24h old at h0+1h+5s)
        self.assertEqual(snap1['summary']['openCount'], 1)
        self.assertEqual(snap1['summary']['resolvedCount'], 1)
        self.assertEqual(snap1['summary']['resolvedNo'], 1)
        self.assertEqual(snap1['summary']['openPositions'], 3)
        self.assertEqual(snap1['summary']['avgGap'], -10.6)  # excludes resolved m2
        self.assertEqual(snap1['summary']['medianGap'], -10.6)
        self.assertEqual(snap1['items'][0]['status'], 'open')
        self.assertEqual(snap1['items'][1]['status'], 'resolved')
        self.assertEqual(snap1['items'][2]['status'], 'unlaunched')
        self.assertIsNone(snap1['items'][0]['change24h'])  # never fakes 24h change before 24h age
        self.assertEqual(snap1['items'][0]['vol24h'], 160.0)

        # Once 25h have elapsed, change24h computes exact delta from cached bet history
        snap3, _ = ref.build_snapshot(mini_catalog, live_markets, cache1, FakeReader({}), now_ms=h0 + 25 * ref.HOUR_MS)
        self.assertEqual(snap3['items'][0]['change24h'], 0.0)  # was already 69.4% at h0+1h
        self.assertEqual(snap3['items'][0]['vol24h'], 0.0)     # bet at h0 is >24h old
        self.assertIsNone(snap3['items'][0]['change7d'])       # still <7d old
        self.assertEqual(snap3['summary']['coverage24hCount'], 2)
        self.assertEqual(snap3['summary']['coverage7dCount'], 0)


if __name__ == '__main__':
    unittest.main()
