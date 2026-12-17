// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Exhaust's tests: the rules (hysteresis, priority, the "and", the flaps), the flap state machine (simulated until
 * armed, requested / accepted / confirmed, hold, one at a time, the rpm guard), that the link lets nothing but the
 * flap requests through, regeneration detection, the short drives, the ash estimate, the catalyst warm-up and the
 * sound. Plain node, Node 8 compatible:
 *
 *   node tests/p96_exhaust.test.js
 */
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_exhaust');
const R = require(path.join(APP, 'rules'));
const F = require(path.join(APP, 'flap'));
const M = require(path.join(APP, 'model'));
const { check, REQ, ExLink } = require(path.join(APP, 'exlink'));
const DEMO = require(path.join(APP, 'demo'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const MIN = 60000;

/* ---------- the car's own values (F230, F277, F280) ---------- */
test('each car field maps from its own name with its own scale, a no-value code is never a number (F230, F280)', () => {
    const E = require(path.join(__dirname, '..', 'lib', 'engine'));
    // known values: 3 000 rpm, 80 km/h, 21.5 °C outside, 90 °C coolant
    assert.strictEqual(M.CAR.rpm({ actualValueRPMEngineCrankshaft: 12000 }), 3000);
    assert.strictEqual(M.CAR.speed({ speedVehicleCentreOfGravity: 5120 }), 80);
    assert.strictEqual(M.CAR.outside({ temperatureExterior: 123 }), 21.5);
    assert.strictEqual(E.engineTemp(138, 'coolant'), 90);
    // each reads only its own field: another field's value (the exterior temperature in a motor field) gives nothing
    assert.strictEqual(M.CAR.rpm({ temperatureExterior: 123 }), null);
    assert.strictEqual(M.CAR.speed({ actualValueRPMEngineCrankshaft: 12000 }), null);
    assert.strictEqual(M.CAR.outside({ speedVehicleCentreOfGravity: 5120 }), null);
    // no-value codes and nothing sent: null, never 0
    assert.strictEqual(M.CAR.rpm({ actualValueRPMEngineCrankshaft: 65535 }), null);
    assert.strictEqual(M.CAR.speed({ speedVehicleCentreOfGravity: 65535 }), null);
    assert.strictEqual(M.CAR.outside({ temperatureExterior: 255 }), null);
    [undefined, null, {}, 'x', { actualValueRPMEngineCrankshaft: NaN }, { actualValueRPMEngineCrankshaft: -4 }].forEach((x) => {
        assert.strictEqual(M.CAR.rpm(x), null, JSON.stringify(x));
        assert.strictEqual(M.CAR.speed(x), null, JSON.stringify(x));
        assert.strictEqual(M.CAR.outside(x), null, JSON.stringify(x));
    });
    assert.strictEqual(E.engineTemp(undefined, 'coolant'), null);
    assert.strictEqual(E.engineTemp(255, 'coolant'), null);
    // a standing car's 0 km/h and an engine at rest are real values
    assert.strictEqual(M.CAR.speed({ speedVehicleCentreOfGravity: 0 }), 0);
    assert.strictEqual(M.CAR.rpm({ actualValueRPMEngineCrankshaft: 0 }), 0);
});
test('the manifest asks the car only for optional values, none mandatory, and no subscribe only name with a getter (F277)', () => {
    const spec = require(path.join(APP, 'app.json'));
    Object.keys(spec.signals).forEach((iface) => {
        const s = spec.signals[iface];
        assert.ok(typeof s._optional === 'string' && s._optional, iface + ' is not optional');
        Object.keys(s).filter((k) => k[0] !== '_').forEach((k) => {
            if (/^(statusDisplaySpeed|statusDisplayXAD|statusForesight)$/.test(k)) assert.strictEqual(s[k], 's', k + ' must be subscribe only');
        });
    });
    assert.ok(!spec.mandatory && !spec.required, 'a mandatory list in the manifest');
});

/* ---------- rules ---------- */
test('above with hysteresis: on above 3 000, off only below 2 500', () => {
    const r = new R.Rules([{ id: 1, name: 'a', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 } }]);
    const at = (rpm) => { r.tick({ rpm: rpm }); return r.pick('both') ? 'OPEN' : 'CAR'; };
    assert.deepStrictEqual([2900, 3100, 2700, 2501, 2499, 2700, 3001].map(at), ['CAR', 'OPEN', 'OPEN', 'OPEN', 'CAR', 'CAR', 'OPEN']);
});
test('below with hysteresis: coolant below 50 holds until 55', () => {
    const r = new R.Rules([{ id: 1, name: 'q', on: true, action: 'CLOSED', when: { kind: 'coolant', op: 'below', value: 50 } }]);
    const at = (c) => { r.tick({ coolant: c }); return !!r.pick('both'); };
    assert.deepStrictEqual([20, 49, 52, 54.9, 55, 52, 49.9].map(at), [true, true, true, true, false, false, true]);
});
test('priority: the top rule that holds wins, a switched off rule never', () => {
    const list = R.defaults();
    const r = new R.Rules(list);
    r.tick({ coolant: 30, rpm: 3500, load: 90, mode: 1 });
    assert.strictEqual(r.pick('both').name, 'Quiet start');
    r.tick({ coolant: 90, rpm: 3500, load: 90, mode: 1 });
    assert.strictEqual(r.pick('both').name, 'Above 3 000 rpm');
    list[1].on = false;
    r.tick({ coolant: 90, rpm: 3500, load: 90, mode: 1 });
    assert.strictEqual(r.pick('both').name, 'Full throttle');
    r.tick({ coolant: 90, rpm: 1500, load: 20, mode: 'SPORT_DYNAMIC' });
    assert.strictEqual(r.pick('both').name, 'Sport mode');
    r.tick({ coolant: 90, rpm: 1500, load: 20, mode: 4 });
    assert.strictEqual(r.pick('both'), null);
});
test('an unknown value never holds (no engine speed: no rpm rule)', () => {
    const r = new R.Rules([{ id: 1, name: 'a', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 } }]);
    r.tick({ rpm: 4000 }); assert.ok(r.pick('both'));
    r.tick({ rpm: null }); assert.strictEqual(r.pick('both'), null);
});
test('the "and" condition: both must hold, each with its own hysteresis', () => {
    const r = new R.Rules([{ id: 1, name: 'a', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 }, and: { kind: 'mode', op: 'is', value: 'sport' } }]);
    r.tick({ rpm: 3500, mode: 4 }); assert.strictEqual(r.pick('both'), null);
    r.tick({ rpm: 3500, mode: 1 }); assert.ok(r.pick('both'));
    r.tick({ rpm: 2600, mode: 1 }); assert.ok(r.pick('both'));
    r.tick({ rpm: 2400, mode: 1 }); assert.strictEqual(r.pick('both'), null);
});
test('time of day over midnight, and gear', () => {
    const c = { kind: 'time', op: 'between', value: [22 * 60, 6 * 60] };
    assert.deepStrictEqual([21 * 60, 22 * 60, 23 * 60 + 59, 0, 5 * 60 + 59, 6 * 60].map((m) => R.holds(c, m, false)), [false, true, true, true, true, false]);
    const g = { kind: 'gear', op: 'above', value: 3 };
    assert.deepStrictEqual([2, 3, 4, 6].map((v) => R.holds(g, v, true)), [false, false, true, true]);
});
test('two flaps: a rule for the left flap does not decide the right one', () => {
    const r = new R.Rules([
        { id: 1, name: 'left open', on: true, action: 'OPEN', flap: 'left', when: { kind: 'rpm', op: 'above', value: 2000 } },
        { id: 2, name: 'all closed', on: true, action: 'CLOSED', when: { kind: 'rpm', op: 'above', value: 1000 } },
    ]);
    r.tick({ rpm: 2500 });
    assert.strictEqual(r.pick('left').name, 'left open');
    assert.strictEqual(r.pick('right').name, 'all closed');
});
test('drive modes as three classes, names and numbers, hybrids too', () => {
    assert.deepStrictEqual([1, 3, 4, 7, 10, 15, 20, 0, 'ECO_PRO_EFFICIENT', 'SPORT_DYNAMIC', 'COMFORT'].map(R.modeClass),
        ['sport', 'sport', 'comfort', 'eco', 'comfort', 'sport', 'eco', null, 'eco', 'sport', 'comfort']);
});
test('rule words', () => {
    const d = R.defaults();
    assert.strictEqual(R.describe(d[1]), 'Open above 3 000 rpm, back below 2 500');
    assert.strictEqual(R.describe(d[0]), 'Close while the coolant is below 50 °C, back above 55');
    assert.strictEqual(R.describe(d[4]), 'Close from 22:00 to 06:00');
    assert.strictEqual(R.autoName({ when: { kind: 'speed', op: 'below', value: 40 } }), 'Below 40 km/h');
    const c = R.condFor('time');
    R.stepCond(c, -1, 1);
    assert.deepStrictEqual(c.value, [22 * 60, 5 * 60 + 30]);
});

