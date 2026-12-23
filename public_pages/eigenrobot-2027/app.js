'use strict';

(function () {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const HOUR_MS = 3600000;
    const DAY_MS = 24 * HOUR_MS;
    const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
    const DOUBT = '#b91c1c';
    const HYPE = '#087746';
    const EQUAL = '#687380';
    const DELTA_NEUTRAL = 0.5; // +/- 0.5% treated as flat over period
    const STORAGE_PINS_KEY = 'eigenrobot2027_pins_v1';
    const STORAGE_MOBILE_COLS_KEY = 'eigenrobot2027_mobile_cols_v1';

    const FEATURED_MOVES = 6; // Existing overview size. All movers remain available in the expanded list.
    const WINDOWS = {
        all: { volume: 'volume', change: 'sinceLaunch', label: 'since launch' },
        '24h': { volume: 'vol24h', change: 'change24h', label: '24h' },
        '7d': { volume: 'vol7d', change: 'change7d', label: '7d' },
        '30d': { volume: 'vol30d', change: 'change30d', label: '30d' },
    };

    const state = {
        data: null,
        lastFetchMs: 0,
        range: 'all',          // '24h' | '7d' | '30d' | 'all'
        statusFilter: 'all',  // 'all' | 'open' | 'closed' | 'resolved'
        chartView: 'summary', // 'summary' | 'categories' | 'selected' | 'all'
        chartMode: 'delta',   // 'delta' (vs. Astra 0%) | 'price' (0-100%)
        railTab: 'movers',    // 'movers' | 'categories'
        mobileCols: 'compact', // 'compact' | 'full'
        pinnedOnly: false,
        pinned: new Set(),
        sorts: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'title', dir: 'asc' },
        ],
        activePreset: 'absGap',
        acctMode: 'all',      // 'all' | 'humans'
        weightMode: 'logVoice', // 'logVoice' | 'equal' | 'quad' | 'raw'
        sections: new Set(),
        hiddenLines: new Set(),
        query: '',
        showUnlaunched: false,
        hoveredId: null,
    };

    const PRESETS = {
        absGap: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'title', dir: 'asc' },
        ],
        movers: [
            { field: 'change24hAbs', dir: 'desc' },
            { field: 'volume', dir: 'desc' },
            { field: 'absGap', dir: 'desc' },
        ],
        volume: [
            { field: 'volume', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'title', dir: 'asc' },
        ],
        traders: [
            { field: 'traders', dir: 'desc' },
            { field: 'volume', dir: 'desc' },
            { field: 'title', dir: 'asc' },
        ],
    };

    const DEFAULT_DIR = {
        title: 'asc',
        section: 'asc',
        astraLatest: 'desc',
        probability: 'desc',
        absGap: 'desc',
        change24hAbs: 'desc',
        traders: 'desc',
        volume: 'desc',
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

    function sentiment(value) {
        return value > 0 ? { name: 'Hype', cls: 'gap-pos', color: HYPE }
            : { name: 'Doubt', cls: 'gap-neg', color: DOUBT };
    }

    function comparison(value) {
        const magnitude = Math.abs(value);
        // A category average can be closer to zero than a single market's 0.1% price step.
        const decimals = magnitude > 0 && magnitude < 0.05 ? -Math.floor(Math.log10(magnitude)) : 1;
        return fmtSignedPct(value, decimals);
    }

    function comparisonCell(gap, market, astra) {
        const td = document.createElement('td');
        td.className = 'num cell-gap';
        if (!Number.isFinite(gap)) {
            td.classList.add('cell-muted');
            td.textContent = '—';
            return td;
        }
        td.classList.add(sentiment(gap).cls);
        td.textContent = comparison(gap);
        td.title = `Market ${fmtPct(market)} − Astra ${fmtPct(astra)} = ${td.textContent}`;
        return td;
    }

    function pinButton(item) {
        const button = document.createElement('button');
        const pinned = state.pinned.has(item.id);
        button.type = 'button';
        button.className = 'pin-btn' + (pinned ? ' is-pinned' : '');
        button.textContent = pinned ? '★' : '☆';
        button.title = `${pinned ? 'Unpin' : 'Pin'} ${item.displayTitle}`;
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-pressed', String(pinned));
        button.addEventListener('click', () => togglePin(item.id));
        return button;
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
            if (it.live && it.sparkline.length) {
                it.sinceLaunch = Number((it.probability - it.sparkline[0][1]).toFixed(1));
            }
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
                        if (Number.isInteger(n) && n >= 1) state.pinned.add(n);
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
        if (['all', 'open', 'closed', 'resolved'].includes(st)) state.statusFilter = st;
        const rail = params.get('rail');
        if (['movers', 'categories'].includes(rail)) state.railTab = rail;
        state.hiddenLines = new Set(params.getAll('hide'));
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
                if (Number.isInteger(n) && n >= 1) state.pinned.add(n);
            }
        }
        const q = params.get('q');
        if (q) {
            state.query = q;
            const input = document.getElementById('text-filter');
            if (input) input.value = q;
        }
        const sort = params.get('sort');
        if (Object.hasOwn(PRESETS, sort)) {
            state.activePreset = sort;
            state.sorts = PRESETS[sort].map((s) => ({ ...s }));
        }
    }

    function syncHashFromState() {
        const params = new URLSearchParams();
        for (const section of state.hiddenLines) params.append('hide', section);
        if (state.range !== 'all') params.set('range', state.range);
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

    // Per-row sparkline, with a fixed 0–100% scale and a dashed Astra reference.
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
            fill: EQUAL,
        });
        astraTxt.textContent = `${Math.round(item.astraLatest)}%`;
        svg.appendChild(astraTxt);

        const winPts = item.live ? extractWindowSeries(item, tMin, tMax) : [];
        if (winPts.length >= 2) {
            const coords = winPts.map(([ts, pct]) => [xFor(ts), yFor(pct)]);
            const strokeColor = sentiment(item.gap).color;
            const lineD = buildStepPath(coords);
            const firstX = coords[0][0].toFixed(1);
            const lastX = coords[coords.length - 1][0].toFixed(1);
            svg.appendChild(svgEl('path', {
                d: `${lineD} L${lastX},${astraY} L${firstX},${astraY} Z`,
                fill: strokeColor + '1f',
            }));

            svg.appendChild(
                svgEl('line', {
                    x1: plotX0,
                    x2: plotX1,
                    y1: astraY,
                    y2: astraY,
                    stroke: EQUAL,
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
                    stroke: EQUAL,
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
                fill: EQUAL,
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

    function biggestMovers(items) {
        const { change, volume } = WINDOWS[state.range];
        return items.filter((it) => Number.isFinite(it[change]) && it[change] !== 0)
            .sort((a, b) => Math.abs(b[change]) - Math.abs(a[change]) || b[volume] - a[volume]);
    }

    function renderLineFilters(items) {
        const group = document.getElementById('line-filters');
        const categories = [...new Set(items.map((it) => it.section))].sort();
        const hidden = categories.filter((sec) => state.hiddenLines.has(sec)).length;
        group.replaceChildren();
        group.hidden = !categories.length;
        for (const section of [null, ...categories]) {
            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = section ? !state.hiddenLines.has(section) : hidden === 0;
            box.indeterminate = !section && hidden > 0 && hidden < categories.length;
            box.value = section || '';
            box.addEventListener('change', () => {
                for (const sec of section ? [section] : categories) {
                    if (box.checked) state.hiddenLines.delete(sec);
                    else state.hiddenLines.add(sec);
                }
                syncHashFromState();
                renderOverviewChart(getVisibleItems());
                group.querySelectorAll('input')[section ? categories.indexOf(section) + 1 : 0].focus({ preventScroll: true });
            });
            label.append(box, section || 'All');
            group.appendChild(label);
        }
    }

    function renderChartLegend(isDelta) {
        const legend = document.getElementById('overview-legend');
        const caption = {
            summary: state.pinned.size ? 'Pinned predictions' : 'Biggest moves',
            selected: state.pinned.size ? 'Pinned predictions' : 'Biggest moves',
            categories: 'Category averages',
            all: 'All predictions',
        }[state.chartView];
        document.getElementById('overview-title').textContent =
            'Market history' + (state.range === 'all' ? '' : ` (${state.range})`);
        if (state.chartView === 'summary') {
            const mean = document.createElement('span');
            mean.className = 'mean-key';
            mean.textContent = 'Average';
            legend.appendChild(mean);
        }
        legend.append(caption);
        const key = document.createElement('span');
        key.className = 'comparison-key';
        for (const value of [-1, 1]) {
            const label = document.createElement('span');
            const { name, cls } = sentiment(value);
            label.className = cls;
            label.textContent = name;
            key.appendChild(label);
        }
        legend.append(key);
        if (!isDelta) legend.append('Latest comparison');
    }

    function renderSelectedTray(pins) {
        const tray = document.getElementById('selected-tray');
        tray.hidden = !pins.length;
        tray.replaceChildren();
        for (const it of pins) {
            const entry = document.createElement('div');
            entry.className = 'pin-pill';
            entry.dataset.id = it.id;
            const title = document.createElement('button');
            title.type = 'button';
            title.className = 'pin-pill-title';
            title.textContent = it.displayTitle;
            title.addEventListener('click', () => jumpToRow(it.id));
            entry.addEventListener('mouseenter', () => setHoveredMarket(it.id));
            entry.addEventListener('mouseleave', () => setHoveredMarket(null));
            entry.append(pinButton(it), title);
            tray.appendChild(entry);
        }
        if (pins.length > 1) {
            const clear = document.createElement('button');
            clear.type = 'button';
            clear.className = 'filter-clear-btn';
            clear.textContent = 'Clear pins';
            clear.addEventListener('click', () => {
                state.pinned.clear();
                state.pinnedOnly = false;
                savePinsLocal();
                renderAll();
            });
            tray.appendChild(clear);
        }
    }

    // Each event changes one market's contribution until its next observation.
    // A prediction enters the average only when its market first exists.
    function historySeries(items, win) {
        const events = [];
        for (const it of items) {
            const points = extractWindowSeries(it, win.tMin, win.tMax);
            for (const [ts, price] of points) events.push({ ts, price, it });
            for (const [ts] of it._astraPts) {
                if (ts > points[0][0] && ts <= win.tMax) {
                    events.push({ ts, price: sampleStepAt(it.sparkline, ts), it });
                }
            }
        }
        events.sort((a, b) => a.ts - b.ts);
        const last = new Map();
        const series = [];
        let market = 0;
        let astra = 0;
        for (const { ts, price, it } of events) {
            const previous = last.get(it);
            const forecast = astraAt(it, ts);
            market += Math.round(price * 10) - (previous ? previous.price : 0);
            astra += Math.round(forecast * 10) - (previous ? previous.forecast : 0);
            last.set(it, { price: Math.round(price * 10), forecast: Math.round(forecast * 10) });
            const divisor = 10 * last.size;
            const point = { ts, price: market / divisor, astra: astra / divisor, gap: (market - astra) / divisor, n: last.size };
            if (series.length && series[series.length - 1].ts === ts) series.pop();
            series.push(point);
        }
        return series;
    }

    // Position relative to the plot so long titles never resize the chart under the pointer.
    function chartTooltip(wrap) {
        const tip = document.createElement('div');
        tip.className = 'chart-tooltip';
        tip.hidden = true;
        tip.setAttribute('role', 'tooltip');
        wrap.appendChild(tip);
        function show(x, y, title, detail) {
            const name = document.createElement('strong');
            name.textContent = title;
            tip.replaceChildren(name, detail);
            tip.hidden = false;
            const rect = wrap.getBoundingClientRect();
            const left = x - rect.left;
            const top = y - rect.top;
            const w = tip.offsetWidth;
            const h = tip.offsetHeight;
            const tx = left + w + 14 < rect.width ? left + 12 : left - w - 12;
            const ty = top > h + 12 ? top - h - 10 : top + 14;
            tip.style.left = Math.max(0, Math.min(tx, rect.width - w)) + 'px';
            tip.style.top = Math.min(ty, rect.height - h) + 'px';
        }
        return { show, hide: () => { tip.hidden = true; } };
    }

    function marketDetail(price, astra, gap) {
        return `Market ${fmtPct(price)} · Astra ${fmtPct(astra)} · ${comparison(gap)}`;
    }

    function setHoveredMarket(id) {
        if (state.hoveredId === id) return;
        state.hoveredId = id;
        const chart = document.getElementById('overview-chart-wrap');
        chart.classList.toggle('has-highlight', id !== null && !!chart.querySelector(`.overview-line[data-id="${id}"]`));
        document.querySelectorAll('.overview-line[data-id], .mover-item, .pin-pill, #markets-tbody tr[data-id], .cal-svg [data-id]').forEach((el) => {
            el.classList.toggle('is-highlighted', Number(el.dataset.id) === id);
        });
    }

    function renderOverviewChart(visibleAll) {
        const wrap = document.getElementById('overview-chart-wrap');
        const isDelta = state.chartMode === 'delta';
        const available = visibleAll.filter((it) => it.live && it.sparkline.length >= 2);
        renderLineFilters(available);
        const liveItems = available.filter((it) => !state.hiddenLines.has(it.section));
        const pins = liveItems.filter((it) => state.pinned.has(it.id));
        const focused = state.chartView === 'summary' || state.chartView === 'selected';
        const chartItems = focused ? (state.pinned.size ? pins : biggestMovers(liveItems).slice(0, FEATURED_MOVES)) : liveItems;
        const volItems = state.chartView === 'selected' ? chartItems : liveItems;
        wrap.replaceChildren();
        renderSelectedTray(focused ? pins : []);
        document.getElementById('overview-legend').replaceChildren();
        if (!volItems.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = !available.length ? 'No market history matches these filters.'
                : !liveItems.length ? 'All categories are hidden.'
                : state.pinned.size ? 'No pinned predictions in these categories.'
                : 'No moves in this window.';
            wrap.appendChild(empty);
            return;
        }

        const win = getChartWindow(available);
        const W = Math.max(280, Math.round(wrap.clientWidth) - 20);
        const narrow = W < 520;
        const PAD_L = narrow ? 42 : 50;
        const PAD_R = 20;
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

        let yMin = 0;
        let yMax = 100;
        if (isDelta) {
            let lo = -25;
            let hi = 15;
            for (const it of volItems) {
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
        renderChartLegend(isDelta);

        const svg = svgEl('svg', {
            class: state.chartView === 'all' ? 'overview-svg all-lines' : 'overview-svg',
            viewBox: `0 0 ${W} ${H}`,
            role: 'group',
            'aria-label': 'Manifold probabilities, differences from Astra in percentage points, and trading volume',
        });

        const clipId = 'plot-clip';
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
                    stroke: isZeroDelta ? EQUAL : '#eceff4',
                    'stroke-width': isZeroDelta ? 1.45 : 1,
                    'stroke-dasharray': isZeroDelta ? '4 3' : '',
                })
            );
            const lbl = svgEl('text', {
                x: PAD_L - 6,
                y: (y + 3.5).toFixed(1),
                'text-anchor': 'end',
                'font-size': narrow ? 9.5 : 10,
                fill: isZeroDelta ? EQUAL : '#6b7280',
                'font-weight': isZeroDelta ? 600 : 400,
            });
            lbl.textContent = isDelta
                ? (tick === 0 ? 'Astra' : fmtSignedPct(tick, 0))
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

        const lines = [];
        function addLine(title, members, kind) {
            const series = historySeries(members, win);
            const item = kind === 'claim' ? members[0] : null;
            const points = series.map((pt) => [xFor(pt.ts), yFor(isDelta ? pt.gap : pt.price)]);
            const last = series[series.length - 1];
            const average = kind === 'mean';
            const color = average ? '#222b36' : sentiment(last.gap).color;
            const path = svgEl('path', {
                class: 'overview-line ' + kind,
                d: buildStepPath(points),
                fill: 'none',
                stroke: average || !isDelta ? color : 'url(#sentiment)',
                'stroke-width': average ? 2.5 : state.chartView === 'all' ? 1.35 : 1.9,
                'stroke-linejoin': 'round',
                'aria-label': title,
                tabindex: 0,
            });
            if (item) path.dataset.id = item.id;
            if (kind === 'category') path.dataset.category = title;
            plotG.appendChild(path);
            lines.push({ path, title, points, series, item, average });
        }

        // The same history line can cross Astra in either direction.
        if (isDelta) {
            const gradient = svgEl('linearGradient', {
                id: 'sentiment', gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: PLOT_T, y2: PLOT_B,
            });
            // Equal counts as doubt, so the whole stroke of a line on Astra falls below the split.
            const offset = (yFor(0) - 1 - PLOT_T) / PLOT_H;
            for (const color of [HYPE, DOUBT]) gradient.appendChild(svgEl('stop', { offset, 'stop-color': color }));
            defs.appendChild(gradient);
        }
        if (state.chartView === 'categories') {
            for (const [section, list] of Map.groupBy(liveItems, (it) => it.section)) {
                addLine(section, list, 'category');
            }
        } else {
            if (state.chartView === 'summary') addLine('Average', liveItems, 'mean');
            for (const it of chartItems) addLine(it.displayTitle, [it], 'claim');
        }

        const marker = svgEl('circle', { r: 4, stroke: '#fff', 'stroke-width': 1.5, visibility: 'hidden', 'pointer-events': 'none' });
        const guide = svgEl('line', {
            y1: PLOT_T, y2: VOL_B, stroke: EQUAL, 'stroke-dasharray': '2 3', 'pointer-events': 'none', visibility: 'hidden',
        });
        svg.append(guide, marker);
        wrap.appendChild(svg);
        const tooltip = chartTooltip(wrap);
        function clearHighlight() {
            tooltip.hide();
            marker.setAttribute('visibility', 'hidden');
            guide.setAttribute('visibility', 'hidden');
            setHoveredMarket(null);
            plotG.querySelector('.active-line')?.classList.remove('active-line');
        }
        function inspect(line, index, x) {
            const pt = line.series[index];
            const y = line.points[index][1];
            const at = win.tMin + (x - PAD_L) * win.tSpan / plotW;
            const loc = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
            const title = line.item ? line.title : `${line.title} · ${pt.n} prediction${pt.n === 1 ? '' : 's'}`;
            tooltip.show(loc.x, loc.y, title, `${fmtHoverDate(at, win.tSpan)} · ${marketDetail(pt.price, pt.astra, pt.gap)}`);
            marker.setAttribute('cx', x);
            marker.setAttribute('cy', y);
            marker.setAttribute('fill', line.average ? '#222b36' : sentiment(pt.gap).color);
            marker.setAttribute('visibility', 'visible');
            guide.setAttribute('x1', x);
            guide.setAttribute('x2', x);
            guide.setAttribute('visibility', 'visible');
            setHoveredMarket(line.item ? line.item.id : null);
            plotG.querySelector('.active-line')?.classList.remove('active-line');
            line.path.classList.add('active-line');
        }
        // Measure distance to both horizontal prices and vertical trades, including coincident trades.
        function scrub(event) {
            const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
            let nearest;
            let distance = event.pointerType === 'touch' ? 18 : 8;
            for (const line of lines) {
                for (let i = 0; i < line.points.length; i++) {
                    const [px, py] = line.points[i];
                    if (px > x + distance) break;
                    const next = line.points[i + 1];
                    const end = next ? next[0] : px;
                    if (end < x - distance) continue;
                    const sx = Math.min(end, Math.max(x, px));
                    const dy = next && (y - py) * (y - next[1]) <= 0 ? Math.abs(x - end) : Infinity;
                    const dx = Math.hypot(sx - x, py - y);
                    const d = Math.min(dx, dy);
                    if (d <= distance) {
                        nearest = { line, index: dy <= dx ? i + 1 : i, sx: dy <= dx ? end : sx };
                        distance = d;
                    }
                }
            }
            if (nearest) inspect(nearest.line, nearest.index, nearest.sx);
            else clearHighlight();
        }
        svg.addEventListener('pointermove', scrub);
        svg.addEventListener('pointerdown', scrub);
        svg.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType !== 'touch') clearHighlight();
        });
        for (const line of lines) {
            line.path.addEventListener('focus', () => inspect(line, line.points.length - 1, W - PAD_R));
            line.path.addEventListener('blur', clearHighlight);
            line.path.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') clearHighlight();
                if (line.item && event.key === 'Enter') jumpToRow(line.item.id);
            });
        }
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

    // Prices arrive in tenths of a percentage point. Sum integers so exact ties stay ties.
    function average(items, field) {
        if (!items.length) return null;
        return items.reduce((sum, it) => sum + Math.round(it[field] * 10), 0) / (10 * items.length);
    }

    function categoryRows(live) {
        const { change, volume } = WINDOWS[state.range];
        const rows = [];
        for (const [sec, items] of Map.groupBy(live, (it) => it.section)) {
            const moved = items.filter((it) => Number.isFinite(it[change]));
            rows.push({
                sec, n: items.length,
                avgA: average(items, 'astraLatest'),
                avgM: average(items, 'probability'),
                avgG: average(items, 'gap'),
                avgD: average(moved, change),
                nD: moved.length,
                vol: items.reduce((sum, it) => sum + it[volume], 0),
            });
        }
        return rows.sort((a, b) => a.avgG - b.avgG);
    }

    function renderRail(visibleAll) {
        const body = document.getElementById('rail-body');
        const liveVis = visibleAll.filter((it) => it.live);
        const period = WINDOWS[state.range];
        document.getElementById('rail-movers-tab').textContent = `Biggest moves (${period.label})`;

        document.querySelectorAll('.pill[data-rail-tab]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.railTab === state.railTab);
        });

        body.textContent = '';

        if (state.railTab === 'categories') {
            const rows = categoryRows(liveVis);
            const table = document.createElement('table');
            table.className = 'rail-cat-table';
            table.setAttribute('aria-label', 'Category summary filter');
            const thead = document.createElement('thead');
            const htr = document.createElement('tr');
            for (const [txt, cls] of [['Category', ''], ['N', 'num'], ['Doubt/Hype', 'num'], [state.range === 'all' ? 'Δ launch' : `${period.label} Δ`, 'num']]) {
                const th = document.createElement('th');
                if (cls) th.className = cls;
                th.textContent = txt;
                htr.appendChild(th);
            }
            thead.appendChild(htr);
            table.appendChild(thead);

            const tbody = document.createElement('tbody');
            for (const r of rows) {
                const { avgD } = r;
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

                tr.appendChild(comparisonCell(r.avgG, r.avgM, r.avgA));

                const tdD = document.createElement('td');
                tdD.className = 'num ' + (
                    avgD === null ? 'cell-muted' : avgD <= -DELTA_NEUTRAL ? 'gap-neg' : avgD >= DELTA_NEUTRAL ? 'gap-pos' : 'gap-zero'
                );
                tdD.textContent = avgD === null ? '\u2014' : fmtSignedPct(avgD, 1);
                tdD.title = `${r.nD} of ${r.n} markets have a ${period.label} baseline`;
                tr.appendChild(tdD);

                tbody.appendChild(tr);
            }
            table.appendChild(tbody);
            body.appendChild(table);
            return;
        }

        // Biggest movers list
        const movers = biggestMovers(liveVis);
        if (!movers.length) {
            const empty = document.createElement('div');
            empty.className = 'rail-empty';
            empty.textContent = liveVis.some((it) => Number.isFinite(it[period.change]))
                ? 'No price changes in this window.'
                : 'No markets have a full baseline for this window.';
            body.appendChild(empty);
            return;
        }

        const ul = document.createElement('ul');
        ul.className = 'mover-list';
        for (const it of movers) {
            const dVal = it[period.change];
            const li = document.createElement('li');
            li.className = 'mover-item';
            li.dataset.id = String(it.id);
            li.addEventListener('mouseenter', () => setHoveredMarket(it.id));
            li.addEventListener('mouseleave', () => setHoveredMarket(null));

            li.appendChild(pinButton(it));
            const main = document.createElement('div');
            main.className = 'mover-main';
            const a = document.createElement('a');
            a.href = it.url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = it.displayTitle;
            main.appendChild(a);
            li.appendChild(main);

            const nums = document.createElement('div');
            nums.className = 'mover-nums';
            const del = document.createElement('span');
            del.className = 'mover-delta ' + (dVal > 0 ? 'gap-pos' : 'gap-neg');
            del.textContent = (dVal > 0 ? '\u25b2 ' : '\u25bc ') + fmtPct(Math.abs(dVal), 1);
            nums.appendChild(del);
            li.appendChild(nums);

            ul.appendChild(li);
        }
        body.appendChild(ul);
        if (movers.length > FEATURED_MOVES) {
            const rest = document.createElement('details');
            const label = document.createElement('summary');
            label.textContent = `More moves (${movers.length - FEATURED_MOVES})`;
            const more = document.createElement('ul');
            more.className = 'mover-list';
            more.append(...Array.from(ul.children).slice(FEATURED_MOVES));
            rest.append(label, more);
            body.appendChild(rest);
        }
    }

    // Sorting & filtering
    function getSortValue(item, field) {
        if (field === 'title') return item.displayTitle;
        if (field === 'change24hAbs') {
            return Number.isFinite(item.change24h) ? Math.abs(item.change24h) : null;
        }
        return item[field];
    }

    function compareField(a, b, field, dir) {
        const av = getSortValue(a, field);
        const bv = getSortValue(b, field);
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

    function sortItems(items) {
        return items.slice().sort((a, b) => {
            if (
                a.live !== b.live &&
                state.sorts[0] &&
                !['astraLatest', 'section', 'title'].includes(state.sorts[0].field)
            ) {
                return a.live ? -1 : 1;
            }
            for (const spec of state.sorts) {
                const cmp = compareField(a, b, spec.field, spec.dir);
                if (cmp !== 0) return cmp;
            }
            return a.displayTitle.localeCompare(b.displayTitle);
        });
    }

    function getVisibleItems() {
        if (!state.data) return [];
        const q = state.query.trim().toLowerCase();
        return state.data.items.filter((item) => {
            if (!state.showUnlaunched && !item.live) return false;
            if (state.statusFilter !== 'all' && item.status !== state.statusFilter) return false;
            if (state.pinnedOnly && !state.pinned.has(item.id)) return false;
            if (state.sections.size > 0 && !state.sections.has(item.section)) return false;
            if (q) {
                const hay = (
                    item.displayTitle + ' ' +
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

    function renderSummary(visible) {
        const s = state.data.summary;
        const live = visible.filter((it) => it.live);
        const open = live.filter((it) => it.status === 'open');
        const period = WINDOWS[state.range];
        const claims = document.getElementById('stat-claims');
        claims.textContent = `${open.length} Open Prediction${open.length === 1 ? '' : 's'}`;
        for (const status of ['closed', 'resolved']) {
            const count = live.filter((it) => it.status === status).length;
            const label = document.getElementById(`stat-${status}`);
            label.hidden = count === 0;
            label.textContent = count ? `${count} ${status}` : '';
            document.querySelector(`[data-status="${status}"]`).hidden = !s[status + 'Count'];
        }

        const vol = document.getElementById('stat-volume');
        vol.replaceChildren();
        appendMana(vol, live.reduce((sum, it) => sum + it[period.volume], 0));
        document.getElementById('label-volume').textContent = state.range === 'all' ? 'volume' : `${state.range} volume`;
        const traders = new Set(live.flatMap((it) => it.traderIdx)).size;
        const positions = live.reduce((sum, it) => sum + it.openTraders, 0);
        document.getElementById('stat-traders').textContent = `${traders.toLocaleString('en-US')} trader${traders === 1 ? '' : 's'}`;
        document.getElementById('stat-positions').textContent = `${positions.toLocaleString('en-US')} position${positions === 1 ? '' : 's'}`;

        const heading = document.getElementById('stat-gap');
        heading.replaceChildren();
        if (open.length) {
            const mean = average(open, 'gap');
            const tag = document.createElement('strong');
            tag.className = sentiment(mean).cls;
            tag.textContent = sentiment(mean).name;
            const magnitude = Math.abs(mean);
            const points = magnitude < 0.05 ? 'less than 0.1' : magnitude.toFixed(1);
            const unit = points === '1.0' ? 'point' : 'points';
            const difference = mean === 0 ? 'match Astra' :
                `average ${points} percentage ${unit} ${mean > 0 ? 'above' : 'below'} Astra`;
            heading.append(tag, ` · Market prices ${difference}`);
            heading.title = `Equal weight per open prediction (${open.length} of ${s.openCount})`;
        } else {
            heading.textContent = 'Market history';
            heading.removeAttribute('title');
        }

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
        const total = state.showUnlaunched ? s.totalCount : s.liveCount;
        scopeCount.hidden = visible.length === total;
        scopeCount.textContent = scopeCount.hidden ? '' : `${visible.length} of ${total}`;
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

    function renderControlStates() {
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

        document.getElementById('th-spark').textContent =
            state.range === 'all' ? 'Market history' : `History (${state.range})`;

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
        const win = getChartWindow(liveVis.length ? liveVis : state.data.items.filter((i) => i.live));
        const visible = sortItems(visibleRaw);
        const nowMs = state.data.generatedAtMs || Date.now();

        tbody.textContent = '';

        if (!visible.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = tbody.closest('table').tHead.rows[0].cells.length;
            td.className = 'empty-row';
            td.textContent = 'No predictions match the current filter.';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        const maxVol = Math.max(1, ...visible.map((it) => Number(it.volume || 0)));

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
            const label = item.displayTitle;

            // Pin button
            const tdPin = document.createElement('td');
            tdPin.className = 'center col-cell-pin';
            if (item.live) tdPin.appendChild(pinButton(item));
            tr.appendChild(tdPin);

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

            const tdGap = comparisonCell(item.gap, item.probability, item.astraLatest);
            tdGap.classList.add('col-cell-gap');
            tr.appendChild(tdGap);

            // Period Change (honest null -> dash with launch timestamp tooltip)
            const tdChg = document.createElement('td');
            tdChg.className = 'num cell-chg col-cell-chg';
            const dVal = item.change24h;
            if (!item.live || dVal === null || dVal === undefined) {
                tdChg.classList.add('cell-muted');
                tdChg.textContent = '\u2014';
                if (item.live && item.createdTime) {
                    tdChg.title = `Launched ${fmtTimestamp(new Date(item.createdTime).toISOString())} (younger than 24h)`;
                }
            } else {
                tdChg.textContent = fmtSignedPct(dVal, 1);
                if (dVal <= -DELTA_NEUTRAL) tdChg.classList.add('gap-neg');
                else if (dVal >= DELTA_NEUTRAL) tdChg.classList.add('gap-pos');
                else tdChg.classList.add('gap-zero');
                tdChg.title = 'Probability change over the last 24 hours';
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

            // Lifetime volume, independent of the chart window
            const tdVol = document.createElement('td');
            tdVol.className = (item.live ? 'num vol-cell' : 'num cell-muted') + ' col-cell-volume';
            const volVal = item.volume;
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

    function renderCategoryBreakdown(visible) {
        const tbody = document.getElementById('cat-breakdown-tbody');
        document.getElementById('category-volume').textContent = state.range === 'all' ? 'Volume' : `${state.range} vol`;
        if (!tbody || !state.data) return;
        const live = visible.filter((it) => it.live);
        const rows = categoryRows(live);
        tbody.textContent = '';
        for (const r of rows) {
            const tr = document.createElement('tr');
            tr.className = 'row-clickable' + (state.sections.has(r.sec) ? ' row-selected' : '');
            tr.title = state.sections.has(r.sec) ? `Remove ${r.sec} filter` : `Filter by ${r.sec}`;
            tr.addEventListener('click', () => toggleSection(r.sec));

            const tdSec = document.createElement('td');
            tdSec.textContent = r.sec;
            tr.append(tdSec, comparisonCell(r.avgG, r.avgM, r.avgA));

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

            const tdV = document.createElement('td');
            tdV.className = 'num';
            appendMana(tdV, r.vol);
            tr.appendChild(tdV);

            tbody.appendChild(tr);
        }
    }

    function renderCalibrationChart(visible) {
        const wrap = document.getElementById('calibration-chart-wrap');
        const items = visible.filter((it) => it.status === 'open');
        wrap.replaceChildren();
        if (!items.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = 'No open predictions match these filters.';
            wrap.appendChild(empty);
            return;
        }
        const W = wrap.clientWidth;
        const H = W < 400 ? 250 : 300;
        const left = 52;
        const right = W - 18;
        const top = 14;
        const bottom = H - 40;
        const min = Math.max(0, Math.min(25, Math.floor(Math.min(...items.map((it) => it.astraLatest)) / 25) * 25));
        const x = (pct) => left + (pct - min) * (right - left) / (100 - min);
        const y = (pct) => bottom - pct * (bottom - top) / 100;
        const svg = svgEl('svg', {
            class: 'cal-svg', viewBox: `0 0 ${W} ${H}`,
            role: 'group', 'aria-label': 'Market versus Astra. Larger dots represent more volume.',
        });
        function label(px, py, str, attrs = {}) {
            const text = svgEl('text', { x: px, y: py, 'text-anchor': 'middle', 'font-size': 11, fill: '#55616e', ...attrs });
            text.textContent = str;
            svg.appendChild(text);
        }
        for (const pct of [0, 25, 50, 75, 100]) {
            svg.appendChild(svgEl('line', { x1: left, x2: right, y1: y(pct), y2: y(pct), stroke: '#e6ebf0' }));
            label(left - 6, y(pct) + 4, `${pct}%`, { 'text-anchor': 'end' });
        }
        for (let pct = min; pct <= 100; pct += W < 400 ? 25 : 12.5) {
            svg.appendChild(svgEl('line', { x1: x(pct), x2: x(pct), y1: top, y2: bottom, stroke: '#edf0f3' }));
            label(x(pct), bottom + 16, `${pct}%`);
        }
        const centerY = (bottom + top) / 2;
        label(11, centerY, 'Market', { transform: `rotate(-90 11 ${centerY})`, 'font-weight': 600 });
        label((left + right) / 2, H - 4, 'Astra', { 'font-weight': 600 });
        svg.appendChild(svgEl('line', {
            class: 'equality-line',
            x1: x(min), y1: y(min), x2: x(100), y2: y(100),
            stroke: EQUAL, 'stroke-width': 1.5, 'stroke-dasharray': '5 4',
        }));
        wrap.appendChild(svg);
        const tooltip = chartTooltip(wrap);
        const maxVolume = Math.max(1, ...items.map((it) => it.volume));
        // Real coordinates keep small differences on the correct side of the diagonal.
        for (const it of items.sort((a, b) => b.volume - a.volume)) {
            const cx = x(it.astraLatest);
            const cy = y(it.probability);
            const detail = marketDetail(it.probability, it.astraLatest, it.gap);
            const dot = svgEl('circle', {
                class: 'map-pt', 'data-id': it.id, cx, cy,
                r: 3.4 + 4.8 * Math.sqrt(it.volume / maxVolume),
                fill: sentiment(it.gap).color, 'fill-opacity': 0.74,
                stroke: '#fff', 'stroke-width': 0.9, tabindex: 0, role: 'link',
                'aria-label': `${it.displayTitle}. ${detail}`,
            });
            const show = () => {
                const loc = new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM());
                tooltip.show(loc.x, loc.y, it.displayTitle, `${detail} · ${fmtManaPlain(it.volume)}`);
                setHoveredMarket(it.id);
            };
            const hide = () => {
                tooltip.hide();
                setHoveredMarket(null);
            };
            dot.addEventListener('pointerenter', show);
            dot.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') hide(); });
            dot.addEventListener('focus', show);
            dot.addEventListener('blur', hide);
            dot.addEventListener('click', (ev) => {
                if (ev.pointerType !== 'touch') jumpToRow(it.id);
            });
            dot.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') jumpToRow(it.id);
                if (ev.key === 'Escape') hide();
            });
            svg.appendChild(dot);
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
        document.querySelectorAll('.pill[data-acct-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.acctMode === state.acctMode);
        });

        renderCategoryBreakdown(visibleAll);
        renderCalibrationChart(visibleAll);

        const { active, openHumans, openBots, hiddenBots, flatCount } = computeTraderProfiles();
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
            if (state.query.trim() || state.pinnedOnly) parts.push('Positions include all predictions in the selected categories');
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
        setHoveredMarket(null);
        renderSummary(visible);
        populateSectionPicker();
        renderActiveFilters();
        renderControlStates();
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
        }
        renderAll();
    }

    function bindEvents() {
        // Section links must preserve the current filters in the URL fragment.
        document.querySelectorAll('a[href^="#"]').forEach((link) => {
            link.addEventListener('click', (event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                document.getElementById(link.hash.slice(1)).scrollIntoView();
            });
        });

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
                if (!['all', 'open', 'closed', 'resolved'].includes(st)) return;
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

    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
