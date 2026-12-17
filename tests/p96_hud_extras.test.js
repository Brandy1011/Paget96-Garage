// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The HUD's temperatures when they matter (T196, T367), the low tyre picture (T197) and the drive letter with the gear
// held through a shift (T397): the rules, and the frames drawn on every layout without an error.
const assert = require('assert');
const { Temps } = require('../apps/p96_hud/temps');
const LowTyre = require('../apps/p96_hud/lowtyre');
const { GearHold, letterOf, HOLD_MS } = require('../apps/p96_hud/gearletter');
const H = require('../apps/p96_hud/hud-draw');
const D = require('../apps/p96_hud/demo');
const P = require('../apps/p96_hud/pages');
const { Canvas } = require('../kit/runtime/canvas');

const labels = (rs) => rs.map((r) => r.label + ':' + r.tone).join(',');

// always: oil and water as before, even warm; a hot one red; no outside air
let t = new Temps();
assert.strictEqual(labels(t.readouts('always', { oil: 95, coolant: 90, outside: 1 })), 'Oil:null,Water:null');
assert.strictEqual(labels(t.readouts('always', { oil: 40, coolant: 116 })), 'Oil:cold,Water:hot');
assert.strictEqual(labels(t.readouts(undefined, { oil: 95, coolant: 90 })), 'Oil:null,Water:null', 'an unknown choice is Always');
// when they matter: cold blue, warming yellow, warm gone, ice outside
assert.strictEqual(labels(t.readouts('matter', { oil: 48, coolant: 71, outside: 2, oilCold: true })), 'Oil:cold,Water:warm,Outside:cold');
assert.strictEqual(labels(t.readouts('matter', { oil: 80, coolant: 90, outside: 10, oilCold: true })), 'Oil:warm');
assert.strictEqual(labels(t.readouts('matter', { oil: 95, coolant: 90, outside: 10, oilCold: false })), '');
assert.strictEqual(labels(t.readouts('matter', { oil: 131, coolant: 90 })), 'Oil:hot');
assert.strictEqual(labels(t.readouts('matter', { oil: null, coolant: null })), '', 'nothing known: nothing shown');
// until warm: once warm it stays away while it cools, but comes back hot; a new drive starts over
t = new Temps();
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 90 })), '');
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 70 })), '', 'water cooled on a downhill: stays hidden');
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 118 })), 'Water:hot');
t.reset();
assert.strictEqual(labels(t.readouts('warm', { oil: 95, coolant: 70 })), 'Water:warm');

// a low tyre: red under 85 % of the car's target, orange under 93 % or over 115 %, the worst one numbered
const now = 1000000, target = { FL: 2.4, FR: 2.4, RL: 2.6, RR: 2.6 };
assert.strictEqual(LowTyre.low({ p: { FL: 2.4, FR: 2.35, RL: 2.6, RR: 2.55 }, target, at: now }, now), null, 'all fine');
let lo = LowTyre.low({ p: { FL: 1.9, FR: 2.4, RL: 2.6, RR: 2.3 }, target, at: now }, now);
assert.deepStrictEqual(lo.wheels, { FL: 'high', FR: null, RL: null, RR: 'mid' });
assert.strictEqual(lo.worst, 'FL'); assert.strictEqual(lo.bar, 1.9); assert.strictEqual(lo.tone, 'high');
lo = LowTyre.low({ p: { FL: 2.8, FR: 2.4, RL: 2.6, RR: 2.6 }, target, at: now }, now);
assert.strictEqual(lo.wheels.FL, 'mid', 'over 115 percent');
assert.strictEqual(LowTyre.low({ p: { FL: 1.0 }, target, at: now - LowTyre.STALE_MS }, now), null, 'too old');
assert.strictEqual(LowTyre.low({ p: { FL: 1.0 }, target: null, at: now }, now), null, 'no target, no judgement');
assert.strictEqual(LowTyre.low(null, now), null);

