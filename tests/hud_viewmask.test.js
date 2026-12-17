// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The driver's view of the cluster (apps/p96_hud/viewmask.js, T228, I168): every picture of ours leaves BMW's own places
// free, and nothing that matters is drawn where the car draws over it or in the cut off corners.
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const VM = require(path.join(APP, 'viewmask'));
const D = require(path.join(APP, 'panel-draw'));
const PN = require(path.join(APP, 'panel'));
const CM = require(path.join(APP, 'coldmark'));
const TM = require(path.join(APP, 'turnmark'));
const RM = require(path.join(APP, 'regenmark'));
const CE = require(path.join(APP, 'centre'));
const { Canvas } = require(path.join(__dirname, '..', 'kit', 'runtime', 'canvas'));

// the check itself
assert.deepStrictEqual(VM.check([{ name: 'a', x: 1330, y: 600, w: 200, h: 120 }], []), ['a covers BMW\'s gear window (G20)']);
assert.deepStrictEqual(VM.check([{ name: 'a', x: 1330, y: 600, w: 200, h: 120 }], [{ x: 1385, y: 665, w: 77, h: 55 }]), [], 'a cut-out over it whole');
assert.deepStrictEqual(VM.check([{ name: 'a', x: 1330, y: 600, w: 200, h: 120 }], [{ x: 1385, y: 665, w: 70, h: 55 }]).length, 1, 'a cut-out over part of it is not enough');
assert.deepStrictEqual(VM.check([{ name: 'a', x: 0, y: 0, w: 100, h: 100 }], []), []);
assert.strictEqual(VM.cornerOff(10, 10), true); assert.strictEqual(VM.cornerOff(1910, 10), true);
assert.strictEqual(VM.cornerOff(400, 10), false); assert.strictEqual(VM.cornerOff(10, 200), false); assert.strictEqual(VM.cornerOff(1910, 210), false);
assert.deepStrictEqual(VM.hidden((x, y) => x === 1840 && y === 244, 1), ['draws under the right lamps', 'draws over the parking brake lamp']);
assert.deepStrictEqual(VM.hidden(() => false), []);
console.log('ok   hud view mask: the check');

// our cluster picture: the ground and the three regions with their cut-outs leave every BMW place free
assert.deepStrictEqual(VM.check(PN.layersOf(), D.CUTS), []);
const warned = [];
new PN.Panel({ info() {}, warn(s) { warned.push(s); } });
assert.deepStrictEqual(warned, [], 'nothing logged at load');
// the pictures on BMW's own cluster (no cut-outs there): the cold mark, the turn card, Cluster Centre
assert.deepStrictEqual(VM.check([Object.assign({ name: 'cold mark' }, CM.MARK), Object.assign({ name: 'turn card' }, TM.CARD), Object.assign({ name: 'centre' }, CE.BOX), Object.assign({ name: 'filter cleaning' }, RM.CARD)], []), []);
console.log('ok   hud view mask: every layer of ours leaves BMW\'s places free');

// what we draw: no lamp covered, nothing in a cut off corner; only the dials' outer rims reach under the side lamps
const f = { speed: 288, speedUnit: 'km/h', rpm: 7000, max: 8000, redline: 6500, oil: 100, coolant: 90, outside: 20, tempUnit: '°C', mode: 'Sport', modeClass: 'sport',
    limit: { value: 130 }, attack: true, tiles: [{ label: 'Oil', value: 104, unit: '°C', kind: 'arc', k: 0.6 }], tyres: { p: { FL: 2.4, FR: 2.4, RL: 2.1, RR: 2.4 }, target: null, unit: 'bar' } };
['theme', 'tiles'].forEach((look) => {
    const cvs = Object.keys(D.REGIONS).map((n) => { const r = D.REGIONS[n], cv = new Canvas(r.w, r.h); D.draw(n, cv, Object.assign({}, f, { look: look })); return { r: r, cv: cv }; });
    const lit = (x, y) => cvs.some((c) => {
        const r = c.r;
        if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) return false;
        const i = ((y - r.y) * r.w + x - r.x) * 4;
        return c.cv.d[i] + c.cv.d[i + 1] + c.cv.d[i + 2] > 60;
    });
    const h = VM.hidden(lit, 2);
    assert.ok(h.every((w) => w === 'draws under the left lamps' || w === 'draws under the right lamps'), look + ': ' + h.join(', '));
    // and of those, only the rims: nothing lit more than 30 px into a lamp zone
    assert.ok(!lit(VM.UNDER[0].x + VM.UNDER[0].w - 40, 335) && !lit(1830, 250), look + ': only the rims');
});
console.log('ok   hud view mask: no lamp covered, no cut off corner, the dial rims only under the side lamps');
