// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// HUD shift help, the rest of T118: the gears to shift down to while braking (downshift.js) and the shift cue earlier
// by the driver's own reaction (shiftcue.js), both only while the driver shifts by hand (car.data().handShift).
//   node tests/hud_downshift.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const { Downshift, BRAKE, HOLD_MS, MARGIN, STALE_MS } = require(path.join(APP, 'downshift'));
const { ShiftCue, REACT_MIN, REACT_MAX, LEAD_MS } = require(path.join(APP, 'shiftcue'));

// a drive that teaches the ratios: gears 2 to 5 held at steady speeds (revs per km/h 80, 55, 42, 34)
const RATIO = { 1: 120, 2: 80, 3: 55, 4: 42, 5: 34 };
function taught() {
    const s = new Downshift();
    let t = 0;
    [1, 2, 3, 4, 5].forEach((g) => { for (let i = 0; i < 20; i++, t += 50) s.feed(t, { gear: g, rpm: RATIO[g] * 40, speed: 40 }); });
    return { s, t };
}
const shiftOf = () => 6500;
{
    const { s } = taught();
    assert.ok(Math.abs(s.ratio(4) - 42) < 1e-9 && s.ratio(1) === 120, 'ratios learned from a held gear');
    assert.strictEqual(new Downshift().ratio(3), null, 'nothing seen: no ratio');
}
// braking 10 km/h a second in 5th at 2800 rpm: 4th 3459, 3rd 4529, 2nd 6588 (over 6200): 4 and 3
function brake(s, t0, kmhPerS, rpm) {
    let t = t0;
    for (let i = 0; i <= 10; i++, t += 50) { const v = rpm / 34 + 5 - kmhPerS * i * 0.05; s.feed(t, { gear: 5, rpm: v * 34, speed: v }); }
    return t - 50;
}
{
    const { s, t } = taught(), end = brake(s, t + 1000, 10, 2800);
    assert.deepStrictEqual(s.view(end, { gear: 5, rpm: 2800, hand: true, shiftOf }), [4, 3], 'the gears that stay under the shift point');
    assert.strictEqual(s.view(end, { gear: 5, rpm: 2800, hand: false, shiftOf }), null, 'never in D or S');
    assert.strictEqual(s.view(end, { gear: 5, rpm: 2500, shiftOf }), null, 'hand shifting not known: nothing');
    assert.deepStrictEqual(s.view(end, { gear: 5, rpm: 1500, hand: true, shiftOf }), [4, 3, 2], 'at most three');
    assert.strictEqual(s.view(end, { gear: 5, rpm: 5500, hand: true, shiftOf }), null, 'none fits: nothing');
    // the margin: 4th at exactly the shift point minus MARGIN still counts
    assert.deepStrictEqual(s.view(end, { gear: 5, rpm: (6500 - MARGIN) * 34 / 42, hand: true, shiftOf }), [4]);
    assert.strictEqual(s.view(end + HOLD_MS + 1, { gear: 5, rpm: 2800, hand: true, shiftOf }), null, 'held a while after, then gone');
    assert.deepStrictEqual(s.view(end + HOLD_MS - 1, { gear: 5, rpm: 2800, hand: true, shiftOf }), [4, 3]);
    assert.strictEqual(s.view(end, { gear: 1, rpm: 2800, hand: true, shiftOf }), null, 'first gear: nothing to drop to');
}
{
    const { s, t } = taught(), end = brake(s, t + 1000, BRAKE - 2, 2500);
    assert.strictEqual(s.view(end, { gear: 5, rpm: 2800, hand: true, shiftOf }), null, 'a gentle slowing: nothing');
}
{
    // a gear never seen gives no arrow and ends the list
    const s = new Downshift();
    let t = 0;
    [4, 5].forEach((g) => { for (let i = 0; i < 20; i++, t += 50) s.feed(t, { gear: g, rpm: RATIO[g] * 40, speed: 40 }); });
    const end = brake(s, t + 1000, 10, 2800);
    assert.deepStrictEqual(s.view(end, { gear: 5, rpm: 2800, hand: true, shiftOf }), [4]);
    assert.strictEqual(s.view(end + STALE_MS + 1, { gear: 5, rpm: 2800, hand: true, shiftOf }), null, 'samples stopped: nothing');
}

