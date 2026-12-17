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

test('ui: a setting change whose handler throws is kept in the handler and said (T685)', () => {
    const UI = require('../lib/ui'), warns = [], changes = [];
    let boom = false;
    const realT = global.setTimeout;
    global.setTimeout = () => 0;
    timersOf(() => UI.attach({
        settings: { get: (k) => { if (boom && k === 'theme') throw new Error('settings gone'); return undefined; }, set() {}, onChange: (f) => changes.push(f) },
        signals: { watch: () => Promise.resolve() }, log: { info() {}, warn: (s) => warns.push(s) }, spec: { id: 'x', signals: {} },
    }));
    global.setTimeout = realT;
    boom = true;
    assert(changes.length >= 1, 'a settings handler');
    changes.forEach((f) => assert.doesNotThrow(() => f('theme', 'dark')));
    assert(warns.some((s) => /^settings: theme: settings gone/.test(s)), 'said: ' + warns);
});

test('ui: the 3D car check timers never throw (T685)', () => {
    const UI = require('../lib/ui'), timeouts = [];
    const realT = global.setTimeout;
    global.setTimeout = (f, ms) => { timeouts.push({ fn: f, ms: ms }); return 0; };
    let warnBoom = false;
    timersOf(() => UI.attach({
        settings: { get: () => undefined, set() {}, onChange() {} },
        signals: { watch: () => Promise.resolve() }, spec: { id: 'x', signals: {} },
        log: { info() {}, warn: () => { if (warnBoom) throw new Error('log gone'); } },
    }));
    global.setTimeout = realT;
    const checks = timeouts.filter((x) => x.ms === 3000 || x.ms === 60000);
    assert.strictEqual(checks.length, 2, 'at 3 s and a minute: ' + timeouts.map((x) => x.ms));
    warnBoom = true;
    checks.forEach((x) => assert.doesNotThrow(() => x.fn()));
});

test('units: the shared units look that throws is kept in the timer (T685)', () => {
    const U = require('../lib/units');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p96tim-'));
    let boom = false, threw = 0;
    const st = { get: () => { if (boom) { threw++; throw new Error('settings gone'); } return 'metric'; }, set() {}, onChange() {} };
    const t = timersOf(() => U.sync(st, 'p96_x', tmp, { tmp: tmp }));
    assert.strictEqual(t.length, 1, 'one look timer');
    // another app's newer choice: the look reads the setting, which throws
    fs.writeFileSync(path.join(tmp, 'p96-units-p96_y.json'), JSON.stringify({ units: 'imperial', t: Date.now() + 1000 }));
    boom = true;
    assert.doesNotThrow(() => t[0].fn());
    assert(threw > 0, 'the look reached the setting');
    fs.rmSync(tmp, { recursive: true, force: true });
});

/*
 * Every setTimeout and setInterval in lib/ (lib/car3d.js is lane F's) is guarded: its body holds a try, or it is one of
 * those below that cannot throw. A new timer without either fails here, so it is looked at before it reaches a car,
 * where an unexpected exit wipes the app's data (F205, T685).
 */
const CANNOT_THROW = [
    ['reads.js', 'setTimeout(res, ms)'],                    // a promise's resolve
    ['sound.js', 'setTimeout(r, ms)'],                      // a promise's resolve
    ['report.js', 'setInterval(() => { const now = Date.now(), late'],   // numbers only
    ['ambient.js', 'setInterval(safe('],                   // safe() holds a try (tested above)
    ['uplink.js', 'setTimeout(() => end(null), wait)'],     // end() holds its own try and resolves once
    ['uplink.js', 'setTimeout(() => { const e = new Error(\'no answer'],          // the lookup's end, called once
    ['ui.js', 'setTimeout(carCheck, '],                     // carCheck holds a try (tested above)
];
test('every timer in lib/ is guarded or cannot throw (T685)', () => {
    const dir = path.join(__dirname, '..', 'lib'), bad = [];
    fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'car3d.js').forEach((f) => {
        const src = fs.readFileSync(path.join(dir, f), 'utf8'), re = /\bset(?:Timeout|Interval)\(/g;
        let m;
        while ((m = re.exec(src))) {
            const lineStart = src.lastIndexOf('\n', m.index) + 1, line = src.slice(lineStart, src.indexOf('\n', m.index));
            if (/^\s*(\*|\/\/)/.test(line)) continue;                    // a comment
            // the call's own text, to its closing bracket
            let depth = 0, i = m.index + m[0].length - 1;
            for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) break; }
            const call = src.slice(m.index, i + 1).replace(/\s+/g, ' ');
            if (/\btry\s*\{/.test(call)) continue;
            if (CANNOT_THROW.some(([file, head]) => file === f && call.startsWith(head))) continue;
            bad.push(f + ':' + (src.slice(0, m.index).split('\n').length) + ' ' + call.slice(0, 60));
        }
    });
    assert.deepStrictEqual(bad, [], 'timers without a guard:\n' + bad.join('\n'));
});
