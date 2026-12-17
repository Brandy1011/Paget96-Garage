// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// lib/units.js (T52): one Units setting for every Garage app; the screen converts, a change made in one app reaches
// the others through each app's own note (its data folder and /tmp).
//   node tests/units.test.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require(path.join(__dirname, '..', 'lib', 'units'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, msg + ': ' + a + ' is not ' + b);

/** A kit-like settings object: get, set (calls the listeners), onChange. */
function settings(initial) {
    const v = Object.assign({}, initial), fns = [];
    return { get: (k) => v[k], set: (k, x) => { v[k] = x; fns.forEach((f) => f(k, x)); }, onChange: (f) => fns.push(f) };
}
/** <root>/apps/<id>/data for two or more apps and a /tmp of their own. */
function folders(ids) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-units-')), tmp = path.join(root, 'tmp'), out = { root: root, tmp: tmp };
    fs.mkdirSync(tmp);
    fs.mkdirSync(path.join(root, 'apps'));
    ids.forEach((id) => { fs.mkdirSync(path.join(root, 'apps', id)); fs.mkdirSync(path.join(root, 'apps', id, 'data')); out[id] = path.join(root, 'apps', id, 'data'); });
    return out;
}

test('converters: metric, metric with psi, imperial', () => {
    const m = U.of('metric'), p = U.of('metric_psi'), i = U.of('imperial');
    assert.strictEqual(m.speed(100), 100); assert.strictEqual(m.speedU, 'km/h'); assert.strictEqual(m.pressU, 'bar'); assert.strictEqual(m.tempU, '°C');
    near(p.press(2.4), 34.81, 'bar to psi'); assert.strictEqual(p.pressU, 'psi'); assert.strictEqual(p.speedU, 'km/h'); assert.strictEqual(p.tempU, '°C');
    near(i.speed(100), 62.14, 'km/h to mph'); near(i.dist(100), 62.14, 'km to mi'); near(i.temp(90), 194, '°C to °F');
    near(i.dtemp(10), 18, 'a difference'); near(i.torque(400), 295.02, 'Nm to lb-ft'); assert.strictEqual(i.pressU, 'psi');
    assert.strictEqual(i.temp(null), null, 'a missing value stays missing');
    assert.strictEqual(U.of('kelvin').value, 'metric', 'an unknown saved value reads as Metric');
    assert.strictEqual(U.of(undefined).value, 'metric');
});

test('the row: Metric the default, three options', () => {
    assert.strictEqual(U.ROW.key, 'units');
    assert.strictEqual(U.ROW.default, 'metric');
    assert.deepStrictEqual(U.ROW.options.map((o) => o[0]), ['metric', 'metric_psi', 'uk', 'imperial']);
    const k = U.of('uk');
    assert.deepStrictEqual([Math.round(k.speed(160.9344)), k.speedU, k.distU, k.temp(20), k.tempU, k.dtemp(5), k.pressU, k.torqueU], [100, 'mph', 'mi', 20, '°C', 5, 'psi', 'lb-ft']);
    // Exhaust's rules: the speed in mph, the temperature left in °C
    const XR = require('../apps/p96_exhaust/rules');
    XR.setUnits(k);
    assert.strictEqual(XR.amountText('speed', 64.37376), '40 mph');
    assert.ok(/°C/.test(XR.amountText('coolant', 50)));
    XR.setUnits(null);
});

