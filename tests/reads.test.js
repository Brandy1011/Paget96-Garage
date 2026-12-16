// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// lib/reads.js (F110): learns each identifier's reply length from a read of its own, then asks up to eight of one
// unit in one request, never more, only what is wanted; holds back a unit that went quiet; reads one at a time from a
// unit that refuses several in one request.
//   node tests/reads.test.js

const assert = require('assert');
const path = require('path');
const Reads = require(path.join(__dirname, '..', 'lib', 'reads'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const later = (x) => new Promise((res) => setImmediate(() => res(x)));
const until = async (fn, n) => { for (let i = 0; i < (n || 2000) && !fn(); i++) await new Promise((res) => setTimeout(res, 1)); };

/** A pretend car: units { addr: { ids: { id: data }, multi: true/false, omit: [ids], dead } }; every request is kept. */
function car(units) {
    const sent = [];
    const answer = (unit, ids) => {
        const u = units[unit];
        sent.push({ unit: unit, ids: ids.slice() });
        if (!u || u.dead) return null;
        if (ids.length > 8) throw new Error('more than 8 in one request');
        if (ids.length > 1 && u.multi === false) return [0x7F, 0x22, 0x13];
        const out = [0x62];
        ids.forEach((id) => { const d = u.ids[id]; if (d && (ids.length === 1 || (u.omit || []).indexOf(id) < 0)) out.push((id >> 8) & 0xFF, id & 0xFF, ...d); });
        return out.length > 1 ? out : [0x7F, 0x22, 0x31];
    };
    return {
        sent: sent, woken: [],
        read(unit, id) { return later(answer(unit, [id])); },
        readMany(unit, ids) { return later(answer(unit, ids)); },
        wake(unit) { this.woken.push(unit); },
    };
}
const ids = (n, base) => Array.from({ length: n }, (x, i) => (base || 0x5800) + i);
const data = (list) => { const o = {}; list.forEach((id, i) => { o[id] = i % 2 ? [i] : [i, 0xAA]; }); return o; };

test('split: a shared reply taken apart with the learned lengths', () => {
    const got = Reads.split([0x62, 0x58, 0x0F, 0x55, 0x4A, 0x2D, 0x01, 0x02], { 0x580F: 1, 0x4A2D: 2 }, [0x580F, 0x4A2D]);
    assert.deepStrictEqual(got, { [0x580F]: [0x55], [0x4A2D]: [1, 2] });
    assert.deepStrictEqual(Reads.split([0x62, 0x58, 0x0F, 0x55], {}, [0x580F]), {}, 'no length known: nothing');
    assert.deepStrictEqual(Reads.split([0x7F, 0x22, 0x31], { 0x580F: 1 }, [0x580F]), {});
});

test('learns the lengths one by one, then batches up to 8 and never more', async () => {
    const list = ids(20), link = car({ 0x12: { ids: data(list) } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    let got = await r.read(0x12, list);
    assert.strictEqual(link.sent.length, 20, 'first round: one read each');
    assert.ok(link.sent.every((s) => s.ids.length === 1));
    assert.deepStrictEqual(got[0x5801], [0x62, 0x58, 0x01, 1]);
    link.sent.length = 0;
    got = await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [8, 8, 4], 'then 20 in three requests');
    assert.deepStrictEqual(got[0x5800], [0x62, 0x58, 0x00, 0, 0xAA], 'the reply for each id, as a read of its own');
    assert.deepStrictEqual(got[0x5813], [0x62, 0x58, 0x13, 19]);
    assert.deepStrictEqual(r.get(0x12, 0x5800).bytes, [0, 0xAA]);
    assert.ok(r.get(0x12, 0x5800).age >= 0);
    r.stop();
});

test('reads only what is wanted, and stops when nothing is', async () => {
    const list = ids(12), link = car({ 0x12: { ids: data(list) } });
    const r = new Reads.Reader(link, { gapMs: 1, periodMs: 5 });
    r.want('page', 0x12, list.slice(0, 3));
    await until(() => link.sent.length >= 10);
    const asked = {};
    link.sent.forEach((s) => s.ids.forEach((id) => { asked[id] = true; }));
    assert.deepStrictEqual(Object.keys(asked).map(Number).sort(), list.slice(0, 3), 'only the three wanted');
    assert.ok(link.sent.slice(3).every((s) => s.ids.length === 3), 'learned, then asked together');
    r.drop('page');
    await new Promise((res) => setTimeout(res, 30));
    const n = link.sent.length;
    await new Promise((res) => setTimeout(res, 40));
    assert.strictEqual(link.sent.length, n, 'nothing wanted: no requests');
    assert.strictEqual(r.running, false);
});

test('units take turns', async () => {
    const a = ids(3), b = ids(3, 0x4400), link = car({ 0x12: { ids: data(a) }, 0x13: { ids: data(b) } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await Promise.all([r.read(0x12, a), r.read(0x13, b)]);
    assert.deepStrictEqual(link.sent.map((s) => s.unit), [0x12, 0x13, 0x12, 0x13, 0x12, 0x13]);
    r.stop();
});

test('a refused id is kept as refused and not asked again for a while', async () => {
    const list = ids(3), link = car({ 0x12: { ids: data(list.slice(0, 2)) } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    let got = await r.read(0x12, list);
    assert.deepStrictEqual(got[0x5802], [0x7F, 0x22, 0x31], 'the refusal is the answer');
    assert.strictEqual(r.refused(0x12, 0x5802), true);
    link.sent.length = 0;
    got = await r.read(0x12, list);
    assert.deepStrictEqual(link.sent, [{ unit: 0x12, ids: [0x5800, 0x5801] }], 'the refused one is left out');
    assert.deepStrictEqual(got[0x5802], [0x7F, 0x22, 0x31]);
    r.stop();
});

test('an id left out of a shared reply is read on its own again', async () => {
    const list = ids(4), link = car({ 0x12: { ids: data(list), omit: [0x5802] } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, list);
    link.sent.length = 0;
    const got = await r.read(0x12, list);
    assert.deepStrictEqual(link.sent, [{ unit: 0x12, ids: list }, { unit: 0x12, ids: [0x5802] }]);
    assert.deepStrictEqual(got[0x5802], [0x62, 0x58, 0x02, 2, 0xAA]);
    await r.read(0x12, list);
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent, [{ unit: 0x12, ids: [0x5800, 0x5801, 0x5803] }, { unit: 0x12, ids: [0x5802] }], 'left out twice: always on its own');
    r.stop();
});

test('F111: one refusal that was another app\'s does not make a value refused', async () => {
    const list = ids(2), link = car({ 0x12: { ids: data(list) } });
    // the first single read of 0x5801 gets a stray refusal (another app's request to the same unit)
    let stray = 1;
    const read = link.read;
    link.read = (unit, id) => (id === 0x5801 && stray-- > 0 ? later([0x7F, 0x22, 0x31]) : read(unit, id));
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    const got = await r.read(0x12, list);
    assert.deepStrictEqual(got[0x5801], [0x62, 0x58, 0x01, 1], 'asked again at once, and the value came');
    assert.strictEqual(r.refused(0x12, 0x5801), false);
    r.stop();
});

test('F111: a refusal counts only after REFUSE_CONFIRM in a row', async () => {
    const list = ids(1), link = car({ 0x12: { ids: {} } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    const got = await r.read(0x12, list);
    assert.deepStrictEqual(got[0x5800], [0x7F, 0x22, 0x31]);
    assert.strictEqual(link.sent.length, Reads.REFUSE_CONFIRM, 'asked REFUSE_CONFIRM times before it counts');
    assert.strictEqual(r.refused(0x12, 0x5800), true);
    r.stop();
});

test('F343: a gateway with no reply from the unit (7F 22 25, another tester on the port) is busy, never a refusal', async () => {
    const link = car({ 0x12: { ids: { 0x5800: [1, 2] } } });
    let busy = 6;
    const read = link.read;
    link.read = (unit, id) => (busy-- > 0 ? later([0x7F, 0x22, 0x25]) : read.call(link, unit, id));
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    for (let i = 0; i < 6; i++) await r.read(0x12, [0x5800]);
    assert.strictEqual(r.refused(0x12, 0x5800), false, 'six busy answers parked the value as refused');
    const got = await r.read(0x12, [0x5800]);
    assert.deepStrictEqual(got[0x5800], [0x62, 0x58, 0x00, 1, 2]);
    r.stop();
});

test('a unit that refuses several in one request is read one at a time', async () => {
    const list = ids(5), link = car({ 0x12: { ids: data(list), multi: false } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, list);
    let got = await r.read(0x12, list);
    assert.deepStrictEqual(got[0x5804], [0x62, 0x58, 0x04, 4, 0xAA], 'the refused shared request is asked again one by one');
    got = await r.read(0x12, list);
    got = await r.read(0x12, list);
    link.sent.length = 0;
    got = await r.read(0x12, list);
    assert.ok(link.sent.every((s) => s.ids.length === 1), 'after MULTI_FAILS refusals in a row: one at a time');
    assert.strictEqual(link.sent.length, 5);
    assert.deepStrictEqual(got[0x5800], [0x62, 0x58, 0x00, 0, 0xAA]);
    r.stop();
});

test('F349: an identifier that stays silent while its neighbours answer is left out for SILENT_MS, then tried once', async () => {
    const link = car({ 0x12: { ids: { 0x5800: [1, 2] } } });
    let t = 0;
    const read = link.read;
    // 5801 never answers: each try costs the whole timeout
    link.read = (unit, id) => { if (id === 0x5801) { link.sent.push({ unit: unit, ids: [id] }); t += 1500; return later(null); } return read.call(link, unit, id); };
    link.readMany = (unit, x) => { link.sent.push({ unit: unit, ids: x }); return later(null); };
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => t });
    const asked = () => link.sent.filter((s) => s.ids.indexOf(0x5801) >= 0).length;
    for (let i = 0; i < 10; i++) { const got = await r.read(0x12, [0x5800, 0x5801]); assert.deepStrictEqual(got[0x5800], [0x62, 0x58, 0x00, 1, 2]); assert.strictEqual(got[0x5801], null); }
    assert.ok(asked() <= Reads.SILENT_MISSES + 1, 'the silent one was asked ' + asked() + ' times in 10 rounds');
    const before = asked();
    t += Reads.SILENT_MS + 1;
    await r.read(0x12, [0x5800, 0x5801]);
    assert.strictEqual(asked(), before + 1, 'tried once again after SILENT_MS');
    await r.read(0x12, [0x5800, 0x5801]);
    assert.strictEqual(asked(), before + 1, 'still silent: left out again at once');
    r.stop();
});

test('a unit that stops answering is held back and woken before it is tried again', async () => {
    const list = ids(2), link = car({ 0x12: { ids: data(list) } });
    let t = 0;
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => t });
    await r.read(0x12, list);
    link.sent.length = 0;
    link.read = (unit, id) => { link.sent.push({ unit: unit, ids: [id] }); return later(null); };
    link.readMany = (unit, x) => { link.sent.push({ unit: unit, ids: x }); return later(null); };
    for (let i = 0; i < 3; i++) await r.read(0x12, list);
    assert.strictEqual(link.sent.length, 3, 'three misses');
    const got = await r.read(0x12, list);
    assert.strictEqual(link.sent.length, 3, 'held: no request, the read gets what it has');
    assert.strictEqual(got[0x5800], null);
    t += 1100;
    await r.read(0x12, list);
    assert.strictEqual(link.sent.length, 4, 'after the hold: one try');
    assert.ok(link.woken.indexOf(0x12) >= 0, 'woken in the kit first');
    t += 1100;
    await r.read(0x12, list);
    assert.strictEqual(link.sent.length, 4, 'the hold doubles');
    r.stop();
});

test('a quiet unit (lib/live.js) is asked with one probe at a time; the app hears every request', async () => {
    const list = ids(2), link = car({ 0x12: { ids: data(list) } });
    let t = 0;
    const heard = [];
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => t, onAsked: (unit, at, ms, reply, x) => heard.push(x.length) });
    await r.read(0x12, list);
    assert.deepStrictEqual(heard, [1, 1]);
    r.units.asked(0x12, t, null);
    t += 5000;
    assert.strictEqual(r.units.quiet(0x12, t), true);
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [1, 1], 'the probe is one identifier, the rest after its answer');
    r.stop();
});

test('a unit that ignores shared requests still gives every value, then is read one at a time (F111)', async () => {
    const list = ids(5), link = car({ 0x12: { ids: data(list) } });
    link.readMany = (unit, x) => { link.sent.push({ unit: unit, ids: x }); return later(null); };
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    for (let i = 0; i < 3; i++) {
        const got = await r.read(0x12, list);
        list.forEach((id) => assert.ok(got[id] && got[id][0] === 0x62, 'round ' + i + ' has ' + id.toString(16)));
    }
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [1, 1, 1, 1, 1], 'no more shared requests');
    r.stop();
});

test('one missed shared request does not end the shared ones', async () => {
    const list = ids(4), link = car({ 0x12: { ids: data(list) } }), many = link.readMany;
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, list);
    await r.read(0x12, list);
    link.readMany = () => later(null);
    const got = await r.read(0x12, list);
    assert.ok(list.every((id) => got[id]), 'the missed ones came one by one');
    link.readMany = many; link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [4]);
    r.stop();
});

