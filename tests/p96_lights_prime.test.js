// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The first colour of ours after a start (nothing of ours on the lights) gives every bus back first, as Stop all does,
// then writes the colour; a colour after it does not (owner 2026-12-15: "moram uvek stop all da kliknem da bi app
// proradila"). apps/p96_lights/lights.js show(), _primeBuses().
//   node tests/p96_lights_prime.test.js
const assert = require('assert');
const { Lights } = require('../apps/p96_lights/lights');
const { releaseFrame } = require('../apps/p96_lights/lin');

const sent = [];
const diag = { physical: (a, sid, data) => { sent.push(data.slice()); return Promise.resolve([sid + 0x40].concat(data.slice(0, 2))); } };
const known = [{ bus: 0, nad: 5, name: 'Driver front door line', part: 'upper', x: 0.1, y: 0.3 }, { bus: 1, nad: 3, name: 'Dash', part: 'upper', x: 0.5, y: 0.1 }];
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const colour = (rgb) => ({ kind: 'solid', upper: { rgb: rgb, bright: 80 }, lower: { rgb: rgb, bright: 80 } });
const isRelease = (d) => [0, 1].some((bus) => releaseFrame(bus, 0).join() === d.join());
(async () => {
    const l = new Lights({ diag: diag, log: { info() {}, warn() {} }, known: known });
    l.show(colour([255, 0, 0]));
    await rest(100);
    assert.ok(sent.length >= 4, 'writes: ' + sent.length);
    assert.ok(isRelease(sent[0]) && isRelease(sent[1]) && sent[0].join() !== sent[1].join(), 'both buses given back first');
    const firstColour = sent.findIndex((d) => !isRelease(d));
    assert.ok(firstColour === 2, 'then the colour');
    assert.deepStrictEqual(l._last.get(l.lights[0]).rgb, [255, 0, 0]);
    assert.deepStrictEqual(l._last.get(l.lights[1]).rgb, [255, 0, 0]);
    sent.length = 0;
    l.show(colour([0, 0, 255]));
    await rest(100);
    assert.ok(sent.length > 0 && !sent.some(isRelease), 'a colour over ours gives nothing back');
    assert.deepStrictEqual(l._last.get(l.lights[0]).rgb, [0, 0, 255]);
    l.stop();
    console.log('ok   the first colour after a start gives the buses back first, as Stop all does');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