test('a change in one app reaches another, through /tmp and through the data folders', () => {
    const f = folders(['p96_health', 'p96_datalog']);
    let t = 1000;
    const now = () => t;
    const sh = settings({ units: 'metric' }), sd = settings({ units: 'metric' });
    U.sync(sh, 'p96_health', f.p96_health, { tmp: f.tmp, now: now, noTimer: true });
    const d = U.sync(sd, 'p96_datalog', f.p96_datalog, { tmp: f.tmp, now: now, noTimer: true });
    t = 2000; sh.set('units', 'imperial');
    assert.ok(fs.existsSync(path.join(f.tmp, 'p96-units-p96_health.json')), 'the /tmp note');
    assert.ok(fs.existsSync(path.join(f.p96_health, U.NOTE)), 'the note in its own folder');
    assert.strictEqual(d.check(), 'imperial');
    assert.strictEqual(sd.get('units'), 'imperial');
    // after a restart (/tmp empty) the data folders still carry it to an app that starts later
    fs.readdirSync(f.tmp).forEach((n) => fs.unlinkSync(path.join(f.tmp, n)));
    fs.mkdirSync(path.join(f.root, 'apps', 'p96_exhaust')); fs.mkdirSync(path.join(f.root, 'apps', 'p96_exhaust', 'data'));
    const se = settings({ units: 'metric' });
    U.sync(se, 'p96_exhaust', path.join(f.root, 'apps', 'p96_exhaust', 'data'), { tmp: f.tmp, now: now, noTimer: true });
    assert.strictEqual(se.get('units'), 'imperial');
});

test('the newest change wins; taking it is not a new change', () => {
    const f = folders(['p96_health', 'p96_datalog']);
    let t = 1000;
    const now = () => t;
    const sh = settings({ units: 'metric' }), sd = settings({ units: 'metric' });
    const h = U.sync(sh, 'p96_health', f.p96_health, { tmp: f.tmp, now: now, noTimer: true });
    const d = U.sync(sd, 'p96_datalog', f.p96_datalog, { tmp: f.tmp, now: now, noTimer: true });
    t = 2000; sh.set('units', 'imperial');
    t = 3000; sd.set('units', 'metric_psi');
    assert.strictEqual(h.check(), 'metric_psi');
    assert.strictEqual(sh.get('units'), 'metric_psi');
    assert.strictEqual(d.check(), null, 'nothing newer for the app that made the change');
    const note = JSON.parse(fs.readFileSync(path.join(f.p96_health, U.NOTE), 'utf8'));
    assert.strictEqual(note.t, 3000, 'kept with the time it was made, not the time it was taken');
});

test('a choice made before the setting was shared counts, but any later change wins', () => {
    const f = folders(['p96_health', 'p96_datalog']);
    let t = 5000;
    const now = () => t;
    const sd = settings({ units: 'imperial' }), sh = settings({ units: 'metric' });
    U.sync(sd, 'p96_datalog', f.p96_datalog, { tmp: f.tmp, now: now, noTimer: true });
    const h = U.sync(sh, 'p96_health', f.p96_health, { tmp: f.tmp, now: now, noTimer: true });
    assert.strictEqual(sh.get('units'), 'imperial', 'Datalog\'s old Imperial reaches Health');
    t = 6000; sh.set('units', 'metric');
    assert.strictEqual(h.check(), null);
    assert.strictEqual(sh.get('units'), 'metric');
});

test('nothing chosen anywhere: nothing written, nothing changed', () => {
    const f = folders(['p96_health']);
    const sh = settings({ units: 'metric' });
    U.sync(sh, 'p96_health', f.p96_health, { tmp: f.tmp, noTimer: true });
    assert.strictEqual(sh.get('units'), 'metric');
    assert.deepStrictEqual(fs.readdirSync(f.tmp), []);
    assert.ok(!fs.existsSync(path.join(f.p96_health, U.NOTE)));
});

test('a broken note is ignored', () => {
    const f = folders(['p96_health']);
    fs.writeFileSync(path.join(f.tmp, 'p96-units-p96_datalog.json'), '{ not json');
    fs.writeFileSync(path.join(f.tmp, 'p96-units-p96_lights.json'), JSON.stringify({ units: 'furlongs', t: 9e12 }));
    const sh = settings({ units: 'metric' });
    U.sync(sh, 'p96_health', f.p96_health, { tmp: f.tmp, noTimer: true });
    assert.strictEqual(sh.get('units'), 'metric');
});

