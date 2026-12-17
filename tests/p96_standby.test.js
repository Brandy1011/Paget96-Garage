// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';   // these tests check the page's own tab bar and buttons (the header menu is off)
/**
 * Standby's tests: the clock's fixed digit slots, night dimming, the ice warning, the menu fade, the door panel,
 * drives, and that the pages draw every page with demo values and with a car that reports nothing. Plain node,
 * Node 8 compatible:
 *
 *   node tests/p96_standby.test.js
 */
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_standby');
const M = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const at = (h, m) => new Date(2026, 10, 26, h, m);
// times as this computer keeps them, so the tests pass in any zone (the car's zone: tests/cartime.test.js)
require(path.join(__dirname, '..', 'lib', 'cartime')).source('system');

/* ---------- the clock ---------- */
// a font where every digit has its own width, as real fonts do
const WIDTH = { '0': 60, '1': 38, '2': 55, '3': 56, '4': 61, '5': 54, '6': 58, '7': 50, '8': 59, '9': 58, ':': 22, ' ': 30 };
const widthOf = (ch) => WIDTH[ch];

test('clock: every digit slot is as wide as the widest digit, the colon its own', () => {
    const s = M.digitSlots('21:47', widthOf, 4);
    assert.deepStrictEqual(s.slots.map((q) => q.w), [61, 61, 22, 61, 61]);
    assert.strictEqual(s.w, 4 * 61 + 22 + 4 * 4);
});
test('clock: the slots do not move whatever the digits are', () => {
    const a = M.digitSlots('21:47', widthOf, 4), b = M.digitSlots('11:11', widthOf, 4), c = M.digitSlots('08:00', widthOf, 4);
    assert.deepStrictEqual(a.slots.map((q) => q.x), b.slots.map((q) => q.x));
    assert.deepStrictEqual(a.slots.map((q) => q.x), c.slots.map((q) => q.x));
    assert.strictEqual(a.w, b.w);
});
test('clock: every minute of the day keeps the same slots (24 h and 12 h)', () => {
    ['24', '12'].forEach((fmt) => {
        const ref = M.digitSlots(M.timeText(at(0, 0), fmt).text, widthOf, 4);
        for (let m = 0; m < 24 * 60; m++) {
            const s = M.digitSlots(M.timeText(at(Math.floor(m / 60), m % 60), fmt).text, widthOf, 4);
            assert.strictEqual(s.w, ref.w, fmt + ' ' + m);
            assert.deepStrictEqual(s.slots.map((q) => q.x), ref.slots.map((q) => q.x));
        }
    });
});
test('clock: 24 h and 12 h texts', () => {
    assert.deepStrictEqual(M.timeText(at(7, 5), '24'), { text: '07:05', ampm: '' });
    assert.deepStrictEqual(M.timeText(at(21, 47), '24'), { text: '21:47', ampm: '' });
    assert.deepStrictEqual(M.timeText(at(21, 47), '12'), { text: ' 9:47', ampm: 'PM' });
    assert.deepStrictEqual(M.timeText(at(0, 3), '12'), { text: '12:03', ampm: 'AM' });
    assert.deepStrictEqual(M.timeText(at(12, 0), '12'), { text: '12:00', ampm: 'PM' });
    assert.strictEqual(M.dateText(at(21, 47)), 'Thursday, 26 November');
    assert.strictEqual(M.shortTime(at(21, 47).getTime(), '12'), '9:47 PM');
});

/* ---------- night ---------- */
test('night: on and off win over everything', () => {
    assert.strictEqual(M.isNight('on', false, at(12, 0)), true);
    assert.strictEqual(M.isNight('off', true, at(23, 0)), false);
});
test('night: auto follows the car when it says day or night', () => {
    assert.strictEqual(M.isNight('auto', true, at(12, 0)), true);
    assert.strictEqual(M.isNight('auto', false, at(23, 0)), false);
});
test('night: auto without the car uses 20:00 to 07:00', () => {
    assert.strictEqual(M.isNight('auto', null, at(19, 59)), false);
    assert.strictEqual(M.isNight('auto', null, at(20, 0)), true);
    assert.strictEqual(M.isNight('auto', null, at(3, 0)), true);
    assert.strictEqual(M.isNight('auto', null, at(6, 59)), true);
    assert.strictEqual(M.isNight('auto', null, at(7, 0)), false);
});
test('night: the car\'s day / night value, names and numbers', () => {
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 'NACHT' }), true);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 1 }), false);
    assert.strictEqual(M.nightOf(2), true);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 'KEINE_AENDERUNG' }), null);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 3 }), null);
});
test('night: the quiet clock is the app\'s colour, dimmer with the brightness, and says only what the car sends', () => {
    assert.strictEqual(M.mixColour('#000000', '#ffffff', 0.5), '#808080');
    const ch = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const blue = ch(M.nightFigure('#1c69d4', 40)), green = ch(M.nightFigure('#20c060', 40));
    assert.ok(blue[2] > blue[0] && blue[2] > blue[1], 'a blue cabin: a blue clock');
    assert.ok(green[1] > green[0] && green[1] > green[2], 'a green cabin: a green clock');
    const sum = (b) => ch(M.nightFigure('#1c69d4', b)).reduce((a, x) => a + x, 0);
    assert.ok(sum(15) < sum(25) && sum(25) < sum(40) && sum(40) < sum(60) && sum(60) < sum(100));
    assert.strictEqual(M.nightFigure('#1c69d4', undefined), M.nightFigure('#1c69d4', 40));
    const all = () => true, none = () => false;
    assert.deepStrictEqual(['outside', 'speed', 'both', 'none'].map((u) => M.nightLine(u, all)), [['outside'], ['speed'], ['outside', 'speed'], []]);
    assert.deepStrictEqual(M.nightLine('both', none), []);
});

/* ---------- the ice warning ---------- */
test('ice: from 3 °C down possible, from 0 down likely, else none', () => {
    assert.strictEqual(M.iceRisk(3.5).level, 'none');
    assert.strictEqual(M.iceRisk(3).level, 'possible');
    assert.strictEqual(M.iceRisk(0.5).level, 'possible');
    assert.strictEqual(M.iceRisk(0).level, 'likely');
    assert.strictEqual(M.iceRisk(20).level, 'none');
    assert.strictEqual(M.iceRisk(null), null);
    assert.strictEqual(M.iceRisk(NaN), null);
});

/* ---------- the menu ---------- */
test('menu: stays for the delay, fades out, never with 0', () => {
    assert.strictEqual(M.menuAlpha(0, 9999, 10), 1);
    assert.strictEqual(M.menuAlpha(0, 10000, 10), 1);
    const mid = M.menuAlpha(0, 10000 + M.MENU_FADE_MS / 2, 10);
    assert.ok(mid > 0.4 && mid < 0.6, String(mid));
    assert.strictEqual(M.menuAlpha(0, 10000 + M.MENU_FADE_MS, 10), 0);
    assert.strictEqual(M.menuAlpha(0, 99999999, 0), 1);
    assert.strictEqual(M.menuAlpha(0, 99999999, '0'), 1);
    assert.strictEqual(M.menuAlpha(0, 5200, '5'), 0.75);
});

