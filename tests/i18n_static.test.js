// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * tools/i18n_static.js, the source half of tools/i18n_strings.js (F423): it finds the texts a page draws that no shot
 * tool reaches, and leaves out comments, regular expressions, keys, compared values and log lines. Plain node, run on the
 * build PC (it never goes to the car):
 *
 *   node tests/i18n_static.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../tools/i18n_static');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const found = (src) => S.literals(src).filter(S.drawn).map((l) => l.text.trim());

test('labels, states and sentences are found, in all three quotes', () => {
    const src = "ui.card('Overview');\nconst s = ok ? \"POOR\" : `Fluids`;\nrow('Fault X in unit: look it up by code', 2);";
    assert.deepStrictEqual(found(src), ['Overview', 'POOR', 'Fluids', 'Fault X in unit: look it up by code']);
});

test('comments, regular expressions and texts with ${} are skipped', () => {
    const src = "// 'Commented'\n/* 'Block' */ const r = /'Regex Text'/g; const x = a / b / c; draw(`Speed ${v}`); draw('Kept');";
    assert.deepStrictEqual(found(src), ['Kept']);
});

test('keys, compared values, identifiers, paths and log lines are not texts a page draws', () => {
    const src = [
        "const o = { 'Content Type': 1, Mode: 'Shown' };",
        "if (state === 'Ready') go(); if ('Idle' !== s) go();",
        "switch (s) { case 'Parked': break; }",
        "key('ArrowUp'); open('Data.json'); id('E_APP'); file('C:\\\\Temp');",
        "log('Started the player'); console.log('Debug Text'); throw new Error('Bad Thing');",
        "const m = require('Module');",
        "label('lower case piece'); label('12 km/h');",
    ].join('\n');
    assert.deepStrictEqual(found(src), ['Shown']);
});

test('escapes and line numbers are read right', () => {
    const lits = S.literals("a('It\\'s on');\n\nb(\"Two\\nlines\");");
    assert.strictEqual(lits[0].text, "It's on");
    assert.strictEqual(lits[1].text, 'Two\nlines');
    assert.strictEqual(lits[1].line, 3);
});

test('scan walks apps/, lib/ and kit/runtime/, once per text, and leaves out node_modules and i18n.js', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garage-i18n-static-'));
    try {
        const put = (p, s) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), s); };
        put('apps/p96_x/pages.js', "draw('Inspection'); draw('Gateway (BDC)');");
        put('apps/p96_x/node_modules/m/index.js', "draw('From A Module');");
        put('lib/ui.js', "draw('Inspection'); draw('Unit 0x37');");
        put('kit/runtime/kitpages.js', "draw('Settings page');");
        put('kit/runtime/i18n.js', "draw('Never Listed');");
        put('tools/x.js', "draw('Not Scanned');");
        assert.deepStrictEqual(S.scan(root), ['Gateway (BDC)', 'Inspection', 'Settings page', 'Unit 0x37']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('i18n_strings.js adds the source texts to what the shots draw', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'i18n_strings.js'), 'utf8');
    assert.ok(/require\('\.\/i18n_static'\)\.scan\(ROOT\)\.forEach\(\(s\) => seen\.add\(s\)\)/.test(src));
    assert.ok(src.indexOf("require('./i18n_static')") < src.indexOf('const all = '), 'added before the list is written');
});

let failed = 0;
tests.forEach(([name, fn]) => {
    try { fn(); console.log('ok - ' + name); } catch (e) { failed++; console.log('not ok - ' + name + '\n  ' + (e && e.message)); }
});
if (failed) process.exitCode = 1;