/* ---------- the flap ---------- */
function fakeLink(opts) {
    const o = opts || {};
    const link = { sent: [], pct: null, send(unit, kind, armed) {
        if (armed !== true) throw new Error('not armed');
        link.sent.push(unit.addr.toString(16) + ' ' + kind);
        link.pct = kind === 'open' ? 10 : kind === 'closed' ? 90 : 50;
        const refuse = typeof o.refuse === 'function' ? o.refuse() : o.refuse === true;
        return new Promise((r) => setTimeout(() => r({ ok: !refuse, detail: refuse ? 'not now (conditions)' : 'accepted', notNow: refuse }), o.delay || 0));
    }, readFlap() { return Promise.resolve(o.noRead ? null : link.pct); } };
    return link;
}
test('disarmed: simulated, nothing reaches the car', async () => {
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => false });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    assert.deepStrictEqual(link.sent, []);
    const v = c.view('both');
    assert.strictEqual(v.confirmed, 'OPEN');
    assert.ok(v.simulated);
    assert.strictEqual(F.stateWords(v), 'simulated: nothing is sent to the car');
});
test('armed: requested, accepted, confirmed only from the read-back', async () => {
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => true, hold: () => false });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'CLOSED', true);
    assert.deepStrictEqual(link.sent, ['12 closed']);
    assert.strictEqual(c.view('both').confirmed, 'CLOSED');
    await c.set('both', 'OEM', true);
    const v = c.view('both');
    assert.strictEqual(v.accepted, true);
    assert.strictEqual(v.confirmed, 'UNKNOWN');                      // handed back: no tester value to read
    assert.strictEqual(F.stateWords(v), 'handed back to the car');
    const link2 = fakeLink({ noRead: true }), c2 = new F.FlapControl({ link: link2, armed: () => true, hold: () => false });
    c2.setUnits([{ addr: 0x12, el: true }]);
    await c2.set('both', 'OPEN', true);
    assert.strictEqual(F.stateWords(c2.view('both')), 'accepted, not read back yet');
});
test('a refused command is shown as refused, never as done', async () => {
    const c = new F.FlapControl({ link: fakeLink({ refuse: true }), armed: () => true, hold: () => false });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    const v = c.view('both');
    assert.strictEqual(v.accepted, false);
    assert.strictEqual(v.confirmed, 'UNKNOWN');
    assert.strictEqual(F.stateWords(v), 'not sent: not now (conditions)');
});
test('one command at a time: CAR pressed during one goes right after it', async () => {
    const link = fakeLink({ delay: 20 }), c = new F.FlapControl({ link: link, armed: () => true, hold: () => false });
    c.setUnits([{ addr: 0x12, el: true }]);
    const a = c.set('both', 'OPEN', true);
    c.set('both', 'OEM', true);
    await a;
    await new Promise((r) => setTimeout(r, 60));
    assert.deepStrictEqual(link.sent, ['12 open', '12 oem']);
});
test('hold: OPEN sent again every hold period while armed, stops on CAR', async () => {
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => true, hold: () => true, holdMs: 15 });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    // Wait for the repeats rather than a fixed 50 ms: Windows timers tick about every 15.6 ms,
    // so a 15 ms hold may fire only twice in 50 ms. Two seconds is the give-up point.
    const t0 = Date.now();
    while (link.sent.length < 3 && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 10));
    const n = link.sent.length;
    assert.ok(n >= 3, 'held ' + n);
    await c.set('both', 'OEM', true);
    const m = link.sent.length;
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(link.sent.length, m);
    c.stop();
});
test('hold: an error in the hold timer goes to the app guard, never ends the app (F286, T657)', async () => {
    const G = require(path.join(__dirname, '..', 'lib', 'guard'));
    const lines = [], guard = new G.Guard({ warn: (s) => lines.push(s) }, { tag: 'exhaust' });
    let boom = false;
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => true, hold: () => { if (boom) throw new Error('hold read'); return true; }, holdMs: 10, guard: guard });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    boom = true;
    const t0 = Date.now();
    while (!guard.count('flap hold') && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 10));
    assert.ok(guard.count('flap hold') >= 1, 'counted ' + guard.count('flap hold'));
    assert.ok(lines.some((l) => /^exhaust: flap hold failed: hold read/.test(l)), lines.join(' | '));
    c.stop();
    // with no guard, the same error is only the control's own log line
    const warns = [];
    let boom2 = false;
    const c2 = new F.FlapControl({ link: fakeLink(), armed: () => true, hold: () => { if (boom2) throw new Error('x'); return true; }, holdMs: 10, log: { info() {}, warn: (s) => warns.push(s) } });
    c2.setUnits([{ addr: 0x12, el: true }]);
    await c2.set('both', 'OPEN', true);
    boom2 = true;
    const t1 = Date.now();
    while (!warns.length && Date.now() - t1 < 2000) await new Promise((r) => setTimeout(r, 10));
    assert.ok(warns.some((l) => /^flap hold: Error: x/.test(l)), warns.join(' | '));
    c2.stop();
});
test('main: every timer body and the link callback of Exhaust is guarded (F286, T657)', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/const appGuard = new G\.Guard\(log, \{ tag: 'exhaust' \}\)/.test(src), 'the guard');
    const bare = [];
    src.split('\n').forEach((l, i) => {
        const m = /\b(setInterval|setTimeout)\(\s*([^,]*)/.exec(l);
        if (m && !/^safe\(/.test(m[2]) && !/^r\b|^done\b/.test(m[2])) bare.push((i + 1) + ': ' + l.trim());
    });
    assert.deepStrictEqual(bare, []);
    assert.ok(/link\.onAvailable\(safe\(/.test(src), 'link callback');
    assert.ok(/const probe = safe\('flap probe'/.test(src), 'probe');
});
test('hold: a "not now" from the engine unit keeps the hold, it goes again next period (F254)', async () => {
    let n = 0;
    const link = fakeLink({ refuse: () => ++n <= 2 }), c = new F.FlapControl({ link: link, armed: () => true, hold: () => true, holdMs: 15 });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    assert.strictEqual(c.view('both').accepted, false);
    // the third command is in link.sent as it leaves; its reply comes a moment later, so wait for that too
    const t0 = Date.now();
    while (!(link.sent.length >= 3 && c.view('both').accepted === true) && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 10));
    assert.ok(link.sent.length >= 3, 'sent again ' + link.sent.length);
    assert.strictEqual(c.view('both').accepted, true, 'taken once the car allows it');
    c.stop();
    const l2 = fakeLink({ refuse: true }), c2 = new F.FlapControl({ link: l2, armed: () => true, hold: () => false, holdMs: 15 });
    c2.setUnits([{ addr: 0x12, el: true }]);
    await c2.set('both', 'OPEN', true);
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(l2.sent.length, 1, 'Hold off: not sent again');
});
test('hold: nothing is sent again once engine and ignition are off; it goes again when the car is on', async () => {
    let on = true;
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => true, hold: () => true, awake: () => on, holdMs: 10 });
    c.setUnits([{ addr: 0x12, el: true }]);
    await c.set('both', 'OPEN', true);
    on = false;
    await new Promise((r) => setTimeout(r, 80));
    const n = link.sent.length;
    await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(link.sent.length, n);
    assert.strictEqual(F.stateWords(c.view('both')), 'engine and ignition off: goes again when the car is on');
    assert.strictEqual(c.flaps.both.sent, 'OEM');                    // so the next tick with the car on sends OPEN
    on = true;
    await c.set('both', 'OPEN');
    assert.strictEqual(link.sent.length, n + 1);
    assert.ok(!c.view('both').rest);
    c.stop();
});
test('the controlled flap: its position is read and logged, and never called OPEN or CLOSED', async () => {
    const lines = [];
    const link = { send: () => Promise.resolve({ ok: true, detail: 'accepted', via: 'ger' }), readFlap: () => Promise.resolve(0), readPosition: () => Promise.resolve([90, 90]) };
    const c = new F.FlapControl({ link: link, armed: () => true, hold: () => false, settleMs: 0, log: { info: (s) => lines.push(s), warn() {} } });
    c.setUnits([{ addr: 0x12, el: false, ger: true }]);
    await c.set('both', 'OPEN', true);
    const v = c.view('both');
    assert.strictEqual(v.confirmed, 'UNKNOWN');
    assert.strictEqual(F.stateWords(v), 'accepted, the car reads the flap at 90 %');
    assert.ok(/position 90 \/ 90 %/.test(lines.join()));
});
test('the position from 22 65 1E: both banks, 81.92 counts to the per cent', async () => {
    const x = Object.create(ExLink.prototype);
    let reply = [0x62, 0x65, 0x1E, 0x1C, 0xCD, 0x03, 0x33];
    x._flapRead = (a, did) => { assert.strictEqual(did, 0x651E); return Promise.resolve(reply); };
    assert.deepStrictEqual(await x.readPosition({ addr: 0x12, ger: true }), [90, 10]);
    reply = [0x7F, 0x22, 0x31];
    assert.strictEqual(await x.readPosition({ addr: 0x12, ger: true }), null);
    assert.strictEqual(await x.readPosition({ addr: 0x12, ger: false }), null);
});
test('two flaps: left and right each to its own engine unit, "both" sends both', async () => {
    const link = fakeLink(), c = new F.FlapControl({ link: link, armed: () => true, hold: () => false });
    c.setUnits([{ addr: 0x12, el: true }, { addr: 0x13, el: true }]);
    assert.deepStrictEqual(c.sides(), ['left', 'right']);
    await c.set('right', 'OPEN', true);
    await c.set('both', 'CLOSED', true);
    assert.deepStrictEqual(link.sent, ['13 open', '12 closed', '13 closed']);
    c.setUnits([{ addr: 0x12, el: true }, { addr: 0x13, el: true }], 2);
    assert.strictEqual(c.flaps.left.unit.addr, 0x13);
});
test('decide: modes, rules and the rpm guard for Close', () => {
    const rule = { name: 'Quiet start', action: 'CLOSED' };
    assert.strictEqual(F.decide({ mode: 'OEM' }).action, 'OEM');
    assert.strictEqual(F.decide({ mode: 'OPEN' }).action, 'OPEN');
    assert.strictEqual(F.decide({ mode: 'AUTO', rule: null }).reason, 'no rule matched');
    let d = F.decide({ mode: 'AUTO', rule: rule, rpm: 2000, limit: 4000, armed: true });
    assert.strictEqual(d.action, 'CLOSED');
    d = F.decide({ mode: 'AUTO', rule: rule, rpm: 4200, limit: 4000, armed: true, paused: d.paused });
    assert.strictEqual(d.action, 'OEM');
    d = F.decide({ mode: 'AUTO', rule: rule, rpm: 3700, limit: 4000, armed: true, paused: d.paused });
    assert.strictEqual(d.action, 'OEM');                             // stays handed back until 500 rpm below
    d = F.decide({ mode: 'AUTO', rule: rule, rpm: 3400, limit: 4000, armed: true, paused: d.paused });
    assert.strictEqual(d.action, 'CLOSED');
    assert.strictEqual(F.decide({ mode: 'CLOSED', rpm: null, limit: 4000, armed: true }).action, 'OEM');
    assert.strictEqual(F.decide({ mode: 'CLOSED', rpm: null, limit: 4000, armed: false }).action, 'CLOSED');
    assert.strictEqual(F.decide({ mode: 'CLOSED', rpm: 6000, limit: 0, armed: true }).action, 'CLOSED');
});