/* ---------- doors ---------- */
test('doors: open switches named, closed list empty, no door field null', () => {
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 0, statusDoorSwitchPSD: 0, statusDoorSwitchDRDR: 0, statusDoorSwitchPSDR: 0 }), []);
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 'TUER_OFFEN', statusDoorSwitchPSD: 'TUER_GESCHLOSSEN', statusDoorSwitchPSDR: 1 }), ['driver', 'passenger rear'], 'the rear doors by side, right hand drive too (F356)');
    assert.strictEqual(M.doorsOf({ other: 1 }), null);
    assert.strictEqual(M.windowsOf({ statusDoorSwitchDRD: 0 }), null);
    assert.deepStrictEqual(M.windowsOf({ positionWindowDR: 0, positionWindowPS: 40 }), { open: 1, of: 2 });
    assert.deepStrictEqual(M.windowsOf({ statusWindowDR: 'FENSTER_GESCHLOSSEN', statusWindowPS: 'FENSTER_ZWISCHENSTELLUNG', statusWindowDRR: 'FENSTER_OFFEN' }), { open: 2, of: 3 }, 'a window part way down is open (F357)');
    // I125: a door switch at 2 or 3 and a window at 150 and up say nothing (T185)
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 2, statusDoorSwitchPSD: 1, statusDoorSwitchDRDR: 3 }), ['passenger']);
    assert.strictEqual(M.doorsOf({ statusDoorSwitchDRD: 2, statusDoorSwitchPSD: 3 }), null, 'only invalid switches: no doors at all');
    assert.deepStrictEqual(M.windowsOf({ positionWindowDR: 0, positionWindowPS: 150, positionWindowDRR: 255, statusWindowPSR: 2 }), { open: 1, of: 2 });
    assert.strictEqual(M.windowsOf({ positionWindowDR: 200 }), null);
    // the sunroof: statusSHD 0 shut or tilted, 1 part way, 2 open, 3 no sunroof; positionSHD as a window
    assert.strictEqual(M.roofOf({ statusSHD: 0 }), false);
    assert.strictEqual(M.roofOf({ statusSHD: 1 }), true);
    assert.strictEqual(M.roofOf({ statusSHD: 2, positionSHD: 0 }), true, 'the status wins over the position');
    assert.strictEqual(M.roofOf({ statusSHD: 3, positionSHD: 20 }), null, 'no sunroof');
    assert.strictEqual(M.roofOf({ positionSHD: 20 }), true);
    assert.strictEqual(M.roofOf({ positionSHD: 160 }), null);
    assert.strictEqual(M.roofOf({ statusDoorSwitchDRD: 0 }), null);
    assert.strictEqual(M.lockOf({ statusCentralLocking: 'VERRIEGELT' }), true);
    assert.strictEqual(M.lockOf({ statusCentralLocking: 'ENTRIEGELT' }), false);
    assert.strictEqual(M.lockOf({ statusDoorSwitchDRD: 0 }), null);
});
/* F198: the lock and the boot from their exact fields (DoorsWindowsRoofMirrors, as bimmer-link reads them) */
test('lock: statusCentralLockingSystem wins, the boot lid lock field and the lock button never count', () => {
    // a locked car whose boot lid lock idles at "not unlocked": was shown unlocked
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 'VERRIEGELT', statusCentralLockingSystemBootlid: 'NICHT_LOGISCH_ENTRIEGELT' }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystemBootlid: 'ENTRIEGELT' }), null);
    // numbers: 1 unlocked, 2 to 12 locked, anything else unknown; was never shown
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 1 }), false);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 2 }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 12, statusCentralLockingSystemBootlid: 1 }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 0 }), null);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 15 }), null);
    // the button is a press, not a state
    assert.strictEqual(M.lockOf({ statusPushButtonCentralLockingSystem: 1 }), null);
    assert.strictEqual(M.lockOf({ statusPushButtonCentralLockingSystem: 'ENTRIEGELT' }), null);
});
test('doors: the one message (Status2) wins once it came, the older one until then and on a car without it (T743, I125)', () => {
    const seen = { two: false };
    const old = { statusDoorSwitchDRD: 1, statusDoorSwitchPSD: 0, statusContactBonnet: 0, statusContactBootLid: 1, windowFrontDR: 'FENSTER_OFFEN', statusSHD: 0, statusCentralLockingSystem: 1 };
    // until Status2 came, the older message says all of it
    assert.deepStrictEqual(M.panelOf(old, false, seen), { doors: ['driver'], hood: false, trunk: true, windows: { open: 1, of: 1 }, roof: false, locked: false });
    // Status2 as the G20 sends it: enum names, the second boot contact implausible
    const two = { statusDoorSwitchDRD: 'TUER_GESCHLOSSEN', statusDoorSwitchPSD: 'TUER_OFFEN', statusDoorSwitchDRDR: 'TUER_GESCHLOSSEN', statusDoorSwitchPSDR: 'TUER_GESCHLOSSEN',
        statusContactBonnet: 'MOTORHAUBE_GESCHLOSSEN', statusContactBootLid: 'HECKKLAPPE_OFFEN', statusContactBootLid2: 'IMPLAUSIBEL', statusCentralLockingSystem: 2 };
    assert.deepStrictEqual(M.panelOf(two, true, seen), { doors: ['passenger'], hood: false, trunk: true, locked: true });
    assert.strictEqual(seen.two, true);
    // then the older message gives only the windows, the sunroof and the lock: its doors are not taken
    assert.deepStrictEqual(M.panelOf(old, false, seen), { windows: { open: 1, of: 1 }, roof: false, locked: false });
    // a Status2 that says no door, bonnet or boot does not take over
    const s2 = { two: false };
    assert.deepStrictEqual(M.panelOf({ statusDoorSwitchDRD: 2, statusContactBootLid2: 2, statusCentralLockingSystem: 3 }, true, s2), { locked: true });
    assert.strictEqual(s2.two, false);
    assert.deepStrictEqual(M.panelOf(old, false, s2).doors, ['driver']);
    assert.deepStrictEqual(M.panelOf(null, true, s2), {});
});
test('boot: statusContactBootLid, its second contact and the rear glass, never the boot lid lock', () => {
    // the lock field comes first in the struct: was taken for the boot
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 'NICHT_LOGISCH_ENTRIEGELT', statusContactBootLid: 1 }), true);
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 1, statusContactBootLid: 0 }), false);
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 1 }), null);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 0, statusContactBootLid2: 1 }), true);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 0, statusContactRearScreenLocal: 1 }), true);
    // 2 implausible and 3 unfilled say nothing
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 3 }), null);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 2, statusContactBootLid2: 0 }), false);
    assert.strictEqual(M.hoodOf({ statusContactBonnet: 1 }), true);
    assert.strictEqual(M.hoodOf({ statusContactBonnet: 3 }), null);
});
test('seat level and one(): lists of zones, levels capped at 3', () => {
    assert.strictEqual(M.seatLevel(2), 2);
    assert.strictEqual(M.seatLevel(7), 3);
    assert.strictEqual(M.seatLevel(15), null);
    assert.strictEqual(M.one({ list: [{ statusSeatHeaterDR: 1 }] }, 'statusSeatHeaterDR'), 1);
});

/* ---------- the fuel in the tank ---------- */

test('tank litres: the mean of 10 s, moved only by 0.6 l or more', () => {
    const f = new M.FuelMean();
    assert.strictEqual(f.push(40, 0), 40);                 // the first reading shows at once
    assert.strictEqual(f.push(41, 1000), 40);              // mean 40.5: under 0.6 l away, stays
    assert.strictEqual(f.push(39, 2000), 40);              // sloshing both ways: stays
    assert.strictEqual(f.push(42, 3000), 40);              // mean 40.5 of four: 0.5 l away, stays
    assert.strictEqual(f.push(44, 4000), 41.2);            // mean 41.2: 1.2 l away, moves to the mean
});

