// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The HUD picture: every layout draws, black stays black at the rim (clear glass), Redline's colour rule holds.
const assert = require('assert');
const { Canvas } = require('../kit/runtime/canvas');
const H = require('../apps/p96_hud/hud-draw');
const f = { gear: 4, rpm: 6800, shift: 6000, redline: 6500, max: 7500, peak: 7000, blink: true, cue: { from: 4500, at: 6000, shift: true },
    readouts: [{ label: 'Oil', value: '104', unit: '°C' }], lap: { time: '1:42.3', delta: 0.31 }, turn: { dir: 'LEFT', dist: '1.2', unit: 'km', road: 'A1' } };
H.LAYOUTS.forEach((layout) => {
    const cv = new Canvas(H.IW, H.IH);
    H.draw(cv, Object.assign({ layout }, f));
    let lit = 0;
    for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i] + cv.d[i + 1] + cv.d[i + 2] > 60) lit++;
    assert.ok(lit > 2000, layout + ': draws something');
    const corner = (x, y) => { const p = (y * H.IW + x) * 4; return cv.d[p] + cv.d[p + 1] + cv.d[p + 2]; };
    assert.strictEqual(corner(0, 0) + corner(H.IW - 1, 0) + corner(0, H.IH - 1) + corner(H.IW - 1, H.IH - 1), 0, layout + ': the rim is clear glass');
});
const s = { shift: 6000, redline: 6500, cue: {} };
assert.strictEqual(H.segCol(1000, s), H.P.low);
assert.strictEqual(H.segCol(5800, s), H.P.mid);
assert.strictEqual(H.segCol(6500, s), H.P.high);
console.log('ok   p96_hud: ' + H.LAYOUTS.length + ' layouts, rim clear, segment colours');
// the app's own pages draw on the recorder (the head unit's path) with every layout and both tabs
const { Recorder } = require('../kit/runtime/record');
const UI = require('../lib/ui');
const P = require('../apps/p96_hud/pages');
const D = require('../apps/p96_hud/demo');
const act = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, nudge() {}, recentre() {}, demoOff() {} };
P.LAYOUTS.forEach((l) => [0, 1].forEach((tab) => {
    const rec = UI.shotRec(Recorder);
    P.draw(rec, D.frameAt(2000, {}), { page: 'main', tab, settings: Object.assign({}, P.DEFAULTS, { hudLayout: l[0] }), status: 'LIVE', statusColor: 'ok' }, 1, act);
    assert.ok(rec.targets.length > 3, l[0] + ' tab ' + tab + ': has targets');
}));
console.log('ok   p96_hud pages');
// the glass: the picture's place on the 800 x 480 scene, kept inside it; the test pattern draws the whole scene
const G = require('../apps/p96_hud/glass');
assert.deepStrictEqual(G.rectOf({ size: 100, x: 0, y: 0 }), { x: 120, y: 120, w: 560, h: 240 });
const big = G.rectOf({ size: 140, x: 300, y: 300 });
assert.ok(big.x + big.w <= 800 && big.y + big.h <= 480 && big.x >= 0 && big.y >= 0, 'the picture stays on the scene');
assert.strictEqual(G.testPattern(G.rectOf({})).w, 800);
// the alignment grid (T387): 8 columns and 4 rows across the picture and a centre cross
{
    const r = G.rectOf({ size: 100, x: 0, y: 0 }), t = G.testPattern(r);
    const at = (x, y) => Array.from(t.d.slice((y * t.w + x) * 4, (y * t.w + x) * 4 + 3));
    const lit = (x, y) => at(x, y).some((v) => v > 40);
    assert.ok(lit(r.x + r.w / 8, r.y + 20), 'the first column line');
    assert.ok(lit(r.x + 20, r.y + r.h / 4), 'the first row line');
    assert.ok(!lit(r.x + r.w / 16, r.y + r.h / 8), 'between the lines stays dark');
    assert.deepStrictEqual(at(r.x + r.w / 2 + 10, r.y + r.h / 2), [255, 220, 120], 'the centre cross');
}
console.log('ok   p96_hud glass');
// the HUD's size comes from the car's renderer: the smaller ones get the whole picture, in the middle
{
    assert.deepStrictEqual(G.sceneOf('panel:1920x720 hud:480x240'), { w: 480, h: 240 });
    assert.deepStrictEqual(G.sceneOf('panel:1920x720'), G.SCENE);
    assert.deepStrictEqual(G.sceneOf(undefined), G.SCENE);
    [[480, 240], [353, 203]].forEach((q) => {
        const sc = { w: q[0], h: q[1] }, r = G.rectOf({ size: 100, x: 0, y: 0 }, sc);
        assert.ok(Math.abs(r.x * 2 + r.w - sc.w) <= 1 && Math.abs(r.y * 2 + r.h - sc.h) <= 1, 'in the middle of ' + q.join(' x '));
        assert.ok(Math.abs(r.w / r.h - H.IW / H.IH) < 0.03 && r.w > sc.w * 0.8, 'as big as fits, not stretched');
        [[140, 400, 400], [140, -400, -400], [60, 400, -400]].forEach((z) => {
            const b = G.rectOf({ size: z[0], x: z[1], y: z[2] }, sc);
            assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= sc.w && b.y + b.h <= sc.h, 'stays on ' + q.join(' x '));
        });
        const t = G.testPattern(r, sc);
        assert.ok(t.w === sc.w && t.h === sc.h);
    });
    console.log('ok   p96_hud smaller head-up displays');
}
// the renderer went away and came back (a restart): the old picture is dropped, one new one is made, at the size told now
{
    const EventEmitter = require('events');
    const g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter(), live = new Set();
    let ref = 0, last = null;
    Object.assign(cr, { ready: false, targets: '', connect() {}, close() {}, set() {}, status() {}, pixels: () => true,
        image(o) { last = o; live.add(++ref); return ref; }, drop(r) { live.delete(r); } });
    g._client = () => cr;
    const f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    const come = (targets) => { cr.targets = targets; cr.ready = true; cr.emit('ready'); };
    g.show('on', {}, f, 1000);
    assert.strictEqual(live.size, 0, 'nothing before the renderer answered');
    come('panel:1920x720 hud:800x480'); cr.emit('status', 'targets: 2'); g.show('on', {}, f, 2000);
    assert.strictEqual(live.size, 1);
    cr.ready = false; cr.emit('disconnected'); g.show('on', {}, f, 3000);
    come('panel:1920x720 hud:480x240'); cr.emit('status', 'targets: 2'); g.show('on', {}, f, 4000); g.show('on', {}, f, 5000);
    assert.strictEqual(live.size, 1, 'one picture on the glass after a restart');
    assert.ok(last.x + last.w <= 480 && last.y + last.h <= 240);
    g.show('off');
    assert.strictEqual(live.size, 0);
    console.log('ok   p96_hud comes back after a restart');
}
// F350: the renderer says why it will not draw (a car it cannot identify answers the hello with an error, a layer ends in
// error): the page shows that reason, not "waiting for cluster-render"; a hello or a working layer clears it
{
    const EventEmitter = require('events');
    const g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter();
    let ref = 0;
    Object.assign(cr, { ready: false, targets: '', connect() {}, close() {}, set() {}, status() {}, pixels: () => true,
        image() { return ++ref; }, drop() {} });
    g._client = () => cr;
    const f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    g.show('on', {}, f, 1000);
    assert.strictEqual(g.says(), 'off');
    cr.emit('refused', 'hello', undefined, 'unknown vehicle');
    assert.strictEqual(g.says(), 'refused: unknown vehicle');
    cr.targets = 'hud:800x480'; cr.ready = true; cr.emit('ready');
    assert.strictEqual(g.says(), 'off', 'a hello clears it');
    g.layer = 5;
    cr.emit('refused', 'set', 99, 'not our layer');
    assert.strictEqual(g.says(), 'off', 'once connected, a refusal of another layer is no reason');
    cr.emit('layer', 4, 'error', 'other layer');
    assert.strictEqual(g.says(), 'off');
    cr.emit('layer', 5, 'error', 'shader failed');
    assert.strictEqual(g.says(), 'refused: shader failed');
    cr.emit('layer', 5, 'shown');
    assert.strictEqual(g.says(), 'off');
    g.show('off');
    assert.strictEqual(g.says(), 'off');
    console.log('ok   p96_hud says why the renderer will not draw');
}
// F214: the page names whatever else holds the HUD; BMW's own content and our own cluster picture keep their lines
{
    const P = require('../apps/p96_hud/pages');
    const on = { hudOn: 'on' };
    assert.ok(/held by robertn_waze_cluster/.test(P.glassLine('waiting behind robertn_waze_cluster', on)[0]), 'another app named');
    assert.ok(/car's own HUD content/.test(P.glassLine('parked behind stock', on)[0]), 'BMW\'s own: as before');
    assert.ok(!/held by/.test(P.glassLine('parked behind p96_hud', on)[0]), 'our own cluster picture is no other app');
    assert.strictEqual(P.glassLine('shown', on)[0], 'On the HUD now');
    assert.ok(/Off/.test(P.glassLine('waiting behind other', { hudOn: 'off' })[0]), 'off: said as off');
    assert.ok(/display service stopped/.test(P.glassLine('dcsm', on)[0]) && /no place on the HUD/.test(P.glassLine('noslot', on)[0]), 'F381 and F369 said');
    console.log('ok   p96_hud names what else holds the HUD (F214)');
}
// T424: the Test pattern is "shown" only once the renderer confirms this test's own frame; a "shown" left from the picture
// before it does not count; no word in 10 s: the page says so with the renderer's word, logged once
{
    const EventEmitter = require('events');
    const P = require('../apps/p96_hud/pages');
    const warned = [];
    const g = new G.Glass({ info() {}, warn(m) { warned.push(m); } }), cr = new EventEmitter();
    let ref = 0;
    Object.assign(cr, { ready: false, targets: '', connect() {}, close() {}, set() {}, status() {}, pixels: () => true,
        image() { return ++ref; }, drop() {} });
    g._client = () => cr;
    const f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    g.show('test', {}, f, 1000);
    assert.strictEqual(g.says(), 'off', 'connecting: the usual line');
    g.show('test', {}, f, 11500);
    assert.strictEqual(g.says(), 'test: no answer', 'no hello in 10 s: said');
    assert.ok(/not answered in 10 s/.test(P.glassLine(g.says(), { hudOn: 'test' })[0]));
    assert.strictEqual(warned.filter((m) => /Test pattern/.test(m)).length, 1, 'logged');
    g.show('off');
    // the picture was shown, then Test: the old "shown" is no word for the test's frame
    g.show('on', {}, f, 20000);
    cr.targets = 'hud:800x480'; cr.ready = true; cr.emit('ready'); cr.emit('status', 'targets: 2');
    g.show('on', {}, f, 21000); g.show('on', {}, f, 22000);
    cr.emit('target', 'hud', 'shown', '', '');
    assert.strictEqual(g.says(), 'shown');
    g.show('test', {}, f, 23000);
    assert.ok(g.layer > 0, 'the test frame made');
    assert.strictEqual(g.says(), 'test: sent', 'not shown before the renderer says so');
    assert.ok(/waiting for the HUD to confirm/.test(P.glassLine(g.says(), { hudOn: 'test' })[0]));
    g.show('test', {}, f, 34000);
    assert.strictEqual(g.says(), 'test: not shown: no word for this frame', 'no word in 10 s');
    cr.emit('layer', g.layer, 'shown');
    assert.strictEqual(g.says(), 'shown', 'confirmed: shown');
    assert.strictEqual(P.glassLine(g.says(), { hudOn: 'test' })[0], 'Test pattern on the HUD');
    // the seven lines for one photo: renderer, scene, the HUD's word, display, the test frame, refusal, the car; no position
    const dg = g.diag(0);
    assert.strictEqual(dg.length, 7, 'seven lines');
    assert.ok(/^Cluster renderer: connected/.test(dg[0]) && dg[1] === 'HUD scene: 800 x 480' && /^The HUD says: shown/.test(dg[2]), dg.join(' | '));
    assert.ok(dg[3] === 'Car\'s display: ready' && /^Test frame: \d+ x \d+ at \d+, \d+, confirmed$/.test(dg[4]) && dg[5] === 'Last refusal: none' && dg[6] === 'Car: standing', dg.join(' | '));
    assert.ok(/moving, 30 km\/h/.test(g.diag(30)[6]) && /not known/.test(g.diag(null)[6]), 'the car line');
    // moved: a new frame, confirmed again; the renderer's own word when it gives way
    g.show('test', { x: 20 }, f, 35000);
    assert.strictEqual(g.says(), 'test: sent');
    cr.emit('target', 'hud', 'parked', 'stock', '');
    g.show('test', { x: 20 }, f, 46000);
    assert.strictEqual(g.says(), 'test: not shown: parked behind stock');
    assert.ok(/The HUD says: parked behind stock/.test(P.glassLine(g.says(), { hudOn: 'test' })[0]));
    cr.emit('target', 'hud', 'shown', '', '');
    assert.strictEqual(g.says(), 'shown', 'the target shown after the test frame was made counts');
    g.show('on', {}, f, 47000);
    cr.emit('target', 'hud', 'parked', 'stock', '');
    assert.strictEqual(g.says(), 'parked behind stock', 'On: as before');
    g.show('off');
    console.log('ok   p96_hud Test pattern shown only from its own frame, 10 s with its reason (T424)');
}
// I451: the yellow band of M cars, from the shift point (or a lead before it) to the red zone, only with the oil warm
{
    const H = require('../apps/p96_hud/hud-draw');
    const { Canvas } = require('../kit/runtime/canvas');
    const w = { shift: 6200, redline: 6500, cold: null };
    assert.strictEqual(H.bandOf(w, 0), 6200, 'at the shift point');
    assert.strictEqual(H.bandOf(w, 1000), 5200, '1000 rpm before it');
    assert.strictEqual(H.bandOf(w, '1500'), 4700, 'a stored string counts too');
    assert.strictEqual(H.bandOf(w, 'off'), null, 'off');
    assert.strictEqual(H.bandOf(Object.assign({}, w, { cold: { rpm: 4500 } }), 0), null, 'cold oil: none');
    assert.strictEqual(H.bandOf({ shift: 6600, redline: 6500 }, 0), null, 'a shift point past the red zone: none');
    assert.strictEqual(H.bandOf({ shift: null, redline: 6500 }, 0), null, 'no shift point: none');
    const yellow = (layout, band) => {
        const cv = new Canvas(H.IW, H.IH);
        H.draw(cv, Object.assign(D.frameAt(0), { layout: layout, rpm: 1000, peak: null, band: band }));
        let n = 0;
        for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i] > 40 && cv.d[i + 1] > 30 && cv.d[i + 2] < cv.d[i + 1] * 0.8 && cv.d[i] >= cv.d[i + 1]) n++;
        return n;
    };
    ['drive', 'minimal'].forEach((l) => assert.ok(yellow(l, 4700) > yellow(l, null) + 50, l + ': the band drawn in yellow'));
    console.log('ok   p96_hud yellow shift band (I451)');
}
// I119: a road name our fonts cannot draw is left out, never question marks
{
    const H = require('../apps/p96_hud/hud-draw');
    const { Canvas } = require('../kit/runtime/canvas');
    ['Main Street', 'Königstraße', 'A1 Beograd-Niš', '中山路', 'Булевар'].forEach((s) => assert.ok(H.drawable(s, 24), s + ': drawn'));
    // (Cyrillic is drawn since the Russian font came with the Russian texts, 2026-12-15)
    ['הרצל', 'شارع', '세종대로', 'Οδός']
        .forEach((s) => assert.ok(!H.drawable(s, 24), s + ': left out'));
    const pic = (road) => {
        const cv = new Canvas(H.IW, H.IH);
        H.draw(cv, Object.assign(D.frameAt(0), { layout: 'turn', turn: { dir: 'left', dist: '200', unit: 'm', road: road } }));
        return cv.d;
    };
    const none = pic(null);
    assert.ok(Buffer.compare(Buffer.from(pic('הרצל')), Buffer.from(none)) === 0, 'Hebrew: the card as with no road');
    assert.ok(Buffer.compare(Buffer.from(pic('Main Street')), Buffer.from(none)) !== 0, 'a Latin road is drawn');
    console.log('ok   p96_hud road names only in letters the fonts have (I119)');
}
// F369: a cluster with no HUD place for apps ("slot locked", "accepted, not mapped") is said after a minute, not before;
// F381: the display service gone is said at once, logged as its own reason, until the target shows again
{
    const EventEmitter = require('events');
    const warned = [];
    const g = new G.Glass({ info() {}, warn(m) { warned.push(m); } }), cr = new EventEmitter();
    Object.assign(cr, { ready: true, targets: 'hud:480x240', connect() {}, close() {}, set() {}, status() {}, pixels: () => true, image: () => 1, drop() {} });
    g._client = () => cr;
    const f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    g.show('on', {}, f, 1000);
    cr.emit('target', 'hud', 'waiting', '', 'accepted, not mapped');
    g.show('on', {}, f, 30000);
    assert.ok(g.says() !== 'noslot', 'half a minute: not yet, a slow start is not taken for it');
    cr.emit('target', 'hud', 'waiting', '', 'slot locked');
    g.show('on', {}, f, 62000);
    assert.strictEqual(g.says(), 'noslot', 'a minute without a HUD place: said');
    assert.strictEqual(warned.filter((m) => /no HUD place/.test(m)).length, 1, 'logged once');
    g.show('on', {}, f, 70000);
    assert.strictEqual(warned.filter((m) => /no HUD place/.test(m)).length, 1, 'still once');
    cr.emit('target', 'hud', 'shown', '', '');
    assert.strictEqual(g.says(), 'shown', 'shown: no longer said');
    cr.emit('target', 'hud', 'lost', '', 'display service gone');
    assert.strictEqual(g.says(), 'dcsm', 'the display service gone: said at once');
    assert.strictEqual(warned.filter((m) => /Dcsm2/.test(m)).length, 1, 'logged as its own reason');
    cr.emit('target', 'hud', 'waiting', '', 'Dcsm2 not available');
    assert.strictEqual(warned.filter((m) => /Dcsm2/.test(m)).length, 1, 'once');
    assert.strictEqual(g.says(), 'dcsm');
    cr.emit('target', 'hud', 'shown', '', '');
    assert.strictEqual(g.says(), 'shown', 'back: no longer said');
    g.show('off');
    assert.strictEqual(g.says(), 'off');
    // the HUD asks the Store for a cluster-render without 0.8.17's 10 s drop
    const app = require('../apps/p96_hud/app.json');
    const v = String(app.requires['cluster-render'] || '0').split('.').map(Number);
    assert.ok(v[0] > 0 || v[1] > 8 || (v[1] === 8 && v[2] >= 18), 'cluster-render 0.8.18 or newer required');
    console.log('ok   p96_hud says when the cluster gives no HUD place or its display service is gone (F369, F381)');
    // F409: a renderer that never says hello is said after three minutes, logged once; a hello ends it
    const w2 = [], g2 = new G.Glass({ info() {}, warn(m) { w2.push(m); } }), cr2 = new EventEmitter();
    Object.assign(cr2, { ready: false, targets: 'hud:480x240', connect() {}, close() {}, set() {}, status() {}, pixels: () => true, image: () => 1, drop() {} });
    g2._client = () => { cr2.ready = false; return cr2; };
    g2.show('on', {}, f, 1000);
    g2.show('on', {}, f, 120000);
    assert.strictEqual(g2.says(), 'off', 'two minutes: not yet');
    g2.show('on', {}, f, 182000);
    g2.show('on', {}, f, 190000);
    assert.strictEqual(g2.says(), 'silent', 'three minutes without a hello: said');
    assert.strictEqual(w2.filter((m) => /has not answered/.test(m)).length, 1, 'logged once');
    assert.ok(/too old/.test(P.glassLine('silent', { hudOn: 'on' })[0]), 'the page names old car software');
    cr2.ready = true; cr2.emit('ready');
    assert.strictEqual(g2.says(), 'off', 'a hello: no longer said');
    g2.show('off');
    g2.show('on', {}, f, 400000);
    assert.strictEqual(g2.says(), 'off', 'off and on again: a new wait');
    console.log('ok   p96_hud says when cluster-render never answers (F409)');
}
// F194: cluster-render holds the app off until the next ignition ({"ev":"quarantine"} in place of the hello): the client
// sends nothing but a hello, the page says why, a hello clears it
{
    const EventEmitter = require('events');
    const { ClusterRender } = require('../apps/p96_hud/cluster_render_client');
    const c = new ClusterRender('p96_test'), sent = [];
    c.sock = { write(m) { sent.push(m); return true; } }; c.connected = true;
    let heard = null;
    c.on('quarantine', (r) => { heard = r; });
    c._event({ ev: 'quarantine', reason: 'two cluster restarts in 10 min' });
    assert.strictEqual(heard, 'two cluster restarts in 10 min');
    assert.strictEqual(c.ready, false);
    c._send({ op: 'set', ref: 1 }); c._write(Buffer.from([1, 2, 3]));
    assert.strictEqual(sent.length, 0, 'nothing sent while held off');
    c._send({ op: 'hello', app: 'p96_test' });
    assert.strictEqual(sent.length, 1, 'a hello still goes at a reconnect');
    c._event({ ev: 'hello', backend: 'gl', targets: 'hud' });
    c._send({ op: 'set', ref: 1 });
    assert.strictEqual(sent.length, 2, 'a hello answer ends it');
    c.sock = null; c.removeAllListeners();
    const g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter();
    Object.assign(cr, { ready: false, targets: '', connect() {}, close() {}, set() {}, status() {}, pixels: () => true, image: () => 1, drop() {} });
    g._client = () => cr;
    g.show('on', {}, Object.assign(D.frameAt(1000), { layout: 'drive' }), 1000);
    cr.emit('quarantine', 'two cluster restarts in 10 min');
    assert.ok(/^refused: held off until the next drive/.test(g.says()), g.says());
    cr.targets = 'hud:800x480'; cr.ready = true; cr.emit('ready');
    assert.strictEqual(g.says(), 'off', 'a hello clears it');
    g.show('off');
    console.log('ok   p96_hud quarantine: nothing sent, the reason shown');
}
// T81: nothing on the HUD until the car's display is up for a while; the renderer turned it off: said, nothing sent
{
    const R = require('../apps/p96_hud/ready'), EventEmitter = require('events');
    const g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter(), live = new Set();
    let ref = 0, text = null, asked = 0;
    Object.assign(cr, { ready: false, targets: 'hud:800x480', connect() {}, close() {}, set() {}, pixels: () => true,
        image() { live.add(++ref); return ref; }, drop(r) { live.delete(r); }, status() { asked++; if (text !== null) cr.emit('status', text); } });
    g._client = () => cr;
    const f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    const run = (from, to) => { for (let t = from; t <= to; t += 500) g.show('on', {}, f, t); };
    text = 'target hud: idle\ndcsm: Dcsm2 not available yet';
    g.show('on', {}, f, 0); cr.ready = true; cr.emit('ready'); run(500, 20000);
    assert.ok(live.size === 0 && g.says() === 'wait' && asked < 10, 'the display is not up');
    text = 'dcsm: Dcsm2 available for 3 s'; run(20500, 23500); text = 'dcsm: Dcsm2 available for 6 s'; run(24000, 24500);
    assert.strictEqual(live.size, 0, 'just up: not yet');
    const r = new R.Ready(); r.heard('dcsm: Dcsm2 available for 31 s', 50000);
    assert.strictEqual(r.state(50000), 'ok');
    r.heard('guard: hud overlay 0x1a 3: 1 strikes\ndcsm: Dcsm2 available for 31 s', 50000);
    assert.ok(r.state(50000) === 'wait' && r.state(50000 + 90000) === 'ok', 'a drop was counted: two minutes');
    text = 'dcsm: Dcsm2 available for 200 s'; run(25000, 40000);
    assert.strictEqual(live.size, 1, 'ready: one picture');
    text = 'guard: hud overlay 0x1a 3: disabled, 2 strikes\ndcsm: Dcsm2 available for 300 s'; run(40500, 80000);
    assert.ok(live.size === 0 && g.says() === 'blocked', 'turned off by the renderer');
    text = null; cr.ready = false; cr.emit('disconnected'); cr.ready = true; cr.emit('ready'); run(80500, 95000);
    assert.ok(live.size === 1 && g.says() !== 'blocked', 'an older renderer says nothing: drawn after a moment');
    assert.deepStrictEqual(R.read('guard: panel main 0x2 1: disabled, 2 strikes'), { blocked: false, strikes: 0, up: undefined }, 'another target is not the HUD');
    console.log('ok   p96_hud waits for the display and says when the renderer turned the HUD off');
}
// T140: the picture comes back. iDrive 7: it keeps its place before turn cards while our next turn is on. iDrive 8: offered again
{
    const EventEmitter = require('events'), f = Object.assign(D.frameAt(1000), { layout: 'drive' });
    const make = (backend, targets) => {
        const g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter(), sets = [], made = [];
        Object.assign(cr, { backend, ready: false, targets, connect() {}, close() {}, status() { cr.emit('status', 'targets: 2'); }, pixels: () => true,
            image(o) { made.push(o); return made.length; }, drop() {}, set(ref, o) { sets.push(o); } });
        g._client = () => cr;
        g.show('on', { keep: true }, f, 0); cr.ready = true; cr.emit('ready');
        const run = (from, to) => { for (let t = from; t <= to; t += 100) g.show('on', { keep: g.want !== false }, f, t); };
        run(100, 1000);
        return { g, cr, sets, made, run };
    };
    const a = make('id7', 'panel:1920x720,hud:800x480');
    assert.strictEqual(a.made[0].contend, true); assert.strictEqual(a.made[0].yield, undefined, 'calls and lists still win');
    a.cr.emit('target', 'hud', 'parked', 'stock', ''); a.run(1100, 60000);
    assert.strictEqual(a.sets.length, 0, 'iDrive 7: the renderer asks by itself');
    a.g.want = false; a.run(60100, 60200);
    assert.deepStrictEqual(a.sets, [{ contend: false }], 'next turn off: the turn card has the HUD');
    const b = make('id8', 'map:874x749,hud:353x203');
    assert.deepStrictEqual([b.made[0].x, b.made[0].w], [0, 353], 'iDrive 8: the whole width of its part');
    b.cr.emit('target', 'hud', 'shown', '', ''); b.run(1100, 40000);
    assert.strictEqual(b.sets.length, 0);
    b.cr.emit('target', 'hud', 'parked', '', ''); b.run(40100, 47000);
    assert.strictEqual(b.sets.length, 0, 'the car has a moment to bring it back by itself');
    b.run(47100, 48100); assert.deepStrictEqual(b.sets, [{ visible: false }]);
    b.cr.emit('target', 'hud', 'idle', '', ''); b.run(48200, 49200); assert.deepStrictEqual(b.sets[1], { visible: true });
    b.cr.emit('target', 'hud', 'parked', '', ''); b.run(49300, 63000); assert.strictEqual(b.sets.length, 2, 'the second time later');
    b.run(63100, 66000); assert.strictEqual(b.sets.length, 4);
    b.cr.emit('target', 'hud', 'shown', '', ''); b.run(66100, 200000); assert.strictEqual(b.sets.length, 4, 'shown: left alone');
    b.cr.emit('target', 'hud', 'parked', '', ''); b.run(200100, 208300); assert.strictEqual(b.sets.length, 5, 'after a while shown it starts over');
    assert.deepStrictEqual(G.roomOf({ size: 100 }, { w: 353, h: 203 }), { x: 0, y: 26 });
    console.log('ok   p96_hud comes back after the car or a phone had the HUD');
}
// the head unit's clock is set back while driving (GPS, network): the revs on the glass go on
{
    const EventEmitter = require('events'), g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter(), real = Date.now;
    let sent = 0;
    Object.assign(cr, { ready: false, targets: 'hud:800x480', connect() {}, close() {}, set() {}, drop() {}, image: () => 1,
        status() { cr.emit('status', 'targets: 2'); }, pixels() { sent++; return true; } });
    g._client = () => cr;
    const pic = (rpm) => Object.assign({}, f, { layout: 'drive', rpm }), rest = () => { const h = process.hrtime(); while (process.hrtime(h)[1] < 45e6); };
    try {
        g.show('on', {}, pic(2000)); cr.ready = true; cr.emit('ready'); g.show('on', {}, pic(2000));
        assert.strictEqual(sent, 1);
        Date.now = () => real() - 3600000;
        rest(); g.show('on', {}, pic(4000));
        assert.strictEqual(sent, 2, 'the clock went back an hour: the next picture still goes out');
    } finally { Date.now = real; }
    const main = require('fs').readFileSync(require('path').join(__dirname, '../apps/p96_hud/main.js'), 'utf8');
    assert.ok(/glass\.show\(mode, \{[^}]*\}, f\)/.test(main), 'the app leaves the time to the glass');
    console.log('ok   p96_hud the clock set back does not stop the glass');
}
// the service's picture budget: over it a picture waits; nothing sent for a second always goes
{
    const EventEmitter = require('events'), g = new G.Glass({ info() {}, warn() {} }), cr = new EventEmitter();
    let sent = 0;
    Object.assign(cr, { ready: false, targets: 'hud:800x480', connect() {}, close() {}, set() {}, drop() {}, image: () => 1,
        status() { cr.emit('status', 'targets: 2'); }, pixels() { sent++; return true; } });
    g._client = () => cr;
    const pic = (rpm) => Object.assign({}, f, { layout: 'drive', rpm });
    let t = 1e6;
    g.show('on', {}, pic(2000), t); cr.ready = true; cr.emit('ready'); g.show('on', {}, pic(2000), t);
    assert.strictEqual(sent, 1, 'the first whole picture');
    cr.emit('budget', 1, 4096, 'test');
    t += 100; g.show('on', {}, pic(5000), t);
    assert.strictEqual(sent, 1, 'over 1 KB/s: waits');
    t += 1000; g.show('on', {}, pic(5000), t);
    assert.strictEqual(sent, 2, 'a second later it goes');
    cr.emit('budget', 0, 4096, 'test');
    t += 50; g.show('on', {}, pic(6000), t);
    assert.strictEqual(sent, 3, 'no cap: as before');
    console.log('ok   p96_hud the picture budget');
}
// the tiles are drawn once: the second picture of a layout is the same as the first on a fresh canvas, and does not draw them
{
    const { ScaledCanvas } = require('../kit/runtime/canvas'), round = ScaledCanvas.prototype.roundRect;
    ['track', 'turn'].forEach((layout) => {
        const a = new Canvas(H.IW, H.IH), b = new Canvas(H.IW, H.IH), p = Object.assign({}, f, { layout });
        H.draw(a, p);
        H.draw(b, Object.assign({}, p, { rpm: 1000, gear: 2 }));
        let tiles = 0;
        ScaledCanvas.prototype.roundRect = function (x, y, w, h) { if (h > 60) tiles++; return round.apply(this, arguments); };
        try { H.draw(b, p); } finally { ScaledCanvas.prototype.roundRect = round; }
        assert.ok(Buffer.from(a.d.buffer).equals(Buffer.from(b.d.buffer)), layout + ': nothing of the picture before stays');
        assert.strictEqual(tiles, 0, layout + ': the tiles are not drawn again');
    });
    console.log('ok   p96_hud tiles drawn once');
}
// only what changed goes to the HUD: two frames a few hundred rpm apart differ in small boxes
{
    const D2 = require('../apps/p96_hud/demo');
    const a = new Canvas(H.IW, H.IH), b = new Canvas(H.IW, H.IH);
    H.draw(a, Object.assign(D2.frameAt(1000), { layout: 'drive' })); H.draw(b, Object.assign(D2.frameAt(1033), { layout: 'drive' }));
    const rs = G.changedBoxes(a.d, b.d, H.IW, H.IH), px = rs.reduce((n, r) => n + r.w * r.h, 0);
    assert.ok(px < H.IW * H.IH / 2, 'a small change sends a small part (' + px + ' of ' + H.IW * H.IH + ')');
    assert.strictEqual(G.packRects(b.d, H.IW, rs).length, px * 4);
    assert.strictEqual(G.changedBoxes(a.d, a.d, H.IW, H.IH).length, 0);
    console.log('ok   p96_hud changed boxes: ' + px + ' px of ' + H.IW * H.IH);
}
// the demo ends by itself once the car drives (F209): over 5 km/h for 2 s in a row; a single sample, a crawl or no speed keeps it
{
    const D3 = require('../apps/p96_hud/demo');
    const w = D3.moveWatch();
    assert.strictEqual(w.step(30, 0), false, 'one sample is not a drive');
    assert.strictEqual(w.step(4, 500), false);
    assert.strictEqual(w.step(30, 1000), false);
    assert.strictEqual(w.step(30, 2500), false, 'under 2 s');
    assert.strictEqual(w.step(30, 3000), true, '2 s over 5 km/h: the demo ends');
    const s = D3.moveWatch();
    [0, 1000, 2000, 3000, 9000].forEach((t) => assert.strictEqual(s.step(5, t), false, 'at 5 km/h it stays'));
    [0, 3000].forEach((t) => assert.strictEqual(s.step(null, t), false, 'no speed: it stays'));
    // the Test pattern ends after 90 s on in one go too (T367, T424); off starts the count again
    const tc = D3.testClock();
    assert.strictEqual(tc.step(true, 1000), false);
    assert.strictEqual(tc.step(true, 1000 + D3.TEST_MAX_MS - 1), false, 'under 90 s');
    assert.strictEqual(tc.step(false, 1000 + D3.TEST_MAX_MS - 1), false);
    assert.strictEqual(tc.step(true, 100000), false, 'off and on again: counted from here');
    assert.strictEqual(tc.step(true, 100000 + D3.TEST_MAX_MS), true, '90 s: Test ends');
    // main.js ends it through the same setting the DEMO pill turns off
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    assert.ok(/moving\.step\(car\.data\(\)\.speed[\s\S]{0,120}settings\.set\('demo', 'off'/.test(src), 'main.js does not end the demo');
    // the Test pattern covers the whole HUD (I370): it ends the same way, to On, and only while Test is chosen
    assert.ok(/val\('hudOn'\) !== 'test'[\s\S]{0,160}testMoving\.step\(car\.data\(\)\.speed[\s\S]{0,120}settings\.set\('hudOn', 'on'/.test(src), 'main.js does not end the Test pattern');
    console.log('ok   p96_hud demo and Test pattern end when the car drives');
}
// warm-up minutes (lib/warmup.js tracker, F332): no silly hours from a slow climb, no rate taken across a data gap
{
    const Wm = require('../lib/warmup');
    let tr = Wm.tracker();
    // 0.25 °C a minute with 50 °C to go: 200 min, no estimate
    for (let s = 0; s <= 120; s++) tr.feed(s * 1000, { oil: 40 + 0.25 * s / 60 });
    assert.strictEqual(tr.eta().oil, null, 'a 200 min estimate is shown: ' + tr.eta().oil);
    // 2 °C a minute, at 54 °C after two minutes: 18 min, shown
    tr = Wm.tracker();
    for (let s = 0; s <= 120; s++) tr.feed(s * 1000, { oil: 50 + 2 * s / 60 });
    assert.strictEqual(tr.eta().oil, 18);
    // a 10 minute gap in the readings while the oil sat (the car was off): the rate is not taken across the gap
    tr = Wm.tracker();
    for (let s = 0; s <= 60; s++) tr.feed(s * 1000, { oil: 40 });
    tr.feed(660000, { oil: 70 });
    tr.feed(661000, { oil: 70 });
    // a single reading after the gap: the typical rate of the first half minute (3 °C a minute, 20 °C to go)
    assert.strictEqual(tr.eta().oil, 7, 'the rate was taken across the gap: ' + tr.eta().oil);
    console.log('ok   warm-up minutes capped at 45, window starts again after a gap');
}
// cold oil: the red zone and the cues start at the one warm-up model's safe limit (D34), warm the scale is untouched
{
    const C = require('../apps/p96_hud/cold');
    const Wm = require('../lib/warmup');
    const rev = { redline: 6500, shift: 6200, max: 7000 };
    const warm = C.guard(rev, { oil: 95, coolant: 88 }, 'petrol');
    assert.deepStrictEqual(warm, { redline: 6500, shift: 6200, max: 7000, cold: null });
    const cold = C.guard(rev, { oil: 20, coolant: 15 }, 'petrol');
    assert.strictEqual(cold.redline, 4500, 'cold petrol: 4500');
    assert.strictEqual(cold.shift, 4500 - C.SHIFT_GAP);
    assert.strictEqual(cold.cold.redline, 6500, 'the engine redline kept for its mark');
    const mid = C.guard(rev, { oil: 60, coolant: 80 }, 'petrol');
    assert.strictEqual(mid.redline, Wm.state({ oil: 60, coolant: 80, redline: 6500, fuel: 'petrol' }).rpm, 'the same number as Datalog');
    assert.ok(mid.redline > 4500 && mid.redline < 6500);
    assert.strictEqual(C.guard({ redline: 4800, shift: 4500, max: 5000 }, { oil: 20 }, 'diesel').redline, 3000, 'cold diesel: 3000');
    assert.strictEqual(C.guard(rev, {}, 'petrol').redline, 4500, 'no temperature yet: the cold limit, never the redline');
    assert.strictEqual(C.guard(rev, {}, 'electric').cold, null, 'an electric car: no oil, no guard');
    // the shift point and its word come from the one rule Datalog's Warm-up page shows too (lib/warmup.js shift, I54)
    assert.strictEqual(cold.cold.word, 'COLD OIL', 'cold oil: the word');
    assert.strictEqual(mid.shift, Wm.shift(rev, Wm.state({ oil: 60, coolant: 80, redline: 6500, fuel: 'petrol' })).rpm, 'the same shift point as Datalog');
    assert.strictEqual(C.guard(rev, { coolant: 30 }, 'petrol').cold.word, 'COLD ENGINE', 'no oil value: held by the coolant');
    assert.strictEqual(C.guard(rev, {}, 'petrol').cold.word, 'NO TEMP', 'no temperature yet');
    assert.deepStrictEqual(Wm.shift(rev, Wm.state({ oil: 95, coolant: 88, redline: 6500 })), { rpm: 6200, cold: false, word: null }, 'warm: the engine\'s own shift point');
    assert.ok(C.guard({ redline: 6500, shift: 4000, max: 7000 }, { oil: 60 }, 'petrol').shift <= 4000, 'never above the engine\'s own shift point');
    // the picture draws with a cold frame in every layout
    H.LAYOUTS.forEach((layout) => {
        const cv = new Canvas(H.IW, H.IH);
        H.draw(cv, Object.assign({ layout }, f, { redline: cold.redline, shift: cold.shift, cold: cold.cold, rpm: 3000 }));
    });
    console.log('ok   p96_hud cold guard');
}
// T621: a settled gearbox oil lifts the cold limit; the turbo cool-down shows under 10 km/h before switch-off
{
    const C = require('../apps/p96_hud/cold');
    const rev = { redline: 6500, shift: 6200, max: 7000 };
    const held = C.guard(rev, { oil: 95, coolant: 88, gearbox: 50 }, 'petrol');
    assert.strictEqual(held.cold.word, 'COLD GEARBOX', 'a gearbox under its mark holds the revs');
    assert.strictEqual(C.guard(rev, { oil: 95, coolant: 88, gearbox: 50, settled: { gearbox: true } }, 'petrol').cold, null, 'settled: warm');
    const w = new C.Warm();
    // the gearbox stops at 50 °C (within 15 of its mark) for over a minute: settled
    for (let t = 0; t <= 90000; t += 250) w.feed(t, { oil: 95, coolant: 88, gearbox: 50, rpm: 1500, torque: 100 });
    assert.strictEqual(w.settled().gearbox, true, 'a gearbox oil that stopped rising near its mark settles');
    assert.strictEqual(w.coolLeft(), 0, 'gentle driving: no cool-down');
    // 20 s of hard use (4500 rpm): 30 + 3 per hard second of advice, counted from the 8th second
    for (let t = 91000; t <= 111000; t += 1000) w.feed(t, { rpm: 4500, torque: 300 });
    const left = w.coolLeft();
    assert.ok(left >= 60 && left <= 180, 'hard use: cool-down advised, ' + left);
    w.feed(112000, { rpm: 900, torque: 20 });
    w.feed(112500, { rpm: 6000, torque: 400 });   // under a second later: not taken
    assert.ok(w.coolLeft() <= left, 'fed once a second');
    assert.deepStrictEqual(C.coolReadout(80, 0), { label: 'Cool down', value: '1:20', unit: '', tone: 'warm' });
    assert.strictEqual(C.coolReadout(80, 50), null, 'driving on: not shown');
    assert.strictEqual(C.coolReadout(0, 0), null, 'nothing to cool');
    assert.strictEqual(C.coolReadout(9, null).value, '0:09');
    console.log('ok   p96_hud settled parts and cool-down (T621)');
}
// the speed as the dashboard shows it: the true speed plus what the dashboard reads over it
{
    const { ShownSpeed } = require('../apps/p96_hud/shownspeed');
    const m = (v) => ({ speed: { kmH: v, mlsH: 0 } }), d = new ShownSpeed();
    assert.strictEqual(d.of(100.4, 0), 100.4, 'nothing sent yet: the true speed');
    d.feed(m(103), 100.4, 1000);
    assert.strictEqual(Math.round(d.of(100.4, 1000)), 103);
    assert.strictEqual(Math.round(d.of(101.4, 1500)), 104, 'moves with the true speed');
    d.feed(m(60), 101, 2000); d.feed(m(140), 101, 2000); d.feed(m(1023), 101, 2000); d.feed(null, 101, 2000); d.feed({}, 101, 2000);
    assert.strictEqual(Math.round(d.of(100.4, 2000)), 103, 'a pair that cannot belong together is left out');
    assert.strictEqual(d.of(0, 3000), 0, 'standing is 0');
    assert.strictEqual(d.of(null, 3000), null);
    console.log('ok   p96_hud dashboard speed');
}
// the car's own state (F193): down at switch-off, none up while it starts or ends, up after 1.2 s wanted, 8 s after a take-down
{
    const { DriveGate, stateOf, WANT_MS, BACK_MS, UNKNOWN } = require('../apps/p96_hud/drive');
    assert.strictEqual(stateOf({ statusConditionVehicle: 'FAHREN' }), 10);
    assert.strictEqual(stateOf({ statusConditionVehicle: 12 }), 12);
    assert.strictEqual(stateOf({ statusConditionVehicle: 15 }), UNKNOWN);
    assert.strictEqual(stateOf({ statusConditionVehicle: 'SOMETHING_NEW' }), UNKNOWN);
    assert.strictEqual(stateOf({}), null);
    // a car that never says its state: up after WANT_MS, never held back further
    const n = new DriveGate();
    assert.strictEqual(n.step(true, 0), false);
    assert.strictEqual(n.step(true, WANT_MS - 1), false);
    assert.strictEqual(n.step(true, WANT_MS), true);
    // a break in wanting starts the wait again
    const b = new DriveGate();
    b.step(true, 0); b.step(false, 600);
    assert.strictEqual(b.step(true, WANT_MS + 100), false, 'wanted again: waits its own 1.2 s');
    assert.strictEqual(b.step(true, 2 * WANT_MS + 100), true);
    // ready to drive: up; drive readiness ends: down at once and the page says why; parked: stays down
    const g = new DriveGate();
    g.feed({ statusConditionVehicle: 'FAHREN' });
    g.step(true, 0);
    assert.strictEqual(g.step(true, WANT_MS), true);
    g.feed({ statusConditionVehicle: 'FAHRBEREITSCHAFT_BEENDEN' });
    assert.strictEqual(g.step(true, 5000), false, 'drive ended: taken down');
    assert.strictEqual(g.holds(), 'switching off');
    g.feed({ statusConditionVehicle: 5 });
    assert.strictEqual(g.step(true, 6000), false, 'ignition off: stays down');
    // getting ready: none put up, also once wanted long enough
    g.feed({ statusConditionVehicle: 8 });
    assert.strictEqual(g.step(true, 7000), false);
    assert.strictEqual(g.step(true, 9000), false);
    assert.strictEqual(g.holds(), 'starting');
    // ready again: 1.2 s wanted and BACK_MS after the take-down
    g.feed({ statusConditionVehicle: 10 });
    assert.strictEqual(g.step(true, 9100), false);
    assert.strictEqual(g.step(true, 9100 + WANT_MS), false, 'still within 8 s of the take-down');
    assert.strictEqual(g.holds(), 'starting');
    assert.strictEqual(g.step(true, 5000 + BACK_MS), true);
    assert.strictEqual(g.holds(), '');
    // a picture already up stays while the car says an unknown state or gets ready; ignition on (7) may put one up
    g.feed({ statusConditionVehicle: 15 });
    assert.strictEqual(g.step(true, 20000), true);
    g.feed({ statusConditionVehicle: 'FAHRBEREITSCHAFT_HERSTELLEN' });
    assert.strictEqual(g.step(true, 20100), true);
    const s = new DriveGate();
    s.feed({ statusConditionVehicle: 'PRUEFEN_ANALYSE_DIAGNOSE' });
    s.step(true, 0);
    assert.strictEqual(s.step(true, WANT_MS), true);
    const u = new DriveGate();
    u.feed({ statusConditionVehicle: 15 });
    u.step(true, 0);
    assert.strictEqual(u.step(true, 10000), false, 'unknown state: none put up');
    // not wanted: nothing held, nothing said
    assert.strictEqual(u.step(false, 10100), false);
    assert.strictEqual(u.holds(), '');
    console.log('ok   p96_hud drive gate (F193)');
}
// a call ringing (F201): away while it rings, back 2 s after, let go after 90 s; other call states keep the picture
{
    const { Call, stateOf, BACK_MS, MAX_RING_MS } = require('../apps/p96_hud/call');
    const quiet = { info() {}, warn() {} };
    assert.strictEqual(stateOf('INCOMING'), 1);
    assert.strictEqual(stateOf(2), 2);
    assert.strictEqual(stateOf({ aggregatedCallState: 'DISCONNECTED' }), 0);
    assert.strictEqual(stateOf({ a: 1, b: 2 }), null);
    assert.strictEqual(stateOf('LOUD'), null);
    const c = new Call(quiet);
    assert.strictEqual(c.away(0), false, 'never told: the picture stays');
    c.feed('DIALING', 0);
    assert.strictEqual(c.away(10), false, 'an outgoing call keeps the picture');
    c.feed('INCOMING', 1000);
    assert.strictEqual(c.away(1500), true);
    c.feed({ aggregatedCallState: 'ACTIVE' }, 5000);
    assert.strictEqual(c.away(5000 + BACK_MS - 1), true, 'answered: the card goes first');
    assert.strictEqual(c.away(5000 + BACK_MS), false);
    c.feed(1, 10000);
    assert.strictEqual(c.away(10000 + MAX_RING_MS), true);
    assert.strictEqual(c.away(10001 + MAX_RING_MS), false, 'a ring that never ends is let go');
    // the glass gives way without leaving cluster-render: the layer goes, the link stays, back at once after
    const EventEmitter = require('events');
    const cr = new EventEmitter();
    let made = 0, dropped = 0, closed = 0;
    Object.assign(cr, { ready: false, targets: '', connect() {}, close() { closed++; }, set() {}, status() {}, pixels: () => true,
        image: () => ++made, drop() { dropped++; } });
    const g = new G.Glass(quiet);
    g._client = () => cr;
    g.ready.state = () => 'ok'; g.ready.due = () => false;
    g.show('on', {}, { layout: 'race' }, 1000);
    cr.targets = 'hud:800x480'; cr.ready = true; cr.emit('ready');
    g.show('on', {}, { layout: 'race' }, 1100);
    assert.ok(g.layer, 'a layer is up');
    g.show('away', {}, null, 1200);
    assert.strictEqual(g.layer, 0, 'the layer goes for the call');
    assert.ok(dropped >= 1 && closed === 0 && g.cr === cr, 'the link stays');
    g.show('on', {}, { layout: 'race' }, 1300);
    assert.ok(g.layer > 0, 'back at once after');
    console.log('ok   p96_hud gives way to a ringing call (F201)');
}
// the car's own limit and cruise speed (I405): logged as they came, only when they change, never more than the cap
{
    const { CarSign, pick, MAX_LINES } = require('../apps/p96_hud/carsign');
    const lines = [];
    const s = new CarSign({ info: (x) => lines.push(x), warn() {} });
    const msg = { speed: { kmH: 52 }, xSpeedLimitAssist: { vSLISpeedValue: 50, countryCode: 7 }, cruise: { cruiseCtrlSpeedHUD: 120, ldmSym: 'ACC' } };
    assert.deepStrictEqual(Object.keys(pick(msg)), ['xSpeedLimitAssist', 'vSLISpeedValue', 'countryCode', 'cruiseCtrlSpeedHUD', 'ldmSym']);
    assert.strictEqual(pick({ speed: { kmH: 50 } }), null, 'only the speed: nothing to log');
    assert.strictEqual(s.feed('display', msg), true);
    assert.strictEqual(s.feed('display', Object.assign({}, msg, { speed: { kmH: 60 } })), false, 'the speed alone changed: not logged again');
    assert.strictEqual(s.feed('presentClassLimitSpeed', 10), true);
    assert.strictEqual(s.feed('presentClassLimitSpeed', 10), false);
    assert.ok(/^car sign: presentClassLimitSpeed 10$/.test(lines[1]), lines[1]);
    // the cruise readout member (F278) is logged with the rest, and only when it changes
    assert.deepStrictEqual(pick({ speed: { kmH: 90 }, activeCruiseControl: { shown: 1 } }), { activeCruiseControl: { shown: 1 } });
    assert.strictEqual(s.feed('display', Object.assign({}, msg, { activeCruiseControl: 1 })), true, 'cruise readout came: logged');
    assert.ok(/"activeCruiseControl":1/.test(lines[2]), lines[2]);
    assert.strictEqual(s.feed('display', Object.assign({}, msg, { activeCruiseControl: 1, speed: { kmH: 70 } })), false);
    for (let i = 0; i < MAX_LINES + 20; i++) s.feed('nextClassLimitSpeed', i);
    assert.strictEqual(lines.length, MAX_LINES, 'capped');
    console.log('ok   p96_hud logs the car\'s own limit and cruise speed (I405)');
}

// the Map layout was taken out: a car that had it saved gets Minimal, and every layout offered is drawn
{
    const D = require('../apps/p96_hud/hud-draw');
    assert.strictEqual(D.layoutOf('map'), 'minimal');
    assert.strictEqual(D.layoutOf(undefined), 'minimal');
    D.LAYOUTS.forEach((k) => assert.strictEqual(D.layoutOf(k), k));
    assert.ok(D.LAYOUTS.indexOf('map') < 0, 'no Map layout');
    console.log('ok   a saved Map layout is shown as Minimal');
}

// a manual G8x's gear (T616): the HUD's own watch of the cluster's display data hands each value to the kit, and the
// kit does not watch the same interface a second time
{
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    assert.ok(/DisplayDataServer', '1', \{\s*functionalLibraryData: \(v\) => \{\s*car\.displayGear\(v\);/.test(src), 'the display data does not reach car.displayGear');
    const groups = /new Car\(ctx, (\[[^\]]*\])\)/.exec(src);
    assert.ok(groups, 'Car groups not found');
    assert.ok(groups[1].indexOf('clusterDisplay') < 0, 'a second watch through the group clusterDisplay');
    const Car = require('../kit/runtime/car.js'), ClusterGear = require('../kit/runtime/cluster-gear.js');
    assert.strictEqual(typeof Car.prototype.displayGear, 'function');
    assert.strictEqual(ClusterGear.DISPLAY_IFACE, 'de.bmw.infotainment.displaydataserver.DisplayDataServer');
    console.log('ok   p96_hud hands the cluster display data to the kit for a manual\'s gear (T616)');
}

// F217 point 2 (T616): no glass and no cluster picture before the kit says the app is initialized; false holds it off
{
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    assert.ok(/let registered = !ctx\.initialized;/.test(src), 'no hold on ctx.initialized');
    assert.ok(/ctx\.initialized\.then\(\(ok\) => \{ registered = ok === true;/.test(src), 'a failed initialized() does not hold the picture off');
    assert.ok(/const wanted = !registered \? 'off'/.test(src), 'the glass does not wait for initialized');
    assert.ok(/const on = registered && /.test(src), 'the cluster picture does not wait for initialized');
    const mgu = require('fs').readFileSync(require('path').join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/\binitialized,/.test(mgu) && /initDone\(true\)/.test(mgu), 'the kit has no ctx.initialized');
    console.log('ok   p96_hud holds its glass and cluster picture until the app is initialized (F217)');
}

// the three TPMS handlers skip a null or missing struct and keep the last values (F439)
{
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'p96_hud', 'main.js'), 'utf8');
    const m = /'de\.bmw\.infotainment\.vehicle\.TPMS', '1', \{([\s\S]*?)\}, log, \{ pollMs/.exec(src);
    assert.ok(m, 'TPMS watch not found');
    const outer = { tyres: {} };
    const h = new Function('outer', 'Bus', 'return {' + m[1] + '};')(outer, require('../lib/bus'));
    for (const k of ['statusTyrePressure', 'statusTyreTemperature', 'statusTargetTyrePressure']) {
        assert.strictEqual(typeof h[k], 'function', k + ' missing');
        for (const bad of [null, undefined, 'x', 0]) h[k](bad);
    }
    assert.deepStrictEqual(outer.tyres, {}, 'a null struct changed the tyres');
    h.statusTyrePressure({ actualValuePressureTyreFLH: 250 });
    assert.ok(outer.tyres.p.FL > 1.7 && outer.tyres.p.FL < 1.75 && outer.tyres.p.RR === null);
    const kept = outer.tyres.p;
    h.statusTyrePressure(null);
    assert.strictEqual(outer.tyres.p, kept, 'a null struct dropped the last pressures');
    console.log('ok   p96_hud TPMS handlers skip a null struct (F439)');
}
// T587: the glass keeps its own states of the last minute and writes them to the log on a lost display, a refusal
// and a stalled frame; a stall is said once and ends when frames flow again
{
    const EventEmitter = require('events');
    const LM = require('../lib/lastminute');
    const warned = [];
    let clock = 0;
    const log = { info() {}, warn(m) { warned.push(m); } };
    const g = new G.Glass(log, LM.create({ log, now: () => clock })), cr = new EventEmitter();
    let pass = true;
    Object.assign(cr, { ready: true, targets: 'hud:480x240', connect() {}, close() {}, set() {}, status() {}, pixels: () => pass, image: () => 1, drop() {} });
    g._client = () => cr;
    const frame = (n) => Object.assign(D.frameAt(n * 1500), { layout: 'drive' });
    clock = 1000; g.show('on', {}, frame(1), clock);
    cr.emit('target', 'hud', 'shown', '', '');
    cr.emit('target', 'hud', 'lost', '', 'display service gone');
    assert.ok(warned.some((m) => /^last minute before "display lost"/.test(m)), 'a lost display dumps the last minute');
    assert.ok(warned.some((m) => /^ {2}-\d+ s hud: shown/.test(m)), 'with the states before it');
    cr.emit('target', 'hud', 'shown', '', '');
    cr.emit('refused', 'image', 1, 'busy');
    assert.ok(warned.some((m) => /^last minute before "renderer refused image"/.test(m)), 'a refusal dumps too');
    // frames that do not go out: said once after STALL_MS, then again only after they flowed
    cr.emit('ready'); cr.emit('status', 'targets: 2');
    clock += 200; g.show('on', {}, frame(1), clock);
    assert.ok(g.layer, 'drawing');
    pass = false; warned.length = 0;
    for (let i = 2; i < 40; i++) { clock = 1000 + i * 200; g.show('on', {}, frame(i), clock); }
    assert.strictEqual(warned.filter((m) => /^hud: frame stalled:/.test(m)).length, 1, 'a stall is said once');
    assert.strictEqual(warned.filter((m) => /^last minute before "frame stalled"/.test(m)).length, 1, 'and dumps once');
    pass = true; clock += 200; g.show('on', {}, frame(50), clock);
    pass = false; warned.length = 0;
    for (let i = 51; i < 60; i++) { clock += 200; g.show('on', {}, frame(i), clock); }
    assert.strictEqual(warned.filter((m) => /^hud: frame stalled:/.test(m)).length, 0, 'under STALL_MS after a sent frame: not said');
    // a Glass without one works as before
    const g2 = new G.Glass({ info() {}, warn() {} });
    assert.strictEqual(g2.lm, null);
    console.log('ok   p96_hud the last minute on a lost display, a refusal or a stalled frame (T587)');
}
