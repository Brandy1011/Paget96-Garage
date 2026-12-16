// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The whole page follows the front ambient light: its colour, its background picture, and titles that stay readable.
//   node tests/ambient.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { Recorder, play } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
const UI = require('../lib/ui');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

const lum = (q) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(q[0]) + 0.7152 * f(q[1]) + 0.0722 * f(q[2]); };
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const hex = (c) => (Array.isArray(c) ? c : [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));

// a folder of its own for the apps' /tmp notes: with other tests running, the real /tmp holds what their Lights showed, and for
// 30 s every page here took that colour instead of the light's (failed "red" now and then on a busy PC)
process.env.P96_TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'p96amb-'));
process.on('exit', () => { try { fs.rmSync(process.env.P96_TMP, { recursive: true, force: true }); } catch (e) { /* left in the system temp */ } });
const set = { theme: 'dark', followAmbient: true, carPaintCode: 'x' }, cb = {};
let changed = null;
const real = [global.setInterval, global.setTimeout];
global.setInterval = global.setTimeout = () => 0;
UI.attach({ settings: { get: (k) => set[k], set() {}, onChange(f) { changed = f; } }, signals: { watch: (i, n, h) => { Object.assign(cb, h); return Promise.resolve(); } },
    log: { info() {}, warn() {} }, spec: { id: 'x', signals: {} } });
global.setInterval = real[0]; global.setTimeout = real[1];
const light = (deg) => cb.statusAmbientLightInteriorColour(Math.round(deg / 360 * 4095) % 4095);
UI.look.still = true;          // (the fade from colour to colour has its own test)
/** The finished background at points across the page. */
function page() {
    const rec = UI.shotRec(Recorder), cv = new Canvas(UI.RW, UI.RH + UI.SHOT_EXTRA), out = [];
    UI.background(rec);
    play(rec.words(), cv);
    for (let y = 60; y < UI.RH; y += 90) for (let x = 60; x < UI.RW; x += 190) { const i = (y * cv.w + x) * 4; out.push([cv.d[i], cv.d[i + 1], cv.d[i + 2]]); }
    return out;
}
const mean = (p) => [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);

