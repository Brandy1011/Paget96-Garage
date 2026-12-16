// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// kit/runtime/signals.js caps held registrations (F446 b): past MAX_WATCHES live watches on one interface a new watch
// is refused with an error and one warning; past MAX_ON subscriptions to one name on one proxy on() makes no more.
// A watch shut down frees its place.
//   node tests/kit_signals_cap.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const IFACE = 'test.p96.Cap';
const CFG = JSON.stringify({ fields: { level: { getter: true } } });
const realRead = fs.readFileSync;
fs.readFileSync = function (f) {
    if (String(f).indexOf(IFACE.replace(/\./g, '_') + '.json') >= 0) return CFG;
    return realRead.apply(fs, arguments);
};
let built = 0;
function provider() {
    const p = { subs: 0,
        init: () => Promise.resolve(),
        isAvailable: () => false,
        subscribeToAvailability() {},
        subscribe() { p.subs++; },
        shutdown() {},
        getValue: () => new Promise(() => {}) };
    return p;
}
const native = { buildProxy: () => { built++; return Promise.resolve(provider()); } };
const realLoad = Module._load;
Module._load = function (name) { return name === 'someip' ? native : realLoad.apply(this, arguments); };
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
Module._load = realLoad;

(async function () {
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    };
    await test('a watch past the cap is refused with one warning, and a shut one frees a place', async () => {
        const warns = [];
        const log = { warn: (m) => warns.push(m), info() {} };
        const ws = [];
        for (let i = 0; i < signals.MAX_WATCHES; i++) ws.push(await signals.watch(IFACE, '1', { level: () => {} }, log));
        assert.ok(ws.every((w) => !w.error), 'all under the cap are made');
        assert.strictEqual(signals.watching(IFACE), signals.MAX_WATCHES);
        const before = built;
        const over = await signals.watch(IFACE, '1', { level: () => {} }, log);
        const over2 = await signals.watch(IFACE, '1', { level: () => {} }, log);
        assert.ok(/too many watches/.test(over.error) && over2.error, 'refused: ' + over.error);
        assert.strictEqual(built, before, 'no proxy built past the cap');
        assert.strictEqual(warns.filter((m) => /too many watches/.test(m)).length, 1, 'one warning: ' + warns);
        assert.strictEqual(signals.watching(IFACE), signals.MAX_WATCHES, 'a refused watch is not counted');
        await over.shutdown();
        await ws[0].shutdown();
        const again = await signals.watch(IFACE, '1', { level: () => {} }, log);
        assert.ok(!again.error, 'a place freed by a shutdown is taken: ' + again.error);
        await again.shutdown();
        for (const w of ws) await w.shutdown();
        assert.strictEqual(signals.watching(IFACE), 0);
    });
    await test('on() past the cap per proxy and name makes no subscription, other names still go', async () => {
        const warns = [];
        const log = { warn: (m) => warns.push(m) };
        const p = provider();
        for (let i = 0; i < signals.MAX_ON + 3; i++) await signals.on(p, 'evt', () => {}, log);
        assert.strictEqual(p.subs, signals.MAX_ON);
        assert.strictEqual(warns.length, 1, 'one warning: ' + warns);
        await signals.on(p, 'other', () => {}, log);
        assert.strictEqual(p.subs, signals.MAX_ON + 1);
        const q = provider();
        await signals.on(q, 'evt', () => {}, log);
        assert.strictEqual(q.subs, 1, 'another proxy has its own count');
    });
    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all passed');
})();
