// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Warm-up page (T620): the coolant and the gearbox oil that stop rising within 15 C of their mark count as warm
// (lib/warmup.js tracker().settled()), and after hard use the page asks to let it idle for the seconds of
// lib/warmup.js cooldown(). No car needed: node tests/p96_datalog_warmup.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { Model } = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

const vals = { units: 'metric' };
const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
const L = m.live;
let t = 3000000;
const feed = (ms, v) => { for (const e = t + ms; t < e; t += 250) { Object.assign(L, v); m.tick(t); } };
const texts = () => {
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (str) { out.push(String(str)); return text.apply(this, arguments); };
    m.ui.page = 'Warm-up';
    P.draw(r, m, 1);
    return out;
};

// the engine oil warm, the coolant at 70 and the gearbox oil at 50, both steady: not warm at first
feed(5000, { oil: 95, coolant: 70, gearbox: 50, rpm: 2000, speed: 60 });
let st = m.warmup();
assert(!st.parts.coolant.warm && !st.parts.gearbox.warm, 'not settled yet: ' + JSON.stringify(st.parts));
assert(st.cold, 'the cold gearbox oil holds the revs');
// a minute and more without rising: both settled, so warm, and full revs
feed(70000, { oil: 95, coolant: 70, gearbox: 50, rpm: 2000, speed: 60 });
st = m.warmup();
assert(st.parts.coolant.warm && st.parts.coolant.settled, 'the coolant settled: ' + JSON.stringify(st.parts.coolant));
assert(st.parts.gearbox.warm && st.parts.gearbox.settled, 'the gearbox oil settled: ' + JSON.stringify(st.parts.gearbox));
assert(!st.cold, 'full revs once both settled');
assert.strictEqual(st.eta.gearbox, 0, 'its minutes say warm');
// a part far under its mark never settles
const n = new Model({ settings: { get: (k) => vals[k], set() {} }, demo: () => false, live: () => true });
for (let u = t; u < t + 80000; u += 250) { Object.assign(n.live, { oil: 95, coolant: 50, gearbox: 30, rpm: 2000 }); n.tick(u); }
assert(!n.warmup().parts.gearbox.warm && n.warmup().cold, '20 C under the mark is still cold');
console.log('ok   the coolant and the gearbox oil count as warm once they stop rising within 15 C of their mark (T620)');

// no hard use: the safe advice, no cool-down
assert.strictEqual(m.warmup().cool, 0);
assert(!texts().some((s) => /^Let it idle/.test(s)), 'no cool-down advice without hard use');
// 12 s over 3800 rpm, then idle: the cool-down seconds, on the page
feed(12000, { rpm: 5200, speed: 120 });
feed(3000, { rpm: 800, speed: 0 });
st = m.warmup();
assert(st.cool >= 30 && st.cool <= 180, 'the cool-down seconds: ' + st.cool);
const tx = texts();
assert(tx.some((s) => /^Let it idle \d+ s$/.test(s)), 'the page asks to let it idle: ' + tx.join(' | '));
// gentle running counts it down to nothing, and the page shows the advice again
feed((st.cool + 5) * 1000, { rpm: 800, speed: 0 });
assert.strictEqual(m.warmup().cool, 0, 'counted down');
assert(!texts().some((s) => /^Let it idle/.test(s)), 'gone once counted down');
console.log('ok   after hard use the Warm-up page asks to let it idle for the seconds of lib/warmup.js cooldown (T620)');
process.exit(0);   // the model's timers would keep node running
