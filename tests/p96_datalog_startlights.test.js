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
    s.tick(1050, false, 0, { dist: 1, speed: 10 });    // past the foot: from the move, never before it began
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

// a creep before the green: no false start until one foot or 5 km/h; back to a stop and the lights go on
{
    const s = new SL.StartLights();
    s.arm(0, 'pro');                                   // green at 1100
    run(s, 0, 800);
    assert.strictEqual(s.launch(800), null);
    assert(s.busy, 'a creep is no false start yet');
    s.tick(850, false, 0, { dist: 0.1, speed: 1 });
    assert(s.busy);
    s.tick(900, true, 0, { dist: 0, speed: 0 });       // stopped again: the timer is armed again
    assert.strictEqual(s.creepAt, null);
    run(s, 910, 1100);
    assert.strictEqual(s.phase, 'go', 'the lights went on to the green');
    // the next creep goes past one foot before the green: too early, from the foot
    const e = new SL.StartLights();
    e.arm(0, 'pro');
    run(e, 0, 800);
    e.launch(800);
    e.tick(1000, false, 0, { dist: 0.3048 + 0.05, speed: 3.6 });    // 1 m/s: the foot was 50 ms ago
    assert.strictEqual(e.phase, 'early');
    assert(Math.abs(e.result.early - 0.15) < 1e-9, 'early by the foot: ' + e.result.early);
    // 5 km/h before the green counts even short of a foot
    const f = new SL.StartLights();
    f.arm(0, 'pro'); run(f, 0, 800); f.launch(800);
    f.tick(900, false, 0, { dist: 0.2, speed: 5 });
    assert.strictEqual(f.phase, 'early');
    // a creep that passes the foot after the green: a time to the first foot, as on a strip
    const g = new SL.StartLights();
    g.arm(0, 'pro'); run(g, 0, 1000); g.launch(1050);
    g.tick(1100, false, 0, { dist: 0.1, speed: 1 });
    assert.strictEqual(g.phase, 'go');
    g.tick(1300, false, 0, { dist: 0.3048, speed: 2 });
    assert.strictEqual(g.phase, 'done');
    assert(Math.abs(g.result.total - 0.2) < 1e-9 && g.result.foot === true, JSON.stringify(g.result));
    // a launch after the green is as before
    const h = new SL.StartLights();
    h.arm(0, 'pro'); run(h, 0, 1200);
    assert(Math.abs(h.launch(1300) - 0.2) < 1e-9);
    assert.strictEqual(h.result.foot, false);
}
console.log('ok   moving before the green is too early only from one foot or 5 km/h; a creep back to a stop is not (T478)');

// each start's log: a row every 40 ms up to 2 s after the result, the last 20 kept and handed to save
{
    let saved = null, keep = true;
    const s = new SL.StartLights({ save: (l) => { saved = l.slice(); }, keep: () => keep, starts: [{ rows: [] }, null] });
    assert.strictEqual(s.starts.length, 1, 'the ones kept before, the broken left out');
    s.arm(0, 'pro');
    for (let t = 0; t <= 1240; t += 10) s.tick(t, true, t > 1150 ? 30 : 0, { dist: 0, speed: 0 });
    s.launch(1250);
    for (let t = 1250; t <= 3200; t += 10) s.tick(t, false, 80, { dist: (t - 1250) / 100, speed: (t - 1250) / 50 });
    assert.strictEqual(saved, null, 'not before 2 s after the result');
    s.tick(3300, false, 80, { dist: 20, speed: 40 });
    assert(saved && saved.length === 2);
    const l = saved[1];
    assert.strictEqual(l.kind, 'pro'); assert.strictEqual(l.green, 1100);
    assert(Math.abs(l.result.total - 0.15) < 1e-9);
    const dt = l.rows.slice(1).map((r, i) => r[0] - l.rows[i][0]);
    assert(dt.every((d) => d === 40), 'every 40 ms: ' + dt.join(','));
    assert(l.rows[l.rows.length - 1][0] <= 1250 + 2000 + 40);
    // closed before the 2 s: kept all the same; cancelled before a result: not kept
    s.arm(5000); s.tick(5000, true, 0); s.cancel();
    assert.strictEqual(saved.length, 2, 'no result, no log');
    s.arm(10000, 'pro'); for (let t = 10000; t <= 11200; t += 10) s.tick(t, true, 0); s.launch(11300); s.cancel();
    assert.strictEqual(saved.length, 3, 'closed early, still kept');
    for (let i = 0; i < 25; i++) { s.arm(20000 + i * 5000, 'pro'); s.tick(21200 + i * 5000, true, 0); s.launch(21300 + i * 5000); s.cancel(); }
    assert.strictEqual(saved.length, SL.LOG_KEEP);
    keep = false;
    s.arm(1e6, 'pro'); s.tick(1e6 + 1200, true, 0); s.launch(1e6 + 1300); s.cancel();
    assert.strictEqual(s.starts.length, SL.LOG_KEEP);
    assert(s.starts[s.starts.length - 1].at < 1e6, 'the demo\'s are not kept');
}
console.log('ok   each start keeps a 40 ms log up to 2 s past the result, the last 20, not the demo\'s (T478)');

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
