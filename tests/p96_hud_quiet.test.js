// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD asks and draws no more than it needs. Plain node:
 *
 *   node tests/p96_hud_quiet.test.js
 *
 * T697 (I226): the rpm digits on the HUD hold 200 ms (digits.js), the rev bar follows every value.
 * T703 (I364): a field watched with pollMs takes hiddenPoll: false unless the HUD acts on it while its pages are hidden.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', f), 'utf8');

const { DigitHold, HOLD_MS } = require('../apps/p96_hud/digits');

test('the digits hold 200 ms, then take the newest value', () => {
    assert.strictEqual(HOLD_MS, 200);
    const h = new DigitHold();
    assert.strictEqual(h.of(3000, 1000), 3000);
    assert.strictEqual(h.of(3120, 1016), 3000);
    assert.strictEqual(h.of(3290, 1199), 3000);
    assert.strictEqual(h.of(3310, 1200), 3310);
    assert.strictEqual(h.of(3400, 1216), 3310);
});
test('a missing value shows at once, and the first value after it too', () => {
    const h = new DigitHold();
    h.of(3000, 0);
    assert.strictEqual(h.of(null, 16), null);
    assert.strictEqual(h.of(2500, 32), 2500);
});
test('a clock set back takes the new value', () => {
    const h = new DigitHold();
    h.of(3000, 5000);
    assert.strictEqual(h.of(4000, 100), 4000);
});
test('the HUD writes the held digits, the bar keeps the live revs', () => {
    const m = src('hud-draw.js');
    assert.ok(/Math\.round\(\(isNum\(f\.rpmDigits\) \? f\.rpmDigits : f\.rpm\) \/ 10\)/.test(m), 'rpmText writes f.rpmDigits');
    assert.ok(/rpmDigits: rpmHold\.of\(n\(d\.rpm\), t\)/.test(src('main.js')), 'main.js holds the frame\'s digits');
    assert.ok(/rpm: n\(d\.rpm\), rpmDigits/.test(src('main.js')), 'the bar keeps the live revs');
});

test('every polled field is needed while hidden or takes hiddenPoll: false', () => {
    // the tyres: the low tyre warning on the HUD (lowtyre.js) and our cluster page draw while the app's pages are hidden
    const HIDDEN = { statusTyrePressure: 'low tyre warning on the HUD', statusTyreTemperature: 'cluster page tyre tile',
        statusTargetTyrePressure: 'low tyre warning on the HUD' };
    const seen = [], bare = [];
    ['main.js', 'nav.js'].forEach((f) => src(f).split('ctx.signals.watch(').slice(1).forEach((w) => {
        const end = w.indexOf('}, log');
        if (end < 0) return;
        const opts = /^, log(, \{[^}]*\})?\)/.exec(w.slice(end + 1));
        if (!opts || !/pollMs/.test(opts[1] || '') || /hiddenPoll: false/.test(opts[1])) return;
        (w.slice(0, end).match(/\w+: \(\w+\) =>/g) || []).map((x) => /(\w+): \(/.exec(x)[1])
            .forEach((x) => { seen.push(x); if (!HIDDEN[x]) bare.push(x); });
    }));
    assert.deepStrictEqual(bare, []);
    assert.deepStrictEqual(seen.slice().sort(), Object.keys(HIDDEN).sort());
    assert.ok(/LowTyre\.low\(outer\.tyres/.test(src('main.js')), 'the low tyre warning still reads the polled tyres');
    // nav.js watches with no options: no re-reads at all
    assert.ok(/ctx\.signals\.watch\(S\.iface, S\.inst, handlers, null\)\)/.test(src('nav.js')));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
