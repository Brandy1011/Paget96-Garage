// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's xDrive by Cancel hold (I50, T60): Off by default reads and writes nothing, only a continuous 4 s hold while
// the car's own speed is 0 counts, the write goes only to the one DSC variant whose way back is known, only stationary
// in P, every write is read back, and our own "off" is put back at the next start.
//   node tests/xdrive.test.js

const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const XD = require(path.join(APP, 'xdrive'));
const XL = require(path.join(APP, 'xdlink'));
const { APP_ROWS } = require(path.join(APP, 'model'));
const spec = require(path.join(APP, 'app.json'));
const { check } = require(path.join(__dirname, '..', 'kit', 'runtime', 'readonly-diag'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const PRESSED = [0x62, 0xE4, 0xB4, 0, 0, 0, 0, 0, 0x01, 0, 0];
const IDLE = [0x62, 0xE4, 0xB4, 0, 0, 0, 0, 0, 0x00, 0, 0];
const ID = (hex) => [0x62, 0xF1, 0x50, 0x00].concat(hex.match(/../g).map((h) => parseInt(h, 16)));

/**
 * A fake car: settings, a clock, the car's own values, a DSC with an xDrive state, and a link that records every
 * request (reads checked by the kit's read-only rule, writes by xdlink.js's).
 * o: { on, index ('0F2850'), dbe1 (1), speed (0), stage ('P'), rpm (700), record, writeReply, readBack }
 */
function rig(o) {
    o = o || {};
    const vals = {};
    if (o.on !== undefined) vals.xdriveHold = o.on;
    const st = { now: 0, speed: o.speed === undefined ? 0 : o.speed, stage: o.stage === undefined ? 'P' : o.stage,
        rpm: o.rpm === undefined ? 700 : o.rpm, key: IDLE, dbe1: o.dbe1 === undefined ? 1 : o.dbe1,
        index: o.index === undefined ? '0F2850' : o.index, reads: [], writes: [], links: 0, fired: [], changes: 0,
        record: o.record === undefined ? null : o.record, writeReply: o.writeReply, readBack: o.readBack, saves: [] };
    const settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    const link = {
        available: true,
        read(target, did) {
            const data = [did >> 8, did & 0xFF];
            check(target, 0x22, data, false);          // throws on anything that is not a read
            st.reads.push([target].concat(data));
            if (target === 0x40) return Promise.resolve(st.key);
            if (target === 0x29 && did === 0xF150) return Promise.resolve(st.index === null ? null : st.index === 'refuse' ? [0x7F, 0x22, 0x31] : ID(st.index));
            if (target === 0x19 && did === 0xDB32) {
                const q = st.vtgAfter !== undefined && st.writes.length ? st.vtgAfter : st.vtg;
                return Promise.resolve(q ? [0x62, 0xDB, 0x32].concat(q) : null);
            }
            if (target === 0x29 && did === 0xDBE1) {
                const v = st.readBack !== undefined && st.writes.length ? st.readBack : st.dbe1;
                return Promise.resolve(v === null ? null : [0x62, 0xDB, 0xE1, v]);
            }
            return Promise.resolve(null);
        },
        write(on) {
            const data = [0xDB, 0xE1, on ? 1 : 0];
            XL.check(0x29, 0x2E, data);
            st.writes.push(on ? 1 : 0);
            const r = st.replies && st.replies.length ? st.replies.shift() : st.writeReply !== undefined ? st.writeReply : [0x6E, 0xDB, 0xE1];
            if (r && r[0] === 0x6E) st.dbe1 = on ? 1 : 0;
            return Promise.resolve(r);
        },
    };
    st.cond = o.cond === undefined ? null : o.cond; st.vtg = o.vtg; st.vtgAfter = o.vtgAfter; st.waits = [];
    const xd = new XD.XDriveHold({ settings, now: () => st.now,
        wait: (ms) => { st.waits.push(ms); if (st.onWait) st.onWait(); return Promise.resolve(); },
        link: async () => { st.links++; return link; },
        car: () => (st.speed === null ? null : { demo: !!st.demo, speed: st.speed, rpm: st.rpm, stage: st.stage, cond: st.cond, t: st.carT === undefined ? st.now : st.carT, rpmT: st.rpmT }),
        record: { get: () => st.record, set: (r) => { st.record = r; st.saves.push(r); } },
        onFire: (r) => st.fired.push(r), onChange: () => { st.changes++; } });
    return { xd, st, vals, settings, link };
}
/** Polls every 250 ms from now to now + ms. */
async function run(r, ms) {
    for (let t = 0; t <= ms; t += XD.POLL_MS) { await r.xd.poll(); r.st.now += XD.POLL_MS; }
}
/** Cancel held for ms (polling all the while), then released. */
async function hold(r, ms) { r.st.key = PRESSED; await run(r, ms); r.st.key = IDLE; await run(r, 500); }

test('the switch is Off by default, in the app rows and in app.json', () => {
    const row = APP_ROWS.find((x) => x.key === 'xdriveHold');
    assert.ok(row && row.type === 'bool' && row.default === false);
    assert.ok(/nothing is read or sent/i.test(row.hint));
    const js = spec.settings.find((x) => x.key === 'xdriveHold');
    assert.ok(js && js.type === 'bool' && js.default === false);
});

test('Off (unset, false or an odd value): no link, no read, no write, even with Cancel held 10 s', async () => {
    for (const v of [undefined, false, 'on', 1, 'true']) {
        const r = rig({ on: v });
        await hold(r, 10000);
        assert.strictEqual(r.st.links, 0, 'no link for ' + v);
        assert.strictEqual(r.st.reads.length, 0, 'no read for ' + v);
        assert.strictEqual(r.st.writes.length, 0, 'no write for ' + v);
        assert.strictEqual(r.st.fired.length, 0);
        assert.strictEqual(r.xd.view().on, false);
    }
});

test('xdlink allows only 2E DB E1 00 / 01 and the extended session 10 03 to the DSC', () => {
    assert.ok(XL.check(0x29, 0x2E, [0xDB, 0xE1, 0x00]));
    assert.ok(XL.check(0x29, 0x2E, [0xDB, 0xE1, 0x01]));
    assert.ok(XL.check(0x29, 0x10, [0x03]));
    const bad = [[0x29, 0x2E, [0xDB, 0xE1, 0x02]], [0x29, 0x2E, [0xDB, 0x2F, 0x00]], [0x39, 0x2E, [0xDB, 0xE1, 0x00]],
        [0x19, 0x2E, [0xDB, 0xE1, 0x00]], [0x29, 0x10, [0x02]], [0x29, 0x10, [0x01]], [0x19, 0x10, [0x03]], [0x29, 0x10, [0x03, 0x00]], [0x29, 0x11, [0x01]], [0x29, 0x2F, [0xDB, 0xE1, 0x00]],
        [0x29, 0x2E, [0xDB, 0xE1]], [0x29, 0x2E, [0xDB, 0xE1, 0x00, 0x00]]];
    bad.forEach((b) => assert.throws(() => XL.check(b[0], b[1], b[2]), undefined, JSON.stringify(b)));
});

test('On: reads only the key, the DSC identity and its xDrive state', async () => {
    const r = rig({ on: true });
    await run(r, 2000);
    assert.ok(r.st.reads.length > 0);
    r.st.reads.forEach((q) => assert.ok(
        (q[0] === 0x40 && q[1] === 0xE4 && q[2] === 0xB4) || (q[0] === 0x29 && ((q[1] === 0xF1 && q[2] === 0x50) || (q[1] === 0xDB && q[2] === 0xE1))), JSON.stringify(q)));
    assert.strictEqual(r.st.writes.length, 0);
    assert.strictEqual(r.xd.index, '0F2850');
    assert.ok(/DSC_G30N \(0F2850\)/.test(r.xd.view().text));
});

test('a 3.9 s hold does nothing, a 4 s hold fires once and asks first', async () => {
    const r = rig({ on: true });
    await run(r, 500);
    r.st.key = PRESSED;
    for (let t = 0; t < 3900; t += XD.POLL_MS) { await r.xd.poll(); r.st.now += XD.POLL_MS; }
    assert.strictEqual(r.st.fired.length, 0, '3.9 s fired');
    r.st.key = IDLE; await r.xd.poll(); r.st.now += 1000;
    await hold(r, 4500);
    assert.strictEqual(r.st.fired.length, 1);
    assert.strictEqual(r.st.fired[0].ask, true);
    assert.strictEqual(r.st.fired[0].dsc, 'DSC_G30N (0F2850)');
    assert.strictEqual(r.st.writes.length, 0, 'nothing sent before the confirmation');
    r.st.key = PRESSED; await run(r, 6000);
    assert.strictEqual(r.st.fired.length, 2, 'a new hold after a release');
});

test('a missed read or a gap breaks the hold', async () => {
    const r = rig({ on: true });
    await run(r, 500);
    r.st.key = PRESSED;
    await run(r, 2000);
    r.st.key = null; await r.xd.poll(); r.st.now += XD.POLL_MS;
    r.st.key = PRESSED;
    await run(r, 3000);
    assert.strictEqual(r.st.fired.length, 0);
    const g = rig({ on: true });
    await run(g, 500);
    g.st.key = PRESSED;
    await run(g, 2000);
    g.st.now += 1500;                                  // no read for 1.5 s
    await run(g, 2500);
    assert.strictEqual(g.st.fired.length, 0);
});

test('a moving car does nothing: any speed, no speed, an old speed, the demo', async () => {
    for (const v of [0.5, 3, 120, null, NaN]) {
        const r = rig({ on: true, speed: v });
        await hold(r, 6000);
        assert.strictEqual(r.st.fired.length, 0, 'fired at ' + v);
    }
    const old = rig({ on: true });
    old.st.carT = -2000;
    await hold(old, 6000);
    assert.strictEqual(old.st.fired.length, 0, 'an old speed of 0 is not standing still');
    const demo = rig({ on: true });
    demo.st.demo = true;
    await hold(demo, 6000);
    assert.strictEqual(demo.st.fired.length, 0, 'the demo is not the car');
});

/** Hold 4 s, then confirm the question. */
async function switchOff(r) {
    await run(r, 500);
    await hold(r, 4500);
    const ask = r.st.fired[r.st.fired.length - 1];
    if (ask && ask.ask) return r.xd.confirmOff();
    return ask;
}

test('DSC_G30N (0F2850), stationary in P: off then back on, each read back', async () => {
    const r = rig({ on: true });
    const off = await switchOff(r);
    assert.deepStrictEqual(r.st.writes, [0]);
    assert.ok(off.ok && off.sent, JSON.stringify(off));
    assert.strictEqual(r.xd.view().off, true);
    assert.deepStrictEqual(r.st.record, { off: true, index: '0F2850' });
    // the record was saved before the write left
    assert.strictEqual(r.st.saves.findIndex((x) => x && x.off) >= 0, true);
    await hold(r, 4500);
    assert.deepStrictEqual(r.st.writes, [0, 1]);
    const back = r.st.fired[r.st.fired.length - 1];
    assert.ok(back.ok && back.want === 'normal', JSON.stringify(back));
    assert.strictEqual(r.xd.view().off, false);
    assert.ok(!r.st.record || r.st.record.off === false);
});

test('an unknown DSC variant writes nothing and says it is not supported yet', async () => {
    for (const idx of ['0F9999', 'refuse']) {
        const r = rig({ on: true, index: idx });
        await run(r, 500);
        await hold(r, 4500);
        assert.strictEqual(r.st.writes.length, 0);
        assert.ok(/not supported yet/.test(r.st.fired[0].text), r.st.fired[0].text);
        assert.strictEqual(r.xd.confirmOff().constructor, Promise);
        await r.xd.confirmOff();
        assert.strictEqual(r.st.writes.length, 0, 'a confirm without a question sends nothing');
    }
});

test('a researched DSC that is not confirmed (DSC_G11, DSC_I1, IB_G2X) writes nothing', async () => {
    assert.deepStrictEqual(Object.keys(XD.VARIANTS).filter((k) => XD.VARIANTS[k].off), ['0F2850', '0F2510']);
    assert.deepStrictEqual(Object.keys(XD.VARIANTS).filter((k) => XD.VARIANTS[k].back), ['0F2850']);
    for (const idx of ['0F2100', '0F1970', '0F2CE0']) {
        const r = rig({ on: true, index: idx, rpm: 0 });
        await run(r, 500);
        await hold(r, 4500);
        assert.strictEqual(r.st.writes.length, 0, idx);
        assert.ok(/way back is not verified on this DSC/.test(r.st.fired[0].text), r.st.fired[0].text);
    }
});

test('DSC_G20 (0F2510): off until the next ignition, engine off in P; never a 01, back only by an ignition cycle', async () => {
    const r = rig({ on: true, index: '0F2510', rpm: 700 });
    await run(r, 500);
    await hold(r, 4500);
    assert.strictEqual(r.st.writes.length, 0, 'engine running: nothing');
    assert.ok(/engine off/.test(r.st.fired[0].text), r.st.fired[0].text);
    r.st.rpm = 0;
    await hold(r, 4500);
    assert.ok(r.st.fired[1].ask);
    const res = await r.xd.confirmOff();
    assert.deepStrictEqual(r.st.writes, [0]);
    assert.ok(res.ok && /next|off and on/.test(res.text), res.text);
    await hold(r, 4500);
    assert.deepStrictEqual(r.st.writes, [0], 'no 01 on this DSC');
    assert.ok(/next ignition/.test(r.st.fired[r.st.fired.length - 1].text));
    // a restart with xDrive still off: told to cycle the ignition, nothing written
    const b = rig({ on: true, index: '0F2510', rpm: 0, dbe1: 0, record: { off: true, index: '0F2510' } });
    await run(b, 3000);
    assert.strictEqual(b.st.writes.length, 0);
    // after an ignition cycle it reads 01: the record clears
    const c = rig({ on: true, index: '0F2510', rpm: 0, dbe1: 1, record: { off: true, index: '0F2510' } });
    await run(c, 1000);
    assert.ok(!c.st.record || c.st.record.off === false);
});

test('a write refused as not in this session: the extended session 10 03, then once more', async () => {
    const r = rig({ on: true, index: '0F2510', rpm: 0, writeReply: [0x7F, 0x2E, 0x7F] });
    let sessions = 0;
    r.link.session = () => { sessions++; XL.check(0x29, 0x10, [0x03]); r.st.writeReply = [0x6E, 0xDB, 0xE1]; return Promise.resolve([0x50, 0x03, 0, 0x32, 0x01, 0xF4]); };
    await run(r, 500);
    await hold(r, 4500);
    const res = await r.xd.confirmOff();
    assert.strictEqual(sessions, 1);
    assert.deepStrictEqual(r.st.writes, [0, 0]);
    assert.ok(res.ok, res.text);
});

test('F260: an old rpm next to a fresh speed is no engine off, nothing is written', async () => {
    const r = rig({ on: true, index: '0F2510', rpm: 0 });
    r.st.rpmT = -5000;
    await run(r, 500);
    await hold(r, 4500);
    await r.xd.confirmOff();
    assert.strictEqual(r.st.writes.length, 0);
    const eng = r.xd.checks().filter((c) => /engine off/i.test(c.label))[0];
    assert.ok(eng && eng.ok === false);
    r.st.rpmT = r.st.now;
    assert.strictEqual(r.xd.checks().filter((c) => /engine off/i.test(c.label))[0].ok, true, 'fresh again');
});

test('F260: out of P before the session request, the write is not sent again', async () => {
    const r = rig({ on: true, index: '0F2510', rpm: 0, writeReply: [0x7F, 0x2E, 0x7F] });
    let sessions = 0;
    r.link.session = () => { sessions++; return Promise.resolve([0x50, 0x03, 0, 0x32, 0x01, 0xF4]); };
    const w = r.link.write;
    r.link.write = (on) => { r.st.stage = 'D'; return w(on); };
    await run(r, 500);
    await hold(r, 4500);
    const res = await r.xd.confirmOff();
    assert.strictEqual(sessions, 0);
    assert.deepStrictEqual(r.st.writes, [0]);
    assert.ok(!res.ok && /not sent again/.test(res.text), res.text);
});

test('F275: Car.refresh asks every watch for its getters once, a watch without one is skipped', () => {
    const Car = require('../kit/runtime/car.js');
    let n = 0;
    Car.prototype.refresh.call({ subs: [{ refresh: () => { n++; } }, { error: 'none' }, null, { refresh: () => { throw new Error('gone'); } }, { refresh: () => { n++; } }] });
    assert.strictEqual(n, 2);
    Car.prototype.refresh.call({});
    const main = require('fs').readFileSync(require.resolve('../apps/p96_datalog/main.js'), 'utf8');
    assert.ok(/car\.refresh\(\)/.test(main), 'Datalog asks while the hold is armed');
});

test('not in P, no selector value, rolling or stale values: nothing is written, also at the confirmation', async () => {
    for (const stage of ['D', 'N', 'R', null]) {
        const r = rig({ on: true, stage: stage });
        await run(r, 500);
        await hold(r, 4500);
        assert.strictEqual(r.st.writes.length, 0, 'stage ' + stage);
        assert.ok(/selector in p/.test(r.st.fired[0].text), r.st.fired[0].text);
    }
    // conditions met at the question, gone at the confirmation
    const r = rig({ on: true });
    await run(r, 500);
    await hold(r, 4500);
    assert.ok(r.st.fired[0].ask);
    r.st.stage = 'D';
    const res = await r.xd.confirmOff();
    assert.strictEqual(r.st.writes.length, 0);
    assert.ok(/selector in p/.test(res.text));
    const s = rig({ on: true });
    await run(s, 500);
    await hold(s, 4500);
    s.st.carT = s.st.now - 5000;                       // the car's values went quiet
    await s.xd.confirmOff();
    assert.strictEqual(s.st.writes.length, 0, 'stale values');
    const late = rig({ on: true });
    await run(late, 500);
    await hold(late, 4500);
    late.st.now += XD.CONFIRM_MS + 1;
    await late.xd.confirmOff();
    assert.strictEqual(late.st.writes.length, 0, 'a late confirmation');
});

test('where a variant needs them: engine running, no parking brake signal or not in P writes nothing', async () => {
    const variants = { '0F2850': { name: 'TEST', off: true, needs: { engineOff: true, p: true, parkingBrake: true } } };
    const mk = (o) => { const r = rig(Object.assign({ on: true }, o)); r.xd.variants = variants; return r; };
    const engine = mk({ rpm: 800 });
    await switchOff(engine);
    assert.strictEqual(engine.st.writes.length, 0, 'engine running');
    assert.ok(/engine off/.test(engine.st.fired[0].text));
    const brake = mk({ rpm: 0 });                       // Datalog has no parking brake signal
    await switchOff(brake);
    assert.strictEqual(brake.st.writes.length, 0, 'no parking brake signal');
    assert.ok(/parking brake on/.test(brake.st.fired[0].text));
    const p = mk({ rpm: 0, stage: 'N' });
    await switchOff(p);
    assert.strictEqual(p.st.writes.length, 0, 'not in P');
    // with every signal there and right it would go: the gate is the signals, not the table
    const ok = mk({ rpm: 0 });
    ok.xd.carFn = () => ({ speed: 0, rpm: 0, stage: 'P', parkingBrake: true, t: ok.st.now });
    await switchOff(ok);
    assert.deepStrictEqual(ok.st.writes, [0]);
});

test('a read back that disagrees is shown plainly and stops every further write', async () => {
    const r = rig({ on: true, readBack: 1 });          // the DSC says 6E but still reads on
    const res = await switchOff(r);
    assert.deepStrictEqual(r.st.writes, [0]);
    assert.ok(res.mismatch && /reading it back says on, not off/.test(res.text), JSON.stringify(res));
    assert.strictEqual(r.xd.view().stopped, true);
    await hold(r, 4500);
    await r.xd.confirmOff();
    assert.deepStrictEqual(r.st.writes, [0], 'nothing more after a mismatch');
    // the way back disagreeing: stops too, and the record stays so the next start looks again
    const b = rig({ on: true });
    await switchOff(b);
    b.st.readBack = 0;
    await hold(b, 4500);
    assert.deepStrictEqual(b.st.writes, [0, 1]);
    const last = b.st.fired[b.st.fired.length - 1];
    assert.ok(last.mismatch && /switch the ignition off and on/.test(last.text), last.text);
    assert.deepStrictEqual(b.st.record, { off: true, index: '0F2850' });
    await hold(b, 4500);
    assert.deepStrictEqual(b.st.writes, [0, 1]);
});

test('a refused write leaves it as it reads, and says why', async () => {
    const r = rig({ on: true, writeReply: [0x7F, 0x2E, 0x22] });
    const res = await switchOff(r);
    assert.deepStrictEqual(r.st.writes, [0]);
    assert.ok(!res.ok && /conditions not met \(NRC 22\)/.test(res.text) && /reads normal/.test(res.text), res.text);
    assert.strictEqual(r.xd.view().off, false);
    assert.ok(!r.st.record || r.st.record.off === false, 'still normal: no record of an off');
});

test('restore on start: our record says off, the DSC reads off: back on by itself once stationary in P', async () => {
    const r = rig({ on: true, record: { off: true, index: '0F2850' }, dbe1: 0, stage: 'D' });
    assert.strictEqual(r.xd.view().off, true, 'the marker is up from the start');
    await run(r, 2000);
    assert.strictEqual(r.st.writes.length, 0, 'not in P yet');
    assert.strictEqual(r.xd.view().off, true);
    r.st.stage = 'P';
    await run(r, 1000);
    assert.deepStrictEqual(r.st.writes, [1]);
    assert.strictEqual(r.xd.view().off, false);
    assert.ok(!r.st.record || r.st.record.off === false);
    await run(r, 3000);
    assert.deepStrictEqual(r.st.writes, [1], 'once');
});

test('restore on start also with the switch Off, and an ignition cycle that already brought it back writes nothing', async () => {
    const r = rig({ on: false, record: { off: true, index: '0F2850' }, dbe1: 0 });
    await run(r, 1000);
    assert.deepStrictEqual(r.st.writes, [1]);
    assert.strictEqual(r.st.reads.filter((q) => q[0] === 0x40).length, 0, 'the key is not read while the switch is Off');
    await run(r, 1000);
    const reads = r.st.reads.length;
    await run(r, 2000);
    assert.strictEqual(r.st.reads.length, reads, 'nothing more once it is normal and the switch is Off');
    const c = rig({ on: true, record: { off: true, index: '0F2850' }, dbe1: 1 });
    await run(c, 1000);
    assert.strictEqual(c.st.writes.length, 0);
    assert.strictEqual(c.xd.view().off, false);
    assert.ok(!c.st.record || c.st.record.off === false);
});

test('turning the switch Off while xDrive is off switches it back on', async () => {
    const r = rig({ on: true });
    await switchOff(r);
    assert.strictEqual(r.xd.view().off, true);
    r.vals.xdriveHold = false;
    await run(r, 1000);
    assert.deepStrictEqual(r.st.writes, [0, 1]);
    assert.strictEqual(r.xd.view().off, false);
});

test('a body unit that refuses the key read: the gesture stops asking and says so', async () => {
    const r = rig({ on: true });
    r.st.key = [0x7F, 0x22, 0x31];
    await run(r, 3000);
    assert.strictEqual(r.st.reads.filter((q) => q[0] === 0x40).length, 1);
    assert.strictEqual(r.xd.view().supported, false);
    assert.ok(/does not report/.test(r.xd.view().text));
});

test('switched off during a hold: nothing fires', async () => {
    const r = rig({ on: true });
    await run(r, 500);
    r.st.key = PRESSED;
    await run(r, 3000);
    r.vals.xdriveHold = false;
    await run(r, 3000);
    assert.strictEqual(r.st.fired.length, 0);
});

const VTG_ON = [0x00, 0x01, 0x00, 0x02, 0x00, 0x00, 0x00, 0x20], VTG_ON_STILL = [0xFF, 0xF8, 0x00, 0x0C, 0x00, 0x00, 0x00, 0x60];
const VTG_OFF = [0xFF, 0xFE, 0x00, 0x02, 0x00, 0x00, 0x00, 0xE8];
const bdcReads = (r) => r.st.reads.filter((q) => q[0] === 0x40).length;

test('F363: busy (NRC 21) gets the same write once more after 300 ms, never a third time', async () => {
    const r = rig({ on: true });
    r.st.replies = [[0x7F, 0x2E, 0x21]];
    const res = await switchOff(r);
    assert.deepStrictEqual(r.st.writes, [0, 0]); assert.deepStrictEqual(r.st.waits, [XD.RETRY_MS]);
    assert.ok(res.ok, res.text);
    const b = rig({ on: true, writeReply: [0x7F, 0x2E, 0x21] });
    const no = await switchOff(b);
    assert.deepStrictEqual(b.st.writes, [0, 0], 'once more only');
    assert.ok(!no.ok && /busy \(NRC 21\)/.test(no.text), no.text);
    // out of P while it waited: not sent again
    const c = rig({ on: true });
    c.st.replies = [[0x7F, 0x2E, 0x21]];
    c.st.onWait = () => { c.st.stage = 'D'; };
    const moved = await switchOff(c);
    assert.deepStrictEqual(c.st.writes, [0]);
    assert.ok(!moved.ok && /not sent again/.test(moved.text) && /selector in p/.test(moved.text), moved.text);
});

test('F366: the Cancel key is read only standing still with the ignition on or the car ready', async () => {
    for (const cond of [7, 8, 10, null]) {
        const r = rig({ on: true, cond: cond });
        await run(r, 1000);
        assert.ok(bdcReads(r) > 0, 'state ' + cond);
    }
    for (const cond of [2, 5, 12]) {
        const r = rig({ on: true, cond: cond });
        await hold(r, 6000);
        assert.strictEqual(bdcReads(r), 0, 'state ' + cond); assert.strictEqual(r.st.fired.length, 0);
    }
    const moving = rig({ on: true, cond: 10, speed: 30 });
    await run(moving, 2000);
    assert.strictEqual(bdcReads(moving), 0, 'driving');
    // leaving the window drops a hold in progress
    const r = rig({ on: true, cond: 7 });
    await run(r, 500);
    r.st.key = PRESSED; await run(r, 3000);
    r.st.cond = 5; await run(r, 500);
    r.st.cond = 7; await run(r, 2000);
    assert.strictEqual(r.st.fired.length, 0, 'the hold started again');
    // and the DSC is not asked with the ignition off
    const off = rig({ on: true, cond: 5 });
    await run(off, 6000);
    assert.strictEqual(off.st.reads.filter((q) => q[0] === 0x29).length, 0);
});

test('F365: engine off is the car\'s state 7; READY and the ignition off are refused with what to do', async () => {
    // state 7 with an engine speed left over from the drive: engine off
    const r = rig({ on: true, index: '0F2510', cond: 7, rpm: 900, vtg: VTG_ON_STILL, vtgAfter: VTG_OFF });
    await switchOff(r);
    assert.deepStrictEqual(r.st.writes, [0]);
    // a plug-in hybrid in READY: the engine stands, the DSC would refuse
    const phev = rig({ on: true, index: '0F2510', cond: 10, rpm: 0 });
    await switchOff(phev);
    assert.strictEqual(phev.st.writes.length, 0);
    assert.ok(/not ready/.test(phev.st.fired[0].text), phev.st.fired[0].text);
    const off = rig({ on: true, index: '0F2510', cond: 5, rpm: 0 });
    const eng = off.xd.checks().filter((c) => /engine off/i.test(c.label))[0];
    assert.ok(eng.ok === false && /ignition on/.test(eng.label), eng.label);
    // NRC 33 names the diagnostic mode
    const lock = rig({ on: true, index: '0F2510', rpm: 0, writeReply: [0x7F, 0x2E, 0x33] });
    const res = await switchOff(lock);
    assert.ok(/diagnostic mode/.test(res.text), res.text);
});

test('F364: DSC_G20 with the engine off: a DBE1 00 says nothing, the transfer case tells the mode', async () => {
    // all wheel drive, engine off: no "reads off"
    const a = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, dbe1: 0, vtg: VTG_ON_STILL });
    await run(a, 1000);
    assert.strictEqual(a.xd.view().state, 'normal'); assert.ok(!/reads off/.test(a.xd.view().note || ''), a.xd.view().note);
    // really off (our record): stays off
    const b = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, dbe1: 0, vtg: VTG_OFF, record: { off: true, index: '0F2510' } });
    await run(b, 1000);
    assert.strictEqual(b.xd.view().off, true);
    // our record, an ignition cycle brought it back: the transfer case says on, the record clears
    const c = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, dbe1: 0, vtg: VTG_ON, record: { off: true, index: '0F2510' } });
    await run(c, 1000);
    assert.strictEqual(c.xd.view().off, false); assert.ok(!c.st.record || c.st.record.off === false);
    // no transfer case answer: not known, nothing claimed
    const d = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, dbe1: 0 });
    await run(d, 1000);
    // (F268, T723): unread is not normal, and no off is offered on a state that was never read
    assert.strictEqual(d.xd.view().state, null); assert.ok(!d.xd.view().note);
    assert.ok(/not read yet/.test(d.xd.view().text), d.xd.view().text);
    assert.ok(/has not been read/.test(d.xd.blocker('off') || ''), d.xd.blocker('off'));
    // with the engine running DBE1 counts as it is
    const e = rig({ on: true, index: '0F2510', cond: 10, rpm: 800, dbe1: 0 });
    await run(e, 1000);
    assert.strictEqual(e.xd.view().state, 'off');
    // the write is read back from the transfer case
    const w = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, vtg: VTG_ON_STILL, vtgAfter: VTG_OFF });
    const res = await switchOff(w);
    assert.ok(res.ok && /transfer case reads it back as off/.test(res.text), res.text);
    const wrong = rig({ on: true, index: '0F2510', cond: 7, rpm: 0, vtg: VTG_ON_STILL });
    const bad = await switchOff(wrong);
    assert.ok(bad.mismatch, 'the transfer case still says on: ' + bad.text);
    const none = rig({ on: true, index: '0F2510', cond: 7, rpm: 0 });
    const un = await switchOff(none);
    assert.ok(un.ok && un.unconfirmed && /not read back/.test(un.text), un.text);
    assert.strictEqual(none.xd.view().stopped, false);
});

