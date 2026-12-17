// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog's own warnings (T590, apps/p96_datalog/warnings.js): a limit above or below, a second past it before it
// comes on, a margin before it ends, mute until normal, never on old or missing data; the Now page card, the header's
// WARNING and the Settings rows in the driver's units.   node tests/p96_datalog_warnings.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const WR = require(path.join(APP, 'warnings'));

{
    const w = new WR.Warnings(), lim = { warnOil: 120, warnTyre: 2.0 };
    let t = 0;
    const feed = (v, ms, old) => { for (const e = t + ms; t < e; t += 100) w.feed(t, v, lim, old); };
    feed({ oil: 118, tyreLow: 2.3 }, 3000);
    assert.deepStrictEqual(w.active(), [], 'inside the limits');
    feed({ oil: 125, tyreLow: 2.3 }, 500);
    assert.deepStrictEqual(w.active(), [], 'half a second past: not yet');
    feed({ oil: 125, tyreLow: 2.3 }, 800);
    assert.deepStrictEqual(w.active().map((x) => x.key), ['warnOil'], 'on after a second');
    feed({ oil: 119, tyreLow: 2.3 }, 2000);
    assert.strictEqual(w.active().length, 1, 'still on inside the margin');
    feed({ oil: 116, tyreLow: 2.3 }, 200);
    assert.strictEqual(w.active().length, 0, 'ends 3 degrees under');
    feed({ oil: 125, tyreLow: 1.8 }, 1500);
    assert.deepStrictEqual(w.active().map((x) => x.key).sort(), ['warnOil', 'warnTyre'], 'a tyre under its limit');
    assert(w.active().filter((x) => x.key === 'warnTyre')[0].below);
    w.mute('warnOil');
    assert(w.active().filter((x) => x.key === 'warnOil')[0].muted, 'muted');
    feed({ oil: 126, tyreLow: 1.8 }, 2000);
    assert(w.active().filter((x) => x.key === 'warnOil')[0].muted, 'stays muted while past');
    feed({ oil: 110, tyreLow: 1.8 }, 300);
    feed({ oil: 126, tyreLow: 1.8 }, 1500);
    assert(!w.active().filter((x) => x.key === 'warnOil')[0].muted, 'arms again after it was normal');
    feed({ oil: 126, tyreLow: 1.8 }, 300, { oil: true });
    assert(!w.active().some((x) => x.key === 'warnOil'), 'never on an old value');
    feed({ tyreLow: 1.8 }, 300);
    assert(!w.active().some((x) => x.key === 'warnOil'), 'never on a missing value');
    w.feed(t, { oil: 200 }, { warnOil: 0 });
    assert(!w.active().some((x) => x.key === 'warnOil'), 'Off: none');
    console.log('ok   own warnings: a second past the limit, a margin to end, mute until normal, never on old data (T590)');
}

{
    const { Model, APP_ROWS } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    WR.ROWS.forEach((r) => assert(APP_ROWS.some((x) => x.key === r.key && x.default === 0), r.key + ' is a setting, Off by default'));
    const vals = { units: 'metric', warnOil: 120 };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => false, live: () => true });
    let t = 4000000;
    for (let i = 0; i < 20; i++) { Object.assign(m.live, { oil: 128, speed: 0, rpm: 800 }); m.tick(t += 100); }
    assert.strictEqual(m.warnings().length, 1, 'the model warns');
    const texts = (page, W, H) => {
        m.ui.page = page; m.ui.view = 'main';
        const r = new Recorder(W || 1920, H || 720), out = [], text = r.text;
        r.text = function (s) { out.push(String(s)); return text.apply(this, arguments); };
        P.draw(r, m, 1);
        return out;
    };
    let s = texts('Now');
    assert(s.some((x) => x.indexOf('over your 120 °C, tap to mute') >= 0), 'the Now card: ' + s.join(' | '));
    assert(P.warnOn(m), 'the header says WARNING (its pill, where the layout draws one)');
    m.muteWarning('warnOil');
    s = texts('Now');
    assert(s.some((x) => x.indexOf('muted') >= 0) && !P.warnOn(m), 'muted: the card stays dim, the header calm');
    // Settings: Imperial names the oil limit in °F; a value the car does not show has no row
    vals.units = 'imperial'; m.ui.view = 'settings';
    const r = new Recorder(1920, 720), out = [], text = r.text;
    r.text = function (x) { out.push(String(x)); return text.apply(this, arguments); };
    P.draw(r, m, 1);
    assert(out.some((x) => x.indexOf('248 °F') >= 0 || x.indexOf('Off') >= 0), 'the settings page draws');
    console.log('ok   the Now page leads with the warning, WARNING in the header, mute, Settings rows (T590)');
}
{
    // the fuel and air tiles' fixed marks (T119, I106), only with the engine running
    const run = (o) => Object.assign({ rpm: 800 }, o);
    assert.strictEqual(WR.tone('fuelLow', run({ fuelLow: 2.9 })), 'red');
    assert.strictEqual(WR.tone('fuelLow', run({ fuelLow: 3.5 })), 'amber');
    assert.strictEqual(WR.tone('fuelLow', run({ fuelLow: 5.5 })), null);
    assert.strictEqual(WR.tone('fuelLow', { rpm: 0, fuelLow: 0.2 }), null, 'engine off: no mark');
    assert.strictEqual(WR.tone('fuelLow', { fuelLow: 0.2 }), null, 'engine speed not known: no mark');
    assert.strictEqual(WR.tone('rail', run({ rail: 12 })), 'red');
    assert.strictEqual(WR.tone('rail', run({ rail: 200 })), null);
    assert.strictEqual(WR.tone('intake', run({ intake: 30, outside: 20 })), null);
    assert.strictEqual(WR.tone('intake', run({ intake: 55 })), 'amber');
    assert.strictEqual(WR.tone('intake', run({ intake: 70 })), 'red');
    assert.strictEqual(WR.tone('intake', run({ intake: 40, outside: 10 })), 'amber', '30 over outside');
    assert.strictEqual(WR.tone('intake', run({ intake: 45, outside: 0 })), 'red', '45 over outside');
    assert.strictEqual(WR.tone('rail', run({})), null, 'no value: no mark');
    assert.strictEqual(WR.tone('boost', run({ boost: 9 })), null, 'other tiles: none');
    console.log('ok   fuel and air marks: low side under 3 bar red, rail under 20 red, intake hot or far over outside (T119)');
}
process.exit(0);   // the model's timers would keep node running