test('a need whose every id was refused is asked again after refuseMs', async () => {
    const link = car({ 0x12: { ids: {} } }), n = Reads.REFUSE_CONFIRM;
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 5, refuseMs: 30 });
    r.want('page', 0x12, [0x5800]);
    await until(() => link.sent.length > n, 300);
    assert.ok(link.sent.length > n);
    r.stop();
});

test('none: only the unit saying it has no such value, never busy or "not now"', async () => {
    assert.strictEqual(Reads.none([0x7F, 0x22, 0x31]), true);
    [null, undefined, [], [0x7F, 0x22, 0x21], [0x7F, 0x22, 0x22], [0x7F, 0x22, 0x78], [0x62, 0x58, 0, 1]].forEach((x) => assert.strictEqual(Reads.none(x), false));
    for (const nrc of [0x31, 0x22]) {
        const link = car({ 0x12: { ids: {} } });
        link.read = () => later([0x7F, 0x22, nrc]);
        const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
        await r.read(0x12, [0x5800]);
        assert.strictEqual(r.refused(0x12, 0x5800), true);
        assert.strictEqual(r.none(0x12, 0x5800), nrc === 0x31);
        r.stop();
    }
});

test('get: old, then gone', async () => {
    const list = ids(1), link = car({ 0x12: { ids: data(list) } });
    let t = 0;
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => t, oldMs: 100, goneMs: 200 });
    await r.read(0x12, list);
    assert.strictEqual(r.get(0x12, 0x5800).old, false);
    t = 150;
    assert.strictEqual(r.get(0x12, 0x5800).old, true);
    t = 250;
    assert.strictEqual(r.get(0x12, 0x5800), null);
    assert.strictEqual(r.get(0x12, 0x5801), null, 'never read');
    r.stop();
});

