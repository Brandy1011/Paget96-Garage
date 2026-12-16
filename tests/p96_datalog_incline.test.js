// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Incline (T447, I394, apps/p96_datalog/incline.js): pitch and roll from the airbag unit's 22 41 01, only on
// the variant 0F2040; the decode, the angles, the corrections while moving, the zero, the hold and the page.
// No car needed: node tests/p96_datalog_incline.test.js
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const IN = require(path.join(APP, 'incline'));

const SCALE = [0.02, 0.02, 0.02, 0.01, 0.05, 0.005], OFFSET = [-41, -41, -20.92, -328, -102.5, -163.84];
/** A 62 41 01 reply for these six values (null: FFFFFFFF), each with qualifier q (2 when not given). */
function reply(vals, q) {
    const out = [0x62, 0x41, 0x01];
    vals.forEach((v, i) => {
        const raw = v === null ? 0xFFFFFFFF : Math.round((v - OFFSET[i]) / SCALE[i]);
        out.push((raw >>> 24) & 0xFF, (raw >>> 16) & 0xFF, (raw >>> 8) & 0xFF, raw & 0xFF, q === undefined ? 2 : q);
    });
    return out;
}
const G = 9.81, rad = (d) => d * Math.PI / 180;
/** The sensor's values for a car standing at pitch p, roll r (degrees). */
function standing(p, r) {
    const ax = G * Math.sin(rad(p)), rest = G * Math.cos(rad(p));
    return [ax, rest * Math.sin(rad(r)), rest * Math.cos(rad(r)), 0, 0, 0];
}

// the decode: six values, a field counts only with qualifier 2 and not FFFFFFFF; anything but 33 bytes is nothing
{
    const d = IN.decode(reply([1, -2, 9.8, 0, 0, 3]));
    [1, -2, 9.8, 0, 0, 3].forEach((v, i) => assert(Math.abs(d[i] - v) < SCALE[i], i + ': ' + d[i]));
    assert.strictEqual(IN.decode(reply([1, null, 9.8, 0, 0, 0]))[1], null);
    assert.strictEqual(IN.decode(reply([1, 2, 9.8, 0, 0, 0], 1))[0], null, 'qualifier 1 is no value');
    assert.strictEqual(IN.decode(reply([1, 2, 9.8, 0, 0, 0]).slice(0, 32)), null);
    assert.strictEqual(IN.decode([0x7F, 0x22, 0x31]), null);
    const a = IN.angles.apply(null, standing(5, -3).slice(0, 3));
    assert(Math.abs(a.pitch - 5) < 1e-9 && Math.abs(a.roll + 3) < 1e-9, JSON.stringify(a));
    assert.strictEqual(IN.angles(0, 0, 5), null, 'not a steady gravity');
    assert(Math.abs(IN.grade(45) - 100) < 1e-9);
}
console.log('ok   22 41 01 decoded, qualifier 2 only, pitch and roll from the gravity vector (T447)');

