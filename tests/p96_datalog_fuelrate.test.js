// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog fuel use (T107, T225): the engine's fuel rate from OBD PID 5E, asked only when 01 40 lists it, litres per
// 100 km only above 5 km/h, and the Cockpit's Fuel use tile.   node tests/p96_datalog_fuelrate.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const FM = require(path.join(APP, 'fuelmix'));
const { DmeReader } = require(path.join(APP, 'dme'));

assert.strictEqual(FM.pidListed([0x41, 0x40, 0, 0, 0, 0x04], 0x40, 0x5E), true, '5E listed');
assert.strictEqual(FM.pidListed([0x41, 0x40, 0xFF, 0xFF, 0xFF, 0xFB], 0x40, 0x5E), false, '5E not listed');
assert.strictEqual(FM.pidListed([0x41, 0x40, 0, 0, 0x40, 0], 0x40, 0x52), true, 'the same rule as the ethanol PID');
assert.strictEqual(FM.pidListed([0x7F, 0x01, 0x12], 0x40, 0x5E), null);
assert.strictEqual(FM.parseFuelRate([0x41, 0x5E, 0x00, 0xA8]), 8.4);
assert.strictEqual(FM.parseFuelRate([0x41, 0x5E, 0xFF, 0xFF]), null, 'out of range');
assert.strictEqual(FM.per100(8.4, 52).toFixed(2), '16.15');
assert.strictEqual(FM.per100(8.4, 4), null, 'none at 5 km/h or less');
console.log('ok   PID 5E listed and parsed, l/100 km only above 5 km/h (T107, T225)');

function link(list) {
    const sent = [];
    return {
        sent,
        readMany: () => Promise.resolve([0x62, 0x4A, 0x2D, 0x30, 0x00]),
        read: (ecu, did) => Promise.resolve([0x62, did >> 8, did & 255, 0x30, 0x00]),
        physical: (ecu, sid, data) => {
            sent.push([sid].concat(data));
            if (data[0] === 0x40) return Promise.resolve([0x41, 0x40, 0, 0, 0, list ? 0x04 : 0]);
            if (data[0] === 0x5E) return Promise.resolve([0x41, 0x5E, 0x00, 0xA8]);
            return Promise.resolve([0x7F, 0x01, 0x12]);
        },
    };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
    {
        const l = link(true), got = [];
        const dme = new DmeReader(l, { gapMs: 1, onValues: (v) => got.push(v) });
        dme.start(); await wait(60); dme.stop();
        assert(got.some((v) => v.fuelRate === 8.4), 'the rate arrives');
        assert.strictEqual(l.sent.filter((s) => s[1] === 0x5E).length, 1, 'once a second');
        assert(l.sent.every((s) => s[0] === 0x01), 'OBD reads only');
    }
    {
        const l = link(false), got = [];
        const dme = new DmeReader(l, { gapMs: 1, onValues: (v) => got.push(v) });
        dme.start(); await wait(40); dme.nextRate = 0; await wait(20); dme.stop();
        assert.strictEqual(dme.rate, false, 'not listed: never asked');
        assert(!l.sent.some((s) => s[1] === 0x5E), 'no 01 5E');
        assert(!got.some((v) => 'fuelRate' in v), 'nothing made up');
    }
    console.log('ok   asked once a second only from a unit that lists PID 5E (T107)');
    {
        const { Model } = require(path.join(APP, 'model'));
        const P = require(path.join(APP, 'pages'));
        const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
        const vals = { units: 'metric' };
        const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
        const tile = () => {
            const S = P.sets(m), k = S.add();
            S.setTiles(k, ['fuelRate']); S.select(k);
            m.ui.page = 'Cockpit'; m.ui.view = 'main'; m.ui.cedit = null;
            const r = new Recorder(1920, 720), out = [], text = r.text;
            r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
            P.draw(r, m, 1);
            S.remove(k);
            return out;
        };
        Object.assign(m.live, { fuelRate: 8.4, speed: 52, rpm: 2000, tyres: m.live.tyres, kPa: 100 });
        for (let i = 0; i < 5; i++) m.tick(6000000 + i * 100);
        let s = tile();
        assert(s.indexOf('fuel use now') >= 0 && s.indexOf(' l/100 km') >= 0 && s.indexOf('8.4') >= 0, 'driving: ' + s.join(' | '));
        Object.assign(m.live, { speed: 0 });
        m.tick(6001000);
        s = tile();
        assert(s.indexOf('fuel use, standing') >= 0 && s.indexOf(' l/h') >= 0, 'standing: ' + s.join(' | '));
        vals.units = 'imperial'; Object.assign(m.live, { speed: 52 }); m.tick(6002000);
        s = tile();
        assert(s.indexOf(' mpg') >= 0 && s.indexOf('gal/h') >= 0, 'imperial: ' + s.join(' | '));
        console.log('ok   the Cockpit Fuel use tile: l/100 km and l/h driving, l/h standing, mpg and gal/h in Imperial (T225)');
    }
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
