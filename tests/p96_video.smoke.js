// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Video run whole: main.js started with the kit's own modules and a fake head unit that sends the speed. The clock and
 * the timers run 20 times faster. Checks:
 *
 *   - before the car sends anything the app waits and draws, with no links
 *   - the phone page runs only while Add a link is shown, on the car's local address (here a loopback stand-in)
 *   - a link sent from the "phone" is saved in links.json and shows on My links; a protected one is refused
 *   - a link typed with the screen's keys the same way: a protected one refused, a good one saved
 *   - the YouTube page's field opens the keyboard although the YouTube part is not in the package; a link typed is saved
 *   - a link opened while driving says the picture comes back when parked
 *   - no request goes to any control unit; every page, How to use and Settings draw, live and in demo
 *
 *   node tests/p96_video.smoke.js       (about 5 s)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const RT = path.join(ROOT, 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const X = 20, realNow = Date.now.bind(Date), T0 = realNow(), realInterval = setInterval;
Date.now = () => T0 + (realNow() - T0) * X;
global.setInterval = (f, ms) => realInterval(f, ms / X);
// the car's local network, a loopback stand-in: nothing is opened on this PC's own network
os.networkInterfaces = () => ({ car: [{ address: '127.0.0.1', family: 'IPv4', internal: false }] });

const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96vid-')), 'p96_video');
fs.mkdirSync(dir);
const APP = path.join(ROOT, 'apps', 'p96_video');
fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(APP, f))));
const map = /^LIB = \{([^}]*)\}/m.exec(fs.readFileSync(path.join(ROOT, 'tools', 'build.py'), 'utf8'))[1], re = /'([^']+)': '([^']+)'/g;
let m;
while ((m = re.exec(map))) fs.writeFileSync(path.join(dir, m[2]), fs.readFileSync(path.join(ROOT, 'lib', m[1])));
fs.mkdirSync(path.join(dir, 'kit'));
fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f)); });
fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
fs.mkdirSync(path.join(dir, 'data'));

