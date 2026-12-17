// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog (apps/p96_datalog): run timing and splits on synthetic traces, the reaction, the SAE J1349 factor and the
// corrected times, boost, the engine unit reply parser, the read only and only-while-shown engine unit reads, dyno
// pulls and their sheet, tyres, sessions and the saved runs. No car, SDK or head unit needed:
//   node tests/p96_datalog.test.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'p96_datalog');
const M = require(path.join(APP, 'maths'));
const { RunLog, column } = require(path.join(APP, 'runs'));
const { DmeReader, DIDS, COOL } = require(path.join(APP, 'dme'));
const { PullLog, sheet, power } = require(path.join(APP, 'dyno'));
const { check } = require(path.join(ROOT, 'kit', 'runtime', 'readonly-diag'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const near = (a, b, tol, what) => assert(typeof a === 'number' && Math.abs(a - b) <= tol, (what || '') + ': ' + a + ' (want ' + b + ' +-' + tol + ')');

/**
 * A standing start at a constant acceleration `acc` (m/s²): the car stands 2 s (READY), the throttle opens
 * `react` s before it moves (the rpm rises), then speed = acc * t, samples every `step` ms.
 */
function launch(log, opts) {
    const o = Object.assign({ acc: 5, react: 0.4, step: 50, until: 30, t0: 100000 }, opts);
    let t = o.t0;
    for (; t < o.t0 + 2000; t += o.step) { log.sample(t, { speed: 0, rpm: 800 }); log.idle(t); }
    const tMove = t + o.react * 1000;
    for (; t < tMove; t += o.step) { log.sample(t, { speed: 0, rpm: 3000 }); log.idle(t); }
    const tl = t;
    for (; t < tl + o.until * 1000; t += o.step) {
        const s = (t - tl) / 1000;
        // the acceleration sensor (g) feels the road's grade on top of the speed change; none unless o.grade is set
        log.sample(t, { speed: o.acc * s * 3.6, rpm: 3000 + s * 200, gLong: typeof o.grade === 'number' ? (o.acc + 9.80665 * o.grade) / 9.80665 : undefined });
        log.idle(t);
        if (log.state !== 'run' && s > 1) break;
    }
    return { tl: tl };
}

test('splits for each run length', () => {
    assert.deepStrictEqual(M.splitsFor(201).map((s) => s.key), ['0-100', '60-100', 'd201']);
    assert.deepStrictEqual(M.splitsFor(402).map((s) => s.key), ['0-100', '60-100', 'd201', 'd402']);
    assert.deepStrictEqual(M.splitsFor(804).map((s) => s.key), ['0-100', '60-100', 'd201', 'd402', '100-200', 'd804']);
    assert.strictEqual(M.finalKey(804), 'd804');
    assert.strictEqual(M.finalKey(999), 'd402');
    assert(M.isDist('d201') && !M.isDist('0-100'));
});

/** The time to cover d metres from the timer's start (kit/run_timer.js starts it as the car passes 0.5 km/h). */
const v0 = 0.5 / 3.6;
const tDist = (d, a) => (-v0 + Math.sqrt(v0 * v0 + 2 * a * d)) / a;
const tSpeed = (kmh, a) => (kmh / 3.6 - v0) / a;

test('a 402 m run at 5 m/s²: every split, the trap speed and the reaction', () => {
    const done = [];
    const log = new RunLog({ length: () => 402, air: () => ({ intake: 25, kPa: 99, boost: 1.2, manifold: 2.2, ambient: 0.99 }), onDone: (r) => done.push(r) });
    launch(log, { acc: 5, react: 0.4 });
    assert.strictEqual(done.length, 1, 'one run saved');
    const r = done[0].result;
    near(r['0-100'], tSpeed(100, 5), 0.01, '0-100');
    near(r['60-100'], (40 / 3.6) / 5, 0.01, '60-100');
    near(r.d201, tDist(M.MILE_8, 5), 0.01, '201 m');
    near(r.d402, tDist(M.MILE_4, 5), 0.01, '402 m');
    // the trap (T423): the mean over the last 66 ft; the speed at the line beside it
    const tA = tDist(M.MILE_4 - 20.1168, 5), tB = tDist(M.MILE_4, 5);
    near(done[0].trap.d402, (20.1168 / (tB - tA)) * 3.6, 0.3, 'trap km/h');
    near(done[0].line.d402, (v0 + 5 * tB) * 3.6, 0.3, 'speed at the line');
    assert(done[0].trap.d402 < done[0].line.d402, 'the trap is under the speed at the line while speeding up');
    near(done[0].pm, 0.025, 0.001, 'plus-minus: a quarter of 50 ms at the launch and at the line');
    assert.strictEqual(done[0].short, false, 'a 50 ms speed is no late signal');
    near(done[0].reaction, 0.4, 0.06, 'reaction');
    near(done[0].cf, 1, 0.0005, 'standard air at the launch');
    assert(done[0].trace.length > 50, 'a trace every 0.2 s');
    near(column(done[0], 't')[1], 0.2, 0.06, 'trace step');
});

test('T423: a speed that starts late says so, the plus-minus never under 0.01 s, 3 s of no speed ends a run', () => {
    // the car sends 0 until it passes 3 km/h, every 20 ms: the first speed is more than 1 g reaches in 20 ms
    const a = [];
    const la = new RunLog({ length: () => 402, onDone: (r) => a.push(r) });
    let t = 100000;
    for (; t < 102000; t += 20) { la.sample(t, { speed: 0, rpm: 800 }); la.idle(t); }
    const tl = t;
    for (; t < tl + 30000; t += 20) {
        const kmh = 5 * ((t - tl) / 1000) * 3.6;
        la.sample(t, { speed: kmh < 3 ? 0 : kmh, rpm: 3000 }); la.idle(t);
        if (la.state !== 'run' && t - tl > 3000) break;
    }
    assert.strictEqual(a.length, 1, 'one run');
    assert(a[0].v0 >= 3 && a[0].short === true, 'late signal: ' + a[0].v0 + ' ' + a[0].short);
    near(a[0].pm, 0.01, 0.0001, 'a quarter of 20 ms twice is 0.01 s, the floor');
    // the speed stops at 300 m: 3 s later the run ends with 201 m kept, no 402 m
    const b = [];
    const lb = new RunLog({ length: () => 402, onDone: (r) => b.push(r) });
    t = 200000;
    for (; t < 202000; t += 50) { lb.sample(t, { speed: 0, rpm: 800 }); lb.idle(t); }
    const t2 = t;
    for (; t < t2 + 20000; t += 50) {
        const s = (t - t2) / 1000;
        if (2.5 * s * s < 300) lb.sample(t, { speed: 5 * s * 3.6, rpm: 3000 });
        lb.idle(t);
        if (lb.state !== 'run' && s > 1) break;
    }
    assert.strictEqual(b.length, 1, 'the quiet run is saved with what it reached');
    assert(typeof b[0].result.d201 === 'number' && b[0].result.d402 === undefined, 'no 402 m');
    assert(t - t2 < 15000, 'ended by the silence, not the 40 s limit');
});

test('the timing does not depend on how often the car sends speed', () => {
    const a = [], b = [];
    launch(new RunLog({ length: () => 402, onDone: (r) => a.push(r) }), { acc: 6, step: 20 });
    launch(new RunLog({ length: () => 402, onDone: (r) => b.push(r) }), { acc: 6, step: 130 });
    near(a[0].result.d402, b[0].result.d402, 0.02, '402 m at 50 Hz vs 8 Hz');
    near(a[0].result['0-100'], b[0].result['0-100'], 0.02, '0-100 at 50 Hz vs 8 Hz');
});

test('a speed that stalls a second during a run does not move the crossing onto the jump (F334)', () => {
    // 5 m/s², samples every 50 ms; from 3.0 to 4.0 s of the run the car sends rpm but no new speed (the last one carried,
    // as kit/runtime/car.js does), then the speed jumps to the true value. 60 km/h is passed at 3.33 s, inside the stall.
    const run = (withAge) => {
        const done = [], log = new RunLog({ length: () => 402, onDone: (r) => done.push(r) });
        let t = 100000;
        for (; t < 102000; t += 50) { log.sample(t, { speed: 0, rpm: 800, speedAt: t }); log.idle(t); }
        const tl = t;
        let vAt = t, v = 0;
        for (; t < tl + 30000; t += 50) {
            const s = (t - tl) / 1000;
            if (!(s > 3.0 && s < 4.0)) { v = 5 * s * 3.6; vAt = t; }
            log.sample(t, withAge ? { speed: v, rpm: 3000 + s * 200, speedAt: vAt } : { speed: v, rpm: 3000 + s * 200 });
            log.idle(t);
            if (log.state !== 'run' && s > 1) break;
        }
        return done[0];
    };
    const r = run(true);
    near(r.result['60-100'], (40 / 3.6) / 5, 0.02, '60-100 across the stall');
    near(r.result['0-100'], tSpeed(100, 5), 0.02, '0-100');
    near(r.result.d402, tDist(M.MILE_4, 5), 0.02, '402 m');
    const old = run(false);
    assert(Math.abs(old.result['60-100'] - (40 / 3.6) / 5) > 0.3, 'without the speed\'s age the crossing lands on the jump (the bug)');
});

test('0 to 60 mph is timed beside 0 to 100 km/h and listed when the speed shows in mph (T277)', () => {
    assert.deepStrictEqual(M.splitsFor(402, null, { mph: true }).map((s) => s.key), ['0-60mph', '0-100', '60-100', 'd201', 'd402']);
    assert.strictEqual(M.splitsFor(402, null, { mph: true })[0].label, '0 - 60 mph');
    const d = [];
    launch(new RunLog({ length: () => 402, onDone: (r) => d.push(r) }), { acc: 5 });
    near(d[0].result['0-60mph'], tSpeed(60 * 1.609344, 5), 0.02, '0-60 mph');
    near(d[0].result['0-100'], tSpeed(100, 5), 0.02, '0-100 still');
    near(M.flatTime('0-60mph', d[0].result['0-60mph'], 0), d[0].result['0-60mph'], 0.001, 'flat 0-60 mph on a flat road');
});

test('201 m and 1/2 mile run lengths end where they should', () => {
    const d = [];
    launch(new RunLog({ length: () => 201, onDone: (r) => d.push(r) }), { acc: 5 });
    assert.strictEqual(d[0].length, 201);
    assert.strictEqual(d[0].result.d402, undefined);
    const e = [];
    launch(new RunLog({ length: () => 804, onDone: (r) => e.push(r) }), { acc: 4, until: 40 });
    near(e[0].result.d804, tDist(M.MILE_2, 4), 0.02, '804 m');
    near(e[0].result['100-200'], (100 / 3.6) / 4, 0.02, '100-200');
});

test('a 1000 m run and the driver\'s own speed window (I101)', () => {
    assert.deepStrictEqual(M.splitsFor(1000).map((s) => s.key), ['0-100', '60-100', 'd201', 'd402', '100-200', 'd804', 'd1000']);
    assert.strictEqual(M.finalKey(1000), 'd1000');
    // the window: Off (to 0), not a window, out of range or one every run times already: none
    [[80, 0], [150, 150], [200, 150], [-10, 100], [0, 500], [0, 100], [60, 100], ['x', 100]].forEach((w) => assert.strictEqual(M.ownWindow(w[0], w[1]), null, String(w)));
    assert.deepStrictEqual(M.ownWindow(200, 250), [200, 250]);
    assert.deepStrictEqual(M.splitsFor(402, [200, 250]).map((s) => s.key), ['0-100', '60-100', 'd201', 'd402', 'own']);
    assert.strictEqual(M.splitsFor(402, [200, 250])[4].label, '200 - 250 km/h');
    assert(!M.splitsFor(804, [100, 200]).some((s) => s.key === 'own'), '100 - 200 in a 1/2 mile run is timed once');
    assert(M.splitsFor(402, [100, 200]).some((s) => s.key === 'own'), 'but in a 402 m run it is the own window');
    // a 1000 m run at 4 m/s² with 150 to 250 km/h of the driver's: both timed, the window saved with the run
    const d = [];
    launch(new RunLog({ length: () => 1000, window: () => [150, 250], onDone: (r) => d.push(r) }), { acc: 4, until: 40 });
    assert.strictEqual(d[0].length, 1000);
    near(d[0].result.d1000, tDist(1000, 4), 0.02, '1000 m');
    near(d[0].result.own, (100 / 3.6) / 4, 0.02, '150-250');
    assert.deepStrictEqual(d[0].window, [150, 250]);
    near(M.flatTime('own', d[0].result.own, 0, d[0].window), d[0].result.own, 1e-9, 'flat time of the own window');
    // without a window a run saves none, and a window changed while standing is taken for the next run
    let w = null;
    const e = [], log = new RunLog({ length: () => 402, window: () => w, onDone: (r) => e.push(r) });
    launch(log, { acc: 5 });
    assert.strictEqual(e[0].window, null);
    assert.strictEqual(e[0].result.own, undefined);
    w = [40, 80];
    launch(log, { acc: 5, t0: 300000 });
    near(e[1].result.own, (40 / 3.6) / 5, 0.02, '40-80 in the next run');
    // the card: the window's row under the other splits; on a card short of room trap and top speed, reaction and
    // the lights share a row, so nothing is drawn over anything
    const P = require(path.join(APP, 'pages'));
    const U = { speed: (v) => v, speedU: 'km/h', height: (x) => x + ' m' };
    const run = Object.assign({}, d[0], { response: 0.4, reaction: 0.5, spin: 12, grade: 0.02, climb: 20 });
    const all = P.splitRows(run, U);
    assert(all.some((r) => r[0] === '150 - 250 km/h' && /s$/.test(r[1])), 'the own window row');
    assert(all.some((r) => r[0] === 'Top speed') && all.some((r) => r[0] === 'Off the lights'));
    const tight = P.splitRows(run, U, all.length - 2);
    assert.strictEqual(tight.length, all.length - 2);
    assert(tight.some((r) => r[0] === 'Trap, top speed') && tight.some((r) => r[0] === 'Reaction, off the lights'));
    assert.deepStrictEqual(P.splitRows(run, U, all.length), all, 'room enough: as before');
});

test('Settings: the run lengths and the own window in app.json match the app', () => {
    const { APP_ROWS, DEFAULTS } = require(path.join(APP, 'model'));
    const j = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).settings;
    const row = (k) => APP_ROWS.filter((r) => r.key === k)[0], js = (k) => j.filter((r) => r.key === k)[0];
    assert.deepStrictEqual(js('runLength').options.map((o) => o[0]), row('runLength').options.map((o) => o[0]));
    assert(row('runLength').options.every((o) => M.LENGTHS[o[0]]), 'every length is timed');
    ['winFrom', 'winTo'].forEach((k) => assert.strictEqual(js(k).default, DEFAULTS[k], k));
    assert.strictEqual(M.ownWindow(DEFAULTS.winFrom, DEFAULTS.winTo), null, 'off by default');
});

test('a creep or a launch given up before 201 m is not saved', () => {
    const d = [];
    const log = new RunLog({ length: () => 402, onDone: (r) => d.push(r) });
    let t = 0;
    for (; t < 2000; t += 50) { log.sample(t, { speed: 0, rpm: 800 }); log.idle(t); }
    log.sample(t, { speed: 2, rpm: 900 }); t += 100;
    log.sample(t, { speed: 3, rpm: 900 }); t += 100;
    log.sample(t, { speed: 0, rpm: 800 });
    for (; t < 5000; t += 50) log.idle(t);
    // a launch to 80 km/h and a lift at 100 m
    for (let s = 0; s < 6; s += 0.05, t += 50) { log.sample(t, { speed: Math.min(80, s * 20) * (s > 4.5 ? 0.5 : 1), rpm: 3000 }); log.idle(t); }
    assert.strictEqual(d.length, 0);
    assert.strictEqual(log.runs.length, 0);
});

test('reaction: rpm rise or torque, none when nothing was seen', () => {
    const r = new M.Reaction();
    for (let t = 0; t < 1000; t += 50) r.feed(t, 790 + (t % 100 ? 10 : 0), 20, true);
    r.feed(1000, 2500, 20, true);
    near(r.launch(1350), 0.35, 1e-9, 'rpm');
    for (let t = 0; t < 500; t += 50) r.feed(t, 800, 20, true);
    r.feed(500, 820, 300, true);
    near(r.launch(800), 0.3, 1e-9, 'torque');
    for (let t = 0; t < 500; t += 50) r.feed(t, 800, 20, true);
    assert.strictEqual(r.launch(600), null, 'no throttle seen');
    for (let t = 0; t < 500; t += 50) r.feed(t, 800, 20, true);
    r.feed(500, 3000, 20, true);
    assert.strictEqual(r.launch(9000), null, 'over 3 s is not a reaction');
});

test('SAE J1349 factor, density altitude and corrected times', () => {
    near(M.sae(25, 99), 1, 1e-9, 'standard air');
    near(M.sae(20.5, 97.9), 1.176 * (99 / 97.9) * Math.sqrt(293.5 / 298) - 0.176, 1e-12, 'formula');
    assert(M.sae(35, 95) > 1 && M.sae(5, 102) < 1, 'warm thin air > 1, cold dense < 1');
    assert.strictEqual(M.sae(null, 99), null);
    assert.strictEqual(M.sae(25, 30), null, 'implausible pressure');
    near(M.densityAltitude(15, 101.325), 0, 2, 'ISA sea level');
    near(M.densityAltitude(8.5, 89.876), 1000, 15, 'ISA 1000 m (8.5 °C there)');
    near(M.correctTime(12.84, 1.03, true), 12.84 / Math.cbrt(1.03), 1e-12, 'distance');
    near(M.correctTime(5.42, 1.03, false), 5.42 / 1.03, 1e-12, 'speed window');
    near(M.correctTrap(172.4, 1.03), 172.4 * Math.cbrt(1.03), 1e-12, 'trap');
    assert.strictEqual(M.correctTime(12.8, null, true), null);
    assert.strictEqual(M.airWords(1.012), 'thinner than standard');
    assert.strictEqual(M.airWords(0.97), 'denser than standard');
    assert.strictEqual(M.airWords(1.001), 'standard air');
});

test('boost is manifold minus outside, vacuum below zero', () => {
    near(M.boost(2.43, 1.01), 1.42, 1e-9, 'full throttle');
    near(M.boost(0.45, 1.01), -0.56, 1e-9, 'idle');
    assert.strictEqual(M.boost(2.4, null), null);
    assert.strictEqual(M.boost(9, 1.0), null, 'implausible manifold');
    assert.strictEqual(M.boost(2.0, 0.2), null, 'implausible ambient');
    const trace = [[0, 0, -0.5], [0.2, 2, 0.4], [1.0, 20, 1.2], [2.1, 40, 1.44], [3, 60, 1.46]];
    near(M.timeToTarget(trace, 1.45, 2), 2.1, 1e-9, 'time to target');
    assert.strictEqual(M.timeToTarget(trace, 1.6, 2), null);
});

test('one reply with several identifiers', () => {
    const uds = [0x62, 0x58, 0x0F, 0x5C, 0x59, 0xD4, 0x30, 0x00, 0x4A, 0x2D, 0x79, 0x80, 0x42, 0x01, 0x61, 0xA8, 0x58, 0x96, 0x80];
    const v = M.parseMulti(uds, DIDS);
    near(v['580F'], 0x5C * 0.75 - 48, 1e-9, 'intake');
    near(v['59D4'], 0x3000 * 0.0234375 - 273.15, 1e-9, 'charge air');
    near(v['4A2D'], 0x7980 * 0.078125 / 1000, 1e-9, 'manifold bar');
    near(v['4201'], 0x61A8 * 0.0390625 / 10, 1e-9, 'outside kPa');
    assert(!('5896' in v), 'a cut off value is left out');
    assert.deepStrictEqual(M.parseMulti([0x7F, 0x22, 0x31], DIDS), {}, 'a refusal');
    near(M.parseMulti([0x62, 0x58, 0x91, 0xFF, 0x38], DIDS)['5891'], -100, 1e-9, 'signed torque');
    // F308: the boost target at its ceiling (FFFF, 2.56 bar abs) is no value; one below it is
    assert(!('4AB0' in M.parseMulti([0x62, 0x4A, 0xB0, 0xFF, 0xFF], DIDS)), 'boost target FFFF is no value');
    near(M.parseMulti([0x62, 0x4A, 0xB0, 0xFF, 0xFE], DIDS)['4AB0'], 0xFFFE * 0.0390625 / 1000, 1e-9, 'boost target FFFE');
    // F223, T258: every no value code is no value, either by its code or by the range; none passes as a number
    const { RANGE } = require(path.join(APP, 'dme'));
    const codes = (n, signed) => (n === 1 ? (signed ? [0x7F, 0x80] : [0xFF]) : (signed ? [0x7FFF, 0x8000] : [0xFFFF]));
    const { COOL } = require(path.join(APP, 'dme')), all = Object.assign({}, DIDS, COOL);
    Object.keys(all).forEach((k) => {
        const d = all[k];
        codes(d.bytes, d.signed).forEach((raw) => {
            const bytes = d.bytes === 1 ? [raw] : [raw >> 8, raw & 0xFF], v = M.parseMulti([0x62, parseInt(k.slice(0, 2), 16), parseInt(k.slice(2), 16)].concat(bytes), all)[k];
            const fits = typeof v === 'number' && v >= RANGE[d.name][0] && v <= RANGE[d.name][1];
            assert(!fits, k + ' ' + d.name + ' raw ' + raw.toString(16) + ' read as ' + v);
        });
    });
});

/** A fake ReadOnlyDiag: answers with fixed replies, checks every request with the kit's own read only check. */
function fakeLink(multi) {
    const L = { sent: [], cancelled: 0 };
    const reply = (dids) => {
        const out = [0x62];
        dids.forEach((did) => {
            const k = ('000' + did.toString(16).toUpperCase()).slice(-4), d = DIDS[k] || COOL[k];
            const raw = Object.assign({ '580F': 0x5C, '59D4': 0x3000, '4A2D': 0x7980, '4201': 0x61A8, '4AB0': 0x9500, '5891': 0x0300, '5814': 0x1F40, '5896': 0x2710, '5927': 0x80, '4AAB': 0x5000,
                '4310': 10500, '4A74': 770, '587F': 0x0D00, '594F': 90 }, L.raw || {})[k];
            if (raw === null || raw === undefined) return;   // this car does not have it: left out of the reply
            out.push(did >> 8, did & 0xFF);
            for (let i = d.bytes - 1; i >= 0; i--) out.push((raw >> (8 * i)) & 0xFF);
        });
        return out;
    };
    L.readMany = (target, dids) => {
        const data = [];
        dids.forEach((d) => data.push(d >> 8, d & 0xFF));
        check(target, 0x22, data, false);
        L.sent.push([target, 0x22].concat(data));
        return Promise.resolve(multi ? reply(dids) : [0x7F, 0x22, 0x13]);
    };
    L.read = (target, did) => {
        check(target, 0x22, [did >> 8, did & 0xFF], false);
        L.sent.push([target, 0x22, did >> 8, did & 0xFF]);
        const r = reply([did]);
        return Promise.resolve(r.length > 1 ? r : [0x7F, 0x22, 0x31]);
    };
    L.physical = (target, sid, data) => { check(target, sid, data, false); L.sent.push([target, sid].concat(data)); return Promise.resolve(null); };
    L.cancel = () => { L.cancelled++; };
    return L;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits until fn() holds, at most 5 s (a busy computer needs longer than any fixed wait); returns whether it did. */
const until = async (fn) => { const t0 = process.hrtime(); while (!fn()) { if (process.hrtime(t0)[0] >= 5) return false; await wait(2); } return true; };

test('engine unit: reads only, values scaled, nothing after stop()', async () => {
    const link = fakeLink(true), got = [];
    const dme = new DmeReader(link, { gapMs: 5, onValues: (v) => got.push(v) });
    dme.start();
    // room for every request in turn (the OBD reads come between them), also on a busy machine
    await until(() => link.sent.length > 8 && link.sent.some((q) => q.length === 2 + 2 * 3) && link.sent.some((q) => q.length === 2 + 2 * 8));
    dme.stop();
    const n = link.sent.length;
    await wait(60);
    assert(n > 2, 'it polled while shown (' + n + ')');
    assert.strictEqual(link.sent.length, n, 'nothing sent after stop()');
    assert(link.cancelled >= 1, 'the queue was dropped');
    assert(link.sent.every((q) => q[1] === 0x22 || q[1] === 0x01), 'only 22 and OBD reads');
    const v = Object.assign.apply(null, [{}].concat(got));    // the two requests in turn: everything seen
    assert(link.sent.some((q) => q.length === 2 + 2 * 8) && link.sent.some((q) => q.length === 2 + 2 * 3), 'both requests went out, 8 identifiers at most');
    near(v.intake, 21, 1e-9, 'intake °C');
    near(v.manifold, 2.43, 0.01, 'manifold bar abs');
    near(v.kPa, 97.66, 0.01, 'outside kPa');
    near(v.torque, 384, 1e-9, 'torque Nm');
    near(v.pedal, 0x1F40 * 0.01220703, 1e-6, 'pedal %');
    near(v.wastegate, 0x80 * 0.390625, 1e-9, 'wastegate % open');
    near(v.wgDuty, 0x5000 * 0.001525878906, 1e-6, 'wastegate actuator duty %');
});

test('engine unit: a loop that throws goes to the guard, is off and starts again (F286, T654)', async () => {
    const link = fakeLink(true), errs = [];
    let boom = true, n = 0;
    const dme = new DmeReader(link, { gapMs: 1, onError: (e) => errs.push(e.message), onValues: () => { n++; if (boom) throw new Error('drawn wrong'); } });
    dme.start();
    assert(await until(() => errs.length === 1 && !dme.on), 'the error reached onError and the loop is off');
    assert.deepStrictEqual(errs, ['drawn wrong']);
    boom = false;
    dme.start();
    const seen = n;
    assert(await until(() => n > seen + 1), 'it reads again after a new start');
    dme.stop();
});
test('main: every timer body and the car callbacks of Datalog are guarded (F286, T654)', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/const appGuard = new G\.Guard\(log, \{ tag: 'datalog' \}\)/.test(src), 'the guard');
    const bare = [];
    src.split('\n').forEach((l, i) => {
        const m = /\b(setInterval|setTimeout)\(\s*([^,]*)/.exec(l);
        if (m && !/^safe\(/.test(m[2])) bare.push((i + 1) + ': ' + l.trim());
    });
    assert.deepStrictEqual(bare, []);
    ['bus.onChange(safe(', 'ui.onVisible(safe(', 'ctx.onTab(safe(', 'ctx.widget.onTap(safe(', "const dmeOn = safe('engine unit start'", "onValues: safe('engine values'", "onValues: safe('bank 2 values'"]
        .forEach((w) => assert(src.indexOf(w) >= 0, w));
    assert(!/warned\[/.test(src), 'the old once-per-message helper is gone');
});
test('every timer and event handler in every file of Datalog is guarded (T686, F205)', () => {
    // a body is safe(...) (the app guard), or only ends a wait (a promise's resolve), or catches its own
    const OK = /^(safe\(|(res|ok|resolve)\s*[,)]|\(\) => \{ try \{)/;
    const bare = [];
    fs.readdirSync(APP).filter((f) => /\.js$/.test(f)).forEach((f) => {
        fs.readFileSync(path.join(APP, f), 'utf8').split(/\r?\n/).forEach((l, i) => {
            if (/^\s*(\*|\/\/)/.test(l)) return;
            const re = /\b(setTimeout|setInterval|setImmediate)\(|\b(ctx|ui|bus|car|ctx\.widget)\.(on[A-Z]\w*|on|once)\(('[\w-]*',\s*)?/g;
            let m;
            while ((m = re.exec(l))) {
                const rest = l.slice(m.index + m[0].length);
                if (!OK.test(rest)) bare.push(f + ':' + (i + 1) + ' ' + l.trim().slice(0, 80));
            }
        });
    });
    assert.deepStrictEqual(bare, []);
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    ["car.onSample(safe('sample'", "ctx.onTouch(safe('touch'"].forEach((w) => assert(src.indexOf(w) >= 0, w));
});
test('no re-read of a watch goes while Datalog is hidden (T700, I364)', () => {
    // each of these feeds only a page or the widget: tyres, the shift arrow, xDrive's mode
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const polls = src.split(/\r?\n/).filter((l) => /pollMs:/.test(l) && !/^\s*\/\//.test(l));
    assert.strictEqual(polls.length, 3, 'the three re-read watches');
    polls.forEach((l) => assert(/pollMs: [\w.]+, hiddenPoll: false \}/.test(l), l.trim().slice(0, 90)));
    // and the kit pauses them: a hidden app's watch with hiddenPoll false reads nothing until shown
    const S = require(path.join(ROOT, 'kit', 'runtime', 'signals'));
    assert.strictEqual(typeof S.shown, 'function', 'the kit knows shown and hidden');
});
test('a handler that throws is logged and the app goes on (T686)', () => {
    const G = require(path.join(ROOT, 'lib', 'guard'));
    const said = [];
    const log = { warn: (s) => said.push(String(s)), error: (s, e) => said.push(String(s) + ' ' + (e && e.message)), info: () => {}, debug: () => {} };
    const g = new G.Guard(log, { tag: 'datalog' });
    let after = 0;
    const touch = g.wrap('touch', (phase) => { if (phase === 1) throw new Error('bad tile'); after++; return true; });
    assert.doesNotThrow(() => touch(1, 0, 0));
    assert.strictEqual(touch(1, 0, 0), undefined, 'a throw gives no answer: the touch is not taken');
    assert.strictEqual(touch(3, 0, 0), true, 'the next call runs as before');
    assert.strictEqual(after, 1);
    assert(said.some((s) => /touch/.test(s) && /bad tile/.test(s)), 'logged with its name: ' + said.join(' | '));
    assert(!g.tripped(), 'a handler error never stops the app');
});

test('engine unit: a car without the wastegate is not asked for it again and again', async () => {
    const link = fakeLink(true), got = [];
    link.raw = { '5927': null, '4AAB': null };
    const dme = new DmeReader(link, { gapMs: 1, onValues: (v) => got.push(v) });
    const realNow = Date.now;
    let fake = realNow();
    Date.now = () => fake;                           // every loop is 4 s later: a single read is due each time
    const tick = setInterval(() => { fake += 4000; }, 1);
    dme.start();
    await until(() => link.sent.length > 40);
    dme.stop();
    clearInterval(tick); Date.now = realNow;
    const asked = link.sent.filter((q) => q.length === 4 && q[2] === 0x59 && q[3] === 0x27).length;
    assert(asked === 3, 'asked on its own 3 times, then not any more (' + asked + ')');
    const many = link.sent.filter((q) => q.length > 4), lastWg = many.map((q) => q.length === 2 + 2 * 3).lastIndexOf(true);
    assert(lastWg >= 0 && lastWg < many.length - 3, 'the wastegate request stopped (' + lastWg + ' of ' + many.length + ')');
    assert(got.every((v) => !('wastegate' in v)), 'no wastegate value made up');
    assert(got.some((v) => typeof v.manifold === 'number'), 'the rest still arrives');
});

test('wastegate: when it opens and closes, in words', () => {
    // idle open, shut while the boost climbs, opens at 1.4 bar, holds part open, open again after lifting
    const run = [[-0.5, 100], [-0.5, 99], [0.3, 0], [0.8, 0], [1.2, 2], [1.4, 30], [1.45, 45], [1.45, 40], [0.2, 95], [-0.5, 100]];
    const s = M.wastegateStory(run, 1.45);
    near(s.idle, 299 / 3, 1e-9, 'idle');
    near(s.build, 0, 1e-9, 'while it builds');
    near(s.opensAt, 1.4, 1e-9, 'opens at');
    near(s.peak, 1.45, 1e-9, 'peak');
    assert(s.over === null && s.under === null, 'on target');
    const fmt = (b) => b.toFixed(2) + ' bar';
    assert.deepStrictEqual(M.wastegateWords(s, fmt), { text: 'Closed while boost builds, opens at 1.40 bar to hold the target, fully open at idle', level: 'ok' });
    // stuck shut: never opens and the boost shoots past the target
    const shut = M.wastegateStory([[-0.5, 0], [0.5, 0], [1.2, 0], [1.8, 0], [1.75, 0]], 1.45);
    assert.strictEqual(shut.opensAt, null, 'never opened');
    near(shut.over, 0.35, 1e-9, 'past the target');
    const w = M.wastegateWords(shut, fmt);
    assert.strictEqual(w.level, 'warm');
    assert.strictEqual(w.text, 'Boost went 0.35 bar past the target, closed while boost builds, closed at idle');
    // stuck open: the boost stays short
    const open = M.wastegateStory([[-0.5, 100], [0.3, 70], [0.7, 70], [0.9, 72]], 1.45);
    near(open.under, 0.55, 1e-9, 'short of the target');
    assert.strictEqual(M.wastegateWords(open, fmt).text, 'Boost stayed 0.55 bar short of the target, still 70 % open while boost builds, fully open at idle');
    // only idle seen: asks for a full throttle; nothing at all: still a sentence
    assert.strictEqual(M.wastegateWords(M.wastegateStory([[-0.5, 100], [-0.4, 100]], 1.45), fmt).text, 'Fully open at idle, full throttle once to see when it opens');
    const none = M.wastegateWords(M.wastegateStory([], 1.45), fmt);
    assert.strictEqual(none.level, 'dim');
    assert.strictEqual(M.wastegateStory([[null, 3], [0.5, null]]).peak, null, 'samples with a gap are skipped');
    assert.deepStrictEqual([0, 50, 100, null].map(M.wastegateState), ['closed', 'partly open', 'open', '--']);
});

test('wastegate: in the run trace, on the Boost page only when the car reports it', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    let air = { boost: 1, manifold: 2, ambient: 1, wastegate: 37.25 };
    const log = new RunLog({ file: null, air: () => air });
    launch(log, { acc: 6 });
    assert(column(log.last, 'wastegate').every((x) => x === 37.3), 'the position is in the trace, to 0.1 %');
    air = { boost: 1 };
    const log2 = new RunLog({ file: null, air: () => air });
    launch(log2, { acc: 6 });
    assert(column(log2.last, 'wastegate').every((x) => x === null), 'null when the car does not report it');
    const vals = { demo: 'off' }, settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    const draw = (m) => { const r = new Recorder(1600, 520); m.ui.page = 'Boost'; P.draw(r, m, 1); return r.targets.map((q) => q.key).join(' '); };
    const m = new Model({ settings, demo: () => false });
    m.live.manifold = 1.2; m.live.ambient = 0.99;
    m.tick(1000);
    const without = draw(m);
    m.live.wastegate = 0;
    m.tick(2000);
    assert(m.has('wastegate'), 'seen');
    const withWg = draw(m);
    assert(withWg.split(' ').length > without.split(' ').length, 'one more card with its (i): ' + without + ' / ' + withWg);
});

test('clip channels (T244): four always, the ticked ones in order, at most 16, a clip being saved keeps its set', () => {
    const MD = require(path.join(APP, 'model'));
    const vals = { demo: 'off', clipRec: 'on' }, settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    const m = new MD.Model({ settings, demo: () => false });
    assert.deepStrictEqual(m.clipChannels(), ['speed', 'rpm', 'pedal', 'gear', 'gLong', 'gLat', 'boost', 'torque', 'oil', 'coolant'], 'the set every clip had before');
    assert.deepStrictEqual(m.clipRec.ring.names, m.clipChannels());
    const rows = MD.APP_ROWS.filter((r) => r.group === 'Clip channels');
    assert.strictEqual(rows.length, MD.CLIP_PICK.length);
    assert(rows.every((r) => r.type === 'bool' && /^clip_/.test(r.key) && r.hint.split('').every((ch) => ch.charCodeAt(0) !== 0x2013 && ch.charCodeAt(0) !== 0x2014)), 'bool rows, no long dashes');
    MD.CLIP_PICK.forEach((c) => { vals['clip_' + c[0]] = true; });
    assert.strictEqual(m.clipChannels().length, MD.CLIP_MAX, 'at most ' + MD.CLIP_MAX);
    assert.deepStrictEqual(m.clipChannels().slice(0, 4), MD.CLIP_ALWAYS);
    MD.CLIP_PICK.forEach((c) => { vals['clip_' + c[0]] = false; });
    vals.clip_egt = true;
    assert.deepStrictEqual(m.clipChannels(), ['speed', 'rpm', 'pedal', 'gear', 'egt']);
    // a clip still recording its last seconds keeps its columns; the new set comes once it is saved
    const rec = m.clipRec;
    rec.pending = { at: 0, reason: 'test', due: Infinity };
    m._clipSet(5000);
    assert.strictEqual(m.clipRec, rec, 'kept while saving');
    rec.pending = null;
    m._clipSet(7000);
    assert.notStrictEqual(m.clipRec, rec, 'a new recorder');
    assert.deepStrictEqual(m.clipRec.ring.names, ['speed', 'rpm', 'pedal', 'gear', 'egt']);
    const same = m.clipRec;
    m._clipSet(9000);
    assert.strictEqual(m.clipRec, same, 'no change, no new recorder');
});
test('steering and sideways g that stopped coming are no value once quiet through a turn, a wheel held still is kept (F302)', () => {
    const { Model } = require(path.join(APP, 'model'));
    const vals = { demo: 'off' }, settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    const m = new Model({ settings, demo: () => false }), L = m.live;
    const old = Date.now() - 3000;
    Object.assign(L, { speed: 60, steer: 40, steerT: old, gLat: 0.2, gLatT: old, yaw: 12, yawT: Date.now() });
    m.tick(1000); L.yawT = Date.now(); m.tick(1100);
    assert.strictEqual(m.v.steer, 40, 'a steady corner with the wheel held: quiet is not old');
    assert.strictEqual(m.v.gLat, 0.2);
    L.yaw = 1; L.yawT = Date.now(); m.tick(1200);
    assert.strictEqual(m.v.steer, undefined, 'quiet from the corner out onto the straight: gone');
    assert.strictEqual(m.v.gLat, undefined);
    L.yaw = 12; L.yawT = Date.now(); m.tick(1300);
    assert.strictEqual(m.v.steer, undefined, 'stays gone until it comes again');
    L.steer = 5; L.steerT = Date.now(); m.tick(1400);
    assert.strictEqual(m.v.steer, 5, 'back with the next value'); assert.strictEqual(m.v.gLat, undefined);
    const n = new Model({ settings, demo: () => false });
    Object.assign(n.live, { speed: 60, steer: 40, gLat: 0.2, yaw: 1, yawT: Date.now() });
    n.tick(1000); n.live.yaw = 15; n.live.yawT = Date.now(); n.tick(1100);
    assert.strictEqual(n.v.steer, 40, 'no arrival time known: as before');
});

test('cockpit sets: Set 1 keeps the layout of the car\'s own; add, order, rename, tiles that fit, kept in a file', () => {
    const CKS = require(path.join(APP, 'cockpit'));
    assert.strictEqual(CKS.TILES.length, 26);
    assert.strictEqual(new Set(CKS.TILES.map((t) => t.art || t.icon)).size, 26, 'every tile its own picture');
    assert.deepStrictEqual(CKS.layout(CKS.READY[0].tiles).map((p) => p.key + p.c + p.r).join(' '), 'tyres00 alt10 pedal20 steer30 g11 boost31');
    const file = path.join(os.tmpdir(), 'ck' + Date.now() + '.json');
    const S = new CKS.Sets(file);
    const k = S.add();
    assert.strictEqual(S.sel, k); assert.deepStrictEqual(S.cur().tiles, []);
    S.insert(k, 'speed'); S.insert(k, 'g'); S.insert(k, 'rpm', 0);
    assert.deepStrictEqual(S.cur().tiles, ['rpm', 'speed', 'g']);
    S.insert(k, 'speed', 0);
    assert.deepStrictEqual(S.cur().tiles, ['speed', 'rpm', 'g'], 'a tile already in moves');
    S.rename(k, '  My very long set name  ');
    assert.strictEqual(S.cur().name, 'My very long s');
    S.move(k, -1);
    assert.strictEqual(S.list[k - 1].name, 'My very long s'); assert.strictEqual(S.sel, k - 1, 'the shown set stays shown');
    ['tyres', 'alt', 'pedal', 'steer', 'boost', 'coolant', 'oil'].forEach((t) => S.insert(S.sel, t));
    assert(CKS.layout(S.cur().tiles).length === S.cur().tiles.length, 'what no longer fits drops off');
    const again = new CKS.Sets(file);
    assert.strictEqual(again.list.length, 4); assert.strictEqual(again.cur().name, 'My very long s');
    again.remove(0); again.restore();
    assert.deepStrictEqual(again.list.slice(0, 3).map((s) => s.id), ['set1', 'set2', 'set3']);
    fs.unlinkSync(file);
});

test('engine unit: one identifier a request when several are refused', async () => {
    const link = fakeLink(false), got = [];
    const dme = new DmeReader(link, { gapMs: 1, onValues: (v) => got.push(v) });
    dme.start();
    await until(() => link.sent.filter((q) => q.length === 4).length > 12);
    dme.stop();
    assert.strictEqual(dme.multi, false, 'switched to single reads');
    const singles = link.sent.filter((q) => q.length === 4);
    assert(singles.length > 4, 'single reads went out');
    assert(got.some((v) => typeof v.manifold === 'number'), 'the manifold pressure still arrives');
});

/** fakeLink, but saying nothing (null, as the kit gives on a timeout) while L.silent is set. */
function sleepyLink(multi) {
    const L = fakeLink(multi);
    ['readMany', 'read', 'physical'].forEach((f) => {
        const real = L[f];
        L[f] = function () { const r = real.apply(L, arguments); return L.silent ? Promise.resolve(null) : r; };
    });
    return L;
}

test('engine unit asleep when Datalog opens: nothing given up, the reads go on, values come once it wakes (T51)', async () => {
    const link = sleepyLink(true), got = [];
    link.silent = true;
    const dme = new DmeReader(link, { gapMs: 1, onValues: (v) => got.push(v) });
    dme.start();
    await wait(60);
    assert(got.every((v) => !Object.keys(v).length), 'no value made up while it sleeps');
    assert.deepStrictEqual(dme.tries, {}, 'nothing counted as missing from this car');
    link.silent = false;
    await until(() => got.some((v) => typeof v.manifold === 'number') && got.some((v) => typeof v.wastegate === 'number'));
    dme.stop();
    assert(got.some((v) => typeof v.manifold === 'number'), 'the manifold pressure arrives once it answers');
    assert(got.some((v) => typeof v.wastegate === 'number'), 'and the wastegate, never given up');
});

test('engine unit goes quiet: asked again with one probe at a time, not with every read (T51)', async () => {
    const link = sleepyLink(true), Live = require(path.join(ROOT, 'lib', 'live'));
    const dme = new DmeReader(link, { gapMs: 1, units: new Live.Units({ quietMs: 20, reaskMs: 400 }) });
    dme.start();
    await wait(40);
    link.silent = true;
    await wait(60);                                   // quiet after 20 ms
    const n = link.sent.length;
    await wait(300);
    const probes = link.sent.length - n;
    link.silent = false;
    const again = await until(() => dme.units.answering(0x12, Date.now()));
    dme.stop();
    assert(probes <= 2, 'at most a probe while quiet (' + probes + ')');
    assert(again, 'answering again after the next probe');
});

test('a V8\'s second engine unit: bank 2 boost and wastegate, read only, one identifier a request when refused (T51)', async () => {
    const { Bank2Reader } = require(path.join(APP, 'dme'));
    for (const multi of [true, false]) {
        const link = fakeLink(multi), got = [];
        const b2 = new Bank2Reader(link, { gapMs: 1, onValues: (v) => got.push(v) });
        b2.start();
        const has = (k) => got.some((q) => typeof q[k] === 'number');
        await until(() => has('charge2') && has('wastegate2'));
        b2.stop();
        const n = link.sent.length;
        await wait(30);
        assert.strictEqual(link.sent.length, n, 'nothing sent after stop()');
        assert(link.sent.every((q) => q[0] === 0x13 && q[1] === 0x22), 'only 22 reads, to 0x13');
        const v = Object.assign.apply(null, [{}].concat(got));
        near(v.charge2, 2.43, 0.01, 'bank 2 manifold bar abs');
        near(v.wastegate2, 0x80 * 0.390625, 1e-9, 'bank 2 wastegate % open');
        assert.strictEqual(b2.multi, multi, multi ? 'several in one request' : 'switched to single reads');
    }
});

test('the kit refuses a write before it reaches the car', () => {
    assert.throws(() => check(0x12, 0x2E, [0x58, 0x0F, 0x00], false), /not allowed/);
    assert.throws(() => check(0x12, 0x14, [0xFF, 0xFF, 0xFF], false), /not allowed/);
});

test('dyno: a hybrid\'s engine stopping ends a pull, its restart is no pull; a petrol car as before (T47)', () => {
    const pull = (pl, t0, from) => { let t = t0; for (let r = from; r <= 6200; r += 40, t += 50) pl.feed(t, { rpm: r, torque: 350, gear: 3, pedal: 100 }); pl.feed(t += 50, { rpm: 6100, torque: 20, gear: 3, pedal: 0 }); return t; };
    // the engine starting at 2000 rpm right after it stood still: not a pull on a hybrid
    const hy = new PullLog({ hybrid: () => true });
    hy.feed(0, { rpm: 0, torque: 0, gear: 3, pedal: 100 });
    let t = pull(hy, 100, 2000);
    assert.strictEqual(hy.pulls.length, 1, 'samples after the 2 s hold still make a pull');
    assert.ok(hy.last.from >= 2000 + 40 * Math.floor(1900 / 50) - 40, 'it starts only after the hold: ' + hy.last.from);
    // the engine stops in the middle: the pull ends there
    const hy2 = new PullLog({ hybrid: () => true });
    for (let r = 2000; r <= 3000; r += 40) hy2.feed(t += 50, { rpm: r, torque: 350, gear: 3, pedal: 100 });
    hy2.feed(t += 50, { rpm: 0, torque: 0, gear: 3, pedal: 100 });
    assert.strictEqual(hy2.pulls.length, 0, 'a short piece before the stop is no pull');
    // a petrol car: the same samples are one whole pull, as before
    const pe = new PullLog({});
    pe.feed(0, { rpm: 0, torque: 0, gear: 3, pedal: 100 });
    pull(pe, 100, 2000);
    assert.strictEqual(pe.pulls.length, 1);
    assert.strictEqual(pe.last.from, 2000, 'a petrol car\'s pull starts where it did');
});
test('dyno: a pull in one gear, binned, corrected, peaks and power', () => {
    near(power(488, 3000), 205.6, 0.1, 'hp from Nm and rpm');
    const pl = new PullLog({ air: () => ({ intake: 25, kPa: 99 }) });
    const tq = (r) => 488 - 0.00012 * Math.pow(r - 3000, 2) / 10;
    let t = 0;
    // 1st gear is never a pull (launch, traction)
    for (let r = 2000; r < 6000; r += 40, t += 50) pl.feed(t, { rpm: r, torque: tq(r), gear: 1, pedal: 100 });
    pl.feed(t += 50, { rpm: 6000, torque: 30, gear: 1, pedal: 0 });
    assert.strictEqual(pl.pulls.length, 0, 'no pull in 1st');
    for (let r = 2000; r <= 6500; r += 40, t += 50) pl.feed(t, { rpm: r, torque: tq(r), gear: 3, pedal: 100 });
    pl.feed(t += 50, { rpm: 6400, torque: 20, gear: 3, pedal: 0 });
    assert.strictEqual(pl.pulls.length, 1, 'one pull');
    const sh = sheet(pl.last);
    assert.strictEqual(sh.rpm[1] - sh.rpm[0], 250, '250 rpm bins');
    near(sh.peakTorque.rpm, 3000, 250, 'torque peak rpm');
    near(sh.peakTorque.v, 488, 3, 'torque peak Nm');
    const best = sh.power.reduce((a, v) => Math.max(a, v), 0);
    near(sh.peakPower.v, best, 1e-9, 'peak power is the highest point');
    // corrected to standard air like the run times
    const pl2 = new PullLog({ air: () => ({ intake: 35, kPa: 95 }) });
    for (let r = 2000; r <= 6500; r += 40, t += 50) pl2.feed(t, { rpm: r, torque: tq(r), gear: 3, pedal: 100 });
    pl2.feed(t += 50, { rpm: 6400, torque: 20, gear: 3, pedal: 0 });
    const s2 = sheet(pl2.last);
    near(s2.peakTorque.v / sh.peakTorque.v, M.sae(35, 95), 1e-3, 'corrected by the factor');
    // a short pull is not kept; a gear change ends one
    const pl3 = new PullLog({});
    for (let r = 3000; r <= 4000; r += 40, t += 50) pl3.feed(t, { rpm: r, torque: 400, gear: 2, pedal: 100 });
    pl3.feed(t += 50, { rpm: 3000, torque: 400, gear: 3, pedal: 100 });
    assert.strictEqual(pl3.pulls.length, 0, 'under 1500 rpm');
});

test('tyres: the one that stands out', () => {
    assert.strictEqual(M.tyreNote({ FL: 2.42, FR: 2.44, RL: 2.31, RR: 2.4 }).text, 'Rear left is 0.11 bar below the others.');
    assert.strictEqual(M.tyreNote({ FL: 2.4, FR: 2.42, RL: 2.38, RR: 2.41 }).odd, null);
    assert.strictEqual(M.tyreNote({ FL: 2.4 }).text, 'Waiting for the tyre sensors.');
});

test('zones', () => {
    assert.strictEqual(M.zone('oil', 60), 'warm');
    assert.strictEqual(M.zone('oil', 104), 'ok');
    assert.strictEqual(M.zone('oil', 140), 'bad');
    assert.strictEqual(M.zone('charge', 38), 'ok');
    assert.strictEqual(M.zone('charge', 52), 'warm');
    assert.strictEqual(M.zoneWords('oil', 60), 'warming up');
    assert.strictEqual(M.zone('egt', null), 'dim');
});

test('sessions, best run, heat soak, saved and loaded again', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dl-')), 'runs.json');
    const log = new RunLog({ file, length: () => 402 });
    const run = (at, s, cf, intake, charge) => ({ at, length: 402, result: { d402: s, d201: s * 0.66 }, trap: {}, cf, intake, charge });
    const H = 3600 * 1000;
    [run(0, 13.4, 1.0, 20, 30), run(10 * 60000, 13.2, 1.03, 20, 40), run(30 * H, 13.0, 0.95, 10, 20)].forEach((r) => log.add(r));
    const ses = M.sessions(log.runs);
    assert.strictEqual(ses.length, 2, 'two sessions');
    assert.strictEqual(ses[0].runs.length, 1, 'newest first');
    assert.strictEqual(M.bestRun(ses[1].runs, 402, true).at, 10 * 60000, 'best corrected');
    assert.strictEqual(M.bestRun(log.runs, 402, false).at, 30 * H, 'best raw');
    assert(M.heatSoaked(log.runs[1]) && !M.heatSoaked(log.runs[0]));
    const again = new RunLog({ file, length: () => 402 });
    assert.strictEqual(again.runs.length, 3, 'loaded from the file');
});

test('the clock is set during a run: the run goes, the next one is timed right', () => {
    const { Model } = require(path.join(APP, 'model'));
    for (const step of [3600000, -3600000, 400]) {
        let steady = 0, off = 1700000000000;
        const wall = () => steady + off, vals = { demo: 'off', runLength: 201 };
        const m = new Model({ settings: { get: (k) => vals[k], set() {} }, demo: () => false, clockSet: M.clockWatch(wall, () => steady) });
        const run = (at) => {
            for (let s = -3; s < 20; s += 0.05) {
                steady += 50;
                if (at && Math.abs(s - at) < 0.02) off += step;
                m.live.speed = Math.max(0, s * 5 * 3.6);
                m.carSample(wall(), { speed: m.live.speed, rpm: 3000 });
                m.tick(wall());
            }
        };
        run(4);
        assert.strictEqual(m.real.runs.length, 0, 'a run over a step of ' + step + ' ms was kept');
        run(0);
        assert.strictEqual(m.real.runs.length, 1, 'no run after a step of ' + step + ' ms');
        near(m.real.runs[0].result['0-100'], tSpeed(100, 5), 0.06, '0-100');
        assert(Math.abs(m.t1 - wall()) < 1100, 'the histories stand still');
    }
});

test('only what the car reports: tabs, and remembered per car', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-car-')), vals = { demo: 'off' };
    const settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    const m = new Model({ settings, dataDir: dir, demo: () => false });
    m.live.speed = 0; m.live.rpm = 800;
    m.tick(1000);
    assert.deepStrictEqual(P.tabsFor(m), ['Now', 'Runs', 'Log'], 'a car with only speed and rpm');
    m.live.oil = 90; m.live.manifold = 1.2; m.live.ambient = 0.99; m.live.torque = 300;
    m.tick(1100);
    assert.deepStrictEqual(P.tabsFor(m), ['Now', 'Warm-up', 'Cockpit', 'Runs', 'Dyno', 'Bottleneck', 'Boost', 'Temps', 'Log']);
    assert(!m.has('egt') && !m.has('tyres'), 'never reported, never shown');
    const again = new Model({ settings, dataDir: dir, demo: () => false });
    assert(again.has('torque') && again.has('boost'), 'remembered for this car');
    const demo = new Model({ settings, demo: () => true });
    assert.strictEqual(P.tabsFor(demo).length, P.TABS.length, 'the demo shows everything');
});

test('the highest boost target and boost are kept between drives, the demo never adds to them (T32)', () => {
    const { Model } = require(path.join(APP, 'model'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-peak-')), vals = { demo: 'off' };
    const settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    let demoOn = false;
    const m = new Model({ settings, dataDir: dir, demo: () => demoOn });
    const first = m.boostTop();
    m.live.speed = 50; m.live.rpm = 4000; m.live.boostTarget = 2.3; m.live.boost = 2.6;
    m.tick(1000);
    assert.strictEqual(m.boostTarget(), 2.3);
    const grown = m.boostTop();
    assert(grown > first, 'the scale grew this drive');
    m.live.boostTarget = 9; m.live.boost = 40;
    m.tick(1100);
    assert.strictEqual(m.boostTarget(), 2.3, 'a stray reading is not kept');
    const again = new Model({ settings, dataDir: dir, demo: () => false });
    assert.strictEqual(again.boostTarget(), 2.3, 'the next start begins at what the car showed');
    assert.strictEqual(again.boostTop(), grown);
    assert(again.has('boost'), 'what the car reports is still remembered beside it');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'datalog_car.json'), 'utf8'));
    assert.deepStrictEqual(saved.scales, { boostTarget: 2.3, boost: 2.6 });
    // the demo keeps its own peaks in memory only
    demoOn = true; vals.demo = 'on';
    for (let t = 2000; t < 30000; t += 50) m.tick(t);
    m.boostTop();
    demoOn = false; vals.demo = 'off';
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'datalog_car.json'), 'utf8')).scales, { boostTarget: 2.3, boost: 2.6 }, 'the demo wrote nothing');
    vals.boostTarget = 1.8;
    assert.strictEqual(again.boostTarget(), 1.8, 'the setting still wins');
});

