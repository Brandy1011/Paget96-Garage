// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car groups 'program' and 'paddle' (kit/runtime/car.js, kit/runtime/shiftmode.js, T766): is the driver shifting
 * by hand. M counts after 2 s held, a paddle tap holds 8 s, a long pull on plus ends it, P, R or N end it, nothing
 * said is undefined, the demo says nothing.
 *
 *   node tests/kit_shift_mode.test.js
 */
const assert = require('assert');
const path = require('path');
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
const Car = require(path.join(__dirname, '..', 'kit', 'runtime', 'car'));
const ShiftMode = require(path.join(__dirname, '..', 'kit', 'runtime', 'shiftmode'));

// the pure rules
assert.strictEqual(ShiftMode.programOf({ displayProgramGearbox: 'M_MINUS_PROGRAMM' }), 'M');
assert.strictEqual(ShiftMode.programOf({ displayProgramGearbox: 1 }), 'S');
assert.strictEqual(ShiftMode.programOf(0), 'D');
assert.strictEqual(ShiftMode.programOf({ displayProgramGearbox: 7 }), undefined, '7 is no value');
assert.strictEqual(ShiftMode.programOf(null), undefined);
assert.strictEqual(ShiftMode.paddleOf({ operationPaddleSwitch: 5 }), 'tap');
assert.strictEqual(ShiftMode.paddleOf(7), 'tap');
assert.strictEqual(ShiftMode.paddleOf('8'), 'plus');
[1, 2, 3, 15, null, 'x'].forEach((v) => assert.strictEqual(ShiftMode.paddleOf(v), undefined, String(v)));

const s = new ShiftMode();
assert.deepStrictEqual(s.state('D', 0), { program: undefined, hand: undefined }, 'nothing said: not known');
s.feedProgram({ displayProgramGearbox: 0 }, 0);
assert.strictEqual(s.state('D', 10).hand, false);
s.feedProgram({ displayProgramGearbox: 2 }, 1000);
assert.strictEqual(s.state('D', 2900).hand, false, 'M under 2 s does not count');
s.feedProgram({ displayProgramGearbox: 2 }, 2500);
assert.strictEqual(s.state('D', 3000).hand, true, 'M held 2 s, a repeat does not restart it');
s.feedProgram({ displayProgramGearbox: 1 }, 3100);
s.feedProgram({ displayProgramGearbox: 2 }, 3200);
assert.strictEqual(s.state('D', 4500).hand, false, 'S between starts the 2 s again');
assert.strictEqual(s.state('D', 5200).hand, true);
assert.strictEqual(s.state('N', 5300).hand, false, 'N ends it');

const p = new ShiftMode();
p.feedPaddle({ operationPaddleSwitch: 1 }, 0);
assert.strictEqual(p.state('D', 0).hand, undefined, 'a tap not yet debounced says nothing');
p.feedPaddle({ operationPaddleSwitch: 6 }, 1000);
assert.strictEqual(p.state('D', 8900).hand, true, 'a tap holds 8 s');
assert.strictEqual(p.state('D', 9000).hand, false, 'and ends by itself');
p.feedPaddle({ operationPaddleSwitch: 5 }, 10000);
p.feedPaddle({ operationPaddleSwitch: 8 }, 11000);
assert.strictEqual(p.state('D', 11001).hand, false, 'a long pull on plus ends it');
p.feedPaddle({ operationPaddleSwitch: 5 }, 12000);
assert.strictEqual(p.state('R', 12001).hand, false, 'R ends it');
assert.strictEqual(p.state('D', 12002).hand, false, 'and the tap is gone');
console.log('ok   shift mode: M after 2 s held, a paddle tap 8 s, plus or P / R / N end it, nothing said is undefined');

// wired in the car
const handlers = {};
signals.watch = (iface, ver, fields) => { handlers[iface] = Object.assign(handlers[iface] || {}, fields); return new Promise(() => {}); };
const said = [];
const log = { info: (m) => said.push(String(m)), warn() {}, error() {} };
const car = new Car({ log, spec: { config: {} }, signals, settings: { get() { return 'off'; } } }, ['gear', 'program', 'paddle', 'torque']);
assert.deepStrictEqual(Car.SIGNALS.program, ['de.bmw.infotainment.misc.MDrive', 'dataDisplayGearbox']);
assert.deepStrictEqual(Car.SIGNALS.paddle, ['de.bmw.infotainment.drivingexcitement.FES', 'operationPaddleSwitch']);
const fes = handlers['de.bmw.infotainment.drivingexcitement.FES'];
assert.ok(fes.operationPaddleSwitch && fes.statusActualValueTorque2, 'paddle and torque share the FES watch');
assert.strictEqual(car.data().handShift, undefined);
assert.strictEqual(car.data().program, undefined);
handlers['de.bmw.infotainment.misc.MDrive'].dataDisplayGearbox({ displayProgramGearbox: 1 });
handlers['de.bmw.infotainment.misc.MDrive'].dataDisplayGearbox({ displayProgramGearbox: 1 });
assert.strictEqual(car.data().program, 'S');
assert.strictEqual(car.data().handShift, false);
fes.operationPaddleSwitch({ operationPaddleSwitch: 5 });
assert.strictEqual(car.data().handShift, true, 'a paddle tap in S');
assert.strictEqual(said.filter((m) => m.indexOf('gearbox program: ') === 0).length, 1, 'each raw value logged once');
const plain = new Car({ log, spec: { config: {} }, signals, settings: { get() { return 'off'; } } }, ['rpm']);
assert.ok(!('handShift' in plain.data()), 'an app without the groups gets no field');
console.log('ok   car groups program and paddle: data().program and data().handShift, read only, logged once per raw value');
process.exit(0);
