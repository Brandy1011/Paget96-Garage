// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The head unit's clock set back while a colour of ours is on: the colour is still renewed before its 60 s hold is over.
// Before, nothing was written again until the clock caught up, and the same colour asked again was skipped until Stop all.
//   node tests/p96_lights_clock.test.js
const assert = require('assert');
const { Lights, forwardClock, RENEW_MS } = require('../apps/p96_lights/lights');

const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const colour = (rgb) => ({ kind: 'solid', upper: { rgb: rgb, bright: 80 }, lower: { rgb: rgb, bright: 80 } });
(async () => {
    let wall = 1e9, steady = 0, writes = 0;
    const both = (ms) => { wall += ms; steady += ms; };
    const clock = forwardClock(() => wall, () => steady), t0 = clock();
    both(1000); assert.strictEqual(clock() - t0, 1000);
    wall -= 3600000; steady += 500; assert.strictEqual(clock() - t0, 1500, 'a step back: the steady clock counts');
    both(2000); assert.strictEqual(clock() - t0, 3500, 'and time goes on from there');
    wall += 60000; assert.strictEqual(clock() - t0, 63500, 'a step forward counts (the head unit slept)');
    console.log('ok   the clock never goes back');

    // the Lights writer's own default clock, over a wall clock the test moves
    const real = Date.now;
    let off = 0;
    Date.now = () => real() + off;
    const diag = { physical: (a, sid, d) => { if (sid === 0x2e) writes++; return Promise.resolve([sid + 0x40].concat(d.slice(0, 2))); } };
    const known = [{ bus: 0, nad: 5, name: 'Driver front door line', part: 'upper', x: 0.1, y: 0.3 }];
    const l = new Lights({ diag: diag, log: { info() {}, warn() {} }, known: known, checkMs: 20 });
    l.show(colour([255, 0, 0]));
    await rest(300);
    assert.ok(writes > 0 && l.lit(), 'the colour is on');
    off -= 3600000; l.redraw(); await rest(50);
    const n = writes;
    off += RENEW_MS + 1000; l.redraw(); await rest(100);
    assert.ok(writes > n, 'renewed after the clock was set back');
    assert.ok(l.lit());
    l.stop();
    Date.now = real;
    console.log('ok   a colour is renewed after the head unit clock is set back');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
