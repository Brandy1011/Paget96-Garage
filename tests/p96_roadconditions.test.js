// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';   // these tests check the page's own tab bar (the header menu is off)
/**
 * Road Conditions' tests: the shared ice rule, the 30 minutes kept in memory, which stretches count as straight, the
 * trend, the side wind estimate, the words, and every page drawn with and without values. Plain node, Node 8 compatible:
 *
 *   node tests/p96_roadconditions.test.js
 */
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const Ice = require(path.join(ROOT, 'lib', 'ice'));
const M = require(path.join(ROOT, 'apps', 'p96_roadconditions', 'model'));
const P = require(path.join(ROOT, 'apps', 'p96_roadconditions', 'pages'));
const SPEC = require(path.join(ROOT, 'apps', 'p96_roadconditions', 'app.json'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
require(path.join(ROOT, 'lib', 'cartime')).source('system');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const T0 = Math.floor(new Date(2026, 11, 5, 22, 0, 0).getTime() / 30000) * 30000;
const MIN = 60000;
/** Seconds of driving into a tracker; f(i) gives the sample. Returns the time of the last one. */
function drive(tr, t, sec, f) { for (let i = 0; i < sec; i++) tr.sample(t + i * 1000, f(i)); return t + (sec - 1) * 1000; }
const swing = (a) => (i) => ({ outside: 5, speed: 110, steer: i % 2 ? a : -a, lat: i % 2 ? 0.01 : -0.01 });
const vals = (o) => { const v = Object.assign({ temps: [], points: [] }, o); v.has = (k) => v[k] !== undefined && v[k] !== null; return v; };
const temps = (from, to, min, end) => { const l = [], n = min * 2; for (let i = 0; i <= n; i++) l.push({ t: end - (n - i) * 30000, c: from + (to - from) * i / n }); return l; };
const pts = (o, n, end) => { const l = []; for (let i = n - 1; i >= 0; i--) l.push(Object.assign({ t: end - i * M.WIN, straight: true, steerSd: null, latSd: null }, o)); return l; };

/* ---------- ice ---------- */
test('ice rule: 3 °C and below possible, 0 and below likely, an app\'s own line, no number no word', () => {
    assert.strictEqual(Ice.LINE, 3);
    assert.deepStrictEqual([3.5, 3, 0.5, 0, -4].map((t) => Ice.risk(t)), ['none', 'possible', 'possible', 'likely', 'likely']);
    assert.strictEqual(Ice.risk(2.5, 2), 'none');
    assert.deepStrictEqual([[1, 1], [1.5, 1], [0.5, 0], [0, 0], [0, '0']].map((q) => Ice.risk(q[0], q[1])), ['possible', 'none', 'none', 'likely', 'likely']);
    assert.strictEqual(Ice.risk(6, 6), 'possible');
    assert.strictEqual(Ice.risk(6, '6'), 'possible');
    [null, undefined, NaN, '2'].forEach((t) => assert.strictEqual(Ice.risk(t), null));
});

/* ---------- the tracker ---------- */
test('tracker: a temperature every 30 s, a point every 10 s, both on the clock\'s grid', () => {
    const tr = new M.Tracker();
    drive(tr, T0, 121, swing(1));
    assert.deepStrictEqual(tr.temps.map((x) => x.t - T0), [0, 30000, 60000, 90000, 120000]);
    assert.strictEqual(tr.points.length, 12);
    tr.points.forEach((p) => { assert.strictEqual(p.t % M.WIN, 0); assert.ok(p.straight); assert.ok(Math.abs(p.steerSd - 1) < 1e-9); });
});
test('tracker: no more than 30 minutes are kept', () => {
    const tr = new M.Tracker();
    drive(tr, T0, 45 * 60, swing(1));
    assert.strictEqual(tr.temps.length, M.KEEP / M.TEMP_MS);
    assert.ok(tr.points.length <= M.KEEP / M.WIN && tr.points.length >= M.KEEP / M.WIN - 1, String(tr.points.length));
});
test('tracker: a pause drops the open 10 seconds, the clock set back starts again', () => {
    const tr = new M.Tracker();
    const t = drive(tr, T0, 25, swing(1));
    assert.strictEqual(tr.points.length, 2);
    tr.sample(t + 8000, swing(1)(0));
    assert.strictEqual(tr.points.length, 2);
    tr.sample(T0 - 3600000, swing(1)(0));
    assert.strictEqual(tr.points.length, 0);
    assert.strictEqual(tr.temps.length, 1);
});
test('tracker: no outside temperature, no reading made up', () => {
    const tr = new M.Tracker();
    drive(tr, T0, 90, () => ({ outside: null, speed: null, steer: null, lat: null }));
    assert.strictEqual(tr.temps.length, 0);
    assert.ok(tr.points.every((p) => !p.straight && p.steerSd === null && p.latSd === null));
});
test('straight: fast enough and no curve; with only the steering angle a tighter limit', () => {
    const one = (f) => { const tr = new M.Tracker(); drive(tr, T0, 11, f); return tr.points[0].straight; };
    const s = (o) => () => Object.assign({ outside: 5, speed: 110, steer: 1, lat: 0.01 }, o);
    assert.strictEqual(one(s({})), true);
    assert.strictEqual(one(s({ speed: 79 })), false);
    assert.strictEqual(one(s({ speed: null })), false);
    assert.strictEqual(one(s({ lat: 0.1 })), false);
    assert.strictEqual(one(s({ steer: 12 })), false);
    assert.strictEqual(one(s({ steer: 5 })), true);
    assert.strictEqual(one(s({ steer: 5, lat: null })), false);
    assert.strictEqual(one(s({ steer: 2, lat: null })), true);
    assert.strictEqual(one(s({ steer: null })), true);
    assert.strictEqual(one(s({ steer: null, lat: null })), false);
});

/* ---------- the trend ---------- */
test('trend: the change and the minutes it covers, nothing under 10 minutes, old or full of holes', () => {
    const r = M.trend(temps(7, 5, 12, T0), T0);
    assert.ok(Math.abs(r.d + 2) < 1e-9); assert.strictEqual(r.min, 12);
    assert.strictEqual(M.trend(temps(7, 5, 9, T0), T0), null);
    assert.strictEqual(M.trend([], T0), null);
    assert.strictEqual(M.trend(temps(7, 5, 12, T0), T0 + 5 * MIN), null);
    assert.strictEqual(M.trend([{ t: T0 - 20 * MIN, c: 7 }, { t: T0, c: 3 }], T0), null);
});

/* ---------- the side wind ---------- */
test('wind: steady, breezy, gusty from the largest of the last 2 minutes, else not known', () => {
    const w = (v) => M.wind(pts({ steerSd: v }, 6, T0), T0).state;
    assert.deepStrictEqual([1, 1.5, 2.9, 3].map(w), ['calm', 'breezy', 'breezy', 'gusty']);
    assert.strictEqual(M.wind([], T0).state, 'unknown');
    assert.strictEqual(M.wind(pts({ steerSd: 4 }, 6, T0), T0 + 5 * MIN).state, 'unknown');
    assert.strictEqual(M.wind(pts({ steerSd: 4, straight: false }, 6, T0), T0).state, 'unknown');
});
test('wind: a car without the steering angle goes by its sideways movement', () => {
    const l = pts({ latSd: 0.05 }, 6, T0), w = M.wind(l, T0), s = M.windStats(l);
    assert.strictEqual(w.by, 'lat'); assert.strictEqual(w.state, 'gusty');
    assert.strictEqual(s.fastMin, 1); assert.strictEqual(s.gustyMin, 1); assert.strictEqual(s.worst, 0.05);
    assert.ok(/sideways movement/.test(P.evaluate(vals({ outside: 10, points: l }), T0, {}).wd.why));
});
test('charts: a pause or a curve is a gap, every run its own line', () => {
    const l = temps(5, 5, 3, T0 - 10 * MIN).concat(temps(4, 4, 2, T0));
    const r = M.runs(l, T0, M.TEMP_MS, (x) => x.c);
    assert.deepStrictEqual(r.map((a) => a.filter((x) => x !== null).length), [7, 5]);
    r.forEach((a) => assert.strictEqual(a.length, M.KEEP / M.TEMP_MS));
    assert.strictEqual(r[1][r[1].length - 1], 4);
    assert.deepStrictEqual(M.runs([], T0, M.WIN, (x) => x), []);
});
test('day or night from the car\'s value', () => {
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 'NACHT' }), true);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 1 }), false);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 3 }), null);
    assert.strictEqual(M.nightOf(null), null);
});
test('each car field against a known value; a no value code or a field never sent is null, never 0 (F230, F280)', () => {
    assert.strictEqual(M.outsideOf({ temperatureExterior: 86 }), 3);
    assert.strictEqual(M.outsideOf({ temperatureExterior: 0 }), -40);
    assert.strictEqual(M.outsideOf({ temperatureExterior: 254 }), 87);
    [255, 65535, -1, '86', NaN, undefined].forEach((r) => assert.strictEqual(M.outsideOf({ temperatureExterior: r }), null, String(r)));
    assert.strictEqual(M.outsideOf({ motorTemperature: 86 }), null);     // only its own field
    assert.strictEqual(M.outsideOf(null), null);
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: 6400 }), 100);
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: 0 }), 0);   // a car that stands: a real 0
    assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: -320 }), 5);
    [65535, 25601, '6400', NaN, Infinity, undefined].forEach((r) => assert.strictEqual(M.speedOf({ speedVehicleCentreOfGravity: r }), null, String(r)));
    assert.strictEqual(M.speedOf(undefined), null);
});
test('manifest: every interface optional, none in a mandatory list (F277)', () => {
    Object.keys(SPEC.signals).forEach((i) => assert.ok(typeof SPEC.signals[i]._optional === 'string' && SPEC.signals[i]._optional, i));
});

