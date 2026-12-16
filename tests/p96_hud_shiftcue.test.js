// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The HUD's shift cue a little early on a fast pull (T227): a lead only while the revs climb faster than 1000 rpm a
// second, capped, and a flash that stays on until the revs fall 50 rpm under the shift point.
const assert = require('assert');
const { ShiftCue, LEAD_MS, MAX_LEAD_RPM, HOLD_RPM } = require('../apps/p96_hud/shiftcue');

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
// it stays on while the revs wobble just under the shift point, off once they fall HOLD_RPM under it
assert.strictEqual(c.cue(6000 - HOLD_RPM, 4500, 6000, 6500).shift, true);
assert.strictEqual(c.cue(6000 - HOLD_RPM - 1, 4500, 6000, 6500).shift, false);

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
