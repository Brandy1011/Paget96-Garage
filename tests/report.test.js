// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';   // these tests check the page's own tab bar and buttons (the header menu is off)
/**
 * Send a report (lib/report.js, lib/ui.js reportPage) and the Full screen setting (lib/ui.js setLayout, attach) in every
 * Paget96 Garage app: what a report carries and never carries, the link and its code size, the flow, the pages' targets,
 * the header in the Standard layout, and the taps there. Plain node, Node 8 compatible:
 *
 *   node tests/report.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const R = require(path.join(ROOT, 'lib', 'report'));
const QR = require(path.join(ROOT, 'lib', 'qr'));
const UI = require(path.join(ROOT, 'lib', 'ui'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const APPS = fs.readdirSync(path.join(ROOT, 'apps')).filter((d) => fs.existsSync(path.join(ROOT, 'apps', d, 'app.json')));
const spec = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', id, 'app.json'), 'utf8'));
const VIN = 'WBA5R31070FH12345';
const line = (t, lvl, msg) => '2026-11-26T' + t + ':00.000Z ' + lvl + ' ' + msg + '\n';
const LOG = line('17:01', 'INFO', 'started') + line('17:02', 'WARN', 'engine unit link: timeout after 1500 ms') +
    line('17:03', 'ERROR', 'fault memory read for ' + VIN + ' failed') + '    at Object.<anonymous> (main.js:1:1)\n' +
    line('17:04', 'SDK_WARN', 'resource slow') + line('17:05', 'FATAL', 'uncaught: TypeError: x is null');
const facts = (o) => R.collect(Object.assign({ spec: spec('p96_health'), get: () => undefined, screen: { w: 1920, h: 720 },
    firmware: 'BMW MGU P18_23w44.2-1-3 mgu-high', engine: 'petrol, 6 cylinders, one turbo, OPF', logText: LOG, vin: VIN }, o || {}));
/** The title and body a link carries, decoded as GitHub reads them ("+" a space). */
function decode(url) {
    const q = url.split('?')[1], out = {};
    q.split('&').forEach((kv) => { const i = kv.indexOf('='); out[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); });
    return out;
}

test('the log: warnings and errors only, first line of each, times short, a VIN masked, the newest kept', () => {
    const s = R.logSummary(LOG, 6);
    assert.strictEqual(s.warn, 2);
    assert.strictEqual(s.error, 2);
    assert.deepStrictEqual(s.lines.map((l) => l.slice(0, 11)), ['17:02 WARN ', '17:03 ERROR', '17:04 WARN ', '17:05 ERROR']);
    assert.ok(s.lines.every((l) => l.indexOf(VIN) < 0 && l.indexOf('at Object') < 0));
    assert.ok(/<VIN>/.test(s.lines[1]));
    const many = R.logSummary(new Array(20).join(line('10:00', 'WARN', 'x')), 6);
    assert.strictEqual(many.lines.length, 6);
    assert.strictEqual(many.warn, 19);
});

test('the log: a crash says where, the first two places in the app\'s files beside the error (F348)', () => {
    const crash = line('18:00', 'FATAL', 'uncaught: TypeError: Cannot read property \'rpm\' of undefined') +
        '    at Model.feed (/data/mgu-apps/p96_datalog/model.js:325:31)\n' +
        '    at Timeout._onTimeout (/data/mgu-apps/p96_datalog/main.js:120:9)\n' +
        '    at listOnTimeout (internal/timers.js:549:17)\n' +
        '    at C:\\apps\\p96_datalog\\third.js:7:2\n' +
        line('18:00', 'INFO', 'exit code 1') + '    at not.js:1:1 (an info line takes no place)\n';
    const s = R.logSummary(crash, 6);
    assert.strictEqual(s.error, 1);
    assert.strictEqual(s.lines.length, 1);
    assert.ok(/ \(at model\.js:325, main\.js:120\)$/.test(s.lines[0]), s.lines[0]);
    assert.strictEqual(R.frameOf('    at process._tickCallback (node:internal/process/next_tick.js:68:7)'), null);
    assert.strictEqual(R.frameOf('    at Module._compile (module.js:653:30)'), null);
    assert.strictEqual(R.frameOf('    at /data/x/main.js:5:1'), 'main.js:5');
    assert.strictEqual(R.frameOf('just text: 1:2'), null);
});

