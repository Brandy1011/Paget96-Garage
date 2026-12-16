// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's Compare page (T201 Signal Hunter, T308 body controller finder): the developer page, off by default,
 * listening and service 22 reads only. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_hunter.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const HT = require(path.join(APP, 'hunter'));
const M = require(path.join(APP, 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

t('leaves: an object to its fields, a plain value as is', () => {
    assert.deepStrictEqual(HT.leaves({ a: 1, b: { c: 'x', d: [true] } }), { a: 1, 'b.c': 'x', 'b.d.0': true });
    assert.deepStrictEqual(HT.leaves(5), { '': 5 });
});
t('Signal Hunter: the first 10 s are noise; a mark lists what changed 25 s before to 15 s after, the noise left out', () => {
    const h = new HT.Hunter(), t0 = 1000000;
    h.feed('X.a', 1, t0);                                    // not running: nothing kept
    assert.strictEqual(h.fields(), 0);
    h.run(t0);
    h.feed('Svc.fan', { rpm: 100, on: true }, t0 + 100);
    h.feed('Svc.light', 'AUTO', t0 + 100);
    h.feed('Svc.fan', { rpm: 120, on: true }, t0 + 3000);   // changes while quiet: noise
    assert.ok(h.quiet(t0 + 5000));
    assert.strictEqual(h.mark(t0 + 5000), false, 'no mark while learning the noise');
    h.feed('Svc.fan', { rpm: 140, on: true }, t0 + 30000);
    h.feed('Svc.light', 'OFF', t0 + 39000);
    assert.ok(h.mark(t0 + 40000));
    const c = h.changes(t0 + 40000, t0 + 41000);
    assert.deepStrictEqual(c.list.map((x) => x.key), ['Svc.light']);
    assert.strictEqual(c.list[0].from, 'AUTO');
    assert.strictEqual(c.list[0].to, 'OFF');
    assert.strictEqual(c.list[0].at, -1000);
    assert.ok(c.waiting);
    assert.strictEqual(h.noiseCount(), 1);
    // a field that went and came back in the window is not what switched
    h.feed('Svc.light', 'AUTO', t0 + 42000);
    assert.strictEqual(h.changes(t0 + 40000, t0 + 60000).list.length, 0);
    assert.strictEqual(h.changes(t0 + 40000, t0 + 60000).waiting, false);
});
t('Learn: eight a batch through 4000 to 4FFF and D000 to EFFF, D071 never asked, resumable, a silent unit left out', () => {
    const st = HT.newLearn();
    const b = HT.learnNext(st);
    assert.strictEqual(b.unit, 0x40);
    assert.deepStrictEqual(b.ids, [0x4000, 0x4001, 0x4002, 0x4003, 0x4004, 0x4005, 0x4006, 0x4007]);
    // a positive reply: the singles decide which are kept
    HT.learnBatch(st, b, [0x62, 0x40, 0x03, 1], { 0x4003: [0x62, 0x40, 0x03, 1], 0x4004: [0x7F, 0x22, 0x31] });
    assert.deepStrictEqual(st.found[0x40], [0x4003]);
    assert.strictEqual(st.next, 0x4008);
    // jump from the end of the first range into the second; D071 skipped
    st.next = 0x4FFC;
    const b2 = HT.learnNext(st);
    assert.deepStrictEqual(b2.ids, [0x4FFC, 0x4FFD, 0x4FFE, 0x4FFF, 0xD000, 0xD001, 0xD002, 0xD003]);
    st.next = 0xD06E;
    const b3 = HT.learnNext(st);
    assert.ok(b3.ids.indexOf(0xD071) < 0 && b3.ids.indexOf(0xD072) >= 0, b3.ids.map((x) => x.toString(16)).join(','));
    // three silences: the unit is left out and the next one starts
    for (let i = 0; i < 3; i++) HT.learnBatch(st, HT.learnNext(st), null, null);
    assert.deepStrictEqual(st.absent, [0x40]);
    assert.strictEqual(HT.learnNext(st).unit, 0x6D);
    assert.ok(HT.learnProgress(st) > 0.24 && HT.learnProgress(st) < 0.26, String(HT.learnProgress(st)));
    assert.strictEqual(HT.learnedCount(st), 1);
    // the round reads the LIN modules and what was found
    assert.deepStrictEqual(HT.pollPlan(st), [{ unit: 0x40, dids: [0xDA5F, 0xE3D1, 0x4003] }]);
    // every batch of a whole run stays inside the ranges and never holds D071
    const all = HT.newLearn();
    let k = 0, bb;
    while ((bb = HT.learnNext(all)) && k < 100000) {
        bb.ids.forEach((d) => assert.ok(d !== 0xD071 && HT.LEARN_RANGES.some((r) => d >= r[0] && d <= r[1])));
        HT.learnBatch(all, bb, [0x7F, 0x22, 0x31], null);
        k++;
    }
    assert.ok(all.done);
    assert.strictEqual(all.asked, (HT.rangeTotal() - 1) * HT.LEARN_UNITS.length);
});
t('snapshots: constant within ON, constant within OFF, different between them', () => {
    const got = (a, b) => ({ 0x40: { 0x4A12: [0x62, 0x4A, 0x12, a], 0x4A13: [0x62, 0x4A, 0x13, b] } });
    const on = [HT.snapshot(got(1, 5)), HT.snapshot(got(1, 6))], off = [HT.snapshot(got(0, 5)), HT.snapshot(got(0, 7))];
    assert.deepStrictEqual(HT.compare({ on: on, off: off }), [{ key: '40:4A12', on: '01', off: '00' }]);
    assert.strictEqual(HT.compare({ on: on.slice(0, 1), off: off }), null, 'two of each first');
});
t('read only: hunter.js sends nothing itself; main reads only through the link\'s reads; the page only when Settings turned it on', () => {
    const src = fs.readFileSync(path.join(APP, 'hunter.js'), 'utf8');
    assert.ok(!/require\(|physical\(|0x2E|0x31, 0x01/.test(src));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const block = main.slice(main.indexOf('const finder = '), main.indexOf('const hunterView'));
    assert.ok(/link\.readMany\(b\.unit, b\.ids\)/.test(block) && !/_send|grant|physical/.test(block));
    assert.ok(M.pagesFor({ faults: true }, {}).indexOf(M.HUNTER_PAGE) < 0);
    assert.ok(M.pagesFor({ faults: true }, { dev: true }).indexOf(M.HUNTER_PAGE) >= 0);
    const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(app.settings.find((s) => s.key === 'devPage').default, 'off');
});
t('page: the demo draws both cards', () => {
    const VIEW = require(path.join(APP, 'view'));
    const texts = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (x) => { texts.push(String(x)); return String(x).length * 8; };
        if (k === 'textWidth') return (x, size) => String(x).length * (size || 16) * 0.5;
        return () => 0;
    } });
    const S = { demo: true, dev: true, caps: M.ALL_CAPS, hunter: HT.demo(Date.now()), values: {}, cards: [], score: {} };
    VIEW.draw(cv, S, { page: M.HUNTER_PAGE, mode: 'main', values: {} }, new Proxy({}, { get: () => () => {} }), 0);
    ['Stop', 'Mark', 'ClimateMaster.statusSeatHeatingDriver.level', '0 to 2', 'Differs between ON and OFF', '40:4A12', 'ON 01'].forEach((w) => assert.ok(texts.indexOf(w) >= 0, w + ' in ' + texts.join(' | ')));
    assert.strictEqual(VIEW.TABS[M.HUNTER_PAGE], 'Compare');
});

console.log((n - failed) + ' of ' + n + ' passed');
if (failed) process.exit(1);
