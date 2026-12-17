// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * battshare.js - one battery reader per car, shared among our own apps (T286, I217). Read only: this file never asks
 * the car anything, it only says who asks and passes the answer on.
 *
 * Two of our apps asking the battery's unit in turn left both without answers (I217). So an app that wants a battery
 * reading (the 12 V voltage of lib/volts.js, the battery sensor's current, the high voltage battery's values) first
 * takes one another of our apps read in the last FRESH_MS; only when there is none, and no other app is reading at that
 * moment, does it ask the car itself, and then puts what it read here for the others.
 *
 * Each app writes files of its own name only (in /tmp, which has the sticky bit: one app cannot replace another's
 * file), each one whole (written beside, then renamed), readable by the other apps (0644, F374):
 *   p96-battery-<app>.json        { v: 1, t: ms, app, readings: { volts, source, ... } }   what it read last
 *   p96-battery-claim-<app>.json  { v: 1, t: ms, app }                                    it is asking the car now
 * A reading older than FRESH_MS counts as gone; a claim older than CLAIM_MS too (an app that ended while reading).
 * Other makers' apps are not part of it (question 33 stays no): the names are ours and nothing here reads theirs.
 *
 *   const B = new BattShare({ app: 'p96_standby' });
 *   const got = B.take();                  fresh { app, t, readings } from any of our apps (this one too), or null
 *   if (!got && B.claim()) {               no one else is asking: this app asks the car
 *       try { const v = await volts.read(ask); if (v != null) B.put({ volts: v, source: volts.source && volts.source.id }); }
 *       finally { B.release(); }
 *   }
 *
 * Node 8. Every call is guarded: a folder that cannot be read or written makes the app read for itself, as before.
 */
const FRESH_MS = 3000, CLAIM_MS = 2500, SKEW_MS = 2000, V = 1, PRE = 'p96-battery';
const ID = /^[a-z0-9_]+$/;

// /tmp in the car; on a Windows PC the user's temp folder, never a folder at the root of the drive (as lib/units.js)
let winTmp = null;
const tmpDir = () => {
    if (process.env.P96_TMP) return process.env.P96_TMP;
    if (process.platform !== 'win32') return '/tmp';
    if (!winTmp) { winTmp = require('path').join(require('os').tmpdir(), 'p96-garage'); try { require('fs').mkdirSync(winTmp); } catch (e) { /* there already */ } }
    return winTmp;
};
const isNum = (n) => typeof n === 'number' && isFinite(n);

class BattShare {
    /** o: app (its id, required), tmp (folder), fs, now (for tests) */
    constructor(o) {
        o = o || {};
        this.app = ID.test(o.app || '') ? o.app : null;
        this.fs = o.fs || require('fs');
        this.path = require('path');
        this.dir = o.tmp || tmpDir();
        this.now = o.now || Date.now;
        this.claimed = false;
    }
    file(kind, app) { return this.path.join(this.dir, PRE + (kind ? '-' + kind : '') + '-' + app + '.json'); }
    /** Writes one of this app's files whole, readable by the other apps. False when it could not. */
    write(f, body) {
        const tmp = f + '.' + process.pid + '.tmp';
        try {
            // (a mode given to writeFileSync is cut by the umask; the other apps read it under their own uid, F374)
            this.fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o644 });
            try { this.fs.chmodSync(tmp, 0o644); } catch (e) { /* the umask's mode stays */ }
            this.fs.renameSync(tmp, f);
            return true;
        } catch (e) {
            try { this.fs.unlinkSync(tmp); } catch (e2) { /* not there */ }
            return false;
        }
    }
    /** Every file of one kind ('' readings, 'claim' claims) by our apps, as { app, t, ... }, the young ones only. */
    list(kind, maxMs) {
        const out = [], now = this.now(), re = new RegExp('^' + PRE + (kind ? '-' + kind : '') + '-([a-z0-9_]+)\\.json$');
        let names = [];
        try { names = this.fs.readdirSync(this.dir); } catch (e) { return out; }
        names.forEach((n) => {
            // (an app id has no '-': p96-battery-claim-x.json is never taken for a reading)
            const m = re.exec(n);
            if (!m) return;
            let j = null;
            try { j = JSON.parse(this.fs.readFileSync(this.path.join(this.dir, n), 'utf8')); } catch (e) { return; }
            if (!j || j.v !== V || j.app !== m[1] || !isNum(j.t)) return;
            // a time ahead of ours by more than a clock's slip is no fresh value, nor one older than maxMs
            if (j.t - now > SKEW_MS || now - j.t > maxMs) return;
            out.push(j);
        });
        return out;
    }
    /** The freshest reading of any of our apps (this one too) of the last FRESH_MS: { app, t, readings }, or null. */
    take() {
        try {
            const l = this.list('', FRESH_MS).filter((j) => j.readings && typeof j.readings === 'object');
            if (!l.length) return null;
            l.sort((a, b) => b.t - a.t);
            return { app: l[0].app, t: l[0].t, readings: l[0].readings };
        } catch (e) { return null; }
    }
    /** Puts what this app just read for the others. readings: an object of numbers and short words. */
    put(readings) {
        if (!this.app || !readings || typeof readings !== 'object') return false;
        const r = {};
        Object.keys(readings).slice(0, 24).forEach((k) => {
            const x = readings[k];
            if (isNum(x) || x === null || (typeof x === 'string' && x.length <= 40)) r[k] = x;
        });
        return this.write(this.file('', this.app), { v: V, t: this.now(), app: this.app, readings: r });
    }
    /** Another of our apps is asking the battery's unit now. */
    busy() {
        try { return this.list('claim', CLAIM_MS).some((j) => j.app !== this.app); } catch (e) { return false; }
    }
    /**
     * True when this app may ask the car now: no other app of ours is asking. It is then said to the others until
     * release() or CLAIM_MS. Two apps that claim at the same moment: the one first by name keeps it, the other gives way.
     */
    claim() {
        if (!this.app) return true;                       // (no id: nothing to share, read as before)
        if (this.busy()) return false;
        if (!this.write(this.file('claim', this.app), { v: V, t: this.now(), app: this.app })) return true;
        this.claimed = true;
        let others = [];
        try { others = this.list('claim', CLAIM_MS).filter((j) => j.app !== this.app); } catch (e) { others = []; }
        if (others.some((j) => j.app < this.app)) { this.release(); return false; }
        return true;
    }
    /** This app has finished asking. */
    release() {
        if (!this.claimed) return;
        this.claimed = false;
        try { this.fs.unlinkSync(this.file('claim', this.app)); } catch (e) { /* gone already; old after CLAIM_MS anyway */ }
    }
}

module.exports = { BattShare, FRESH_MS, CLAIM_MS, SKEW_MS, PRE };
