// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// lib/lastminute.js (T587): the last minute of the app's own states in memory, written to the log when something breaks.
//   node tests/lastminute.test.js

const assert = require('assert');
const path = require('path');
const LM = require(path.join(__dirname, '..', 'lib', 'lastminute'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const setup = () => {
    const st = { t: 1000000, warns: [] };
    st.lm = LM.create({ now: () => st.t, log: { warn: (s) => st.warns.push(s) } });
    return st;
};

test('only the last minute is kept, oldest first, with how long ago', () => {
    const st = setup();
    st.lm.note('page Map'); st.t += 30000;
    st.lm.note('renderer: hello sent'); st.t += 40000;
    st.lm.note('renderer: no answer');
    assert.deepStrictEqual(st.lm.lines(), ['-40 s renderer: hello sent', '-0 s renderer: no answer']);
});

test('the same state again is counted, not kept twice', () => {
    const st = setup();
    st.lm.note('frame late'); st.t += 1000; st.lm.note('frame late'); st.t += 1000; st.lm.note('frame late');
    assert.deepStrictEqual(st.lm.lines(), ['-0 s frame late (x3)']);
});

test('dump writes the states to the log under one heading, once a minute for the same reason', () => {
    const st = setup();
    st.lm.note('display lost');
    const out = st.lm.dump('renderer refused');
    assert.strictEqual(out.length, 1);
    assert.deepStrictEqual(st.warns, ['last minute before "renderer refused": 1 states', '  -0 s display lost']);
    st.t += 5000;
    assert.deepStrictEqual(st.lm.dump('renderer refused'), [], 'held back within the minute');
    assert.strictEqual(st.warns.length, 2);
    assert.strictEqual(st.lm.dump('frame stalled').length, 1, 'another reason is written');
    st.t += 60000;
    assert.strictEqual(st.lm.dump('renderer refused').length, 0, 'nothing kept any more, but the heading says so');
    assert.ok(/nothing kept/.test(st.warns[st.warns.length - 1]));
});

test('a VIN and a coordinate never get in, and a long text is cut', () => {
    const st = setup();
    st.lm.note('car WBA8E9C50GK123456 at 44.786568, 20.448921');
    st.lm.note('x'.repeat(300));
    const l = st.lm.lines();
    assert.ok(!/WBA8E9C50GK123456|44\.786568|20\.448921/.test(l.join(' ')), l[0]);
    assert.ok(/<VIN>/.test(l[0]) && /<#>/.test(l[0]));
    assert.ok(l[1].length < 140);
});

test('at most 20 lines are written, the newest', () => {
    const st = setup();
    for (let i = 0; i < 50; i++) { st.lm.note('step ' + i); st.t += 100; }
    const out = st.lm.dump('test');
    assert.strictEqual(out.length, 20);
    assert.ok(/step 49$/.test(out[19]));
});

test('no log given: dump still answers and nothing throws', () => {
    const lm = LM.create({});
    lm.note('a');
    assert.strictEqual(lm.dump('b').length, 1);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
