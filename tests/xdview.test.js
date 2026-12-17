// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's xDrive page (xdview.js, owner 2026-12-10): only a car whose transfer case answers gets the page, a yes is
// kept across starts and never taken back by a missed read, nothing is read while the page is hidden, and it only reads.
//   node tests/xdview.test.js

const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const XV = require(path.join(APP, 'xdview'));
const { check } = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const ID = (hex) => [0x62, 0xF1, 0x50, 0x00].concat(hex.match(/../g).map((h) => parseInt(h, 16)));

/** A fake car: o: { vtg: '0F2A10' | null (no answer), dsc, lmv (1), record } */
function rig(o) {
    o = o || {};
    let t = 1000;
    const asked = [], saved = { v: o.record || null };
    const link = {
        available: true,
        read: (target, did) => {
            check(target, 0x22, [did >> 8, did & 0xFF], false);   // the kit's read-only rule: a 22 read, nothing else
            asked.push(target.toString(16) + ':' + did.toString(16));
            if (target === XV.VTG && did === 0xDB32) return Promise.resolve(o.db32 ? o.db32() : null);
            if (target === XV.VTG) return Promise.resolve(o.vtg ? ID(o.vtg) : null);
            if (did === 0xF150) return Promise.resolve(o.dsc ? ID(o.dsc) : null);
            if (did !== 0xDBE1) return Promise.resolve(o.more && o.more[did] ? o.more[did]() : null);   // T449's reads
            return Promise.resolve([0x62, 0xDB, 0xE1, o.lmv === undefined ? 1 : o.lmv]);
        },
    };
    const x = new XV.XDriveView({ link: () => Promise.resolve(link), now: () => t, start: t,
        record: { get: () => saved.v, set: (r) => { saved.v = r; } } });
    return { x, asked, saved, at: (ms) => { t = ms; }, now: () => t };
}

test('nothing is asked before the first check is due', async () => {
    const r = rig({ vtg: '0F2A10' });
    await r.x.detect();
    assert.strictEqual(r.asked.length, 0);
    assert.strictEqual(r.x.view().has, null);
});

test('a transfer case that answers is xDrive, and the yes is kept', async () => {
    const r = rig({ vtg: '0F2A10' });
    r.at(1000 + XV.FIRST_MS);
    await r.x.detect();
    assert.strictEqual(r.x.view().has, true);
    assert.strictEqual(r.x.view().vtg, '0F2A10');
    assert.deepStrictEqual(r.saved.v, { has: true, vtg: '0F2A10' });
    await r.x.detect();
    assert.strictEqual(r.asked.length, 1, 'settled: not asked again this start');
});

test('a rear wheel drive car: three checks without an answer, a minute apart, hide the page', async () => {
    const r = rig({ vtg: null });
    let t = 1000 + XV.FIRST_MS;
    for (let i = 0; i < XV.NO_ANSWERS; i++) { r.at(t); await r.x.detect(); t += XV.AGAIN_MS; }
    assert.strictEqual(r.x.view().has, false);
    assert.strictEqual(r.asked.length, XV.NO_ANSWERS);
    assert.strictEqual(r.saved.v, null, 'a no is never kept');
});

test('a car that answered once keeps the page when a later start misses the read', async () => {
    const r = rig({ vtg: null, record: { has: true, vtg: '0F2A10' } });
    assert.strictEqual(r.x.view().has, true, 'shown at once from the record');
    let t = 1000 + XV.FIRST_MS;
    for (let i = 0; i < XV.NO_ANSWERS; i++) { r.at(t); await r.x.detect(); t += XV.AGAIN_MS; }
    assert.strictEqual(r.x.view().has, true);
});

test('the DSC is read only while the page is shown', async () => {
    const r = rig({ vtg: '0F2A10', dsc: '0F2850', lmv: 0, record: { has: true, vtg: '0F2A10' } });
    await r.x.poll(false);
    assert.strictEqual(r.asked.length, 0);
    await r.x.poll(true);
    assert.deepStrictEqual(r.asked, ['29:f150', '29:dbe1']);
    assert.strictEqual(r.x.view().state, 'off');
    assert.strictEqual(r.x.view().dsc, '0F2850');
    r.at(r.now() + XV.POLL_MS * 4);
    assert.strictEqual(r.x.view().state, null, 'an old state is no state');
});

test('no DSC read on a car without xDrive', async () => {
    const r = rig({ vtg: null });
    await r.x.poll(true);
    assert.strictEqual(r.asked.length, 0);
});

