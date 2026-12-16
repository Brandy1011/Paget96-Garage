// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Cluster Centre (apps/p96_hud/centre.js, T280): which values it shows, the two minute line, where it sits, what it
// draws, and that it sends only a change and gives way to the HUD (F214), as the cold mark does.
const assert = require('assert');
const { EventEmitter } = require('events');
const CE = require('../apps/p96_hud/centre');
const CM = require('../apps/p96_hud/coldmark');
const TM = require('../apps/p96_hud/turnmark');
const D = require('../apps/p96_hud/panel-draw');
const { Canvas } = require('../kit/runtime/canvas');

const tiles = [
    { label: 'Oil', value: 104.4, unit: '°C', warn: false }, { label: 'Coolant', value: 92, unit: '°C', warn: false },
    { label: 'Gearbox', value: null, unit: '°C' }, { label: 'Torque', value: 310, unit: 'Nm' }, { label: 'Outside', value: 7, unit: '°C' },
];

// the first values the car sends, in order, an unknown one left out, never more than asked
{
    const c4 = CE.cellsOf(tiles, 4, null);
    assert.deepStrictEqual(c4.map((c) => c.label), ['Oil', 'Coolant', 'Outside'], 'no gearbox value: left out; torque is not a temperature');
    assert.strictEqual(c4[0].value, 104, 'rounded');
    assert.deepStrictEqual(CE.cellsOf(tiles, 2, null).map((c) => c.label), ['Oil', 'Coolant']);
    assert.deepStrictEqual(CE.cellsOf([], 4, null), []);
    assert.deepStrictEqual(CE.cellsOf(null, 4, null), []);
    console.log('ok   hud cluster centre: the values the car sends, in order, unknown ones left out');
}

// the line: a point every 5 s, two minutes kept
{
    const tr = new CE.Trend();
    for (let t = 0; t < 200000; t += 1000) tr.feed('Oil', 60 + t / 10000, t);
    const l = tr.line('Oil');
    assert.strictEqual(l.length, CE.KEEP, 'two minutes of points');
    assert.ok(l[l.length - 1] > l[0], 'oldest first');
    tr.feed('Coolant', null, 0);
    assert.deepStrictEqual(tr.line('Coolant'), [], 'no value: no point');
    tr.clear();
    assert.deepStrictEqual(tr.line('Oil'), []);
    console.log('ok   hud cluster centre: a point every 5 s, two minutes kept');
}

// shown only with the setting, BMW's cluster, the HUD not waiting and a value
{
    const cells = CE.cellsOf(tiles, 4, null), s = { setting: 4, panel: false, held: false, cells: cells };
    assert.strictEqual(CE.wanted(s), true);
    const no = (k, v, why) => assert.strictEqual(CE.wanted(Object.assign({}, s, { [k]: v })), false, why);
    no('setting', 0, 'off by default'); no('panel', true, 'our cluster picture is up'); no('held', true, 'the HUD waits'); no('cells', [], 'no value');
    assert.strictEqual(CE.wanted(null), false);
    console.log('ok   hud cluster centre: only with the setting, BMW\'s cluster and a value');
}

// its place: in the map slot, clear of BMW's gear, messages, lamps, the cold mark and the turn card
{
    const m = CE.BOX, hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    D.CUTS.forEach((c) => assert.ok(!hit(m, c), 'clear of BMW\'s place ' + c.id));
    assert.ok(!hit(m, { x: 730, y: 0, w: 460, h: 128 }) && !hit(m, { x: 560, y: 652, w: 960, h: 68 }), 'clear of the lamps');
    assert.ok(!hit(m, CM.MARK) && !hit(m, TM.CARD), 'clear of the cold mark and the turn card');
    assert.ok(m.x >= 416 && m.x + m.w <= 1504 && m.y >= 80 && m.y + m.h <= 560, 'inside the map slot');
    console.log('ok   hud cluster centre: clear of BMW\'s places, the cold mark and the turn card');
}

