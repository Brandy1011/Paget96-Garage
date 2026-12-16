// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Datalog's data identifiers against their contract (F232, T297, T662): tests/p96_datalog_dids.json pins every DID
 * Datalog asks, with its unit and decoding. Fails when the app asks one the file does not name, the file names one the
 * app no longer asks, or a table's decoding differs from the file. Also: 4AB0 FFFF is no value, and no absolute pressure
 * is ever shown as boost. Plain node, Node 8 compatible:
 *
 *   node tests/p96_datalog_dids.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const D = require(path.join(APP, 'dme'));
const M = require(path.join(APP, 'maths'));
const C = JSON.parse(fs.readFileSync(path.join(__dirname, 'p96_datalog_dids.json'), 'utf8'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
const FIELDS = ['unit', 'name', 'bytes', 'signed', 'factor', 'offset', 'invalid'];

/** Every DID a file of the app asks outside the tables: DID constants, SVK, SLOTS, and a hex DID in a read call. */
function asked() {
    const out = {};
    fs.readdirSync(APP).filter((f) => /\.js$/.test(f)).forEach((f) => {
        const s = fs.readFileSync(path.join(APP, f), 'utf8');
        const add = (d) => { (out[f] = out[f] || {})[d.toUpperCase()] = true; };
        let m;
        const pats = [/\bDID\w*\s*=\s*0x([0-9A-Fa-f]{4})\b/g, /\bSVK\s*=\s*0x([0-9A-Fa-f]{4})\b/g, /\bread\(\s*\w+\s*,\s*0x([0-9A-Fa-f]{4})\b/g];
        pats.forEach((re) => { while ((m = re.exec(s))) add(m[1]); });
        const slots = /\bSLOTS\s*=\s*\[([^\]]*)\]/g;
        while ((m = slots.exec(s))) m[1].replace(/0x([0-9A-Fa-f]{4})\b/g, (a, d) => add(d));
    });
    return out;
}

t('every table identifier is in the contract with the same unit and decoding', () => {
    const tables = { DIDS: [D.DIDS, D.ECU], COOL: [D.COOL, D.ECU], QUALITY: [D.QUALITY, D.ECU], BANK2: [D.BANK2, D.ECU2] };
    Object.keys(tables).forEach((tn) => {
        const tab = tables[tn][0], unit = '0x' + tables[tn][1].toString(16), want = C.tables[tn];
        assert(want, 'contract has no table ' + tn);
        assert.deepStrictEqual(Object.keys(tab).sort(), Object.keys(want).sort(), tn + ': the identifiers');
        Object.keys(tab).forEach((k) => {
            const got = Object.assign({ unit: unit }, tab[k]);
            FIELDS.forEach((f) => assert.strictEqual(got[f], want[k][f], tn + ' ' + k + ' ' + f + ': ' + got[f] + ' (contract ' + want[k][f] + ')'));
        });
    });
});

t('every identifier the files ask is in the contract, and every one there is still asked', () => {
    const got = asked(), want = {};
    C.reads.forEach((r) => { (want[r.file] = want[r.file] || {})[r.did] = true; });
    const flat = (o) => Object.keys(o).sort().map((f) => f + ':' + Object.keys(o[f]).sort().join(','));
    assert.deepStrictEqual(flat(got), flat(want));
});

t('every unit the contract names for a read is in that file', () => {
    C.reads.forEach((r) => {
        const s = fs.readFileSync(path.join(APP, r.file), 'utf8');
        assert(new RegExp('\\b' + r.unit + '\\b', 'i').test(s), r.file + ' has no unit ' + r.unit + ' for ' + r.did);
    });
});

t('4AB0 FFFF is no value; a real boost target decodes in bar abs', () => {
    const none = M.parseMulti([0x62, 0x4A, 0xB0, 0xFF, 0xFF], { '4AB0': D.DIDS['4AB0'] });
    assert.strictEqual(none['4AB0'], undefined, 'FFFF read as ' + none['4AB0']);
    const real = M.parseMulti([0x62, 0x4A, 0xB0, 0xBB, 0x80], { '4AB0': D.DIDS['4AB0'] });
    assert(Math.abs(real['4AB0'] - 0xBB80 * 0.0390625 / 1000) < 1e-9, 'decoded ' + real['4AB0']);
});

t('no absolute pressure is shown as boost: each boost is a pressure less the outside pressure', () => {
    const model = fs.readFileSync(path.join(APP, 'model.js'), 'utf8'), main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/if \(v\.manifold != null && v\.ambient != null\) v\.boost = M\.boost\(v\.manifold, v\.ambient\)/.test(model), 'boost needs both');
    assert(/L\.boostTarget = num\(g\('boostTargetAbs'\)\) && num\(amb\) \? g\('boostTargetAbs'\) - amb : undefined/.test(main), 'target less the outside pressure');
    assert(/L\.boost2 = num\(g\('charge2'\)\) && num\(amb\) \? g\('charge2'\) - amb : undefined/.test(main), 'bank 2 less the outside pressure');
    assert(!/v\.boost = v\.manifold\b|L\.boost = g\('manifold'\)/.test(model + main), 'manifold taken as boost');
    assert(Math.abs(M.boost(2.0, 1.0) - 1.0) < 1e-9, 'boost of 2.0 abs at 1.0 outside');
});

console.log(failed ? failed + ' of ' + n + ' failed' : 'all ' + n + ' passed');
process.exit(failed ? 1 : 0);
