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

console.log('p96_health_guard: ' + n + ' passed');