// another reader's shared read of the same unit that starts with our id: 62 58 00 <data> 44 44 09 (F360)
const theirs = (d) => [0x62, 0x58, 0x00].concat(d, [0x44, 0x44, 0x09]);

test('F360: a length learned from another reader\'s shared reply is set right, and no value takes the next one\'s bytes', async () => {
    const A = 0x5800, B = 0x5801, link = car({ 0x12: { ids: { [A]: [1, 2], [B]: [3] } } }), own = link.read;
    let first = true;
    link.read = (unit, id) => { if (id === A && first) { first = false; link.sent.push({ unit: unit, ids: [id] }); return later(theirs([1, 2])); } return own.call(link, unit, id); };
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, [A, B]);
    let got = await r.read(0x12, [A, B]);
    assert.deepStrictEqual(got[A], [0x62, 0x58, 0x00, 1, 2], 'A took B\'s bytes: ' + got[A]);
    assert.deepStrictEqual(got[B], [0x62, 0x58, 0x01, 3]);
    link.sent.length = 0;
    got = await r.read(0x12, [A, B]);
    assert.deepStrictEqual(link.sent, [{ unit: 0x12, ids: [A, B] }], 'then shared again');
    assert.deepStrictEqual(got[A], [0x62, 0x58, 0x00, 1, 2]);
    assert.deepStrictEqual(got[B], [0x62, 0x58, 0x01, 3]);
    r.stop();
});

