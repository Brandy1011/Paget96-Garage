// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// apps/p96_hud/frontgap.js (T339, F147): the gap to the car ahead from one source at a time, and a closing speed that starts again
// rather than show a false one.
//   node tests/hud_frontgap.test.js

const assert = require('assert');
const path = require('path');
const FG = require(path.join(__dirname, '..', 'apps', 'p96_hud', 'frontgap'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const setup = () => { const st = { t: 1000000 }; st.g = FG.create({ now: () => st.t }); return st; };

test('raw codes: 253 and 254 nothing measured, 255 no data, a count times its step', () => {
    assert.strictEqual(FG.metres(253, 1), null);
    assert.strictEqual(FG.metres(254, 1), null);
    assert.strictEqual(FG.metres(255, 1), null);
    assert.strictEqual(FG.metres(40, 0.5), 20);
    assert.strictEqual(FG.metres(0, 1), 0);
    assert.strictEqual(FG.metres(null, 1), null);
    assert.strictEqual(FG.metres('x', 1), null);
    assert.strictEqual(FG.metres(-1, 1), null);
    assert.strictEqual(FG.metres(10, 0), null);
});

test('a steady approach gives its closing speed, positive when the gap gets smaller', () => {
    const st = setup();
    st.g.feed('gap', 50, 7); st.t += 1000;
    const s = st.g.feed('gap', 45, 7);                   // 5 m in 1 s = 18 km/h
    assert.deepStrictEqual(s, { source: 'gap', metres: 45, closingKmh: 18 });
    st.t += 1000;
    assert.strictEqual(st.g.feed('gap', 47, 7).closingKmh, -7.2);
});

test('one source at a time: the other is ignored while the followed one is fresh, taken when it went quiet', () => {
    const st = setup();
    st.g.feed('gap', 50); st.t += 500;
    assert.strictEqual(st.g.feed('front', 30).metres, 50);
    st.t += 1500;                                         // 'gap' quiet for 2 s, but gave a gap within 35 s (T760)
    assert.deepStrictEqual(st.g.feed('front', 30), { source: null, metres: null, closingKmh: null }, 'a silence stays a silence');
    st.t = 1000000 + FG.PIN_MS;                           // 35 s after its last gap
    const s = st.g.feed('front', 30);
    assert.strictEqual(s.source, 'front');
    assert.strictEqual(s.metres, 30);
    assert.strictEqual(s.closingKmh, null, 'a change of source starts the rate again');
});

test('a source that only said nothing measured is left after 2 s as before (T760)', () => {
    const st = setup();
    st.g.feed('gap', null); st.t += 2000;
    assert.strictEqual(st.g.feed('front', 30).source, 'front');
});

test('the pin counts from the followed source own last gap, not from the other one', () => {
    const st = setup();
    st.g.feed('gap', null); st.t += 2000;
    st.g.feed('front', 30); st.t += 3000;                 // 'front' quiet for 3 s after a gap
    assert.strictEqual(st.g.feed('gap', 50).source, null, 'its gap 3 s ago pins it');
    st.t += FG.PIN_MS;
    assert.strictEqual(st.g.feed('gap', 50).source, 'gap');
});

test('another object ahead starts the rate again', () => {
    const st = setup();
    st.g.feed('gap', 50, 1); st.t += 500; st.g.feed('gap', 48, 1);
    st.t += 500;
    const s = st.g.feed('gap', 20, 2);
    assert.strictEqual(s.metres, 20);
    assert.strictEqual(s.closingKmh, null);
});

test('a rate over 100 km/h is not shown', () => {
    const st = setup();
    st.g.feed('gap', 60); st.t += 500;
    assert.strictEqual(st.g.feed('gap', 40).closingKmh, null);   // 20 m in 0.5 s = 144 km/h
});

test('a rate that moves more than 50 km/h within a second starts again', () => {
    const st = setup();
    st.g.feed('gap', 60); st.t += 500;
    assert.strictEqual(st.g.feed('gap', 59).closingKmh, 7.2);
    st.t += 500;
    assert.strictEqual(st.g.feed('gap', 50).closingKmh, null);  // 9 m in 0.5 s = 64.8 km/h, a jump of 57.6
    st.t += 500;
    assert.strictEqual(st.g.feed('gap', 49).closingKmh, 7.2);   // and it comes back from the new start
});

test('no data clears the gap; a quiet source shows nothing and starts fresh when it speaks again', () => {
    const st = setup();
    st.g.feed('gap', 50); st.t += 500; st.g.feed('gap', 49);
    st.t += 200;
    assert.deepStrictEqual(st.g.feed('gap', null), { source: 'gap', metres: null, closingKmh: null });
    st.t += 5000;
    assert.deepStrictEqual(st.g.state(), { source: null, metres: null, closingKmh: null });
    const s = st.g.feed('gap', 10);
    assert.strictEqual(s.metres, 10);
    assert.strictEqual(s.closingKmh, null);
});

test('readings closer than 200 ms are kept as the gap but wait for the rate', () => {
    const st = setup();
    st.g.feed('gap', 50); st.t += 100;
    const s = st.g.feed('gap', 49.9);
    assert.strictEqual(s.metres, 49.9);
    assert.strictEqual(s.closingKmh, null);
});

let failed = 0;
for (const [name, fn] of tests) {
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
