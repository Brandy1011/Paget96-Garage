// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Standby's main.js against two faults:
 *   - a timer or callback of its own that throws ends the app (F205, T693): every setInterval and setTimeout body, the
 *     exit handler and the album cover's file callbacks go through safe(name, fn), lib/guard.js, which logs it; the
 *     signal, click, tab and visibility handlers are caught by the kit itself
 *   - fields only drawn are re-read while Standby is hidden (T707): seat heating, the blower and the cabin pause their
 *     re-reads while hidden; the wheel heating and KombiIF (the trip book) keep theirs
 * Plain node, Node 8 compatible:
 *
 *   node tests/p96_standby_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('../lib/guard');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'apps', 'p96_standby', 'main.js'), 'utf8');

// the app's safe(), built from its own source around lib/guard.js, with a log that keeps what it is given
function safeOf() {
    const m = /(const guard = new G\.Guard\(log, \{ tag: 'standby' \}\);\s*const safe = [^\n]*;)/.exec(SRC);
    assert.ok(m, 'safe() on lib/guard.js not found');
    const said = [];
    const log = { warn: (t) => said.push(t) };
    // eslint-disable-next-line no-new-func
    const o = new Function('G', 'log', m[1] + '\nreturn { safe: safe, g: guard };')(G, log);
    o.said = said;
    return o;
}

test('lib/guard.js is required the way the built app ships it', () => {
    assert.ok(/require\('\.\/garage_guard'\)[\s\S]{0,80}require\('\.\.\/\.\.\/lib\/guard'\)/.test(SRC), 'guard not required');
});

test('every setInterval body and every setTimeout of the app goes through safe()', () => {
    const iv = SRC.split('\n').filter((l) => /setInterval\(/.test(l));
    assert.ok(iv.length >= 2, 'the timers moved: ' + iv.length);
    iv.forEach((l) => assert.ok(/setInterval\(safe\('/.test(l), l.trim()));
    // the wheel heating's retry calls go, which is itself safe('openWheel', ...)
    assert.ok(/const go = safe\('openWheel'/.test(SRC), 'openWheel not guarded');
    SRC.split('\n').filter((l) => /setTimeout\(/.test(l)).forEach((l) => assert.ok(/setTimeout\(go, /.test(l), l.trim()));
});

test('the exit handler and the cover\'s file callbacks go through safe() (T693)', () => {
    assert.ok(/process\.on\('exit', safe\('exit', /.test(SRC), 'exit not guarded');
    assert.ok(/fs\.stat\(path, safe\('cover stat', /.test(SRC), 'stat callback not guarded');
    assert.ok(/fs\.readFile\(path, safe\('cover read', /.test(SRC), 'readFile callback not guarded');
    SRC.split('\n').filter((l) => /process\.on\(/.test(l)).forEach((l) => assert.ok(/process\.on\('\w+', safe\('/.test(l), l.trim()));
});

test('a throw in a guarded handler is logged and goes no further', () => {
    const s = safeOf();
    const h = s.safe('exit', () => { throw new Error('save broke'); });
    assert.strictEqual(h(), undefined);
    assert.strictEqual(s.g.count('exit'), 1);
    assert.ok(/^standby: exit failed: save broke/.test(s.said[0]), s.said.join('|'));
});

test('the kit catches the signal, click, tab and visibility handlers the app gives it', () => {
    const sig = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'signals.js'), 'utf8');
    assert.ok(/try \{ handlers\[f\]\(v\); \} catch \(e\)/.test(sig), 'signal handlers not caught');
    const mgu = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/then\(\(\) => fn\(ev \|\| \{\}\)\)\.catch\(/.test(mgu), 'clicks not caught');
    assert.ok(/_visHandlers\.forEach\(\(fn\) => \{ try \{ fn\(stateName, on\); \} catch/.test(mgu), 'visibility not caught');
    const disp = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'display.js'), 'utf8');
    assert.ok(/this\.onTab\) try \{/.test(disp), 'tabs not caught');
});

test('seat heating, blower and cabin pause their re-reads while hidden; wheel heating and KombiIF keep theirs (T707)', () => {
    const m = /(const POLL = [^\n]*;)[\s\S]*?(const HIDDEN_PAUSE = [^\n]*;)\s*(const watchOpts = [^\n]*;)/.exec(SRC);
    assert.ok(m, 'the watch options moved');
    // eslint-disable-next-line no-new-func
    const opts = new Function(m[1] + m[2] + m[3] + '\nreturn watchOpts;')();
    assert.deepStrictEqual(opts('Climate'), { pollMs: 15000, hiddenPoll: false });
    assert.deepStrictEqual(opts('Climate2'), { pollMs: 10000, hiddenPoll: false });
    // the wheel heating (wheelheat.js) presses on what these say, the trip book counts on KombiIF while hidden
    assert.deepStrictEqual(opts('ClimateMaster'), { pollMs: 10000 });
    assert.deepStrictEqual(opts('SteeringWheelClimate'), { pollMs: 15000 });
    assert.deepStrictEqual(opts('KombiIF'), { pollMs: 15000 });
    assert.strictEqual(opts('Vehicle2'), undefined);
    assert.ok(/ctx\.signals\.watch\(w\[0\], '1', w\[1\], log, watchOpts\(short\)\)/.test(SRC), 'the options are not passed');
    const sig = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'signals.js'), 'utf8');
    assert.ok(/opts\.hiddenPoll === false/.test(sig), 'the kit no longer reads hiddenPoll');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
