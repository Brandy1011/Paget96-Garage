// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Capture (T353, I274): 30 s of every value the car sent, from the kit's last raw value per field
// (support.js), only on a standing car: first, least, most and how many times it came; enum names as they came; an
// object opened into its fields; bytes as hex; stops when the car moves; the page fits the screen.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const CAP = require(path.join(APP, 'capture'));
const { Model } = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

assert.deepStrictEqual(CAP.leaves({ b: 2, a: { x: 'ON', y: [1, 255] } }), { 'a.x': 'ON', 'a.y': '01 FF', b: 2 });
assert.deepStrictEqual(CAP.leaves(7), { value: 7 });

// the kit's list: key, at, raw; a new `at` is a new arrival
let list = [{ key: 'CDS.rpm', at: 1, raw: { rpm: 800 } }, { key: 'CDS.gear', at: 1, raw: 'N_OR_P' }, { key: 'X.still', at: 1, raw: 5 }];
const c = new CAP.Capture(() => list);
assert.strictEqual(c.start(0, 30), false, 'not while moving');
assert.strictEqual(c.view(0).state, 'moved');
assert.strictEqual(c.start(0, 0), true);
list = [{ key: 'CDS.rpm', at: 2, raw: { rpm: 760 } }, { key: 'CDS.gear', at: 2, raw: 'R' }, { key: 'X.still', at: 1, raw: 5 }];
c.tick(200, 0);
c.tick(400, 0);                         // nothing new: not counted again
list = [{ key: 'CDS.rpm', at: 3, raw: { rpm: 905 } }, { key: 'CDS.gear', at: 2, raw: 'R' }, { key: 'X.still', at: 1, raw: 5 }];
c.tick(600, 0);
let v = c.view(600), by = (k) => v.rows.filter((r) => r.key === k)[0];
assert.strictEqual(v.state, 'running');
assert.strictEqual(v.left, 30);
assert.deepStrictEqual([by('CDS.rpm.rpm').first, by('CDS.rpm.rpm').min, by('CDS.rpm.rpm').max, by('CDS.rpm.rpm').count], [800, 760, 905, 2]);
assert.deepStrictEqual([by('CDS.gear').first, by('CDS.gear').texts, by('CDS.gear').count], ['N_OR_P', ['N_OR_P', 'R'], 1]);
assert.strictEqual(by('X.still').count, 0, 'there at the start, never came again');
c.tick(CAP.CAPTURE_MS + 1, 0);
assert.strictEqual(c.view(CAP.CAPTURE_MS + 1).state, 'done');
// moving during a capture ends it
c.start(0, 0); c.tick(200, 12);
assert.strictEqual(c.view(200).state, 'moved');
// a list that throws or is empty is nothing, never an error
const e = new CAP.Capture(() => { throw new Error('x'); });
assert.strictEqual(e.start(0, 0), true);
e.tick(CAP.CAPTURE_MS, 0);
assert.strictEqual(e.view(CAP.CAPTURE_MS).rows.length, 0);
// at most MAX_ROWS values
const many = [];
for (let i = 0; i < CAP.MAX_ROWS + 50; i++) many.push({ key: 'K.f' + i, at: 1, raw: i });
const big = new CAP.Capture(() => many);
big.start(0, 0);
assert.strictEqual(big.view(0).rows.length, CAP.MAX_ROWS);

// the page: long keys, enum names, many rows; every text stays on the screen and the buttons work
const vals = { demo: 'off', units: 'metric' };
const m = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => false });
m.has = () => false;
const rows = [];
for (let i = 0; i < 30; i++) rows.push({ key: 'de.bmw.infotainment.vehicle.DataPowerTrain2.statusGearSelectionDrive.actualValueGearSelection' + i, first: i % 2 ? 'SIGNAL_UNBEFUELLT' : -123456.789, min: i % 2 ? null : -123456.789, max: i % 2 ? null : 9999999, texts: i % 2 ? ['A', 'B'] : [], count: 150 });
let started = 0;
m.capture = { start: () => { started++; }, stop: () => {}, view: () => ({ state: 'done', left: 0, rows: rows }) };
m.engineView = () => ({ state: 'LIVE', rows: [{ id: '580F', name: 'intake', raw: [0x58], value: 18, why: null }] });
const bad = [], all = [];
[[1920, 720], [1440, 540]].forEach(([W, H]) => [0, 99].forEach((off) => {
    m.ui.page = 'Engine'; m.ui.engCap = true; m.ui.capOff = off;
    const cv = new Recorder(W, H), text = cv.text;
    cv.text = function (s, x, y, size, col, o) {
        const w = text.apply(this, arguments), a = o && o.align, x0 = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
        all.push({ s: String(s), x0, x1: x0 + w, y });
        if (x0 < -2 || x0 + w > W + 2) bad.push(W + ': "' + s + '"');
        return w;
    };
    P.draw(cv, m, 1);
}));
assert.strictEqual(bad.length, 0, bad.join('\n'));
const s = all.map((q) => q.s).join(' ');
['30 values in 30 s.', 'SIGNAL_UNBE...', '2 names', '9999999', 'Came'].forEach((x) => assert.ok(s.indexOf(x) >= 0, 'drawn: ' + x));
// a key never runs into the First column
const keys = all.filter((q) => /^de\.bmw/.test(q.s)), firsts = all.filter((q) => q.s === '-123456.789');
keys.forEach((k) => firsts.filter((f) => f.y === k.y).forEach((f) => assert.ok(k.x1 <= f.x0, 'key and value apart: ' + k.s)));
console.log('ok   Datalog Capture: first, least, most, count, enum names, standing car only, fits (T353)');
process.exit(0);
