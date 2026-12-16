// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * headunit.js - Health: what the head unit's processor and memory do now, and which apps use them (the Head unit page).
 *
 * Read only, from the kernel's own files, every 10 s and only while the page is shown: /proc/stat (the processor),
 * /proc/meminfo (available, not free: Linux counts its file cache as used), /proc/<pid>/stat (each process's time and
 * memory) and, once for each process, /proc/<pid>/cmdline (which Garage app it is). Nothing is closed or changed, and
 * nothing is sent to the car. A process that is not ours keeps the name the system gives it. Where the other processes
 * cannot be read, only ours are listed and the page says so.
 *
 *   const h = new HeadUnit(saved, { fs, os })   saved: what toJSON gave last time (each Garage app's usual size)
 *   h.read(now)      one reading -> h.now, or null when the kernel's files cannot be read
 *   HeadUnit.free()  the available memory in MB, or null (for the Overview, without the processes)
 *   says(d)          [{ state: 'bad' | 'watch' | 'ok' | 'tip', text }], problems first
 *
 * d = { cpu: % of all cores since the last reading | null (the first one), cores, load: [1, 5, 15 min],
 *       free, total (MB), up (hours), apps: [{ id, name, ours, mb, cpu: % of all cores | null, usual }], ours: { n, mb }, all }
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const HZ = 100;                                   // the kernel counts process times in 1/100 s for every program
const LOW = 600, VERY_LOW = 300;                  // MB available
const BUSY = 60, OVER = 85;                       // % of all cores
const HOT = 15;                                   // % of all cores for one app
const SETTLED_S = 60, KEEP = 10, ENOUGH = 3;      // an app's usual size: the middle of its last 10 starts, from 3 on
const GREW = 2, GREW_MB = 40;                     // more than twice its usual size, and at least this much more
const NAMES = { p96_datalog: 'Datalog', p96_electric: 'Electric', p96_exhaust: 'Exhaust', p96_health: 'Health', p96_hud: 'HUD', p96_lights: 'Lights',
    p96_roadconditions: 'Road Conditions', p96_standby: 'Standby', p96_video: 'Video' };
const RENDERER = 'p96-renderd';

const sum = (a) => a.reduce((x, y) => x + y, 0);
const middle = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The available memory and all of it, in MB, from /proc/meminfo's text; null without them. */
function memOf(text) {
    const kb = (k) => { const m = new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(text); return m ? Number(m[1]) : null; };
    const free = kb('MemAvailable'), total = kb('MemTotal');
    return free === null || !total ? null : { free: free / 1024, total: total / 1024 };
}
/** /proc/stat's first line -> { busy, all } in ticks over every core; waiting for the disk counts as idle. */
function cpuOf(text) {
    const m = /^cpu\s+([\d ]+)/m.exec(text);
    if (!m) return null;
    const v = m[1].trim().split(/\s+/).map(Number).slice(0, 8), all = sum(v);      // guest time is already in user
    return v.length < 4 || !all ? null : { busy: all - v[3] - (v[4] || 0), all: all };
}
/** /proc/<pid>/stat -> { name, ticks, start, pages } (the name may hold spaces and brackets). */
function procOf(text) {
    const a = text.indexOf('('), b = text.lastIndexOf(')'), r = text.slice(b + 2).split(' ');
    if (a < 0 || b < a || r.length < 22) return null;
    return { name: text.slice(a + 1, b), ticks: Number(r[11]) + Number(r[12]), start: Number(r[19]), pages: Number(r[21]) };
}
/** Which Garage app a command line is: its id, our renderer, or null. */
function oursOf(cmd) {
    if (/p96-renderd/.test(cmd)) return RENDERER;
    const m = /\b(p96_[a-z]+)\b/.exec(cmd);
    return m ? m[1] : null;
}

class HeadUnit {
    constructor(saved, o) {
        o = o || {};
        this.fs = o.fs || require('fs'); this.os = o.os || require('os'); this.pid = o.pid || process.pid;
        this.sizes = {};                // app id -> [MB, one per start of it]
        const s = saved && saved.sizes;
        if (s && typeof s === 'object') Object.keys(s).forEach((k) => { if (Array.isArray(s[k])) this.sizes[k] = s[k].filter((x) => typeof x === 'number' && isFinite(x)).slice(-KEEP); });
        this.sized = (saved && saved.sized) || {};   // app id -> the start its last size was taken from
        this.seen = {};                 // "pid start" -> { id, ticks }
        this.last = null; this.now = null; this.page = null;
    }
    toJSON() { return { sizes: this.sizes, sized: this.sized }; }
    /** The page is left: the next reading starts again, so its processor share is not an average of hours. */
    rest() { this.last = null; }
    _text(p) { return this.fs.readFileSync(p, 'utf8'); }
    /** The kernel's page in KB, from this app's own size told both ways; 4 KB unless that says otherwise. */
    _pageKb() {
        if (this.page) return this.page;
        let kb = 4;
        try {
            const own = /^VmRSS:\s+(\d+)/m.exec(this._text('/proc/' + this.pid + '/status')), st = procOf(this._text('/proc/' + this.pid + '/stat'));
            if (own && st && st.pages > 0) { const r = Number(own[1]) / st.pages; kb = r > 40 ? 64 : r > 10 ? 16 : 4; }
        } catch (e) { kb = 4; }
        return (this.page = kb);
    }
    usual(id) { const s = this.sizes[id]; return s && s.length >= ENOUGH ? middle(s) : null; }
    read(now) {
        let mem = null, cpu = null, up = 0;
        try { mem = memOf(this._text('/proc/meminfo')); cpu = cpuOf(this._text('/proc/stat')); up = Number(this._text('/proc/uptime').split(' ')[0]); } catch (e) { mem = null; }
        if (!mem || !cpu) { this.now = null; return null; }
        const was = this.last, kb = this._pageKb(), seen = {}, all = cpu.all - (was ? was.all : 0);
        const share = (ticks) => (was && all > 0 ? Math.max(0, Math.min(100, 100 * ticks / all)) : null);
        let pids = [];
        try { pids = this.fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)); } catch (e) { pids = []; }
        const by = {};
        let others = 0;
        pids.forEach((pid) => {
            let p = null;
            try { p = procOf(this._text('/proc/' + pid + '/stat')); } catch (e) { return; }       // gone, or not ours to read
            if (!p || !(p.pages > 0)) return;                                                     // the kernel's own threads have no memory
            const key = pid + ' ' + p.start, old = this.seen[key];
            let id = old ? old.id : null;
            if (!old) { try { id = oursOf(this._text('/proc/' + pid + '/cmdline').split('\0').join(' ')); } catch (e) { id = null; } }
            seen[key] = { id: id, ticks: p.ticks };
            if (id === null) others++;
            // several processes of one program are one row (an app and its helpers)
            const k = id || p.name, row = by[k] || (by[k] = { id: id, name: id === RENDERER ? 'Our renderer' : id ? NAMES[id] || id : p.name, ours: id !== null, mb: 0, ticks: 0, start: p.start });
            row.start = Math.min(row.start, p.start);
            // a process that started since the last reading: all its time is new
            row.mb += p.pages * kb / 1024; row.ticks += old ? Math.max(0, p.ticks - old.ticks) : was ? p.ticks : 0;
        });
        this.seen = seen;
        const rows = Object.keys(by).map((k) => by[k]);
        const apps = rows.map((r) => ({ id: r.id, name: r.name, ours: r.ours, mb: r.mb, cpu: share(r.ticks), usual: r.id ? this.usual(r.id) : null })).sort((a, b) => b.mb - a.mb);
        // the usual size, learned after it was compared: one value for each start of an app, once it has run a minute
        rows.filter((r) => r.id && r.id !== RENDERER && up - r.start / HZ >= SETTLED_S).forEach((r) => {
            const mark = Math.round(now / 60000 - (up - r.start / HZ) / 60);      // the minute it started, the same after a restart of Health
            if (this.sized[r.id] != null && Math.abs(this.sized[r.id] - mark) <= 2) return;
            this.sized[r.id] = mark;
            this.sizes[r.id] = (this.sizes[r.id] || []).concat([Math.round(r.mb)]).slice(-KEEP);
        });
        const ours = apps.filter((a) => a.ours);
        this.last = { all: cpu.all, busy: cpu.busy };
        this.now = { at: now, cpu: was ? share(cpu.busy - was.busy) : null, cores: this.os.cpus().length || 1, load: this.os.loadavg().slice(0, 3),
            free: mem.free, total: mem.total, up: up / 3600, apps: apps, ours: { n: ours.filter((a) => a.id !== RENDERER).length, mb: sum(ours.map((a) => a.mb)) }, all: others > 0 };
        return this.now;
    }
}