test('Warm-up: the shared model (lib/warmup.js), its page only for a car that reports a fluid', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    assert.strictEqual(M.ZONES.oil.cold, 90, 'Temps calls the oil ready where the warm-up model does');
    assert.strictEqual(M.ZONES.coolant.cold, M.W.WARM.coolant);
    assert.strictEqual(M.ZONES.gearbox.cold, M.W.WARM.gearbox);
    const vals = { demo: 'on' }, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
    m.tick(1000);
    assert.strictEqual(P.tabsFor(m)[1], 'Warm-up', 'second, under Now');
    m.v.oil = 30; m.v.coolant = 30; m.v.gearbox = 20;
    const cold = m.warmup();
    assert(cold.cold && cold.rpm < cold.redline, 'cold: a limit under the redline (' + cold.rpm + ')');
    assert(cold.rpm >= 3000, 'never below the cold floor');
    // the shift point lowered with it and why in a word, the HUD's rule (lib/warmup.js shift, I54)
    assert(cold.shift.cold && cold.shift.rpm === cold.rpm - M.W.SHIFT_GAP && cold.shift.word === 'COLD OIL', 'cold shift: ' + JSON.stringify(cold.shift));
    m.ui.page = 'Warm-up';
    const r0 = new Recorder(1920, 720), drawn0 = [], text0 = r0.text;
    r0.text = function (s) { drawn0.push(String(s)); return text0.apply(this, arguments); };
    P.draw(r0, m, 1);
    // the word, or the reason line above the shift line that says the same (one line each inside the ring, owner 2026-12-10)
    assert(drawn0.join(' ').indexOf('COLD OIL') >= 0 || drawn0.indexOf('held by the engine oil') >= 0, 'the page shows the word (' + drawn0.filter((w) => /shift|held/.test(w)) + ')');
    m.v.oil = 100; m.v.coolant = 95; m.v.gearbox = 70;
    const warm = m.warmup();
    assert(warm.warm && warm.rpm === warm.redline, 'warm: the full revs');
    assert(!warm.shift.cold && warm.shift.word === null && warm.shift.rpm === warm.redline - M.W.SHIFT_GAP, 'warm: the engine\'s shift point');
    m.ui.page = 'Warm-up';
    const rec = new Recorder(1920, 720);
    P.draw(rec, m, 1);
    assert(rec.words().length > 0, 'the page draws');
    // a car that reports only the coolant, cold: the page names the coolant, never an empty list
    const only = new Model({ settings: { get: (k) => vals[k], set: () => {} }, demo: () => true });
    only.tick(1000); only.v.oil = null; only.v.gearbox = null; only.v.coolant = 30; only.ui.page = 'Warm-up';
    const r2 = new Recorder(1920, 720), drawn = [], text = r2.text;
    r2.text = function (s) { drawn.push(String(s)); return text.apply(this, arguments); };
    P.draw(r2, only, 1);
    const said = drawn.join(' ');
    assert(said.indexOf('once .') < 0 && said.indexOf('the coolant is at') >= 0, 'coolant only: the part named');
    // no temperature at all (the car not answering yet): the cold limit, never "everything warm" at the redline
    const none = M.W.state({ redline: 6500, fuel: 'petrol' });
    assert(none.known === false && none.cold && none.rpm === M.W.COLD_LIMIT.petrol, 'no values: the cold limit (' + none.rpm + ')');
    assert.strictEqual(M.W.state({ fuel: 'diesel' }).rpm, M.W.COLD_LIMIT.diesel, 'no values, diesel: its cold limit');
    only.v.coolant = null;
    const r3 = new Recorder(1920, 720), said3 = [], text3 = r3.text;
    r3.text = function (s) { said3.push(String(s)); return text3.apply(this, arguments); };
    P.draw(r3, only, 1);
    const all3 = said3.join(' ');
    assert(all3.indexOf('allowed now') < 0 && all3.indexOf('everything warm') < 0 && all3.indexOf('once .') < 0, 'no values: never allowed now');
    const ev = new Model({ settings: { get: (k) => (k === 'demoCar' ? 'ev' : vals[k]), set: () => {} }, demo: () => true });
    ev.tick(1000);
    if (ev.car() && ev.car().engine === false) assert(P.tabsFor(ev).indexOf('Warm-up') < 0, 'no warm-up for an EV');
});

