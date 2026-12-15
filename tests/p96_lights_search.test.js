// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Lights on a pretend car: when it looks for the lights, when it stands aside, what blinks on an open door, and a colour laid over
// some lights that goes on without a whole cabin colour.
//   node tests/p96_lights_search.test.js
const assert = require('assert');
const path = require('path');
const { Lights } = require('../apps/p96_lights/lights');
const S = require('../apps/p96_lights/search');
const CO = require('../apps/p96_lights/comfort');
const DR = require('../apps/p96_lights/door');
const P = require('../apps/p96_lights/pages');
const UI = require('../lib/ui');
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));
const log = { info() {}, warn() {} }, rest = (ms) => new Promise((r) => setTimeout(r, ms));
const tests = [], test = (name, fn) => tests.push([name, fn]);

// a pretend lights.js: every find() takes the next result
const car = (results, known) => {
    const l = { lights: known || [], state: known ? 'car' : 'finding', blind: false, readFail: false, asked: [],
        find(o) {
            l.asked.push({ force: !!(o && o.force), writeFirst: l.writeFirst });
            const r = results.length > 1 ? results.shift() : results[0];
            l.readFail = r === 'hung'; if (Array.isArray(r)) { l.lights = r; l.state = 'car'; } else if (!l.lights.length) l.state = 'none';
            return Promise.resolve(l.lights);
        } };
    return l;
};
const run = (l, o) => { const c = { t: 1000, may: true, kept: [] }; c.s = new S.Search(Object.assign({ lights: l, log, now: () => c.t, may: () => c.may, keep: (n) => c.kept.push(n) }, o)); return c; };