test('tank litres: a fill moves the value once its mean is far enough, an old reading leaves after 10 s', () => {
    const f = new M.FuelMean();
    f.push(10, 0);
    assert.strictEqual(f.push(50, 1000), 30);              // mean 30, 20 l away: moves to the mean
    assert.strictEqual(f.push(50, 12000), 50);             // the 10 l reading is over 10 s old: mean 50
    assert.strictEqual(f.push(50, 60000), 50);             // a quiet minute: the value stays (never hidden for age)
    assert.strictEqual(f.push(null, 61000), 50);           // no number: nothing changes
});

test('fuel colours (T224): the average in bands, the range with a tank yellow under 70 km and red under 50', () => {
    assert.strictEqual(M.fuelBand(8.1), 'info');
    assert.strictEqual(M.fuelBand(9.99), 'info');
    assert.strictEqual(M.fuelBand(10), 'text');
    assert.strictEqual(M.fuelBand(12.9), 'text');
    assert.strictEqual(M.fuelBand(13), 'warm');
    assert.strictEqual(M.fuelBand(15.9), 'warm');
    assert.strictEqual(M.fuelBand(16), 'bad');
    assert.strictEqual(M.fuelBand(null), null);
    assert.strictEqual(M.fuelBand(0), null);
    assert.strictEqual(M.tankRangeColour(410), 'ok');
    assert.strictEqual(M.tankRangeColour(70), 'ok');
    assert.strictEqual(M.tankRangeColour(64), 'warm');
    assert.strictEqual(M.tankRangeColour(50), 'warm');
    assert.strictEqual(M.tankRangeColour(42), 'bad');
    const card = (v) => P.glanceCards(Object.assign({ has: (k) => v[k] !== undefined, seats: {} }, v)).find((c) => c.g && c.g.label === 'Range');
    assert.strictEqual(card({ range: 64, fuelL: 6.5 }).g.color, 'warm');
    assert.strictEqual(card({ range: 42, fuelL: 4 }).g.color, 'bad');
    assert.strictEqual(card({ range: 410, fuelL: 41 }).g.color, 'ok');
    // without the litres the range keeps the drive type's warning (F69: under 60 km)
    assert.strictEqual(card({ range: 64 }).g.color, 'ok');
    assert.strictEqual(card({ range: 55 }).g.color, 'warm');
});

/* ---------- the cabin ---------- */

test('cabin (T248): raw x 0.1 + 6.0 °C, 251 and up no value; the set temperature from 14 to 34, the driver first', () => {
    assert.strictEqual(M.cabinOf({ temperatureInside: 134 }), 19.4);
    assert.strictEqual(M.cabinOf([{ temperatureInside: 0 }]), 6);
    assert.strictEqual(M.cabinOf({ temperatureInside: 250 }), 31);
    assert.strictEqual(M.cabinOf({ temperatureInside: 251 }), null);
    assert.strictEqual(M.cabinOf({}), null);
    assert.strictEqual(M.setPointOf({ temperature: 22 }), 22);
    assert.strictEqual(M.setPointOf({ temperature: 254 }), null);          // out of 14..34: no value
    assert.strictEqual(M.setPointOf([{ operationZone: 'PASSENGER', temperature: 19 }, { operationZone: 'DRIVER', temperature: 21.5 }]), 21.5);
    assert.strictEqual(M.setPointOf([{ operationZone: 'REAR', temperature: 18 }, { operationZone: 'ALL_ZONES', temperature: 23 }]), 23);
    assert.strictEqual(M.setPointOf({ temperatureInside: 20 }), null);     // the cabin's own temperature is no set point
});

test('each car field against a known value; a no value code or a field never sent is null, never 0 (F230, F280)', () => {
    const SPEC = require(path.join(APP, 'app.json'));
    const amb = SPEC.config.scaling.ambient;
    assert.strictEqual(M.scaled(amb, 86), 3);
    assert.strictEqual(M.scaled(amb, 0), -40);
    [255, -1, '86', NaN, undefined].forEach((r) => assert.strictEqual(M.scaled(amb, r), null, String(r)));
    assert.strictEqual(M.scaled(undefined, 86), null);
    assert.strictEqual(M.scaled({ factor: 1, max: 100 }, 100), null);
    assert.strictEqual(M.chargeOf({ conditionBatteryChargingCondition: 82 }), 82);
    assert.strictEqual(M.chargeOf({ conditionBatteryChargingCondition: 0 }), 0);
    [101, 255, -1, '82', undefined].forEach((r) => assert.strictEqual(M.chargeOf({ conditionBatteryChargingCondition: r }), null, String(r)));
    assert.strictEqual(M.rpmOf({ actualValueRPMEngineCrankshaft: 3200 }), 800);
    [65535, 48004, -4, '3200', undefined].forEach((r) => assert.strictEqual(M.rpmOf({ actualValueRPMEngineCrankshaft: r }), null, String(r)));
    assert.strictEqual(M.fuelLOf({ fluidLevelFuelTank: 41 }), 41);
    [0, 255, -3, '41', undefined].forEach((r) => assert.strictEqual(M.fuelLOf({ fluidLevelFuelTank: r }), null, String(r)));
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: 6400 }), 100);
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: 0 }), 0);        // a car that stands: a real 0
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: -320 }), 5);
    [65535, 25601, '6400', NaN, undefined].forEach((r) => assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: r }), null, String(r)));
    assert.strictEqual(M.blowerOf({ status: { statusBlowerSettingDR: 4 } }), 4);
    [255, -1, '4', undefined].forEach((r) => assert.strictEqual(M.blowerOf({ statusBlowerSettingDR: r }), null, String(r)));
    assert.strictEqual(M.wheelLevelOf({ heating: true, level: 2 }), 2);
    [15, 255, -1, '2'].forEach((r) => assert.strictEqual(M.wheelLevelOf({ level: r }), null, String(r)));
    assert.strictEqual(M.wheelLevelOf({ heating: true }), null);
    // a stock setter put the outside temperature into another field: only the field's own name counts
    assert.strictEqual(M.chargeOf({ conditionBatteryCharging: 82 }), null);
    assert.strictEqual(M.fuelLOf(null), null);
});
test('manifest: every interface optional, none in a mandatory list (F277)', () => {
    const SPEC = require(path.join(APP, 'app.json'));
    Object.keys(SPEC.signals).forEach((i) => assert.ok(typeof SPEC.signals[i]._optional === 'string' && SPEC.signals[i]._optional, i));
});

test('cabin (T248): blue cooling, orange heating, grey fan only or off', () => {
    assert.strictEqual(M.cabinMode(24.8, 21, true, true), 'cool');
    assert.strictEqual(M.cabinMode(24.8, 21, true, false), 'fan');        // warmer than set, no A/C: the fan only
    assert.strictEqual(M.cabinMode(19.4, 22, true, false), 'heat');
    assert.strictEqual(M.cabinMode(21.2, 21, true, true), 'fan');         // at the set temperature: holding
    assert.strictEqual(M.cabinMode(19.4, 22, false, false), 'off');
    assert.strictEqual(M.cabinMode(24, null, null, true), 'cool');        // no set temperature: blue only with the A/C on
    assert.strictEqual(M.cabinMode(24, null, true, false), 'fan');
    assert.strictEqual(M.cabinMode(24, null, null, null), null);
    // the card takes the Climate card's place, so the page keeps its count
    const v = M.Demo.values(at(21, 47).getTime()); v.has = (k) => v[k] !== undefined && v[k] !== null;
    const cards = P.glanceCards(v), cab = cards.find((c) => c.g && c.g.label === 'Cabin');
    assert.ok(cab, 'a Cabin card');
    assert.ok(!cards.some((c) => c.label === 'Climate'), 'no Climate card beside it');
    assert.strictEqual(cab.g.color, 'accent');
    assert.ok(/heating to 22 °C/.test(cab.g.sub) && /fan 3/.test(cab.g.sub), cab.g.sub);
    const off = P.glanceCards(Object.assign({}, v, { climate: false })).find((c) => c.g && c.g.label === 'Cabin');
    assert.strictEqual(off.g.color, 'dim'); assert.strictEqual(off.g.sub, 'climate off');
    // a car without the cabin temperature keeps the Climate card
    const old = Object.assign({}, v, { cabin: null }); old.has = (k) => old[k] !== undefined && old[k] !== null;
    assert.ok(P.glanceCards(old).some((c) => c.label === 'Climate'));
});