// the gear held through a shift in D, never outside D or past the hold
const g = new GearHold();
assert.strictEqual(g.step('D', 3, 0), 3);
assert.strictEqual(g.step('D', 0, 100), 3, 'between gears');
assert.strictEqual(g.step('D', 0, HOLD_MS + 1), 0, 'past the hold');
assert.strictEqual(g.step('D', 4, 2000), 4);
assert.strictEqual(g.step('P', 0, 2100), 0, 'out of D: as sent');
assert.strictEqual(g.step('D', 0, 2150), 0, 'the hold ended with the lever');
assert.strictEqual(letterOf('D', true), 'D');
assert.strictEqual(letterOf('D', false), null);
assert.strictEqual(letterOf('R', true), null);

// every layout draws with the letter, the letter alone and a low tyre, with and without a sign
const tyre = { wheels: { FL: 'high', FR: null, RL: null, RR: 'mid' }, value: '1.9', unit: 'bar', tone: 'high' };
H.LAYOUTS.forEach((layout) => {
    [{ letter: 'D' }, { letter: 'D', gear: null }, { letter: 'M', tyre }, { tyre, limit: { limit: 50 } }, { tyre, readouts: [] }].forEach((extra) => {
        const c = new Canvas(H.IW, H.IH);
        H.draw(c, Object.assign(D.frameAt(1200), { layout }, extra));
    });
});
// a low tyre lights its place on the Drive layout; without it the place is clear glass
const lit = (f) => { const c = new Canvas(H.IW, H.IH); H.draw(c, f); let s = 0; for (let y = 40; y < 140; y++) for (let x = 470; x < 540; x++) s += c.d[(y * H.IW + x) * 4]; return s; };
const base = Object.assign(D.frameAt(1200), { layout: 'drive', readouts: [] });
assert.ok(lit(Object.assign({}, base, { tyre })) > lit(base), 'the tyre picture is drawn');

// the turn signal: names understood, a control 8 is the hazards, other numbers not guessed
const Ind = require('../apps/p96_hud/indicator');
assert.strictEqual(Ind.sideOf({ statusIndicator: 'LEFT_ACTIVE' }), 'left');
assert.strictEqual(Ind.sideOf({ a: { b: 'RIGHT' } }), 'right');
assert.strictEqual(Ind.sideOf({ x: 'HAZARD_WARNING' }), 'both');
assert.strictEqual(Ind.sideOf({ l: 'LEFT', r: 'RIGHT' }), 'both');
assert.strictEqual(Ind.sideOf({ control: 8, pulse: 1 }), 'both');
assert.strictEqual(Ind.sideOf({ control: 0 }), 'none');
assert.strictEqual(Ind.sideOf({ x: 'OFF' }), 'none');
assert.strictEqual(Ind.sideOf({ control: 3 }), null, 'a number not known');
assert.strictEqual(Ind.sideOf(null), null);
const lines = [];
const ind = new Ind.Indicator({ info: (s) => lines.push(s) });
assert.strictEqual(ind.view(0), null);
ind.feed('side', { s: 'LEFT' }, 1000);
assert.deepStrictEqual(ind.view(1000), { side: 'left', lit: true }, 'starts lit');
assert.strictEqual(ind.view(1000 + Ind.CYCLE_MS * 0.75).lit, false, 'dark in the second half of a cycle');
assert.strictEqual(ind.view(1000 + Ind.CYCLE_MS * 1.25).lit, true, 'a timer without pulses');
// pulses re-anchor the flashes; none for STALE_MS puts it out
ind.feed('pulse', { s: 'LEFT', p: 1 }, 1500);
assert.strictEqual(ind.view(1510).lit, true);
assert.strictEqual(ind.view(1500 + Ind.STALE_MS + 1), null, 'stale');
ind.feed('side', { s: 'OFF' }, 5000);
assert.strictEqual(ind.view(5000), null);
ind.feed('side', { control: 3 }, 6000);
assert.ok(lines.some((l) => /not understood/.test(l)), 'an unknown value is logged');
assert.strictEqual(lines.filter((l) => /control/.test(l)).length, 1);
ind.feed('side', { control: 3 }, 6100);
assert.strictEqual(lines.filter((l) => /control/.test(l)).length, 1, 'the same raw value logged once');
// what is drawn: the flashing side lit or dim, the other dim; off when turned off; the placing preview both lit
const S = P.DEFAULTS;
let a = Ind.arrowsOf({ side: 'right', lit: true }, S, false);
assert.strictEqual(a.right, 'lit'); assert.strictEqual(a.left, 'dim'); assert.deepStrictEqual(a.color, Ind.COLORS.green);
a = Ind.arrowsOf({ side: 'both', lit: false }, S, false);
assert.strictEqual(a.left, 'dim'); assert.strictEqual(a.right, 'dim');
assert.strictEqual(Ind.arrowsOf(null, S, false), null);
a = Ind.arrowsOf(null, S, true);
assert.strictEqual(a.left + a.right, 'litlit');
assert.strictEqual(Ind.arrowsOf({ side: 'left', lit: true }, Object.assign({}, S, { turnArrows: false }), true), null);
assert.strictEqual(Ind.arrowsOf({ side: 'left', lit: true }, Object.assign({}, S, { arrowOther: 'off' }), false).dim, null);
// drawn on the glass at the left edge, inside the fade; not on Track
const edge = (f) => { const c = new Canvas(H.IW, H.IH); H.draw(c, f); let s = 0; for (let y = 100; y < 150; y++) for (let x = 40; x < 110; x++) s += c.d[(y * H.IW + x) * 4 + 1]; return s; };
const plain = Object.assign(D.frameAt(1200), { layout: 'minimal' });
assert.ok(edge(Object.assign({}, plain, { arrows: Ind.arrowsOf(null, S, true) })) > edge(plain) + 1000, 'the left arrow is drawn');
const trk = Object.assign(D.frameAt(1200), { layout: 'track' });
assert.strictEqual(edge(Object.assign({}, trk, { arrows: Ind.arrowsOf(null, S, true) })), edge(trk), 'none on Track');
H.LAYOUTS.forEach((layout) => [-80, 0, 80].forEach((dy) => {
    const c = new Canvas(H.IW, H.IH);
    H.draw(c, Object.assign(D.frameAt(1200), { layout, arrows: Ind.arrowsOf(null, Object.assign({}, S, { arrowY: dy, arrowGap: 20, arrowSize: 160, arrowBright: 100 }), true) }));
}));