test('axles: front minus rear only while driving with all four wheels', () => {
    assert.strictEqual(XV.axles({ FL: 50, FR: 50, RL: 50, RR: 50 }, 5), null);
    assert.strictEqual(XV.axles({ FL: 50, FR: 50, RL: 50 }, 50), null);
    const a = XV.axles({ FL: 52, FR: 54, RL: 50, RR: 50 }, 50);
    assert.strictEqual(a.front, 53);
    assert.strictEqual(a.diff, 3);
});

test('mSystem: xDrive\'s mode from the car\'s known names only, derated from its qualifier (T121)', () => {
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: '_4WD_STANDARD' }), { mode: '4WD', derated: false });
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: '_4WD_ALTERNATIV' }), { mode: '4WD Sport', derated: false });
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: '2WD' }), { mode: '2WD', derated: false });
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: 'AWDSAND' }), { mode: 'Sand', derated: false });
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: '_4WD_STANDARD', qualifierFunctionAllWheel: 'FUNKTION_NICHT_VERFUEGBAR_FEHLER' }), { mode: '4WD', derated: true });
    assert.deepStrictEqual(XV.mSystem({ statusAllWheelSetup: 3, qualifierFunctionAllWheel: 'FUNKTION_NICHT_VERFUEGBAR_FEHLER' }), { mode: null, derated: true });
    // a number, an unknown name, a name off the object or nothing: no mode, never a guess
    assert.strictEqual(XV.mSystem({ statusAllWheelSetup: 2 }), null);
    assert.strictEqual(XV.mSystem({ statusAllWheelSetup: 'SIGNAL_UNBEFUELLT' }), null);
    assert.strictEqual(XV.mSystem({ statusAllWheelSetup: 'constructor' }), null);
    assert.strictEqual(XV.mSystem(null), null);
    assert.strictEqual(XV.mSystem('_4WD_STANDARD'), null);
    const sig = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'apps', 'p96_datalog', 'app.json'), 'utf8')).signals;
    assert.strictEqual(sig['de.bmw.infotainment.misc.MDrive'].statusMSystem, 'rs', 'declared, read only');
});

test('rearShare: the car\'s own split only when its qualifier says valid, in % or 0.01 % steps', () => {
    assert.strictEqual(XV.rearShare(60, 2), 60);
    assert.strictEqual(XV.rearShare(100, 10), 100);
    assert.strictEqual(XV.rearShare(6200, 'SIGNALWERT_IST_GUELTIG'), 62);
    assert.strictEqual(XV.rearShare(7000, 'SIGNALWERT_IST_GUELTIG__REKALIBRIERUNGSBEDARF'), 70);
    // not valid, no value, out of range, not a whole number
    assert.strictEqual(XV.rearShare(60, 0), null);
    assert.strictEqual(XV.rearShare(60, 'SIGNALWERT_UNGUELTIG'), null);
    assert.strictEqual(XV.rearShare(60, undefined), null);
    assert.strictEqual(XV.rearShare(0, 2), null);
    assert.strictEqual(XV.rearShare(65535, 2), null);
    assert.strictEqual(XV.rearShare(10001, 2), null);
    assert.strictEqual(XV.rearShare(60.5, 2), null);
    assert.strictEqual(XV.rearShare(undefined, 2), null);
});

const DB32 = (nm) => { const raw = Math.round(nm * 4) & 0xFFFF; return [0x62, 0xDB, 0x32, raw >> 8, raw & 0xFF, 0, 0, 0x20, 0]; };

test('splitEstimate (T745): front Nm against engine Nm x the 8HP gear ratio, from 40 Nm, never a hybrid', () => {
    // 3rd gear 2.143: 300 Nm x 2.143 = 642.9 at the gearbox, 257 to the front: 40 % front, 60 % rear
    assert.strictEqual(XV.splitEstimate(257.16, 300, 3, false), 60);
    assert.strictEqual(XV.splitEstimate(0, 300, 3, false), 100, 'nothing forward: all rear');
    assert.strictEqual(XV.splitEstimate(-3, 300, 3, false), 100, 'a little negative reads as none forward');
    assert.strictEqual(XV.splitEstimate(257, 300, 3, true), null, 'a hybrid: its motor is not in the engine figure');
    assert.strictEqual(XV.splitEstimate(100, 39, 3, false), null, 'under 40 Nm says nothing');
    assert.strictEqual(XV.splitEstimate(100, 300, null, false), null, 'no known gear');
    assert.strictEqual(XV.splitEstimate(100, 300, 9, false), null, 'no ninth gear in the 8HP');
    assert.strictEqual(XV.splitEstimate(1000, 300, 6, false), null, 'more forward than the gearbox gives: not together');
    assert.strictEqual(XV.splitEstimate(null, 300, 3, false), null);
});

