// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog brake tests (T116, apps/p96_datalog/brakes.js): 100 and 200 to 0 km/h (60 and 100 mph) from any stop, the
// time and the distance placed between samples, no count when the speed rises on the way down or the stop is too slow,
// kept in a file; the Brakes page.   node tests/p96_datalog_brakes.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const BR = require(path.join(APP, 'brakes'));

/** Cruise at v0, then brake at dec m/s² to a standstill, samples every step ms; returns the end time. */
function stop(b, t, v0, dec, step, g) {
    for (let i = 0; i < 20; i++) { b.sample(t, v0); t += step; }
    let v = v0;
    while (v > 0) { v = Math.max(0, v - dec * 3.6 * step / 1000); b.sample(t, v, g); t += step; }
    for (let i = 0; i < 10; i++) { b.sample(t, 0); t += step; }
    return t;
}
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, what + ': ' + a + ' want ' + b);

{
    const b = new BR.BrakeLog({});
    stop(b, 0, 210, 10, 40, -1.02);
    const s100 = b.best(100), s200 = b.best(200);
    // 100 km/h at 10 m/s²: 2.78 s and 38.6 m; 200: 5.56 s and 154.3 m
    near(s100.time, 100 / 3.6 / 10, 0.06, '100 to 0 time'); near(s100.dist, Math.pow(100 / 3.6, 2) / 20, 0.8, '100 to 0 distance');
    near(s200.time, 200 / 3.6 / 10, 0.06, '200 to 0 time'); near(s200.dist, Math.pow(200 / 3.6, 2) / 20, 1.5, '200 to 0 distance');
    assert.strictEqual(s100.peakG, 1.02);
    console.log('ok   100 and 200 to 0 from one stop: time and distance (T116)');
}
{
    const b = new BR.BrakeLog({});
    // a lift: 110 down to 60, up to 80, then a stop: not a brake test from 100
    let t = 0, v = 110;
    for (; v > 60; v -= 1) b.sample(t += 50, v);
    for (; v < 80; v += 1) b.sample(t += 50, v);
    for (; v >= 0; v -= 2) b.sample(t += 50, v);
    assert.strictEqual(b.stops.length, 0, 'the speed rose on the way down');
    // a slow roll to a stop over 20 s
    stop(b, t + 1000, 105, 1.3, 100);
    assert.strictEqual(b.stops.length, 0, 'too slow to be a brake test');
    // a speed that goes missing ends the try
    t = 100000; b.sample(t, 120); b.sample(t += 50, 95); b.sample(t += 50, undefined); b.sample(t += 50, 50); b.sample(t += 50, 0);
    assert.strictEqual(b.stops.length, 0, 'a gap in the speed: nothing');
    console.log('ok   no stop counted after a lift, a slow roll or a gap in the speed (T116)');
}
{
    const b = new BR.BrakeLog({ starts: () => BR.starts(true) });
    stop(b, 0, 170, 9, 40);
    assert(b.best(60 * BR.MPH) && b.best(100 * BR.MPH), 'in miles: 60 and 100 mph to 0');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96brakes-')), file = path.join(dir, 'datalog_brakes.json');
    const k = new BR.BrakeLog({ file });
    stop(k, 0, 120, 9, 40);
    assert.strictEqual(new BR.BrakeLog({ file }).stops.length, 1, 'kept in the file');
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('ok   60 and 100 mph to 0 in miles, kept in a file (T116)');
}
{
    // a stop 3 % uphill at 10 m/s2: the sensor feels the hill too; on a flat road the same brakes stop at 9.71 m/s2
    const G = 9.80665, b = new BR.BrakeLog({});
    stop(b, 0, 110, 10, 40, (-10 + G * 0.03) / G);
    const s = b.best(100);
    near(s.grade, 0.03, 0.002, 'the grade');
    const df = 10 - G * 0.03;
    near(s.flatTime, 100 / 3.6 / df, 0.06, 'flat road time'); near(s.flatDist, Math.pow(100 / 3.6, 2) / 2 / df, 1, 'flat road distance');
    assert(s.flatTime > s.time, 'uphill the flat stop is longer');
    assert.strictEqual(b.best(100, 2), null, 'over the 2 % limit uphill: no best');
    assert(b.best(100, 0) && b.best(100, 1) === null);
    // no sensor: no grade, no flat time; flat ground: none either
    const n = new BR.BrakeLog({});
    stop(n, 0, 110, 10, 40);
    assert.strictEqual(n.stops[0].grade, null); assert.strictEqual(n.stops[0].flatTime, null);
    assert.strictEqual(BR.flat(100, 2.8, 38, 0.001), null);
    console.log('ok   a brake stop gets its road grade and its time and distance on a flat road; uphill past the limit is no best (T283)');
}
{
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    let t = 7000000;
    for (let i = 0; i < 20; i++) { m.live.speed = 120; m.tick(t); m.carSample(t, { speed: 120 }); t += 50; }
    for (let v = 120; v >= 0; v -= 1.8) { m.live.speed = v; m.carSample(t, { speed: v, gLong: -1.1 }); t += 50; }
    m.carSample(t, { speed: 0 }); m.tick(t);
    assert(m.brakes().best(100), 'the car\'s stop is timed');
    m.ui.page = 'Runs'; m.ui.runsView = 'brakes';
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
    P.draw(r, m, 1);
    assert(out.some((s) => /^Last stop: 100 km\/h to 0/.test(s)) && out.some((s) => /1\.10 g$/.test(s)), 'the Brakes view: ' + out.join(' | '));
    console.log('ok   the Brakes view of the Runs page shows the last stop and the best (T116)');
}
process.exit(0);