// only the airbag unit 0F2040 gets the page; a yes is kept, the next start has it at once
function fake(id, data) {
    const asked = [];
    return { asked, link: async () => ({ available: true, read: async (tg, did) => { asked.push([tg, did]); return did === 0xF150 ? id : data(); } }) };
}
(async () => {
    let now = 0, kept = null;
    const other = fake([0x62, 0xF1, 0x50, 0x00, 0x0F, 0x20, 0x41], () => null);
    const a = new IN.Incline({ link: other.link, now: () => now, record: { get: () => null, set: (r) => { kept = r; } } });
    await a.detect();
    assert.strictEqual(other.asked.length, 0, 'nothing asked before the units are up');
    now = IN.FIRST_MS; await a.detect();
    assert.strictEqual(a.view().has, false, 'another variant: no page');
    let data = reply(standing(4, 2));
    const yes = fake([0x62, 0xF1, 0x50, 0x00, 0x0F, 0x20, 0x40], () => data);
    now = 0;
    const b = new IN.Incline({ link: yes.link, now: () => now, record: { get: () => kept, set: (r) => { kept = r; } } });
    now = IN.FIRST_MS; await b.detect();
    assert.strictEqual(b.view().has, true); assert.strictEqual(kept.has, true);
    assert.strictEqual(new IN.Incline({ link: yes.link, now: () => now, record: { get: () => kept, set: () => {} } }).view().has, true, 'kept');
    // nothing read while the page is not shown
    const n0 = yes.asked.length;
    await b.poll(false, { speed: 0 });
    assert.strictEqual(yes.asked.length, n0);
    // standing: the angles, every 200 ms at most
    for (let i = 0; i < 25; i++) { now += 200; await b.poll(true, { speed: 0 }); }
    let v = b.view();
    assert(Math.abs(v.pitch - 4) < 0.05 && Math.abs(v.roll - 2) < 0.05, JSON.stringify(v));
    assert.deepStrictEqual(yes.asked[yes.asked.length - 1], [IN.ACSM, IN.DID_ACC]);
    // the zero: from the last 4 s standing
    assert.strictEqual(b.zero(), null, 'set on 4 deg of ground');
    v = b.view();
    assert(Math.abs(v.pitch) < 0.05 && Math.abs(v.roll) < 0.05, 'zeroed: ' + JSON.stringify(v));
    assert(kept.zero && Math.abs(kept.zero.pitch - 4) < 0.05, 'the zero is kept');
    b.clearZero();
    assert(Math.abs(b.view().pitch - 4) < 0.05);
    // a steep place: the zero refused
    data = reply(standing(20, 0));
    for (let i = 0; i < 40; i++) { now += 200; await b.poll(true, { speed: 0 }); }
    assert(/no flat ground/.test(b.zero()));
    // moving: the car's own speeding up is taken off (2 m/s2 forward on level ground reads as level, not 11.5 deg)
    data = reply([0, 0, G, 0, 0, 0]);
    for (let i = 0; i < 20; i++) { now += 200; await b.poll(true, { speed: 0 }); }
    let sp = 10;
    data = reply([2, 0, G, 0, 0, 0]);
    for (let i = 0; i < 20; i++) { now += 200; sp += 2 * 3.6 * 0.2; await b.poll(true, { speed: sp }); }
    assert(Math.abs(b.view().pitch) < 0.3, 'the speeding up is no slope: ' + b.view().pitch);
    assert(/Stand still/.test(b.zero()), 'no zero while moving');
    // in reverse the other way round: speeding up backwards reads -2 on the sensor's x
    data = reply([-2, 0, G, 0, 0, 0]);
    sp = 2;
    for (let i = 0; i < 20; i++) { now += 200; sp += 2 * 3.6 * 0.2; await b.poll(true, { speed: sp, reverse: true }); }
    assert(Math.abs(b.view().pitch) < 0.3, 'reverse: ' + b.view().pitch);
    // over 40 km/h nothing new; held up to 15 s marked old, then gone
    const at = b.view().at;
    now += 200; await b.poll(true, { speed: 60 });
    assert.strictEqual(b.view().at, at);
    now += 2000;
    assert.strictEqual(b.view().old, true);
    now += IN.HOLD_MS;
    assert.strictEqual(b.view().pitch, null);
    console.log('ok   only 0F2040 gets the page, read while shown, zero on flat ground, the speeding up taken off, held 15 s (T447)');

    // the page: in the demo, and a tab only where the airbag unit is the one
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { demo: 'on' }, m = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => true });
    m.tick(1000);
    // the tab waits for its menu icon (lib/ui.js ICON_OF, lane A's); the page itself is drawn either way
    const iconed = require(path.join(ROOT, 'lib', 'ui')).iconFor('Incline') !== 'list';
    assert.strictEqual(P.TABS.indexOf('Incline') >= 0, iconed, 'the tab only with its icon');
    if (iconed) assert(P.tabsFor(m).indexOf('Incline') >= 0, 'the demo shows it');
    m.ui.page = 'Incline';
    const r = new Recorder(1920, 720);
    P.draw(r, m, 1);
    assert(!r.targets.some((q) => /dlinczero$/.test(q.key)), 'no zero in the demo');
    vals.demo = 'off';
    const m2 = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => false });
    m2.v.speed = 0;
    assert(P.tabsFor(m2).indexOf('Incline') < 0, 'no page without the airbag unit');
    m2.incline = b;
    assert.strictEqual(P.tabsFor(m2).indexOf('Incline') >= 0, iconed);
    // with a reading: Zero here sets the zero, the message says so
    data = reply(standing(1, 1));
    for (let i = 0; i < 10; i++) { now += 200; await b.poll(true, { speed: 0 }); }
    m2.ui.page = 'Incline';
    const r2 = new Recorder(1920, 720);
    if (iconed) P.draw(r2, m2, 1); else P.PAGES.Incline(r2, m2, 1);     // the page alone while its tab waits
    const z = r2.targets.find((q) => /dlinczero$/.test(q.key));
    assert(z, 'the Zero button: ' + r2.targets.map((q) => q.key).join(' '));
    z.run();
    assert(/Zero set/.test(m2.ui.incMsg), m2.ui.incMsg);
    assert(Math.abs(b.view().pitch) < 0.05);
    console.log('ok   the Incline page draws, its tab only on the airbag unit 0F2040 or in the demo (T447)');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