/* ---------- the apps that follow it: Electric, HUD, Lights ---------- */
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));
const { Canvas } = require(path.join(__dirname, '..', 'kit', 'runtime', 'canvas'));
const APPS = path.join(__dirname, '..', 'apps');
/** Every string fn() draws, joined, so a test can read the words on the pages. */
function drawn(fn) {
    const out = [], hooked = [Recorder, Canvas].map((K) => {
        const text0 = K.prototype.text;
        K.prototype.text = function (str) { out.push(String(str)); return text0.apply(this, arguments); };
        return () => { K.prototype.text = text0; };
    });
    try { fn(); } finally { hooked.forEach((undo) => undo()); }
    return out.join(' | ');
}

test('Electric: Imperial shows miles, mph and °F on every page; Metric brings km and °C back', () => {
    const EP = require(path.join(APPS, 'p96_electric', 'pages'));
    assert.ok(EP.APP_ROWS.some((r) => r.key === 'units'), 'the Units row');
    const now = new Date(2026, 11, 2, 18, 30).getTime();
    const words = (units) => drawn(() => {
        ['phev', 'bev'].forEach((kind) => {
            const S = EP.sample(now, kind, true, { units: units });
            EP.tabsFor(S).forEach((tab, i) => EP.draw(new Recorder(1600, 600), S, { page: 'main', tab: i, topic: 0 }, 1.5, EP.NOOP));
        });
    });
    const imp = words('imperial');
    assert.ok(/ mi\b/.test(imp) && /°F/.test(imp) && /mph/.test(imp), 'Imperial: mi, °F, mph');
    assert.ok(!/°C/.test(imp), 'Imperial: no °C');
    const met = words('metric');
    assert.ok(/ km\b/.test(met) && /°C/.test(met) && /km\/h/.test(met) && !/°F/.test(met) && !/mph/.test(met), 'Metric: km, °C, km/h');
});

test('HUD: the frame on the screen and the glass follows Units; the frame itself stays metric', () => {
    const HP = require(path.join(APPS, 'p96_hud', 'pages'));
    assert.ok(HP.APP_ROWS.some((r) => r.key === 'units'), 'the Units row');
    const f = { speed: 100, readouts: [{ label: 'Oil', value: '100', unit: '°C' }, { label: 'Boost', value: '1.0', unit: 'bar' }, { label: 'Speed', value: '161', unit: 'km/h' }, { label: 'Lap', value: '1:40', unit: '' }] };
    const imp = HP.shown(f, 'imperial');
    near(imp.speed, 62.14, 'speed in mph'); assert.strictEqual(imp.speedUnit, 'mph');
    assert.deepStrictEqual(imp.readouts.map((r) => r.value + ' ' + r.unit), ['212 °F', '14.5 psi', '100 mph', '1:40 ']);
    const psi = HP.shown(f, 'metric_psi');
    assert.deepStrictEqual(psi.readouts.map((r) => r.value + ' ' + r.unit), ['100 °C', '14.5 psi', '161 km/h', '1:40 ']);
    assert.strictEqual(HP.shown(f, 'metric'), f, 'Metric: the frame as it is');
    assert.strictEqual(f.readouts[0].unit, '°C', 'the frame itself is not changed');
    const D = require(path.join(APPS, 'p96_hud', 'demo'));
    const w = drawn(() => HP.draw(new Recorder(1600, 600), D.frameAt(2000, {}), { page: 'main', tab: 0, settings: Object.assign({}, HP.DEFAULTS, { units: 'imperial' }), status: 'LIVE', statusColor: 'ok' }, 1,
        { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, nudge() {}, recentre() {}, demoOff() {} }));
    assert.ok(/°F/.test(w) && !/°C/.test(w), 'the HUD page draws °F');
});

test('Lights: the headlights\' temperature in the Strobe notes follows Units; the limit stays 90 °C', () => {
    const LP = require(path.join(APPS, 'p96_lights', 'pages'));
    assert.ok(LP.APP_ROWS.some((r) => r.key === 'units'), 'the Units row');
    const { Strobe } = require(path.join(APPS, 'p96_lights', 'strobe'));
    let units = 'imperial';
    const s = new Strobe({ units: () => units });
    assert.strictEqual(s.deg(90), '194 °F');
    units = 'metric';
    assert.strictEqual(s.deg(90), '90 °C');
    assert.strictEqual(new Strobe({}).deg(95), '95 °C', 'no Units given: °C');
});

