// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The cabin's lights under a finger (lib/car3d.js pickCabin, cabinPoint): a plan point (lin.js PLACES) put on the
// picture lands on its own group's light, and a tap there gives that group and the same plan point back.
const assert = require('assert');
const C = require('../lib/car3d');

if (!C.hasSet('cabin') || !C.hasSet('cab45')) { console.log('car3d_pick: no car pack, skipped'); process.exit(0); }
const box = { x: 100, y: 80, w: 900, h: 560 };
const cases = [
    // the slanted cabin, Lights' rest (from above at the rear left)
    [{ yaw: 35, elev: 45 }, {}, [['dash', 0.5, 0.17], ['console', 0.44, 0.32], ['seatBacks', 0.3, 0.57], ['frontDoors', 0.94, 0.35], ['bPillars', 0.05, 0.5]]],
    // from the front right, lower down: the left door's trim faces us now
    [{ yaw: 200, elev: 30 }, {}, [['dash', 0.5, 0.17], ['frontDoors', 0.06, 0.35], ['rearDoors', 0.06, 0.64]]],
    // from straight above, as it is and turned by a finger
    [{ yaw: 0, pitch: 0 }, { spin: 0 }, [['dash', 0.2, 0.16], ['console', 0.44, 0.32], ['frontDoors', 0.06, 0.35], ['frontDoors', 0.94, 0.35], ['rearDoors', 0.06, 0.64]]],
    [{ yaw: 0, pitch: 0 }, { spin: 40 }, [['dash', 0.5, 0.17], ['seatBacks', 0.3, 0.57], ['frontDoors', 0.94, 0.35], ['rearDoors', 0.06, 0.64]]],
];
for (const [view, o0, pts] of cases) {
    const o = Object.assign({ fit: true }, o0);
    for (const [g, u, v] of pts) {
        const where = JSON.stringify(view) + JSON.stringify(o0) + ' ' + g + ' ' + u + ',' + v;
        const p = C.cabinPoint(box, view, u, v, Object.assign({ group: g }, o));
        assert.ok(p && p.x > box.x && p.x < box.x + box.w && p.y > box.y && p.y < box.y + box.h, where + ': on the picture');
        const k = C.pickCabin(box, view, p.x, p.y, o);
        assert.ok(k, where + ': a light there');
        assert.strictEqual(k.group, g, where + ': its own group');
        assert.ok(Math.abs(k.u - u) < 0.02 && Math.abs(k.v - v) < 0.02, where + ': the same plan point back, got ' + k.u.toFixed(3) + ',' + k.v.toFixed(3));
    }
}
// the plan puts the cabin where the car is: the dash ahead of the boot along the car's nose
{
    const view = { yaw: 0, pitch: 0 }, o = { fit: true, spin: 0 };
    const d = C.cabinPoint(box, view, 0.5, 0.17, Object.assign({ group: 'dash' }, o)), b = C.cabinPoint(box, view, 0.5, 0.9, o);
    assert.ok(d.x < b.x, 'nose left from above: the dash left of the boot');
    const l = C.cabinPoint(box, view, 0.06, 0.35, o), r = C.cabinPoint(box, view, 0.94, 0.35, o);
    assert.ok(l.y > r.y, 'nose left from above: the car\'s left side at the bottom');
}
// nothing to pick off the car
assert.strictEqual(C.pickCabin(box, { yaw: 35, elev: 45 }, box.x + 2, box.y + 2, { fit: true }), null, 'a corner of the box: no light');
assert.strictEqual(C.pickCabin(box, { yaw: 35, elev: 45 }, -500, -500, { fit: true }), null, 'off the picture: no light');
console.log('car3d_pick: ok');
