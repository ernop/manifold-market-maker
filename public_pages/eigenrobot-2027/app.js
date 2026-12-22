'use strict';

(function () {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const HOUR_MS = 3600000;
    const DAY_MS = 24 * HOUR_MS;
    const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
    const GAP_NEUTRAL = 2.0;   // +/- 2% treated as near-even with Astra
    const DELTA_NEUTRAL = 0.5; // +/- 0.5% treated as flat over period
    const STORAGE_PINS_KEY = 'eigenrobot2027_pins_v1';
    const STORAGE_MOBILE_COLS_KEY = 'eigenrobot2027_mobile_cols_v1';

    const COMPARE_PALETTE = [
        '#4338ca', // indigo
        '#0f766e', // teal
        '#b91c1c', // crimson
        '#b45309', // amber
        '#0369a1', // ocean blue
        '#6d28d9', // violet
    ];
    const COMPARE_DASHES = ['', '', '', '', '', '', '6 3', '3 2', '8 3 2 3'];

    const state = {
        data: null,
        lastFetchMs: 0,
        range: '7d',          // '24h' | '7d' | '30d' | 'all'
        statusFilter: 'all',  // 'all' | 'open' | 'resolved'
        chartView: 'summary', // 'summary' | 'categories' | 'selected' | 'all'
        chartMode: 'delta',   // 'delta' (vs. Astra 0%) | 'price' (0-100%)
        railTab: 'movers',    // 'movers' | 'categories'
        mobileCols: 'compact', // 'compact' | 'full'
        pinnedOnly: false,
        pinned: new Set(),
        sorts: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        activePreset: 'absGap',
        acctMode: 'all',      // 'all' | 'humans'
        weightMode: 'logVoice', // 'logVoice' | 'equal' | 'quad' | 'raw'
        sections: new Set(),
        query: '',
        showUnlaunched: false,
        hoveredId: null,
    };

    const PRESETS = {
        absGap: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        movers: [
            { field: 'periodChangeAbs', dir: 'desc' },
            { field: 'periodVolume', dir: 'desc' },
            { field: 'absGap', dir: 'desc' },
        ],
        volume: [
            { field: 'periodVolume', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        traders: [
            { field: 'traders', dir: 'desc' },
            { field: 'volume', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        id: [{ field: 'id', dir: 'asc' }],
    };

    const DEFAULT_DIR = {
        id: 'asc',
        title: 'asc',
        section: 'asc',
        astraLatest: 'desc',
        probability: 'desc',
        absGap: 'desc',
        periodChangeAbs: 'desc',
        traders: 'desc',
        periodVolume: 'desc',
        lastBetTime: 'desc',
    };

    const FACTION_META = [
        {
            key: 'skeptic',
            label: 'Mostly NO (\u22653 mkts)',
            shortLabel: 'Mostly NO',
            color: '#b91c1c',
            desc: '3+ open markets, net open stake >= 88% NO',
        },
        {
            key: 'selective',
            label: 'Mixed (\u22653 mkts)',
            shortLabel: 'Mixed',
            color: '#4338ca',
            desc: '3+ open markets across both YES and NO sides',
        },
        {
            key: 'bull',
            label: 'Mostly YES (\u22653 mkts)',
            shortLabel: 'Mostly YES',
            color: '#0f766e',
            desc: '3+ open markets, net open stake >= 68% YES',
        },
        {
            key: 'focused',
            label: 'Focused (1\u20132 mkts)',
            shortLabel: 'Focused',
            color: '#64748b',
            desc: 'Open positions in 1 or 2 specific claims',
        },
    ];

    const WEIGHT_META = [
        {
            key: 'raw',
            label: 'Raw stake',
            manaSuffix: 'raw',
            title: 'Weighted linearly by open mark-to-market mana at stake (price-setting capital)',
        },
        {
            key: 'quad',
            label: 'Quadratic',
            manaSuffix: 'sqrt',
            title: 'Sum of sqrt(|stake|) per position: 100x larger stake gets 10x weight',
        },
        {
            key: 'logVoice',
            label: 'Log-voice',
            manaSuffix: '',
            title: 'Each trader gets voice log(1 + total open stake), allocated by their own stake share per market',
        },
        {
            key: 'equal',
            label: 'Equal per trader',
            manaSuffix: '',
            title: 'Each active trader gets total voice 1.0, allocated by their own stake share per market',
        },
    ];

    function svgEl(tag, attrs) {
        const el = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            el.setAttribute(k, String(v));
        }
        return el;
    }

    // Crisp Manifold-style crossed-M mana glyph
    function createManaIcon() {
        const svg = svgEl('svg', {
            class: 'mana-sym',
            viewBox: '0 0 14 14',
            'aria-hidden': 'true',
        });
        svg.appendChild(
            svgEl('path', {
                d: 'M2.2 12.2V2.1L7 8.4L11.8 2.1V12.2',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': 1.55,
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
            })
        );
        svg.appendChild(
            svgEl('line', {
                x1: 0.9,
                x2: 13.1,
                y1: 7.4,
                y2: 7.4,
                stroke: 'currentColor',
                'stroke-width': 1.35,
                'stroke-linecap': 'round',
            })
        );
        return svg;
    }

    function appendMana(parent, val) {
        if (val === null || val === undefined || Number.isNaN(val)) {
            parent.textContent = '\u2014';
            return;
        }
        const n = Math.round(Number(val));
        const sr = document.createElement('span');
        sr.className = 'sr-only';
        sr.textContent = '\u1e40';
        parent.appendChild(sr);
        parent.appendChild(createManaIcon());
        parent.appendChild(document.createTextNode(n.toLocaleString('en-US')));
    }

    function fmtManaPlain(val) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        return Math.round(Number(val)).toLocaleString('en-US') + ' mana';
    }

    function fmtPct(val, decimals) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const d = decimals === undefined ? 1 : decimals;
        return Number(val).toFixed(d) + '%';
    }

    function fmtSignedPct(val, decimals) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const d = decimals === undefined ? 1 : decimals;
        const n = Number(val);
        const sign = n > 0 ? '+' : n < 0 ? '\u2212' : '';
        return sign + Math.abs(n).toFixed(d) + '%';
    }

    function fmtTimestamp(iso) {
        if (!iso) return '\u2014';
        const dt = new Date(iso);
        if (Number.isNaN(dt.getTime())) return iso;
        return dt.toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
        });
    }

    function fmtRelativeAge(ms, nowMs) {
        if (!ms) return '\u2014';
        const diff = Math.max(0, (nowMs || Date.now()) - Number(ms));
        const mins = Math.floor(diff / 60000);
        if (mins < 1) return 'just now';
        if (mins < 60) return `${mins}m`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 48) return `${hrs}h`;
        const days = Math.floor(hrs / 24);
        return `${days}d`;
    }

    function fmtHoverDate(ms, spanMs) {
        const dt = new Date(ms);
        if (spanMs <= 14 * DAY_MS) {
            return dt.toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
            });
        }
        return dt.toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    }

    function percentile(sorted, p) {
        if (!sorted.length) return null;
        if (sorted.length === 1) return sorted[0];
        const idx = p * (sorted.length - 1);
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        if (lo === hi) return sorted[lo];
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
    }

    function parseAstraTimeline(item) {
        const hist = Array.isArray(item.astraHistory) ? item.astraHistory : [];
        const pts = [];
        for (let i = 0; i < hist.length; i++) {
            const h = hist[i];
            const val = Number(h.value);
            if (Number.isNaN(val)) continue;
            const parsed = h.date ? Date.parse(`${h.date}T12:00:00Z`) : 0;
            pts.push([i === 0 ? 0 : (Number.isNaN(parsed) ? 0 : parsed), val]);
        }
        if (!pts.length) {
            pts.push([0, Number(item.astraInitial ?? item.astraLatest ?? 50)]);
        }
        pts.sort((a, b) => a[0] - b[0]);
        return pts;
    }

    function astraAt(item, ts) {
        const pts = item._astraPts;
        if (!pts || !pts.length) return Number(item.astraLatest);
        let val = pts[0][1];
        for (let i = 1; i < pts.length; i++) {
            if (pts[i][0] > ts) break;
            val = pts[i][1];
        }
        return val;
    }

    // Evaluate a market's step-after probability at time t (returns null before market creation)
    function sampleStepAt(pts, t) {
        if (!pts || !pts.length || t < pts[0][0]) return null;
        let val = pts[0][1];
        for (let i = 1; i < pts.length; i++) {
            if (pts[i][0] > t) break;
            val = pts[i][1];
        }
        return val;
    }

    function enrichSnapshot(data) {
        if (!data || !Array.isArray(data.items)) return data;
        for (const it of data.items) {
            it._astraPts = parseAstraTimeline(it);
        }
        return data;
    }

    // Persistence: localStorage + URL hash
    function loadSavedPrefs() {
        try {
            const rawPins = localStorage.getItem(STORAGE_PINS_KEY);
            if (rawPins) {
                const arr = JSON.parse(rawPins);
                if (Array.isArray(arr)) {
                    for (const v of arr) {
                        const n = Number(v);
                        if (Number.isInteger(n) && n >= 1 && n <= 89) state.pinned.add(n);
                    }
                }
            }
            const mCols = localStorage.getItem(STORAGE_MOBILE_COLS_KEY);
            if (mCols === 'compact' || mCols === 'full') state.mobileCols = mCols;
        } catch (_) {
            // Storage unavailable in private browsing
        }
    }

    function savePinsLocal() {
        try {
            localStorage.setItem(STORAGE_PINS_KEY, JSON.stringify(Array.from(state.pinned).sort((a, b) => a - b)));
        } catch (_) {
            // Ignore storage quota errors
        }
    }

    function saveMobileColsLocal() {
        try {
            localStorage.setItem(STORAGE_MOBILE_COLS_KEY, state.mobileCols);
        } catch (_) {
            // Ignore
        }
    }

    function loadStateFromHash() {
        const raw = (window.location.hash || '').replace(/^#/, '');
        if (!raw) return;
        const params = new URLSearchParams(raw);
        const range = params.get('range');
        if (['24h', '7d', '30d', 'all'].includes(range)) state.range = range;
        const view = params.get('view');
        if (['summary', 'categories', 'selected', 'all'].includes(view)) state.chartView = view;
        const scale = params.get('scale');
        if (['delta', 'price'].includes(scale)) state.chartMode = scale;
        const st = params.get('status');
        if (['all', 'open', 'resolved'].includes(st)) state.statusFilter = st;
        const rail = params.get('rail');
        if (['movers', 'categories'].includes(rail)) state.railTab = rail;
        const cat = params.get('cat');
        if (cat) {
            state.sections.clear();
            for (const c of cat.split(',').map((s) => s.trim()).filter(Boolean)) {
                state.sections.add(c);
            }
        }
        if (params.has('pin')) {
            state.pinned.clear();
            const pinStr = params.get('pin') || '';
            for (const p of pinStr.split(',')) {
                const n = Number(p);
                if (Number.isInteger(n) && n >= 1 && n <= 89) state.pinned.add(n);
            }
        }
        const q = params.get('q');
        if (q) {
            state.query = q;
            const input = document.getElementById('text-filter');
            if (input) input.value = q;
        }
        const sort = params.get('sort');
        if (sort && PRESETS[sort]) {
            state.activePreset = sort;
            state.sorts = PRESETS[sort].map((s) => ({ ...s }));
        }
    }

    function syncHashFromState() {
        const params = new URLSearchParams();
        if (state.range !== '7d') params.set('range', state.range);
        if (state.chartView !== 'summary') params.set('view', state.chartView);
        if (state.chartMode !== 'delta') params.set('scale', state.chartMode);
        if (state.statusFilter !== 'all') params.set('status', state.statusFilter);
        if (state.railTab !== 'movers') params.set('rail', state.railTab);
        if (state.sections.size > 0) {
            params.set('cat', Array.from(state.sections).sort((a, b) => a.localeCompare(b)).join(','));
        }
        if (state.pinned.size > 0) {
            params.set('pin', Array.from(state.pinned).sort((a, b) => a - b).join(','));
        }
        if (state.query.trim()) params.set('q', state.query.trim());
        if (state.activePreset && state.activePreset !== 'absGap') params.set('sort', state.activePreset);
        const nextHash = params.toString() ? '#' + params.toString() : '';
        if (window.location.hash !== nextHash) {
            try {
                history.replaceState(null, '', nextHash || window.location.pathname + window.location.search);
            } catch (_) {
                // Ignore history restrictions on file://
            }
        }
    }

    // Active period descriptor (never fabricates a 7d/30d delta when baselines don't exist yet)
    function getPeriodSpec(items) {
        const pool = items || (state.data ? state.data.items.filter((i) => i.live) : []);
        const has7d = pool.some((it) => it.change7d !== null && it.change7d !== undefined);
        const has30d = pool.some((it) => it.change30d !== null && it.change30d !== undefined);

        if (state.range === '24h') {
            return {
                range: '24h',
                deltaKey: 'change24h',
                deltaLabel: '24h',
                volKey: 'vol24h',
                volLabel: '24h vol',
                kpiVolLabel: '24h volume',
                baselineNote: '',
            };
        }
        if (state.range === '7d') {
            return {
                range: '7d',
                deltaKey: has7d ? 'change7d' : 'change24h',
                deltaLabel: has7d ? '7d' : '24h',
                volKey: 'vol7d',
                volLabel: '7d vol',
                kpiVolLabel: '7d volume',
                baselineNote: has7d ? '' : '24h moves shown (markets < 7d old)',
            };
        }
        if (state.range === '30d') {
            return {
                range: '30d',
                deltaKey: has30d ? 'change30d' : has7d ? 'change7d' : 'change24h',
                deltaLabel: has30d ? '30d' : has7d ? '7d' : '24h',
                volKey: 'vol30d',
                volLabel: '30d vol',
                kpiVolLabel: '30d volume',
                baselineNote: has30d ? '' : has7d ? '7d moves shown (markets < 30d old)' : '24h moves shown (markets < 7d old)',
            };
        }
        return {
            range: 'all',
            deltaKey: 'change24h',
            deltaLabel: '24h',
            volKey: 'volume',
            volLabel: 'Volume',
            kpiVolLabel: 'All-time volume',
            baselineNote: '',
        };
    }

    function getChartWindow(liveItems) {
        const nowMs = (state.data && state.data.generatedAtMs) || Date.now();
        let minStart = Infinity;
        for (const it of liveItems) {
            if (it.sparkline && it.sparkline.length) {
                if (it.sparkline[0][0] < minStart) minStart = it.sparkline[0][0];
            } else if (it.createdTime && it.createdTime < minStart) {
                minStart = it.createdTime;
            }
        }
        if (!Number.isFinite(minStart)) minStart = nowMs - DAY_MS;

        let tMin = minStart;
        if (state.range === '24h') {
            tMin = nowMs - DAY_MS;
        } else if (state.range === '7d') {
            tMin = Math.max(minStart, nowMs - 7 * DAY_MS);
        } else if (state.range === '30d') {
            tMin = Math.max(minStart, nowMs - 30 * DAY_MS);
        }
        const tMax = Math.max(tMin + HOUR_MS, nowMs);
        return { tMin, tMax, tSpan: tMax - tMin };
    }

    // Calendar-aligned X-axis ticks (zero duplicate date labels)
    function buildTimeTicks(tMin, tMax, plotW) {
        const span = Math.max(HOUR_MS, tMax - tMin);
        const maxTicks = Math.max(4, Math.min(7, Math.floor(plotW / 72)));
        const ticks = [];

        if (span <= 36 * HOUR_MS) {
            const hourSteps = [2, 3, 4, 6, 8, 12];
            let stepHrs = 6;
            for (const s of hourSteps) {
                if (span / (s * HOUR_MS) <= maxTicks) {
                    stepHrs = s;
                    break;
                }
            }
            const startDt = new Date(tMin);
            startDt.setMinutes(0, 0, 0);
            const rem = startDt.getHours() % stepHrs;
            if (rem !== 0 || startDt.getTime() < tMin) {
                startDt.setHours(startDt.getHours() + (stepHrs - rem));
            }
            let prevDay = '';
            for (let ts = startDt.getTime(); ts <= tMax; ts += stepHrs * HOUR_MS) {
                const dt = new Date(ts);
                const dayKey = `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
                const label = dayKey !== prevDay
                    ? dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' })
                    : dt.toLocaleString(undefined, { hour: 'numeric' });
                prevDay = dayKey;
                ticks.push({ ts, label });
            }
        } else if (span <= 65 * DAY_MS) {
            const daySteps = [1, 2, 3, 5, 7, 14];
            let stepDays = 1;
            for (const s of daySteps) {
                if (span / (s * DAY_MS) <= maxTicks) {
                    stepDays = s;
                    break;
                }
            }
            const dt = new Date(tMin);
            dt.setHours(0, 0, 0, 0);
            if (dt.getTime() < tMin) dt.setDate(dt.getDate() + 1);
            while (dt.getTime() <= tMax) {
                const ts = dt.getTime();
                ticks.push({
                    ts,
                    label: dt.toLocaleString(undefined, { month: 'short', day: 'numeric' }),
                });
                dt.setDate(dt.getDate() + stepDays);
            }
        } else {
            const monthSteps = [1, 2, 3];
            let stepMonths = 1;
            for (const s of monthSteps) {
                if (span / (s * 30 * DAY_MS) <= maxTicks) {
                    stepMonths = s;
                    break;
                }
            }
            const dt = new Date(tMin);
            dt.setDate(1);
            dt.setHours(0, 0, 0, 0);
            if (dt.getTime() < tMin) dt.setMonth(dt.getMonth() + 1);
            while (dt.getTime() <= tMax) {
                const ts = dt.getTime();
                ticks.push({
                    ts,
                    label: dt.toLocaleString(undefined, { month: 'short', year: dt.getMonth() === 0 ? '2-digit' : undefined }),
                });
                dt.setMonth(dt.getMonth() + stepMonths);
            }
        }

        if (ticks.length < 2) {
            return [
                { ts: tMin, label: new Date(tMin).toLocaleString(undefined, { month: 'short', day: 'numeric' }) },
                { ts: tMax, label: new Date(tMax).toLocaleString(undefined, { month: 'short', day: 'numeric' }) },
            ];
        }
        return ticks;
    }

    // Adaptive volume binning so bars stay legible from 24h through 12 months
    function buildVolumeBins(items, tMin, tMax, plotW) {
        const span = Math.max(HOUR_MS, tMax - tMin);
        const candidates = [
            { ms: HOUR_MS, label: 'Vol/hr' },
            { ms: 2 * HOUR_MS, label: 'Vol/2h' },
            { ms: 4 * HOUR_MS, label: 'Vol/4h' },
            { ms: 6 * HOUR_MS, label: 'Vol/6h' },
            { ms: 12 * HOUR_MS, label: 'Vol/12h' },
            { ms: DAY_MS, label: 'Vol/day' },
            { ms: 7 * DAY_MS, label: 'Vol/wk' },
        ];
        const maxBins = Math.max(10, Math.floor(plotW / 8));
        let chosen = candidates[candidates.length - 1];
        for (const c of candidates) {
            if (span / c.ms <= maxBins) {
                chosen = c;
                break;
            }
        }
        const map = new Map();
        for (const it of items) {
            for (const [bMs, amt] of it.volSeries || []) {
                if (bMs + HOUR_MS < tMin || bMs > tMax) continue;
                const key = Math.floor(bMs / chosen.ms) * chosen.ms;
                map.set(key, (map.get(key) || 0) + Number(amt));
            }
        }
        const bins = Array.from(map.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([ts, vol]) => ({ ts, vol }));
        return { binMs: chosen.ms, label: chosen.label, bins };
    }

    function buildStepPath(coords) {
        const parts = [];
        for (let i = 0; i < coords.length; i++) {
            const [x, y] = coords[i];
            if (i === 0) {
                parts.push(`M${x.toFixed(1)},${y.toFixed(1)}`);
            } else {
                const prevY = coords[i - 1][1];
                parts.push(`L${x.toFixed(1)},${prevY.toFixed(1)}`);
                parts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
            }
        }
        return parts.join(' ');
    }

    function extractWindowSeries(item, tMin, tMax) {
        const pts = item.sparkline || [];
        if (!pts.length) return [];
        const firstTs = pts[0][0];
        if (firstTs > tMax) return [];
        const startTs = Math.max(tMin, firstTs);
        const startVal = sampleStepAt(pts, startTs);
        if (startVal === null) return [];
        const out = [[startTs, startVal]];
        for (const [ts, val] of pts) {
            if (ts <= startTs) continue;
            if (ts > tMax) break;
            out.push([ts, val]);
        }
        const lastVal = out[out.length - 1][1];
        if (out[out.length - 1][0] < tMax) {
            out.push([tMax, lastVal]);
        }
        return out;
    }

    // Per-row sparkline synced to the active time window with Astra's number pinned inside
    function buildSparkline(item, tMin, tMax) {
        const W = 128;
        const H = 26;
        const LABEL_W = 28;
        const PAD_R = 4;
        const PAD_Y = 3;
        const plotX0 = LABEL_W;
        const plotX1 = W - PAD_R;
        const innerW = plotX1 - plotX0;
        const innerH = H - PAD_Y * 2;
        const span = Math.max(HOUR_MS, tMax - tMin);

        const xFor = (ts) => plotX0 + Math.max(0, Math.min(1, (ts - tMin) / span)) * innerW;
        const yFor = (pct) => PAD_Y + innerH * (1 - Math.max(0, Math.min(100, Number(pct))) / 100);

        const svg = svgEl('svg', {
            class: 'sparkline',
            width: W,
            height: H,
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': item.live
                ? `Market history: Astra ${item.astraLatest}%, now ${item.probability}%`
                : `Astra ${item.astraLatest}%, not yet live`,
        });

        for (const level of [0, 50, 100]) {
            svg.appendChild(
                svgEl('line', {
                    x1: plotX0,
                    x2: plotX1,
                    y1: yFor(level).toFixed(1),
                    y2: yFor(level).toFixed(1),
                    stroke: level === 50 ? '#e5ebf1' : '#f1f4f8',
                    'stroke-width': 1,
                })
            );
        }

        const astraYNum = yFor(item.astraLatest);
        const astraY = astraYNum.toFixed(1);

        const labelY = Math.max(8, Math.min(H - 2, astraYNum + 3));
        const astraTxt = svgEl('text', {
            x: (plotX0 - 5).toFixed(1),
            y: labelY.toFixed(1),
            'text-anchor': 'end',
            'font-size': 8.5,
            'font-weight': 600,
            fill: '#b45309',
        });
        astraTxt.textContent = `${Math.round(item.astraLatest)}%`;
        svg.appendChild(astraTxt);

        const winPts = item.live ? extractWindowSeries(item, tMin, tMax) : [];
        if (winPts.length >= 2) {
            const coords = winPts.map(([ts, pct]) => [xFor(ts), yFor(pct)]);
            const strokeColor =
                item.gap <= -GAP_NEUTRAL ? '#b91c1c' : item.gap >= GAP_NEUTRAL ? '#0f766e' : '#475569';
            const fillColor =
                item.gap <= -GAP_NEUTRAL
                    ? 'rgba(185, 28, 28, 0.12)'
                    : item.gap >= GAP_NEUTRAL
                        ? 'rgba(15, 118, 110, 0.13)'
                        : 'none';
            const lineD = buildStepPath(coords);

            if (fillColor !== 'none') {
                const firstX = coords[0][0].toFixed(1);
                const lastX = coords[coords.length - 1][0].toFixed(1);
                svg.appendChild(
                    svgEl('path', {
                        d: `${lineD} L${lastX},${astraY} L${firstX},${astraY} Z`,
                        fill: fillColor,
                    })
                );
            }

            svg.appendChild(
                svgEl('line', {
                    x1: plotX0,
                    x2: plotX1,
                    y1: astraY,
                    y2: astraY,
                    stroke: '#d97706',
                    'stroke-opacity': 0.85,
                    'stroke-width': 1.15,
                    'stroke-dasharray': '3 2',
                })
            );

            svg.appendChild(
                svgEl('path', {
                    d: lineD,
                    fill: 'none',
                    stroke: strokeColor,
                    'stroke-width': 1.55,
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round',
                })
            );

            const [endX, endY] = coords[coords.length - 1];
            svg.appendChild(
                svgEl('circle', {
                    cx: endX.toFixed(1),
                    cy: endY.toFixed(1),
                    r: 2.1,
                    fill: strokeColor,
                })
            );
        } else {
            svg.appendChild(
                svgEl('line', {
                    x1: plotX0,
                    x2: plotX1,
                    y1: astraY,
                    y2: astraY,
                    stroke: '#d97706',
                    'stroke-opacity': 0.6,
                    'stroke-width': 1.15,
                    'stroke-dasharray': '3 2',
                })
            );
        }

        const dSize = 2.4;
        svg.appendChild(
            svgEl('polygon', {
                points: `${plotX0},${(astraYNum - dSize).toFixed(1)} ${(plotX0 + dSize).toFixed(1)},${astraY} ${plotX0},${(astraYNum + dSize).toFixed(1)} ${(plotX0 - dSize).toFixed(1)},${astraY}`,
                fill: '#d97706',
            })
        );

        const titleEl = svgEl('title');
        if (item.live) {
            const vals = winPts.map((p) => p[1]);
            const lo = vals.length ? Math.min(...vals) : item.probability;
            const hi = vals.length ? Math.max(...vals) : item.probability;
            titleEl.textContent =
                `Market history (${state.range}) \u2014 Astra: ${item.astraLatest}% | Market: ${item.probability}% ` +
                `(window range ${lo.toFixed(1)}%\u2013${hi.toFixed(1)}%, ${item.moveCount || 0} moves)`;
        } else {
            titleEl.textContent = `Astra: ${item.astraLatest}% (not yet launched on Manifold)`;
        }
        svg.appendChild(titleEl);
        return svg;
    }

    function getSpotlightItems(liveItems, period) {
        if (state.pinned.size > 0) {
            const pinnedList = liveItems.filter((it) => state.pinned.has(it.id));
            if (pinnedList.length) return { items: pinnedList, mode: 'pinned' };
        }
        const withDelta = liveItems
            .filter((it) => it[period.deltaKey] !== null && it[period.deltaKey] !== undefined && Math.abs(it[period.deltaKey]) >= DELTA_NEUTRAL)
            .sort((a, b) => Math.abs(b[period.deltaKey]) - Math.abs(a[period.deltaKey]) || Number(b.volume || 0) - Number(a.volume || 0));
        if (withDelta.length) {
            return { items: withDelta.slice(0, 5), mode: 'movers' };
        }
        const byGap = liveItems
            .slice()
            .sort((a, b) => Number(b.absGap || 0) - Number(a.absGap || 0));
        return { items: byGap.slice(0, 5), mode: 'gap' };
    }

    function computeCohortSeries(liveItems, tMin, tMax, sampleN, isDelta) {
        const samples = [];
        const span = Math.max(HOUR_MS, tMax - tMin);
        for (let i = 0; i <= sampleN; i++) {
            const ts = tMin + (span * i) / sampleN;
            const vals = [];
            const astras = [];
            for (const it of liveItems) {
                const v = sampleStepAt(it.sparkline, ts);
                if (v === null) continue;
                const aVal = astraAt(it, ts);
                vals.push(isDelta ? v - aVal : v);
                astras.push(aVal);
            }
            if (!vals.length) continue;
            vals.sort((a, b) => a - b);
            astras.sort((a, b) => a - b);
            samples.push({
                ts,
                n: vals.length,
                p10: percentile(vals, 0.1),
                p25: percentile(vals, 0.25),
                p50: percentile(vals, 0.5),
                p75: percentile(vals, 0.75),
                p90: percentile(vals, 0.9),
                astraMed: percentile(astras, 0.5),
            });
        }
        return samples;
    }

    // Greedy vertical label de-overlap for right-edge direct annotations
    function layoutEdgeLabels(entries, yTop, yBot, minGap) {
        const sorted = entries.slice().sort((a, b) => a.y - b.y);
        for (let i = 0; i < sorted.length; i++) {
            sorted[i].ly = Math.max(yTop, Math.min(yBot, sorted[i].y));
            if (i > 0 && sorted[i].ly - sorted[i - 1].ly < minGap) {
                sorted[i].ly = sorted[i - 1].ly + minGap;
            }
        }
        if (sorted.length && sorted[sorted.length - 1].ly > yBot) {
            sorted[sorted.length - 1].ly = yBot;
            for (let i = sorted.length - 2; i >= 0; i--) {
                if (sorted[i + 1].ly - sorted[i].ly < minGap) {
                    sorted[i].ly = Math.max(yTop, sorted[i + 1].ly - minGap);
                }
            }
        }
        return sorted;
    }

    function renderChartLegend(mode, spotMode, volLabel) {
        const el = document.getElementById('overview-legend');
        if (!el) return;
        el.textContent = '';

        const items = [];
        if (state.chartView === 'summary') {
            items.push({ cls: 'leg-line leg-median', txt: 'Median' });
            items.push({ cls: 'leg-swatch leg-iqr', txt: 'Middle 50% (IQR)' });
            items.push({ cls: 'leg-line leg-astra-dash', txt: 'Astra' });
            if (spotMode === 'movers') {
                items.push({ cls: 'leg-line leg-pos', txt: 'Top mover up' });
                items.push({ cls: 'leg-line leg-neg', txt: 'Top mover down' });
            } else if (spotMode === 'pinned') {
                items.push({ cls: 'leg-line leg-pos', txt: 'Pinned claims' });
            }
            if (volLabel) items.push({ cls: 'leg-bar leg-vol', txt: volLabel });
        } else if (state.chartView === 'categories') {
            items.push({ cls: 'leg-line leg-median', txt: 'Category median' });
            items.push({ cls: 'leg-swatch leg-iqr', txt: 'Middle 50%' });
            items.push({ cls: 'leg-line leg-astra-dash', txt: 'Astra' });
        } else if (state.chartView === 'selected') {
            items.push({ cls: 'leg-line leg-astra-dash', txt: state.chartMode === 'delta' ? 'Astra (0%)' : 'Astra guides' });
            if (volLabel) items.push({ cls: 'leg-bar leg-vol', txt: volLabel });
        } else {
            items.push({ cls: 'leg-line leg-median', txt: 'Median' });
            items.push({ cls: 'leg-line leg-pos', txt: 'Above Astra (\u22652%)' });
            items.push({ cls: 'leg-line leg-neg', txt: 'Below Astra (\u22652%)' });
            if (volLabel) items.push({ cls: 'leg-bar leg-vol', txt: volLabel });
        }

        for (const it of items) {
            const span = document.createElement('span');
            span.className = 'leg-item';
            const mark = document.createElement('span');
            mark.className = it.cls;
            span.appendChild(mark);
            span.appendChild(document.createTextNode(it.txt));
            el.appendChild(span);
        }
    }

    function renderSelectedTray(items, paletteColors, period) {
        const tray = document.getElementById('selected-tray');
        if (!tray) return;
        const showTray = state.chartView === 'selected' || state.pinned.size > 0;
        if (!showTray || !items.length) {
            tray.hidden = true;
            tray.textContent = '';
            return;
        }
        tray.hidden = false;
        tray.textContent = '';

        const header = document.createElement('span');
        header.className = 'filter-chip-label';
        header.textContent = state.pinned.size > 0 ? 'Pinned:' : 'Previewing top movers:';
        tray.appendChild(header);

        items.forEach((it, idx) => {
            const pill = document.createElement('span');
            pill.className = 'pin-pill';
            const sw = document.createElement('span');
            sw.className = 'pin-swatch';
            sw.style.background = paletteColors[idx] || '#4338ca';
            pill.appendChild(sw);

            const txt = document.createElement('span');
            txt.className = 'pin-pill-title';
            const dVal = it[period.deltaKey];
            const dStr = dVal !== null && dVal !== undefined ? ` (${fmtSignedPct(dVal, 1)})` : '';
            txt.textContent = `#${it.id} ${it.displayTitle || it.title} \u00b7 ${fmtPct(it.probability, 1)}${dStr}`;
            txt.title = `#${it.id} ${it.displayTitle || it.title} \u2014 Astra ${Math.round(it.astraLatest)}%, Market ${fmtPct(it.probability, 1)}`;
            pill.appendChild(txt);

            if (state.pinned.has(it.id)) {
                const rm = document.createElement('button');
                rm.type = 'button';
                rm.className = 'pin-pill-x';
                rm.title = `Unpin #${it.id}`;
                rm.textContent = '\u00d7';
                rm.addEventListener('click', () => togglePin(it.id));
                pill.appendChild(rm);
            }
            tray.appendChild(pill);
        });

        if (state.pinned.size > 1) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'filter-clear-btn';
            clr.textContent = 'Clear pins';
            clr.addEventListener('click', () => {
                state.pinned.clear();
                state.pinnedOnly = false;
                savePinsLocal();
                renderAll();
            });
            tray.appendChild(clr);
        }
    }

    function renderCategoriesSmallMultiples(allLive, win, period) {
        const wrap = document.getElementById('overview-chart-wrap');
        const readout = document.getElementById('overview-readout');
        const isDelta = state.chartMode === 'delta';

        const bySec = new Map();
        for (const it of allLive) {
            if (it.isResolved && state.statusFilter === 'open') continue;
            if (!bySec.has(it.section)) bySec.set(it.section, []);
            bySec.get(it.section).push(it);
        }
        const groups = Array.from(bySec.entries())
            .map(([sec, list]) => {
                const gaps = list.map((i) => Number(i.gap || 0)).sort((a, b) => a - b);
                const deltas = list
                    .map((i) => i[period.deltaKey])
                    .filter((v) => v !== null && v !== undefined);
                const medGap = percentile(gaps, 0.5);
                const avgDelta = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : null;
                return { sec, list, medGap, avgDelta };
            })
            .sort((a, b) => (a.medGap ?? 0) - (b.medGap ?? 0));

        renderChartLegend('categories', '', '');
        if (readout) {
            readout.classList.remove('has-hover');
            readout.textContent = isDelta
                ? 'Eight categories on a shared scale (median Market \u2212 Astra + middle 50% band). Selecting a category filters the page.'
                : 'Eight categories on a shared 0%\u2013100% scale (median probability + middle 50% band vs. median Astra).';
        }
        renderSelectedTray([], [], period);

        let yMin = 0;
        let yMax = 100;
        if (isDelta) {
            yMin = -50;
            yMax = 30;
            for (const g of groups) {
                for (const it of g.list) {
                    for (const [ts, pct] of extractWindowSeries(it, win.tMin, win.tMax)) {
                        const diff = pct - astraAt(it, ts);
                        if (diff < yMin) yMin = Math.max(-100, Math.floor(diff / 10) * 10);
                        if (diff > yMax) yMax = Math.min(100, Math.ceil(diff / 10) * 10);
                    }
                }
            }
        }

        const grid = document.createElement('div');
        grid.className = 'cat-multiples';

        for (const g of groups) {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'cat-tile' + (state.sections.has(g.sec) ? ' cat-tile-active' : '');
            tile.title = state.sections.has(g.sec) ? `Remove ${g.sec} filter` : `Filter by ${g.sec}`;
            tile.addEventListener('click', () => toggleSection(g.sec));

            const top = document.createElement('div');
            top.className = 'cat-tile-top';
            const name = document.createElement('span');
            name.className = 'cat-tile-name';
            name.textContent = g.sec;
            const nEl = document.createElement('span');
            nEl.className = 'cat-tile-n';
            nEl.textContent = String(g.list.length);
            top.appendChild(name);
            top.appendChild(nEl);
            tile.appendChild(top);

            const nums = document.createElement('div');
            nums.className = 'cat-tile-nums';
            const gapEl = document.createElement('span');
            gapEl.className = g.medGap <= -GAP_NEUTRAL ? 'gap-neg' : g.medGap >= GAP_NEUTRAL ? 'gap-pos' : 'gap-zero';
            gapEl.textContent = fmtSignedPct(g.medGap, 1);
            const delEl = document.createElement('span');
            delEl.className = g.avgDelta === null
                ? 'cell-muted'
                : g.avgDelta <= -DELTA_NEUTRAL
                    ? 'gap-neg'
                    : g.avgDelta >= DELTA_NEUTRAL
                        ? 'gap-pos'
                        : 'gap-zero';
            delEl.textContent = g.avgDelta === null ? '\u2014' : `${period.deltaLabel} ${fmtSignedPct(g.avgDelta, 1)}`;
            nums.appendChild(gapEl);
            nums.appendChild(delEl);
            tile.appendChild(nums);

            const W = 180;
            const H = 74;
            const PL = 24;
            const PR = 6;
            const PT = 6;
            const PB = 14;
            const pw = W - PL - PR;
            const ph = H - PT - PB;
            const xFor = (ts) => PL + ((ts - win.tMin) / win.tSpan) * pw;
            const yFor = (val) => PT + ph * (1 - (Math.max(yMin, Math.min(yMax, val)) - yMin) / (yMax - yMin));

            const svg = svgEl('svg', {
                viewBox: `0 0 ${W} ${H}`,
                'aria-hidden': 'true',
            });

            const refVal = isDelta ? 0 : 50;
            const refY = yFor(refVal);
            svg.appendChild(
                svgEl('line', {
                    x1: PL,
                    x2: W - PR,
                    y1: refY.toFixed(1),
                    y2: refY.toFixed(1),
                    stroke: isDelta ? '#d97706' : '#e5e9f0',
                    'stroke-width': isDelta ? 1.15 : 1,
                    'stroke-dasharray': isDelta ? '3 2' : '',
                })
            );

            for (const tk of isDelta ? [yMin, 0] : [0, 50, 100]) {
                const ty = yFor(tk);
                const lbl = svgEl('text', {
                    x: PL - 3,
                    y: (ty + 3).toFixed(1),
                    'text-anchor': 'end',
                    'font-size': 8,
                    fill: isDelta && tk === 0 ? '#b45309' : '#808b99',
                });
                lbl.textContent = isDelta ? (tk === 0 ? '0' : `${tk}`) : `${tk}`;
                svg.appendChild(lbl);
            }

            const samples = computeCohortSeries(g.list, win.tMin, win.tMax, 36, isDelta);
            if (samples.length >= 2) {
                const iqrTop = samples.map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p75).toFixed(1)}`).join(' L');
                const iqrBot = samples.slice().reverse().map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p25).toFixed(1)}`).join(' L');
                svg.appendChild(
                    svgEl('path', {
                        d: `M${iqrTop} L${iqrBot} Z`,
                        fill: 'rgba(71, 85, 105, 0.16)',
                    })
                );

                if (!isDelta) {
                    const aD = samples
                        .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.astraMed).toFixed(1)}`)
                        .join(' ');
                    svg.appendChild(
                        svgEl('path', {
                            d: aD,
                            fill: 'none',
                            stroke: '#d97706',
                            'stroke-width': 1.1,
                            'stroke-dasharray': '3 2',
                        })
                    );
                }

                const medColor = g.medGap <= -GAP_NEUTRAL ? '#b91c1c' : g.medGap >= GAP_NEUTRAL ? '#0f766e' : '#111111';
                const mD = samples
                    .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.p50).toFixed(1)}`)
                    .join(' ');
                svg.appendChild(
                    svgEl('path', {
                        d: mD,
                        fill: 'none',
                        stroke: medColor,
                        'stroke-width': 1.8,
                        'stroke-linejoin': 'round',
                    })
                );
            }

            tile.appendChild(svg);
            grid.appendChild(tile);
        }

        wrap.appendChild(grid);
    }

    function renderOverviewChart(visibleAll) {
        const wrap = document.getElementById('overview-chart-wrap');
        const titleEl = document.getElementById('overview-title');
        const scopeEl = document.getElementById('overview-scope');
        const readout = document.getElementById('overview-readout');
        if (!wrap) return;

        const liveItems = visibleAll.filter((it) => it.live && it.sparkline && it.sparkline.length >= 2);
        const period = getPeriodSpec(liveItems);
        const isDelta = state.chartMode === 'delta';

        if (state.chartView === 'categories') {
            titleEl.textContent = isDelta ? 'Categories vs. Astra' : 'Category probabilities';
        } else if (state.chartView === 'selected') {
            titleEl.textContent = state.pinned.size > 0 ? 'Pinned claims comparison' : 'Top recent movers comparison';
        } else if (state.chartView === 'all') {
            titleEl.textContent = isDelta ? 'All lines vs. Astra' : 'All market probabilities';
        } else {
            titleEl.textContent = isDelta ? 'Market vs. Astra over time' : 'Market probability over time';
        }

        if (scopeEl) {
            const catText = state.sections.size === 1
                ? ` \u00b7 ${Array.from(state.sections)[0]}`
                : state.sections.size > 1
                    ? ` \u00b7 ${state.sections.size} categories`
                    : '';
            scopeEl.textContent = `${liveItems.length} claims${catText} \u00b7 ${state.range}`;
        }

        wrap.textContent = '';
        if (!liveItems.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = 'No live markets match the current filter.';
            wrap.appendChild(empty);
            renderSelectedTray([], [], period);
            return;
        }

        const win = getChartWindow(liveItems);

        if (state.chartView === 'categories') {
            const allLive = state.data.items.filter((it) => it.live && it.sparkline && it.sparkline.length >= 2);
            renderCategoriesSmallMultiples(allLive, win, period);
            return;
        }

        // Responsive SVG dimensions matched to real container pixel width (zero mobile clipping!)
        const measuredW = Math.round(wrap.clientWidth || 760);
        const W = Math.max(300, Math.min(920, measuredW));
        const narrow = W < 520;
        const showEdgeLabels = !narrow && (state.chartView === 'summary' || state.chartView === 'selected');

        const PAD_L = narrow ? 38 : 46;
        const PAD_R = showEdgeLabels ? 86 : 16;
        const PLOT_T = 14;
        const PLOT_H = narrow ? 172 : 226;
        const PLOT_B = PLOT_T + PLOT_H;
        const VOL_GAP = 22;
        const VOL_T = PLOT_B + VOL_GAP;
        const VOL_H = 38;
        const VOL_B = VOL_T + VOL_H;
        const H = VOL_B + 22;
        const plotW = Math.max(120, W - PAD_L - PAD_R);

        const xFor = (ts) => PAD_L + Math.max(0, Math.min(1, (ts - win.tMin) / win.tSpan)) * plotW;

        const spotlight = getSpotlightItems(liveItems, period);
        const chartItems = state.chartView === 'selected' ? spotlight.items : liveItems;
        const volItems = state.chartView === 'selected' ? spotlight.items : liveItems;

        let yMin = 0;
        let yMax = 100;
        if (isDelta) {
            let lo = -25;
            let hi = 15;
            for (const it of chartItems) {
                for (const [ts, pct] of extractWindowSeries(it, win.tMin, win.tMax)) {
                    const diff = pct - astraAt(it, ts);
                    if (diff < lo) lo = diff;
                    if (diff > hi) hi = diff;
                }
            }
            yMin = Math.max(-100, Math.floor(lo / 10) * 10);
            yMax = Math.min(100, Math.ceil(hi / 10) * 10);
            if (yMax - yMin < 30) {
                yMin = Math.max(-100, yMin - 10);
                yMax = Math.min(100, yMax + 10);
            }
        }
        const yFor = (val) => PLOT_T + PLOT_H * (1 - (Math.max(yMin, Math.min(yMax, Number(val))) - yMin) / (yMax - yMin));

        const volObj = buildVolumeBins(volItems, win.tMin, win.tMax, plotW);
        renderChartLegend(state.chartMode, spotlight.mode, volObj.label);

        const svg = svgEl('svg', {
            class: 'overview-svg',
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': 'Interactive time-series chart of Manifold probabilities, Market minus Astra gaps, and trading volume',
        });

        const clipId = 'plot-clip-' + Math.random().toString(36).slice(2, 8);
        const defs = svgEl('defs');
        const clip = svgEl('clipPath', { id: clipId });
        clip.appendChild(svgEl('rect', { x: PAD_L - 2, y: PLOT_T - 5, width: plotW + 8, height: PLOT_H + 10 }));
        defs.appendChild(clip);
        svg.appendChild(defs);

        // Y-axis ticks & horizontal gridlines
        let yTicks;
        if (!isDelta) {
            yTicks = [0, 25, 50, 75, 100];
        } else {
            const spanY = yMax - yMin;
            const stepY = spanY <= 50 ? 10 : spanY <= 100 ? 20 : 25;
            yTicks = [];
            const firstT = Math.ceil(yMin / stepY) * stepY;
            for (let t = firstT; t <= yMax; t += stepY) yTicks.push(t);
            if (!yTicks.includes(0) && yMin <= 0 && yMax >= 0) {
                yTicks.push(0);
                yTicks.sort((a, b) => a - b);
            }
        }
        for (const tick of yTicks) {
            const y = yFor(tick);
            const isZeroDelta = isDelta && tick === 0;
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_L,
                    x2: W - PAD_R,
                    y1: y.toFixed(1),
                    y2: y.toFixed(1),
                    stroke: isZeroDelta ? '#d97706' : '#eceff4',
                    'stroke-width': isZeroDelta ? 1.45 : 1,
                    'stroke-dasharray': isZeroDelta ? '4 3' : '',
                })
            );
            const lbl = svgEl('text', {
                x: PAD_L - 6,
                y: (y + 3.5).toFixed(1),
                'text-anchor': 'end',
                'font-size': narrow ? 9.5 : 10,
                fill: isZeroDelta ? '#b45309' : '#6b7280',
                'font-weight': isZeroDelta ? 600 : 400,
            });
            lbl.textContent = isDelta
                ? (tick > 0 ? `+${Math.round(tick)}%` : tick < 0 ? `\u2212${Math.round(Math.abs(tick))}%` : 'Astra')
                : `${tick}%`;
            svg.appendChild(lbl);
        }

        // Calendar-aligned X-axis grid & labels (deduplicated & spacing-checked)
        const xTicks = buildTimeTicks(win.tMin, win.tMax, plotW);
        let lastLabelX = -1e9;
        for (let i = 0; i < xTicks.length; i++) {
            const tk = xTicks[i];
            const x = xFor(tk.ts);
            svg.appendChild(
                svgEl('line', {
                    x1: x.toFixed(1),
                    x2: x.toFixed(1),
                    y1: PLOT_T,
                    y2: VOL_B,
                    stroke: '#f3f5f8',
                    'stroke-width': 1,
                })
            );
            if (x - lastLabelX < 52) continue;
            const anchor = x - PAD_L < 26 ? 'start' : (W - PAD_R - x) < 26 ? 'end' : 'middle';
            const lbl = svgEl('text', {
                x: x.toFixed(1),
                y: H - 5,
                'text-anchor': anchor,
                'font-size': narrow ? 9.5 : 10,
                fill: '#6b7280',
            });
            lbl.textContent = tk.label;
            svg.appendChild(lbl);
            lastLabelX = x;
        }

        // Clearly separated adaptive volume strip below plot
        svg.appendChild(
            svgEl('line', {
                x1: PAD_L,
                x2: W - PAD_R,
                y1: VOL_T,
                y2: VOL_T,
                stroke: '#e8ecf1',
                'stroke-width': 1,
            })
        );
        svg.appendChild(
            svgEl('line', {
                x1: PAD_L,
                x2: W - PAD_R,
                y1: VOL_B,
                y2: VOL_B,
                stroke: '#d8dee6',
                'stroke-width': 1,
            })
        );
        const volAxisLbl = svgEl('text', {
            x: PAD_L - 6,
            y: VOL_B - 1,
            'text-anchor': 'end',
            'font-size': 9,
            fill: '#6b7280',
        });
        volAxisLbl.textContent = volObj.label.replace('Vol', 'V');
        const volAxisTitle = svgEl('title');
        volAxisTitle.textContent = `Trading volume (${volObj.label})`;
        volAxisLbl.appendChild(volAxisTitle);
        svg.appendChild(volAxisLbl);

        if (volObj.bins.length > 0) {
            const maxBinVol = Math.max(1, ...volObj.bins.map((b) => b.vol));
            const rawW = (volObj.binMs / win.tSpan) * plotW;
            const barW = Math.max(2, Math.min(20, rawW * 0.8));
            for (const b of volObj.bins) {
                const bx = Math.max(PAD_L, Math.min(W - PAD_R - barW, xFor(b.ts)));
                const bh = Math.max(1.5, (b.vol / maxBinVol) * VOL_H);
                const rect = svgEl('rect', {
                    x: bx.toFixed(1),
                    y: (VOL_B - bh).toFixed(1),
                    width: barW.toFixed(1),
                    height: bh.toFixed(1),
                    rx: 1,
                    fill: 'rgba(67, 56, 202, 0.42)',
                });
                const tip = svgEl('title');
                tip.textContent = `${fmtHoverDate(b.ts, win.tSpan)}: ${fmtManaPlain(b.vol)}`;
                rect.appendChild(tip);
                svg.appendChild(rect);
            }
            const peakLbl = svgEl('text', {
                x: PAD_L - 6,
                y: VOL_T + 8,
                'text-anchor': 'end',
                'font-size': 9,
                fill: '#6b7280',
            });
            peakLbl.textContent = maxBinVol >= 1000
                ? `${(maxBinVol / 1000).toFixed(1)}k`
                : String(Math.round(maxBinVol));
            svg.appendChild(peakLbl);
        }

        const plotG = svgEl('g', { 'clip-path': `url(#${clipId})` });
        svg.appendChild(plotG);

        const sampleN = Math.min(110, Math.max(44, Math.round(plotW / 6)));
        const samples = computeCohortSeries(liveItems, win.tMin, win.tMax, sampleN, isDelta);
        const lastSample = samples.length ? samples[samples.length - 1] : null;
        const fullCohortIdx = samples.findIndex((s) => s.n === liveItems.length);

        const edgeEntries = [];
        const lineMeta = [];
        const trayItems = [];
        const trayColors = [];

        if (state.chartView === 'summary') {
            if (samples.length >= 2) {
                // 10-90 subtle outer ribbon
                const p90 = samples.map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p90).toFixed(1)}`).join(' L');
                const p10 = samples.slice().reverse().map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p10).toFixed(1)}`).join(' L');
                plotG.appendChild(svgEl('path', { d: `M${p90} L${p10} Z`, fill: 'rgba(71, 85, 105, 0.06)' }));

                // 25-75 interquartile ribbon (middle 50% of claims)
                const p75 = samples.map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p75).toFixed(1)}`).join(' L');
                const p25 = samples.slice().reverse().map((s) => `${xFor(s.ts).toFixed(1)},${yFor(s.p25).toFixed(1)}`).join(' L');
                plotG.appendChild(svgEl('path', { d: `M${p75} L${p25} Z`, fill: 'rgba(71, 85, 105, 0.14)' }));

                // Median Astra dashed line in Price mode
                if (!isDelta) {
                    const aD = samples
                        .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.astraMed).toFixed(1)}`)
                        .join(' ');
                    plotG.appendChild(
                        svgEl('path', {
                            d: aD,
                            fill: 'none',
                            stroke: '#b45309',
                            'stroke-width': 1.6,
                            'stroke-dasharray': '5 3',
                            'stroke-opacity': 0.85,
                        })
                    );
                }

                // Cohort-ramp marker if membership grew inside this window
                if (fullCohortIdx > 0 && fullCohortIdx < samples.length - 1) {
                    const cx = xFor(samples[fullCohortIdx].ts);
                    plotG.appendChild(
                        svgEl('line', {
                            x1: cx.toFixed(1),
                            x2: cx.toFixed(1),
                            y1: PLOT_T,
                            y2: PLOT_B,
                            stroke: '#cbd5e1',
                            'stroke-width': 1,
                            'stroke-dasharray': '2 3',
                        })
                    );
                    if (!narrow && cx - PAD_L > 44 && (W - PAD_R - cx) > 60) {
                        const cLbl = svgEl('text', {
                            x: (cx + 4).toFixed(1),
                            y: PLOT_T + 10,
                            'font-size': 9,
                            fill: '#64748b',
                        });
                        cLbl.textContent = `All ${liveItems.length} live`;
                        plotG.appendChild(cLbl);
                    }
                    // Dashed ramp median before full cohort
                    const rampD = samples
                        .slice(0, fullCohortIdx + 1)
                        .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.p50).toFixed(1)}`)
                        .join(' ');
                    plotG.appendChild(
                        svgEl('path', {
                            d: rampD,
                            fill: 'none',
                            stroke: '#111111',
                            'stroke-width': 2.0,
                            'stroke-dasharray': '4 3',
                            'stroke-opacity': 0.52,
                        })
                    );
                    // Solid median from full cohort onward
                    const solidD = samples
                        .slice(fullCohortIdx)
                        .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.p50).toFixed(1)}`)
                        .join(' ');
                    plotG.appendChild(
                        svgEl('path', {
                            d: solidD,
                            fill: 'none',
                            stroke: '#111111',
                            'stroke-width': 2.3,
                            'stroke-opacity': 0.9,
                        })
                    );
                } else {
                    const medD = samples
                        .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.p50).toFixed(1)}`)
                        .join(' ');
                    plotG.appendChild(
                        svgEl('path', {
                            d: medD,
                            fill: 'none',
                            stroke: '#111111',
                            'stroke-width': 2.3,
                            'stroke-opacity': 0.9,
                        })
                    );
                }
            }

            // Spotlight lines (pinned claims OR top 5 period movers)
            spotlight.items.forEach((it, idx) => {
                const winPts = extractWindowSeries(it, win.tMin, win.tMax);
                if (winPts.length < 2) return;
                const coords = winPts.map(([ts, pct]) => [
                    xFor(ts),
                    yFor(isDelta ? pct - astraAt(it, ts) : pct),
                ]);
                const dVal = it[period.deltaKey];
                let color;
                let dash = '';
                if (spotlight.mode === 'pinned') {
                    color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
                    dash = COMPARE_DASHES[idx % COMPARE_DASHES.length];
                } else {
                    color = dVal !== null && dVal !== undefined
                        ? (dVal >= DELTA_NEUTRAL ? '#0f766e' : dVal <= -DELTA_NEUTRAL ? '#b91c1c' : '#475569')
                        : (it.gap <= -GAP_NEUTRAL ? '#b91c1c' : it.gap >= GAP_NEUTRAL ? '#0f766e' : '#475569');
                }
                plotG.appendChild(
                    svgEl('path', {
                        class: 'overview-line',
                        'data-id': it.id,
                        d: buildStepPath(coords),
                        fill: 'none',
                        stroke: color,
                        'stroke-width': 1.85,
                        'stroke-opacity': 0.88,
                        'stroke-dasharray': dash,
                        'stroke-linejoin': 'round',
                    })
                );
                const [ex, ey] = coords[coords.length - 1];
                plotG.appendChild(
                    svgEl('circle', {
                        cx: ex.toFixed(1),
                        cy: ey.toFixed(1),
                        r: 3.1,
                        fill: color,
                        stroke: '#ffffff',
                        'stroke-width': 0.9,
                    })
                );
                const badgeTxt = dVal !== null && dVal !== undefined
                    ? `#${it.id} ${fmtSignedPct(dVal, 0)}`
                    : `#${it.id} ${fmtSignedPct(it.gap, 0)}`;
                edgeEntries.push({ id: it.id, y: ey, color, text: badgeTxt });
                lineMeta.push({ it, color });
                if (spotlight.mode === 'pinned') {
                    trayItems.push(it);
                    trayColors.push(color);
                }
            });
        } else if (state.chartView === 'selected') {
            spotlight.items.forEach((it, idx) => {
                const winPts = extractWindowSeries(it, win.tMin, win.tMax);
                if (winPts.length < 2) return;
                const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
                const dash = COMPARE_DASHES[idx % COMPARE_DASHES.length];
                const coords = winPts.map(([ts, pct]) => [
                    xFor(ts),
                    yFor(isDelta ? pct - astraAt(it, ts) : pct),
                ]);
                if (!isDelta) {
                    const ay = yFor(it.astraLatest);
                    plotG.appendChild(
                        svgEl('line', {
                            x1: PAD_L,
                            x2: W - PAD_R,
                            y1: ay.toFixed(1),
                            y2: ay.toFixed(1),
                            stroke: color,
                            'stroke-width': 1,
                            'stroke-dasharray': '3 3',
                            'stroke-opacity': 0.35,
                        })
                    );
                }
                plotG.appendChild(
                    svgEl('path', {
                        class: 'overview-line',
                        'data-id': it.id,
                        d: buildStepPath(coords),
                        fill: 'none',
                        stroke: color,
                        'stroke-width': 2.1,
                        'stroke-opacity': 0.95,
                        'stroke-dasharray': dash,
                        'stroke-linejoin': 'round',
                    })
                );
                const [ex, ey] = coords[coords.length - 1];
                plotG.appendChild(
                    svgEl('circle', {
                        cx: ex.toFixed(1),
                        cy: ey.toFixed(1),
                        r: 3.4,
                        fill: color,
                        stroke: '#ffffff',
                        'stroke-width': 1,
                    })
                );
                edgeEntries.push({
                    id: it.id,
                    y: ey,
                    color,
                    text: `#${it.id} ${isDelta ? fmtSignedPct(it.gap, 0) : fmtPct(it.probability, 0)}`,
                });
                lineMeta.push({ it, color });
                trayItems.push(it);
                trayColors.push(color);
            });
        } else {
            // 'all' lines view (fixed +/-2% neutral color threshold, clean low-alpha background + median)
            const ordered = liveItems.slice().sort((a, b) => Number(a.volume || 0) - Number(b.volume || 0));
            for (const it of ordered) {
                const winPts = extractWindowSeries(it, win.tMin, win.tMax);
                if (winPts.length < 2) continue;
                const coords = winPts.map(([ts, pct]) => [
                    xFor(ts),
                    yFor(isDelta ? pct - astraAt(it, ts) : pct),
                ]);
                const color = it.gap <= -GAP_NEUTRAL ? '#b91c1c' : it.gap >= GAP_NEUTRAL ? '#0f766e' : '#64748b';
                plotG.appendChild(
                    svgEl('path', {
                        class: 'overview-line',
                        'data-id': it.id,
                        d: buildStepPath(coords),
                        fill: 'none',
                        stroke: color,
                        'stroke-width': 1.15,
                        'stroke-opacity': 0.28,
                        'stroke-linejoin': 'round',
                    })
                );
                lineMeta.push({ it, color });
            }
            if (samples.length >= 2) {
                const medD = samples
                    .map((s, i) => `${i === 0 ? 'M' : 'L'}${xFor(s.ts).toFixed(1)},${yFor(s.p50).toFixed(1)}`)
                    .join(' ');
                plotG.appendChild(
                    svgEl('path', {
                        d: medD,
                        fill: 'none',
                        stroke: '#111111',
                        'stroke-width': 2.2,
                        'stroke-opacity': 0.9,
                    })
                );
            }
        }

        // Right-edge direct labels for spotlight / selected lines
        if (showEdgeLabels && edgeEntries.length) {
            const laidOut = layoutEdgeLabels(edgeEntries, PLOT_T + 8, PLOT_B - 4, 13);
            for (const item of laidOut) {
                const gLbl = svgEl('g', { class: 'overview-hit', 'data-id': item.id });
                gLbl.appendChild(
                    svgEl('line', {
                        x1: (W - PAD_R + 2).toFixed(1),
                        x2: (W - PAD_R + 8).toFixed(1),
                        y1: item.y.toFixed(1),
                        y2: item.ly.toFixed(1),
                        stroke: item.color,
                        'stroke-width': 0.9,
                        'stroke-opacity': 0.5,
                    })
                );
                const tEl = svgEl('text', {
                    x: (W - PAD_R + 10).toFixed(1),
                    y: (item.ly + 3.2).toFixed(1),
                    'font-size': 9.8,
                    'font-weight': 600,
                    fill: item.color,
                });
                tEl.textContent = item.text;
                gLbl.appendChild(tEl);
                gLbl.addEventListener('mouseenter', () => setHoveredMarket(item.id));
                gLbl.addEventListener('mouseleave', () => setHoveredMarket(null));
                gLbl.addEventListener('click', () => jumpToRow(item.id));
                svg.appendChild(gLbl);
            }
        }

        // Interactive crosshair scrub layer
        const crosshairLine = svgEl('line', {
            x1: PAD_L,
            x2: PAD_L,
            y1: PLOT_T,
            y2: VOL_B,
            stroke: '#475569',
            'stroke-width': 1,
            'stroke-dasharray': '2 2',
            visibility: 'hidden',
            'pointer-events': 'none',
        });
        const crosshairDot = svgEl('circle', {
            cx: PAD_L,
            cy: PLOT_T,
            r: 4,
            fill: '#111111',
            stroke: '#ffffff',
            'stroke-width': 1.4,
            visibility: 'hidden',
            'pointer-events': 'none',
        });
        svg.appendChild(crosshairLine);
        svg.appendChild(crosshairDot);

        const defaultReadoutText = (() => {
            if (state.chartView === 'selected') {
                return state.pinned.size > 0
                    ? `Comparing ${trayItems.length} pinned claim${trayItems.length === 1 ? '' : 's'} over ${state.range}.`
                    : `Comparing top ${trayItems.length} recent movers over ${state.range} (no claims pinned yet).`;
            }
            if (!lastSample) return 'No active market history in this window.';
            if (isDelta) {
                return (
                    `Median Market \u2212 Astra: ${fmtSignedPct(lastSample.p50, 1)} ` +
                    `(middle 50%: ${fmtSignedPct(lastSample.p25, 1)} to ${fmtSignedPct(lastSample.p75, 1)}) \u00b7 ` +
                    `${lastSample.n}/${liveItems.length} claims active`
                );
            }
            return (
                `Median market probability: ${fmtPct(lastSample.p50, 1)} ` +
                `(middle 50%: ${fmtPct(lastSample.p25, 1)}\u2013${fmtPct(lastSample.p75, 1)}) vs. median Astra ${fmtPct(lastSample.astraMed, 0)}`
            );
        })();

        if (readout) {
            readout.dataset.defaultText = defaultReadoutText;
            if (state.hoveredId === null) {
                readout.classList.remove('has-hover');
                readout.textContent = defaultReadoutText;
            }
        }

        const scrubOverlay = svgEl('rect', {
            x: PAD_L,
            y: PLOT_T,
            width: plotW,
            height: VOL_B - PLOT_T,
            fill: 'transparent',
            style: 'cursor: crosshair;',
        });

        const handleScrub = (ev) => {
            const rect = svg.getBoundingClientRect();
            if (!rect.width) return;
            const sx = ((ev.clientX - rect.left) / rect.width) * W;
            const sy = ((ev.clientY - rect.top) / rect.height) * H;
            const frac = Math.max(0, Math.min(1, (sx - PAD_L) / plotW));
            const targetTs = win.tMin + frac * win.tSpan;

            // Snap vertical crosshair
            const cx = xFor(targetTs);
            crosshairLine.setAttribute('x1', cx.toFixed(1));
            crosshairLine.setAttribute('x2', cx.toFixed(1));
            crosshairLine.setAttribute('visibility', 'visible');

            // Check if pointer is close to a spotlight/selected line at targetTs
            let bestMatch = null;
            let bestDist = 18;
            if (lineMeta.length && sy >= PLOT_T - 4 && sy <= PLOT_B + 4) {
                for (const lm of lineMeta) {
                    const v = sampleStepAt(lm.it.sparkline, targetTs);
                    if (v === null) continue;
                    const yVal = isDelta ? v - astraAt(lm.it, targetTs) : v;
                    const dy = Math.abs(yFor(yVal) - sy);
                    if (dy < bestDist) {
                        bestDist = dy;
                        bestMatch = { lm, v, yVal };
                    }
                }
            }

            if (bestMatch) {
                const { lm, v, yVal } = bestMatch;
                const it = lm.it;
                crosshairDot.setAttribute('cx', cx.toFixed(1));
                crosshairDot.setAttribute('cy', yFor(yVal).toFixed(1));
                crosshairDot.setAttribute('fill', lm.color);
                crosshairDot.setAttribute('visibility', 'visible');
                if (readout) {
                    readout.classList.add('has-hover');
                    const aVal = astraAt(it, targetTs);
                    const gapAtT = v - aVal;
                    readout.textContent =
                        `${fmtHoverDate(targetTs, win.tSpan)} \u00b7 #${it.id} ${it.displayTitle || it.title} \u00b7 ` +
                        `Market ${fmtPct(v, 1)} (vs. Astra ${Math.round(aVal)}%: ${fmtSignedPct(gapAtT, 1)})`;
                }
                return;
            }

            // Otherwise show nearest cohort summary sample + bin volume
            if (samples.length) {
                let nearest = samples[0];
                let minDt = Math.abs(samples[0].ts - targetTs);
                for (let i = 1; i < samples.length; i++) {
                    const d = Math.abs(samples[i].ts - targetTs);
                    if (d < minDt) {
                        minDt = d;
                        nearest = samples[i];
                    }
                }
                crosshairDot.setAttribute('cx', xFor(nearest.ts).toFixed(1));
                crosshairDot.setAttribute('cy', yFor(nearest.p50).toFixed(1));
                crosshairDot.setAttribute('fill', '#111111');
                crosshairDot.setAttribute('visibility', 'visible');

                let binVol = 0;
                const binKey = Math.floor(targetTs / volObj.binMs) * volObj.binMs;
                for (const b of volObj.bins) {
                    if (b.ts === binKey) {
                        binVol = b.vol;
                        break;
                    }
                }
                if (readout) {
                    readout.classList.add('has-hover');
                    readout.textContent = '';
                    const lead = isDelta
                        ? `${fmtHoverDate(nearest.ts, win.tSpan)} \u00b7 Median ${fmtSignedPct(nearest.p50, 1)} (IQR ${fmtSignedPct(nearest.p25, 1)} to ${fmtSignedPct(nearest.p75, 1)}) \u00b7 ${nearest.n}/${liveItems.length} active`
                        : `${fmtHoverDate(nearest.ts, win.tSpan)} \u00b7 Median ${fmtPct(nearest.p50, 1)} (IQR ${fmtPct(nearest.p25, 1)}\u2013${fmtPct(nearest.p75, 1)}) \u00b7 ${nearest.n}/${liveItems.length} active`;
                    readout.appendChild(document.createTextNode(lead));
                    if (binVol > 0) {
                        readout.appendChild(document.createTextNode(' \u00b7 '));
                        appendMana(readout, binVol);
                        readout.appendChild(document.createTextNode(` ${volObj.label.toLowerCase()}`));
                    }
                }
            }
        };

        scrubOverlay.addEventListener('pointermove', handleScrub);
        scrubOverlay.addEventListener('pointerdown', handleScrub);
        scrubOverlay.addEventListener('pointerleave', () => {
            crosshairLine.setAttribute('visibility', 'hidden');
            crosshairDot.setAttribute('visibility', 'hidden');
            if (readout && state.hoveredId === null) {
                readout.classList.remove('has-hover');
                readout.textContent = readout.dataset.defaultText || '';
            }
        });
        svg.appendChild(scrubOverlay);

        wrap.appendChild(svg);
        renderSelectedTray(trayItems, trayColors, period);
        applyHoverHighlight();
    }

    function setHoveredMarket(id) {
        if (state.hoveredId === id) return;
        state.hoveredId = id;
        applyHoverHighlight();
    }

    function applyHoverHighlight() {
        const id = state.hoveredId;
        const readout = document.getElementById('overview-readout');

        document.querySelectorAll('#overview-chart-wrap .overview-line').forEach((path) => {
            const pid = Number(path.dataset.id);
            if (id === null) {
                path.style.opacity = '';
                path.style.strokeWidth = '';
            } else if (pid === id) {
                path.style.opacity = '1';
                path.style.strokeWidth = '2.9';
            } else {
                path.style.opacity = '0.16';
            }
        });

        document.querySelectorAll('#markets-tbody tr[data-id]').forEach((tr) => {
            tr.classList.toggle('row-highlight', id !== null && Number(tr.dataset.id) === id);
        });
        document.querySelectorAll('.mover-item[data-id]').forEach((li) => {
            li.classList.toggle('mover-hover', id !== null && Number(li.dataset.id) === id);
        });

        if (!readout) return;
        if (id !== null && state.data) {
            const it = state.data.items.find((x) => x.id === id);
            if (it) {
                const period = getPeriodSpec();
                const dVal = it[period.deltaKey];
                readout.classList.add('has-hover');
                readout.textContent = '';
                readout.appendChild(
                    document.createTextNode(
                        `#${it.id} ${it.displayTitle || it.title} \u00b7 Astra ${Math.round(it.astraLatest)}% \u2192 Market ${fmtPct(it.probability, 1)} (${fmtSignedPct(it.gap, 1)})` +
                        (dVal !== null && dVal !== undefined ? ` \u00b7 ${period.deltaLabel} ${fmtSignedPct(dVal, 1)}` : '') +
                        ' \u00b7 '
                    )
                );
                appendMana(readout, it.volume);
                readout.appendChild(document.createTextNode(` vol \u00b7 ${it.traders} traders`));
                return;
            }
        }
        readout.classList.remove('has-hover');
        if (readout.dataset.defaultText) readout.textContent = readout.dataset.defaultText;
    }

    function jumpToRow(id) {
        const row = document.querySelector(`#markets-tbody tr[data-id="${id}"]`);
        if (row) {
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setHoveredMarket(id);
        }
    }

    function togglePin(id) {
        if (state.pinned.has(id)) {
            state.pinned.delete(id);
            if (state.pinned.size === 0) state.pinnedOnly = false;
        } else {
            state.pinned.add(id);
        }
        savePinsLocal();
        renderAll();
    }

    // Tracking side rail: Biggest moves | Categories
    function renderRail(visibleAll) {
        const body = document.getElementById('rail-body');
        const meta = document.getElementById('rail-meta');
        const moversTab = document.getElementById('rail-movers-tab');
        if (!body) return;

        const liveVis = visibleAll.filter((it) => it.live);
        const period = getPeriodSpec(liveVis);
        if (moversTab) moversTab.textContent = `Biggest moves (${period.deltaLabel})`;

        document.querySelectorAll('.pill[data-rail-tab]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.railTab === state.railTab);
        });

        body.textContent = '';

        if (state.railTab === 'categories') {
            const allLive = state.data.items.filter((it) => it.live);
            const bySec = new Map();
            for (const it of allLive) {
                let e = bySec.get(it.section);
                if (!e) {
                    e = { sec: it.section, n: 0, sumG: 0, sumD: 0, nD: 0, vol: 0 };
                    bySec.set(it.section, e);
                }
                e.n++;
                e.sumG += Number(it.gap || 0);
                if (it[period.deltaKey] !== null && it[period.deltaKey] !== undefined) {
                    e.sumD += Number(it[period.deltaKey]);
                    e.nD++;
                }
                e.vol += Number(it[period.volKey] || 0);
            }
            const rows = Array.from(bySec.values()).sort((a, b) => a.sumG / a.n - b.sumG / b.n);
            if (meta) meta.textContent = `${rows.length} categories`;

            const table = document.createElement('table');
            table.className = 'rail-cat-table';
            table.setAttribute('aria-label', 'Category summary filter');
            const thead = document.createElement('thead');
            const htr = document.createElement('tr');
            for (const [txt, cls] of [['Category', ''], ['N', 'num'], ['Gap', 'num'], [`${period.deltaLabel} \u0394`, 'num']]) {
                const th = document.createElement('th');
                if (cls) th.className = cls;
                th.textContent = txt;
                htr.appendChild(th);
            }
            thead.appendChild(htr);
            table.appendChild(thead);

            const tbody = document.createElement('tbody');
            for (const r of rows) {
                const avgG = r.sumG / r.n;
                const avgD = r.nD ? r.sumD / r.nD : null;
                const tr = document.createElement('tr');
                if (state.sections.has(r.sec)) tr.className = 'row-selected';
                tr.title = state.sections.has(r.sec) ? `Remove ${r.sec} filter` : `Filter by ${r.sec}`;
                tr.addEventListener('click', () => toggleSection(r.sec));

                const tdS = document.createElement('td');
                tdS.textContent = r.sec;
                tr.appendChild(tdS);

                const tdN = document.createElement('td');
                tdN.className = 'num cell-muted';
                tdN.textContent = String(r.n);
                tr.appendChild(tdN);

                const tdG = document.createElement('td');
                tdG.className = 'num ' + (avgG <= -GAP_NEUTRAL ? 'gap-neg' : avgG >= GAP_NEUTRAL ? 'gap-pos' : 'gap-zero');
                tdG.textContent = fmtSignedPct(avgG, 1);
                tr.appendChild(tdG);

                const tdD = document.createElement('td');
                tdD.className = 'num ' + (
                    avgD === null ? 'cell-muted' : avgD <= -DELTA_NEUTRAL ? 'gap-neg' : avgD >= DELTA_NEUTRAL ? 'gap-pos' : 'gap-zero'
                );
                tdD.textContent = avgD === null ? '\u2014' : fmtSignedPct(avgD, 1);
                tr.appendChild(tdD);

                tbody.appendChild(tr);
            }
            table.appendChild(tbody);
            body.appendChild(table);
            return;
        }

        // Biggest movers list
        const withDelta = liveVis.filter((it) => it[period.deltaKey] !== null && it[period.deltaKey] !== undefined);
        const movers = withDelta
            .filter((it) => Math.abs(it[period.deltaKey]) >= DELTA_NEUTRAL)
            .sort((a, b) => Math.abs(b[period.deltaKey]) - Math.abs(a[period.deltaKey]) || Number(b[period.volKey] || 0) - Number(a[period.volKey] || 0))
            .slice(0, 6);

        if (meta) {
            meta.textContent = `${withDelta.length}/${liveVis.length} w/ ${period.deltaLabel} base`;
            if (period.baselineNote) meta.title = period.baselineNote;
        }

        if (!movers.length) {
            const empty = document.createElement('div');
            empty.className = 'rail-empty';
            empty.textContent = withDelta.length === 0
                ? `No markets have a full ${period.deltaLabel} baseline yet.`
                : `No claims moved \u2265${DELTA_NEUTRAL}% in the last ${period.deltaLabel}.`;
            body.appendChild(empty);
            return;
        }

        const ul = document.createElement('ul');
        ul.className = 'mover-list';
        for (const it of movers) {
            const dVal = Number(it[period.deltaKey]);
            const li = document.createElement('li');
            li.className = 'mover-item';
            li.dataset.id = String(it.id);
            li.addEventListener('mouseenter', () => setHoveredMarket(it.id));
            li.addEventListener('mouseleave', () => setHoveredMarket(null));

            const pinBtn = document.createElement('button');
            pinBtn.type = 'button';
            const isPinned = state.pinned.has(it.id);
            pinBtn.className = 'pin-btn' + (isPinned ? ' is-pinned' : '');
            pinBtn.textContent = isPinned ? '\u2605' : '\u2606';
            pinBtn.title = isPinned ? `Unpin #${it.id}` : `Pin #${it.id} to chart`;
            pinBtn.setAttribute('aria-label', pinBtn.title);
            pinBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                togglePin(it.id);
            });
            li.appendChild(pinBtn);

            const main = document.createElement('div');
            main.className = 'mover-main';
            const idSpan = document.createElement('span');
            idSpan.className = 'mover-id';
            idSpan.textContent = `#${it.id}`;
            main.appendChild(idSpan);
            const a = document.createElement('a');
            a.href = it.url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = it.displayTitle || it.title;
            main.appendChild(a);
            li.appendChild(main);

            const nums = document.createElement('div');
            nums.className = 'mover-nums';
            const del = document.createElement('span');
            del.className = 'mover-delta ' + (dVal > 0 ? 'gap-pos' : 'gap-neg');
            del.textContent = (dVal > 0 ? '\u25b2 ' : '\u25bc ') + Math.abs(dVal).toFixed(1) + '%';
            const now = document.createElement('span');
            now.className = 'mover-now';
            now.textContent = `now ${fmtPct(it.probability, 1)}`;
            nums.appendChild(del);
            nums.appendChild(now);
            li.appendChild(nums);

            ul.appendChild(li);
        }
        body.appendChild(ul);
    }

    // Sorting & filtering
    function getSortValue(item, field, period) {
        if (field === 'periodChangeAbs') {
            const v = item[period.deltaKey];
            return v === null || v === undefined ? null : Math.abs(Number(v));
        }
        if (field === 'periodVolume') {
            return item[period.volKey];
        }
        return item[field];
    }

    function compareField(a, b, field, dir, period) {
        const av = getSortValue(a, field, period);
        const bv = getSortValue(b, field, period);
        const aMissing = av === null || av === undefined;
        const bMissing = bv === null || bv === undefined;
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;

        let cmp = 0;
        if (typeof av === 'string' && typeof bv === 'string') {
            cmp = av.localeCompare(bv);
        } else {
            cmp = Number(av) - Number(bv);
        }
        return dir === 'asc' ? cmp : -cmp;
    }

    function sortItems(items, period) {
        return items.slice().sort((a, b) => {
            if (
                a.live !== b.live &&
                state.sorts[0] &&
                !['id', 'astraLatest', 'section', 'title'].includes(state.sorts[0].field)
            ) {
                return a.live ? -1 : 1;
            }
            for (const spec of state.sorts) {
                const cmp = compareField(a, b, spec.field, spec.dir, period);
                if (cmp !== 0) return cmp;
            }
            return a.id - b.id;
        });
    }

    function getVisibleItems() {
        if (!state.data) return [];
        const q = state.query.trim().toLowerCase();
        return state.data.items.filter((item) => {
            if (!state.showUnlaunched && !item.live) return false;
            if (state.statusFilter === 'open' && item.isResolved) return false;
            if (state.statusFilter === 'resolved' && !item.isResolved) return false;
            if (state.pinnedOnly && !state.pinned.has(item.id)) return false;
            if (state.sections.size > 0 && !state.sections.has(item.section)) return false;
            if (q) {
                const hay = (
                    `#${item.id} ` +
                    (item.displayTitle || item.title) + ' ' +
                    item.title + ' ' +
                    item.verbatim + ' ' +
                    item.section + ' ' +
                    (item.tags || []).join(' ')
                ).toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function toggleSection(sec) {
        if (!sec) return;
        if (state.sections.has(sec)) state.sections.delete(sec);
        else state.sections.add(sec);
        renderAll();
    }

    function renderActiveFilters() {
        const bar = document.getElementById('active-filters');
        if (!bar) return;
        bar.textContent = '';

        const hasCats = state.sections.size > 0;
        const hasQ = state.query.trim().length > 0;
        const hasStatus = state.statusFilter !== 'all';
        const hasPinOnly = state.pinnedOnly && state.pinned.size > 0;

        if (!hasCats && !hasQ && !hasStatus && !hasPinOnly) {
            bar.hidden = true;
            return;
        }
        bar.hidden = false;
        const lbl = document.createElement('span');
        lbl.className = 'filter-chip-label';
        lbl.textContent = 'Active:';
        bar.appendChild(lbl);

        for (const sec of Array.from(state.sections).sort((a, b) => a.localeCompare(b))) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'filter-chip';
            btn.title = `Remove ${sec} filter`;
            btn.appendChild(document.createTextNode(sec));
            const x = document.createElement('span');
            x.className = 'filter-chip-x';
            x.setAttribute('aria-hidden', 'true');
            x.textContent = '\u00d7';
            btn.appendChild(x);
            btn.addEventListener('click', () => toggleSection(sec));
            bar.appendChild(btn);
        }

        if (hasStatus) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'filter-chip';
            btn.appendChild(document.createTextNode(`Status: ${state.statusFilter}`));
            const x = document.createElement('span');
            x.className = 'filter-chip-x';
            x.textContent = '\u00d7';
            btn.appendChild(x);
            btn.addEventListener('click', () => {
                state.statusFilter = 'all';
                renderAll();
            });
            bar.appendChild(btn);
        }

        if (hasPinOnly) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'filter-chip';
            btn.appendChild(document.createTextNode(`Pinned only (${state.pinned.size})`));
            const x = document.createElement('span');
            x.className = 'filter-chip-x';
            x.textContent = '\u00d7';
            btn.appendChild(x);
            btn.addEventListener('click', () => {
                state.pinnedOnly = false;
                renderAll();
            });
            bar.appendChild(btn);
        }

        if (hasQ) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'filter-chip';
            btn.appendChild(document.createTextNode(`"${state.query.trim()}"`));
            const x = document.createElement('span');
            x.className = 'filter-chip-x';
            x.textContent = '\u00d7';
            btn.appendChild(x);
            btn.addEventListener('click', () => {
                state.query = '';
                const input = document.getElementById('text-filter');
                if (input) input.value = '';
                renderAll();
            });
            bar.appendChild(btn);
        }

        const clr = document.createElement('button');
        clr.type = 'button';
        clr.className = 'filter-clear-btn';
        clr.textContent = 'Reset all';
        clr.addEventListener('click', () => {
            state.sections.clear();
            state.query = '';
            state.statusFilter = 'all';
            state.pinnedOnly = false;
            const input = document.getElementById('text-filter');
            if (input) input.value = '';
            renderAll();
        });
        bar.appendChild(clr);
    }

    function updateFreshnessDisplay() {
        const el = document.getElementById('stat-updated');
        if (!el || !state.data) return;
        const age = fmtRelativeAge(state.data.generatedAtMs, Date.now());
        el.textContent = `${fmtTimestamp(state.data.generatedAt)} (${age} ago)`;
    }

    function renderSummary(visible) {
        const s = state.data.summary;
        const liveVis = visible.filter((it) => it.live);
        const openVis = liveVis.filter((it) => !it.isResolved);
        const resolvedVis = liveVis.filter((it) => it.isResolved);
        const filtered = state.sections.size > 0 || state.query.trim().length > 0 || state.statusFilter !== 'all' || state.pinnedOnly;
        const period = getPeriodSpec(liveVis);
        const nowMs = state.data.generatedAtMs || Date.now();

        // Card 1: Claims status & recent trading breadth
        const traded24h = liveVis.filter((it) => it.lastBetTime && it.lastBetTime >= nowMs - DAY_MS).length;
        const claimsEl = document.getElementById('stat-claims');
        const claimsSubEl = document.getElementById('stat-claims-sub');
        if (claimsEl) {
            claimsEl.textContent = filtered
                ? `${liveVis.length} of ${s.liveCount}`
                : `${openVis.length} open`;
        }
        if (claimsSubEl) {
            claimsSubEl.textContent = `${resolvedVis.length} resolved \u00b7 ${traded24h} traded in 24h`;
        }

        // Card 2: Market - Astra (average + median, open markets)
        const openGaps = openVis.map((it) => Number(it.gap || 0)).sort((a, b) => a - b);
        const avgGap = openGaps.length ? openGaps.reduce((a, b) => a + b, 0) / openGaps.length : null;
        const medGap = percentile(openGaps, 0.5);
        const belowCnt = openGaps.filter((g) => g <= -GAP_NEUTRAL).length;
        const aboveCnt = openGaps.filter((g) => g >= GAP_NEUTRAL).length;

        const gapEl = document.getElementById('stat-gap');
        const gapSubEl = document.getElementById('stat-gap-sub');
        if (gapEl) {
            gapEl.textContent = avgGap === null ? '\u2014' : `${fmtSignedPct(avgGap, 1)} avg`;
            gapEl.className = 'kpi-value ' + (
                avgGap !== null && avgGap <= -GAP_NEUTRAL ? 'gap-neg' : avgGap !== null && avgGap >= GAP_NEUTRAL ? 'gap-pos' : ''
            );
            gapEl.title = avgGap === null
                ? 'No open claims in filter'
                : `Mean (Market \u2212 Astra) = ${fmtSignedPct(avgGap, 1)}; median = ${fmtSignedPct(medGap, 1)} across ${openVis.length} open claims.`;
        }
        if (gapSubEl) {
            gapSubEl.textContent = medGap === null
                ? 'No open claims'
                : `Median ${fmtSignedPct(medGap, 1)} \u00b7 ${belowCnt} below, ${aboveCnt} above`;
        }

        // Card 3: Period volume & significant movers
        const periodVol = liveVis.reduce((acc, it) => acc + Number(it[period.volKey] || 0), 0);
        const totalVol = liveVis.reduce((acc, it) => acc + Number(it.volume || 0), 0);
        const moved5 = openVis.filter(
            (it) => it[period.deltaKey] !== null && it[period.deltaKey] !== undefined && Math.abs(it[period.deltaKey]) >= 5.0
        ).length;

        const volLbl = document.getElementById('label-volume');
        const volEl = document.getElementById('stat-volume');
        const volSubEl = document.getElementById('stat-volume-sub');
        if (volLbl) volLbl.textContent = period.kpiVolLabel;
        if (volEl) {
            volEl.textContent = '';
            appendMana(volEl, periodVol);
        }
        if (volSubEl) {
            volSubEl.textContent = '';
            const vol24 = liveVis.reduce((acc, it) => acc + Number(it.vol24h || 0), 0);
            if (state.range === 'all' || (state.range !== '24h' && Math.abs(periodVol - totalVol) < 1)) {
                appendMana(volSubEl, vol24);
                volSubEl.appendChild(document.createTextNode(` in 24h \u00b7 ${moved5} moved \u22655%`));
            } else {
                volSubEl.appendChild(document.createTextNode(`${moved5} moved \u22655% (${period.deltaLabel}) \u00b7 `));
                appendMana(volSubEl, totalVol);
                volSubEl.appendChild(document.createTextNode(' total'));
            }
        }

        // Card 4: Unique traders & open positions (with all-time + liquidity context)
        let uniqueCount;
        let openPos;
        let sumEntries = 0;
        let totalLiq = 0;
        if (!filtered && typeof s.uniqueTraders === 'number') {
            uniqueCount = s.uniqueTraders;
            openPos = typeof s.openPositions === 'number' ? s.openPositions : s.sumTraders;
            sumEntries = s.sumTraders;
            totalLiq = s.totalLiquidity;
        } else {
            const uniq = new Set();
            let oPos = 0;
            for (const it of liveVis) {
                for (const idx of it.traderIdx || []) uniq.add(idx);
                sumEntries += Number(it.traders || 0);
                oPos += Number(it.openTraders || 0);
                totalLiq += Number(it.liquidity || 0);
            }
            uniqueCount = uniq.size;
            openPos = oPos;
        }

        const tradersEl = document.getElementById('stat-traders');
        const posEl = document.getElementById('stat-positions');
        const tradersSubEl = document.getElementById('stat-traders-sub');
        if (tradersEl) {
            tradersEl.textContent = Number(uniqueCount).toLocaleString('en-US');
            tradersEl.title = `${uniqueCount} distinct Manifold accounts across these markets`;
        }
        if (posEl) {
            posEl.textContent = Number(openPos).toLocaleString('en-US');
            posEl.title = `${openPos} currently open trader-market positions (${sumEntries} all-time participations including exited positions)`;
        }
        if (tradersSubEl) {
            tradersSubEl.textContent = '';
            tradersSubEl.appendChild(document.createTextNode(`${sumEntries} all-time \u00b7 `));
            appendMana(tradersSubEl, totalLiq);
            tradersSubEl.appendChild(document.createTextNode(' liq'));
        }

        updateFreshnessDisplay();

        // Hide dead controls when not applicable
        const unlaunched = s.totalCount - s.liveCount;
        const unWrap = document.getElementById('unlaunched-wrap');
        if (unWrap) {
            unWrap.hidden = unlaunched <= 0;
            const uLbl = document.getElementById('unlaunched-label');
            if (uLbl) uLbl.textContent = `Not yet live (${unlaunched})`;
        }
        const statusGrp = document.getElementById('status-group');
        if (statusGrp) {
            statusGrp.hidden = (s.resolvedCount || 0) === 0 && (s.closedCount || 0) === 0;
        }

        const pinOnlyBtn = document.getElementById('pinned-only-btn');
        if (pinOnlyBtn) {
            pinOnlyBtn.hidden = state.pinned.size === 0;
            pinOnlyBtn.classList.toggle('active', state.pinnedOnly);
            pinOnlyBtn.textContent = `Pinned only (${state.pinned.size})`;
        }

        const selBtn = document.getElementById('view-selected-btn');
        if (selBtn) {
            selBtn.textContent = state.pinned.size > 0 ? `Selected (${state.pinned.size})` : 'Selected';
        }

        const scopeCount = document.getElementById('scope-count');
        if (scopeCount) {
            scopeCount.textContent = `${visible.length} of ${s.liveCount} claims`;
        }
        const tableScope = document.getElementById('table-scope');
        if (tableScope) {
            tableScope.textContent = `${visible.length} of ${s.liveCount}` + (state.pinned.size ? ` \u00b7 ${state.pinned.size} pinned` : '');
        }
        const covNote = document.getElementById('coverage-note');
        if (covNote) {
            covNote.textContent =
                `${s.openCount ?? s.liveCount} open, ${s.resolvedCount ?? 0} resolved \u00b7 ` +
                `${s.uniqueTraders} unique traders (${s.openPositions ?? s.sumTraders} open positions, ${s.sumTraders} all-time).`;
        }
    }

    function populateSectionPicker() {
        const select = document.getElementById('section-picker');
        if (!select) return;
        const counts = new Map();
        for (const item of state.data.items) {
            if (!state.showUnlaunched && !item.live) continue;
            counts.set(item.section, (counts.get(item.section) || 0) + 1);
        }
        select.textContent = '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = '+ Category';
        select.appendChild(placeholder);

        for (const [sec, cnt] of Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
            const opt = document.createElement('option');
            opt.value = sec;
            const mark = state.sections.has(sec) ? '\u2713 ' : '';
            opt.textContent = `${mark}${sec} (${cnt})`;
            select.appendChild(opt);
        }
        select.value = '';
    }

    function renderControlStates(period) {
        document.querySelectorAll('.pill[data-range]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.range === state.range);
        });
        document.querySelectorAll('.pill[data-status]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.status === state.statusFilter);
        });
        document.querySelectorAll('.pill[data-chart-view]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.chartView === state.chartView);
        });
        document.querySelectorAll('.pill[data-chart-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
        });
        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.preset === state.activePreset);
        });
        document.querySelectorAll('.pill[data-mobile-cols]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.mobileCols === state.mobileCols);
        });
        const mobSort = document.getElementById('mobile-sort');
        if (mobSort && state.activePreset && PRESETS[state.activePreset]) {
            mobSort.value = state.activePreset;
        }
        const table = document.getElementById('markets-table');
        if (table) {
            table.classList.toggle('mobile-compact', state.mobileCols === 'compact');
        }

        // Dynamic period labels on table headers
        const thChg = document.getElementById('th-change');
        if (thChg) {
            thChg.firstChild.textContent = `${period.deltaLabel} \u0394`;
            thChg.title = period.baselineNote || `Signed probability change over last ${period.deltaLabel}`;
        }
        const thSpark = document.getElementById('th-spark');
        if (thSpark) {
            thSpark.textContent = `Market history (${state.range})`;
        }
        const thVol = document.getElementById('th-volume');
        if (thVol) {
            thVol.firstChild.textContent = period.volLabel;
        }

        // Primary-only sort arrow (no cryptic secondary "2v" badge)
        const primary = state.sorts[0];
        document.querySelectorAll('th.sortable').forEach((th) => {
            const field = th.dataset.sort;
            const existingBadge = th.querySelector('.sort-badge');
            if (existingBadge) existingBadge.remove();
            const isPrimary = primary && primary.field === field;
            th.classList.toggle('sort-active', Boolean(isPrimary));
            if (isPrimary) {
                const badge = document.createElement('span');
                badge.className = 'sort-badge';
                badge.textContent = primary.dir === 'asc' ? '\u25b2' : '\u25bc';
                th.appendChild(badge);
            }
        });
    }

    function renderTable(visibleRaw) {
        const tbody = document.getElementById('markets-tbody');
        if (!tbody) return;
        const liveVis = visibleRaw.filter((it) => it.live);
        const period = getPeriodSpec(liveVis);
        const win = getChartWindow(liveVis.length ? liveVis : state.data.items.filter((i) => i.live));
        const visible = sortItems(visibleRaw, period);
        const nowMs = state.data.generatedAtMs || Date.now();

        tbody.textContent = '';

        if (!visible.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 12;
            td.className = 'empty-row';
            td.textContent = 'No predictions match the current filter.';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        const maxVol = Math.max(1, ...visible.map((it) => Number(it[period.volKey] || 0)));

        for (const item of visible) {
            const tr = document.createElement('tr');
            tr.dataset.id = String(item.id);
            const isPinned = state.pinned.has(item.id);
            if (!item.live) tr.classList.add('row-unlaunched');
            if (isPinned) tr.classList.add('row-pinned');
            if (item.live) {
                tr.addEventListener('mouseenter', () => setHoveredMarket(item.id));
                tr.addEventListener('mouseleave', () => setHoveredMarket(null));
            }
            const label = item.displayTitle || item.title;

            // Pin button
            const tdPin = document.createElement('td');
            tdPin.className = 'center col-cell-pin';
            if (item.live) {
                const pinBtn = document.createElement('button');
                pinBtn.type = 'button';
                pinBtn.className = 'pin-btn' + (isPinned ? ' is-pinned' : '');
                pinBtn.textContent = isPinned ? '\u2605' : '\u2606';
                pinBtn.title = isPinned ? `Unpin #${item.id}` : `Pin #${item.id} to chart`;
                pinBtn.setAttribute('aria-label', pinBtn.title);
                pinBtn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    togglePin(item.id);
                });
                tdPin.appendChild(pinBtn);
            }
            tr.appendChild(tdPin);

            // #
            const tdId = document.createElement('td');
            tdId.className = 'num cell-id col-cell-id';
            tdId.textContent = String(item.id);
            tr.appendChild(tdId);

            // Prediction (regular weight, never bold)
            const tdPred = document.createElement('td');
            tdPred.className = 'cell-pred col-cell-pred';
            if (item.live && item.url) {
                const a = document.createElement('a');
                a.href = item.url;
                a.target = '_blank';
                a.rel = 'noopener';
                a.textContent = label;
                const tips = [];
                if (item.verbatim && item.verbatim.toLowerCase() !== label.toLowerCase()) {
                    tips.push('Full wording: ' + item.verbatim);
                }
                if (item.liquidity) tips.push(`Liquidity: ${fmtManaPlain(item.liquidity)}`);
                if (tips.length) a.title = tips.join('\n');
                tdPred.appendChild(a);
                const arrow = document.createElement('span');
                arrow.className = 'ext-arrow';
                arrow.setAttribute('aria-hidden', 'true');
                arrow.textContent = '\u2197';
                tdPred.appendChild(arrow);
            } else {
                const span = document.createElement('span');
                span.textContent = label;
                span.title = 'Not yet launched on Manifold';
                tdPred.appendChild(span);
            }
            tr.appendChild(tdPred);

            // Category (clickable quick-filter toggle)
            const tdSec = document.createElement('td');
            tdSec.className = 'cell-sec col-cell-sec';
            const secBtn = document.createElement('button');
            secBtn.type = 'button';
            secBtn.className = 'sec-btn' + (state.sections.has(item.section) ? ' sec-active' : '');
            secBtn.textContent = item.section;
            secBtn.title = state.sections.has(item.section)
                ? `Remove ${item.section} filter`
                : `Filter by ${item.section}`;
            secBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                toggleSection(item.section);
            });
            tdSec.appendChild(secBtn);
            tr.appendChild(tdSec);

            // Astra
            const tdAstra = document.createElement('td');
            tdAstra.className = 'num col-cell-astra';
            tdAstra.textContent = fmtPct(item.astraLatest, 0);
            if (item.astraHistory && item.astraHistory.length) {
                tdAstra.title = item.astraHistory
                    .map((h) => `${h.date} (${h.label}): ${h.value}%`)
                    .join('\n');
            }
            tr.appendChild(tdAstra);

            // Market (neutral dark ink for open; semantic color only on resolved YES/NO)
            const tdMarket = document.createElement('td');
            tdMarket.className = 'num cell-market col-cell-market';
            if (!item.live) {
                tdMarket.classList.add('muted');
                tdMarket.textContent = '\u2014';
            } else if (item.isResolved && item.resolution === 'NO') {
                tdMarket.classList.add('resolved-no');
                tdMarket.textContent = 'NO';
            } else if (item.isResolved && item.resolution === 'YES') {
                tdMarket.classList.add('resolved-yes');
                tdMarket.textContent = 'YES';
            } else {
                tdMarket.textContent = fmtPct(item.probability, 1);
            }
            tr.appendChild(tdMarket);

            // Gap (Market - Astra)
            const tdGap = document.createElement('td');
            tdGap.className = 'num cell-gap col-cell-gap';
            if (!item.live) {
                tdGap.classList.add('cell-muted');
                tdGap.textContent = '\u2014';
            } else {
                tdGap.textContent = fmtSignedPct(item.gap, 1);
                if (item.gap <= -GAP_NEUTRAL) tdGap.classList.add('gap-neg');
                else if (item.gap >= GAP_NEUTRAL) tdGap.classList.add('gap-pos');
                else tdGap.classList.add('gap-zero');
                tdGap.title = `Market (${item.probability}%) \u2212 Astra (${item.astraLatest}%)`;
            }
            tr.appendChild(tdGap);

            // Period Change (honest null -> dash with launch timestamp tooltip)
            const tdChg = document.createElement('td');
            tdChg.className = 'num cell-chg col-cell-chg';
            const dVal = item[period.deltaKey];
            if (!item.live || dVal === null || dVal === undefined) {
                tdChg.classList.add('cell-muted');
                tdChg.textContent = '\u2014';
                if (item.live && item.createdTime) {
                    tdChg.title = `Launched ${fmtTimestamp(new Date(item.createdTime).toISOString())} (younger than ${period.deltaLabel} baseline)`;
                }
            } else {
                tdChg.textContent = fmtSignedPct(dVal, 1);
                if (dVal <= -DELTA_NEUTRAL) tdChg.classList.add('gap-neg');
                else if (dVal >= DELTA_NEUTRAL) tdChg.classList.add('gap-pos');
                else tdChg.classList.add('gap-zero');
                tdChg.title = `Probability change over last ${period.deltaLabel}`;
            }
            tr.appendChild(tdChg);

            // Market history sparkline synced to active window
            const tdSpark = document.createElement('td');
            tdSpark.className = 'center cell-spark col-cell-spark';
            tdSpark.appendChild(buildSparkline(item, win.tMin, win.tMax));
            tr.appendChild(tdSpark);

            // Traders
            const tdTraders = document.createElement('td');
            tdTraders.className = (item.live ? 'num' : 'num cell-muted') + ' col-cell-traders';
            tdTraders.textContent = item.live ? String(item.traders) : '\u2014';
            if (item.live && typeof item.openTraders === 'number') {
                tdTraders.title = `${item.traders} lifetime traders (${item.openTraders} currently open)`;
            }
            tr.appendChild(tdTraders);

            // Period / Lifetime Volume
            const tdVol = document.createElement('td');
            tdVol.className = (item.live ? 'num vol-cell' : 'num cell-muted') + ' col-cell-volume';
            const volVal = Number(item[period.volKey] || 0);
            if (item.live) {
                const wrap = document.createElement('span');
                wrap.className = 'vol-wrap';
                const pctW = volVal > 0 ? Math.max(4, Math.round((volVal / maxVol) * 100)) : 0;
                if (pctW > 0) {
                    const bar = document.createElement('span');
                    bar.className = 'vol-bar';
                    bar.style.width = pctW + '%';
                    wrap.appendChild(bar);
                }
                const txt = document.createElement('span');
                txt.className = 'vol-text';
                appendMana(txt, volVal);
                wrap.appendChild(txt);
                tdVol.appendChild(wrap);
                if (period.volKey !== 'volume') {
                    tdVol.title = `${period.volLabel}: ${fmtManaPlain(volVal)} (all-time: ${fmtManaPlain(item.volume)})`;
                }
            } else {
                tdVol.textContent = '\u2014';
            }
            tr.appendChild(tdVol);

            // Last trade relative age
            const tdLast = document.createElement('td');
            tdLast.className = 'num cell-last col-cell-last';
            if (item.live && item.lastBetTime) {
                tdLast.textContent = fmtRelativeAge(item.lastBetTime, nowMs);
                tdLast.title = `Last trade: ${fmtTimestamp(new Date(item.lastBetTime).toISOString())}`;
            } else {
                tdLast.classList.add('cell-muted');
                tdLast.textContent = '\u2014';
            }
            tr.appendChild(tdLast);

            tbody.appendChild(tr);
        }
    }

    function renderCategoryBreakdown() {
        const tbody = document.getElementById('cat-breakdown-tbody');
        if (!tbody || !state.data) return;
        const live = state.data.items.filter((it) => it.live);
        const bySec = new Map();
        for (const it of live) {
            let entry = bySec.get(it.section);
            if (!entry) {
                entry = { sec: it.section, n: 0, sumA: 0, sumM: 0, sumG: 0, vol: 0 };
                bySec.set(it.section, entry);
            }
            entry.n += 1;
            entry.sumA += Number(it.astraLatest || 0);
            entry.sumM += Number(it.probability || 0);
            entry.sumG += Number(it.gap || 0);
            entry.vol += Number(it.volume || 0);
        }
        const rows = Array.from(bySec.values())
            .map((e) => ({
                sec: e.sec,
                n: e.n,
                avgA: e.sumA / e.n,
                avgM: e.sumM / e.n,
                avgG: e.sumG / e.n,
                vol: e.vol,
            }))
            .sort((a, b) => a.avgG - b.avgG);

        tbody.textContent = '';
        for (const r of rows) {
            const tr = document.createElement('tr');
            tr.className = 'row-clickable' + (state.sections.has(r.sec) ? ' row-selected' : '');
            tr.title = state.sections.has(r.sec) ? `Remove ${r.sec} filter` : `Filter by ${r.sec}`;
            tr.addEventListener('click', () => toggleSection(r.sec));

            const tdSec = document.createElement('td');
            tdSec.textContent = r.sec;
            tr.appendChild(tdSec);

            const tdN = document.createElement('td');
            tdN.className = 'num';
            tdN.textContent = String(r.n);
            tr.appendChild(tdN);

            const tdA = document.createElement('td');
            tdA.className = 'num';
            tdA.textContent = fmtPct(r.avgA, 1);
            tr.appendChild(tdA);

            const tdM = document.createElement('td');
            tdM.className = 'num';
            tdM.textContent = fmtPct(r.avgM, 1);
            tr.appendChild(tdM);

            const tdG = document.createElement('td');
            tdG.className = 'num cell-gap ' + (r.avgG <= -GAP_NEUTRAL ? 'gap-neg' : r.avgG >= GAP_NEUTRAL ? 'gap-pos' : 'gap-zero');
            tdG.textContent = fmtSignedPct(r.avgG, 1);
            tr.appendChild(tdG);

            const tdV = document.createElement('td');
            tdV.className = 'num';
            appendMana(tdV, r.vol);
            tr.appendChild(tdV);

            tbody.appendChild(tr);
        }
    }

    // Fixed x-axis scatter: never clamps #12 (30% Astra) onto 35%
    function renderCalibrationChart(visibleAll) {
        const wrap = document.getElementById('calibration-chart-wrap');
        const readout = document.getElementById('cal-readout');
        const summaryEl = document.getElementById('calibration-summary');
        const metaEl = document.getElementById('cal-scope-meta');
        if (!wrap) return;

        const openLive = visibleAll.filter((it) => it.live && !it.isResolved);
        wrap.textContent = '';
        if (metaEl) {
            metaEl.textContent = `${openLive.length} open claims \u00b7 dashed = equal`;
        }
        if (!openLive.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = 'No open markets in current filter.';
            wrap.appendChild(empty);
            if (summaryEl) summaryEl.textContent = '';
            return;
        }

        const measuredW = Math.round(wrap.clientWidth || 480);
        const W = Math.max(280, Math.min(540, measuredW));
        const H = 228;
        const PAD_L = 38;
        const PAD_R = 14;
        const PAD_T = 12;
        const PAD_B = 34;
        const plotW = W - PAD_L - PAD_R;
        const plotH = H - PAD_T - PAD_B;

        const minAstra = Math.min(...openLive.map((it) => Number(it.astraLatest)));
        const xMin = Math.max(0, Math.min(25, Math.floor((minAstra - 2) / 5) * 5));
        const xMax = 100;
        const xFor = (pct) => PAD_L + ((Math.max(xMin, Math.min(xMax, pct)) - xMin) / (xMax - xMin)) * plotW;
        const yFor = (pct) => PAD_T + plotH * (1 - Math.max(0, Math.min(100, pct)) / 100);

        const svg = svgEl('svg', {
            class: 'cal-svg',
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': 'Scatter plot of Astra prediction versus open Manifold market price',
        });

        for (const t of [0, 25, 50, 75, 100]) {
            const y = yFor(t);
            svg.appendChild(svgEl('line', { x1: PAD_L, x2: W - PAD_R, y1: y.toFixed(1), y2: y.toFixed(1), stroke: '#eceff3', 'stroke-width': 1 }));
            const lbl = svgEl('text', { x: PAD_L - 6, y: (y + 3.5).toFixed(1), 'text-anchor': 'end', 'font-size': 9.5, fill: '#6b7280' });
            lbl.textContent = `${t}%`;
            svg.appendChild(lbl);
        }

        const xTicks = xMin <= 25 ? [25, 40, 55, 70, 85, 100] : [40, 55, 70, 85, 100];
        for (const t of xTicks) {
            if (t < xMin) continue;
            const x = xFor(t);
            svg.appendChild(svgEl('line', { x1: x.toFixed(1), x2: x.toFixed(1), y1: PAD_T, y2: H - PAD_B, stroke: '#f3f5f8', 'stroke-width': 1 }));
            const lbl = svgEl('text', { x: x.toFixed(1), y: H - 14, 'text-anchor': 'middle', 'font-size': 9.5, fill: '#6b7280' });
            lbl.textContent = `${t}%`;
            svg.appendChild(lbl);
        }
        const xTitle = svgEl('text', { x: (PAD_L + W - PAD_R) / 2, y: H - 2, 'text-anchor': 'middle', 'font-size': 9.5, fill: '#6b7280' });
        xTitle.textContent = 'Astra prediction';
        svg.appendChild(xTitle);

        // Dashed diagonal Market = Astra
        svg.appendChild(
            svgEl('line', {
                x1: xFor(xMin).toFixed(1),
                y1: yFor(xMin).toFixed(1),
                x2: xFor(100).toFixed(1),
                y2: yFor(100).toFixed(1),
                stroke: '#d97706',
                'stroke-width': 1.3,
                'stroke-dasharray': '4 3',
                'stroke-opacity': 0.85,
            })
        );

        const defaultReadout = 'Each dot is one open market (larger = higher volume); dark curve shows tier averages.';
        const maxVol = Math.max(1, ...openLive.map((it) => Number(it.volume || 0)));

        for (const it of openLive) {
            const volNorm = Math.sqrt(Math.max(0, Number(it.volume || 0)) / maxVol);
            const r = (2.6 + volNorm * 3.8).toFixed(1);
            const jx = (((it.id * 37) % 15) - 7) * 0.1;
            const cx = xFor(it.astraLatest + jx);
            const cy = yFor(it.probability);
            const color = it.gap <= -GAP_NEUTRAL ? '#b91c1c' : it.gap >= GAP_NEUTRAL ? '#0f766e' : '#64748b';
            const dot = svgEl('circle', {
                class: 'map-pt',
                cx: cx.toFixed(1),
                cy: cy.toFixed(1),
                r,
                fill: color,
                'fill-opacity': 0.56,
                stroke: '#ffffff',
                'stroke-width': 0.7,
            });
            dot.addEventListener('mouseenter', () => {
                if (!readout) return;
                readout.classList.add('has-hover');
                readout.textContent = `#${it.id} ${it.displayTitle || it.title} \u00b7 Astra ${Math.round(it.astraLatest)}% \u2192 Market ${fmtPct(it.probability, 1)} (${fmtSignedPct(it.gap, 1)})`;
            });
            dot.addEventListener('mouseleave', () => {
                if (!readout) return;
                readout.classList.remove('has-hover');
                readout.textContent = defaultReadout;
            });
            dot.addEventListener('click', () => jumpToRow(it.id));
            svg.appendChild(dot);
        }

        const bins = [
            { label: '30\u201365%', lo: 0, hi: 65 },
            { label: '70\u201375%', lo: 66, hi: 75 },
            { label: '80\u201385%', lo: 76, hi: 85 },
            { label: '90\u201395%', lo: 86, hi: 100 },
        ];
        const binStats = [];
        for (const b of bins) {
            const members = openLive.filter((it) => it.astraLatest >= b.lo && it.astraLatest <= b.hi);
            if (!members.length) continue;
            const avgA = members.reduce((acc, it) => acc + it.astraLatest, 0) / members.length;
            const avgM = members.reduce((acc, it) => acc + it.probability, 0) / members.length;
            binStats.push({ ...b, n: members.length, avgA, avgM, avgG: avgM - avgA });
        }
        if (binStats.length >= 2) {
            const pathD = binStats
                .map((b, i) => `${i === 0 ? 'M' : 'L'}${xFor(b.avgA).toFixed(1)},${yFor(b.avgM).toFixed(1)}`)
                .join(' ');
            svg.appendChild(
                svgEl('path', {
                    d: pathD,
                    fill: 'none',
                    stroke: '#111111',
                    'stroke-width': 2.0,
                    'pointer-events': 'none',
                })
            );
        }
        for (const b of binStats) {
            const pt = svgEl('circle', {
                cx: xFor(b.avgA).toFixed(1),
                cy: yFor(b.avgM).toFixed(1),
                r: 4.3,
                fill: '#111111',
                stroke: '#ffffff',
                'stroke-width': 1.3,
            });
            const tip = svgEl('title');
            tip.textContent = `Astra ${b.label} (${b.n} claims): avg Astra ${b.avgA.toFixed(1)}% \u2192 avg Market ${b.avgM.toFixed(1)}% (${fmtSignedPct(b.avgG, 1)})`;
            pt.appendChild(tip);
            svg.appendChild(pt);
        }

        wrap.appendChild(svg);

        if (summaryEl) {
            const topBin = binStats.find((b) => b.lo === 86);
            const lowBin = binStats.find((b) => b.lo === 0);
            const belowCnt = openLive.filter((it) => it.gap <= -GAP_NEUTRAL).length;
            const aboveCnt = openLive.filter((it) => it.gap >= GAP_NEUTRAL).length;
            if (topBin && lowBin) {
                summaryEl.textContent =
                    `Traders price ${belowCnt} of ${openLive.length} open claims at least 2% below Astra (${aboveCnt} above). ` +
                    `Astra's 90\u201395% claims (${topBin.n}) average ${topBin.avgM.toFixed(1)}% (${fmtSignedPct(topBin.avgG, 1)}) vs. ${lowBin.avgM.toFixed(1)}% (${fmtSignedPct(lowBin.avgG, 1)}) on \u226465% claims.`;
            } else {
                summaryEl.textContent = `Traders price ${belowCnt} of ${openLive.length} open claims below Astra (${aboveCnt} above).`;
            }
        }
    }

    function computeTraderProfiles() {
        const rawTraders = (state.data && state.data.traders) || [];
        const hasFilter = state.sections.size > 0;
        const active = [];
        let openHumans = 0;
        let openBots = 0;
        let hiddenBots = 0;
        let flatCount = 0;

        for (const t of rawTraders) {
            const secEntries = Object.entries(t.sec || {});
            let yesCnt = 0;
            let noCnt = 0;
            let yesMtm = 0;
            let noMtm = 0;
            let yesQuad = 0;
            let noQuad = 0;
            let aiYes = 0;
            let aiNo = 0;
            let otherYes = 0;
            let otherNo = 0;

            for (const [sec, vals] of secEntries) {
                if (hasFilter && !state.sections.has(sec)) continue;
                const [yc, nc, ym, nm, yq, nq] = vals;
                yesCnt += yc;
                noCnt += nc;
                yesMtm += ym;
                noMtm += nm;
                yesQuad += yq;
                noQuad += nq;
                if (sec === 'AI & Science') {
                    aiYes += ym;
                    aiNo += nm;
                } else {
                    otherYes += ym;
                    otherNo += nm;
                }
            }

            const openMkts = yesCnt + noCnt;
            const totalMtm = yesMtm + noMtm;
            if (openMkts === 0 || totalMtm < 0.5) {
                if (!hasFilter) flatCount += 1;
                continue;
            }
            if (t.bot && state.acctMode === 'humans') {
                hiddenBots += 1;
                continue;
            }
            if (t.bot) openBots += 1;
            else openHumans += 1;

            const dir = (yesMtm - noMtm) / totalMtm;
            let faction = 'focused';
            if (openMkts >= 3) {
                if (dir <= -0.75) faction = 'skeptic';
                else if (dir >= 0.35) faction = 'bull';
                else faction = 'selective';
            }
            active.push({
                idx: t.idx,
                bot: Boolean(t.bot),
                openMkts,
                yesCnt,
                noCnt,
                yesMtm,
                noMtm,
                totalMtm,
                yesQuad,
                noQuad,
                dir,
                faction,
                aiDir: (aiYes + aiNo) >= 0.5 ? (aiYes - aiNo) / (aiYes + aiNo) : null,
                otherDir: (otherYes + otherNo) >= 0.5 ? (otherYes - otherNo) / (otherYes + otherNo) : null,
            });
        }

        return { active, openHumans, openBots, hiddenBots, flatCount };
    }

    function traderTotalVoice(t, mode) {
        if (mode === 'raw') return t.totalMtm;
        if (mode === 'quad') return t.yesQuad + t.noQuad;
        if (mode === 'equal') return 1.0;
        return Math.log1p(t.totalMtm);
    }

    function traderYesNoVoice(t, mode) {
        if (mode === 'raw') return [t.yesMtm, t.noMtm];
        if (mode === 'quad') return [t.yesQuad, t.noQuad];
        const shareY = t.yesMtm / t.totalMtm;
        const shareN = t.noMtm / t.totalMtm;
        const v = mode === 'equal' ? 1.0 : Math.log1p(t.totalMtm);
        return [v * shareY, v * shareN];
    }

    function computeWeightSplit(activeTraders, mode) {
        let wy = 0;
        let wn = 0;
        for (const t of activeTraders) {
            const [y, n] = traderYesNoVoice(t, mode);
            wy += y;
            wn += n;
        }
        const tot = wy + wn;
        return {
            yPct: tot > 0 ? (100 * wy) / tot : 0,
            nPct: tot > 0 ? (100 * wn) / tot : 0,
        };
    }

    function renderWeightComparison(activeTraders) {
        const tbody = document.getElementById('weight-tbody');
        if (!tbody) return;
        tbody.textContent = '';

        if (!activeTraders.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 4;
            td.className = 'empty-row';
            td.textContent = 'No open positions in current filter.';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        for (const wMeta of WEIGHT_META) {
            const { yPct, nPct } = computeWeightSplit(activeTraders, wMeta.key);
            const tr = document.createElement('tr');
            tr.className = 'row-clickable' + (state.weightMode === wMeta.key ? ' row-selected' : '');
            tr.title = wMeta.title;
            tr.addEventListener('click', () => {
                state.weightMode = wMeta.key;
                renderAll();
            });

            const tdName = document.createElement('td');
            const radio = document.createElement('span');
            radio.className = 'weight-radio';
            radio.setAttribute('aria-hidden', 'true');
            tdName.appendChild(radio);
            tdName.appendChild(document.createTextNode(wMeta.label));
            if (wMeta.manaSuffix === 'raw') {
                tdName.appendChild(document.createTextNode(' (|'));
                tdName.appendChild(createManaIcon());
                tdName.appendChild(document.createTextNode('|)'));
            } else if (wMeta.manaSuffix === 'sqrt') {
                tdName.appendChild(document.createTextNode(' (\u221a'));
                tdName.appendChild(createManaIcon());
                tdName.appendChild(document.createTextNode(')'));
            }
            tr.appendChild(tdName);

            const tdY = document.createElement('td');
            tdY.className = 'num gap-pos';
            tdY.textContent = `${yPct.toFixed(1)}%`;
            tr.appendChild(tdY);

            const tdN = document.createElement('td');
            tdN.className = 'num gap-neg';
            tdN.textContent = `${nPct.toFixed(1)}%`;
            tr.appendChild(tdN);

            const tdBar = document.createElement('td');
            const bar = document.createElement('div');
            bar.className = 'split-bar';
            const segY = document.createElement('div');
            segY.className = 'split-yes';
            segY.style.width = `${yPct.toFixed(1)}%`;
            const segN = document.createElement('div');
            segN.className = 'split-no';
            segN.style.width = `${nPct.toFixed(1)}%`;
            bar.appendChild(segY);
            bar.appendChild(segN);
            tdBar.appendChild(bar);
            tr.appendChild(tdBar);

            tbody.appendChild(tr);
        }
    }

    function renderFactionsTable(activeTraders) {
        const tbody = document.getElementById('faction-tbody');
        const wLbl = document.getElementById('faction-weight-label');
        if (!tbody) return;

        const activeWMeta = WEIGHT_META.find((m) => m.key === state.weightMode) || WEIGHT_META[2];
        if (wLbl) wLbl.textContent = `Voice weighted by ${activeWMeta.label}`;
        tbody.textContent = '';

        if (!activeTraders.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 6;
            td.className = 'empty-row';
            td.textContent = 'No open positions in current filter.';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        const totalVoice = activeTraders.reduce((acc, t) => acc + traderTotalVoice(t, state.weightMode), 0);

        for (const fMeta of FACTION_META) {
            const members = activeTraders.filter((t) => t.faction === fMeta.key);
            const bots = members.filter((t) => t.bot).length;
            const pos = members.reduce((acc, t) => acc + t.openMkts, 0);
            const stake = members.reduce((acc, t) => acc + t.totalMtm, 0);
            const yesStake = members.reduce((acc, t) => acc + t.yesMtm, 0);
            const voice = members.reduce((acc, t) => acc + traderTotalVoice(t, state.weightMode), 0);
            const yesPct = stake > 0 ? (100 * yesStake) / stake : null;
            const voicePct = totalVoice > 0 ? (100 * voice) / totalVoice : 0;

            const tr = document.createElement('tr');
            tr.title = fMeta.desc;

            const tdName = document.createElement('td');
            const dot = document.createElement('span');
            dot.className = 'faction-dot';
            dot.style.background = fMeta.color;
            tdName.appendChild(dot);
            tdName.appendChild(document.createTextNode(fMeta.label));
            tr.appendChild(tdName);

            const tdAccts = document.createElement('td');
            tdAccts.className = 'num';
            tdAccts.textContent = String(members.length);
            if (bots > 0) tdAccts.title = `${members.length - bots} humans, ${bots} bots`;
            tr.appendChild(tdAccts);

            const tdPos = document.createElement('td');
            tdPos.className = 'num';
            tdPos.textContent = String(pos);
            tr.appendChild(tdPos);

            const tdStake = document.createElement('td');
            tdStake.className = 'num';
            appendMana(tdStake, stake);
            tr.appendChild(tdStake);

            const tdYes = document.createElement('td');
            tdYes.className = 'num ' + (yesPct === null ? 'cell-muted' : yesPct >= 55 ? 'gap-pos' : yesPct <= 45 ? 'gap-neg' : '');
            tdYes.textContent = yesPct === null ? '\u2014' : `${yesPct.toFixed(0)}%`;
            tr.appendChild(tdYes);

            const tdVoice = document.createElement('td');
            tdVoice.className = 'num';
            tdVoice.textContent = `${voicePct.toFixed(0)}%`;
            tr.appendChild(tdVoice);

            tbody.appendChild(tr);
        }
    }

    function renderTraderMap(activeTraders) {
        const wrap = document.getElementById('trader-map-wrap');
        const readout = document.getElementById('trader-map-readout');
        if (!wrap) return;
        wrap.textContent = '';

        const defaultReadout =
            'Horizontal axis: net position share (100% NO to 100% YES); vertical axis: open markets traded (log scale); marker size: open stake.';
        if (readout) {
            readout.classList.remove('has-hover');
            readout.textContent = defaultReadout;
        }

        if (!activeTraders.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = 'No open traders match the current filter.';
            wrap.appendChild(empty);
            return;
        }

        const measuredW = Math.round(wrap.clientWidth || 920);
        const W = Math.max(300, Math.min(1000, measuredW));
        const narrow = W < 540;
        const H = narrow ? 205 : 226;
        const PAD_L = narrow ? 46 : 56;
        const PAD_R = narrow ? 16 : 24;
        const PAD_T = 22;
        const PAD_B = 28;
        const plotW = W - PAD_L - PAD_R;
        const plotH = H - PAD_T - PAD_B;

        const xFor = (dir) => PAD_L + ((Math.max(-1, Math.min(1, dir)) + 1) / 2) * plotW;
        const maxMkts = Math.max(89, ...activeTraders.map((t) => t.openMkts));
        const logMax = Math.log10(maxMkts);
        const yFor = (mkts) => PAD_T + plotH * (1 - Math.log10(Math.max(1, mkts)) / logMax);

        const svg = svgEl('svg', {
            class: 'trader-map-svg',
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': 'Anonymous trader map plotting net YES/NO share versus open markets traded',
        });

        for (const mTick of [1, 3, 10, 30, 89]) {
            if (mTick > maxMkts) continue;
            const y = yFor(mTick);
            const isSplit = mTick === 3;
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_L,
                    x2: W - PAD_R,
                    y1: y.toFixed(1),
                    y2: y.toFixed(1),
                    stroke: isSplit ? '#cbd5e1' : '#eceff3',
                    'stroke-width': 1,
                    'stroke-dasharray': isSplit ? '4 3' : '',
                })
            );
            const lbl = svgEl('text', { x: PAD_L - 6, y: (y + 3.5).toFixed(1), 'text-anchor': 'end', 'font-size': narrow ? 9 : 10, fill: '#6b7280' });
            lbl.textContent = narrow ? `${mTick}` : `${mTick} mkt${mTick === 1 ? '' : 's'}`;
            svg.appendChild(lbl);
        }

        const xTicks = narrow
            ? [
                { v: -1, txt: '100% NO' },
                { v: -0.75, txt: '', guide: true },
                { v: 0, txt: '50/50', zero: true },
                { v: 0.35, txt: '', guide: true },
                { v: 1, txt: '100% YES' },
            ]
            : [
                { v: -1, txt: '100% NO' },
                { v: -0.75, txt: '', guide: true },
                { v: -0.5, txt: '75% NO' },
                { v: 0, txt: '50 / 50', zero: true },
                { v: 0.35, txt: '', guide: true },
                { v: 0.5, txt: '75% YES' },
                { v: 1, txt: '100% YES' },
            ];
        for (const xt of xTicks) {
            const x = xFor(xt.v);
            svg.appendChild(
                svgEl('line', {
                    x1: x.toFixed(1),
                    x2: x.toFixed(1),
                    y1: PAD_T,
                    y2: xt.guide ? yFor(3).toFixed(1) : (H - PAD_B),
                    stroke: xt.zero ? '#cbd5e1' : xt.guide ? '#dbe2ea' : '#f3f5f8',
                    'stroke-width': 1,
                    'stroke-dasharray': xt.guide || xt.zero ? '3 3' : '',
                })
            );
            if (xt.txt) {
                const lbl = svgEl('text', {
                    x: x.toFixed(1),
                    y: H - 7,
                    'text-anchor': xt.v === -1 ? 'start' : xt.v === 1 ? 'end' : 'middle',
                    'font-size': narrow ? 9 : 10,
                    fill: xt.v < 0 ? '#991b1b' : xt.v > 0 ? '#0f766e' : '#6b7280',
                });
                lbl.textContent = xt.txt;
                svg.appendChild(lbl);
            }
        }

        const qLabels = [
            { x: xFor(-0.88), y: 12, txt: 'Mostly NO', fill: '#b91c1c' },
            { x: xFor(-0.2), y: 12, txt: 'Mixed', fill: '#4338ca' },
            { x: xFor(0.68), y: 12, txt: 'Mostly YES', fill: '#0f766e' },
        ];
        for (const ql of qLabels) {
            const tEl = svgEl('text', { x: ql.x.toFixed(1), y: ql.y, 'text-anchor': 'middle', 'font-size': narrow ? 9 : 10, fill: ql.fill, 'fill-opacity': 0.8, 'font-weight': 600 });
            tEl.textContent = ql.txt;
            svg.appendChild(tEl);
        }

        const colorByFaction = Object.fromEntries(FACTION_META.map((f) => [f.key, f.color]));
        const labelByFaction = Object.fromEntries(FACTION_META.map((f) => [f.key, f.shortLabel]));

        const ordered = activeTraders.slice().sort((a, b) => a.totalMtm - b.totalMtm);
        let leftStack = 0;
        let rightStack = 0;
        for (const t of ordered) {
            let jx = 0;
            let jy = 0;
            if (t.openMkts <= 2 && t.dir <= -0.98) {
                jx = 4 + (leftStack % 5) * (narrow ? 6.5 : 9.5);
                jy = (Math.floor(leftStack / 5) - 0.5) * 9;
                leftStack++;
            } else if (t.openMkts <= 2 && t.dir >= 0.98) {
                jx = -(4 + (rightStack % 5) * (narrow ? 6.5 : 9.5));
                jy = (Math.floor(rightStack / 5) - 0.5) * 9;
                rightStack++;
            }
            const cx = Math.max(PAD_L + 6, Math.min(W - PAD_R - 6, xFor(t.dir) + jx));
            const cy = Math.max(PAD_T + 6, Math.min(H - PAD_B - 6, yFor(t.openMkts) + jy));
            const r = Math.max(4.0, Math.min(narrow ? 9.5 : 11.5, 2.6 + Math.log1p(t.totalMtm) * 0.9));
            const col = colorByFaction[t.faction] || '#64748b';

            let shape;
            if (t.bot) {
                const pts = `${cx.toFixed(1)},${(cy - r).toFixed(1)} ${(cx + r).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + r).toFixed(1)} ${(cx - r).toFixed(1)},${cy.toFixed(1)}`;
                shape = svgEl('polygon', {
                    class: 'map-pt',
                    points: pts,
                    fill: '#ffffff',
                    stroke: col,
                    'stroke-width': 2.0,
                });
            } else {
                shape = svgEl('circle', {
                    class: 'map-pt',
                    cx: cx.toFixed(1),
                    cy: cy.toFixed(1),
                    r: r.toFixed(1),
                    fill: col,
                    'fill-opacity': 0.78,
                    stroke: '#ffffff',
                    'stroke-width': 1.1,
                });
            }

            const onEnter = () => {
                if (!readout) return;
                readout.classList.add('has-hover');
                readout.textContent = '';
                const kind = t.bot ? 'Bot account' : 'Human trader';
                const yesPct = Math.round((100 * t.yesMtm) / t.totalMtm);
                let domainNote = '';
                if (t.aiDir !== null && t.otherDir !== null) {
                    const aiY = Math.round(((t.aiDir + 1) / 2) * 100);
                    const othY = Math.round(((t.otherDir + 1) / 2) * 100);
                    domainNote = ` \u00b7 AI & Science ${aiY}% YES vs. other ${othY}% YES`;
                }
                readout.appendChild(
                    document.createTextNode(
                        `${kind} \u00b7 ${labelByFaction[t.faction]} \u00b7 ${t.openMkts} open (${t.yesCnt}Y / ${t.noCnt}N, ${yesPct}% YES) \u00b7 `
                    )
                );
                appendMana(readout, t.totalMtm);
                readout.appendChild(document.createTextNode(` open stake${domainNote}`));
            };
            const onLeave = () => {
                if (!readout) return;
                readout.classList.remove('has-hover');
                readout.textContent = defaultReadout;
            };
            shape.addEventListener('mouseenter', onEnter);
            shape.addEventListener('mouseleave', onLeave);
            svg.appendChild(shape);
        }

        wrap.appendChild(svg);
    }

    function renderAnalysis(visibleAll) {
        const scopeEl = document.getElementById('analysis-scope');
        if (scopeEl) {
            if (state.sections.size > 0) {
                const names = Array.from(state.sections).sort((a, b) => a.localeCompare(b)).join(', ');
                scopeEl.textContent = `Category table lists all 8 categories. Scatter and trader positions filtered to: ${names}.`;
            } else {
                const liveCount = state.data.items.filter((it) => it.live).length;
                scopeEl.textContent = `Aggregate comparisons across all ${liveCount} live claims.`;
            }
        }

        document.querySelectorAll('.pill[data-acct-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.acctMode === state.acctMode);
        });

        renderCategoryBreakdown();
        renderCalibrationChart(visibleAll);

        const { active, openHumans, openBots, hiddenBots, flatCount } = computeTraderProfiles();
        const logSplit = computeWeightSplit(active, 'logVoice');
        const rawSplit = computeWeightSplit(active, 'raw');

        const detailsSum = document.getElementById('trader-details-summary');
        if (detailsSum) {
            detailsSum.textContent =
                `${active.length} open (${openHumans} humans, ${openBots} bots) \u00b7 ` +
                `Log-voice ${logSplit.yPct.toFixed(0)}% YES vs. Raw stake ${rawSplit.yPct.toFixed(0)}% YES`;
        }

        const covEl = document.getElementById('trader-coverage');
        if (covEl) {
            const parts = [];
            if (state.acctMode === 'humans') {
                parts.push(`${openHumans} open humans`);
                if (hiddenBots > 0) parts.push(`${hiddenBots} bots hidden`);
            } else {
                parts.push(`${active.length} open traders (${openHumans} humans, ${openBots} bots)`);
            }
            if (flatCount > 0) parts.push(`${flatCount} exited excluded`);
            if (state.query.trim()) parts.push('text search applies to claims table only');
            covEl.textContent = parts.join(' \u00b7 ');
        }

        renderWeightComparison(active);
        renderFactionsTable(active);

        // Render map only when details is open (so width measurement is exact)
        const detailsEl = document.getElementById('trader-details');
        if (!detailsEl || detailsEl.open) {
            renderTraderMap(active);
        }
    }

    function renderAll() {
        if (!state.data) return;
        syncHashFromState();
        const visible = getVisibleItems();
        const period = getPeriodSpec(visible.filter((it) => it.live));
        renderSummary(visible);
        populateSectionPicker();
        renderActiveFilters();
        renderControlStates(period);
        renderOverviewChart(visible);
        renderRail(visible);
        renderTable(visible);
        renderAnalysis(visible);
    }

    function onHeaderClick(field) {
        state.activePreset = '';
        const existingIdx = state.sorts.findIndex((s) => s.field === field);
        if (existingIdx === 0) {
            state.sorts[0] = { field, dir: state.sorts[0].dir === 'desc' ? 'asc' : 'desc' };
        } else if (existingIdx > 0) {
            const [moved] = state.sorts.splice(existingIdx, 1);
            state.sorts.unshift(moved);
        } else {
            state.sorts.unshift({ field, dir: DEFAULT_DIR[field] || 'desc' });
            state.sorts = state.sorts.slice(0, 3);
        }
        renderAll();
    }

    function bindEvents() {
        document.querySelectorAll('.pill[data-range]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const r = btn.dataset.range;
                if (!['24h', '7d', '30d', 'all'].includes(r)) return;
                state.range = r;
                renderAll();
            });
        });

        document.querySelectorAll('.pill[data-status]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const st = btn.dataset.status;
                if (!['all', 'open', 'resolved'].includes(st)) return;
                state.statusFilter = st;
                renderAll();
            });
        });

        document.querySelectorAll('.pill[data-chart-view]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const v = btn.dataset.chartView;
                if (!['summary', 'categories', 'selected', 'all'].includes(v)) return;
                state.chartView = v;
                renderAll();
            });
        });

        document.querySelectorAll('.pill[data-chart-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.chartMode;
                if (mode !== 'price' && mode !== 'delta') return;
                state.chartMode = mode;
                renderAll();
            });
        });

        document.querySelectorAll('.pill[data-rail-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const tab = btn.dataset.railTab;
                if (tab !== 'movers' && tab !== 'categories') return;
                state.railTab = tab;
                renderAll();
            });
        });

        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.preset;
                if (!PRESETS[preset]) return;
                state.activePreset = preset;
                state.sorts = PRESETS[preset].map((s) => ({ ...s }));
                renderAll();
            });
        });

        const mobSort = document.getElementById('mobile-sort');
        if (mobSort) {
            mobSort.addEventListener('change', (ev) => {
                const preset = ev.target.value;
                if (!PRESETS[preset]) return;
                state.activePreset = preset;
                state.sorts = PRESETS[preset].map((s) => ({ ...s }));
                renderAll();
            });
        }

        document.querySelectorAll('.pill[data-mobile-cols]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const m = btn.dataset.mobileCols;
                if (m !== 'compact' && m !== 'full') return;
                state.mobileCols = m;
                saveMobileColsLocal();
                renderAll();
            });
        });

        const pinOnlyBtn = document.getElementById('pinned-only-btn');
        if (pinOnlyBtn) {
            pinOnlyBtn.addEventListener('click', () => {
                state.pinnedOnly = !state.pinnedOnly;
                renderAll();
            });
        }

        document.querySelectorAll('.pill[data-acct-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.acctMode;
                if (mode !== 'all' && mode !== 'humans') return;
                state.acctMode = mode;
                renderAll();
            });
        });

        document.querySelectorAll('th.sortable').forEach((th) => {
            th.addEventListener('click', () => onHeaderClick(th.dataset.sort));
        });

        const secPicker = document.getElementById('section-picker');
        if (secPicker) {
            secPicker.addEventListener('change', (ev) => {
                const val = ev.target.value;
                if (val) toggleSection(val);
                ev.target.value = '';
            });
        }

        const txtFilter = document.getElementById('text-filter');
        if (txtFilter) {
            txtFilter.addEventListener('input', (ev) => {
                state.query = ev.target.value;
                renderAll();
            });
        }

        const showUn = document.getElementById('show-unlaunched');
        if (showUn) {
            showUn.addEventListener('change', (ev) => {
                state.showUnlaunched = ev.target.checked;
                renderAll();
            });
        }

        // Re-measure responsive trader map when disclosure opens
        const detailsEl = document.getElementById('trader-details');
        if (detailsEl) {
            detailsEl.addEventListener('toggle', () => {
                if (detailsEl.open && state.data) {
                    const { active } = computeTraderProfiles();
                    renderTraderMap(active);
                }
            });
        }

        // Responsive SVG re-render on viewport resize
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            if (!state.data) return;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                const visible = getVisibleItems();
                renderOverviewChart(visible);
                renderCalibrationChart(visible);
                const dEl = document.getElementById('trader-details');
                if (!dEl || dEl.open) {
                    const { active } = computeTraderProfiles();
                    renderTraderMap(active);
                }
            }, 90);
        });
    }

    async function fetchSnapshot(isBackground) {
        const errBox = document.getElementById('load-error');
        try {
            const resp = await fetch('./data.json', { cache: 'no-cache' });
            const text = await resp.text();
            if (!resp.ok) {
                throw new Error(`HTTP ${resp.status} loading data.json`);
            }
            state.data = enrichSnapshot(JSON.parse(text));
            state.lastFetchMs = Date.now();
            if (errBox) {
                errBox.hidden = true;
                errBox.textContent = '';
            }
            renderAll();
        } catch (err) {
            if (errBox) {
                errBox.hidden = false;
                if (isBackground && state.data) {
                    errBox.textContent = `Auto-refresh failed (${err.message}). Showing snapshot from ${fmtTimestamp(state.data.generatedAt)}.`;
                } else {
                    errBox.textContent = `Could not load live market snapshot: ${err.message}`;
                }
            }
            if (!state.data) {
                const tb = document.getElementById('markets-tbody');
                if (tb) tb.textContent = '';
            }
        }
    }

    function init() {
        loadSavedPrefs();
        loadStateFromHash();
        bindEvents();
        fetchSnapshot(false);

        // Live 15-min refresh while tab is visible + refresh on tab return if stale
        setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchSnapshot(true);
            }
        }, REFRESH_INTERVAL_MS);

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && Date.now() - state.lastFetchMs >= REFRESH_INTERVAL_MS) {
                fetchSnapshot(true);
            }
        });

        setInterval(() => {
            if (state.data && document.visibilityState === 'visible') {
                updateFreshnessDisplay();
            }
        }, 60000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
