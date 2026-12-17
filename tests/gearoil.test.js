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
test('a manual: silent is asked rarely, refused three times on 6000 and on DA12 is not asked again', async () => {
    const g = new GearOil(), silent = says(null);
    for (let t = 0; t < 60000; t += 1000) await g.poll(silent, t);
    assert.strictEqual(silent.n, 3);
    const r = new GearOil(), no = says([0x7F, 0x22, 0x31]);
    for (let t = 0; t < 600000; t += 1000) await r.poll(no, t);
    assert.strictEqual(no.n, 6, '3 on 22 6000, then 3 on 22 DA12');
    assert.strictEqual(r.value(600000), undefined);
});
test('a unit that refuses 22 6000 is asked 22 DA12: s16 minus 48, a guess, never sure (T762, I397)', async () => {
    const g = new GearOil(), asked = [];
    const ask = (unit, did) => {
        asked.push(did);
        if (did === 0x6000) return Promise.resolve([0x7F, 0x22, 0x31]);
        return Promise.resolve([0x62, 0xDA, 0x12, 0x00, 48 + 72]);
    };
    for (let t = 0; t <= 15000; t += 5000) await g.poll(ask, t);
    assert.deepStrictEqual(asked, [0x6000, 0x6000, 0x6000, 0xDA12]);
    assert.strictEqual(g.value(15000), 72);
    assert.strictEqual(g.guess(15000), true);
    assert.strictEqual(g.sure(15000), undefined, 'no car confirmed DA12: Warm-up never goes by it');
    assert.strictEqual(g.value(15000 + 20001), undefined, 'old after 20 s');
    // filler 0, a negative s16 and a value outside -40 to 160 (a wrong scale) give nothing
    const v = async (bytes) => { const h = new GearOil(); const f = (u, d) => Promise.resolve(d === 0x6000 ? [0x7F, 0x22, 0x31] : [0x62, 0xDA, 0x12].concat(bytes)); for (let t = 0; t <= 15000; t += 5000) await h.poll(f, t); return h.value(15000); };
    assert.strictEqual(await v([0x00, 0x00]), undefined, 'raw 0 is filler');
    assert.strictEqual(await v([0xFF, 0xF6]), undefined, '-58 C, below -40, is a wrong scale');
    assert.strictEqual(await v([0x00, 0x26]), -10, '38 - 48');
    assert.strictEqual(await v([0x01, 0x00]), undefined, '208 C is a wrong scale');
    // a broadcast that moves wins, and the guess is gone
    g.broadcast(48 + 30, 40, 16000); g.broadcast(48 + 31, 42, 16000);
    assert.strictEqual(g.value(16000), 31);
    assert.strictEqual(g.guess(16000), false);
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
