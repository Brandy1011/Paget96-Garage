// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The gearbox oil temperature's two sources (lib/gearoil.js), on made-up cars. Run: node tests/gearoil.test.js
const assert = require('assert');
const { GearOil } = require('../lib/gearoil');

const says = (c) => { const f = () => { f.n++; return Promise.resolve(c === null ? null : Array.isArray(c) ? c : [0x62, 0x60, 0x00, c + 40]); }; f.n = 0; return f; };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a broadcast that moves is used, and the gearbox unit is not asked', async () => {
    const g = new GearOil(), ask = says(50);
    g.broadcast(48 + 30, 40);
    assert.strictEqual(g.value(0), 30, 'shown from the first value');
    assert.strictEqual(g.sure(0), undefined, 'not proven yet');
    g.broadcast(48 + 31, 42);
    await g.poll(ask, 1000);
    assert.strictEqual(ask.n, 0);
    assert.strictEqual(g.sure(1000), 31);
});
test('a broadcast that never moves: the unit\'s own value, then nothing once it is old', async () => {
    const g = new GearOil(), ask = says(64);
    g.broadcast(48, 20);
    await g.poll(ask, 1000);
    assert.strictEqual(g.value(1000), 64);
    g.broadcast(48, 60);
    assert.strictEqual(g.sure(2000), 64);
    await g.poll(ask, 2000);
    assert.strictEqual(ask.n, 1, 'every 5 s, not at every call');
    assert.strictEqual(g.value(40000), undefined, 'the stuck broadcast does not come back');
});
test('a car without any broadcast', async () => {
    const g = new GearOil();
    await g.poll(says(-5), 1000);
    assert.strictEqual(g.value(1000), -5);
});
test('a manual: silent is asked rarely, refused three times is not asked again', async () => {
    const g = new GearOil(), silent = says(null);
    for (let t = 0; t < 60000; t += 1000) await g.poll(silent, t);
    assert.strictEqual(silent.n, 3);
    const r = new GearOil(), no = says([0x7F, 0x22, 0x31]);
    for (let t = 0; t < 600000; t += 1000) await r.poll(no, t);
    assert.strictEqual(no.n, 3);
    assert.strictEqual(r.value(600000), undefined);
});
test('no value (0, 255) and a read that was not sent change nothing', async () => {
    const g = new GearOil();
    await g.poll(says(215), 0); await g.poll(says(-40), 6000); await g.poll(() => Promise.resolve(undefined), 12000);
    assert.strictEqual(g.value(12000), undefined);
    assert.strictEqual(g.misses, 0);
});

test('a broadcast not heard for a minute is no value any more (T310)', () => {
    const g = new GearOil();
    g.broadcast(48 + 30, 40, 0); g.broadcast(48 + 31, 42, 1000);
    assert.strictEqual(g.sure(1000 + 60000), 31);
    assert.strictEqual(g.sure(1000 + 60001), undefined);
    assert.strictEqual(g.value(1000 + 60001), undefined);
    g.broadcast(48 + 32, 44, 90000);
    assert.strictEqual(g.sure(90000), 32);
    const h = new GearOil();
    h.broadcast(48 + 20, 20, 0);
    assert.strictEqual(h.value(30000), 20);
    assert.strictEqual(h.value(60001), undefined);
});
(async () => {
    for (const [name, fn] of tests) { await fn(); console.log('ok   ' + name); }
    console.log('all ' + tests.length + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
