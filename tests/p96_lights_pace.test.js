// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The writing loop rests 20 ms between two requests and sends at most 10 a second, even when the body module answers
// at once (I346). apps/p96_lights/lights.js _pace(), _run().
//   node tests/p96_lights_pace.test.js
const assert = require('assert');
const { Lights } = require('../apps/p96_lights/lights');

const at = [];
const t0 = Date.now();
const diag = { physical: (a, sid, data) => { at.push(Date.now() - t0); return Promise.resolve([sid + 0x40].concat(data.slice(0, 2))); } };
// lights of two colours on each bus (upper and lower): a moving scene has many writes a frame
const known = [];
for (let bus = 0; bus < 2; bus++) for (let n = 1; n <= 4; n++) known.push({ bus: bus, nad: n, name: 'Light ' + bus + n, part: n % 2 ? 'upper' : 'lower', x: 0.5, y: n / 5 });
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
    const l = new Lights({ diag: diag, log: { info() {}, warn() {} }, known: known });
    l.show({ kind: 'rainbow', speed: 'fast', upper: { rgb: [255, 0, 0], bright: 80 }, lower: { rgb: [0, 0, 255], bright: 40 } });
    await rest(2500);
    l.stop();
    assert.ok(at.length >= 15, 'it keeps writing: ' + at.length);
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 18, 'a rest between requests: ' + at.slice(i - 1, i + 1));
    for (let i = 10; i < at.length; i++) assert.ok(at[i] - at[i - 10] >= 990, 'no 11 requests in a second: ' + at.slice(i - 10, i + 1));
    assert.ok(at.length <= 30, 'at most 10 a second: ' + at.length + ' in 2.5 s');
    console.log('ok   the lights are written with a rest between requests and at most 10 a second');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
