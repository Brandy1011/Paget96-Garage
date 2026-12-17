// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog: the engine speed digits are held 200 ms as the kit gauges hold theirs (T695, I226), so the number does not
// flicker at 60 fps; the bar under the tile reads the live value.
//   node tests/p96_datalog_rpmhold.test.js
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const P = require(path.join(APP, 'pages'));

const realNow = Date.now;
let now = 1000000;
Date.now = () => now;
try {
    {
        assert.strictEqual(P.heldRpm('t1', 2000), 2000, 'the first value shows as it is');
        now += 50;
        assert.strictEqual(P.heldRpm('t1', 2350), 2000, 'held inside 200 ms');
        now += 149;
        assert.strictEqual(P.heldRpm('t1', 2600), 2000, 'still held at 199 ms');
        now += 1;
        assert.strictEqual(P.heldRpm('t1', 2700), 2700, 'the newest value after 200 ms');
        assert.strictEqual(P.heldRpm('t1', null), null, 'no value: none, never an old one');
        assert.strictEqual(P.heldRpm('t1', 3100), 3100, 'after a gap the new value at once');
        console.log('ok   digits held 200 ms, then the newest');
    }
    {
        const m = { v: { rpm: 3000 }, h1: {}, has: () => true, setting: () => null };
        const a = P.tileSpec(m, 'rpm');
        assert.strictEqual(a.value, 3000);
        assert.strictEqual(a.smooth, false, 'the tile does not glide the held digits');
        now += 20;
        m.v.rpm = 3450;
        assert.strictEqual(P.tileSpec(m, 'rpm').value, 3000, 'the tile holds its digits');
        now += 200;
        assert.strictEqual(P.tileSpec(m, 'rpm').value, 3450, 'and takes the newest after 200 ms');
        console.log('ok   the Engine speed tile holds its digits');
    }
} finally {
    Date.now = realNow;
}
