// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Electric's tests: the drive system, range learning and the estimate before it, the engine start point, health and
 * energy, charge sessions and the log, drives split into electric and engine km, reading only while wanted, reply
 * decoding, and that every page draws for a plug-in hybrid, an electric car, a 48 V mild hybrid, a car with neither
 * and a car that answered nothing yet. Plain node, Node 8 compatible:
 *
 *   node tests/p96_electric.test.js
 */
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_electric');
const M = require(path.join(APP, 'model'));
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const near = (a, b, d, msg) => assert.ok(Math.abs(a - b) <= (d || 0.01), (msg || '') + ': ' + a + ' not near ' + b);

/* ---------- the app's own timers and callbacks, guarded (F286, T659) ---------- */
test('guard: every timer and the exit save of main.js go through the shared guard', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/require\('\.\/garage_guard'\)/.test(src) && /new G\.Guard\(log/.test(src), 'main.js uses lib/guard.js');
    const timers = src.match(/set(Interval|Timeout)\(/g) || [];
    const wrapped = src.match(/set(Interval|Timeout)\(safe\(/g) || [];
    assert.ok(timers.length > 0 && timers.length === wrapped.length, wrapped.length + ' of ' + timers.length + ' timers guarded');
    assert.ok(/process\.on\('exit', safe\(/.test(src), 'the exit save is guarded');
    // the guard itself: a throw and a rejection are logged, never thrown on
    const G = require(path.join(__dirname, '..', 'lib', 'guard'));
    const lines = [], g = new G.Guard({ warn: (t) => lines.push(t) }, { tag: 'electric' });
    g.wrap('save', () => { throw new Error('disk'); })();
    assert.ok(lines.length === 1 && /electric: save failed: disk/.test(lines[0]), lines.join('|'));
});
test('guard: every event handler of main.js goes through a kit entry point that catches a throw (F205, T692)', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    // the only ways main.js hears of anything: each catches what its handler throws or rejects
    const kinds = (src.match(/\b(ui\.onClick|ctx\.onTab|ui\.onVisible|ctx\.loop|ctx\.signals\.watch|process\.on|\.on|\.once|addListener|addEventListener)\(/g) || [])
        .map((s) => s.slice(0, -1));
    const known = { 'ui.onClick': 1, 'ctx.onTab': 1, 'ui.onVisible': 1, 'ctx.loop': 1, 'ctx.signals.watch': 1, 'process.on': 1 };
    assert.ok(kinds.length > 0 && kinds.every((k) => known[k]), 'a handler outside the guarded entry points: ' + kinds.filter((k) => !known[k]).join(', '));
    const procOn = src.match(/process\.on\(/g) || [], procSafe = src.match(/process\.on\('[a-zA-Z]+', safe\(/g) || [];
    assert.strictEqual(procOn.length, procSafe.length, 'a process handler without the guard');
    // and the kit side of each: a throw is caught and logged, the app goes on
    const kit = (f) => require('fs').readFileSync(path.join(RT, f), 'utf8');
    const mgu = kit('mgu.js'), sig = kit('signals.js'), disp = kit('display.js');
    assert.ok(/c\.on\('action', \(ev\) => \{[^\n]*\.catch\(\(e\) => log\.error\('click '/.test(mgu), 'ui.onClick catches');
    assert.ok(/_visHandlers\.forEach\(\(fn\) => \{ try \{ fn\(stateName, on\); \} catch/.test(mgu), 'ui.onVisible catches');
    assert.ok(/try \{ await fn\(\); \} catch \(e\) \{ log\.error\('loop '/.test(mgu), 'ctx.loop catches');
    assert.ok((sig.match(/try \{ handlers\[f\]\(v\); \} catch/g) || []).length >= 2, 'a signal handler, read or sent, is caught');
    assert.ok(/this\.onTab\(i, closed\)\)\.catch/.test(disp) && /this\.onTab\(i\)\)\.catch/.test(disp), 'ctx.onTab catches');
    // an async step that rejects (poll() inside the 250 ms timer) is logged, never left unhandled
    const G = require(path.join(__dirname, '..', 'lib', 'guard'));
    const lines = [], g = new G.Guard({ warn: (t) => lines.push(t) }, { tag: 'electric' });
    g.wrap('drive energy', () => Promise.reject(new Error('link')))();      // as setInterval calls it: the result dropped
    return new Promise((res) => setImmediate(res)).then(() => {
        assert.ok(lines.length === 1 && /electric: drive energy failed: link/.test(lines[0]), lines.join('|'));
    });
});

/* ---------- the drive system ---------- */
test('readOrder: a value whose identifier answered in the last 35 s is asked only there, a miss never taken from another (T761, F223)', () => {
    assert.deepStrictEqual(M.readOrder(3, 1, null, 1000), [1, 2, 0]);
    assert.deepStrictEqual(M.readOrder(3, 1, 1000, 1000 + M.PIN_MS - 1), [1]);
    assert.deepStrictEqual(M.readOrder(3, 1, 1000, 1000 + M.PIN_MS), [1, 2, 0]);
    assert.deepStrictEqual(M.readOrder(2, 5, null, 0), [1, 0]);
    assert.deepStrictEqual(M.readOrder(0, 0, 1000, 1000), []);
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/M\.readOrder\(list\.length, st\.pick\[name\] \|\| 0, pinAt\[name\], mono\(\)\)/.test(src));
    assert.ok(/raws\[name\]\.value = v; pinAt\[name\] = mono\(\);/.test(src));
});
test('kind: nothing answered and no hint is unknown, never a guess', () => {
    assert.strictEqual(M.kindOf('auto', {}, null), 'unknown');
    assert.strictEqual(M.kindOf('auto', {}, { fuel: 'petrol', hybrid: false }), 'unknown');
});
test('kind: the setting wins, then what answered, then the engine profile', () => {
    assert.strictEqual(M.kindOf('bev', { hybrid: true }), 'bev');
    assert.strictEqual(M.kindOf('48v', {}), 'mhev');
    assert.strictEqual(M.kindOf('auto', { hybrid: true }), 'phev');
    assert.strictEqual(M.kindOf('auto', { hybrid: true, bev: true }), 'bev');
    assert.strictEqual(M.kindOf('auto', { noHybrid: true, mild48: true }), 'mhev');
    assert.strictEqual(M.kindOf('auto', { noHybrid: true, no48: true }), 'none');
    assert.strictEqual(M.kindOf('auto', {}, { fuel: 'electric' }), 'bev');
    assert.strictEqual(M.kindOf('auto', {}, { fuel: 'petrol', hybrid: true }), 'phev');
});
test('detect: a refusal from the battery unit means a battery; silence 3 times with another unit answering means none', () => {
    const saved = [];
    const d = new M.Detect({ get: () => null, set: (f) => saved.push(Object.assign({}, f)) });
    d.hv('none', true); d.hv('none', true);
    assert.ok(!d.facts.noHybrid);
    d.hv('none', true);
    assert.strictEqual(d.facts.noHybrid, true);
    const e = new M.Detect();
    e.hv('refused', false);
    assert.strictEqual(e.facts.hybrid, true);
    for (let i = 0; i < 10; i++) e.hv('none', true);
    assert.ok(!e.facts.noHybrid, 'a battery once seen is never switched off');
    assert.ok(saved.length >= 1, 'the facts are kept');
});
test('detect: a battery with more than 45 kWh usable is a fully electric car', () => {
    const d = new M.Detect();
    d.hv('value'); d.energy(30);
    assert.strictEqual(M.kindOf('auto', d.facts), 'phev');
    d.energy(77.6);
    assert.strictEqual(M.kindOf('auto', d.facts), 'bev');
});
test('detect: alone (no other unit answering) it takes 6 silences', () => {
    const d = new M.Detect();
    for (let i = 0; i < 5; i++) d.hv('none', false);
    assert.ok(!d.facts.noHybrid);
    d.hv('none', false);
    assert.ok(d.facts.noHybrid);
});

/* ---------- where the engine starts ---------- */
test('reserve: 11 % until two engine starts, then their median; the setting wins; an EV counts to its own', () => {
    assert.strictEqual(M.reserveOf('phev', 'auto', 0, []), 11);
    assert.strictEqual(M.reserveOf('phev', 'auto', 0, [14]), 11);
    assert.strictEqual(M.reserveOf('phev', 'auto', 0, [14, 18, 16]), 16);
    assert.strictEqual(M.reserveOf('phev', '5', 0, [14, 18]), 5);
    assert.strictEqual(M.reserveOf('bev', 'auto', '10', [14, 18]), 10);
    assert.strictEqual(M.reserveOf('bev', 'auto', '0', []), 0);
});
test('reserve: engine starts above 20 % or in the held zone are not points', () => {
    let s = M.engineStart([], 25);
    assert.deepStrictEqual(s, []);
    s = M.engineStart(s, 9);
    assert.deepStrictEqual(s, []);
    s = M.engineStart(s, 15.24);
    assert.deepStrictEqual(s, [15.2]);
});

/* ---------- range ---------- */
const est = (model, soc, tC, climate, extra) => M.estimate(model, Object.assign({ kind: 'phev', soc: soc, tC: tC, climate: climate,
    pace: null, comfortKw: 0, reserve: 11, kwhPerPct: 0.12 * 0.92, range20: 50 }, extra || {}));
test('range: before learning, the temperature curve, colder is shorter', () => {
    const m = new M.RangeModel({});
    const warm = est(m, 100, 20, true), cold = est(m, 100, -10, true);
    assert.strictEqual(warm.learned, false);
    near(warm.full, 50, 0.5, 'a full battery at 20 °C');
    assert.ok(cold.full < 30 && cold.full > 20, 'at -10 °C: ' + cold.full);
    assert.ok(warm.lo <= warm.mid && warm.mid <= warm.hi);
});
test('range: the curve scales with the 20 °C range setting', () => {
    const m = new M.RangeModel({});
    near(est(m, 100, 20, true, { range20: 60 }).full, 60, 0.5);
});
test('range: climate off before learning gives range back, the A/C costs range', () => {
    const m = new M.RangeModel({});
    const on = est(m, 60, 5, true).mid, off = est(m, 60, 5, false).mid, ac = est(m, 60, 5, 'ac').mid;
    assert.ok(off > on, 'off ' + off + ' > on ' + on);
    assert.ok(ac < on, 'A/C ' + ac + ' < on ' + on);
});
test('range: the typical A/C draw is small in mild weather and grows with the heat (F122)', () => {
    const R = require(path.join(APP, 'range'));
    assert.ok(R.acKwTypical(18) <= 0.5 && R.acKwTypical(21) < 0.7, '21 °C: ' + R.acKwTypical(21));
    for (let t = 0; t < 35; t++) assert.ok(R.acKwTypical(t + 1) >= R.acKwTypical(t), 'less at ' + (t + 1) + ' °C');
    assert.ok(R.acKwTypical(35) >= 1.5);
    const a = new M.RangeModel({}).auxRate(21, 0.776, 'ac');
    assert.strictEqual(a.learned, false, 'the Climate card says typical until it has learned');
    near(a.rate * 0.776, 0.5 + R.acKwTypical(21), 0.01, 'climate and A/C, kW');
});
test('range: the charge below the engine start point does not count', () => {
    const m = new M.RangeModel({});
    assert.strictEqual(est(m, 11, 15, true).mid, 0);
    assert.ok(est(m, 30, 15, true).mid > 0);
});
test('range: learned from electric driving, per speed band (motorway costs more per km than town)', () => {
    const m = new M.RangeModel({});
    // 40 km of town driving at 30 km/h, 2 % per km plus a 1 %/h climate draw, in 1 km stretches
    for (let i = 0; i < 40; i++) m.learn(2 + 1 / 30, 1 / 30, 1, 15, 0.11, false, 0);
    // 20 km on the motorway at 120 km/h, 3 % per km
    for (let i = 0; i < 20; i++) m.learn(3 + 1 / 120, 1 / 120, 1, 15, 0.11, false, 0);
    const town = est(m, 61, 15, false, { pace: 30 }), fast = est(m, 61, 15, false, { pace: 120 });
    assert.strictEqual(town.learned, true);
    assert.ok(town.mid > fast.mid, 'town ' + town.mid + ' > motorway ' + fast.mid);
    near(fast.perKm, 2.6, 0.5, 'the motorway band leans to its own 3 %/km');
});
test('range: standing with the engine off teaches the climate draw per hour', () => {
    const m = new M.RangeModel({});
    for (let i = 0; i < 12; i++) m.learn(0.5, 1 / 12, 0, 2, 0.11, true, 0);     // 6 %/h standing, heating at 2 °C
    const a = m.auxRate(2, 0.11, true);
    assert.strictEqual(a.learned, true);
    near(a.rate, 6, 0.6, 'climate draw %/h');
});
test('range: an EV before learning uses its usable kWh over a typical use by temperature', () => {
    const m = new M.RangeModel({});
    const e = M.estimate(m, { kind: 'bev', soc: 100, tC: 20, climate: true, reserve: 0, kwhPerPct: 0.776, usable: 77.6 });
    near(e.full, 77.6 / 0.175, 15, 'full range at 20 °C');
});

/* ---------- health and energy ---------- */
test('health: an EV from usable kWh against new, implausible ones dropped; a PHEV from its battery unit', () => {
    near(M.sohOf('bev', null, 77.6, 81), 95.8, 0.1);
    assert.strictEqual(M.sohOf('bev', null, 20, 81), null);
    assert.strictEqual(M.sohOf('phev', 92, null, null), 92);
});
test('energy: kWh per % and stored', () => {
    near(M.kwhPerPct('phev', 12, 92), 0.1104, 0.0001);
    near(M.kwhPerPct('bev', 81, null, 77.6), 0.776, 0.0001);
    near(M.storedKwh('phev', 50, 12, 92), 5.52, 0.01);
    near(M.storedKwh('bev', 50, 81, null, 77.6, 40.2), 40.2, 0.01);
});
test('power: volts x amps with the sign, and what the battery does', () => {
    near(M.powerKw(350, -50, -1), 17.5, 0.01);
    assert.strictEqual(M.flowOf(17.5, true), 'drive');
    assert.strictEqual(M.flowOf(-8, true), 'regen');
    assert.strictEqual(M.flowOf(-3.6, false), 'charge');
    assert.strictEqual(M.flowOf(0.1, false), 'idle');
    assert.strictEqual(M.powerKw(null, 3), null);
});

/* ---------- charges ---------- */
const MIN = 60000;
test('charge: rising while parked is a session; it is logged when the car drives off', () => {
    const c = new M.Charges({});
    let t = 0;
    c.reading(30, t, { kwhPerPct: 0.11 });
    for (let s = 31; s <= 80; s++) { t += MIN; c.reading(s, t, { kwhPerPct: 0.11 }); }
    assert.ok(c.shown(t, 0.11).open, 'open while charging');
    assert.strictEqual(c.log.length, 0);
    t += MIN; c.reading(80, t, { moving: true, kwhPerPct: 0.11 });
    assert.strictEqual(c.log.length, 1);
    assert.strictEqual(c.log[0].from, 30); assert.strictEqual(c.log[0].to, 80);
    near(c.log[0].kwh, 5.5, 0.01);
});
test('charge: a jump after the head unit slept counts, even when the car already moves', () => {
    const c = new M.Charges({});
    c.reading(22, 0, {});
    c.reading(96, 8 * 3600000, { moving: true });
    assert.strictEqual(c.log.length, 1);
    assert.strictEqual(c.log[0].to - c.log[0].from, 74);
});
test('charge: regen while driving is never a charge; a 2 % rise is too small', () => {
    const c = new M.Charges({});
    c.reading(40, 0, { moving: true });
    c.reading(41.5, 20000, { moving: true });
    c.reading(41, 40000, { moving: false });
    c.reading(43, 50 * MIN, { moving: false });
    c.reading(43, 51 * MIN, { moving: true });
    assert.strictEqual(c.log.length, 0);
});
test('charge: the log keeps 200, totals per month, all time and per day with the cost', () => {
    const now = new Date(2026, 11, 20, 12, 0).getTime(), DAY = 86400000;
    const log = [{ from: 20, to: 80, toT: now - DAY, kwh: 6 }, { from: 30, to: 90, toT: now - 3 * DAY, kwh: 6 }, { from: 10, to: 100, toT: new Date(2026, 9, 5).getTime(), kwh: 9 }];
    const tot = M.logTotals(log, now, 0.25);
    assert.strictEqual(tot.month.n, 2);
    near(tot.month.kwh, 12, 0.001);
    near(tot.month.cost, 12 * 1.1 * 0.25, 0.001);
    assert.strictEqual(tot.all.n, 3);
    near(tot.days[12], 6, 0.001); near(tot.days[10], 6, 0.001); near(tot.days[13], 0, 0.001);
});

/* ---------- drives, charging, health over time ---------- */
test('drives: electric and engine km, engine starts while moving, a new drive after 3 minutes standing', () => {
    const d = new M.Drives({});
    let t = 0;
    const run = (secs, speed, rpm, kw) => { for (let i = 0; i < secs * 10; i++) { t += 100; d.feed(t, { speed: speed, rpm: rpm, kw: kw }); } };
    run(360, 50, 0, 15);         // 5 km electric
    run(360, 100, 2000, 2);      // 10 km on the engine (one start)
    const cur = d.latest();
    near(cur.km, 15, 0.1); near(cur.evKm, 5, 0.1);
    assert.strictEqual(cur.starts, 1);
    near(M.shareOf(cur), 33.3, 0.5);
    run(200, 0, 0, 0);            // stood 3 min 20 s
    run(10, 30, 0, 5);
    assert.strictEqual(d.st.list.length, 1, 'the first drive was kept');
    assert.ok(d.latest().km < 1, 'a new drive started');
    const w = d.since(0);
    assert.strictEqual(w.n, 2);
});
test('drives: an engine run that stops before the oil is warm is counted (I69), a warm one and one without oil are not', () => {
    const d = new M.Drives({});
    let t = 0;
    const run = (secs, rpm, oil) => { for (let i = 0; i < secs * 10; i++) { t += 100; d.feed(t, { speed: 50, rpm: rpm, oil: oil }); } };
    run(60, 0, 20); run(120, 1800, 55); run(60, 0, 50);              // on at 55 °C oil, then off: never warm
    run(300, 1800, 95); run(60, 0, 90);                              // warm run
    run(60, 1800, null); run(60, 0, null);                           // no oil reading: not counted
    assert.strictEqual(d.latest().unwarm, 1);
    run(60, 1800, 70);
    d.finish();                                                       // the drive ends with the engine on at 70 °C
    assert.strictEqual(d.st.list[0].unwarm, 2);
    assert.strictEqual(d.since(0).unwarm, 2);
});
test('drives: the drive under way is saved and closed or taken up at the next start; a wrong clock year is not its date (F204)', () => {
    const T0 = Date.UTC(2026, 5, 1, 8), st = {}, d = new M.Drives(st);
    let t = T0;
    for (let i = 0; i < 600; i++) { t += 100; d.feed(t, { speed: 60, rpm: null, bev: true }); }
    assert.ok(st.open && st.open.km > 0.9, 'kept in what is saved');
    const saved = JSON.parse(JSON.stringify(st));                     // switched off: no exit, the last minute save is all
    const a = new M.Drives(JSON.parse(JSON.stringify(saved)));
    a.feed(t + 3600000, { speed: 0 });                               // an hour later
    assert.strictEqual(a.st.list.length, 1, 'closed at the next start'); assert.ok(!a.st.open);
    near(a.st.list[0].km, 1, 0.05);
    const b = new M.Drives(JSON.parse(JSON.stringify(saved)));
    let u = t + 30000;
    for (let i = 0; i < 600; i++) { u += 100; b.feed(u, { speed: 60, rpm: null, bev: true }); }
    assert.strictEqual(b.st.list.length, 0, 'a restart while driving goes on with the same drive');
    near(b.latest().km, 2, 0.05);
    const c = new M.Drives({});
    let w = Date.UTC(2023, 7, 1);                                     // the build date, then the clock is set
    for (let i = 0; i < 50; i++) { w += 100; c.feed(w, { speed: 60 }); }
    for (let i = 0; i < 50; i++) { w = i ? w + 100 : T0; c.feed(w, { speed: 60 }); }
    assert.strictEqual(c.latest().start, T0);
    assert.ok(c.latest().km < 0.2, 'the clock step adds no km');
});
test('drives: a petrol car, an EV', () => {
    const d = new M.Drives({});
    let t = 0;
    for (let i = 0; i < 600; i++) { t += 100; d.feed(t, { speed: 60, rpm: 1800 }); }
    assert.strictEqual(M.shareOf(d.latest()), 0);
    const e = new M.Drives({});
    t = 0;
    for (let i = 0; i < 600; i++) { t += 100; e.feed(t, { speed: 60, rpm: null, bev: true }); }
    assert.strictEqual(M.shareOf(e.latest()), 100);
});
test('drive cost: electricity with losses, fuel from the trip computer average', () => {
    const c = M.driveCost({ km: 20, evKm: 10, kwh: 2 }, 0.25, 1.6, 5);
    near(c.electric, 0.55, 0.001); near(c.fuelL, 1, 0.001); near(c.total, 0.55 + 1.6, 0.001);
    assert.strictEqual(M.driveCost({ km: 5, kwh: 1 }, 0.25, 1.6, null).fuel, null);
});
test('charging: time to a target from the power now, slower above 80 %', () => {
    near(M.chargeEta(40, 80, 7.2, 0.11), 40 * 0.11 / 7.2 * 60, 0.01);
    assert.ok(M.chargeEta(40, 100, 7.2, 0.11) > M.chargeEta(40, 80, 7.2, 0.11) + 20 * 0.11 / 7.2 * 60);
    assert.strictEqual(M.chargeEta(85, 80, 7.2, 0.11), 0);
    assert.strictEqual(M.chargeEta(40, 80, 0, 0.11), null);
});
test('regen: kWh back as km of range', () => { near(M.regenKm(1.2, 0.2), 6, 0.001); assert.strictEqual(M.regenKm(1, 0), null); });
test('health history: one value per month, newest kept', () => {
    let h = M.sohMonth([], new Date(2026, 10, 3).getTime(), 93.04);
    h = M.sohMonth(h, new Date(2026, 10, 20).getTime(), 92.9);
    h = M.sohMonth(h, new Date(2026, 11, 1).getTime(), 92.6);
    assert.deepStrictEqual(h, [[202611, 92.9], [202612, 92.6]]);
});
test('drive mode: the plug-in hybrid modes by name and number', () => {
    assert.strictEqual(M.driveModeOf(20).name, 'Electric');
    assert.ok(M.driveModeOf('PHEV_ELECTRIC_STANDARD').electric);
    assert.ok(M.driveModeOf(17).hybrid);
    assert.ok(M.driveModeOf('BOOST').sport);
    assert.strictEqual(M.driveModeOf(63), null);
});

/* ---------- reading only while wanted ---------- */
test('reads: never with the car left; parked 3 min and unused 10 min stops them', () => {
    const now = 1e9;
    assert.strictEqual(M.readsAllowed({ left: true, now: now, lastMove: now, lastUser: now }), false);
    assert.strictEqual(M.readsAllowed({ now: now, lastMove: now - 60000, lastUser: 0 }), true);
    assert.strictEqual(M.readsAllowed({ now: now, lastMove: now - 4 * 60000, lastUser: now - 11 * 60000 }), false);
    assert.strictEqual(M.readsAllowed({ now: now, lastMove: now - 4 * 60000, lastUser: now - 60000 }), true);
});
test('backoff: three failures, then every 5 minutes', () => {
    const b = new M.Backoff();
    b.note('x', false, 0); b.note('x', false, 0); assert.ok(b.due('x', 1));
    b.note('x', false, 0); assert.ok(!b.due('x', 1000)); assert.ok(b.due('x', 301000));
    b.note('x', true); assert.ok(b.due('x', 1));
});
test('backoff: a not supported refusal pauses that read 30 min at once, a busy one does not (F277)', () => {
    const b = new M.Backoff();
    [0x11, 0x12, 0x31].forEach((nrc) => {
        b.note('n' + nrc, false, 0, [0x7F, 0x22, nrc]);
        assert.ok(!b.due('n' + nrc, 1000), 'NRC ' + nrc + ' pauses at once');
        assert.ok(!b.due('n' + nrc, 1799000), 'still paused at 29 min 59 s');
        assert.ok(b.due('n' + nrc, 1801000), 'asked again after 30 min');
    });
    b.note('busy', false, 0, [0x7F, 0x22, 0x22]); assert.ok(b.due('busy', 1), 'conditions not correct: asked again');
    b.note('silent', false, 0, null); assert.ok(b.due('silent', 1), 'no reply: asked again');
    assert.strictEqual(M.notSupported([0x62, 0xDD, 0xBC]), false);
});
test('the car\'s signal fields: each against a known value, a no value code never a number (F230, F280)', () => {
    const SC = require(path.join(APP, 'app.json')).config.scaling, C = M.Car;
    assert.strictEqual(C.scaled(SC.ambient, 100), 10, 'outside: raw 100 is 10 C');
    assert.strictEqual(C.scaled(SC.ambient, 255), null, 'outside: 255 is no value');
    assert.strictEqual(C.scaled(SC.rpm, 3200), 800, 'engine: raw 3200 is 800 rpm');
    assert.strictEqual(C.scaled(SC.rpm, 65535), null, 'engine: 65535 is no value');
    assert.strictEqual(C.scaled(SC.batteryTemp, 76), 26, 'battery: raw 76 is 26 C');
    assert.strictEqual(C.scaled(SC.batteryTemp, 255), null, 'battery: 255 is no value');
    [undefined, null, '76', NaN].forEach((x) => assert.strictEqual(C.scaled(SC.batteryTemp, x), null, 'never sent or a text: no value, not 0'));
    assert.strictEqual(C.speedKmh(6400), 100, 'speed: raw 6400 is 100 km/h');
    assert.strictEqual(C.speedKmh(0), 0, 'a standing car is 0 km/h');
    assert.strictEqual(C.speedKmh(65535), null, 'speed: FFFF is no value');
    assert.strictEqual(C.speedKmh(undefined), null);
    assert.strictEqual(C.blower(4), 4); assert.strictEqual(C.blower(255), null); assert.strictEqual(C.blower('4'), null);
    assert.strictEqual(C.seat(2), 2); assert.strictEqual(C.seat(5), 3); assert.strictEqual(C.seat(15), null); assert.strictEqual(C.seat(-1), null);
    assert.strictEqual(C.fuelL(40), 40); assert.strictEqual(C.fuelL(0), null); assert.strictEqual(C.fuelL(255), null);
});
test('decode: an unsigned all ones is no value, a signed -1 is a value (F280)', () => {
    const one = (reply, f) => { const x = M.decodeFields(reply, { did: 'DA90', fields: { v: f } }); return x ? x.v : null; };
    assert.strictEqual(one([0x62, 0xDA, 0x90, 0xFF], { bytes: 1 }), null, 'a mode of FF');
    assert.strictEqual(one([0x62, 0xDA, 0x90, 0x09], { bytes: 1 }), 9);
    assert.strictEqual(one([0x62, 0xDA, 0x90, 0xFF, 0xFF], { bytes: 2, factor: 0.1, min: 1 }), null, 'FFFF');
    near(one([0x62, 0xDA, 0x90, 0xFF, 0xFF], { bytes: 2, factor: 0.1, signed: true }), -0.1, 1e-9);
    const b48 = require(path.join(APP, 'app.json')).config.b48[0], reply = [0x62, 0xAA, 0x56].concat(new Array(27).fill(0xFF));
    reply[3] = 0x12; reply[4] = 0xC0;   // 48.00 V, everything else FF
    const r = M.decodeFields(reply, b48);
    near(r.v, 48, 1e-9);
    ['soc', 'soh', 'capNom', 'rNew', 'rNow', 'capNow'].forEach((k) => assert.strictEqual(r[k], null, k + ' of FF is no value'));
});

/* ---------- decoding ---------- */
test('decode: fields of one reply, signed, scaled, out of range dropped', () => {
    const c = { did: 'DDC0', fields: { min: { at: 0, bytes: 2, factor: 0.01, signed: true, min: -40, max: 80 }, max: { at: 2, bytes: 2, factor: 0.01, signed: true, min: -40, max: 80 } } };
    const r = M.decodeFields([0x62, 0xDD, 0xC0, 0xFF, 0x38, 0x07, 0xD0], c);
    near(r.min, -2, 0.001); near(r.max, 20, 0.001);
    assert.strictEqual(M.decodeFields([0x7F, 0x22, 0x31], c), null);
    assert.strictEqual(M.decodeFields([0x62, 0xDD, 0xC1, 0, 0], c), null, 'another DID');
});
test('decode: battery health from 6335 takes the fourth byte of a long reply (F344)', () => {
    const soh = require(path.join(APP, 'app.json')).config.soh, c = soh.filter((x) => x.did === '6335')[0];
    const one = (reply) => { const x = M.decodeFields(reply, { did: c.did, fields: { v: c } }); return x ? x.v : null; };
    assert.strictEqual(one([0x62, 0x63, 0x35, 0x5A, 0x00, 0x00, 0x5C]), 92, 'four bytes: the fourth, not the first (90)');
    assert.strictEqual(one([0x62, 0x63, 0x35, 0x5C, 0x01, 0x02, 0x5C, 0x07]), 92, 'longer still: the fourth');
    assert.strictEqual(one([0x62, 0x63, 0x35, 0x5C]), 92, 'one byte: that byte');
    assert.strictEqual(one([0x62, 0x63, 0x35, 0x5C, 0x00, 0x14]), 92, 'three bytes: the first, as before');
    assert.strictEqual(one([0x62, 0x63, 0x35, 0x5C, 0x00, 0x00, 0x14]), null, 'a fourth byte out of range is no value');
    const dd7b = soh.filter((x) => x.did === 'DD7B')[0];
    assert.strictEqual(M.decodeFields([0x62, 0xDD, 0x7B, 0x5C, 0, 0, 0x14], { did: dd7b.did, fields: { v: dd7b } }).v, 92, 'DD7B keeps its first byte');
});
test('decode: an array of cells ends at 7FFF', () => {
    const c = { did: 'E554', array: { bytes: 2, factor: 0.001, min: 2.5, max: 4.4 } };
    const r = M.decodeArray([0x62, 0xE5, 0x54, 0x0E, 0x88, 0x0E, 0x92, 0x7F, 0xFF, 0, 0], c);
    assert.deepStrictEqual(r.map((x) => Math.round(x * 1000)), [3720, 3730]);
    assert.strictEqual(M.outcomeOf(null), 'none'); assert.strictEqual(M.outcomeOf([0x7F, 0x22, 0x31]), 'refused');
});
test('cells: lowest, highest, spread', () => {
    const c = M.cellsOf([3.72, 3.71, 3.735, 0, 9]);
    assert.strictEqual(c.n, 3); assert.strictEqual(c.minAt, 2); assert.strictEqual(c.spread, 25);
    assert.strictEqual(M.spreadLevel(25), 'ok'); assert.strictEqual(M.spreadLevel(80), 'bad');
});

/* ---------- the pages draw ---------- */
let P = null;
try { P = require(path.join(APP, 'pages')); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
if (P) {
    test('pages: every page draws for each drive system, with the demo and with nothing from the car', () => {
        const now = new Date(2026, 11, 2, 18, 30).getTime();
        ['phev', 'bev', 'mhev', 'none', 'unknown'].forEach((kind) => {
            [true, false].forEach((demo) => {
                const S = P.sample(now, kind, demo);
                const tabs = P.tabsFor(S);
                assert.ok(tabs.length >= 1);
                tabs.concat(['help', 'settings']).forEach((tab, i) => {
                    const rec = new Recorder(1600, 600);
                    const V = { page: tab === 'help' || tab === 'settings' ? tab : 'main', tab: Math.min(i, tabs.length - 1), topic: 0 };
                    P.draw(rec, S, V, 1.5, P.NOOP);
                    assert.ok(rec.words().length > 10, kind + ' ' + tab + ' drew');
                });
            });
        });
    });
    test('pages: Units (T52): Imperial shows miles, mph and °F on every page; per 100 km stays; Metric goes back', () => {
        const now = new Date(2026, 11, 2, 18, 30).getTime();
        // every string drawn, so the test can read the words on the pages
        const words = (kind, units) => {
            const S = P.sample(now, kind, true, { units: units });
            const out = [], text0 = Recorder.prototype.text;
            Recorder.prototype.text = function (s) { out.push(String(s)); return text0.apply(this, arguments); };
            try {
                P.tabsFor(S).forEach((tab, i) => P.draw(new Recorder(1600, 600), S, { page: 'main', tab: i, topic: 0 }, 1.5, P.NOOP));
            } finally { Recorder.prototype.text = text0; }
            return out.join(' | ');
        };
        ['phev', 'bev'].forEach((kind) => {
            const imp = words(kind, 'imperial');
            assert.ok(/ mi\b/.test(imp) && /mph/.test(imp) && /°F/.test(imp), kind + ': miles, mph and °F');
            assert.ok(!/°C/.test(imp), kind + ': no °C');
            assert.ok(!/ km\b/.test(imp.replace(/100 km/g, '')) && !/km\/h/.test(imp), kind + ': no km outside per 100 km');
            const met = words(kind, 'metric');
            assert.ok(/ km\b/.test(met) && /km\/h/.test(met) && /°C/.test(met) && !/°F/.test(met) && !/ mi\b/.test(met), kind + ': Metric back to km and °C');
        });
        assert.ok(P.APP_ROWS.some((r) => r.key === 'units'), 'the Units row is in Settings');
    });
}

test('F90: power is held within the pack\'s limits, with 10 % slack; unknown limits pass it as it is', () => {
    const L = { chargeKw: 100, dischargeKw: 150 };
    assert.ok(Math.abs(M.clampKw(-300, L) + 110) < 1e-9);
    assert.ok(Math.abs(M.clampKw(200, L) - 165) < 1e-9);
    assert.strictEqual(M.clampKw(50, L), 50);
    assert.strictEqual(M.clampKw(-300, null), -300);
});

test('F427: the power\'s sign is learned from the charge level; app.json\'s holds until three votes settle it', () => {
    // a car that counts the current the other way from app.json's -1: V x A is positive while the charge falls (driving)
    const st = {}, s = new M.PowerSign(st, -1);
    assert.strictEqual(s.sign, -1, 'app.json\'s sign before anything is learned');
    let t = 0, soc = 60;
    const stretch = (rawKw, dSoc) => {
        s.soc(soc);
        for (let i = 0; i < 12; i++) { t += 5000; s.power(t, rawKw); }   // a minute of 20 kW: about 0.33 kWh
        soc += dSoc;
        return s.soc(soc);
    };
    s.soc(soc);
    assert.ok(stretch(20, -1.5), 'a vote');
    assert.ok(stretch(20, -1.5));
    assert.strictEqual(s.sign, -1, 'two votes do not settle it');
    assert.ok(stretch(20, -1.5));
    assert.strictEqual(s.sign, 1, 'three votes: V x A positive while the charge falls means + gives power');
    assert.strictEqual(st.sign, 1, 'saved');
    // a charge: V x A negative while the charge rises agrees
    stretch(-20, 2);
    assert.strictEqual(new M.PowerSign(st, -1).sign, 1, 'kept over a restart');
    // a correct car's readings keep app.json's sign
    const st2 = {}, s2 = new M.PowerSign(st2, -1);
    let t2 = 0, c2 = 50;
    s2.soc(c2);
    for (let k = 0; k < 8; k++) { for (let i = 0; i < 12; i++) { t2 += 5000; s2.power(t2, -20); } c2 -= 1.2; s2.soc(c2); }
    assert.strictEqual(s2.sign, -1);
    assert.strictEqual(st2.n, -6, 'votes held within the cap');
    // under a point of charge, too little energy or a gap in the power readings: no vote
    const st3 = {}, s3 = new M.PowerSign(st3, -1);
    s3.soc(40); s3.power(1000, -20); s3.power(6000, -20); assert.strictEqual(s3.soc(39.5), false, 'under a point');
    assert.strictEqual(s3.soc(38.9), false, 'about 0.03 kWh is too little');
    s3.power(10000, -20); s3.power(200000, -20); s3.power(205000, -20);
    assert.strictEqual(s3.soc(37), false, 'a gap of three minutes starts the count again');
    assert.strictEqual(st3.n, undefined);
    // the power itself: the sign given
    assert.strictEqual(M.powerKw(400, 50, 1), 20);
    assert.strictEqual(M.powerKw(400, 50, -1), -20);
});

test('T574: the fuel price is set per gallon in Imperial and stored per litre', () => {
    const U = require(path.join(__dirname, '..', 'lib', 'units'));
    const row = require(path.join(APP, 'pages')).APP_ROWS.filter((r) => r.key === 'fuelPrice')[0];
    assert.strictEqual(row.measure, 'perVol');
    assert.strictEqual(U.rowIn(row, 'metric'), null, 'metric shows it per litre');
    const g = U.rowIn(row, 'imperial');
    assert.strictEqual(g.row.unit, '/gal');
    near(g.show(1.6), 6.06, 0.01, '1.60 a litre is 6.06 a gallon');
    near(g.store(g.show(1.6)), 1.6, 1e-6, 'and comes back to the same price per litre');
});

test('T711: a high voltage reading of another of our apps of the last 3 s is taken, its own, an old one or a half one never', () => {
    const now = 1e12;
    const list = [
        { app: 'p96_electric', t: now, readings: { hvSoc: 50, hvSocT: now } },                       // its own: never
        { app: 'p96_health', t: now - 100, readings: { hvSoc: 61, hvSocT: now - 3500 } },             // the group too old
        { app: 'p96_standby', t: now - 500, readings: { volts: 12.4 } },                               // no high voltage values
        { app: 'p96_hud', t: now - 200, readings: { hvSoc: 62.5, hvSocT: now - 1000, hvV: 380, hvPowT: now - 200 } },   // a power group without hvA
    ];
    const s = M.hvShared(list, 'soc', now, 'p96_electric');
    assert.deepStrictEqual(s, { app: 'p96_hud', t: now - 1000, values: { hvSoc: 62.5 } });
    assert.strictEqual(M.hvShared(list, 'power', now, 'p96_electric'), null, 'hvV without hvA is no power reading');
    list.push({ app: 'p96_health', t: now, readings: { hvV: 381, hvA: -12, hvPowT: now - 50 } });
    assert.deepStrictEqual(M.hvShared(list, 'power', now, 'p96_electric').values, { hvV: 381, hvA: -12 });
    assert.strictEqual(M.hvShared([{ app: 'x', readings: { hvSoc: 1, hvSocT: now + 5000 } }], 'soc', now, 'p96_electric'), null, 'a time far ahead is no fresh value');
    assert.strictEqual(M.hvShared(null, 'soc', now, 'p96_electric'), null);
});

test('T711: what Electric puts carries each group with its own time, a stale group left out', () => {
    const now = 1e12;
    assert.deepStrictEqual(M.hvReadings({ hvSoc: 55, hvSocT: now - 4000, hvV: 370, hvA: 20, hvPowT: now - 10 }, now), { hvV: 370, hvA: 20, hvPowT: now - 10 });
    assert.deepStrictEqual(M.hvReadings({ hvSoc: 55, hvSocT: now - 10, hvV: 370, hvPowT: now }, now), { hvSoc: 55, hvSocT: now - 10 });
    assert.deepStrictEqual(M.hvReadings({}, now), {});
});

test('T711: through lib/battshare.js one app puts, another of ours takes it, and a claim keeps the second from asking', () => {
    const fs = require('fs'), os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-t711-'));
    try {
        const { BattShare, FRESH_MS } = require(path.join(__dirname, '..', 'lib', 'battshare'));
        let t = 1e12;
        const clock = () => t;
        const el = new BattShare({ app: 'p96_electric', tmp: dir, now: clock }), he = new BattShare({ app: 'p96_health', tmp: dir, now: clock });
        assert.strictEqual(he.claim(), true, 'nobody asks: Health may');
        assert.strictEqual(el.claim(), false, 'Health asks: Electric waits');
        he.put(M.hvReadings({ hvV: 375, hvA: 30, hvPowT: t }, t)); he.release();
        t += 1000;
        const got = M.hvShared(el.list('', FRESH_MS), 'power', t, 'p96_electric');
        assert.deepStrictEqual(got.values, { hvV: 375, hvA: 30 }, 'Electric takes what Health read');
        assert.strictEqual(M.hvShared(he.list('', FRESH_MS), 'power', t, 'p96_health'), null, 'its own reading is not taken back');
        t += 3000;
        assert.strictEqual(M.hvShared(el.list('', FRESH_MS), 'power', t, 'p96_electric'), null, 'after 3 s it reads for itself');
        assert.strictEqual(el.claim(), true); el.release();
    } finally { fs.readdirSync(dir).forEach((n) => fs.unlinkSync(path.join(dir, n))); fs.rmdirSync(dir); }
});

test('T711: main.js takes before it asks, asks the battery unit only with the claim, puts what it read, releases in finally', () => {
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/require\('\.\/garage_battshare'\)/.test(src) && /lib\/battshare/.test(src), 'the shared reader, built and from the source tree');
    assert.ok(/others\('soc'\)/.test(src) && /others\('power'\)/.test(src), 'charge and power taken from the others first');
    ['soc', 'energy', 'slow', 'drive', 'soh', 'b48'].forEach((k) => assert.ok(src.indexOf("turn('" + k + "')") >= 0, k + ' asked only with the claim'));
    assert.ok(/power'\) : undefined;\s*\n\s*if \(o !== undefined && \(o \|\| turn\('power'\)\)\)/.test(src), 'power asked only with the claim');
    assert.ok((src.match(/putMine\(\)/g) || []).length >= 2, 'the charge and the power put for the others');
    assert.ok(/finally \{[\s\S]{0,120}share\.release\(\)/.test(src), 'released when the round ends, even on a throw');
});

test('T734: the saved file and the share go through kit/durable.js writeWhole, flushed before the swap', () => {
    const fs = require('fs'), os = require('os');
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/require\('\.\/kit\/durable'\)/.test(src) && /kit\/runtime\/durable/.test(src), 'the kit writer, built and from the source tree');
    assert.ok(/durable\.writeWhole\(FILE,/.test(src) && /durable\.writeWhole\(SHARE,/.test(src), 'both saves');
    assert.ok(!/renameSync|\.tmp'/.test(src), 'no own temp file and rename left');
    const D = require(path.join(APP, '..', '..', 'kit', 'runtime', 'durable'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96el-d-')), f = path.join(dir, 'electric.json');
    D.writeWhole(f, JSON.stringify({ v: 1 }));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1 });
    assert.deepStrictEqual(fs.readdirSync(dir), ['electric.json'], 'no temp file left');
});

test('T727: seats and wheel not reported are not off; a speed that stopped coming is not moving; all watches failed says NO ANSWER', () => {
    const M = require(path.join(APP, 'model'));
    assert.strictEqual(M.comfortRead({}, null), false, 'nothing read');
    assert.strictEqual(M.comfortRead({ DR: 0 }, null), true, 'a seat level 0 is read, off');
    assert.strictEqual(M.comfortRead({}, false), true, 'the wheel read off');
    const pg = require('fs').readFileSync(path.join(APP, 'pages.js'), 'utf8');
    assert.ok(/M\.comfortRead\(v\.seats, v\.wheel\) \? M\.comfortKw/.test(pg) && /\(comfort \|\| 0\)/.test(pg), 'the power split shows -- for seats and wheel not read');
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/const moving = \(t\) => M\.isNum\(live\.speed\) && live\.speed > 3 && t - live\.speedT < 5000;/.test(src), 'a fresh speed only');
    assert.ok(!/M\.isNum\(live\.speed\) && live\.speed > 3[,;)]/.test(src.replace(/const moving = [^\n]*/, '')), 'every moving test goes through moving()');
    assert.ok(/settled >= watches\.length && !live\.socT \? 'NO ANSWER' : 'WAIT'/.test(src), 'no endless WAIT');
    assert.strictEqual((src.match(/settled\+\+/g) || []).length, 2, 'an answer and a failure both count');
});

test('T740: FastKw learns the eDRIVE needle from the slow readings, smooth between them, and rests on the readings without it', () => {
    const M = require(path.join(APP, 'model'));
    const truth = (d, r) => 0.9 * d - 0.5 * r + 0.7;
    const f = new M.FastKw();
    assert.strictEqual(f.now(0), null, 'nothing yet');
    let t = 0, d = 0, r = 0, readAt = 420;
    for (; t < 30000; t += 50) {
        d = Math.max(0, 40 + 35 * Math.sin(t / 1500)); r = t % 6000 < 1500 ? 30 : 0; if (r) d = 0;
        f.needle(d, r, t);
        if (t >= readAt) { const h = f.hist.filter((x) => x[0] <= t - M.FK_LAG_MS).pop(); f.reading(truth(h[1], h[2]), t, true); readAt += 420; }
    }
    t -= 50;
    assert.ok(f.fit.n >= M.FK_MIN_FIT);
    assert.ok(Math.abs(f.fit.a - 0.9) < 0.05 && Math.abs(f.fit.b - 0.5) < 0.05 && Math.abs(f.fit.c - 0.7) < 0.5, JSON.stringify(f.fit));
    assert.ok(Math.abs(f.now(t) - truth(d, r)) < 1.5, 'the needle now, not the last reading');
    assert.strictEqual(f.now(t + M.FK_FRESH_MS), null, 'a needle 2 s old: the reading is shown');
    f.needle(255, 255, t + 100);
    assert.strictEqual(f.hist[f.hist.length - 1][0], t, 'the no value code is no needle');
    // a pedal flick far from the last reading waits 1.5 s or the next reading
    const g = new M.FastKw();
    for (let i = 0; i < 8; i++) { g.needle(10, 0, i * 400); g.reading(0.85 * 10 + 0.6, i * 400 + 300, true); }
    g.needle(100, 0, 3300);
    assert.strictEqual(g.now(3300), null, 'a flick of the needle is held');
    g.needle(100, 0, 4900);
    assert.ok(g.now(4900) > 50, 'held 1.5 s it shows');
    // not learned while the engine runs or standing (learn false); a fit not learned yet gives no value
    const h = new M.FastKw();
    for (let i = 0; i < 10; i++) { h.needle(50, 0, i * 400); h.reading(5, i * 400 + 300, false); }
    assert.strictEqual(h.fit.n, 0); assert.strictEqual(h.now(4000), null);
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/statusPowerRelativHybrid:/.test(src) && /displayActualValuePowerRelativeRecuperation/.test(src), 'the needle watched');
    assert.ok(/fast\.reading\(kw, t2, !o && !eng && M\.isNum\(live\.speed\) && live\.speed > 1\.5/.test(src), 'learned only from own readings, rolling, engine off');
    assert.ok(/const fk = shown && M\.isNum\(v\.kw\) \? fast\.now\(t\) : null;/.test(src), 'used only while shown and a reading is fresh');
    const spec = JSON.parse(require('fs').readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(spec.signals['de.bmw.infotainment.drivingexcitement.Efficiencytainment2'].statusPowerRelativHybrid, 'rs', 'read only');
});

test('T108: the charge from the car of a plug-in hybrid only while ours is silent, not confirmed, never learned from; T90: start reason and coasting only logged', () => {
    assert.strictEqual(M.carSocPct(0), 0); assert.strictEqual(M.carSocPct(161), 80.5); assert.strictEqual(M.carSocPct(200), 100);
    assert.strictEqual(M.carSocPct(255), null, '255 is none'); assert.strictEqual(M.carSocPct(201), null); assert.strictEqual(M.carSocPct(-1), null);
    assert.strictEqual(M.carSocPct('120'), 60); assert.strictEqual(M.carSocPct(null), null); assert.strictEqual(M.carSocPct('x'), null);
    const t = 1000000;
    assert.deepStrictEqual(M.socShown('phev', 50, t - 5000, 40, t - 1000, t), { soc: 50, car: false }, 'ours while fresh');
    assert.deepStrictEqual(M.socShown('phev', 50, t - 61000, 40, t - 1000, t), { soc: 40, car: true }, 'the car value while ours is silent');
    assert.deepStrictEqual(M.socShown('phev', null, 0, 40, t - 1000, t), { soc: 40, car: true });
    assert.deepStrictEqual(M.socShown('phev', 50, t - 61000, 40, t - 61000, t), { soc: 50, car: false }, 'both old: ours as before');
    assert.deepStrictEqual(M.socShown('bev', null, 0, 40, t - 1000, t), { soc: null, car: false }, 'a plug-in hybrid only');
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/live\.carSoc = p; live\.carSocT = now\(\);/.test(src), 'kept apart from our own charge');
    assert.ok(!/onSoc\([^)]*carSoc/.test(src) && !/hvSoc = live\.carSoc/.test(src), 'never learned from nor shared');
    assert.ok(/statusReasonPowerUpCombustionEngine: \(v\) => rawLog\(/.test(src) && /statusPowerTrainSailing: \(v\) => rawLog\(/.test(src), 'only logged');
    const spec = JSON.parse(require('fs').readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const e2 = spec.signals['de.bmw.infotainment.drivingexcitement.Efficiencytainment2'], e1 = spec.signals['de.bmw.infotainment.drivingexcitement.Efficiencytainment'];
    assert.strictEqual(e2.statusChargeOfBatteryHybrid, 'rs', 'read only');
    assert.ok(e1._optional, 'optional');
    Object.keys(e1).filter((k) => k[0] !== '_').forEach((k) => assert.strictEqual(e1[k], 'rs', k + ' read only'));
});

test('T232: engine starts split by the charge left (I172); prices and costs in the chosen currency with its decimals', () => {
    const d = new M.Drives({});
    let t = 0;
    const run = (secs, speed, rpm, left) => { for (let i = 0; i < secs * 10; i++) { t += 100; d.feed(t, { speed: speed, rpm: rpm, kw: 5, left: left }); } };
    run(10, 50, 0, true); run(10, 50, 2000, true);       // started with charge left
    run(10, 50, 0, false); run(10, 50, 2000, false);     // started at the reserve
    run(10, 50, 0, null); run(10, 50, 2000, null);       // no recent charge: neither
    const cur = d.latest();
    assert.strictEqual(cur.starts, 3); assert.strictEqual(cur.left, 1); assert.strictEqual(cur.atRes, 1);
    const s = d.since(0); assert.strictEqual(s.left, 1); assert.strictEqual(s.atRes, 1);
    const src = require('fs').readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/left: chargeLeft\(t\) \}\);/.test(src) && /kind\(\) !== 'phev' \|\| !M\.isNum\(live\.soc\) \|\| !\(t - live\.socT < 60000\)/.test(src), 'a hybrid with a charge of the last minute only');
    const P = require(path.join(APP, 'pages'));
    assert.strictEqual(P.DEFAULTS.currency, 'none', 'None keeps the costs as they were');
    const rows = (c) => P.rowsFor({ kind: 'phev', settings: { currency: c } }).filter((r) => r.key === 'price' || r.key === 'fuelPrice');
    const none = rows('none'), huf = rows('HUF'), ron = rows('RON');
    assert.strictEqual(none[0].unit, '/kWh'); assert.strictEqual(none[0].decimals, 2);
    assert.strictEqual(huf[0].unit, 'HUF/kWh'); assert.strictEqual(huf[0].decimals, 0); assert.ok(huf[0].steps.indexOf(100) >= 0, 'steps near its rate');
    assert.strictEqual(huf[1].unit, 'HUF/l');
    assert.strictEqual(ron[0].unit, 'RON/kWh'); assert.ok(ron[0].steps.every((v) => Math.round(v * 100) === v * 100 || Math.abs(Math.round(v * 100) - v * 100) < 1e-9));
    const opts = P.APP_ROWS.filter((r) => r.key === 'currency')[0].options.map((o) => o[0]);
    ['RON', 'EUR', 'USD', 'GBP', 'CHF', 'PLN', 'HUF', 'CZK', 'SEK', 'NOK', 'DKK', 'RSD', 'BAM', 'MKD'].forEach((c) => assert.ok(opts.indexOf(c) >= 0, c));
});

test('T756: the dinar, the convertible mark and the denar, each with its own decimals and steps near its rate', () => {
    const P = require(path.join(APP, 'pages'));
    const rows = (c) => P.rowsFor({ kind: 'phev', settings: { currency: c } }).filter((r) => r.key === 'price' || r.key === 'fuelPrice');
    const rsd = rows('RSD'), bam = rows('BAM'), mkd = rows('MKD');
    assert.strictEqual(rsd[0].unit, 'RSD/kWh'); assert.strictEqual(rsd[0].decimals, 1); assert.strictEqual(rsd[1].unit, 'RSD/l');
    assert.ok(rsd[0].steps.some((v) => v >= 20 && v <= 40), 'a kWh near 0.25 EUR in dinars');
    assert.strictEqual(bam[0].unit, 'BAM/kWh'); assert.strictEqual(bam[0].decimals, 2);
    assert.ok(bam[0].steps.some((v) => v >= 0.4 && v <= 0.6), 'a kWh near 0.25 EUR in marks');
    assert.strictEqual(mkd[0].unit, 'MKD/kWh'); assert.strictEqual(mkd[0].decimals, 1);
    assert.ok(mkd[0].steps.some((v) => v >= 10 && v <= 20), 'a kWh near 0.25 EUR in denars');
    [rsd, bam, mkd].forEach((r) => r.forEach((row) => assert.strictEqual(new Set(row.steps).size, row.steps.length, 'no step twice')));
});

test('T711: a drive\'s use shows in the Units choice: kWh/100 km, or mi/kWh with miles', () => {
    const P = require(path.join(APP, 'pages'));
    assert.deepStrictEqual(P.useIn('metric', 16), { value: 16, unit: 'kWh/100 km' });
    const mi = P.useIn('imperial', 16);
    assert.strictEqual(mi.unit, 'mi/kWh');
    near(mi.value, 3.88, 0.01, '16 kWh/100 km is 3.9 mi/kWh');
    assert.strictEqual(P.useIn('uk', 18).unit, 'mi/kWh', 'the UK drives in miles');
    assert.strictEqual(P.useIn('uk', 0).value, null, 'a drive on regen downhill has no mi/kWh');
    assert.strictEqual(P.useIn('metric', null).value, null);
});

let fails = 0;
tests.forEach((t) => {
    try {
        const r = t[1]();
        // an async test: its failure is reported when it settles and fails the run
        if (r && typeof r.then === 'function') r.then(null, (e) => { console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); process.exitCode = 1; });
        console.log('ok   ' + t[0]);
    } catch (e) { fails++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e).split('\n').slice(0, 3).join('\n     ')); }
});
console.log(tests.length + ' tests, ' + (fails ? fails + ' failed' : 'all passed'));
if (fails) process.exit(1);