/* ---------- the valet log (T188) ---------- */

const VL = require(path.join(APP, 'valet'));
test('valet: a PIN of 4 digits switches it on, kept only as a salted hash; the limits are taken then', () => {
    const v = new VL.Valet(null, () => 'ab12');
    assert.strictEqual(v.start('12a4', {}, 1000), false);
    assert.strictEqual(v.start('123', {}, 1000), false);
    assert.ok(v.start('1234', { speed: 60, rpm: 99999, dist: '1000' }, 1000));
    assert.deepStrictEqual(v.limits, { speed: 60, rpm: 3500, dist: 1000 });     // out of range: the default
    const j = JSON.stringify(v.toJSON());
    assert.ok(!/1234/.test(j), 'no PIN digits in what is saved');
    assert.ok(/"salt":"ab12"/.test(j) && /"hash":"[0-9a-f]{64}"/.test(j));
    assert.strictEqual(v.start('5678', {}, 2000), false, 'no second start while on');
    const back = new VL.Valet(JSON.parse(j));
    assert.ok(back.on);
    assert.strictEqual(back.check('1234', 0), 'ok');
});
test('valet: 5 wrong PINs, then 60 s before the next try; the right PIN switches it off and the log shows', () => {
    const v = new VL.Valet(null);
    v.start('2468', {}, 0);
    for (let i = 0; i < 4; i++) assert.strictEqual(v.stop('0000', 1000, 1000), 'wrong');
    assert.strictEqual(v.triesLeft(), 1);
    assert.strictEqual(v.stop('1111', 1000, 1000), 'wrong');
    assert.strictEqual(v.waitS(1000), 60);
    assert.strictEqual(v.stop('2468', 2000, 30000), 'wait', 'even the right PIN waits');
    assert.ok(v.on && !v.hasLog());
    assert.strictEqual(v.stop('2468', 70000, 61001), 'ok');
    assert.ok(!v.on && v.hasLog());
    assert.strictEqual(v.toJSON().hash, null);
    assert.ok(v.clear() && !v.hasLog());
});
test('valet: the wrong tries and the wait are saved, so a restart gives no fresh tries (F455)', () => {
    const v = new VL.Valet(null);
    v.start('2468', {}, 0); v.dirty = false;
    for (let i = 0; i < 3; i++) v.stop('0000', 1000, 1000);
    assert.ok(v.dirty, 'a wrong try is written at once');
    const a = new VL.Valet(JSON.parse(JSON.stringify(v)));
    assert.strictEqual(a.triesLeft(), 2, 'the count came back');
    a.stop('0000', 1000, 5); a.stop('0000', 1000, 5);
    assert.strictEqual(a.waitS(5), 60);
    // a restart during the wait: the steady clock starts over, so the wait runs again in full from the first look
    const b = new VL.Valet(JSON.parse(JSON.stringify(a)));
    assert.strictEqual(b.waitS(100), 60);
    assert.strictEqual(b.stop('2468', 2000, 30000), 'wait');
    assert.strictEqual(b.waitS(60100), 0);
    assert.strictEqual(b.toJSON().locked, false, 'the wait is over and saved so');
    assert.strictEqual(b.triesLeft(), 5);
    assert.strictEqual(b.stop('2468', 3000, 60200), 'ok');
    const off = b.toJSON();
    assert.strictEqual(off.tries, 0); assert.strictEqual(off.locked, false);
    // an old saved state without the fields: as before
    const old = new VL.Valet({ on: true, salt: 's', hash: 'h' });
    assert.strictEqual(old.triesLeft(), 5); assert.strictEqual(old.waitS(0), 0);
});
test('valet: top speed and engine speed, the distance driven, each limit passed with its peak and length', () => {
    const v = new VL.Valet(null), t0 = 1e12;
    v.start('1234', { speed: 45, rpm: 3500, dist: 500 }, t0);
    let t = t0;
    const run = (secs, kmh, rpm) => { for (let i = 0; i < secs; i++) { t += 1000; v.feed(t, kmh, rpm); } };
    run(30, 30, 2000);                 // about 250 m at 30 km/h; about 940 m in all
    run(20, 60, 3000);                 // over 45 km/h for 20 s
    run(10, 40, 3900);                 // back under 45; over 3500 rpm for 10 s
    run(30, 30, 1500);
    const r = v.report();
    assert.strictEqual(r.top.speed, 60); assert.strictEqual(r.top.rpm, 3900);
    assert.ok(r.km > 0.9 && r.km < 1, String(r.km));
    const sp = r.events.find((e) => e.kind === 'speed'), rp = r.events.find((e) => e.kind === 'rpm'), di = r.events.find((e) => e.kind === 'dist');
    assert.strictEqual(sp.peak, 60); assert.strictEqual(sp.ms, 20000);
    assert.strictEqual(rp.peak, 3900); assert.strictEqual(rp.ms, 10000);
    assert.ok(di && di.end === null && di.peak > 700, 'the distance stays passed to the end');
    assert.strictEqual(r.events.filter((e) => e.kind === 'speed').length, 1);
    v.feed(t + 1000, null, null);      // the car silent: nothing breaks, nothing added
    assert.strictEqual(v.stop('1234', t + 5000, 0), 'ok');
    assert.ok(v.report().events.every((e) => e.end !== null));
    // a restart while on keeps the log and its open excess
    const w = new VL.Valet(null); w.start('1234', { speed: 45 }, t0); w.feed(t0 + 1000, 50, null); w.feed(t0 + 2000, 55, null);
    const w2 = new VL.Valet(JSON.parse(JSON.stringify(w))); w2.feed(t0 + 3000, 70, null);
    assert.strictEqual(w2.report().events.length, 1); assert.strictEqual(w2.report().events[0].peak, 70);
});
test('valet: the page draws off, on, the log and the PIN pad; every pad key is a target', () => {
    const base = { has: () => false, drives: new M.Drives(), seats: {} }, now = at(21, 47).getTime();
    const st = Object.assign({}, baseSt, { tab: 4 });
    const pact = Object.assign({}, ACT, { pinKey() {}, pinOk() {}, pinCancel() {}, valetOn() {}, valetOff() {}, valetClear() {} });
    const draw = (valet, extra) => { const rec = new Recorder(1600, 520); P.draw(rec, Object.assign({}, base, { valet: valet }), Object.assign({}, st, extra || {}), 1, pact); return rec; };
    draw(new VL.Valet(null).report());
    const on = new VL.Valet(null); on.start('1234', {}, now); draw(on.report());
    draw(VL.demo(now).report());
    const empty = new VL.Valet(null); empty.start('1234', {}, now); empty.stop('1234', now + 60000, 0); draw(empty.report());
    // the pad opens over the motion's time, as the parking note's keyboard: frames a 60th of a second apart
    const clock = Date.now, from = clock();
    let rec;
    try {
        for (let i = 0; i < 30; i++) { Date.now = () => from + i * 1000 / 60; rec = draw(on.report(), { pin: { mode: 'stop', text: '12', msg: 'Wrong PIN, 4 left' } }); }
    } finally { Date.now = clock; }
    for (let k = 0; k <= 9; k++) assert.ok(rec.targets.some((q) => q.key === 'sbpin|' + k), 'key ' + k);
    assert.ok(rec.targets.some((q) => q.key === 'sbpin|delete'));
    // closed again, to its end: the next test's pages are pressable
    try {
        for (let i = 0; i < 40; i++) { Date.now = () => from + 1000 + i * 1000 / 60; draw(on.report()); }
    } finally { Date.now = clock; }
    assert.strictEqual(P.TABS[4], 'Valet');
    ['valetSpeed', 'valetRpm', 'valetDist'].forEach((k) => assert.ok(P.DEFAULTS[k] !== undefined, k));
});