test('Exhaust: the flap rules show mph and °F in Imperial; an edit there round-trips and stays metric inside', () => {
    const R = require(path.join(APPS, 'p96_exhaust', 'rules'));
    const speed = { kind: 'speed', op: 'below', value: 40 }, cool = { kind: 'coolant', op: 'below', value: 50 }, egt = { kind: 'egt', op: 'above', value: 400 };
    try {
        R.setUnits(U.of('imperial'));
        assert.strictEqual(R.valueText(speed), '25 mph');
        assert.strictEqual(R.valueText(cool), '122 °F');
        assert.strictEqual(R.valueText(egt), '752 °F');
        assert.strictEqual(R.amountText('egt', 30, true), '54 °F', 'the hysteresis is a difference: no +32');
        assert.strictEqual(R.describe({ action: 'CLOSED', when: speed }), 'Close below 25 mph, back above 31');
        assert.strictEqual(R.amountText('rpm', 3000), '3 000 rpm', 'rpm has no unit to convert');
        // the stepper walks whole mph and °F; the value stored is metric
        const c = { kind: 'speed', op: 'below', value: 40 };
        R.stepCond(c, 1); assert.strictEqual(R.valueText(c), '30 mph'); near(c.value, 48.28, 'stored in km/h');
        R.stepCond(c, 1); assert.strictEqual(R.valueText(c), '35 mph');
        R.stepCond(c, -1); R.stepCond(c, -1); assert.strictEqual(R.valueText(c), '25 mph');
        const back = c.value;
        for (let i = 0; i < 20; i++) { R.stepCond(c, 1); R.stepCond(c, -1); }
        assert.strictEqual(c.value, back, 'twenty steps up and down: no drift');
        const t = { kind: 'coolant', op: 'below', value: 50 };
        R.stepCond(t, 1); assert.strictEqual(R.valueText(t), '130 °F'); near(t.value, 54.44, 'stored in °C');
        R.stepCond(t, -1); assert.strictEqual(R.valueText(t), '120 °F');
        // the rules still decide on the metric value
        assert.ok(R.holds(c, 39, false) && !R.holds(c, 41, false), '25 mph is about 40 km/h');
        R.setUnits(U.of('metric'));
        assert.strictEqual(R.valueText(speed), '40 km/h');
        assert.strictEqual(R.valueText(cool), '50 °C');
        assert.strictEqual(R.amountText('egt', 30, true), '30 °C');
        const m = { kind: 'speed', op: 'below', value: 40 };
        R.stepCond(m, 1); assert.strictEqual(m.value, 45, 'Metric steps as before');
    } finally { R.setUnits(null); }
});

/* ---------- setting rows in the driver's units (T524, F367) ---------- */