/* ---------- the link ---------- */
test('the link lets only the flap requests through', () => {
    Object.keys(REQ).forEach((k) => Object.keys(REQ[k]).forEach((a) => assert.ok(check(0x12, 0x2F, REQ[k][a]))));
    assert.ok(check(0x13, 0x2F, REQ.el.open));
    const no = [[0x12, 0x2F, [0x60, 0xFD, 0x03, 0x13, 0x88]], [0x12, 0x2E, [0x60, 0xFD, 0x00]], [0x12, 0x31, [0x01, 0x02]], [0x40, 0x2F, REQ.el.open],
        [0xDF, 0x2F, REQ.el.oem], [0x12, 0x14, [0xFF, 0xFF, 0xFF]], [0x12, 0x2F, [0x02, 0x05]], [0x12, 0x2F, [0x01, 0x00]], [0x12, 0x2F, [0x60, 0xFD, 0x03, 0x03]]];
    no.forEach((q) => assert.throws(() => check(q[0], q[1], q[2])));
});
test('the link refuses to send when not armed', async () => {
    const { ExLink } = require(path.join(APP, 'exlink'));
    const l = Object.create(ExLink.prototype);
    let threw = false;
    try { await l.send({ addr: 0x12, el: true }, 'open', false); } catch (e) { threw = !!e.blocked; }
    assert.ok(threw);
});
test('through an MHD map: MHD\'s own control first, held while driving; a unit without MHD goes BMW\'s way (I76)', async () => {
    const mk = (mhd) => {
        const l = Object.create(ExLink.prototype), sent = [];
        l.log = { info() {}, warn() {} };
        l.testDiag = { physical: async (addr, sid, data) => {
            check(addr, sid, data); sent.push(data.map((b) => b.toString(16)).join(' '));
            if (data[0] === 0x02) return mhd ? [0x6F].concat(data) : [0x7F, 0x2F, 0x31];
            return [0x6F].concat(data.slice(0, 3));
        } };
        return { l, sent };
    };
    const a = mk(true), u = { addr: 0x12, el: true };
    assert.strictEqual((await a.l.send(u, 'open', true, { mhd: true })).via, 'mhd');
    assert.strictEqual((await a.l.send(u, 'oem', true, { mhd: true })).via, 'mhd');
    assert.deepStrictEqual(a.sent, ['2 1', '2 0'], 'only MHD\'s own requests');
    const b = mk(false), v = { addr: 0x12, el: true };
    assert.strictEqual((await b.l.send(v, 'closed', true, { mhd: true })).via, 'el');
    assert.strictEqual(v.mhd, false, 'refused once: not asked again');
    await b.l.send(v, 'open', true, { mhd: true });
    assert.deepStrictEqual(b.sent, ['2 2', '60 fd 3 23 28', '60 fd 3 3 e8']);
    const n = mk(false);
    n.l.testDiag.physical = async (addr, sid, data) => { n.sent.push(data.map((b) => b.toString(16)).join(' ')); return [0x7F, 0x2F, 0x22]; };
    const x = { addr: 0x12, el: true }, rn = await n.l.send(x, 'open', true, { mhd: true });
    assert.ok(!rn.ok && rn.notNow && rn.via === 'mhd', 'not now from MHD');
    assert.ok(x.mhd !== false, '"not now" is no proof there is no MHD (F254)');
    assert.deepStrictEqual(n.sent, ['2 1'], 'the BMW override is not tried in its place');
    const c = mk(true), w = { addr: 0x12, el: true };
    await c.l.send(w, 'open', true, {});
    assert.deepStrictEqual(c.sent, ['60 fd 3 3 e8'], 'the setting off: never MHD');
    assert.ok(require(path.join(APP, 'view')).APP_ROWS.some((r) => r.key === 'mhdFlap' && r.default === 'off'), 'off by default');
});
test('the flap probe: a sleeping engine unit is no proof, a refusal is (F111)', async () => {
    const { ExLink } = require(path.join(APP, 'exlink'));
    const probe = async (reply) => {
        const l = Object.create(ExLink.prototype);
        l.log = { info() {} };
        l._flapRead = (addr, did) => Promise.resolve(reply(did));
        return { units: await l.probe(), answered: l.answered };
    };
    assert.deepStrictEqual(await probe(() => null), { units: [], answered: false });
    assert.deepStrictEqual(await probe(() => [0x7F, 0x22, 0x31]), { units: [], answered: true });
    const ok = await probe((did) => (did === 0x62FD ? [0x62, 0x62, 0xFD, 0, 0] : null));
    assert.deepStrictEqual(ok, { units: [{ addr: 0x12, el: true, ger: false }], answered: true });
});
test('the rules\' engine unit values: only load and exhaust temperature, only from switched-on rules (F34)', () => {
    const r = new R.Rules(R.defaults());                   // Full throttle (load) is on by default, no exhaust rule
    assert.deepStrictEqual(r.diagKeys(), ['engLoad']);
    r.list.forEach((x) => { if (x.when.kind === 'load') x.on = false; });
    assert.deepStrictEqual(r.diagKeys(), []);
    r.list.push({ id: 9, name: 'Hot', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 }, and: { kind: 'egt', op: 'above', value: 400 } });
    assert.deepStrictEqual(r.diagKeys(), ['egt']);
});
test('the link: hidden and not needed, nothing is read; the engine\'s facts stay screen-only', async () => {
    const { ExLink } = require(path.join(APP, 'exlink'));
    const l = Object.create(ExLink.prototype);
    l.shown = false; l.background = false;
    assert.strictEqual(await l.value(0x5813), null);       // never reaches the link (none is behind this one)
    l.setBackground(true);
    assert.strictEqual(l.background, true);
    assert.strictEqual(l.engineLink(), null);
});

/* ---------- the engine unit's values ---------- */
test('values from the engine unit, and fillers not believed', () => {
    const e = M.CATALOG.pfTemp[0];
    assert.strictEqual(Math.round(M.decode(e, [0x62, 0x57, 0x9B, 0x20, 0x12])), 548);     // 8210 x 0.1 - 273.14
    assert.strictEqual(M.decode(e, [0x62, 0x57, 0x9C, 0x20, 0x12]), null);               // another identifier
    assert.strictEqual(M.decode(e, [0x7F, 0x22, 0x31]), null);
    assert.strictEqual(M.decode(M.CATALOG.soot[0], [0x62, 0x57, 0x74, 0x23, 0x8C]), 9.1);
    assert.strictEqual(M.decode(M.CATALOG.soot[0], [0x62, 0x57, 0x74, 0xFF, 0xFF]), null);  // -0.001 g
    assert.strictEqual(M.decode(M.CATALOG.engLoad[0], [0x62, 0x58, 0x13, 96]), 72);
});

