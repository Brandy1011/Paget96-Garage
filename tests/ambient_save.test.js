// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The learned ambient colours reach the disk at most every 20 s, and one still waiting is written when the app ends;
// the colour is not asked again while the app is hidden, except by Lights (T708, I364).
//   node tests/ambient_save.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../lib/ambient');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p96ambs-'));
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* left in the system temp */ } });

/** One app's follow() with its own folders, a clock of the test's and the timers it set. */
function app(id, o) {
    const tmp = path.join(root, id + '-tmp'), dir = path.join(root, id + '-apps', id, 'data');
    fs.mkdirSync(tmp, { recursive: true }); fs.mkdirSync(dir, { recursive: true });
    const clock = { t: 1.8e12 }, timers = [], watches = [];
    const realI = global.setInterval, realT = global.setTimeout;
    global.setInterval = () => ({ unref() {} });
    global.setTimeout = (f, ms) => { const x = { fn: f, ms: ms, unref() {} }; timers.push(x); return x; };
    let f;
    try {
        f = A.follow({ spec: { id: id }, dataDir: dir, log: { info() {}, warn() {} },
            signals: { watch: (i, n, h, l, opt) => { watches.push(opt); return Promise.resolve(); } } },
        Object.assign({ tmp: tmp, now: () => clock.t, changed() {}, noExit: true }, o || {}));
    } finally { global.setInterval = realI; }
    const writes = () => { try { return fs.statSync(path.join(dir, 'ambient.json')).mtimeMs; } catch (e) { return null; } };
    const learned = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'ambient.json'), 'utf8')).learned; } catch (e) { return null; } };
    return { f, clock, timers, watches, learned, writes, done: () => { global.setTimeout = realT; } };
}
const lamp = (rgb) => [{ loc: 0x15, rgb: rgb }];

test('a colour learned twice within 20 s is written once at once and once when the 20 s are up', () => {
    const a = app('p96_lights');
    try {
        a.f.read(lamp([200, 0, 0]), 0);
        const first = a.learned();
        assert(first && Object.values(first).some((x) => x.rgb[0] === 200), 'the first written at once: ' + JSON.stringify(first));
        a.clock.t += 5000;
        a.f.read(lamp([0, 0, 200]), 0);
        assert.strictEqual(Object.values(a.learned())[0].rgb[2], 0, 'the second waits');
        const wait = a.timers.filter((x) => x.ms === 15000);
        assert.strictEqual(wait.length, 1, 'one wait for the rest of the 20 s: ' + a.timers.map((x) => x.ms));
        a.clock.t += 2000;
        a.f.read(lamp([0, 200, 0]), 0);
        assert.strictEqual(a.timers.filter((x) => x.ms > 0 && x.ms <= 20000).length, 1, 'no second wait');
        a.clock.t += 13000;
        wait[0].fn();
        assert.strictEqual(Object.values(a.learned())[0].rgb[1], 200, 'the newest written when the 20 s are up');
        // 20 s after that write, the next one goes at once
        a.clock.t += 20000;
        a.f.read(lamp([90, 90, 0]), 0);
        assert.strictEqual(Object.values(a.learned())[0].rgb[0], 90, 'at once again');
    } finally { a.done(); }
});

test('a colour still waiting when the app ends is written then', () => {
    const listeners = process.listeners('exit').length;
    const a = app('p96_lights2', { noExit: false });
    try {
        a.f.read(lamp([200, 0, 0]), 0);
        a.clock.t += 1000;
        a.f.read(lamp([0, 0, 200]), 0);
        const added = process.listeners('exit').slice(listeners);
        assert.strictEqual(added.length, 1, 'one exit hook');
        added[0]();
        assert.strictEqual(Object.values(a.learned())[0].rgb[2], 200, 'written at the end');
        process.removeListener('exit', added[0]);
    } finally { a.done(); }
});

test('the colour is not asked again while the app is hidden, except by Lights', () => {
    const a = app('p96_health'), l = app('p96_lights');
    a.done(); l.done();
    assert(a.watches.length >= 1 && a.watches.every((o) => o.hiddenPoll === false && o.pollMs > 0), JSON.stringify(a.watches));
    assert(l.watches.length >= 1 && l.watches.every((o) => o.hiddenPoll !== false && o.pollMs > 0), JSON.stringify(l.watches));
});
