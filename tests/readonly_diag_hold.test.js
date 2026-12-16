// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A unit that stops answering while the car is driven is held back by the read-only link (kit/runtime/readonly-diag.js),
// but it is probed now and then and comes back with its first answer. Before, it stayed dropped until the car had
// been parked: Datalog's air and pressure cards went to dashes after 1.5 h of driving and never came back.
//   node tests/readonly_diag_hold.test.js
const assert = require('assert');
const path = require('path');
const { ReadOnlyDiag, RETRY_MIN_MS, RETRY_MAX_MS, REFUSED_MS, REFUSE_STRIKES } = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

const quiet = { info() {}, warn() {}, error() {} };
/** A pretend head unit: the engine unit answers every read while s.answer is set, else says nothing. */
function pretend() {
    const s = { calls: 0, answer: true, listeners: [],
        watch: () => Promise.resolve(),
        proxy: () => Promise.resolve({}), onAvailable(p, fn) { fn(true); return Promise.resolve(); },
        on(p, name, fn) { s.listeners.push(fn); return Promise.resolve(); },
        call(p, name, q) {
            s.calls++;
            if (s.refuse) {
                const f = [0, 0, 0, 0, 0, 0, q.targetAddress, 0, 0, 0x7F, q.serviceID, 0x31];
                setTimeout(() => s.listeners.forEach((fn) => fn({ udsResponse: f, errorCode: 'NO_ERROR' })), 1);
            } else if (s.answer) {
                const f = [0, 0, 0, 0, 0, 0, q.targetAddress, 0, 0, q.serviceID + 0x40].concat(Array.from(q.udsData), [1, 2]);
                setTimeout(() => s.listeners.forEach((fn) => fn({ udsResponse: f, errorCode: 'NO_ERROR' })), 1);
            }
            return Promise.resolve('NO_ERROR');
        } };
    return s;
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a unit quiet for a few reads while driving is probed again and comes back with its first answer', async () => {
    const s = pretend();
    let t = 1e6;
    const ro = new ReadOnlyDiag(s, quiet, { gapMs: 1, now: () => t });
    await ro.init();
    assert.ok(await ro.read(0x12, 0x4A2D, 50), 'answers at first');
    s.answer = false;
    for (let i = 0; i < 5; i++) assert.strictEqual(await ro.read(0x12, 0x4A2D, 50), null);
    assert.strictEqual(ro.silent(0x12), true, 'held back after five misses');
    // held: nothing goes out until the first gap has passed
    let n = s.calls;
    for (let i = 0; i < 10; i++) assert.strictEqual(await ro.read(0x12, 0x4A2D, 50), null);
    assert.strictEqual(s.calls, n, 'no request while held, before the first gap');
    // after the gap one probe goes; still quiet, so the next gap is twice as long
    t += RETRY_MIN_MS;
    assert.strictEqual(await ro.read(0x12, 0x4A2D, 50), null);
    assert.strictEqual(s.calls, n + 1, 'one probe');
    assert.strictEqual(await ro.read(0x12, 0x4A2D, 50), null);
    assert.strictEqual(s.calls, n + 1, 'only one probe a gap');
    t += RETRY_MIN_MS;
    await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(s.calls, n + 1, 'the gap doubled');
    // the unit wakes: the next probe answers and every read goes through again
    s.answer = true;
    t += RETRY_MAX_MS;
    assert.ok(await ro.read(0x12, 0x4A2D, 50), 'the probe brings it back');
    assert.strictEqual(ro.silent(0x12), false);
    n = s.calls;
    for (let i = 0; i < 3; i++) assert.ok(await ro.read(0x12, 0x4A2D, 50));
    assert.strictEqual(s.calls, n + 3, 'every read goes again');
});
test('the gap never grows past its top', async () => {
    const s = pretend();
    let t = 1e6;
    const ro = new ReadOnlyDiag(s, quiet, { gapMs: 1, now: () => t });
    await ro.init();
    s.answer = false;
    for (let i = 0; i < 5; i++) await ro.read(0x12, 0x4A2D, 50);
    await ro.read(0x12, 0x4A2D, 50);           // starts the first gap
    for (let i = 0; i < 8; i++) { t += RETRY_MAX_MS; const n = s.calls; await ro.read(0x12, 0x4A2D, 50); assert.strictEqual(s.calls, n + 1, 'a probe every ' + RETRY_MAX_MS + ' ms at most'); }
});
test('another unit is not held back by a quiet one', async () => {
    const s = pretend();
    const ro = new ReadOnlyDiag(s, quiet, { gapMs: 1 });
    await ro.init();
    s.answer = false;
    for (let i = 0; i < 5; i++) await ro.read(0x12, 0x4A2D, 50);
    s.answer = true;
    assert.ok(await ro.read(0x18, 0x4A2D, 50));
});
test('an identifier refused as out of range three times in a row is given the same refusal for 30 s without a request (I135, F244)', async () => {
    const s = pretend();
    let t = 1e6;
    const ro = new ReadOnlyDiag(s, quiet, { gapMs: 1, now: () => t });
    await ro.init();
    s.refuse = true;
    for (let i = 1; i < REFUSE_STRIKES; i++) {
        const before = s.calls;
        assert.deepStrictEqual(Array.from(await ro.read(0x12, 0xF40F, 50)), [0x7F, 0x22, 0x31]);
        assert.strictEqual(s.calls, before + 1, 'refusal ' + i + ' of ' + REFUSE_STRIKES + ': still asked (it may be another app\'s)');
    }
    s.refuse = false;
    assert.strictEqual((await ro.read(0x12, 0xF40F, 50))[0], 0x62, 'an answer clears the count');
    s.refuse = true;
    for (let i = 1; i < REFUSE_STRIKES; i++) await ro.read(0x12, 0xF40F, 50);
    let n = s.calls;
    await ro.read(0x12, 0xF40F, 50);
    assert.strictEqual(s.calls, n + 1, 'counted again from the answer');
    n = s.calls;
    assert.deepStrictEqual(Array.from(await ro.read(0x12, 0xF40F, 50)), [0x7F, 0x22, 0x31], 'the same refusal back');
    assert.strictEqual(s.calls, n, 'not sent again');
    s.refuse = false;
    assert.ok(await ro.read(0x12, 0xF40C, 50), 'another identifier still goes');
    assert.strictEqual(ro.silent(0x12), false, 'a refusal is an answer, not a miss');
    t += REFUSED_MS;
    s.refuse = true;
    n = s.calls;
    await ro.read(0x12, 0xF40F, 50);
    assert.strictEqual(s.calls, n + 1, 'asked again after 30 s');
    await ro.read(0x12, 0xF40F, 50);
    assert.strictEqual(s.calls, n + 1, 'one refusal more rests it again');
    t += REFUSED_MS;
    s.refuse = false;
    assert.strictEqual((await ro.read(0x12, 0xF40F, 50))[0], 0x62, 'and an answer after the rest is taken');
    s.refuse = true;
    for (let i = 0; i < REFUSE_STRIKES; i++) await ro.read(0x12, 0xF40F, 50);
    ro.wake(0x12);
    s.refuse = false;
    assert.strictEqual((await ro.read(0x12, 0xF40F, 50))[0], 0x62, 'a wake of the unit forgets the refusal');
});
test('an engine start probes a held unit at once, and only a start does (I365)', async () => {
    const s = pretend();
    let t = 1e6;
    const ro = new ReadOnlyDiag(s, quiet, { gapMs: 1, now: () => t });
    await ro.init();
    s.answer = false;
    for (let i = 0; i < 5; i++) await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(ro.silent(0x12), true);
    let n = s.calls;
    ro.engine(0); ro.engine(150);              // off, and the 160 rpm an engine at rest sends
    await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(s.calls, n, 'engine off: held, no probe');
    ro.engine(800);                            // it starts
    await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(s.calls, n + 1, 'probed at once on the start');
    await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(s.calls, n + 1, 'then the gap again');
    n = s.calls;
    ro.engine(2500); ro.engine(NaN); ro.engine(undefined);
    await ro.read(0x12, 0x4A2D, 50);
    assert.strictEqual(s.calls, n, 'running on, or no value: no new probe');
    ro.engine(0); s.answer = true; ro.engine(900);
    assert.ok(await ro.read(0x12, 0x4A2D, 50), 'the next start probes again and the unit is back');
    assert.strictEqual(ro.silent(0x12), false);
    const r2 = new ReadOnlyDiag(s, quiet, { gapMs: 1, now: () => t });
    await r2.init();
    s.answer = false;
    for (let i = 0; i < 5; i++) await r2.read(0x18, 0x4A2D, 50);
    n = s.calls;
    r2.engine(3000);                           // the app started with the engine running: not a start
    await r2.read(0x18, 0x4A2D, 50);
    assert.strictEqual(s.calls, n, 'a first value that runs is not a start');
});

(async function () {
    let failed = 0;
    for (const q of tests) {
        try { await q[1](); console.log('ok   ' + q[0]); } catch (e) { failed++; console.log('FAIL ' + q[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
