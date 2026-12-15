// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A car whose ambient lights answer only at the gateway (0x10), while 0x40 still answers its session read (a G09 XM,
// 2026-12-15): with lights known from an earlier start, a search that gets no answer at 0x40 reads at 0x10, moves the
// lights there and keeps looking every AGAIN_MS until they answer; the address found is given to the next start (o.bdc).
// apps/p96_lights/lights.js _other(), search.js.
//   node tests/p96_lights_gateway.test.js
const assert = require('assert');
const { Lights } = require('../apps/p96_lights/lights');
const { Search, AGAIN_MS } = require('../apps/p96_lights/search');
const { BUSES } = require('../apps/p96_lights/lin');

// a bus reply with two lights (location codes 0x0f and 0x0e)
const reply = (bus) => {
    const recs = [];
    for (let i = 0; i < 26; i++) recs.push.apply(recs, i < 2 ? [0x0f - i, 10, 20, 30, 100, 0, 0, 0, 0, 0] : [0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return [0x62].concat(BUSES[bus].read, recs);
};
const make = (gatewayAnswers) => {
    const asked = [];
    const diag = {
        physical: (at, sid, data) => {
            asked.push([at, sid, data[0], data[1]]);
            if (sid === 0x2e) return Promise.resolve(at === 0x10 && gatewayAnswers() ? [0x6e, data[0], data[1]] : null);
            if (sid === 0x22 && data[0] === 0xf1) return Promise.resolve([0x62, data[0], data[1], 0x0f, 0x28, 0xb0]);   // 0x40 answers its session, its index
            const bus = BUSES.findIndex((b) => b.read[0] === data[0] && b.read[1] === data[1]);
            if (bus >= 0 && at === 0x10 && gatewayAnswers()) return Promise.resolve(reply(bus));
            return Promise.reject(new Error('no answer'));
        },
        functional: () => Promise.resolve(new Map()),
    };
    return { diag, asked };
};
const known = [{ bus: 0, nad: 1, loc: 0x0f, name: 'Dash', part: 'upper', x: 0.5, y: 0.1 }, { bus: 1, nad: 1, loc: 0x0e, name: 'Door', part: 'upper', x: 0.2, y: 0.4 }];
const log = { info() {}, warn() {} };
(async () => {
    // the gateway answers: the first search moves the lights to 0x10
    let on = true;
    const a = make(() => on);
    const l = new Lights({ diag: a.diag, log, known: known.map((x) => Object.assign({}, x)) });
    assert.strictEqual(l.bdc, 0x40);
    await l.find();
    assert.strictEqual(l.bdc, 0x10, 'moved to the gateway');
    assert.strictEqual(l.answered, true);
    assert.strictEqual(l.lights.length, 4, 'both buses read there');
    l.stop();

    // the next start begins at the address found (no reads at 0x40 first)
    const b = make(() => true);
    const l2 = new Lights({ diag: b.diag, log, known: known.map((x) => Object.assign({}, x)), bdc: 0x10 });
    await l2.find();
    assert.strictEqual(l2.bdc, 0x10);
    assert.ok(!b.asked.some((q) => q[0] === 0x40 && q[1] === 0x22 && q[2] !== 0xf1), 'no light read at 0x40');
    l2.stop();
    assert.strictEqual(new Lights({ diag: b.diag, log, bdc: 'x' }).bdc, 0x40, 'a bad saved address: 0x40');

    // nothing answers yet (the car just woke): the known lights stay and the search comes back after AGAIN_MS
    on = false;
    let t = 0;
    const c = make(() => on);
    const l3 = new Lights({ diag: c.diag, log, known: known.map((x) => Object.assign({}, x)) });
    const s = new Search({ lights: l3, log, may: () => true, now: () => t });
    t = 10000; await s.tick();
    assert.strictEqual(l3.answered, false);
    assert.strictEqual(l3.lights.length, 2, 'known kept');
    assert.strictEqual(s.due, 10000 + AGAIN_MS, 'looked for again');
    on = true; t = 10000 + AGAIN_MS; await s.tick();
    assert.strictEqual(l3.bdc, 0x10); assert.strictEqual(s.due, null, 'found: no more searching');
    l3.stop();
    console.log('ok   lights that answer only at the gateway are found there, kept for the next start, and looked for again until they answer');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
