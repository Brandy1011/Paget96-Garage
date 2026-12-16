// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The library's own timers run inside a guard: the kit ends the app on an uncaught exception, so a throw in a timer
// must stay in the timer (F247 trap 9, T342).
//   node tests/lib_timers.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

/** Runs fn with setInterval caught: returns [{ fn, ms }] of the timers it set. */
function timersOf(fn) {
    const got = [], real = global.setInterval;
    global.setInterval = (f, ms) => { got.push({ fn: f, ms: ms }); return { unref() {} }; };
    try { fn(); } finally { global.setInterval = real; }
    return got;
}

test('ambient: a tick that throws is kept in the timer and said once', () => {
    const A = require('../lib/ambient');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p96tim-')), warns = [];
    let boom = false;
    const t = timersOf(() => A.follow({ spec: { id: 'p96_x' }, log: { info() {}, warn: (s) => warns.push(s) } },
        { tmp: tmp, changed: () => { if (boom) throw new Error('no page'); } }));
    assert.strictEqual(t.length, 2, 'the tick and the look at what Lights shows');
    // a note from Lights with a colour: the next tick tells the app, which throws
    fs.writeFileSync(path.join(tmp, 'p96-ambient-p96_lights.json'), JSON.stringify({ ours: { rgb: [255, 0, 0], t: Date.now() } }));
    boom = true;
    t.forEach((x) => assert.doesNotThrow(() => x.fn()));
    t.forEach((x) => assert.doesNotThrow(() => x.fn()));
    assert.deepStrictEqual(warns, ['ambient: no page'], 'said once: ' + warns);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('ui: the theme\'s minute timer that throws is kept in the timer', () => {
    const UI = require('../lib/ui'), warns = [];
    let boom = false;
    const realT = global.setTimeout;
    global.setTimeout = () => 0;
    const t = timersOf(() => UI.attach({
        settings: { get: (k) => { if (boom && k === 'theme') throw new Error('settings gone'); return undefined; }, set() {}, onChange() {} },
        signals: { watch: () => Promise.resolve() }, log: { info() {}, warn: (s) => warns.push(s) }, spec: { id: 'x', signals: {} },
    }));
    global.setTimeout = realT;
    const minute = t.filter((x) => x.ms === 60000);
    assert.strictEqual(minute.length, 1, 'the theme timer: ' + t.map((x) => x.ms));
    boom = true;
    assert.doesNotThrow(() => minute[0].fn());
    assert(warns.some((s) => /^theme: settings gone/.test(s)), 'said: ' + warns);
});
