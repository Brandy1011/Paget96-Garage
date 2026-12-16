// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Lights, Saved looks (looks.js and the card in pages.js): a look keeps the whole cabin, reads back safe, knows when the
 * cabin is it, and the card's places, buttons and dialogs are targets. Plain node, Node 8 compatible:
 *
 *   node tests/p96_lights_looks.test.js
 */
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_lights');
const LK = require(path.join(APP, 'looks'));
const P = require(path.join(APP, 'pages'));
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const sc = (rgb, kind) => ({ kind: kind || 'solid', upper: { rgb: rgb, bright: 70 }, lower: { rgb: rgb, bright: 70 }, speed: 2 });

test('looks: a look is a copy of the whole cabin; the cabin is it until something changes', () => {
    const scene = sc([30, 80, 255]), regions = { handles: { rgb: [150, 40, 255], bright: 60 } }, modes = { on: true, comfort: [30, 80, 255], sport: [255, 30, 20], eco: [40, 220, 90] };
    const lk = LK.of('  Night   drive ', scene, regions, modes);
    assert.strictEqual(lk.name, 'Night drive');
    regions.handles.rgb[0] = 0; scene.upper.bright = 10;
    assert.deepStrictEqual(lk.regions.handles.rgb, [150, 40, 255], 'a copy');
    assert.strictEqual(lk.scene.upper.bright, 70);
    assert.ok(LK.same(lk, sc([30, 80, 255]), { handles: { rgb: [150, 40, 255], bright: 60 } }, modes));
    assert.ok(!LK.same(lk, sc([30, 80, 255], 'breathing'), { handles: { rgb: [150, 40, 255], bright: 60 } }, modes), 'another effect');
    assert.ok(!LK.same(lk, sc([30, 80, 255]), {}, modes), 'a region less');
    assert.ok(!LK.same(lk, sc([30, 80, 255]), { handles: { rgb: [150, 40, 255], bright: 60 } }, { on: false }), 'drive mode colours off');
    // with the drive mode colours off, their colours do not matter
    const off = LK.of('x', scene, {}, { on: false, comfort: [1, 2, 3] });
    assert.ok(LK.same(off, scene, {}, { on: false, comfort: [9, 9, 9] }));
    assert.deepStrictEqual(LK.colours(lk), [[30, 80, 255], [150, 40, 255]]);
    assert.deepStrictEqual(LK.colours(LK.of('r', sc([1, 2, 3], 'rainbow'), {}, {})), [], 'Rainbow has no colours of its own');
});
test('looks: the kept list reads back safe: 8 places, odd entries empty, values in range', () => {
    const list = LK.clean([LK.of('A', sc([255, 0, 0]), {}, {}), 'x', { name: 'B' }, { name: 'C', scene: { kind: 'disco', upper: { rgb: [300, -4, 7.6], bright: 140 } }, regions: { 'bad key!': { rgb: [1, 2, 3], bright: 5 }, dash: { rgb: [1, 2], bright: 5 } } }]);
    assert.strictEqual(list.length, LK.MAX);
    assert.strictEqual(list[0].name, 'A');
    assert.strictEqual(list[1], null); assert.strictEqual(list[2], null);
    assert.deepStrictEqual(list[3].scene, { kind: 'solid', upper: { rgb: [255, 0, 8], bright: 100 }, lower: { rgb: [255, 0, 8], bright: 100 }, speed: 2, own: false });
    assert.deepStrictEqual(list[3].regions, {});
    assert.ok(list.slice(4).every((x) => x === null));
    assert.strictEqual(LK.clean(null).length, LK.MAX);
    assert.strictEqual(LK.clean(JSON.parse(JSON.stringify(list)))[0].name, 'A', 'through JSON');
});
test('looks: the name keyboard types, spaces once, deletes and stops at 16', () => {
    let t = '';
    const press = (s, k) => UI.keyPress(s, k, LK.NAME_MAX);
    ['N', 'I', 'G', 'H', 'T', 'space', 'space', '2'].forEach((k) => { t = press(t, k); });
    assert.strictEqual(t, 'NIGHT 2');
    assert.strictEqual(press(t, 'delete'), 'NIGHT ');
    for (let i = 0; i < 30; i++) t = press(t, 'A');
    assert.strictEqual(t.length, LK.NAME_MAX);
    assert.strictEqual(LK.nameOf('a\nb'), 'a b');
});

