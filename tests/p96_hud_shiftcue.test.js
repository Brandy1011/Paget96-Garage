// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The HUD's shift cue a little early on a fast pull (T227): a lead only while the revs climb faster than 1000 rpm a
// second, capped, and a flash that stays on until the revs fall 50 rpm under the shift point.
const assert = require('assert');
const { ShiftCue, LEAD_MS, MAX_LEAD_RPM, DROP, DROP_8, FALL_MS } = require('../apps/p96_hud/shiftcue');

// no samples: the revs as they are, the flash at the shift point
let c = new ShiftCue();
assert.strictEqual(c.ahead(5000), 5000);
assert.strictEqual(c.cue(5900, 4500, 6000, 6500).shift, false);
assert.strictEqual(c.cue(6000, 4500, 6000, 6500).shift, true);
assert.strictEqual(c.cue(null, 4500, 6000, 6500).shift, false);

// a fast pull: 3000 rpm a second, sampled every 50 ms, the lights 100 ms ahead (300 rpm)
c = new ShiftCue();
for (let t = 0, r = 5000; t <= 300; t += 50, r += 150) c.feed(t, r);
assert.strictEqual(c.slope(), 3000);
assert.strictEqual(c.ahead(5900), 5900 + 3000 * LEAD_MS / 1000);
let q = c.cue(5800, 4500, 6000, 6500);
assert.strictEqual(q.shift, true, 'early on a fast pull');
assert.strictEqual(q.rpm, 6100);
assert.strictEqual(q.limiter, false);
// it stays on while the revs wobble around the shift point (T265), off at the shift: 12 % under the peak
assert.strictEqual(c.cue(5900, 4500, 6000, 6500).shift, true, 'a wobble under it');
assert.strictEqual(c.cue(6100, 4500, 6000, 6500).shift, true);
assert.strictEqual(c.cue(Math.ceil(6100 * (1 - DROP)) + 1, 4500, 6000, 6500).shift, true, 'not yet the drop of a shift');
assert.strictEqual(c.cue(Math.floor(6100 * (1 - DROP)), 4500, 6000, 6500).shift, false, 'the shift');
// an 8-speed's shift drops the revs less, so it needs a larger drop to tell from a wobble
c = new ShiftCue();
c.cue(6000, 4500, 6000, 6500, 8);
assert.strictEqual(c.cue(Math.floor(6000 * (1 - DROP)) - 1, 4500, 6000, 6500, 8).shift, true, '12 % is not enough on an 8-speed');
assert.strictEqual(c.cue(Math.floor(6000 * (1 - DROP_8)), 4500, 6000, 6500, 8).shift, false);
// a lift: the revs falling FALL_MS end it, and it comes again only after the revs went under the shift point
c = new ShiftCue();
c.feed(0, 6000);
assert.strictEqual(c.cue(6000, 4500, 6000, 6500).shift, true);
c.feed(100, 5990); c.feed(200, 5980); c.feed(100 + FALL_MS, 5970);
assert.strictEqual(c.cue(5970, 4500, 6000, 6500).shift, false, 'falling 300 ms');
c.feed(500, 6010);
assert.strictEqual(c.cue(6010, 4500, 6000, 6500).shift, false, 'not again just over it');
c.feed(600, 5800); c.cue(5800, 4500, 6000, 6500);
c.feed(700, 6020);
assert.strictEqual(c.cue(6020, 4500, 6000, 6500).shift, true, 'again after going under');

// a slow climb (500 rpm a second): no lead
c = new ShiftCue();
for (let t = 0, r = 5000; t <= 300; t += 50, r += 25) c.feed(t, r);
assert.strictEqual(c.ahead(5900), 5900);
assert.strictEqual(c.cue(5950, 4500, 6000, 6500).shift, false);

// a jump in the samples never moves the lights more than the cap
c = new ShiftCue();
c.feed(0, 2000); c.feed(50, 5000);
assert.strictEqual(c.ahead(5000), 5000 + MAX_LEAD_RPM);

// a repeated rpm (a speed sample) and samples older than the window do not count
c = new ShiftCue();
c.feed(0, 3000); c.feed(1000, 3000); c.feed(1000, 3100); c.feed(1050, 3200);
assert.strictEqual(c.h.length, 2, 'only the samples of the last 150 ms');
assert.strictEqual(c.slope(), 2000);
// two samples too close give no slope
c = new ShiftCue();
c.feed(0, 3000); c.feed(10, 3500);
assert.strictEqual(c.slope(), null);

console.log('p96_hud_shiftcue: ok');
