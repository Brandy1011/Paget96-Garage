// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The read-only link's two lane trial (kit/runtime/readonly-diag.js, I398, T451): off by default (one request at a
// time); with opts.lanes 2 a second request goes to another unit while one is out, never two to one unit, never
// beside the scan of all units; proven after TRIAL_REPLIES overlapped replies; off until restart when the link says
// busy, a unit that had answered goes quiet, or the transport refuses with two out.
//   node tests/kit_diag_lanes.test.js
const assert = require('assert');
const path = require('path');
const { ReadOnlyDiag, TRIAL_REPLIES } = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

const quiet = { info() {}, warn() {}, error() {} };
/** A pretend head unit: each unit answers after s.delay[unit] ms (10 by default); s.mute holds units that say nothing. */
function pretend() {
    const s = { listeners: [], out: 0, most: 0, perUnit: {}, mostPerUnit: 0, sent: [], delay: {}, mute: new Set(), verdict: null,
        watch: () => Promise.resolve(),
        proxy: () => Promise.resolve({}), onAvailable(p, fn) { fn(true); return Promise.resolve(); },
        on(p, name, fn) { s.listeners.push(fn); return Promise.resolve(); },
        call(p, name, q) {
            const u = q.targetAddress;
            s.sent.push(u);
            if (s.verdict) { const v = s.verdict; s.verdict = null; return Promise.resolve(v); }
            s.out++; s.most = Math.max(s.most, s.out);
            s.perUnit[u] = (s.perUnit[u] || 0) + 1; s.mostPerUnit = Math.max(s.mostPerUnit, s.perUnit[u]);
            const done = () => { s.out--; s.perUnit[u]--; };
            if (s.mute.has(u)) { setTimeout(done, 5); return Promise.resolve('NO_ERROR'); }
            const f = [0, 0, 0, 0, 0, 0, u, 0, 0, q.serviceID + 0x40].concat(Array.from(q.udsData), [1, 2]);
            setTimeout(() => { done(); s.listeners.forEach((fn) => fn({ udsResponse: f, errorCode: 'NO_ERROR' })); }, s.delay[u] || 10);
            return Promise.resolve('NO_ERROR');
        } };
    return s;
}
async function link(s, opts) {
    const ro = new ReadOnlyDiag(s, quiet, Object.assign({ gapMs: 1, busyMs: 1 }, opts));
    await ro.init();
    return ro;
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('without lanes: one request at a time, in the order asked', async () => {
    const s = pretend();
    const ro = await link(s);
    const order = [];
    await Promise.all([0x12, 0x29, 0x12, 0x40].map((u, i) => ro.read(u, 0x4000 + i, 200).then(() => order.push(i))));
    assert.strictEqual(s.most, 1, 'never two out');
    assert.deepStrictEqual(order, [0, 1, 2, 3]);
    assert.strictEqual(ro.trial.state, 'off');
});

test('two lanes: two out to two units, never two to one unit, each unit in its order', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    const got = [];
    const asks = [0x12, 0x12, 0x29, 0x12, 0x29, 0x40];
    const t0 = Date.now();
    await Promise.all(asks.map((u, i) => ro.read(u, 0x4000 + i, 200).then((r) => { assert.ok(r, 'answered'); got.push([u, i]); })));
    assert.strictEqual(s.most, 2, 'two out at once');
    assert.strictEqual(s.mostPerUnit, 1, 'never two to one unit');
    [0x12, 0x29].forEach((u) => {
        const mine = got.filter((g) => g[0] === u).map((g) => g[1]);
        assert.deepStrictEqual(mine, mine.slice().sort((a, b) => a - b), 'unit ' + u + ' in order');
    });
    assert.ok(ro.trial.replies > 0 && ro.trial.state === 'trial');
    assert.ok(Date.now() - t0 < 200, 'quicker than one at a time');
});

test('the scan of all units goes alone', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    let scanning = false, beside = false;
    const p1 = ro.read(0x12, 0x4000, 200);
    const scan = ro.discover({ idleMs: 30, maxMs: 60 }).then(() => { scanning = false; });
    const p2 = ro.read(0x29, 0x4001, 200).then(() => { if (scanning) beside = true; });
    setTimeout(() => { scanning = s.sent.includes(0xDF); }, 15);
    await Promise.all([p1, scan, p2]);
    assert.strictEqual(beside, false, 'no read beside the scan');
    assert.ok(s.sent.indexOf(0xDF) < s.sent.indexOf(0x29), 'the scan keeps its turn');
});

test('proven after the overlapped replies', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    for (let k = 0; ro.trial.state === 'trial' && k < TRIAL_REPLIES; k++) await Promise.all([ro.read(0x12, 0x4000, 200), ro.read(0x29, 0x4001, 200)]);
    assert.strictEqual(ro.trial.state, 'proven');
    assert.ok(ro.trial.replies >= TRIAL_REPLIES);
});

test('a unit that had answered going quiet with two out ends the trial: one at a time from then on', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    await Promise.all([ro.read(0x12, 0x4000, 200), ro.read(0x29, 0x4001, 200)]);
    s.mute.add(0x29);
    await Promise.all([ro.read(0x12, 0x4000, 200), ro.read(0x29, 0x4001, 30)]);
    assert.strictEqual(ro.trial.state, 'off');
    assert.ok(/0x29|29/.test(ro.trial.why), ro.trial.why);
    s.mute.clear(); s.most = 0;
    await Promise.all([ro.read(0x12, 0x4000, 200), ro.read(0x29, 0x4001, 200), ro.read(0x40, 0x4002, 200)]);
    assert.strictEqual(s.most, 1, 'one at a time after the trial ended');
});

test('the link saying busy with two out ends the trial', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    s.delay[0x12] = 30;
    const a = ro.read(0x12, 0x4000, 200);
    await new Promise((r) => setTimeout(r, 5));
    s.verdict = 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED';
    await Promise.all([a, ro.read(0x29, 0x4001, 200)]);
    assert.strictEqual(ro.trial.state, 'off');
    assert.ok(/busy/.test(ro.trial.why), ro.trial.why);
});

test('a transport refusal with two out ends the trial', async () => {
    const s = pretend();
    const ro = await link(s, { lanes: 2 });
    s.delay[0x12] = 30; s.delay[0x29] = 30;
    const both = Promise.all([ro.read(0x12, 0x4000, 200), ro.read(0x29, 0x4001, 200)]);
    await new Promise((r) => setTimeout(r, 10));
    s.listeners.forEach((fn) => fn({ udsResponse: [0, 0, 0x7F, 0, 0x22], errorCode: 'NO_ERROR' }));
    await both;
    assert.strictEqual(ro.trial.state, 'off');
});

test('cancel drops what waits, in both modes', async () => {
    for (const lanes of [1, 2]) {
        const s = pretend();
        const ro = await link(s, { lanes });
        const ps = [0x12, 0x29, 0x40, 0x12, 0x29].map((u, i) => ro.read(u, 0x4000 + i, 200));
        ro.cancel();
        const r = await Promise.all(ps);
        assert.ok(r.slice(2).every((x) => x === undefined), 'queued ones not sent (lanes ' + lanes + ')');
        assert.ok(s.sent.length <= 2);
    }
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; }
    }
})();