test('F360: a known length holds against a longer reply to a read of its own', async () => {
    const A = 0x5800, link = car({ 0x12: { ids: { [A]: [1, 2] } } }), own = link.read;
    let n = 0;
    link.read = (unit, id) => (++n === 2 ? later(theirs([5, 6])) : own.call(link, unit, id));
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, [A]);
    const got = await r.read(0x12, [A]);
    assert.deepStrictEqual(got[A], [0x62, 0x58, 0x00, 5, 6], 'the value cut at its own length');
    assert.deepStrictEqual(r.get(0x12, A).bytes, [5, 6]);
    r.stop();
});

test('F360: a unit that leaves an id out costs no extra read of the others', async () => {
    const list = ids(3), link = car({ 0x12: { ids: data(list), omit: [0x5801] } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, list);
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent, [{ unit: 0x12, ids: list }, { unit: 0x12, ids: [0x5801] }]);
    r.stop();
});

test('a read cancelled in the kit (undefined) is answered with null and counts as no miss', async () => {
    const list = ids(2), link = car({ 0x12: { ids: data(list) } });
    link.read = () => later(undefined);
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    const got = await r.read(0x12, list);
    assert.deepStrictEqual(got, { [0x5800]: null, [0x5801]: null });
    assert.strictEqual(r._of(0x12).misses, 0);
    r.stop();
});

