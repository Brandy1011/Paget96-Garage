// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The launch time on the HUD (T118, I103): from a standstill to 100 km/h (60 mph with miles), timed from the car's own
 * speed samples, shown SHOW_MS after it, with the difference to the best of this drive (kept in memory only).
 *   - it starts at the last sample the car stood still in (at most STILL_KMH) after standing at least STAND_MS;
 *   - the end is where the speed crosses the target, between the two samples around it;
 *   - a run that slows by more than DROP_KMH on the way, or takes longer than MAX_MS, does not count.
 *
 *   const l = new Launch();
 *   l.feed(tMs, kmh, targetKmh)   every speed sample (targetKmh: 100, or 96.56 for 60 mph)
 *   l.view(tMs)                   -> null | { time (s), delta (s, to the best before it) | null }
 *   l.reset()                     the drive ended
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const STILL_KMH = 0.5, STAND_MS = 500, DROP_KMH = 3, MAX_MS = 20000, SHOW_MS = 5000;
const num = (x) => typeof x === 'number' && isFinite(x);

class Launch {
    constructor() { this.reset(); }
    reset() { this.stillFrom = null; this.lastStill = null; this.run = null; this.prev = null; this.best = null; this.shown = null; }
    feed(t, kmh, target) {
        if (!num(t) || !num(kmh)) return;
        const prev = this.prev;
        this.prev = { t: t, v: kmh };
        if (prev && t < prev.t) { this.stillFrom = null; this.run = null; return; }     // the clock went back
        if (kmh <= STILL_KMH) {
            if (this.stillFrom === null) this.stillFrom = t;
            this.lastStill = t; this.run = null;
            return;
        }
        if (this.stillFrom !== null && this.lastStill !== null && this.lastStill - this.stillFrom >= STAND_MS && !this.run && prev && prev.v <= STILL_KMH) {
            this.run = { start: this.lastStill, top: kmh };
        }
        this.stillFrom = null;
        const r = this.run;
        if (!r) return;
        if (kmh < r.top - DROP_KMH || t - r.start > MAX_MS) { this.run = null; return; }
        r.top = Math.max(r.top, kmh);
        if (kmh >= target && prev) {
            const k = prev.v < target && kmh > prev.v ? (target - prev.v) / (kmh - prev.v) : 1;
            const time = (prev.t + k * (t - prev.t) - r.start) / 1000;
            const delta = this.best === null ? null : time - this.best;
            if (this.best === null || time < this.best) this.best = time;
            this.shown = { time: time, delta: delta, at: t };
            this.run = null;
        }
    }
    view(t) {
        const s = this.shown;
        return s && t >= s.at && t - s.at < SHOW_MS ? { time: s.time, delta: s.delta } : null;
    }
}

module.exports = { Launch, STILL_KMH, STAND_MS, DROP_KMH, MAX_MS, SHOW_MS };