/* ---------- Fade through 2 to 5 colours ---------- */
const SC = require(path.join(APP, 'scenes'));
test('fade: through every colour in turn and back to the first; two colours fade as before', () => {
    const cs = [[255, 0, 0], [0, 255, 0], [0, 0, 255]], s = Object.assign(sc([255, 0, 0], 'fade'), { colours: cs }), light = { part: 'upper', name: 'Dash', y: 0 };
    const at = (ms) => SC.lightAt(s, light, ms).rgb;
    assert.deepStrictEqual(at(0), cs[0]);
    assert.deepStrictEqual(at(4000), cs[1]);
    assert.deepStrictEqual(at(8000), cs[2]);
    assert.deepStrictEqual(at(12000), cs[0], 'the last back into the first');
    assert.ok(at(2000).every((c, i) => Math.abs(c - [128, 128, 0][i]) <= 1), 'half way between red and green: ' + at(2000));
    assert.deepStrictEqual(SC.lightAt(Object.assign({}, s, { speed: 3 }), light, 4000 * 0.55).rgb, cs[1], 'Fast');
    const two = { kind: 'fade', upper: { rgb: [255, 0, 0], bright: 70 }, lower: { rgb: [0, 0, 255], bright: 70 }, speed: 2 };
    for (let ms = 0; ms < 16000; ms += 700) assert.deepStrictEqual(SC.lightAt(Object.assign({}, two, { colours: [[255, 0, 0], [0, 0, 255]] }), light, ms).rgb, SC.lightAt(two, light, ms).rgb, String(ms));
});
test('fade: starts from the colour on and the next one, adds one not in it yet; a look keeps its colours', () => {
    const PAL = P.COLOURS;
    assert.deepStrictEqual(LK.fadeStart(PAL[5][1], PAL), [PAL[5][1], PAL[6][1]]);
    assert.deepStrictEqual(LK.fadeNext([PAL[7][1], PAL[0][1]], PAL), PAL[1][1]);
    assert.deepStrictEqual(LK.fadeStart([1, 2, 3], PAL), [[1, 2, 3], PAL[0][1]], 'a colour not in the list: the list from its start');
    const s = Object.assign(sc([30, 80, 255], 'fade'), { colours: [[30, 80, 255], [150, 40, 255], [120, 200, 255]] });
    const lk = LK.of('Calm', s, {}, {});
    assert.deepStrictEqual(lk.scene.colours, s.colours);
    assert.deepStrictEqual(LK.colours(lk), s.colours);
    assert.ok(LK.same(lk, s, {}, {}));
    assert.ok(!LK.same(lk, Object.assign({}, s, { colours: s.colours.slice(0, 2) }), {}, {}), 'one colour less is another look');
    assert.strictEqual(LK.of('x', Object.assign({}, s, { colours: [[1, 2, 3]] }), {}, {}).scene.colours, undefined, 'one colour is no fade list');
});

test('drive mode crossing: 1.5 s from the colour before into the new one, eased, then the scene after it', () => {
    const blue = { rgb: [30, 80, 255], bright: 70 }, red = [255, 30, 20], light = { part: 'upper', name: 'Dash', y: 0 };
    const then = sc(red), s = Object.assign({}, then, { kind: 'cross', from: blue, then: then });
    assert.strictEqual(SC.lasts(s), 1500);
    assert.ok(SC.moves(s), 'written as it goes');
    assert.deepStrictEqual(SC.lightAt(s, light, 0), blue);
    const mid = SC.lightAt(s, light, 750).rgb;
    assert.ok(mid.every((c, i) => Math.abs(c - Math.round((blue.rgb[i] + red[i]) / 2)) <= 1), 'half way at 0.75 s: ' + mid);
    assert.deepStrictEqual(SC.lightAt(s, light, 1500).rgb, red);
    assert.deepStrictEqual(SC.lightAt(s, light, 9000).rgb, red, 'stays at the new colour');
    assert.ok(SC.lightAt(s, light, 200).rgb[0] - blue.rgb[0] < (red[0] - blue.rgb[0]) * 200 / 1500, 'eased: slow at the start');
    assert.strictEqual(P.MODE_COLOURS.cross, true, 'on by default');
});

