// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The cold engine mark on BMW's own cluster (apps/p96_hud/coldmark.js, T215): when it shows, where it sits, that it waits
// for the car's display, sends only when its text changes, and gives way to the HUD for the rest of the drive (F214).
const assert = require('assert');
const { EventEmitter } = require('events');
const CM = require('../apps/p96_hud/coldmark');
const D = require('../apps/p96_hud/panel-draw');

// warm at 90 °C, cold again only under 80 °C
{
    const c = new CM.Cold();
    assert.strictEqual(c.feed(40), true);
    assert.strictEqual(c.feed(89), true);
    assert.strictEqual(c.feed(90), false, 'warm at 90');
    assert.strictEqual(c.feed(85), false, 'no blinking between 80 and 90');
    assert.strictEqual(c.feed(null), false, 'no value: as it was');
    assert.strictEqual(c.feed(79), true, 'cold again under 80');
    console.log('ok   hud cold mark: warm at 90 °C, cold again under 80 °C');
}

// shown only with the setting, BMW's cluster, the engine running and a fresh cold oil value
{
    const s = { setting: true, panel: false, held: false, rpm: 800, oil: 40, oilFresh: true, cold: true };
    assert.strictEqual(CM.wanted(s), true);
    const no = (k, v, why) => assert.strictEqual(CM.wanted(Object.assign({}, s, { [k]: v })), false, why);
    no('setting', false, 'off by default'); no('panel', true, 'our cluster picture shows the cold limit itself');
    no('held', true, 'the HUD waits'); no('rpm', 0, 'the engine stopped'); no('rpm', undefined, 'no revs known');
    no('oil', null, 'no oil value'); no('oilFresh', false, 'an oil value older than 5 s'); no('cold', false, 'warm');
    assert.strictEqual(CM.wanted(null), false);
    console.log('ok   hud cold mark: only with the setting, the engine running and a fresh cold oil value');
}

// its place leaves BMW's gear, Check Control window and lamps free
{
    const m = CM.MARK, hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    D.CUTS.forEach((c) => assert.ok(!hit(m, c), 'the mark is clear of BMW\'s place ' + c.id));
    assert.ok(!hit(m, { x: 730, y: 0, w: 460, h: 128 }) && !hit(m, { x: 560, y: 652, w: 960, h: 68 }), 'clear of the lamps');
    assert.ok(m.x >= 416 && m.x + m.w <= 1504, 'inside the map slot');
    const { Canvas } = require('../kit/runtime/canvas');
    const cv = CM.draw(new Canvas(m.w, m.h), { oil: 46, unit: '°C' });
    let blue = 0;
    for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i + 2] > 200 && cv.d[i] < 150) blue++;
    assert.ok(blue > 300, 'a blue thermometer is drawn');
    console.log('ok   hud cold mark: clear of BMW\'s gear, messages and lamps');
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

// waits for the display two minutes, one layer, sent again only when the number changes
{
    const m = new CM.ColdMark(log), r = fakeRenderer();
    m._client = () => r.cr;
    m.show(true, { oil: 40, unit: '°C' }, 0); r.come();
    r.cr.emit('status', 'dcsm: Dcsm2 available for 60 s'); m.show(true, { oil: 40, unit: '°C' }, 100);
    assert.strictEqual(r.live.size, 0, 'the display up 60 s: nothing yet');
    r.cr.emit('status', 'dcsm: Dcsm2 available for 130 s'); m.show(true, { oil: 40, unit: '°C' }, 200);
    assert.strictEqual(r.live.size, 1, 'one layer');
    const img = r.sent.find((s) => s[0] === 'image')[2];
    assert.strictEqual(img.target, 'panel'); assert.strictEqual(img.x, CM.MARK.x);
    assert.strictEqual(m.says(), 'shown');
    const n = r.sent.length;
    m.show(true, { oil: 40.2, unit: '°C' }, 1200);
    assert.strictEqual(r.sent.length, n, 'the same number: nothing sent');
    m.show(true, { oil: 41, unit: '°C' }, 2200);
    assert.strictEqual(r.sent.length, n + 1, 'a new number: one picture');
    m.show(false, null, 3200);
    assert.strictEqual(r.live.size, 0, 'off: the layer goes');
    console.log('ok   hud cold mark: waits for the display, one layer, sends only a new number');
}

// the HUD comes first: once it waits, the mark is off for the drive, back at reset()
{
    const m = new CM.ColdMark(log), r = fakeRenderer();
    m._client = () => r.cr;
    m.show(true, { oil: 40, unit: '°C' }, 0); r.come(); r.cr.emit('status', 'dcsm: Dcsm2 available for 300 s');
    m.show(true, { oil: 40, unit: '°C' }, 100);
    assert.strictEqual(r.live.size, 1);
    m.hudLost();
    assert.strictEqual(r.live.size, 0, 'the HUD waits: the mark goes');
    m.show(true, { oil: 40, unit: '°C' }, 1100);
    assert.strictEqual(r.live.size, 0, 'and stays off this drive');
    assert.strictEqual(m.says(), 'held: HUD');
    m.reset();
    assert.strictEqual(m.says(), 'off');
    console.log('ok   hud cold mark: the HUD comes first for the rest of the drive');
}
