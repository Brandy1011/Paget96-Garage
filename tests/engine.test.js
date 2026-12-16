// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * lib/engine.js: the engine found from the car's answers (cylinders, one or two engine units, fuel type, AdBlue),
 * the demo cars and what follows from each (filter name, per-cylinder banks, service parts), and the
 * per-cylinder card of lib/ui.js at 3, 4, 6, 8 and 12 cylinders. Plain node, Node 8 compatible:
 *
 *   node tests/engine.test.js
 */
const assert = require('assert');
const path = require('path');
const E = require(path.join(__dirname, '..', 'lib', 'engine'));
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

/** 62 F6 A0 with monitors A1 (catalyst) and cylinders 1..n set. */
function cylReply(n) {
    const b = [0, 0, 0, 0];
    const set = (mid) => { b[(mid - 0xA1) >> 3] |= 0x80 >> ((mid - 0xA1) & 7); };
    set(0xA1);
    for (let i = 0; i < n; i++) set(0xA2 + i);
    return [0x62, 0xF6, 0xA0].concat(b);
}

test('one drive across a hybrid\'s engine stops and start-stop; over after standing still (T47)', () => {
    const MIN = 60000, G = E.DRIVE_GAP_MS;
    // a plug-in hybrid: the engine stops at 60 km/h, the car drives on electric 20 minutes, the engine starts again
    let j = new E.DriveJoin();
    assert.strictEqual(j.started(0), false, 'the first start is a new drive');
    j.speed(10 * MIN, 60); j.stopped(10 * MIN);
    for (let t = 10 * MIN; t <= 30 * MIN; t += 1000) j.speed(t, 60);
    assert.strictEqual(j.ended(30 * MIN), false);
    assert.strictEqual(j.started(30 * MIN), true, 'driving on electric keeps the drive');
    // start-stop: one minute at a light
    j.speed(40 * MIN, 0); j.stopped(40 * MIN);
    for (let t = 40 * MIN; t <= 41 * MIN; t += 1000) j.speed(t, 0);
    assert.strictEqual(j.started(41 * MIN), true, 'a light keeps the drive');
    // parked: standing still longer than the gap ends it, also with speed readings going on
    j.speed(50 * MIN, 0); j.stopped(50 * MIN);
    for (let t = 50 * MIN; t <= 50 * MIN + G; t += 1000) j.speed(t, 0);
    assert.strictEqual(j.ended(50 * MIN + G), true);
    assert.strictEqual(j.started(50 * MIN + G + 1000), false, 'standing still ends the drive');
    // standing in a long jam with the engine off, then driving on electric: a new drive at the next engine start
    j.speed(60 * MIN, 0); j.stopped(60 * MIN);
    for (let t = 60 * MIN; t <= 60 * MIN + G; t += 1000) j.speed(t, 0);
    for (let t = 60 * MIN + G; t <= 70 * MIN; t += 1000) j.speed(t, 40);
    assert.strictEqual(j.started(70 * MIN), false);
    // the car switched off: no speed readings any more, the next start hours later is a new drive
    j.speed(80 * MIN, 0); j.stopped(80 * MIN);
    assert.strictEqual(j.ended(80 * MIN + G - 1000), false);
    assert.strictEqual(j.started(600 * MIN), false);
    // no speed signal at all: the engine off for the gap ends it, a short stop does not
    j = new E.DriveJoin();
    j.started(0); j.stopped(MIN);
    assert.strictEqual(j.started(2 * MIN), true);
    j.stopped(3 * MIN);
    assert.strictEqual(j.started(3 * MIN + G), false);
});

