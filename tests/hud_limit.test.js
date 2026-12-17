// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';

// The HUD's speed limit sign (T303, apps/p96_hud/limit.js): off by default, only the pack the car is in is loaded,
// nothing is matched while parked or faster than twice a second, a bad pack is skipped, the sign shows red only over
// the driver's margin, it is drawn in the Drive, Turn and Minimal layouts, and converted to the driver's unit.
//   node tests/hud_limit.test.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/speedlimit.js');
const { Limit, header } = require('../apps/p96_hud/limit.js');
const H = require('../apps/p96_hud/hud-draw.js');
const P = require('../apps/p96_hud/pages.js');
const { Canvas } = require('../kit/runtime/canvas');

const LAT0 = 44.8, LON0 = 20.4;
const O = S.toXY(LAT0, LON0), K = 10 / Math.cos(LAT0 * Math.PI / 180);
const PT = (e, n) => [Math.round(O[0] + e * K), Math.round(O[1] + n * K)];
function ll(e, n) {
    const x = (O[0] + e * K) / 10, y = (O[1] + n * K) / 10;
    return [(2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI, x / 6378137 * 180 / Math.PI];
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96l-'));
fs.writeFileSync(path.join(dir, 'RS.p96l'), S.build([{ pts: [PT(0, 0), PT(500, 0)], cls: 2, flags: 16, fwd: 50, back: 50, srcFwd: 1, srcBack: 1, way: 1 }], { country: 'RS' }));
// far away: never loaded while the car is in RS
fs.writeFileSync(path.join(dir, 'XX.p96l'), S.build([{ pts: [PT(900000, 0), PT(900500, 0)], cls: 0, flags: 0, fwd: 130, way: 9 }], { country: 'XX' }));
fs.writeFileSync(path.join(dir, 'broken.p96l'), Buffer.from('P96Lxxxx'));
fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a pack');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
function rig() {
    const clock = { t: 0 };
    const s = new Limit({ dirs: [dir, path.join(dir, 'missing')], now: () => clock.t });
    return { s, clock };
}
function drive(r, from, to, speed) {
    for (let e = from; e <= to; e += 7) { r.clock.t += 500; const p = ll(e, 1); r.s.fix(p[0], p[1], 90); r.s.step(speed); }
}

test('Speed limit is off by default, the margin 10', () => {
    const row = P.APP_ROWS.filter((x) => x.key === 'speedLimit')[0];
    assert.ok(row && row.default === false);
    assert.strictEqual(P.DEFAULTS.speedLimit, false);
    assert.strictEqual(P.DEFAULTS.limitOver, 10);
    const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../apps/p96_hud/app.json'), 'utf8'));
    assert.strictEqual(app.settings.filter((x) => x.key === 'speedLimit')[0].default, false);
    assert.ok(app.signals['de.bmw.infotainment.navigation.positioning.Positioning']);
});

test('only headers are read, the broken pack and other files are skipped', () => {
    const r = rig();
    assert.strictEqual(r.s.scan().length, 2);
    assert.strictEqual(header(path.join(dir, 'notes.txt')), null);
});

test('driving: the pack the car is in is loaded, the sign shows 50, red only over the margin', () => {
    const r = rig();
    drive(r, 10, 200, 50);
    assert.ok(/RS\.p96l$/.test(r.s.packFile));
    const v = r.s.view(55, 10);
    assert.strictEqual(v.limit, 50); assert.strictEqual(v.over, false); assert.ok(/OpenStreetMap/.test(v.attribution));
    assert.strictEqual(r.s.view(60, 10).over, true);
    assert.strictEqual(r.s.view(54, 5).over, false);
    assert.strictEqual(r.s.view(55, 5).over, true);
    // F309: a variable limit (a condition on it) is not certain, so its number never turns red
    r.s.shown = Object.assign({}, r.s.shown, { variable: true, inferred: true });
    const w = r.s.view(90, 5);
    assert.strictEqual(w.limit, 50); assert.strictEqual(w.variable, true); assert.strictEqual(w.over, false);
});

test('parked: nothing is matched; never more than twice a second', () => {
    const r = rig();
    let n = 0;
    r.s._pack = function () { n++; return false; };
    for (let i = 0; i < 20; i++) { r.clock.t += 500; const p = ll(10, 1); r.s.fix(p[0], p[1], 90); r.s.step(0); }
    assert.strictEqual(n, 0, 'standing still');
    for (let i = 0; i < 20; i++) { r.clock.t += 100; r.s.step(40); }
    assert.ok(n <= 5, 'at most twice a second: ' + n);
});

test('off every pack: nothing shown, and the packs are not looked at again for a minute', () => {
    const r = rig();
    const p = ll(0, 5000000);
    let loads = 0;
    const read = fs.readFileSync;
    fs.readFileSync = function (f) { if (/\.p96l$/.test(String(f))) loads++; return read.apply(fs, arguments); };
    try {
        for (let i = 0; i < 40; i++) { r.clock.t += 500; r.s.fix(p[0], p[1], 90); r.s.step(50); }
    } finally { fs.readFileSync = read; }
    assert.strictEqual(r.s.view(50, 10), null);
    assert.strictEqual(loads, 0);
});

test('reset drops the road and the map', () => {
    const r = rig();
    drive(r, 10, 200, 50);
    r.s.reset();
    assert.strictEqual(r.s.view(50, 10), null);
    assert.strictEqual(r.s.matcher, null);
});

test('the sign is drawn in Drive, Turn and Minimal; red ring for mapped, grey for inferred, red number over', () => {
    const base = { gear: 3, rpm: 2500, shift: 6000, redline: 6500, max: 7000, speed: 48, readouts: [{ label: 'Oil', value: '90', unit: '°C' }], turn: {}, lap: {} };
    const at = { drive: [730, 122], turn: [700, 126], minimal: [700, 132] };
    Object.keys(at).forEach((layout) => {
        const red = (s) => {
            const cv = new Canvas(H.IW, H.IH);
            H.draw(cv, Object.assign({}, base, { layout: layout, limit: s }));
            // the ring, just inside its edge (r 44 or 40 in the design space, scaled by K)
            const K = H.IW / H.DW, x = Math.round(at[layout][0] * K), y = Math.round((at[layout][1] - (layout === 'turn' ? 38 : 42)) * K), i = (y * cv.w + x) * 4;
            return [cv.d[i], cv.d[i + 1], cv.d[i + 2]];
        };
        const m = red({ limit: 50, inferred: false, over: false }), g = red({ limit: 90, inferred: true, over: false });
        assert.ok(m[0] > 150 && m[0] > m[2] + 40, layout + ' mapped ring red: ' + m);
        assert.ok(Math.abs(g[0] - g[2]) < 60 && g[0] > 80, layout + ' inferred ring grey: ' + g);
        const none = new Canvas(H.IW, H.IH);
        H.draw(none, Object.assign({}, base, { layout: layout, limit: { limit: 255 } }));
    });
});

test('the sign in the driver\'s unit: 50 km/h reads 30 mph, no limit stays', () => {
    const f = { readouts: [], limit: { limit: 50, inferred: false, over: false } };
    assert.strictEqual(P.shown(f, 'imperial').limit.limit, 30);
    assert.strictEqual(P.shown(f, 'metric').limit.limit, 50);
    assert.strictEqual(P.shown({ readouts: [], limit: { limit: 255 } }, 'imperial').limit.limit, 255);
});

test('the How to use topic names the map, the caution and the attribution', () => {
    const t = P.TOPICS.filter((x) => x.title === 'Speed limit')[0];
    assert.ok(t && /OpenStreetMap contributors/.test(t.text) && /signs on the road always come first/.test(t.text) && /No speed cameras/.test(t.note));
});

test('the red caution on the HUD page while the map limits are used (T364, I286)', () => {
    const src = (n) => fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_hud', n), 'utf8');
    assert.ok(/m\.attribution, 'info', 'map'\]/.test(src('main.js')), 'the map line says a map is in use');
    assert.ok(/st\.mapLine\[2\] === 'map'[^\n]*CAUTION[^\n]*C\.red/.test(src('pages.js')), 'drawn in red');
    assert.ok(/CAUTION = 'Map limits can be wrong or out of date: the signs on the road come first'/.test(src('pages.js')));
});

const MG = require('../apps/p96_hud/mapget.js');
const zlib = require('zlib');
const crypto = require('crypto');
function served(packBuf, o) {
    o = o || {};
    const gz = zlib.gzipSync(packBuf), sha = crypto.createHash('sha256').update(o.badSha ? Buffer.from('x') : gz).digest('hex');
    const list = { packs: [
        { id: 'rs', name: 'Serbia', file: 'rs.p96l.gz', built: '2026-12-09', sha256: sha, gzBytes: gz.length, box: [42, 18, 47, 23] },
        { id: 'eu', name: 'Europe', file: 'eu.p96l.gz', built: '2026-12-09', sha256: sha, gzBytes: gz.length, box: [30, -20, 70, 40] },
        { id: '../x', name: 'bad', file: '../x.p96l.gz', sha256: sha, gzBytes: 1, box: [0, 0, 90, 90] }] };
    const asked = [];
    const get = (url, d, onData) => {
        asked.push(url);
        const b = /maps\.json$/.test(url) ? Buffer.from(JSON.stringify(list)) : gz;
        for (let i = 0; i < b.length; i += 4096) onData(b.slice(i, i + 4096));
        return Promise.resolve(b.length);
    };
    return { get, asked };
}

test('map download: the smallest region that holds the car, checked, unpacked, used by the sign', async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-'));
    const pack = fs.readFileSync(path.join(dir, 'RS.p96l'));
    const srv = served(pack);
    const g = new MG.MapGet({ dataDir: data, get: srv.get, lease: () => ({ dns: ['1.1.1.1'] }) });
    const f = await g.need(44.8, 20.4);
    assert.ok(f && /rs\.p96l$/.test(f), String(f));
    assert.ok(srv.asked.some((u) => /\/rs\.p96l\.gz$/.test(u)), 'Serbia, not Europe');
    assert.ok(!srv.asked.some((u) => /\.\.\//.test(u)), 'a bad entry is never asked');
    assert.deepStrictEqual(fs.readFileSync(f), pack);
    assert.strictEqual(g.view().step, 'done');
    const s = new Limit({ dirs: [path.join(data, 'maps')] });
    assert.strictEqual(s.scan().length, 1);
});

test('map download: a file that does not match its sha256 is thrown away; offline says so and asks nothing', async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-'));
    const srv = served(fs.readFileSync(path.join(dir, 'RS.p96l')), { badSha: true });
    let t = 0;
    const g = new MG.MapGet({ dataDir: data, get: srv.get, lease: () => ({ dns: ['1.1.1.1'] }), now: () => t });
    assert.strictEqual(await g.need(44.8, 20.4), null);
    assert.strictEqual(g.view().step, 'error');
    assert.deepStrictEqual(fs.readdirSync(path.join(data, 'maps')), [], 'no half map left');
    t += 60000;
    const n = srv.asked.length;
    assert.strictEqual(await g.need(44.8, 20.4), null);
    assert.strictEqual(srv.asked.length, n, 'not again before 10 minutes');
    const off = new MG.MapGet({ dataDir: data, get: srv.get, lease: () => null });
    assert.strictEqual(await off.need(44.8, 20.4), null);
    assert.strictEqual(off.view().step, 'offline');
});

test('map download: a pack that failed is the one tried again after 10 minutes, not a larger one (F347)', async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-'));
    const srv = served(fs.readFileSync(path.join(dir, 'RS.p96l')));
    let t = 0, cut = true;
    const get = (url, d, onData) => {
        if (cut && /\/rs\.p96l\.gz$/.test(url)) { srv.asked.push(url); return Promise.reject(new Error('the connection was cut')); }
        return srv.get(url, d, onData);
    };
    const g = new MG.MapGet({ dataDir: data, get: get, lease: () => ({ dns: ['1.1.1.1'] }), now: () => t });
    assert.strictEqual(await g.need(44.8, 20.4), null);
    assert.strictEqual(g.view().step, 'error');
    cut = false;
    t += 11 * 60000;
    const f = await g.need(44.8, 20.4);
    assert.ok(f && /rs\.p96l$/.test(f), 'Serbia again, not Europe or no map: ' + f);
    assert.ok(!srv.asked.some((u) => /\/eu\.p96l\.gz$/.test(u)), 'Europe was fetched in place of Serbia');
    assert.strictEqual(g.view().step, 'done');
});

