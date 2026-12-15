// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Asking the renderer again for the iDrive controller (kit/runtime/display.js _ctlRetry). An app in front without
 * the controller connects again only once it is off the screen, never while in front, where a new connection takes
 * the picture away for a moment (F407). The tries come up to seven times, the waits doubling from 30 s, so a renderer
 * that holds the controller for half an hour after its restart is still outlasted (F373). Never on iDrive 8. Plain
 * node, Node 8 compatible:
 *
 *   node tests/ctl_retry.test.js
 */
const assert = require('assert');
const path = require('path');
const { Display, HMI7, HMI8 } = require(path.join(__dirname, '..', 'kit', 'runtime', 'display'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

let clock = 1000000;
const realNow = Date.now;
Date.now = () => clock;

/** A display whose renderer offers no controller; state(front, onScreen) is what X_STATE says. */
function rig(opts) {
    const o = opts || {};
    const gpu = { screen: o.screen || HMI7.screen, native: true, info: { touch: true, controller: !!o.controller }, reconnects: 0,
        reconnect() { this.reconnects++; return true; } };
    const lines = [];
    const me = { gpu, log: { info: (s) => lines.push(s) }, ownable: () => o.ownable !== false, hmiShows: false };
    me._shown = () => me.hmiShows;
    const state = (front, onScreen) => { me.hmiShows = !!front || !!o.hmiStays; Display.prototype._ctlRetry.call(me, gpu, { front, onScreen }); };
    return { gpu, me, state, lines };
}

test('in front without the controller: no new connection while it shows, one as soon as it is hidden', () => {
    const r = rig();
    r.state(true, true);
    assert.strictEqual(r.gpu.reconnects, 0, 'a reconnect in front blinks the picture (F407)');
    r.state(true, true);
    assert.strictEqual(r.gpu.reconnects, 0);
    r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 1);
    assert.ok(/while hidden \(1\/7\)/.test(r.lines[0]), r.lines[0]);
});

test('hidden without having been in front without it: nothing', () => {
    const r = rig();
    r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 0);
});

test('not in front but still on the screen: waits until it is off', () => {
    const r = rig();
    r.state(true, true);
    r.state(false, true);
    assert.strictEqual(r.gpu.reconnects, 0);
    r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 1);
});

test('one try per time in front, the waits doubling from 30 s, seven tries in about half an hour', () => {
    const r = rig();
    const waits = [];
    let last = clock;
    for (let i = 0; i < 400; i++) {
        const before = r.gpu.reconnects;
        // in front and away again every 15 s, as a driver going back and forth would
        r.state(true, true); r.state(false, false);
        if (r.gpu.reconnects > before) { if (before) waits.push(Math.round((clock - last) / 1000)); last = clock; }
        clock += 15000;
    }
    assert.strictEqual(r.gpu.reconnects, 7);
    assert.deepStrictEqual(waits, [30, 60, 120, 240, 480, 960]);
});

test('the controller came: no more tries, and a later loss may try again', () => {
    const r = rig();
    r.state(true, true); r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 1);
    r.gpu.info.controller = true;
    r.state(true, true); r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 1);
    assert.strictEqual(r.me.ctlTries, 0);
    r.gpu.info.controller = false;
    clock += 1000;
    r.state(true, true); r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 1, 'still 30 s from the last try');
    clock += 30000;
    r.state(true, true); r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 2, 'counted from the start again');
    assert.strictEqual(r.me.ctlTries, 1);
});

test('the renderer has it off the screen but the HMI still shows its page: no new connection', () => {
    const r = rig({ hmiStays: true });
    r.state(true, true); r.state(false, false);
    assert.strictEqual(r.gpu.reconnects, 0);
});

test('never on iDrive 8, and not where the kit does not run the screen', () => {
    const a = rig({ screen: HMI8.screen });
    a.state(true, true); a.state(false, false);
    assert.strictEqual(a.gpu.reconnects, 0);
    const b = rig({ ownable: false });
    b.state(true, true); b.state(false, false);
    assert.strictEqual(b.gpu.reconnects, 0);
});

let failed = 0;
tests.forEach((t) => {
    clock += 3600000;
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
Date.now = realNow;
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
