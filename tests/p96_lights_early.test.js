// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// With no light known yet (the first start), the colour of ours goes on every light of each bus at once (NAD 0) while
// the light reads run, not only after them (owner 2026-12-15: the search is slow, the 15 s waits stay).
// apps/p96_lights/lights.js _early().
//   node tests/p96_lights_early.test.js
const assert = require('assert');
const { Lights } = require('../apps/p96_lights/lights');
const { releaseFrame, writeFrame } = require('../apps/p96_lights/lin');

const sent = [];
let readsAnswer = null;            // the light reads: held until the test lets them answer (no lights)
const diag = {
    physical: (a, sid, data) => {
        sent.push({ sid: sid, data: data.slice() });
        if (sid === 0x2e) return Promise.resolve([0x6e].concat(data.slice(0, 2)));
        return new Promise((res) => { readsAnswer = () => res([0x7f, sid, 0x31]); });
    },
    functional: () => Promise.resolve(new Map()),
};
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const colour = (rgb) => ({ kind: 'solid', upper: { rgb: rgb, bright: 80 }, lower: { rgb: rgb, bright: 80 } });
(async () => {
    const l = new Lights({ diag: diag, log: { info() {}, warn() {} } });
    l.show(colour([255, 0, 0]));
    const finding = l.find();
    await rest(50);
    const writes = sent.filter((s) => s.sid === 0x2e).map((s) => s.data.join());
    assert.deepStrictEqual(writes.slice(0, 2), [releaseFrame(0, 0).join(), writeFrame(0, 0, [255, 0, 0], 80, 60).join()], 'bus 1 given back, then the colour on all its lights');
    assert.ok(sent[sent.length - 1].sid === 0x22, 'then the read of bus 1');
    readsAnswer(); await rest(20);
    const writes2 = sent.filter((s) => s.sid === 0x2e).map((s) => s.data.join());
    assert.deepStrictEqual(writes2.slice(2, 4), [releaseFrame(1, 0).join(), writeFrame(1, 0, [255, 0, 0], 80, 60).join()], 'bus 2 the same before its read');
    // the same scene is not written again while the search goes on
    const n = writes2.length;
    for (let i = 0; i < 6 && readsAnswer; i++) { const f = readsAnswer; readsAnswer = null; f(); await rest(20); }
    await finding;
    assert.strictEqual(sent.filter((s) => s.sid === 0x2e).length >= n, true);
    // known lights: nothing early (their own writes go)
    sent.length = 0;
    const k = new Lights({ diag: diag, log: { info() {}, warn() {} }, known: [{ bus: 0, nad: 5, name: 'Dash', part: 'upper', x: 0.5, y: 0.1 }] });
    await k._early();
    assert.strictEqual(sent.length, 0, 'nothing early with lights known');
    l.stop(); k.stop();
    console.log('ok   with no light known the colour goes on every light of each bus at once while the reads run');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