test('Warm-up widget (T45): the page\'s numbers, no number without a car or a temperature', () => {
    const { Model } = require(path.join(APP, 'model'));
    const WG = require(path.join(APP, 'widget'));
    const { ScaledCanvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).startWidget;
    assert(spec && spec.size[0] === 384 && spec.size[1] === 256, 'one widget, Health\'s size');
    const said = (cv) => { const out = [], text = cv.text; cv.text = function (s) { out.push(String(s)); return text.apply(this, arguments); }; return out; };
    // no car, demo off: waiting, no number
    const vals = { demo: 'off' }, settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } };
    let live = false;
    const m = new Model({ settings, demo: () => false, live: () => live });
    m.tick(1000);
    let s = WG.state(m);
    assert(s.kind === 'wait' && s.rpm == null && s.progress === 0 && s.title === 'Warm-up', 'no car: ' + JSON.stringify(s));
    let cv = new ScaledCanvas(384, 256, 1), words = said(cv);
    WG.draw(cv, m, [384, 256]);
    assert(words.indexOf('--') >= 0 && !words.some((w) => /rpm/.test(w)), 'no car: -- and no rpm (' + words + ')');
    // the car answers, no temperature yet
    live = true; m.tick(2000);
    s = WG.state(m);
    assert(s.kind === 'unknown' && s.rpm == null, 'no temperature: ' + s.kind);
    // cold: the page's limit, held by the engine oil
    m.live.oil = 30; m.live.gearbox = 40; m.live.coolant = 50; m.tick(3000);
    const st = m.warmup();
    s = WG.state(m);
    assert(s.kind === 'cold' && s.rpm === st.rpm && s.rpm < st.redline, 'cold: the page\'s limit ' + s.rpm);
    assert(/^Safe now [\d ]+ rpm$/.test(s.line) && /Held by the engine oil\./.test(s.sub) && /not known yet|in about \d+ min/.test(s.sub), s.line + ' / ' + s.sub);
    near(s.progress, st.rpm / st.redline, 1e-9, 'progress');
    const small = WG.cells(m, false), big = WG.cells(m, true);
    assert(small.Title[0] === 'Warm-up' && small.TextRecordings[0] === s.line && small.ProgressbarVisible[0] === true, 'small cells');
    assert(big.Title[0] === '' && big.ProgressbarVisible[0] === false, 'big: the picture only');
    cv = new ScaledCanvas(384, 256, 2); words = said(cv);
    WG.draw(cv, m, [384, 256]);
    assert(words.indexOf(s.line.replace(/^Safe now | rpm$/g, '')) >= 0, 'the limit drawn (' + words + ')');
    assert(cv.canvas.png().length > 100, 'a picture');
    // warming at a known pace: minutes to full revs
    for (let t = 4000, c = 30; t <= 120000; t += 1000, c += 0.25) { m.live.oil = c; m.live.gearbox = 40 + c / 4; m.tick(t); }
    s = WG.state(m);
    assert(/Full revs in about \d+ min/.test(s.sub), 'a pace: ' + s.sub);
    // warm: the redline, full
    m.live.oil = 95; m.live.gearbox = 70; m.live.coolant = 90; m.tick(130000);
    s = WG.state(m);
    assert(s.kind === 'warm' && s.progress === 1 && s.sub === 'Everything warm' && s.rpm === s.redline, 'warm');
    // the demo says so
    const dvals = { demo: 'on' }, d = new Model({ settings: { get: (k) => dvals[k], set: () => {} }, demo: () => true });
    d.tick(1000);
    assert.strictEqual(WG.state(d).title, 'Warm-up (demo)');
    cv = new ScaledCanvas(384, 256, 1); words = said(cv);
    WG.draw(cv, d, [384, 256]);
    assert(words.indexOf('DEMO') >= 0, 'the amber DEMO on the picture');
    // an electric car: no engine, it says so
    const ev = new Model({ settings: { get: (k) => (k === 'demoCar' ? 'ev' : dvals[k]), set: () => {} }, demo: () => true });
    ev.tick(1000);
    if (ev.car() && ev.car().engine === false) assert.strictEqual(WG.state(ev).kind, 'none', 'an EV: no engine warm-up');
});