test('frontTorque: 22 DB 32 signed, Nm x 4, only -200 to 2500 Nm', () => {
    assert.strictEqual(XV.frontTorque(DB32(400)), 400);
    assert.strictEqual(XV.frontTorque(DB32(-50)), -50);
    assert.strictEqual(XV.frontTorque(DB32(0.25)), 0.25);
    assert.strictEqual(XV.frontTorque(DB32(-201)), null);
    assert.strictEqual(XV.frontTorque(DB32(2600)), null);
    assert.strictEqual(XV.frontTorque([0x62, 0xDB, 0x33, 0, 4]), null, 'another identifier');
    assert.strictEqual(XV.frontTorque([0x62, 0xDB, 0x32, 0]), null, 'too short');
    assert.strictEqual(XV.frontTorque([0x7F, 0x22, 0x31]), null);
    assert.strictEqual(XV.frontTorque(null), null);
});

test('the transfer case\'s front torque: only asked when wanted, smoothed, held 6 s, an open clutch told', async () => {
    let nm = 400;
    const r = rig({ vtg: '0F2A10', dsc: '0F2850', db32: () => DB32(nm), record: { has: true, vtg: '0F2A10' } });
    await r.x.poll(true, false);
    assert.ok(r.asked.indexOf('19:db32') < 0, 'not asked while the car sends its own split');
    assert.strictEqual(r.x.view().front, null);
    r.at(r.now() + XV.POLL_MS);
    await r.x.poll(true, true);
    assert.strictEqual(r.x.view().front, 400, 'the first read as it is');
    assert.strictEqual(r.x.view().frontOpen, false);
    nm = 0;
    r.at(r.now() + XV.POLL_MS);
    await r.x.poll(true, true);
    assert.strictEqual(r.x.view().front, 400 + 0.35 * (0 - 400), 'then 0.35 of the way to each new read');
    r.at(r.now() + XV.FRONT_HOLD_MS + 1);
    assert.strictEqual(r.x.view().front, null, 'gone after the hold');
    await r.x.poll(true, true);
    assert.strictEqual(r.x.view().front, 0, 'a read after the hold starts fresh');
    assert.strictEqual(r.x.view().frontOpen, true, '5 Nm or less: the clutch is open');
});

test('a transfer case without the front torque is asked three times, then not again this start', async () => {
    const r = rig({ vtg: '0F2A10', dsc: '0F2850', db32: () => [0x7F, 0x22, 0x31], record: { has: true, vtg: '0F2A10' } });
    for (let i = 0; i < XV.FRONT_MISSES + 3; i++) { await r.x.poll(true, true); r.at(r.now() + XV.POLL_MS); }
    assert.strictEqual(r.asked.filter((a) => a === '19:db32').length, XV.FRONT_MISSES);
    assert.strictEqual(r.x.view().front, null);
});

test('a transfer case that gave the front torque is asked again after a quiet spell on the road', async () => {
    let quiet = false;
    const r = rig({ vtg: '0F2A10', dsc: '0F2850', db32: () => (quiet ? null : [0x62, 0xDB, 0x32, 0x01, 0x90]), record: { has: true, vtg: '0F2A10' } });
    await r.x.poll(true, true); r.at(r.now() + XV.POLL_MS);
    quiet = true;
    for (let i = 0; i < XV.FRONT_MISSES + 3; i++) { await r.x.poll(true, true); r.at(r.now() + XV.POLL_MS); }
    quiet = false;
    const n = r.asked.filter((a) => a === '19:db32').length;
    await r.x.poll(true, true);
    assert.strictEqual(r.asked.filter((a) => a === '19:db32').length, n + 1, 'still asked');
    assert.notStrictEqual(r.x.view().front, null, 'the value is back');
});

/** 62 DB E4: speeds km/h [FL, FR, RL, RR, car], directions, qualities % */
const s16b = (x) => { const r = Math.round(x) & 0xFFFF; return [r >> 8, r & 0xFF]; };
const DBE4 = (kmh, dir, q) => [0x62, 0xDB, 0xE4].concat([].concat.apply([], kmh.map((k) => s16b(k * 100))), dir, q);
const DB29 = (pedal, system) => [0x62, 0xDB, 0x29].concat(s16b(pedal * 10), s16b(system * 10));

