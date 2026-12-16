// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * tools/data_table.js (I188, T253): the table of what each app reads, writes and calls comes from its app.json alone,
 * with the app's own reason for each interface, and a written field or a method is never shown as a read. Plain node:
 *
 *   node tests/data_table.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const D = require('../tools/data_table');

const spec = {
    title: 'Test', draft: true,
    signals: {
        'de.bmw.x.Vehicle2': { _optional: 'the car\'s speed | for pace', statusCarSpeed2: 'rs' },
        'de.bmw.x.ComfortFunctionIuK': { _optional: 'the colour', ambientLightInteriorColour: 'w', statusAmbientLightInteriorColour: 'rs' },
        'de.bmw.x.InternalTasu': { _methods: ['sendTasuRequest'] },
    },
};
const r = D.rows(spec);
assert.deepStrictEqual(r.map((x) => x.reads), [['statusCarSpeed2'], ['statusAmbientLightInteriorColour'], []]);
assert.deepStrictEqual(r.map((x) => x.changes), [[], ['ambientLightInteriorColour'], ['sendTasuRequest']]);
assert.deepStrictEqual(r.map((x) => x.required), [false, false, true]);
const md = D.appTable(spec);
assert.ok(/^## Test \(in development\)/.test(md));
assert.ok(md.indexOf('the car\'s speed \\| for pace') > 0, 'a | in the app\'s words does not break the table');
assert.ok(/\| InternalTasu \| needed to run \|  \| sendTasuRequest \|/.test(md), 'no reason given: needed to run');
assert.ok(/Writes or calls: ComfortFunctionIuK \(ambientLightInteriorColour\); InternalTasu \(sendTasuRequest\)\./.test(md));
assert.ok(/Only reads/.test(D.appTable({ title: 'R', signals: { 'a.B': { _optional: 'x', s: 'rs' } } })));
const found = D.rows({ signals: { 'a.Pos': { _optional: 'x', _find: { names: ['lat.*', 'lon.*'], max: 2 } } } })[0];
assert.deepStrictEqual(found.reads, ['up to 2 fields named like lat.* or lon.*, as the unit names them']);
assert.deepStrictEqual(found.changes, [], 'a found field is only read');
console.log('ok   rows and the app table');

// every real app's every interface is in the table, with its own words
const ROOT = path.join(__dirname, '..');
const specs = fs.readdirSync(path.join(ROOT, 'apps')).map((a) => path.join(ROOT, 'apps', a, 'app.json')).filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const all = D.table(specs, null);
specs.forEach((s) => Object.keys(s.signals || {}).forEach((k) => {
    assert.ok(all.indexOf('| ' + k.split('.').slice(-1)[0] + ' |') > 0, s.id + ' ' + k);
}));
console.log('ok   every interface of ' + specs.length + ' apps is in the table');
