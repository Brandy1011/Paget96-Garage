// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The cluster renderer's rules others found only in the car (I403, F231, F245), checked on the HUD's own code at build
// time: the HUD and the cluster picture send picture layers only (no shader, no video, no mesh, no separate asset, so the
// shader, uniform, video size and atlas width limits never apply), at most 16 layers a client (over that the renderer
// hands out a ref that silently draws nothing), and the cluster picture within 8 layers (renderers before 0.4.2 show
// only the first 8).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const D = require('../apps/p96_hud/panel-draw');
const PN = require('../apps/p96_hud/panel');

const dir = path.join(__dirname, '..', 'apps', 'p96_hud');
const files = fs.readdirSync(dir).filter((n) => /\.js$/.test(n) && n !== 'cluster_render_client.js');
let images = 0;
for (const n of files) {
    const src = fs.readFileSync(path.join(dir, n), 'utf8');
    for (const op of ['video', 'effect', 'mesh', 'asset', 'uniform', 'bind', 'geometry']) {
        assert.ok(!new RegExp('\\bcr\\.' + op + '\\(').test(src), n + ' uses the renderer\'s ' + op + '()');
    }
    assert.ok(!/\bop:\s*'(effect|video|mesh|asset|uniform)'/.test(src), n + ' sends a shader, video or asset op by hand');
    images += (src.match(/\bcr\.image\(/g) || []).length;
}
assert.ok(images > 0, 'the image layers are found');
console.log('ok   hud cluster rules: picture layers only, no shader, video, mesh or asset');

// glass.js: one layer on the HUD at a time; panel.js: one black ground and one per region
const panelLayers = 1 + PN.NAMES.length;
assert.ok(panelLayers <= 8, 'the cluster picture fits an 8 layer renderer');
assert.ok(images <= 16, images + ' image layers in the code, over the 16 a client may hold');
assert.deepStrictEqual(Object.keys(D.REGIONS).sort(), PN.NAMES.slice().sort(), 'a layer for every region, no more');
console.log('ok   hud cluster rules: ' + panelLayers + ' cluster layers, ' + images + ' image layer calls in all');

// never a whole 1920 x 720 picture in one go: every region is well under the panel
for (const n of PN.NAMES) {
    const r = D.REGIONS[n];
    assert.ok(r.w * r.h < D.PANEL.w * D.PANEL.h / 2, n + ' is under half the panel');
}
console.log('ok   hud cluster rules: no region near a whole panel picture');