test('cylinder count from the misfire monitor list, never assumed', () => {
    [3, 4, 6, 8, 12].forEach((n) => assert.strictEqual(E.parseCylinders(cylReply(n)), n));
    assert.strictEqual(E.parseCylinders([0x7F, 0x22, 0x31]), 0);
    assert.strictEqual(E.parseCylinders(null), 0);
    assert.strictEqual(E.profile({ fuel: 'petrol' }).cylinders, 0);
});
test('two engine units from the master SGBD index (V8s), one otherwise', () => {
    assert.strictEqual(E.parseIndex([0x62, 0xF1, 0x50, 0x0F, 0x24, 0x2C]), '0F242C');
    assert.ok(E.isTwinIndex('0F242C') && E.isTwinIndex('0F2E00'));
    assert.ok(!E.isTwinIndex('0F1C40'));
});
test('fuel type from OBD 01 51: petrol, diesel, electric, hybrids', () => {
    assert.deepStrictEqual(E.parseFuel([0x41, 0x51, 1]), { fuel: 'petrol', hybrid: false, code: 1 });
    assert.strictEqual(E.parseFuel([0x41, 0x51, 4]).fuel, 'diesel');
    assert.strictEqual(E.parseFuel([0x41, 0x51, 8]).fuel, 'electric');
    assert.ok(E.parseFuel([0x41, 0x51, 17]).hybrid);
    assert.strictEqual(E.parseFuel([0x7F, 0x01, 0x12]), null);
});
test('AdBlue level from OBD 01 85', () => {
    assert.strictEqual(Math.round(E.parseAdBlue([0x41, 0x85, 0x02, 0, 0, 0, 0, 128])), 50);
    assert.strictEqual(E.parseAdBlue([0x41, 0x85, 0]), null);
    // T33: the pressure across the filter (01 7A, 0.01 kPa -> mbar, support bit 0) and a catalyst's temperature (01 3C)
    assert.strictEqual(E.parseFilterDp([0x41, 0x7A, 0x01, 0x00, 0xC8, 0, 0, 0, 0], 0x7A), 20);
    assert.strictEqual(E.parseFilterDp([0x41, 0x7A, 0x00, 0x00, 0xC8], 0x7A), null);
    assert.strictEqual(E.parseFilterDp([0x41, 0x7B, 0x01, 0x00, 0xC8], 0x7A), null);
    assert.strictEqual(E.parseCatTemp([0x41, 0x3C, 0x1B, 0x58], 0x3C), 660);
});
const vinReply = (vin) => [0x62, 0xF1, 0x90].concat(vin.split('').map((c) => c.charCodeAt(0)));
test('engine warnings (T626, I325): steady engine first, at once past a limit, off only after 2 s back inside, never on old data', () => {
    const fs = require('fs'), os = require('os'), path = require('path');
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96ew-')), 'w.json');
    E.shareEngine(fs, { knock: 5, rpm: 3000, lambda: NaN, coolant: 95 }, 1000, f);
    const got = E.engineShare(fs, 1500, f);
    assert.deepStrictEqual(got, { t: 1000, knock: 5, rpm: 3000, coolant: 95 }, 'only numbers are shared');
    assert.strictEqual(E.engineShare(fs, 4000, f), null, 'older than 3 s: none');
    assert.strictEqual(E.engineShare(fs, 1500, f + '.none'), null);
    const w = new E.EngineWarn(), ids = (a) => a.map((x) => x.id);
    const v = (o) => Object.assign({ rpm: 3000, knock: 0.5, lambda: 1, coolant: 95, boost: 1.2, pedal: 80 }, o);
    assert.deepStrictEqual(ids(w.feed(v({ knock: 6 }), 0)), [], 'not steady yet');
    assert.deepStrictEqual(ids(w.feed(v({ knock: 6 }), 4999)), []);
    assert.deepStrictEqual(ids(w.feed(v({ knock: 6, coolant: 120 }), 5000)), ['knock', 'coolant'], 'priority order');
    assert.deepStrictEqual(ids(w.feed(v({ knock: 4 }), 5100)), ['knock', 'coolant'], 'knock under the limit but not back inside the margin; coolant back, waiting its 2 s');
    assert.deepStrictEqual(ids(w.feed(v({ knock: 3 }), 5200)), ['knock', 'coolant']);
    assert.deepStrictEqual(ids(w.feed(v({ knock: 3 }), 7199)), ['knock']);
    assert.deepStrictEqual(ids(w.feed(v({ knock: 3 }), 7200)), [], 'off after 2 s inside');
    assert.deepStrictEqual(ids(w.feed(v({ lambda: 1.4, pedal: 20 }), 7300)), [], 'mixture not judged under 50 percent pedal');
    assert.deepStrictEqual(ids(w.feed(v({ lambda: 1.4 }), 7400)), ['mixture']);
    assert.deepStrictEqual(ids(w.feed(v({ lambda: undefined }), 7500)), [], 'a value not sent: its alert goes');
    assert.deepStrictEqual(ids(w.feed(null, 7600)), [], 'no feed');
    assert.deepStrictEqual(ids(w.feed(v({ boost: 2.3 }), 7700)), [], 'the stop reset the steady wait');
    assert.deepStrictEqual(ids(w.feed(v({ boost: 2.3 }), 12700)), ['boost']);
    assert.deepStrictEqual(ids(w.feed(v({ boost: 2.3, rpm: 700 }), 12800)), [], 'idle: nothing judged');
});
test('the model gated red line (T624, I352): only named M models, the car\'s own figure never above their nominal one', () => {
    const six = { fuel: 'petrol', cylinders: 6, units: 1 };
    assert.strictEqual(E.revScale(E.profile(Object.assign({ typeVehicle: 58 }, six))).redline, 7600);    // F82, S55
    assert.strictEqual(E.revScale(E.profile(Object.assign({ typeVehicle: 122 }, six))).redline, 7200);   // G82, S58
    assert.strictEqual(E.revScale(E.profile(Object.assign({ typeVehicle: 12 }, six))).redline, 7000);    // another model: as before
    assert.strictEqual(E.revScale(E.profile(six)).redline, 7000);
    assert.strictEqual(E.revScale(E.profile(Object.assign({ typeVehicle: 58, redline: 7000 }, six))).redline, 7000);   // a figure given wins
    assert.strictEqual(E.modelRedline({ typeVehicle: 121 }), 7200);
    assert.strictEqual(E.carRedline(144, 122), 7200);
    assert.strictEqual(E.carRedline(163, 122), null, 'their G82 sent 8150 against 7200');
    assert.strictEqual(E.carRedline(140, 12), null, 'not a named model');
    assert.strictEqual(E.carRedline(40, 58), null, 'under 4000 rpm');
    assert.strictEqual(E.carRedline(NaN, 58), null);
    assert.strictEqual(E.carRedline(null, 58), null);
});
test('a V8\'s redline (F210): N63 6500, M 7200, from the index or the VIN maker code; only the code is kept', async () => {
    assert.strictEqual(E.parseMaker(vinReply('WBS83CH0X0CE12345')), 'WBS');
    assert.strictEqual(E.parseMaker([0x62, 0xF1, 0x90, 0x57, 0x42, 0x53]), null);
    assert.strictEqual(E.parseMaker([0x7F, 0x22, 0x31]), null);
    const red = (f) => E.revScale(E.profile(f)).redline;
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F1A20' }), 6500);   // N63TU
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F1A10' }), 7200);   // S63TU
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F242C', maker: 'WBA' }), 6500);
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F242C', maker: 'WBS' }), 7200);
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F242C', maker: '5YM' }), 7200);   // not known: as before
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F242C' }), 7200);
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 6, units: 1, index: '0F2850', maker: 'WBA' }), 7000);   // not a V8: no change
    assert.strictEqual(E.limits(E.profile({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F242C', maker: 'WBA' })).redline, 6500);
    assert.strictEqual(red({ fuel: 'petrol', cylinders: 8, units: 2, index: '0F1A20', redline: 7000 }), 7000);   // a figure given wins
    // the detector asks the VIN only on a V8 whose index does not say, and keeps only its maker code
    const asked = [];
    const answers = { '01 51': [0x41, 0x51, 1], '22 F1 50': [0x62, 0xF1, 0x50, 0x0F, 0x24, 0x2C], '22 F6 A0': cylReply(8), '22 F1 90': vinReply('WBA21EF0X0CF12345') };
    const link = { physical: (addr, sid, data) => { const k = [sid].concat(data).map((b) => ('0' + b.toString(16).toUpperCase()).slice(-2)).join(' '); asked.push(addr.toString(16) + ' ' + k); return Promise.resolve(answers[k] || null); } };
    let kept = null;
    const p = await new E.Detector(link, { get: () => null, set: (f) => { kept = JSON.parse(JSON.stringify(f)); } }).run();
    assert.deepStrictEqual(asked, ['12 01 51', '12 22 F1 50', '12 22 F6 A0', '12 22 F1 90']);
    assert.strictEqual(kept.maker, 'WBA'); assert.ok(JSON.stringify(kept).indexOf('F12345') < 0, 'the VIN is kept');
    assert.strictEqual(E.revScale(p).redline, 6500);
    asked.length = 0;
    await new E.Detector(link, { get: () => kept, set: () => {} }).run();
    assert.deepStrictEqual(asked, []);
    // the N63TU's own index: no VIN asked; a six: no VIN asked
    asked.length = 0; answers['22 F1 50'] = [0x62, 0xF1, 0x50, 0x0F, 0x1A, 0x20];
    await new E.Detector(link, null).run();
    assert.ok(asked.indexOf('12 22 F1 90') < 0);
    asked.length = 0; answers['22 F1 50'] = [0x62, 0xF1, 0x50, 0x0F, 0x28, 0x50]; answers['22 F6 A0'] = cylReply(6);
    await new E.Detector(link, null).run();
    assert.ok(asked.indexOf('12 22 F1 90') < 0);
});
test('the detector asks fuel, index and cylinders once, keeps them, and reads nothing else', async () => {
    const asked = [];
    const answers = { '01 51': [0x41, 0x51, 1], '22 F1 50': [0x62, 0xF1, 0x50, 0x0F, 0x1A, 0x10], '22 F6 A0': cylReply(8) };
    const link = { physical: (addr, sid, data) => { const k = [sid].concat(data).map((b) => ('0' + b.toString(16).toUpperCase()).slice(-2)).join(' '); asked.push(addr.toString(16) + ' ' + k); return Promise.resolve(answers[k] || null); } };
    let kept = null;
    const d = new E.Detector(link, { get: () => null, set: (f) => { kept = JSON.parse(JSON.stringify(f)); } });
    const p = await d.run();
    assert.deepStrictEqual(asked, ['12 01 51', '12 22 F1 50', '12 22 F6 A0']);
    assert.strictEqual(p.cylinders, 8); assert.strictEqual(p.banks, 2); assert.strictEqual(p.units, 2); assert.strictEqual(p.perBank, 4);
    assert.strictEqual(p.turbos, 2); assert.strictEqual(p.flapCmd, '611E'); assert.ok(p.ignition && p.knock);
    assert.strictEqual(kept.cylinders, 8);
    // a second start knows it all and sends nothing
    const again = new E.Detector(link, { get: () => kept, set: () => {} });
    asked.length = 0;
    await again.run();
    assert.deepStrictEqual(asked, []);
});
test('a car that does not answer stays not known (pages hide), never a B48', async () => {
    const d = new E.Detector({ physical: () => Promise.resolve(null) }, null);
    const p = await d.run();
    assert.strictEqual(p.cylinders, 0); assert.strictEqual(p.fuel, null); assert.deepStrictEqual(E.cylinderBanks(p), []);
});
test('every demo car: the layout its pages use', () => {
    const want = {
        b48: [4, 1, 1, 'OPF', false, true], b58: [6, 1, 1, 'OPF', false, true], s58: [6, 1, 2, 'OPF', false, true],
        s63: [8, 2, 2, 'OPF', false, true], b57: [6, 1, 1, 'DPF', true, false], phev: [4, 1, 1, 'OPF', false, true], ev: [0, 0, 0, 'filter', false, false],
    };
    E.DEMO_CARS.forEach((c) => {
        const p = E.demoCar(c.id), w = want[c.id];
        assert.deepStrictEqual([p.cylinders, p.banks, p.turbos, E.filterName(p), p.scr, p.ignition], w, c.id);
    });
    assert.ok(E.demoCar('ev').engine === false && E.demoCar('phev').hybrid);
    assert.strictEqual(E.demoCar('nope').id, 'b48');
});
test('per-cylinder banks: one row inline, bank 1 and bank 2 on a V8', () => {
    assert.deepStrictEqual(E.cylinderBanks(E.demoCar('b48')), [{ bank: 1, cylinders: [1, 2, 3, 4] }]);
    assert.deepStrictEqual(E.cylinderBanks(E.demoCar('b58'))[0].cylinders, [1, 2, 3, 4, 5, 6]);
    assert.deepStrictEqual(E.cylinderBanks(E.demoCar('s63')), [{ bank: 1, cylinders: [1, 2, 3, 4] }, { bank: 2, cylinders: [5, 6, 7, 8] }]);
    assert.deepStrictEqual(E.cylinderBanks(E.profile({ fuel: 'petrol', cylinders: 3 }))[0].cylinders, [1, 2, 3]);
    assert.deepStrictEqual(E.cylinderBanks(E.demoCar('ev')), []);
});
test('service parts: spark plugs on a petrol, glow plugs and AdBlue on a diesel, none on an EV', () => {
    assert.ok(E.engineParts(E.demoCar('b48')).indexOf('Spark plugs') >= 0);
    const d = E.engineParts(E.demoCar('b57'));
    assert.ok(d.indexOf('Glow plugs') >= 0 && d.indexOf('AdBlue') >= 0 && d.indexOf('Spark plugs') < 0);
    assert.deepStrictEqual(E.engineParts(E.demoCar('ev')), []);
});
test('the per-cylinder card fits 3, 4, 6, 8 and 12 cylinders inside its card', () => {
    [3, 4, 6, 8, 12].forEach((n) => {
        const p = E.profile({ fuel: 'petrol', cylinders: n, units: n === 8 ? 2 : 1, banks: n >= 8 ? 2 : 1 });
        const values = {};
        for (let c = 1; c <= n; c++) values[c] = c * 3;
        const rec = new Recorder(UI.W, UI.H), texts = [], orig = rec.text.bind(rec);
        rec.text = function (str, tx, ty) { texts.push({ s: str, x: tx, y: ty }); return orig.apply(null, arguments); };
        const x = 28, y = 112, w = 760, h = 300;
        UI.cylinders(rec, x, y, w, h, { label: 'Test', banks: E.cylinderBanks(p), values: values, lo: 0, hi: 40, unit: 'x' });
        const words = rec.words();
        assert.ok(words.length > 0);
        // every number and label drawn lies inside the card
        assert.ok(texts.length >= 2 * n, 'a number and a label per cylinder');
        const bad = texts.filter((q) => q.x < x || q.x > x + w || q.y < y || q.y > y + h);
        assert.deepStrictEqual(bad, [], n + ' cylinders');
    });
});

test('engineTemp: raw minus 48, out of range is no value (F307)', () => {
    assert.strictEqual(E.engineTemp(138, 'coolant'), 90);
    assert.strictEqual(E.engineTemp(8, 'coolant'), -40);
    assert.strictEqual(E.engineTemp(208, 'coolant'), 160);
    assert.strictEqual(E.engineTemp(209, 'coolant'), null);
    assert.strictEqual(E.engineTemp(218, 'oil'), 170);
    assert.strictEqual(E.engineTemp(219, 'oil'), null);
    assert.strictEqual(E.engineTemp(254, 'coolant'), null, 'raw 254 is not 206 C');
    assert.strictEqual(E.engineTemp(254, 'oil'), null);
    assert.strictEqual(E.engineTemp(255, 'oil'), null);
    assert.strictEqual(E.engineTemp(0, 'coolant'), null);
    assert.strictEqual(E.engineTemp(undefined, 'oil'), null);
    assert.strictEqual(E.engineTemp(NaN, 'oil'), null);
});

(async function () {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
{
    const En = require('../lib/engine');
    assert.deepStrictEqual([0, 412, 4092, 4093, 4094, 4095, null].map(En.rangeKm), [0, 412, 4092, null, null, null, null], 'the cluster\' range: 4093 to 4095 say none');
    console.log('ok   the cluster\' range');
    const avg = [0, 74, 1999, 2000, 2093, 65534, 65535, -1, null].map(En.fuelAvgL100).map((x) => (x == null ? x : Math.round(x * 10) / 10));
    assert.deepStrictEqual(avg, [0, 7.4, 199.9, null, null, null, null, null, null], 'the cluster\' average consumption: 2093 and up say none (F358)');
    console.log('ok   the cluster\' average consumption');
}