test('Lines and Backlight: chips where the car has two of their regions; a light with no name its own chip', () => {
    const LIN = require(path.join(APP, 'lin')), s = LIN.sample();
    const keys = P.regionsOf(s).map((r) => r[0]);
    assert.deepStrictEqual(keys.slice(0, 3), ['all', 'lines', 'backlight']);
    assert.deepStrictEqual(P.membersOf('lines', s), ['dash', 'frontDoors', 'rearDoors']);
    assert.deepStrictEqual(P.membersOf('backlight', s), ['pockets', 'handles']);
    assert.deepStrictEqual(P.membersOf('dash', s), ['dash'], 'a region is itself');
    const dashOnly = s.filter((l) => P.regionOf(l) === 'dash' || P.regionOf(l) === 'pockets');
    assert.ok(P.regionsOf(dashOnly).every((r) => r[0] !== 'lines' && r[0] !== 'backlight'), 'one region of a group: no group chip');
    const odd = { loc: 0x44, name: 'Light 44', part: 'lower' };
    const regs = P.regionsOf(s.concat([odd]));
    assert.deepStrictEqual(regs[regs.length - 1], ['loc|68', 'Other: light 0x44']);
    assert.ok(P.inRegion(odd, 'loc|68') && !P.inRegion(s[0], 'loc|68'));
    assert.deepStrictEqual(P.ownOf(odd, { 'loc|68': { rgb: [1, 2, 3], bright: 50 } }), { rgb: [1, 2, 3], bright: 50 });
    const dashLight = s.filter((l) => P.regionOf(l) === 'dash')[0];
    assert.ok(P.inRegion(dashLight, 'dash'));
});

test('A single strip: a chip of its own after the regions, by its name, kept while it has a colour', () => {
    const LIN = require(path.join(APP, 'lin')), s = LIN.sample(), regs = P.regionsOf(s);
    const line = s.filter((l) => l.loc === 0x05)[0];
    assert.ok(line, 'the driver front door line in the sample');
    assert.deepStrictEqual(P.withStrips(regs, [], {}, s), regs, 'none picked: the chips as they were');
    const one = P.withStrips(regs, ['loc|5'], {}, s);
    assert.deepStrictEqual(one[one.length - 1], ['loc|5', line.name], 'picked: its chip last, by its name');
    assert.deepStrictEqual(P.withStrips(regs, [], { 'loc|5': { rgb: [1, 2, 3], bright: 50 } }, s).slice(-1)[0][0], 'loc|5', 'a colour of its own keeps the chip');
    assert.strictEqual(P.withStrips(regs, ['loc|5', 'loc|5'], { 'loc|5': { rgb: [1, 2, 3], bright: 50 } }, s).length, regs.length + 1, 'one chip a strip');
    assert.strictEqual(P.withStrips(regs, ['loc|250'], {}, s).length, regs.length, 'a light this car has not: no chip');
    const odd = { loc: 0x44, name: 'Light 44', part: 'lower' };
    assert.strictEqual(P.withStrips(P.regionsOf(s.concat([odd])), ['loc|68'], {}, s.concat([odd])).length, P.regionsOf(s.concat([odd])).length, 'a light without a name has its chip already');
    assert.deepStrictEqual(P.stripKeys(['loc|5'], { dash: {}, 'loc|9': {} }), ['loc|5', 'loc|9']);
    assert.deepStrictEqual(P.ownOf(line, { frontDoors: { rgb: [9, 9, 9], bright: 50 }, 'loc|5': { rgb: [1, 2, 3], bright: 50 } }).rgb, [1, 2, 3], 'the strip\'s own colour before its region\'s');
});

