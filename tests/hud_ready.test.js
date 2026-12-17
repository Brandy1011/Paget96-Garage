// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// T387 (I338, I340): READY on the HUD for a few seconds once the warm-up limit lifts in a drive, and the position asked
// by events only, never with a getter read.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const Cold = require(path.join(APP, 'cold'));

{
    const r = new Cold.ReadyFlash();
    assert.strictEqual(r.step(false, 0), false, 'warm from the start: no READY');
    assert.strictEqual(r.step(true, 1000), false, 'cold: no READY');
    assert.strictEqual(r.step(true, 60000), false);
    assert.strictEqual(r.step(false, 61000), true, 'the limit lifted: READY');
    assert.strictEqual(r.step(false, 61000), true, 'asked twice in a frame: the same answer');
    assert.strictEqual(r.step(false, 61000 + Cold.READY_MS - 1), true);
    assert.strictEqual(r.step(false, 61000 + Cold.READY_MS), false, 'gone after its seconds');
    assert.strictEqual(r.step(false, 200000), false, 'once a drive, not again while warm');
    r.step(true, 300000);
    assert.strictEqual(r.step(true, 300100), false);
    r.reset();
    assert.strictEqual(r.step(false, 300200), false, 'a new drive starts warm: nothing');
    console.log('ok   hud ready: READY once the warm-up limit lifts');
}
{
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), draw = fs.readFileSync(path.join(APP, 'hud-draw.js'), 'utf8');
    assert.ok(src.indexOf('ready: readyFlash.step(!!g.cold, t)') >= 0 && src.indexOf('readyFlash.reset()') >= 0);
    assert.ok(/else if \(f\.ready\) T\(cv, 'READY'/.test(draw), 'drawn in the cold word\'s place');
    console.log('ok   hud ready: in the frame, drawn where the cold word was');
}
{
    const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(app.signals['de.bmw.infotainment.navigation.positioning.Positioning'].currentLocation, 's', 'the position by events only');
    console.log('ok   hud ready: the position asked by events only (I340)');
}
