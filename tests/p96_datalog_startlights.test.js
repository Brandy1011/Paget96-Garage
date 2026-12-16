// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog start lights (T478, apps/p96_datalog/startlights.js): five reds as before, or a drag strip tree, Sportsman
// (three ambers 0.5 s apart, green 0.5 s after the last) or Pro (all three, green 0.4 s later); out 30 s after the
// green with no start; the Settings choice reaches the lights. No car needed: node tests/p96_datalog_startlights.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const SL = require(path.join(APP, 'startlights'));

const run = (s, from, to) => { for (let t = from; t <= to; t += 10) s.tick(t, true, 0); };

// five reds: as before, the green after a hold from the random
{
    const s = new SL.StartLights({ rand: () => 0 });
    s.arm(0);
    assert.strictEqual(s.n, 5); assert.strictEqual(s.kind, 'reds');
    run(s, 0, 690); assert.strictEqual(s.lit, 0, 'nothing before the first');
    run(s, 700, 700); assert.strictEqual(s.lit, 1);
    run(s, 710, 3900); assert.strictEqual(s.lit, 5);
    assert.strictEqual(s.green, 700 + 4 * 800 + 900);
}
// Sportsman: ambers at 0.7, 1.2 and 1.7 s, green at 2.2 s
{
    const s = new SL.StartLights({ rand: () => 0.5 });
    s.arm(0, 'sport');
    assert.strictEqual(s.n, 3);
    run(s, 0, 700); assert.strictEqual(s.lit, 1);
    run(s, 710, 1200); assert.strictEqual(s.lit, 2);
    run(s, 1210, 1700); assert.strictEqual(s.lit, 3);
    assert.strictEqual(s.green, 2200, 'a fixed time, no random');
    run(s, 1710, 2190); assert.notStrictEqual(s.phase, 'go');
    run(s, 2200, 2200); assert.strictEqual(s.phase, 'go');
    const r = s.launch(2650);
    assert(Math.abs(r - 0.45) < 1e-9, 'the response from the green: ' + r);
}
// Pro: all three at 0.7 s, green 0.4 s later; moving before it is too early
{
    const s = new SL.StartLights();
    s.arm(0, 'pro');
    run(s, 0, 690); assert.strictEqual(s.lit, 0);
    run(s, 700, 700); assert.strictEqual(s.lit, 3, 'all three at once');
    assert.strictEqual(s.green, 1100);
    run(s, 710, 1000);
    assert.strictEqual(s.launch(1000), null);
    assert.strictEqual(s.phase, 'early');
    assert(Math.abs(s.result.early - 0.1) < 1e-9);
}
// no start: out 30 s after the green, not 8
{
    const s = new SL.StartLights();
    s.arm(0, 'pro');
    for (let t = 0; t <= 1100 + 20000; t += 100) s.tick(t, true, 0);
    assert.strictEqual(s.phase, 'go', 'still waiting 20 s after the green');
    for (let t = 21200; t <= 1100 + SL.WAIT_MS + 200; t += 100) s.tick(t, true, 0);
    assert.strictEqual(s.phase, 'missed');
    // an unknown kind is the reds
    s.arm(0, 'xyz'); assert.strictEqual(s.kind, 'reds');
}
console.log('ok   five reds, a Sportsman tree and a Pro tree, out 30 s after the green (T478)');

// the setting reaches the lights, and the card draws three ambers
{
    const { Model, APP_ROWS } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const row = APP_ROWS.find((r) => r.key === 'lightsKind');
    assert.deepStrictEqual(row.options.map((o) => o[0]), SL.KINDS);
    assert.strictEqual(row.default, 'reds');
    const vals = { demo: 'on', lightsKind: 'sport' }, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
    m.tick(1000);
    m.ui.page = 'Runs';
    Object.defineProperty(m.log(), 'state', { value: 'ready' });   // the car stands READY: the button is offered
    const r = new Recorder(1920, 720);
    P.draw(r, m, 1);
    const go = r.targets.find((q) => /dllights$/.test(q.key));
    assert(go, 'the Runs page has the Start lights button: ' + r.targets.map((q) => q.key).join(' '));
    const t0 = Date.now();
    go.run();
    assert.strictEqual(m.lights.kind, 'sport', 'the Settings choice reaches the lights');
    assert.strictEqual(m.lights.n, 3);
    m.lights.tick(t0 + 1800, true, 0);
    const r2 = new Recorder(1920, 720), cols = [], circle = r2.circle;
    r2.circle = function (x, y, rad, col) { cols.push(col); return circle.apply(this, arguments); };
    P.draw(r2, m, 1);
    assert(cols.indexOf('#f2a51a') >= 0, 'ambers on the card');
    console.log('ok   Settings, Start lights reaches the lights and the card draws the tree\'s ambers (T478)');
    // the lights start only with the engine running and a forward gear in; a value not sent is no reason
    assert.strictEqual(SL.armWhy({ rpm: 0, gear: 1 }), 'start the engine');
    assert.strictEqual(SL.armWhy({ rpm: 800, stage: 'P' }), 'select D');
    assert.strictEqual(SL.armWhy({ rpm: 800, stage: 'N' }), 'select D');
    assert.strictEqual(SL.armWhy({ rpm: 800, stage: 'D', gear: 0 }), null, 'a gear of 0 standing in D is no reason');
    assert.strictEqual(SL.armWhy({}), null);
    console.log('ok   the lights need the engine running and D, and the button says which is missing (T478)');
}
process.exit(0);   // the model's timers would keep node running
