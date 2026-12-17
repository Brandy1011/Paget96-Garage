// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Log: a saved run read again from its trace (T247, I182): the time to every 10 mph or 10 km/h and the
// longer windows, drawn in the opened run.   node tests/p96_datalog_splits.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const M = require(path.join(APP, 'maths'));

// a run at a steady 5 m/s² (18 km/h per s) to 306 km/h, kept every 0.2 s
const trace = [];
for (let t = 0; t <= 17.001; t += 0.2) trace.push([Math.round(t * 100) / 100, Math.round(t * 18 * 10) / 10]);
{
    assert.strictEqual(M.traceCross(trace, 0), 0);
    assert(Math.abs(M.traceCross(trace, 100) - 100 / 18) < 0.01, 'reached 100 km/h between rows');
    assert.strictEqual(M.traceCross(trace, 400), null, 'never reached');
    assert.strictEqual(M.traceWindow(trace, 100, 200), Math.round(100 / 18 * 100) / 100);
    assert.strictEqual(M.traceWindow(trace, 200, 400), null);
    const km = M.speedSplits(trace, 10);
    assert.strictEqual(km.length, 30, 'to 300 km/h in steps of 10');
    assert.strictEqual(km[0].v, 10);
    const mph = M.speedSplits(trace, 16.09344);
    assert.strictEqual(mph.length, 19, 'to 190 mph');
    assert.deepStrictEqual(M.speedSplits([[0, 0], [0.2, null], [0.4, 5]], 10), [], 'a run that never reached the first step');
    assert.strictEqual(M.traceCross(null, 10), null);
    console.log('ok   the times read again from a run\'s trace (T247)');
}
{
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric', demo: 'off' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false });
    const run = { at: 100000, length: 1000, result: { '0-100': 5.56, d201: 7.9 }, trap: {}, line: {}, trace: trace, intake: 20, kPa: 100, shifts: [] };
    m.log().runs.push(run);
    m.lastT = 200000;
    m.ui.page = 'Log'; m.ui.view = 'main'; m.ui.logRun = run.at;
    const draw = (W, H) => {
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
        // the text is drawn word by word: one space between the pieces
        return { all: out.join(' ').replace(/\s+/g, ' '), targets: targets };
    };
    let r = draw(1920, 720);
    const button = (k) => r.targets['p96button|' + k];
    assert(button('dlsplits'), 'the Splits button: ' + Object.keys(r.targets).join(','));
    button('dlsplits')();
    r = draw(1920, 720);
    assert(/Worked out from the speed kept every 0\.2 s/.test(r.all), r.all);
    assert(/0 - 10 km\/h 0\.56 s/.test(r.all), r.all);
    assert(/100 - 200 km\/h 5\.56 s/.test(r.all) && /200 - 300 km\/h 5\.56 s/.test(r.all), r.all);
    draw(1440, 540);
    vals.units = 'imperial';
    r = draw(1920, 720);
    assert(/0 - 10 mph/.test(r.all) && /60 - 130 mph/.test(r.all), r.all);
    button('dlback')();
    assert.strictEqual(m.ui.logSplits, false, 'Back closes the splits');
    console.log('ok   the opened run shows its splits from the trace and fits (T247)');
}
{
    // every speed sample kept with a run (T247): a run fed at 20 Hz keeps them, Splits reads them, the 21st newest drops them
    const { RunLog, RAW_KEEP } = require(path.join(APP, 'runs'));
    const done = [], log = new RunLog({ length: () => 402, onDone: (r) => done.push(r) });
    const drive = (t0, acc) => {
        let t = t0;
        for (; t < t0 + 2000; t += 50) { log.sample(t, { speed: 0, rpm: 800, speedAt: t }); log.idle(t); }
        const go = t;
        for (; t < go + 30000 && !done.length; t += 50) {
            const s = (t - go) / 1000;
            log.sample(t, { speed: acc * s * 3.6, rpm: 3000, speedAt: t });
            // an rpm sample between, carrying the same speed: not a new speed sample
            log.sample(t + 25, { speed: acc * s * 3.6, rpm: 3100, speedAt: t });
            log.idle(t);
        }
        for (let i = 0; i < 100; i++, t += 50) { log.sample(t, { speed: 0, rpm: 800, speedAt: t }); log.idle(t); }
        return t;
    };
    drive(100000, 6);
    assert.strictEqual(done.length, 1, 'the run ended');
    const run = done[0];
    assert(Array.isArray(run.raw) && run.raw.length > run.trace.length * 3, 'every sample kept: ' + (run.raw && run.raw.length) + ' vs ' + run.trace.length);
    for (let i = 1; i < run.raw.length; i++) assert(run.raw[i][0] > run.raw[i - 1][0], 'times rise');
    const sp = M.runSpeeds(run);
    assert.strictEqual(sp.raw, true);
    assert.strictEqual(sp.rate, 20, 'the speed signal\'s rate');
    const t100 = M.traceCross(sp.rows, 100);
    assert(Math.abs(t100 - 100 / 3.6 / 6) < 0.06, '0 to 100 from the raw samples: ' + t100);
    const old = M.runSpeeds({ trace: [[0, 0], [0.2, 4]] });
    assert.strictEqual(old.raw, false, 'an older run reads its trace');
    assert.strictEqual(old.rate, null);
    // only the newest RAW_KEEP runs keep the samples
    for (let i = 0; i < RAW_KEEP; i++) log.add({ at: i, result: { d201: 9 }, trace: [], raw: [[0, 0], [0.05, 1], [0.1, 2]] });
    assert.strictEqual(log.runs.filter((r) => r.raw).length, RAW_KEEP);
    assert.strictEqual(log.runs[0].raw, undefined, 'the oldest dropped its samples');
    assert(log.runs[0].trace, 'and kept its trace');
    console.log('ok   every speed sample kept with the newest runs and read again (T247)');
}
process.exit(0);
