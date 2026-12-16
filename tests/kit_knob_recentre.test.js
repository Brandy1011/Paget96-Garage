// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The knob's counter across a re-centre (kit/runtime/display.js _ccu, F235): the head unit re-centres the counter when
 * the car wakes or the display goes on, and the first message after it reads as a jump of thousands of detents. That
 * jump must not move the focus; the next real turn moves it by one, the 16-bit wrap counts as one detent.
 *
 *   node tests/kit_knob_recentre.test.js
 */
const assert = require('assert');
const path = require('path');
const { Display } = require(path.join(__dirname, '..', 'kit', 'runtime', 'display'));

/** A display with five page targets; { d, at(), knob(k, from) }. */
function screen() {
    const ring = [0, 1, 2, 3, 4].map((i) => ({ k: 'tgt:' + i, tgt: { key: String(i), x: 0, y: 0, w: 10, h: 10, run() {} } }));
    const d = Object.create(Display.prototype);
    Object.assign(d, {
        ccuLast: null, ccuCarLast: null, ccuHold: null, sheet: null, tabInfo: null, gpu: null, focusKey: 'tgt:2',
        tickHandlers: [], log: { error: () => {}, info: () => {} },
        _ring: () => ring, _tabList: () => ({ tabs: [], sel: -1, settings: -1 }), _press: () => {}, _repaint: () => {},
        _focus(p) { this.focusKey = p ? p.k : null; }, own: () => true,
    });
    const knob = (k, from) => d._ccu({ frontRotaryEncoderOperation: k, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 }, from);
    return { d, at: () => d.focusKey, knob };
}

let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); } };

test('the first message sets the counter, it does not turn', () => {
    const { at, knob } = screen();
    knob(1234);
    assert.strictEqual(at(), 'tgt:2');
});
for (const [from, to] of [[0, 32767], [100, 65000], [32767, 0], [5, 40000]]) {
    test('a re-centre from ' + from + ' to ' + to + ' does not move the focus, the next turn moves it by one', () => {
        const { at, knob } = screen();
        knob(from);
        knob(to);
        assert.strictEqual(at(), 'tgt:2', 'moved by the jump');
        knob((to + 1) & 0xffff);
        assert.strictEqual(at(), 'tgt:3');
    });
}
test('the 16-bit wrap is one detent each way', () => {
    const { at, knob } = screen();
    knob(65535); knob(0);
    assert.strictEqual(at(), 'tgt:3');
    knob(65535);
    assert.strictEqual(at(), 'tgt:2');
});
test("the car's messages keep their own counter beside the renderer's", () => {
    const { at, knob } = screen();
    knob(10); knob(30000, 'car');
    knob(11);
    assert.strictEqual(at(), 'tgt:3');
    knob(30001, 'car');
    assert.strictEqual(at(), 'tgt:4');
});
console.log('done, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
