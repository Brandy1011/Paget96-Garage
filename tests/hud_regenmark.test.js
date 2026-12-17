// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The diesel filter's regeneration on BMW's own cluster (apps/p96_hud/regenmark.js, T400): it reads what Exhaust shares
// (apps/p96_exhaust/regenshare.js) and nothing stale, sits clear of BMW's places and our other cards, draws each state,
// sends only a changed card and gives way to the HUD for the rest of the drive (F214).
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');
const RM = require('../apps/p96_hud/regenmark');
const TM = require('../apps/p96_hud/turnmark');
const CM = require('../apps/p96_hud/coldmark');
const CE = require('../apps/p96_hud/centre');
const D = require('../apps/p96_hud/panel-draw');
const RS = require('../apps/p96_exhaust/regenshare');
const UNITS = require('../lib/units');
const { Canvas } = require('../kit/runtime/canvas');

// the note Exhaust writes is the note the HUD reads; old, future or broken notes are nothing
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-regenmark-'));
    let t = 1000000;
    const now = () => t;
    assert.strictEqual(RM.NAME, RS.NAME, 'the same file name as Exhaust');
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'no note: nothing');
    const share = new RS.RegenShare({ tmp: dir, now });
    share.put('running', { start: t - 240000, mins: 4, soot: 18.24, progress: 0.43, minsLeft: 11.4, untilKm: null });
    const n = RM.take({ tmp: dir, now });
    assert.ok(n && n.state === 'running' && n.minsLeft === 11 && n.progress === 0.43, 'Exhaust\'s running note read');
    t += RM.FRESH_MS + 1;
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'older than 15 s: nothing');
    t -= RM.FRESH_MS + 1 + 5000;
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'from the future: nothing');
    t += 5000;
    share.clear();
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'cleared by Exhaust: nothing');
    fs.writeFileSync(path.join(dir, RM.NAME), '{ broken');
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'a broken note: nothing');
    fs.writeFileSync(path.join(dir, RM.NAME), JSON.stringify({ v: 1, t: t, app: 'p96_exhaust', state: 'burning' }));
    assert.strictEqual(RM.take({ tmp: dir, now }), null, 'an unknown state: nothing');
    fs.unlinkSync(path.join(dir, RM.NAME)); fs.rmdirSync(dir);
    console.log('ok   hud filter cleaning on cluster: reads Exhaust\'s note, nothing old, future or broken');
}

// what it shows: running with minutes and progress, asked, the next one only when near, in the driver's units
{
    const km = UNITS.of('metric'), mi = UNITS.of('imperial');
    assert.deepStrictEqual(RM.view({ state: 'running', mins: 4, minsLeft: 11, progress: 0.43 }, km), { state: 'running', minsLeft: 11, mins: 4, progress: 0.45 });
    assert.deepStrictEqual(RM.view({ state: 'asked' }, km), { state: 'asked' });
    assert.deepStrictEqual(RM.view({ state: 'off', untilKm: 120 }, km), { state: 'near', dist: 120, unit: 'km' });
    assert.deepStrictEqual(RM.view({ state: 'off', untilKm: 120 }, mi), { state: 'near', dist: 70, unit: 'mi' });
    assert.deepStrictEqual(RM.view({ state: 'off', untilKm: 0 }, km), { state: 'near', dist: 10, unit: 'km' }, 'never "about 0"');
    assert.strictEqual(RM.view({ state: 'off', untilKm: 400 }, km), null, 'far away: nothing');
    assert.strictEqual(RM.view({ state: 'off', untilKm: null }, km), null, 'no estimate: nothing');
    assert.strictEqual(RM.view(null, km), null);
    const s = { setting: true, panel: false, held: false, view: { state: 'asked' } };
    assert.strictEqual(RM.wanted(s), true);
    const no = (k, v, why) => assert.strictEqual(RM.wanted(Object.assign({}, s, { [k]: v })), false, why);
    no('setting', false, 'off by default'); no('setting', undefined, 'not set'); no('panel', true, 'our own cluster picture is up');
    no('held', true, 'the HUD waits'); no('view', null, 'nothing to show');
    assert.strictEqual(RM.wanted(null), false);
    console.log('ok   hud filter cleaning on cluster: running, asked and near, in km or miles, only with the setting');
}

// its place: in the map slot, clear of BMW's places, the lamps and our other cards
{
    const m = RM.CARD, hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    D.CUTS.forEach((c) => assert.ok(!hit(m, c), 'clear of BMW\'s place ' + c.id));
    assert.ok(!hit(m, { x: 730, y: 0, w: 460, h: 128 }) && !hit(m, { x: 560, y: 652, w: 960, h: 68 }), 'clear of the lamps');
    assert.ok(!hit(m, CM.MARK) && !hit(m, TM.CARD) && !hit(m, CE.BOX), 'clear of the cold mark, the turn card and Cluster Centre');
    assert.ok(m.x >= 416 && m.x + m.w <= 1504 && m.y >= 80 && m.y + m.h <= 560, 'inside the map slot');
    console.log('ok   hud filter cleaning on cluster: clear of BMW\'s places and our other cards');
}

