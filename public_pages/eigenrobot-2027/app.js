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
        chartMode: 'price', // 'price' (0-100%) | 'delta' (vs. Astra 0%)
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

    function svgEl(tag, attrs) {
        const el = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            el.setAttribute(k, String(v));
        }
        return el;
    }

    // Crisp Manifold-style crossed-M mana glyph (matches manifold.markets visually
    // without relying on system U+1E40 font fallback dots).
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

    function fmtGap(val) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const n = Number(val);
        const sign = n > 0 ? '+' : n < 0 ? '\u2212' : '';
        return sign + Math.abs(n).toFixed(1) + '%';
    }

    function fmtGapSense(val) {
        if (val === null || val === undefined || Number.isNaN(val)) return '\u2014';
        const n = Number(val);
        const mag = Math.abs(n).toFixed(1);
        if (n < -0.05) return `${mag}% less likely`;
        if (n > 0.05) return `${mag}% more likely`;
        return 'Even with Astra';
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

    function fmtAxisDate(ms, spanMs) {
        const dt = new Date(ms);
        if (spanMs < 3 * 86400000) {
            return dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });
        }
        return dt.toLocaleString(undefined, { month: 'short', day: 'numeric' });
    }

    // Per-row market sparkline with Astra's exact value pinned onto the dashed amber line
    function buildSparkline(item) {
        const W = 134;
        const H = 26;
        const LABEL_W = 28;
        const PAD_R = 4;
        const PAD_Y = 3;
        const plotX0 = LABEL_W;
        const plotX1 = W - PAD_R;
        const innerW = plotX1 - plotX0;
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

        // Pin Astra's exact number right next to the amber reference line (clamped inside SVG height)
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

        const pts = item.sparkline || [];
        if (pts.length >= 2) {
            const t0 = pts[0][0];
            const t1 = pts[pts.length - 1][0];
            const span = Math.max(1, t1 - t0);
            const coords = pts.map(([ts, pct]) => [
                plotX0 + ((ts - t0) / span) * innerW,
                yFor(pct),
            ]);

            const strokeColor =
                item.gap < -0.05 ? '#b91c1c' : item.gap > 0.05 ? '#0f766e' : '#64748b';
            const fillColor =
                item.gap < -0.05
                    ? 'rgba(185, 28, 28, 0.13)'
                    : item.gap > 0.05
                        ? 'rgba(15, 118, 110, 0.14)'
                        : 'none';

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
                    'stroke-width': 1.6,
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round',
                })
            );

            const [endX, endY] = coords[coords.length - 1];
            svg.appendChild(
                svgEl('circle', {
                    cx: endX.toFixed(1),
                    cy: endY.toFixed(1),
                    r: 2.2,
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

        // Amber diamond marker right at Astra's start position on the plot edge
        const dSize = 2.4;
        svg.appendChild(
            svgEl('polygon', {
                points: `${plotX0},${(astraYNum - dSize).toFixed(1)} ${(plotX0 + dSize).toFixed(1)},${astraY} ${plotX0},${(astraYNum + dSize).toFixed(1)} ${(plotX0 - dSize).toFixed(1)},${astraY}`,
                fill: '#d97706',
            })
        );

        const titleEl = svgEl('title');
        if (item.live) {
            const vals = pts.map((p) => p[1]);
            const lo = vals.length ? Math.min(...vals) : item.probability;
            const hi = vals.length ? Math.max(...vals) : item.probability;
            titleEl.textContent =
                `Market history — Astra: ${item.astraLatest}% | Market: ${item.probability}% ` +
                `(range ${lo.toFixed(1)}%\u2013${hi.toFixed(1)}%, ${item.moveCount || 0} moves)`;
        } else {
            titleEl.textContent = `Astra: ${item.astraLatest}% (not yet launched on Manifold)`;
        }
        svg.appendChild(titleEl);
        return svg;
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

    function renderOverviewChart(visibleAll) {
        const wrap = document.getElementById('overview-chart-wrap');
        const titleEl = document.getElementById('overview-title');
        const liveItems = visibleAll.filter((it) => it.live && it.sparkline && it.sparkline.length >= 2);

        if (state.sections.size === 1) {
            const only = Array.from(state.sections)[0];
            titleEl.textContent = `${only} markets over time (${liveItems.length})`;
        } else if (state.sections.size > 1) {
            titleEl.textContent = `Filtered markets over time (${liveItems.length})`;
        } else {
            titleEl.textContent = `All live markets over time (${liveItems.length})`;
        }

        wrap.textContent = '';
        if (!liveItems.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            empty.textContent = 'No live markets match the current filter.';
            wrap.appendChild(empty);
            return;
        }

        const W = 1000;
        const H = 256;
        const PAD_L = 46;
        const PAD_R = 20;
        const PLOT_T = 14;
        const PLOT_B = 186;
        const VOL_T = 198;
        const VOL_B = 236;
        const plotW = W - PAD_L - PAD_R;
        const plotH = PLOT_B - PLOT_T;
        const volH = VOL_B - VOL_T;

        let tMin = Infinity;
        let tMax = -Infinity;
        for (const it of liveItems) {
            const first = it.sparkline[0][0];
            const last = it.sparkline[it.sparkline.length - 1][0];
            if (first < tMin) tMin = first;
            if (last > tMax) tMax = last;
        }
        const tSpan = Math.max(3600000, tMax - tMin);
        const xFor = (ts) => PAD_L + ((ts - tMin) / tSpan) * plotW;

        const isDelta = state.chartMode === 'delta';
        let yMin = 0;
        let yMax = 100;
        if (isDelta) {
            let maxAbs = 20;
            for (const it of liveItems) {
                for (const [, pct] of it.sparkline) {
                    const diff = Math.abs(pct - it.astraLatest);
                    if (diff > maxAbs) maxAbs = diff;
                }
            }
            const bound = Math.min(100, Math.ceil(maxAbs / 10) * 10);
            yMin = -bound;
            yMax = bound;
        }
        const yFor = (val) => {
            const clamped = Math.max(yMin, Math.min(yMax, Number(val)));
            return PLOT_T + plotH * (1 - (clamped - yMin) / (yMax - yMin));
        };

        const svg = svgEl('svg', {
            class: 'overview-svg',
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': 'Combined chart of live Manifold market prices, hourly volume, and Astra predictions over time',
        });

        // Horizontal Y-axis gridlines
        const yTicks = isDelta
            ? [yMin, yMin / 2, 0, yMax / 2, yMax]
            : [0, 25, 50, 75, 100];
        for (const tick of yTicks) {
            const y = yFor(tick);
            const isZeroDelta = isDelta && tick === 0;
            svg.appendChild(
                svgEl('line', {
                    x1: PAD_L,
                    x2: W - PAD_R,
                    y1: y.toFixed(1),
                    y2: y.toFixed(1),
                    stroke: isZeroDelta ? '#d97706' : '#eceff3',
                    'stroke-width': isZeroDelta ? 1.4 : 1,
                    'stroke-dasharray': isZeroDelta ? '4 3' : '',
                })
            );
            const lbl = svgEl('text', {
                x: PAD_L - 6,
                y: (y + 3.5).toFixed(1),
                'text-anchor': 'end',
                'font-size': 10,
                fill: isZeroDelta ? '#b45309' : '#6b7280',
                'font-weight': isZeroDelta ? 600 : 400,
            });
            lbl.textContent = isDelta
                ? (tick > 0 ? `+${Math.round(tick)}%` : tick < 0 ? `\u2212${Math.round(Math.abs(tick))}%` : 'Astra')
                : `${tick}%`;
            svg.appendChild(lbl);
        }

        // Shared time X-axis grid & labels
        const tickCount = 5;
        for (let i = 0; i <= tickCount; i++) {
            const ts = tMin + (tSpan * i) / tickCount;
            const x = xFor(ts);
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
            const lbl = svgEl('text', {
                x: x.toFixed(1),
                y: H - 5,
                'text-anchor': i === 0 ? 'start' : i === tickCount ? 'end' : 'middle',
                'font-size': 10,
                fill: '#6b7280',
            });
            lbl.textContent = fmtAxisDate(ts, tSpan);
            svg.appendChild(lbl);
        }

        // Lower strip: aggregated hourly trading volume bars across visible live markets
        const volByHour = new Map();
        for (const it of liveItems) {
            for (const [bMs, amt] of it.volSeries || []) {
                if (bMs < tMin - 3600000 || bMs > tMax + 3600000) continue;
                volByHour.set(bMs, (volByHour.get(bMs) || 0) + Number(amt));
            }
        }
        svg.appendChild(
            svgEl('line', {
                x1: PAD_L,
                x2: W - PAD_R,
                y1: VOL_T,
                y2: VOL_T,
                stroke: '#f3f5f8',
                'stroke-width': 1,
            })
        );
        svg.appendChild(
            svgEl('line', {
                x1: PAD_L,
                x2: W - PAD_R,
                y1: VOL_B,
                y2: VOL_B,
                stroke: '#dfe3e8',
                'stroke-width': 1,
            })
        );
        const volAxisLbl = svgEl('text', {
            x: PAD_L - 6,
            y: VOL_B - 1,
            'text-anchor': 'end',
            'font-size': 9.5,
            fill: '#6b7280',
        });
        volAxisLbl.textContent = 'Vol';
        svg.appendChild(volAxisLbl);

        if (volByHour.size > 0) {
            const maxHrVol = Math.max(1, ...Array.from(volByHour.values()));
            const rawBarW = (3600000 / tSpan) * plotW;
            const barW = Math.max(2.5, Math.min(18, rawBarW * 0.82));
            for (const [bMs, amt] of Array.from(volByHour.entries()).sort((a, b) => a[0] - b[0])) {
                const bx = Math.max(PAD_L, Math.min(W - PAD_R - barW, xFor(bMs)));
                const bh = Math.max(1.5, (amt / maxHrVol) * volH);
                const rect = svgEl('rect', {
                    x: bx.toFixed(1),
                    y: (VOL_B - bh).toFixed(1),
                    width: barW.toFixed(1),
                    height: bh.toFixed(1),
                    rx: 1,
                    fill: 'rgba(67, 56, 202, 0.42)',
                });
                const tip = svgEl('title');
                tip.textContent = `${fmtAxisDate(bMs, 3600000)}: ${fmtManaPlain(amt)} traded`;
                rect.appendChild(tip);
                svg.appendChild(rect);
            }
            const maxLbl = svgEl('text', {
                x: PAD_L - 6,
                y: VOL_T + 7,
                'text-anchor': 'end',
                'font-size': 9,
                fill: '#6b7280',
            });
            const peakText = maxHrVol >= 1000
                ? `${(maxHrVol / 1000).toFixed(1)}k`
                : String(Math.round(maxHrVol));
            maxLbl.textContent = peakText;
            const maxTip = svgEl('title');
            maxTip.textContent = `Peak hourly volume: ${fmtManaPlain(maxHrVol)}`;
            maxLbl.appendChild(maxTip);
            svg.appendChild(maxLbl);
        }

        // Dynamic hover layer for the selected market's Astra horizontal guide
        const astraGuide = svgEl('line', {
            id: 'overview-astra-guide',
            x1: PAD_L,
            x2: W - PAD_R,
            y1: 0,
            y2: 0,
            stroke: '#d97706',
            'stroke-width': 1.4,
            'stroke-dasharray': '4 3',
            visibility: 'hidden',
        });
        svg.appendChild(astraGuide);

        const maxVol = Math.max(1, ...liveItems.map((it) => Number(it.volume || 0)));
        const linesGroup = svgEl('g', { class: 'overview-lines' });
        const hitsGroup = svgEl('g', { class: 'overview-hits' });

        // Draw quiet markets first so high-volume markets sit cleanly on top
        const ordered = liveItems.slice().sort((a, b) => Number(a.volume || 0) - Number(b.volume || 0));

        for (const it of ordered) {
            const pts = it.sparkline;
            const coords = pts.map(([ts, pct]) => [
                xFor(ts),
                yFor(isDelta ? pct - it.astraLatest : pct),
            ]);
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
            const dStr = pathParts.join(' ');
            const color = it.gap < -0.05 ? '#b91c1c' : it.gap > 0.05 ? '#0f766e' : '#64748b';
            const volNorm = Math.sqrt(Math.max(0, Number(it.volume || 0)) / maxVol);
            const baseWidth = (1.1 + volNorm * 1.2).toFixed(2);
            const baseOpacity = (it.volume > 0 ? 0.34 + volNorm * 0.34 : 0.22).toFixed(2);

            const g = svgEl('g', {
                class: 'overview-series',
                'data-id': it.id,
                'data-astra-y': yFor(isDelta ? 0 : it.astraLatest).toFixed(1),
                'data-base-opacity': baseOpacity,
                'data-base-width': baseWidth,
            });

            g.appendChild(
                svgEl('path', {
                    class: 'overview-line',
                    d: dStr,
                    fill: 'none',
                    stroke: color,
                    'stroke-width': baseWidth,
                    'stroke-opacity': baseOpacity,
                    'stroke-linejoin': 'round',
                })
            );

            // Amber diamond at launch time showing Astra's value on the price chart
            if (!isDelta) {
                const sx = coords[0][0];
                const sy = yFor(it.astraLatest);
                const ds = 2.4;
                g.appendChild(
                    svgEl('polygon', {
                        class: 'overview-astra-mark',
                        points: `${sx.toFixed(1)},${(sy - ds).toFixed(1)} ${(sx + ds).toFixed(1)},${sy.toFixed(1)} ${sx.toFixed(1)},${(sy + ds).toFixed(1)} ${(sx - ds).toFixed(1)},${sy.toFixed(1)}`,
                        fill: '#d97706',
                        'fill-opacity': 0.7,
                    })
                );
            }

            // Volume-sized endpoint dot at current time
            const [endX, endY] = coords[coords.length - 1];
            const dotR = (2.1 + volNorm * 3.4).toFixed(1);
            g.appendChild(
                svgEl('circle', {
                    class: 'overview-end-dot',
                    cx: endX.toFixed(1),
                    cy: endY.toFixed(1),
                    r: dotR,
                    fill: color,
                    'fill-opacity': Math.min(0.95, Number(baseOpacity) + 0.25).toFixed(2),
                    stroke: '#ffffff',
                    'stroke-width': 0.8,
                })
            );

            linesGroup.appendChild(g);

            // Wide invisible hit path for effortless hover & click
            const hit = svgEl('path', {
                class: 'overview-hit',
                d: dStr,
                fill: 'none',
                stroke: 'transparent',
                'stroke-width': 10,
                'data-id': it.id,
            });
            hit.addEventListener('mouseenter', () => setHoveredMarket(it.id));
            hit.addEventListener('mouseleave', () => setHoveredMarket(null));
            hit.addEventListener('click', () => jumpToRow(it.id));
            hitsGroup.appendChild(hit);
        }

        svg.appendChild(linesGroup);

        // Bold series-average market curve (and average Astra curve in Price mode)
        const sampleCount = 96;
        const avgMktPts = [];
        const avgAstraPts = [];
        for (let i = 0; i <= sampleCount; i++) {
            const ts = tMin + (tSpan * i) / sampleCount;
            let sumM = 0;
            let sumA = 0;
            let cnt = 0;
            for (const it of liveItems) {
                const v = sampleStepAt(it.sparkline, ts);
                if (v !== null) {
                    sumM += isDelta ? v - it.astraLatest : v;
                    sumA += it.astraLatest;
                    cnt++;
                }
            }
            if (cnt > 0) {
                avgMktPts.push([xFor(ts), yFor(sumM / cnt)]);
                avgAstraPts.push([xFor(ts), yFor(sumA / cnt)]);
            }
        }
        if (!isDelta && avgAstraPts.length >= 2) {
            const dAstra = avgAstraPts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
            svg.appendChild(
                svgEl('path', {
                    d: dAstra,
                    fill: 'none',
                    stroke: '#b45309',
                    'stroke-width': 2,
                    'stroke-dasharray': '5 3',
                    'stroke-opacity': 0.9,
                    'pointer-events': 'none',
                })
            );
        }
        if (avgMktPts.length >= 2) {
            const dMkt = avgMktPts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
            svg.appendChild(
                svgEl('path', {
                    d: dMkt,
                    fill: 'none',
                    stroke: '#111111',
                    'stroke-width': 2.2,
                    'stroke-opacity': 0.85,
                    'pointer-events': 'none',
                })
            );
        }

        svg.appendChild(hitsGroup);
        wrap.appendChild(svg);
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
        const guide = document.getElementById('overview-astra-guide');

        document.querySelectorAll('.overview-series').forEach((g) => {
            const gid = Number(g.dataset.id);
            const path = g.querySelector('.overview-line');
            const dot = g.querySelector('.overview-end-dot');
            const mark = g.querySelector('.overview-astra-mark');
            if (id === null) {
                path.setAttribute('stroke-opacity', g.dataset.baseOpacity);
                path.setAttribute('stroke-width', g.dataset.baseWidth);
                if (dot) dot.setAttribute('fill-opacity', Math.min(0.95, Number(g.dataset.baseOpacity) + 0.25).toFixed(2));
                if (mark) mark.setAttribute('fill-opacity', '0.7');
            } else if (gid === id) {
                path.setAttribute('stroke-opacity', '1');
                path.setAttribute('stroke-width', '2.7');
                if (dot) dot.setAttribute('fill-opacity', '1');
                if (mark) mark.setAttribute('fill-opacity', '1');
                g.parentNode.appendChild(g);
                if (guide && state.chartMode === 'price') {
                    guide.setAttribute('y1', g.dataset.astraY);
                    guide.setAttribute('y2', g.dataset.astraY);
                    guide.setAttribute('visibility', 'visible');
                }
            } else {
                path.setAttribute('stroke-opacity', '0.11');
                path.setAttribute('stroke-width', '1');
                if (dot) dot.setAttribute('fill-opacity', '0.12');
                if (mark) mark.setAttribute('fill-opacity', '0.12');
            }
        });

        if (guide && (id === null || state.chartMode !== 'price')) {
            guide.setAttribute('visibility', 'hidden');
        }

        document.querySelectorAll('#markets-tbody tr[data-id]').forEach((tr) => {
            tr.classList.toggle('row-highlight', id !== null && Number(tr.dataset.id) === id);
        });

        if (id !== null && state.data) {
            const it = state.data.items.find((x) => x.id === id);
            if (it) {
                const label = it.displayTitle || it.title;
                readout.classList.add('has-hover');
                readout.textContent = '';
                readout.appendChild(
                    document.createTextNode(
                        `#${it.id} ${label} \u00b7 Astra ${Math.round(it.astraLatest)}% \u2192 Market ${fmtPct(it.probability, 1)} (${fmtGap(it.gap)}) \u00b7 `
                    )
                );
                appendMana(readout, it.volume);
                readout.appendChild(document.createTextNode(` vol \u00b7 ${it.traders} traders`));
                return;
            }
        }
        readout.classList.remove('has-hover');
        readout.textContent = 'Each line tracks a live market (thicker = higher volume). Dashed amber: avg Astra; dark line: avg market.';
    }

    function jumpToRow(id) {
        const row = document.querySelector(`#markets-tbody tr[data-id="${id}"]`);
        if (row) {
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setHoveredMarket(id);
        }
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
            if (state.sections.size > 0 && !state.sections.has(item.section)) return false;
            if (q) {
                const hay = (
                    (item.displayTitle || item.title) + ' ' + item.title + ' ' + item.verbatim + ' ' + item.section + ' ' + (item.tags || []).join(' ')
                ).toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function toggleSection(sec) {
        if (!sec) return;
        if (state.sections.has(sec)) {
            state.sections.delete(sec);
        } else {
            state.sections.add(sec);
        }
        renderAll();
    }

    function renderActiveFilters() {
        const bar = document.getElementById('active-filters');
        bar.textContent = '';
        if (state.sections.size === 0) {
            bar.hidden = true;
            return;
        }
        bar.hidden = false;
        const lbl = document.createElement('span');
        lbl.className = 'filter-chip-label';
        lbl.textContent = 'Category:';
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

        if (state.sections.size > 1) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'filter-clear-btn';
            clr.textContent = 'Clear all';
            clr.addEventListener('click', () => {
                state.sections.clear();
                renderAll();
            });
            bar.appendChild(clr);
        }
    }

    function renderSummary(visible) {
        const s = state.data.summary;
        const filtered = state.sections.size > 0 || state.query.trim().length > 0;
        const liveVis = visible.filter((it) => it.live);

        let uniqueCount;
        let totalVol;
        let totalLiq;
        let avgGap;
        let sumEntries = 0;

        if (!filtered && typeof s.uniqueTraders === 'number') {
            uniqueCount = s.uniqueTraders;
            sumEntries = s.sumTraders;
            totalVol = s.totalVolume;
            totalLiq = s.totalLiquidity;
            avgGap = s.avgGap;
        } else {
            const uniq = new Set();
            let vSum = 0;
            let lSum = 0;
            let gSum = 0;
            for (const it of liveVis) {
                for (const idx of it.traderIdx || []) uniq.add(idx);
                sumEntries += Number(it.traders || 0);
                vSum += Number(it.volume || 0);
                lSum += Number(it.liquidity || 0);
                gSum += Number(it.gap || 0);
            }
            uniqueCount = uniq.size;
            totalVol = vSum;
            totalLiq = lSum;
            avgGap = liveVis.length ? gSum / liveVis.length : null;
        }

        const tradersEl = document.getElementById('stat-traders');
        tradersEl.textContent = Number(uniqueCount).toLocaleString('en-US');
        tradersEl.title = `${uniqueCount} distinct Manifold accounts across these markets`;

        const posEl = document.getElementById('stat-positions');
        posEl.textContent = Number(sumEntries).toLocaleString('en-US');
        posEl.title = uniqueCount > 0
            ? `${sumEntries} trader positions across markets (avg ${(sumEntries / uniqueCount).toFixed(1)} markets per trader)`
            : '0 trader positions';

        const volEl = document.getElementById('stat-volume');
        volEl.textContent = '';
        appendMana(volEl, totalVol);

        const gapEl = document.getElementById('stat-gap');
        gapEl.textContent = fmtGapSense(avgGap);
        gapEl.className = 'stat-value ' + (avgGap !== null && avgGap < -0.05 ? 'gap-neg' : avgGap !== null && avgGap > 0.05 ? 'gap-pos' : '');
        gapEl.title = avgGap === null
            ? 'No live markets in filter'
            : `Average (Market \u2212 Astra) = ${fmtGap(avgGap)}. Negative means Manifold traders rate these claims less likely than Astra did.`;

        const liqEl = document.getElementById('stat-liquidity');
        liqEl.textContent = '';
        appendMana(liqEl, totalLiq);

        document.getElementById('stat-updated').textContent = fmtTimestamp(state.data.generatedAt);

        const unlaunched = s.totalCount - s.liveCount;
        document.getElementById('unlaunched-label').textContent = `Show not yet live (${unlaunched})`;
        document.getElementById('coverage-note').textContent =
            `${s.liveCount} of ${s.totalCount} predictions are live (${s.tradedCount} traded; ${s.uniqueTraders} unique traders across ${s.sumTraders} positions).`;
    }

    function populateSectionPicker() {
        const select = document.getElementById('section-picker');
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

    function renderSortHeaders() {
        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.preset === state.activePreset);
        });
        document.querySelectorAll('.pill[data-chart-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
        });

        document.querySelectorAll('th.sortable').forEach((th) => {
            const field = th.dataset.sort;
            const existingBadge = th.querySelector('.sort-badge');
            if (existingBadge) existingBadge.remove();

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
                badge.textContent = prefix + arrow;
                th.appendChild(badge);
            }
        });
    }

    function renderTable(visibleRaw) {
        const tbody = document.getElementById('markets-tbody');
        const visible = sortItems(visibleRaw);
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
            tr.dataset.id = String(item.id);
            if (!item.live) tr.className = 'row-unlaunched';
            if (item.live) {
                tr.addEventListener('mouseenter', () => setHoveredMarket(item.id));
                tr.addEventListener('mouseleave', () => setHoveredMarket(null));
            }
            const label = item.displayTitle || item.title;

            // #
            const tdId = document.createElement('td');
            tdId.className = 'num cell-id';
            tdId.textContent = String(item.id);
            tr.appendChild(tdId);

            // Prediction (regular weight, never bold)
            const tdPred = document.createElement('td');
            tdPred.className = 'cell-pred';
            if (item.live && item.url) {
                const a = document.createElement('a');
                a.href = item.url;
                a.target = '_blank';
                a.rel = 'noopener';
                a.textContent = label;
                if (item.verbatim && item.verbatim.toLowerCase() !== label.toLowerCase()) {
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
                span.textContent = label;
                span.title = 'Not yet launched on Manifold';
                tdPred.appendChild(span);
            }
            tr.appendChild(tdPred);

            // Category (clickable quick-filter toggle)
            const tdSec = document.createElement('td');
            tdSec.className = 'cell-sec';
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

            // Market history sparkline (with Astra's value pinned inside)
            const tdSpark = document.createElement('td');
            tdSpark.className = 'center cell-spark';
            tdSpark.appendChild(buildSparkline(item));
            tr.appendChild(tdSpark);

            // Traders
            const tdTraders = document.createElement('td');
            tdTraders.className = item.live ? 'num' : 'num cell-muted';
            tdTraders.textContent = item.live ? String(item.traders) : '\u2014';
            tr.appendChild(tdTraders);

            // Volume with subtle Manifold-indigo magnitude bar & crossed-M glyph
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
                appendMana(txt, item.volume);
                wrap.appendChild(txt);
                tdVol.appendChild(wrap);
            } else {
                tdVol.textContent = '\u2014';
            }
            tr.appendChild(tdVol);

            // Liquidity
            const tdLiq = document.createElement('td');
            tdLiq.className = item.live ? 'num' : 'num cell-muted';
            if (item.live) {
                appendMana(tdLiq, item.liquidity);
            } else {
                tdLiq.textContent = '\u2014';
            }
            tr.appendChild(tdLiq);

            tbody.appendChild(tr);
        }
    }

    function renderAll() {
        const visible = getVisibleItems();
        renderSummary(visible);
        populateSectionPicker();
        renderActiveFilters();
        renderSortHeaders();
        renderOverviewChart(visible);
        renderTable(visible);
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
        document.querySelectorAll('.pill[data-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.preset;
                if (!PRESETS[preset]) return;
                state.activePreset = preset;
                state.sorts = PRESETS[preset].map((s) => ({ ...s }));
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

        document.querySelectorAll('th.sortable').forEach((th) => {
            th.addEventListener('click', () => onHeaderClick(th.dataset.sort));
        });

        document.getElementById('section-picker').addEventListener('change', (ev) => {
            const val = ev.target.value;
            if (val) toggleSection(val);
            ev.target.value = '';
        });

        document.getElementById('text-filter').addEventListener('input', (ev) => {
            state.query = ev.target.value;
            renderAll();
        });

        document.getElementById('show-unlaunched').addEventListener('change', (ev) => {
            state.showUnlaunched = ev.target.checked;
            renderAll();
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