/* ---------- drives ---------- */

test('drives: a car gone silent while moving ends its drive at its last sign of life, not joined to the next (F276)', () => {
    const d = new M.Drives(), t0 = at(9, 0).getTime();
    for (let s = 0; s <= 600; s++) d.feed(t0 + s * 1000, 50, null, null);        // 10 minutes at 50 km/h
    const km = d.cur.km;
    d.feed(t0 + 601000, null, null, null);                                       // silent: not over yet
    assert.ok(d.cur, 'a short silence keeps the drive');
    d.feed(t0 + 600000 + 3 * 60000, null, null, null);                           // silent as long as a stop: ends
    assert.strictEqual(d.cur, null);
    assert.strictEqual(d.list.length, 1);
    assert.strictEqual(d.list[0].end, t0 + 600000);
    assert.ok(Math.abs(d.list[0].km - km) < 1e-9, 'no km added while silent');
    d.feed(t0 + 2 * 3600000, 60, null, null);                                    // two hours later it moves: a new drive
    assert.strictEqual(d.list.length, 2);
});
test('drives: a drive from the speed, ends after 3 minutes standing', () => {
    const d = new M.Drives();
    const t0 = at(8, 0).getTime();
    let t = t0;
    for (; t <= t0 + 600000; t += 1000) d.feed(t, 60, 4, 7.2);        // 10 min at 60 km/h
    const s = d.summary(t);
    assert.ok(Math.abs(s.km - 10) < 0.05, String(s.km));
    assert.ok(s.live);
    assert.ok(Math.abs(s.avg - 60) < 1, String(s.avg));
    assert.strictEqual(s.fuel, 7.2);
    for (let k = 0; k < 200; k++, t += 1000) d.feed(t, 0, 3, 7.2);
    assert.strictEqual(d.cur, null);
    const day = d.day(t);
    assert.strictEqual(day.n, 1);
    assert.strictEqual(day.pts[day.pts.length - 1][1] > 9.9, true);
    assert.strictEqual(d.summary(t).lo, 3);
});
test('drives: gaps in the data are not counted, a roll is no drive, yesterday drops', () => {
    const d = new M.Drives();
    const t0 = at(9, 0).getTime();
    d.feed(t0, 50, null, null); d.feed(t0 + 60000, 50, null, null);
    assert.strictEqual(d.cur.km, 0);
    const e = new M.Drives();
    e.feed(t0, 5, null, null); e.feed(t0 + 1000, 5, null, null); e.finish();
    assert.strictEqual(e.list.length, 0);
    const f = M.Demo.drives(at(20, 0).getTime());
    assert.strictEqual(f.day(at(20, 0).getTime()).n, 3);
    assert.strictEqual(f.day(at(20, 0).getTime() + 86400000).n, 0);
});
test('drives: a clock not yet set or set while driving (F204)', () => {
    const t0 = at(10, 0).getTime(), OLD = new Date(2023, 7, 1, 9, 0).getTime();
    assert.strictEqual(M.sane(t0), true);
    assert.strictEqual(M.sane(OLD), false);
    // saved: a drive the head unit did not see to its end stays, a roll that never ended and a drive dated 2023 go
    const kept = { start: t0, end: t0 + 600000, km: 9, track: [[t0, 0]] };
    const s = new M.Drives({ list: [kept, { start: t0 + 700000, end: t0 + 701000, km: 0.01, track: [] }, { start: OLD, end: OLD + 60000, km: 3, track: [] }] });
    assert.deepStrictEqual(s.list, [kept]);
    // a cold start with the clock at the firmware's build time: today's drives are not dropped
    assert.strictEqual(s.today(OLD).length, 1);
    assert.strictEqual(s.list.length, 1);
    // the drive starts on the old clock, the clock is set 5 s later: the drive moves with it and keeps its 10 minutes
    const d = new M.Drives();
    let t = OLD;
    for (; t < OLD + 5000; t += 1000) d.feed(t, 60, null, null);
    const shift = t0 - t;
    for (t = t0; t <= t0 + 600000; t += 1000) d.feed(t, 60, null, null);
    assert.ok(M.sane(d.cur.start) && Math.abs(d.cur.start - (OLD + shift)) < 2000, 'dated by the set clock');
    assert.ok(Math.abs(d.summary(t).min - 10.1) < 0.1, String(d.summary(t).min));
    assert.ok(d.cur.track.every((q) => M.sane(q[0])));
    // the clock steps back an hour mid-drive: the time stays what went by
    const b = new M.Drives();
    for (t = t0; t <= t0 + 300000; t += 1000) b.feed(t, 60, null, null);
    for (t = t0 - 3600000 + 301000; t <= t0 - 3600000 + 600000; t += 1000) b.feed(t, 60, null, null);
    assert.ok(Math.abs(b.summary(t).min - 10) < 0.1, String(b.summary(t).min));
    // a drive the clock never dated is not kept at its end
    const n = new M.Drives();
    for (t = OLD; t <= OLD + 120000; t += 1000) n.feed(t, 60, null, null);
    n.finish();
    assert.strictEqual(n.list.length, 0);
});

