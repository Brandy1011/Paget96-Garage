// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Every app takes null, nothing, wrong types and far out of range values in every field it watches, and a cut or
 * empty diagnostic answer, and its page still draws after them (T425, I372: tools/odd_values.js does the run).
 *
 * A problem listed below names the part that throws and the lane that owns it. A new problem fails the test. A
 * listed one that no longer shows up is said, so its line can go. An app run stopped from outside with no result is
 * run once more by the tool (F448).
 *
 *   node tests/odd_values.test.js        (about two minutes: every app is started)
 */
const path = require('path');
const { spawnSync } = require('child_process');

// Every problem listed when the test came (kit/runtime/car.js, Datalog's and the HUD's TPMS, Health's service list) is
// fixed by its lane; a new one goes here as { lane, re } only while its lane fixes it.
const KNOWN = [];

const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'odd_values.js')], { encoding: 'utf8', timeout: 1500000 });
const lines = String(r.stdout || '').split('\n').filter(Boolean);
const fails = lines.filter((l) => /^FAIL /.test(l)).map((l) => l.slice(5));
const oks = lines.filter((l) => /^ok /.test(l));
const seen = KNOWN.map(() => 0), fresh = [];
fails.forEach((f) => {
    const k = KNOWN.findIndex((q) => q.re.test(f));
    if (k < 0) fresh.push(f); else seen[k]++;
});
KNOWN.forEach((q, i) => { if (!seen[i]) console.log('note a known problem for lane ' + q.lane + ' no longer shows up: its line can go (' + q.re.source.slice(0, 60) + ')'); });
console.log('ok   odd values: ' + oks.length + ' apps clean, ' + (fails.length - fresh.length) + ' known problems in ' + KNOWN.filter((q, i) => seen[i]).length + ' places');
fresh.forEach((f) => console.log('FAIL ' + f));
if (!lines.length || r.error) { console.log('FAIL the run gave nothing: ' + (r.error || String(r.stderr).slice(-400))); process.exit(1); }
if (fresh.length) process.exit(1);
