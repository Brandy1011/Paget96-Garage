// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's ethanol share from an MHD map (T326, apps/p96_datalog/mhd.js): Off by default, only the few requests
// check() allows, the software list read first and only a known family probed, at most 18 requests that are not reads
// an hour, nothing cleared or sent on stop (F305, T414), only a free identifier is defined, never one someone else
// uses, and a definition the unit forgot is made again with a back-off.
//   node tests/mhd.test.js

const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const H = require(path.join(APP, 'mhd'));
const { APP_ROWS } = require(path.join(APP, 'model'));
const spec = require(path.join(APP, 'app.json'));
const RO = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const SVK = [0x62, 0xF1, 0x01, 0x01, 0x00, 0x05, 0x08, 0x00, 0x00, 0x5D, 0x55, 0x50, 0x3C, 0x05, 0x0D, 0x00, 0x00, 0x84, 0x17];
const PROBE_OK = [0x6F, 0x04, 0x4D, 0x48, 0x44, 0x32, 0x20, 0x31];

/** A fake engine unit: o = { mhd (true), svk, taken: { F303: true }, refuse: {}, active, can }. Records every request. */
function car(o) {
    o = Object.assign({ mhd: true, svk: SVK, taken: {}, active: 85, can: 83 }, o);
    const defined = {}, sent = [];
    const link = {
        probe: async () => { sent.push('2F'); H.check(0x12, 0x2F, [0x04, 0x4D, 0x48, 0x44]); return o.mhd ? PROBE_OK : [0x7F, 0x2F, 0x31]; },
        read: async (did) => {
            sent.push('22 ' + did.toString(16).toUpperCase());
            RO.check(0x12, 0x22, [did >> 8, did & 0xFF], false);
            if (did === 0xF101) return o.svk;
            const k = 'F' + (did & 0xFFF).toString(16).toUpperCase();
            if (o.taken[k]) return [0x62, did >> 8, did & 0xFF, 1, 2, 3];
            if (defined[did] && !o.forgetful) return [0x62, did >> 8, did & 0xFF, o.active, o.can];
            return [0x7F, 0x22, 0x31];
        },
        define: async (slot, fam) => {
            const d = H.defineData(slot, fam); H.check(0x12, 0x2C, d); sent.push('2C 02 ' + slot.toString(16).toUpperCase());
            defined[slot] = true; return [0x6C, 0x02, slot >> 8, slot & 0xFF];
        },
    };
    const h = new H.MhdEthanol({ link: async () => link });
    return { h, sent, defined, o, forget: () => Object.keys(defined).forEach((k) => delete defined[k]) };
}
async function steps(h, n, t0) { let t = t0 || 1000; for (let i = 0; i < n; i++) { await h.step(t); t += 2500; } return t; }

test('the switch is off by default, in the model and in app.json', () => {
    const r = APP_ROWS.filter((x) => x.key === 'mhdEthanol')[0];
    assert.ok(r && r.default === false && r.type === 'bool');
    const s = spec.settings.filter((x) => x.key === 'mhdEthanol')[0];
    assert.ok(s && s.default === false);
});

test('check(): only the probe and define by memory for a known family, only to the engine unit; no clear (F305)', () => {
    assert.ok(H.check(0x12, 0x2F, [0x04, 0x4D, 0x48, 0x44]));
    assert.ok(H.check(0x12, 0x2C, H.defineData(0xF303, '5D55')));
    assert.throws(() => H.check(0x12, 0x2C, [0x03, 0xF3, 0x01]), /mhd/, 'a clear is no longer sent');
    assert.deepStrictEqual(H.defineData(0xF303, '5D55'), [0x02, 0xF3, 0x03, 0x14, 0xB0, 0x00, 0x60, 0xC2, 0x01, 0xB0, 0x00, 0x60, 0xD2, 0x01]);
    const no = [[0x13, 0x2F, [0x04, 0x4D, 0x48, 0x44]], [0x12, 0x2C, [0x03, 0xF3, 0x04]], [0x12, 0x2C, [0x03, 0xF3, 0x03, 0x00]],
        [0x12, 0x2C, [0x02, 0xF3, 0x03, 0x14, 0xB0, 0x00, 0x60, 0xC3, 0x01, 0xB0, 0x00, 0x60, 0xD2, 0x01]], [0x12, 0x2E, [0xF3, 0x03, 0x00]],
        [0x12, 0x2F, [0x60, 0xFD, 0x03]], [0x12, 0x23, [0x14, 0xB0, 0x00, 0x60, 0xC2, 0x01]], [0x12, 0x31, [0x01, 0x0F, 0x06]]];
    no.forEach((x) => assert.throws(() => H.check(x[0], x[1], x[2]), /mhd/));
});

