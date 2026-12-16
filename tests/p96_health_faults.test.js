// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The fault words in faults/: every file is named after a unit address, and every entry passes the app's own
 * filter, so none is dropped silently on the car. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_faults.test.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const DIR = path.join(__dirname, '..', 'faults');
const { clean } = require(path.join(__dirname, '..', 'apps', 'p96_health', 'online'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

const files = fs.readdirSync(DIR).filter((f) => /\.json$/.test(f) && f !== 'MANIFEST.json').sort();

t('there are fault files', () => assert.ok(files.length > 0));

// I223: the rows each file ships are counted in MANIFEST.json, so a row lost in an edit (or a code written twice, which
// JSON keeps once) fails here; a file added or changed on purpose gets its new count written there
const MANIFEST = JSON.parse(fs.readFileSync(path.join(DIR, 'MANIFEST.json'), 'utf8'));
t('the manifest says where the words come from', () => ['origin', 'licence', 'made'].forEach((k) => assert.ok(String(MANIFEST.provenance[k] || '').trim(), k)));
t('the manifest lists every file and no other', () => assert.deepStrictEqual(Object.keys(MANIFEST.rows).sort(), files));
files.forEach((f) => {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8');
    t(f + ': as many rows as the manifest says', () => assert.strictEqual(Object.keys(clean(text)).length, MANIFEST.rows[f]));
    t(f + ': no code written twice', () => {
        const keys = (text.match(/"[0-9A-Fa-fxX]+"\s*:/g) || []).map((k) => k.replace(/[":\s]/g, '').toUpperCase());
        const twice = keys.filter((k, i) => keys.indexOf(k) !== i);
        assert.strictEqual(twice.length, 0, 'twice: ' + twice.slice(0, 5).join(', '));
    });
});

files.forEach((f) => {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8');
    t(f + ': named after a unit address', () => assert.ok(/^[0-9A-F]{2}\.json$/.test(f), 'two upper case hex digits'));
    t(f + ': is JSON', () => JSON.parse(text));
    t(f + ': every entry passes the app filter', () => {
        const raw = JSON.parse(text), kept = clean(text);
        const lost = Object.keys(raw).filter((k) => !(k in kept));
        assert.strictEqual(lost.length, 0, lost.length + ' dropped, first ' + lost.slice(0, 5).join(', '));
    });
    t(f + ': codes are three bytes', () => {
        const bad = Object.keys(JSON.parse(text)).filter((k) => !/^[0-9A-F]{6}$/.test(k));
        assert.strictEqual(bad.length, 0, 'not six hex digits: ' + bad.slice(0, 5).join(', '));
    });
    t(f + ': no empty words', () => {
        const raw = JSON.parse(text);
        const bad = Object.keys(raw).filter((k) => !raw[k][0].trim() || !raw[k][1].trim());
        assert.strictEqual(bad.length, 0, 'empty: ' + bad.slice(0, 5).join(', '));
    });
    t(f + ': no long dashes', () => assert.ok(!new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']').test(text)));
});

// F236: a code written with 0x, 0X or in small letters is the same code, not dropped and not missed
t('the filter writes every code one way', () => {
    const kept = clean(JSON.stringify({ '0x12abcd': ['A', 'a'], '0X12ABCE': ['B', 'b'], '12abcf': ['C', 'c'], ' 12ABD0 ': ['D', 'd'], '0xZZ': ['E', 'e'] }));
    assert.deepStrictEqual(Object.keys(kept).sort(), ['12ABCD', '12ABCE', '12ABCF', '12ABD0']);
});
t('a code is found however it is written', () => {
    const T = require(path.join(__dirname, '..', 'apps', 'p96_health', 'texts'));
    T.setOnline({ '12': { '12ABCD': ['Short', 'The words'] } });
    ['12ABCD', '12abcd', '0x12abcd', '0X12ABCD'].forEach((c) => assert.strictEqual(T.faultShort(c, false, 0x12), 'Short', c));
    assert.strictEqual(T.known('12ABCD', 0x13), false);
    T.setOnline({});
});
// I220: the standard five-character codes (permanent emission faults come as these) have words of their own
t('standard codes have words, and their own misfire cylinder', () => {
    const T = require(path.join(__dirname, '..', 'apps', 'p96_health', 'texts'));
    assert.strictEqual(T.faultShort('P0301', false, 0x12), 'Misfires, cylinder 1');
    assert.strictEqual(T.faultShort('P0312', false, 0x12), 'Misfires, cylinder 12');
    assert.ok(/more than one cylinder/.test(T.faultText('P0300', 'Engine', false, 0x12)));
    assert.ok(/No messages from the engine unit/.test(T.faultText('u0100', 'Gateway', false, 0x10)));
    assert.strictEqual(T.known('P0420', 0x12), true);
    Object.keys(T.GENERIC).forEach((c) => assert.ok(/^[PCBU][0-3][0-9A-F]{3}$/.test(c), c));
});
t('a standard code without words names its group, a BMW code does not', () => {
    const T = require(path.join(__dirname, '..', 'apps', 'p96_health', 'texts'));
    assert.strictEqual(T.faultText('P0133', 'Engine', false, 0x12), 'Fault P0133 in Engine, a standard engine and gearbox code: look it up by code');
    assert.strictEqual(T.faultText('P1234', 'Engine', false, 0x12), 'Fault P1234 in Engine, an engine and gearbox code of the maker\'s own: look it up by code');
    assert.strictEqual(T.faultText('B2100', null, false, 0x40), 'Fault B2100, a body code of the maker\'s own: look it up by code');
    assert.strictEqual(T.faultText('C0035', null, false, 0x29), 'Fault C0035, a standard chassis code: look it up by code');
    assert.strictEqual(T.faultText('B0123F', 'Body', false, 0x40), 'Fault B0123F in Body: look it up by code');
    assert.strictEqual(T.known('P0133', 0x12), false);
});

console.log((n - failed) + '/' + n + ' passed');
if (failed) process.exit(1);
