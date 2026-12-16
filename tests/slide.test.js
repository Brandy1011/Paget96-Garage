// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// Datalog's slip angle, slides and wheel speeds (apps/p96_datalog/slide.js) and its start lights (startlights.js), on a
// made up car whose real angle is known:   node tests/slide.test.js

const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const { Slide, Quiet, tapeAt, gradeOf, MULT_MAX, DOUBT } = require(path.join(APP, 'slide'));
const { StartLights } = require(path.join(APP, 'startlights'));
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack)); } };

const RAD = Math.PI / 180, G0 = 9.80665, B = 1.43, RATIO = 15.5;
/** A car on a path: yaw rate r(t) and slip angle beta(t) in degrees given, the sensors worked out from them. */
function drive(s, t0, secs, o) {
    const dt = 0.02, v = (o.kmh || 60) / 3.6;
    const vyOf = (t) => -v * Math.tan(o.beta(t) * RAD);
    let worst = 0;
    for (let t = 0; t < secs; t += dt) {
        const r = o.r(t) * RAD, ay = (vyOf(t + 0.005) - vyOf(t - 0.005)) / 0.01 + r * v;
        const ms = Math.round(t0 + t * 1000);
        s.feed(ms, { speed: v * 3.6, yaw: (o.yawSign || 1) * o.r(t) + (o.bias || 0), gLat: (o.latSign || 1) * ay / G0, steer: o.steer(t), wheels: o.wheels, yawAt: o.yawAt ? o.yawAt(ms) : undefined });
        if (o.check && s.now) worst = Math.max(worst, Math.abs(s.now.angle - o.beta(t)));
    }
    return worst;
}
/** The slip angle and steering of a car that grips, for a yaw rate in degrees a second. */
const grip = (r, kmh) => {
    const v = kmh / 3.6, rr = r * RAD, ay = rr * v;
    return { beta: -Math.atan2(B * rr - v * ay * 0.0046, v) / RAD, steer: rr * (2.85 + 0.0022 * v * v) / v * RATIO / RAD };
};
const corners = (s, t0, o) => drive(s, t0, 24, Object.assign({ kmh: 50, r: (t) => 12 * Math.sin(t / 1.5), beta: (t) => grip(12 * Math.sin(t / 1.5), 50).beta, steer: (t) => grip(12 * Math.sin(t / 1.5), 50).steer }, o));

