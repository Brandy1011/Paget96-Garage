// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Send a report keeps the app's own lines before the display and whole page lines when the code cannot hold all of it
// (GitHub issue #5, 2026-12-13: the Lights search lines were all left out while the display line took the room).
// lib/report.js build().
//   node tests/report_lean.test.js
const assert = require('assert');
const R = require('../lib/report');

const f = {
    name: 'Lights', version: '0.6.152', idrive: 'iDrive 8', firmware: 'BMW MGU 23w50.3-1-4 mgu-high', engine: null,
    display: 'p96-renderd layer 0x0@0,0, scale 1.4 ox 638, back column HMI, renderer refused: ramp 313: an app has at most 64 ramps, 2 fps 1.1 ms readback, app 207 MB, available 2326 of 7533 MB, load 5.9 on 4 cores, top: node 35% vsomeipd 10% Hmi8 8% natp 8%',
    page: 'made no, strikes -, in no, marker no, store widgets no, boot: never ran',
    changed: [['followAmbient', 'false'], ['chargeLight', 'on'], ['stalkFlash', '2']], vin: null,
    details: Array.from({ length: 10 }, (x, i) => 'search line ' + i + ': write test at 40 bus 1 (the light reads failed): 6e d0 77 and more words'),
    log: { error: 328, warn: 182, lines: Array.from({ length: 30 }, (x, i) => '2026-12-13T10:00:0' + (i % 10) + 'Z WARN lights: something happened number ' + i) },
};
const b = R.build(f);
const kept = b.lines.filter((x) => /search line/.test(x)).length;
assert.ok(kept >= 1, 'the app\'s own lines are kept, got ' + kept);
if (b.lean) assert.ok(!b.lines.some((x) => /^Display: /.test(x)), 'lean: no display line');
console.log('ok   Send a report keeps the app\'s own lines before the display line (' + kept + ' of 10 kept' + (b.lean ? ', lean' : '') + ')');

// three Lights 0.6.170 reports from an XM on iDrive 8 (2026-12-16) came with all 14 of the app's own lines left out, what
// the car sends for the drive mode among them: the first lines (the drive mode) are in the code, whatever else is long
const x = {
    name: 'Lights', version: '0.6.170', idrive: 'iDrive 8', firmware: 'BMW MGU 23w50.3-1-4 mgu-high', engine: null, display: f.display, page: f.page,
    perf: '7 min, fps 2 to 60 (avg 9), frame worst 24 ms, loop late up to 1362 ms (13 times over 200), memory 103 to 150 MB, heap 34 MB', reads: '10 812 ok 37 refused 4 silent avg 42 max 380 ms (F1A0)',
    changed: [], vin: null,
    details: ['FES: ModeDrivingExperience:COMFORT, n:3', 'M Drive: EngineMode:SPORT, SteeringMode:SPORT, SuspensionMode:SPORT_PLUS, BrakeMode:COMFORT', 'Last change: M Drive at 16:14:02, before: EngineMode:KOMFORT, SteeringMode:KOMFORT',
        'Lights: ours, 31, body module at 10 0F28B0', 'Drive mode: COMFORT, BMW colours off, the car on colour 4'].concat(f.details.slice(0, 9)),
    log: f.log,
};
const c = R.build(x), text = decodeURIComponent(c.url.split('&report=')[1].replace(/\+/g, ' '));
assert.ok(c.qr.version <= R.MAX_OWN_VERSION, 'version ' + c.qr.version);
x.details.slice(0, 5).forEach((d) => assert.ok(text.indexOf(d.slice(0, 80)) >= 0, 'lost: ' + d));
assert.strictEqual(text, c.lines.join('\n'));
console.log('ok   Send a report: the first five of the app\'s own lines are in the code (version ' + c.qr.version + ', ' + c.detailN + ' of ' + x.details.length + ')');
