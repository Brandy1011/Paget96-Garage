// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car group 'pedal' (kit/runtime/car.js, T629): the accelerator angle in % (0.025 a step), held to 0 to 100, a
 * reading outside -2 to 102 % or with no struct is no value; the demo gives it too.
 *
 *   node tests/kit_car_pedal.test.js
 */
const assert = require('assert');
const path = require('path');
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
const Car = require(path.join(__dirname, '..', 'kit', 'runtime', 'car'));
const Sim = require(path.join(__dirname, '..', 'kit', 'runtime', 'sim'));

const handlers = {};
signals.watch = (iface, ver, fields) => { handlers[iface] = Object.assign(handlers[iface] || {}, fields); return new Promise(() => {}); };
const log = { info() {}, warn() {}, error() {} };
const car = new Car({ log, spec: { config: {} }, signals, settings: { get() {} } }, ['pedal']);
const feed = handlers['de.bmw.powertrain.AcceleratorPedal'] && handlers['de.bmw.powertrain.AcceleratorPedal'].AngleAcceleratorPedal;
assert.ok(feed, 'the pedal is watched');
assert.deepStrictEqual(Car.SIGNALS.pedal, ['de.bmw.powertrain.AcceleratorPedal', 'AngleAcceleratorPedal']);

feed({ actualValueAngleAcceleratorPedal: 2000 });
assert.strictEqual(car.live.pedal, 50);
feed({ actualValueAngleAcceleratorPedal: 4060 });
assert.strictEqual(car.live.pedal, 100, '101.5 % is held to 100');
feed({ actualValueAngleAcceleratorPedal: 60000 });
assert.strictEqual(car.live.pedal, 100, 'out of range: no value, the last stays');
feed(null);
assert.strictEqual(car.live.pedal, 100, 'no struct: no value');
feed({ actualValueAngleAcceleratorPedal: 0 });
assert.strictEqual(car.live.pedal, 0);

const SimClass = Sim.Sim || Sim;
const s = new SimClass().sample(Date.now());
assert.ok(typeof s.pedal === 'number' && s.pedal >= 0 && s.pedal <= 100, 'the demo gives the pedal: ' + s.pedal);
console.log('ok   pedal group: 0.025 % a step, held to 0 to 100, no value out of range, in the demo');

// T628: the cluster's other gear fields are logged once per new set, so a drive log shows which one says S or M
const said = [];
const car2 = new Car({ log: { info: (m) => said.push(String(m)), warn() {}, error() {} }, spec: { config: {} }, signals, settings: { get() {} } }, ['clusterGear']);
const cg = handlers['de.bmw.powertrain.Powertrain'].dataDisplayGearboxSecure;
cg({ dummy1: 3, dummy2: 0, dummy3: 1, dummy4: 4 });
cg({ dummy1: 4, dummy2: 0, dummy3: 1, dummy4: 4 });
cg({ dummy1: 4, dummy2: 2, dummy3: 1, dummy4: 4 });
const lines = said.filter((m) => m.indexOf('cluster gear fields') === 0);
assert.strictEqual(lines.length, 2, lines.join('\n'));
assert.ok(lines[1].indexOf('"dummy2":2') > 0);
assert.strictEqual(car2.cluster.gear, 4);
console.log('ok   the cluster gear fields other than gear and lever are logged once per new set (T628)');
process.exit(0);
