// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// kit/runtime/signals.js and a getter answer that comes late (F252, T681): an answer asked before an event of the same
// field and answered after it never overwrites that newer event; a late answer with no event in between is still
// taken; an answer from before a provider loss is dropped; a read that fails or times out never gives the handler a
// value (no zero, no stale one).
//   node tests/kit_signals_late.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const IFACE = 'test.p96.Late';
const CFG = JSON.stringify({ fields: { level: { getter: true } } });
const realRead = fs.readFileSync;
fs.readFileSync = function (f) {
    if (String(f).indexOf(IFACE.replace(/\./g, '_') + '.json') >= 0) return CFG;
    return realRead.apply(fs, arguments);
};
// a provider whose getter reads wait until the test answers them
let current = null;
function provider() {
    const p = { pending: [], onEvent: null, onAvail: null,
        init: () => Promise.resolve(),
        isAvailable: () => true,
        subscribeToAvailability(fn) { p.onAvail = fn; },
        subscribe(s) { p.onEvent = s.onReceive; },
        shutdown() {},
        getValue: () => new Promise((resolve, reject) => { p.pending.push({ resolve, reject }); }) };
    current = p;
    return p;
}
const native = { buildProxy: () => Promise.resolve(provider()) };
const realLoad = Module._load;
Module._load = function (name) { return name === 'someip' ? native : realLoad.apply(this, arguments); };
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
Module._load = realLoad;

const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));

(async function () {
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    };
    const open = async () => {
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, { warn() {} });
        await settle();
        return { w, got, p: current };
    };

    await test('an answer asked before an event and answered after it is dropped', async () => {
        const { w, got, p } = await open();
        assert.strictEqual(p.pending.length, 1, 'the first read went');
        p.onEvent(7);                       // the newer value, by event
        p.pending.shift().resolve(3);       // the older answer, late
        await settle();
        assert.deepStrictEqual(got, [7], 'the event stays: ' + JSON.stringify(got));
        await w.shutdown();
    });

    await test('a late answer with no event in between is still taken', async () => {
        const { w, got, p } = await open();
        await new Promise((r) => setTimeout(r, 30));
        p.pending.shift().resolve(5);
        await settle();
        assert.deepStrictEqual(got, [5]);
        // and a read after an event goes and is taken too
        p.onEvent(6);
        const r = w.read('level');
        await settle();
        p.pending.shift().resolve(8);
        assert.strictEqual(await r, true);
        assert.deepStrictEqual(got, [5, 6, 8]);
        await w.shutdown();
    });

    await test('an answer from before a provider loss is dropped', async () => {
        const { w, got, p } = await open();
        p.onAvail(false);
        p.onAvail(true);                    // a new round reads again
        await settle();
        p.pending.shift().resolve(1);       // the old round's answer
        await settle();
        assert.deepStrictEqual(got, [], 'old round dropped: ' + JSON.stringify(got));
        p.pending.shift().resolve(2);
        await settle();
        assert.deepStrictEqual(got, [2]);
        await w.shutdown();
    });

    await test('a read that fails or times out gives the handler nothing', async () => {
        const { w, got, p } = await open();
        p.pending.shift().reject(new Error('timeout'));
        await settle();
        assert.deepStrictEqual(got, [], 'no zero, no stale value');
        const r = w.read('level');
        await settle();
        p.pending.shift().reject(new Error('timeout'));
        assert.strictEqual(await r, false);
        assert.deepStrictEqual(got, []);
        await w.shutdown();
    });

    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all passed');
})();
