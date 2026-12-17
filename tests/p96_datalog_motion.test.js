// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Dyno curve from the car's motion (T125, T548, apps/p96_datalog/dyno.js motion): wheel power from the wheel
// speed's change with the spinning parts of the gear, the grade from the cruise before, rolling and air at the outside
// air's density; the engine figure with the drivetrain loss; never made without the car's weight, a speed or a grade;
// the Dyno page switches between the two curves.   node tests/p96_datalog_motion.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const DY = require(path.join(APP, 'dyno'));
const M = require(path.join(APP, 'maths'));
const G = M.G;

/** A car of mass kg pulling wheelKW at the wheels in one gear (rpm = 40 x km/h) up a road of grade, at 20 Hz. */
function drive(opts) {
    const mass = opts.mass, kw = opts.kw, grade = opts.grade, rho = DY.density(20, 101.3), cda = DY.BODY.saloon;
    const k = 40, overall = k * (2 * Math.PI * 0.33 * 3.6) / 60, delta = 1.04 + 0.0025 * overall * overall;
    const log = new DY.PullLog({ air: () => ({ outside: 20, kPa: 101.3 }) });
    let t = 1000, v = 60;
    // the cruise before: 3 s at an even speed, the sensor feels only the grade
    for (let i = 0; i < 60; i++) { log.feed(t, { rpm: v * k, torque: 60, gear: 3, pedal: 10, speed: v, gLong: grade }); t += 50; }
    while (v * k < 6400) {
        const ms = v / 3.6, f = kw * 1000 / ms - mass * G * (grade + 0.013) - 0.5 * rho * cda * ms * ms, a = f / (mass * delta);
        log.feed(t, { rpm: v * k, torque: 400, gear: 3, pedal: 100, speed: v, gLong: a / G + grade });
        v += a * 3.6 * 0.05; t += 50;
    }
    log.feed(t, { rpm: v * k, torque: 50, gear: 3, pedal: 0, speed: v, gLong: 0 });
    return log.last;
}

{
    const pull = drive({ mass: 1600, kw: 200, grade: 0.02 });
    assert(pull && Array.isArray(pull.v) && pull.v.length === pull.rpm.length, 'the pull keeps its speeds');
    assert(Math.abs(pull.grade - 0.02) < 0.003 && pull.gradeFrom === 'before', 'the grade from the cruise before: ' + pull.grade + ' ' + pull.gradeFrom);
    const mo = DY.motion(pull, { mass: 1600, cda: DY.BODY.saloon, loss: 0.15 });
    assert(!mo.why, 'made: ' + JSON.stringify(mo.why));
    const want = 200 / 0.7457;
    const mid = mo.wheel.slice(2, -2);
    mid.forEach((h, i) => assert(Math.abs(h / want - 1) < 0.03, 'wheel power ' + h.toFixed(1) + ' hp at ' + mo.rpm[i + 2] + ' against ' + want.toFixed(1)));
    assert(Math.abs(mo.peakPower.v - mo.peakWheel.v / 0.85) < 0.01, 'the engine figure adds the loss back');
    assert(mo.rhoKnown && Math.abs(mo.rho - 1.204) < 0.01, 'the air density from the outside air and its pressure');
    // torque at the engine from power and rpm
    const i = Math.floor(mo.rpm.length / 2);
    assert(Math.abs(mo.torque[i] - mo.power[i] * 745.7 / (mo.rpm[i] * Math.PI / 30)) < 1e-6);
    // a heavier car set than driven reads more: the weight matters
    const heavy = DY.motion(pull, { mass: 1700, cda: DY.BODY.saloon, loss: 0.15 });
    assert(heavy.peakWheel.v > mo.peakWheel.v * 1.03);
    console.log('ok   the curve from the motion: wheel power within 3 %, the grade from the cruise before, the loss added back (T125, T548)');
}
{
    const pull = drive({ mass: 1600, kw: 200, grade: 0 });
    assert.strictEqual(DY.motion(pull, { mass: 0, cda: 0.62 }).why, 'weight', 'no weight set: none');
    assert.strictEqual(DY.motion(Object.assign({}, pull, { grade: null }), { mass: 1600, cda: 0.62 }).why, 'grade', 'no grade: none, never a guess');
    assert.strictEqual(DY.motion(Object.assign({}, pull, { v: undefined }), { mass: 1600, cda: 0.62 }).why, 'speed', 'an old pull without speeds: none');
    // wheelspin: revs run away from the speed, those samples are left out
    const spin = Object.assign({}, pull, { rpm: pull.rpm.map((r, i) => (i % 3 === 0 ? r * 1.2 : r)) });
    const sp = DY.motion(spin, { mass: 1600, cda: 0.62, loss: 0.15 });
    assert(!sp.why && Math.abs(sp.peakWheel.v / (200 / 0.7457) - 1) < 0.04, 'slipping samples are left out');
    assert.strictEqual(DY.density(null, 100), null);
    assert.strictEqual(DY.gradeBefore([[0, 60, 0.01], [500, 60, 0.01]], 600), null, 'too short a cruise: none');
    console.log('ok   never made without the weight, a speed or the grade; slip left out (T125, T548)');
}
{
    // Settings rows and the Dyno page: the Peak power card switches the sheet; every text fits
    const { Model, APP_ROWS } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    ['carMass', 'carBody', 'driveLoss'].forEach((k) => assert(APP_ROWS.some((r) => r.key === k && r.group === 'Dyno'), k));
    assert.strictEqual(APP_ROWS.filter((r) => r.key === 'carMass')[0].default, 0, 'Off by default');
    const vals = { units: 'metric', carMass: 1600, demo: 'off' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false });
    m.has = (k) => k === 'torque';
    const pull = drive({ mass: 1600, kw: 200, grade: 0.02 });
    m.dyno().pulls.push(pull);
    const draw = (W, H) => {
        m.ui.page = 'Dyno'; m.ui.view = 'main';
        const r = new Recorder(W, H), out = [], bad = [], text = r.text, targets = [];
        r.text = function (s, x, y, size, c, o) {
            const w = text.apply(this, arguments), a = o && o.align, x0 = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
            out.push(String(s));
            if (x0 < -2 || x0 + w > W + 2) bad.push(W + ': "' + s + '"');
            return w;
        };
        const tg = r.target;
        r.target = function (x, y, w, h, fn, key) { targets.push({ fn: fn, key: key }); return tg ? tg.apply(this, arguments) : undefined; };
        P.draw(r, m, 1);
        assert.strictEqual(bad.length, 0, bad.join('\n'));
        return { out: out, targets: targets };
    };
    let d = draw(1920, 720);
    // Power by default: hp, with km/h too (T757)
    assert(d.out.some((s) => /motion \d+ hp, tap/.test(s)), 'the engine sheet names the motion figure: ' + d.out.join(' | '));
    m.ui.dynoSrc = 'motion';
    d = draw(1920, 720);
    assert(d.out.some((s) => /hp at the wheels, \d+ % under it, tap: engine unit/.test(s)), 'the sheet from the motion, the wheel figure: ' + d.out.join(' | '));
    draw(1440, 540);
    vals.carMass = 0;
    m.ui.dynoSrc = 'motion';
    d = draw(1920, 720);
    assert(!d.out.some((s) => /(hp|kW) at the wheels|motion \d+ (hp|kW)/i.test(s)), 'no weight: the engine unit\'s sheet');
    console.log('ok   Settings rows, the Dyno page switches between the two curves, fits (T125)');
}
process.exit(0);