// the shift lights in stages (T433): faint, blue building over the last 2000 rpm, green from 100 before, red flashing at the limit
const lamp = (rpm, i, extra) => {
    const f = Object.assign(D.frameAt(1200), { layout: 'track', lightStyle: 'stages', rpm, shift: 6000, redline: 6500, cold: null, blink4: true,
        cue: { from: 4500, at: 6000, rpm, shift: false, limiter: rpm >= 6500 } }, extra || {});
    const c = new Canvas(H.IW, H.IH); H.draw(c, f);
    const x = Math.round((70 + i * 67 + 28) * H.IW / H.DW), y = Math.round(47 * H.IW / H.DW), p = (y * H.IW + x) * 4;
    return [c.d[p], c.d[p + 1], c.d[p + 2]];
};
const faint = lamp(3000, 5);
assert.ok(faint[2] > faint[0] && faint[2] < 140, 'faint blue below the stages: ' + faint);
assert.ok(lamp(5000, 4)[2] > lamp(5000, 6)[2] + 40, 'the fifth lamp lit at 5000 rpm, the seventh not');
const gr = lamp(5950, 5);
assert.ok(gr[1] > gr[0] && gr[1] > gr[2], 'green just before the shift point: ' + gr);
const rd = lamp(6600, 5);
assert.ok(rd[0] > rd[1] && rd[0] > rd[2], 'red at the limit: ' + rd);
assert.deepStrictEqual(lamp(6600, 5, { blink4: false }), faint, 'the limit flash: dark half');
// segments stay the default look
assert.strictEqual(P.DEFAULTS.shiftLights, 'segments');