test('A single strip: a tap on the rendered cabin picks the light of the region under it, mirrored for right-hand drive', () => {
    const C3 = require(path.join(__dirname, '..', 'lib', 'car3d'));
    if (!C3.hasSet('cabin') || !C3.hasSet('cab45')) { console.log('  (no car pack: the pick skipped)'); return; }
    const LIN = require(path.join(APP, 'lin')), s = LIN.sample();
    const f = P.cabinFrame(true, { yaw: 35, elev: 45 }, 0);
    const at = (u, v, g) => C3.cabinPoint(f.box, f.view, u, v, Object.assign({ group: g }, f.opts));
    // the passenger's front door line faces the camera at rest (from above at the rear left)
    const p = at(0.94, 0.35, 'frontDoors');
    assert.strictEqual(P.pickStrip(p.x, p.y, s, false).loc, 0x0c, 'left-hand drive: the passenger front door line');
    assert.strictEqual(P.pickStrip(p.x, p.y, s, true).loc, 0x05, 'right-hand drive: the driver\'s, on the right');
    const d = at(0.5, 0.17, 'dash');
    assert.strictEqual(P.regionOf(P.pickStrip(d.x, d.y, s, false)), 'dash', 'the dash');
    assert.strictEqual(P.pickStrip(f.box.x + 2, f.box.y + 2, s, false), null, 'a corner of the picture: nothing');
    assert.strictEqual(P.pickStrip(p.x, p.y, s.filter((l) => P.regionOf(l) !== 'frontDoors'), false), null, 'a region this car has no light in: nothing');
});

