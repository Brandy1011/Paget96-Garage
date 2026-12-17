// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// HUD's car fields (F230, F280, T274, T378): each mapped field against a known value, the no value codes never a number,
// and the gearbox value gone a minute after its broadcast stops (F275), not kept for ever.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const { outside, gearboxRaw, location } = require(path.join(APP, 'carmap'));
const { GearOil, CAST_MS } = require(path.join(__dirname, '..', 'lib', 'gearoil'));

// outside air: 0.5 °C a step from -40
assert.strictEqual(outside({ temperatureExterior: 120 }), 20);
assert.strictEqual(outside({ temperatureExterior: 0 }), -40);
assert.strictEqual(outside({ temperatureExterior: 95 }), 7.5);
[255, -1, NaN, '120', undefined, null].forEach((x) => assert.strictEqual(outside({ temperatureExterior: x }), null, String(x)));
assert.strictEqual(outside(null), null);
assert.strictEqual(outside({ valueTemperatureTransmissionOil: 120 }), null, 'the gearbox is not the outside air');
console.log('ok   outside air');

// gearbox oil: the raw byte (°C + 48) handed on, 255 and 0 are no value
assert.strictEqual(gearboxRaw({ valueTemperatureTransmissionOil: 128 }), 128);
assert.strictEqual(gearboxRaw({ valueTemperatureTransmissionOil: 1 }), 1);
[255, 0, 256, -1, NaN, '128', undefined, null].forEach((x) => assert.strictEqual(gearboxRaw({ valueTemperatureTransmissionOil: x }), null, String(x)));
assert.strictEqual(gearboxRaw(null), null);
assert.strictEqual(gearboxRaw({ temperatureExterior: 128 }), null, 'the outside air is not the gearbox');
console.log('ok   gearbox oil raw');

// the gearbox through lib/gearoil.js: 128 raw is 80 °C once it moved; no value raws never become a number
const g = new GearOil(), t0 = 1000000;
g.broadcast(gearboxRaw({ valueTemperatureTransmissionOil: 120 }), 30, t0);
g.broadcast(gearboxRaw({ valueTemperatureTransmissionOil: 128 }), 40, t0 + 1000);
assert.strictEqual(g.sure(t0 + 1000), 80);
g.broadcast(gearboxRaw({ valueTemperatureTransmissionOil: 255 }), 40, t0 + 2000);
g.broadcast(gearboxRaw({ valueTemperatureTransmissionOil: 0 }), 40, t0 + 2000);
assert.strictEqual(g.sure(t0 + 2000), 80, 'a no value raw changes nothing');
assert.strictEqual(g.sure(t0 + 1000 + CAST_MS + 1), undefined, 'a broadcast that stopped is no value after a minute');
const quiet = new GearOil();
[255, 0].forEach((x) => quiet.broadcast(gearboxRaw({ valueTemperatureTransmissionOil: x }), 40, t0));
assert.strictEqual(quiet.value(t0), undefined, 'a car that only sends no value shows nothing');
console.log('ok   gearbox oil value and its expiry');

// position: the car's own numbers, or nothing
assert.deepStrictEqual(location({ latitude: 44.8, longitude: 20.46, heading: 90 }), { lat: 44.8, lon: 20.46, heading: 90 });
assert.deepStrictEqual(location({ latitude: 0, longitude: 0, coordinatesValid: true }), { lat: 0, lon: 0, heading: null });
assert.strictEqual(location({ latitude: 44.8, longitude: 20.46, coordinatesValid: false }), null);
[[91, 0], [0, 181], [NaN, 0], ['44', 20], [undefined, 20]].forEach((p) =>
    assert.strictEqual(location({ latitude: p[0], longitude: p[1] }), null, String(p)));
assert.strictEqual(location(null), null);
assert.strictEqual(location({ latitude: 20.46, longitude: 44.8, heading: 'x' }).heading, null);
assert.deepStrictEqual(location({ latitude: 44.8, longitude: 20.46 }), { lat: 44.8, lon: 20.46, heading: null }, 'latitude stays latitude');
console.log('ok   position');

// main.js takes all three from here, none inline, and asks the gearbox at each use
const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
['CarMap.outside(v)', 'CarMap.gearboxRaw(v)', 'CarMap.location(v)', 'get gearbox() { return gearOil.sure(Date.now()); }'].forEach((s) => assert(src.indexOf(s) >= 0, s));
assert(!/raw \* 0\.5 - 40|outer\.gearbox = /.test(src), 'no inline scale or kept gearbox value left in main.js');
// T669: every interface in the manifest is optional, so one missing getter on one firmware never refuses the install
const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
Object.keys(app.signals).forEach((k) => assert(app.signals[k]._optional, k + ' is optional'));
console.log('ok   main.js maps through carmap.js, every signal optional');
