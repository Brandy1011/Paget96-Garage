// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * No long or short dash in any translated text of the kit's catalogs (F441), as tests/i18n_switch.test.js asks of
 * garage/ru.json: every value of kit/runtime/locales (its .json and .tsv files, the apps/ and garage/ folders too).
 * The keys too (T648): a key is the app's own English text, so a key with a dash is one no app writes any more
 * (the old Exhaust texts were) and is dropped from the catalog rather than kept.
 *
 *   node tests/kit_locales_dash.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'kit', 'runtime', 'locales');
const files = [];
(function walk(dir) {
    fs.readdirSync(dir).forEach((n) => {
        const p = path.join(dir, n);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (/\.(json|tsv)$/.test(n)) files.push(p);
    });
})(root);
assert.ok(files.length >= 10, 'catalogs found: ' + files.length);

const bad = [];
files.forEach((f) => {
    const text = fs.readFileSync(f, 'utf8');
    const pairs = /\.json$/.test(f)
        ? Object.entries(JSON.parse(text))
        : text.split(/\r?\n/).filter((l) => l.indexOf('\t') >= 0).map((l) => [l.slice(0, l.indexOf('\t')), l.slice(l.indexOf('\t') + 1)]);
    pairs.forEach(([k, v]) => {
        if (typeof v === 'string' && /[\u2013\u2014]/.test(v)) bad.push(path.relative(root, f) + ': ' + k);
        if (/[\u2013\u2014]/.test(k)) bad.push(path.relative(root, f) + ': key ' + k);
    });
});
if (bad.length) {
    console.log('FAIL ' + bad.length + ' translated texts or keys with a long or short dash:\n  ' + bad.slice(0, 20).join('\n  '));
    process.exit(1);
}
console.log('ok   no long or short dash in ' + files.length + ' kit catalogs');
