// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A repeated fault in the app's log (kit/runtime/repeats.js) and the tyre values in the car's own units (lib/bus.js):
//   node tests/repeats.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { Repeats, FIRST, QUIET_MS } = require(path.join(ROOT, 'kit', 'runtime', 'repeats'));
const Bus = require(path.join(ROOT, 'lib', 'bus'));
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack)); } };

test('a fault every second for two hours: the first lines, then a few counts, none lost', () => {
    const r = new Repeats(), got = [];
    for (let s = 0; s < 7200; s++) r.add(s * 1000, 'WARN', 'read 0x12 failed after ' + s + ' ms').forEach((x) => got.push(x));
    r.flush(7200000).forEach((x) => got.push(x));
    assert.strictEqual(got[0][1], 'read 0x12 failed after 0 ms', 'the first one, as it was');
    assert(got.length <= FIRST + 7, got.length + ' lines');
    const counted = got.slice(FIRST).reduce((n, x) => n + Number(/repeated (\d+) more/.exec(x[1])[1]), 0);
    assert.strictEqual(counted + FIRST, 7200);
    assert(got.every((x) => x[0] === 'WARN'));
});
test('other lines go through, info lines with other numbers are other lines, a crash is always written', () => {
    const r = new Repeats();
    for (let i = 0; i < 50; i++) assert.strictEqual(r.add(i, 'INFO', 'drive ' + i + ' saved').length, 1);
    for (let i = 0; i < 20; i++) r.add(i, 'ERROR', 'x');
    const out = r.add(30, 'FATAL', 'uncaught: y');
    assert.deepStrictEqual(out[out.length - 1], ['FATAL', 'uncaught: y']); assert(/repeated 15 more/.test(out[0][1]), 'what was counted comes before it');
    for (let i = 0; i < 20; i++) assert.strictEqual(r.add(i, 'FATAL', 'z').length, 1);
});
test('after a quiet time it is a new fault', () => {
    const r = new Repeats();
    for (let i = 0; i < FIRST + 3; i++) r.add(i, 'WARN', 'a');
    const out = r.add(QUIET_MS + 1000, 'WARN', 'a');
    assert.strictEqual(out.length, 2); assert(/repeated 3 more/.test(out[0][1])); assert.strictEqual(out[1][1], 'a');
});

test('tyres: pressure by its size, temperature by the car\'s own temperature unit, also where the two do not match', () => {
    const near = (a, b) => assert(Math.abs(a - b) < 0.05, a + ' want ' + b);
    Bus.setUnits(null); near(Bus.tyreBar(24), 2.4); near(Bus.tyreBar(350), 35 / 14.5038); near(Bus.tyreBar(2400), 2.4);
    assert.strictEqual(Bus.tyreBar(65532), null); assert.strictEqual(Bus.tyreTemp(65535), null);
    // psi with °C (the United Kingdom), and bar with °F
    Bus.setUnits({ unitOfMeasurementAirPressure: 3, unitOfMeasurementTemperature: 1 }); near(Bus.tyreTemp(70), 30);
    Bus.setUnits({ unitOfMeasurementAirPressure: 1, unitOfMeasurementTemperature: 2 }); near(Bus.tyreTemp(126), 30);
    Bus.setUnits({ unitOfMeasurementAirPressure: 'PSI', unitOfMeasurementTemperature: 'F' }); near(Bus.tyreTemp(126), 30);
    // no unit sent: psi goes with °C and with °F, so a car in psi gets no temperature, never a guessed °F (F223);
    // bar and kPa go with °C
    Bus.setUnits(null); Bus.tyreBar(350); assert.strictEqual(Bus.tyreTemp(126), null); assert.strictEqual(Bus.tyreTemp(70), null);
    Bus.tyreBar(24); Bus.tyreBar(24); Bus.tyreBar(24); near(Bus.tyreTemp(70), 30);
    Bus.setUnits(null); Bus.tyreBar(2400); near(Bus.tyreTemp(70), 30);
    // the units alone, for an app that starts no 'boost'
    let seen = null;
    Bus.setUnits(null);
    Bus.units({ signals: { watch: (i, v, h) => { seen = i; h.statusNewCurrentUnitsStatusExt({ unitOfMeasurementAirPressure: 3, unitOfMeasurementTemperature: 2 }); } } });
    assert.strictEqual(seen, 'de.bmw.infotainment.vehicle.Vehicle');
    near(Bus.tyreTemp(126), 30);
    Bus.unit.askedAt = 0; Bus.setUnits(null);
});

test('tyres: one nearly flat tyre does not switch the unit, three tyres do; a bigger unit is believed at once (I366)', () => {
    const near = (a, b) => assert(Math.abs(a - b) < 0.01, a + ' want ' + b);
    Bus.setUnits(null);
    near(Bus.tyreBar(350), 35 / 14.5038);
    near(Bus.tyreBar(50), 5 / 14.5038);          // 5 psi, a flat, not 5 bar
    near(Bus.tyreBar(340), 34 / 14.5038);        // a tyre in psi again: the count starts over
    near(Bus.tyreBar(24), 2.4 / 14.5038); near(Bus.tyreBar(24), 2.4 / 14.5038);
    near(Bus.tyreBar(24), 2.4);                  // the third tyre in a row in bar's size: bar now
    near(Bus.tyreBar(25), 2.5);
    near(Bus.tyreBar(350), 35 / 14.5038);        // psi's size is bigger: believed at once
    // kPa: a flat at 50 kPa is not 50 psi
    Bus.setUnits(null); near(Bus.tyreBar(2400), 2.4); near(Bus.tyreBar(500), 0.5);
    // the car's own word is the unit believed first; a nearly flat tyre is read in it
    Bus.setUnits({ unitOfMeasurementAirPressure: 3 }); near(Bus.tyreBar(50), 5 / 14.5038);
    Bus.setUnits({ unitOfMeasurementAirPressure: 1 }); near(Bus.tyreBar(3), 0.3);
    Bus.setUnits({ unitOfMeasurementAirPressure: 1 }); near(Bus.tyreBar(2400), 2.4);   // a word that does not fit the sizes
    Bus.setUnits(null);
});

test('tyres: asked for the car\'s units, the first guess is not kept for up to 8 s', () => {
    const near = (a, b) => assert(Math.abs(a - b) < 0.01, a + ' want ' + b);
    const real = Date.now; let now = 1e6;
    Date.now = () => now;
    try {
        Bus.setUnits(null);
        Bus.start({ signals: { watch: () => Promise.resolve({}) } }, null, ['boost']);
        near(Bus.tyreBar(50), 5);                 // still waiting: read by its size, not kept
        assert.strictEqual(Bus.unit.fam, null);
        Bus.setUnits({ unitOfMeasurementAirPressure: 3 });
        near(Bus.tyreBar(50), 5 / 14.5038);       // the car named psi
        Bus.setUnits(null);
        now += 8001;
        near(Bus.tyreBar(350), 35 / 14.5038);     // no word in 8 s: the size is kept
        assert.strictEqual(Bus.unit.fam, 'PSI');
    } finally { Date.now = real; Bus.unit.askedAt = 0; Bus.setUnits(null); }
});
process.exit(failed ? 1 : 0);
