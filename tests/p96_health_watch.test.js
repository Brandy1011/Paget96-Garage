// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's Rules (T5, the Watchdog folded into Health): eight rules on the values Health already has, fired once,
 * re-armed when the value came back and the cooldown passed; edited by taps. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_watch.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const WR = require(path.join(APP, 'watch'));
const M = require(path.join(APP, 'model'));
const UNITS = require(path.join(__dirname, '..', 'lib', 'units'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

t('normalize: always 8 rules, unknown values and odd thresholds made safe', () => {
    const r = WR.normalize([{ on: 'yes', value: 'nope', cmp: 'sideways', thr: 121, hold: 3 }, null, 5]);
    assert.strictEqual(r.length, 8);
    assert.deepStrictEqual(r[0], { on: true, value: 'oil', cmp: 'above', thr: 120, hold: 0 });
    assert.deepStrictEqual(r[1], WR.DEFAULTS[1]);
    assert.deepStrictEqual(WR.normalize(null), WR.DEFAULTS);
});
t('engine: fires once after the hold, not again until the value came back and the cooldown passed', () => {
    const e = new WR.Engine(), rules = WR.normalize(null), cd = WR.COOLDOWN_MS, t0 = 1e6;
    assert.deepStrictEqual(e.step(rules, { oil: 125 }, t0, cd), []);
    assert.strictEqual(e.state(0, rules[0], { oil: 125 }, t0 + 1000, cd).state, 'waiting');
    const f = e.step(rules, { oil: 125 }, t0 + 5000, cd);
    assert.deepStrictEqual(f.map((x) => x.i), [0]);
    assert.deepStrictEqual(e.step(rules, { oil: 126 }, t0 + 9000, cd), [], 'once only while it stays past');
    e.step(rules, { oil: 100 }, t0 + 10000, cd);                       // back: re-armed
    e.step(rules, { oil: 125 }, t0 + 11000, cd);
    assert.deepStrictEqual(e.step(rules, { oil: 125 }, t0 + 17000, cd), [], 'the cooldown holds it');
    assert.strictEqual(e.state(0, rules[0], { oil: 125 }, t0 + 17000, cd).state, 'cooldown');
    assert.deepStrictEqual(e.step(rules, { oil: 125 }, t0 + 66000, cd).map((x) => x.i), [0]);
    assert.strictEqual(e.state(3, rules[3], {}, t0, cd).state, 'off');
    assert.strictEqual(e.state(0, rules[0], { oil: null }, t0, cd).state, 'no value');
    assert.deepStrictEqual(e.step(rules, { oil: null, outside: NaN }, t0 + 99000, cd), [], 'no value never fires');
});
t('edit: on, value, above or below, lower, higher, hold; the old list stays as it was', () => {
    const a = WR.normalize(null);
    let b = WR.edit(a, 0, 'higher');
    assert.strictEqual(b[0].thr, 125);
    assert.strictEqual(a[0].thr, 120);
    b = WR.edit(b, 0, 'lower'); b = WR.edit(b, 0, 'lower');
    assert.strictEqual(b[0].thr, 115);
    b = WR.edit(b, 0, 'cmp');
    assert.strictEqual(b[0].cmp, 'below');
    b = WR.edit(b, 0, 'hold');
    assert.strictEqual(b[0].hold, 10);
    b = WR.edit(b, 0, 'on');
    assert.strictEqual(b[0].on, false);
    b = WR.edit(b, 0, 'value');
    assert.strictEqual(b[0].value, 'coolant');
    assert.strictEqual(b[0].thr, 110);
    // the top of the steps stays the top
    let c = WR.normalize([{ on: true, value: 'brake', cmp: 'above', thr: 1.2, hold: 0 }]);
    c = WR.edit(c, 0, 'higher');
    assert.strictEqual(c[0].thr, 1.2);
});
t('text in the driver\'s units', () => {
    assert.strictEqual(WR.text(WR.DEFAULTS[0]), 'Engine oil above 120 °C for 5 s');
    assert.strictEqual(WR.text(WR.DEFAULTS[3], UNITS.of('imperial')), 'Speed above 81 mph for 2 s');
    assert.strictEqual(WR.text(WR.DEFAULTS[2]), '12 V battery below 11.8 V for 10 s');
});
t('events: the newest first, at most EVENTS_MAX', () => {
    const rules = WR.normalize(null);
    let l = [];
    for (let i = 0; i < WR.EVENTS_MAX + 5; i++) l = WR.addEvent(l, rules, { i: 0, value: 121, at: i });
    assert.strictEqual(l.length, WR.EVENTS_MAX);
    assert.strictEqual(l[0].at, WR.EVENTS_MAX + 4);
    assert.strictEqual(l[0].key, 'oil');
});
t('nothing asked: watch.js reads no unit; main feeds it only values Health already has; the page is always listed', () => {
    const src = fs.readFileSync(path.join(APP, 'watch.js'), 'utf8');
    assert.ok(!/require\(|link\.|reader\./.test(src));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const block = main.slice(main.indexOf('const ruleValues'), main.indexOf('const rulesView'));
    assert.ok(!/link\.|reader\.read/.test(block));
    assert.ok(M.pagesFor({}, {}).indexOf(M.RULES_PAGE) >= 0);
});
t('page: the demo draws the rules and what fired', () => {
    const VIEW = require(path.join(APP, 'view'));
    const texts = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (x) => { texts.push(String(x)); return String(x).length * 8; };
        if (k === 'textWidth') return (x, size) => String(x).length * (size || 16) * 0.5;
        return () => 0;
    } });
    const S = { demo: true, caps: M.ALL_CAPS, watch: WR.demo(Date.now()), values: {}, cards: [], score: {} };
    VIEW.draw(cv, S, { page: M.RULES_PAGE, mode: 'main', values: {} }, new Proxy({}, { get: () => () => {} }), 0);
    ['Engine oil', '120 °C', 'for 5 s', 'WATCHING', 'FIRED', 'OFF'].forEach((w) => assert.ok(texts.indexOf(w) >= 0, w + ' in ' + texts.join(' | ')));
    assert.ok(texts.some((x) => /^Outside below 3 °C: 2 °C$/.test(x)), texts.join(' | '));
    assert.strictEqual(VIEW.TABS[M.RULES_PAGE], 'Rules');
});

console.log((n - failed) + ' of ' + n + ' passed');
if (failed) process.exit(1);
