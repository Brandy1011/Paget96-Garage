// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The next turn on BMW's own cluster (apps/p96_hud/turnmark.js, T437): when it shows, where it sits, what it draws, that
// it sends only a changed turn and gives way to the HUD for the rest of the drive (F214), as the cold mark does.
const assert = require('assert');
const { EventEmitter } = require('events');
const TM = require('../apps/p96_hud/turnmark');
const CM = require('../apps/p96_hud/coldmark');
const D = require('../apps/p96_hud/panel-draw');
const { Canvas } = require('../kit/runtime/canvas');

const turn = { dir: 'RIGHT', dist: 350, unit: 'm', road: 'A10 / E19 Berliner Ring', plates: [{ num: 'A10', kind: 'road', color: 'blue' }, { num: 'E19', kind: 'europe' }], name: 'Berliner Ring', eta: '14:32' };

// shown only with the setting, BMW's cluster, the HUD not waiting, and a turn or a distance to show
{
    const s = { setting: true, panel: false, held: false, turn: turn };
    assert.strictEqual(TM.wanted(s), true);
    const no = (k, v, why) => assert.strictEqual(TM.wanted(Object.assign({}, s, { [k]: v })), false, why);
    no('setting', false, 'off by default'); no('setting', undefined, 'not set'); no('panel', true, 'our own cluster picture is up');
    no('held', true, 'the HUD waits'); no('turn', null, 'no route'); no('turn', { dir: null, dist: null, road: null }, 'a route with nothing known');
    assert.strictEqual(TM.wanted(Object.assign({}, s, { turn: { dir: 'DESTINATION', dist: 12, unit: 'km', left: true } })), true, 'the distance left alone');
    assert.strictEqual(TM.wanted(null), false);
    console.log('ok   hud turn on cluster: only with the setting, BMW\'s cluster and a turn to show');
}

// its place: in the map slot, clear of BMW's gear, Check Control window, lamps and the cold mark, above the y 636 floor
{
    const m = TM.CARD, hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    D.CUTS.forEach((c) => assert.ok(!hit(m, c), 'the card is clear of BMW\'s place ' + c.id));
    assert.ok(!hit(m, { x: 730, y: 0, w: 460, h: 128 }) && !hit(m, { x: 560, y: 652, w: 960, h: 68 }), 'clear of the lamps');
    assert.ok(!hit(m, CM.MARK), 'clear of the cold mark');
    assert.ok(m.x >= 416 && m.x + m.w <= 1504 && m.y >= 80 && m.y + m.h <= 560, 'inside the map slot');
    console.log('ok   hud turn on cluster: clear of BMW\'s gear, messages, lamps and the cold mark');
}

// what it draws: a dark grey ground (pure black lights the backlight), the cyan arrow, white distance, plates and the flag
{
    const count = (cv, f) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (f(cv.d[i], cv.d[i + 1], cv.d[i + 2])) n++; return n; };
    const cv = TM.draw(new Canvas(TM.CARD.w, TM.CARD.h), turn);
    assert.deepStrictEqual(Array.from(cv.d.slice(0, 4)), [16, 22, 30, 255], 'a dark grey ground, not pure black');
    assert.ok(count(cv, (r, g, b) => r < 160 && g > 200 && b > 220) > 300, 'the cyan arrow');
    assert.ok(count(cv, (r, g, b) => r > 230 && g > 230 && b > 230) > 300, 'the distance in white');
    assert.ok(count(cv, (r, g, b) => r < 160 && g < 200 && b > 240) > 40, 'the blue A plate');
    const dest = TM.draw(new Canvas(TM.CARD.w, TM.CARD.h), { dir: 'DESTINATION', dist: 12, unit: 'km', left: true });
    assert.ok(count(dest, (r, g, b) => r < 160 && g > 200 && b > 220) > 150, 'the flag for the distance left');
    TM.draw(new Canvas(TM.CARD.w, TM.CARD.h), {});
    TM.draw(new Canvas(TM.CARD.w, TM.CARD.h), null);
    console.log('ok   hud turn on cluster: arrow, distance, plates and the flag on a dark grey card');
}

function fakeRenderer() {
    const cr = new EventEmitter(), live = new Set(), sent = [];
    let ref = 0;
    Object.assign(cr, { ready: false, cuts: true, connect() {}, close() {}, status() {},
        image(o) { live.add(++ref); sent.push(['image', ref, o]); return ref; }, drop(r) { live.delete(r); },
        pixels(r, rects, px) { sent.push(['pixels', r, px.length]); return true; } });
    return { cr, live, sent, come() { cr.ready = true; cr.emit('ready'); } };
}
const log = { info() {}, warn() {} };

// waits for the display two minutes, one layer, sent again only when the turn changes; the HUD comes first
{
    const m = new TM.TurnMark(log), r = fakeRenderer();
    m._client = () => r.cr;
    m.show(true, turn, 0); r.come();
    r.cr.emit('status', 'dcsm: Dcsm2 available for 60 s'); m.show(true, turn, 100);
    assert.strictEqual(r.live.size, 0, 'the display up 60 s: nothing yet');
    r.cr.emit('status', 'dcsm: Dcsm2 available for 130 s'); m.show(true, turn, 200);
    assert.strictEqual(r.live.size, 1, 'one layer');
    const img = r.sent.find((s) => s[0] === 'image')[2];
    assert.strictEqual(img.target, 'panel'); assert.strictEqual(img.x, TM.CARD.x); assert.strictEqual(img.y, TM.CARD.y);
    assert.strictEqual(m.says(), 'shown');
    const n = r.sent.length;
    m.show(true, Object.assign({}, turn), 1200);
    assert.strictEqual(r.sent.length, n, 'the same turn: nothing sent');
    m.show(true, Object.assign({}, turn, { dist: 300 }), 2200);
    assert.strictEqual(r.sent.length, n + 1, 'a new distance: one picture');
    m.show(false, null, 3200);
    assert.strictEqual(r.live.size, 0, 'the route ends: the layer goes');
    m.show(true, turn, 4200); r.come(); r.cr.emit('status', 'dcsm: Dcsm2 available for 300 s'); m.show(true, turn, 4300);
    assert.strictEqual(r.live.size, 1);
    m.hudLost();
    assert.strictEqual(r.live.size, 0, 'the HUD waits: the card goes');
    m.show(true, turn, 5300);
    assert.strictEqual(m.says(), 'held: HUD', 'and stays off this drive');
    m.reset();
    assert.strictEqual(m.says(), 'off');
    console.log('ok   hud turn on cluster: waits for the display, sends only a changed turn, the HUD comes first');
}

// the setting is in both lists, off by default, and main.js asks the guidance for it with the HUD off too
{
    const fs = require('fs'), path = require('path');
    const app = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'app.json'), 'utf8'));
    const list = app.settings || (app.ui && app.ui.settings) || [];
    const raw = JSON.stringify(app);
    assert.ok(/"key":"clusterTurn","label":"Turn on cluster","type":"bool","default":false/.test(raw) || list.some((s) => s.key === 'clusterTurn' && s.default === false), 'app.json: Turn on cluster, off');
    const pages = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'pages.js'), 'utf8');
    assert.ok(/key: 'clusterTurn'[^\n]*default: false/.test(pages), 'pages.js: Turn on cluster, off');
    const main = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    assert.ok(/wanted: \(\) => [^\n]*val\('clusterTurn'\) === true/.test(main), 'the guidance is read for the cluster card with the HUD off');
    console.log('ok   hud turn on cluster: a setting, off by default, guidance read for it');
}
