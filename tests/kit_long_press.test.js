// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The controller's long press on a page target (kit/runtime/display.js, I444): a target with long() acts on release
 * for a short press and runs long() once the press is held 800 ms or the car sends its long press state; a target
 * without long() still acts on press down, as before.
 *
 *   node tests/kit_long_press.test.js
 */
const assert = require('assert');
const path = require('path');
const { Display } = require(path.join(__dirname, '..', 'kit', 'runtime', 'display'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** A display focused on one page target; returns { d, seen, ccu(pb) }. */
function screen(withLong) {
    const seen = { run: 0, long: 0, lit: 0 };
    const tgt = { key: 'a', x: 0, y: 0, w: 100, h: 100, run: () => { seen.run++; } };
    if (withLong) tgt.long = () => { seen.long++; };
    const ring = [{ k: 'tgt:a', tgt }];
    const d = Object.create(Display.prototype);
    Object.assign(d, {
        ccuLast: null, ccuCarLast: null, ccuHold: null, sheet: null, tabInfo: null, gpu: null, focusKey: 'tgt:a',
        tickHandlers: [], log: { error: () => {}, info: () => {} },
        _ring: () => ring, _tabList: () => ({ tabs: [], sel: -1, settings: 0 }), _press: () => { seen.lit++; }, own: () => true,
    });
    const ccu = (pb) => d._ccu({ frontRotaryEncoderOperation: 0, frontRotaryEncoderPushButton: pb, frontRotaryEncoderDeflection: 0 });
    ccu(0);
    return { d, seen, ccu };
}

test('no long(): acts on press down, nothing more on release', async () => {
    const { seen, ccu } = screen(false);
    ccu(1);
    assert.strictEqual(seen.run, 1);
    ccu(0);
    await wait(900);
    assert.strictEqual(seen.run, 1);
});
test('long(): a short press acts on release', async () => {
    const { seen, ccu } = screen(true);
    ccu(1);
    assert.strictEqual(seen.run, 0, 'nothing on press down');
    await wait(100);
    ccu(0);
    assert.deepStrictEqual([seen.run, seen.long], [1, 0]);
    await wait(900);
    assert.deepStrictEqual([seen.run, seen.long], [1, 0], 'no long() after a release');
});
test('long(): held 800 ms runs long() once, the release runs nothing', async () => {
    const { seen, ccu } = screen(true);
    ccu(1);
    await wait(900);
    assert.deepStrictEqual([seen.run, seen.long], [0, 1]);
    ccu(2);
    ccu(0);
    assert.deepStrictEqual([seen.run, seen.long], [0, 1]);
});
test("long(): the car's long press state runs long() at once", () => {
    const { d, seen, ccu } = screen(true);
    ccu(1);
    ccu(2);
    assert.deepStrictEqual([seen.run, seen.long], [0, 1]);
    ccu(0);
    assert.deepStrictEqual([seen.run, seen.long], [0, 1]);
    assert.strictEqual(d.ccuHold, null);
});
test('long(): a sheet opened while held takes neither', async () => {
    const { d, seen, ccu } = screen(true);
    ccu(1);
    d.sheet = { move() {}, press() {}, back() {} };
    d._paintSheet = () => {}; d._sheetResult = () => {};
    ccu(0);
    assert.deepStrictEqual([seen.run, seen.long], [0, 0]);
});

(async function () {
    let failed = 0;
    for (const t of tests) {
        try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