// the layout per drive mode (T199): the groups, the settle time and the gap, the last mode kept when the car stops saying
const MH = require('../apps/p96_hud/modehud');
assert.strictEqual(MH.groupOf(1), 'sport');
assert.strictEqual(MH.groupOf(2), 'sportplus');
assert.strictEqual(MH.groupOf('SPORT_PLUS'), 'sportplus');
assert.strictEqual(MH.groupOf(4), 'comfort');
assert.strictEqual(MH.groupOf('ECO_PRO'), 'eco');
assert.strictEqual(MH.groupOf(null), null);
const mh = new MH.ModeHud();
assert.strictEqual(mh.step(null, 0), null);
assert.strictEqual(mh.step('comfort', 0), 'comfort', 'the first mode at once');
assert.strictEqual(mh.step('sport', 1000), 'comfort');
assert.strictEqual(mh.step('sport', 1000 + MH.SETTLE_MS - 1), 'comfort', 'not settled yet');
assert.strictEqual(mh.step('sport', 1000 + MH.SETTLE_MS), 'comfort', 'settled, but inside the gap since the last change');
assert.strictEqual(mh.step('sport', MH.GAP_MS), 'sport', 'past the gap');
assert.strictEqual(mh.step(null, MH.GAP_MS + 100), 'sport', 'the car stops saying: the last kept');
assert.strictEqual(mh.step('eco', MH.GAP_MS + 200), 'sport');
assert.strictEqual(mh.step('sport', MH.GAP_MS + 300), 'sport', 'a quick turn through the modes changes nothing');
assert.strictEqual(mh.step('eco', MH.GAP_MS + 400), 'sport', 'and starts the settle time again');
assert.strictEqual(MH.layoutFor('sport', { modeSport: 'track' }), 'track');
assert.strictEqual(MH.layoutFor('sport', { modeSport: 'same' }), null);
assert.strictEqual(MH.layoutFor('eco', { modeEco: 'hidden' }), 'hidden');
assert.strictEqual(MH.layoutFor(null, P.DEFAULTS), null);
assert.strictEqual(P.glassLine('held: mode', { hudOn: 'on' })[0].indexOf('Hidden in this drive mode'), 0);
// the place per drive mode (T199): a mode never set takes the place as set; a set one is kept in the data folder
{
    const fsx = require('fs'), os = require('os'), path = require('path');
    const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'hudplace-')), file = path.join(dir, 'modeplace.json');
    const base = { hudSize: 100, hudX: 0, hudY: 0 };
    let mp = new MH.ModePlace(file, fsx);
    assert.deepStrictEqual(mp.of('sport', base), base, 'nothing saved: as set');
    mp.set('sport', { hudSize: 120, hudX: -20, hudY: 40 });
    mp.set('nonsense', { hudSize: 60 });
    mp = new MH.ModePlace(file, fsx);
    assert.deepStrictEqual(mp.of('sport', base), { hudSize: 120, hudX: -20, hudY: 40 }, 'kept across a restart');
    assert.deepStrictEqual(mp.of('comfort', base), base, 'another mode: as set');
    assert.deepStrictEqual(mp.of(null, base), base, 'no mode: as set');
    fsx.writeFileSync(file, '{broken');
    assert.deepStrictEqual(new MH.ModePlace(file, fsx).of('sport', base), base, 'an unreadable file: as set');
    fsx.unlinkSync(file); fsx.rmdirSync(dir);
    assert.strictEqual(P.DEFAULTS.placePerMode, false);
}

