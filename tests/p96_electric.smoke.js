// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
// a /tmp of its own: another app's test asking the battery at the same moment (lib/battshare.js claims) never stops these reads
process.env.P96_TMP = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'p96el-tmp-'));
/**
 * Electric run whole, on a pretend plug-in hybrid: main.js started with the kit's own modules and a fake head unit
 * whose battery unit (SME, 0x07) answers the charge, the pack's voltage and current, the cells and the health. The
 * clock runs 20 times faster so the minutes pass in seconds. Checks:
 *
 *   - the car is found to be a plug-in hybrid from the battery unit's answers
 *   - only reads (service 22) ever go out, and only to the battery unit (nothing to the engine unit: a petrol car
 *     with the app installed is asked nothing but the charge, which its missing battery unit never answers)
 *   - a charge while parked is logged when the car drives off, with its power curve
 *   - the car locked and left: nothing is asked
 *   - the head unit clock set back a year: the reads go on, and a battery health saved under a date to come is
 *     asked again (F401)
 *   - every page draws, live and in demo
 *   - the Readings page: the drive motor, inverter and charger are asked only while it is shown, and shown decoded
 *
 *   node tests/p96_electric.smoke.js       (about 15 s)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const RT = path.join(ROOT, 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const realNow = Date.now.bind(Date), T0 = realNow();
let clockBack = 0;            // the head unit's clock set back (ms)
Date.now = () => T0 + (realNow() - T0) * 20 - clockBack;
// the steady clock runs 20 times faster too, and is never set back
const realHr = process.hrtime, H0 = realHr();
process.hrtime = function (prev) {
    const d = realHr(H0), ms = H0[0] * 1e3 + H0[1] / 1e6 + (d[0] * 1e3 + d[1] / 1e6) * 20 - (prev ? prev[0] * 1e3 + prev[1] / 1e6 : 0);
    const sec = Math.floor(ms / 1000);
    return [sec, Math.round((ms - sec * 1000) * 1e6)];
};

// in a folder of its own: an app looks for the others beside it, and the temp folder has thousands of entries
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96el-')), 'p96_electric');
fs.mkdirSync(dir);
const APP = path.join(ROOT, 'apps', 'p96_electric');
fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(APP, f))));
const LIB = { 'ui.js': 'garage_ui.js', 'engine.js': 'garage_engine.js', 'render.js': 'garage_render.js', 'qr.js': 'garage_qr.js', 'report.js': 'garage_report.js',
    'cartime.js': 'garage_time.js', 'paints.js': 'garage_paints.js', 'car3d.js': 'garage_car3d.js', 'warmup.js': 'garage_warmup.js',
    'live.js': 'garage_live.js', 'units.js': 'garage_units.js', 'clip.js': 'garage_clip.js', 'bus.js': 'garage_bus.js', 'reads.js': 'garage_reads.js', 'volts.js': 'garage_volts.js', 'gearoil.js': 'garage_gearoil.js',
    'drivemode.js': 'garage_drivemode.js', 'ambient.js': 'garage_ambient.js', 'guard.js': 'garage_guard.js', 'battshare.js': 'garage_battshare.js' };
Object.keys(LIB).forEach((f) => fs.writeFileSync(path.join(dir, LIB[f]), fs.readFileSync(path.join(ROOT, 'lib', f))));
fs.mkdirSync(path.join(dir, 'kit'));
fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f)); });
fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
fs.mkdirSync(path.join(dir, 'data'));
// a battery health saved under a date five years ahead (the clock was wrong then): it counts as old, so it is asked again
fs.writeFileSync(path.join(dir, 'data', 'electric.json'), JSON.stringify({ v: 1, soh: 80, sohT: T0 + 5 * 365 * 86400000 }));

/* ---------- the pretend car ---------- */
const writes = [], sent = [], watchers = {}, tasu = [];
let soc = 40, amps = -40;
const hx = (n) => (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
const u16 = (v) => { const r = Math.round(v) & 0xFFFF; return [r >> 8, r & 0xFF]; };
const s32 = (v) => { const r = Math.round(v) >>> 0; return [r >>> 24, (r >> 16) & 255, (r >> 8) & 255, r & 255]; };
const SME = {
    0xDDBC: () => u16(soc / 0.1), 0xDDB4: () => u16(355 / 0.01), 0xDD69: () => s32(amps / 0.01), 0xDD7B: () => [92],
    0xDFA5: () => { const o = []; for (let i = 0; i < 96; i++) o.push.apply(o, u16((3.72 + (i === 7 ? -0.012 : 0)) / 0.001)); return o; },
    0xDDC0: () => u16(17 / 0.01).concat(u16(20 / 0.01), u16(18 / 0.01)),
};
// the drive electronics (0x1A) and the charger (0x15): 40.56 and 42.12 degC, inverter 39 degC, charger board 31.2, 3.7 kW at 94 %
const EME = { 0xDEA6: () => u16(2600).concat(u16(2700)), 0xDE8C: () => { const o = u16(2500).concat(u16(2500), u16(2500)); while (o.length < 22) o.push(0); return o.concat(u16(2000)); } };
const LAD = { 0xDE85: () => [0x5E, 0x5E].concat(u16(3700)) };
function reply(target, sid, data) {
    const other = target === 0x1A ? EME : target === 0x15 ? LAD : null;
    if (other && sid === 0x22) { const g = other[(data[0] << 8) | data[1]]; return g ? [0x62, data[0], data[1]].concat(g()) : [0x7F, 0x22, 0x31]; }
    if (target !== 0x07) return null;        // nothing else answers: no engine unit was ever asked for anything
    if (sid !== 0x22) return [0x7F, sid, 0x11];
    const did = (data[0] << 8) | data[1], f = SME[did];
    return f ? [0x62, data[0], data[1]].concat(f()) : [0x7F, 0x22, 0x31];
}
const pollOf = {};        // interface -> the re-read the app asked for (kit signals.js opts.pollMs)
const hiddenOf = {};      // interface -> opts.hiddenPoll, when the app gave one (T706)
const signals = {
    // every watch keeps its own handlers, as on the head unit (the app and lib/ui.js both watch VehicleCondition)
    watch(iface, inst, handlers, log, opts) {
        if (opts && opts.pollMs) pollOf[iface] = opts.pollMs;
        if (opts && 'hiddenPoll' in opts) hiddenOf[iface] = opts.hiddenPoll;
        const w = watchers[iface] = watchers[iface] || {};
        Object.keys(handlers).forEach((f) => { (w[f] = w[f] || []).push(handlers[f]); });
        return Promise.resolve({ iface: iface, available: true, proxy: { of: iface } });
    },
    set(p, field, value) { writes.push([p.of.split('.').pop() + '.' + field, value.operationTargetModeDrivingExperience]); return Promise.resolve(); },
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
const texts = [];          // every text drawn, to find the Readings page's words
const ctx = {
    log: { info() {}, warn() {}, error() {} }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
    spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
    ui: { image: (n, cv) => { lastCv = cv; return Promise.resolve(); }, onClick() {}, onVisible: (f) => { visible = f; }, isVisible: () => false },
    canvas: (w, h) => { const r = new Recorder(w, h), tx = r.text.bind(r); r.text = function (s) { texts.push(String(s)); return tx.apply(null, arguments); }; return r; },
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
async function frame() { lastCv = null; await sleep(20); await renderFn(); return lastCv; }
async function tap(key) {
    const cv = await frame(), t = cv && cv.targets.filter((q) => q.key === key)[0];
    assert.ok(t, 'no target ' + key + ' (' + (cv ? cv.targets.map((q) => q.key).join(',') : 'no frame') + ')');
    t.run();
}

(async function () {
    require(path.join(dir, 'main.js'));
    await global.__p96app.start(ctx);
    visible('MAIN', true);
    // the car sends its speed only when it changes: without a re-read a steady speed adds no km (F315)
    assert.ok(pollOf['de.bmw.infotainment.vehicle.Vehicle2'] <= 1000, 'speed not re-read every second: ' + pollOf['de.bmw.infotainment.vehicle.Vehicle2']);
    // hidden, only the blower stops its re-reads; what a drive sums or the learning uses keeps them (T706)
    assert.strictEqual(hiddenOf['de.bmw.infotainment.climate.Climate2'], false, 'the blower is re-read while hidden');
    ['vehicle.Vehicle2', 'climate.Climate', 'climate.climatemaster.ClimateMaster', 'drivingexcitement.Efficiencytainment2', 'KombiIF']
        .forEach((s) => assert.ok(hiddenOf['de.bmw.infotainment.' + s] !== false, s + ' stops its re-reads while hidden'));
    assert.ok(hiddenOf['de.bmw.body.steeringwheelcomfort.SteeringWheelClimate'] !== false, 'the wheel heating stops its re-reads while hidden');
    for (let i = 0; i < 20; i++) { car(50, 0); await sleep(100); }
    assert.ok(sent.some((s) => /^07 22 DD BC/.test(s)), 'the charge was not asked');
    let data = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'electric.json'), 'utf8') || '{}');
    // parked and charging: the charge rises 2 % a reading, the pack takes 3.7 kW
    amps = 10.4;
    for (let i = 0; i < 40; i++) { car(0, 0); if (i % 4 === 0) soc += 2; await sleep(100); }
    for (let i = 0; i < 20; i++) { car(30, 0); await sleep(100); }
    // the clock set back a year while driving: the charge is still asked (it froze until the clock caught up, F401)
    clockBack = 365 * 86400000;
    const asked = () => sent.filter((s) => /^07 22 DD BC/.test(s)).length, before = asked();
    for (let i = 0; i < 20; i++) { car(30, 0); await sleep(100); }
    assert.ok(asked() > before, 'the charge was not asked after the clock was set back');
    clockBack = 0;
    process.emit('exit');
    data = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'electric.json'), 'utf8'));
    assert.strictEqual(data.facts.hybrid, true, 'not found as a hybrid');
    assert.strictEqual(data.soh, 92, 'a health saved under a date to come was not asked again: ' + data.soh);
    const log = data.charges.log;
    assert.ok(log.length >= 1, 'no charge logged: ' + JSON.stringify(data.charges).slice(0, 300));
    assert.ok(log[log.length - 1].to - log[log.length - 1].from >= 3);
    assert.ok(log[log.length - 1].curve && log[log.length - 1].peakKw > 3, 'no power curve: ' + JSON.stringify(log[log.length - 1]).slice(0, 200));
    // every page draws, live
    for (let p = 0; p < 6; p++) { await tap('p96tab' + p); await frame(); }
    // nothing asked of the drive electronics or the charger without the Readings page
    assert.ok(!sent.some((s) => /^(1A|15) /.test(s)), 'the motor or charger asked without the Readings page');
    // the Readings page: shown, it asks them and draws their values in words
    settings.set('readings', true);
    const tabs = require(path.join(dir, 'pages.js')).tabsFor({ kind: 'phev', settings: { readings: true } });
    await tap('p96tab' + tabs.indexOf('Readings'));
    // until the replies are on the page, not only asked for (a busy machine answers later)
    // (every value, not only the charger's: a busy machine answers the motor's later; 30 s, never only 10)
    const allIn = (w) => /motor 41, 42/.test(w) && /inverter 39, 39, 39/.test(w) && /charger 31/.test(w) && /3\.7 kW, 94 %/.test(w);
    for (const end = realNow() + 30000; realNow() < end;) { car(30, 0); await sleep(100); texts.length = 0; await frame(); if (allIn(texts.join(' | '))) break; }
    const words = texts.join(' | ');
    assert.ok(allIn(words), 'Readings: ' + texts.filter((q) => q.length < 70).join(' | ').slice(0, 900));
    settings.set('readings', false);
    await tap('p96tab0');
    // only reads, only to the battery unit (and the motor and charger, for the Readings page)
    // (and the car's paint code, once, by lib/ui.js for every app: the vehicle order, read only)
    sent.forEach((s) => assert.ok(/^07 22 /.test(s) || /^1A 22 DE (A6|8C)$/.test(s) || /^15 22 DE 85$/.test(s) || /^(40|10|60) 22 3F 1[CD]$/.test(s) || /^(10|40) 22 3F 06$/.test(s), 'unexpected request ' + s));
    // the driving mode: nothing sent while the two choices are off, then once at a start (T76)
    const state = (n) => send('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', { statusConditionVehicle: n });
    const mode = (m) => send('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: m });
    state(5); mode('PHEV_HYBRID_STANDARD'); state(10); await sleep(900);
    assert.strictEqual(writes.length, 0, 'off: nothing is written');
    settings.set('bcStart', true);
    // the car answers as soon as it is asked: without an answer the app rightly asks once more after 6 s (300 ms here)
    state(5); state(10);
    for (const end = realNow() + 2500; realNow() < end && !writes.length;) await sleep(10);
    assert.deepStrictEqual(writes, [['FES.fesVehicleDynamicSwitchHMI', 'PHEV_BATTERYCONTROL']]);
    mode('PHEV_BATTERYCONTROL'); await sleep(900);
    assert.strictEqual(writes.length, 1, 'once');
    // the car locked and left: nothing more is asked
    send('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', { statusConditionVehicle: 2 });
    await sleep(300);
    // (nothing at all: the paint code read of lib/ui.js stops there too, F82)
    const n = sent.length;
    await sleep(1500);
    assert.strictEqual(sent.length, n, 'asked the car while it was locked and left: ' + sent.slice(n).join(' | '));
    // demo: every page draws
    settings.set('demo', 'on');
    for (let p = 0; p < 6; p++) { await tap('p96tab' + p); await frame(); }
    console.log('ok   smoke: ' + sent.length + ' requests, ' + log.length + ' charge(s) logged');
    process.exit(0);
})().catch((e) => { console.log('FAIL smoke\n     ' + (e && e.stack || e)); process.exit(1); });
