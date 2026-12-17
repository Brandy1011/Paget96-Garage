// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's way to the speakers (apps/p96_video/route.js) against a stand-in audio manager: joined only while wanted, only
 * our own join closed, not taken back after another source, a join a crash left is closed at the next start, a refusal in
 * words and tried again later, no volume touched. Plain node, Node 8 compatible:
 *
 *   node tests/p96_video_route.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Route, AM, RO, errorOf, never } = require('../apps/p96_video/route');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => { for (let k = 0; k < 300; k++) { if (fn()) return; await sleep(10); } throw new Error('never: ' + what); };
/** The audio manager: one radio join of its own, ours beside it. */
function car(o) {
    o = o || {};
    const c = { calls: [], joins: [{ mainConnectionID: 5, sourceID: 10, sinkID: 1024, connectionState: 2 }], next: 40, said: [], answer: null };
    c.signals = {
        proxy: (i, inst) => (c.proxies = (c.proxies || 0) + 1, o.none ? Promise.reject(new Error(o.none === true ? 'no service' : o.none)) : Promise.resolve({ i: i, inst: inst })),
        call: (p, m, a) => {
            c.calls.push([m, a]);
            if (m === 'getListMainConnections') return Promise.resolve({ listConnections: c.joins.map((j) => Object.assign({}, j)) });
            if (m === 'getListMainSources') return o.noList && c.did('getListMainSources').length <= o.noList ? Promise.reject(new Error('timeout')) : Promise.resolve([{ sourceID: 10, name: 'FM' }, { sourceID: 287, name: 'CarLifeMedia', availability: { availability: o.phone ? 1 : 2 } }]);
            if (m === 'connect') {
                if (c.answer) return Promise.resolve(c.answer());
                const j = { mainConnectionID: c.next++, sourceID: a.sourceID, sinkID: a.sinkID, connectionState: 1 };
                c.joins.push(j); setTimeout(() => { if (!o.slow) j.connectionState = 2; }, 20);
                return Promise.resolve({ amError: 0, mainConnectionID: j.mainConnectionID });
            }
            if (m === 'disconnect') { const n = c.joins.length; c.joins = c.joins.filter((j) => j.mainConnectionID !== a.mainConnectionID); return Promise.resolve(c.joins.length < n ? 0 : 8); }
            return Promise.resolve(null);
        },
    };
    c.did = (m) => c.calls.filter((x) => x[0] === m).map((x) => x[1]);
    return c;
}
function rig(c, more) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96route-')), r = { dir: dir, taken: 0, note: path.join(dir, 'route-open.json') };
    r.route = new Route(Object.assign({ signals: c.signals, log: { info: (t) => c.said.push(t), warn: (t) => c.said.push(t) }, dir: dir, onTaken: () => { r.taken++; }, findMs: 20, lookMs: 20 }, more || {}));
    r.end = () => { clearInterval(r.timer); r.route.stop(); try { fs.unlinkSync(r.note); } catch (e) { /* gone */ } fs.rmdirSync(dir); };
    r.wants = (on) => { clearInterval(r.timer); r.timer = setInterval(() => r.route.want(on), 10); r.route.want(on); };
    return r;
}
const tests = [];
const test = (n, f) => tests.push([n, f]);