test('the QR log: a crash says where too (kit/runtime/qrlog.js, F348)', () => {
    const QL = require(path.join(ROOT, 'kit', 'runtime', 'qrlog'));
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96qrlog-')), 'app.log');
    fs.writeFileSync(f, '2026-12-10T18:00:01.123Z INFO started\n' +
        '2026-12-10T18:00:02.456Z FATAL uncaught: TypeError: x is null\n' +
        '    at Model.feed (/data/mgu-apps/p96_datalog/model.js:325:31)\n' +
        '    at emitOne (events.js:116:13)\n' +
        '    at Timeout._onTimeout (/data/mgu-apps/p96_datalog/kit/mgu.js:640:5)\n' +
        '    at /data/mgu-apps/p96_datalog/third.js:1:1\n' +
        '2026-12-10T18:00:03.000Z INFO exit code 1\n    at /data/x/not.js:1:1\n');
    const lines = QL.logText(f).split('\n');
    assert.ok(lines.indexOf('18:00:02 FATAL uncaught: TypeError: x is null (at model.js:325, mgu.js:640)') >= 0, lines.join(' | '));
    assert.ok(lines.indexOf('18:00:03 exit code 1') >= 0, 'an info line takes no place');
});

test('the QR log keeps the SDK lines on making the screens, and the no screens error names the start reason (F335)', () => {
    const QL = require(path.join(ROOT, 'kit', 'runtime', 'qrlog'));
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96qrlog-')), 'app.log');
    fs.writeFileSync(f, '2026-12-10T18:00:01.000Z SDK_INFO conditionalLoading: CONFIG_STATE, resources not loaded\n' +
        '2026-12-10T18:00:01.100Z SDK_INFO _createRhmiApplication skipped\n' +
        '2026-12-10T18:00:01.200Z SDK_INFO some other chatter\n' +
        '2026-12-10T18:00:01.300Z SDK_WARN resource slow\n' +
        '2026-12-10T18:00:02.000Z ERROR the SDK created no RHMI application (start reason CONFIG_STATE, 900 ms), so ...\n');
    const t = QL.logText(f);
    assert.ok(/SDK_INFO conditionalLoading: CONFIG_STATE/.test(t), t);
    assert.ok(/SDK_INFO _createRhmiApplication skipped/.test(t), t);
    assert.ok(/SDK_WARN resource slow/.test(t), t);
    assert.ok(!/other chatter/.test(t), 'the SDK\'s other info stays out');
    const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/created no RHMI application \(start reason ' \+ \(app\.startReason/.test(src), 'the error names the start reason');
});

test('settings: only the ones changed from their defaults', () => {
    const f = facts({ get: (k) => ({ fps: 30, units: 'imperial', renderer: 'auto', layout: 'full' })[k] });
    assert.deepStrictEqual(f.changed, [['fps', 30], ['units', 'imperial']]);
    assert.deepStrictEqual(facts().changed, []);
});

test('the body: the car facts always, the VIN only when ticked, nothing else', () => {
    const f = facts({ get: (k) => (k === 'fps' ? 30 : undefined) });
    const off = R.bodyLines(f, {}), on = R.bodyLines(f, { vin: true });
    assert.ok(off.every((l) => l.indexOf(VIN) < 0), 'VIN sent without the tick');
    assert.ok(on.some((l) => l === 'VIN: ' + VIN));
    ['App: Health ' + spec('p96_health').version, 'iDrive 7, firmware P18_23w44.2-1-3', 'Engine: petrol, 6 cylinders, one turbo, OPF', 'Settings: fps=30']
        .forEach((x) => assert.ok(off.indexOf(x) >= 0, 'missing ' + x));
    const unknown = R.bodyLines(R.collect({ spec: spec('p96_standby'), get: () => undefined }), {});
    assert.ok(unknown.indexOf('iDrive not known, firmware not known') >= 0);
    assert.ok(unknown.indexOf('Engine: not found yet') >= 0);
    assert.ok(unknown.indexOf('Log: no warnings or errors') >= 0);
    // no location, no phone: the body is made only of these lines
    off.concat(on).forEach((l) => assert.ok(/^(What happened:|App: |iDrive|Engine: |VIN: |Settings: |Log: |\d\d:\d\d (WARN|ERROR) |$)/.test(l), 'unexpected line ' + l));
});

test('a VIN that is not 17 valid characters is never offered', () => {
    assert.strictEqual(facts({ vin: 'car' }).vin, null);
    assert.strictEqual(facts({ vin: 'WBA5R31070FH1234O' }).vin, null);   // O is not in a VIN
});

test('the link: GitHub new issue with title and body, decoded back exactly, version 15 at most', () => {
    const b = R.build(facts(), {});
    assert.ok(b.url.indexOf('https://github.com/Paget96/Paget96-Garage/issues/new?') === 0);
    const d = decode(b.url);
    assert.strictEqual(d.title, 'Report from Health ' + spec('p96_health').version);
    assert.strictEqual(d.template, 'report.yml');
    assert.strictEqual(d.report, b.lines.join('\n'));
    assert.ok(b.qr.version <= R.MAX_VERSION, 'version ' + b.qr.version);
    assert.ok(Buffer.byteLength(b.url) <= QR.capacity(b.qr.version, b.ecl));
});

test('a long log is shortened to fit, the facts never, and the body says so', () => {
    let big = '';
    const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
    for (let i = 0; i < 6; i++) big += line('12:0' + i, 'ERROR', 'a long error message ' + words[i] + ' with words that take room in the link');
    const f = facts({ logText: big, get: (k) => ({ fps: 30, units: 'imperial', demo: 'on' })[k] });
    [false, true].forEach((vin) => {
        const b = R.build(f, { vin: vin });
        assert.ok(b.trimmed && b.logN < 6, 'not trimmed');
        assert.ok(b.qr.version <= 15);
        assert.ok(b.lines.some((l) => /shortened to fit|left out to fit/.test(l)));
        ['App: ', 'iDrive', 'Engine: ', 'Settings: '].forEach((x) => assert.ok(b.lines.some((l) => l.indexOf(x) === 0), 'lost ' + x));
        if (vin) assert.ok(b.lines.indexOf('VIN: ' + VIN) >= 0);
    });
    // short: level M, nothing cut
    const s = R.build(facts({ logText: '' }), {});
    assert.strictEqual(s.ecl, 'M');
    assert.ok(!s.trimmed);
});

test('the firmware from the head unit files, its short name in the body', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96etc-'));
    assert.strictEqual(R.firmwareOf(fs, dir), null);
    fs.writeFileSync(path.join(dir, 'os-release'), 'NAME=x\nPRETTY_NAME="MGU 22"\n');
    assert.strictEqual(R.firmwareOf(fs, dir), 'MGU 22');
    fs.writeFileSync(path.join(dir, 'os-release-id-dlt'), 'BMW MGU P18_24w07 mgu-high\n');
    assert.strictEqual(R.firmwareOf(fs, dir), 'BMW MGU P18_24w07 mgu-high');
    assert.strictEqual(R.firmwareShort('BMW MGU P18_24w07 mgu-high'), 'P18_24w07');
    assert.strictEqual(R.idriveOf({ w: 2880, h: 960 }), 'iDrive 8');
    assert.strictEqual(R.idriveOf(null), null);
});

