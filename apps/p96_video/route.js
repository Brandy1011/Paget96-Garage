// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The video's way to the car's speakers. The player's sound service plays into the head unit's media channel for phones
 * (CarLifeMedia); the car's audio manager (GENIVI CommandControl, instance 1) has to join that source to the speakers,
 * as it does for the radio or Bluetooth. This file asks for the join while a video plays and gives it up after.
 *
 *   const r = new Route({ signals, log, dir, onTaken });  r.start();
 *   r.want(true | false)   the sound is wanted now, or not; call as often as you like
 *   r.state                'off here' | 'waiting' | 'idle' | 'joining' | 'joined' | 'refused'
 *   r.why                  the last refusal, in words, or null
 *   onTaken()              the driver chose another source (or a call came): the app pauses, and the sound is not taken
 *                          back until Play is pressed
 *
 * The rules: no volume is ever set (F258). Only our own join is closed. A join that a crash left open is closed at the
 * next start (its id is noted in route-open.json, as lib/sound.js does, F353). The source is marked available only while
 * we use it and put back as it was.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const fs = require('fs');
const path = require('path');

const AM = 'org.genivi.am.commandinterface.CommandControl', RO = 'org.genivi.am.routinginterface.RoutingControlObserver';
const NAME = 'CarLifeMedia', SOURCE = 287, SPEAKERS = 1024;
const CALL_MS = 4000, FIND_MS = 10000, JOIN_MS = 5000, STEP_MS = 100, LOOK_MS = 1000, AGAIN_MS = 15000;
const OK = 0, EXISTS = 5, GONE = 8;

const later = (ms) => new Promise((r) => setTimeout(r, ms));
const listOf = (r) => (Array.isArray(r) ? r : r && typeof r === 'object' ? (Object.keys(r).map((k) => r[k]).filter(Array.isArray)[0] || []) : []);
const idOf = (r) => (r && typeof r === 'object' ? (r.mainConnectionID != null ? r.mainConnectionID : r.connectionID) : r);
const ERRORS = { E_OK: 0, E_UNKNOWN: 1, E_OUT_OF_RANGE: 2, E_NOT_USED: 3, E_DATABASE_ERROR: 4, E_ALREADY_EXISTS: 5, E_NO_CHANGE: 6, E_NOT_POSSIBLE: 7, E_NON_EXISTENT: 8, E_ABORTED: 9, E_WRONG_FORMAT: 10 };
/** The audio manager's own answer code; an answer without one is fine. */
function errorOf(r) {
    const e = r && typeof r === 'object' && !Array.isArray(r) ? (r.amError !== undefined ? r.amError : r.error) : undefined;
    if (e === undefined || e === null) return OK;
    return typeof e === 'number' ? e : ERRORS[String(e)] !== undefined ? ERRORS[String(e)] : 1;
}
const joinedState = (s) => s === 2 || s === 'CS_CONNECTED';
const joiningState = (s) => s === 1 || s === 'CS_CONNECTING' || s === undefined || s === null;
const words = (e) => String((e && e.message) || e).slice(0, 120);
/** An error that says this unit will never answer (no SOME/IP config, no native module, not supported), not "not now". */
const never = (e) => /no SOME\/IP config|native module not available|not supported|unknown method|UnknownMethod/i.test(String((e && e.message) || e));

class Route {
    constructor(o) {
        this.sig = o.signals; this.log = o.log || { info() {}, warn() {} };
        this.note = o.dir ? path.join(o.dir, 'route-open.json') : null;
        this.onTaken = o.onTaken || function () {};
        this.findMs = o.findMs || FIND_MS; this.lookMs = o.lookMs || LOOK_MS; this.againMs = o.againMs || AGAIN_MS; this.joinMs = o.joinMs || JOIN_MS;
        this.am = null; this.ro = null; this.state = 'waiting'; this.why = null;
        this.on = false; this.id = null; this.source = SOURCE; this.was = null; this.refusedAt = 0; this.lookAt = 0; this.working = null; this.stopped = false;
    }
    start() {
        if (!this.sig || typeof this.sig.proxy !== 'function' || typeof this.sig.call !== 'function') { this.state = 'off here'; return Promise.resolve(false); }
        if (!this.ready) this.ready = this._find();
        return this.ready;
    }
    async _find() {
        for (let k = 0; k < 30 && !this.stopped; k++) {
            try {
                const p = await this.sig.proxy(AM, '1');
                const list = await this.sig.call(p, 'getListMainConnections', {}, CALL_MS);
                this.am = p;
                await this._leftOver(list);
                this.state = 'idle';
                this._go();
                return true;
            } catch (e) {
                // an answer that cannot change while the app runs (no config, not supported here) is not asked again (F277)
                if (never(e)) { this.log.info('sound: no audio manager here: ' + words(e)); break; }
                if (k === 0) this.log.info('sound: the audio manager is not there yet: ' + words(e));
                await later(this.findMs);
            }
        }
        if (!this.am) this.state = 'off here';
        return false;
    }
    async _leftOver(list) {
        let id = null;
        try { id = JSON.parse(fs.readFileSync(this.note, 'utf8')).id; } catch (e) { return; }
        // the number may be somebody else's by now: only a join of our own source is closed
        const c = listOf(list).filter((x) => x && idOf(x) === id)[0];
        if (c && c.sourceID !== undefined && c.sourceID !== SOURCE) { this._forget(); return; }
        if (c) { this.id = id; await this._leave(); this.log.info('sound: closed the join a stop left open'); } else this._forget();
    }
    _forget() { if (this.note) try { fs.unlinkSync(this.note); } catch (e) { /* none */ } }

