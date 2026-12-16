// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog: the car's own shift recommendation (T398, apps/p96_datalog/shiftarrow.js): up and down only while fresh
// and in a forward gear, declared in app.json as a read, watched in main.js, shown on the Cockpit's gear tile.
//   node tests/p96_datalog_shiftarrow.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { ShiftArrow, FRESH_MS } = require(path.join(APP, 'shiftarrow'));

{
    const a = new ShiftArrow();
    assert.strictEqual(a.state(0, 3), null, 'nothing sent: none');
    a.put(1000, { displayGearShiftIndicatorDrive: 2 });
    assert.strictEqual(a.state(1200, 3), 'up');
    assert.strictEqual(a.state(1000 + FRESH_MS + 1, 3), null, 'stale: none');
    a.put(2000, 1);
    assert.strictEqual(a.state(2100, 4), 'down');
    ['P', 'N', 'R', 0, -1, undefined].forEach((g) => assert.strictEqual(a.state(2100, g), null, 'no arrow in ' + g));
    a.put(3000, { displayGearShiftIndicatorDrive: 3 });
    assert.strictEqual(a.state(3100, 4), null, 'invalid: none');
    a.put(3200, { displayGearShiftIndicatorDrive: 0 });
    assert.strictEqual(a.state(3300, 4), null, 'off: none');
    a.put(3400, null);
    assert.strictEqual(a.state(3500, 4), null, 'an empty struct: none');
    console.log('ok   the shift arrow: up and down while fresh in a forward gear, none otherwise (T398)');
}
{
    const sig = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).signals['de.bmw.infotainment.vehicle.CDS'];
    assert.strictEqual(sig.statusGearIndicator, 'rs', 'declared as a read');
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/statusGearIndicator: \(v\) => m\.shiftArrow\.put/.test(src), 'watched in main.js');
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    Object.assign(m.live, { gear: 4, rpm: 6500, speed: 120, kPa: 100 });   // an air value, so the Cockpit tab is there
    m.tick(Date.now());
    m.shiftArrow.put(Date.now(), { displayGearShiftIndicatorDrive: 2 });
    assert.strictEqual(m.shift(), 'up');
    const S = P.sets(m), k = S.add();
    S.setTiles(k, ['gear', 'rpm']); S.select(k);
    m.ui.page = 'Cockpit';
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
    P.draw(r, m, 1);
    S.remove(k);
    assert(out.indexOf('shift up') >= 0, 'the gear tile says shift up: ' + out.join(' | '));
    console.log('ok   declared, watched and shown on the Cockpit gear tile (T398)');
}
process.exit(0);