test('forApp: the app log and engine.json from the data folder, the screen from the renderer, the VIN from the app', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96rep-'));
    fs.writeFileSync(path.join(dir, 'p96_exhaust.log'), LOG);
    fs.writeFileSync(path.join(dir, 'engine.json'), JSON.stringify({ facts: { fuel: 'diesel', cylinders: 6, index: '0F2460' } }));
    const vals = { fps: 15 };
    const ctx = { spec: spec('p96_exhaust'), dataDir: dir, settings: { get: (k) => vals[k] }, display: { gpu: { ready: true, screen: { w: 1920, h: 720 } } } };
    const flow = R.forApp(ctx, { vin: () => VIN });
    flow.open();
    const L = flow.built.lines;
    assert.ok(L.indexOf('App: Exhaust ' + ctx.spec.version) >= 0);
    assert.ok(L.some((l) => /^Engine: diesel, 6 cylinders/.test(l)), L.join('|'));
    assert.ok(L.indexOf('Settings: fps=15') >= 0);
    assert.ok(L.some((l) => /^Log: 2 errors, 2 warnings/.test(l)));
    assert.ok(L.every((l) => l.indexOf(VIN) < 0));
    flow.toggleVin();
    assert.ok(flow.built.lines.indexOf('VIN: ' + VIN) >= 0);
    flow.toggleVin();
    assert.ok(flow.built.lines.every((l) => l.indexOf(VIN) < 0));
});

