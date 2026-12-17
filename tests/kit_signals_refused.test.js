// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// kit/runtime/signals.js and a getter the car refuses (T683, F277): a watch with pollMs stops asking a field after a
// "not supported" answer, or after three failed reads in a row, for the pause (30 min, opts.refusedPauseMs here); the
// other fields and the refused field's notifications go on; one read when the pause ends; a value read or the
// provider coming back clears it.
//   node tests/kit_signals_refused.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const IFACE = 'test.p96.Refused';
const CFG = JSON.stringify({ fields: { mode: { getter: true }, level: { getter: true } } });
const realRead = fs.readFileSync;
fs.readFileSync = function (f) {
    if (String(f).indexOf(IFACE.replace(/\./g, '_') + '.json') >= 0) return CFG;
    return realRead.apply(fs, arguments);
};
// a pretend car: answer(field) decides each getter read; asks counts them
let current = null;
function provider(answer) {
    const p = { asks: { mode: 0, level: 0 }, events: {}, onAvail: null,
        init: () => Promise.resolve(),
        isAvailable: () => true,
        subscribeToAvailability(fn) { p.onAvail = fn; },
        subscribe(s) { p.events[s.name] = s.onReceive; },
        shutdown() {},
        getValue: (f) => { p.asks[f]++; return answer(f, p.asks[f]); } };
    current = p;
    return p;
}
let answer = null;
const native = { buildProxy: () => Promise.resolve(provider(answer)) };
const realLoad = Module._load;
Module._load = function (name) { return name === 'someip' ? native : realLoad.apply(this, arguments); };
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
Module._load = realLoad;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = { lines: [], warn(m) { this.lines.push(m); }, info(m) { this.lines.push(m); } };

(async function () {
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    };

    await test('a "not supported" getter pauses at once, the other field and events go on', async () => {
        answer = (f) => (f === 'mode' ? Promise.reject(new Error('method not supported')) : Promise.resolve(1));
        const got = [];
        const w = await signals.watch(IFACE, '1', { mode: (v) => got.push('m' + v), level: () => {} }, log, { pollMs: 10 });
        const p = current;
        await wait(120);
        assert.strictEqual(p.asks.mode, 1, 'asked once: ' + p.asks.mode);
        assert.ok(p.asks.level >= 5, 'the other field polls on: ' + p.asks.level);
        p.events.mode(4);
        assert.deepStrictEqual(got, ['m4'], 'its notification still comes');
        assert.ok(log.lines.some((l) => /mode: the car does not answer/.test(l)), 'one line in the log');
        await w.shutdown();
    });

    await test('three failed reads in a row pause, one read after the pause, a value clears it', async () => {
        let ok = false;
        answer = (f) => (f === 'mode' && !ok ? Promise.reject(new Error('timeout')) : Promise.resolve(2));
        const w = await signals.watch(IFACE, '1', { mode: () => {}, level: () => {} }, log, { pollMs: 10, refusedPauseMs: 150 });
        const p = current;
        await wait(100);
        assert.strictEqual(p.asks.mode, 3, 'three tries then the pause: ' + p.asks.mode);
        await wait(130);
        assert.strictEqual(p.asks.mode, 4, 'one read when the pause ended, it failed, paused again: ' + p.asks.mode);
        ok = true;
        await wait(170);
        const n = p.asks.mode;
        assert.ok(n >= 5, 'read again after the second pause: ' + n);
        await wait(60);
        assert.ok(p.asks.mode >= n + 3, 'a value read clears the pause, polls on: ' + p.asks.mode);
        await w.shutdown();
    });

    await test('a getter that answered once is never paused by timeouts alone (the engine speed of Car.fastRpm)', async () => {
        answer = (f, n) => (f === 'mode' && n > 1 ? Promise.reject(new Error('timeout')) : Promise.resolve(3));
        const w = await signals.watch(IFACE, '1', { mode: () => {}, level: () => {} }, log, { pollMs: 10 });
        const p = current;
        await wait(120);
        assert.ok(p.asks.mode >= 6, 'still asked: ' + p.asks.mode);
        await w.shutdown();
    });

    await test('the provider coming back clears the pause', async () => {
        answer = (f) => (f === 'mode' ? Promise.reject(new Error('not implemented')) : Promise.resolve(1));
        const w = await signals.watch(IFACE, '1', { mode: () => {}, level: () => {} }, log, { pollMs: 10 });
        const p = current;
        await wait(50);
        assert.strictEqual(p.asks.mode, 1);
        p.onAvail(false);
        p.onAvail(true);
        await wait(30);
        assert.strictEqual(p.asks.mode, 2, 'asked again once after the provider came back: ' + p.asks.mode);
        await w.shutdown();
    });

    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all passed');
})();
