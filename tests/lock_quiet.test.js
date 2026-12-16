// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A car locked and left is left alone (T538, F384): once it has said "parked" for a minute, no app sends it anything.
 *
 * Every app in apps/ is started whole, each in a process of its own, as tools/odd_values.js does it: copied into a
 * folder laid out as the build lays it out, on a pretend head unit. Below the app sit the kit's REAL signals.js,
 * sleep.js, diag.js and readonly-diag.js; only the native SOME/IP binding under them is pretend, and it counts every
 * read (getValue), method call (the diagnostic link's sendTasuRequest among them) and write (setValue) that would
 * reach the car. The car drives, is locked (PARKEN_BN_IO), the app's own timers run through the minute's grace and
 * then 75 s more, and the car wakes. Time runs SPEED times faster than the wall clock (timers, Date and hrtime alike),
 * so a minute of app time takes a few seconds.
 *
 * After the grace nothing may be asked (a request already on its way when the lock came may still answer). The car's
 * own state and the head unit's power mode are not counted: they are how the wake is seen (sleep.js). An app that asked
 * anything before the lock must ask again after the wake.
 *
 * The problems below were there when the test came; each names the app, what it sent and the lane that owns it. A new
 * one fails the test; a listed one that no longer shows up is said, so its line can go.
 *
 *   node tests/lock_quiet.test.js               every app (a few minutes on a busy machine)
 *   node tests/lock_quiet.test.js p96_hud       these apps only
 *   node tests/lock_quiet.test.js --one p96_hud one app here, its result as one line of JSON
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const APPS = path.join(ROOT, 'apps');

const KNOWN = [
    // { app: 'p96_x', lane: 'B', re: /^after the lock: read KombiIF\.something at apps\/p96_x\/main\.js:/ },
];

const SPEED = Number(process.env.LOCKQ_SPEED) || 10;   // app ms per wall clock ms
const SLACK_MS = 3000;          // app time after the guard holds in which a request already on its way still counts as sent before
const QUIET_MS = 75000;         // app time watched after the guard holds
const WAKE_MS = 30000;          // app time watched after the wake
const CHILD_MS = 300000;        // wall clock time one app may take at most
const AT_ONCE = 3;              // apps run side by side
const STILL_MS = 200;           // wall clock ms the process may stand still before the run's clock stops counting it (SPEED times this stays under SLACK_MS)
const TRACE = process.argv.indexOf('--trace') > 0;   // --one <id> --trace: each read and step as it goes (stderr)

/* ---------- one app, in this process ---------- */
// The clock runs k times faster: every timer is due sooner, Date and hrtime go faster, all from one wall clock.
// A process that stands still (a busy machine) for more than STILL_MS counts as STILL_MS only: k times longer, the kit
// would take it for the head unit waking from a suspend and read every watch once (signals.js wakeCheck), a request
// the app never made. A beat reads the clock every 50 ms, so only standing still is cut short, never waiting.
function speedUp(k) {
    const RealDate = Date, realHr = process.hrtime;
    const hrMs = () => { const t = realHr(); return t[0] * 1e3 + t[1] / 1e6; };
    const hr0 = hrMs(), wall0 = RealDate.now();
    let lastReal = hr0, gone = 0;
    const stood = { times: 0 };
    const elapsed = () => {
        const t = hrMs(), d = t - lastReal;
        if (d > STILL_MS) stood.times++;
        gone += Math.min(d, STILL_MS) * k;
        lastReal = t;
        return gone;
    };
    const beat = setInterval(elapsed, 50);
    if (beat.unref) beat.unref();
    const now = () => Math.floor(wall0 + elapsed());
    function FastDate() {
        const a = Array.prototype.slice.call(arguments);
        if (!new.target) return new RealDate(now()).toString();
        return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(a)))() : new RealDate(now());
    }
    FastDate.prototype = RealDate.prototype;
    FastDate.now = now; FastDate.UTC = RealDate.UTC; FastDate.parse = RealDate.parse;
    global.Date = FastDate;
    process.hrtime = function (prev) {
        const v = hr0 + elapsed();
        let s = Math.floor(v / 1000), ns = Math.floor((v - s * 1000) * 1e6);
        if (prev) { s -= prev[0]; ns -= prev[1]; if (ns < 0) { s--; ns += 1e9; } }
        return [s, ns];
    };
    if (typeof BigInt === 'function') process.hrtime.bigint = () => BigInt(Math.floor((hr0 + elapsed()) * 1e6));
    const timers = require('timers');
    const st = global.setTimeout, si = global.setInterval;
    const fastT = function (fn, ms) { const a = Array.prototype.slice.call(arguments); a[1] = (Number(ms) || 0) / k; return st.apply(null, a); };
    const fastI = function (fn, ms) { const a = Array.prototype.slice.call(arguments); a[1] = (Number(ms) || 0) / k; return si.apply(null, a); };
    global.setTimeout = timers.setTimeout = fastT;
    global.setInterval = timers.setInterval = fastI;
    return { now, stood };
}

