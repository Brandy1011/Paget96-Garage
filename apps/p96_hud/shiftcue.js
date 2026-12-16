// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The shift cue a little early on a fast pull (T227). The car sends rpm only when it changes, 10 to 20 times a
 * second, so the last value is up to 100 ms old by the time the glass shows it. While the revs climb faster than
 * 1000 rpm a second (slope over the last 150 ms), the lights and the shift flash use the revs LEAD_MS ahead; a
 * slow climb or a steady hold gets no lead. Once the flash is on it stays on until the revs fall HOLD_RPM under the
 * shift point, so a value that wobbles around it does not flicker the flash.
 *
 *   const c = new ShiftCue();
 *   c.feed(tMs, rpm);                 // every car sample (only a changed rpm counts)
 *   c.cue(rpm, from, at, redline)     -> { from, at, rpm, shift, limiter }   (rpm: the revs the lights count with)
 */
const WINDOW_MS = 150;      // the slope over the last 150 ms of samples
const MIN_SPAN_MS = 40;     // two samples closer than this give no slope
const CLIMB = 1000;         // rpm per second: under this no lead
const LEAD_MS = 100;        // how far ahead (the read gives 20 to 150 ms)
const MAX_LEAD_RPM = 300;   // a jump in the samples never moves the lights more than this
const HOLD_RPM = 50;        // the flash goes off only this far under the shift point

const num = (x) => typeof x === 'number' && isFinite(x);

class ShiftCue {
    constructor() { this.h = []; this.lit = false; }
    feed(tMs, rpm) {
        if (!num(tMs) || !num(rpm)) return;
        const h = this.h, last = h[h.length - 1];
        if (last && (last.rpm === rpm || tMs < last.t)) return;
        h.push({ t: tMs, rpm: rpm });
        while (h.length > 2 && tMs - h[1].t >= WINDOW_MS) h.shift();
        if (h.length > 1 && tMs - h[0].t > WINDOW_MS) h.shift();
    }
    /** rpm per second over the window, or null when there is too little to say. */
    slope() {
        const h = this.h;
        if (h.length < 2) return null;
        const a = h[0], b = h[h.length - 1], span = b.t - a.t;
        return span >= MIN_SPAN_MS ? (b.rpm - a.rpm) / span * 1000 : null;
    }
    /** The revs ahead by the lead while climbing fast, else the revs as they are. */
    ahead(rpm) {
        if (!num(rpm)) return null;
        const s = this.slope();
        return s !== null && s > CLIMB ? rpm + Math.min(MAX_LEAD_RPM, s * LEAD_MS / 1000) : rpm;
    }
    cue(rpm, from, at, redline) {
        const r = this.ahead(rpm);
        if (r === null) this.lit = false;
        else this.lit = this.lit ? rpm >= at - HOLD_RPM : r >= at;
        return { from: from, at: at, rpm: r, shift: this.lit, limiter: num(rpm) && rpm >= redline };
    }
}

module.exports = { ShiftCue, WINDOW_MS, CLIMB, LEAD_MS, MAX_LEAD_RPM, HOLD_RPM };