[[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach((q) => test('ordinary corners teach the directions, no slide is seen (yaw ' + q[0] + ', g ' + q[1] + ')', () => {
    const s = new Slide();
    assert(!s.ready);
    corners(s, 0, { yawSign: q[0], latSign: q[1] });
    assert(s.ready);
    assert.strictEqual(s.learned().yaw, q[0]); assert.strictEqual(s.learned().lat, q[0] * q[1]);
    const worst = corners(s, 30000, { yawSign: q[0], latSign: q[1], check: true });
    assert(worst < 2.5, 'off by ' + worst);
    assert.strictEqual(s.list.length, 0);
    // a slide: the nose 30 degrees to the left of the way the car goes for 3 s, steered against it
    // (its front wheels roll where they point, less what a loaded tyre slips)
    const beta = (t) => (t < 1 ? 30 * t * t * (3 - 2 * t) : t < 4 ? 30 : t < 5 ? 30 * (1 - (t - 4) * (t - 4) * (3 - 2 * (t - 4))) : 0);
    const r = (t) => (t < 5 ? 28 : Math.max(0, 28 - 56 * (t - 5))), v = 60 / 3.6;
    const steer = (t) => (Math.atan((-v * Math.tan(beta(t) * RAD) + 1.42 * r(t) * RAD) / v) + r(t) * RAD * v * 0.005) * RATIO / RAD;
    // (a straight first: a slide within 3 s of the jump in the clock after the corners is doubtful, T416)
    drive(s, 56000, 4, { kmh: 60, yawSign: q[0], latSign: q[1], r: () => 0, beta: () => 0, steer: () => 0 });
    const off = drive(s, 60000, 8, { kmh: 60, yawSign: q[0], latSign: q[1], beta: beta, r: r, steer: steer, check: true });
    assert(off < 8, 'off by ' + off);
    assert.strictEqual(s.list.length, 1);
    const sl = s.list[0];
    assert(Math.abs(sl.peak - 30) <= 7, 'peak ' + sl.peak); assert(sl.left); assert(!sl.spin); assert(sl.secs > 3 && sl.secs < 6, 'secs ' + sl.secs); assert(sl.points > 50);
    assert.strictEqual(s.best, sl);
}));

/** A slow drift on a wet road: the nose 15 degrees in, counter-steered, at sideways g low enough to pass for a corner. */
const wetDrift = (s, t0, secs, o) => {
    const v = 30 / 3.6, b = 15, r = 15;
    const beta = (t) => b * Math.min(1, t), steer = (t) => (Math.atan((-v * Math.tan(beta(t) * RAD) + 1.42 * r * RAD) / v) + r * RAD * v * 0.0062) * RATIO / RAD;
    return drive(s, t0, secs, Object.assign({ kmh: 30, beta: beta, r: () => r, steer: steer }, o));
};
test('a drift does not turn a saved yaw direction round (F300)', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    wetDrift(s, 0, 8);
    assert.strictEqual(s.learned().yaw, 1, 'counter-steer voted the sign round');
    assert.strictEqual(s.learned().lat, 1);
    // and ordinary corners afterwards still read as no slide
    const worst = corners(s, 10000, { check: true });
    assert(worst < 2.5, 'off by ' + worst); assert.strictEqual(s.list.filter((q) => !q.spin && q.secs > 1).length, 1, 'only the drift itself');
});
test('a drift before the directions are known does not teach them backwards (F300)', () => {
    const s = new Slide();
    wetDrift(s, 0, 8);
    assert.notStrictEqual(s.learned().yaw, -1, 'counter-steer taught the wrong sign');
    corners(s, 10000, {});
    assert.strictEqual(s.learned().yaw, 1);
});

test('a quiet signal is gone only after 2 s through a change of turn, and back with its next value (F302)', () => {
    const q = new Quiet();
    assert(!q.gone(1e6), 'never seen: not judged');
    q.seen(1000); [12, 12.5, 11.8].forEach((r) => q.yaw(r));
    assert(!q.gone(9000), 'a steady corner, however long');
    q.yaw(2);
    assert(!q.gone(2900), 'not before 2 s'); assert(q.gone(3100));
    q.seen(3200); assert(!q.gone(9000), 'arrived again');
});

test('the yaw sensor\'s own error is learned while standing', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    for (let t = 0; t < 10000; t += 50) s.feed(t, { speed: 0, yaw: 1.2, gLat: 0.01, steer: 0 });
    assert(Math.abs(s.bias - 1.2) < 0.05);
    const worst = drive(s, 10000, 10, { kmh: 100, bias: 1.2, r: () => 0, beta: () => 0, steer: () => 0, check: true });
    assert(worst < 0.5, 'off by ' + worst);
});

test('a g sensor that reads 0.6 g while standing', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    for (let t = 0; t < 10000; t += 50) s.feed(t, { speed: 0, yaw: 0, gLat: 0.6, steer: 0 });
    for (let t = 10000; t < 20000; t += 50) s.feed(t, { speed: 80, yaw: 0, gLat: 0.6, steer: 0 });
    assert(Math.abs(s.now.angle) < 0.5, 'now ' + s.now.angle); assert.strictEqual(s.list.length, 0);
});

test('a long slide with a sensor that is a little off does not wander away', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } }), v = 50 / 3.6, b = 35, r = 30;
    const beta = (t) => b * Math.min(1, t), steer = (t) => (Math.atan((-v * Math.tan(beta(t) * RAD) + 1.42 * r * RAD) / v) + r * RAD * v * 0.0062) * RATIO / RAD;
    drive(s, 0, 30, { kmh: 50, bias: 0.7, beta: beta, r: () => r, steer: steer });
    assert(Math.abs(s.now.angle - b) < 7, 'now ' + s.now.angle);
    assert(s.now.counter > 10); assert(s.live && s.live.secs > 25);
});