    want(on) {
        on = !!on;
        if (on !== this.on) { this.on = on; if (on) { this.refusedAt = 0; this.why = null; } }
        this._go();
    }
    /** One step at a time: joins, looks whether the join is still ours, or leaves. */
    _go() {
        if (this.working || !this.am) return;
        const t = Date.now();
        let step = null;
        if (this.on && this.id === null && t - this.refusedAt >= this.againMs) step = this._join();
        else if (this.on && this.id !== null && Math.abs(t - this.lookAt) >= this.lookMs) step = this._look(t);
        else if (!this.on && this.id !== null && t - this.refusedAt >= this.againMs) step = this._leave();
        if (!step) return;
        this.working = step.catch((e) => { this.log.warn('sound: ' + words(e)); }).then(() => { this.working = null; });
    }
    async _mine() {
        const l = listOf(await this.sig.call(this.am, 'getListMainConnections', {}, CALL_MS));
        return l.filter((x) => x && idOf(x) === this.id)[0] || null;
    }
    async _available(on) {
        try {
            if (!this.ro) this.ro = await this.sig.proxy(RO, '1');
            // (the head unit's own spelling)
            await this.sig.call(this.ro, 'hookSourceAvailablityStatusChange', { sourceID: this.source,
                availability: { availability: on ? 'A_AVAILABLE' : 'A_UNAVAILABLE', availabilityReason: 0 } }, CALL_MS);
            return true;
        } catch (e) { this.log.warn('sound: the source could not be marked ' + (on ? 'available' : 'unavailable') + ': ' + words(e)); return false; }
    }
    /** Our source's id by its name, and whether it was available before us (a phone with CarLife: then it stays so). */
    async _source() {
        if (this.was !== null) return;
        // false only once the list is read; until then the answer is not known (F264)
        this.was = false;
        try {
            const l = listOf(await this.sig.call(this.am, 'getListMainSources', {}, CALL_MS)), s = l.filter((x) => x && x.name === NAME)[0];
            if (!s) { this.log.info('sound: ' + NAME + ' is not in the list of ' + l.length + ' sources, ' + SOURCE + ' is used'); return; }
            if (typeof s.sourceID === 'number') this.source = s.sourceID;
            const a = s.availability && typeof s.availability === 'object' ? s.availability.availability : s.availability;
            this.was = a === 1 || a === 'A_AVAILABLE';
        } catch (e) {
            // a list that was not read is not "not available" (F268, F264): unknown, so the source is never marked
            // unavailable after us (a phone's may be there) and the list is read again at the next join
            this.was = null;
            this.log.info('sound: the list of sources was not read: ' + words(e));
        }
    }
    _refused(why) {
        this.state = 'refused'; this.refusedAt = Date.now();
        if (this.why !== why) this.log.warn('sound: no join to the speakers: ' + why);
        this.why = why;
    }
    async _join() {
        this.state = 'joining';
        await this._source();
        await this._available(true);
        let r = null;
        for (let k = 0; k < 4; k++) {
            try { r = await this.sig.call(this.am, 'connect', { sourceID: this.source, sinkID: SPEAKERS }, CALL_MS); } catch (e) { this._refused(words(e)); return; }
            if (errorOf(r) !== EXISTS) break;
            await later(STEP_MS);
        }
        const err = errorOf(r), id = idOf(r);
        if (err !== OK || typeof id !== 'number') { this._refused('the audio manager answered ' + (err !== OK ? 'error ' + err : JSON.stringify(r))); return; }
        this.id = id;
        if (this.note) try { fs.writeFileSync(this.note, JSON.stringify({ id: id })); } catch (e) { /* no folder */ }
        for (const t0 = Date.now(); Date.now() - t0 < this.joinMs && this.on;) {
            const c = await this._mine();
            if (c && joinedState(c.connectionState)) {
                this.state = 'joined'; this.why = null; this.lookAt = Date.now();
                this.log.info('sound: joined to the speakers in ' + (Date.now() - t0) + ' ms');
                return;
            }
            await later(STEP_MS);
        }
        if (!this.on) return;       // stopped meanwhile: the next step leaves
        await this._leave();
        this._refused('the join was not made in ' + this.joinMs / 1000 + ' s');
    }
    async _look(t) {
        this.lookAt = t;
        let c;
        try { c = await this._mine(); } catch (e) { return; }      // no answer says nothing about the join
        if (c && (joinedState(c.connectionState) || joiningState(c.connectionState))) return;
        this.log.info('sound: another source has the speakers' + (c ? ' (ours is ' + c.connectionState + ')' : ''));
        this.on = false;
        await this._leave();
        this.onTaken();
    }
    async _leave() {
        const id = this.id;
        for (let k = 0; ; k++) {
            try {
                const err = errorOf(await this.sig.call(this.am, 'disconnect', { mainConnectionID: id }, CALL_MS));
                if (err === OK || err === GONE) break;
                throw new Error('error ' + err);
            } catch (e) {
                if (k < 1) { await later(STEP_MS * 5); continue; }
                let there = true;
                try { there = !!(await this._mine()); } catch (x) { /* not known */ }
                if (!there) break;
                // the note stays: tried again, and closed at the next start at the latest
                this.refusedAt = Date.now();
                this.log.warn('sound: the join did not close: ' + words(e));
                return;
            }
        }
        this.id = null; this.state = 'idle'; this._forget();
        if (this.was === false) await this._available(false);
        this.was = null;
    }
    /** At the app's end: the join is closed without waiting for the answer (the next start closes what is left). */
    stop() {
        this.stopped = true; this.on = false;
        if (this.am && this.id !== null) try { Promise.resolve(this.sig.call(this.am, 'disconnect', { mainConnectionID: this.id }, CALL_MS)).catch(() => {}); } catch (e) { /* gone */ }
    }
}

module.exports = { Route, AM, RO, NAME, SOURCE, SPEAKERS, errorOf, never };