test('F249: a loop that throws still answers every waiting read (no spinner left running)', async () => {
    const list = ids(2), link = car({ 0x12: { ids: data(list), dead: true } });
    link.wake = () => { throw new Error('wake failed'); };
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    const got = await Promise.race([r.read(0x12, list), new Promise((res) => setTimeout(() => res('hung'), 2000))]);
    assert.deepStrictEqual(got, { [0x5800]: null, [0x5801]: null });
    assert.strictEqual(r.running, false, 'the loop may start again');
    r.stop();
});

/** A unit that answers at most max identifiers in one request and says "reply too long" (7F 22 14) to more. */
function capped(link, max) {
    const many = link.readMany;
    link.readMany = (unit, x) => { if (x.length > max) { link.sent.push({ unit: unit, ids: x.slice() }); return later([0x7F, 0x22, 0x14]); } return many.call(link, unit, x); };
}

test('T451: "reply too long" makes the shared requests smaller, 6 then 3, and big again after STEP_BACK_MS', async () => {
    let clock = 1000;
    const list = ids(8), link = car({ 0x12: { ids: data(list) } });
    capped(link, 3);
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => clock });
    await r.read(0x12, list);                                   // lengths learned one by one
    link.sent.length = 0;
    let got = await r.read(0x12, list);
    assert.deepStrictEqual(link.sent[0].ids.length, 8, 'the first shared request is the big one');
    assert.ok(list.every((id) => got[id]), 'the refused ones came one by one in the same round');
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.strictEqual(link.sent[0].ids.length, 6, 'then 6');
    link.sent.length = 0;
    got = await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [3, 3, 2], 'then 3, which the unit takes');
    assert.ok(list.every((id) => got[id]));
    clock += Reads.STEP_BACK_MS;
    link.sent.length = 0;
    await r.read(0x12, list);
    assert.strictEqual(link.sent[0].ids.length, 8, 'big again after 2 min');
    r.stop();
});