test('the flow: explain, the code, back, done; it opens fresh after Settings was left', () => {
    const flow = new R.Flow(() => ({ spec: spec('p96_datalog'), get: () => undefined }));
    assert.ok(!flow.active());
    flow.open();
    assert.strictEqual(flow.step, 'explain');
    assert.ok(flow.active());
    flow.makeQr();
    assert.strictEqual(flow.step, 'qr');
    flow.back();
    assert.strictEqual(flow.step, 'explain');
    flow.back();
    assert.ok(!flow.active());
    flow.open(); flow.makeQr();
    flow.seen = Date.now() - 5000;          // not drawn for 5 s: the user left Settings
    assert.ok(!flow.active());
    flow.open();
    assert.strictEqual(flow.step, 'explain');
});

test('Settings: the Send a report button; the report pages: their buttons, the VIN tick only with a VIN', () => {
    const rec = new Recorder(UI.W, UI.H);
    UI.settingsShow('About');     // Send a report sits in Settings, About (D30)
    UI.settingsPage(rec, [], {}, () => {}, { title: 'X', onReport: () => {}, onBack: () => {}, onHelp: () => {} });
    assert.ok(rec.targets.some((q) => q.key === 'p96button|report'));
    const noReport = new Recorder(UI.W, UI.H);
    UI.settingsShow('About');
    UI.settingsPage(noReport, [], {}, () => {}, { title: 'X' });
    assert.ok(!noReport.targets.some((q) => q.key === 'p96button|report'));
    [VIN, null].forEach((vin) => {
        const flow = new R.Flow(() => ({ spec: spec('p96_health'), get: () => undefined, vin: vin, logText: LOG }));
        flow.open();
        const a = new Recorder(UI.W, UI.H);
        UI.reportPage(a, flow, 0, { title: 'HEALTH' });
        const keys = a.targets.map((q) => q.key);
        ['p96button|repmake', 'p96button|repcancel', 'p96back', 'p96settings'].forEach((k) => assert.ok(keys.indexOf(k) >= 0, k));
        assert.strictEqual(keys.indexOf('p96tog|repvin') >= 0, !!vin);
        a.targets.filter((q) => q.key === 'p96button|repmake')[0].run();
        assert.strictEqual(flow.step, 'qr');
        const b = new Recorder(UI.W, UI.H);
        UI.reportPage(b, flow, 0, { title: 'HEALTH' });
        ['p96button|repdone', 'p96button|repback'].forEach((k) => assert.ok(b.targets.some((q) => q.key === k), k));
        b.targets.filter((q) => q.key === 'p96button|repdone')[0].run();
        assert.ok(!flow.isOpen);
    });
});

test('every app: always the whole screen (no layout setting anywhere, owner 2026-12-04 21:53), and the report wired in', () => {
    assert.ok(!UI.DISPLAY_SETTINGS.some((s) => s.key === 'layout'));
    APPS.forEach((id) => {
        assert.ok(!spec(id).settings.some((x) => x.key === 'layout'), id + ': a layout setting');
        const src = fs.readdirSync(path.join(ROOT, 'apps', id)).filter((f) => /\.js$/.test(f))
            .map((f) => fs.readFileSync(path.join(ROOT, 'apps', id, f), 'utf8')).join('\n');
        ['UI.attach(ctx)', 'forApp(ctx', 'UI.reportPage(', 'onReport', 'REPORT_TOPIC', 'DATA_TOPIC'].forEach((k) => assert.ok(src.indexOf(k) >= 0, id + ': no ' + k));
    });
});

test('Full screen is never offered: the apps are always full screen (owner, 2026-11-26 21:37)', () => {
    const rows = (vals) => { const r = new Recorder(UI.W, UI.H); UI.settingsPage(r, [], vals, () => {}, { title: 'X' }); return r.targets.map((q) => q.key).join(' '); };
    assert.ok(!/set\|layout/.test(rows({})));
    assert.ok(!/set\|layout/.test(rows({ renderer: 'software' })));
});

test('the Standard layout: no app name and no clock (the car shows its own), the tabs from the margin', () => {
    const draw = () => {
        const r = new Recorder(UI.W, UI.H);
        UI.background(r);
        UI.tabs(r, ['One', 'Two', 'Three'], 0, { onSelect: () => {} });
        const n = r.words().length;
        UI.title(r, 'APP');
        return { r: r, title: r.words().length - n, tab0: r.targets.filter((q) => q.key === 'p96tab0')[0] };
    };
    try {
        const full = draw();
        assert.ok(full.title > 0, 'full screen: the name and clock are drawn');
        assert.ok(full.tab0.x > 270);
        UI.setLayout('standard');
        const std = draw();
        assert.strictEqual(std.title, 0, 'standard: the name or the clock drawn twice');
        assert.ok(std.tab0.x < 60, 'standard: the tabs do not start at the margin');
        // a placement the renderer reports as not full counts as Standard too
        UI.setLayout('full');
        const r = new Recorder(UI.W, UI.H);
        r.place = { full: false };
        assert.ok(UI.standard(r));
    } finally { UI.setLayout('full'); }
});