test('map download: a pack that unpacks larger than it may is stopped and thrown away (F338)', async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-'));
    const bomb = Buffer.alloc(MG.UNPACK_RATIO * 4 * 1024 * 1024);   // zeros: a tiny download that unpacks huge
    const srv = served(bomb);
    const g = new MG.MapGet({ dataDir: data, get: srv.get, lease: () => ({ dns: ['1.1.1.1'] }) });
    assert.strictEqual(await g.need(44.8, 20.4), null);
    assert.strictEqual(g.view().step, 'error');
    assert.ok(/unpacks larger than it may/.test(g.view().text), g.view().text);
    assert.deepStrictEqual(fs.readdirSync(path.join(data, 'maps')), [], 'nothing left on the disk');
});

test('map download: only a "not valid yet" certificate is forgiven, and only with a clock surely wrong (F338)', () => {
    const floor = Date.UTC(2026, 11, 11);
    assert.strictEqual(MG.datesOnly('CERT_NOT_YET_VALID', Date.UTC(2018, 0, 1), floor), true, 'a clock left in 2018');
    assert.strictEqual(MG.datesOnly('CERT_NOT_YET_VALID', floor + 1000, floor), false, 'a clock that can be right');
    assert.strictEqual(MG.datesOnly('CERT_HAS_EXPIRED', Date.UTC(2018, 0, 1), floor), false, 'a self made certificate past its date');
    assert.strictEqual(MG.datesOnly('DEPTH_ZERO_SELF_SIGNED_CERT', Date.UTC(2018, 0, 1), floor), false);
    assert.ok(MG.CLOCK_FLOOR >= floor);
});

