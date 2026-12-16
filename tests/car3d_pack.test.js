// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The car in two packs (T633): garage_car.bin holds the car's own sets, garage_cabin.bin the slanted cabin, so neither
// file passes GitHub's 100 MB. lib/car3d.js reads both as one, every part from its own file, and the renderer installs both.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const C = require('../lib/car3d');

const PRE = path.join(__dirname, '..', 'renderer', 'prebuilt');
const comp = JSON.parse(fs.readFileSync(path.join(PRE, 'component.json'), 'utf8'));
const files = comp.files.map((f) => f.path);
assert.ok(files.includes('garage_car.bin') && files.includes('garage_cabin.bin'), 'the renderer installs both packs');
if (!fs.existsSync(path.join(PRE, 'garage_car.bin')) || !fs.existsSync(path.join(PRE, 'garage_cabin.bin'))) { console.log('car3d_pack: no car pack, skipped'); process.exit(0); }

function index(f) {
    const raw = fs.readFileSync(path.join(PRE, f)), n = raw.readUInt32LE(8);
    assert.strictEqual(raw.toString('latin1', 0, 8), 'G20CAR04', f);
    return { sets: JSON.parse(raw.toString('utf8', 12, 12 + n)).sets, size: raw.length };
}
const car = index('garage_car.bin'), cab = index('garage_cabin.bin');
['cab30', 'cab45', 'cab60', 'cab75'].forEach((n) => {
    assert.ok(cab.sets[n], n + ' in garage_cabin.bin');
    assert.ok(!car.sets[n], n + ' not in garage_car.bin as well');
});
['side', 'top', 'cabin', 'low'].forEach((n) => assert.ok(car.sets[n], n + ' in garage_car.bin'));
[car, cab].forEach((p) => assert.ok(p.size < 95e6, 'each pack under GitHub\'s 100 MB with room: ' + (p.size / 1e6).toFixed(1) + ' MB'));

// both read as one
Object.keys(car.sets).concat(Object.keys(cab.sets)).forEach((n) => assert.ok(C.hasSet(n), 'car3d has ' + n));
// a slanted cabin's light masks come from the second file: a frame picked there is a real picture
const box = { x: 0, y: 0, w: 900, h: 560 };
const p = C.cabinPoint(box, { yaw: 35, elev: 45 }, 0.5, 0.17, { fit: true, group: 'dash' });
assert.ok(p, 'the slanted cabin is placed');
const k = C.pickCabin(box, { yaw: 35, elev: 45 }, p.x, p.y, { fit: true });
assert.ok(k && k.group === 'dash', 'its dash light read from garage_cabin.bin');
assert.strictEqual(C.packTrouble(), null, 'no trouble reading either pack');
console.log('car3d_pack: ok');
