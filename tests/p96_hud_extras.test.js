// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The HUD's temperatures when they matter (T196, T367), the low tyre picture (T197) and the drive letter with the gear
// held through a shift (T397): the rules, and the frames drawn on every layout without an error.
const assert = require('assert');
const { Temps } = require('../apps/p96_hud/temps');
const LowTyre = require('../apps/p96_hud/lowtyre');
const { GearHold, letterOf, HOLD_MS } = require('../apps/p96_hud/gearletter');
const H = require('../apps/p96_hud/hud-draw');
const D = require('../apps/p96_hud/demo');
const P = require('../apps/p96_hud/pages');
const { Canvas } = require('../kit/runtime/canvas');

const labels = (rs) => rs.map((r) => r.label + ':' + r.tone).join(',');

// always: oil and water as before, even warm; a hot one red; no outside air
let t = new Temps();
assert.strictEqual(labels(t.readouts('always', { oil: 95, coolant: 90, outside: 1 })), 'Oil:null,Water:null');
assert.strictEqual(labels(t.readouts('always', { oil: 40, coolant: 116 })), 'Oil:cold,Water:hot');
assert.strictEqual(labels(t.readouts(undefined, { oil: 95, coolant: 90 })), 'Oil:null,Water:null', 'an unknown choice is Always');
// when they matter: cold blue, warming yellow, warm gone, ice outside
assert.strictEqual(labels(t.readouts('matter', { oil: 48, coolant: 71, outside: 2, oilCold: true })), 'Oil:cold,Water:warm,Outside:cold');
assert.strictEqual(labels(t.readouts('matter', { oil: 80, coolant: 90, outside: 10, oilCold: true })), 'Oil:warm');
assert.strictEqual(labels(t.readouts('matter', { oil: 95, coolant: 90, outside: 10, oilCold: false })), '');
assert.strictEqual(labels(t.readouts('matter', { oil: 131, coolant: 90 })), 'Oil:hot');
assert.strictEqual(labels(t.readouts('matter', { oil: null, coolant: null })), '', 'nothing known: nothing shown');
// until warm: once warm it stays away while it cools, but comes back hot; a new drive starts over
t = new Temps();
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 90 })), '');
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 70 })), '', 'water cooled on a downhill: stays hidden');
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 118 })), 'Water:hot');
t.reset();
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 70 })), 'Water:warm');

// a low tyre: red under 85 % of the car's target, orange under 93 % or over 115 %, the worst one numbered
const now = 1000000, target = { FL: 2.4, FR: 2.4, RL: 2.6, RR: 2.6 };
assert.strictEqual(LowTyre.low({ p: { FL: 2.4, FR: 2.35, RL: 2.6, RR: 2.55 }, target, at: now }, now), null, 'all fine');
let lo = LowTyre.low({ p: { FL: 1.9, FR: 2.4, RL: 2.6, RR: 2.3 }, target, at: now }, now);
assert.deepStrictEqual(lo.wheels, { FL: 'high', FR: null, RL: null, RR: 'mid' });
assert.strictEqual(lo.worst, 'FL'); assert.strictEqual(lo.bar, 1.9); assert.strictEqual(lo.tone, 'high');
lo = LowTyre.low({ p: { FL: 2.8, FR: 2.4, RL: 2.6, RR: 2.6 }, target, at: now }, now);
assert.strictEqual(lo.wheels.FL, 'mid', 'over 115 percent');
assert.strictEqual(LowTyre.low({ p: { FL: 1.0 }, target, at: now - LowTyre.STALE_MS }, now), null, 'too old');
assert.strictEqual(LowTyre.low({ p: { FL: 1.0 }, target: null, at: now }, now), null, 'no target, no judgement');
assert.strictEqual(LowTyre.low(null, now), null);

// the gear held through a shift in D, never outside D or past the hold
const g = new GearHold();
assert.strictEqual(g.step('D', 3, 0), 3);
assert.strictEqual(g.step('D', 0, 100), 3, 'between gears');
assert.strictEqual(g.step('D', 0, HOLD_MS + 1), 0, 'past the hold');
assert.strictEqual(g.step('D', 4, 2000), 4);
assert.strictEqual(g.step('P', 0, 2100), 0, 'out of D: as sent');
assert.strictEqual(g.step('D', 0, 2150), 0, 'the hold ended with the lever');
assert.strictEqual(letterOf('D', true), 'D');
assert.strictEqual(letterOf('D', false), null);
assert.strictEqual(letterOf('R', true), null);

// every layout draws with the letter, the letter alone and a low tyre, with and without a sign
const tyre = { wheels: { FL: 'high', FR: null, RL: null, RR: 'mid' }, value: '1.9', unit: 'bar', tone: 'high' };
H.LAYOUTS.forEach((layout) => {
    [{ letter: 'D' }, { letter: 'D', gear: null }, { letter: 'M', tyre }, { tyre, limit: { limit: 50 } }, { tyre, readouts: [] }].forEach((extra) => {
        const c = new Canvas(H.IW, H.IH);
        H.draw(c, Object.assign(D.frameAt(1200), { layout }, extra));
    });
});
// a low tyre lights its place on the Drive layout; without it the place is clear glass
const lit = (f) => { const c = new Canvas(H.IW, H.IH); H.draw(c, f); let s = 0; for (let y = 40; y < 140; y++) for (let x = 470; x < 540; x++) s += c.d[(y * H.IW + x) * 4]; return s; };
const base = Object.assign(D.frameAt(1200), { layout: 'drive', readouts: [] });
assert.ok(lit(Object.assign({}, base, { tyre })) > lit(base), 'the tyre picture is drawn');

// the three settings exist with their defaults
assert.strictEqual(P.DEFAULTS.hudTemps, 'always');
assert.strictEqual(P.DEFAULTS.hudTyre, true);
assert.strictEqual(P.DEFAULTS.gearLetter, false);
const app = require('../apps/p96_hud/app.json');
['hudTemps', 'hudTyre', 'gearLetter'].forEach((k) => assert.ok(app.settings.some((s) => s.key === k), k + ' in app.json'));

console.log('p96_hud_extras: ok');