test('a missing signal shows nothing instead of an old angle', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    s.feed(0, { speed: 50, yaw: 0, gLat: 0, steer: 0 }); s.feed(50, { speed: 50, yaw: 0, gLat: 0, steer: 0 });
    assert(s.now);
    s.feed(100, { speed: 50, yaw: undefined, gLat: 0, steer: 0 });
    assert.strictEqual(s.now, null);
});

test('wheel speeds: the scale from straight steady driving at different speeds, not from one speed or spinning wheels', () => {
    const s = new Slide(), raw = (kmh, k) => ({ FL: kmh / 0.0625, FR: kmh / 0.0625, RL: kmh * (k || 1) / 0.0625, RR: kmh * (k || 1) / 0.0625 });
    let t = 0;
    for (let i = 0; i < 300; i++) s.feed(t += 50, { speed: 60, steer: 0, gLat: 0, wheels: raw(60) });
    assert.strictEqual(s.wheels(raw(60)), null, 'one speed proves no scale');
    for (let i = 0; i < 300; i++) s.feed(t += 50, { speed: 40 + i / 4, steer: 0, gLat: 0, wheels: raw(40 + i / 4) });
    assert(Math.abs(s.wheels(raw(100)).FL - 100) < 0.5);
    assert(Math.abs(s.wheels(raw(50, 1.4)).RL - 70) < 0.5);
    const o = new Slide();
    for (let i = 0; i < 400; i++) o.feed(t += 50, { speed: 30 + i / 4, steer: 0, gLat: 0, wheels: { FL: 1000, FR: 1000, RL: 1000, RR: 1000 } });
    assert.strictEqual(o.wheels(raw(50)), null, 'a number that does not follow the speed is no wheel speed');
    // a count from the middle with its bytes swapped: 65407 on every wheel while the car stands
    const swap = (x) => ((x & 0xFF) << 8) | (x >> 8), odd = (kmh) => { const n = swap(32767 + Math.round(kmh * 16)); return { FL: n, FR: n, RL: n, RR: n }; };
    assert.strictEqual(odd(0).FL, 65407);
    const c = new Slide();
    for (let i = 0; i < 400; i++) c.feed(t += 50, { speed: 30 + i / 4, steer: 0, gLat: 0, wheels: odd(30 + i / 4) });
    assert.strictEqual(c.wheels(odd(0)).FL, 0, 'standing is 0, not a speed');
    assert(Math.abs(c.wheels(odd(90)).RR - 90) < 0.5);
    assert(Math.abs(new Slide({ saved: c.learned() }).wheels(odd(90)).RR - 90) < 0.5, 'the form is kept with the scale');
});

test('start lights: five reds, a wait, green; the response split into you and the car', () => {
    const l = new StartLights({ rand: () => 0.5 });
    assert.strictEqual(l.launch(5), null, 'not used: nothing');
    l.arm(1000);
    const lit = [];
    let t = 1000, green = null;
    for (; green === null; t += 50) { l.tick(t, true, 0); if (lit[lit.length - 1] !== l.lit) lit.push(l.lit); if (l.phase === 'go') green = l.greenAt; assert(t < 20000); }
    assert.deepStrictEqual(lit, [0, 1, 2, 3, 4, 5]);
    assert.strictEqual(green, 1000 + 700 + 4 * 800 + 900 + 950);
    l.drawn(green + 30);
    for (; t < green + 1000; t += 50) l.tick(t, true, t >= green + 280 ? 80 : 0);
    const s = l.launch(green + 530);
    assert(Math.abs(s - 0.5) < 1e-9); assert.strictEqual(l.phase, 'done');
    assert(l.result.you >= 0.25 && l.result.you <= 0.31, 'you ' + l.result.you); assert(Math.abs(l.result.you + l.result.car - s) < 1e-9);
});