test('map download: only https to GitHub release hosts', async () => {
    for (const u of ['http://github.com/x', 'https://example.com/maps.json', 'https://github.com.evil.io/x']) {
        let err = null;
        try { await MG.get(u, ['127.0.0.1'], () => {}, 10); } catch (e) { err = e; }
        assert.ok(err && /not an allowed address/.test(err.message), u);
    }
    assert.ok(/^https:\/\/github\.com\/Paget96\/Paget96-Garage\/releases\/download\/maps\/maps\.json$/.test(MG.LIST));
});

test('the sign asks for a map only where no map in the car reaches', () => {
    const asked = [];
    const clock = { t: 0 };
    const s = new Limit({ dirs: [dir], now: () => clock.t, onMissing: (lat, lon) => asked.push([lat, lon]) });
    const far = ll(0, 5000000), here = ll(10, 1);
    clock.t += 500; s.fix(here[0], here[1], 90); s.step(50);
    assert.strictEqual(asked.length, 0);
    s.reset(); clock.t += 500; s.fix(far[0], far[1], 90); s.step(50);
    assert.strictEqual(asked.length, 1);
});

test('a position that jumps is left out, a gap over 10 s starts again (I380)', () => {
    const clock = { t: 0 };
    const s = new Limit({ dirs: [dir], now: () => clock.t });
    // 1 degree of latitude is about 111 km: 0.001 is about 111 m, 0.0001 about 11 m
    assert.strictEqual(s.fix(45, 20, 0, 50), true);
    clock.t += 1000; assert.strictEqual(s.fix(45.0001, 20, 0, 50), true, '11 m in 1 s');
    clock.t += 1000; assert.strictEqual(s.fix(45.0101, 20, 0, 50), false, '1.1 km in 1 s at 50 km/h');
    assert.strictEqual(s.pos.lat, 45.0001, 'the last good one is kept');
    // at 200 km/h, 1 s: 200 / 3.6 x 2 + 30 = 141 m allowed; 130 km/h when not known: 102 m
    clock.t += 1000; assert.strictEqual(s.fix(45.0013, 20, 0, 200), true, '133 m in 2 s at 200 km/h');
    clock.t += 1000; assert.strictEqual(s.fix(45.0023, 20, 0, null), false, '111 m in 1 s, speed unknown');
    clock.t += 1000; assert.strictEqual(s.fix(45.0021, 20, 0, null), true, '89 m in 2 s, speed unknown');
    // standing: never less than 80 m
    clock.t += 1000; assert.strictEqual(s.fix(45.0027, 20, 0, 0), true, '67 m standing');
    // a gap over 10 s takes the new one, so a bad one is never held for long
    clock.t += 11000; assert.strictEqual(s.fix(46, 20, 0, 50), true, 'after a gap');
    // off and on again: any position is taken
    s.reset(); clock.t += 500; assert.strictEqual(s.fix(45, 20, 0, 50), true, 'after off');
    // nonsense is never taken
    assert.strictEqual(s.fix(95, 20, 0, 50), false);
    assert.strictEqual(s.fix(0, 0, 0, 50), false);
});

