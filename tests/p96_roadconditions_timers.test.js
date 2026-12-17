// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Road Conditions' main.js against two faults:
 *   - a timer or callback of its own that throws ends the app (F205, T693): the sample timer and the bus listener go
 *     through safe(name, fn), lib/guard.js, which logs it
 *   - the cluster clock is re-read while the app is hidden (T707): its watch pauses while hidden
 * Plain node, Node 8 compatible:
 *
 *   node tests/p96_roadconditions_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('../lib/guard');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_roadconditions', 'main.js'), 'utf8');

test('lib/guard.js is required the way the built app ships it', () => {
    assert.ok(/require\('\.\/garage_guard'\)[\s\S]{0,80}require\('\.\.\/\.\.\/lib\/guard'\)/.test(SRC), 'guard not required');
});

test('every timer and the bus listener go through safe(); no bare timer or process handler (T693)', () => {
    SRC.split('\n').filter((l) => /setInterval\(|setTimeout\(/.test(l)).forEach((l) => assert.ok(/set(Interval|Timeout)\(safe\('/.test(l), l.trim()));
    assert.ok(/bus\.onChange\(safe\('bus', /.test(SRC), 'bus listener not guarded');
    assert.ok(!/process\.on\(/.test(SRC) || /process\.on\('\w+', safe\(/.test(SRC), 'a bare process handler');
});

test('a throw in the guarded bus listener is logged and goes no further', () => {
    const m = /(const guard = new G\.Guard\(log, \{ tag: 'roadconditions' \}\);\s*const safe = [^\n]*;)/.exec(SRC);
    assert.ok(m, 'safe() on lib/guard.js not found');
    const said = [];
    // eslint-disable-next-line no-new-func
    const o = new Function('G', 'log', m[1] + '\nreturn { safe: safe, g: guard };')(G, { warn: (t) => said.push(t) });
    const h = o.safe('bus', () => { throw new Error('odd value'); });
    assert.strictEqual(h('steer', 1), undefined);
    assert.strictEqual(o.g.count('bus'), 1);
    assert.ok(/^roadconditions: bus failed: odd value/.test(said[0]), said.join('|'));
});

test('the cluster clock\'s watch pauses its re-reads while hidden (T707)', () => {
    assert.ok(/short === 'KombiIF' \? \{ pollMs: 15000, hiddenPoll: false \} : undefined/.test(SRC), 'watch options moved');
    const sig = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'signals.js'), 'utf8');
    assert.ok(/opts\.hiddenPoll === false/.test(sig), 'the kit no longer reads hiddenPoll');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