test('nothing is asked for until it is wanted, then 287 to the speakers, and given up after', async () => {
    const c = car(), r = rig(c);
    await r.route.start();
    r.wants(false); await sleep(60);
    assert.deepStrictEqual(c.did('connect'), []);
    r.wants(true);
    await until(() => r.route.state === 'joined', 'joined');
    assert.deepStrictEqual(c.did('connect'), [{ sourceID: 287, sinkID: 1024 }]);
    assert.deepStrictEqual(c.did('hookSourceAvailablityStatusChange')[0], { sourceID: 287, availability: { availability: 'A_AVAILABLE', availabilityReason: 0 } });
    assert.strictEqual(JSON.parse(fs.readFileSync(r.note, 'utf8')).id, 40);
    r.wants(false);
    await until(() => r.route.state === 'idle' && !r.route.working, 'left');
    assert.deepStrictEqual(c.did('disconnect'), [{ mainConnectionID: 40 }]);
    assert.strictEqual(c.did('hookSourceAvailablityStatusChange')[1].availability.availability, 'A_UNAVAILABLE');
    assert.deepStrictEqual(c.joins.map((j) => j.mainConnectionID), [5], 'the radio\'s join is not touched');
    assert.ok(!fs.existsSync(r.note));
    assert.ok(!c.calls.some((x) => /volume|mute/i.test(x[0])));
    r.end();
});
test('a phone that has the source keeps it available', async () => {
    const c = car({ phone: true }), r = rig(c);
    await r.route.start(); r.wants(true);
    await until(() => r.route.state === 'joined', 'joined');
    r.wants(false); await until(() => r.route.state === 'idle' && !r.route.working, 'left');
    assert.strictEqual(c.did('hookSourceAvailablityStatusChange').length, 1);
    r.end();
});
test('a sources list that was not read is unknown, not unavailable: the source is left as it was and the list read again (F268, F264)', async () => {
    const c = car({ phone: true, noList: 1 }), r = rig(c);
    await r.route.start(); r.wants(true);
    await until(() => r.route.state === 'joined', 'joined');
    r.wants(false); await until(() => r.route.state === 'idle' && !r.route.working, 'left');
    assert.strictEqual(c.did('hookSourceAvailablityStatusChange').length, 1, 'not marked unavailable after an unread list');
    r.wants(true); await until(() => r.route.state === 'joined', 'joined again');
    assert.strictEqual(c.did('getListMainSources').length, 2, 'the list is read again at the next join');
    r.wants(false); await until(() => r.route.state === 'idle' && !r.route.working, 'left again');
    assert.strictEqual(c.did('hookSourceAvailablityStatusChange').length, 2, 'the phone has it: still kept available');
    r.end();
});
test('another source chosen: told once, ours closed, not taken back until asked again', async () => {
    const c = car(), r = rig(c);
    await r.route.start(); r.route.want(true);
    await until(() => { r.route.want(r.route.on); return r.route.state === 'joined'; }, 'joined');
    c.joins.filter((j) => j.sourceID === 287)[0].connectionState = 4;
    await until(() => { r.route.want(r.route.on); return r.taken === 1; }, 'taken');
    for (let k = 0; k < 10; k++) { r.route.want(r.route.on); await sleep(10); }
    assert.strictEqual(c.did('connect').length, 1);
    r.route.want(true);
    await until(() => r.route.state === 'joined', 'joined again');
    assert.strictEqual(r.taken, 1);
    r.end();
});
test('a join a crash left is closed at the start, somebody else\'s with the same number is not', async () => {
    for (const ours of [true, false]) {
        const c = car(), r = rig(c);
        c.joins.push({ mainConnectionID: 33, sourceID: ours ? 287 : 12, sinkID: 1024, connectionState: 2 });
        fs.writeFileSync(r.note, JSON.stringify({ id: 33 }));
        await r.route.start();
        assert.deepStrictEqual(c.did('disconnect'), ours ? [{ mainConnectionID: 33 }] : []);
        assert.ok(!fs.existsSync(r.note));
        r.end();
    }
});
test('a refusal: in words, once in the log, tried again only later', async () => {
    const c = car(), r = rig(c, { againMs: 120 });
    c.answer = () => ({ amError: 'E_NOT_POSSIBLE' });
    await r.route.start(); r.wants(true);
    await until(() => r.route.state === 'refused', 'refused');
    assert.ok(/error 7/.test(r.route.why), r.route.why);
    const n = c.did('connect').length;
    await sleep(50);
    assert.strictEqual(c.did('connect').length, n, 'not at once');
    c.answer = null;
    await until(() => r.route.state === 'joined', 'joined after the wait');
    assert.strictEqual(c.said.filter((t) => /no join/.test(t)).length, 1);
    r.end();
});
test('a join that never comes up is closed again', async () => {
    const c = car({ slow: true }), r = rig(c, { joinMs: 150 });
    await r.route.start(); r.wants(true);
    await until(() => r.route.state === 'refused', 'refused');
    assert.deepStrictEqual(c.joins.map((j) => j.mainConnectionID), [5]);
    r.end();
});
test('no signals, no audio manager: quiet', async () => {
    const r = new Route({});
    assert.strictEqual(await r.start(), false);
    r.want(true); r.stop();
    const c = car({ none: true }), q = rig(c, { findMs: 1 });
    await q.route.start(); q.route.want(true);
    assert.strictEqual(q.route.state, 'off here');
    q.end();
});
test('an answer that cannot change is not asked again: no pause, no 30 tries (F277)', async () => {
    const c = car({ none: 'no SOME/IP config for ' + AM }), q = rig(c, { findMs: 50 });
    const t = Date.now();
    assert.strictEqual(await q.route.start(), false);
    assert.ok(Date.now() - t < 40, 'no pause after it');
    assert.strictEqual(c.proxies, 1, 'asked once');
    assert.strictEqual(q.route.state, 'off here');
    assert.deepStrictEqual(['service not supported', 'someip native module not available', 'UnknownMethod'].map(never), [true, true, true]);
    assert.deepStrictEqual(['no service', 'timeout', 'busy'].map(never), [false, false, false], 'not now is asked again');
    const d = car({ none: true }), r = rig(d, { findMs: 1 });
    await r.route.start();
    assert.ok(d.proxies > 1, 'a unit not there yet is asked again');
    q.end(); r.end();
});
test('app.json has exactly the methods used; the answer codes', () => {
    const sig = require('../apps/p96_video/app.json').signals, src = fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_video', 'route.js'), 'utf8');
    sig[AM]._methods.concat(sig[RO]._methods).forEach((m) => assert.ok(src.indexOf("'" + m + "'") > 0, m));
    assert.ok(sig[AM]._optional && sig[RO]._optional);
    // every read the app makes is optional: none in a mandatory list, so one unit without it never refuses the install (F277)
    Object.keys(sig).forEach((i) => assert.ok(typeof sig[i]._optional === 'string' && sig[i]._optional, i + ' optional'));
    assert.ok(!require('../apps/p96_video/app.json').mandatory, 'no mandatory list');
    assert.deepStrictEqual([errorOf(0), errorOf(null), errorOf({ amError: 0, mainConnectionID: 3 }), errorOf({ amError: 'E_OK' }), errorOf({ amError: 5 })], [0, 0, 0, 0, 5]);
});
(async () => {
    let failed = 0;
    for (const t of tests) { try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); } }
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
