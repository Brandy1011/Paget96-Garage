// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Standby run whole on a pretend car: main.js with the kit's own modules and a fake head unit, the car's clock in steps.
 * Checks the trip book (T74): a drive that ended is written down with its fuel, a refuelling is seen, one cut off by the
 * head unit is in the book after the next start, and with Trip book off nothing is written.
 *
 *   node tests/p96_standby.smoke.js       (about 40 s)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const RT = path.join(ROOT, 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

// F430: a free clock 30 times faster let a loaded machine end or split a drive: a stall of a few seconds was minutes of
// silence to the app. While the car drives or stands the clock now moves only in the test's steps (2 s each, every
// 100 ms, the app's 250 ms tick sees one every 5 s at most, inside its 10 s gap), and it runs at the real pace while the test
// taps, so a menu does not hide between the frame that shows a target and the tap. A stall then holds the car's time too.
const T0 = Date.now(), P0 = performance.now(), realNow = () => T0 + (performance.now() - P0);
let pace = 30, fakeAt = T0, realAt = T0;
Date.now = () => fakeAt + (realNow() - realAt) * pace;
const setPace = (n) => { fakeAt = Date.now(); realAt = realNow(); pace = n; };
const STEP_MS = 2000;

// in a folder of its own: an app looks for the others beside it, and the temp folder has thousands of entries
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96sb-')), 'p96_standby');
fs.mkdirSync(dir);
const APP = path.join(ROOT, 'apps', 'p96_standby');
fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(APP, f))));
const LIB = { 'ui.js': 'garage_ui.js', 'engine.js': 'garage_engine.js', 'render.js': 'garage_render.js', 'qr.js': 'garage_qr.js', 'report.js': 'garage_report.js',
    'cartime.js': 'garage_time.js', 'ice.js': 'garage_ice.js', 'paints.js': 'garage_paints.js', 'car3d.js': 'garage_car3d.js', 'warmup.js': 'garage_warmup.js',
    'live.js': 'garage_live.js', 'units.js': 'garage_units.js', 'clip.js': 'garage_clip.js', 'bus.js': 'garage_bus.js', 'reads.js': 'garage_reads.js', 'volts.js': 'garage_volts.js', 'gearoil.js': 'garage_gearoil.js', 'ambient.js': 'garage_ambient.js',
    'drivemode.js': 'garage_drivemode.js', 'uplink.js': 'garage_uplink.js', 'jpeg.js': 'garage_jpeg.js', 'guard.js': 'garage_guard.js', 'battshare.js': 'garage_battshare.js' };
// the shared battery readings in a folder of the run's own, so another run's files are never taken (T710)
process.env.P96_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'p96sb-tmp-'));
Object.keys(LIB).forEach((f) => fs.writeFileSync(path.join(dir, LIB[f]), fs.readFileSync(path.join(ROOT, 'lib', f))));
fs.mkdirSync(path.join(dir, 'kit'));
fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f)); });
fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
fs.mkdirSync(path.join(dir, 'data'));

