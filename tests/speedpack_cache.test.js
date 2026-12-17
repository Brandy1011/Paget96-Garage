// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// The monthly speed limit map rebuild from what changed (T764, tools/speedpack.js --cache): on a small region with
// one road changed, one added and one gone, the rebuild from the cache gives the same pack, byte for byte, as a full
// build, and builds only the roads that changed; a settlement or a default limit changed is a full build.
//   node tests/speedpack_cache.test.js

const assert = require('assert');
const { Readable } = require('stream');
const S = require('../lib/speedlimit.js');
const B = require('../tools/speedpack.js');

const LAT0 = 44.8, LON0 = 20.4;
const ll = (e, n) => [LAT0 + n / 111320, LON0 + e / (111320 * Math.cos(LAT0 * Math.PI / 180))];
const META = { cell: 4000, defaults: { urban: 50, rural: 80 }, country: 'RS', region: 'test', built: '2026-12-17', source: 't', attribution: '(c) OpenStreetMap contributors, ODbL' };

// a 3 km by 3 km region: a grid of roads, a village in one corner
function region() {
    const ways = [];
    for (let i = 0; i < 8; i++) {
        const c = [], d = [];
        for (let k = 0; k <= 30; k++) { c.push(ll(k * 100, i * 400 + (k % 3) * 2)); d.push(ll(i * 400, k * 100)); }
        ways.push({ id: 100 + i, t: { highway: i % 2 ? 'residential' : 'secondary', maxspeed: i === 3 ? '60' : undefined }, c: c });
        ways.push({ id: 200 + i, t: { highway: 'tertiary', oneway: i === 5 ? 'yes' : undefined }, c: d });
    }
    ways.forEach((w) => Object.keys(w.t).forEach((k) => { if (w.t[k] === undefined) delete w.t[k]; }));
    return { places: [ll(300, 300).concat([600])], ways: ways };
}
const lines = (r) => r.places.map((p) => JSON.stringify({ p: p })).concat(r.ways.map((w) => JSON.stringify({ w: w.id, t: w.t, c: w.c }))).join('\n') + '\n';
const run = (r, o) => B.linesBuilder(Readable.from([lines(r)]), Object.assign({ zones: META.defaults }, o));
const pack = (b) => S.build(b.out, META);

// the next month: one road's limit changed, one road moved, one road gone, one new
function nextMonth(r) {
    const n = JSON.parse(JSON.stringify(r));
    n.ways[2].t.maxspeed = '70';
    n.ways[5].c = n.ways[5].c.map((p) => [p[0] + 0.0002, p[1]]);
    n.ways.splice(9, 1);
    n.ways.push({ id: 900, t: { highway: 'primary', maxspeed: '90' }, c: [ll(0, 3100), ll(2900, 3150)] });
    return n;
}

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('the rebuild from the cache is the same pack as a full build and builds only what changed', async () => {
    const first = await run(region(), {});
    const cache = B.readCache(B.cacheText(first));
    assert.ok(cache && cache.ways.size === 16, 'every road cached');
    const n = nextMonth(region());
    const full = await run(n, {}), diff = await run(n, { cache: cache });
    assert.ok(diff.old, 'the cache was taken');
    assert.strictEqual(diff.built, 3, 'the changed, the moved and the new road');
    assert.strictEqual(diff.reused, 13);
    assert.ok(Buffer.compare(pack(full), pack(diff)) === 0, 'same bytes');
    // and the cache it writes gives the same again
    const again = await run(n, { cache: B.readCache(B.cacheText(diff)) });
    assert.strictEqual(again.built, 0);
    assert.ok(Buffer.compare(pack(full), pack(again)) === 0);
});

test('a settlement or a default limit changed: a full build, still the same pack', async () => {
    const cache = B.readCache(B.cacheText(await run(region(), {})));
    const moved = region();
    moved.places[0][0] += 0.001;
    const a = await run(moved, { cache: cache });
    assert.strictEqual(a.old, null); assert.strictEqual(a.reused, 0);
    assert.ok(Buffer.compare(pack(await run(moved, {})), pack(a)) === 0);
    const b = await run(region(), { cache: cache, zones: { urban: 40, rural: 80 } });
    assert.strictEqual(b.old, null); assert.strictEqual(b.reused, 0);
});

test('a broken or foreign cache file is no cache', () => {
    assert.strictEqual(B.readCache(''), null);
    assert.strictEqual(B.readCache('not json'), null);
    assert.strictEqual(B.readCache('{"v":2,"base":"x"}\n'), null);
    assert.strictEqual(B.readCache('{"v":1,"base":"x"}\n{bad\n'), null);
});

test('the XML path keeps the same cache rule', () => {
    let nodes = '', refs = '';
    for (let i = 0; i < 20; i++) { const p = ll(i * 60, 0); nodes += '<node id="' + (i + 1) + '" lat="' + p[0] + '" lon="' + p[1] + '"/>'; refs += '<nd ref="' + (i + 1) + '"/>'; }
    const xml = (v) => '<osm>' + nodes + '<way id="7">' + refs + '<tag k="highway" v="secondary"/><tag k="maxspeed" v="' + v + '"/></way>' +
        '<way id="8"><nd ref="1"/><nd ref="5"/><tag k="highway" v="residential"/></way></osm>';
    const a = B.builderOf(B.parse(xml('60')), {});
    const b = B.builderOf(B.parse(xml('50')), { cache: B.readCache(B.cacheText(a)) });
    assert.strictEqual(b.built, 1); assert.strictEqual(b.reused, 1);
    assert.ok(Buffer.compare(S.build(B.pieces(B.parse(xml('50')), {}), META), S.build(b.out, META)) === 0);
});

(async () => {
    let fail = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
    }
    console.log(fail ? fail + ' failed' : tests.length + ' passed');
    process.exit(fail ? 1 : 0);
})();
