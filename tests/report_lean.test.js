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
