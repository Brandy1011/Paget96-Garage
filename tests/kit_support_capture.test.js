// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// kit/runtime/support.js capture (T682): a capture sees every value as it comes, past the MAX keys the support sheet
// keeps, until it is stopped; a capture that throws ends itself and never stops a value; at most MAX_TAPS at once.
//   node tests/kit_support_capture.test.js
const assert = require('assert');
const path = require('path');
const support = require(path.join(__dirname, '..', 'kit', 'runtime', 'support'));

let failed = 0;
const test = (name, fn) => {
    try { support._clear(); fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};

test('a capture gets every key past MAX, the sheet still keeps MAX', () => {
    const got = new Map();
    const stop = support.capture((k, raw, at) => { assert.ok(at > 0); got.set(k, raw); });
    const n = support.MAX + 40;
    for (let i = 0; i < n; i++) support.seen('CDS.f' + i, i);
    assert.strictEqual(got.size, n, 'every key captured');
    assert.strictEqual(got.get('CDS.f0'), 0, 'the oldest too');
    assert.strictEqual(support.list().length, support.MAX);
    stop();
    support.seen('CDS.after', 1);
    assert.ok(!got.has('CDS.after'), 'nothing after stop');
});

test('a capture that throws ends itself, the value and other captures go on', () => {
    const got = [];
    support.capture(() => { throw new Error('x'); });
    const stop = support.capture((k) => got.push(k));
    support.seen('a', 1);
    support.seen('b', 2);
    assert.deepStrictEqual(got, ['a', 'b']);
    assert.strictEqual(support.list().length, 2);
    stop();
});

test('at most MAX_TAPS captures, a stopped one frees its place, no function no capture', () => {
    const stops = [];
    for (let i = 0; i < support.MAX_TAPS; i++) stops.push(support.capture(() => {}));
    assert.ok(stops.every((s) => typeof s === 'function'));
    assert.strictEqual(support.capture(() => {}), null);
    stops[0]();
    assert.strictEqual(typeof support.capture(() => {}), 'function');
    assert.strictEqual(support.capture('x'), null);
});

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all passed');