test('helpers: the transfer case mode from 22 DB 32', () => {
    const q = (d) => XD.vtgValue([0x62, 0xDB, 0x32].concat(d));
    assert.strictEqual(q(VTG_OFF), 0); assert.strictEqual(q(VTG_ON), 1); assert.strictEqual(q(VTG_ON_STILL), 1);
    assert.strictEqual(q([0, 0, 0, 0, 0, 0, 0x00, 0x1B]), 1); assert.strictEqual(q([0, 0, 0, 0, 0, 0, 0x00, 0x21]), 1);
    assert.strictEqual(q([0, 0, 0, 0, 0, 0, 0x00]), null, 'too short');
    assert.strictEqual(XD.vtgValue([0x7F, 0x22, 0x31]), null);
});

test('helpers: SGBD index and the DBE1 value', () => {
    assert.strictEqual(XD.sgbdIndex(ID('0F2850')), '0F2850');
    assert.strictEqual(XD.sgbdIndex([0x7F, 0x22, 0x31]), '');
    assert.strictEqual(XD.lmvValue([0x62, 0xDB, 0xE1, 0x00]), 0);
    assert.strictEqual(XD.lmvValue([0x62, 0xDB, 0xE1, 0x01]), 1);
    assert.strictEqual(XD.lmvValue([0x7F, 0x22, 0x31]), null);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    if (failed) { console.log(failed + ' failed'); process.exit(1); }
    console.log('all ' + tests.length + ' passed');
})();
