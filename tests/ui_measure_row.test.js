// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A Settings row with a measure (Health's Tyre warning at) follows the Pressure choice, not only Units: with Units
// Metric and Pressure kPa the row is in kPa; Pressure Match keeps the Units choice.
//   node tests/ui_measure_row.test.js
const assert = require('assert');
const UI = require('../lib/ui');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

const row = { key: 'tyreWarn', type: 'number', unit: 'bar', measure: 'press', min: 1, max: 4, step: 0.1, default: 2.2 };

test('Pressure kPa with Units Metric: the row is in kPa and stores bar', () => {
    const m = UI.measureRow(row, { units: 'metric', pressUnit: 'kpa' });
    assert.ok(m, 'a row in kPa');
    assert.strictEqual(m.row.unit, 'kPa');
    assert.strictEqual(Math.round(m.show(2.2)), 220);
    assert.strictEqual(m.store(220), 2.2);
});
test('Pressure psi with Units Metric: the row is in psi', () => {
    assert.strictEqual(UI.measureRow(row, { units: 'metric', pressUnit: 'psi' }).row.unit, 'psi');
});
test('Pressure Match follows Units: Metric stays bar, Imperial is psi', () => {
    assert.strictEqual(UI.measureRow(row, { units: 'metric', pressUnit: 'match' }), null);
    assert.strictEqual(UI.measureRow(row, { units: 'imperial' }).row.unit, 'psi');
});
test('Pressure bar with Units Imperial: the row stays bar', () => {
    assert.strictEqual(UI.measureRow(row, { units: 'imperial', pressUnit: 'bar' }), null);
});
test('a row without a measure is as it is', () => {
    assert.strictEqual(UI.measureRow({ key: 'x', type: 'number' }, { units: 'imperial', pressUnit: 'kpa' }), null);
});
