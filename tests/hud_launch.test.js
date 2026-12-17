// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD's launch time with the car's speed as it really comes (T387, I341): only when it changes, about 50 a second,
 * none while the car stands. Plain node:
 *
 *   node tests/hud_launch.test.js
 */
const assert = require('assert');
const { Launch, GLITCH_MS2 } = require('../apps/p96_hud/launch');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const near = (a, b, eps, what) => assert.ok(a !== null && Math.abs(a - b) <= eps, what + ': ' + a + ' against ' + b);

// one 0 when the car stops, nothing while it stands, then 10 m/s2 from ts with a sample every 20 ms
const A = 10, STEP = 20, TS = 1980;
const at = (k) => ({ t: TS + k * STEP, v: A * 3.6 * k * STEP / 1000 });
function series(edit) {
    const out = [{ t: 0, v: 0 }];
    for (let k = 1; at(k - 1).v < 110; k++) out.push(at(k));
    return edit ? edit(out) : out;
}
function time(samples) {
    const l = new Launch();
    samples.forEach((s) => l.feed(s.t, s.v, 100));
    const v = l.view(samples[samples.length - 1].t);
    return v ? v.time : null;
}
const TRUE = 100 / 3.6 / A;      // 2.778 s

test('a change-only series: one 0, then the start one sample spacing before the first moving sample', () => {
    near(time(series()), TRUE, 0.001, 'the time');
});
test('the spacing is the gap of the first two moving samples, never before the last 0', () => {
    // 100 ms spacing: the start 100 ms before the first moving sample
    const l = new Launch();
    l.feed(0, 0, 100);
    for (let k = 1; k <= 40; k++) l.feed(2000 + (k - 1) * 100, 3.6 * k, 100);     // 10 m/s2 from 1900
    near(l.view(6000).time, 2.778, 0.01, '100 ms spacing');
    // a 0 seen 5 ms before the first moving sample: the start is not before it
    const m = new Launch();
    m.feed(0, 0, 100); m.feed(1995, 0, 100);
    for (let k = 1; k <= 40; k++) m.feed(2000 + (k - 1) * 100, 3.6 * k, 100);
    near(m.view(6000).time, (2000 + 100 * (100 / 3.6 - 1) - 1995) / 1000, 0.001, 'from the last 0');
});
test('a car that stood under STAND_MS is no launch', () => {
    const l = new Launch();
    l.feed(0, 30, 100); l.feed(100, 0, 100);
    for (let k = 1; k <= 40; k++) l.feed(300 + k * 20, 0.72 * k * 4, 100);
    assert.strictEqual(l.view(1200), null);
});
test('a lone 0 in the run is dropped', () => {
    near(time(series((s) => { s[60] = { t: s[60].t, v: 0 }; return s; })), TRUE, 0.001, 'with a lone 0');
});
test('a lone upward jump is dropped, even at the target', () => {
    near(time(series((s) => { s[50] = { t: s[50].t, v: s[50].v + 30 }; return s; })), TRUE, 0.001, 'with a lone jump');
    const cross = Math.ceil(TRUE * 1000 / STEP) - 5;
    near(time(series((s) => { s[cross] = { t: s[cross].t, v: 105 }; return s; })), TRUE, 0.001, 'a lone jump past the target');
});
test('a jump the next sample confirms ends the run', () => {
    assert.ok(30 / 3.6 / (STEP / 1000) > GLITCH_MS2);
    assert.strictEqual(time(series((s) => s.map((x, i) => (i >= 50 ? { t: x.t, v: x.v + 30 } : x)))), null);
});
test('the car stopping for real ends the run', () => {
    assert.strictEqual(time(series((s) => { s[60] = { t: s[60].t, v: 0 }; s[61] = { t: s[61].t, v: 0 }; return s; })), null);
});
test('a sample stamped under 2 ms after the one before replaces it', () => {
    near(time(series((s) => { s.splice(41, 0, { t: s[40].t + 1, v: s[40].v + 0.05 }); return s; })), TRUE, 0.001, 'a near twin');
    // a twin of the first moving sample does not make the spacing 1 ms
    near(time(series((s) => { s.splice(2, 0, { t: s[1].t + 1, v: s[1].v }); return s; })), TRUE, 0.001, 'a twin of the first');
});
test('a held glitch replaced by a sample 1 ms later is judged on that sample', () => {
    near(time(series((s) => { s.splice(51, 0, { t: s[50].t + 1, v: s[50].v }); s[50] = { t: s[50].t, v: s[50].v + 30 }; return s; })), TRUE, 0.001, 'replaced');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
