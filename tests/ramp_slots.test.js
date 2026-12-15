// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Colour ramps never run out: 400 different ones drawn over time keep their ids within the renderer's 64 an app, a
// ramp a cached layer holds or drawn in the last second keeps its id, and an id given to other colours is sent to the
// renderer again (GitHub issue #5, 2026-12-13: "ramp 313: an app has at most 64 ramps", the app at 2 fps).
// kit/runtime/record.js rampId(), kit/runtime/renderd.js _ensureRamp().
//   node tests/ramp_slots.test.js
const assert = require('assert');
const rec = require('../kit/runtime/record');

let now = 1e6;
rec._rampClock(() => now);
const r = new rec.Recorder(800, 480);
const layer = rec.makeLayer(100, 40, (c) => c.rampRect(0, 0, 100, 40, 4, ['#000000', '#ffffff']));
const layerRamp = Array.from(layer.ramps)[0];
let max = 0;
for (let i = 0; i < 400; i++) {
    now += 200;
    r.reset();
    const rid = rec.rampId([[i % 256, 0, 0, 255], [0, (i * 7) % 256, 255, 255]]);
    max = Math.max(max, rid);
    r.rampRect(0, 0, 10, 10, 0, ['#112233', '#445566']);       // drawn every frame: never given away
}
assert.ok(max <= rec.RAMP_SLOTS, 'ids stay within ' + rec.RAMP_SLOTS + ', got ' + max);
assert.deepStrictEqual(rec.rampList[layerRamp].map((x) => String(x)), ['#000000', '#ffffff'].map((x) => String(x)), 'the layer\'s ramp kept');
const steady = rec.rampId(['#112233', '#445566']);
assert.deepStrictEqual(rec.rampList[steady], ['#112233', '#445566'], 'a ramp drawn every frame kept');

// the renderer connection: an id whose colours changed is sent again
const sent = [];
const R = require('../kit/runtime/renderd');
const Cls = R.Renderd || R.RenderdClient || Object.values(R).find((v) => typeof v === 'function' && v.prototype && v.prototype._ensureRamp);
assert.ok(Cls, 'renderd connection class');
const c = Object.create(Cls.prototype);
c.sent = { atlas: new Set(), ramp: new Map(), layer: new Set(), image: new Map() };
c._write = (m) => sent.push(m);
const a = rec.rampId(['#010101', '#020202']);
c._ensureRamp(a); c._ensureRamp(a);
assert.strictEqual(sent.length, 1, 'sent once');
now += 60000;
for (let i = 0; i < 70; i++) { now += 2000; rec.rampId([[1, 2, i, 255], [3, 4, i, 255]]); }
assert.notDeepStrictEqual(rec.rampList[a], ['#010101', '#020202'], 'the id unused longest went to other colours');
c._ensureRamp(a);
assert.strictEqual(sent.length, 2, 'sent again with its new colours');

// every id held by a cached layer and each new colour a new layer (the gauges' cache, 120 layers, ambient colours
// changing): the ids still stay within RAMP_SLOTS (issues #8, #9, #10, 2026-12-15: "ramp 158: an app has at most 64")
const G = require('../kit/runtime/gauges');
const dropped = [];
G.onLayerDrop((id) => dropped.push(id));
let top = 0;
for (let i = 0; i < 300; i++) {
    now += 16;
    G.layer('card' + i, 100, 40, (cv) => cv.rampRect(0, 0, 100, 40, 4, [[i % 256, 9, 9, 255], [9, (i * 3) % 256, 9, 255]]));
    top = Math.max(top, rec.rampList.length - 1);
}
assert.ok(top <= rec.RAMP_SLOTS, 'ids stay within ' + rec.RAMP_SLOTS + ' with every one held by a layer, got ' + top);
assert.ok(dropped.length > 0, 'least recently used layers holding ramps were let go');
console.log('ok   colour ramps stay within the renderer\'s 64 an app, held ones kept, a reused id sent again');
