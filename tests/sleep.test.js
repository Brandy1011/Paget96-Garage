// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A parked car is left to sleep (kit/runtime/sleep.js): with a pretend car that is locked and left, no diagnostic
// request leaves any link; with one that is in use, or that never says its state, everything goes as before.
//   node tests/sleep.test.js
const assert = require('assert');
const path = require('path');
const KIT = path.join(__dirname, '..', 'kit', 'runtime');
const Sleep = require(path.join(KIT, 'sleep'));
const { Diag } = require(path.join(KIT, 'diag'));
const { ReadOnlyDiag } = require(path.join(KIT, 'readonly-diag'));

const quiet = { info() {}, warn() {} };
/** A pretend head unit: every request is answered by the engine unit; say(field, state) is the car's broadcast. */
function pretend() {
    const s = { calls: 0, h: {}, reply: null,
        watch(iface, inst, h) { if (iface === Sleep.IFACE) Object.assign(s.h, h); return Promise.resolve(); },
        proxy: () => Promise.resolve({}), onAvailable(p, fn) { fn(true); return Promise.resolve(); },
        on(p, name, fn) { s.listeners = (s.listeners || []).concat(fn); return Promise.resolve(); },
        call(p, name, q) {
            s.calls++;
            const f = [0, 0, 0, 0, 0, 0, q.targetAddress, 0, 0, q.serviceID + 0x40].concat(Array.from(q.udsData), [1, 2]);
            setTimeout(() => s.listeners.forEach((fn) => fn({ udsResponse: f, errorCode: 'NO_ERROR' })), 1);
            return Promise.resolve('NO_ERROR');
        },
        say(field, state) { s.h[field]({ statusConditionVehicle: state }); } };
    return s;
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the state: names and numbers, anything else is none', () => {
    const of = (x) => Sleep.stateOf({ statusConditionVehicle: x });
    assert.deepStrictEqual([of('PARKEN_BN_IO'), of(2), of('FAHREN'), of(10), of('WOHNEN'), of(15), of(0), of('x'), Sleep.stateOf(null)], [2, 2, 10, 10, 5, null, null, null, null]);
});
test('held only after a minute of parked without a break', () => {
    let t = 0;
    const g = new Sleep.Guard(null, () => t);
    const say = (n) => g.feed({ statusConditionVehicle: n });
    assert.strictEqual(g.held(), false); assert.strictEqual(g.ignition(), null);
    say(1); t = 59000; say(3); assert.strictEqual(g.held(), false);
    t = 60000; assert.strictEqual(g.held(), true); assert.strictEqual(g.ignition(), false);
    say(5); assert.strictEqual(g.held(), false);
    say(2); t = 100000; assert.strictEqual(g.held(), false);
    say(7); assert.strictEqual(g.ignition(), true);
});
Sleep.FIELDS.forEach((field) => test('locked and left, told by ' + field + ': no link sends anything, and all do again after', async () => {
    const s = pretend(), d = new Diag(s, quiet), ro = new ReadOnlyDiag(s, quiet);
    await d.init(); await ro.init();
    d.quiet = true;
    const g = Sleep.of(s);
    assert.strictEqual(d.sleep, g);
    s.say(field, 10);
    assert.ok(await d.physical(0x12, 0x22, [0x62, 0xFD], 200));
    assert.ok(await ro.read(0x12, 0x62FD, 200));
    s.say(field, 2);
    g.now = () => Date.now() + Sleep.GRACE_MS;
    const n = s.calls;
    for (let i = 0; i < 12; i++) assert.strictEqual(await ro.read(0x12, 0x62FD, 200), null);
    assert.strictEqual(await d.physical(0x12, 0x2F, [0x60, 0xFD, 0], 200), null);
    assert.strictEqual((await d.functional(0x19, [2, 12])).size, 0);
    assert.strictEqual(s.calls, n);
    s.say(field, 5);
    assert.ok(await ro.read(0x12, 0x62FD, 200), 'a unit not asked while parked is not taken for a silent one');
}));
test('the power mode: names, numbers, objects; 255 and unknown are none', () => {
    const on = (v) => { const p = Sleep.powerOf(v); return p ? p.on : null; };
    assert.deepStrictEqual([on('FULL_ON_USER_ON'), on(99), on('99'), on({ powerStateDetailed: 'SLEEP_MODE_ALL_OFF' }), on({ value: 7 }),
        on('GOODBYE_SCREEN'), on(255), on('x'), on(null), on('toString'), on(3)], [true, true, true, false, false, true, null, null, null, null, null]);
    assert.strictEqual(Sleep.powerOf(50).name, 'COMMUNICATION_MODE_USER_OFF');
});
test('F406: the head unit off holds after a minute, even when the car never says its state', () => {
    let t = 0;
    const lines = [], g = new Sleep.Guard({ info: (m) => lines.push(m), warn() {} }, () => t);
    let woke = 0;
    g.onWake(() => woke++);
    g.feedPower('FULL_ON_USER_ON'); assert.strictEqual(g.held(), false);
    g.feedPower('POWERDOWN_MODE_USER_OFF'); t = 59000; g.feedPower('SLEEP_MODE_ALL_OFF'); assert.strictEqual(g.held(), false, 'still in the grace');
    t = 60000; assert.strictEqual(g.held(), true, 'off for a minute: held');
    g.skip(); g.skip();
    assert.deepStrictEqual(lines, ['the head unit is off (SLEEP_MODE_ALL_OFF): nothing is sent to the car'], 'said once, with the reason');
    g.feedPower(255); assert.strictEqual(g.held(), true, '255 changes nothing');
    g.feedPower('WELCOME_SCREEN'); assert.strictEqual(g.held(), false); assert.strictEqual(woke, 1);
    assert.ok(/head unit is on again \(WELCOME_SCREEN\): 2 requests/.test(lines[1]), lines[1]);
});
test('F406: the head unit off does not hold while the car says its ignition is on', () => {
    let t = 0;
    const g = new Sleep.Guard(null, () => t);
    let woke = 0;
    g.onWake(() => woke++);
    g.feed({ statusConditionVehicle: 'FAHREN' }); g.feedPower(0); t = 1e6;
    assert.strictEqual(g.held(), false, 'driving');
    g.feed({ statusConditionVehicle: 5 }); assert.strictEqual(g.held(), true, 'ignition off, head unit off');
    g.feed({ statusConditionVehicle: 7 }); assert.strictEqual(g.held(), false, 'ignition on again'); assert.strictEqual(woke, 1);
});
test('F406: parked and left keeps holding when the head unit comes on, and the log names the parking', () => {
    let t = 0;
    const lines = [], g = new Sleep.Guard({ info: (m) => lines.push(m), warn() {} }, () => t);
    g.feed({ statusConditionVehicle: 2 }); t = 60000; g.skip();
    assert.deepStrictEqual(lines, ['the car is parked and left: nothing is sent to it']);
    g.feedPower('FULL_ON_USER_ON'); assert.strictEqual(g.held(), true);
});
test('F406: the app watches the power mode on instance Front, and a car that says off holds the links', async () => {
    const s = pretend(), w = {};
    s.watch = (iface, inst, h) => { w[iface] = { inst, h }; return Promise.resolve(); };
    const d = new Diag(s, quiet);
    await d.init(); d.quiet = true;
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(w[Sleep.POWER_IFACE], 'watched'); assert.strictEqual(w[Sleep.POWER_IFACE].inst, 'Front');
    w[Sleep.POWER_IFACE].h[Sleep.POWER_FIELD]({ powerStateDetailed: 'SHUTDOWN_MODE_USER_OFF' });
    d.sleep.now = () => Date.now() + Sleep.GRACE_MS;
    const n = s.calls;
    assert.strictEqual(await d.physical(0x12, 0x22, [0x62, 0xFD], 200), null);
    assert.strictEqual(s.calls, n);
});
test('a car that never says its state is asked as before', async () => {
    const s = pretend(), d = new Diag(s, quiet);
    await d.init();
    d.sleep.now = () => Date.now() + 1e9;
    assert.ok(await d.physical(0x12, 0x22, [0x62, 0xFD], 200));
});

(async function () {
    let failed = 0;
    for (const q of tests) {
        try { await q[1](); console.log('ok   ' + q[0]); } catch (e) { failed++; console.log('FAIL ' + q[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
