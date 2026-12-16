// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The warning chime (lib/sound.js, I98): joins the overlay source to the speakers, plays, leaves; never a volume (F258).
// node:test where there is one; on Node 8 (the head unit's) the same calls run in order here
const test = (function () {
    try { return require('node:test'); } catch (e) { /* Node 8 */ }
    const list = [];
    setImmediate(async () => {
        let bad = 0;
        for (const t of list) {
            if (t.o.skip) { console.log('skip ' + t.name); continue; }
            try { await t.fn(); console.log('ok   ' + t.name); } catch (e) { bad++; console.log('FAIL ' + t.name + ': ' + (e && e.stack || e)); }
        }
        console.log(list.length + ' tests, ' + bad + ' failed');
        if (bad) process.exitCode = 1;
    });
    return (name, o, fn) => { if (typeof o === 'function') { fn = o; o = {}; } list.push({ name: name, o: o || {}, fn: fn }); };
})();
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sound, chimeWav, SIGNALS } = require(path.join(__dirname, '..', 'lib', 'sound'));

function car(o) {
    o = o || {};
    const calls = [], joins = {};
    let n = 40;
    const signals = {
        proxy: async (iface, inst) => ({ iface, inst }),
        call: async (p, method, args) => {
            calls.push(method);
            if (/[Vv]olume/.test(method)) throw new Error('a volume was set');
            if (method === 'getListMainConnections') return { listConnections: Object.keys(joins).map((k) => ({ mainConnectionID: +k, sourceID: 1048, sinkID: 1024, connectionState: 2 })) };
            if (method === 'connect') { if (o.refuse) throw new Error('refused'); n++; joins[n] = true; return { mainConnectionID: n }; }
            if (method === 'disconnect') { if (o.stuck && o.stuck.n-- > 0) throw new Error('timeout'); delete joins[args.mainConnectionID]; return {}; }
            if (method === 'playFile') { assert.ok(fs.existsSync(args.path)); return {}; }
            return {};
        },
    };
    return { signals, calls, joins };
}
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p96snd-'));