// what it draws: a dark grey ground, orange while running with its bar, amber when asked, teal when near; text fits
{
    const count = (cv, f) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (f(cv.d[i], cv.d[i + 1], cv.d[i + 2])) n++; return n; };
    const run = RM.draw(new Canvas(RM.CARD.w, RM.CARD.h), { state: 'running', minsLeft: 11, mins: 4, progress: 0.5 });
    assert.deepStrictEqual(Array.from(run.d.slice(0, 4)), [255, 154, 60, 255], 'the orange bar at the left');
    assert.deepStrictEqual(Array.from(run.d.slice((10 * RM.CARD.w + 200) * 4, (10 * RM.CARD.w + 200) * 4 + 4)), [16, 22, 30, 255], 'a dark grey ground');
    assert.ok(count(run, (r, g, b) => r > 240 && g > 140 && g < 170 && b < 80) > 1500, 'the orange title and the progress');
    assert.ok(count(run, (r, g, b) => r > 230 && g > 230 && b > 230) > 150, 'the minutes in white');
    const asked = RM.draw(new Canvas(RM.CARD.w, RM.CARD.h), { state: 'asked' });
    assert.ok(count(asked, (r, g, b) => r > 240 && g > 190 && g < 210 && b < 100) > 300, 'amber when asked');
    const near = RM.draw(new Canvas(RM.CARD.w, RM.CARD.h), { state: 'near', dist: 120, unit: 'km' });
    assert.ok(count(near, (r, g, b) => r < 140 && g > 220 && b > 240) > 300, 'teal when near');
    const cv = new Canvas(RM.CARD.w, RM.CARD.h);
    ['Filter cleaning due', 'about 120 min left', 'a steady drive helps', 'next in about 150 km'].forEach((x, i) => {
        const w = cv.textWidth(x, i ? 24 : 28, { literal: true, font: i ? undefined : 'bold' });
        assert.ok(22 + w <= RM.CARD.w - 8, x + ' fits the card (' + w + ' px)');
    });
    RM.draw(new Canvas(RM.CARD.w, RM.CARD.h), {}); RM.draw(new Canvas(RM.CARD.w, RM.CARD.h), null);
    console.log('ok   hud filter cleaning on cluster: each state drawn, the text fits');
}

function fakeRenderer() {
    const cr = new EventEmitter(), live = new Set(), sent = [];
    let ref = 0;
    Object.assign(cr, { ready: false, cuts: true, connect() {}, close() {}, status() {},
        image(o) { live.add(++ref); sent.push(['image', ref, o]); return ref; }, drop(r) { live.delete(r); },
        pixels(r, rects, px) { sent.push(['pixels', r, px.length]); return true; } });
    return { cr, live, sent, come() { cr.ready = true; cr.emit('ready'); } };
}

// waits for the display two minutes, one layer, sent again only when the card changes; the HUD comes first
{
    const m = new RM.RegenMark({ info() {}, warn() {} }), r = fakeRenderer(), v = { state: 'running', minsLeft: 11, mins: 4, progress: 0.45 };
    m._client = () => r.cr;
    m.show(true, v, 0); r.come();
    r.cr.emit('status', 'dcsm: Dcsm2 available for 60 s'); m.show(true, v, 100);
    assert.strictEqual(r.live.size, 0, 'the display up 60 s: nothing yet');
    r.cr.emit('status', 'dcsm: Dcsm2 available for 130 s'); m.show(true, v, 200);
    assert.strictEqual(r.live.size, 1, 'one layer');
    const img = r.sent.find((s) => s[0] === 'image')[2];
    assert.strictEqual(img.target, 'panel'); assert.strictEqual(img.x, RM.CARD.x); assert.strictEqual(img.y, RM.CARD.y);
    const n = r.sent.length;
    m.show(true, Object.assign({}, v), 1200);
    assert.strictEqual(r.sent.length, n, 'the same card: nothing sent');
    m.show(true, Object.assign({}, v, { minsLeft: 10 }), 2200);
    assert.strictEqual(r.sent.length, n + 1, 'a minute less: one picture');
    m.show(false, null, 3200);
    assert.strictEqual(r.live.size, 0, 'Exhaust stops: the card goes');
    m.show(true, v, 4200); r.come(); r.cr.emit('status', 'dcsm: Dcsm2 available for 300 s'); m.show(true, v, 4300);
    m.hudLost();
    assert.strictEqual(r.live.size, 0, 'the HUD waits: the card goes');
    m.show(true, v, 5300);
    assert.strictEqual(m.says(), 'held: HUD', 'and stays off this drive');
    m.reset();
    assert.strictEqual(m.says(), 'off');
    console.log('ok   hud filter cleaning on cluster: waits for the display, sends only a changed card, the HUD comes first');
}

// the setting is in both lists, off by default, and main.js reads Exhaust's note only with it on, never in the demo
{
    const app = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'app.json'), 'utf8');
    assert.ok(/"key": "clusterRegen", "label": "Filter cleaning on cluster", "type": "bool", "default": false/.test(app), 'app.json: off');
    const pages = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'pages.js'), 'utf8');
    assert.ok(/key: 'clusterRegen'[^\n]*default: false/.test(pages), 'pages.js: off');
    const main = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    assert.ok(/regenSet && registered && !guard\.tripped\(\) && !usingDemo\(\) && car\.carPresent\(\) \? RM\.view\(RM\.take\(\), U\)/.test(main), 'read only with the setting, a car and no demo');
    console.log('ok   hud filter cleaning on cluster: a setting, off by default, no demo');
}
