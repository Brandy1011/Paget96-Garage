// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Steering: the EPS pinion angle (22 DB 57 to 0x30, T745, I397), read only while the page is shown, valid only
// with state 3, given up after three replies without one, held 3 s, never written.
//   node tests/p96_datalog_eps.test.js
const assert = require('assert');
const path = require('path');
const E = require(path.join(__dirname, '..', 'apps', 'p96_datalog', 'epssteer'));

const reply = (deg, rate, st) => {
    const a = Math.round(deg * 100) | 0, r = rate & 0xFFFF;
    return [0x62, 0xDB, 0x57, (a >>> 24) & 0xFF, (a >>> 16) & 0xFF, (a >>> 8) & 0xFF, a & 0xFF, r >> 8, r & 0xFF, st];
};

(async () => {
    // the decoding
    assert.deepStrictEqual(E.parse(reply(45.5, 120, 3)), { deg: 45.5, rate: 120 });
    assert.deepStrictEqual(E.parse(reply(-90.25, -40, 3)), { deg: -90.25, rate: -40 });
    assert.strictEqual(E.parse(reply(45, 0, 2)), null, 'not state 3: no value');
    assert.strictEqual(E.parse([0x7F, 0x22, 0x31]), null, 'a refusal');
    assert.strictEqual(E.parse(reply(45, 0, 3).slice(0, 9)), null, 'too short');
    assert.strictEqual(E.parse(reply(2000, 0, 3)), null, 'out of reach of a rack');
    console.log('ok   22 DB 57: s32 / 100 deg, s16 deg/s, state 3');

    // only while shown, only reads, to the EPS; held 3 s
    let now = 1000, asked = [], next = reply(30, 10, 3);
    const link = { available: true, read: async (t, did) => { asked.push([t, did]); return next; }, write: () => { throw new Error('never a write'); } };
    const e = new E.EpsSteer({ link: async () => link, now: () => now });
    await e.poll(false);
    assert.strictEqual(asked.length, 0, 'nothing asked while the page is not shown');
    await e.poll(true);
    assert.deepStrictEqual(asked, [[0x30, 0xDB57]]);
    assert.strictEqual(e.view().deg, 30);
    now += E.HOLD_MS;
    assert.strictEqual(e.view().deg, null, 'an old angle is none');
    console.log('ok   asked only while shown, the EPS only, held 3 s');

    // a unit that never gives one: three tries, then not asked again this start
    now = 1000; asked = []; next = [0x7F, 0x22, 0x31];
    const g = new E.EpsSteer({ link: async () => link, now: () => now });
    for (let i = 0; i < 5; i++) { await g.poll(true); now += E.POLL_MS; }
    assert.strictEqual(asked.length, E.MISSES);
    assert.strictEqual(g.view().gaveUp, true);
    // one that once gave a value keeps being asked through misses
    next = reply(10, 0, 3);
    const k = new E.EpsSteer({ link: async () => link, now: () => now });
    await k.poll(true); now += E.POLL_MS;
    next = null; asked = [];
    for (let i = 0; i < 5; i++) { await k.poll(true); now += E.POLL_MS; }
    assert.strictEqual(asked.length, 5);
    console.log('ok   given up after three misses unless it once answered');
    console.log('p96_datalog_eps: ok');
})().catch((err) => { console.error(err); process.exit(1); });