/* ---------- the pages draw ---------- */
const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, wake() {} };
function drawAll(v, st) {
    const out = [];
    [0, 1, 2, 3, 4].forEach((tab) => {
        const rec = new Recorder(1600, 520);
        P.draw(rec, v, Object.assign({}, st, { tab: tab }), 1, ACT);
        out.push(rec);
    });
    return out;
}
const baseSt = { page: 'main', topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: at(21, 47).getTime(), menuA: 1, nightP: 0 };
test('pages: demo values draw every page, tabs are targets', () => {
    const v = M.Demo.values(baseSt.now);
    v.outsideHist = [5, 4]; v.voltsHist = [12.6, 12.6]; v.drives = M.Demo.drives(baseSt.now); v.has = () => true;
    drawAll(v, baseSt).forEach((r) => assert.ok(r.targets.some((q) => q.key === 'p96tab1')));
    assert.strictEqual(P.glanceCards(v).length, 6);
});
test('pages: a car that reports nothing shows no cards and no small values', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    assert.strictEqual(P.glanceCards(v).length, 0);
    drawAll(v, baseSt);
});
test('pages: only what the car reports (outside and range only)', () => {
    const v = { outside: 1, range: 300, has: (k) => k === 'outside' || k === 'range', drives: new M.Drives(), seats: {} };
    const c = P.glanceCards(v);
    assert.deepStrictEqual(c.map((x) => x.g.label), ['Outside', 'Range']);
    assert.strictEqual(c[0].g.color, 'info');
});
test('pages: Units (T52): Imperial shows °F, miles and mph; the ice colour still goes by °C', () => {
    // every string drawn, so the test can read the words on the pages
    const drawn = [], text0 = Recorder.prototype.text;
    Recorder.prototype.text = function (s) { drawn.push(String(s)); return text0.apply(this, arguments); };
    const texts = () => { const s = drawn.join(' | '); drawn.length = 0; return s; };
    const v = M.Demo.values(baseSt.now);
    v.outside = 1; v.range = 160.9344; v.outsideHist = [5, 1]; v.voltsHist = [12.6, 12.6]; v.drives = M.Demo.drives(baseSt.now); v.has = () => true;
    const imp = Object.assign({}, baseSt, { settings: Object.assign({}, P.DEFAULTS, { units: 'imperial' }) });
    drawn.length = 0; drawAll(v, imp); const out = texts();
    assert.ok(/°F/.test(out) && !/°C/.test(out), 'Imperial: °F and no °C');
    assert.ok(/ mi\b/.test(out) && /mph/.test(out) && !/ km\b/.test(out.replace(/l\/100 km/g, '')), 'Imperial: miles and mph');
    const c = P.glanceCards(v);
    const o = c.find((x) => x.g.label === 'Outside'), rg = c.find((x) => x.g.label === 'Range');
    assert.strictEqual(o.g.unit, '°F'); assert.ok(Math.abs(o.g.value - 33.8) < 1e-9); assert.strictEqual(o.g.color, 'info');
    assert.ok(/from 37 °F down/.test(o.g.sub)); assert.ok(Math.abs(o.g.history[0] - 41) < 1e-9);
    assert.strictEqual(rg.g.unit, 'mi'); assert.ok(Math.abs(rg.g.value - 100) < 1e-9);
    drawAll(v, baseSt); const met = texts();
    Recorder.prototype.text = text0;
    assert.ok(/°C/.test(met) && !/°F/.test(met), 'Metric: back to °C');
    assert.strictEqual(P.glanceCards(v).find((x) => x.g.label === 'Range').g.unit, 'km');
});
test('pages: the quiet night clock shows the time and what Settings says, nothing else; As by day keeps the date', () => {
    const texts = (set, more) => {
        const v = M.Demo.values(baseSt.now); v.speed = 96; v.has = (k) => v[k] !== undefined && v[k] !== null; v.drives = new M.Drives();
        const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
        rec.text = (s, x, y, z, c, o) => { out.push(String(s)); return text(s, x, y, z, c, o); };
        P.draw(rec, v, Object.assign({}, baseSt, { tab: 0, menuA: 0, nightP: 1, settings: Object.assign({}, P.DEFAULTS, set) }, more), 1, ACT);
        return out;
    };
    const q = texts({ under: 'both' });
    assert.ok(q.indexOf('2 °C') >= 0 && q.indexOf('96 km/h') >= 0, q.join(' | '));
    assert.ok(!q.some((s) => /November|range|battery/.test(s)), q.join(' | '));
    assert.ok(!texts({ under: 'none' }).some((s) => /°C|km\/h/.test(s)));
    assert.ok(texts({ nightLook: 'full' }).some((s) => /November/.test(s)));
    assert.ok(texts({}, { nightP: 0 }).some((s) => /November/.test(s)), 'by day nothing changes');
    assert.ok(texts({ secs: 'secs' }, { now: at(21, 47).getTime() + 8000 }).indexOf('08') >= 0);
});
test('pages: with the menu faded the tabs and buttons are no targets, a tap anywhere wakes it', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    const rec = new Recorder(1600, 520);
    P.draw(rec, v, Object.assign({}, baseSt, { tab: 0, menuA: 0 }), 1, ACT);
    assert.ok(!rec.targets.some((q) => /^p96(tab|help|settings)/.test(q.key)));
    const w = rec.targets.filter((q) => q.key === 'sbwake')[0];
    assert.ok(w && w.y === 0 && w.h === 520);
});
test('pages: the Seats and wheel card draws the wheel only when the car reports wheel heating', () => {
    const drawn = (v) => {
        const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
        rec.text = (str, x, y, size, c, o) => { out.push([String(str), c]); return text(str, x, y, size, c, o); };
        const card = P.glanceCards(v).filter((c) => /Seats|wheel/i.test(c.label || ''))[0];
        assert.ok(card, 'the card');
        card.extra(rec, 28, 112, 760, 180);
        return out;
    };
    const base = { seats: { DR: 3, PS: 0 }, drives: new M.Drives() };
    const off = drawn(Object.assign({ wheel: false, has: (k) => k === 'seats' || k === 'wheel' }, base));
    assert.ok(off.some((d) => d[0] === 'wheel' && d[1] !== require('../lib/ui').C.orange), 'grey wheel when off');
    const on = drawn(Object.assign({ wheel: true, has: (k) => k === 'seats' || k === 'wheel' }, base));
    assert.ok(on.some((d) => d[0] === 'wheel' && d[1] === require('../lib/ui').C.orange), 'orange wheel when on');
    const lvl = drawn(Object.assign({ wheel: true, wheelLevel: 2, has: (k) => k === 'seats' || k === 'wheel' || k === 'wheelLevel' }, base));
    assert.ok(lvl.some((d) => d[0] === 'wheel 2'), 'its level');
    const none = drawn(Object.assign({ has: (k) => k === 'seats' }, base));
    assert.ok(!none.some((d) => /^wheel/.test(d[0])), 'no wheel without wheel heating');
});
test('pages: Settings and How to use draw', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    ['settings', 'help'].forEach((p) => { const rec = new Recorder(1600, 520); P.draw(rec, v, Object.assign({}, baseSt, { page: p }), 1, ACT); });
    assert.deepStrictEqual(P.APP_ROWS.map((r) => r.key), ['clock', 'night', 'nightLook', 'bright', 'under', 'secs', 'menuDelay', 'trips', 'parkNote', 'openWheel', 'valetSpeed', 'valetRpm', 'valetDist', 'units']);
});