/* ---------- the card ---------- */
const nop = () => {};
function draws(looks, extra) {
    const calls = [];
    const act = new Proxy({}, { get: (o, k) => (k === 'then' ? undefined : (a) => calls.push([k, a])) });
    const v = Object.assign({ armed: true, moving: false, ambient: { state: 'ok', n: 0, lights: [], scene: sc([30, 80, 255]), ours: true }, modes: P.MODE_COLOURS, regionColours: {}, region: 'all',
        view: { yaw: 0, pitch: 30, roll: 0 }, looks: looks, lamps: {}, presets: [], flash: {}, live: { rows: [] }, coding: {}, bmw: {} }, extra || {});
    const st = { page: 'main', tab: 0, topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: 0 };
    const texts = [];
    let rec;
    for (let i = 0; i < 30; i++) {
        // the last frame after the dialogs' fade in (MS.base): their buttons are targets once they are half open
        if (i === 29) { const e = Date.now() + 400; while (Date.now() < e) { /* the clock moves on */ } }
        rec = new Recorder(1600, 520);
        const t0 = rec.text.bind(rec);
        texts.length = 0;
        rec.text = (s, x, y, z, c, o) => { texts.push(String(s)); return t0(s, x, y, z, c, o); };
        P.draw(rec, v, st, 1 + i / 60, act);
    }
    return { rec: rec, calls: calls, texts: texts };
}
test('looks card: Saved looks on the Colour card opens it; its places, Done, Save, Rename and Delete are targets', () => {
    const list = LK.clean([LK.of('Night drive', sc([30, 80, 255]), {}, {}), LK.of('Track', sc([255, 30, 20], 'wave'), {}, {})]);
    const closed = draws({ open: false, list: list, on: [] });
    const b = closed.rec.targets.filter((q) => q.key === 'p96button|llooks')[0];
    assert.ok(b, 'Saved looks button'); b.run();
    assert.deepStrictEqual(closed.calls.pop(), ['looksOpen', true]);
    const open = draws({ open: true, list: list, sel: 1, on: [true, false] });
    assert.ok(open.texts.indexOf('Night drive') >= 0 && open.texts.indexOf('Track') >= 0 && open.texts.filter((s) => s === 'Empty').length === 6, open.texts.join(' | '));
    assert.ok(open.texts.some((s) => /^On now: Night drive/.test(s)));
    for (let i = 0; i < 8; i++) assert.ok(open.rec.targets.some((q) => q.key === 'llook|' + i), 'place ' + i);
    open.rec.targets.filter((q) => q.key === 'llook|1')[0].run();
    assert.deepStrictEqual(open.calls.pop(), ['looksPick', 1]);
    ['llooksdone', 'llookssave', 'llooksname', 'llooksdel'].forEach((k) => assert.ok(open.rec.targets.some((q) => q.key === 'p96button|' + k), k));
    // an empty place picked: Save, and no Rename or Delete to press (button words are drawn in layers, not read here)
    const empty = draws({ open: true, list: list, sel: 5, on: [] });
    assert.ok(empty.rec.targets.some((q) => q.key === 'p96button|llookssave'));
    assert.ok(!empty.rec.targets.some((q) => q.key === 'p96button|llooksname' || q.key === 'p96button|llooksdel'));
});
test('fade rows: with Fade on All, its places and + and the speed are targets; not on a region', () => {
    const s = Object.assign(sc([30, 80, 255], 'fade'), { colours: [[30, 80, 255], [150, 40, 255]] });
    const amb = { state: 'ok', n: 0, lights: [], scene: s, ours: true };
    const d = draws({ open: false, list: LK.clean([]), on: [] }, { ambient: amb, fadeSel: 1 });
    ['lfade|0', 'lfade|1', 'lfade|2'].forEach((k) => assert.ok(d.rec.targets.some((q) => q.key === k), k));
    assert.ok(!d.rec.targets.some((q) => q.key === 'lfade|3'), 'two colours and one +');
    assert.ok(d.rec.targets.some((q) => /^p96seg\|lspeed\|/.test(q.key)), 'Speed');
    d.rec.targets.filter((q) => q.key === 'lfade|2')[0].run();
    assert.deepStrictEqual(d.calls.pop(), ['fadeSlot', 2]);
    const five = draws({ open: false, list: LK.clean([]), on: [] }, { ambient: Object.assign({}, amb, { scene: Object.assign({}, s, { colours: [[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0], [5, 0, 0]] }) }) });
    assert.ok(five.rec.targets.some((q) => q.key === 'lfade|4') && !five.rec.targets.some((q) => q.key === 'lfade|5'), 'five at most, no +');
    const reg = draws({ open: false, list: LK.clean([]), on: [] }, { ambient: amb, region: 'dash' });
    assert.ok(!reg.rec.targets.some((q) => /^lfade\|/.test(q.key)), 'a region picked: its own colour, no Fade rows');
});
test('drive mode card: Fade into the new colour is a switch beside Done', () => {
    const d = draws({ open: false, list: LK.clean([]), on: [] }, { modesOpen: true, modes: Object.assign({}, P.MODE_COLOURS, { on: true }) });
    assert.ok(d.texts.indexOf('Fade into the new colour (1.5 s)') >= 0, d.texts.join(' | '));
    const sw = d.rec.targets.filter((q) => /lmodescross/.test(q.key))[0];
    assert.ok(sw, 'its switch: ' + d.rec.targets.map((q) => q.key).join(','));
    sw.run();
    assert.deepStrictEqual(d.calls.pop(), ['modesCross', false]);
});
test('looks card: the name keyboard and the Delete question cover the page', () => {
    const list = LK.clean([LK.of('Calm', sc([120, 200, 255]), {}, {})]);
    const named = draws({ open: true, list: list, sel: 0, name: { text: 'CALM' }, on: [] });
    assert.strictEqual(named.rec.targets.filter((q) => /^lkkey\|/.test(q.key)).length, 37 + 2);
    assert.ok(!named.rec.targets.some((q) => /^llook\|/.test(q.key)), 'the places under it are not pressable');
    named.rec.targets.filter((q) => q.key === 'lkkey|Q')[0].run();
    assert.deepStrictEqual(named.calls.pop(), ['looksKey', 'Q']);
    const ask = draws({ open: true, list: list, sel: 0, ask: true, on: [] });
    assert.ok(ask.texts.indexOf('Delete Calm?') >= 0, ask.texts.join(' | '));
    ask.rec.targets.filter((q) => q.key === 'p96dlg|1')[0].run();
    assert.deepStrictEqual(ask.calls.pop(), ['looksDeleteYes', undefined]);
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
