// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A timer that throws keeps running (F229): in Lights, Road Conditions and Standby every setInterval body goes through
 * safe(name, fn), which logs the error and never lets it out (uncaught, the kit ends the app); where safe() is
 * lib/guard.js (F286) its logging is tested in lib_guard.test.js. Plain node, Node 8
 * compatible:
 *
 *   node tests/p96_lights_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const APPS = ['p96_lights', 'p96_roadconditions', 'p96_standby'];
const src = (app) => fs.readFileSync(path.join(__dirname, '..', 'apps', app, 'main.js'), 'utf8');

// the safe() of an app, built from its own source with a log that keeps what it is given
function safeOf(app) {
    const m = /const warned = \{\};\s*(const safe = \(name, fn\) => \(\) => \{[\s\S]*?\n\s*\};)/.exec(src(app));
    assert.ok(m, app + ': safe() not found');
    const said = [];
    const log = { warn: (t) => said.push(t) };
    // eslint-disable-next-line no-new-func
    const safe = new Function('log', 'const warned = {};\n' + m[1] + '\nreturn safe;')(log);
    return { safe: safe, said: said };
}

APPS.forEach((app) => {
    test(app + ': every setInterval body goes through safe()', () => {
        const bare = src(app).split('\n').filter((l) => /setInterval\(/.test(l) && !/setInterval\(safe\(/.test(l));
        assert.deepStrictEqual(bare, []);
    });
    // an app whose safe() is lib/guard.js (F286: Lights T655, Standby and Road Conditions) is tested in lib_guard.test.js
    if (/const safe = \(name, fn\) => guard\.wrap\(name, fn\);/.test(src(app))) return;

    test(app + ': a throw is logged once per message and does not leave the timer', () => {
        const s = safeOf(app);
        let n = 0;
        const f = s.safe('tick', () => { n++; throw new Error(n < 3 ? 'broken' : 'other'); });
        assert.doesNotThrow(() => { f(); f(); f(); });
        assert.strictEqual(n, 3);
        assert.deepStrictEqual(s.said, ['tick: broken', 'tick: other']);
    });

    test(app + ': a promise that fails is caught and logged', () => new Promise((done) => {
        const s = safeOf(app);
        s.safe('read', () => Promise.reject(new Error('no answer')))();
        setTimeout(() => { assert.deepStrictEqual(s.said, ['read: no answer']); done(); }, 5);
    }));
});

// Lights (F286, T655): safe() is the shared lib/guard.js, and its own timers and callbacks go through it too
const lightsSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_lights', f), 'utf8');
test('p96_lights: safe() is lib/guard.js, loaded as garage_guard.js when built', () => {
    const m = lightsSrc('main.js');
    assert.ok(/require\('\.\/garage_guard'\)[^\n]*require\('\.\.\/\.\.\/lib\/guard'\)/.test(m));
    assert.ok(/const safe = \(name, fn\) => guard\.wrap\(name, fn\);/.test(m));
    assert.ok(/lights\.on\('found', safe\(/.test(m) && /lamps\.on\('beat', safe\(/.test(m));
});
test('p96_lights: no bare setTimeout body in main.js and lights.js, slots.js catches its own', () => {
    const bare = [];
    ['main.js', 'lights.js'].forEach((f) => lightsSrc(f).split('\n').forEach((l, i) => {
        // a timer that only resolves or rejects a promise cannot throw
        if (/setTimeout\(\(\) =>/.test(l) && !/setTimeout\(\(\) => (rej|res)\(/.test(l)) bare.push(f + ':' + (i + 1));
    }));
    assert.deepStrictEqual(bare, []);
    assert.ok(/setTimeout\(\(\) => \{ this\._timer = null; try \{ this\._next\(\); \} catch/.test(lightsSrc('slots.js')));
});
test('p96_lights: a timer body that throws is logged with its name, not thrown', () => {
    const G = require('../lib/guard');
    const said = [];
    const g = new G.Guard({ warn: (t) => said.push(t) }, { tag: 'lights' });
    const f = g.wrap('once-only scene', () => { throw new Error('gone'); });
    assert.doesNotThrow(() => f());
    assert.strictEqual(said.length, 1);
    assert.ok(/^lights: once-only scene failed: gone/.test(said[0]));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
