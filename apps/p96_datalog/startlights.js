// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Start lights for a standing start: five red lights come on one after another, stay on for a time nobody knows, then
 * all turn green. Measured from the green: when the driver pressed the accelerator (you) and when the car moved.
 *
 * Or a drag strip's tree (T478, I418): three ambers, 0.5 s apart with the green 0.5 s after the last (Sportsman), or all
 * three at once with the green 0.4 s later (Pro). A tree's times are fixed, as on the strip; the reds' hold is not.
 *
 *   const s = new StartLights({ rand });
 *   s.arm(t, kind)            the car stands READY: the lights start; kind 'reds' (default), 'sport' or 'pro'
 *   s.n, s.kind               how many lights this start shows (5 reds, 3 ambers), and which kind
 *   s.tick(t, ready, pedal)   every 50 ms; ready: the run timer is armed; pedal in % or undefined
 *   s.drawn(t)                the first frame that shows the green (the time counts from what the driver could see)
 *   s.launch(t)               the car moved at t -> the response in seconds, null when the lights were not used
 *   s.phase                   off, count, hold, go, done, early, missed     s.lit: red lights on, 0 to 5
 *   s.result                  { total, you, car, early } in seconds (you and car null when the pedal tells nothing)
 *
 * Node 8. Only times, no car and no screen in here.
 */
// the lights go out (missed) 30 s after the green without a start (I418)
const N = 5, FIRST_MS = 700, STEP_MS = 800, HOLD_MIN = 900, HOLD_MAX = 2800, WAIT_MS = 30000;
const TREE = { sport: { step: 500, green: 500 }, pro: { step: 0, green: 400 } }, AMBERS = 3;
const KINDS = ['reds', 'sport', 'pro'];
const PRESSED = 12;          // % accelerator that counts as pressed
const DRAW_LATE_MS = 400;    // a green drawn later than this was not on the screen: the planned time counts

class StartLights {
    constructor(o) { this.rand = (o && o.rand) || Math.random; this.kind = 'reds'; this.n = N; this.cancel(); this.result = null; }
    cancel() { this.phase = 'off'; this.lit = 0; this.greenAt = null; this.pedalAt = null; this.preload = false; this.seen = false; }
    get busy() { return this.phase === 'count' || this.phase === 'hold' || this.phase === 'go'; }
    arm(t, kind) {
        this.cancel();
        this.result = null;
        this.phase = 'count'; this.t0 = t;
        this.kind = TREE[kind] ? kind : 'reds';
        const tr = TREE[this.kind];
        this.n = tr ? AMBERS : N;
        this.step = tr ? tr.step : STEP_MS;
        this.holdFrom = t + FIRST_MS + (this.n - 1) * this.step;
        this.green = this.holdFrom + (tr ? tr.green : HOLD_MIN + this.rand() * (HOLD_MAX - HOLD_MIN));
    }
    tick(t, ready, pedal) {
        if (!this.busy) return;
        if (!ready) { this.cancel(); return; }        // (a launch was already taken by launch())
        if (t >= this.green) {
            if (this.phase !== 'go') {
                this.phase = 'go'; this.lit = this.n; this.greenAt = this.green;
                this.preload = typeof pedal === 'number' && pedal >= PRESSED;      // already on the gas (launch control)
            } else if (!this.preload && this.pedalAt === null && typeof pedal === 'number' && pedal >= PRESSED) this.pedalAt = t;
            if (t - this.green > WAIT_MS) { this.phase = 'missed'; this.lit = 0; }
            return;
        }
        // all at once on a Pro tree (no step): every amber from the first one's time
        const k = t - this.t0 - FIRST_MS;
        this.lit = k < 0 ? 0 : this.step > 0 ? Math.min(this.n, 1 + Math.floor(k / this.step)) : this.n;
        this.phase = t >= this.holdFrom ? 'hold' : 'count';
    }
    drawn(t) {
        if (this.phase !== 'go' || this.seen) return;
        this.seen = true;
        if (t > this.green && t - this.green <= DRAW_LATE_MS) this.greenAt = t;
    }
    launch(t) {
        if (!this.busy) return null;
        const s = (t - (this.greenAt === null ? this.green : this.greenAt)) / 1000;
        if (s < 0) { this.phase = 'early'; this.result = { total: null, you: null, car: null, early: -s }; return null; }
        const you = this.pedalAt === null || this.pedalAt > t ? null : Math.max(0, (this.pedalAt - this.greenAt) / 1000);
        this.phase = 'done';
        this.result = { total: s, you: you, car: you === null ? null : s - you, early: 0 };
        return s;
    }
}

/*
 * Why the lights may not start now (T478, I418): they start only with the car standing (the run timer READY, asked by
 * the caller), the engine running and the selector in D. v = { rpm, stage: 'P' | 'R' | 'N' | 'D' (kit/runtime/car.js) };
 * a value the car did not send is no reason. The gear number is not used: a car standing in D may send no gear or 0.
 * Returns null, or the reason in a few words for the button.
 */
const RUN_RPM = 400;
function armWhy(v) {
    v = v || {};
    if (typeof v.rpm === 'number' && v.rpm < RUN_RPM) return 'start the engine';
    if (v.stage === 'P' || v.stage === 'R' || v.stage === 'N') return 'select D';
    return null;
}

module.exports = { StartLights, N, PRESSED, WAIT_MS, TREE, KINDS, armWhy };
