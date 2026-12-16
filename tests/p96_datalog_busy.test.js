// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog's read links (F224, T259): a busy link is asked again after 50, 100, 150, 200 ms, counted and not logged one by one.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { ReadOnlyDiag } = require(path.join(ROOT, 'kit', 'runtime', 'readonly-diag'));

['main.js', 'mhd.js', 'xdlink.js'].forEach((f) => {
    const src = fs.readFileSync(path.join(APP, f), 'utf8');
    const made = src.match(/new ReadOnlyDiag\([^)]*\)/g) || [];
    assert(made.length > 0, f + ': makes a read link');
    made.forEach((s) => assert(/\{ busyMs: 50(, lanes: 2)? \}\)$/.test(s), f + ': ' + s + ' without the 50 ms busy pause'));
    console.log('ok   ' + f + ': every read link pauses 50 ms on a busy link');
});
// the engine unit's link runs the kit's two lane trial (T451); the xDrive and MHD links stay one at a time
assert(/new ReadOnlyDiag\(ctx\.signals, log, \{ busyMs: 50, lanes: 2 \}\)/.test(fs.readFileSync(path.join(APP, 'main.js'), 'utf8')), 'main.js: two lanes');
['mhd.js', 'xdlink.js'].forEach((f) => assert(!/lanes/.test(fs.readFileSync(path.join(APP, f), 'utf8')), f + ': one at a time'));
{
    const { lines, twoText } = require(path.join(APP, 'selftest'));
    assert.strictEqual(twoText({ lanes: 2, state: 'trial', replies: 3 }), 'trying (3 overlapped)');
    assert.strictEqual(twoText({ lanes: 2, state: 'proven', replies: 40 }), 'works (40 overlapped)');
    assert.strictEqual(twoText({ lanes: 2, state: 'off', replies: 5, why: 'the link said busy with two requests out' }),
        'off until restart: the link said busy with two requests out (5 overlapped before)');
    const two = (link) => lines({ now: 5000, link: link }).filter((s) => /^Two requests at once/.test(s));
    assert.deepStrictEqual(two({ trial: { lanes: 2, state: 'trial', replies: 0 } }), ['Two requests at once: trying (0 overlapped)']);
    assert.deepStrictEqual(two({ trial: { lanes: 1, state: 'off', replies: 0 } }), [], 'one lane: nothing said');
    assert.deepStrictEqual(two(null), []);
    console.log('ok   the two lane trial is in the report\'s self-test');
}

// the kit takes the option: the link underneath pauses busyMs a step and counts instead of logging
assert.strictEqual(typeof ReadOnlyDiag, 'function');
const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'readonly-diag.js'), 'utf8');
assert(/diag\.busyMs = \(opts && opts\.busyMs\) \|\| 100;/.test(src) && /diag\.busyLog = false;/.test(src), 'the kit reads busyMs from its options and only counts busy answers');
console.log('ok   the kit takes busyMs from the options and counts busy answers');