test('gearbox oil: only a value known to be real, as the HUD and Health take it (T577, D34)', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/L\.gearbox = gearOil\.sure\(/.test(src), 'Datalog takes gearOil.sure()');
    assert(!/gearOil\.value\(/.test(src), 'never gearOil.value(): a broadcast that never moved would count');
    // what that means: a broadcast stuck at one number is no value; once it moves, it is
    const { GearOil } = require(path.join(ROOT, 'lib', 'gearoil'));
    const g = new GearOil();
    g.broadcast(48 + 20, 20);
    assert.strictEqual(g.sure(1000), undefined, 'not moved yet: no value');
    g.broadcast(48 + 21, 22);
    assert.strictEqual(g.sure(2000), 21, 'moved: the broadcast');
});

test('a manual G8x\'s gear from the cluster\'s display data, declared in app.json (T613)', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const m = /new Car\(carCtx, (\[[^\]]*\])/.exec(src);
    assert(m, 'Datalog makes its Car with a list of groups');
    const groups = JSON.parse(m[1].replace(/'/g, '"'));
    assert(groups.indexOf('clusterDisplay') >= 0 && groups.indexOf('clusterGear') >= 0, 'both cluster groups watched: ' + m[1]);
    const sig = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).signals;
    const dds = sig['de.bmw.infotainment.displaydataserver.DisplayDataServer'];
    assert(dds && /r/.test(dds.functionalLibraryData) && dds._optional, 'app.json declares DisplayDataServer functionalLibraryData, optional');
    // the same groups on a car that sends only the display data: its gear is the cluster's
    const Car = require(path.join(ROOT, 'kit', 'runtime', 'car'));
    const h = {};
    const ctx = { log: { info() {}, warn() {} }, spec: {}, settings: { get: () => 'off' }, signals: { watch: (i, n, f) => { Object.assign(h, f); return Promise.resolve({ available: true }); } } };
    const car = new Car(ctx, groups);
    for (let i = 0; i < 40; i++) { h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: 3000 * 4 }); h.statusCarSpeed2({ speedVehicleCentreOfGravity: 30 * 64 }); }
    h.functionalLibraryData({ currentGear: 102 });
    h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: 3000 * 4 });
    assert.strictEqual(car.data().gear, 3, 'third gear from the display data');
    assert.strictEqual(car.data().gearFrom, 'cluster');
});