test('rowIn: a pressure row in psi, a volume and a price per volume in Imperial, nothing in Metric', () => {
    const E = require(path.join(__dirname, '..', 'lib', 'engine'));
    assert.strictEqual(U.rowIn(E.LIMIT_ROWS.boostMax, 'metric'), null);
    assert.strictEqual(U.rowIn({ key: 'x', type: 'number', unit: 'bar' }, 'imperial'), null, 'no measure: as it is');
    const b = U.rowIn(E.LIMIT_ROWS.boostMax, 'metric_psi');
    assert.strictEqual(b.row.unit, 'psi');
    assert.strictEqual(b.row.step, 1);
    assert.strictEqual(b.row.decimals, 0);
    near(b.row.max, 58.02, 'top of the range');
    assert.strictEqual(b.show(1.5), 22, '1.5 bar (21.8 psi) shown on the 1 psi grid');
    assert.strictEqual(b.show(0), 0, 'Auto stays 0');
    assert.strictEqual(b.store(0), 0);
    near(b.store(22), 1.5168, '22 psi stored in bar');
    const r = U.rowIn(E.LIMIT_ROWS.railMax, 'uk');
    assert.deepStrictEqual(r.row.options.map((o) => o[1]), ['Auto', '2 900 psi', '5 080 psi', '7 250 psi', '29 000 psi', '36 300 psi', '43 500 psi']);
    assert.deepStrictEqual(r.row.options.map((o) => o[0]), E.LIMIT_ROWS.railMax.options.map((o) => o[0]), 'the stored values stay bar');
    assert.strictEqual(r.store(350), 350);
    assert.strictEqual(U.rowIn({ key: 't', type: 'number', min: 30, max: 120, step: 1, unit: 'l', measure: 'vol' }, 'uk'), null, 'the UK keeps litres');
    const t = U.rowIn({ key: 't', type: 'number', default: 60, min: 30, max: 120, step: 1, decimals: 0, unit: 'l', measure: 'vol' }, 'imperial');
    assert.strictEqual(t.row.unit, 'gal');
    near(t.row.default, 15.85, '60 l');
    near(t.store(16), 60.57, '16 gal');
    const p = U.rowIn({ key: 'p', type: 'number', steps: [1.2, 1.4, 1.6], decimals: 2, unit: '/l', measure: 'perVol' }, 'imperial');
    assert.strictEqual(p.row.unit, '/gal');
    assert.strictEqual(p.row.decimals, 2);
    near(p.row.steps[2], 6.06, '1.60 a litre');
    near(p.store(p.row.steps[1]), 1.4, 'a stop comes back to its stored value');
});

test('Settings page: Boost scale and Fuel rail scale show and step in psi, and store bar', () => {
    const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
    const E = require(path.join(__dirname, '..', 'lib', 'engine'));
    const rows = [E.LIMIT_ROWS.boostMax, E.LIMIT_ROWS.railMax, U.ROW];
    const page = (values, got) => {
        const rec = new Recorder(UI.W, UI.H);
        UI.settingsShow('Limits');
        const words = drawn(() => UI.settingsPage(rec, rows.map((r) => Object.assign({ group: 'Limits' }, r)), values, (k, v) => got.push([k, v]), { title: 'Units test' }));
        return { rec, words };
    };
    let got = [], s = page({ units: 'metric_psi', boostMax: 1.5, railMax: 350 }, got);
    assert.ok(/22 psi/.test(s.words), 'Boost scale in psi: ' + s.words);
    assert.ok(/5 080 psi/.test(s.words), 'Fuel rail scale in psi');
    assert.ok(!/1\.50 bar|350 bar/.test(s.words), 'no bar left');
    const plus = s.rec.targets.filter((q) => /set\|boostMax/.test(q.key || ''));
    assert.ok(plus.length >= 2, 'the stepper has its buttons');
    plus[plus.length - 1].run();
    assert.strictEqual(got.length, 1);
    assert.strictEqual(got[0][0], 'boostMax');
    near(got[0][1], 1.5858, '+ on 22 psi gives 23 psi, stored in bar');
    got = [];
    s = page({ units: 'metric', boostMax: 1.5, railMax: 350 }, got);
    assert.ok(/1\.50 bar/.test(s.words) && /350 bar/.test(s.words), 'Metric as before');
});