/* ---------- the parking note (parked.js) ---------- */
const PK = require(path.join(APP, 'parked'));
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
test('parking note: the card comes after a kept drive, with the ignition off or at the drive\'s end, and goes when the car moves', () => {
    const t0 = at(9, 0).getTime();
    // a roll in the car park: no card
    const p = new PK.Parked();
    p.feed(t0 + 60000, { start: t0, end: t0, km: 0.01 }, 5);
    assert.strictEqual(p.shown(), null);
    // a real drive standing with the ignition still on (10): nothing yet; off (5) for 5 s: the card
    const d = { start: t0, end: t0 + 600000, km: 4.2 };
    p.feed(d.end + 10000, d, 10);
    assert.strictEqual(p.shown(), null, 'ignition on: waiting at a light');
    p.feed(d.end + 2000, d, 5);
    assert.strictEqual(p.shown(), null, 'not still long enough');
    p.feed(d.end + 6000, d, 5);
    assert.deepStrictEqual(p.shown(), { at: d.end, km: 4.2, text: '' });
    assert.ok(p.dirty);
    // typed on the keyboard, then the drive ends after 3 minutes: the note stays
    assert.ok(p.write('  level -2,   spot 41 '));
    p.park(d);
    assert.strictEqual(p.shown().text, 'level -2, spot 41');
    // kept across a restart
    const q = new PK.Parked(JSON.parse(JSON.stringify(p)));
    assert.deepStrictEqual(q.shown(), p.shown());
    // the same drive moves again: the note is done
    q.feed(d.end + 400000, { start: t0, end: d.end + 390000, km: 5 }, 10);
    assert.strictEqual(q.shown(), null);
    // a car that never says its condition: the card at the drive's end; a new drive ends it
    const r = new PK.Parked();
    r.feed(d.end + 60000, d, null);
    assert.strictEqual(r.shown(), null);
    r.park(d);
    assert.ok(r.shown());
    r.feed(d.end + 3600000, { start: d.end + 3600000, end: d.end + 3600000, km: 0 }, 10);
    assert.strictEqual(r.shown(), null);
    // removed: gone until the next drive
    const s = new PK.Parked(); s.park(d); s.remove();
    assert.strictEqual(s.shown(), null); assert.strictEqual(s.write('x'), false);
    // a broken saved note is dropped
    assert.strictEqual(new PK.Parked({ text: 'x' }).shown(), null);
});
test('parking note: the keyboard types, spaces once, deletes and stops at 100 characters; nothing odd is kept', () => {
    let t = '';
    const press = (s, k) => UI.keyPress(s, k, PK.MAX);
    'L2'.split('').forEach((k) => { t = press(t, k); });
    t = press(t, 'space'); t = press(t, 'space');
    t = press(t, '4'); t = press(t, '1');
    assert.strictEqual(t, 'L2 41');
    assert.strictEqual(press(t, 'delete'), 'L2 4');
    assert.strictEqual(press('', 'space'), '');
    let long = '';
    for (let i = 0; i < 120; i++) long = press(long, 'A');
    assert.strictEqual(long.length, PK.MAX);
    assert.strictEqual(PK.clean('a\nb\u0007c'), 'a b c');
    assert.strictEqual(new PK.Parked({ start: 1, at: 2, km: 3, text: 'x'.repeat(300) }).shown().text.length, PK.MAX);
});
test('parking note: Glance shows the card with Write, the Clock the note, the keyboard has every key as a target', () => {
    const texts = (rec) => { const out = [], text = rec.text.bind(rec); rec.text = (s, x, y, z, c, o) => { out.push(String(s)); return text(s, x, y, z, c, o); }; return out; };
    const pk = { at: at(9, 10).getTime(), km: 14.2, text: '' };
    const v = { has: () => false, drives: new M.Drives(), seats: {}, parked: pk };
    assert.deepStrictEqual(P.glanceCards(v).map((c) => c.label), ['Parked here']);
    let opened = 0;
    const act = Object.assign({}, ACT, { noteOpen: () => { opened++; } });
    const g = new Recorder(1600, 520), gt = texts(g);
    P.draw(g, v, Object.assign({}, baseSt, { tab: 1 }), 1, act);
    assert.ok(gt.indexOf('Where did you park?') >= 0, gt.join(' | '));
    const w = g.targets.filter((q) => q.key === 'p96button|sbpark')[0];
    assert.ok(w, 'Write is a target'); w.run();
    assert.strictEqual(opened, 1);
    // a long note: drawn whole on the card, never cut
    const long = 'LEVEL -2 NEXT TO THE LIFT SPOT 41 BLUE ZONE ' + 'X'.repeat(56);
    const lc = new Recorder(1600, 520), lt = texts(lc);
    P.glanceCards(Object.assign({}, v, { parked: Object.assign({}, pk, { text: long }) })).filter((c) => c.label === 'Parked here')[0].extra(lc, 28, 112, 308, 189);
    assert.strictEqual(lt.filter((s) => s !== 'P').join(' ').replace(/\s+/g, ''), long.replace(/\s+/g, ''));
    // the Clock shows the note above the time
    const c = new Recorder(1600, 520), ct = texts(c);
    P.draw(c, Object.assign({}, v, { parked: Object.assign({}, pk, { text: 'LEVEL -2 SPOT 41' }) }), Object.assign({}, baseSt, { tab: 0 }), 1, ACT);
    assert.ok(ct.indexOf('LEVEL -2 SPOT 41') >= 0);
    // the keyboard: 37 characters (10 digits, 26 letters, a dash), space and delete, then Remove, Cancel and Save
    const keys = [];
    const kact = Object.assign({}, ACT, { noteKey: (k) => keys.push(k), noteSave() {}, noteCancel() {}, noteRemove() {} });
    let k;
    // the dialog opens over 220 ms of the clock and its buttons take a tap once it is half open: the 30 frames are drawn a
    // 60th of a second apart, or a fast PC draws them all before that
    const clock = Date.now, from = clock();
    try {
        for (let i = 0; i < 30; i++) { Date.now = () => from + i * 1000 / 60; k = new Recorder(1600, 520); P.draw(k, v, Object.assign({}, baseSt, { tab: 1, noteEdit: { text: 'L2' } }), 1 + i / 60, kact); }
    } finally { Date.now = clock; }
    const kt = k.targets.filter((q) => /^sbkey\|/.test(q.key));
    assert.strictEqual(kt.length, 37 + 2);
    assert.ok(k.targets.some((q) => q.key === 'p96dlg|2'), 'Save');
    assert.ok(!k.targets.some((q) => /^p96tab/.test(q.key)), 'the page under it is not pressable');
});

