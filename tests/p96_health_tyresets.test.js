// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's tyre sets and its km count last seen (I171, T231): three sets with a pressure and a size per axle, steps
 * held in range, a damaged record read as empty; "Done today" is not written while the km count stopped with the
 * engine running. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_tyresets.test.js
 */
const assert = require('assert');
const path = require('path');
const M = require(path.join(__dirname, '..', 'apps', 'p96_health', 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

t('an empty or damaged record gives three empty sets, none on the car', () => {
    [undefined, null, 'x', 5, { on: 'spring', sets: 'no' }].forEach((raw) => {
        const ts = M.tyreSetsOf(raw);
        assert.strictEqual(ts.on, null);
        assert.deepStrictEqual(Object.keys(ts.sets), ['summer', 'winter', 'allseason']);
        assert.strictEqual(ts.sets.winter.rear.p, null);
    });
});
t('a value out of range or not a number is dropped', () => {
    const ts = M.tyreSetsOf({ on: 'winter', sets: { winter: { front: { p: 9, w: 225, a: '45', r: 18 }, rear: { p: 2.5 } } } });
    assert.strictEqual(ts.on, 'winter');
    assert.strictEqual(ts.sets.winter.front.p, null);
    assert.strictEqual(ts.sets.winter.front.w, 225);
    assert.strictEqual(ts.sets.winter.front.a, null);
    assert.strictEqual(ts.sets.winter.rear.p, 2.5);
});
t('the first step starts from the start value, then steps and stays in range', () => {
    let ts = M.tyreStep(null, 'summer', 'front', 'p', 1);
    assert.strictEqual(ts.sets.summer.front.p, 2.4);
    ts = M.tyreStep(ts, 'summer', 'front', 'p', 1);
    assert.strictEqual(ts.sets.summer.front.p, 2.45);
    for (let i = 0; i < 100; i++) ts = M.tyreStep(ts, 'summer', 'front', 'p', 1);
    assert.strictEqual(ts.sets.summer.front.p, 4);
    for (let i = 0; i < 20; i++) ts = M.tyreStep(ts, 'summer', 'rear', 'r', -1);
    assert.strictEqual(ts.sets.summer.rear.r, 13);
    assert.strictEqual(ts.sets.winter.front.p, null, 'the other sets stay as they were');
    ts = M.tyreStep(ts, 'nosuch', 'front', 'p', 1);
    assert.strictEqual(ts.sets.summer.front.p, 4);
});
t('a set reads as one line in the chosen units', () => {
    const raw = { on: 'summer', sets: { summer: { front: { p: 2.4, w: 225, a: 40, r: 19 }, rear: { p: 2.6, w: 255, a: 35, r: 19 } },
        winter: { front: { w: 225, a: 45, r: 18 }, rear: { w: 225, a: 45, r: 18 } } } };
    assert.strictEqual(M.tyreSetText(raw, 'summer', 'metric'), 'Summer: 225/40 R19 front, 255/35 R19 rear, 2.40 / 2.60 bar');
    assert.strictEqual(M.tyreSetText(raw, 'winter', 'metric'), 'Winter: 225/45 R18 all round');
    assert.strictEqual(M.tyreSetText(raw, 'allseason', 'metric'), 'All-season: not set yet');
    assert.ok(/psi$/.test(M.tyreSetText(raw, 'summer', 'metric_psi')), M.tyreSetText(raw, 'summer', 'metric_psi'));
    assert.strictEqual(M.tyreSizeText({ w: 225, a: null, r: 18 }), null);
});
t('the km count is behind only with the engine running and no speed for 90 s', () => {
    const now = 1e12;
    assert.strictEqual(M.kmStale(now - 89000, now, false), null);
    assert.strictEqual(M.kmStale(now - 90000, now, false), 90000);
    assert.strictEqual(M.kmStale(now - 3600000, now, true), null, 'engine off and standing: the km cannot have changed');
    assert.strictEqual(M.kmStale(0, now, false), now, 'never a speed while the engine runs');
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exit(1);
