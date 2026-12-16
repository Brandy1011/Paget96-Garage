// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Odd values into every subscription (T425): each app is started whole on a pretend head unit that answers nothing,
 * then every field it watches is sent null, nothing, a wrong type, NaN and numbers far out of range, and every
 * diagnostic answer handler a cut or empty frame. The kit catches a handler that throws, but the page could then
 * stay blank or keep a half set value: so each app must take every one without throwing, and its page (and its
 * home-screen widget, where it has one) must still draw a frame after them.
 *
 *   node tools/odd_values.js                 every app in apps/, each in a process of its own
 *   node tools/odd_values.js p96_hud ...     these apps only
 *   ODD_TRACE=1 node tools/odd_values.js --one p96_hud    one app here, each field and step as it goes (stderr)
 *
 * Exit code 1 when an app threw or did not draw; each problem is one line: the app, the field, the value, the error.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const APPS = path.join(ROOT, 'apps');

/* ---------- the values sent ---------- */
// a struct whose every field (at any depth) is v: the app reads the fields it knows and gets v for each
function allFields(v, name) {
    const p = new Proxy({}, {
        get(t, k) {
            if (typeof k === 'symbol' || k === 'then' || k === 'toJSON' || k === 'constructor') return undefined;
            if (k === 'valueOf') return () => NaN;
            if (k === 'toString') return () => '[odd ' + name + ']';
            if (k === 'length') return 0;
            return v === DEEP ? p : v;
        },
        has: () => true,
        ownKeys: () => [],
    });
    return p;
}
const DEEP = {};
const ODD = [
    ['nothing', undefined], ['null', null], ['a word', 'x'], ['NaN', NaN], ['-1', -1], ['1e12', 1e12], ['an empty list', []],
    ['an empty struct', {}], ['true', true],
].concat([
    ['every field null', null], ['every field nothing', undefined], ['every field NaN', NaN], ['every field a word', 'x'],
    ['every field 1e12', 1e12], ['every field -1e12', -1e12], ['every field -1', -1], ['every field a struct of the same', DEEP],
].map((o) => [o[0], allFields(o[1], o[0])]));
// what a diagnostic answer handler (signals.on) gets: a frame cut short, empty, or none
const ODD_FRAMES = [
    ['nothing', undefined], ['null', null], ['an empty struct', {}], ['no bytes', { udsResponse: Buffer.alloc(0) }],
    ['3 bytes', { udsResponse: Buffer.from([0, 0, 0]) }], ['a header only', { udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0, 0]) }],
    ['a refusal cut short', { udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0, 0, 0x7F]) }],
    ['an answer with no data', { udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0, 0, 0x62]) }],
    ['a word', { udsResponse: 'x' }],
];