test('start lights: too early, never left, on the gas before the green, cancelled when the car is moved', () => {
    const l = new StartLights({ rand: () => 0 });
    l.arm(0); l.tick(3000, true, 0);
    assert.strictEqual(l.launch(4300), null); assert.strictEqual(l.phase, 'count');     // (too early only from one foot, T478)
    l.tick(4350, false, 0, { dist: 0.4, speed: 3 }); assert.strictEqual(l.phase, 'early'); assert(Math.abs(l.result.early - 0.5) < 1e-9);
    l.arm(0); l.tick(4850, true, 0); l.tick(14000, true, 0); assert.strictEqual(l.phase, 'go'); l.tick(35000, true, 0); assert.strictEqual(l.phase, 'missed');     // (30 s, I418)
    l.arm(0); l.tick(4850, true, 60); l.tick(4900, true, 60);
    assert(Math.abs(l.launch(5000) - 0.2) < 1e-9); assert.strictEqual(l.result.you, null);
    l.arm(0); l.tick(2000, false, 0); assert.strictEqual(l.phase, 'off');
});

/** Samples straight into the scoring: angle(t) in degrees at a steady speed, every 50 ms. */
function score(s, t0, secs, kmh, angle) {
    for (let t = 0; t < secs * 1000; t += 50) {
        const a = angle(t / 1000);
        s.now = { angle: a, front: 2, rear: Math.abs(a), counter: 0, turn: 0, road: 0, steady: 0, g: 0.5 };
        s._slide(t0 + t, 0.05, kmh, a); s._tape(t0 + t, kmh);
    }
}
test('points: degrees times metres, the multiplier a step every 60 m, up to x5', () => {
    const s = new Slide();
    // 20 degrees at 10 m/s: 2 s are 20 m, 400 points, no bonus yet
    score(s, 1000, 2.05, 36, () => 20);
    assert(Math.abs(s.live.points - 400) < 1, 'points ' + s.live.points); assert.strictEqual(s.live.mult, 1);
    score(s, 3050, 4.5, 36, () => 20);
    assert.strictEqual(s.live.mult, 2, 'past 60 m');
    score(s, 7550, 60, 36, () => 20);
    assert.strictEqual(s.live.mult, MULT_MAX);
    assert.deepStrictEqual(s.events.filter((e) => e.kind === 'step').slice(-1)[0].text, 'x' + MULT_MAX);
});

test('a change of side goes on with the slide, a straight moment too, two seconds straight end it', () => {
    const s = new Slide();
    score(s, 1000, 2, 36, () => 25); score(s, 3000, 1, 36, () => 0); score(s, 4000, 2, 36, () => -25);
    assert(s.live, 'one slide'); assert.strictEqual(s.live.links, 1);
    score(s, 6000, 2, 36, () => 0);
    assert.strictEqual(s.live, null); assert.strictEqual(s.list.length, 1); assert.strictEqual(s.list[0].links, 1);
    assert(s.list[0].secs > 4.8 && s.list[0].secs < 5.2, 'without the straight end: ' + s.list[0].secs);
});

test('a spin gets nothing and is never the best', () => {
    const s = new Slide();
    score(s, 1000, 3, 50, (t) => 20 + t * 40);
    assert.strictEqual(s.list.length, 1); assert(s.list[0].spin); assert.strictEqual(s.list[0].points, 0); assert.strictEqual(s.best, null);
    assert.strictEqual(s.events.filter((e) => e.kind === 'spin').length, 1);
    score(s, 4000, 1, 50, () => 0); score(s, 5000, 2, 50, () => 25); score(s, 7000, 2, 50, () => 0);
    assert.strictEqual(s.list.length, 2, 'straight again: the next slide counts'); assert.strictEqual(s.best, s.list[1]);
});

test('slides from before the multiplier count ten times, once', () => {
    const s = new Slide({ list: [{ at: 1, peak: 30, points: 120 }] });
    assert.strictEqual(s.list[0].points, 1200);
    assert.strictEqual(new Slide({ list: s.list }).list[0].points, 1200);
});