/** The available memory in MB, or null: the one value the Overview needs. */
function free(fs) {
    try { const m = memOf((fs || require('fs')).readFileSync('/proc/meminfo', 'utf8')); return m ? m.free : null; } catch (e) { return null; }
}

const memState = (mb) => (mb == null ? 'dim' : mb < VERY_LOW ? 'bad' : mb < LOW ? 'warm' : 'ok');
const cpuState = (p) => (p == null ? 'dim' : p >= OVER ? 'bad' : p >= BUSY ? 'warm' : 'ok');
const cpuWord = (p) => (p == null ? 'Reading' : p >= OVER ? 'Overloaded' : p >= BUSY ? 'Busy' : 'Calm');
/** 512 -> ['512', 'MB'], 2963 -> ['2.9', 'GB'] */
const size = (mb) => (mb >= 1000 ? [(mb / 1024).toFixed(1), 'GB'] : [String(Math.round(mb)), 'MB']);

/** What the reading says, in words: the problems first, then what is normal. */
function says(d) {
    const out = [];
    if (!d) return out;
    const m = memState(d.free), mb = Math.round(d.free);
    if (m === 'bad') out.push({ state: 'bad', text: 'Little free memory: ' + mb + ' MB. The head unit may close apps on its own or slow down.' });
    if (d.cpu !== null && d.cpu >= OVER) out.push({ state: 'bad', text: 'The processor is overloaded: pages and touches answer late.' });
    d.apps.filter((a) => a.ours && a.usual && a.mb > a.usual * GREW && a.mb - a.usual >= GREW_MB)
        .forEach((a) => out.push({ state: 'watch', text: a.name + ' uses ' + Math.round(a.mb) + ' MB now, more than twice its usual ' + Math.round(a.usual) + ' MB.' }));
    if (m === 'warm') out.push({ state: 'watch', text: 'Free memory is getting low: ' + mb + ' MB.' });
    const hot = d.apps.filter((a) => a.cpu !== null && a.cpu >= HOT).sort((a, b) => b.cpu - a.cpu)[0];
    if (hot) out.push({ state: 'watch', text: hot.name + ' takes ' + Math.round(hot.cpu) + ' % of the processor now, the most of all.' });
    if (!out.length) out.push({ state: 'ok', text: 'Enough free memory and a calm processor.' });
    if (d.ours.n) out.push({ state: 'ok', text: 'Paget96 apps running: ' + d.ours.n + ', together ' + Math.round(d.ours.mb) + ' MB, ' + Math.round(100 * d.ours.mb / d.total) + ' % of the memory.' });
    if (!d.all) out.push({ state: 'tip', text: 'This head unit does not show the other apps to us, so only Paget96 apps are listed.' });
    out.push({ state: 'tip', text: 'Closing an app you do not need now frees its memory. Health only shows this, it closes nothing.' });
    return out;
}

HeadUnit.free = free;
module.exports = { HeadUnit, says, memOf, cpuOf, procOf, oursOf, memState, cpuState, cpuWord, size, NAMES, LOW, VERY_LOW, BUSY, OVER, HOT };