const LIB_AS = {};
// the first line of ours a stack came from, as a repo path (apps/p96_hud/nav.js:659), the kit's signals.js left out
function where(stack) {
    const lines = String(stack || '').split('\n').slice(1).map((l) => l.trim().replace(/^at (async )?/, '').replace(/^.*\(/, '').replace(/\)$/, ''));
    const ours = lines.map((l) => {
        if (/lock_quiet\.test\.js/.test(l) || /[\\/]kit[\\/]runtime[\\/]signals\.js/.test(l)) return null;
        let w = null;
        if (/p96lockq-/.test(l)) w = l.replace(/^.*p96lockq-[^\\/]+[\\/]/, 'apps/');
        else if (/[\\/](kit|lib|apps)[\\/]/.test(l)) w = l.replace(/^.*[\\/](kit|lib|apps)[\\/]/, '$1/');
        if (!w) return null;
        w = w.replace(/\\/g, '/').replace(/(:\d+):\d+$/, '$1');
        const file = w.replace(/(:\d+)+$/, '');
        return LIB_AS[file] ? LIB_AS[file] + w.slice(file.length) : w;
    }).filter(Boolean);
    return ours.filter((w) => /^apps\//.test(w) && !/\/kit\//.test(w))[0] || ours[0] || 'unknown';
}

async function one(id) {
    const clock = speedUp(SPEED);
    Error.stackTraceLimit = 40;
    process.env.GARAGE_MENU = 'off';
    const RT = path.join(ROOT, 'kit', 'runtime');
    const APP = path.join(APPS, id);
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));

    // in a folder of its own, laid out as the build lays it out (lib/ files beside the app as garage_*.js)
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96lockq-')), id);
    fs.mkdirSync(dir);
    fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.copyFileSync(path.join(APP, f), path.join(dir, f)));
    const shipped = {};
    const m = /^LIB = (\{.*\})/m.exec(fs.readFileSync(path.join(ROOT, 'tools', 'build.py'), 'utf8'));
    if (m) Object.assign(shipped, JSON.parse(m[1].replace(/'/g, '"')));
    fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => /\.js$/.test(f)).forEach((f) => {
        const as = shipped[f] || 'garage_' + f;
        fs.copyFileSync(path.join(ROOT, 'lib', f), path.join(dir, as));
        LIB_AS['apps/' + id + '/' + as] = 'lib/' + f;
    });
    fs.mkdirSync(path.join(dir, 'kit'));
    fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f), fs.statSync(path.join(RT, f)).isDirectory() ? 'junction' : 'file'); });
    fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
    fs.mkdirSync(path.join(dir, 'data'));

    const Sleep = require(path.join(dir, 'kit', 'sleep'));
    const QUIET_IFACES = [Sleep.IFACE, Sleep.POWER_IFACE];

    // the interface configs the installer would make from app.json "signals": r a getter, s a notifier, w a setter;
    // the car's state and the head unit's power mode as every built app has them (kit/tools/build.py PLATFORM_PROXIES)
    const configs = {};
    const sig = spec.signals || {};
    Object.keys(sig).forEach((iface) => {
        const fields = {};
        Object.keys(sig[iface] || {}).forEach((f) => {
            const fl = sig[iface][f];
            if (f[0] === '_' || typeof fl !== 'string') return;
            fields[f] = { getter: fl.indexOf('r') >= 0, notifier: fl.indexOf('s') >= 0, setter: fl.indexOf('w') >= 0 };
        });
        configs[iface.replace(/\./g, '_') + '.json'] = JSON.stringify({ _iface: iface, fields: fields });
    });
    const platform = {};
    platform[Sleep.IFACE] = Sleep.FIELDS;
    platform[Sleep.POWER_IFACE] = [Sleep.POWER_FIELD];
    Object.keys(platform).forEach((iface) => {
        const name = iface.replace(/\./g, '_') + '.json';
        const c = configs[name] ? JSON.parse(configs[name]) : { _iface: iface, fields: {} };
        platform[iface].forEach((f) => { c.fields[f] = c.fields[f] || { getter: iface === Sleep.POWER_IFACE, notifier: true }; });
        configs[name] = JSON.stringify(c);
    });
    const realRead = fs.readFileSync;
    fs.readFileSync = function (f) {
        const s = String(f);
        if (/[\\/](someipInterfaces|someipdefs)[\\/][^\\/]+\.json$/.test(s)) {
            const c = configs[path.basename(s)];
            if (c) return c;
            const e = new Error('ENOENT: no such file, open \'' + s + '\''); e.code = 'ENOENT'; throw e;
        }
        return realRead.apply(fs, arguments);
    };

    // the car: driving, then locked, then in use again
    let carState = 'FAHREN';
    const power = 'FULL_ON_USER_ON';
    const asks = [];            // { t, kind, what, where }
    const made = {};            // interface -> where its watches were made
    const subs = [];            // { iface, field, fn }
    let setUps = 0, guardReads = 0;
    const tell = (iface, field) => {
        if (iface === Sleep.IFACE) return { statusConditionVehicle: carState };
        if (iface === Sleep.POWER_IFACE) return power;
        return undefined;
    };
    const short = (iface) => String(iface).replace(/^.*\./, '');
    const native = {
        buildProxy(cfg, inst) {
            setUps++;
            const iface = cfg && cfg._iface;
            const p = {
                _iface: iface, init: () => Promise.resolve(), isAvailable: () => true, shutdown() {},
                subscribeToAvailability(fn) { setImmediate(() => fn(true)); },
                subscribe(s) {
                    subs.push({ iface: iface, field: s.name, fn: s.onReceive });
                    const v = tell(iface, s.name);
                    if (v !== undefined) setImmediate(() => s.onReceive(v));
                },
                getValue(f) {
                    if (QUIET_IFACES.indexOf(iface) >= 0) { guardReads++; return Promise.resolve(tell(iface, f)); }
                    asks.push({ t: clock.now(), kind: 'read', what: short(iface) + '.' + f, where: (made[iface] || ['unknown']).join(', ') });
                    if (TRACE) trace((clock.now() % 1e6) + ' read ' + f + ' ' + String(new Error().stack).split('\n').slice(2, 6).map((l) => l.trim()).join(' | '));
                    return Promise.reject(new Error('timeout'));        // the car does not answer: no value, nothing changes
                },
                callMethod: () => Promise.resolve('NO_ERROR'),
                setValue: () => Promise.resolve(),
            };
            return Promise.resolve(p);
        },
    };
    const Module = require('module');
    const realLoad = Module._load;
    Module._load = function (name) { return name === 'someip' ? native : realLoad.apply(this, arguments); };
    const signals = require(path.join(dir, 'kit', 'signals'));
    // the app's requests, with where in the app they came from
    const hex = (n) => (typeof n === 'number' ? n.toString(16).toUpperCase().padStart(2, '0') : String(n));
    const realCall = signals.call, realSet = signals.set, realWatch = signals.watch;
    signals.call = function (p, method, params) {
        const what = short(p && p._iface) + '.' + method + (params && params.serviceID !== undefined
            ? ' ' + hex(params.targetAddress) + ' ' + hex(params.serviceID) + ' ' + Array.prototype.slice.call(params.udsData || []).slice(0, 3).map(hex).join('') : '');
        asks.push({ t: clock.now(), kind: 'call', what: what, where: where(new Error().stack) });
        return realCall.apply(this, arguments);
    };
    signals.set = function (p, field) {
        asks.push({ t: clock.now(), kind: 'set', what: short(p && p._iface) + '.' + field, where: where(new Error().stack) });
        return realSet.apply(this, arguments);
    };
    signals.watch = function (iface) {
        const w = where(new Error().stack);
        made[iface] = made[iface] || [];
        if (made[iface].indexOf(w) < 0) made[iface].push(w);
        return realWatch.apply(this, arguments);
    };

    let thrown = 0;
    process.on('unhandledRejection', () => { thrown++; });
    process.on('uncaughtException', () => { thrown++; });

    const store = {}, changes = [];
    const settings = { get: (k) => store[k], set: (k, v) => { store[k] = v; changes.forEach((f) => f(k)); }, onChange: (f) => changes.push(f) };
    const quiet = () => {};
    const trace = TRACE ? (s) => console.error(id + ' ' + s) : quiet;
    let visible = null;
    const loops = [];
    const { Recorder } = require(path.join(RT, 'record'));
    const ui = new Proxy({
        image: () => Promise.resolve(),
        onVisible: (f) => { visible = f; }, isVisible: () => true,
    }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' || k === 'then' ? undefined : () => Promise.resolve()) });
    const ctx = new Proxy({
        log: { info: trace, warn: trace, error: trace, debug: quiet }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
        spec: spec, ui: ui, initialized: Promise.resolve(true),
        canvas: (w, h) => new Recorder(w, h),
        loop: (name, fps, fn) => { loops.push({ name: name, fn: fn }); return { kick() {}, stop() {} }; },
        widget: { loop() {}, set() {}, onTap() {} },
        controller: { grab() {}, onInput() {} },
        sheet: () => false, theme: () => ({}),
    }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' || k === 'then' ? undefined : () => undefined) });

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));       // app time
    const say = (iface, field, v) => subs.filter((s) => s.iface === iface && (!field || s.field === field)).forEach((s) => { try { s.fn(v); } catch (e) { thrown++; } });
    const tellCar = () => say(Sleep.IFACE, null, { statusConditionVehicle: carState });

    require(path.join(dir, 'main.js'));
    const app = global.__p96app;
    if (!app || typeof app.start !== 'function') return { error: 'main.js gave the kit no app' };
    try { await app.start(ctx); } catch (e) { return { error: 'start: ' + String(e && e.message || e) }; }
    if (visible) try { visible((spec.states && spec.states[0]) || 'MAIN', true); } catch (e) { thrown++; }
    // its pages draw once a second, as long as it is shown (the screen stays on: the worst case)
    let drawing = false;
    setInterval(() => {
        if (drawing) return;
        drawing = true;
        Promise.all(loops.map((l) => Promise.resolve().then(() => l.fn()).catch(() => { thrown++; }))).then(() => { drawing = false; });
    }, 1000);
    // settled: no new watch or link for 3 s, 40 s at most; then 20 s of driving
    for (let n = -1, i = 0; i < 13 && n !== setUps + subs.length; i++) { n = setUps + subs.length; await wait(3000); }
    tellCar();
    await wait(20000);

    // locked and left
    const guard = Sleep.of(signals, null);
    const lockAt = clock.now();
    carState = 'PARKEN_BN_IO';
    tellCar();
    const kinds = (list) => ['read', 'call', 'set'].map((k) => list.filter((a) => a.kind === k).length + ' ' + k + 's').join(', ');
    const before = asks.filter((a) => a.t < lockAt).length, beforeKinds = kinds(asks.filter((a) => a.t < lockAt));
    let heldAt = null;
    for (let i = 0; i < 100 && heldAt === null; i++) { if (guard.held()) heldAt = guard.since + Sleep.GRACE_MS; else await wait(1000); }
    if (heldAt === null) return { error: 'the guard never held: the car\'s state did not reach it', before: before };
    trace((heldAt % 1e6) + ' held ' + (heldAt - lockAt) + ' ms after the lock');
    await wait(QUIET_MS);
    const kept = guard.kept;           // the guard counts the requests it held back, until the wake

    // in use again
    const wakeAt = clock.now();
    trace((wakeAt % 1e6) + ' wake');
    carState = 'FAHREN';
    tellCar();
    await wait(WAKE_MS);
    const after = asks.filter((a) => a.t >= heldAt + SLACK_MS && a.t < wakeAt);
    const grouped = {};
    after.forEach((a) => { const k = a.kind + ' ' + a.what + ' at ' + a.where; grouped[k] = (grouped[k] || 0) + 1; });
    return {
        before: before, beforeKinds: beforeKinds, grace: asks.filter((a) => a.t >= lockAt && a.t < heldAt).length,
        after: Object.keys(grouped).map((k) => k + ' (' + grouped[k] + ' times)'),
        woke: asks.filter((a) => a.t >= wakeAt).length, kept: kept, guardReads: guardReads, stood: clock.stood.times, thrown: thrown,
    };
}