test('the car\'s boost without the throttle-shut spike (T241, I176)', () => {
    const g = new M.BoostGate();
    // no torque known: boost as it comes
    assert.strictEqual(g.boost(0, 1.2), 1.2);
    assert.strictEqual(g.boost(10, 1.6), 1.6, 'no torque: not held');
    // full load, then the throttle snaps shut: torque falls 400 to 150 Nm in 100 ms, the boost reading jumps
    g.torque(1000, 400); assert.strictEqual(g.boost(1000, 1.1), 1.1, 'open: as it comes');
    g.torque(1100, 410); assert.strictEqual(g.boost(1100, 1.15), 1.15);
    g.torque(1200, 150); assert.strictEqual(g.boost(1200, 1.6), 1.15, 'shut (down 63 %): the spike is held off');
    assert.strictEqual(g.boost(1220, 0.8), 0.8, 'shut: it may fall');
    assert.strictEqual(g.boost(1240, 0.9), 0.8, 'shut: never rises');
    g.torque(1300, 20); assert.strictEqual(g.boost(1300, 1.0), 0.8, 'under 40 Nm: shut');
    // torque older than 600 ms: not known, as it comes
    assert.strictEqual(g.boost(1950, 1.0), 1.0, 'stale torque: as it comes');
    // open again: the 35 % drop is measured within the last 300 ms only
    g.torque(2000, 100); g.torque(2400, 300); g.torque(2800, 250);
    assert.strictEqual(g.shut(2800), false, '250 Nm after 300: down 17 %, open');
    assert.strictEqual(g.boost(2800, 0.7), 0.7);
    // negative torque (engine braking) counts as 0
    g.torque(2900, -30); assert.strictEqual(g.shut(2900), true);
    // what is no number passes through untouched
    assert.strictEqual(g.boost(2900, null), null);
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(!/L\.busBoost = (?!boostGate)/.test(src), 'every bus boost goes through the gate');
});

