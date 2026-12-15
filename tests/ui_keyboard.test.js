// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * lib/ui.js keyboard: the on-screen keyboard for a short text in a dialog (UI.KEYS, UI.keyPress, UI.keyboard), the one
 * Standby's parking note and Lights' look names draw. It types as both apps type, and its keys and field land where
 * each app's own copy puts them, so an app can take it without a visible change. Plain node, Node 8 compatible:
 *
 *   node tests/ui_keyboard.test.js
 */
const assert = require('assert');
const path = require('path');
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));
const SB = path.join(__dirname, '..', 'apps', 'p96_standby'), LI = path.join(__dirname, '..', 'apps', 'p96_lights');
const PK = require(path.join(SB, 'parked')), LK = require(path.join(LI, 'looks'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

/** The texts a frame draws on the page (key words are drawn in layers, not here) and its targets. */
function capture(draw) {
    const rec = new Recorder(1600, 520), texts = [], t0 = rec.text.bind(rec);
    rec.text = (s, x, y, z, c, o) => { texts.push([String(s), Math.round(x), Math.round(y), z]); return t0(s, x, y, z, c, o); };
    draw(rec);
    return { rec: rec, texts: texts };
}
/** Many frames, the last after a dialog has opened fully (lib/ui.js MS.base), as the apps' tests draw them. */
function settled(draw) {
    let out;
    for (let i = 0; i < 30; i++) {
        if (i === 29) { const e = Date.now() + 400; while (Date.now() < e) { /* the dialog's fade in ends */ } }
        out = capture((rec) => draw(rec, 1 + i / 60));
    }
    return out;
}
const boxes = (rec, re) => rec.targets.filter((q) => re.test(q.key)).map((q) => [q.key, Math.round(q.x), Math.round(q.y), Math.round(q.w), Math.round(q.h)]);

/**
 * How both apps typed before they took UI.keyPress (Standby parked.js and Lights looks.js press): a key adds its
 * character while the text is shorter than max, space never comes first or twice, delete takes the last character.
 */
function typed(text, key, max) {
    text = String(text || '');
    if (key === 'delete') return text.slice(0, -1);
    if (key === 'space') return text && text.slice(-1) !== ' ' && text.length < max ? text + ' ' : text;
    return text.length < max ? text + String(key).slice(0, 1) : text;
}

test('the rows: digits, letters and a dash, as both apps had them', () => {
    assert.deepStrictEqual(UI.KEYS, ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM-']);
    assert.strictEqual(UI.KEYS.join('').length, 37);
});

test('typing: the same text as Standby (100 characters) and Lights (16) typed, for every key, at every length', () => {
    const keys = UI.KEYS.join('').split('').concat(['space', 'delete']);
    assert.strictEqual(PK.MAX, 100);
    assert.strictEqual(LK.NAME_MAX, 16);
    [PK.MAX, LK.NAME_MAX].forEach((max) => {
        const press = (s, k) => typed(s, k, max);
        const starts = ['', ' ', 'A', 'A ', 'AB', 'X'.repeat(max - 1), 'X'.repeat(max - 1) + ' ', 'X'.repeat(max), 'X'.repeat(max + 3)];
        starts.forEach((s) => keys.forEach((k) => assert.strictEqual(UI.keyPress(s, k, max), press(s, k), JSON.stringify([s, k, max]))));
        // a long run of keys, as a finger would press them
        let a = '', b = '';
        for (let i = 0; i < 400; i++) { const k = keys[(i * 7 + (i >> 3)) % keys.length]; a = UI.keyPress(a, k, max); b = press(b, k); }
        assert.strictEqual(a, b);
    });
    assert.strictEqual(UI.keyPress(null, 'A', 5), 'A');
    assert.strictEqual(UI.keyPress('', 'space', 5), '', 'never a space first');
    assert.strictEqual(UI.keyPress('AB ', 'space', 5), 'AB ', 'never two spaces');
    assert.strictEqual(UI.keyPress('ABCDE', 'delete', 5), 'ABCD', 'delete at the limit');
});

test('Standby\'s parking note keyboard: every key and the field where the app draws them', () => {
    const P = require(path.join(SB, 'pages')), M = require(path.join(SB, 'model'));
    require(path.join(__dirname, '..', 'lib', 'cartime')).source('system');
    const v = { has: () => false, drives: new M.Drives(), seats: {}, parked: { at: new Date(2026, 10, 26, 9, 10).getTime(), km: 14.2, text: '' } };
    const st = { page: 'main', tab: 1, topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: new Date(2026, 10, 26, 21, 47).getTime(), menuA: 1, nightP: 0 };
    const act = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, wake() {}, noteKey() {}, noteSave() {}, noteCancel() {}, noteRemove() {} };
    ['', 'L2', 'LEVEL -2 NEXT TO THE LIFT SPOT 41 BLUE ZONE ' + 'X'.repeat(56)].forEach((text) => {
        const app = settled((rec, t) => P.draw(rec, v, Object.assign({}, st, { noteEdit: { text: text } }), t, act));
        const keys = [];
        const ours = capture((rec) => UI.dialog(rec, { label: 'Parked here', title: '', w: 940, h: 440,
            body: UI.keyboard({ text: text, max: PK.MAX, hint: 'The level, the spot, the street', id: 'sbkey', onKey: (k) => keys.push(k) }),
            buttons: [{ label: 'Remove the note', kind: 'bad', run() {} }, { label: 'Cancel', run() {} }, { label: 'Save', kind: 'primary', run() {} }] }, 2));
        const a = boxes(app.rec, /^sbkey\|/), b = boxes(ours.rec, /^sbkey\|/);
        assert.strictEqual(b.length, 37 + 2);
        assert.deepStrictEqual(b, a, 'the keys');
        const field = (x) => x.texts.filter((q) => (text && q[0] === text) || q[0] === 'The level, the spot, the street' || / \/ 100$/.test(q[0]));
        assert.deepStrictEqual(field(ours), field(app), 'the field: ' + JSON.stringify(field(app)));
        ours.rec.targets.filter((q) => q.key === 'sbkey|Q')[0].run();
        ours.rec.targets.filter((q) => q.key === 'sbkey|delete')[0].run();
        assert.deepStrictEqual(keys, ['Q', 'delete']);
    });
});

test('Lights\' look name keyboard: every key and the field where the app draws them', () => {
    const P = require(path.join(LI, 'pages'));
    const sc = (rgb) => ({ kind: 'solid', upper: { rgb: rgb, bright: 70 }, lower: { rgb: rgb, bright: 70 }, speed: 2 });
    const act = new Proxy({}, { get: (o, k) => (k === 'then' ? undefined : () => {}) });
    const list = LK.clean([LK.of('Calm', sc([120, 200, 255]), {}, {})]);
    ['', 'CALM', 'NIGHT DRIVE 2-B'].forEach((text) => {
        const v = { armed: true, moving: false, ambient: { state: 'ok', n: 0, lights: [], scene: sc([30, 80, 255]), ours: true }, modes: P.MODE_COLOURS, regionColours: {}, region: 'all',
            view: { yaw: 0, pitch: 30, roll: 0 }, looks: { open: true, list: list, sel: 0, name: { text: text }, on: [] }, lamps: {}, presets: [], flash: {}, live: { rows: [] }, coding: {}, bmw: {} };
        const st = { page: 'main', tab: 0, topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: 0 };
        const app = settled((rec, t) => P.draw(rec, v, st, t, act));
        const ours = capture((rec) => UI.dialog(rec, { label: 'Name of the look', title: '', w: 940, h: 440,
            body: UI.keyboard({ text: text, max: LK.NAME_MAX, hint: 'Night drive, Track, Calm ...', id: 'lkkey', onKey() {} }),
            buttons: [{ label: 'Cancel', run() {} }, { label: 'Save', kind: 'primary', run() {} }] }, 2));
        const a = boxes(app.rec, /^lkkey\|/), b = boxes(ours.rec, /^lkkey\|/);
        assert.strictEqual(b.length, 37 + 2);
        assert.deepStrictEqual(b, a, 'the keys');
        const field = (x) => x.texts.filter((q) => (text && q[0] === text) || q[0] === 'Night drive, Track, Calm ...' || / \/ 16$/.test(q[0]));
        assert.deepStrictEqual(field(ours), field(app), 'the field: ' + JSON.stringify(field(app)));
    });
});

test('no hint, no onKey: the field and keys are drawn, nothing to press', () => {
    const c = capture((rec) => UI.dialog(rec, { label: 'x', title: '', w: 940, h: 440, body: UI.keyboard({ text: '', max: 8 }), buttons: [{ label: 'OK', run() {} }] }, 2));
    assert.ok(c.texts.some((q) => q[0] === '0 / 8'));
    assert.ok(!c.rec.targets.some((q) => /^p96key\|/.test(q.key)));
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
