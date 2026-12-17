// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's car fields (F230, T675): every broadcast field Health maps lands on its known value, a no value code is
 * never a number and a field the car never sent is null, never 0. BasicDataSet's gearbox oil hides a 0, 255 or 65535
 * (F277, T668), and every interface in the manifest is optional. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_fields.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const FD = require(path.join(APP, 'fields'));
const E = require(path.join(__dirname, '..', 'lib', 'engine'));
const { GearOil } = require(path.join(__dirname, '..', 'lib', 'gearoil'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
const NONE = [undefined, null, 'x', NaN, Infinity, -1, {}];

t('engine speed: 3200 raw is 800 rpm, a stopped engine 0, 65535 and odd values none', () => {
    assert.strictEqual(FD.rpm({ actualValueRPMEngineCrankshaft: 3200 }), 800);
    assert.strictEqual(FD.rpm({ actualValueRPMEngineCrankshaft: 1000 }), 0, 'below 400 rpm is stopped');
    assert.strictEqual(FD.rpm({ actualValueRPMEngineCrankshaft: 0 }), 0);
    assert.strictEqual(FD.rpm({ actualValueRPMEngineCrankshaft: 65535 }), null);
    NONE.forEach((x) => assert.strictEqual(FD.rpm({ actualValueRPMEngineCrankshaft: x }), null, String(x)));
    assert.strictEqual(FD.rpm(undefined), null);
    assert.strictEqual(FD.rpm({}), null, 'a field never sent is no value');
    assert.strictEqual(FD.rpm({ actualValueRPMEngineSpeed: 3200 }), null, 'only its own name');
});
t('speed: 6400 raw is 100 km/h, 65534 and 65535 none', () => {
    assert.strictEqual(FD.speed({ speedVehicleCentreOfGravity: 6400 }), 100);
    assert.strictEqual(FD.speed({ speedVehicleCentreOfGravity: 0 }), 0);
    assert.strictEqual(FD.speed({ speedVehicleCentreOfGravity: 65534 }), null);
    assert.strictEqual(FD.speed({ speedVehicleCentreOfGravity: 65535 }), null);
    NONE.forEach((x) => assert.strictEqual(FD.speed({ speedVehicleCentreOfGravity: x }), null, String(x)));
    assert.strictEqual(FD.speed({}), null);
});
t('12 V charge: 0 to 100 %, 101, 255 and odd values none', () => {
    assert.strictEqual(FD.soc({ conditionBatteryChargingCondition: 82 }), 82);
    assert.strictEqual(FD.soc({ conditionBatteryChargingCondition: 0 }), 0);
    assert.strictEqual(FD.soc({ conditionBatteryChargingCondition: 100 }), 100);
    [101, 255].concat(NONE).forEach((x) => assert.strictEqual(FD.soc({ conditionBatteryChargingCondition: x }), null, String(x)));
    assert.strictEqual(FD.soc({}), null);
});
t('outside: 100 raw is 10 °C, 0 is -40 °C, 255 none', () => {
    assert.strictEqual(FD.outside({ temperatureExterior: 100 }), 10);
    assert.strictEqual(FD.outside({ temperatureExterior: 0 }), -40);
    assert.strictEqual(FD.outside({ temperatureExterior: 255 }), null);
    NONE.forEach((x) => assert.strictEqual(FD.outside({ temperatureExterior: x }), null, String(x)));
    assert.strictEqual(FD.outside({}), null);
});
t('engine oil and coolant: 138 raw is 90 °C, 255 none (lib/engine.js)', () => {
    assert.strictEqual(E.engineTemp(138, 'oil'), 90);
    assert.strictEqual(E.engineTemp(138, 'coolant'), 90);
    assert.strictEqual(E.engineTemp(255, 'oil'), null);
    assert.strictEqual(E.engineTemp(undefined, 'coolant'), null);
    assert.strictEqual(E.engineTemp(null, 'oil'), null);
});
t('gearbox oil (BasicDataSet): 128 raw passes as 80 °C, 0, 255, 65535 and odd values hide (T668)', () => {
    assert.strictEqual(FD.gearboxRaw({ valueTemperatureTransmissionOil: 128 }), 128);
    [0, 255, 65535, 7, 209].concat(NONE).forEach((x) => assert.strictEqual(FD.gearboxRaw({ valueTemperatureTransmissionOil: x }), null, String(x)));
    assert.strictEqual(FD.gearboxRaw({}), null);
    // through lib/gearoil.js as main.js feeds it: a car that only ever sends 0 never shows a number
    const g = new GearOil();
    [0, 0, 0].forEach((raw, i) => { const r = FD.gearboxRaw({ valueTemperatureTransmissionOil: raw }); if (r !== null) g.broadcast(r, 60 + i * 20, 1000 + i); });
    assert.strictEqual(g.value(2000), undefined);
    const h = new GearOil();
    [120, 128].forEach((raw, i) => h.broadcast(FD.gearboxRaw({ valueTemperatureTransmissionOil: raw }), 70, 1000 + i));
    assert.strictEqual(h.sure(1500), 80);
});
t('gear: numbers and names to 1..10, -1 reverse, 0 neutral or park, the rest unknown', () => {
    assert.strictEqual(FD.gear(3), 1);
    assert.strictEqual(FD.gear(12), 10);
    assert.strictEqual(FD.gear(1), -1);
    assert.strictEqual(FD.gear(2), 0);
    assert.strictEqual(FD.gear('G6'), 6);
    assert.strictEqual(FD.gear('R'), -1);
    assert.strictEqual(FD.gear('N_OR_P'), 0);
    [0, 13, 255, 'G11', 'toString', 'constructor', null, undefined, NaN].forEach((x) => assert.strictEqual(FD.gear(x), undefined, String(x)));
});
t('main.js reads these fields only through fields.js', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    ['actualValueRPMEngineCrankshaft', 'speedVehicleCentreOfGravity', 'conditionBatteryChargingCondition', 'temperatureExterior',
        'valueTemperatureTransmissionOil'].forEach((f) => assert.ok(src.indexOf(f) < 0, f + ' read in main.js'));
});
t('every interface in the manifest is optional, none mandatory (F277, T668)', () => {
    const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    Object.keys(app.signals).forEach((i) => assert.ok(String(app.signals[i]._optional || '').length > 5, i + ' not optional'));
    ['mandatory', 'required', 'requiredSignals'].forEach((k) => assert.ok(!(k in app), 'a ' + k + ' list'));
    assert.ok(!app.requires || Object.keys(app.requires).every((k) => !/^de\.bmw|^com\.harman/.test(k)), 'an interface in requires');
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exit(1);