test('tapes: the newest 8 and the best 4 stay, with the second before the slide, and read between two rows', () => {
    const s = new Slide();
    let t = 1000;
    for (let i = 0; i < 16; i++) { score(s, t, 1.5, 36, () => 0); score(s, t + 1500, i < 4 ? 6 : 1.5, 36, () => 30); t += 10000; score(s, t - 2500, 2, 36, () => 0); }
    assert.strictEqual(s.list.length, 16); assert.strictEqual(s.tapes.length, 12);
    const first = s.tapes[0], q = tapeAt(first, 1025);
    assert.strictEqual(first.at, s.list[0].at); assert(first.rows[0][0] <= -900, 'starts before: ' + first.rows[0][0]);
    assert(Math.abs(q.angle - 30) < 0.1); assert(Math.abs(q.kmh - 36) < 0.1); assert(q.points > tapeAt(first, 500).points);
    const again = new Slide({ list: s.list, tapes: JSON.parse(JSON.stringify(s.tapes)) });
    assert.deepStrictEqual(again.tape(first.at), first);
    assert.deepStrictEqual(new Slide({ tapes: [null, { at: 1 }, { at: 2, rows: [] }] }).tapes, [], 'a broken file is no tape');
});

test('a waggle of the nose across 10 degrees is no change of side (F246)', () => {
    const s = new Slide();
    // 14 degrees each way, 1.6 s a swing: each side passes 10 degrees for well under half a second
    score(s, 1000, 6.4, 50, (t) => 14 * Math.sin(2 * Math.PI * t / 1.6));
    assert(s.live, 'still one slide'); assert.strictEqual(s.live.links, 0, 'paid ' + s.live.links + ' changes');
    assert.strictEqual(s.events.filter((e) => e.kind === 'bonus' && e.text === 'Change of side').length, 0);
    // a real one: the side left held for a second
    score(s, 7400, 1, 50, () => 25); score(s, 8400, 1, 50, () => -25);
    assert.strictEqual(s.live.links, 1);
});

test('a turn rate at the end of its scale ends the slide as a spin (F246)', () => {
    [163.835, -163.84].forEach((top) => {
        const s = new Slide({ saved: { yaw: 1, lat: 1 } }), v = 60 / 3.6, way = Math.sign(top);
        const beta = (t) => way * 30 * Math.min(1, t), r = (t) => (t < 3 ? way * 28 : top);
        const steer = (t) => (Math.atan((-v * Math.tan(beta(t) * RAD) + 1.42 * way * 28 * RAD) / v) + way * 28 * RAD * v * 0.0062) * RATIO / RAD;
        drive(s, 0, 2.9, { kmh: 60, beta: beta, r: r, steer: steer });
        assert(s.live, 'a slide before it (' + top + ')');
        drive(s, 2900, 1, { kmh: 60, beta: beta, r: (t) => r(t + 2.9), steer: steer });
        assert.strictEqual(s.live, null);
        assert.strictEqual(s.list.length, 1); assert(s.list[0].spin, 'not a spin (' + top + ')'); assert.strictEqual(s.list[0].points, 0);
    });
});

test('straight driving with a noisy, biased yaw and g sensor and a wavering steering wheel shows no slide (F246)', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    let worst = 0;
    for (let t = 0; t < 60000; t += 20) {
        s.feed(t, { speed: 80 + 2 * rnd(), yaw: 0.8 + 3 * rnd(), gLat: 0.02 + 0.06 * rnd(), steer: 4 * rnd() });
        if (s.now && t > 2000) worst = Math.max(worst, Math.abs(s.now.angle));
    }
    assert(worst < 5, 'angle up to ' + worst); assert.strictEqual(s.list.length, 0); assert.strictEqual(s.live, null);
});

/**
 * T416: 4 s straight at 60 km/h, then a 30 degree slide to the left of about 5 s (as the first test), with the turn rate
 * arriving at yawAt(ms); gapAt: ms after the straight with no sample at all for 400 ms (the app held up).
 */