test('the kit: always the whole screen, a saved layout of any kind ignored (owner 2026-12-04 21:53)', () => {
    const D = require(path.join(ROOT, 'kit', 'runtime', 'display'));
    ['standard', 'framed', 'full', 'odd', undefined].forEach((v) => {
        const d = Object.create(D.Display.prototype);
        d.settings = { get: (k) => (k === 'layout' ? v : undefined) };
        assert.strictEqual(d.layout(), 'full', String(v));
    });
});

test('attach: a saved layout of any kind is ignored; in a Standard frame every target stays pressable through the kit\'s tabs', () => {
    const vals = { layout: 'framed' }, listeners = [];
    const settings = { get: (k) => vals[k], onChange: (fn) => listeners.push(fn) };
    const display = {}, images = [];
    const ctx = { settings: settings, display: display, ui: { image: (n, cv) => { images.push(cv); return Promise.resolve(); } },
        onTab(fn) { display.onTab = fn; } };
    const got = [];
    try {
        UI.attach(ctx);
        ctx.onTab((i) => got.push('tab' + i));
        assert.ok(!UI.standard(null), 'a saved Car frame');
        vals.layout = 'standard';
        listeners.forEach((fn) => fn('layout', 'standard'));
        assert.ok(!UI.standard(null), 'a saved Off');
        // a Standard frame (the kit's placement on a screen without whole-screen geometry): its targets go to the kit as tabs from 1000; tapping one runs it
        let ran = '';
        const cv = new Recorder(UI.W, UI.H);
        cv.place = { full: false, scale: 1, ox: 0, oy: 0 };
        cv.target(10, 10, 50, 50, () => { ran = 'a'; }, 'a');
        cv.target(100, 10, 50, 50, () => { ran = 'b'; }, 'b');
        ctx.ui.image('MAIN_GFX', cv);
        assert.deepStrictEqual(cv.tabRects.map((q) => q.i), [1000, 1001]);
        display.onTab(1001);
        assert.strictEqual(ran, 'b');
        display.onTab(2);
        assert.deepStrictEqual(got, ['tab2']);
        // a whole-screen frame is left as it is (the kit runs that screen itself)
        const full = new Recorder(UI.W, UI.H);
        full.place = { full: true, scale: 1.164, ox: 0, oy: 0 };
        full.target(0, 0, 10, 10, () => {}, 'x');
        ctx.ui.image('MAIN_GFX', full);
        assert.ok(!full.tabRects);
    } finally { UI.setLayout('full'); }
});

test('the Log page: every entry newest first, levels, a VIN masked, stack lines dropped; Clear empties the files', () => {
    const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96log')), f = path.join(dir, 'x.log');
    fs.writeFileSync(f, '2026-11-27T00:10:00.000Z INFO started\n2026-11-27T00:11:00.000Z WARN slow\n    at stack line\n2026-11-27T00:12:00.000Z ERROR no answer WBA8E91090A123456\n');
    const fl = new R.Flow(() => ({}), () => [f + '.1', f]);
    fl.openLog();
    assert.strictEqual(fl.step, 'log'); assert.ok(fl.active());
    assert.deepStrictEqual(fl.log.entries.map((e) => e.level), ['error', 'warn', 'info']);
    assert.ok(fl.log.entries[0].text.indexOf('<VIN>') >= 0 && fl.log.entries[0].text.indexOf('WBA') < 0);
    const rec = new Recorder(UI.W, UI.H); UI.reportPage(rec, fl, 0, { title: 'X' });
    ['lognewer', 'logolder', 'logclear'].forEach((k) => assert.ok(rec.targets.some((q) => q.key === k || q.key === 'p96button|' + k || String(q.key).indexOf(k) >= 0), k));
    fl.clearLog();
    assert.strictEqual(fs.readFileSync(f, 'utf8'), ''); assert.strictEqual(fl.log.entries.length, 0);
});

