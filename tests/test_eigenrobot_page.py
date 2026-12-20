"""Tests for the fuseki.net/eigenrobot-2027/ live tracker page and refresher."""
import json
import re
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / 'scripts'))

import refresh_eigenrobot_2027 as ref  # noqa: E402


class FakeReader:
    def __init__(self, bets_by_id: dict[str, list[dict]]):
        self.bets_by_id = bets_by_id
        self.calls: list[tuple[str, int | None]] = []

    def fetch_bets_since(self, contract_id: str, after_time_ms: int | None = None) -> list[dict]:
        self.calls.append((contract_id, after_time_ms))
        bets = self.bets_by_id.get(contract_id, [])
        if after_time_ms is None:
            return list(bets)
        return [b for b in bets if int(b['createdTime']) > int(after_time_ms)]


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
        self.assertIn('src="app.js', attrs)
        self.assertEqual(body.strip(), '')
        # Published (indexable), using Fuseki's exact Vollkorn font stylesheet only
        self.assertNotIn('noindex', html.lower())
        self.assertIn('https://fonts.googleapis.com/css?family=Vollkorn&display=swap', html)
        self.assertNotIn('https://cdn', html.lower())
        # No "pp" terminology; plain "%" only
        self.assertNotIn(' pp', js)
        self.assertNotIn(' pp', html)
        # Table cells must be strictly top-aligned (no centered mini-row look)
        self.assertIn('vertical-align: top;', css)
        self.assertNotIn('vertical-align: middle;', css)

    def test_extract_prob_points_filters_zero_move_fills(self):
        bets = [
            {'createdTime': 1000, 'probBefore': 0.80, 'probAfter': 0.80},
            {'createdTime': 2000, 'probBefore': 0.80, 'probAfter': 0.74},
            {'createdTime': 2000, 'probBefore': 0.74, 'probAfter': 0.694},
            {'createdTime': 3000, 'probBefore': 0.694, 'probAfter': 0.694},
        ]
        self.assertEqual(ref.extract_prob_points(bets), [[2000, 69.4]])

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

    def test_build_snapshot_computes_gaps_and_caches_bets_incrementally(self):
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
                'uniqueBettorCount': 2,
                'volume': 12.4,
                'totalLiquidity': 1000,
                'createdTime': 1000,
                'lastBetTime': 2000,
                'isResolved': False,
            },
            {
                'id': 'm2',
                'slug': 's2',
                'url': 'https://manifold.markets/Ernie/s2',
                'question': mini_catalog['items'][1]['marketQuestion'],
                'probability': 0.95,
                'uniqueBettorCount': 0,
                'volume': 0,
                'totalLiquidity': 1025,
                'createdTime': 1000,
                'lastBetTime': None,
                'isResolved': True,
                'resolution': 'NO',
            },
        ]
        reader = FakeReader({
            'm1': [
                {'createdTime': 1500, 'probBefore': 0.80, 'probAfter': 0.74},
                {'createdTime': 2000, 'probBefore': 0.74, 'probAfter': 0.694},
            ]
        })
        snap1, cache1 = ref.build_snapshot(mini_catalog, live_markets, {}, reader, now_ms=5000)
        self.assertEqual(snap1['summary']['liveCount'], 2)
        self.assertEqual(snap1['summary']['totalCount'], 3)
        self.assertEqual(reader.calls, [('m1', None)])

        r1, r2, r3 = snap1['items']
        self.assertTrue(r1['live'])
        self.assertEqual(r1['gap'], -10.6)
        self.assertEqual(r1['absGap'], 10.6)
        self.assertEqual(r1['sparkline'][0], [1000, 80.0])
        self.assertEqual(r1['sparkline'][-1], [5000, 69.4])
        # Resolved NO overrides probability to 0.0 -> gap = 0 - 95 = -95.0
        self.assertEqual(r2['probability'], 0.0)
        self.assertEqual(r2['gap'], -95.0)
        # Item 3 unlaunched
        self.assertFalse(r3['live'])
        self.assertIsNone(r3['gap'])

        # Second run with unchanged lastBetTime makes ZERO bet fetches
        reader2 = FakeReader({})
        snap2, _ = ref.build_snapshot(mini_catalog, live_markets, cache1, reader2, now_ms=6000)
        self.assertEqual(reader2.calls, [])
        self.assertEqual(snap2['items'][0]['moveCount'], 2)


if __name__ == '__main__':
    unittest.main()
