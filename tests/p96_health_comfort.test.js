// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's Comfort page (T380, T376): seat and wheel heating, the DPF's last regenerations and the remote start
 * check, read only. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_comfort.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const CF = require(path.join(APP, 'comfort'));
const M = require(path.join(APP, 'model'));
const DL = require(path.join(APP, 'diaglink'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
const reply = (did, bytes) => [0x62, did >> 8, did & 0xFF].concat(bytes);

t('seat D714: level, temperatures and power; invalid bytes are no value; a short answer is partial', () => {
    assert.deepStrictEqual(CF.seat(reply(0xD714, [2, 34, 55, 31, 40, 0, 0, 0])), { level: 2, cushion: 34, cushionPwm: 55, back: 31, backPwm: 40, partial: false });
    const s = CF.seat(reply(0xD714, [255, 0x80, 255, 0xF6, 101]));
    assert.deepStrictEqual(s, { level: null, cushion: null, cushionPwm: null, back: -10, backPwm: null, partial: true });
    assert.strictEqual(CF.seat([0x7F, 0x22, 0x31]), null);
    assert.strictEqual(CF.seat(reply(0xD8DB, [1, 2, 3])), null, 'another identifier is not a seat');
});
t('climate D8DB: bytes 19 and 20 the seats, 21 and 22 ventilation; under 21 bytes no value', () => {
    const d = new Array(28).fill(0); d[19] = 3; d[20] = 255; d[21] = 1; d[22] = 0;
    assert.deepStrictEqual(CF.climateSeats(reply(0xD8DB, d)), { left: 3, right: null, ventLeft: 1, ventRight: 0, partial: false });
    assert.strictEqual(CF.climateSeats(reply(0xD8DB, new Array(20).fill(0))), null);
});
t('wheel D074: raw, and marked when it changed since the last read', () => {
    const a = CF.wheel(reply(0xD074, [1, 0, 0x2C]), null);
    assert.deepStrictEqual(a, { raw: '01 00 2C', changed: false });
    assert.strictEqual(CF.wheel(reply(0xD074, [0, 0, 0]), a).changed, true);
    assert.strictEqual(CF.wheel(reply(0xD074, [1, 0, 0x2C]), a).changed, false);
});
t('DPF 44D1 to 44D5: 4 bytes of metres each to km, other lengths and sentinels no value, gaps newest first', () => {
    const got = {};
    [84210000, 83530000, 0, 0xFFFFFFFF, 81490000].forEach((m, i) => { got[CF.DPF_DIDS[i]] = reply(CF.DPF_DIDS[i], [(m >>> 24) & 255, (m >> 16) & 255, (m >> 8) & 255, m & 255]); });
    got[0x44D2] = reply(0x44D2, [0, 0x7F, 0x75]);       // 3 bytes: not the layout
    const d = CF.dpf(got);
    assert.deepStrictEqual(d.km, [84210, null, null, null, 81490]);
    assert.ok(d.any);
    assert.deepStrictEqual(CF.dpfGaps(d.km), [2720]);
    assert.strictEqual(CF.dpf({}).any, false);
});
t('remote start: COMMUNICATION ERROR, NOT ENABLED, ADVERTISED, NOT SUPPORTED, NOT CHECKED', () => {
    assert.strictEqual(CF.remote(null, null).verdict, 'NOT CHECKED');
    assert.strictEqual(CF.remote({}, null).verdict, 'COMMUNICATION ERROR');
    const id = reply(0xF150, [0x0F, 0x28, 0x30]);
    const base = () => ({ [CF.BDC]: { [CF.IDENT_DID]: id }, [CF.CLIMATE]: { [CF.IDENT_DID]: id } });
    const adv = base(); adv[CF.CLIMATE][CF.RES_DID] = reply(0xE410, [1]);
    assert.strictEqual(CF.remote(adv, []).verdict, 'ADVERTISED');
    const units = [{ addr: 0x40, dtcs: [{ code: '031181' }] }, { addr: 0x12, dtcs: [{ code: '33c600' }] }];
    const ne = CF.remote(adv, units);
    assert.strictEqual(ne.verdict, 'NOT ENABLED');
    assert.deepStrictEqual(ne.codes.map((c) => c.code), ['031181', '33C600']);
    const ns = base(); ns[CF.CLIMATE][CF.RES_DID] = [0x7F, 0x22, 0x31];
    assert.strictEqual(CF.remote(ns, []).verdict, 'NOT SUPPORTED');
    assert.strictEqual(CF.remote(base(), []).verdict, 'NOT CHECKED');
    // a fault of another unit with the same code does not count
    assert.strictEqual(CF.remote(adv, [{ addr: 0x78, dtcs: [{ code: '031181' }] }]).verdict, 'ADVERTISED');
});
t('read only: every identifier asked is a 22 read the link allows; D071 never; nothing but 22 in comfort.js', () => {
    assert.ok(CF.planIsReadOnly());
    // service 22 is never one of the link's writes: a write of it throws there
    assert.throws(() => DL.check(0x40, 0x22, [0xD0, 0x74], false, true));
    const all = [].concat.apply([], CF.PLAN.map((p) => p.dids));
    assert.ok(all.indexOf(0xD071) < 0);
    const src = fs.readFileSync(path.join(APP, 'comfort.js'), 'utf8');
    assert.ok(!/0x2E|grant\(|clearFaults|physical\(|require\(/.test(src), 'comfort.js sends nothing itself');
    // the first round asks everything, the later ones only the heating
    assert.strictEqual(CF.round(true).reduce((k, p) => k + p.dids.length, 0), all.length);
    assert.deepStrictEqual(CF.round(false).map((p) => p.addr), [CF.SEAT_L, CF.SEAT_R, CF.CLIMATE, CF.BDC]);
});
t('merge: a reply that did not come keeps the one before', () => {
    let g = CF.merge(null, 0x6D, { 0xD714: [0x62, 0xD7, 0x14, 1] });
    g = CF.merge(g, 0x6D, { 0xD714: null });
    assert.deepStrictEqual(g[0x6D][0xD714], [0x62, 0xD7, 0x14, 1]);
});
t('page: listed only with the diagnostic link; nothing asked before Read; the demo draws every card', () => {
    assert.ok(M.pagesFor({ faults: true }, {}).indexOf(M.COMFORT_PAGE) >= 0);
    assert.ok(M.pagesFor({}, {}).indexOf(M.COMFORT_PAGE) < 0);
    const s = CF.summary(null, null, null);
    assert.strictEqual(s.asked, false);
    assert.strictEqual(s.remote.verdict, 'NOT CHECKED');
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/V\.page === M\.COMFORT_PAGE && comfort\.on/.test(main), 'reads only after Read was tapped, while the page is shown');
    const VIEW = require(path.join(APP, 'view'));
    const texts = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (x) => { texts.push(String(x)); return String(x).length * 8; };
        if (k === 'textWidth') return (x, size) => String(x).length * (size || 16) * 0.5;
        return () => 0;
    } });
    const S = { demo: true, caps: M.ALL_CAPS, comfort: CF.demo(), values: {}, cards: [], score: {} };
    VIEW.draw(cv, S, { page: M.COMFORT_PAGE, mode: 'main', values: {} }, new Proxy({}, { get: () => () => {} }), 0);
    ['Seat module, left 0x6D', '22 D714', 'Left seat', 'Steering wheel', '84 210 km', 'ADVERTISED', 'Level 2', 'Off'].forEach((w) => assert.ok(texts.indexOf(w) >= 0, w + ' in ' + texts.join(' | ')));
    assert.strictEqual(VIEW.TABS[M.COMFORT_PAGE], 'This car');
});

t('a seat module that refuses is unknown, not missing (T729, F268)', () => {
    const got = { 0x6D: { 0xD714: [0x7F, 0x22, 0x25] }, 0x6E: { 0xD714: null } };
    const s = CF.summary(got, null, null);
    assert.strictEqual(s.seats.left, null);
    assert.strictEqual(s.refused.left, 0x25);
    assert.strictEqual(s.refused.right, null);
    const VIEW = require(path.join(APP, 'view'));
    const texts = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (x) => { texts.push(String(x)); return String(x).length * 8; };
        if (k === 'textWidth') return (x, size) => String(x).length * (size || 16) * 0.5;
        return () => 0;
    } });
    const S = { demo: false, caps: M.ALL_CAPS, comfort: s, values: {}, cards: [], score: {} };
    VIEW.draw(cv, S, { page: M.COMFORT_PAGE, mode: 'main', values: {} }, new Proxy({}, { get: () => () => {} }), 0);
    assert.ok(texts.some((x) => /refused \(code 25\), not proof it is missing/.test(x)), texts.join(' | '));
    assert.ok(texts.indexOf('no answer from its unit') >= 0, 'the silent right seat says no answer');
});

console.log((n - failed) + ' of ' + n + ' passed');
if (failed) process.exit(1);
