// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's Steering page (steering.js, T278): the front wheels from the steering ratio, the turn the steering asks
// for, understeer and oversteer from it, the peaks of a start, and the page drawn in the demo and on a car.
//   node tests/p96_datalog_steering.test.js

const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'p96_datalog');
const ST = require(path.join(APP, 'steering'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const near = (a, b, tol, what) => assert(typeof a === 'number' && Math.abs(a - b) <= tol, (what || '') + ': ' + a + ' (want ' + b + ' +-' + tol + ')');

test('the turn asked for: speed x front wheel angle over the wheelbase, normal understeer included', () => {
    // 72 km/h = 20 m/s, 2 degrees at the front: 20 x 0.0349 / (2.85 + 0.0022 x 400) = 0.187 rad/s
    near(ST.asked(72, 2), (20 * 2 * Math.PI / 180 / (2.85 + 0.88)) * 180 / Math.PI, 1e-9, 'deg/s');
    assert.strictEqual(ST.asked(72, -2), -ST.asked(72, 2), 'the other way');
});

test('understeer under 80 %, oversteer over 120 %, nothing slow or nearly straight', () => {
    const a = ST.asked(72, 2);
    assert.strictEqual(ST.how(72, 2, a), 'as steered');
    assert.strictEqual(ST.how(72, 2, a * 0.7), 'understeer');
    assert.strictEqual(ST.how(72, 2, a * 1.3), 'oversteer');
    assert.strictEqual(ST.how(72, -2, -a * 0.7), 'understeer', 'to the right as well');
    assert.strictEqual(ST.how(15, 10, 20), null, 'under 20 km/h');
    assert.strictEqual(ST.how(72, 0.1, 0.1), null, 'under 3 deg/s asked');
    assert.strictEqual(ST.how(72, 2, null), null);
});

test('steerView: the wheel alone until the directions are learned; the ratio said learned only when it is', () => {
    const slide = { ratio: 15.5, ready: false, now: null, learned: () => ({ ratio: null }) };
    let s = ST.steerView({ steer: 31, speed: 72 }, slide);
    assert.strictEqual(s.wheel, 31); near(s.road, 2, 1e-9, 'road');
    assert.strictEqual(s.turn, null); assert.strictEqual(s.how, null); assert.strictEqual(s.learned, false);
    const a = ST.asked(72, 2);
    const ready = { ratio: 15.5, ready: true, now: { turn: a * 0.5, g: 0.4 }, learned: () => ({ ratio: 15.5 }) };
    s = ST.steerView({ steer: 31, speed: 72 }, ready);
    assert.strictEqual(s.how, 'understeer'); assert.strictEqual(s.learned, true); assert.strictEqual(s.g, 0.4);
    const k = new ST.Steering();
    k.feed(s); k.feed(Object.assign({}, s, { g: -0.7, turn: -30 }));
    assert.deepStrictEqual(k.peak, { left: 0.4, right: 0.7, turn: 30 });
    assert.strictEqual(ST.steerView({}, null).wheel, null);
});

test('the page draws in the demo and on a car without a steering angle; its tab waits for its menu icon', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const iconed = require(path.join(ROOT, 'lib', 'ui')).iconFor('Steering') !== 'list';
    assert.strictEqual(P.TABS.indexOf('Steering') >= 0, iconed, 'the tab only with its icon');
    const vals = { demo: 'on' }, m = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => true });
    for (let t = 1000; t < 30000; t += 100) m.tick(t);
    assert(m.steerNow && typeof m.steerNow.wheel === 'number', 'the demo steers');
    if (iconed) assert(P.tabsFor(m).indexOf('Steering') >= 0, 'the demo shows it');
    P.PAGES.Steering(new Recorder(1920, 720), m, 1);
    vals.demo = 'off';
    const m2 = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => false });
    m2.tick(1000);
    assert(P.tabsFor(m2).indexOf('Steering') < 0, 'no tab without a steering angle');
    P.PAGES.Steering(new Recorder(1920, 720), m2, 1);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack)); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