/* ---------- the words ---------- */
const word = (o, s) => P.evaluate(vals(o), T0, s || {}).ov;
test('words: ICE RISK, then GUSTY, then GETTING COLD, then NO WARNING', () => {
    const gust = pts({ steerSd: 4 }, 6, T0), calm = pts({ steerSd: 1 }, 6, T0), fall = temps(7, 5, 15, T0);
    assert.deepStrictEqual([word({ outside: 2, points: gust }).word, word({ outside: 2 }).color], ['ICE RISK', 'warm']);
    assert.strictEqual(word({ outside: 0 }).color, 'bad');
    assert.strictEqual(word({ outside: 5, points: gust, temps: fall }).word, 'GUSTY');
    const cold = word({ outside: 5, points: calm, temps: fall });
    assert.strictEqual(cold.word, 'GETTING COLD');
    assert.ok(/in 15 min/.test(cold.why), cold.why);
    assert.strictEqual(word({ outside: 12, points: calm }).word, 'NO WARNING');
    assert.ok(/not the road itself/.test(word({ outside: 12, points: calm }).why));
});
test('words: without a temperature never NO WARNING; without the wind it says so', () => {
    assert.strictEqual(word({}).word, 'WAITING');
    assert.strictEqual(word({ points: pts({ steerSd: 1 }, 6, T0) }).word, 'WAITING');
    assert.strictEqual(word({ points: pts({ steerSd: 4 }, 6, T0) }).word, 'GUSTY');
    assert.ok(/Side wind is not known/.test(word({ outside: 12 }).why));
});
test('words: the ice line of Settings', () => {
    assert.strictEqual(word({ outside: 3 }).word, 'ICE RISK');
    assert.strictEqual(word({ outside: 3 }, { iceAt: 2 }).word, 'NO WARNING');
    assert.strictEqual(word({ outside: 6 }, { iceAt: '6' }).word, 'ICE RISK');
    assert.strictEqual(word({ outside: 1 }, { iceAt: 1 }).word, 'ICE RISK');
    assert.strictEqual(word({ outside: 1 }, { iceAt: 0 }).word, 'NO WARNING');
    assert.strictEqual(word({ outside: 0 }, { iceAt: 0 }).word, 'ICE RISK');
});