test('parsing: probe, family, share and what the two values say', () => {
    assert.strictEqual(H.parseProbe(PROBE_OK), 'MHD2 1');
    assert.strictEqual(H.parseProbe([0x7F, 0x2F, 0x31]), null);
    assert.strictEqual(H.familyOf(SVK), '5D55');
    // F305: 08 00 00 only in an entry's place counts, not anywhere in the reply; two program entries say nothing
    assert.strictEqual(H.familyOf([0x62, 0xF1, 0x01, 0x01, 0x00, 0x01, 0x0D, 0x08, 0x00, 0x00, 0x5D, 0x55, 0x50, 0x3C]), null, 'not in its place');
    assert.strictEqual(H.familyOf([0x62, 0xF1, 0x01, 0x01, 0x00, 0x02, 0x08, 0x00, 0x00, 0x5D, 0x55, 0x50, 0x3C, 0x05, 0x08, 0x00, 0x00, 0x12, 0x34, 0x01, 0x02, 0x03]), null, 'two program entries');
    assert.deepStrictEqual(H.parseShare([0x62, 0xF3, 0x03, 40, 41], 0xF303), { active: 40, can: 41 });
    assert.strictEqual(H.parseShare([0x62, 0xF3, 0x03, 40, 41, 0], 0xF303), null);     // another definition's length
    assert.strictEqual(H.parseShare([0x62, 0xF3, 0x01, 40, 41], 0xF303), null);
    assert.strictEqual(H.verdict({ active: 0, can: 30 }), 'noflex');
    assert.strictEqual(H.verdict({ active: 20, can: 30 }), 'blending');
    assert.strictEqual(H.verdict({ active: 29, can: 30 }), 'ok');
});

test('an MHD unit: the software list first, then the probe, defines F303, reads both shares; stop sends nothing (F305)', async () => {
    const c = car();
    const t = await steps(c.h, 6);
    const v = c.h.view(t - 2500);
    assert.strictEqual(v.can, 83); assert.strictEqual(v.active, 85); assert.strictEqual(v.verdict, 'ok');
    assert.deepStrictEqual(c.sent.slice(0, 2), ['22 F101', '2F'], 'the list before the probe');
    assert.ok(c.sent.indexOf('2C 02 F303') >= 0);
    const n = c.sent.length;
    await c.h.stop();
    assert.strictEqual(c.sent.length, n, 'nothing sent on stop');
    assert.ok(c.defined[0xF303], 'the definition stays until the ignition goes off');
    // shown again: read at once, no second definition
    await steps(c.h, 2, t + 60000);
    assert.strictEqual(c.sent.filter((x) => x === '2C 02 F303').length, 1);
    assert.strictEqual(c.h.view(t + 60000).can, 83);
});

test('an identifier someone else uses is never defined or cleared: F301 is taken instead', async () => {
    const c = car({ taken: { F303: true } });
    await steps(c.h, 6);
    assert.ok(c.sent.indexOf('2C 02 F303') < 0 && c.sent.indexOf('2C 02 F301') >= 0);
    await c.h.stop();
    assert.ok(!c.sent.some((x) => /^2C 03/.test(x)));
});

test('both taken: nothing defined, it waits', async () => {
    const c = car({ taken: { F303: true, F301: true } });
    await steps(c.h, 8);
    assert.ok(!c.sent.some((s) => /^2C/.test(s)));
    assert.strictEqual(c.h.state, 'busy');
});