test('Power (T221, T757): hp by default in any Units; Match speed gives hp with mph and kW with km/h; hp or kW holds', () => {
    assert.strictEqual(U.POWER_ROW.key, 'powerUnit');
    assert.strictEqual(U.POWER_ROW.default, 'hp');
    assert.deepStrictEqual(U.POWER_OPTIONS.map((o) => o[0]), ['match', 'hp', 'kw']);
    // no Power chosen: hp, with km/h too (T757: the Dyno always showed hp)
    assert.strictEqual(U.of('metric').powerU, 'hp');
    near(U.of('metric').power(140), 187.74, 'kW to hp with km/h');
    assert.strictEqual(U.of('imperial').powerU, 'hp');
    near(U.of('imperial').power(140), 187.74, 'kW to hp');
    // Match speed, when picked: kW with km/h
    assert.strictEqual(U.of('metric', 'match').powerU, 'kW');
    assert.strictEqual(U.of('metric', 'match').power(140), 140);
    assert.strictEqual(U.of('uk', 'match').powerU, 'hp', 'mph in the UK: hp');
    assert.strictEqual(U.of('metric_psi', 'match').powerU, 'kW', 'km/h with psi: kW');
    // a choice of its own wins over the speed
    assert.strictEqual(U.of('metric', 'hp').powerU, 'hp');
    near(U.of('metric', 'hp').power(100), 134.10, 'kW to hp in Metric');
    assert.strictEqual(U.of('imperial', 'kw').powerU, 'kW');
    assert.strictEqual(U.of('imperial', 'kw').power(100), 100);
    // a broken saved value is hp; a missing value stays missing
    assert.strictEqual(U.of('metric', 'PS').powerValue, 'hp');
    assert.strictEqual(U.of('metric', 'hp').power(null), null);
    // Units' own converters are as before with a Power choice beside them
    near(U.of('imperial', 'kw').speed(100), 62.14, 'speed untouched');
});

test('Power (T221): a choice made in one app reaches another through its own notes, Units untouched', () => {
    const f = folders(['p96_datalog', 'p96_exhaust']);
    let t = 1000;
    const now = () => t;
    const sa = settings({ units: 'metric', powerUnit: 'match' }), sb = settings({ units: 'metric', powerUnit: 'match' });
    U.POWER.sync(sa, 'p96_datalog', f.p96_datalog, { tmp: f.tmp, now: now, noTimer: true });
    const b = U.POWER.sync(sb, 'p96_exhaust', f.p96_exhaust, { tmp: f.tmp, now: now, noTimer: true });
    t = 2000; sa.set('powerUnit', 'hp');
    assert.ok(fs.existsSync(path.join(f.tmp, 'p96-powerUnit-p96_datalog.json')), 'its own /tmp note');
    assert.ok(!fs.existsSync(path.join(f.tmp, 'p96-units-p96_datalog.json')), 'no Units note for a Power change');
    assert.strictEqual(b.check(), 'hp');
    assert.strictEqual(sb.get('powerUnit'), 'hp');
    assert.strictEqual(sb.get('units'), 'metric');
});

test('Settings page: Power listed by an app sits in All apps beside Units, not in the app\'s own section', () => {
    const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
    const secs = UI.settingsSections([Object.assign({ group: 'Dyno' }, { key: 'x', label: 'X', type: 'bool', default: true }), U.ROW, U.POWER_ROW], [], { title: 'Units test' });
    const all = secs.filter((s) => s.n === 'All apps')[0], own = secs.filter((s) => s.n === 'Dyno')[0];
    assert.deepStrictEqual(all.rows.map((r) => r.key), ['units', 'powerUnit']);
    assert.deepStrictEqual(own.rows.map((r) => r.key), ['x']);
});

test('Units as one set (T245): no choice made is exactly as before', () => {
    ['metric', 'metric_psi', 'uk', 'imperial'].forEach((v) => {
        const a = U.of(v), b = U.of(v, 'hp', { press: 'match', torque: 'match', mix: 'lambda' });
        ['pressU', 'pressD', 'torqueU', 'psi', 'speedU', 'tempU', 'powerU'].forEach((k) => assert.strictEqual(b[k], a[k], v + ' ' + k));
        near(b.press(1.2), a.press(1.2), v + ' press');
        near(b.torque(400), a.torque(400), v + ' torque');
    });
    assert.strictEqual(U.of('metric').pressU, 'bar');
    assert.strictEqual(U.of('metric_psi').pressU, 'psi');
    assert.strictEqual(U.of('uk').torqueU, 'lb-ft');
    assert.strictEqual(U.of('metric').mix(0.85), 0.85);
    assert.strictEqual(U.of('metric').mixU, 'lambda');
});