test('the driver marks one road wrong: its sign is hidden there, kept in the file, and shown again on a second press (T364)', () => {
    const fix = path.join(dir, 'limitfix.json');
    const clock = { t: 0 };
    const s = new Limit({ dirs: [dir], now: () => clock.t, fixFile: fix });
    assert.strictEqual(s.marked(), null, 'no road yet');
    assert.strictEqual(s.toggle(), null);
    const r = { s, clock };
    drive(r, 10, 200, 50);
    assert.strictEqual(s.view(50, 10).limit, 50);
    assert.strictEqual(s.marked(), false);
    assert.strictEqual(s.toggle(), true);
    assert.strictEqual(s.view(50, 10), null, 'hidden on this road');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(fix, 'utf8')), ['RS|1'], 'the region and the way id only');
    // another start of the app reads it back
    const s2 = new Limit({ dirs: [dir], now: () => clock.t, fixFile: fix });
    drive({ s: s2, clock }, 10, 200, 50);
    assert.strictEqual(s2.marked(), true);
    assert.strictEqual(s2.view(50, 10), null);
    assert.strictEqual(s2.toggle(), false);
    assert.strictEqual(s2.view(50, 10).limit, 50, 'shown again');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(fix, 'utf8')), []);
    // a broken file is no correction, never a crash
    fs.writeFileSync(fix, '{nope');
    assert.deepStrictEqual(new Limit({ dirs: [dir], fixFile: fix }).fixes, []);
    fs.unlinkSync(fix);
});

