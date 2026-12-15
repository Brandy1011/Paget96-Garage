// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's main.js against three faults:
 *   - a timer that throws keeps running (F229): every setInterval body goes through safe(name, fn), which logs a
 *     message once and never lets it out (uncaught, the kit ends the app)
 *   - its saves (links.json, usb.json) go through the kit's durable whole file write (F402)
 *   - an error from yt-dlp's answer never leaves "Finding the video..." or the search busy (F249)
 * Plain node, Node 8 compatible:
 *
 *   node tests/p96_video_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_video', 'main.js'), 'utf8');

// the app's safe(), built from its own source with a log that keeps what it is given
function safeOf() {
    const m = /const warned = \{\};\s*(const safe = \(name, fn\) => \(\) => \{[\s\S]*?\n\s*\};)/.exec(SRC);
    assert.ok(m, 'safe() not found');
    const said = [];
    const log = { warn: (t) => said.push(t) };
    // eslint-disable-next-line no-new-func
    const safe = new Function('log', 'const warned = {};\n' + m[1] + '\nreturn safe;')(log);
    return { safe: safe, said: said };
}

test('every setInterval body goes through safe()', () => {
    const lines = SRC.split('\n').filter((l) => /setInterval\(/.test(l));
    assert.ok(lines.length >= 3, 'the timers moved: ' + lines.length);
    assert.deepStrictEqual(lines.filter((l) => !/setInterval\(safe\(/.test(l)), []);
});

test('a throw is logged once per message and does not leave the timer', () => {
    const s = safeOf();
    let n = 0;
    const f = s.safe('tick', () => { n++; throw new Error(n < 3 ? 'broken' : 'other'); });
    assert.doesNotThrow(() => { f(); f(); f(); });
    assert.strictEqual(n, 3);
    assert.deepStrictEqual(s.said, ['tick: broken', 'tick: other']);
});

test('a promise that fails is caught and logged', () => new Promise((done) => {
    const s = safeOf();
    s.safe('usb', () => Promise.reject(new Error('no stick')))();
    setTimeout(() => { assert.deepStrictEqual(s.said, ['usb: no stick']); done(); }, 5);
}));

test('the saves go through the durable whole file write, not a bare write and rename', () => {
    assert.ok(/require\('\.\/kit\/durable'\)/.test(SRC), 'kit/durable not required');
    assert.ok(/durable\.writeWhole\(file, JSON\.stringify\(o\)\)/.test(SRC), 'write() does not use writeWhole');
    assert.ok(!/writeFileSync|renameSync/.test(SRC), 'a bare write is left');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'kit', 'runtime', 'durable.js')), 'kit/runtime/durable.js is gone');
});

test('yt-dlp\'s answer for Play and for the search each end their busy state on an error', () => {
    const play = /yt\.resolve\(l\.url, site\)\.then\([\s\S]*?\}\)\.catch\(\(e\) => \{([\s\S]*?)\n\s*\}\);/.exec(SRC);
    assert.ok(play, 'Play has no catch');
    assert.ok(/ask\.busy = false/.test(play[1]) && /ask\.why = /.test(play[1]), play[1]);
    const find = /yt\.search\(w\)\.then\([\s\S]*?\}\)\.catch\(\(e\) => \{([\s\S]*?)\n\s*\}\);/.exec(SRC);
    assert.ok(find, 'the search has no catch');
    assert.ok(/ys\.busy = false/.test(find[1]) && /ys\.why = /.test(find[1]), find[1]);
    // the search words are never logged
    assert.ok(!/log\.\w+\([^)]*\bw\b/.test(find[1]), find[1]);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