test('nothing answered: asked again every 2 minutes, only with someone in the car, until lights answer', async () => {
    const l = car(['none', 'none', [{ name: 'a' }]]), c = run(l);
    await c.s.tick(); assert.strictEqual(l.asked.length, 1, 'the first at once');
    c.t += S.AGAIN_MS - 1; await c.s.tick(); assert.strictEqual(l.asked.length, 1);
    c.t += 1; c.may = false; await c.s.tick(); assert.strictEqual(l.asked.length, 1, 'nobody in the car');
    c.may = true; await c.s.tick(); assert.strictEqual(l.asked.length, 2);
    c.t += S.AGAIN_MS; await c.s.tick(); assert.strictEqual(l.asked.length, 3);
    c.t += 10 * S.AGAIN_MS; await c.s.tick(); assert.strictEqual(l.asked.length, 3, 'found: no more');
});
test('lights known: the first colour goes first, the search 5 s later', async () => {
    const l = car([[{ name: 'a' }]], [{ name: 'a' }]), c = run(l);
    await c.s.tick(); c.t += S.SETTLE_MS - 1; await c.s.tick(); assert.strictEqual(l.asked.length, 0);
    c.t += 1; await c.s.tick(); assert.strictEqual(l.asked.length, 1);
});
test('reads that hung 3 times: the write test first, Look again reads, an answer sets the count back', async () => {
    const l = car(['hung', 'hung', 'hung', 'hung', [{ name: 'a' }]]), c = run(l);
    for (let i = 0; i < 4; i++) { await c.s.tick(); c.t += S.AGAIN_MS; }
    assert.deepStrictEqual(l.asked.map((a) => a.writeFirst), [false, false, false, true]);
    assert.deepStrictEqual(c.kept, [1, 2, 3, 4]);
    await c.s.again(); assert.strictEqual(l.asked[4].force, true); assert.strictEqual(c.s.hangs, 0);
    const l2 = car(['hung']), c2 = run(l2, { hangs: 3 });
    await c2.s.tick(); assert.strictEqual(l2.asked[0].writeFirst, true, 'kept from the last start');
    c2.may = false; assert.strictEqual(c2.s.again(), null, 'Look again sends nothing when nothing may be sent');
});
test('a faulty light: read once more, 30 s after our colour is on, and only once', async () => {
    const l = car([[{ name: 'a', fault: true }]]), c = run(l);
    await c.s.tick(); c.t += S.FAULT_MS * 2; await c.s.tick(); assert.strictEqual(l.asked.length, 1, 'our colour is not on');
    l.state = 'ours'; await c.s.tick(); c.t += S.FAULT_MS; await c.s.tick(); assert.strictEqual(l.asked.length, 2);
    l.state = 'ours'; await c.s.tick(); c.t += S.FAULT_MS; await c.s.tick(); assert.strictEqual(l.asked.length, 2);
});
test('the Comfort tool: on only while it runs and colours the cabin, unreadable counts as on, files only', () => {
    const fs = (sock, data) => ({ existsSync: (p) => p === CO.SOCKET && sock, readFileSync: () => { if (data instanceof Error) throw data; return data; } });
    const err = (code) => Object.assign(new Error(code), { code });
    assert.strictEqual(CO.colouring(fs(false, '{"ambient":{"on":true}}')), false);
    assert.strictEqual(CO.colouring(fs(true, '{"ambient":{"on":true}}')), true);
    assert.strictEqual(CO.colouring(fs(true, '{"ambient":{"on":false,"modes":{"on":true}}}')), true);
    assert.strictEqual(CO.running(fs(true, '{"ambient":{"on":false}}')), true);
    assert.strictEqual(CO.running(fs(false, '')), false);
    assert.strictEqual(CO.colouring(fs(true, '{"ambient":{"on":false,"modes":{"on":false}}}')), false);
    assert.strictEqual(CO.colouring(fs(true, '{"seats":{}}')), false);
    assert.strictEqual(CO.colouring(fs(true, err('ENOENT'))), false);
    assert.strictEqual(CO.colouring(fs(true, err('EACCES'))), true);
    assert.strictEqual(CO.colouring(fs(true, '{"ambi')), true);
});
test('an open door: its line, the second strip by the setting, the top strip on BDC_G11, the first light without a line', () => {
    const names = (list, key, two) => DR.lightsOf(list.map((name) => ({ name })), key, two).map((l) => l.name);
    const g26 = ['Driver front door decor', 'Driver front door line', 'Driver front door line 2', 'Driver front door pocket', 'Driver rear door line', 'Passenger front door line'];
    assert.deepStrictEqual(names(g26, 'statusDoorSwitchDRD', false), ['Driver front door line']);
    assert.deepStrictEqual(names(g26, 'statusDoorSwitchDRD', true), ['Driver front door line', 'Driver front door line 2']);
    assert.deepStrictEqual(names(g26, 'statusDoorSwitchPSDR', true), []);
    assert.deepStrictEqual(names(['Driver rear door top', 'Driver rear door bottom'], 'statusDoorSwitchDRDR', false), ['Driver rear door top']);
    assert.deepStrictEqual(names(['Driver rear door handle', 'Driver rear door pocket'], 'statusDoorSwitchDRDR', false), ['Driver rear door handle']);
});
const pretend = (ms) => { const w = []; return { w, diag: { physical: (a, sid, d) => { w.push({ nad: d[2], bright: d[4] }); return rest(ms).then(() => [sid + 0x40].concat(d.slice(0, 2))); } } }; };
const KNOWN = [{ bus: 0, nad: 5, name: 'Driver front door line', part: 'upper', x: 0.1, y: 0.3 }, { bus: 0, nad: 6, name: 'Driver front door pocket', part: 'lower', x: 0.1, y: 0.4 }];
test('with no cabin colour on, the open door goes on blinking, one write a frame, only its line', async () => {
    const c = pretend(20), l = new Lights({ diag: c.diag, log, known: KNOWN });
    l.overlay('door', (x) => DR.lightsOf(l.lights, 'statusDoorSwitchDRD', false).indexOf(x) >= 0, DR.blink);
    // six writes take about 400 ms; a busy PC may need longer, so wait for them up to 5 s (F359: failed once in a full run)
    const until = Date.now() + 5000;
    do { await rest(100); } while (c.w.length < 6 && Date.now() < until);
    l.stop();
    assert.ok(c.w.length >= 6, c.w.length + ' writes');
    c.w.forEach((w, i) => { assert.strictEqual(w.nad, 5); if (i) assert.notStrictEqual(w.bright, c.w[i - 1].bright, 'on, off, on'); });
});
test('with no cabin colour on, a colour laid over a region is renewed before it runs out, and beats go on', async () => {
    let t = 0;
    const c = pretend(1), l = new Lights({ diag: c.diag, log, known: KNOWN, now: () => t });
    l.overlay('reg', (x) => x.nad === 6, () => ({ rgb: [0, 0, 255], bright: 80 }));
    await rest(60); assert.strictEqual(c.w.length, 1);
    t = 3500; await rest(120); assert.strictEqual(c.w.length, 2, 'renewed within its 5 s');
    l.overlay('reg', null); l.overlay('party', (x) => x.nad === 6, () => ({ rgb: [255, 0, 0], bright: Math.floor(t / 400) % 2 ? 0 : 100 }));
    for (let i = 0; i < 4; i++) { t += 400; await rest(120); }
    l.stop(); assert.ok(c.w.length >= 6, 'every beat written: ' + c.w.length);
});
test('the Ambient page says what holds it, with Look again only when the lights did not answer', () => {
    const page = (a) => {
        const rec = new Recorder(UI.W, UI.H), act = new Proxy({}, { get: () => () => {} }), said = [], text = rec.text;
        rec.text = function (str) { said.push(String(str)); return text.apply(rec, arguments); };
        P.draw(rec, { armed: true, moving: false, lamps: { running: null }, ambient: Object.assign({ n: 0, lights: [] }, a) }, { page: 'main', tab: 0, settings: P.DEFAULTS, status: 'X' }, 1, act);
        return { words: said.join(' '), look: rec.targets.some((q) => q.key === 'p96button|llook') };
    };
    let p = page({ state: 'none' }); assert.ok(/did not answer/.test(p.words) && p.look);
    p = page({ state: 'none', looking: true }); assert.ok(/Looking for/.test(p.words) && !p.look);
    p = page({ state: 'car', n: 3, comfort: true }); assert.ok(/Comfort tool colours/.test(p.words) && !p.look);
    p = page({ state: 'car', n: 3 }); assert.ok(!/did not answer|Comfort tool|Looking for/.test(p.words) && !p.look);
});

