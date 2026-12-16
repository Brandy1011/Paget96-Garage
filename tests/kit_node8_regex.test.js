// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The head unit runs Node 8. A regular expression with a Unicode property (\p{Ll}, \P{L}), a lookbehind or a named
 * group is a syntax error there, so the whole file would not load and every app that needs it would stop at start.
 * Here: no kit runtime file carries one, and i18n.js loads and still turns a word's case.
 *
 *   node tests/kit_node8_regex.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'kit', 'runtime');
const NOT_ON_NODE8 = [/\\[pP]\{/, /\(\?<[=!]/, /\(\?<[A-Za-z]/];
function files(dir) {
    return fs.readdirSync(dir).reduce((out, name) => {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) return name === 'node_modules' ? out : out.concat(files(p));
        return /\.js$/.test(name) ? out.concat(p) : out;
    }, []);
}
const bad = [];
files(DIR).forEach((f) => {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (NOT_ON_NODE8.some((re) => re.test(code))) bad.push(path.relative(DIR, f) + ':' + (i + 1) + ': ' + line.trim());
    });
});
assert.deepStrictEqual(bad, [], 'regex syntax Node 8 cannot load');

const I18N = require('../kit/runtime/i18n');
assert.strictEqual(I18N.t('Settings'), 'Settings');
console.log('kit_node8_regex: ok');