// the reaction lead: three hand shifts 200 ms after the flash move the next flash 200 ms of climb earlier
function pull(c, t0, hand, reactMs) {
    // 3000 rpm a second from 5000, sampled every 50 ms; the driver shifts reactMs after the flash (revs drop 20 %)
    let t = t0, r = 5000, litAt = null, cueRpm = null;
    for (; t < t0 + 2000; t += 50, r += 150) {
        c.feed(t, r);
        const q = c.cue(r, 4500, 6000, 6500, 6, hand);
        if (q.shift && litAt === null) { litAt = t; cueRpm = r; }
        if (litAt !== null && t - litAt >= reactMs) break;
    }
    const top = r;
    c.feed(t + 50, Math.round(top * 0.8)); c.cue(Math.round(top * 0.8), 4500, 6000, 6500, 6, hand);
    c.feed(t + 100, 4000); c.cue(4000, 4500, 6000, 6500, 6, hand);
    return { litRpm: cueRpm, end: t + 100 };
}
{
    const c = new ShiftCue();
    let t = 0;
    const first = pull(c, t, true, 200);
    assert.strictEqual(first.litRpm, 5750, 'no reaction learned yet: the 100 ms sample lead only (300 rpm), first sample at 5700 or more');
    t = first.end + 1000;
    for (let i = 1; i < REACT_MIN; i++) t = pull(c, t, true, 200).end + 1000;
    assert.strictEqual(c.reaction(), 200, 'the median reaction');
    const next = pull(c, t, true, 200);
    assert.strictEqual(next.litRpm, 5150, 'the flash 200 ms of a 3000 rpm/s climb (600 rpm) earlier: the first sample at 5100 or more');
    assert.strictEqual(pull(c, next.end + 1000, false, 200).litRpm, 5750, 'not in D or S');
    assert.strictEqual(c.reaction(), 200, 'and not learned there either');
}
{
    const c = new ShiftCue();
    let t = 0;
    for (let i = 0; i < 5; i++) t = pull(c, t, true, 900).end + 1000;
    assert.strictEqual(c.reaction(), REACT_MAX, 'a slow driver: at most the cap');
    const d = new ShiftCue();
    t = 0;
    for (let i = 0; i < 5; i++) t = pull(d, t, true, 1500).end + 1000;
    assert.strictEqual(d.reaction(), 0, 'a shift long after the flash is no reaction to it');
    assert.ok(LEAD_MS > 0);
}

// wired: the car groups and their signals declared, the frame carries the arrows, the picture draws them
{
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.ok(/new Car\(ctx, \[[^\]]*'program', 'paddle'\]/.test(main), 'the car groups program and paddle');
    assert.strictEqual(spec.signals['de.bmw.infotainment.misc.MDrive'].dataDisplayGearbox, 's');
    assert.strictEqual(spec.signals['de.bmw.infotainment.drivingexcitement.FES'].operationPaddleSwitch, 's');
    assert.ok(/down: downshift\.view\(/.test(main) && /d\.handShift === true\)/.test(main), 'the frame gets the gears, only with hand shifting');
    const { Canvas } = require('../kit/runtime/canvas');
    const H = require(path.join(APP, 'hud-draw'));
    const green = (cv) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i + 1] > 180 && cv.d[i] < 180 && cv.d[i + 2] < 210 && cv.d[i + 2] > 120) n++; return n; };
    const f = { gear: 5, letter: 'M', rpm: 2500, shift: 6000, redline: 6500, max: 7500, cue: { from: 4500, at: 6000, shift: false }, readouts: [], lap: {}, turn: {} };
    ['drive', 'track', 'minimal'].forEach((layout) => {
        const a = new Canvas(H.IW, H.IH), b = new Canvas(H.IW, H.IH);
        H.draw(a, Object.assign({ layout }, f));
        H.draw(b, Object.assign({ layout, down: [4, 3] }, f));
        assert.ok(green(b) > green(a) + 150, layout + ': the arrows drawn');
    });
}
console.log('hud_downshift: ok');
