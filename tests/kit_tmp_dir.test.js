// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The kit's RAM files (drawn frames, the panic flag, the car's time zone) go to '/tmp' on the head unit only (T649):
 * on a Windows PC (emulator, pictures, tests) '/tmp' is a folder at the root of the drive, so there they go to the
 * system temp folder. Every '/tmp' of kit/runtime sits behind the win32 choice.
 *
 *   node tests/kit_tmp_dir.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'kit', 'runtime');
const bad = [];
let seen = 0;
fs.readdirSync(dir).filter((n) => /\.js$/.test(n)).forEach((n) => {
    fs.readFileSync(path.join(dir, n), 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line) || !/['"]\/tmp[/'"]/.test(line)) return;
        seen++;
        if (!/process\.platform === 'win32' \? require\('os'\)\.tmpdir\(\) : '\/tmp'/.test(line)) bad.push(n + ':' + (i + 1));
    });
});
assert.ok(seen >= 3, "the kit's '/tmp' uses found: " + seen);
assert.deepStrictEqual(bad, [], "a '/tmp' without the Windows temp folder: " + bad.join(', '));
console.log('ok   ' + seen + " '/tmp' uses of kit/runtime take the system temp folder on Windows");
