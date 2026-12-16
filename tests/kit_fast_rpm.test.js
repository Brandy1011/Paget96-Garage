// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Car.fastRpm (kit/runtime/car.js, T612): the engine speed is asked for when none came for 40 ms, at most 25 times a
 * second with one read in flight; an engine at rest is asked every 2 s, a read that brings nothing backs off up to 2 s,
 * a notified value makes the read wait, and fastRpm(false) stops it.
 *
 *   node tests/kit_fast_rpm.test.js
 */
const assert = require('assert');
const Car = require('../kit/runtime/car');

const h = {};
let raw = 3000 * 4, answer = true, reads = [], inFlight = 0, maxInFlight = 0;
const sub = {
    available: true,
    read(f) {
        assert.strictEqual(f, 'statusEngineSpeed2');
        reads.push(Date.now()); inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise((ok) => setTimeout(() => {
            inFlight--;
            if (!answer) return ok(false);
            h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: raw }); ok(true);
        }, 5));
    },
};
const ctx = {
    log: { info() {}, warn() {} }, spec: {}, settings: { get: () => 'off' },
    signals: { watch: (i, n, f) => { Object.assign(h, f); return Promise.resolve(sub); } },
};
const car = new Car(ctx, ['rpm']);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const keep = setInterval(() => {}, 1000);

(async () => {
    await wait(20);
    let samples = 0;
    car.onSample(() => { samples++; });
    car.fastRpm(true); car.fastRpm(true);           // a second call starts no second poll
    reads = [];
    await wait(1000);
    assert.ok(reads.length >= 12 && reads.length <= 26, 'running engine: about 20 reads a second, never over 25 (' + reads.length + ')');
    assert.strictEqual(maxInFlight, 1, 'one read in flight');
    for (let i = 1; i < reads.length; i++) assert.ok(reads[i] - reads[i - 1] >= 38, 'reads at least 40 ms apart');
    assert.ok(samples >= reads.length - 1, 'every read value goes to the samples');
    assert.strictEqual(car.data().rpm, 3000);

    // a notified value keeps the reads away
    reads = [];
    const note = setInterval(() => h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: raw }), 10);
    await wait(300);
    clearInterval(note);
    assert.ok(reads.length <= 1, 'values notified every 10 ms: no read (' + reads.length + ')');

    // engine at rest: every 2 s
    raw = 0;
    await wait(100);
    reads = [];
    await wait(2500);
    assert.ok(reads.length >= 1 && reads.length <= 2, 'engine at rest: one read per 2 s (' + reads.length + ')');
    assert.strictEqual(car.data().rpm, 0);

    // no answer: backs off, never more often than 2 s once there
    raw = 2000 * 4; answer = false;
    await wait(2100);
    reads = [];
    await wait(2500);
    assert.ok(reads.length >= 1 && reads.length <= 2, 'no answer: backed off to 2 s (' + reads.length + ')');

    // stop
    answer = true;
    car.fastRpm(false);
    reads = [];
    await wait(2200);
    assert.strictEqual(reads.length, 0, 'fastRpm(false) stops the reads');

    // a provider away or no read() (an older signals.js): nothing asked
    sub.available = false; car.fastRpm(true);
    await wait(300);
    assert.strictEqual(reads.length, 0, 'provider away: no read');
    car.fastRpm(false);

    clearInterval(keep);
    console.log('ok   fast rpm poll: 40 ms gap, one in flight, 2 s at rest and on no answer, stops');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