test('the correction is offered on the HUD page only while the map is used (T364)', () => {
    const UI = require('../lib/ui.js'), { Recorder } = require('../kit/runtime/record'), D = require('../apps/p96_hud/demo.js');
    let pressed = 0;
    const act = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, nudge() {}, recentre() {}, demoOff() {}, flip() {}, limitFix: () => { pressed++; } };
    const draw = (st) => {
        const rec = UI.shotRec(Recorder);
        P.draw(rec, D.frameAt(2000, {}), Object.assign({ page: 'main', tab: 0, settings: Object.assign({}, P.DEFAULTS, { speedLimit: true }), status: 'LIVE', statusColor: 'ok',
            mapLine: ['Speed limits: map of RS, 2026-12-01. (c) OpenStreetMap contributors, ODbL', 'info', 'map'] }, st), 1, act);
        return rec.targets.filter((q) => /hudlimfix/.test(q.key));
    };
    const t = draw({ limitFix: false });
    assert.strictEqual(t.length, 1, 'offered with a road matched');
    t[0].run();
    assert.strictEqual(pressed, 1);
    assert.strictEqual(draw({ limitFix: true }).length, 1, 'and to show it again');
    assert.strictEqual(draw({ limitFix: null }).length, 0, 'no road: nothing to correct');
    assert.strictEqual(draw({ limitFix: false, mapLine: ['Speed limits: the map of your region is fetched once', 'info'] }).length, 0, 'no map in use');
});

(async () => {
    let fail = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
    }
    try { fs.readdirSync(dir).forEach((n) => fs.unlinkSync(path.join(dir, n))); fs.rmdirSync(dir); } catch (e) { /* temp */ }
    console.log(fail ? fail + ' failed' : tests.length + ' passed');
    process.exit(fail ? 1 : 0);
})();
