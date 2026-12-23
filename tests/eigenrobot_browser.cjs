// Offline Firefox check. The supplied public snapshot stays outside Git.
'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { firefox } = require('playwright');

const root = join(__dirname, '..', 'public_pages', 'eigenrobot-2027');
const snapshot = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const url = 'http://localhost/eigenrobot-2027/';
const live = snapshot.items.filter(it => it.live);
const open = live.filter(it => it.status === 'open');
const money = amount => 'Ṁ' + Math.round(amount).toLocaleString('en-US');

async function check(browser) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 990 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let data = snapshot;
    await page.route('**/*', route => {
        const request = route.request().url();
        if (!request.startsWith(url)) return route.abort();
        const name = new URL(request).pathname.split('/').pop() || 'index.html';
        if (name === 'data.json') return route.fulfill({ json: data });
        assert(['index.html', 'about.html', 'app.js', 'app.css'].includes(name));
        return route.fulfill({
            path: join(root, name),
            headers: { 'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com" },
        });
    });
    const find = selector => page.locator(selector);
    const text = selector => find(selector).textContent();
    async function load() {
        await page.goto(url);
        await find('#markets-tbody tr[data-id], #load-error:not([hidden])').first().waitFor();
        assert.equal(await text('#load-error'), '');
    }
    await load();
    assert.equal(await find('#markets-tbody tr[data-id]').count(), live.length);
    assert.equal(await text('#stat-claims'), open.length + ' Open Predictions');
    assert.equal(await text('#stat-volume'), money(snapshot.summary.totalVolume));
    assert.equal(await text('#stat-traders'), snapshot.summary.uniqueTraders + ' traders');
    assert.equal(await text('#stat-positions'), snapshot.summary.openPositions + ' positions');
    assert.equal(await find('#stat-resolved').isVisible(), !!snapshot.summary.resolvedCount);
    assert.equal(await find('[data-range].active').getAttribute('data-range'), 'all');
    assert.equal(await find('.cal-svg .map-pt').count(), open.length);
    assert.doesNotMatch(await find('main').innerText(), /#\d+\b|\b0 resolved\b|Play-money|refreshes every/);
    const changes = live.map(it => Math.abs(it.probability - it.sparkline[0][1]));
    const biggest = live[changes.indexOf(Math.max(...changes))];
    assert.equal(await find('.mover-main a').first().textContent(), biggest.displayTitle);
    assert.match(await find('.mover-delta').first().textContent(), /\d\.\d%$/);
    assert.doesNotMatch(await find('main').innerText(), /\bpts\b/);
    // The headline states how many predictions each side expects, then the average difference.
    const headline = items => {
        const sum = field => items.reduce((total, it) => total + it[field], 0);
        const gap = sum('gap') / items.length;
        return `Astra expects ${Math.round(sum('astraLatest') / 100)} of ${items.length} to come true. `
            + `The market expects ${Math.round(sum('probability') / 100)}. ${Math.abs(gap).toFixed(1)}% ${gap > 0 ? 'Hype' : 'Doubt'}`;
    };
    assert.equal(await text('#stat-gap'), headline(open));
    const effects = async () => (await find('#price-movers-tbody .cell-gap').allTextContents())
        .map(value => Number(value.replace('−', '-').replace('%', '')));
    const checkEffects = async items => {
        const shown = await effects();
        const change = items.reduce((total, it) => total + it.probability - it.sparkline[0][1], 0) / items.length;
        assert(Math.abs(shown.at(-1) - change) <= 0.11, `total effect ${shown.at(-1)} vs ${change}`);
        assert(Math.abs(shown.slice(0, -1).reduce((a, b) => a + b, 0) - shown.at(-1)) <= 0.05 * shown.length + 1e-9);
    };
    await checkEffects(open);
    // Red and green mean doubt and hype only. Price changes are neutral.
    assert.equal(await find('.cell-chg.gap-neg, .cell-chg.gap-pos, .mover-delta.gap-neg, .mover-delta.gap-pos').count(), 0);

    const rows = () => find('#markets-tbody tr[data-id]').evaluateAll(trs => trs.map(row => ({
        title: row.querySelector('.cell-pred a').textContent,
        volume: row.querySelector('.vol-text').textContent,
        change: row.querySelector('.cell-chg').textContent,
        comparison: row.querySelector('.cell-gap').textContent,
    })));
    // Doubt/Hype and 24h change sort by signed value: hype never appears among the doubts.
    const column = async cls => (await find(`#markets-tbody ${cls}`).allTextContents())
        .filter(value => value !== '—').map(value => Number(value.replace('−', '-').replace('%', '')));
    const ordered = (values, dir) => values.every((value, i) => !i || dir * (value - values[i - 1]) >= 0);
    const checkSigned = async (cls, dir, field) => {
        const values = await column(cls);
        const expected = live.map(it => it[field]).filter(Number.isFinite);
        assert.equal(values.length, expected.length);
        assert(ordered(values, dir), `${cls} order ${dir}`);
        assert.equal(values[0], dir > 0 ? Math.min(...expected) : Math.max(...expected));
    };
    assert(live.some(it => it.gap > 0) && live.some(it => it.gap < 0));
    await checkSigned('.cell-gap', 1, 'gap');
    await find('th[data-sort="gap"]').click();
    await checkSigned('.cell-gap', -1, 'gap');
    await find('[data-preset="doubt"]').click();
    await checkSigned('.cell-gap', 1, 'gap');
    await find('[data-preset="hype"]').click();
    await checkSigned('.cell-gap', -1, 'gap');
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sort'), 'hype');
    await find('th[data-sort="change24h"]').click();
    await checkSigned('.cell-chg', -1, 'change24h');
    await find('th[data-sort="change24h"]').click();
    await checkSigned('.cell-chg', 1, 'change24h');
    await find('[data-preset="movers"]').click();
    assert(ordered((await column('.cell-chg')).map(Math.abs), -1));
    await find('[data-preset="volume"]').click();
    const original = await rows();
    const sorted = live.slice().sort((a, b) => b.volume - a.volume);
    assert.deepEqual(original.map(r => r.volume), sorted.map(it => money(it.volume)));
    const byTitle = new Map(live.map(it => [it.displayTitle, it]));
    for (const row of original) {
        const it = byTitle.get(row.title);
        const sign = it.gap > 0 ? '+' : it.gap < 0 ? '−' : '';
        assert.equal(row.comparison, sign + Math.abs(it.gap).toFixed(1) + '%');
    }
    for (const range of ['24h', '7d', '30d', 'all']) {
        await find(`[data-range="${range}"]`).click();
        const key = range === 'all' ? 'totalVolume' : 'vol' + range;
        assert.equal(await text('#stat-volume'), money(snapshot.summary[key]));
        assert.deepEqual(await rows(), original);
        assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('range'), range === 'all' ? null : range);
    }
    await find('a[href="#history"]').click();
    await find('[data-chart-view="all"]').click();
    assert.equal(await find('.overview-line.claim').count(), live.length);
    const section = live[0].section;
    const box = page.getByRole('checkbox', { name: section, exact: true });
    await box.uncheck();
    assert.equal(await find('.overview-line.claim').count(), live.filter(it => it.section !== section).length);
    assert.deepEqual(await rows(), original);
    await box.check();
    await find('[data-chart-view="categories"]').click();
    assert.equal(await find('.overview-line.category').count(), new Set(live.map(it => it.section)).size);
    await box.uncheck();
    assert.equal(await find(`.overview-line[data-category="${section}"]`).count(), 0);
    await box.check();
    const all = page.getByRole('checkbox', { name: 'All', exact: true });
    await all.uncheck();
    assert.equal(await find('.overview-line').count(), 0);
    await all.check();
    await find('[data-chart-view="summary"]').click();

    const longest = open.reduce((a, b) => a.displayTitle.length > b.displayTitle.length ? a : b);
    await find(`#markets-tbody tr[data-id="${longest.id}"] .pin-btn`).click();
    await find('a[href="#history"]').click();
    const line = find('.overview-line.claim');
    assert.equal(await line.getAttribute('aria-label'), longest.displayTitle);
    const pt = await line.evaluate(el => {
        const pos = el.getPointAtLength(el.getTotalLength() * 0.7).matrixTransform(el.getScreenCTM());
        return { x: pos.x, y: pos.y };
    });
    await page.mouse.move(pt.x, pt.y);
    assert.equal(await text('#overview-chart-wrap .chart-tooltip strong'), longest.displayTitle);
    assert.match(await text('#overview-chart-wrap .chart-tooltip'), / · (?:[+−]\d+\.\d+|0\.0)%$/);
    await page.mouse.move(1, 1);
    await page.touchscreen.tap(pt.x, pt.y);
    assert(await find('#overview-chart-wrap .chart-tooltip').isVisible());
    assert.equal(await text('#overview-chart-wrap .chart-tooltip strong'), longest.displayTitle);
    await find('[data-chart-mode="price"]').click();
    await line.focus();
    assert.equal(await text('#overview-chart-wrap .chart-tooltip strong'), longest.displayTitle);
    await find(`.cal-svg [data-id="${longest.id}"]`).focus();
    assert.equal(await text('#calibration-chart-wrap .chart-tooltip strong'), longest.displayTitle);
    await find('.pin-pill .pin-btn').click();
    await find('#text-filter').fill(longest.displayTitle);
    assert.equal(await find('#markets-tbody tr[data-id]').count(), 1);
    await find('#text-filter').fill('no matching prediction in this series');
    assert.equal(await find('.overview-line').count(), 0);
    assert.equal(await find('.cal-svg .map-pt').count(), 0);
    await find('#text-filter').fill('');
    await find('#section-picker').selectOption(section);
    assert.equal(await find('#markets-tbody tr[data-id]').count(), live.filter(it => it.section === section).length);
    await checkEffects(open.filter(it => it.section === section));
    assert.equal(await text('#stat-gap'), headline(open.filter(it => it.section === section)));
    await find('.filter-chip').click();
    assert.equal(await find('#markets-tbody tr[data-id]').count(), live.length);
    await find('#trader-details summary').first().click();
    await find('#trader-map-wrap svg').waitFor();
    await find('#trader-details summary').first().click();

    for (const width of [320, 390, 768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 850 });
        await page.waitForFunction(() => {
            const chart = document.querySelector('#overview-chart-wrap');
            return chart.querySelector('svg').viewBox.baseVal.width === Math.max(280, chart.clientWidth - 20);
        });
        assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
        assert(await find('.origin a').evaluate((el, source) => el.href === source
            && el.getBoundingClientRect().bottom + scrollY < innerHeight / 2, snapshot.sourceTweetUrl), `source link at ${width}px`);
        for (const name of ['astra', 'market', 'gap']) {
            const header = find(`th.col-cell-${name}`);
            assert(await header.isVisible());
            assert(await header.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `${name} header at ${width}px`);
        }
        assert(await find('.mover-main').evaluateAll(els => els.every(el =>
            el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)));
        assert(await find('.movers-table').evaluate(el => el.offsetWidth <= el.parentElement.clientWidth
            && [...el.tHead.rows[0].cells].every(th => th.scrollWidth <= th.clientWidth + 1)
            && el.querySelector('.effect-bar').offsetWidth > 20
            && el.querySelector('.effect-bar').getBoundingClientRect().right <= el.getBoundingClientRect().right), `price movers table at ${width}px`);
        assert(await find('.cat-table .cell-gap').first().evaluate(el =>
            el.getBoundingClientRect().right <= el.closest('.mini-table-scroll').getBoundingClientRect().right));
    }

    // Deliberately exercise both sides of a small spread, equality, and future status changes.
    data = structuredClone(snapshot);
    const [tie, higher, lower, resolved, closed] = data.items.filter(it => it.status === 'open');
    for (const [it, gap] of [[tie, 0], [higher, 0.1], [lower, -0.1]]) {
        it.gap = gap;
        it.absGap = Math.abs(gap);
        it.probability = it.astraLatest + gap;
        it.sparkline.at(-1)[1] = it.probability;
    }
    Object.assign(resolved, { status: 'resolved', isResolved: true, resolution: 'YES' });
    closed.status = 'closed';
    data.summary.resolvedCount++;
    data.summary.closedCount++;
    data.summary.openCount = open.length - 2;
    await load();
    assert.equal(await text('#stat-claims'), (open.length - 2) + ' Open Predictions');
    assert.equal(await text('#stat-resolved'), data.summary.resolvedCount + ' resolved');
    for (const it of [tie, higher, lower]) {
        const cell = find(`#markets-tbody tr[data-id="${it.id}"] .cell-gap`);
        const color = await cell.evaluate(el => getComputedStyle(el).color);
        const dotColor = await find(`.cal-svg [data-id="${it.id}"]`).evaluate(el => getComputedStyle(el).fill);
        assert.equal(color, dotColor);
        assert.equal(await cell.textContent(), it === tie ? '0.0%' : it === higher ? '+0.1%' : '−0.1%');
    }
    await find('[data-status="open"]').click();
    assert.equal(await find('#stat-resolved').isVisible(), false);
    assert.equal(await find('#markets-tbody tr[data-id]').count(), open.length - 2);
    await find('[data-status="resolved"]').click();
    assert.equal(await find('#markets-tbody tr[data-id]').count(), data.summary.resolvedCount);
    // The About page fits every width, and its category links open the matching filter.
    data = snapshot;
    for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 850 });
        await page.goto(url + 'about.html');
        assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    }
    for (const name of new Set(live.map(it => it.section))) {
        await page.goto(url + 'about.html');
        await page.getByRole('link', { name, exact: true }).click();
        await find('.filter-chip').waitFor();
        assert.equal(await find('#markets-tbody tr[data-id]').count(), live.filter(it => it.section === name).length);
    }
    assert.deepEqual(errors, []);
    console.log(`Firefox checks passed for ${live.length} markets, four windows and five viewport widths.`);
}

(async () => {
    const browser = await firefox.launch();
    try {
        await check(browser);
    } finally {
        await browser.close();
    }
})();
