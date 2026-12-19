'use strict';

(function () {
    const SVG_NS = 'http://www.w3.org/2000/svg';

    const state = {
        data: null,
        sorts: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        activePreset: 'absGap',
        section: '',
        query: '',
        showUnlaunched: false,
    };

    const PRESETS = {
        absGap: [
            { field: 'absGap', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        gapAsc: [
            { field: 'gap', dir: 'asc' },
            { field: 'traders', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        traders: [
            { field: 'traders', dir: 'desc' },
            { field: 'volume', dir: 'desc' },
            { field: 'id', dir: 'asc' },
        ],
        volume: [
            { field: 'volume', dir: 'desc' },
            { field: 'traders', dir: 'desc' },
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
        gap: 'asc',
        traders: 'desc',
        volume: 'desc',
        liquidity: 'desc',
    };

    function fmtPct(val, decimals) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const d = decimals === undefined ? 1 : decimals;
        return Number(val).toFixed(d) + '%';
    }

    function fmtMana(val) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const n = Math.round(Number(val));
        return '\u1e40' + n.toLocaleString('en-US');
    }

    function fmtGap(val) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const n = Number(val);
        const sign = n > 0 ? '+' : n < 0 ? '\u2212' : '';
        return sign + Math.abs(n).toFixed(1) + ' pp';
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

    function svgEl(tag, attrs) {
        const el = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            el.setAttribute(k, String(v));
        }
        return el;
    }

    function buildSparkline(item) {
        const W = 108;
        const H = 32;
        const PAD_X = 2;
        const PAD_Y = 3;
        const innerW = W - PAD_X * 2;
        const innerH = H - PAD_Y * 2;

        const yFor = (pct) => {
            const clamped = Math.max(0, Math.min(100, Number(pct)));
            return PAD_Y + innerH * (1 - clamped / 100);
        };

        const svg = svgEl('svg', {
            class: 'sparkline',
            width: W,
            height: H,
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': item.live
                ? `Market trend: started at ${item.astraInitial}%, now ${item.probability}%`
                : 'Not yet live',
        });

        // Subtle 0%, 50%, 100% scale bounds
        for (const level of [0, 50, 100]) {
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_X,
                    x2: W - PAD_X,
                    y1: yFor(level).toFixed(1),
                    y2: yFor(level).toFixed(1),
                    stroke: level === 50 ? '#e5ebf1' : '#f1f4f8',
                    'stroke-width': 1,
                })
            );
        }

        const astraYNum = yFor(item.astraLatest);
        const astraY = astraYNum.toFixed(1);

        const pts = item.sparkline || [];
        if (pts.length >= 2) {
            const t0 = pts[0][0];
            const t1 = pts[pts.length - 1][0];
            const span = Math.max(1, t1 - t0);
            const coords = pts.map(([ts, pct]) => {
                const x = PAD_X + ((ts - t0) / span) * innerW;
                const y = yFor(pct);
                return [x, y];
            });

            const strokeColor =
                item.gap < -0.05 ? '#b42318' : item.gap > 0.05 ? '#157347' : '#64748b';
            const fillColor =
                item.gap < -0.05
                    ? 'rgba(180, 35, 24, 0.14)'
                    : item.gap > 0.05
                        ? 'rgba(21, 115, 71, 0.15)'
                        : 'none';

            // Step-after polyline matches prediction-market price jumps honestly
            const pathParts = [];
            for (let i = 0; i < coords.length; i++) {
                const [x, y] = coords[i];
                if (i === 0) {
                    pathParts.push(`M${x.toFixed(1)},${y.toFixed(1)}`);
                } else {
                    const prevY = coords[i - 1][1];
                    pathParts.push(`L${x.toFixed(1)},${prevY.toFixed(1)}`);
                    pathParts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
                }
            }
            const lineD = pathParts.join(' ');

            // Shaded ribbon between Astra's reference line and the market curve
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

            // Dashed horizontal reference line for Astra's latest prediction
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_X,
                    x2: W - PAD_X,
                    y1: astraY,
                    y2: astraY,
                    stroke: '#d97706',
                    'stroke-opacity': 0.72,
                    'stroke-width': 1.1,
                    'stroke-dasharray': '2.5 2',
                })
            );

            svg.appendChild(
                svgEl('path', {
                    d: lineD,
                    fill: 'none',
                    stroke: strokeColor,
                    'stroke-width': 1.7,
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round',
                })
            );

            const [endX, endY] = coords[coords.length - 1];
            svg.appendChild(
                svgEl('circle', {
                    cx: endX.toFixed(1),
                    cy: endY.toFixed(1),
                    r: 2.5,
                    fill: strokeColor,
                })
            );
        } else {
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_X,
                    x2: W - PAD_X,
                    y1: astraY,
                    y2: astraY,
                    stroke: '#d97706',
                    'stroke-opacity': 0.55,
                    'stroke-width': 1.1,
                    'stroke-dasharray': '2.5 2',
                })
            );
        }

        const titleEl = svgEl('title');
        if (item.live) {
            const vals = pts.map((p) => p[1]);
            const lo = vals.length ? Math.min(...vals) : item.probability;
            const hi = vals.length ? Math.max(...vals) : item.probability;
            titleEl.textContent =
                `Astra: ${item.astraLatest}% | Market: ${item.probability}% ` +
                `(range ${lo.toFixed(1)}%\u2013${hi.toFixed(1)}%, ${item.moveCount || 0} price moves)`;
        } else {
            titleEl.textContent = `Astra: ${item.astraLatest}% (not yet launched on Manifold)`;
        }
        svg.appendChild(titleEl);
        return svg;
    }

    function compareField(a, b, field, dir) {
        const av = a[field];
        const bv = b[field];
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
            // Keep live markets above unlaunched items when sorting by market metrics
            if (a.live !== b.live && state.sorts[0] && state.sorts[0].field !== 'id' && state.sorts[0].field !== 'astraLatest' && state.sorts[0].field !== 'section' && state.sorts[0].field !== 'title') {
                return a.live ? -1 : 1;
            }
            for (const spec of state.sorts) {
                const cmp = compareField(a, b, spec.field, spec.dir);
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
            if (state.section && item.section !== state.section) return false;
            if (q) {
                const hay = (
                    item.title + ' ' + item.verbatim + ' ' + item.section + ' ' + (item.tags || []).join(' ')
                ).toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderSummary() {
        const s = state.data.summary;
        document.getElementById('stat-live').textContent = `${s.liveCount} / ${s.totalCount}`;
        document.getElementById('stat-traders').textContent = Number(s.sumTraders).toLocaleString('en-US');
        document.getElementById('stat-volume').textContent = fmtMana(s.totalVolume);
        const gapEl = document.getElementById('stat-gap');
        gapEl.textContent = fmtGap(s.avgGap);
        gapEl.className = 'stat-value ' + (s.avgGap < -0.05 ? 'gap-neg' : s.avgGap > 0.05 ? 'gap-pos' : '');
        document.getElementById('stat-updated').textContent = fmtTimestamp(state.data.generatedAt);

        const unlaunched = s.totalCount - s.liveCount;
        document.getElementById('unlaunched-label').textContent = `Show not yet live (${unlaunched})`;
        document.getElementById('coverage-note').textContent =
            `Showing ${s.liveCount} live of ${s.totalCount} total predictions (${s.tradedCount} traded; participant entries sum unique traders per market).`;
    }

    function populateSections() {
        const select = document.getElementById('section-filter');
        const current = state.section;
        const counts = new Map();
        for (const item of state.data.items) {
            if (!state.showUnlaunched && !item.live) continue;
            counts.set(item.section, (counts.get(item.section) || 0) + 1);
        }
        select.textContent = '';
        const allOpt = document.createElement('option');
        allOpt.value = '';
        allOpt.textContent = `All sections (${Array.from(counts.values()).reduce((a, b) => a + b, 0)})`;
        select.appendChild(allOpt);

        for (const [sec, cnt] of Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
            const opt = document.createElement('option');
            opt.value = sec;
            opt.textContent = `${sec} (${cnt})`;
            select.appendChild(opt);
        }
        if (counts.has(current)) {
            select.value = current;
        } else {
            state.section = '';
            select.value = '';
        }
    }

    function renderSortHeaders() {
        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.preset === state.activePreset);
        });

        document.querySelectorAll('th.sortable').forEach((th) => {
            const field = th.dataset.sort;
            const existingBadge = th.querySelector('.sort-badge');
            if (existingBadge) existingBadge.remove();

            // Match either absGap or gap on the Gap header
            const idx = state.sorts.findIndex(
                (s) => s.field === field || (field === 'absGap' && s.field === 'gap')
            );
            th.classList.toggle('sort-active', idx === 0);
            if (idx !== -1 && idx < 2) {
                const spec = state.sorts[idx];
                const badge = document.createElement('span');
                badge.className = 'sort-badge';
                const arrow = spec.dir === 'asc' ? '\u25b2' : '\u25bc';
                const prefix = idx > 0 ? String(idx + 1) : '';
                const mode = field === 'absGap' && spec.field === 'absGap' ? '| |' : '';
                badge.textContent = prefix + arrow + (mode && idx === 0 ? '' : '');
                th.appendChild(badge);
            }
        });
    }

    function renderTable() {
        const tbody = document.getElementById('markets-tbody');
        const visible = sortItems(getVisibleItems());
        tbody.textContent = '';

        if (!visible.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 10;
            td.className = 'empty-row';
            td.textContent = 'No predictions match the current filter.';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        const maxVol = Math.max(1, ...visible.map((it) => Number(it.volume || 0)));

        for (const item of visible) {
            const tr = document.createElement('tr');
            if (!item.live) tr.className = 'row-unlaunched';

            // #
            const tdId = document.createElement('td');
            tdId.className = 'num cell-id';
            tdId.textContent = String(item.id);
            tr.appendChild(tdId);

            // Prediction
            const tdPred = document.createElement('td');
            tdPred.className = 'cell-pred';
            if (item.live && item.url) {
                const a = document.createElement('a');
                a.href = item.url;
                a.target = '_blank';
                a.rel = 'noopener';
                a.textContent = item.title;
                if (item.verbatim && item.verbatim.toLowerCase() !== item.title.toLowerCase()) {
                    a.title = 'Full wording: ' + item.verbatim;
                }
                tdPred.appendChild(a);
                const arrow = document.createElement('span');
                arrow.className = 'ext-arrow';
                arrow.setAttribute('aria-hidden', 'true');
                arrow.textContent = '\u2197';
                tdPred.appendChild(arrow);
            } else {
                const span = document.createElement('span');
                span.textContent = item.title;
                span.title = 'Not yet launched on Manifold';
                tdPred.appendChild(span);
            }
            tr.appendChild(tdPred);

            // Section
            const tdSec = document.createElement('td');
            tdSec.className = 'cell-sec';
            tdSec.textContent = item.section;
            tdSec.title = item.section;
            tr.appendChild(tdSec);

            // Astra latest
            const tdAstra = document.createElement('td');
            tdAstra.className = 'num';
            tdAstra.textContent = fmtPct(item.astraLatest, 0);
            if (item.astraHistory && item.astraHistory.length) {
                tdAstra.title = item.astraHistory
                    .map((h) => `${h.date} (${h.label}): ${h.value}%`)
                    .join('\n');
            }
            tr.appendChild(tdAstra);

            // Market
            const tdMarket = document.createElement('td');
            tdMarket.className = 'num cell-market';
            if (!item.live) {
                tdMarket.classList.add('muted');
                tdMarket.textContent = '\u2014';
            } else if (item.isResolved && item.resolution === 'NO') {
                tdMarket.classList.add('resolved-no');
                tdMarket.textContent = 'NO';
            } else if (item.isResolved && item.resolution === 'YES') {
                tdMarket.textContent = 'YES';
            } else {
                tdMarket.textContent = fmtPct(item.probability, 1);
            }
            tr.appendChild(tdMarket);

            // Gap (Market - Astra)
            const tdGap = document.createElement('td');
            tdGap.className = 'num cell-gap';
            if (!item.live) {
                tdGap.classList.add('cell-muted');
                tdGap.textContent = '\u2014';
            } else {
                tdGap.textContent = fmtGap(item.gap);
                if (item.gap < -0.05) tdGap.classList.add('gap-neg');
                else if (item.gap > 0.05) tdGap.classList.add('gap-pos');
                else tdGap.classList.add('gap-zero');
                tdGap.title = `Market (${item.probability}%) \u2212 Astra (${item.astraLatest}%)`;
            }
            tr.appendChild(tdGap);

            // History sparkline
            const tdSpark = document.createElement('td');
            tdSpark.className = 'center';
            tdSpark.appendChild(buildSparkline(item));
            tr.appendChild(tdSpark);

            // Traders
            const tdTraders = document.createElement('td');
            tdTraders.className = item.live ? 'num' : 'num cell-muted';
            tdTraders.textContent = item.live ? String(item.traders) : '\u2014';
            tr.appendChild(tdTraders);

            // Volume with inline plum magnitude bar
            const tdVol = document.createElement('td');
            tdVol.className = item.live ? 'num vol-cell' : 'num cell-muted';
            if (item.live) {
                const wrap = document.createElement('span');
                wrap.className = 'vol-wrap';
                const pctW = item.volume > 0 ? Math.max(4, Math.round((item.volume / maxVol) * 100)) : 0;
                if (pctW > 0) {
                    const bar = document.createElement('span');
                    bar.className = 'vol-bar';
                    bar.style.width = pctW + '%';
                    wrap.appendChild(bar);
                }
                const txt = document.createElement('span');
                txt.className = 'vol-text';
                txt.textContent = fmtMana(item.volume);
                wrap.appendChild(txt);
                tdVol.appendChild(wrap);
            } else {
                tdVol.textContent = '\u2014';
            }
            tr.appendChild(tdVol);

            // Liquidity
            const tdLiq = document.createElement('td');
            tdLiq.className = item.live ? 'num' : 'num cell-muted';
            tdLiq.textContent = item.live ? fmtMana(item.liquidity) : '\u2014';
            tr.appendChild(tdLiq);

            tbody.appendChild(tr);
        }
    }

    function renderAll() {
        renderSortHeaders();
        renderTable();
    }

    function onHeaderClick(field) {
        state.activePreset = '';
        const existingIdx = state.sorts.findIndex((s) => s.field === field);
        if (existingIdx === 0) {
            // Reverse primary sort direction
            state.sorts[0] = { field, dir: state.sorts[0].dir === 'desc' ? 'asc' : 'desc' };
        } else if (existingIdx > 0) {
            // Promote existing secondary sort to primary without changing direction
            const [moved] = state.sorts.splice(existingIdx, 1);
            state.sorts.unshift(moved);
        } else {
            state.sorts.unshift({ field, dir: DEFAULT_DIR[field] || 'desc' });
            state.sorts = state.sorts.slice(0, 3);
        }
        renderAll();
    }

    function bindEvents() {
        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.preset;
                if (!PRESETS[preset]) return;
                state.activePreset = preset;
                state.sorts = PRESETS[preset].map((s) => ({ ...s }));
                renderAll();
            });
        });

        document.querySelectorAll('th.sortable').forEach((th) => {
            th.addEventListener('click', () => onHeaderClick(th.dataset.sort));
        });

        document.getElementById('section-filter').addEventListener('change', (ev) => {
            state.section = ev.target.value;
            renderTable();
        });

        document.getElementById('text-filter').addEventListener('input', (ev) => {
            state.query = ev.target.value;
            renderTable();
        });

        document.getElementById('show-unlaunched').addEventListener('change', (ev) => {
            state.showUnlaunched = ev.target.checked;
            populateSections();
            renderTable();
        });
    }

    async function init() {
        bindEvents();
        try {
            const resp = await fetch('./data.json', { cache: 'no-cache' });
            const text = await resp.text();
            if (!resp.ok) {
                throw new Error(`HTTP ${resp.status} loading data.json`);
            }
            state.data = JSON.parse(text);
            renderSummary();
            populateSections();
            renderAll();
        } catch (err) {
            const errBox = document.getElementById('load-error');
            errBox.hidden = false;
            errBox.textContent = `Could not load live market snapshot: ${err.message}`;
            document.getElementById('markets-tbody').textContent = '';
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