test('T451: two shared requests in a row without an answer make the next ones smaller', async () => {
    const list = ids(8), link = car({ 0x12: { ids: data(list) } }), many = link.readMany;
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0 });
    await r.read(0x12, list);
    await r.read(0x12, list);
    link.readMany = (unit, x) => { link.sent.push({ unit: unit, ids: x.slice() }); return later(null); };
    await r.read(0x12, list);
    await r.read(0x12, list);
    link.readMany = many; link.sent.length = 0;
    await r.read(0x12, list);
    assert.deepStrictEqual(link.sent.map((s) => s.ids.length), [6, 2]);
    r.stop();
});

test('T451: with focus, the open tab is read at full rate and the rest every BACKGROUND_MS', async () => {
    let clock = 1000;
    const a = ids(2), b = ids(2, 0x4400), link = car({ 0x12: { ids: Object.assign(data(a), data(b)) } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => clock });
    const askedB = () => link.sent.filter((s) => s.ids.some((id) => b.indexOf(id) >= 0)).length;
    r.focus('tab');
    r.want('tab', 0x12, a);
    r.want('other', 0x12, b);
    await until(() => link.sent.length >= 30);
    const n = askedB();
    assert.ok(n >= 2 && n <= 3, 'the other tab read once (its lengths learned): ' + n);
    assert.ok(link.sent.length - n >= 27, 'the open tab all the time');
    clock += Reads.BACKGROUND_MS;
    const m = link.sent.length;
    await until(() => link.sent.length >= m + 30);
    assert.strictEqual(askedB(), n + 1, 'the other tab again after 8 s, in one shared request');
    r.focus('other');                                           // the other tab opened: read at once and at full rate
    const k = link.sent.length;
    await until(() => link.sent.length >= k + 20);
    assert.ok(askedB() >= n + 10, 'the newly open tab at full rate');
    r.focus(null);
    r.stop();
});

test('T451: a want may ask its own pace (everyMs), and saying it again keeps its place in time', async () => {
    let clock = 1000;
    const a = ids(2), link = car({ 0x12: { ids: data(a) } });
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 0, now: () => clock });
    r.want('slow', 0x12, a, { everyMs: 500 });
    await until(() => link.sent.length >= 2);
    await new Promise((res) => setTimeout(res, 20));
    assert.strictEqual(link.sent.length, 2, 'one round (two lengths learned), then nothing until due');
    r.want('slow', 0x12, a, { everyMs: 500 });
    await new Promise((res) => setTimeout(res, 20));
    assert.strictEqual(link.sent.length, 2, 'the same want again is not read sooner');
    clock += 500;
    await until(() => link.sent.length >= 3);
    await new Promise((res) => setTimeout(res, 20));
    assert.deepStrictEqual(link.sent.slice(2).map((s) => s.ids.length), [2], 'due: one shared request');
    r.stop();
});

test('T451: a slow link stretches the periods in proportion, at most MAX_STRETCH times', async () => {
    let clock = 1000;
    const a = ids(1), link = car({ 0x12: { ids: data(a) } }), read = link.read;
    let late = 0;
    link.read = (unit, id) => { clock += late; return read.call(link, unit, id); };
    const r = new Reads.Reader(link, { gapMs: 0, periodMs: 100, now: () => clock });
    assert.strictEqual(r.stretch(), 1, 'nothing measured: no stretch');
    await r.read(0x12, a);
    assert.strictEqual(r.stretch(), 1, 'a quick link: none');
    late = Reads.NORMAL_MS * 2;
    for (let i = 0; i < 30; i++) await r.read(0x12, a);
    assert.ok(Math.abs(r.stretch() - 2) < 0.05, 'twice as slow: periods twice as long: ' + r.stretch());
    late = Reads.NORMAL_MS * 20;
    for (let i = 0; i < 30; i++) await r.read(0x12, a);
    assert.strictEqual(r.stretch(), Reads.MAX_STRETCH, 'never more than MAX_STRETCH');
    r.want('page', 0x12, a, { everyMs: 1000 });
    await until(() => r.wants.page.due > 0);
    assert.ok(r.wants.page.due - clock >= 1000 * Reads.MAX_STRETCH - Reads.NORMAL_MS * 20, 'a slow need stretched too');
    r.stop();
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