test('a stock unit of a known family is probed once in 10 minutes; an unknown family is never probed (F305)', async () => {
    const a = car({ mhd: false });
    let t = 1000;
    for (let i = 0; i < 250; i++) { await a.h.step(t); t += 2500; }       // a little over ten minutes
    assert.strictEqual(a.h.state, 'nomhd');
    assert.strictEqual(a.sent.filter((x) => x === '2F').length, 2, 'at the start and after 10 minutes');
    assert.ok(!a.sent.some((s) => /^2C|^22 F3/.test(s)));
    const svk = SVK.slice(); svk[9] = 0x12; svk[10] = 0x34;
    const b = car({ svk });
    await steps(b.h, 6);
    assert.strictEqual(b.h.state, 'unsupported');
    assert.ok(!b.sent.some((s) => /^2C|^2F/.test(s)), 'no probe, no definition: ' + b.sent.join(', '));
    // no software list at all: no probe either
    const n = car({ svk: [0x7F, 0x22, 0x31] });
    await steps(n.h, 6);
    assert.ok(!n.sent.some((s) => /^2C|^2F/.test(s)));
});

test('one hourly cap for every request that is not a read: at most 18, then it waits (F305)', async () => {
    const c = car({ forgetful: true });
    let t = 1000;
    for (let i = 0; i < 4000; i++) { await c.h.step(t); t += 500; }        // a little over half an hour
    const nonRead = c.sent.filter((x) => /^2C|^2F/.test(x)).length;
    assert.strictEqual(nonRead, H.CAP_N, 'capped at ' + H.CAP_N + ', sent ' + nonRead);
    assert.strictEqual(c.h.view(t).state, 'capped');
    for (let i = 0; i < 4000; i++) { await c.h.step(t); t += 1000; }       // past the hour of the first
    const later = c.sent.filter((x) => /^2C|^2F/.test(x)).length;
    assert.ok(later > H.CAP_N && later <= 2 * H.CAP_N, 'the next hour allows more, never above the cap: ' + later);
});

test('one "not defined" reply is not believed: free only when it says so twice in a row (F305)', async () => {
    const c = car();
    let t = 1000;
    await c.h.step(t);                     // the list
    await c.h.step(t += 2500);             // the probe
    await c.h.step(t += 2500);             // 22 F3 03: not defined, once
    assert.strictEqual(c.h.state, 'slot');
    await c.h.step(t += 10);               // twice
    assert.strictEqual(c.h.state, 'define');
});

test('a definition the unit keeps forgetting is made again 3 times at once, then with a back-off', async () => {
    const c = car({ forgetful: true });
    let t = 1000;
    for (let i = 0; i < 40; i++) { await c.h.step(t); t += 10; if (c.h.next > t) break; }
    assert.strictEqual(c.sent.filter((s) => s === '2C 02 F303').length, 4);
    assert.ok(c.h.next >= t - 10 + 5000 - 50, 'waits 5 s');
});

test('a good read after an ignition cycle starts the count again', async () => {
    const c = car();
    let t = await steps(c.h, 5);
    for (let i = 0; i < 5; i++) { c.forget(); t = await steps(c.h, 4, t); }
    assert.strictEqual(c.h.view(t - 2500).can, 83);
    assert.strictEqual(c.h.again, 0);
});

test('F372: an engine unit the kit link holds back is woken, at once, then after 2, 4, 8, 16, 16 s; an answer starts again', () => {
    // the kit's own silent() and wake() on a bare object: 5 misses in a row and the unit is skipped until woken
    const P = RO.ReadOnlyDiag.prototype, ro = { misses: {}, silentAfter: 5, silent: P.silent, wake: P.wake }, w = { at: 0, gap: 0 };
    assert.strictEqual(H.mayAsk(ro, w, 0), true);                // answering: asked, nothing woken
    assert.strictEqual(w.gap, 0);
    const quiet = () => { ro.misses[H.ECU] = 5; assert.strictEqual(ro.silent(H.ECU), true); };
    quiet();
    assert.strictEqual(H.mayAsk(ro, w, 1000), true);             // the first time at once
    assert.strictEqual(ro.silent(H.ECU), false);
    const woke = [];
    for (let t = 1100; t < 60000; t += 100) { quiet(); if (H.mayAsk(ro, w, t)) woke.push(t); }
    assert.deepStrictEqual(woke, [3000, 7000, 15000, 31000, 47000]);
    H.heard(w);
    quiet();
    assert.strictEqual(H.mayAsk(ro, w, 60000), true);            // answered once: at once again
    assert.strictEqual(w.gap, 2000);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all ' + tests.length + ' passed');
})();
