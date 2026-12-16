// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog readouts that fit (T218): every page of the demo car, in metric and in imperial units (psi, lb-ft, °F,
// mph), with the widest values a car can send (four digit torque and engine speed, three digit temperatures). Every
// text stays on the screen and inside the card it is drawn in, so a long unit or a long number is never cut.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const UI = require(path.join(ROOT, 'lib', 'ui'));
const { Model } = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

// the widest a real car shows: engine speed to the limiter, torque and power in four digits, hot oil in °F
const WIDE = { rpm: 7999, torque: 1250, speed: 305, oil: 150, coolant: 125, gearbox: 140, outside: -38, intake: 95, charge: 95,
    boost: 2.9, boostTarget: 2.9, egt: 1050, pedal: 100, wastegate: 100, wgDuty: 100, knock: -12.5, lambda: 1.25, rail: 350, gear: 8,
    kPa: 101.3, ambient: 1.013, manifold: 3.9, gLong: -1.45, gLat: 1.45, steer: -540, yaw: -88 };
const SIZES = [[1920, 720], [1440, 540]];

const vals = { demo: 'on', demoCar: 'b58', units: 'metric' };
const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
let T = 1000000;
for (let i = 0; i < 60; i++) { T += 50; m.tick(T); }
Object.keys(WIDE).forEach((k) => { if (typeof m.v[k] === 'number') m.v[k] = WIDE[k]; });

function draw(units, page, W, H) {
    vals.units = units;
    // 'Runs, brakes' and 'Runs, rolling': the Runs page with its Brakes view (T116) or its Rolling view (T117)
    m.ui.runsView = page === 'Runs, brakes' ? 'brakes' : page === 'Runs, rolling' ? 'rolling' : null;
    m.ui.page = /^Runs, /.test(page) ? 'Runs' : page;
    const r = new Recorder(W, H), texts = [], cards = [], text = r.text, card = UI.card;
    r.text = function (s, x, y, size, c, o) {
        const w = text.apply(this, arguments), a = o && o.align, x0 = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
        if (String(s).trim()) texts.push({ s: String(s), x0, x1: x0 + w, y, size });
        return w;
    };
    UI.card = function (cv, x, y, w, h) { cards.push({ x, y, w, h }); return card.apply(this, arguments); };
    try { P.draw(r, m, 1); } finally { UI.card = card; }
    return { texts, cards };
}

const bad = [], seen = { texts: 0, cards: 0, all: '' };
['metric', 'imperial'].forEach((units) => P.TABS.concat(['Compare', 'Runs, brakes', 'Runs, rolling']).forEach((page) => SIZES.forEach(([W, H]) => {
    const { texts, cards } = draw(units, page, W, H), slack = 2;
    seen.texts += texts.length; seen.cards += cards.length;
    if (units === 'imperial') seen.all += texts.map((q) => q.s).join(' ') + ' ';
    texts.forEach((q) => {
        const where = units + ' ' + page + ' ' + W + 'x' + H + ': "' + q.s + '"';
        if (q.x0 < -slack || q.x1 > W + slack) { bad.push(where + ' leaves the screen (' + Math.round(q.x0) + ' to ' + Math.round(q.x1) + ')'); return; }
        // the smallest card the text's start sits in
        const home = cards.filter((c) => q.x0 + 1 >= c.x && q.x0 + 1 <= c.x + c.w && q.y >= c.y && q.y <= c.y + c.h)
            .sort((a, b) => a.w * a.h - b.w * b.h)[0];
        if (home && (q.x1 > home.x + home.w + slack)) bad.push(where + ' runs out of its card by ' + Math.round(q.x1 - home.x - home.w) + ' px');
    });
})));
// the test sees what it checks: texts in cards, the imperial units and the wide values
assert(seen.texts > 1000 && seen.cards > 100, JSON.stringify({ texts: seen.texts, cards: seen.cards }));
['psi', 'lb-ft', '°F', 'mph', '7999'].forEach((s) => assert(seen.all.indexOf(s) >= 0, 'drawn: ' + s));
console.log(bad.length ? bad.join('\n') : 'ok   every Datalog text fits its card and the screen, metric and imperial, widest values (T218)');
assert.strictEqual(bad.length, 0, bad.length + ' texts do not fit');
process.exit(0);   // the model's timers would keep node running
