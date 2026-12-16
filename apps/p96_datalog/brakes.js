// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Brake tests (T116, I100): the time and the distance from 100 to 0 km/h and from 200 to 0 km/h (60 to 0 and 100 to 0
 * mph in miles), found in any stop by the car's speed alone; nothing to arm. A stop counts when the speed falls through
 * the start speed and reaches a standstill within MAX_MS without rising again on the way down (a lift and a later stop
 * is not a brake test). The start is placed between the two samples around it, as the run timer does.
 *
 *   const b = new BrakeLog({ file, starts: () => [100, 200] });
 *   b.sample(t, kmh, gLong)   every speed sample (t ms, km/h; gLong g, minus while braking, may be missing)
 *   b.stops                   [{ at, from, time s, dist m, peakG }] newest last, kept in the file (KEEP of them)
 *   b.best(from)              the shortest stop from that start speed, or null
 *
 * Node 8. Only numbers, no car and no screen in here. No position is kept.
 */
const fs = require('fs');

const MAX_MS = 15000;          // a stop slower than this from the start speed is not a brake test
const STILL_KMH = 1;           // a standstill
const RISE_KMH = 3;            // the speed rising this much on the way down ends the try
const KEEP = 50;
const MPH = 1.609344;
/** The start speeds in km/h: 100 and 200 km/h, or 60 and 100 mph. */
function starts(miles) { return miles ? [60 * MPH, 100 * MPH] : [100, 200]; }

class BrakeLog {
    constructor(o) {
        this.o = o || {};
        this.stops = [];
        if (this.o.file) { try { this.stops = (JSON.parse(fs.readFileSync(this.o.file, 'utf8')).stops || []).filter((s) => s && typeof s.time === 'number'); } catch (e) { /* none yet */ } }
        this.prev = null; this.tries = {};
    }
    sample(t, kmh, gLong) {
        if (typeof kmh !== 'number' || !isFinite(kmh)) { this.prev = null; this.tries = {}; return; }
        const p = this.prev, from = (this.o.starts ? this.o.starts() : starts(false));
        this.prev = { t: t, v: kmh };
        if (!p || t <= p.t) return;
        const g = typeof gLong === 'number' && isFinite(gLong) ? gLong : null;
        from.forEach((s) => {
            const key = String(Math.round(s * 10));
            let tr = this.tries[key];
            // the speed falls through the start speed: a try starts between the two samples
            if (!tr && p.v >= s && kmh < s) {
                const f = (p.v - s) / (p.v - kmh), t0 = p.t + f * (t - p.t);
                tr = this.tries[key] = { from: s, t0: t0, dist: (s + kmh) / 2 / 3.6 * (t - t0) / 1000, min: kmh, peakG: g !== null ? -g : null, lastT: t };
                return;
            }
            if (!tr) return;
            if (kmh > tr.min + RISE_KMH || t - tr.t0 > MAX_MS) { delete this.tries[key]; return; }
            tr.dist += (p.v + kmh) / 2 / 3.6 * (t - p.t) / 1000;
            tr.min = Math.min(tr.min, kmh);
            if (g !== null) tr.peakG = Math.max(tr.peakG === null ? 0 : tr.peakG, -g);
            if (kmh <= STILL_KMH) {
                // the standstill between the samples, at STILL_KMH
                const f = p.v > kmh ? (p.v - STILL_KMH) / (p.v - kmh) : 1, t1 = p.t + Math.max(0, Math.min(1, f)) * (t - p.t);
                this._done({ at: Math.round(t1), from: s, time: Math.round((t1 - tr.t0) / 10) / 100, dist: Math.round(tr.dist * 10) / 10,
                    peakG: tr.peakG === null ? null : Math.round(tr.peakG * 100) / 100 });
                delete this.tries[key];
            }
        });
    }
    _done(s) {
        this.stops.push(s);
        while (this.stops.length > KEEP) this.stops.shift();
        if (this.o.onStop) this.o.onStop(s);
        if (this.o.file) { try { fs.writeFileSync(this.o.file, JSON.stringify({ v: 1, stops: this.stops })); } catch (e) { if (this.o.log) this.o.log.warn('brakes: ' + e.message); } }
    }
    /** The shortest stop (by distance) from a start speed (km/h, matched within 1 km/h), or null. */
    best(from) {
        return this.stops.filter((s) => Math.abs(s.from - from) < 1).reduce((a, s) => (!a || s.dist < a.dist ? s : a), null);
    }
}

module.exports = { BrakeLog, starts, MAX_MS, MPH };