// the maps' room (T462): at most two regions, the ones used least lately deleted first, a half download cleared, the
// new one unpacks only into the room left; the app's disk limit holds that room
const fs = require('fs'), os = require('os'), path = require('path');
const MG = require('../apps/p96_hud/mapget');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-maps-'));
try {
    let clock = 1700000000000;
    const mg = new MG.MapGet({ dataDir: tmp, log: { info() {}, warn() {} }, now: () => clock });
    fs.mkdirSync(path.join(tmp, 'maps'));
    const put = (id, bytes, tMs) => { const f = path.join(tmp, 'maps', id + '.p96l'); fs.writeFileSync(f, Buffer.alloc(bytes)); fs.utimesSync(f, new Date(tMs), new Date(tMs)); return f; };
    put('hr', 1000, clock - 3000); const rs = put('rs', 2000, clock - 2000); put('ba', 3000, clock - 1000);
    fs.writeFileSync(path.join(tmp, 'maps', 'si.part'), 'half');
    assert.deepStrictEqual(mg.maps().map((m) => m.id), ['ba', 'rs', 'hr'], 'the one used last first');
    assert.ok(mg.used(rs), 'a map in use is marked');
    assert.deepStrictEqual(mg.maps().map((m) => m.id), ['rs', 'ba', 'hr']);
    assert.strictEqual(mg.used(path.join(tmp, 'elsewhere.p96l')), false, 'only maps in our folder');
    const free = mg.room('si');
    assert.deepStrictEqual(mg.maps().map((m) => m.id), ['rs'], 'one other region kept: the one used last');
    assert.strictEqual(free, MG.MAPS_MAX - 2000);
    assert.ok(!fs.existsSync(path.join(tmp, 'maps', 'si.part')), 'a half download cleared');
    // the same region fetched again does not count its old file against itself
    assert.strictEqual(mg.room('rs'), MG.MAPS_MAX);
    assert.strictEqual(MG.KEPT, 2);
    // the other region goes too when the new one would not fit beside it, and stays when it does
    assert.strictEqual(mg.room('si', MG.MAPS_MAX - 3000), MG.MAPS_MAX - 2000);
    assert.deepStrictEqual(mg.maps().map((m) => m.id), ['rs'], 'it fits: kept');
    assert.strictEqual(mg.room('si', MG.MAPS_MAX - 1000), MG.MAPS_MAX);
    assert.deepStrictEqual(mg.maps(), [], 'it does not fit: deleted');
    // the release packs (2026-12-16), [unpacked, download] bytes: each fits alone, both ways round beside each neighbour
    const R = { al: [8088886, 5052600], at: [36276839, 22628062], ba: [16504820, 10322423], bg: [20630028, 12151763], gr: [52155208, 32330167], hr: [15972234, 9798176],
        hu: [20973950, 12076742], me: [4166189, 2623186], mk: [4790815, 2935927], ro: [43723894, 26222216], rs: [24499576, 14995221], si: [11860221, 7504323], xk: [5499567, 3334300] };
    Object.keys(R).forEach((k) => assert.ok(R[k][0] <= R[k][1] * MG.UNPACKS && R[k][1] * MG.UNPACKS < MG.MAPS_MAX, k + ' alone'));
    ('gr-al gr-mk gr-bg ro-hu ro-rs ro-bg at-si at-hu hu-rs hu-hr hu-si hr-si hr-ba hr-rs hr-me ba-rs ba-me rs-me rs-xk rs-mk rs-bg mk-bg mk-al mk-xk al-me al-xk me-xk').split(' ').forEach((b) => {
        const x = b.split('-'); [[x[0], x[1]], [x[1], x[0]]].forEach((y) => assert.ok(R[y[0]][0] + R[y[1]][1] * MG.UNPACKS < MG.MAPS_MAX, 'neighbours ' + y.join(' then ')));
    });
    const appj = require('../apps/p96_hud/app.json');
    assert.ok(appj.maxDiskUsage >= MG.MAPS_MAX + 16 * 1048576, 'maxDiskUsage holds the maps, the app and its logs');
} finally {
    fs.readdirSync(path.join(tmp, 'maps')).forEach((n) => fs.unlinkSync(path.join(tmp, 'maps', n)));
    fs.rmdirSync(path.join(tmp, 'maps')); fs.rmdirSync(tmp);
}

// the launch time (T118): from the last standing sample to the crossing of the target, best of the drive, a slowing run void
const { Launch, SHOW_MS } = require('../apps/p96_hud/launch');
const la = new Launch();
const drive = (t0, rate, until) => { let t = t0; la.feed(t, 0, 100); la.feed(t + 600, 0, 100); t += 600; for (let v = 0; v < until;) { t += 100; v = Math.min(until, v + rate); la.feed(t, v, 100); } return t; };
let end = drive(0, 2.5, 110);            // 25 km/h a second: 100 at 4.0 s
assert.ok(Math.abs(la.view(end).time - 4.0) < 1e-9, 'interpolated crossing: ' + la.view(end).time);
assert.strictEqual(la.view(end).delta, null, 'the first of the drive');
assert.strictEqual(la.view(end + SHOW_MS), null, 'shown for 5 s');
end = drive(end + 1000, 2, 110);         // 20 km/h a second: 5.0 s, 1.0 slower
assert.ok(Math.abs(la.view(end).delta - 1.0) < 1e-9);
end = drive(end + 1000, 3.125, 110);     // 3.2 s: the new best
assert.ok(la.view(end).delta < 0);
// rolling without standing first, or a run that slows down, never counts
la.reset();
la.feed(0, 5, 100); for (let t = 100, v = 5; v < 110; t += 100) { v += 2.5; la.feed(t, v, 100); }
assert.strictEqual(la.view(5000), null, 'a rolling start');
la.reset();
la.feed(0, 0, 100); la.feed(600, 0, 100); la.feed(700, 10, 100); la.feed(800, 20, 100); la.feed(900, 15, 100); la.feed(1000, 100, 100);
assert.strictEqual(la.view(1000), null, 'slowed on the way');
// drawn over every layout for its 5 s
H.LAYOUTS.forEach((layout) => { const c = new Canvas(H.IW, H.IH); H.draw(c, Object.assign(D.frameAt(1200), { layout, launch: { label: '0 to 100 km/h', time: 4.62, delta: -0.08 } })); });
assert.strictEqual(P.DEFAULTS.launchTime, true);

