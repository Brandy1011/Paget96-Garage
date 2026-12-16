// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's extra drift signals (driftsignals.js, T417): declared optional and read only, watched once per
// interface, written to the log as they came, the first value at once and a change at most every 5 s.
//   node tests/p96_datalog_driftsignals.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'p96_datalog');
const D = require(path.join(APP, 'driftsignals'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const logger = () => { const lines = []; return { lines, info: (s) => lines.push(s), warn: (s) => lines.push(s) }; };

test('every signal is declared in app.json, read only, under an optional interface; the drift control field is not', () => {
    const sig = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).signals;
    for (const [iface, field] of D.SIGNALS) {
        assert(sig[iface], iface + ' declared');
        assert(sig[iface]._optional, iface + ' optional');
        assert(/^r?s$/.test(sig[iface][field]), iface + '.' + field + ' read only: ' + sig[iface][field]);
    }
    const md = sig['de.bmw.infotainment.misc.MDrive'];
    assert(!('controlDisplayDrift' in md), 'never the control field');
    for (const f of Object.keys(md)) if (f[0] !== '_') assert(!/w/.test(md[f]), f + ' never written');
});

test('the first value at once, the same again never, a change after the gap, the last of a burst on tick', () => {
    let t = 1000;
    const log = logger();
    const r = new D.RawLog(log, () => t);
    assert.strictEqual(r.put('handbrake', 0), true);
    assert.strictEqual(r.put('handbrake', 0), false, 'same value');
    t += 1000;
    assert.strictEqual(r.put('handbrake', 1), false, 'inside the gap');
    assert.strictEqual(r.put('handbrake', 2), false, 'inside the gap');
    r.tick();
    assert.strictEqual(log.lines.length, 1);
    t += D.GAP_MS;
    r.tick();
    assert.deepStrictEqual(log.lines, ['drift signal handbrake: 0', 'drift signal handbrake: 2']);
    t += D.GAP_MS;
    assert.strictEqual(r.put('handbrake', 3), true, 'after the gap at once');
    t += 100;
    r.put('handbrake', 4); r.put('handbrake', 3);
    t += D.GAP_MS; r.tick();
    assert.strictEqual(log.lines.length, 3, 'back to the logged value: nothing held');
    assert.strictEqual(r.put('car drift best', { angle: 31, score: 870 }), true, 'each signal its own gap');
    assert.strictEqual(log.lines[3], 'drift signal car drift best: {"angle":31,"score":870}');
});

test('a long struct is cut, an odd value never throws', () => {
    const big = { a: 'x'.repeat(500) };
    assert(D.text(big).length <= 203 && D.text(big).endsWith('...'));
    const loop = {}; loop.self = loop;
    assert.strictEqual(typeof D.text(loop), 'string');
    assert.strictEqual(D.text(undefined), 'undefined');
    assert.strictEqual(D.text(null), 'null');
});

test('one watch per interface, all four fields handled, a refused watch only logged', async () => {
    const calls = [];
    const log = logger();
    const signals = { watch: (iface, inst, h) => { calls.push([iface, inst, Object.keys(h)]); return iface.endsWith('MDrive') ? Promise.resolve({ error: 'no such interface' }) : Promise.resolve({}); } };
    const r = D.watch(signals, log, () => 0);
    await new Promise((res) => setImmediate(res));
    assert.strictEqual(calls.length, 3);
    assert.deepStrictEqual(calls.find((c) => c[0].endsWith('MDrive'))[2], ['statusDriftLast', 'statusDriftBest']);
    assert(log.lines.some((l) => /MDrive drift extras not sent: no such interface/.test(l)));
    assert(log.lines.some((l) => /CDS drift extras subscribed/.test(l)));
    assert(r instanceof D.RawLog);
});

test('main.js starts the watch and its tick', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/require\('\.\/driftsignals'\)\.watch\(ctx\.signals, log\)/.test(src));
    assert(/driftRaw\.tick\(\)/.test(src));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
    }
    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all ' + tests.length + ' passed');
})();