// what it draws: white numbers, a cyan line, red when too hot, on dark grey
{
    const count = (cv, f) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (f(cv.d[i], cv.d[i + 1], cv.d[i + 2])) n++; return n; };
    const line = [80, 84, 88, 92, 96, 100, 104];
    const cells = CE.cellsOf(tiles, 4, null).map((c) => Object.assign(c, { line: line }));
    const cv = CE.draw(new Canvas(CE.BOX.w, CE.BOX.h), { cells: cells });
    assert.deepStrictEqual(Array.from(cv.d.slice(0, 4)), [16, 22, 30, 255], 'a dark grey ground');
    assert.ok(count(cv, (r, g, b) => r > 230 && g > 230 && b > 230) > 600, 'the numbers in white');
    assert.ok(count(cv, (r, g, b) => r < 160 && g > 200 && b > 220) > 100, 'the lines in cyan');
    cells[0].warn = true;
    const hot = CE.draw(new Canvas(CE.BOX.w, CE.BOX.h), { cells: cells });
    assert.ok(count(hot, (r, g, b) => r > 230 && g < 120 && b < 110) > 200, 'too hot: red');
    CE.draw(new Canvas(CE.BOX.w, CE.BOX.h), { cells: cells.slice(0, 1) });
    CE.draw(new Canvas(CE.BOX.w, CE.BOX.h), null);
    console.log('ok   hud cluster centre: white numbers, a cyan line, red when too hot');
}

function fakeRenderer() {
    const cr = new EventEmitter(), live = new Set(), sent = [];
    let ref = 0;
    Object.assign(cr, { ready: false, cuts: true, connect() {}, close() {}, status() {},
        image(o) { live.add(++ref); sent.push(['image', ref, o]); return ref; }, drop(r) { live.delete(r); },
        pixels(r, rects, px) { sent.push(['pixels', r, px.length]); return true; } });
    return { cr, live, sent, come() { cr.ready = true; cr.emit('ready'); } };
}

// one layer after the display has been up two minutes, a picture only on a change, the HUD comes first
{
    const m = new CE.Centre({ info() {}, warn() {} }), r = fakeRenderer();
    m._client = () => r.cr;
    const cells = (v) => [{ label: 'Oil', value: v, unit: '°C', warn: false, line: [v] }];
    m.show(true, { cells: cells(90) }, 0); r.come();
    r.cr.emit('status', 'dcsm: Dcsm2 available for 60 s'); m.show(true, { cells: cells(90) }, 100);
    assert.strictEqual(r.live.size, 0, 'the display up 60 s: nothing yet');
    r.cr.emit('status', 'dcsm: Dcsm2 available for 130 s'); m.show(true, { cells: cells(90) }, 200);
    assert.strictEqual(r.live.size, 1, 'one layer');
    const img = r.sent.find((s) => s[0] === 'image')[2];
    assert.strictEqual(img.target, 'panel'); assert.strictEqual(img.x, CE.BOX.x); assert.strictEqual(img.y, CE.BOX.y);
    const n = r.sent.length;
    m.show(true, { cells: cells(90) }, 1200);
    assert.strictEqual(r.sent.length, n, 'the same values: nothing sent');
    m.show(true, { cells: cells(91) }, 2200);
    assert.strictEqual(r.sent.length, n + 1, 'a new value: one picture');
    m.hudLost();
    assert.strictEqual(r.live.size, 0, 'the HUD waits: the page goes');
    assert.strictEqual(m.says(), 'held: HUD');
    console.log('ok   hud cluster centre: waits for the display, sends only a change, the HUD comes first');
}

// a setting, off by default, in both lists
{
    const fs = require('fs'), path = require('path');
    const raw = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'app.json'), 'utf8');
    assert.ok(/"key": "clusterCentre", "label": "Cluster Centre", "type": "choice", "default": 0/.test(raw), 'app.json: Cluster Centre, off');
    const pages = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'pages.js'), 'utf8');
    assert.ok(/key: 'clusterCentre'[^\n]*default: 0/.test(pages), 'pages.js: Cluster Centre, off');
    console.log('ok   hud cluster centre: a setting, off by default');
}
