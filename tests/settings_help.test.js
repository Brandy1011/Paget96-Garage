// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The help pane of a wide Settings page (T494): it follows the knob, keeps the last row while the knob is elsewhere,
 * starts again in a new section, and a narrow page has none and keeps its rows as wide as before.
 *
 *   node tests/settings_help.test.js
 */
const assert = require('assert');
const path = require('path');
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));
const UI = require('../lib/ui');

const set = { theme: 'dark', units: 'metric' };
const timers = [global.setInterval, global.setTimeout];
global.setInterval = global.setTimeout = () => 0;
UI.attach({ settings: { get: (k) => set[k], set() {}, onChange() {} }, log: { info() {}, warn() {} }, spec: { id: 'x', signals: {} } });
global.setInterval = timers[0]; global.setTimeout = timers[1];

const LONG = 'How far the needle reaches before the scale turns red, in the unit chosen under All apps';
const rows = [
    { key: 'redline', label: 'Red line', type: 'number', default: 6500, step: 100, group: 'Gauges', hint: 'Where red starts', help: LONG },
    { key: 'peak', label: 'Peak hold', type: 'bool', default: true, group: 'Gauges', hint: 'The highest value stays marked' },
];
function page(w, focus, section) {
    UI.settingsShow(section || 'Gauges');
    UI.look.disp = focus === undefined ? null : { focusKey: focus };
    const rec = new Recorder(w, UI.H), texts = [];
    const text0 = rec.text.bind(rec);
    rec.text = function (s, x, y) { texts.push({ s: String(s), x, y }); return text0.apply(rec, arguments); };
    UI.settingsPage(rec, rows, set, () => {}, { title: 'HELP TEST', appLabel: 'Gauges', onBack: () => {} });
    return { rec, texts, words: texts.map((t) => t.s).join(' | ') };
}
const ok = (name) => console.log('ok   ' + name);

// a wide page: before the knob was on a row, the pane says how to use it
let p = page(UI.W);
assert.ok(/Turn the controller to a setting/.test(p.words), p.words);
ok('a wide page without focus says how to use the pane');

// the knob on a row's control: its name and its long help, also when the focus key names an option of the row
// (the focus keys are the controls' own: the kit prefixes 'tgt:' to a page target's key)
p = page(UI.W, 'tgt:p96step|set|redline|+');
assert.ok(p.words.indexOf('How far the needle reaches') >= 0, p.words);
assert.ok(p.rec.targets.some((q) => q.key === 'p96step|set|redline|+'), 'the stepper key as the test names it');
const paneX = p.texts.find((t) => /How far the needle/.test(t.s)).x;
p = page(UI.W, 'tgt:p96tog|set|peak');
assert.ok(p.rec.targets.some((q) => q.key === 'p96tog|set|peak'), 'the toggle key as the test names it');
assert.ok(/The highest value stays marked/.test(p.words) && p.words.indexOf('How far the needle') < 0, p.words);
ok('the pane follows the knob: help first, else the hint in full');

// the knob elsewhere (the back pill) or a tap (no focus): the last row stays
p = page(UI.W, 'bar:back');
assert.ok(p.texts.some((t) => /The highest value stays marked/.test(t.s) && t.x === paneX), p.words);
p = page(UI.W);
assert.ok(p.texts.some((t) => /The highest value stays marked/.test(t.s) && t.x === paneX), p.words);
ok('the pane keeps the last row while the knob is elsewhere');

// a focus key of a row of another section is not taken; a new section starts with the how-to line
p = page(UI.W, 'tgt:p96seg|set|theme|0', 'Display');
assert.ok(/Turn the controller to a setting/.test(p.words), p.words);
ok('a new section starts again');

// the rows stay left of the pane: no row text reaches into it
const controls = (rec) => rec.targets.filter((q) => /(^|\|)set\|/.test(q.key || ''));
p = page(UI.W, 'tgt:p96step|set|redline|-');
assert.ok(controls(p.rec).length >= 3, 'stepper and toggle drawn');
assert.ok(controls(p.rec).every((q) => q.x + q.w <= paneX - 12), 'a control sits under the pane');
ok('every control sits left of the pane');

// a narrow page: no pane, and its controls as far right as before the pane existed
p = page(900, 'tgt:p96step|set|redline|+');
assert.ok(p.words.indexOf('How far the needle') < 0 && !/Turn the controller/.test(p.words), p.words);
assert.ok(controls(p.rec).length >= 3, 'stepper and toggle drawn');
const right = Math.max.apply(null, controls(p.rec).map((q) => q.x + q.w));
assert.ok(right > 900 - 60, 'the controls stay at the right edge: ' + right);
ok('a narrow page has no pane and its rows as before');

// a knob move is drawn at once: the same page signature, a new focus key, a frame due
UI.look.disp = { focusKey: 'tgt:p96tog|set|peak' };
const now = Date.now() + 10000;
UI.frameDue('same', now);
const rec = p.rec;
UI.frameDrawn(rec, 'same', now); UI.frameDrawn(rec, 'same', now); UI.frameDrawn(rec, 'same', now);
assert.strictEqual(UI.frameDue('same', now + 10), false, 'nothing changed: no frame');
UI.look.disp.focusKey = 'tgt:p96step|set|redline|+';
assert.strictEqual(UI.frameDue('same', now + 20), true, 'the knob moved: a frame');
assert.strictEqual(UI.frameDue('same', now + 30), false, 'and only one for it');
ok('a knob move draws a frame at once');
console.log('all passed');