/* ---------- regeneration ---------- */
function drive(reg, t0, mins, f) { for (let s = 0; s <= mins * 60; s += 10) reg.feed(t0 + s * 1000, f(s / 60)); }
test('regeneration: hot filter and falling soot, complete', () => {
    const reg = new M.Regen([]), t0 = Date.UTC(2026, 10, 20, 8);
    drive(reg, t0, 30, (m) => {
        const burning = m > 5 && m < 23;
        const soot = m <= 5 ? 9.1 : m < 23 ? 9.1 - (m - 5) * 0.35 : 2.8;
        return { pfTemp: burning ? 600 + 20 * Math.sin(m) : m < 5 ? 420 : 430, soot: soot, load: soot / 9.1 * 80, km: 100 + m };
    });
    assert.strictEqual(reg.history.length, 1);
    const r = reg.history[0];
    assert.ok(!r.cut);
    assert.ok(r.mins >= 16 && r.mins <= 20, 'mins ' + r.mins);
    assert.ok(r.peak >= 615 && r.peak <= 621, 'peak ' + r.peak);
    assert.ok(r.loadBefore > 78 && r.loadAfter < 30);
    assert.strictEqual(reg.cur, null);
});
test('regeneration under way: burn rate, calibrating, progress and time left down to the target (I131)', () => {
    const fig = { hot: 550, cool: 450 }, reg = new M.Regen([], fig, 640), t0 = Date.UTC(2026, 10, 20, 8);
    // a diesel says it runs; soot from 20 g falling 0.5 g a minute, driven at 60 km/h, read every 5 s
    const at = (s) => ({ pfTemp: 620, state: 2, soot: 20 - 0.5 * s / 60, load: 60, km: Math.round(1000 + s / 60), odo: 1000 + s / 60, sinceKm: 640 + s / 60 });
    for (let s = 0; s <= 30; s += 5) reg.feed(t0 + s * 1000, at(s));
    let n = reg.now(t0 + 30000, M.REGEN_TARGET);
    assert.ok(n.calibrating && n.rate == null && n.minsLeft == null, 'under a minute of samples: calibrating ' + JSON.stringify(n));
    for (let s = 35; s <= 240; s += 5) reg.feed(t0 + s * 1000, at(s));
    n = reg.now(t0 + 240000, M.REGEN_TARGET);
    assert.ok(!n.calibrating && Math.abs(n.rate - 0.5) < 0.01, 'rate ' + n.rate);
    // 18 g now, 12 g left to 6 g at 0.5 g a minute: 24 min; at 60 km/h 24 km
    assert.ok(Math.abs(n.minsLeft - 24) < 0.5 && Math.abs(n.kmLeft - 24) < 1, JSON.stringify(n));
    assert.ok(Math.abs(n.progress - 2 / 14) < 0.01 && n.target === 6, 'progress ' + n.progress);
    // a petrol car (no target): the rate only
    const p = reg.now(t0 + 240000, null);
    assert.ok(p.rate != null && p.progress == null && p.minsLeft == null && p.target == null);
    // soot no longer falling: no rate and no time left, never a negative one
    for (let s = 245; s <= 480; s += 5) reg.feed(t0 + s * 1000, Object.assign(at(240), { odo: 1000 + s / 60 }));
    n = reg.now(t0 + 480000, M.REGEN_TARGET);
    assert.ok(!n.calibrating && n.rate == null && n.minsLeft == null && n.progress > 0, JSON.stringify(n));
    // the soot falls again: only the last 3 minutes count, so the flat stretch before is soon out of the line
    for (let s = 485; s <= 720; s += 5) reg.feed(t0 + s * 1000, Object.assign(at(s - 240), { odo: 1000 + s / 60 }));
    n = reg.now(t0 + 720000, M.REGEN_TARGET);
    assert.ok(Math.abs(n.rate - 0.5) < 0.01, 'rate again ' + n.rate);
});
test('regeneration: a dip under the end temperature shorter than 30 s does not split one in two (I215)', () => {
    const reg = new M.Regen([]), t0 = Date.UTC(2026, 10, 20, 8);
    drive(reg, t0, 30, (m) => {
        const burning = m > 5 && m < 23, dip = m >= 12 && m < 12.4;      // 20 s at 470 C (under 480) in the middle
        const soot = m <= 5 ? 9.1 : m < 23 ? 9.1 - (m - 5) * 0.35 : 2.8;
        return { pfTemp: dip ? 470 : burning ? 600 : 430, soot: soot, load: soot / 9.1 * 80 };
    });
    assert.strictEqual(reg.history.length, 1, JSON.stringify(reg.history));
    assert.ok(!reg.history[0].cut && reg.history[0].mins >= 16, JSON.stringify(reg.history[0]));
    // under it for 30 s: over
    const two = new M.Regen([]);
    drive(two, t0, 12, (m) => ({ pfTemp: m > 2 && m < 8 ? 610 : 450, soot: m > 2 ? Math.max(6, 9 - (m - 2) * 0.3) : 9, load: 80 }));
    assert.strictEqual(two.cur, null);
    assert.ok(two.history.length === 1 && two.history[0].end - (t0 + 8 * MIN) >= 30000 && two.history[0].end - (t0 + 8 * MIN) <= 40000, JSON.stringify(two.history));
});
test('AdBlue level: soon under 2400 km or 15 %, now under 1000 km (I215)', () => {
    assert.strictEqual(M.adblueLevel(60, 6200), 'ok');
    assert.strictEqual(M.adblueLevel(null, 2399), 'soon');
    assert.strictEqual(M.adblueLevel(14, null), 'soon');
    assert.strictEqual(M.adblueLevel(30, 999), 'now');
    assert.strictEqual(M.adblueLevel(null, null), 'ok');
});
test('regeneration: a hot filter alone is not one, nor a small wobble', () => {
    const reg = new M.Regen([]), t0 = Date.UTC(2026, 10, 20, 8);
    drive(reg, t0, 20, (m) => ({ pfTemp: 640, soot: 9 + 0.05 * Math.sin(m * 3), load: 70 }));
    assert.strictEqual(reg.history.length, 0);
    assert.strictEqual(reg.cur, null);
});
test('regeneration: the engine switched off during one: cut short', () => {
    const reg = new M.Regen([]), t0 = Date.UTC(2026, 10, 20, 8);
    drive(reg, t0, 10, (m) => ({ pfTemp: m > 2 ? 610 : 450, soot: m > 2 ? 9 - (m - 2) * 0.3 : 9, load: 80 }));
    assert.ok(reg.cur);
    assert.ok(reg.now(t0 + 10 * MIN).burnt > 2);
    reg.feed(t0 + 30 * MIN, { pfTemp: 300, soot: 6.6, load: 55 });     // the next drive, 20 minutes later
    assert.strictEqual(reg.history.length, 1);
    assert.ok(reg.history[0].cut);
});
test('a petrol filter burns in slow stretches: seen, joined into one, never cut short for what it left (owner 2026-12-16)', () => {
    const fig = M.regenFigures(M.engineFor({ fuel: 'petrol' }, { soot: true }, {})), t0 = Date.UTC(2026, 11, 16, 8);
    assert.ok(fig.passive && fig.hot === 550 && !M.regenFigures(M.engineFor({ fuel: 'diesel' }, { soot: true }, {})).passive);
    // every 5 s, as with the screen closed: 4.8 g, 0.02 g a minute off from minute 5 to 25, hot only at moments of it
    const run = (reg, f, mins, from) => { for (let s = 0; s <= mins * 60; s += 5) reg.feed((from || t0) + s * 1000, f(s / 60)); };
    const slow = (m) => { const soot = m < 5 ? 4.8 : m < 25 ? 4.8 - (m - 5) * 0.02 : 4.4; return { pfTemp: m > 5 && m < 25 ? (m % 4 < 1 ? 570 : 520) : 440, soot: soot, load: soot / 12 * 100, km: 10 }; };
    const reg = new M.Regen([], fig);
    run(reg, slow, 40);
    assert.strictEqual(reg.history.length, 1, JSON.stringify(reg.history));
    const r = reg.history[0];
    assert.ok(!r.cut && r.partial && r.peak === 570 && Math.abs(r.sootBefore - 4.8) < 0.01 && Math.abs(r.sootAfter - 4.4) < 0.03, JSON.stringify(r));
    assert.ok(r.mins >= 18 && r.mins <= 22, 'mins ' + r.mins);
    assert.strictEqual(new M.Regen([]).feed(t0, slow(0)), null);
    const old = new M.Regen([]);                  // the figures of before, without passive: this one was missed
    run(old, slow, 40);
    assert.strictEqual(old.history.length, 0);
    // two stretches 8 minutes apart are one; a third an hour later is another
    const two = new M.Regen([], fig);
    run(two, (m) => ({ pfTemp: (m > 2 && m < 6) || (m > 14 && m < 18) ? 600 : 450, soot: m < 2 ? 6 : m < 6 ? 6 - (m - 2) * 0.1 : m < 14 ? 5.6 : m < 18 ? 5.6 - (m - 14) * 0.1 : 5.2, load: 45 }), 30);
    assert.strictEqual(two.history.length, 1, JSON.stringify(two.history));
    assert.ok(two.history[0].sootBefore === 6 && two.history[0].sootAfter < 5.25 && two.history[0].start <= t0 + 2 * MIN, JSON.stringify(two.history[0]));
    run(two, (m) => ({ pfTemp: m > 2 && m < 6 ? 600 : 450, soot: m < 2 ? 5.4 : m < 6 ? 5.4 - (m - 2) * 0.1 : 5, load: 42 }), 20, t0 + 90 * MIN);
    assert.strictEqual(two.history.length, 2);
    // still none: a hot filter with a wobble, and soot that falls with the filter never hot
    const none = new M.Regen([], fig);
    run(none, (m) => ({ pfTemp: 640, soot: 4.8 + 0.05 * Math.sin(m * 3), load: 40 }), 40);
    run(none, (m) => ({ pfTemp: 430, soot: 4.8 - m * 0.02, load: 40 }), 30, t0 + 60 * MIN);
    assert.ok(none.history.length === 0 && none.cur === null, JSON.stringify(none.history));
});
test('a regeneration the engine was switched off in is kept without waiting for the next drive', () => {
    const reg = new M.Regen([], M.regenFigures(null)), t0 = Date.UTC(2026, 11, 16, 8);
    drive(reg, t0, 6, (m) => ({ pfTemp: 610, soot: 6 - m * 0.2, load: 50 }));
    assert.ok(reg.cur && !reg.idle(t0 + 7 * MIN) && reg.cur, 'a minute is no switch off');
    assert.ok(reg.idle(t0 + 9 * MIN) && reg.changed && reg.cur === null && reg.history[0].cut);
    assert.ok(!reg.idle(t0 + 20 * MIN));
});
test('the filter watched with the screen closed: what is asked, and when nothing is (F82)', () => {
    const on = (o) => M.watchKeys(Object.assign({ caps: {}, fuel: 'petrol', running: true }, o));
    assert.deepStrictEqual(on({}), ['pfTemp', 'soot', 'load', 'egt']);
    assert.deepStrictEqual(on({ running: false }), [], 'the engine off: the car can sleep');
    assert.deepStrictEqual(on({ fuel: null }), [], 'the engine not known yet: which list is not known');
    assert.deepStrictEqual(on({ fuel: null, caps: { soot: true } }).length, 4);
    assert.deepStrictEqual(on({ caps: { soot: false } }), [], 'a car without a filter');
    assert.deepStrictEqual(on({ fuel: 'diesel', caps: { soot: false, regenState: true } }).slice(4), ['regenState', 'sinceKm']);
});
test('Send a report: what the filter did on the last drives, no place and no VIN', () => {
    const t0 = Date.UTC(2026, 11, 16, 8);
    let L = null;
    [[4.8, 300], [4.82, 560], [4.6, 600], [4.7, 500]].forEach((x) => { L = M.filterTrace(L, t0, { soot: x[0], pfTemp: x[1] }, true, 550); });
    assert.ok(L.length === 1 && L[0].n === 4 && L[0].hidden === 4 && L[0].hot === 2 && L[0].max === 600 && Math.abs(L[0].fall - 0.22) < 0.001, JSON.stringify(L));
    [1, 2, 3].forEach((k) => { L = M.filterTrace(L, t0 + k * 3600000, { soot: 5, pfTemp: null }, false, 550); });
    assert.strictEqual(L.length, 3);
    const txt = M.traceLines(L, [], t0 + 4 * 3600000);
    assert.ok(txt.length === 4 && /soot 5\.00 to 5\.00 g, fell 0\.00, max -- C/.test(txt[0]) && /Regenerations kept: 0/.test(txt[3]), txt.join('|'));
    assert.deepStrictEqual(M.traceLines(null, [], t0), []);
});
test('a diesel: its own identifiers, four byte counters, nothing of the petrol list', () => {
    const D = M.catalogFor('diesel');
    assert.strictEqual(M.catalogFor('petrol'), M.CATALOG);
    assert.strictEqual(M.catalogFor(null), M.CATALOG);
    const petrol = [].concat.apply([], Object.keys(M.CATALOG).map((k) => M.CATALOG[k].map((e) => e.did)));
    Object.keys(D).forEach((k) => D[k].forEach((e) => assert.ok(petrol.indexOf(e.did) < 0, k)));
    assert.strictEqual(M.decode(D.sinceKm[0], [0x62, 0x44, 0xBF, 0x00, 0x04, 0xC2, 0xC0]), 312);
    assert.strictEqual(M.decode(D.sinceKm[0], [0x62, 0x44, 0xBF, 0xFF, 0xFF, 0xFF, 0xFF]), null);
    assert.strictEqual(M.decode(D.sinceKm[0], [0x62, 0x44, 0xBF, 0x00, 0x04]), null);
    assert.ok(Math.abs(M.decode(D.soot[0], [0x62, 0x44, 0xBE, 0x05, 0xBC]) - 22.4) < 0.01);
    assert.strictEqual(M.decode(D.soot[0], [0x62, 0x44, 0xBE, 0xFF, 0xFF]), null);
    assert.ok(Math.abs(M.decode(D.pfTemp[0], [0x62, 0x43, 0x4A, 0x97, 0x6F]) - 600) < 0.01);       // 38767
    assert.ok(Math.abs(M.decode(D.load[0], [0x62, 0x53, 0x71, 0x80, 0x74]) - 45.9) < 0.2);
    // the pressure across the filter from the engine unit (I243): 24467 is 120 hPa; all ones is a filler
    assert.ok(Math.abs(M.decode(D.dpDde[0], [0x62, 0x44, 0xED, 0x5F, 0x93]) - 120) < 0.1);
    assert.strictEqual(M.decode(D.dpDde[0], [0x62, 0x44, 0xED, 0xFF, 0xFF]), null);
    assert.ok(!M.CATALOG.dpDde, 'a petrol unit is not asked for it');
    // the soot at the start and end of the last regeneration, as the unit keeps them (I243): 35177 is 24.1 g; 0 and all ones are none
    assert.ok(Math.abs(M.decode(D.lastSootFrom[0], [0x62, 0x4B, 0x52, 0x89, 0x69]) - 24.1) < 0.01);
    assert.ok(Math.abs(M.decode(D.lastSootTo[0], [0x62, 0x4B, 0x53, 0x80, 0x63]) - 1.0) < 0.01);
    assert.strictEqual(M.decode(D.lastSootFrom[0], [0x62, 0x4B, 0x52, 0x00, 0x00]), null);
    assert.strictEqual(M.decode(D.lastSootTo[0], [0x62, 0x4B, 0x53, 0xFF, 0xFF]), null);
    assert.ok(!M.CATALOG.lastSootFrom && !M.CATALOG.lastSootTo, 'a petrol unit is not asked for them');
    assert.strictEqual(M.lastBurnt(24.1, 1), '24.1 g to 1.0 g of soot');
    assert.strictEqual(M.lastBurnt(3, 5), '', 'a rise is no burn');
    assert.strictEqual(M.lastBurnt(24.1, null), '');
    // the filter's life left as the unit counts it (I243): raw x 10 km; 0 and all ones are none; a petrol unit is not asked
    assert.strictEqual(M.decode(D.filterLeftKm[0], [0x62, 0x4C, 0x78, 0x3A, 0x98]), 150000);
    assert.strictEqual(M.decode(D.filterLeftKm[0], [0x62, 0x4C, 0x78, 0x00, 0x00]), null);
    assert.strictEqual(M.decode(D.filterLeftKm[0], [0x62, 0x4C, 0x78, 0xFF, 0xFF]), null);
    assert.ok(!M.CATALOG.filterLeftKm);
    // the AdBlue tank's litres from the SCR unit 0x0B (I243): raw x 0.00097656 l; all ones is a filler; a petrol unit is not asked
    assert.ok(D.adblueL.every((e) => e.unit === 0x0B) && D.adblueL.map((e) => e.did).join() === [0xE439, 0xD4D1].join());
    assert.ok(Math.abs(M.decode(D.adblueL[0], [0x62, 0xE4, 0x39, 0x2D, 0x9A]) - 11.4) < 0.01);       // 11674
    assert.strictEqual(M.decode(D.adblueL[1], [0x62, 0xD4, 0xD1, 0x00, 0x00]), 0, 'an empty tank');
    assert.strictEqual(M.decode(D.adblueL[0], [0x62, 0xE4, 0x39, 0xFF, 0xFF]), null);
    assert.ok(!M.CATALOG.adblueL && Object.keys(D).filter((k) => k !== 'adblueL').every((k) => D[k].every((e) => !e.unit)), 'the rest goes to the engine unit');
    assert.strictEqual(M.untilByAverage(312, 680), 370);
    assert.strictEqual(M.untilByAverage(900, 680), 0);
    assert.strictEqual(M.untilByAverage(null, 680), null);
});
test('a diesel regeneration: the status with a hot filter starts it, the km counter says it finished', () => {
    const fig = { hot: 550, cool: 450 }, reg = new M.Regen([], fig, 640), t0 = Date.UTC(2026, 10, 20, 8);
    // the status alone, the filter still cold: not yet
    drive(reg, t0, 4, () => ({ pfTemp: 300, soot: 24, state: 2, sinceKm: 650, km: 1000 }));
    assert.strictEqual(reg.cur, null);
    // hot: it runs, through a pause of a minute
    drive(reg, t0 + 5 * MIN, 12, (m) => ({ pfTemp: 610, soot: 24 - m, state: m > 5 && m < 6 ? 0 : 4, sinceKm: 655, km: 1005 }));
    assert.ok(reg.cur && reg.cur.told);
    assert.strictEqual(reg.history.length, 0);
    reg.feed(t0 + 17 * MIN + 10000, { pfTemp: 600, soot: 11, state: 0, sinceKm: 0.1, km: 1017 });
    assert.strictEqual(reg.cur, null);
    assert.strictEqual(reg.history.length, 1);
    assert.strictEqual(reg.history[0].cut, false);
    assert.strictEqual(reg.history[0].mins, 12);
    assert.strictEqual(M.burntText(reg.history[0]), '24.0 g to 12.0 g');
});
test('a diesel regeneration: status gone and the counter runs on, cut short; the counter a little later corrects it', () => {
    const fig = { hot: 550, cool: 450 }, reg = new M.Regen([], fig, 640), t0 = Date.UTC(2026, 10, 20, 8);
    drive(reg, t0, 10, (m) => ({ pfTemp: 610, soot: null, state: m < 5 ? 2 : 0, sinceKm: 650 }));
    assert.strictEqual(reg.history.length, 1);
    assert.strictEqual(reg.history[0].cut, true);
    assert.strictEqual(M.burntText(reg.history[0]), '');
    reg.feed(t0 + 12 * MIN, { pfTemp: 400, soot: null, state: 0, sinceKm: 1 });
    assert.strictEqual(reg.history.length, 1);
    assert.strictEqual(reg.history[0].cut, false);
});
test('a diesel regeneration with the app closed: noticed by the counter, no figures made up', () => {
    const reg = new M.Regen([], null, 640), t0 = Date.UTC(2026, 10, 20, 8);
    reg.feed(t0, { pfTemp: 200, soot: 4, state: 0, sinceKm: 80, km: 5000 });
    assert.strictEqual(reg.history.length, 1);
    const r = reg.history[0];
    assert.ok(r.unseen && r.mins === undefined && r.peak === undefined);
    assert.strictEqual(r.km, 4920);
    // the same counter again, and a first reading ever, say nothing
    reg.feed(t0 + 1000, { pfTemp: 200, soot: 4, state: 0, sinceKm: 80, km: 5000 });
    assert.strictEqual(reg.history.length, 1);
    const first = new M.Regen([], null, null);
    first.feed(t0, { pfTemp: 200, soot: 4, sinceKm: 80, km: 5000 });
    assert.strictEqual(first.history.length, 0);
});
test('until the next one: load left and km from the growth', () => {
    const u = M.untilNext(38, [[0, 20], [300, 29], [600, 38]], 80);
    assert.strictEqual(u.left, 42);
    assert.strictEqual(u.km, 1400);
    assert.strictEqual(M.untilNext(38, [], 80).km, null);
    assert.strictEqual(M.untilNext(null, [], 80), null);
});