/* ---------- Now playing (T442) ---------- */
const NP = require(path.join(APP, 'nowplaying'));
test('now playing: metadata by number or by name, the time in ms, the play state as a number or a name', () => {
    assert.deepStrictEqual(NP.metaOf([{ key: 3, value: 'Song' }, { key: 5, value: '' }, { key: 9, value: 'Band' }, { key: 7, value: 'LP' }, { key: 17, value: '/tmp/c.jpg' }]),
        { title: 'Song', artist: 'Band', album: 'LP', cover: '/tmp/c.jpg' });
    assert.deepStrictEqual(NP.metaOf([{ key: 'TITLE', value: 'A\u0000B' }, { key: 'COVER_FILE', value: 'relative.jpg' }]), { title: 'A B', artist: '', album: '', cover: '' });
    assert.deepStrictEqual(NP.metaOf(null), { title: '', artist: '', album: '', cover: '' });
    assert.deepStrictEqual(NP.timeOf({ elapsed: 61000, total: 0 }), { elapsed: 61000, total: null }, 'a stream has no length');
    assert.deepStrictEqual(NP.timeOf({ elapsed: -1, total: 'x' }), { elapsed: null, total: null });
    assert.strictEqual(NP.stateOf(1), 'play'); assert.strictEqual(NP.stateOf(3), 'pause'); assert.strictEqual(NP.stateOf('PLAYER_STATE_PLAY'), 'play');
    assert.strictEqual(NP.stateOf('PLAYER_STATE_PAUSE'), 'pause'); assert.strictEqual(NP.stateOf({ state: 4 }), 'ffwd'); assert.strictEqual(NP.stateOf(undefined), 'unknown');
    assert.strictEqual(NP.clock(65000), '1:05'); assert.strictEqual(NP.clock(3725000), '1:02:05'); assert.strictEqual(NP.clock(null), '--:--');
});
test('now playing: the source that played last shows, its time runs on while it plays and stops at pause', () => {
    let t = 1000;
    const p = new NP.Player(), clockNow = () => t, bt = p.handlers('ExternalDeviceBtA', clockNow), cp = p.handlers('CarPlayMedia', clockNow);
    assert.strictEqual(p.shown(t), null, 'nothing yet');
    bt.currentItemMetadata([{ key: 3, value: 'One' }]); bt.currentItemTime({ elapsed: 10000, total: 200000 }); bt.playerState(1);
    t = 6000;
    let s = p.shown(t);
    assert.strictEqual(s.title, 'One'); assert.strictEqual(s.source, 'Bluetooth'); assert.strictEqual(s.elapsed, 15000);
    bt.playerState(3); t = 60000;
    s = p.shown(t);
    assert.ok(!s.playing && s.state === 'pause'); assert.strictEqual(s.elapsed, 15000, 'paused: the time stands');
    t = 70000; cp.currentItemMetadata([{ key: 3, value: 'Two' }, { key: 5, value: 'Them' }]); cp.playerState(1);
    assert.strictEqual(p.shown(t).title, 'Two', 'the one that plays');
    assert.strictEqual(p.shown(t, (src) => src !== 'CarPlayMedia').title, 'One', 'a source that left is skipped');
    t = 999999999; bt.playerState(1); bt.currentItemTime({ elapsed: 199000, total: 200000 }); t += 9000;
    assert.strictEqual(p.shown(t).elapsed, 200000, 'never past the length');
    assert.deepStrictEqual(NP.coloursOf({ album: 'X', artist: 'Y' }), NP.coloursOf({ album: 'X', artist: 'Y' }), 'the same colours for the same album');
    assert.ok(/^#[0-9a-f]{6}$/.test(NP.coloursOf({ title: '' })[0]));
});
test('now playing: the page draws the song, nothing playing, and a stream; the demo plays', () => {
    assert.strictEqual(P.TABS[5], P.PLAYING_TAB);
    const draw = (playing) => {
        const rec = new Recorder(1600, 520), out = [], text = rec.text.bind(rec);
        rec.text = (s, x, y, z, c, o) => { out.push(String(s)); return text(s, x, y, z, c, o); };
        P.draw(rec, { has: () => false, drives: new M.Drives(), seats: {}, playing: playing }, Object.assign({}, baseSt, { tab: 5 }), 1, ACT);
        return out.join(' | ');
    };
    const d = NP.demo(baseSt.now);
    assert.ok(d.playing && d.title && d.elapsed >= 0 && d.elapsed <= d.total);
    const s = draw(d);
    assert.ok(s.indexOf(d.title) >= 0 && s.indexOf(d.artist) >= 0 && s.indexOf(d.album) >= 0 && s.indexOf(NP.clock(d.total)) >= 0, s);
    assert.ok(draw(null).indexOf('Nothing playing') >= 0);
    const live = draw(Object.assign({}, d, { total: null, playing: false, state: 'pause', elapsed: 5000 }));
    assert.ok(live.indexOf('paused') >= 0 && live.indexOf('0:05') >= 0, live);
});

// the album cover: a 37 x 23 JPEG in four flat colours (red, green, blue, white), as tests/jpeg.test.js has it
const COVER_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAXACUDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5fr8TP9eAoA+h/gZ/ySzS/wDtv/6Pkr5XMv8AfZ/L8kf4D/TX/wCUm8+/7lf/AFCwx1tcJ/K4UAfEH/Cc6t/z723/AHw3/wAVX+n/APxKf4df9BWL/wDA6P8A8oP9fv8AicLxM/6BMH/4Lrf/ADQH/Cc6t/z723/fDf8AxVH/ABKf4df9BWL/APA6P/ygP+JwvEz/AKBMH/4Lrf8AzQfsH/wS1/4Jz/BL9pD9hHwL8aPHHinxVa6prP8Aaf2q30q+to7dfJ1S7gXYslu7DKxKTljyT0HA/lzxF8IOGuHeMsVl2GrVnCHJZylBv3qcJO9qaW7fTY/mvj/hPLvGbi7E8Y53OdPFYrk540Wo017KnCjHlU41JK8acW7zfvNtWVkvoH/hzv8Aszf9Dz47/wDBnZf/ACJXxP8AxDrJP+flT74//IHx3/EA+D/+f9f/AMCp/wDyoP8Ahzv+zN/0PPjv/wAGdl/8iUf8Q6yT/n5U++P/AMgH/EA+D/8An/X/APAqf/yo/nir/XY9cKAP6Gf+CGn/ACi0+F3/AHG//T3f1/CvjJ/ycjHf9wv/AEzTP0LI/wDkV0/n/wClM+s6/MT1goA//9k=', 'base64');
const settle = () => new Promise((ok) => setImmediate(ok));
test('now playing: the cover is read once per song, decoded, and its colours lead the light; a bad one leaves the sleeve', async () => {
    const asked = [];
    let answer = (p) => Promise.resolve(COVER_JPEG);
    const c = new NP.Cover((p, max) => { asked.push(p); assert.strictEqual(max, NP.COVER_MAX_BYTES); return answer(p); });
    const song = { title: 'One', artist: 'Band', album: 'LP', cover: '/tmp/c.jpg' };
    c.want(song); c.want(song); await settle();
    assert.deepStrictEqual(asked, ['/tmp/c.jpg'], 'one read for the song');
    assert.ok(c.img && c.img.w === 37 && c.img.h === 23 && c.img.data.length === 37 * 23 * 4, 'decoded');
    assert.ok(c.img.colours.every((x) => /^#[0-9a-f]{6}$/.test(x)) && c.img.colours[0] !== c.img.colours[1], c.img.colours.join());
    const v1 = c.ver;
    c.want(Object.assign({}, song, { title: 'Two' })); await settle();
    assert.strictEqual(asked.length, 1, 'the next song of the same album keeps its cover');
    c.want({ title: 'Three', artist: 'Band', album: 'LP2', cover: '' });
    assert.ok(c.img === null && c.ver > v1, 'no cover file: no picture');
    answer = () => Promise.resolve(Buffer.from([1, 2, 3, 4]));
    c.want({ title: 'Four', album: 'X', cover: '/tmp/d.jpg' }); await settle();
    assert.ok(c.img === null && /./.test(c.error), 'a damaged file: an error in words');
    answer = () => Promise.resolve({ length: 3 * 1024 * 1024 });
    c.want({ title: 'Five', album: 'Y', cover: '/tmp/e.jpg' }); await settle();
    assert.ok(c.img === null && /2 MB/.test(c.error), c.error);
    answer = () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }));
    c.want({ title: 'Six', album: 'Z', cover: '/tmp/f.jpg' }); await settle();
    assert.ok(c.img === null && /ENOENT/.test(c.error), c.error);
    // a slow read for a song that has gone by then is dropped
    let late;
    answer = () => new Promise((ok) => { late = ok; });
    c.want({ title: 'Seven', album: 'S', cover: '/tmp/g.jpg' });
    answer = () => Promise.resolve(COVER_JPEG);
    c.want({ title: 'Eight', album: 'T', cover: '' });
    late(COVER_JPEG); await settle();
    assert.strictEqual(c.img, null, 'the cover of a song gone by never shows');
    // drawn: the picture goes to the screen as an image, the light in the cover's colours
    c.want(song); await settle();
    const rec = new Recorder(1600, 520);
    P.draw(rec, { has: () => false, drives: new M.Drives(), seats: {}, playing: Object.assign(NP.demo(baseSt.now), { coverImg: c.img }) }, Object.assign({}, baseSt, { tab: 5 }), 1, ACT);
    assert.strictEqual(rec.images.size, 1, 'the cover is drawn');
    const none = new Recorder(1600, 520);
    P.draw(none, { has: () => false, drives: new M.Drives(), seats: {}, playing: NP.demo(baseSt.now) }, Object.assign({}, baseSt, { tab: 5 }), 1, ACT);
    assert.strictEqual(none.images.size, 0, 'no cover: the sleeve');
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
