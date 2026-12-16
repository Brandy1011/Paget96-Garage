// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog (T119, I106): the low side fuel pressure (OBD 0A) and the ignition timing (OBD 0E), each asked once a second
// only when the engine unit lists it in 01 00, and their Cockpit tiles.   node tests/p96_datalog_obdextra.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { DmeReader, parseExtra } = require(path.join(APP, 'dme'));

assert.strictEqual(parseExtra('fuelLow', [0x41, 0x0A, 0x64]), 3, '100 x 3 kPa = 3 bar');
assert.strictEqual(parseExtra('timing', [0x41, 0x0E, 0x94]), 10, '148 / 2 - 64 = 10°');
assert.strictEqual(parseExtra('timing', [0x41, 0x0E, 0x00]), -64);
assert.strictEqual(parseExtra('timing', [0x41, 0x0A, 0x94]), null, 'another PID');
assert.strictEqual(parseExtra('fuelLow', [0x7F, 0x01, 0x12]), null, 'refused');
assert.strictEqual(parseExtra('fuelLow', [0x41, 0x0A]), null, 'short');
console.log('ok   0A in bar, 0E in degrees, anything else nothing');

// 01 00: bit for PID n is byte (n - 1) >> 3, mask 0x80 >> ((n - 1) & 7); 0A: byte 1 0x40, 0E: byte 1 0x04
function link(bits) {
    const sent = [];
    return {
        sent,
        readMany: () => Promise.resolve([0x62, 0x4A, 0x2D, 0x30, 0x00]),
        read: (ecu, did) => Promise.resolve([0x62, did >> 8, did & 255, 0x30, 0x00]),
        physical: (ecu, sid, data) => {
            sent.push([sid].concat(data));
            if (data[0] === 0x00) return Promise.resolve(bits == null ? [0x7F, 0x01, 0x12] : [0x41, 0x00, 0x00, bits, 0x00, 0x00]);
            if (data[0] === 0x0A) return Promise.resolve([0x41, 0x0A, 0x64]);
            if (data[0] === 0x0E) return Promise.resolve([0x41, 0x0E, 0x94]);
            return Promise.resolve([0x7F, 0x01, 0x12]);
        },
    };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
    {
        const l = link(0x44), got = [];
        const dme = new DmeReader(l, { gapMs: 1, onValues: (v) => got.push(v) });
        dme.start(); await wait(60); dme.stop();
        assert(got.some((v) => v.fuelLow === 3 && v.timing === 10), 'both arrive');
        assert.strictEqual(l.sent.filter((s) => s[1] === 0x0E).length, 1, 'once a second');
        assert(l.sent.every((s) => s[0] === 0x01 || s[0] === 0x22), 'reads only');
    }
    {
        const l = link(0x04), got = [];
        const dme = new DmeReader(l, { gapMs: 1, onValues: (v) => got.push(v) });
        dme.start(); await wait(60); dme.stop();
        assert.deepStrictEqual(dme.extra, ['timing'], 'only the listed one');
        assert(!l.sent.some((s) => s[1] === 0x0A), 'no 01 0A');
        assert(!got.some((v) => 'fuelLow' in v), 'nothing made up');
    }
    {
        const l = link(null);
        const dme = new DmeReader(l, { gapMs: 1, onValues: () => {} });
        dme.start(); await wait(40); dme.nextExtra = 0; await wait(20); dme.stop();
        assert.strictEqual(dme.extra, false, 'refused: never asked again');
        assert.strictEqual(l.sent.filter((s) => s[1] === 0x00).length, 1);
    }
    console.log('ok   asked once a second, only what 01 00 lists, never after a refusal');
    {
        const { Model, demoHas } = require(path.join(APP, 'model'));
        const P = require(path.join(APP, 'pages'));
        const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
        assert.strictEqual(demoHas(null, 'fuelLow'), false, 'the demo makes none up');
        assert.strictEqual(demoHas(null, 'timing'), false);
        const vals = { units: 'metric' };
        const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
        const tiles = () => {
            const S = P.sets(m), k = S.add();
            S.setTiles(k, ['fuelLow', 'timing']); S.select(k);
            m.ui.page = 'Cockpit'; m.ui.view = 'main'; m.ui.cedit = null;
            const r = new Recorder(1920, 720), out = [], text = r.text;
            r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
            P.draw(r, m, 1);
            S.remove(k);
            return out.join(' | ');
        };
        Object.assign(m.live, { speed: 50, rpm: 2000, kPa: 100 });
        m.tick(6000000);
        let s = tiles();
        assert(/low side fuel pressure, not on this car/.test(s) && /ignition timing, not on this car/.test(s), 'none sent: ' + s);
        Object.assign(m.live, { fuelLow: 5.4, timing: 12.5 });
        for (let i = 1; i < 5; i++) m.tick(6000000 + i * 100);
        s = tiles();
        assert(/5\.4/.test(s) && /12\.5/.test(s) && /low side fuel pressure/.test(s) && /ignition timing/.test(s), 'shown: ' + s);
        console.log('ok   the Cockpit tiles: the value, or not on this car');
    }
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
