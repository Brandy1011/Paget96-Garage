// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog turbo cool-down (T92, apps/p96_datalog/cooldown.js): hard driving starts a 90 s count, shown only while the
// car stands with the engine running; a gentle drive never starts it; the count ends with "fine to switch off" for
// 10 s; the Now page draws the card first. No car needed: node tests/p96_datalog_cooldown.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { CoolDown, COOL_MS, DONE_MS } = require(path.join(APP, 'cooldown'));

const run = (c, t0, ms, v) => { let t = t0; for (; t < t0 + ms; t += 100) c.feed(t, v); return t; };

// a gentle drive and a stop: nothing
{
    const c = new CoolDown();
    let t = run(c, 0, 60000, { boost: 0.4, rpm: 2500, speed: 60 });
    t = run(c, t, 5000, { boost: -0.5, rpm: 750, speed: 0 });
    assert.strictEqual(c.state(t), null, 'a gentle drive starts no prompt');
    // a 1 s blip over 1 bar is not hard driving
    t = run(c, t, 1000, { boost: 1.3, rpm: 4000, speed: 50 });
    t = run(c, t, 3000, { boost: -0.5, rpm: 750, speed: 0 });
    assert.strictEqual(c.state(t), null, 'one second of boost is not hard driving');
}
// hard driving, then a stop at once: the count, then OK for 10 s, then nothing
{
    const c = new CoolDown();
    let t = run(c, 0, 5000, { boost: 1.4, rpm: 5500, speed: 120 });
    const hardEnd = t - 100;
    t = run(c, t, 2000, { boost: 0.2, rpm: 3000, speed: 60 });
    assert.strictEqual(c.state(t), null, 'not shown while driving');
    t = run(c, t, 3000, { boost: -0.5, rpm: 800, speed: 0 });
    const s = c.state(t);
    assert(s && !s.done && s.left > 80 && s.left <= 90, 'counting while standing: ' + JSON.stringify(s));
    assert(Math.abs(s.peak - 1.4) < 1e-9, 'peak boost kept');
    t = run(c, t, hardEnd + COOL_MS - t + 100, { boost: -0.5, rpm: 800, speed: 0 });
    const d = c.state(t);
    assert(d && d.done && d.left === 0, 'fine to switch off: ' + JSON.stringify(d));
    t = run(c, t, DONE_MS + 200, { boost: -0.5, rpm: 800, speed: 0 });
    assert.strictEqual(c.state(t), null, 'gone after 10 s');
    // a new hard stretch starts a new prompt
    t = run(c, t, 3000, { boost: 1.2, rpm: 4000, speed: 80 });
    t = run(c, t, 1000, { boost: -0.5, rpm: 800, speed: 0 });
    assert(c.state(t) && !c.state(t).done, 'a second hard drive starts it again');
    // the engine off ends it
    t = run(c, t, 500, { rpm: 0, speed: 0 });
    assert.strictEqual(c.state(t), null, 'engine off: nothing');
}
// a gentle drive home longer than 90 s: the count is over before the stop, nothing to show
{
    const c = new CoolDown();
    let t = run(c, 0, 4000, { boost: 1.5, rpm: 6000, speed: 140 });
    t = run(c, t, 120000, { boost: 0.1, rpm: 2000, speed: 50 });
    t = run(c, t, 2000, { boost: -0.5, rpm: 800, speed: 0 });
    assert.strictEqual(c.state(t), null, 'cooled on the way home');
}
// high revs alone count as hard (a diesel or a car with no boost value)
{
    const c = new CoolDown();
    let t = run(c, 0, 3000, { rpm: 5600, speed: 100 });
    t = run(c, t, 1000, { rpm: 800, speed: 0 });
    assert(c.state(t), 'revs alone start it');
}
console.log('ok   the cool-down count starts only after hard driving, shows only while standing, ends with OK for 10 s (T92)');

// the model and the Now page: the card comes first while it counts
{
    const UI = require(path.join(ROOT, 'lib', 'ui'));
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    const L = m.live;
    let t = 2000000;
    const feed = (ms, v) => { for (const e = t + ms; t < e; t += 100) { Object.assign(L, v); m.tick(t); } };
    feed(4000, { manifold: 2.4, ambient: 1.0, rpm: 5800, speed: 130, oil: 105, intake: 30 });
    feed(2000, { manifold: 0.4, ambient: 1.0, rpm: 800, speed: 0 });
    const s = m.coolDown();
    assert(s && !s.done && s.left > 0, 'the model counts: ' + JSON.stringify(s));
    m.ui.page = 'Now';
    const r = new Recorder(1920, 720), texts = [], text = r.text;
    r.text = function (str) { texts.push(String(str)); return text.apply(this, arguments); };
    const card = UI.card;
    P.draw(r, m, 1);
    UI.card = card;
    assert(texts.indexOf('keep idling, then switch off') >= 0, 'the Now page draws the card: ' + texts.slice(0, 40).join(' | '));
    console.log('ok   the Now page shows the Turbo cool-down card while it counts (T92)');
}
process.exit(0);   // the model's timers would keep node running
