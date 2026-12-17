// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/* Health's own timers go through lib/guard.js (T656): a timer body that throws never ends the app. */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_health', 'main.js'), 'utf8');

let n = 0;
function test(name, fn) { fn(); n++; }

test('Health loads the shared guard, built or from the repo', () => {
    assert.ok(/require\('\.\/garage_guard'\)/.test(SRC) && /require\('\.\.\/\.\.\/lib\/guard'\)/.test(SRC));
    assert.ok(/new Guard\(log, \{ tag: 'health' \}\)/.test(SRC));
});

test('every timer Health starts runs its body through safe(), except a plain wait in a promise', () => {
    const re = /set(Interval|Timeout)\(([^\n]*)/g;
    let m, seen = 0;
    while ((m = re.exec(SRC))) {
        const arg = m[2];
        if (/^\(?(res|r)\)? => \{?\s*$/.test(arg) || /^res, |^r, /.test(arg)) continue;    // await new Promise((r) => setTimeout(r, ms))
        seen++;
        assert.ok(/^safe\(/.test(arg), 'unguarded timer: set' + m[1] + '(' + arg.slice(0, 60));
    }
    assert.ok(seen >= 12, 'timers found: ' + seen);
});

test('a guarded body that throws is logged, not thrown', () => {
    const { Guard } = require('../lib/guard');
    const lines = [];
    const g = new Guard({ warn: (t) => lines.push(t) }, { tag: 'health', now: () => 0 });
    const f = g.wrap('save', () => { throw new Error('disk'); });
    assert.doesNotThrow(() => f());
    assert.strictEqual(lines.length, 1);
    assert.ok(/^health: save failed: disk/.test(lines[0]));
});

test('T688: the no-value timer whose changed() throws drops the reading and never throws, and main passes a guarded changed', () => {
    const M = require('../apps/p96_health/model');
    let fire = null;
    const live = { oil: 90 };
    const drop = M.noValueDrop(live, () => { throw new Error('draw'); }, { set: (f) => { fire = f; return 1; }, clear: () => {} });
    drop('oil', true, { none: true });
    assert.doesNotThrow(() => fire());
    assert.strictEqual(live.oil, null);
    assert.ok(/M\.noValueDrop\(live, safe\('no value', changed\)\)/.test(SRC));
});

test('T688: the download\'s answer and its time limit catch a throw into a failed read, never an uncaught one', async () => {
    const https = require('https');
    const was = https.get;
    const O = require('../apps/p96_health/online');
    try {
        https.get = (opts, cb) => {
            const req = { on() { return req; }, abort() { throw new Error('closed'); } };
            setImmediate(() => cb({ statusCode: 200, resume() {}, destroy() {}, on() { throw new Error('socket gone'); } }));
            return req;
        };
        await assert.rejects(O.get('/x.json', null, false, 50), /socket gone/);
        https.get = () => { const req = { on() { return req; }, abort() { throw new Error('closed'); } }; return req; };
        await assert.rejects(O.get('/x.json', null, false, 20), /no answer in time/);
    } finally { https.get = was; }
});

test('T702: the Diagnose page takes its numbers at most every 0.9 s, again after a clock set back', () => {
    const M = require('../apps/p96_health/model');
    let calls = 0;
    const v = M.every(M.DIAG_VIEW_MS, (now) => ({ n: ++calls, now }));
    assert.strictEqual(M.DIAG_VIEW_MS, 900);
    assert.strictEqual(v(1000).n, 1);
    assert.strictEqual(v(1016).n, 1);
    assert.strictEqual(v(1899).n, 1);
    assert.strictEqual(v(1900).n, 2);
    assert.strictEqual(v(500).n, 3);
    assert.ok(/const diagView = M\.every\(M\.DIAG_VIEW_MS, /.test(SRC));
});

test('F223: the rail whose own identifier answered in the last 35 s is not taken from OBD 01 23 on a miss', () => {
    const M = require('../apps/p96_health/model');
    assert.strictEqual(M.PIN_MS, 35000);
    assert.strictEqual(M.pinned(null, 1000), false);
    assert.strictEqual(M.pinned(1000, 1000), true);
    assert.strictEqual(M.pinned(1000, 35999), true);
    assert.strictEqual(M.pinned(1000, 36000), false);
    assert.strictEqual(M.pinned(5000, 1000), false);        // a clock set back: not pinned
    assert.ok(/if \(v != null && k === 'rail'\) railDidAt = Date\.now\(\);/.test(SRC));
    assert.ok(/k === 'rail' && el && M\.pinned\(railDidAt, Date\.now\(\)\)\) no = false;/.test(SRC));
});

console.log('p96_health_guard: ' + n + ' passed');
