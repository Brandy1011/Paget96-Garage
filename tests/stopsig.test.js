// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A stop from outside is written to the app's log (kit/runtime/stopsig.js, I391): SIGTERM and SIGINT each give one
 * line with the memory in use, then the app ends with 128 + the signal's number; a log that throws does not keep the
 * app alive. Also a real child process: killed with SIGTERM it writes the line (not on Windows, where a kill ends a
 * process without a signal). Plain node:
 *
 *   node tests/stopsig.test.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const EventEmitter = require('events');
const S = require(path.join(__dirname, '..', 'kit', 'runtime', 'stopsig'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

function fake() {
    const p = new EventEmitter();
    p.codes = [];
    p.exit = (c) => p.codes.push(c);
    p.memoryUsage = () => ({ rss: 42 * 1048576 });
    return p;
}

test('SIGTERM: one line with the memory, then exit 143', () => {
    const p = fake(), lines = [];
    S.watch(p, (m) => lines.push(m));
    p.emit('SIGTERM');
    assert.deepStrictEqual(lines, ['stopped by SIGTERM rss=42MB']);
    assert.deepStrictEqual(p.codes, [143]);
});

test('SIGINT: exit 130', () => {
    const p = fake(), lines = [];
    S.watch(p, (m) => lines.push(m));
    p.emit('SIGINT');
    assert.deepStrictEqual(lines, ['stopped by SIGINT rss=42MB']);
    assert.deepStrictEqual(p.codes, [130]);
});

test('a log that throws, or no memory number: the app still ends', () => {
    const p = fake();
    p.memoryUsage = () => { throw new Error('x'); };
    S.watch(p, () => { throw new Error('disk full'); });
    p.emit('SIGTERM');
    assert.deepStrictEqual(p.codes, [143]);
});

test('mgu.js watches the signals with the app log', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/require\('\.\/stopsig'\)\.watch\(process, \(msg\) => \{? ?fileLog\('WARN', msg\)/.test(src));
});

test('a real process killed with SIGTERM writes the line first', () => {
    if (process.platform === 'win32') { console.log('     (skipped on Windows: no signals there)'); return; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-stopsig-'));
    const log = path.join(dir, 'log.txt');
    const code = 'require(' + JSON.stringify(path.join(__dirname, '..', 'kit', 'runtime', 'stopsig')) + ').watch(process, (m) => ' +
        'require("fs").appendFileSync(' + JSON.stringify(log) + ', m + "\\n")); console.log("up"); setInterval(() => {}, 1000);';
    const r = cp.spawnSync(process.execPath, ['-e', code + ' setTimeout(() => process.kill(process.pid, "SIGTERM"), 100);'], { timeout: 10000 });
    try {
        assert.strictEqual(r.status, 143);
        assert.ok(/^stopped by SIGTERM rss=\d+MB$/m.test(fs.readFileSync(log, 'utf8')));
    } finally { try { fs.unlinkSync(log); fs.rmdirSync(dir); } catch (e) { /* best effort */ } }
});

let failed = 0;
for (const t of tests) {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
}
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
