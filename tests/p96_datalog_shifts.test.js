// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Shifts (T200, apps/p96_datalog/shifts.js, with the shift part of T548): gear ratios learned only under load,
// upshift times from where the revs stop climbing to the new gear's revs, none without load or a ratio; kickdown per
// driving mode with "held the gear", none cold or near a gear change; by gearbox oil; the pull per gear; kept in a
// file; the Shifts page.   node tests/p96_datalog_shifts.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const SH = require(path.join(APP, 'shifts'));

const STEP = 20;
const R = { 2: 60, 3: 42, 4: 32, 6: 20 };          // revs per km/h of each gear

/** Drive ms in a gear at a speed change of dv a step, with these extras; returns [t, v]. */
function drive(s, t, v, gear, ms, x) {
    for (let k = 0; k < ms / STEP; k++) { s.feed(t, Object.assign({ rpm: R[gear] * v, speed: v, gear: gear, torque: 300, gLong: 0.3, gearbox: 80 }, x || {})); t += STEP; v += x && x.dv !== undefined ? x.dv : 0.1; }
    return [t, v];
}
/** An upshift 2 > 3: the revs climb until 60 ms after the gear signal, then fall to the new gear's in 240 ms. */
function upshift(s, t, v, x) {
    let rpm = R[2] * v;
    for (let k = 0; k < 3; k++) { s.feed(t, Object.assign({ rpm: rpm, speed: v, gear: 3, torque: 300, gLong: 0.3, gearbox: 80 }, x || {})); t += STEP; v += 0.05; rpm = R[2] * v; }
    const a = rpm;
    for (let k = 1; k <= 12; k++) { v += 0.05; const b = R[3] * v; s.feed(t, Object.assign({ rpm: a + (b - a) * k / 12, speed: v, gear: 3, torque: 200, gLong: 0.1, gearbox: 80 }, x || {})); t += STEP; }
    return drive(s, t, v, 3, 1000, x);
}

