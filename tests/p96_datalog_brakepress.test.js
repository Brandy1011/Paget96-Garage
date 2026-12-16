// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's brake pressure (brakepress.js, T250): 22 DB E5 first, 22 DB 29 only when it gets no positive answer, the
// one that answered kept, both refused means not asked again, no value codes and the range dropped, only reads, and the
// highest pressure of a stop kept with it (brakes.js).
//   node tests/p96_datalog_brakepress.test.js

const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const BP = require(path.join(APP, 'brakepress'));
const { BrakeLog } = require(path.join(APP, 'brakes'));
const { check } = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const s16 = (b) => { const r = Math.round(b * 10) & 0xFFFF; return [r >> 8, r & 0xFF]; };
const E5 = (vals) => [0x62, 0xDB, 0xE5].concat([].concat.apply([], vals.map((v) => (v === 'none' ? [0x7F, 0xFF] : s16(v)))));
const B29 = (a, b) => [0x62, 0xDB, 0x29].concat(s16(a), s16(b));
const NO = (did) => [0x7F, 0x22, 0x31];

function rig(answers) {
    let t = 1000;
    const asked = [];
    const link = { available: true, read: (target, did, ms) => {
        check(target, 0x22, [did >> 8, did & 0xFF], false);
        assert.strictEqual(target, BP.DSC);
        assert.ok(ms <= BP.READ_MS, 'a read waits at most 700 ms');
        asked.push(did.toString(16));
        return Promise.resolve(answers[did] ? answers[did]() : null);
    } };
    const p = new BP.BrakePress({ link: () => Promise.resolve(link), now: () => t });
    return { p, asked, step: async (want) => { await p.poll(want === undefined ? true : want); t += BP.POLL_MS; }, at: (dt) => { t += dt; } };
}

test('decode: DB E5 the higher circuit and four wheels, 7FFF and 8000 and out of range dropped; DB 29 the master cylinder', () => {
    assert.deepStrictEqual(BP.decodeDsc(E5([42.5, 43, 30, 31, 'none', 20])), { bar: 43, wheels: [30, 31, null, 20] });
    assert.strictEqual(BP.decodeDsc(E5(['none', 'none', 1, 1, 1, 1])), null, 'no circuit');
    assert.deepStrictEqual(BP.decodeDsc(E5([300, 10, 1, 1, 1, 1])).bar, 10, 'over 250 bar is no value');
    assert.strictEqual(BP.decodeDsc([0x62, 0xDB, 0xE5, 0, 1]), null, 'too short');
    assert.deepStrictEqual(BP.decodeIb(B29(12.3, 80)), { bar: 12.3, system: 80, wheels: null });
    assert.strictEqual(BP.decodeIb([0x62, 0xDB, 0x29, 0x80, 0x00, 0, 0]), null, '8000');
    assert.strictEqual(BP.decodeIb(NO()), null);
});

test('nothing is asked unless wanted', async () => {
    const r = rig({ 0xDBE5: () => E5([10, 10, 1, 1, 1, 1]) });
    await r.step(false);
    assert.strictEqual(r.asked.length, 0);
    assert.strictEqual(r.p.value(), null);
});

test('DB E5 answers: kept, DB 29 never asked; the value held 1.5 s', async () => {
    const r = rig({ 0xDBE5: () => E5([55, 50, 1, 1, 1, 1]), 0xDB29: () => B29(1, 1) });
    await r.step(); await r.step();
    assert.deepStrictEqual(r.asked, ['dbe5', 'dbe5']);
    assert.strictEqual(r.p.value().bar, 55);
    r.at(BP.HOLD_MS);
    assert.strictEqual(r.p.value(), null, 'old');
});

test('DB E5 refused: DB 29 asked and kept; both refused: not asked again', async () => {
    const r = rig({ 0xDBE5: NO, 0xDB29: () => B29(20, 90) });
    await r.step(); await r.step();
    assert.deepStrictEqual(r.asked, ['dbe5', 'db29', 'db29']);
    assert.strictEqual(r.p.value().bar, 20);
    const n = rig({ 0xDBE5: NO, 0xDB29: NO });
    for (let i = 0; i < 4; i++) await n.step();
    assert.deepStrictEqual(n.asked, ['dbe5', 'db29']);
    const q = rig({});
    for (let i = 0; i < BP.MISSES + 3; i++) await q.step();
    assert.strictEqual(q.asked.length, BP.MISSES * 2, 'a DSC that never answers: five tries');
});

test('a stop keeps the highest brake pressure given during it', () => {
    const b = new BrakeLog({ starts: () => [100] });
    let t = 0;
    for (let v = 110; v >= 0; v -= 2) {
        b.sample(t, Math.max(0, v), -1);
        if (v < 100 && v > 20) b.press(v > 60 ? 80 : 95);
        t += 50;
    }
    assert.strictEqual(b.stops.length, 1);
    assert.strictEqual(b.stops[0].peakBar, 95);
    const c = new BrakeLog({ starts: () => [100] });
    t = 0;
    for (let v = 110; v >= 0; v -= 2) { c.sample(t, Math.max(0, v), -1); t += 50; }
    assert.strictEqual(c.stops[0].peakBar, null, 'not read: none');
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