test('Log: a tap on a run row opens the run, not the card\'s info', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { demo: 'on' }, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
    m.tick(Date.now());
    m.ui.page = 'Log';
    const r = new Recorder(1600, 520);
    P.draw(r, m, 0);
    const at = (x, y) => r.targets.filter((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)[0];
    assert(/^dlrow\|/.test(at(900, 253).key), 'a row: ' + at(900, 253).key);
    assert(/^dlses\|/.test(at(200, 200).key), 'a session: ' + at(200, 200).key);
    at(900, 253).run();
    assert(m.ui.logRun !== null, 'the run is open');
});

test('no em or en dash in the app', () => {
    const bad = [String.fromCharCode(0x2014), String.fromCharCode(0x2013)];
    fs.readdirSync(APP).filter((f) => /\.(js|json|md)$/.test(f)).forEach((f) => {
        const s = fs.readFileSync(path.join(APP, f), 'utf8');
        assert(!bad.some((d) => s.indexOf(d) >= 0), f);
    });
});

/* ---------- every engine (owner rule 2026-11-26 19:03) ---------- */
const E = require(path.join(__dirname, '..', 'lib', 'engine'));
const DM = require(path.join(APP, 'demo'));
const DY = require(path.join(APP, 'dyno'));
const MD = require(path.join(APP, 'model'));
test('each demo car: what it reports (EV no boost or Dyno, diesel no wastegate, V8 bank 2)', () => {
    const has = (id, k) => MD.demoHas(E.demoCar(id), k);
    assert(has('b48', 'boost') && has('b48', 'wastegate') && !has('b48', 'boost2'));
    assert(has('s63', 'boost2') && has('s63', 'wastegate2'));
    assert(has('b57', 'boost') && !has('b57', 'wastegate'));
    assert(!has('ev', 'boost') && !has('ev', 'torque') && !has('ev', 'oil') && has('ev', 'speed') && has('ev', 'tyres'));
});
test('demo runs per car: the boost each reaches, bank 2 on a V8, none on an EV', () => {
    const peak = (id) => {
        const d = new DM.Demo(7, 0, null, E.demoCar(id));
        let b = -9, b2 = null, wg = false, v = null;
        for (let t = 0; t < 40000; t += 50) { v = d.sample(t); if (v.boost > b) b = v.boost; if (typeof v.boost2 === 'number') b2 = v.boost2; if ('wastegate' in v) wg = true; }
        return { b: b, b2: b2, wg: wg, v: v };
    };
    const s63 = peak('s63'), b57 = peak('b57'), ev = peak('ev');
    assert(s63.b > 1.7 && s63.b2 !== null && s63.wg);
    assert(b57.b > 1.8 && !b57.wg);
    assert(ev.v.boost === undefined && ev.v.rpm === undefined && ev.v.speed >= 0);
});
test('a dyno pull that never ends is cut, its arrays never grow without end', () => {
    const p = new DY.PullLog({});
    for (let i = 0; i < 5000; i++) p.feed(i * 50, { rpm: 3000 + i * 0.01, torque: 400, gear: 3, pedal: 100 });
    assert(!p.cur || p.cur.rpm.length < 3000);
});

