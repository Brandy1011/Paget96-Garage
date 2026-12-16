// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's data identifiers against their contract (F232, T297): tests/p96_health_dids.json pins every DID Health
 * asks. Fails when the app asks one the file does not name, the file names one the app no longer asks, or a table's
 * decoding (type, scale, offset) differs from the file. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_dids.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const M = require(path.join(APP, 'model'));
const CHG = require(path.join(APP, 'charging'));
const MD = require(path.join(APP, 'mdiff'));
const C = JSON.parse(fs.readFileSync(path.join(__dirname, 'p96_health_dids.json'), 'utf8'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
const hex = (d) => ('000' + d.toString(16).toUpperCase()).slice(-4);
const near = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));

/** Every DID the app's source asks: in a table, a read call, a [name, did] pair, a variant list. */
function asked() {
    const out = {};
    const add = (d, f) => { d = d.toUpperCase(); (out[d] = out[d] || []).push(f); };
    const pats = [/read\(\s*\w+\s*,\s*0x([0-9A-Fa-f]{4})\)/g, /ask\('\w+',\s*0x([0-9A-Fa-f]{4})\)/g, /\['\w+',\s*0x([0-9A-Fa-f]{4})\]/g,
        /did:\s*0x([0-9A-Fa-f]{4})/g, /_DID\s*=\s*0x([0-9A-Fa-f]{4})/g];
    fs.readdirSync(APP).filter((f) => /\.js$/.test(f)).forEach((f) => {
        const s = fs.readFileSync(path.join(APP, f), 'utf8');
        let m;
        pats.forEach((re) => { while ((m = re.exec(s))) add(m[1], f); });
        const lists = /(?:dids:|LIVE =|SLOW =|_DIDS =|concat\()\s*\[([^\]]*)\]/g;   // the gearbox's lists too (zf8hp.js)
        while ((m = lists.exec(s))) m[1].replace(/0x([0-9A-Fa-f]{4})/g, (a, d) => add(d, f));
    });
    Object.keys(M.CYL_DIDS).forEach((k) => M.CYL_DIDS[k].forEach((d) => add(d, 'model.js')));
    return out;
}

t('every DID the app asks is in the contract, and every one in the contract is asked', () => {
    const a = asked(), pinned = {};
    C.dids.forEach((e) => { assert.ok(/^[0-9A-F]{4}$/.test(e.did), 'contract did ' + e.did); assert.ok(!pinned[e.did] || e.table === 'CYL_DIDS', 'twice in the contract: ' + e.did); pinned[e.did] = e; });
    const notPinned = Object.keys(a).filter((d) => !pinned[d]);
    const notAsked = Object.keys(pinned).filter((d) => !a[d]);
    assert.deepStrictEqual(notPinned, [], 'asked but not in tests/p96_health_dids.json: ' + notPinned.map((d) => d + ' (' + a[d].join(', ') + ')').join(', '));
    assert.deepStrictEqual(notAsked, [], 'in the contract but no longer asked: ' + notAsked.join(', '));
});
t('the tables decode as the contract says', () => {
    const tables = { ENGINE_DIDS: M.ENGINE_DIDS, DRIVE_DIDS: M.DRIVE_DIDS, 'charging DIDS': CHG.DIDS };
    C.dids.filter((e) => tables[e.table]).forEach((e) => {
        const d = tables[e.table][e.name];
        assert.ok(d, e.table + '.' + e.name + ' is gone');
        assert.strictEqual(hex(d.did), e.did, e.name + ' did');
        assert.strictEqual(d.t, e.type, e.name + ' type');
        assert.ok(near(d.k, e.k), e.name + ' scale ' + d.k + ' against ' + e.k);
        assert.ok(near(d.off || 0, e.off || 0), e.name + ' offset ' + (d.off || 0) + ' against ' + (e.off || 0));
    });
    // and every table entry is pinned under its own name
    Object.keys(tables).forEach((tb) => Object.keys(tables[tb]).forEach((k) => {
        assert.ok(C.dids.some((e) => e.table === tb && e.name === k), tb + '.' + k + ' not pinned');
    }));
});
t('the cylinder reads decode as the contract says', () => {
    C.dids.filter((e) => e.table === 'CYL_DIDS').forEach((e) => {
        assert.ok(M.CYL_DIDS[e.name].indexOf(e.did) >= 0, e.did + ' not in CYL_DIDS.' + e.name);
        const f = M.CYL_FMT[e.name];
        assert.strictEqual(f.t, e.type, e.did + ' type');
        assert.ok(near(f.k, e.k), e.did + ' scale');
    });
});
t('the gearbox is asked only at its own unit (T202)', () => {
    const ZF = require(path.join(APP, 'zf8hp'));
    assert.strictEqual(ZF.UNIT, 0x18);
    const zf = C.dids.filter((e) => e.file === 'zf8hp.js');
    assert.ok(zf.length >= 14);   // F150, asked at 0x0F and 0x18, is pinned once (the rear differential's)
    zf.forEach((e) => assert.strictEqual(e.unit, '0x18', e.did));
});
t('the rear differential is asked only at its own unit', () => {
    assert.strictEqual(MD.UNIT, 0x0F);
    C.dids.filter((e) => e.file === 'mdiff.js').forEach((e) => assert.strictEqual(e.unit, '0x0F', e.did));
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exit(1);
