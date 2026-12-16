// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog fuel quality (T190, T607): the engine unit's history 4035 and adapted quality 5776 parsed as raw numbers,
// read only with 22 on a petrol engine, given up after a refusal, and shown on the Fuel mix page.
//   node tests/p96_datalog_fuelq.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const FM = require(path.join(APP, 'fuelmix'));
const { DmeReader, SINGLE_TRIES } = require(path.join(APP, 'dme'));

// 62 40 35, counters 12, 3, 0, then five entries: km / 8 and a quality byte
const H = [0x62, 0x40, 0x35, 0, 12, 0, 3, 0, 0];
[[1000, 1], [2000, 1], [3000, 0], [4000, 1], [5000, 1]].forEach(([km, q]) => H.push((km / 8) >> 8, (km / 8) & 255, q));
{
    const h = FM.parseQualityHistory(H);
    assert.deepStrictEqual(h.counts, [12, 3, 0]);
    assert.deepStrictEqual(h.entries.map((e) => e.q), [1, 1, 0, 1, 1]);
    assert.deepStrictEqual(h.entries.map((e) => e.km), [1000, 2000, 3000, 4000, 5000]);
    assert.strictEqual(FM.parseQualityHistory(H.slice(0, 20)), null, 'too short');
    assert.strictEqual(FM.parseQualityHistory([0x7F, 0x22, 0x31]), null, 'refused');
    assert.strictEqual(FM.parseAdapted([0x62, 0x57, 0x76, 1]), 1);
    assert.strictEqual(FM.parseAdapted([0x62, 0x57, 0x77, 1]), null, 'another identifier');
    console.log('ok   4035 and 5776 parsed as the raw numbers the unit sends (T190, T607)');
}

// a fake engine unit: answers the boost reads, 4035 and 5776 as told
function link(o) {
    const sent = [];
    return {
        sent,
        readMany: (ecu, dids) => { sent.push(['22'].concat(dids)); return Promise.resolve([0x62, 0x4A, 0x2D, 0x30, 0x00]); },
        read: (ecu, did) => {
            sent.push(['22', did]);
            if (did === 0x4035) return Promise.resolve(o.hist);
            if (did === 0x5776) return Promise.resolve(o.adapt);
            return Promise.resolve([0x62, did >> 8, did & 255, 0x30, 0x00]);
        },
    };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
    {
        const l = link({ hist: H, adapt: [0x62, 0x57, 0x76, 0] }), got = [];
        const dme = new DmeReader(l, { gapMs: 1, petrol: () => true, onValues: (v) => got.push(v) });
        dme.start(); await wait(80); dme.stop();
        const q = got.filter((v) => v.fuelQ)[0], a = got.filter((v) => typeof v.fuelAdapt === 'number')[0];
        assert(q && q.fuelQ.counts[0] === 12, 'the history arrives');
        assert(a && a.fuelAdapt === 0, 'the adapted quality arrives');
        assert.strictEqual(l.sent.filter((s) => s[1] === 0x4035).length, 1, 'asked once a minute, not every round');
        assert(l.sent.every((s) => s[0] === '22'), 'reads only');
    }
    {
        // a diesel: never asked
        const l = link({ hist: H, adapt: [0x62, 0x57, 0x76, 0] });
        const dme = new DmeReader(l, { gapMs: 1, petrol: () => false });
        dme.start(); await wait(40); dme.stop();
        assert(!l.sent.some((s) => s[1] === 0x4035 || s[1] === 0x5776), 'a diesel is not asked');
    }
    {
        // a unit that refuses both: given up after SINGLE_TRIES
        const l = link({ hist: [0x7F, 0x22, 0x31], adapt: [0x7F, 0x22, 0x31] });
        const dme = new DmeReader(l, { gapMs: 1, petrol: () => true });
        dme.start();
        for (let i = 0; i < SINGLE_TRIES + 2; i++) { dme.nextQ = 0; await wait(15); }
        dme.stop();
        assert.strictEqual(dme.quality, false, 'given up');
        assert(l.sent.filter((s) => s[1] === 0x4035).length <= SINGLE_TRIES, 'not asked again after the refusals');
    }
    console.log('ok   read once a minute on a petrol engine with 22 only, never on a diesel, given up after refusals (T190, T607)');

    // the Fuel mix page shows the raw numbers
    {
        const { Model } = require(path.join(APP, 'model'));
        const P = require(path.join(APP, 'pages'));
        const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
        const vals = { units: 'metric' };
        const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
        const b48 = require(path.join(ROOT, 'lib', 'engine')).demoCar('b48');
        m.car = () => b48;                      // a petrol engine, so the Fuel mix tab is there
        m.live.fuelQ = FM.parseQualityHistory(H); m.live.fuelAdapt = 1;
        m.tick(3000000);
        m.ui.page = 'Fuel mix';
        [[1920, 720], [1440, 540]].forEach(([W, Hh]) => {
            const r = new Recorder(W, Hh), texts = [], text = r.text;
            r.text = function (s) { texts.push(String(s)); return text.apply(this, arguments); };
            P.draw(r, m, 1);
            assert(texts.some((s) => s.indexOf('Fuel quality adapted to: raw 1') >= 0), W + ': the adapted quality: ' + texts.join(' | '));
            assert(texts.some((s) => s.indexOf('History as sent: 1  1  0  1  1, counters 12, 3, 0') >= 0), W + ': the history');
        });
        console.log('ok   the Fuel mix page shows the raw fuel quality numbers (T190, T607)');
    }
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