// the background's two lights drift: moments where they lie over each other (the brightest dark page, the darkest light one) and one
// where they do not. Never the clock: the test then passed or failed by the time of day
const MOMENTS = [1.79e12 + 88 * 9100, 1.79e12 + 89 * 9100, 1.79e12 + 187 * 9100, 1e12];
test('the background takes the light\'s colour, on dark and light, and goes back', () => {
    set.theme = 'dark'; changed('theme');
    light(0); let m = mean(page()); assert(m[0] > m[1] * 2 && m[0] > m[2] * 1.5, 'red: ' + m);
    light(120); m = mean(page()); assert(m[1] > m[0] * 2 && m[1] > m[2] * 2, 'green: ' + m);
    set.theme = 'light'; changed('theme');
    light(0); m = mean(page()); assert(m[0] > m[2], 'light, red: ' + m);
    set.followAmbient = false; changed('followAmbient'); m = mean(page()); assert(m[2] > m[0], 'off, the theme\'s own blue: ' + m);
    set.followAmbient = true; changed('followAmbient');
});
test('a white light: a page without colour, on dark and light, readable', () => {
    const was = [set.appColour, set.followAmbient];
    set.followAmbient = false; set.appColour = 'white';
    ['dark', 'light'].forEach((th) => {
        set.theme = th; changed('theme'); changed('appColour');
        const m = mean(page()); assert(Math.max.apply(null, m) - Math.min.apply(null, m) < 16, th + ': ' + m);
        page().forEach((b) => ['accent', 'text', 'dim'].forEach((k) => assert(ratio(hex(UI.C[k]), b) >= (k === 'dim' ? 3.5 : 4.5), th + ' ' + k + ' ' + ratio(hex(UI.C[k]), b).toFixed(2))));
    });
    set.appColour = was[0]; set.followAmbient = was[1]; changed('appColour');
});
test('a change of colour goes over in steps and ends in the new one', () => {
    const clock = Date.now, rec = () => UI.background(UI.shotRec(Recorder));
    let t = 1e12;
    Date.now = () => t;
    set.theme = 'dark'; changed('theme'); light(0);
    const red = String(UI.C.accent);
    UI.look.still = false; light(240);
    assert.strictEqual(String(UI.C.accent), red, 'it jumped');
    const seen = [];
    for (let i = 0; i < 8; i++) { t += 100; rec(); seen.push(String(UI.C.accent)); }
    UI.look.still = true; light(0); light(240);
    assert.strictEqual(seen[7], String(UI.C.accent)); assert(new Set(seen).size >= 6, String(seen));
    Date.now = clock;
});
test('titles and text hold 4.5 : 1 on the page in every colour, wherever its lights have drifted', () => {
    const clock = Date.now;
    ['dark', 'light'].forEach((th) => {
        set.theme = th; changed('theme');
        for (let d = 0; d < 360 * MOMENTS.length; d += 30) {
            Date.now = () => MOMENTS[Math.floor(d / 360)];
            light(d % 360);
            page().forEach((b) => ['accent', 'text', 'dim'].forEach((k) => { const r = ratio(hex(UI.C[k]), b); assert(r >= (k === 'dim' ? 3.5 : 4.5), th + ' ' + d + ' ' + k + ' ' + UI.C[k] + ' on ' + b + ': ' + r.toFixed(2)); }));
        }
    });
    Date.now = clock;
});
test('a car without ambient light, or following off: the app in the colour picked, in every theme', () => {
    const clock = Date.now;
    cb.statusAmbientLightInteriorColour(4095);            // none
    ['dark', 'light', 'auto'].forEach((th) => {
        set.theme = th; changed('theme');
        set.appColour = 'blue'; changed('appColour'); let m = mean(page()); assert(m[2] > m[0], th + ' blue: ' + m);
        set.appColour = 'red'; changed('appColour'); m = mean(page()); assert(m[0] > m[2], th + ' red, no light: ' + m);
        light(240); m = mean(page()); assert(m[2] > m[0], th + ' the light wins while it is followed: ' + m);
        set.followAmbient = false; changed('followAmbient'); m = mean(page()); assert(m[0] > m[2], th + ' red, following off: ' + m);
        set.followAmbient = true; changed('followAmbient'); cb.statusAmbientLightInteriorColour(4095);
        Object.keys(UI.APP_HUES).forEach((k) => {
            set.appColour = k; changed('appColour');
            MOMENTS.forEach((at) => {
                Date.now = () => at;
                page().forEach((b) => { const r = ratio(hex(UI.C.accent), b); assert(r >= 4.5, th + ' ' + k + ' ' + UI.C.accent + ' on ' + b + ': ' + r.toFixed(2)); });
            });
            Date.now = clock;
        });
        set.appColour = 'blue'; changed('appColour');
    });
});
test('theme, follow, colour and Units sit in one section with the note under them; picking a colour stops following', () => {
    const U = require('../lib/units'), got = [], said = [], text = Recorder.prototype.text;
    light(120);
    Recorder.prototype.text = function (s) { said.push(String(s)); return text.apply(this, arguments); };
    UI.settingsShow(UI.SHARED_SECTION);
    const rec = new Recorder(UI.W, UI.H);
    UI.settingsPage(rec, [U.ROW], { followAmbient: true }, (k, v) => got.push([k, v]), { title: 'X' });
    // with Language in the section (2026-12-15) the rows and the note take two pages: the note under the last one
    const down = rec.targets.filter((q) => q.key === 'p96setdown')[0];
    if (down && down.run) {
        down.run();
        UI.settingsPage(new Recorder(UI.W, UI.H), [U.ROW], { followAmbient: true }, () => {}, { title: 'X' });
    }
    Recorder.prototype.text = text;
    ['Language', 'Theme', 'Follow ambient lighting', 'Colour', 'Steering wheel', 'Units'].forEach((l) => assert(said.indexOf(l) >= 0, l + ' is not there'));
    assert(said.join(' ').indexOf('the same in every Paget96 Garage app') >= 0, 'the note: ' + said.join(' '));
    rec.targets.filter((q) => q.key === 'set|appColour|red')[0].run();
    assert.deepStrictEqual(got, [['followAmbient', false], ['appColour', 'red']]);
});
test('a change in one app reaches the others', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'p96sh-')), tmp = path.join(dir, 'tmp');
    fs.mkdirSync(tmp); fs.mkdirSync(path.join(dir, 'apps'));
    const app = (id) => {
        const d = path.join(dir, 'apps', id), v = {}, l = [];
        fs.mkdirSync(d); fs.mkdirSync(path.join(d, 'data'));
        const s = { get: (k) => v[k], set: (k, x) => { v[k] = x; l.forEach((f) => f(k, x)); }, onChange: (f) => l.push(f) };
        return { s: s, look: UI.sharedLook().map((x) => x.sync(s, id, path.join(d, 'data'), { tmp: tmp, noTimer: true })) };
    };
    const a = app('p96_a'), b = app('p96_b');
    a.s.set('followAmbient', false); a.s.set('appColour', 'green'); a.s.set('theme', 'light'); a.s.set('language', 'ru'); a.s.set('wheelSide', 'right');
    b.look.forEach((x) => x.check());
    assert.deepStrictEqual(UI.SHARED_KEYS.map((k) => b.s.get(k)), ['ru', 'light', false, 'green', 'right']);
    const c = app('p96_c');       // installed later: it takes them at its first start
    assert.deepStrictEqual(UI.SHARED_KEYS.map((k) => c.s.get(k)), ['ru', 'light', false, 'green', 'right']);
});
test('the steering wheel on the right: the driver\'s door is drawn on the right, on the left otherwise (F356)', () => {
    const A = require('../apps/p96_standby/art'), amber = () => {
        const xs = [], cv = new Proxy({}, { get: (o, k) => (k === 'line' ? (x0, y0, x1, y1, w, c) => { if (c === UI.C.amber) xs.push(x0); } : () => 0) });
        A.carState(cv, 500, 300, 0.6, { doors: ['driver'] });
        return xs;
    };
    set.wheelSide = 'left'; changed('wheelSide');
    let x = amber(); assert(x.length === 1 && x[0] < 500, 'left: ' + x);
    set.wheelSide = 'right'; changed('wheelSide');
    x = amber(); assert(x.length === 1 && x[0] > 500, 'right: ' + x);
    set.wheelSide = 'left'; changed('wheelSide');
});
/*
 * The hard rule for every app, the next ones too (owner, 2026-12-08 18:55): the shared Settings are the library's, the app
 * adds only its own rows. docs/DESIGN.md, Settings every app shares.
 */