{
    const s = new SH.ShiftLog({});
    let tv = drive(s, 1000, 60, 3, 2000);            // learns 3rd
    tv = drive(s, tv[0], tv[1], 2, 2000);            // a change down, learns 2nd
    assert(Math.abs(s.ratioOf(2) - 60) < 0.5 && Math.abs(s.ratioOf(3) - 42) < 0.5, JSON.stringify(s.ratio));
    tv = upshift(s, tv[0], tv[1]);
    const row = s.view(80).ups.filter((r) => r.ch === '2 > 3')[0];
    assert.strictEqual(row.n, 1, JSON.stringify(s.ups));
    assert(row.last >= 0.2 && row.last <= 0.28, JSON.stringify(row));
    assert.strictEqual(s.view(80).oil[2].n, 1, 'counted at 80 °C');
    // a coast (no load) teaches no ratio and times no upshift
    const c = new SH.ShiftLog({});
    drive(c, 1000, 60, 3, 2000, { torque: 20, gLong: -0.05, dv: -0.05 });
    assert.strictEqual(c.ratioOf(3), null);
    const n = new SH.ShiftLog({});
    tv = drive(n, 1000, 60, 3, 2000); tv = drive(n, tv[0], tv[1], 2, 2000, { torque: 40, gLong: 0.02 });
    upshift(n, tv[0], tv[1], { torque: 40, gLong: 0.02 });
    assert.strictEqual(n.view(80).ups[1].n, 0, 'no upshift without load');
    // no ratio for the new gear yet: not counted
    const r = new SH.ShiftLog({});
    tv = drive(r, 1000, 40, 2, 2000); upshift(r, tv[0], tv[1]);
    assert.strictEqual(r.view(80).ups[1].n, 1 - 1, 'no ratio of 3rd yet');
    console.log('ok   upshifts under load are timed from the top revs to the new gear\'s revs; ratios learned only under load (T548)');
}
{
    const s = new SH.ShiftLog({});
    for (let i = 0; i < 12; i++) s.ups['2>3'] = (s.ups['2>3'] || []).concat([[i, 0.2 + i * 0.01, 80]]);
    const v = s.view(null);
    assert.strictEqual(v.ups.length, 5, 'six gears shown until a seventh is seen');
    assert.strictEqual(v.ups[1].best, 0.2, 'the quickest tenth');
    assert.strictEqual(v.ups[1].avg, 0.26);
    assert.strictEqual(SH.bestTenth([0.3, 0.2]), null, 'under ten: no best 10 %');
    assert.deepStrictEqual(v.kick.map((k) => k.mode), ['Eco Pro', 'Comfort', 'Sport', 'Sport+']);
    assert.strictEqual(SH.modeName('SPORT'), 'Sport'); assert.strictEqual(SH.modeName(2), 'Sport+'); assert.strictEqual(SH.modeName(4), 'Comfort');
    assert.strictEqual(SH.modeName('ECO_PRO'), 'Eco Pro'); assert.strictEqual(SH.modeName(null), null);
    console.log('ok   average, best 10 % from ten on, the rows, the driving mode names');
}
/** Cruise in 6th, the foot down, the gear (to or not) and the torque rising in 400 ms; returns the log. */
function kick(opts) {
    const s = new SH.ShiftLog({});
    let t = 1000;
    // the most torque seen at 3 000 to 4 000 rpm: 400 Nm
    for (let rpm = 3000; rpm < 4000; rpm += 50) { s.feed(t, { rpm: rpm, speed: 100, gear: 4, torque: 400, gearbox: opts.oil }); t += STEP; }
    for (let k = 0; k < 150; k++) { s.feed(t, { rpm: 2000, speed: 100, gear: 6, torque: 80, pedal: 20, gearbox: opts.oil, mode: opts.mode }); t += STEP; }
    if (opts.nearShift) { s.feed(t, { rpm: 2600, speed: 100, gear: 5, torque: 80, pedal: 20, gearbox: opts.oil }); t += STEP; }
    for (let k = 0; k <= 30; k++) {
        const g = opts.to && k >= 15 ? opts.to : opts.nearShift ? 5 : 6, rpm = g === 6 ? 2000 : 3200;
        s.feed(t, { rpm: rpm, speed: 100, gear: g, torque: 80 + Math.min(1, k / 20) * 320, pedal: 100, gearbox: opts.oil, mode: opts.mode });
        t += STEP;
    }
    return s;
}
{
    const sport = kick({ oil: 80, mode: 'SPORT', to: 4 }).view(80).kick.filter((k) => k.mode === 'Sport')[0];
    assert.strictEqual(sport.n, 1, JSON.stringify(sport));
    // 85 % of 400 Nm is 340: (340 - 80) / 320 of 400 ms
    assert(Math.abs(sport.avg - 0.32) <= 0.03, JSON.stringify(sport));
    const held = kick({ oil: 80, mode: 4 }).view(80).kick.filter((k) => k.mode === 'Comfort')[0];
    assert(held.n === 0 && held.held === 1, JSON.stringify(held));
    const cold = kick({ oil: 30, mode: 'SPORT', to: 4 }).view(30).kick;
    assert(cold.every((k) => !k.n && !k.held), 'a cold gearbox: none');
    const near = kick({ oil: 80, mode: 'SPORT', to: 4, nearShift: true }).view(80).kick;
    assert(near.every((k) => !k.n && !k.held), 'near a gear change: none');
    const unknown = kick({ oil: 80, to: 4 }).view(80).kick.filter((k) => k.mode === 'Mode not known')[0];
    assert(unknown && unknown.n === 1, 'a mode not known gets its own row');
    console.log('ok   a kickdown is timed per driving mode, a held gear counted; none with the oil cold or near a gear change');
}
{
    const s = new SH.ShiftLog({});
    for (let k = 0; k < 100; k++) s.feed(1000 + k * STEP, { rpm: 3100, speed: 80, gear: 3, torque: 350, pedal: 100, gLong: 0.4 });
    const p = s.view(null).pull;
    assert(Math.abs(p[2][4] - 0.4) < 0.01 && p[2][3] === null && p[1][4] === null, JSON.stringify(p[2]));
    const part = new SH.ShiftLog({});
    for (let k = 0; k < 100; k++) part.feed(1000 + k * STEP, { rpm: 3100, speed: 80, gear: 3, torque: 150, pedal: 40, gLong: 0.1 });
    assert(part.view(null).pull[2].every((x) => x === null), 'part throttle: not in the grid');
    console.log('ok   the pull per gear and 250 rpm, at full throttle only');
}
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96shifts-')), file = path.join(dir, 'datalog_shifts.json');
    const s = new SH.ShiftLog({ file });
    let tv = drive(s, 1000, 60, 3, 2000); tv = drive(s, tv[0], tv[1], 2, 2000); upshift(s, tv[0], tv[1]);
    const again = new SH.ShiftLog({ file });
    assert.strictEqual(again.view(80).ups[1].n, 1);
    assert(again.ratioOf(3) !== null, 'the ratios are kept');
    fs.writeFileSync(file, 'not json');
    assert.strictEqual(new SH.ShiftLog({ file }).view(null).ups[1].n, 0, 'a broken file is none');
    console.log('ok   the shifts, ratios and grid are kept in the file, a broken file is none');
}
{
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    let tv = drive(m.realShifts, 1000, 60, 3, 2000); tv = drive(m.realShifts, tv[0], tv[1], 2, 2000); upshift(m.realShifts, tv[0], tv[1]);
    // the model feeds it from the car's samples, the bus pedal when the engine unit's is not read
    const before = m.realShifts.buf.length;
    m.carSample(tv[0] + 5000, { speed: 90, rpm: 3000, gear: 3, torque: 300, pedalBus: 100, gLong: 0.4 });
    assert(m.realShifts.buf.length > 0 && m.realShifts.pull['3'] && m.realShifts.pull['3'][4] === 0.4, 'carSample feeds the Shifts log ' + before);
    m.seen.gear = m.seen.rpm = true; m.ui.page = 'Shifts';
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
    P.draw(r, m, 1);
    assert(out.some((s) => s === 'CHANGE') && out.some((s) => s === '2 > 3') && out.some((s) => /^No kickdown yet/.test(s)), 'the Shifts page: ' + out.join(' | '));
    console.log('ok   the Shifts page shows the upshifts, the kickdowns, the oil bands and the pull per gear (T200)');
}
{
    // a gear guessed from revs and speed (kit car.js gearGuessed) never reaches the Shifts log: a drop in revs is no shift (I323)
    const { Model } = require(path.join(APP, 'model'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    let t = 1000;
    [2, 2, 3, 3, 4].forEach((g) => { t += 500; m.carSample(t, { speed: 60, rpm: 3000, gear: g, gearGuessed: true, torque: 300, gLong: 0.3 }); });
    assert.strictEqual(m.realShifts.gear, null, 'no gear taken from a guess');
    assert.strictEqual(m.realShifts.up, null, 'no upshift started from a guess');
    m.carSample(t + 500, { speed: 60, rpm: 3000, gear: 4, torque: 300, gLong: 0.3 });
    assert.strictEqual(m.realShifts.gear, 4, 'a gear the car names is taken');
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/m\.carSample\(t, \{[^}]*gearGuessed: !!d\.gearGuessed/.test(src), 'main.js says when the gear is a guess');
    console.log('ok   a guessed gear never times a shift (I323)');
}
process.exit(0);
