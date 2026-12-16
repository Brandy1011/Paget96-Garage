// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog rolling times (T117, apps/p96_datalog/rolling.js): 100 to 200 and 200 to 250 km/h from any pull, both ends
// placed between samples, no count on a lift, a brake, a pedal off full throttle or a gap, a gear change allowed,
// the road's grade and the flat road time (T283), kept in a file; the Rolling view of the Runs page.
//   node tests/p96_datalog_rolling.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const RL = require(path.join(APP, 'rolling'));

/** Accelerate at acc m/s² from v0 to v1 km/h, samples every step ms; pedal(t, v) gives the pedal; returns the end time. */
function pull(r, t, v0, v1, acc, step, pedal, g) {
    let v = v0;
    while (v <= v1) { r.sample(t, v, pedal ? pedal(t, v) : 100, g); v += acc * 3.6 * step / 1000; t += step; }
    return t;
}

{
    const r = new RL.RollLog({});
    // 4 m/s² from 90 to 260 km/h: 100 to 200 km/h is 27.78 m/s in 6.94 s, 200 to 250 is 13.89 m/s in 3.47 s
    pull(r, 1000, 90, 260, 4, 50);
    assert.strictEqual(r.times.length, 2, JSON.stringify(r.times));
    const a = r.best(100, 200), b = r.best(200, 250);
    assert(a && Math.abs(a.time - 6.94) < 0.02, JSON.stringify(a));
    assert(b && Math.abs(b.time - 3.47) < 0.02, JSON.stringify(b));
    assert.strictEqual(a.pedal, true);
    console.log('ok   a pull through 100 to 200 and 200 to 250 km/h is timed, both ends placed between samples');
}
{
    // miles: 60 to 130 and 100 to 150 mph
    const w = RL.windows(true);
    assert(Math.abs(w[0][0] - 96.56) < 0.01 && Math.abs(w[1][1] - 241.4) < 0.1, JSON.stringify(w));
    const r = new RL.RollLog({ windows: () => RL.windows(true) });
    pull(r, 1000, 90, 245, 4, 50);
    assert.strictEqual(r.times.length, 2);
    assert(r.best(w[0][0], w[0][1]) && !r.best(100, 200));
    console.log('ok   in miles the windows are 60 to 130 and 100 to 150 mph');
}
{
    // a lift: the speed falls 3 km/h half way, no time; a short dip of the pedal (a gear change) is allowed
    const lift = new RL.RollLog({});
    let t = pull(lift, 1000, 90, 150, 4, 50);
    for (let v = 150; v > 146; v -= 0.5) { lift.sample(t, v, 0); t += 50; }
    pull(lift, t, 146, 210, 4, 50);
    assert(!lift.best(100, 200), 'a lift ends the try');
    const shift = new RL.RollLog({});
    pull(shift, 1000, 90, 210, 4, 50, (tt, v) => (v > 150 && v < 152 ? 20 : 100));
    assert(shift.best(100, 200), 'a gear change is allowed');
    const off = new RL.RollLog({});
    pull(off, 1000, 90, 210, 4, 50, (tt, v) => (v > 150 && v < 180 ? 60 : 100));
    assert(!off.best(100, 200), 'a part throttle stretch of seconds ends the try');
    const notRead = new RL.RollLog({});
    pull(notRead, 1000, 90, 210, 4, 50, () => undefined);
    assert(notRead.best(100, 200) && notRead.best(100, 200).pedal === false, 'without a pedal reading it counts, marked');
    const partStart = new RL.RollLog({});
    pull(partStart, 1000, 90, 210, 4, 50, () => 50);
    assert(!partStart.best(100, 200), 'not at full throttle: no try');
    const slow = new RL.RollLog({});
    pull(slow, 1000, 90, 210, 0.9, 50);
    assert(!slow.best(100, 200), 'over 30 s: no time');
    const gap = new RL.RollLog({});
    t = pull(gap, 1000, 90, 150, 4, 50);
    pull(gap, t + 1500, 151, 210, 4, 50);
    assert(!gap.best(100, 200), 'a gap of a second or more ends the try');
    console.log('ok   a lift, a part throttle stretch, a slow pull or a gap is no time; a gear change and a pedal not read are');
}
{
    // 3 % downhill at 4 m/s²: the sensor feels the car's own push less the hill (minus 0.03 g); on a flat road slower
    const r = new RL.RollLog({});
    pull(r, 1000, 90, 210, 4, 50, null, (4 - 9.80665 * 0.03) / 9.80665);
    const a = r.best(100, 200);
    assert(a && Math.abs(a.grade + 0.03) < 0.002, JSON.stringify(a));
    assert(a.flatTime > a.time && Math.abs(a.flatTime - 27.78 / (4 - 0.294)) < 0.05, JSON.stringify(a));
    assert(!r.best(100, 200, 2), 'past the Downhill runs limit no best');
    assert(r.best(100, 200, 4), 'under the limit it counts');
    assert.strictEqual(RL.flat(100, 200, 7, 0.001), null);
    console.log('ok   a pull gets its road grade and its time on a flat road; downhill past the limit is no best (T283)');
}
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96rolling-')), file = path.join(dir, 'datalog_rolling.json');
    const r = new RL.RollLog({ file });
    pull(r, 1000, 90, 260, 4, 50);
    const again = new RL.RollLog({ file });
    assert.strictEqual(again.times.length, 2);
    fs.writeFileSync(file, 'not json');
    assert.strictEqual(new RL.RollLog({ file }).times.length, 0, 'a broken file is none');
    console.log('ok   the times are kept in the file, a broken file is none');
}
{
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    let t = 7000000;
    m.tick(t);
    for (let v = 90; v <= 205; v += 0.72) { m.live.speed = v; m.carSample(t, { speed: v, pedal: 100, gLong: 0.4 }); t += 50; }
    m.tick(t);
    assert(m.rolls().best(100, 200), 'the car\'s pull is timed');
    m.ui.page = 'Runs'; m.ui.runsView = 'rolling';
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
    P.draw(r, m, 1);
    assert(out.some((s) => /^Last pull: /.test(s)) && out.some((s) => s === '100 to 200 km/h') && out.some((s) => /^Best 200 to 250 km\/h/.test(s)), 'the Rolling view: ' + out.join(' | '));
    console.log('ok   the Rolling view of the Runs page shows the last pull and the best (T117)');
}
process.exit(0);
