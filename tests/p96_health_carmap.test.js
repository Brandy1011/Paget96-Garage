// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's Faults page, the car from above (I413, T473): grey places before a scan, a dot per unit that answered in
 * its state's colour, labels only on units with faults (active first, at most nine), units without a place named
 * apart, and labels spread so none overlap; the temperatures' colours on the Tyres page's car (I433, T499). Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_carmap.test.js
 */
const assert = require('assert');
const path = require('path');
const M = require(path.join(__dirname, '..', 'apps', 'p96_health', 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
const unit = (addr, dtcs) => ({ addr: addr, dtcs: dtcs || [] });
const fault = (status) => ({ code: 'X', mem: 'fault', status: status });

t('before a scan every place is grey and nothing is labelled', () => {
    const cm = M.carMarks(null);
    assert.strictEqual(cm.marks.length, Object.keys(M.CAR_SPOTS).length);
    assert.ok(cm.marks.every((m) => m.color === 'dim' && !m.label));
});
t('a unit with nothing or only notes is green, a stored fault amber, an active one red', () => {
    const cm = M.carMarks([unit(0x12, [fault(8)]), unit(0x29, [fault(9)]), unit(0x18, [{ code: 'Y', mem: 'info', status: 8 }]), unit(0x30)]);
    const by = {};
    cm.marks.forEach((m) => { by[m.addr] = m; });
    assert.strictEqual(by[0x12].color, 'warm');
    assert.strictEqual(by[0x29].color, 'bad');
    assert.strictEqual(by[0x18].color, 'ok');
    assert.strictEqual(by[0x30].color, 'ok');
    assert.ok(by[0x12].label && by[0x29].label && !by[0x18].label && !by[0x30].label);
    assert.strictEqual(cm.marks.length, 4, 'only units that answered');
});
t('a permanent emission fault counts as a fault', () => {
    const cm = M.carMarks([unit(0x12, [{ code: 'P', mem: 'perm', status: 8 }])]);
    assert.strictEqual(cm.marks[0].color, 'warm');
    assert.strictEqual(cm.marks[0].faults, 1);
});
t('at most nine labels, the active ones first, the rest counted', () => {
    const addrs = Object.keys(M.CAR_SPOTS).map(Number);
    const units = addrs.map((a, i) => unit(a, [fault(i >= addrs.length - 2 ? 9 : 8)]));
    const cm = M.carMarks(units);
    const lab = cm.marks.filter((m) => m.label);
    assert.strictEqual(lab.length, M.CAR_LABELS);
    assert.strictEqual(cm.more, addrs.length - M.CAR_LABELS);
    addrs.slice(-2).forEach((a) => assert.ok(cm.marks.filter((m) => m.addr === a)[0].label, 'active 0x' + a.toString(16) + ' labelled'));
});
t('a unit with faults and no place is named apart', () => {
    const cm = M.carMarks([unit(0x5A, [fault(8)]), unit(0x5B)]);
    assert.strictEqual(cm.marks.length, 0);
    assert.deepStrictEqual(cm.elsewhere.map((e) => e.addr), [0x5A]);
});
t('labels spread at least the gap apart, inside the room, in order', () => {
    const ys = [100, 101, 102, 300, 99];
    const out = M.spreadLabels(ys, 30, 50, 400);
    const sorted = out.slice().sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 30 - 1e-9, 'gap ' + sorted.join(','));
    assert.ok(out.every((y) => y >= 50 && y <= 400), out.join(','));
    assert.ok(out[4] < out[0] && out[0] < out[1] && out[1] < out[2], 'order kept ' + out.join(','));
    const low = M.spreadLabels([395, 396, 397], 30, 50, 400);
    assert.ok(Math.max.apply(null, low) <= 400, low.join(','));
});

t('a temperature takes its state: cold, normal, high, too hot, none (T499)', () => {
    assert.strictEqual(M.tempState('oil', 30), 'info');
    assert.strictEqual(M.tempState('oil', 100), 'ok');
    assert.strictEqual(M.tempState('oil', 130), 'warm');
    assert.strictEqual(M.tempState('oil', 145), 'bad');
    assert.strictEqual(M.tempState('gearbox', 39.9), 'info');
    assert.strictEqual(M.tempState('tyre', 20), 'ok');
    assert.strictEqual(M.tempState('coolant', null), 'dim');
    assert.strictEqual(M.tempState('coolant', NaN), 'dim');
    assert.strictEqual(M.tempState('nosuch', 50), 'dim');
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exit(1);