// the engine warning (T87, I325 rules in T384): steady engine first, at once over the limit, 2 s under its hysteresis to go
{
    const W = require('../apps/p96_hud/warn');
    const w = new W.EngineWarn();
    let t = 0;
    const run = (ms, v) => { for (const e = t + ms; t < e; t += 100) w.feed(t, v); };
    run(1000, { rpm: 2000, coolant: 125, oil: 100 });
    assert.strictEqual(w.view(t), null, 'not judged before the engine ran steadily 5 s');
    run(5000, { rpm: 2000, coolant: 125, oil: 100 });
    const v = w.view(t);
    assert.strictEqual(v.key, 'coolant'); assert.strictEqual(v.value, 125); assert.strictEqual(v.count, 1);
    run(1500, { rpm: 2000, coolant: 116, oil: 100 });
    assert.ok(w.view(t), 'within the hysteresis: stays');
    run(1500, { rpm: 2000, coolant: 114, oil: 100 });
    assert.ok(w.view(t), 'under it for under 2 s: stays');
    run(600, { rpm: 2000, coolant: 114, oil: 100 });
    assert.strictEqual(w.view(t), null, 'under it 2 s: gone');
    // two at once take turns every 2 s
    run(200, { rpm: 2000, coolant: 120, oil: 145 });
    const keys = {}; for (let k = 0; k < 2; k++) keys[w.view(t + k * W.TURN_MS).key] = true;
    assert.ok(keys.coolant && keys.oil, 'two take turns');
    assert.strictEqual(w.view(t).count, 2);
    // a value the car stopped sending: no warning, no number
    run(4000, { rpm: 2000 });
    assert.strictEqual(w.view(t), null, 'an old value warns of nothing');
    const f = Object.assign(D.frameAt(1200), { warn: { title: 'COOLANT HOT', value: 120, unit: '°C', advice: 'Ease off', flash: true } });
    H.LAYOUTS.forEach((layout) => { const c = new Canvas(H.IW, H.IH); H.draw(c, Object.assign({}, f, { layout })); });
    assert.strictEqual(P.shown(f, 'imperial').warn.value, 248, 'the value in the driver\'s unit');
    assert.strictEqual(P.DEFAULTS.engineWarn, true);
    console.log('ok   p96_hud engine warnings (T87)');
}