/* ---------- every app, each in a process of its own ---------- */
function runOne(id) {
    return new Promise((resolve) => {
        const c = spawn(process.execPath, [__filename, '--one', id], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        c.stdout.on('data', (d) => { out += d; });
        c.stderr.on('data', (d) => { err += d; });
        const timer = setTimeout(() => { c.kill('SIGKILL'); }, CHILD_MS);
        c.on('close', (code, sig) => {
            clearTimeout(timer);
            let r;
            try { r = JSON.parse(out.trim().split('\n').pop()); } catch (e) {
                r = { error: 'no result (' + (sig ? 'killed after ' + CHILD_MS / 1000 + ' s' : 'exit ' + code) + '): ' + err.split('\n').slice(-4).join(' ') };
            }
            resolve(r);
        });
    });
}

if (process.argv[2] === '--one') {
    one(process.argv[3]).then((r) => { console.log(JSON.stringify(r)); process.exit(0); },
        (e) => { console.log(JSON.stringify({ error: 'the run: ' + String(e && e.stack || e).split('\n').slice(0, 3).join(' ') })); process.exit(0); });
} else {
    const ids = process.argv.length > 2 ? process.argv.slice(2)
        : fs.readdirSync(APPS).filter((a) => /^p96_/.test(a) && fs.existsSync(path.join(APPS, a, 'main.js'))).sort();
    const t0 = Date.now();
    (async function () {
        const results = {};
        let next = 0;
        const worker = async () => { while (next < ids.length) { const id = ids[next++]; results[id] = await runOne(id); } };
        const workers = [];
        for (let i = 0; i < Math.min(AT_ONCE, ids.length); i++) workers.push(worker());
        await Promise.all(workers);
        const seen = KNOWN.map(() => 0);
        let bad = 0;
        ids.forEach((id) => {
            const r = results[id];
            if (r.error) { bad++; console.log('FAIL ' + id + ': ' + r.error); return; }
            const problems = r.after.map((a) => 'after the lock: ' + a);
            if (r.before > 0 && r.woke === 0) problems.push('asked ' + r.before + ' times before the lock, nothing after the wake');
            const fresh = problems.filter((a) => {
                const k = KNOWN.findIndex((q) => q.app === id && q.re.test(a));
                if (k >= 0) seen[k]++;
                return k < 0;
            });
            const facts = r.before + ' requests before the lock (' + r.beforeKinds + '), ' + r.grace + ' in the grace, ' + r.kept + ' held back, ' + r.woke + ' after the wake' +
                (problems.length > fresh.length ? ', ' + (problems.length - fresh.length) + ' known' : '');
            if (!fresh.length) { console.log('ok   ' + id + ': quiet while locked (' + facts + ')'); return; }
            bad++;
            fresh.forEach((a) => console.log('FAIL ' + id + ': ' + a));
            console.log('     ' + id + ': ' + facts + '; the process stood still ' + r.stood + ' times');
        });
        KNOWN.forEach((q, i) => { if (!seen[i] && ids.indexOf(q.app) >= 0) console.log('note a known problem of ' + q.app + ' for lane ' + q.lane + ' no longer shows up: its line can go (' + q.re.source.slice(0, 60) + ')'); });
        console.log(ids.length + ' apps, ' + bad + ' failed (' + Math.round((Date.now() - t0) / 1000) + ' s)');
        process.exit(bad ? 1 : 0);
    })();
}
