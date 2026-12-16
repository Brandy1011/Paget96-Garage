// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car's own fields with no struct (kit/runtime/car.js, F437): null, nothing, a number or a string where a struct
 * should be is read as no value and throws nothing; a real struct still gives its value. And ctx.initialized
 * (kit/runtime/mgu.js, T619) is resolved true after app.initialized(), false when that call fails.
 *
 *   node tests/kit_car_null.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
const Car = require(path.join(__dirname, '..', 'kit', 'runtime', 'car'));

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};

const handlers = {};
signals.watch = (iface, ver, fields) => { handlers[iface] = Object.assign(handlers[iface] || {}, fields); return new Promise(() => {}); };
const log = { info() {}, warn() {}, error() {} };
const groups = ['rpm', 'temps', 'speed', 'accel', 'gear', 'torque'];
const car = new Car({ log, spec: { config: {} }, signals, settings: { get() {} } }, groups);

const fields = [
    ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2'],
    ['de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature'],
    ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    ['de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter'],
    ['de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter'],
    ['de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive'],
    ['de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2'],
];
fields.forEach(([iface, f]) => test(f + ' with no struct throws nothing and sets nothing', () => {
    const fn = handlers[iface] && handlers[iface][f];
    assert.ok(fn, 'watched');
    const before = JSON.stringify(car.live);
    [null, undefined, 0, 'x', NaN].forEach((v) => fn(v));
    assert.strictEqual(JSON.stringify(car.live), before);
}));
test('a real speed struct still gives the speed', () => {
    handlers['de.bmw.infotainment.vehicle.Vehicle2'].statusCarSpeed2({ speedVehicleCentreOfGravity: 100 });
    assert.ok(typeof car.live.speed === 'number' && car.live.speed > 0, 'speed ' + car.live.speed);
});
test('ctx.initialized is on the ctx and resolved around app.initialized()', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/const ctx = \{[\s\S]{0,1000}\binitialized,/.test(src), 'ctx.initialized');
    assert.ok(/try \{ await app\.initialized\(\); \} catch \(e\) \{ initDone\(false\); throw e; \}\s*initDone\(true\);/.test(src), 'resolved');
});

console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