test('T57: the road grade from the acceleration sensor, times on a flat road, unknown without the sensor', () => {
    const up = [], none = [], down = [];
    launch(new RunLog({ length: () => 402, onDone: (r) => up.push(r) }), { acc: 5, grade: 0.02 });
    launch(new RunLog({ length: () => 402, onDone: (r) => down.push(r) }), { acc: 5, grade: -0.015 });
    launch(new RunLog({ length: () => 402, onDone: (r) => none.push(r) }), { acc: 5 });
    near(up[0].grade, 0.02, 0.0015, 'uphill grade');
    near(down[0].grade, -0.015, 0.0015, 'downhill grade');
    assert.strictEqual(none[0].grade, null, 'no sensor: slope unknown');
    // uphill the car would have accelerated at 5 + g * 0.02 on a flat road
    const af = 5 + 9.80665 * 0.02;
    near(M.flatTime('0-100', up[0].result['0-100'], up[0].grade), (100 / 3.6) / af, 0.03, 'flat 0-100');
    near(M.flatTime('d402', up[0].result.d402, up[0].grade), Math.sqrt(2 * M.MILE_4 / af), 0.04, 'flat 402 m');
    assert(M.flatTime('d402', down[0].result.d402, down[0].grade) > down[0].result.d402, 'downhill: slower on the flat');
    assert.strictEqual(M.flatTime('0-100', 4, null), null);
    assert.strictEqual(M.slopeWords(null), 'slope unknown');
    assert.strictEqual(M.slopeWords(0.001), 'flat');
    assert.strictEqual(M.slopeWords(0.021), '2.1 % uphill');
    assert.strictEqual(M.slopeWords(-0.014), '1.4 % downhill');
    // a sensor that answers for too little of the run, or a grade no road has, is unknown, never a guess
    const sm = new M.SlopeMeter();
    sm.start(0, 0);
    for (let t = 50; t <= 5000; t += 50) sm.feed(t, t / 1000 * 18, t < 2000 ? 0.6 : undefined);
    assert.strictEqual(sm.grade(), null, 'too little sensor time');
    const bad = new M.SlopeMeter();
    bad.start(0, 0);
    for (let t = 50; t <= 5000; t += 50) bad.feed(t, t / 1000 * 18, 1.5);
    assert.strictEqual(bad.grade(), null, 'implausible grade');
});
test('T57: the demo drives on a slope and its runs carry the grade', () => {
    const d = new DM.Demo(7, 0, null, E.demoCar('b48')), runs = [];
    const log = new RunLog({ length: () => 402, onDone: (r) => runs.push(r) });
    for (let t = 0; t < 200000 && runs.length < 3; t += 50) { log.sample(t, d.sample(t)); log.idle(t); }
    assert(runs.length >= 2, 'demo runs: ' + runs.length);
    runs.forEach((r) => assert(typeof r.grade === 'number' && [0, 0.012, -0.008, 0.02].some((g) => Math.abs(r.grade - g) < 0.002), 'grade ' + r.grade));
});

test('T117: a downhill run is never the best, rollout, height, gear changes and wheelspin per run', () => {
    const one = (o, lo) => { const r = []; launch(new RunLog(Object.assign({ length: () => 402, onDone: (x) => r.push(x) }, lo)), o); return r[0]; };
    const flat = one({ acc: 5, grade: 0 }), down = one({ acc: 5.4, grade: -0.03, t0: 900000 });
    near(flat.climb, 0, 0.8, 'flat road'); near(down.climb, -0.03 * 402, 1, 'fell'); assert(flat.vmax > 200);
    assert(M.tooSteep(down, 2) && !M.tooSteep(down, 0) && !M.tooSteep(flat, 1) && !M.tooSteep({ grade: null }, 1) && !M.tooSteep({ grade: 0.05 }, 1));
    assert.strictEqual(M.bestRun([flat, down], 402, false, 2), flat);
    assert.strictEqual(M.bestRun([flat, down], 402, false, 0), down, 'no limit: the fastest');
    assert.strictEqual(M.bestRun([down], 402, false, 2), null);
    // rollout: the clock starts 30 cm later, and such a time is not compared with the others
    const ro = one({ acc: 5, step: 10 }, { rollout: () => true }), no = one({ acc: 5, step: 10 });
    assert(ro.rollout && !no.rollout);
    near(no.result['0-100'] - ro.result['0-100'], tDist(0.3048, 5), 0.02, 'rollout');
    assert.strictEqual(M.bestRun([ro, no], 402, false, 2), no); assert.strictEqual(M.bestRun([no, ro], 402, false, 2), ro);
    const sh = new M.Shifts();
    [[0, 1], [1, 1], [2, 2], [3, 0], [3.1, 2], [4, 3], [4.3, 4], [6, 3], [8, 4]].forEach((q) => sh.feed(q[0], q[1]));
    assert.deepStrictEqual(sh.list, [[2, 2], [4, 4], [8, 4]]);
    // wheels 20 % faster than the car, on a slope with a sensor that is a little off
    const spin = (slip, rest) => { const s = new M.SpinMeter(); for (let i = 0; i < 20; i++) s.stand(rest); s.start(0); for (let t = 50; t <= 4000; t += 50) s.feed(t, 5 * t / 1000 * 3.6 / (1 - slip), 5 / 9.80665 + rest); return s.percent(); };
    near(spin(0.2, 0.03), 20, 2, 'slip'); near(spin(0, -0.02), 0, 2, 'no slip');
    const blind = new M.SpinMeter(); blind.start(0); blind.feed(50, 20, undefined);
    assert.strictEqual(blind.percent(), null, 'no sensor: unknown');
    assert.strictEqual(no.spin, null);
});

test('T115: a V8 whose banks are more than 0.2 bar apart under boost is said, not for a moment or at idle', () => {
    const w = new M.BankWatch();
    assert.strictEqual(w.feed(0, 1.2, 0.9), null, 'not at once');
    assert.strictEqual(w.feed(500, 1.2, 1.15), null);
    assert.strictEqual(w.feed(1000, 1.2, 0.9), null, 'counts anew');
    assert.strictEqual(w.feed(2000, 1.2, 0.9), -0.3);
    assert.strictEqual(w.feed(5000, 0, 0), -0.3, 'stays to be read');
    assert.strictEqual(w.feed(13000, 0, 0), null);
    const i = new M.BankWatch();
    [0, 1000, 2000].forEach((t) => assert.strictEqual(i.feed(t, -0.5, -0.1), null, 'no boost'));
    assert.strictEqual(i.feed(3000, 1.2, undefined), null);
});

test('Cockpit G tile: braking on top turns the dot round (Settings, G meter, T554)', () => {
    const { Model, APP_ROWS } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const ys = (gTop) => {
        const vals = { demo: 'on', gTop: gTop }, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
        m.tick(1000);
        m.ui.page = 'Cockpit';
        // one braking point in the trail (0.8 g slowing down, nothing sideways): the trail is drawn as it is, no glide
        m.gTrail = [[0, -0.8]];
        const r = new Recorder(1920, 720), dots = [], circle = r.circle;
        r.circle = function (x, y, rad) { if (rad === 2.5) dots.push(y); return circle.apply(this, arguments); };
        P.draw(r, m, 1);
        return dots;
    };
    const plain = ys(undefined), accel = ys('accel'), brake = ys('brake');
    assert.strictEqual(plain.length, 1, 'the G tile is on the demo Cockpit and draws the trail point (' + plain.length + ')');
    assert.deepStrictEqual(plain, accel, 'Speeding up on top is the default');
    assert(brake[0] < accel[0], 'braking on top: the braking point is above, not below (' + brake[0] + ' vs ' + accel[0] + ')');
    assert.deepStrictEqual(APP_ROWS.find((r) => r.key === 'gTop').options.map((o) => o[0]), ['accel', 'brake']);
});

test('Cockpit peak hold (T544): the highest value held 3 s on a steady clock, then it follows the value down', () => {
    const { Peak } = require(path.join(APP, 'cockpit'));
    let t = 0;
    const p = new Peak(3000, () => t);
    assert.strictEqual(p.feed('rpm', 5000), 5000);
    t = 1000; assert.strictEqual(p.feed('rpm', 6450), 6450, 'a rise is the peak at once');
    t = 2000; assert.strictEqual(p.feed('rpm', 4000), 6450, 'held');
    t = 4000; assert.strictEqual(p.feed('rpm', 3900), 6450, 'still held at 3 s');
    t = 4100; assert.strictEqual(p.feed('rpm', 3800), 3800, 'past 3 s it is the live value');
    t = 4200; assert.strictEqual(p.feed('rpm', 3500), 3500, 'and follows it down, never held a step at a time');
    t = 4300; assert.strictEqual(p.feed('rpm', 3600), 3600, 'a new rise holds again');
    t = 5000; assert.strictEqual(p.feed('rpm', 3000), 3600);
    assert.strictEqual(p.feed('rpm', null), null, 'an unknown value shows no peak');
    assert.strictEqual(p.feed('rpm', 2000), 2000, 'and starts again from the next one');
    assert.strictEqual(p.feed('boost', 1.4), 1.4, 'each bar its own peak');
});

test('Cockpit Engine speed and Boost tiles draw their bar, peak and Yellow band (T543, T544, Q79)', () => {
    const { Model, APP_ROWS } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const SB = require(path.join(ROOT, 'lib', 'shiftband'));
    assert.ok(APP_ROWS.some((r) => r.key === SB.KEY), 'the shared Yellow band row is in Datalog Settings');
    const run = (set, band, oil) => {
        const vals = { demo: 'on' }; vals[SB.KEY] = band;
        const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
        m.tick(1000);
        m.ui.page = 'Cockpit';
        const r = new Recorder(1920, 720), texts = [], fills = [], text = r.text, rr = r.roundRect;
        r.text = function (s) { texts.push(String(s)); return text.apply(this, arguments); };
        r.roundRect = function (x, y, w, h, rad, col) { fills.push(col); return rr.apply(this, arguments); };
        P.draw(r, m, 1);
        m.cockpit.select(set);
        if (oil != null) m.v.oil = oil;
        texts.length = 0; fills.length = 0;
        P.draw(r, m, 2);
        return { texts, fills, m };
    };
    const yellow = (f) => Array.isArray(f) && f[0] === SB.COLOUR[0] && f[1] === SB.COLOUR[1] && f[2] === SB.COLOUR[2];
    const eng = run(1, 0, 100);
    assert.ok(eng.texts.some((s) => /^PEAK \d/.test(s)), 'the Engine set shows a peak number: ' + eng.texts.filter((s) => /PEAK/.test(s)));
    assert.ok(eng.texts.indexOf('engine speed') >= 0 && eng.texts.indexOf('boost') >= 0, 'the captions are still drawn');
    assert.ok(eng.fills.some(yellow), 'warm oil: the yellow band is on the rev bar');
    assert.ok(!run(1, 'off', 100).fills.some(yellow), 'Yellow band Off: none');
    assert.ok(!run(1, 0, 10).fills.some(yellow), 'cold oil: no yellow band');
    const set1 = run(0, 0, 100);
    assert.ok(set1.texts.some((s) => /^PEAK .* (bar|psi)$/.test(s)), 'the Boost tile of Set 1 has its peak with the unit');
    // T282: the word of the last upshift on the Engine speed tile, beside its peak on a wide tile
    const up = run(1, 0, 100), r = new Recorder(1920, 720), texts = [], text = r.text;
    up.m.upDemo = { shown: () => ({ word: 'SPOT ON', rpm: 6200, gear: 3 }) };
    r.text = function (s) { texts.push(String(s)); return text.apply(this, arguments); };
    P.draw(r, up.m, 3);
    assert.ok(texts.indexOf('SPOT ON') >= 0, 'the upshift word is drawn');
    assert.ok(eng.texts.indexOf('SPOT ON') < 0, 'no word without an upshift');
});

/** Runs a DmeReader with a clock 4 s on every millisecond (every timed read due each loop) until fn(link) holds. */
async function dmeFast(link, opts, fn) {
    const got = [], dme = new DmeReader(link, Object.assign({ gapMs: 1, onValues: (v) => got.push(v) }, opts));
    const realNow = Date.now;
    let fake = realNow();
    Date.now = () => fake;
    const tick = setInterval(() => { fake += 4000; }, 1);
    dme.start();
    await until(() => fn(link, got));
    dme.stop();
    clearInterval(tick); Date.now = realNow;
    return got;
}
const isCool = (q) => q.some((b, i) => i >= 2 && i % 2 === 0 && b === 0x43 && q[i + 1] === 0x10);

