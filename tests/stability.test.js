// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog's DSC and DTC buttons (T138): off sends nothing, only the DSC member, standing still, DSC on always.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { Stability, SETTING, request, check, modeOf, line, RESULTS } = require(path.join(APP, 'stability'));
const { Model, APP_ROWS } = require(path.join(APP, 'model'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
const spec = require(path.join(APP, 'app.json'));
const KEY = 'operationModeTractionDSC', TPMS = 'de.bmw.infotainment.vehicle.TPMS', FES = 'de.bmw.infotainment.drivingexcitement.FES';
const st = (x) => ({ displayStatusDSC2: x });

function rig(o) {
    o = o || {};
    const r = { t: 1000000, on: true, demo: false, speed: 0, age: 0, sent: [], changes: 0 };
    r.s = new Stability({ log: { info() {}, warn() {} }, on: () => r.on, demo: () => r.demo, car: () => (r.speed === null ? null : { speed: r.speed, t: r.t - r.age }),
        write: (v) => { if (o.nolink) return null; r.sent.push(v[KEY]); check(v); return o.refuse ? Promise.reject(new Error('no')) : Promise.resolve(); }, onChange: () => { r.changes++; } });
    r.press = (k) => { r.s.press(k, r.t); return r; };
    r.car = (x) => { r.s.state(st(x), r.t); return r; };
    r.wait = (ms) => { for (let i = 0; i < ms; i += 500) { r.t += 500; r.s.tick(r.t); } return r; };
    return r;
}
const tests = [];
const test = (n, f) => tests.push([n, f]);

test('off by default, in the rows and in app.json, with the signals it needs and no more access', () => {
    assert.strictEqual(APP_ROWS.find((x) => x.key === SETTING).default, false);
    assert.strictEqual(spec.settings.find((x) => x.key === SETTING).default, false);
    assert.strictEqual(spec.signals[TPMS].chassisControl, 'w'); assert.strictEqual(spec.signals[FES].statusDSCSwitchHMI, 'rs');
});
test('the message asks for the DSC mode and nothing else', () => {
    ['on', 'dtc', 'off'].forEach((k) => { const r = request(k); check(r); assert.strictEqual(Object.keys(r).length, 8); });
    const bad = (f) => { const r = request('on'); f(r); assert.throws(() => check(r)); };
    bad((r) => { r.operationTyrePressureControl = 'RDC_S_RPA_SETZEN'; }); bad((r) => { r.operationIDRSelection = 'AUTOMATISCHE_AUSWAHL'; });
    bad((r) => { r.more = 1; }); bad((r) => { delete r.statusIDRMessageCenter; }); bad((r) => { r[KEY] = 'SIGNAL_UNGUELTIG'; }); bad((r) => { r[KEY] = 1; });
});
test('what the car says', () => {
    assert.deepStrictEqual(['DSC_EIN', 'DSC_AUS', 'TRAKTIONSMODUS_EIN', 'ANFAHRHILFE_AKTIV', 0, 1, 2, 4, 15, 'SIGNAL_UNGUELTIG', undefined, 'toString'].map((x) => modeOf(st(x))),
        ['on', 'off', 'dtc', 'dtc', 'on', 'off', 'dtc', 'dtc', null, null, null, null]);
    assert.strictEqual(modeOf(null), null); assert.strictEqual(modeOf(st({ name: 'DSC_AUS', value: 1 })), 'off');
});
test('the setting off: nothing is sent', () => {
    const r = rig(); r.on = false; r.car('DSC_AUS').press('on').press('dtc').press('off').press('off').wait(10000);
    assert.deepStrictEqual(r.sent, []);
});
test('nothing by itself, whatever the car does', () => {
    const r = rig().car('DSC_EIN').wait(5000).car('DSC_AUS').wait(5000).car('TRAKTIONSMODUS_EIN').wait(60000); assert.deepStrictEqual(r.sent, []);
});
test('DTC with one press, DSC off with two within 5 s', () => {
    const r = rig().car('DSC_EIN').press('dtc'); assert.deepStrictEqual(r.sent, ['TRAKTIONSMODUS_EINSCHALTEN']);
    r.car('TRAKTIONSMODUS_EIN').press('off'); assert.strictEqual(r.sent.length, 1); assert(r.s.view(r.t).armed);
    r.wait(5500).press('off'); assert.strictEqual(r.sent.length, 1, 'too late: the first press again');
    r.press('off'); assert.deepStrictEqual(r.sent.slice(1), ['DSC_AUSSCHALTEN']);
    assert.strictEqual(r.s.view(r.t).mode, 'dtc', 'shown only once the car says so');
    r.car('DSC_AUS'); assert.strictEqual(r.s.view(r.t).mode, 'off'); assert.strictEqual(r.s.view(r.t).text, '');
});
test('moving, or a speed that is old or missing: no DTC and no DSC off, but DSC on', () => {
    [(r) => { r.speed = 3; }, (r) => { r.speed = 0.6; }, (r) => { r.age = 1500; }, (r) => { r.speed = null; }, (r) => { r.speed = undefined; }, (r) => { r.speed = NaN; }, (r) => { r.speed = -1; }].forEach((f, i) => {
        const r = rig().car('DSC_AUS'); f(r);
        r.press('dtc').press('off').press('off'); assert.deepStrictEqual(r.sent, [], 'case ' + i);
        r.press('on'); assert.deepStrictEqual(r.sent, ['DSC_EINSCHALTEN'], 'case ' + i);
    });
    const r = rig().car('DSC_EIN').press('off'); r.speed = 5; r.press('off'); assert.deepStrictEqual(r.sent, [], 'it moved off between the two presses');
    r.speed = 0; r.press('off'); assert.deepStrictEqual(r.sent, [], 'and the first press is gone');
});
test('main.js gives the speed its own time, and asks a standing car again on the Drift page (F275)', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = src.indexOf('new DS.Stability('), wire = src.slice(at, src.indexOf('});', at));
    assert(/car: \(\) => \(\{ speed: L\.speed, t: car && car\.at \? car\.at\.speed : null \}\)/.test(wire), 'the time of the speed itself, not of the last sample');
    assert(!/t: L\.speedT/.test(wire), 'a fresh rpm sample must not make an old speed fresh');
    assert(/m\.ui\.page === 'Drift' &&\s*m\.setting\(DS\.SETTING\) === true && t - dsAsked >= 1000\) \{ dsAsked = t; car\.refresh\(\); \}/.test(src), 'asked once a second while the buttons show');
});
test('a car that does not say how its DSC stands: only DSC on', () => {
    const r = rig().press('dtc').press('off').press('off'); assert.deepStrictEqual(r.sent, []);
    r.press('on'); assert.deepStrictEqual(r.sent, ['DSC_EINSCHALTEN']);
});
test('a car that does not follow is told so once and not asked again', () => {
    const r = rig().car('DSC_EIN').press('dtc').press('dtc').wait(60000); assert.strictEqual(r.sent.length, 1);
    const q = rig().car('DSC_EIN').press('dtc').wait(4500); assert(/did not follow/.test(q.s.view(q.t).text)); assert(q.s.view(q.t).bad);
});
test('DSC on goes out while another request waits', () => {
    const r = rig().car('DSC_EIN').press('dtc').press('on'); assert.deepStrictEqual(r.sent, ['TRAKTIONSMODUS_EINSCHALTEN', 'DSC_EINSCHALTEN']);
});
test('refused, or no link: said, nothing thrown', async () => {
    const r = rig({ refuse: true }).car('DSC_EIN').press('dtc'); await new Promise((f) => setImmediate(f));
    assert(/DSC button/.test(r.s.msg.text)); assert.strictEqual(r.s.ask, null);
    const q = rig({ nolink: true }).car('DSC_EIN').press('dtc'); assert(/DSC button/.test(q.s.msg.text));
});
test('every write leaves pasteable log lines: an attempt number and one result class each (T270)', async () => {
    const logged = [], log = { info: (s) => logged.push(s), warn: (s) => logged.push(s) };
    const mk = (o) => { const r = rig(o); r.s.o.log = log; return r; };
    const r = mk().car('DSC_EIN').press('dtc'); await new Promise((f) => setImmediate(f)); r.car('TRAKTIONSMODUS_EIN');
    mk({ refuse: true }).car('DSC_EIN').press('dtc'); await new Promise((f) => setImmediate(f));
    mk({ nolink: true }).car('DSC_EIN').press('dtc');
    mk().car('DSC_EIN').press('dtc').wait(4500);
    const q = mk().car('DSC_EIN'); q.speed = 20; q.press('dtc');
    const res = logged.filter((s) => /^dsc #\d+ /.test(s)).map((s) => s.replace(/^dsc #\d+ ([a-z-]+).*$/, '$1'));
    assert.deepStrictEqual(res, ['asked', 'taken', 'followed', 'asked', 'refused', 'asked', 'no-link', 'asked', 'no-answer', 'blocked']);
    res.forEach((x) => assert(x === 'asked' || RESULTS.indexOf(x) >= 0, x));
    assert(logged.indexOf('dsc #1 asked: TRAKTIONSMODUS_EINSCHALTEN, it was on') >= 0, logged.join('\n'));
    assert.strictEqual(line(3, 'taken'), 'dsc #3 taken');
    assert(!logged.some((s) => /\d{1,3}\.\d{4,}|WBA|WBS|VIN/i.test(s)), 'no position and no VIN');
});
test('the demo: the buttons work, nothing is sent', () => {
    const r = rig(); r.demo = true; r.press('dtc'); assert.strictEqual(r.s.mode, 'dtc'); r.press('off').press('off'); assert.strictEqual(r.s.mode, 'off'); assert.deepStrictEqual(r.sent, []);
});
test('the page: one button that asks first, then the three; the settings row asks too', () => {
    const P = require(path.join(APP, 'pages')), vals = { demo: 'on', demoCar: 'b48' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
    m.ds = new Stability({ log: { info() {}, warn() {} }, demo: () => true, on: () => vals[SETTING] === true, write: () => { throw new Error('sent'); }, car: () => null });
    let T = Date.now(); for (let i = 0; i < 40; i++) { T += 50; m.tick(T); }
    m.ui.page = 'Drift';
    const keys = () => { const cv = new Recorder(); P.draw(cv, m, 1); return cv.targets; };
    const tap = (k) => { const q = keys().filter((x) => x.key === 'p96button|' + k)[0]; assert(q, k); q.run(); };
    assert(!keys().some((q) => q.key === 'p96button|dlddscoff')); tap('dlddsc');
    assert.strictEqual(m.ui.dwarn, true); assert.strictEqual(vals[SETTING], undefined, 'not on before the warning is confirmed'); keys();
    m.ui.dwarn = false; vals[SETTING] = true;
    tap('dlddscdtc'); assert.strictEqual(m.ds.mode, 'dtc'); tap('dlddscoff'); tap('dlddscoff'); assert.strictEqual(m.ds.mode, 'off'); tap('dlddscon'); assert.strictEqual(m.ds.mode, 'on');
});

(async () => {
    let failed = 0;
    for (const q of tests) { try { await q[1](); console.log('ok   ' + q[0]); } catch (e) { failed++; console.log('FAIL ' + q[0] + '\n     ' + (e && e.stack)); } }
    process.exit(failed ? 1 : 0);
})();