/* ---------- the pretend car ---------- */
const sent = [], watchers = {}, tasu = [];
let soc = 40, amps = -40;
const hx = (n) => (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
const u16 = (v) => { const r = Math.round(v) & 0xFFFF; return [r >> 8, r & 0xFF]; };
const s32 = (v) => { const r = Math.round(v) >>> 0; return [r >>> 24, (r >> 16) & 255, (r >> 8) & 255, r & 255]; };
const SME = {
    0xDDBC: () => u16(soc / 0.1), 0xDDB4: () => u16(355 / 0.01), 0xDD69: () => s32(amps / 0.01), 0xDD7B: () => [92],
    0xDFA5: () => { const o = []; for (let i = 0; i < 96; i++) o.push.apply(o, u16((3.72 + (i === 7 ? -0.012 : 0)) / 0.001)); return o; },
    0xDDC0: () => u16(17 / 0.01).concat(u16(20 / 0.01), u16(18 / 0.01)),
};
function reply(target, sid, data) {
    if (target !== 0x07) return null;        // nothing else answers: no engine unit was ever asked for anything
    if (sid !== 0x22) return [0x7F, sid, 0x11];
    const did = (data[0] << 8) | data[1], f = SME[did];
    return f ? [0x62, data[0], data[1]].concat(f()) : [0x7F, 0x22, 0x31];
}
const signals = {
    // every watch keeps its own handlers, as on the head unit (the app and lib/ui.js both watch VehicleCondition)
    watch(iface, inst, handlers) {
        const w = watchers[iface] = watchers[iface] || {};
        Object.keys(handlers).forEach((f) => { (w[f] = w[f] || []).push(handlers[f]); });
        return Promise.resolve({ iface: iface, available: true, proxy: { of: iface } });
    },
    proxy() { return Promise.resolve({ fake: true }); },
    on(p, name, fn) { tasu.push(fn); return Promise.resolve(); },
    onAvailable(p, fn) { setTimeout(() => fn(true), 10); return Promise.resolve(); },
    call(p, method, req) {
        const data = Array.prototype.slice.call(req.udsData);
        sent.push(hx(req.targetAddress) + ' ' + hx(req.serviceID) + ' ' + data.map(hx).join(' '));
        const r = reply(req.targetAddress, req.serviceID, data);
        if (r) setTimeout(() => tasu.forEach((h) => h({ udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, req.targetAddress, 0, 0].concat(r)) })), 5);
        return Promise.resolve('NO_ERROR');
    },
};
const store = {}, changes = [];
const settings = { get: (k) => store[k], set: (k, v) => { store[k] = v; changes.forEach((f) => f(k)); }, onChange: (f) => changes.push(f) };
let lastCv = null, visible = null, renderFn = null;
const ctx = {
    log: { info() {}, warn() {}, error() {} }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
    spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
    ui: { image: (n, cv) => { lastCv = cv; return Promise.resolve(); }, onClick() {}, onVisible: (f) => { visible = f; }, isVisible: () => false },
    canvas: (w, h) => new Recorder(w, h),
    loop: (name, fps, fn) => { renderFn = fn; return { kick() {} }; },
    onTab() {}, hideButton() {},
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (iface, field, v) => { const w = watchers[iface]; if (w && w[field]) w[field].forEach((f) => f(v)); };
const car = (speed, rpm) => {
    send('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: rpm * 4 });
    send('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: speed / 0.015625 });
    send('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: (8 + 40) * 2 });
};
/** n steps of the car's clock, fn(i) at each: the clock stands between them (F430). */
async function steps(n, fn) {
    setPace(0);
    for (let i = 0; i < n; i++) { fn(i); fakeAt += STEP_MS; await sleep(100); }
}
async function frame() { lastCv = null; await sleep(20); await renderFn(); return lastCv; }
async function tap(key) {
    const cv = await frame(), t = cv && cv.targets.filter((q) => q.key === key)[0];
    assert.ok(t, 'no target ' + key + ' (' + (cv ? cv.targets.map((q) => q.key).join(',') : 'no frame') + ')');
    t.run();
}

const KOMBI = 'de.bmw.infotainment.KombiIF';
const tank = (l, km) => send(KOMBI, 'statusRangeTankStatus', { range: 300, fluidLevelFuelTank: l, mileageKilometre: km });
const read = (n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'data', n), 'utf8')); } catch (e) { return null; } };
(async function () {
    const start = new Date(Date.now()).getTime();
    fs.writeFileSync(path.join(dir, 'data', 'standby.json'), JSON.stringify({ seen: [], drives: { list: [{ start: start - 60000, end: start - 30000, km: 3.2, track: [[start - 60000, 0]] }] } }));
    require(path.join(dir, 'main.js'));
    await global.__p96app.start(ctx);
    visible('MAIN', true);
    tank(40, 50000);
    await steps(120, (i) => { car(90, 2000); if (i === 90) tank(37, 50006); });    // 4 minutes of driving: 6 km
    await steps(120, () => car(0, 0));                                             // 4 minutes standing: the drive ended
    let b = read('trips.json');
    assert.ok(b && b.list.length === 2, 'the cut off drive and the new one: ' + JSON.stringify(b));
    assert.ok(b.list[0].km === 3.2 && b.list[0].l === null);
    assert.ok(b.list[1].l === 3 && b.list[1].km > 5 && b.list[1].km < 6.5, JSON.stringify(b.list[1]));
    tank(60, 50006);
    await steps(83, () => car(0, 0));
    // Now playing (T442): a song from the media player shows on the Now playing page; nothing is ever sent to the player
    const MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
    send(MP, 'currentItemMetadata', [{ key: 3, value: 'Smoke Song' }, { key: 5, value: 'Smoke Band' }]);
    send(MP, 'currentItemTime', { elapsed: 30000, total: 180000 });
    send(MP, 'playerState', 1);
    setPace(1);
    await tap('sbwake');           // the menu had faded on the Clock page
    await tap('p96tab5');
    const said = [], plain = ctx.canvas;
    ctx.canvas = (w, h) => { const r = plain(w, h), text = r.text.bind(r); r.text = (s, x, y, z, c, o) => { said.push(String(s)); return text(s, x, y, z, c, o); }; return r; };
    fakeAt += 1000;
    assert.ok(await frame(), 'the Now playing page drew');
    ctx.canvas = plain;
    assert.ok(said.indexOf('Smoke Song') >= 0 && said.indexOf('Smoke Band') >= 0, 'the song shows: ' + said.join(' | '));
    await tap('p96tab0');          // back to the Clock, where the rest goes on
    process.emit('exit');
    b = read('trips.json');
    assert.ok(b.fill && b.fill.l === 23, 'a refuelling: ' + JSON.stringify(b.fill));
    setPace(1);
    await tap('sbwake'); await tap('p96tab3'); assert.ok(await frame());
    settings.set('trips', false);
    await steps(30, () => car(90, 2000));
    process.emit('exit');
    assert.strictEqual(read('trips.json').list.length, 2, 'Trip book off: nothing written');
    assert.ok(read('standby.json'), 'a new drive: standby.json written');
    // F405: a save with nothing changed writes nothing (the file taken away stays away)
    const SB = path.join(dir, 'data', 'standby.json');
    fs.unlinkSync(SB);
    process.emit('exit');
    assert.ok(!fs.existsSync(SB), 'nothing changed: standby.json not written again');
    // F401: the head unit's clock is set back two hours just after a tap: the menu still hides after its 10 s, not two hours later
    setPace(1); await tap('p96tab0'); setPace(30);
    const fast = Date.now;
    Date.now = () => fast() - 7200000;
    let cv = null;
    for (let i = 0; i < 40; i++) { await sleep(50); cv = (await frame()) || cv; }
    assert.ok(cv && cv.targets.some((q) => q.key === 'sbwake') && !cv.targets.some((q) => q.key === 'p96tab1'),
        'clock set back: the menu hid (' + (cv ? cv.targets.map((q) => q.key).join(',') : 'no frame') + ')');
    settings.set('demo', 'on'); assert.ok(await frame());
    console.log('ok   smoke: Standby ran, 2 trips in the book');
    process.exit(0);
})().catch((e) => { console.log('FAIL smoke: ' + (e && e.stack || e)); process.exit(1); });
