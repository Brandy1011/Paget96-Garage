// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The warm-up settled rule and the turbo cool-down advice in lib/warmup.js (T226, T421; owner Q88: keep our limits,
// take the settled rule and the cool-down timer).
//   node tests/warmup_rules.test.js
const assert = require('assert');
const W = require('../lib/warmup');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

/** Feeds a tracker once a second from t0 for n seconds with values from fn(second). */
function run(tr, t0, n, fn) { for (let s = 0; s <= n; s++) tr.feed(t0 + s * 1000, fn(s)); return t0 + n * 1000; }

test('limits unchanged: cold petrol 4500, diesel 3000, warm the redline', () => {
    assert.strictEqual(W.state({ oil: 20, gearbox: 20, redline: 7000 }).rpm, 4500);
    assert.strictEqual(W.state({ oil: 20, gearbox: 20, redline: 5000, fuel: 'diesel' }).rpm, 3000);
    assert.strictEqual(W.state({ oil: 95, gearbox: 70, coolant: 90, redline: 7000 }).rpm, 7000);
});

test('a gearbox that stops rising within 15 C of its mark counts as warm', () => {
    const tr = W.tracker();
    run(tr, 0, 90, () => ({ oil: 95, coolant: 85, gearbox: 50 }));
    assert.deepStrictEqual(tr.settled(), { coolant: true, gearbox: true });
    const st = W.state({ oil: 95, coolant: 85, gearbox: 50, redline: 7000, settled: tr.settled() });
    assert.strictEqual(st.rpm, 7000);
    assert.strictEqual(st.parts.gearbox.settled, true);
    assert.strictEqual(st.warm, true);
    assert.strictEqual(tr.eta().gearbox, 0);
});

test('a gearbox still rising, or one more than 15 C under its mark, does not settle', () => {
    const rising = W.tracker();
    run(rising, 0, 90, (s) => ({ gearbox: 46 + s * 0.05 }));          // 3 C a minute
    assert.strictEqual(rising.settled().gearbox, false);
    const cold = W.tracker();
    run(cold, 0, 120, () => ({ gearbox: 40 }));
    assert.strictEqual(cold.settled().gearbox, false);
    const early = W.tracker();
    run(early, 0, 30, () => ({ gearbox: 50 }));                         // under a minute of readings
    assert.strictEqual(early.settled().gearbox, false);
});

test('the engine oil never settles: it must reach its mark', () => {
    const st = W.state({ oil: 80, coolant: 75, gearbox: 50, redline: 7000, settled: { coolant: true, gearbox: true, oil: true } });
    assert.ok(st.rpm < 7000);
    assert.strictEqual(st.by, 'oil');
    assert.strictEqual(st.parts.oil.settled, undefined);
});

test('with no oil value a settled coolant does not lift the cold limit', () => {
    const st = W.state({ coolant: 70, redline: 7000, settled: { coolant: true } });
    assert.strictEqual(st.rpm, 4500);
    assert.strictEqual(st.by, 'coolant');
});

test('settled stays through the 3 C band and clears below it', () => {
    const tr = W.tracker();
    let t = run(tr, 0, 90, () => ({ gearbox: 50 }));
    assert.strictEqual(tr.settled().gearbox, true);
    t = run(tr, t + 1000, 5, () => ({ gearbox: 43 }));                  // 17 C under, inside 15 + 3
    assert.strictEqual(tr.settled().gearbox, true);
    run(tr, t + 1000, 5, () => ({ gearbox: 41 }));                      // 19 C under
    assert.strictEqual(tr.settled().gearbox, false);
    tr.reset();
    assert.deepStrictEqual(tr.settled(), { coolant: false, gearbox: false });
});

/** Feeds a cool-down once a second for n seconds. */
function cool(c, t0, n, v) { for (let s = 1; s <= n; s++) c.feed(t0 + s * 1000, v); return t0 + n * 1000; }

test('cool-down: under 8 s of hard use gives no advice', () => {
    const c = W.cooldown();
    let t = cool(c, 0, 1, { rpm: 900 });
    t = cool(c, t, 6, { rpm: 5000 });
    cool(c, t, 3, { rpm: 900 });
    assert.strictEqual(c.left(), 0);
});

test('cool-down: 30 s + 3 s per hard second, counted down while gentle', () => {
    const c = W.cooldown();
    let t = cool(c, 0, 1, { rpm: 900 });
    t = cool(c, t, 10, { rpm: 3000, kw: 120 });                         // 10 s hard by power
    assert.strictEqual(c.left(), 60);
    t = cool(c, t, 20, { rpm: 900, kw: 5 });
    assert.strictEqual(c.left(), 40);
    t = cool(c, t, 10, { rpm: 3200, kw: 50 });                          // neither hard nor gentle: holds
    assert.strictEqual(c.left(), 40);
    cool(c, t, 45, { rpm: 900, kw: 5 });
    assert.strictEqual(c.left(), 0);
});

test('cool-down: at most 180 s; boost alone is hard use', () => {
    const c = W.cooldown();
    const t = cool(c, 0, 1, { rpm: 2000 });
    cool(c, t, 120, { rpm: 3000, boost: 1.2 });
    assert.strictEqual(c.left(), 180);
});

test('cool-down: engine off holds the advice, 15 minutes off clears it, a short rpm gap is no stop', () => {
    const c = W.cooldown();
    let t = cool(c, 0, 1, { rpm: 900 });
    t = cool(c, t, 10, { rpm: 5000 });
    assert.strictEqual(c.left(), 60);
    t = cool(c, t, 2, { rpm: null });                                   // under 3 s without a value
    t = cool(c, t, 5, { rpm: 900 });
    assert.strictEqual(c.left(), 55);
    t = cool(c, t, 60, { rpm: 0 });                                     // off a minute: holds
    assert.strictEqual(c.left(), 55);
    t = cool(c, t, 15 * 60, { rpm: 0 });
    assert.strictEqual(c.left(), 0);
    const d = W.cooldown();
    let u = cool(d, 0, 1, { rpm: 900 });
    u = cool(d, u, 10, { rpm: 5000 });
    d.feed(u + 16 * 60000, { rpm: 800 });                               // app back after a long stop
    assert.strictEqual(d.left(), 0);
});

test('new hard use starts the countdown again', () => {
    const c = W.cooldown();
    let t = cool(c, 0, 1, { rpm: 900 });
    t = cool(c, t, 10, { rpm: 5000 });
    t = cool(c, t, 30, { rpm: 900 });
    assert.strictEqual(c.left(), 30);
    cool(c, t, 10, { rpm: 5000 });
    assert.strictEqual(c.left(), 90);
});

test('the numbers are ours, marked so, not BMW figures', () => {
    const src = require('fs').readFileSync(require.resolve('../lib/warmup'), 'utf8');
    assert.ok(/not BMW figures/.test(src));
    assert.strictEqual(W.COOL.maxS, 180);
    assert.strictEqual(W.SETTLE_BAND, 15);
});
