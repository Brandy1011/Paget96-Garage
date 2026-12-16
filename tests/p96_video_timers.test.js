// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's main.js against three faults:
 *   - a timer or callback that throws keeps running (F229, F286): every setInterval body, the player program's handlers
 *     and the speakers callback go through safe(name, fn), lib/guard.js, which logs it and never lets it out (uncaught,
 *     the kit ends the app); the player timer's errors stop the video until Play
 *   - its saves (links.json, usb.json) go through the kit's durable whole file write (F402)
 *   - an error from yt-dlp's answer never leaves "Finding the video..." or the search busy (F249)
 * Plain node, Node 8 compatible:
 *
 *   node tests/p96_video_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const G = require('../lib/guard');
const PL = require('../apps/p96_video/player');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_video', 'main.js'), 'utf8');

// the app's safe(), built from its own source around lib/guard.js, with a log that keeps what it is given
function safeOf() {
    const m = /(const g = new G\.Guard\(log, \{ tag: 'video' \}\);\s*const safe = [^\n]*;)/.exec(SRC);
    assert.ok(m, 'safe() on lib/guard.js not found');
    const said = [];
    const log = { warn: (t) => said.push(t) };
    // eslint-disable-next-line no-new-func
    const o = new Function('G', 'log', m[1] + '\nreturn { safe: safe, g: g };')(G, log);
    o.said = said;
    return o;
}

test('lib/guard.js is required the way the built app ships it', () => {
    assert.ok(/require\('\.\/garage_guard'\)[\s\S]{0,80}require\('\.\.\/\.\.\/lib\/guard'\)/.test(SRC), 'guard not required');
    assert.ok(!/const warned = \{\}/.test(SRC), 'the old safe() is left');
});

test('every setInterval body goes through safe()', () => {
    const lines = SRC.split('\n').filter((l) => /setInterval\(/.test(l));
    assert.ok(lines.length >= 3, 'the timers moved: ' + lines.length);
    assert.deepStrictEqual(lines.filter((l) => !/setInterval\(safe\(/.test(l)), []);
});

test('a throw or a rejection does not leave the timer, and is logged with its name', () => new Promise((done) => {
    const s = safeOf();
    let n = 0;
    const f = s.safe('tick', () => { n++; throw new Error('broken'); });
    assert.doesNotThrow(() => { f(); f(); f(); });
    assert.strictEqual(n, 3);
    assert.strictEqual(s.said.length, 1, s.said.join('|'));   // once, then at most a line a minute
    assert.ok(/^video: tick failed: broken/.test(s.said[0]), s.said[0]);
    s.safe('usb', () => Promise.reject(new Error('no stick')))();
    setTimeout(() => { assert.ok(/^video: usb failed: no stick/.test(s.said[1]), s.said.join('|')); done(); }, 5);
}));

test('the player timer counts its errors: tripped, it stops the video and the picture once; Play starts clean', () => {
    const body = /setInterval\(safe\('player', \(\) => \{([\s\S]*?)\n\s*\}, true\), 250\);/.exec(SRC);
    assert.ok(body, 'the player timer is not counted (safe(..., true))');
    assert.ok(/if \(g\.tripped\(\)\) \{\s*if \(!halted\) \{ halted = true; UI\.videoFile\(null\); stopPlayer\(\); \}\s*return;/.test(body[1]), body[1].slice(0, 300));
    assert.ok(/play: \(id\) => \{[^}]*g\.reset\(\)/.test(SRC), 'Play does not reset the guard');
    const s = safeOf();
    const f = s.safe('player', () => { throw new Error('x'); }, true);
    for (let i = 0; i < G.TRIP_N; i++) f();
    assert.strictEqual(s.g.tripped(), true);
    s.g.reset();
    assert.strictEqual(s.g.tripped(), false);
});

test('the player program\'s handlers, the speakers callback and the exit are guarded', () => {
    assert.ok(/new PL\.Player\(\{[^}]*wrap: safe/.test(SRC), 'Player without wrap');
    assert.ok(/PL\.program\(PLAYER, spawn, penv, [^;]*, safe\)/.test(SRC), 'program without wrap');
    assert.ok(/onTaken: safe\('taken'/.test(SRC), 'onTaken not guarded');
    assert.ok(/process\.on\('exit', safe\('exit'/.test(SRC), 'exit not guarded');
    const s = safeOf(), fns = {};
    const proc = { write() {}, kill() {}, on: (ev, fn) => { fns[ev] = fn; } };
    const p = new PL.Player({ start: () => proc, wrap: s.safe });
    p.heard = () => { throw new Error('bad line'); };
    p.gone = () => { throw new Error('bad exit'); };
    assert.ok(p.open({ id: 'a', url: 'http://x/v.mp4' }, 0, 1));
    assert.doesNotThrow(() => fns.line('{"ev":"pos","at":1}'));
    assert.doesNotThrow(() => fns.exit());
    assert.strictEqual(s.g.count('player line'), 1);
    assert.strictEqual(s.g.count('player exit'), 1);
});

test('program(): a throw in what its output calls stays in the guard', () => {
    const cp = new EventEmitter();
    cp.stdout = new EventEmitter(); cp.stdout.setEncoding = () => {};
    cp.stdin = new EventEmitter(); cp.stdin.write = () => {};
    cp.kill = () => {};
    const s = safeOf();
    const pr = PL.program('p', () => cp, null, null, s.safe);
    pr.on('line', () => { throw new Error('line'); });
    pr.on('exit', () => { throw new Error('exit'); });
    assert.doesNotThrow(() => cp.stdout.emit('data', '{"ev":"pos"}\n'));
    assert.doesNotThrow(() => cp.emit('exit', 0));
    assert.strictEqual(s.g.count('player out'), 1);
    assert.strictEqual(s.g.count('player end'), 1);
});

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
