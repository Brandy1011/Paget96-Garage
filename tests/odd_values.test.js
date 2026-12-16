// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Every app takes null, nothing, wrong types and far out of range values in every field it watches, and a cut or
 * empty diagnostic answer, and its page still draws after them (T425, I372: tools/odd_values.js does the run).
 *
 * The problems below were there when the test came; each names the part that throws and the lane that owns it. A
 * new problem fails the test. A listed one that no longer shows up is said, so its line can go.
 *
 *   node tests/odd_values.test.js        (about two minutes: every app is started)
 */
const path = require('path');
const { spawnSync } = require('child_process');

const KNOWN = [
    // a colour that is not there at all: lib/ambient.js reads .slice of it (lane A)
    { lane: 'A', re: /statusAmbientLightInteriorColour sent (nothing|null): .* at lib\/ambient\.js:/ },
    // the kit's own car fields with no struct at all: kit/runtime/car.js reads a field of it (lane H)
    { lane: 'H', re: /sent (nothing|null): .* at kit\/runtime\/car\.js:/ },
    // tyre pressures and temperatures with no struct at all (lane B for Datalog, lane E for the HUD)
    { lane: 'B', re: /^p96_datalog: vehicle\.TPMS\.\w+ sent (nothing|null): .* at apps\/p96_datalog\/main\.js:/ },
    { lane: 'E', re: /^p96_hud: vehicle\.TPMS\.\w+ sent (nothing|null): .* at apps\/p96_hud\/main\.js:/ },
    // the service list as a struct that is not a list (lane D)
    { lane: 'D', re: /^p96_health: KombiInterface_2\.cbsDataServiceList sent .*: TypeError: arr\.map is not a function at apps\/p96_health\/main\.js:/ },
];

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
