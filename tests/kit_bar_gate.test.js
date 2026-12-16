// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A bar button click near a knob press with no controller gate (kit/runtime/display.js _barGate, F355): the HMI's
 * action is held 150 ms and dropped when the car's knob was pressed within 400 ms of it, before or after; a touch tap
 * goes on; the kit's own press of a bar button and a screen with the controller gate are never held.
 *
 *   node tests/kit_bar_gate.test.js
 */
const assert = require('assert');
const path = require('path');
const EventEmitter = require('events');
const { Display } = require(path.join(__dirname, '..', 'kit', 'runtime', 'display'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** A display run by the car's controller messages (gate: false) with one bar button; { d, btn, clicks, car(pb) }. */
function screen(gate) {
    const btn = new EventEmitter();
    const clicks = [];
    btn.on('action', (ev) => clicks.push(ev));
    const page = { key: 'a', x: 0, y: 0, w: 100, h: 100, run: () => { clicks.push('page'); } };
    const d = Object.create(Display.prototype);
    Object.assign(d, {
        ccuLast: null, ccuCarLast: null, ccuHold: null, sheet: null, tabInfo: null, focusKey: 'tgt:a', ccuWatch: true, onCcu: null,
        gpu: { native: true, info: { controller: !!gate } }, ui: { rhmi: { getByName: () => btn } },
        tickHandlers: [], log: { error: () => {}, info: () => {}, warn: () => {} },
        _ring: () => [{ k: 'tgt:a', tgt: page }, { k: 'bar:BTN', bar: 'BTN' }], _tabList: () => ({ tabs: [], sel: -1, settings: 0 }),
        _press: () => {}, own: () => true,
    });
    d._barGate(btn);
    const car = (pb) => d._ccu({ frontRotaryEncoderOperation: 0, frontRotaryEncoderPushButton: pb, frontRotaryEncoderDeflection: 0 }, 'car');
    car(0);
    return { d, btn, clicks, car };
}

test('a knob press, then the HMI clicks its focused bar button: only the page acts', async () => {
    const { btn, clicks, car } = screen(false);
    car(1); car(0);
    btn.emit('action', { hmi: true });
    await wait(250);
    assert.deepStrictEqual(clicks, ['page']);
});
test('the HMI click first, the knob press 50 ms later: still only the page', async () => {
    const { btn, clicks, car } = screen(false);
    btn.emit('action', { hmi: true });
    await wait(50);
    car(1); car(0);
    await wait(200);
    assert.deepStrictEqual(clicks, ['page']);
});
test('a touch tap on the bar with no knob press goes on after the hold', async () => {
    const { btn, clicks } = screen(false);
    btn.emit('action', { tap: 1 });
    assert.deepStrictEqual(clicks, [], 'held');
    await wait(200);
    assert.deepStrictEqual(clicks, [{ tap: 1 }]);
});
test('a knob press long before (over 400 ms) does not drop a tap', async () => {
    const { btn, clicks, car } = screen(false);
    car(1); car(0);
    await wait(450);
    btn.emit('action', { tap: 2 });
    await wait(200);
    assert.deepStrictEqual(clicks, ['page', { tap: 2 }]);
});
test("the kit's own press of the focused bar button goes at once, the HMI's double of it is dropped", async () => {
    const { d, btn, clicks, car } = screen(false);
    d.focusKey = 'bar:BTN';
    car(1); car(0);
    assert.deepStrictEqual(clicks, [{}], 'the kit pressed it at once');
    btn.emit('action', { hmi: true });
    await wait(200);
    assert.deepStrictEqual(clicks, [{}]);
});
test('with the controller gate nothing is held', () => {
    const { btn, clicks, car } = screen(true);
    car(1); car(0);
    btn.emit('action', { hmi: true });
    assert.deepStrictEqual(clicks, ['page', { hmi: true }]);
});

(async function () {
    let failed = 0;
    for (const t of tests) {
        try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