test('every app has the shared settings and gets what they need from the car', () => {
    fs.readdirSync(path.join(ROOT, 'apps')).filter((d) => fs.existsSync(path.join(ROOT, 'apps', d, 'app.json'))).forEach((id) => {
        const dir = path.join(ROOT, 'apps', id), s = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8'));
        const code = fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join(' ');
        assert(/UI\.attach\(ctx\)/.test(code), id + ': main.js does not call UI.attach(ctx)');
        assert(/UI\.settingsPage\(/.test(code), id + ': its Settings are not UI.settingsPage');
        ['followAmbient', 'units'].forEach((k) => assert((s.settings || []).some((q) => q.key === k), id + ': app.json has no ' + k));
        assert((s.signals['de.bmw.infotainment.vehicle.Vehicle'] || {}).statusDayNightChangeOver, id + ': Sunrise / sunset never hears the car');
    });
});
test('every app asks for the light\'s colour', () => {
    fs.readdirSync(path.join(ROOT, 'apps')).filter((d) => fs.existsSync(path.join(ROOT, 'apps', d, 'app.json'))).forEach((id) => {
        const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', id, 'app.json'), 'utf8'));
        if (!(s.settings || []).some((q) => q.key === 'followAmbient')) return;
        assert((s.signals['de.bmw.infotainment.misc.ComfortFunctionIuK'] || {}).statusAmbientLightInteriorColour, id + ' never gets the ambient colour');
        assert((s.signals['de.bmw.infotainment.drivingexcitement.FES'] || {}).statusFESVehicleDynamicSwitchHMI, id + ' never gets the drive mode, which can change the light');
    });
});