test('Units as one set (T245): pressure, torque and mixture each hold in any Units', () => {
    const k = U.of('imperial', null, { press: 'kpa', torque: 'nm', mix: 'afr' });
    assert.strictEqual(k.pressU, 'kPa');
    near(k.press(1.2), 120, 'bar to kPa');
    assert.strictEqual(k.pressD, 0);
    assert.strictEqual(k.psi, false);
    assert.strictEqual(k.torqueU, 'Nm');
    assert.strictEqual(k.torque(400), 400);
    assert.strictEqual(k.tempU, '°F', 'Units still sets the rest');
    assert.strictEqual(k.mixU, 'AFR');
    near(k.mix(1), 14.7, 'petrol AFR at lambda 1');
    near(k.mix(0.8, 9.8), 7.84, 'an app passes its own fuel ratio (E85)');
    const m = U.of('metric', null, { press: 'psi', torque: 'lbft' });
    assert.strictEqual(m.pressU, 'psi');
    near(m.press(1), 14.5038, 'bar to psi in Metric');
    assert.strictEqual(m.torqueU, 'lb-ft');
    // broken saved values read as the defaults; missing values stay missing
    const x = U.of('metric', null, { press: 'atm', torque: 'kgm', mix: 'phi' });
    assert.strictEqual(x.pressU, 'bar'); assert.strictEqual(x.torqueU, 'Nm'); assert.strictEqual(x.mixU, 'lambda');
    assert.strictEqual(k.press(null), null); assert.strictEqual(k.mix(undefined), null);
});

test('Units as one set (T245): a limit row follows the Pressure choice; fromSettings reads every choice', () => {
    const row = { key: 'boostMax', type: 'number', measure: 'press', min: 0.5, max: 3, step: 0.05, default: 1.5 };
    const r = U.rowIn(row, 'metric', { press: 'kpa' });
    assert.strictEqual(r.row.unit, 'kPa');
    near(r.store(r.show(1.5)), 1.5, 'kPa round trip to bar');
    assert.strictEqual(U.rowIn(row, 'metric'), null, 'Metric with no choice: as stored');
    const s = settings({ units: 'metric', torqueUnit: 'lbft', pressUnit: 'psi', mixUnit: 'afr', powerUnit: 'hp' });
    const f = U.fromSettings(s);
    assert.strictEqual(f.torqueU, 'lb-ft'); assert.strictEqual(f.pressU, 'psi'); assert.strictEqual(f.mixU, 'AFR'); assert.strictEqual(f.powerU, 'hp');
    assert.strictEqual(U.fromSettings(null).pressU, 'bar');
});

test('Units as one set (T245): a Pressure choice reaches another app through its own notes', () => {
    const f = folders(['p96_datalog', 'p96_health']);
    let t = 1000;
    const now = () => t;
    const sa = settings({ units: 'metric', pressUnit: 'match' }), sb = settings({ units: 'metric', pressUnit: 'match' });
    U.PRESS.sync(sa, 'p96_datalog', f.p96_datalog, { tmp: f.tmp, now: now, noTimer: true });
    const b = U.PRESS.sync(sb, 'p96_health', f.p96_health, { tmp: f.tmp, now: now, noTimer: true });
    t = 2000; sa.set('pressUnit', 'kpa');
    assert.strictEqual(b.check(), 'kpa');
    assert.strictEqual(sb.get('pressUnit'), 'kpa');
    assert.deepStrictEqual(U.CHOICES.map((c) => c.key), ['powerUnit', 'pressUnit', 'torqueUnit', 'mixUnit']);
});

test('Settings page (T245): Pressure, Torque and Mixture listed by an app sit in All apps', () => {
    const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
    const secs = UI.settingsSections([{ key: 'x', label: 'X', type: 'bool', default: true, group: 'Dyno' }, U.ROW, U.PRESS_ROW, U.TORQUE_ROW, U.MIX_ROW], [], { title: 'Units test' });
    const all = secs.filter((s) => s.n === 'All apps')[0];
    assert.deepStrictEqual(all.rows.map((r) => r.key), ['units', 'pressUnit', 'torqueUnit', 'mixUnit']);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