/* ---------- drives, ash, warm-up ---------- */
test('short drives: mostly under 10 minutes warns', () => {
    const now = Date.UTC(2026, 10, 26, 18);
    const list = [3, 4, 2, 6, 8, 4, 9, 7, 12, 25].map((m, i) => ({ start: now - (i + 1) * 12 * 3600000, mins: m }));
    list.push({ start: now - 8 * 86400000, mins: 1 });
    const d = M.drives(list, now);
    assert.deepStrictEqual(d.counts, [4, 4, 1, 1, 0]);
    assert.strictEqual(d.total, 10);           // the eleventh was more than a week ago
    assert.ok(d.warn);
    assert.ok(!M.drives(list.slice(0, 3), now).warn);   // three drives are too few to say
});
test('ash: grows in a straight line, full in about so many km', () => {
    const a = M.ashFuture([[0, 0], [10000, 3], [20000, 6]], 45);
    assert.strictEqual(Math.round(a.per1000 * 10) / 10, 0.3);
    assert.strictEqual(a.kmLeft, 130000);
    assert.strictEqual(M.ashFuture([[0, 5]], 45).kmLeft, null);
    assert.strictEqual(M.ashFuture([], 45), null);
});
test('catalyst warm-up: the time to 300 °C', () => {
    assert.strictEqual(M.lightOff([[0, 20], [60, 120], [120, 240], [180, 360]], 300), 150);
    assert.strictEqual(M.lightOff([[0, 20], [60, 120]], 300), null);
    const now = Date.UTC(2026, 10, 26, 18);
    assert.deepStrictEqual(M.coldWeek([{ t: now - 3600000, coolant: 10, mins: 4 }, { t: now - 7200000, coolant: 80, mins: 4 }, { t: now - 1e5, coolant: 30, mins: 20 }], now), { count: 2, short: 1 });
});
test('a hybrid\'s engine stops make one drive with the engine\'s running time, not many short ones (T47)', () => {
    const P = { drives: [{ start: 1, mins: 30 }], starts: [{ t: 1, coolant: 80, mins: 30 }] };
    const d = { start: 1000, coolant: 12, runMs: 20000 };
    assert.strictEqual(M.keepDrive(P, d), false, 'under half a minute is not kept');
    d.runMs = 4 * 60000;
    assert.strictEqual(M.keepDrive(P, d), true);
    d.runMs += 3 * 60000;                         // the engine ran again in the same drive
    M.keepDrive(P, d);
    d.runMs += 5 * 60000;
    M.keepDrive(P, d);
    assert.deepStrictEqual(P.drives, [{ start: 1000, mins: 12 }, { start: 1, mins: 30 }]);
    assert.deepStrictEqual(P.starts, [{ t: 1000, coolant: 12, mins: 12 }, { t: 1, coolant: 80, mins: 30 }]);
    assert.strictEqual(M.drives(P.drives, 2000).short, 0, 'not counted as short drives for the filter');
});

