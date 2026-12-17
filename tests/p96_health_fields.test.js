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
// a 62 DC xx reply with 24 bytes: pressure mbar at 5, °F at 7, target mbar at 8 (T380, I313)
const rdc = (did, mbar, f, tgt) => {
    const d = new Array(24).fill(0);
    d[4] = 0x11; d[5] = mbar >> 8; d[6] = mbar & 0xFF; d[7] = f; d[8] = tgt >> 8; d[9] = tgt & 0xFF;
    return [0x62, did >> 8, did & 0xFF].concat(d);
};
t('tyres by a read: 2300 mbar is 2.3 bar, 68 °F is 20 °C, 2500 mbar target is 2.5 bar (T380)', () => {
    assert.deepStrictEqual(FD.rdcWheel(rdc(0xDC98, 2300, 68, 2500), 0xDC98), { bar: 2.3, target: 2.5, temp: 20 });
    assert.deepStrictEqual(FD.rdcWheel(rdc(0xDC98, 2300, 255, 0), 0xDC98), { bar: 2.3, target: null, temp: null }, 'only that value');
    [0, 6301, 65535].forEach((p) => assert.strictEqual(FD.rdcWheel(rdc(0xDC98, p, 68, 2500), 0xDC98), null, 'pressure ' + p));
    assert.strictEqual(FD.rdcWheel(rdc(0xDC99, 2300, 68, 2500), 0xDC98), null, 'another wheel\'s reply');
    assert.strictEqual(FD.rdcWheel(rdc(0xDC98, 2300, 68, 2500).slice(0, 26), 0xDC98), null, 'short');
    assert.strictEqual(FD.rdcWheel([0x7F, 0x22, 0x31], 0xDC98), null, 'refused');
    assert.strictEqual(FD.rdcWheel(undefined, 0xDC98), null);
});
t('tyres by a read: the four wheels by their own identifier, none unless all four have a pressure', () => {
    const got = {};
    got[0xDC98] = rdc(0xDC98, 2300, 68, 2500); got[0xDC99] = rdc(0xDC99, 2350, 68, 2500);
    got[0xDC9A] = rdc(0xDC9A, 2700, 77, 2900); got[0xDC9B] = rdc(0xDC9B, 2750, 77, 2900);
    const t4 = FD.rdcTyres(got);
    assert.deepStrictEqual(t4.pressures, { FL: 2.3, FR: 2.35, RL: 2.7, RR: 2.75 });
    assert.deepStrictEqual(t4.targets, { FL: 2.5, FR: 2.5, RL: 2.9, RR: 2.9 });
    assert.strictEqual(t4.temps.RR, 25);
    delete got[0xDC9B];
    assert.strictEqual(FD.rdcTyres(got), null);
    assert.strictEqual(FD.rdcTyres(undefined), null);
    assert.strictEqual(FD.RDC, 0x29);
});
t('the tyre read is a 22 read only, while shown, after 150 s without the car\'s own pressures', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const fn = src.slice(src.indexOf('async function readRdc'), src.indexOf('async function readEngine'));
    assert.ok(/reader\.read\(FD\.RDC, dids\)/.test(fn) && !/physical|write|0x2E|0x31/.test(fn), 'only reader.read');
    assert.ok(/RDC_STALE_MS = 150000, RDC_EVERY_MS = 120000/.test(src));
    assert.ok(/caps\(\)\.rdc === false/.test(fn), 'not asked again after a confirmed refusal');
    const M = require(path.join(APP, 'model'));
    assert.ok(M.pagesFor({ rdc: true }).indexOf(4) >= 0, 'the Tyres page for a car read by DSC');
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
