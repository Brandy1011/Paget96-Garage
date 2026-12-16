// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// kit/runtime/signals.js watch() with pollMs (F324): a provider that does not answer gets one read per field in
// flight, not one more every poll; an answer that comes after the provider went away is dropped, and once it is back
// a new read goes at once.
//   node tests/signals_poll.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const IFACE = 'test.p96.Poll';
const CFG = JSON.stringify({ fields: { level: { getter: true }, quiet: {} } });
const realRead = fs.readFileSync;
const realWrite = fs.writeFileSync.bind(fs);
fs.readFileSync = function (f) {
    if (String(f).indexOf(IFACE.replace(/\./g, '_') + '.json') >= 0) return CFG;
    return realRead.apply(fs, arguments);
};
let proxy = null;
const native = { buildProxy: () => Promise.resolve(proxy) };
const realLoad = Module._load;
Module._load = function (name) { return name === 'someip' ? native : realLoad.apply(this, arguments); };
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
Module._load = realLoad;

/** A pretend provider: every getValue waits until answer(value) or fail() settles the oldest one still open. */
function provider() {
    const p = { asked: 0, open: [], avail: null,
        init: () => Promise.resolve(),
        isAvailable: () => true,
        subscribeToAvailability(fn) { p.avail = fn; },
        subscribe() {},
        shutdown() {},
        getValue(f) { p.asked++; return new Promise((res, rej) => p.open.push({ res, rej })); },
        answer(v) { p.open.shift().res(v); } };
    return p;
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

(async function () {
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    };
    await test('a provider that hangs gets one read per field, not one each poll', async () => {
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v), quiet: () => {} }, null, { pollMs: 20 });
        await tick(130);
        assert.strictEqual(proxy.asked, 1, 'reads sent: ' + proxy.asked);
        proxy.answer(7);
        await tick(60);
        assert.deepStrictEqual(got, [7]);
        assert.ok(proxy.asked >= 2, 'the next poll reads again');
        await w.shutdown();
    });
    await test('an answer from before the provider went away is dropped, and a new read goes when it is back', async () => {
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null);
        await tick(10);
        assert.strictEqual(proxy.asked, 1);
        proxy.avail(false);
        proxy.avail(true);
        await tick(10);
        assert.strictEqual(proxy.asked, 2, 'asked again at once, the old read still open');
        proxy.answer('old');
        proxy.answer('new');
        await tick(10);
        assert.deepStrictEqual(got, ['new']);
        await w.shutdown();
    });
    await test('nothing is delivered after shutdown', async () => {
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null, { pollMs: 20 });
        await tick(10);
        await w.shutdown();
        proxy.answer(1);
        await tick(60);
        assert.deepStrictEqual(got, []);
        assert.strictEqual(proxy.asked, 1);
    });
    await test('a read that never settles does not hold its field for good, and its late answer is dropped', async () => {
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null, { stuckMs: 400 });
        await tick(10);
        w.refresh(); await tick(10);
        assert.strictEqual(proxy.asked, 1, 'held while young');
        await tick(450);
        w.refresh(); await tick(10);
        assert.strictEqual(proxy.asked, 2, 'reads sent: ' + proxy.asked);
        proxy.answer('stuck');
        proxy.answer('fresh');
        await tick(10);
        assert.deepStrictEqual(got, ['fresh']);
        await w.shutdown();
    });
    await test('a watch stays referenced until its shutdown, and a wake from sleep reads its fields again (F202)', async () => {
        proxy = provider();
        const got = [];
        const before = signals.live();
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null);
        assert.strictEqual(signals.live(), before + 1);
        await tick(10);
        proxy.answer(1);
        await tick(10);
        signals._woke();
        await tick(10);
        assert.strictEqual(proxy.asked, 2, 'read again after the wake');
        proxy.answer(2);
        await tick(10);
        assert.deepStrictEqual(got, [1, 2]);
        await w.shutdown();
        assert.strictEqual(signals.live(), before);
        signals._woke();
        await tick(10);
        assert.strictEqual(proxy.asked, 2, 'a watch shut down is not read');
    });
    await test('read(field) asks one field now, one read in flight, and says whether a value came (T612)', async () => {
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v), quiet: () => {} }, null);
        await tick(10);
        proxy.answer(1);                               // the first read at start
        await tick(10);
        const a = w.read('level');
        assert.strictEqual(await w.read('level'), false, 'a second read while one is open is not sent');
        assert.strictEqual(proxy.asked, 2);
        proxy.answer(2);
        assert.strictEqual(await a, true);
        assert.deepStrictEqual(got, [1, 2]);
        assert.strictEqual(await w.read('quiet'), false, 'a field with no getter is not read');
        const b = w.read('level');
        await tick(0);
        proxy.open.shift().rej(new Error('timeout'));
        assert.strictEqual(await b, false, 'no answer: false');
        await w.shutdown();
        assert.strictEqual(await w.read('level'), false, 'nothing after shutdown');
        assert.strictEqual(proxy.asked, 3);
    });
    await test('a car locked and left pauses the pollMs re-read, notifications go on, and it reads again on wake (T618)', async () => {
        const Sleep = require(path.join(__dirname, '..', 'kit', 'runtime', 'sleep'));
        const g = Sleep.of(signals, null);     // the app's guard; this test feeds it the car's state itself
        proxy = provider();
        let notify = null;
        proxy.subscribe = (s) => { if (s.name === 'level') notify = s.onReceive; };
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null, { pollMs: 20 });
        await tick(10);
        proxy.answer(1);
        await tick(10);
        g.feed({ statusConditionVehicle: 'PARKEN_BN_IO' });
        g.since -= Sleep.GRACE_MS;             // parked for the grace: held
        assert.ok(g.held());
        await tick(40);                        // a poll in flight when it was held may still answer
        while (proxy.open.length) proxy.answer('late');
        const asked = proxy.asked;
        await tick(120);
        assert.strictEqual(proxy.asked, asked, 'no re-read while held');
        notify(2);
        assert.strictEqual(got[got.length - 1], 2, 'a notification still comes');
        g.feed({ statusConditionVehicle: 'WOHNEN' });
        assert.ok(!g.held());
        await tick(10);
        assert.ok(proxy.asked > asked, 'read again on wake');
        proxy.answer(3);
        await tick(10);
        assert.strictEqual(got[got.length - 1], 3);
        await w.shutdown();
    });
    await test('while held, the wake re-read, refresh() and read() send nothing; they read again once it lets go (F451)', async () => {
        const Sleep = require(path.join(__dirname, '..', 'kit', 'runtime', 'sleep'));
        const g = Sleep.of(signals, null);     // the same guard as the test before
        proxy = provider();
        const got = [];
        const w = await signals.watch(IFACE, '1', { level: (v) => got.push(v) }, null);
        await tick(10);
        proxy.answer(1);
        await tick(10);
        g.feed({ statusConditionVehicle: 'PARKEN_BN_IO' });
        g.since -= Sleep.GRACE_MS;
        assert.ok(g.held());
        const asked = proxy.asked;
        signals._woke();
        w.refresh();
        assert.strictEqual(await w.read('level'), false, 'read() says no value came');
        await tick(20);
        assert.strictEqual(proxy.asked, asked, 'nothing sent while held: ' + proxy.asked);
        g.feed({ statusConditionVehicle: 'WOHNEN' });
        assert.ok(!g.held());
        const r = w.read('level');
        await tick(0);
        assert.strictEqual(proxy.asked, asked + 1, 'read again once it lets go');
        proxy.answer(2);
        assert.strictEqual(await r, true);
        assert.strictEqual(got[got.length - 1], 2);
        await w.shutdown();
    });
    await test('found(iface) gives the fields the build found by the unit\'s own name, watchFound watches them (T632)', async () => {
        const os = require('os');
        const f = path.join(os.tmpdir(), 'p96-found-' + process.pid + '.json');
        realWrite(f, JSON.stringify({ [IFACE]: ['level', 'quiet'], other: 'bad' }));
        signals._foundFrom(f);
        try {
            assert.deepStrictEqual(signals.found(IFACE), ['level', 'quiet']);
            assert.deepStrictEqual(signals.found('other'), [], 'not a list: nothing');
            assert.deepStrictEqual(signals.found('none.Here'), []);
            const none = await signals.watchFound('none.Here', '1', () => {}, null);
            assert.ok(none.error && !none.available, 'none found: an error, no watch');
            proxy = provider();
            const got = [];
            const w = await signals.watchFound(IFACE, '1', (v, n) => got.push(n + '=' + v), null);
            await tick(10);
            proxy.answer(5);
            await tick(10);
            assert.deepStrictEqual(got, ['level=5'], 'the field with a getter read, with its name');
            await w.shutdown();
            signals._foundFrom(path.join(os.tmpdir(), 'p96-no-such-file.json'));
            assert.deepStrictEqual(signals.found(IFACE), [], 'no file: nothing found');
        } finally { try { fs.unlinkSync(f); } catch (e) { /* gone */ } }
    });
    await test('a throw in an onAvailable handler is logged and goes no further (F289)', async () => {
        let cb = null;
        const warned = [];
        const p = { subscribeToAvailability(fn) { cb = fn; }, isAvailable: () => true };
        const seen = [];
        await signals.onAvailable(p, (a) => { seen.push(a); throw new Error('app broke'); }, { warn: (m) => warned.push(m) });
        assert.doesNotThrow(() => cb(false));
        assert.deepStrictEqual(seen, [true, false]);
        assert.strictEqual(warned.length, 2, warned.join('; '));
    });
    await test('no getter read while the watch is set up: a provider available at once is read once, after the subscriptions (T418)', async () => {
        proxy = provider();
        const order = [];
        proxy.subscribeToAvailability = (fn) => { proxy.avail = fn; fn(true); };
        proxy.subscribe = (s) => { order.push('sub ' + s.name); };
        const get = proxy.getValue;
        proxy.getValue = (f) => { order.push('get ' + f); return get(f); };
        const w = await signals.watch(IFACE, '1', { level: () => {}, quiet: () => {} }, null);
        await tick(10);
        assert.deepStrictEqual(order, ['sub level', 'sub quiet', 'get level'], order.join(', '));
        assert.strictEqual(proxy.asked, 1);
        await w.shutdown();
    });
    await test('hiddenPoll false: no re-read while the app is hidden, one when shown; other watches poll on (T418)', async () => {
        const quietOne = provider(), busyOne = provider();
        proxy = quietOne;
        const a = await signals.watch(IFACE, '1', { level: () => {} }, null, { pollMs: 15, hiddenPoll: false });
        proxy = busyOne;
        const b = await signals.watch(IFACE, '2', { level: () => {} }, null, { pollMs: 15 });
        await tick(5);
        quietOne.answer(1); busyOne.answer(1);
        signals.shown(false);
        await tick(10);
        while (quietOne.open.length) quietOne.answer('late');
        const qa = quietOne.asked, ba = busyOne.asked;
        for (let i = 0; i < 6; i++) { await tick(15); while (busyOne.open.length) busyOne.answer(2); }
        assert.strictEqual(quietOne.asked, qa, 'paused while hidden');
        assert.ok(busyOne.asked > ba, 'the other watch polls on');
        signals.shown(true);
        await tick(3);
        assert.strictEqual(quietOne.asked, qa + 1, 'read once when shown');
        assert.strictEqual(signals.shown(), true);
        await a.shutdown(); await b.shutdown();
    });
    console.log('12 tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