/* ---------- sound, tips, the flap log ---------- */
test('sound: each part damps; the flap is the rear silencer\'s way out, closed through it, open past it', () => {
    const s = M.sound(M.SETUP_DEFAULT, 'OPEN').map((p) => Math.round(p.level * 100));
    assert.deepStrictEqual(s, [100, 70, 62, 50, 30, 25]);
    const closed = M.sound(M.SETUP_DEFAULT, 'CLOSED');
    assert.strictEqual(Math.round(closed[closed.length - 1].level * 100), 18);
    // removed: always the short way out, whatever the flap page says
    assert.strictEqual(Math.round(M.sound(Object.assign({}, M.SETUP_DEFAULT, { flaps: 'removed' }), 'CLOSED').slice(-1)[0].level * 100), 25);
    assert.strictEqual(M.levelAt(closed, 'flap'), closed[closed.length - 1].level);
    const noOpf = M.sound(Object.assign({}, M.SETUP_DEFAULT, { opf: 'none', flaps: '0' }), 'OPEN');
    assert.deepStrictEqual(noOpf.map((p) => p.key), ['engine', 'turbo', 'cat', 'mid', 'rear']);
});
test('tips: live checks, an estimate score, never advice to remove a part', () => {
    const t = M.tips({ hasFlap: true, flap: 'OPEN', rpm: 2400, mode: 1 });
    assert.deepStrictEqual(t.list.map((x) => x.key), ['flap', 'revs', 'sport']);
    assert.deepStrictEqual(t.list.map((x) => x.ok), [true, false, true]);
    assert.strictEqual(t.score, 65);
    assert.strictEqual(M.tips({ hasFlap: false }).score, null);
    t.list.forEach((x) => assert.ok(!/remov|delete|decat|straight/i.test(x.title + x.text)));
});
test('the flap log: time per state and per rule over the week', () => {
    const now = Date.UTC(2026, 10, 26, 18);
    const w = M.flapWeek([
        { t: now - 3 * 3600000, action: 'CLOSED', rule: 'Quiet start' },
        { t: now - 2 * 3600000, action: 'OPEN', rule: 'Above 3 000 rpm' },
        { t: now - 1 * 3600000, action: 'OEM' },
    ], now);
    assert.strictEqual(w.ms.OPEN, 3600000);
    assert.strictEqual(w.ms.CLOSED, 3600000);
    assert.strictEqual(w.ms.OEM, 3600000);
    assert.deepStrictEqual(w.rules.map((r) => r.name).sort(), ['Above 3 000 rpm', 'Quiet start']);
    assert.strictEqual(M.hm(5 * 3600000 + 10 * MIN), '5 h 10 min');
});
test('pages and rule conditions follow what the car reports', () => {
    assert.deepStrictEqual(M.pagesFor({ rpm: true }), [10, 0, 6, 7, 9]);
    assert.deepStrictEqual(M.pagesFor(M.ALL_CAPS), [10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepStrictEqual(M.kindsFor({ rpm: true, coolant: true }), ['rpm', 'coolant', 'time']);
});
test('demo data covers every page', () => {
    const S = DEMO.state(Date.UTC(2026, 10, 26, 17, 40));
    assert.ok(S.regens.length >= 5 && S.drives.length >= 10 && S.ash.length >= 2 && S.warm.length > 10);
    assert.ok(S.flapLog.length >= 5);
});

/* ---------- a diesel's engine page and filter messages (T103, T400, T453) ---------- */
test('diesel engine page: the unit family from its index, its identifiers and scalings', () => {
    assert.strictEqual(M.ddeFamily('0f267c'), 'dde83');
    assert.strictEqual(M.ddeFamily('0F1F80'), 'dde7');
    assert.strictEqual(M.ddeFamily('0F1A10'), null);
    assert.strictEqual(M.catalogFor('diesel'), M.CATALOG_DIESEL, 'no index: the common list');
    assert.strictEqual(M.catalogFor('diesel', '0F267C'), M.CATALOG_DDE83);
    assert.strictEqual(M.catalogFor('diesel', '0F1F70'), M.CATALOG_DDE7);
    assert.strictEqual(M.catalogFor('petrol', '0F267C'), M.CATALOG);
    assert.ok(M.isDieselCatalog(M.CATALOG_DDE7) && !M.isDieselCatalog(M.CATALOG));
    assert.strictEqual(M.CATALOG_DIESEL.egr, undefined, 'an unknown unit is not asked for its EGR or injectors');
    assert.strictEqual(M.CATALOG.rail, undefined, 'a petrol is never asked for the diesel page');
    const say = (e, raw) => M.decode(e, [0x62, e.did >> 8, e.did & 0xFF, raw >> 8, raw & 0xFF]);
    assert.strictEqual(M.CATALOG_DDE83.egr[0].did, 0x4D8C);
    assert.strictEqual(M.CATALOG_DDE7.egr[0].did, 0x4C97);
    assert.ok(Math.abs(say(M.CATALOG_DDE83.egr[0], 34243) - 18.0) < 0.1);
    assert.ok(Math.abs(say(M.CATALOG_DDE7.egr[0], 25777) - 18.0) < 0.1);
    assert.ok(Math.abs(say(M.CATALOG_DDE83.inj3[0], 32807) - 0.4) < 0.01);
    assert.strictEqual(M.CATALOG_DDE83.inj6[0].did, 0x5575);
    assert.ok(Math.abs(say(M.CATALOG_DIESEL.rail[0], 27088) - 1240) < 0.5);
    assert.ok(Math.abs(say(M.CATALOG_DIESEL.fuelSince[0], 3860) - 38.6) < 0.001);
    assert.strictEqual(say(M.CATALOG_DDE83.inj1[0], 0xFFFF), null, 'a filler is no correction');
    assert.strictEqual(M.boostBar(2440, 1015), 1.43);
    assert.strictEqual(M.boostBar(null, 1015), null);
    // firing order: the place in the list is not the cylinder
    assert.deepStrictEqual(M.injWorst([0.1, -0.2, 0.4, 0.2, -0.1, 0.3], 6), { mg: 0.4, cyl: 3, n: 6 });
    assert.deepStrictEqual(M.injWorst([0.1, -1.3, null, 0.2, 0.5, 0.6], 4), { mg: -1.3, cyl: 3, n: 3 });
    assert.strictEqual(M.injWorst([null, null], 6), null);
});
test('diesel engine page shows only on a diesel whose unit answers', () => {
    const diesel = { fuel: 'diesel', diesel: true };
    assert.ok(M.pagesFor({ rail: true }, diesel).indexOf(M.ENGINE) >= 0);
    assert.ok(M.pagesFor({ rail: false, boost: false }, diesel).indexOf(M.ENGINE) < 0);
    assert.ok(M.pagesFor({ rail: true }, { fuel: 'petrol' }).indexOf(M.ENGINE) < 0);
    assert.ok(M.capsForCar(E.demoCar('b48')).rail === false);
});
test('next regeneration from the soot, typical length, cut short, the since bar (T400, T453)', () => {
    // 4B52 started at 24 g, 4B53 ended at 6 g, 380 km since, 14 g now: 8 g in 380 km, 10 g to go = 475 km, to 10 km
    assert.strictEqual(M.untilBySoot(14, 380, 6, 24), 480);
    assert.strictEqual(M.untilBySoot(25, 380, 6, 24), 0, 'already there');
    assert.strictEqual(M.untilBySoot(14, 8, 6, 24), null, 'under 10 km');
    assert.strictEqual(M.untilBySoot(6.3, 380, 6, 24), null, 'under 0.5 g gained');
    assert.strictEqual(M.untilBySoot(14, 380, null, 24), null);
    const h = [{ mins: 22 }, { mins: 30, cut: true }, { unseen: true }, { mins: 18 }, { mins: 25 }];
    assert.strictEqual(M.typicalRegenMins(h), 22);
    assert.strictEqual(M.typicalRegenMins([{ mins: 20 }]), null);
    assert.deepStrictEqual(M.interrupted(h), { cut: 1, of: 5 });
    assert.strictEqual(M.interrupted([]), null);
    assert.deepStrictEqual(M.sinceScale(380, 870, 1040), { km: 380, avg: 870, longest: 1040, max: 1150 });
    assert.strictEqual(M.sinceScale(null, 870, 1040), null);
});
test('diesel filter messages: once a drive, once a regeneration, 20 s each (T453)', () => {
    const seen = {}, t = 1e9, base = { dpf: true, driveId: 5, untilKm: 120, typicalMins: 22 };
    const n = M.dieselNotice(base, seen, t);
    assert.strictEqual(n.kind, 'near'); assert.strictEqual(n.km, 120); assert.ok(seen.changed);
    assert.ok(M.dieselNotice(base, seen, t + 19000));
    assert.strictEqual(M.dieselNotice(base, seen, t + 21000), null, 'gone after 20 s');
    assert.strictEqual(M.dieselNotice(base, seen, t + 60 * MIN), null, 'not again in the same drive');
    assert.strictEqual(M.dieselNotice(Object.assign({}, base, { driveId: 6 }), seen, t + 90 * MIN).kind, 'near', 'the next drive');
    assert.strictEqual(M.dieselNotice(Object.assign({}, base, { untilKm: 400, driveId: 7 }), seen, t), null, 'not near yet');
    const r = M.dieselNotice(Object.assign({}, base, { regenStart: 77 }), seen, t + 100 * MIN);
    assert.strictEqual(r.kind, 'started'); assert.ok(/22 min/.test(r.text));
    assert.strictEqual(M.dieselNotice(Object.assign({}, base, { regenStart: 77 }), seen, t + 101 * MIN), null);
    assert.strictEqual(M.dieselNotice(Object.assign({}, base, { dpf: false }), {}, t), null, 'a petrol: none');
    assert.ok(!/block/i.test(r.text + n.text), 'never says the unit blocks one');
});

/* ---------- every engine (owner rule 2026-11-26 19:03) ---------- */
const E = require(path.join(__dirname, '..', 'lib', 'engine'));
const ART = require(path.join(APP, 'art'));
test('each demo car: the pages that show and the ones that hide', () => {
    const pages = (id) => M.pagesFor(M.capsForCar(E.demoCar(id)), E.demoCar(id));
    // 10 is Home, the page the app opens on (owner 2026-11-27 22:20)
    assert.deepStrictEqual(pages('b48'), [10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepStrictEqual(pages('s63'), [10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepStrictEqual(pages('b57'), [10, 0, 3, 11, 4, 5, 6, 7, 8, 9], 'a diesel without a flap: no Flap pages, its engine page (T103)');
    assert.deepStrictEqual(pages('phev'), [10, 0, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepStrictEqual(pages('ev'), [10], 'an electric car: only the page that says there is no exhaust');
    // the side menu: five groups at most, Flap only with a flap
    const groups = (id) => M.groupsFor(M.capsForCar(E.demoCar(id)), E.demoCar(id)).map((g) => g.name);
    assert.deepStrictEqual(groups('b48'), ['Home', 'OPF', 'Care', 'Cold start', 'Sound', 'Better sound', 'Exhaust path', 'History', 'Setup']);
    assert.deepStrictEqual(groups('b57'), ['Home', 'DPF', 'Engine', 'Care', 'Cold start', 'Sound', 'Better sound', 'Exhaust path', 'History', 'Setup']);
    assert.deepStrictEqual(groups('ev'), ['Home']);
    assert.strictEqual(M.tabsFor(E.demoCar('b57'))[3], 'DPF');
    assert.strictEqual(M.tabsFor(E.demoCar('b48'))[3], 'OPF');
});
test('the drawing: two pipes for two turbos or banks, the SCR on a diesel, DPF named', () => {
    assert.strictEqual(ART.pipeRows(E.demoCar('s63')), 2);
    assert.strictEqual(ART.pipeRows(E.demoCar('s58')), 2);
    assert.strictEqual(ART.pipeRows(E.demoCar('b58')), 1);
    const keys = (id) => ART.layout(DEMO.setupFor(E.demoCar(id)), 0, 1400, 1, E.demoCar(id)).map((q) => q.key + ':' + q.name);
    assert.deepStrictEqual(keys('b57').filter((k) => /opf|scr|flap/.test(k)), ['opf:DPF', 'scr:SCR (AdBlue)']);
    // the flaps are part of the rear silencer, not a part after it
    assert.ok(keys('s63').indexOf('rear:Rear silencers and flaps') >= 0);
    assert.ok(keys('phev').every((k) => !/flap/.test(k)));
    // one turbo, two flaps: still one pipe
    assert.strictEqual(ART.pipeRows(E.demoCar('b48')), 1);
});
test('a real car: the engine from its answers and what Exhaust found', () => {
    const p = M.engineFor({ fuel: 'diesel', cylinders: 6 }, { soot: true, adblue: true }, {});
    assert.strictEqual(E.filterName(p), 'DPF'); assert.ok(p.scr); assert.strictEqual(p.flaps, 0);
    const v8 = M.engineFor({ fuel: 'petrol', cylinders: 8, units: 2 }, { flap: true, flap2: true, soot: true }, {});
    assert.strictEqual(v8.flaps, 2); assert.strictEqual(v8.flapCmd, '611E');
    // nothing known yet: the drawing follows the Setup page, no filter name guessed
    assert.strictEqual(E.filterName(M.engineFor({}, {}, {})), 'filter');
});
test('a diesel with SCR: how far the AdBlue lasts and the NOx, fillers are no values', () => {
    const D = M.catalogFor('diesel'), say = (k, raw) => M.decode(D[k][0], [0x62, D[k][0].did >> 8, D[k][0].did & 0xFF, raw >> 8, raw & 0xFF]);
    assert.ok(Math.abs(say('adblueKm', 32768) - 5000) < 1);
    assert.strictEqual(say('adblueKm', 0), null, 'a car without AdBlue'); assert.strictEqual(say('adblueKm', 65535), null);
    assert.ok(Math.abs(say('noxIn', 12483) - 300) < 0.1);
    assert.strictEqual(say('noxOut', 65535), null, 'a cold sensor');
    assert.strictEqual(M.catalogFor('petrol').noxOut, undefined);
    const caps = M.capsForCar(E.demoCar('b48'));
    assert.ok(!caps.noxOut && !caps.adblueKm && M.capsForCar(E.demoCar('b57')).noxOut);
    assert.ok(!M.regenAsked(0) && !M.regenAsked(null) && [1, 3, 5, 6].every(M.regenAsked), 'any number but 0 asks for one');
});
test('demo values per car: a diesel cooler and with AdBlue, an EV without engine values', () => {
    const t = Date.UTC(2026, 10, 26, 17, 40);
    assert.ok(DEMO.values(t, E.demoCar('b57')).adblue > 0 && DEMO.values(t, E.demoCar('b57')).rpm < 2600);
    assert.strictEqual(DEMO.values(t, E.demoCar('ev')).rpm, undefined);
    assert.strictEqual(DEMO.setupFor(E.demoCar('ev')).opf, 'none');
});

test('Care: what keeps the filter healthy, judged only from what the app saw (owner 2026-12-10)', () => {
    const now = 100 * M.DAY, d = (mins, ago) => ({ start: now - ago, mins: mins });
    const empty = M.care({ now: now, withAsh: false });
    assert(empty.every((x) => x.state === 'none' || x.state === 'tip'), 'nothing seen, nothing judged: ' + JSON.stringify(empty));
    assert(!empty.some((x) => x.key === 'ash'), 'no ash item without the ash value');
    const short = M.care({ now: now, drives: [d(3, 1e5), d(4, 2e5), d(6, 3e5), d(2, 4e5)], regens: [{ start: now - M.DAY, cut: true }], withAsh: true, ash: [[0, 2], [20000, 30], [40000, 40]] });
    const by = {}; short.forEach((x) => { by[x.key] = x; });
    assert(by.drives.state === 'watch' && by.steady.state === 'watch' && by.regen.state === 'watch' && by.ash.state === 'watch', JSON.stringify(short));
    const good = M.care({ now: now, drives: [d(25, 1e5), d(30, 2e5)], regens: [{ start: now - M.DAY, mins: 12 }] });
    const g = {}; good.forEach((x) => { g[x.key] = x; });
    assert(g.drives.state === 'ok' && g.steady.state === 'ok' && g.regen.state === 'ok', JSON.stringify(good));
});

/* ---------- guarded handlers, digit hold, background reads (T690, T698, T704) ---------- */
test('every timer and every handler main.js gives the kit is wrapped in the app guard (T690, F205)', () => {
    const fs = require('fs');
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const lines = src.split('\n');
    const loose = [];
    const re = /(ctx\.onTouch|ctx\.onTab|ui\.onClick|ui\.onVisible|settings\.onChange|link\.onAvailable|setInterval|setTimeout)\(/g;
    lines.forEach((ln, i) => {
        let m;
        re.lastIndex = 0;
        while ((m = re.exec(ln))) {
            const rest = ln.slice(m.index + m[0].length);
            // the one bare setTimeout resolves a promise (sleep), nothing in it can throw
            if (m[1] === 'setTimeout' && /^r, ms\)/.test(rest)) continue;
            const arg = m[1] === 'ui.onClick' ? rest.replace(/^'[A-Z_]+', /, '') : rest;
            if (!/^safe\(/.test(arg)) loose.push((i + 1) + ': ' + ln.trim().slice(0, 90));
        }
    });
    assert.deepStrictEqual(loose, [], 'not guarded:\n' + loose.join('\n'));
    assert.ok(/ctx\.onTouch\(safe\(/.test(src) && /ui\.onVisible\(safe\(/.test(src) && /settings\.onChange\(safe\(/.test(src), 'the handlers are guarded');
});
test('the rpm digits hold 200 ms between changes, a missing value shows at once (T698, I226)', () => {
    const VIEW = require(path.join(APP, 'view'));
    assert.strictEqual(VIEW.DIGIT_HOLD_MS, 200);
    const k = 'test|rpm';
    assert.strictEqual(VIEW.heldDigits(k, 3000, 1000), 3000);
    assert.strictEqual(VIEW.heldDigits(k, 3120, 1050), 3000, 'held within 200 ms');
    assert.strictEqual(VIEW.heldDigits(k, 3180, 1199), 3000, 'held within 200 ms');
    assert.strictEqual(VIEW.heldDigits(k, 3240, 1200), 3240, 'the newest value after 200 ms');
    assert.strictEqual(VIEW.heldDigits(k, null, 1210), null, 'no value shows at once');
    assert.strictEqual(VIEW.heldDigits(k, 900, 1220), 900, 'after no value the first one shows at once');
    assert.strictEqual(VIEW.heldDigits(k, 950, 1300, 50), 950, 'a shorter hold');
    // a clock that went back never freezes the digits
    assert.strictEqual(VIEW.heldDigits(k, 1000, 100), 1000);
    // the readouts use it and do not glide, so the digits do not move every frame
    const src = require('fs').readFileSync(path.join(APP, 'view.js'), 'utf8');
    assert.ok(/value: heldDigits\('now\|rpm', v\.rpm, Date\.now\(\)\), decimals: 0, unit: 'rpm', smooth: false/.test(src), 'the Exhaust now rpm card');
    assert.ok(/value: heldDigits\('home\|rpm', v\.rpm, Date\.now\(\)\), decimals: 0, unit: 'rpm', smooth: false/.test(src), 'the Home rpm tile');
});

test('the save goes through the kit\'s writeWhole, flushed to the disk before the rename (T580, F402)', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/require\('\.\/kit\/durable'\)/.test(src), 'main.js does not take kit/runtime/durable.js');
    assert.ok(/Durable\.writeWhole\(FILE, JSON\.stringify\(P\), \{ fs \}\)/.test(src), 'exhaust.json is not saved through writeWhole');
    assert.ok(!/fs\.renameSync\(/.test(src) && !/FILE \+ '\.tmp'/.test(src), 'a save of its own without the flush is left');
});

test('the Pressure choice is listed where a pressure shows and converts it; saved values stay metric (T721, T245)', () => {
    const VIEW = require(path.join(APP, 'view'));
    const UNITS = require(path.join(APP, '..', '..', 'lib', 'units'));
    const keys = (caps) => VIEW.appRowsFor({ caps: caps, engine: null }).map((r) => r.key);
    assert.ok(VIEW.APP_ROWS.some((r) => r === UNITS.PRESS_ROW), 'PRESS_ROW is not in the app rows');
    assert.ok(!keys({}).includes(UNITS.PRESS_KEY), 'no pressure shown, no Pressure row');
    ['rail', 'boost', 'dp1'].forEach((k) => assert.ok(keys({ [k]: true }).includes(UNITS.PRESS_KEY), 'Pressure row missing with ' + k));
    assert.ok(!VIEW.APP_ROWS.some((r) => r.key === UNITS.TORQUE_KEY || r.key === UNITS.MIX_KEY), 'Exhaust shows no torque or mixture');
    const src = require('fs').readFileSync(path.join(APP, 'view.js'), 'utf8');
    assert.ok(/UNITS\.fromSettings\(\{ get: \(k\) => vals\[k\] \}\)/.test(src), 'the view does not take the Pressure choice');
    assert.ok(/U\.press\(mbar \/ 1000\)/.test(src), 'the pressure across the filter is not converted');
    assert.ok(!/Math\.round\(v\.dp1\) \+ ' mbar'/.test(src), 'the pressure across the filter is still mbar only');
    const u = UNITS.fromSettings({ get: (k) => ({ units: 'metric', pressUnit: 'psi' })[k] });
    assert.strictEqual(u.pressU, 'psi');
    assert.ok(Math.abs(u.press(0.1) - 1.45038) < 1e-4);
});

test('a flap command the car did not take is drawn as the car\'s, a taken one not read back says so (T726, F272)', () => {
    const VIEW = require(path.join(APP, 'view'));
    const S = (v) => ({ flap: { sides: ['both'], views: { both: v } } });
    const base = { requested: 'OPEN', confirmed: 'UNKNOWN', simulated: false };
    assert.strictEqual(VIEW.flapShown(S(Object.assign({}, base, { accepted: false, error: 'not now (conditions)' }))), 'OEM');
    assert.ok(/did not take it \(not now/.test(VIEW.flapSays(Object.assign({}, base, { accepted: false, error: 'not now (conditions)' }), 'OEM')));
    assert.strictEqual(VIEW.flapShown(S(Object.assign({}, base, { accepted: true }))), 'OPEN');
    assert.strictEqual(VIEW.flapSays(Object.assign({}, base, { accepted: true }), 'OPEN'), ', sent, not read back');
    assert.strictEqual(VIEW.flapSays(Object.assign({}, base, { accepted: null, busy: true }), 'OPEN'), ', sending');
    assert.strictEqual(VIEW.flapShown(S(Object.assign({}, base, { accepted: true, confirmed: 'OPEN' }))), 'OPEN');
    assert.strictEqual(VIEW.flapSays(Object.assign({}, base, { accepted: true, confirmed: 'OPEN' }), 'OPEN'), '');
    // the demo's simulated flap follows the request
    assert.strictEqual(VIEW.flapShown(S(Object.assign({}, base, { accepted: false, simulated: true }))), 'OPEN');
});
test('the flap probe: "not now" or busy is no proof of no flap, out of range is (T726, F268)', async () => {
    const { ExLink } = require(path.join(APP, 'exlink'));
    const probe = async (reply) => {
        const l = Object.create(ExLink.prototype);
        l.log = { info() {} };
        l._flapRead = (addr, did) => Promise.resolve(reply(did));
        const units = await l.probe();
        return { units: units, answered: l.answered, unsure: l.unsure };
    };
    assert.deepStrictEqual(await probe(() => [0x7F, 0x22, 0x31]), { units: [], answered: true, unsure: false });
    assert.deepStrictEqual(await probe(() => [0x7F, 0x22, 0x22]), { units: [], answered: true, unsure: true });
    assert.deepStrictEqual(await probe(() => [0x7F, 0x22, 0x21]), { units: [], answered: true, unsure: true });
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/if \(units\.length > 0 \|\| !link\.unsure\) found\('flap', units\.length > 0\);/.test(src), 'an unsure probe marks the flap absent');
    assert.ok(/if \(units\.length > 1 \|\| !link\.unsure\) found\('flap2', units\.length > 1\);/.test(src), 'an unsure probe marks the second flap absent');
    assert.ok(/if \(link\.unsure && units\.length < 2\) \{ probed = false; probeLater\(\); \}/.test(src), 'an unsure probe is not asked again');
});
test('an unproven "no flap" saved before T726 is forgotten once, a found flap stays (T753)', () => {
    const M = require(path.join(APP, 'model'));
    const P = { caps: { car: { flap: false, flap2: false, soot: true }, other: { flap: true, flap2: false } }, setupFound: { cat: true, flaps: 0 } };
    assert.strictEqual(M.forgetFlapNo(P), true);
    assert.deepStrictEqual(P.caps, { car: { soot: true }, other: { flap: true } });
    assert.deepStrictEqual(P.setupFound, { cat: true });
    assert.strictEqual(M.forgetFlapNo(P), false);
    const kept = { caps: { car: { flap: true, flap2: true } }, setupFound: { flaps: 2 } };
    assert.strictEqual(M.forgetFlapNo(kept), false);
    assert.deepStrictEqual(kept, { caps: { car: { flap: true, flap2: true } }, setupFound: { flaps: 2 } });
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/if \(P\.capsV < 3\) \{ if \(M\.forgetFlapNo\(P\)\)[^\n]*P\.capsV = 3; \}/.test(src), 'forgotten once on load');
    assert.ok(/if \(units\.length > 0 \|\| !link\.unsure\) P\.setupFound = /.test(src), 'an unsure probe saves no found 0 flaps');
});
test('the regeneration state is shared for the HUD only while read, on a DPF, never old (T755)', () => {
    const RS = require(path.join(APP, 'regenshare'));
    const fsx = require('fs'), os = require('os');
    const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'p96-regen-'));
    let t = 1000000;
    const now = () => t;
    try {
        assert.strictEqual(RS.stateOf({ dpf: false, running: true }), null, 'a petrol filter shares nothing');
        assert.strictEqual(RS.stateOf({ dpf: true }), null, 'nothing read: nothing shared');
        assert.strictEqual(RS.stateOf({ dpf: true, running: true, regenState: 0 }), 'running');
        assert.strictEqual(RS.stateOf({ dpf: true, regenState: 2 }), 'asked');
        assert.strictEqual(RS.stateOf({ dpf: true, regenState: 0 }), 'off');
        assert.strictEqual(RS.stateOf({ dpf: true, pfTemp: 300 }), 'off');
        const s = new RS.RegenShare({ tmp: dir, now: now });
        assert.strictEqual(RS.take({ tmp: dir, now: now }), null);
        assert.strictEqual(s.put('running', { start: 990000, mins: 3.4, soot: 18.26, progress: 1.4, minsLeft: 7.6, untilKm: 333, junk: 'x' }), true);
        const j = RS.take({ tmp: dir, now: now });
        assert.deepStrictEqual(j, { v: 1, t: 1000000, app: 'p96_exhaust', state: 'running', start: 990000, mins: 3, soot: 18.3, progress: 1, minsLeft: 8, untilKm: 330 });
        assert.strictEqual(s.put('running', { soot: 18 }), false, 'not written again within 2 s');
        assert.strictEqual(s.put('off', { start: 1, mins: 4, soot: 5, progress: 0.5, minsLeft: 1, untilKm: 400 }), true, 'a new state is written at once');
        const off = RS.take({ tmp: dir, now: now });
        assert.strictEqual(off.state, 'off');
        assert.strictEqual(off.start, null); assert.strictEqual(off.progress, null); assert.strictEqual(off.untilKm, 400);
        t += RS.FRESH_MS + 1;
        assert.strictEqual(RS.take({ tmp: dir, now: now }), null, 'an old note is nothing');
        assert.strictEqual(s.put('nonsense', {}), true, 'an unknown state removes the note');
        assert.strictEqual(fsx.existsSync(path.join(dir, RS.NAME)), false);
        assert.strictEqual(s.clear(), false);
    } finally {
        try { fsx.readdirSync(dir).forEach((n) => fsx.unlinkSync(path.join(dir, n))); fsx.rmdirSync(dir); } catch (e) { /* left */ }
    }
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/shareRegen\(now, pf\);/.test(src), 'shared after each read of the filter');
    assert.ok(/const dpf = !useDemo\(\) && /.test(src), 'never from the demo');
});

(async function () {
    let failed = 0;
    for (let i = 0; i < tests.length; i++) {
        try { await tests[i][1](); console.log('ok   ' + tests[i][0]); }
        catch (e) { failed++; console.log('FAIL ' + tests[i][0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
