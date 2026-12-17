// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Dyno baseline (T125, I111): a pinned pull is kept in the dyno file apart from the last 20, drawn faint
// behind the shown pull with the gain at the peaks, a second tap unpins it.   node tests/p96_datalog_baseline.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const DY = require(path.join(APP, 'dyno'));

/** A pull in 3rd gear from 2 000 to 6 000 rpm at nm torque, starting at t0. */
function pull(log, t0, nm) {
    let t = t0;
    for (let r = 2000; r <= 6000; r += 50) { log.feed(t, { rpm: r, torque: nm, gear: 3, pedal: 100, speed: r / 40 }); t += 50; }
    log.feed(t, { rpm: 6000, torque: 20, gear: 3, pedal: 0, speed: 150 });
    return log.last;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96dyno-'));
const file = path.join(dir, 'datalog_dyno.json');
{
    const log = new DY.PullLog({ file: file });
    const a = pull(log, 1000, 400);
    log.pin(a);
    for (let i = 0; i < 25; i++) pull(log, 100000 + i * 10000, 420);
    assert.strictEqual(log.pulls.length, 20, 'the last 20 pulls kept');
    assert(log.pulls.indexOf(a) < 0, 'the pinned pull is pushed out of the list');
    const again = new DY.PullLog({ file: file });
    assert(again.base && again.base.at === a.at, 'the baseline is read back from the file');
    again.pin(null);
    assert.strictEqual(new DY.PullLog({ file: file }).base, null, 'unpinned in the file');
    console.log('ok   the baseline is kept apart from the last 20 pulls and in the file (T125)');
}
{
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric', demo: 'off' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false });
    m.has = (k) => k === 'torque';
    const d = m.dyno();
    const old = pull(d, 1000, 400), cur = pull(d, 60000, 420);
    m.lastT = 70000;
    const draw = (W, H) => {
        m.ui.page = 'Dyno'; m.ui.view = 'main';
        const r = new Recorder(W, H), out = [], bad = [], text = r.text;
        r.text = function (s, x) {
            const w = text.apply(this, arguments), o = arguments[5], a = o && o.align, x0 = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
            out.push(String(s));
            if (x0 < -2 || x0 + w > W + 2) bad.push(W + ': "' + s + '"');
            return w;
        };
        const tg = r.target, targets = {};
        r.target = function (x, y, w, h, fn, key) { targets[key] = fn; return tg ? tg.apply(this, arguments) : undefined; };
        P.draw(r, m, 1);
        assert.strictEqual(bad.length, 0, bad.join('\n'));
        return { out: out, all: out.join(' | '), pin: Object.keys(targets).filter((k) => /dlpin/.test(k)).map((k) => targets[k])[0] };
    };
    assert.strictEqual(m.shownPull(), cur);
    let r = draw(1920, 720);
    assert(r.pin, 'the pin button');
    assert(!/\((\+|-)\d+\)|\(same\)/.test(r.all), 'no gain without a baseline');
    m.togglePin(old);
    r = draw(1920, 720);
    // Power by default: hp, with km/h too (T757)
    assert(/hp @ [\d ]+ \(\+\d+\)/.test(r.all) && /Nm @ [\d ]+ \(\+20\)/.test(r.all), 'the gain at the peaks: ' + r.all);
    draw(1440, 540);
    // a full screen (more height) has room in the Now card to name the faint curves
    const UI = require(path.join(ROOT, 'lib', 'ui')), hh = UI.hh;
    UI.hh = () => 600;
    const tall = draw(1920, 1080);
    assert(/Faint: the baseline, 3rd gear/.test(tall.all), 'the faint curves named: ' + tall.all);
    // the shown pull pinned: no curve behind it, the button unpins
    r.pin();
    assert.strictEqual(m.dynoBase(), cur, 'the button pins the shown pull');
    r = draw(1920, 1080);
    assert(/This pull is the baseline/.test(r.all) && !/\(\+\d+\)/.test(r.all), r.all);
    r.pin();
    assert.strictEqual(m.dynoBase(), null, 'a second tap unpins');
    UI.hh = hh;
    console.log('ok   the Dyno page draws the baseline behind with the gain at the peaks, pins and unpins, fits (T125)');
}
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