function doubtRun(yawAt, gapAt) {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } }), v = 60 / 3.6;
    drive(s, 0, 4, { kmh: 60, r: () => 0, beta: () => 0, steer: () => 0, yawAt: yawAt });
    const t1 = 4000 + (gapAt ? 400 : 0);
    const beta = (t) => (t < 1 ? 30 * t * t * (3 - 2 * t) : t < 4 ? 30 : t < 5 ? 30 * (1 - (t - 4) * (t - 4) * (3 - 2 * (t - 4))) : 0);
    const r = (t) => (t < 5 ? 28 : Math.max(0, 28 - 56 * (t - 5)));
    const steer = (t) => (Math.atan((-v * Math.tan(beta(t) * RAD) + 1.42 * r(t) * RAD) / v) + r(t) * RAD * v * 0.005) * RATIO / RAD;
    drive(s, t1, 8, { kmh: 60, beta: beta, r: r, steer: steer, yawAt: yawAt });
    assert.strictEqual(s.list.length, 1, 'one slide');
    return s;
}
const every = (n) => (ms) => Math.floor(ms / n) * n;
test('T416: a slide with a hole in the turn rate, an app held up just before, or too few samples is never a best', () => {
    // 20 a second throughout: trusted, the best
    let s = doubtRun(every(50));
    assert.strictEqual(s.list[0].doubt, undefined); assert.strictEqual(s.best, s.list[0]);
    // 400 ms without a turn rate in the middle of the slide
    s = doubtRun((ms) => (ms >= 6000 && ms < 6400 ? 5950 : every(50)(ms)));
    assert.deepStrictEqual(s.list[0].doubt, ['gap']); assert.strictEqual(s.best, null);
    const end = s.events.filter((e) => e.kind === 'end')[0];
    assert.strictEqual(end.slide.record, false); assert.deepStrictEqual(end.slide.doubt, ['gap']);
    assert(s.list[0].points > 50, 'it keeps its points');
    // the same hole on the straight before: a car that sends it only when it changes is not doubted for that
    s = doubtRun((ms) => (ms >= 2000 && ms < 2400 ? 1950 : every(50)(ms)));
    assert.strictEqual(s.list[0].doubt, undefined);
    // no sample at all for 400 ms right before the slide (the app held up)
    s = doubtRun(every(50), true);
    assert.deepStrictEqual(s.list[0].doubt, ['gap']);
    // 5 a second in the slide, from 20 a second before: few samples (each wait 200 ms, no hole)
    s = doubtRun((ms) => (ms < 4000 ? every(50)(ms) : every(200)(ms)));
    assert(s.usual > 15 && s.usual < 21, 'usual ' + s.usual);     // (the seconds after the slide at 5 bring it down a little)
    assert.deepStrictEqual(s.list[0].doubt, ['rate']); assert.strictEqual(s.best, null);
    // a car that always sends 5 a second is not doubted for it
    s = doubtRun(every(200));
    assert.strictEqual(s.list[0].doubt, undefined); assert.strictEqual(s.best, s.list[0]);
    // an older doubtful slide in the list is not the best either, and the page names why
    const kept = new Slide({ list: [{ v: 2, at: 1, peak: 30, points: 9000, doubt: ['rate'] }, { v: 2, at: 2, peak: 20, points: 500 }] });
    assert.strictEqual(kept.best.at, 2);
    assert.strictEqual(DOUBT.gap, 'data gap'); assert.strictEqual(DOUBT.rate, 'few samples');
});