test('a chime: join, play, leave; the join is closed after it', async () => {
    const c = car(), s = new Sound({ signals: c.signals, dir: dir(), tmp: dir() });
    assert.strictEqual(await s.start(), true);
    assert.strictEqual(await s.chime(), true);
    assert.deepStrictEqual(c.calls, ['getListMainConnections', 'connect', 'getListMainConnections', 'playFile', 'disconnect']);
    assert.deepStrictEqual(Object.keys(c.joins), [], 'nothing left joined');
});
test('a join a stop left open is closed at the next start, so the music is not left lowered', async () => {
    const d = dir(), c = car();
    fs.writeFileSync(path.join(d, 'sound-open.json'), JSON.stringify({ id: 7 }));
    await new Sound({ signals: c.signals, dir: d, tmp: dir() }).start();
    assert.ok(c.calls.indexOf('disconnect') >= 0);
    assert.ok(!fs.existsSync(path.join(d, 'sound-open.json')));
});
test('a disconnect that fails is tried again; one that keeps failing leaves its note, so the next start closes it (F353)', async () => {
    let d = dir(), c = car({ stuck: { n: 1 } });
    const s = new Sound({ signals: c.signals, dir: d, tmp: dir() });
    await s.start();
    assert.strictEqual(await s.chime(), true);
    assert.deepStrictEqual(Object.keys(c.joins), [], 'closed on the second try');
    assert.ok(!fs.existsSync(path.join(d, 'sound-open.json')));
    // the car never lets go: the note stays with the join's id
    d = dir(); c = car({ stuck: { n: 99 } });
    const s2 = new Sound({ signals: c.signals, dir: d, tmp: dir() });
    await s2.start();
    assert.strictEqual(await s2.chime(), true);
    assert.deepStrictEqual(Object.keys(c.joins).map(Number), [41]);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(d, 'sound-open.json'), 'utf8')).id, 41);
    // the next start, the car answering again: closed, note gone
    const again = car(); again.joins[41] = true;
    await new Sound({ signals: again.signals, dir: d, tmp: dir() }).start();
    assert.deepStrictEqual(Object.keys(again.joins), []);
    assert.ok(!fs.existsSync(path.join(d, 'sound-open.json')));
    // a left-over join the car no longer lists: the note goes although the disconnect fails
    const gone = car({ stuck: { n: 99 } });
    fs.writeFileSync(path.join(d, 'sound-open.json'), JSON.stringify({ id: 7 }));
    await new Sound({ signals: gone.signals, dir: d, tmp: dir() }).start();
    assert.ok(!fs.existsSync(path.join(d, 'sound-open.json')));
});
test('the chime file is readable by the car\'s player, another user (0644)', { skip: process.platform === 'win32' }, async () => {
    const t = dir(), s = new Sound({ signals: car().signals, dir: dir(), tmp: t });
    await s.start();
    const was = process.umask(0o077);
    try { await s.chime(); } finally { process.umask(was); }
    assert.strictEqual(fs.statSync(path.join(t, 'p96-chime.wav')).mode & 0o777, 0o644);
});
test('refused or off here: no throw, no chime', async () => {
    const c = car({ refuse: true }), s = new Sound({ signals: c.signals, dir: dir(), tmp: dir() });
    await s.start();
    assert.strictEqual(await s.chime(), false);
    const off = new Sound({ signals: {}, dir: dir() });
    await off.start();
    assert.strictEqual(off.state, 'off here');
    assert.strictEqual(await off.chime(), false);
});
test('the chime file is a short WAV, its loudness in the file, never more than half scale', () => {
    const w = chimeWav(1);
    assert.strictEqual(w.toString('ascii', 0, 4), 'RIFF');
    let peak = 0;
    for (let i = 44; i < w.length; i += 2) peak = Math.max(peak, Math.abs(w.readInt16LE(i)));
    assert.ok(peak > 8000 && peak <= 32767 * 0.5, 'peak ' + peak);
    assert.ok(w.length < 44 + 44100 * 2, 'under a second');
});
test('no chime while the phone rings or a call is on; back after it, and a lost "call over" lets go (T501)', async () => {
    const c = car(), fed = {};
    c.signals.watch = async (iface, inst, h) => { Object.keys(h).forEach((k) => { fed[iface + '.' + k] = h[k]; }); };
    let now = 1000;
    const s = new Sound({ signals: c.signals, dir: dir(), tmp: dir(), clock: () => now });
    await s.start();
    const feed = fed['de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator.aggregatedCallState'];
    assert.ok(feed, 'the call state is watched');
    feed('ACTIVE');
    assert.strictEqual(await s.chime(), false, 'quiet during a call');
    assert.strictEqual(c.calls.indexOf('connect'), -1, 'nothing joined');
    feed({ aggregatedCallState: 0 });
    assert.strictEqual(await s.chime(), true, 'back once the call is over');
    feed(1);
    assert.strictEqual(await s.chime(), false, 'quiet while it rings');
    now += 91000;
    assert.strictEqual(await s.chime(), true, 'a ring lost after 90 s');
    feed(4); now += 4 * 3600000;
    assert.strictEqual(await s.chime(), true, 'a held call lost after 4 hours');
    feed('SOMETHING'); feed(7);
    assert.strictEqual(await s.chime(), true, 'an odd value changes nothing');
});
test('the call watch refused (not declared): the chime as before', async () => {
    const c = car();
    c.signals.watch = () => Promise.reject(new Error('not declared'));
    const s = new Sound({ signals: c.signals, dir: dir(), tmp: dir() });
    assert.strictEqual(await s.start(), true);
    assert.strictEqual(await s.chime(), true);
});
test('an app that uses the chime declares its signals', () => {
    const app = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'p96_datalog', 'app.json'), 'utf8'));
    Object.keys(SIGNALS).forEach((k) => assert.deepStrictEqual(app.signals[k]._methods, SIGNALS[k]._methods, k));
    assert.strictEqual(app.settings.filter((s) => s.key === 'warmChime')[0].default, 'off');
});