test('the app\'s own report (I46): its lines in the same issue, cleaned, cut from its end after the log to fit', () => {
    const own = ['Health 82 of 100, good. Checked 4 Dec 2026, 52 300 km.', 'Faults: 2 stored, 1 active.', '  2A82 VANOS intake (engine), seen 3 times.',
        '', 'Fault for ' + VIN + ' in the body unit.', '12 V battery: rests at 12.45 V, good.'];
    const f = facts({ details: own.join('\n') });
    assert.strictEqual(f.details.length, 5);
    assert.ok(f.details.every((x) => x.indexOf(VIN) < 0));
    const b = R.build(f, {});
    const body = decode(b.url).report;
    assert.ok(/Health report( \(\d+ lines left out to fit\))?:\n  Health 82 of 100/.test(body));
    assert.ok(body.indexOf('2A82 VANOS intake') > 0 && body.indexOf('App: ') < body.indexOf('Health report'));
    assert.ok(R.bodyLines(facts(), {}).every((x) => !/report:/.test(x)));
    // a long own report: the log goes first, then the own lines from the end; the car facts stay and the body says so
    const long = []; for (let i = 0; i < 30; i++) long.push('P0' + (100 + i) + ' a long fault text that fills the line to its end, unit ' + i);
    const g = facts({ details: long }), c = R.build(g, {});
    // (the app's own lines may take the bigger code, up to MAX_OWN_VERSION)
    assert.ok(c.qr.version <= R.MAX_OWN_VERSION);
    assert.ok(Buffer.byteLength(c.url, 'utf8') <= QR.capacity(R.MAX_OWN_VERSION, c.ecl));
    assert.strictEqual(c.logN, 0);
    assert.ok(c.detailN > 0 && c.detailN < 14 && c.trimmed);
    const gb = decode(c.url).report;
    assert.ok(/lines left out to fit/.test(gb) && /Engine: petrol/.test(gb) && /P0100/.test(gb));
});

test('Node 8: no optional chaining, nullish coalescing or object spread in lib/report.js', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'report.js'), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/\?\.[a-zA-Z_(]/.test(src) && !/\?\?/.test(src) && !/\{\s*\.\.\./.test(src));
});

test('more to go on (owner 2026-12-15): repeats grouped and counted, perf and each unit\'s answers in the body, all of it in the QR log', () => {
    let lg = '';
    for (let i = 0; i < 41; i++) lg += line('17:' + (10 + (i % 40)), 'ERROR', 'fault memory of 0x' + (40 + i % 3) + ': 7F 19 31 request out of range');
    lg += line('17:59', 'WARN', 'tyre pressure: no value for RL');
    const s = R.logSummary(lg, 6);
    assert.strictEqual(s.groups.length, 2);
    assert.strictEqual(s.groups[0].n, 41);
    assert.ok(/^41x 17:\d\d ERROR fault memory of 0x4\d: 7F 19 31 request out of range$/.test(R.groupLine(s.groups[0])), R.groupLine(s.groups[0]));
    const b = R.bodyLines(facts({ logText: lg, perf: '12 min, fps 40 to 55 (avg 50), loop late up to 120 ms', reads: '12 30 ok 2 silent avg 40 max 380 ms (F1A0)' }), {});
    assert.ok(b.indexOf('Perf: 12 min, fps 40 to 55 (avg 50), loop late up to 120 ms') > 0);
    assert.ok(b.some((x) => /^Reads: 12 30 ok 2 silent/.test(x)));
    assert.ok(b.some((x) => /^Log: 41 errors, 1 warning of 2 kinds$/.test(x)), b.join('\n'));
    // how long the start and the opens took (kit/runtime/starts.js)
    assert.ok(R.bodyLines(facts({ start: 'AUTOSTART 41 s after the unit, node 900 sdk 2100 ms' }), {}).indexOf('Start: AUTOSTART 41 s after the unit, node 900 sdk 2100 ms') > 0);
    // a Reader's answers, by unit, the worst first
    const Reads = require(path.join(ROOT, 'lib', 'reads'));
    const rd = Object.create(Reads.Reader.prototype); rd.timing = {};
    rd._time(0x12, [0xF1A0], 380, null); rd._time(0x12, [0x4000], 40, [0x62, 0x40, 0x00, 1]); rd._time(0x40, [0x1000], 20, [0x7F, 0x22, 0x31]);
    Reads.Reader.all.push(rd);
    const r = R.readsLine(false);
    assert.ok(/^12 1 ok 1 silent avg 210 max 380 ms \(F1A0\); 40 0 ok 1 refused avg 20 max 20 ms/.test(r), r);
    R.watch(null);
    const d = R.diagText(lg);
    assert.ok(/^== diagnostics/.test(d) && /\nperf \d+ min/.test(d) && /\nreads 12 /.test(d) && /\nkind 41x /.test(d), d);
});

(async function () {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