test('T449: 22 DB E4 decoded, a weak or invalid sensor told; 22 DB 29 and the self braking rule', () => {
    const r = XV.brakeWheels(DBE4([50.25, 50.5, -51, 52, 50.8], [1, 1, 2, 0, 1], [100, 30, 5, 101]));
    assert.deepStrictEqual(r.wheels, { FL: 50.25, FR: 50.5, RL: null, RR: null }, 'quality under 10 or over 100: no value');
    assert.deepStrictEqual(r.weak, ['FR']);
    assert.strictEqual(r.dir.FL, 'forward'); assert.strictEqual(r.dir.RL, 'back'); assert.strictEqual(r.dir.RR, 'stand');
    assert.strictEqual(r.car, 50.8);
    assert.strictEqual(XV.brakeWheels(DBE4([1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [5, 5, 5, 5])), null, 'no usable wheel');
    assert.strictEqual(XV.brakeWheels(DBE4([1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [90, 90, 90])), null, 'too short');
    assert.strictEqual(XV.brakeWheels([0x7F, 0x22, 0x31]), null);
    assert.deepStrictEqual(XV.brakePress(DB29(0.5, 12.3)), { pedal: 0.5, system: 12.3 });
    assert.strictEqual(XV.selfBraking(XV.brakePress(DB29(0.5, 3))), true);
    assert.strictEqual(XV.selfBraking(XV.brakePress(DB29(1.5, 20))), false, 'the driver brakes');
    assert.strictEqual(XV.selfBraking(XV.brakePress(DB29(0, 2.9))), false);
    assert.deepStrictEqual(XV.spinning({ FL: 40, FR: 40, RL: 45, RR: 40.5 }), ['RL']);
    assert.deepStrictEqual(XV.spinning({ FL: 3, FR: 3, RL: 8, RR: 3 }), [], 'the slowest under 5 km/h');
});

test('T449: the brake unit is asked only when the car sends no wheels, on the known variants, IB marks the braked wheels', async () => {
    let press = DB29(0, 0);
    const more = { 0xDBE4: () => DBE4([40, 40, 46, 40, 40], [1, 1, 1, 1, 1], [100, 100, 100, 100]), 0xDB29: () => press };
    const r = rig({ vtg: '0F2A10', dsc: '0F2500', more, record: { has: true, vtg: '0F2A10' } });
    await r.x.poll(true, false, false);
    assert.ok(r.asked.indexOf('29:dbe4') < 0, 'not asked while the car sends its own');
    r.at(r.now() + XV.POLL_MS);
    await r.x.poll(true, false, true);
    assert.deepStrictEqual(r.x.view().wheels, { FL: 40, FR: 40, RL: 46, RR: 40 });
    assert.strictEqual(r.x.view().braking, null, 'no pressure: no mark');
    press = DB29(0.2, 8);
    r.at(r.now() + XV.POLL_MS);
    await r.x.poll(true, false, true);
    assert.deepStrictEqual(r.x.view().braking, ['RL'], 'the wheel that spun');
    r.at(r.now() + XV.WHEEL_HOLD_MS + 1);
    assert.strictEqual(r.x.view().wheels, null, 'gone after the hold');
    // another DSC: never asked
    const o = rig({ vtg: '0F2A10', dsc: '0F2510', more, record: { has: true, vtg: '0F2A10' } });
    await o.x.poll(true, false, true);
    assert.ok(o.asked.indexOf('29:dbe4') < 0, 'only on DSC_G30N and IB_G05');
    // a DSC that never answers it: three times, then not again
    const n = rig({ vtg: '0F2A10', dsc: '0F2850', more: {}, record: { has: true, vtg: '0F2A10' } });
    for (let i = 0; i < XV.WHEEL_MISSES + 3; i++) { await n.x.poll(true, false, true); n.at(n.now() + XV.POLL_MS); }
    assert.strictEqual(n.asked.filter((a) => a === '29:dbe4').length, XV.WHEEL_MISSES);
    assert.ok(n.asked.indexOf('29:db29') < 0, 'DSC_G30N has no 22 DB 29');
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(failed ? failed + ' failed' : tests.length + ' tests, 0 failed');
    process.exit(failed ? 1 : 0);
})();