test('petrol cooling (T102): target, thermostat and fan read and scaled on a petrol engine, read only', async () => {
    const link = fakeLink(true);
    const got = await dmeFast(link, { petrol: () => true }, (l) => l.sent.filter(isCool).length >= 3);
    const v = Object.assign.apply(null, [{}].concat(got));
    near(v.coolantTarget, 105, 1e-9, 'coolant target °C');
    near(v.thermostat, 77, 1e-9, 'map thermostat %');
    near(v.fan, 0x0D00 * 0.0122, 1e-6, 'fan %');
    near(v.fanRpm, 1800, 1e-9, 'fan rpm');
    assert(link.sent.filter(isCool).every((q) => q.length === 2 + 2 * 4 && q[1] === 0x22), 'one request of their own, 22 only');
    assert(typeof v.manifold === 'number', 'the boost reads still go on');
});

test('petrol cooling (T102): never asked on a diesel or an engine not known yet; one the car lacks is dropped', async () => {
    const diesel = fakeLink(true);
    await dmeFast(diesel, { petrol: () => false }, (l) => l.sent.length > 30);
    assert(!diesel.sent.some(isCool), 'nothing asked on a diesel');
    const none = fakeLink(true);
    await dmeFast(none, {}, (l) => l.sent.length > 30);
    assert(!none.sent.some(isCool), 'nothing asked without the engine known');
    const noFan = fakeLink(true);
    noFan.raw = { '594F': null };
    const got = await dmeFast(noFan, { petrol: () => true }, (l) => l.sent.filter(isCool).length >= 6);
    const cool = noFan.sent.filter(isCool), hasFan = (q) => q.some((b, i) => i >= 2 && i % 2 === 0 && b === 0x59 && q[i + 1] === 0x4F);
    assert(hasFan(cool[0]) && !hasFan(cool[cool.length - 1]), 'fan speed asked at first, then left out');
    assert(got.every((v) => !('fanRpm' in v)) && got.some((v) => typeof v.coolantTarget === 'number'), 'no fan speed made up, the rest still comes');
});

test('petrol cooling (T102): a unit that refuses the shared request is asked one identifier at a time', async () => {
    const link = fakeLink(false);
    const got = await dmeFast(link, { petrol: () => true }, (l) => l.sent.some((q) => q.length === 4 && q[2] === 0x59 && q[3] === 0x4F));
    const v = Object.assign.apply(null, [{}].concat(got));
    assert.strictEqual(link.sent.filter((q) => isCool(q) && q.length > 4).length, 3, 'the shared request tried 3 times, then not any more');
    near(v.coolantTarget, 105, 1e-9, 'coolant target from its own request');
});

test('fuel rail: OBD 01 23 when the engine unit has no 58EF (T119), 10 kPa a step', async () => {
    const link = fakeLink(true);
    link.raw = { '58EF': null };
    link.physical = (target, sid, data) => {
        check(target, sid, data, false);
        link.sent.push([target, sid].concat(data));
        return Promise.resolve(sid === 0x01 && data[0] === 0x23 ? [0x41, 0x23, 0x07, 0xD0] : null);
    };
    const got = await dmeFast(link, {}, (l, g) => g.some((x) => 'rail' in x));
    const v = Object.assign.apply(null, [{}].concat(got));
    near(v.rail, 200, 1e-9, 'rail bar from 2000 x 10 kPa');
    assert(link.sent.every((q) => q[1] === 0x22 || q[1] === 0x01), 'only reads');
});

test('boost target: OBD 01 70 when the engine unit has no 4AB0 (T119), commanded boost A only when its bit says so', async () => {
    const { obdValue, OBD } = require(path.join(APP, 'dme'));
    const o = OBD.boostTargetAbs;
    // 0x1F40 / 32 = 250 kPa abs = 2.5 bar abs
    near(obdValue(o, [0x41, 0x70, 0x01, 0x1F, 0x40, 0, 0, 0, 0, 0, 0]), 2.5, 1e-9, 'commanded boost A');
    assert.strictEqual(obdValue(o, [0x41, 0x70, 0x02, 0x1F, 0x40, 0, 0, 0, 0, 0, 0]), null, 'bit 0 clear: the unit does not fill it');
    assert.strictEqual(obdValue(o, [0x41, 0x70, 0x01, 0xFF, 0xFF]), null, 'FFFF is far out of range');
    assert.strictEqual(obdValue(o, [0x41, 0x70, 0x01, 0x1F]), null, 'too short');
    assert.strictEqual(obdValue(o, [0x41, 0x23, 0x01, 0x1F, 0x40]), null, 'another PID');
    assert.strictEqual(obdValue(o, [0x7F, 0x01, 0x12]), null, 'refused');
    near(obdValue(OBD.rail, [0x41, 0x23, 0x07, 0xD0]), 200, 1e-9, 'the plain fallbacks read as before');
    const link = fakeLink(true);
    link.raw = { '4AB0': null };
    link.physical = (target, sid, data) => {
        check(target, sid, data, false);
        link.sent.push([target, sid].concat(data));
        return Promise.resolve(sid === 0x01 && data[0] === 0x70 ? [0x41, 0x70, 0x01, 0x1F, 0x40, 0, 0, 0, 0, 0, 0x00] : null);
    };
    const got = await dmeFast(link, {}, (l, g) => g.some((x) => 'boostTargetAbs' in x));
    const v = Object.assign.apply(null, [{}].concat(got));
    near(v.boostTargetAbs, 2.5, 1e-9, 'boost target bar abs from OBD 70');
    assert(link.sent.every((q) => q[1] === 0x22 || q[1] === 0x01), 'only reads');
});

test('petrol cooling (T102): the words beside the coolant, only what the car gave', () => {
    const P = require(path.join(APP, 'pages'));
    const U = { temp: (c) => c, tempU: '°C' };
    const m = (v) => ({ v, has: (k) => k in v });
    assert.strictEqual(P.coolingWords(m({ coolantTarget: 105, thermostat: 77.4, fan: 40.6, fanRpm: 1800 }), U), 'target 105 °C   thermostat 77 %   fan 41 %, 1800 rpm');
    assert.strictEqual(P.coolingWords(m({ coolantTarget: 90 }), U), 'target 90 °C');
    assert.strictEqual(P.coolingWords(m({ fanRpm: 1200 }), U), 'fan 1200 rpm');
    assert.strictEqual(P.coolingWords(m({}), U), null);
    const { demoHas } = require(path.join(APP, 'model'));
    assert(demoHas({ engine: true, petrol: true }, 'coolantTarget') && !demoHas({ engine: true, petrol: false, diesel: true }, 'thermostat'), 'the demo shows it for petrol only');
});

test('slide files are written once the car is calm for 2 s, never into the next drift (F303, T410)', () => {
    const { Model } = require(path.join(APP, 'model'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slidedl-'));
    const vals = {}, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, dataDir: dir, demo: () => false });
    const file = path.join(dir, 'datalog_slides.json'), s = m.realSlide;
    s.feed = () => {}; s.wheels = () => null;
    const at = (t, live, speed, gLat) => { s.live = live; m.v.speed = speed; m.v.gLat = gLat; m._derive(t); };
    s.list.push({ at: 1000, points: 10 });
    at(1000, null, 60, 0.8);
    at(2000, { points: 1 }, 60, 0.8);
    at(5000, null, 60, 0.9);
    assert.ok(!fs.existsSync(file), 'not written while the car is still sideways or sliding');
    at(6000, null, 60, 0.1); at(7500, null, 60, 0.1);
    assert.ok(!fs.existsSync(file), 'calm for less than 2 s');
    at(8100, null, 60, 0.1);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).slides.length, 1);
    fs.unlinkSync(file);
    s.list.push({ at: 9000, points: 5 });
    for (let t = 9000; t < 69000; t += 1000) at(t, null, 60, 0.9);
    assert.ok(!fs.existsSync(file));
    at(69500, null, 60, 0.9);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).slides.length, 2, 'a minute without calm writes between two slides');
});

test('the g read while standing is logged after 5 s, again only when it moves (F126, T83)', () => {
    const { Model } = require(path.join(APP, 'model'));
    const lines = [], log = { info: (x) => lines.push(x), warn: () => {} };
    const vals = {}, m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, log: log });
    const s = m.realSlide;
    s.feed = () => {}; s.wheels = () => null;
    const at = (t, speed, lat, lon) => { m.v.speed = speed; m.v.gLat = lat; m.v.gLong = lon; m._derive(t); };
    at(0, 40, 0.1, 0); at(1000, 0, 0.62, 0.02); at(4000, 0, 0.62, 0.02);
    assert.strictEqual(lines.filter((x) => /standing/.test(x)).length, 0);
    at(6500, 0, 0.62, 0.02); at(7000, 0, 0.63, 0.02);
    assert.deepStrictEqual(lines.filter((x) => /standing/.test(x)), ['g while standing: side 0.62 g, forward 0.02 g']);
    at(8000, 0, 0.70, 0.02);
    assert.strictEqual(lines.filter((x) => /standing/.test(x)).length, 2);
});

test('a word for each upshift from the shift point of the moment (I213, T282)', () => {
    const warm = { rpm: 6200, cold: false }, cold = { rpm: 4200, cold: true };
    assert.strictEqual(M.upshiftWord(6150, warm, 6500), 'SPOT ON');
    assert.strictEqual(M.upshiftWord(5850, warm, 6500), 'SPOT ON');
    assert.strictEqual(M.upshiftWord(5300, warm, 6500), 'EARLY');
    assert.strictEqual(M.upshiftWord(3000, warm, 6500), null, 'a gentle shift gets no word');
    assert.strictEqual(M.upshiftWord(6400, warm, 6500), 'LATE');
    assert.strictEqual(M.upshiftWord(6480, warm, 6500), 'LIMITER');
    assert.strictEqual(M.upshiftWord(4500, cold, 4500), 'COLD REV');
    assert.strictEqual(M.upshiftWord(4400, cold, 4500), 'COLD REV');
    assert.strictEqual(M.upshiftWord(4100, cold, 4500), 'SPOT ON');
    assert.strictEqual(M.upshiftWord(null, warm, 6500), null);
    const g = new M.UpshiftGrade(), point = () => ({ at: warm, limit: 6500 });
    let t = 0;
    const go = (gear, rpm) => { t += 50; return g.feed(t, gear, rpm, point); };
    for (let r = 3000; r <= 6200; r += 100) go(2, r);
    const r1 = go(3, 4300);
    assert.strictEqual(r1.word, 'SPOT ON'); assert.strictEqual(r1.rpm, 6200); assert.strictEqual(r1.gear, 3);
    assert.strictEqual(go(4, 4000), null, 'two gears within 0.6 s are one change');
    assert.strictEqual(g.shown(t + 2000, 3000).gear, 4);
    assert.strictEqual(g.shown(t + 3100, 3000), null, 'held 3 s');
    for (let i = 0; i < 30; i++) go(4, 2000);
    assert.strictEqual(go(3, 2500), null, 'a downshift is not graded');
    for (let i = 0; i < 30; i++) go(3, 2400);
    assert.strictEqual(go(4, 1800), null, 'a gentle upshift: no word');
    assert.strictEqual(g.shown(t, 3000), null);
});

test('settings in the driver\'s units (T574): boost and tyre targets in psi, the tank in gallons, all stored metric', () => {
    const U = require(path.join(ROOT, 'lib', 'units'));
    const { APP_ROWS } = require(path.join(APP, 'model'));
    const row = (k) => APP_ROWS.filter((r) => r.key === k)[0];
    assert.strictEqual(row('boostTarget').measure, 'press');
    assert.strictEqual(row('tyreTarget').measure, 'press');
    assert.strictEqual(row('tankSize').measure, 'vol');
    assert.strictEqual(U.rowIn(row('tankSize'), 'metric'), null, 'metric shows litres as stored');
    const tank = U.rowIn(row('tankSize'), 'imperial');
    assert.strictEqual(tank.row.unit, 'gal');
    assert.strictEqual(tank.show(60), 16, '60 l shows as 16 gal');
    near(tank.store(17), 64.35, 0.01, '17 gal stored in litres');
    const boost = U.rowIn(row('boostTarget'), 'imperial');
    assert.strictEqual(boost.row.unit, 'psi');
    assert.strictEqual(boost.row.decimals, 1);
    assert.strictEqual(boost.show(0), 0, 'Auto stays Auto');
    near(boost.store(boost.show(1.2)), 1.2, 1e-6, 'a boost target comes back to the same bar');
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