/* ---------- one app, in this process ---------- */
async function one(id) {
    process.env.GARAGE_MENU = 'off';
    const RT = path.join(ROOT, 'kit', 'runtime');
    const { Recorder } = require(path.join(RT, 'record'));
    const APP = path.join(APPS, id);
    // in a folder of its own, laid out as the build lays it out (lib/ files beside the app as garage_*.js)
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96odd-')), id);
    fs.mkdirSync(dir);
    fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.copyFileSync(path.join(APP, f), path.join(dir, f)));
    const shipped = {};
    const m = /^LIB = (\{.*\})/m.exec(fs.readFileSync(path.join(ROOT, 'tools', 'build.py'), 'utf8'));
    if (m) Object.assign(shipped, JSON.parse(m[1].replace(/'/g, '"')));
    fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => /\.js$/.test(f)).forEach((f) => {
        const as = shipped[f] || 'garage_' + f;
        fs.copyFileSync(path.join(ROOT, 'lib', f), path.join(dir, as));
        LIB_AS['apps/' + id + '/' + as] = 'lib/' + f;    // an error in a copy is said where it is in the repo
    });
    fs.mkdirSync(path.join(dir, 'kit'));
    fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f), fs.statSync(path.join(RT, f)).isDirectory() ? 'junction' : 'file'); });
    fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
    fs.mkdirSync(path.join(dir, 'data'));

    const problems = [];
    const say = (s) => { if (problems.indexOf(s) < 0) problems.push(s); };
    let phase = 'start';
    process.on('unhandledRejection', (e) => say(phase + ': a promise failed: ' + first(e)));
    process.on('uncaughtException', (e) => say(phase + ': ' + first(e)));

    // the pretend head unit: every watch is there, nothing ever answers on its own
    const watched = [], frameFns = [];
    const signals = {
        watch(iface, inst, handlers) {
            Object.keys(handlers || {}).forEach((f) => { if (typeof handlers[f] === 'function') watched.push({ iface: iface, field: f, fn: handlers[f] }); });
            return Promise.resolve({ iface: iface, available: true, proxy: { of: iface }, shutdown: () => Promise.resolve(), refresh() {}, read: () => Promise.resolve(false) });
        },
        proxy: () => Promise.resolve({ fake: true }),
        on(p, name, fn) { frameFns.push({ name: name, fn: fn }); return Promise.resolve(); },
        onAvailable(p, fn) { setTimeout(() => fn(true), 10); return Promise.resolve(); },
        call: () => Promise.resolve('NO_ERROR'),
        set: () => Promise.resolve(),
        test: () => Promise.resolve(false),
    };
    const store = {}, changes = [];
    const settings = { get: (k) => store[k], set: (k, v) => { store[k] = v; changes.forEach((f) => f(k)); }, onChange: (f) => changes.push(f) };
    let drawnFrames = 0, visible = null;
    const loops = [];
    let widgetFn = null;
    const quiet = () => {};
    const ui = new Proxy({
        image: () => { drawnFrames++; return Promise.resolve(); },
        onVisible: (f) => { visible = f; }, isVisible: () => true,
    }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' || k === 'then' ? undefined : () => Promise.resolve()) });
    const ctx = new Proxy({
        log: { info: quiet, warn: quiet, error: quiet, debug: quiet }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
        spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')), ui: ui,
        canvas: (w, h) => new Recorder(w, h),
        loop: (name, fps, fn) => { loops.push({ name: name, fn: fn }); return { kick() {}, stop() {} }; },
        widget: { loop: (fps, fn) => { widgetFn = fn; }, set() {}, onTap() {} },
        controller: { grab() {}, onInput() {} },
        sheet: () => false, theme: () => ({}),
        initialized: Promise.resolve(true),      // the kit's promise (mgu.js): the app is registered
    }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' || k === 'then' ? undefined : () => undefined) });

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    require(path.join(dir, 'main.js'));
    const app = global.__p96app;
    if (!app || typeof app.start !== 'function') return ['start: main.js gave the kit no app'];
    try { await app.start(ctx); } catch (e) { return ['start: ' + first(e)]; }
    if (visible) try { visible((ctx.spec.states && ctx.spec.states[0]) || 'MAIN', true); } catch (e) { say('shown: ' + first(e)); }
    // the watches an app sets up after its start (some wait for others): until none came for 1.5 s, 10 s at most
    for (let n = -1, i = 0; i < 20 && n !== watched.length + frameFns.length; i++) { n = watched.length + frameFns.length; await sleep(1500); }

    async function draw(when) {
        phase = 'drawing ' + when;
        if (process.env.ODD_TRACE) console.error(process.uptime() + ' ' + phase);
        for (const l of loops) {
            const before = drawnFrames;
            let ok = false;
            for (let i = 0; i < 20 && !ok; i++) {
                try { await l.fn(); } catch (e) { say('drawing ' + l.name + ' ' + when + ': ' + first(e)); break; }
                ok = drawnFrames > before;
                if (!ok) await sleep(25);
            }
            if (!ok) say('drawing ' + l.name + ' ' + when + ': no frame');
        }
        if (widgetFn) for (const big of [false, true]) {
            try { if (!widgetFn({ spawnId: 1, big: big })) say('widget ' + when + ': no picture'); } catch (e) { say('widget ' + when + ': ' + first(e)); }
        }
    }
    await draw('at the start');
    if (problems.length) return problems.map((s) => s + ' (before any odd value: the pretend head unit is not enough for this app)');
    phase = 'odd values';
    for (const w of watched) {
        if (process.env.ODD_TRACE) console.error(Date.now() % 100000 + ' ' + w.iface + '.' + w.field);
        for (const o of ODD) {
            try { await w.fn(o[1]); } catch (e) { say(w.iface.replace(/^de\.bmw\.[a-z]+\./, '') + '.' + w.field + ' sent ' + o[0] + ': ' + first(e)); }
        }
    }
    for (const f of frameFns) {
        for (const o of ODD_FRAMES) {
            try { await f.fn(o[1]); } catch (e) { say('diagnostic answer (' + f.name + ') ' + o[0] + ': ' + first(e)); }
        }
    }
    await sleep(300);
    await draw('after the odd values');
    console.error(id + ': ' + watched.length + ' fields, ' + frameFns.length + ' answer handlers, ' + loops.length + ' pages' + (widgetFn ? ', a widget' : ''));
    return problems;
}
const LIB_AS = {};
// the error and the first line of ours it came from, as a repo path (kit/runtime/car.js:144:13)
function first(e) {
    const s = String(e && e.stack || e).split('\n'), at = s.filter((l) => /p96odd-|[\\/](kit|lib|apps)[\\/]/.test(l) && !/odd_values\.js/.test(l))[0];
    if (!at) return s[0];
    const where = at.trim().replace(/^at /, '').replace(/^.*\(/, '').replace(/\)$/, '').replace(/^.*p96odd-[^\\/]+[\\/]/, 'apps/')
        .replace(/^.*[\\/](kit|lib|apps)[\\/]/, '$1/').replace(/\\/g, '/');
    const file = where.replace(/(:\d+)+$/, '');
    return s[0] + ' at ' + (LIB_AS[file] ? LIB_AS[file] + where.slice(file.length) : where);
}

/* ---------- every app, each in a process of its own ---------- */
if (process.argv[2] === '--one') {
    one(process.argv[3]).then((p) => { console.log(JSON.stringify(p)); process.exit(0); },
        (e) => { console.log(JSON.stringify(['the run: ' + first(e)])); process.exit(0); });
} else {
    const ids = process.argv.length > 2 ? process.argv.slice(2)
        : fs.readdirSync(APPS).filter((a) => fs.existsSync(path.join(APPS, a, 'main.js'))).sort();
    let bad = 0;
    const run = (id) => spawnSync(process.execPath, [__filename, '--one', id], { encoding: 'utf8', timeout: 240000 });
    // a child stopped from outside (exit 143 or a signal) before it printed anything: a busy machine, not the app (F448).
    // It runs once more and says so; a second stop, our own 240 s limit (a hang) or a child that ran and failed is
    // reported as it is.
    const killed = (r) => !r.error && !String(r.stdout || '').trim() && (r.status === 143 || r.status === 137 || !!r.signal);
    ids.forEach((id) => {
        let r = run(id);
        if (killed(r)) {
            console.log('note ' + id + ': stopped from outside with no result (' + (r.signal || 'exit ' + r.status) + '), run once more');
            r = run(id);
        }
        let p;
        try { p = JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch (e) { p = ['no result (' + (r.error || r.signal || 'exit ' + r.status) + '): ' + String(r.stderr).split('\n').slice(-4).join(' ')]; }
        if (r.stderr) process.stderr.write(r.stderr.split('\n').filter((l) => /^p96_/.test(l)).map((l) => '     ' + l + '\n').join(''));
        if (!p.length) console.log('ok   ' + id + ': every odd value taken, the page still draws');
        else { bad++; p.forEach((s) => console.log('FAIL ' + id + ': ' + s)); }
    });
    process.exit(bad ? 1 : 0);
}