/* ---------- the pages ---------- */
const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, demoOff() {} };
function texts(v, st) {
    const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
    rec.text = function (s) { out.push(String(s)); return text.apply(null, arguments); };
    P.draw(rec, v, Object.assign({ page: 'main', tab: 0, topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: T0 }, st), 1, ACT);
    const s = out.join(' | ');
    assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(s), s);
    return { s: s, rec: rec };
}
const demo = (t) => vals(M.Demo.values(t));
test('pages: every page draws with the demo, with nothing, with one reading and without steering', () => {
    const one = vals({ outside: 4, temps: [{ t: T0, c: 4 }], points: pts({ steerSd: 2 }, 1, T0) });
    const lat = vals({ outside: -12, temps: temps(-9, -12, 20, T0), points: pts({ latSd: 0.03 }, 20, T0) });
    [demo(T0), vals({}), one, lat].forEach((v) => P.TABS.forEach((n, i) => {
        assert.ok(texts(v, { tab: i }).rec.targets.some((q) => q.key === 'p96tab1'), n);
    }));
    assert.ok(/g sideways/.test(texts(lat, { tab: 2 }).s));
});
test('pages: the demo over an hour draws at every minute', () => {
    for (let m = 0; m < 60; m++) { const t = T0 + m * MIN; P.TABS.forEach((n, i) => texts(demo(t), { tab: i, now: t })); }
});
test('charts: the axis never has steps of 2.5, whose labels would be rounded', () => {
    const UI = require(path.join(ROOT, 'lib', 'ui')), chart = UI.chart, seen = [];
    UI.chart = function (cv, x, y, w, h, s, o) { seen.push(UI.niceRange(o.min, o.max, 4)); return chart.apply(UI, arguments); };
    try {
        for (let c = -25; c <= 40; c++) ['metric', 'imperial'].forEach((u) => {
            const st = { settings: Object.assign({}, P.DEFAULTS, { units: u }) }, v = vals({ outside: c, temps: temps(c + 3, c, 20, T0), points: pts({ steerSd: Math.abs(c) / 3 }, 9, T0) });
            const l = vals({ outside: c, points: pts({ latSd: Math.abs(c) / 200 }, 9, T0) });
            texts(v, Object.assign({ tab: 1 }, st)); texts(v, Object.assign({ tab: 2 }, st)); texts(l, Object.assign({ tab: 2 }, st));
        });
    } finally { UI.chart = chart; }
    assert.ok(seen.length > 300);
    seen.forEach((r) => assert.ok(!/^25/.test(r.step.toExponential(1).replace('.', '')), JSON.stringify(r)));
});
test('pages: Imperial shows °F and mph, the rule stays in °C', () => {
    const imp = { settings: Object.assign({}, P.DEFAULTS, { units: 'imperial' }) }, v = demo(T0);
    P.TABS.forEach((n, i) => { const s = texts(v, Object.assign({ tab: i }, imp)).s; assert.ok(!/°C|km\/h/.test(s), n + ': ' + s); });
    assert.ok(/ICE RISK/.test(texts(vals({ outside: 2.5 }), imp).s));
});
test('pages: How to use, Settings and every info drawing', () => {
    P.TOPICS.forEach((t, i) => texts(vals({}), { page: 'help', topic: i }));
    texts(vals({}), { page: 'settings' });
    Object.keys(P.INFO).forEach((k) => [0, 1.3, 5].forEach((t) => P.INFO[k].draw(new Recorder(1600, 520), 0, 0, 700, 360, t)));
    assert.ok(!P.TOPICS.some((t) => /Demo car/.test(t.text)), 'no Demo car in this app');
});
test('app.json: the same settings and defaults as the pages, and no link to a control unit', () => {
    SPEC.settings.forEach((r) => { if (r.key in P.DEFAULTS) assert.strictEqual(String(r.default), String(P.DEFAULTS[r.key]), r.key); });
    P.APP_ROWS.forEach((r) => assert.ok(SPEC.settings.some((s) => s.key === r.key), r.key));
    assert.ok(!Object.keys(SPEC.signals).some((k) => /Tasu/i.test(k)));
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