// less power than earlier this drive on a full pull (T588): same gear and revs, earlier pulls only, warm and full pedal
{
    const PW = require('../apps/p96_hud/power');
    const p = new PW.PullWatch();
    let t = 0;
    const pull = (gear, nm, pedal, warm) => { for (let rpm = 2500; rpm <= 6000; rpm += 50) { p.feed(t, { pedal, gear, rpm, torque: nm, warm }); t += 50; } p.feed(t, { pedal: 10, gear, rpm: 3000, torque: 50, warm }); t += 50; };
    pull(3, 500, 100, true);
    assert.strictEqual(p.view(t), null, 'the first pull has nothing to be compared with');
    pull(3, 480, 100, true);
    assert.strictEqual(p.view(t), null, '4 percent less: no mark');
    // 30 % less in the same gear: the mark, held 3 s after the pull
    let seen = null;
    for (let rpm = 2500; rpm <= 6000; rpm += 50) { p.feed(t, { pedal: 100, gear: 3, rpm, torque: 350, warm: true }); seen = seen || p.view(t); t += 50; }
    assert.ok(seen && seen.pct === 30, 'less torque marked during the pull: ' + JSON.stringify(seen));
    p.feed(t, { pedal: 0, gear: 3, rpm: 2000, torque: 0, warm: true });
    assert.ok(p.view(t + 2000), 'held after the pull');
    assert.strictEqual(p.view(t + PW.HOLD_MS + 100), null, 'then gone');
    // another gear, a part pedal or a cold engine is never compared
    t += 10000;
    pull(4, 300, 100, true); pull(3, 300, 80, true); pull(3, 300, 100, false);
    assert.strictEqual(p.view(t), null, 'other gear, part pedal, cold: no mark');
    const f = Object.assign(D.frameAt(1200), { power: { pct: 18 }, cold: null });
    H.LAYOUTS.forEach((layout) => { const c = new Canvas(H.IW, H.IH); H.draw(c, Object.assign({}, f, { layout })); });
    assert.strictEqual(P.DEFAULTS.powerMark, true);
    assert.ok(require('../apps/p96_hud/app.json').signals['de.bmw.powertrain.AcceleratorPedal'], 'the pedal is listed');
    console.log('ok   p96_hud less power mark (T588)');
}

// the settings exist with their defaults
assert.strictEqual(P.DEFAULTS.hudTemps, 'always');
assert.strictEqual(P.DEFAULTS.hudTyre, true);
assert.strictEqual(P.DEFAULTS.gearLetter, false);
const app = require('../apps/p96_hud/app.json');
P.APP_ROWS.forEach((r) => {
    const s = app.settings.find((x) => x.key === r.key);
    assert.ok(s, r.key + ' in app.json');
    assert.deepStrictEqual(s.default, r.default, r.key + ': the same default in app.json');
    if (r.options) assert.deepStrictEqual(s.options, r.options, r.key + ': the same choices in app.json');
});
assert.strictEqual(P.DEFAULTS.turnArrows, true);
assert.ok(app.signals['de.bmw.body.Light'], 'the turn signal is listed');

// T720: Pressure and Torque beside Units; the frame stays in bar and Nm, only the shown values convert
{
    const keys = P.APP_ROWS.map((r) => r.key);
    assert.ok(keys.indexOf('pressUnit') === keys.indexOf('units') + 1 && keys.indexOf('torqueUnit') === keys.indexOf('units') + 2, 'Pressure and Torque right after Units');
    const get = (o) => (k) => o[k];
    const f = { readouts: [{ label: 'Boost', value: 1.2, unit: 'bar' }, { label: 'Oil', value: 90, unit: '°C' }] };
    assert.strictEqual(P.shown(f, P.unitsOf(get({ units: 'metric' }))), f, 'metric with bar: the frame as it is');
    const psi = P.shown(f, P.unitsOf(get({ units: 'metric', pressUnit: 'psi' })));
    assert.deepStrictEqual([psi.readouts[0].value, psi.readouts[0].unit, psi.readouts[1].value], ['17.4', 'psi', '90'], 'psi chosen while metric');
    assert.deepStrictEqual(P.shown(f, P.unitsOf(get({ units: 'metric', pressUnit: 'kpa' }))).readouts[0], { label: 'Boost', value: '120', unit: 'kPa' });
    assert.strictEqual(P.shown(f, P.unitsOf(get({ units: 'imperial', pressUnit: 'bar' }))).readouts[0].value, '1.20', 'bar kept under Imperial');
    assert.strictEqual(f.readouts[0].value, 1.2, 'the frame itself stays in bar');
    assert.strictEqual(P.unitsOf(get({ units: 'metric', torqueUnit: 'lbft' })).torqueU, 'lb-ft');
    assert.strictEqual(P.unitsOf(get({ units: 'imperial', torqueUnit: 'nm' })).torqueU, 'Nm');
    assert.strictEqual(P.unitsOf(get({ units: 'uk' })).torqueU, 'lb-ft', 'Match units: lb-ft with miles, as before');
}

console.log('p96_hud_extras: ok');