/** Gentle corners at 30 km/h on a car whose steering ratio is k, its wheel off by zero degrees; way: both, or 1 left only. */
const slowCorners = (s, t0, secs, k, o) => {
    const p = o || {}, r = (t) => (p.way === 1 ? 15 * Math.abs(Math.sin(t / 1.5)) : 15 * Math.sin(t / 1.5));
    return drive(s, t0, secs, { kmh: 30, r: r, beta: (t) => grip(r(t), 30).beta, steer: (t) => grip(r(t), 30).steer / RATIO * k + (p.zero || 0), check: p.check });
};
test('T415: the steering ratio is learned from gentle corners both ways, kept, and its wheel offset cancels', () => {
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    assert.strictEqual(s.ratio, RATIO); assert.strictEqual(s.learned().ratio, null);
    slowCorners(s, 0, 90, 12, { zero: 2 });
    assert(s.learned().ratio, 'not learned'); assert(Math.abs(s.ratio / 12 - 1) < 0.03, 'ratio ' + s.ratio);
    assert.strictEqual(new Slide({ saved: s.learned() }).ratio, s.ratio, 'kept');
    const worst = slowCorners(s, 100000, 24, 12, { zero: 2, check: true });
    assert(worst < 2.5, 'off by ' + worst); assert.strictEqual(s.list.length, 0, 'no slide');
});
test('T415: corners one way only, a slide, or a saved ratio out of range teach no ratio', () => {
    const one = new Slide({ saved: { yaw: 1, lat: 1 } });
    slowCorners(one, 0, 90, 12, { way: 1 });
    assert.strictEqual(one.learned().ratio, null); assert.strictEqual(one.ratio, RATIO);
    const kept = new Slide({ saved: { yaw: 1, lat: 1, ratio: 14 } });
    wetDrift(kept, 0, 30);
    assert.strictEqual(kept.ratio, 14, 'a drift moved it');
    assert.strictEqual(kept.steerRatio.moments.length, 0, 'a drift gave a moment');
    assert.strictEqual(new Slide({ saved: { yaw: 1, lat: 1, ratio: 40 } }).ratio, RATIO);
});

test('T415: the yaw sensor\'s zero is trimmed on a straight, a sloped one too, not by a long gentle bend, not from far off', () => {
    let seed = 11;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    // the app started on the move: no stop to read the zero, the sensor reads 0.6 degrees a second too much
    const s = new Slide({ saved: { yaw: 1, lat: 1 } });
    for (let t = 0; t < 120000; t += 20) s.feed(t, { speed: 100 + rnd(), yaw: 0.6 + 0.6 * rnd(), gLat: 0.02 * rnd(), steer: 2 * rnd() });
    assert(Math.abs(s.bias - 0.6) < 0.08, 'bias ' + s.bias);
    const worst = drive(s, 120000, 10, { kmh: 100, bias: 0.6, r: () => 0, beta: () => 0, steer: () => 0, check: true });
    assert(worst < 0.5, 'off by ' + worst);
    // a road that slopes 2.5 % to its edge: the g sensor reads 0.025 g on the straight, the zero is still the sensor's
    const slope = new Slide({ saved: { yaw: 1, lat: 1 } });
    for (let t = 0; t < 120000; t += 20) slope.feed(t, { speed: 100, yaw: -0.4 + 0.4 * rnd(), gLat: 0.025 + 0.01 * rnd(), steer: 1 });
    assert(Math.abs(slope.bias + 0.4) < 0.06, 'bias ' + slope.bias);
    // a motorway bend of 0.8 degrees a second for a minute: a true turn, its g says so, the zero stays
    const bend = new Slide({ saved: { yaw: 1, lat: 1 } }), g = grip(0.8, 90);
    drive(bend, 0, 60, { kmh: 90, r: () => 0.8, beta: () => g.beta, steer: () => g.steer });
    assert(Math.abs(bend.bias) < 0.05, 'bias ' + bend.bias);
    // 2 degrees a second off is more than a trim: left for the next stop
    const far = new Slide({ saved: { yaw: 1, lat: 1 } });
    drive(far, 0, 20, { kmh: 100, bias: 2, r: () => 0, beta: () => 0, steer: () => 0 });
    assert.strictEqual(far.bias, 0);
    // in a slide nothing is trimmed
    const slid = new Slide({ saved: { yaw: 1, lat: 1 } });
    wetDrift(slid, 0, 10);
    assert.strictEqual(slid.bias, 0);
});

test('the grades climb with the points', () => {
    assert.deepStrictEqual([0, 2500, 8000, 20000, 45000].map((p) => gradeOf(p).stars), [1, 2, 3, 4, 5]);
});

process.exit(failed ? 1 : 0);
