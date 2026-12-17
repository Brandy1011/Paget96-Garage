// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Lights' car fields (apps/p96_lights/carmap.js): every field the app maps tested against a known value, a no value
 * code never a value, a field never sent nothing (F230); an identifier a unit says it does not have is not asked
 * again for 30 min (F277). Plain node, Node 8 compatible:
 *
 *   node tests/p96_lights_carmap.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const CM = require(path.join(__dirname, '..', 'apps', 'p96_lights', 'carmap'));
const DR = require(path.join(__dirname, '..', 'apps', 'p96_lights', 'door'));
const ST = require(path.join(__dirname, '..', 'apps', 'p96_lights', 'still'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('no value codes and nothing sent are no value', () => {
    [undefined, null, '', 'SIGNAL_UNBEFUELLT', 'SIGNAL_UNGUELTIG', 'SIGNAL_FEHLER'].forEach((x) => assert.ok(CM.noValue(x), String(x)));
    [0, 1, 'SPORT', 'KOMFORT'].forEach((x) => assert.ok(!CM.noValue(x), String(x)));
});

test('the high beam flasher: 1, EIN or true is pulled; anything else is not', () => {
    const f = (x) => CM.flasherOn({ statusMainBeam_headlightFlasher: x });
    assert.strictEqual(f(1), true);
    assert.strictEqual(f('EIN'), true);
    assert.strictEqual(f(true), true);
    assert.strictEqual(f({ name: 'EIN', value: 1 }), true);
    assert.strictEqual(f({ value: 1 }), true);
    [0, 'AUS', 2, 3, 'SIGNAL_UNBEFUELLT', null, undefined, { name: 'AUS', value: 0 }].forEach((x) => assert.strictEqual(f(x), false, JSON.stringify(x)));
    assert.strictEqual(CM.flasherOn(null), false);
    assert.strictEqual(CM.flasherOn({}), false);
});

test('doors: 1 or a name ending _OFFEN is open; 0, closed names, no value codes and missing fields are not', () => {
    const keys = Object.keys(DR.DOORS);
    const v = {};
    keys.forEach((k) => { v[k] = 0; });
    assert.deepStrictEqual(CM.openDoors(v, keys), []);
    v[keys[0]] = 1;
    v[keys[1]] = 'TUER_OFFEN';
    v[keys[2]] = 'SIGNAL_UNBEFUELLT';
    if (keys[3]) v[keys[3]] = 'TUER_GESCHLOSSEN';
    assert.deepStrictEqual(CM.openDoors(v, keys), [keys[0], keys[1]]);
    assert.deepStrictEqual(CM.openDoors(null, keys), []);
    assert.deepStrictEqual(CM.openDoors(undefined, keys), []);
    assert.deepStrictEqual(CM.openDoors('SIGNAL_UNBEFUELLT', keys), []);
    assert.deepStrictEqual(CM.openDoors({}, keys), [], 'a field never sent is a closed door, never open');
});

test('FES drive mode: the value as sent, from the object or plain; a no value code or nothing is null', () => {
    assert.strictEqual(CM.fesRaw({ actualValueModeDrivingExperience: 'SPORT' }), 'SPORT');
    assert.strictEqual(CM.fesRaw({ actualValueModeDrivingExperience: 4 }), 4);
    assert.strictEqual(CM.fesRaw({ actualValueModeDrivingExperience: 0 }), 0, 'a 0 the car sent is a value');
    assert.strictEqual(CM.fesRaw(1), 1);
    assert.strictEqual(CM.fesRaw({ actualValueModeDrivingExperience: 'SIGNAL_UNBEFUELLT' }), null);
    assert.strictEqual(CM.fesRaw({ actualValueModeDrivingExperience: 'SIGNAL_UNGUELTIG' }), null);
    assert.strictEqual(CM.fesRaw({}), null, 'never sent: null, not 0');
    assert.strictEqual(CM.fesRaw(null), null);
    assert.strictEqual(CM.fesRaw(''), null);
});

test('the car\'s ambient colour: a hue as sent, else the place 1 to 12 in the car menu, else nothing', () => {
    assert.strictEqual(CM.ambientText(120, {}), 'hue 120');
    assert.strictEqual(CM.ambientText(0, {}), 'hue 0');
    const menu = (s) => ({ statusMenuAmbientePanoramicRoofInteriorLighting: s });
    assert.strictEqual(CM.ambientText(null, menu('FARBE_3')), 'colour 3 of the car menu');
    assert.strictEqual(CM.ambientText(null, menu('FARBE_03')), 'colour 3 of the car menu');
    assert.strictEqual(CM.ambientText(null, menu('FARBE_12')), 'colour 12 of the car menu');
    assert.strictEqual(CM.ambientText(null, menu('FARBE_13')), null);
    assert.strictEqual(CM.ambientText(null, menu('FARBE_0')), null);
    assert.strictEqual(CM.ambientText(null, menu('SIGNAL_UNBEFUELLT')), null);
    assert.strictEqual(CM.ambientText(null, {}), null, 'never sent: nothing shown, not 0');
    assert.strictEqual(CM.ambientText(undefined, null), null);
    assert.strictEqual(CM.ambientText(NaN, {}), null);
});

test('the speed: raw x 0.015625 km/h; 65535 or a code is no value', () => {
    const g = ST.gate(() => 0);
    g.take({ speedVehicleCentreOfGravity: 6400 });         // 100 km/h
    assert.strictEqual(g.moving(), true);
    const h = ST.gate(() => 0);
    h.take({ speedVehicleCentreOfGravity: 192 });           // 3 km/h: standing
    assert.strictEqual(h.moving(), false);
    const n = ST.gate(() => 0);
    [65535, 'SIGNAL_UNBEFUELLT', null, undefined, NaN].forEach((x) => n.take({ speedVehicleCentreOfGravity: x }));
    n.take(undefined);
    assert.strictEqual(n.moving(), null, 'no value is never a standing car');
});

test('not supported (7F 22 11, 12 or 31) pauses that identifier of that unit for 30 min; busy or no answer does not', () => {
    let t = 1000;
    const ns = new CM.NoSuch(() => t);
    assert.strictEqual(ns.skip(0x43, 0xD6DB), false);
    ns.heard(0x43, 0xD6DB, [0x7F, 0x22, 0x31]);
    assert.strictEqual(ns.skip(0x43, 0xD6DB), true);
    assert.strictEqual(ns.skip(0x44, 0xD6DB), false, 'the other unit is still asked');
    assert.strictEqual(ns.skip(0x43, 0xE3B9), false, 'another identifier is still asked');
    assert.deepStrictEqual(ns.list(), ['43 22 D6DB']);
    t += CM.PAUSE_MS - 1;
    assert.strictEqual(ns.skip(0x43, 0xD6DB), true);
    t += 1;
    assert.strictEqual(ns.skip(0x43, 0xD6DB), false, 'asked again after 30 min');
    assert.deepStrictEqual(ns.list(), []);
    [[0x7F, 0x22, 0x21], [0x7F, 0x22, 0x78], [0x7F, 0x22, 0x22], [0x7F, 0x22, 0x7F], null, undefined, []].forEach((r) => {
        ns.heard(0x40, 0xE468, r);
        assert.strictEqual(ns.skip(0x40, 0xE468), false, JSON.stringify(r) + ' is no proof');
    });
    ns.heard(0x40, 0xE468, [0x7F, 0x22, 0x11]);
    assert.strictEqual(ns.skip(0x40, 0xE468), true);
    ns.heard(0x40, 0xE468, [0x62, 0xE4, 0x68, 2]);
    assert.strictEqual(ns.skip(0x40, 0xE468), false, 'an answer clears the pause');
    ns.heard(0x40, 0xE468, [0x7F, 0x2E, 0x31]);
    assert.strictEqual(ns.skip(0x40, 0xE468), false, 'a refusal of another service is not this read');
});

test('main.js takes every mapped field through carmap.js and pauses both reads after not supported', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_lights', 'main.js'), 'utf8');
    assert.ok(/carAmbient = CM\.ambientText\(/.test(src));
    assert.ok(/const raw = CM\.fesRaw\(v\);/.test(src));
    assert.ok(/CM\.openDoors\(v, Object\.keys\(DR\.DOORS\)\)/.test(src));
    assert.ok(/const flasherOn = CM\.flasherOn;/.test(src));
    assert.ok(!/raw === 'SIGNAL_UNBEFUELLT'/.test(src), 'no value codes are read in carmap.js');
    assert.ok(/if \(noSuch\.skip\(addr, did\)\)/.test(src) && /noSuch\.heard\(addr, did, r\)/.test(src), 'the lamps now read');
    assert.ok(/if \(noSuch\.skip\(addr, 0xE468\)\) return;/.test(src) && /noSuch\.heard\(addr, 0xE468, r\)/.test(src), 'the drive mode read');
    const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_lights', 'app.json'), 'utf8'));
    Object.keys(man.signals).forEach((i) => assert.ok(man.signals[i]._optional, i + ' is optional, never in the mandatory list'));
});

let failed = 0;
for (const [name, fn] of tests) {
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
}
console.log(tests.length + ' tests, ' + failed + ' failed');
if (failed) process.exit(1);