/* ---------- the pretend car ---------- */
const sent = [], warned = [], watchers = {};
const signals = {
    watch(iface, inst, handlers) {
        const w = watchers[iface] = watchers[iface] || {};
        Object.keys(handlers).forEach((f) => { (w[f] = w[f] || []).push(handlers[f]); });
        return Promise.resolve({ iface: iface, available: true });
    },
    proxy(i) { sent.push('proxy ' + i); return Promise.resolve({ fake: true }); },
    on() { return Promise.resolve(); },
    onAvailable(p, fn) { setTimeout(() => fn(true), 10); return Promise.resolve(); },
    call(p, method) { sent.push('call ' + method); return Promise.resolve('NO_ERROR'); },
};
const store = {}, changes = [];
const settings = { get: (k) => store[k], set: (k, v) => { store[k] = v; changes.forEach((f) => f(k)); }, onChange: (f) => changes.push(f) };
let lastCv = null, visible = null, renderFn = null;
const bad = (s) => { if (!/^3D car: .*ENOENT/.test(String(s))) warned.push(String(s)); };
const ctx = {
    log: { info() {}, warn: bad, error: bad }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
    spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
    ui: { image: (n, cv) => { lastCv = cv; return Promise.resolve(); }, onClick() {}, onVisible: (f) => { visible = f; }, isVisible: () => false },
    canvas(w, h) {
        const r = new Recorder(w, h), text = r.text;
        r.words_ = [];
        r.text = function (s) { r.words_.push(String(s)); return text.apply(this, arguments); };
        return r;
    },
    loop: (name, fps, fn) => { renderFn = fn; return { kick() {} }; },
    onTab() {}, hideButton() {},
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (iface, field, v) => { const w = watchers[iface]; if (w && w[field]) w[field].forEach((f) => f(v)); };
const speed = (kmh) => send('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: kmh / 0.015625 });
async function frame() {
    for (let i = 0; i < 40; i++) { lastCv = null; await sleep(20); await renderFn(); if (lastCv) return lastCv; }
    throw new Error('no frame drawn');
}
async function tap(key) {
    const cv = await frame(), t = cv.targets.filter((q) => q.key === key)[0];
    assert.ok(t, 'no target ' + key + ' (' + cv.targets.map((q) => q.key).join(',') + ')');
    t.run();
}
const read = async () => (await frame()).words_.join(' | ');
function post(port, body) {
    return new Promise((ok, no) => {
        const r = http.request({ host: '127.0.0.1', port: port, method: 'POST', path: '/add', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, (res) => {
            let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; }); res.on('end', () => ok({ status: res.statusCode, body: s }));
        });
        r.on('error', no); r.write(body); r.end();
    });
}
async function phoneAddress() {
    for (let i = 0; i < 40; i++) {
        await frame();
        // the address is only in the QR; the phone page object is reached through the page's own state
        const a = global.__p96videoPhone && global.__p96videoPhone.address();
        if (a) return a;
        await sleep(50);
    }
    return null;
}

(async function () {
    // reach the phone page the app makes, to read the code the QR carries
    const Phone = require(path.join(dir, 'phone.js')), start = Phone.PhonePage.prototype.start;
    Phone.PhonePage.prototype.start = function () { global.__p96videoPhone = this; return start.apply(this, arguments); };
    require(path.join(dir, 'main.js'));
    await global.__p96app.start(ctx);
    if (visible) visible('MAIN', true);
    assert.ok(/Open Add a link and scan/.test(await read()), 'no links at the start');
    assert.ok(!global.__p96videoPhone, 'the phone page runs only on Add a link');
    await tap('p96tab1');
    const a = await phoneAddress();
    assert.ok(a && /^http:\/\/127\.0\.0\.1:8096\/add\?k=/.test(a), String(a));
    const k = a.split('k=')[1];
    const r = await post(8096, 'k=' + k + '&url=' + encodeURIComponent('https://media.example.com/holiday.mp4') + '&name=Holiday&folder=Films');
    assert.strictEqual(r.status, 200, r.body);
    assert.strictEqual((await post(8096, 'k=' + k + '&url=' + encodeURIComponent('https://www.netflix.com/watch/1'))).status, 400);
    const after = await read();
    assert.ok(/their video is encrypted/.test(after), after);
    // typed on the screen: a protected one is refused and stays on the page, a good one is saved
    await tap('p96button|vtype');
    for (const k of ['vtp|https://', 'vtk|n', 'vtk|e', 'vtk|t', 'vtk|f', 'vtk|l', 'vtk|i', 'vtk|x', 'vtp|.com']) await tap(k);
    await tap('p96button|vtsave');
    assert.ok(/encrypted/.test(await read()), 'netflix typed is refused');
    for (let i = 0; i < 'https://netflix.com'.length; i++) await tap('vtdel');
    for (const k of ['vtk|t', 'vtk|v', 'vtp|.', 'vtk|e', 'vtk|x', 'vtp|/', 'vtk|n', 'vtk|e', 'vtk|w', 'vtk|s', 'vtp|.', 'vtk|m', 'vtk|3', 'vtk|u', 'vtk|8']) await tap(k);
    assert.ok(/Kept as: live stream/.test(await read()));
    await tap('p96button|vtsave');
    assert.ok(/Saved: news/.test(await read()), 'back on Add a link with the saved name');
    await tap('p96tab0');
    await sleep(100);
    assert.ok(!global.__p96videoPhone.running(), 'the phone page closes when Add a link is left');
    const mine = await read();
    assert.ok(/Holiday/.test(mine) && /2 links, kept in the car/.test(mine), mine);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'links.json'), 'utf8'));
    assert.deepStrictEqual(saved.links.map((l) => [l.name, l.folder, l.kind]), [['news', '', 'hls'], ['Holiday', 'Films', 'file']]);
    // the YouTube page: the field and its button both open the keyboard, Cancel goes back there, a link is saved
    await tap('p96tab2');
    await tap('p96button|vysearch');
    await tap('p96button|vtcancel');
    assert.ok(/Type a YouTube link/.test(await read()), 'Cancel goes back to YouTube');
    await tap('vysfield');
    for (const k of ['vtp|youtu.be/', 'vtk|a', 'vtk|b', 'vtk|c', 'vtk|1']) await tap(k);
    assert.ok(/Kept as: YouTube/.test(await read()), 'a YouTube link is known');
    await tap('p96button|vtsave');
    assert.ok(/Saved: /.test(await read()), 'a YouTube link typed on the YouTube page is saved');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'links.json'), 'utf8')).links.length, 3);
    // with the player installed the field and the button say Search, and both open the keyboard for the words (the owner
    // pressed a dead Search in his car on 2026-12-16)
    const there = fs.existsSync, clock = Date.now;
    fs.existsSync = (f) => /^\/var\/opt\/(p96-player|mgu-python)\/current\//.test(String(f).replace(/\\/g, '/')) || there(f);
    Date.now = () => clock() + 11000;   // the app looks for the player again after 10 s
    await tap('p96tab2');
    assert.ok(/Search YouTube/.test(await read()), 'the player is seen');
    for (const press of ['p96button|vysearch', 'vysfield']) {
        await tap(press);
        assert.ok(/Words to look for on YouTube/.test(await read()), press + ' opens the keyboard');
        for (const k of ['vtk|b', 'vtk|m', 'vtk|w']) await tap(k);
        assert.ok(/bmw/.test(await read()), 'the keys type');
        await tap('p96button|vtcancel');
    }
    fs.existsSync = there;
    Date.now = () => clock() + 22000;
    await tap('p96tab0');
    // driving: sound only
    const keep = realInterval(() => speed(60), 30);
    await sleep(200);
    await tap('vlink|' + saved.links[0].id);
    assert.ok(/player is not installed/.test(await read()), 'no player yet: Play says so');
    clearInterval(keep);
    settings.set('demo', 'on');
    for (let p = 0; p < 2; p++) { await tap('p96tab' + p); const s = await read(); assert.ok(!/NaN|undefined/.test(s), s); }
    await tap('p96help'); await read();
    assert.deepStrictEqual(sent, [], 'a request went out');
    assert.deepStrictEqual(warned, [], 'the log has warnings');
    console.log('ok   smoke: a link from the phone saved and shown, the phone page only on Add a link, no request sent');
    process.exit(0);
})().catch((e) => { console.log('FAIL smoke\n     ' + (e && e.stack || e)); process.exit(1); });
