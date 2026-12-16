// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A physical request with no accept() of its own takes only its own answer (kit/runtime/diag.js, F251): another
// app's reply from the same unit (another identifier, another service) is skipped, a refusal of this service ends it.
//   node tests/kit_diag_default_accept.test.js
const assert = require('assert');
const path = require('path');
const { Diag } = require(path.join(__dirname, '..', 'kit', 'runtime', 'diag'));

const quiet = { info() {}, warn() {} };
const frame = (ecu, uds) => ({ udsResponse: [0, 0, 0, 0, 0, 0, ecu, 0, 0].concat(uds), errorCode: 'NO_ERROR' });
/** A pretend head unit: after the request is taken it sends each of replies(q) in turn, 5 ms apart. */
function pretend(replies) {
    const s = { listeners: [],
        proxy: () => Promise.resolve({}),
        onAvailable(p, fn) { fn(true); return Promise.resolve(); },
        on(p, name, fn) { s.listeners.push(fn); return Promise.resolve(); },
        call(p, name, q) {
            replies(q).forEach((v, i) => setTimeout(() => s.listeners.forEach((fn) => fn(v)), 5 * (i + 1)));
            return Promise.resolve('NO_ERROR');
        },
    };
    return s;
}
async function link(s) { const d = new Diag(s, quiet); await d.init(); d.quiet = true; d.sleep.now = () => Date.now() + 1e9; return d; }

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('another identifier from the same unit is not the answer', async () => {
    const d = await link(pretend((q) => [frame(0x12, [0x62, 0xF4, 0x70, 9]), frame(0x12, [0x62, 0x58, 0x53, 1, 2])]));
    assert.deepStrictEqual(await d.physical(0x12, 0x22, [0x58, 0x53], 1000), [0x62, 0x58, 0x53, 1, 2]);
});
test('another service answer or refusal from the same unit is not the answer', async () => {
    const d = await link(pretend(() => [frame(0x12, [0x41, 0x0C, 1, 2]), frame(0x12, [0x7F, 0x01, 0x12]), frame(0x12, [0x62, 0x58, 0x53, 7])]));
    assert.deepStrictEqual(await d.physical(0x12, 0x22, [0x58, 0x53], 1000), [0x62, 0x58, 0x53, 7]);
});
test('a refusal of this service is the answer', async () => {
    const d = await link(pretend(() => [frame(0x12, [0x7F, 0x22, 0x31])]));
    assert.deepStrictEqual(await d.physical(0x12, 0x22, [0x58, 0x53], 1000), [0x7F, 0x22, 0x31]);
});
test('only foreign replies: the request waits out its timeout with no answer', async () => {
    const d = await link(pretend(() => [frame(0x12, [0x62, 0xF4, 0x70, 9])]));
    assert.strictEqual(await d.physical(0x12, 0x22, [0x58, 0x53], 200), null);
});
test('an accept() of the caller still wins', async () => {
    const d = await link(pretend(() => [frame(0x12, [0x62, 0xF4, 0x70, 9])]));
    assert.deepStrictEqual(await d.physical(0x12, 0x22, [0x58, 0x53], 1000, () => true), [0x62, 0xF4, 0x70, 9]);
});

(async function () {
    let n = 0;
    for (const [name, fn] of tests) {
        try { await fn(); n++; } catch (e) { console.error('FAIL ' + name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
    }
    console.log(n + '/' + tests.length + ' passed');
})();
