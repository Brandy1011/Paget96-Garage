// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// apps/p96_hud/shiftpoint.js (T118): a shift point per gear from the car's torque on full pulls, only ever earlier.
//   node tests/hud_shiftpoint.test.js

const assert = require('assert');
const path = require('path');
const { ShiftPoint, MAX_EARLY } = require(path.join(__dirname, '..', 'apps', 'p96_hud', 'shiftpoint'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// 400 Nm flat to 5000 rpm, then 0.1 Nm less per rpm (200 Nm at 7000)
const curve = (r) => (r <= 5000 ? 400 : 400 - (r - 5000) * 0.1);
const K = { 2: 60, 3: 42 };     // revs per km/h

/** A full pull in gear g from rpm a to b, 20 samples a second climbing 1000 rpm a second; returns the time after it. */
function pull(s, t, g, a, b, o) {
    o = o || {};
    for (let r = a; r <= b; r += 50, t += 50) {
        s.feed(t, { pedal: o.pedal === undefined ? 100 : o.pedal, gear: g, rpm: r, speed: r / K[g], torque: (o.torque || curve)(r), warm: o.warm === undefined ? true : o.warm });
    }
    return t;
}

test('the next gear pulls harder past the falling torque: the shift comes earlier for that gear', () => {
    const s = new ShiftPoint();
    let t = pull(s, 0, 2, 1000, 7000);
    t = pull(s, t, 3, 1000, 7000);
    // T(r) x 60 < T(0.7 r) x 42 first past 6200 rpm
    assert.strictEqual(s.at(2, 6800), 6250);
    assert.strictEqual(s.at(3, 6800), 6800, 'no fourth gear seen: the app\'s own point');
});

test('a flat curve to the shift point changes nothing', () => {
    const s = new ShiftPoint();
    const flat = () => 400;
    let t = pull(s, 0, 2, 1000, 7000, { torque: flat });
    pull(s, t, 3, 1000, 7000, { torque: flat });
    assert.strictEqual(s.at(2, 6800), 6800);
});

test('never more than MAX_EARLY under the app\'s point, never later', () => {
    const s = new ShiftPoint();
    const steep = (r) => (r <= 3000 ? 400 : Math.max(50, 400 - (r - 3000) * 0.2));
    let t = pull(s, 0, 2, 1000, 7000, { torque: steep });
    pull(s, t, 3, 1000, 7000, { torque: steep });
    assert.strictEqual(s.at(2, 6800), 6800 - MAX_EARLY, 'the torque would say far lower: held at MAX_EARLY');
    const low = s.at(2, 4000);
    assert.ok(low >= 4000 - MAX_EARLY && low < 4000, String(low));
});

test('a gap in the curve, a cold engine, a part pedal, or a missing gear give the app\'s point', () => {
    const gap = new ShiftPoint();
    let t = pull(gap, 0, 2, 5500, 7000);
    pull(gap, t, 3, 5500, 7000);
    assert.strictEqual(gap.at(2, 6800), 6800, 'the next gear\'s revs (about 4300) were never pulled');
    const cold = new ShiftPoint();
    t = pull(cold, 0, 2, 1000, 7000, { warm: false });
    pull(cold, t, 3, 1000, 7000, { warm: false });
    assert.strictEqual(cold.at(2, 6800), 6800);
    const part = new ShiftPoint();
    t = pull(part, 0, 2, 1000, 7000, { pedal: 60 });
    pull(part, t, 3, 1000, 7000, { pedal: 60 });
    assert.strictEqual(part.at(2, 6800), 6800);
    const s = new ShiftPoint();
    pull(s, 0, 2, 1000, 7000);
    assert.strictEqual(s.at(2, 6800), 6800);
    assert.strictEqual(s.at(null, 6800), 6800);
    assert.strictEqual(s.at(2, null), null);
});

test('the first half second of a gear is left out (the shift\'s own torque dip)', () => {
    const s = new ShiftPoint();
    // 6000 to 6400 rpm in 400 ms, all within the settle time: nothing kept
    pull(s, 0, 2, 6000, 6400);
    assert.deepStrictEqual(s.bins, {});
});

test('reset forgets the drive', () => {
    const s = new ShiftPoint();
    let t = pull(s, 0, 2, 1000, 7000);
    pull(s, t, 3, 1000, 7000);
    s.reset();
    assert.strictEqual(s.at(2, 6800), 6800);
});

let failed = 0;
for (const [name, fn] of tests) {
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