test('blind (writes taken, nothing read back): the page says it is not confirmed and offers BMW colours, not "1 lights found"', () => {
    const page = (a, bmw) => {
        const rec = new Recorder(UI.W, UI.H), said = [], text = rec.text, opened = [];
        const act = new Proxy({}, { get: (o, k) => (k === 'bmwOpen' ? (on) => opened.push(on) : () => {}) });
        rec.text = function (str) { said.push(String(str)); return text.apply(rec, arguments); };
        P.draw(rec, { armed: true, moving: false, lamps: { running: null }, bmw: bmw || { on: false, open: false }, ambient: Object.assign({ n: 0, lights: [] }, a) }, { page: 'main', tab: 0, settings: P.DEFAULTS, status: 'X' }, 1, act);
        const btn = rec.targets.find((q) => q.key === 'p96button|lbmwtry');
        if (btn) btn.run();
        return { words: said.join(' '), btn: !!btn, opened };
    };
    let p = page({ state: 'ours', n: 1, blind: true, lights: [{ bus: 0, nad: 0, name: 'All lights, bus 1', blind: true }] });
    assert.ok(/Not confirmed by the car/.test(p.words) && /not listed by the car/.test(p.words), p.words);
    assert.ok(!/1 lights found/.test(p.words));
    assert.ok(p.btn, 'Try BMW colours'); assert.deepStrictEqual(p.opened, [true], 'it opens BMW colours');
    p = page({ state: 'ours', n: 1, blind: true }, { on: true, open: true, slot: 3 }); assert.ok(!p.btn, 'not with BMW colours on');
    p = page({ state: 'car', n: 1 }); assert.ok(/1 light found/.test(p.words) && !/Not confirmed/.test(p.words) && !p.btn);
});
test('the search keeps its own lines for Send a report: the reads, the write test, the outcome, the last 14', async () => {
    // a body module that answers nothing to the light reads and takes the give-back write (the XM of 2026-12-11)
    const diag = { physical: (a, sid, d) => Promise.resolve(sid === 0x2e ? [0x6e, d[0], d[1]] : null) };
    const l = new Lights({ diag, log, writeFirst: true, sleep: () => Promise.resolve() });
    await l.find(); l.stop();
    assert.ok(l.blind && l.lights.length >= 1);
    assert.ok(l.trace.some((x) => /^write test at 40 bus 1/.test(x)), l.trace.join(' | '));
    assert.ok(l.trace.some((x) => /takes writes but not the light reads/.test(x)));
    for (let i = 0; i < 30; i++) l.log.info('lights: line ' + i);
    assert.strictEqual(l.trace.length, 14); assert.strictEqual(l.trace[13], 'line 29');
});

(async () => {
    let failed = 0;
    for (const q of tests) { try { await q[1](); console.log('ok   ' + q[0]); } catch (e) { failed++; console.log('FAIL ' + q[0] + '\n     ' + (e.stack || e)); } }
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
