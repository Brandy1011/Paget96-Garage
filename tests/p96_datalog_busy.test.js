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
    made.forEach((s) => assert(/\{ busyMs: 50 \}\)$/.test(s), f + ': ' + s + ' without the 50 ms busy pause'));
    console.log('ok   ' + f + ': every read link pauses 50 ms on a busy link');
});

// the kit takes the option: the link underneath pauses busyMs a step and counts instead of logging
assert.strictEqual(typeof ReadOnlyDiag, 'function');
const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'readonly-diag.js'), 'utf8');
assert(/diag\.busyMs = \(opts && opts\.busyMs\) \|\| 100;/.test(src) && /diag\.busyLog = false;/.test(src), 'the kit reads busyMs from its options and only counts busy answers');
console.log('ok   the kit takes busyMs from the options and counts busy answers');
