// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog: drawn values glide to each reading (T459, T352, apps/p96_datalog/glide.js): a straight line over 1.15 times
// the gap between readings (50 to 400 ms), never past the reading, drawing only.
//   node tests/p96_datalog_glide.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const { Glide, MIN_MS, MAX_MS, FRESH_MS } = require(path.join(APP, 'glide'));

{
    const g = new Glide(['rpm']);
    assert.strictEqual(g.step('rpm', 1000, 0), 1000, 'the first reading shows as it is');
    assert.strictEqual(g.step('rpm', 1000, 30), 1000);
    // a new reading 100 ms after the last: 115 ms to get there, in a straight line
    assert.strictEqual(g.step('rpm', 2150, 100), 1000, 'starts where it was');
    assert(Math.abs(g.step('rpm', 2150, 157.5) - 1575) < 1e-9, 'half way at half the time');
    assert.strictEqual(g.step('rpm', 2150, 215), 2150, 'there after 1.15 x the gap');
    assert.strictEqual(g.step('rpm', 2150, 400), 2150, 'never past the reading');
    console.log('ok   a straight line to each reading over 1.15 x the gap');
}
{
    const g = new Glide(['rpm']);
    g.step('rpm', 0, 0);
    g.step('rpm', 100, 20);                 // 20 ms gap: at least MIN_MS
    assert(g.step('rpm', 100, 20 + MIN_MS - 1) < 100 && g.step('rpm', 100, 20 + MIN_MS) === 100, 'at least ' + MIN_MS + ' ms');
    g.step('rpm', 200, 20 + 380);           // 380 ms gap: capped
    assert(g.step('rpm', 200, 400 + MAX_MS - 1) < 200 && g.step('rpm', 200, 400 + MAX_MS) === 200, 'at most ' + MAX_MS + ' ms');
    g.step('rpm', 300, 400 + 2000);         // quiet for 2 s: FRESH_MS
    assert(g.step('rpm', 300, 2400 + FRESH_MS - 1) < 300 && g.step('rpm', 300, 2400 + FRESH_MS) === 300, 'after a quiet spell ' + FRESH_MS + ' ms');
    console.log('ok   50 to 400 ms, a value quiet for long glides over ' + FRESH_MS + ' ms');
}
{
    const g = new Glide(['rpm']);
    g.step('rpm', 1000, 0);
    g.step('rpm', 2000, 100);               // gliding from 1000
    const mid = g.step('rpm', 2000, 150);
    g.step('rpm', 0, 150);                  // a new reading mid way: from where it is drawn now
    assert(Math.abs(g.step('rpm', 0, 150) - mid) < 1e-9, 'a new reading starts from the drawn value, no jump');
    assert.strictEqual(g.step('rpm', null, 160), null, 'gone: shown as gone at once');
    assert.strictEqual(g.step('rpm', 3000, 170), 3000, 'back: as it is');
    assert.strictEqual(g.step('rpm', 3000, 100), 3000, 'the clock set back: no glide');
    console.log('ok   a reading mid glide starts where the needle is, a gone value shows at once');
}
{
    const g = new Glide();
    const v = { rpm: 800, boost: 0.1, gear: 3, tyres: {} };
    assert.strictEqual(g.view(v, 0), v, 'nothing glides: the same object');
    const v2 = Object.assign({}, v, { rpm: 1800 });
    const d = g.view(v2, 100);
    assert.notStrictEqual(d, v2, 'a copy while it glides');
    assert.strictEqual(v2.rpm, 1800, 'the live values are never changed');
    assert.strictEqual(d.rpm, 800);
    assert.strictEqual(d.gear, 3);
    assert.strictEqual(d.tyres, v.tyres);
    assert.strictEqual(g.view(v2, 100 + MAX_MS), v2, 'arrived: the same object again');
    console.log('ok   view(): a copy with the glided values, the live object untouched');
}
{
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/glide\.view\(raw/.test(src), 'main.js draws through the glide');
    assert(/finally \{ if \(raw\) m\.v = raw; \}/.test(src), 'and puts the real values back after the frame');
    console.log('ok   main.js draws the glided values and keeps the real ones');
}
process.exit(0);
