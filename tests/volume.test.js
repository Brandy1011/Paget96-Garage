// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
// The volume level on our full screen pages (lib/sound.js Volume, T495): it listens only, never sets a volume (F258), and shows
// a level only from the 0 to 100 property. Plain node, Node 8 compatible: node tests/volume.test.js
const assert = require('assert');
const path = require('path');
const { Volume, mainSinkOf, VOLUME_SIGNALS: SIGNALS } = require(path.join(__dirname, '..', 'lib', 'sound'));
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

function car(sinks) {
    const subs = {}, calls = [], logs = [];
    const signals = {
        proxy: async (iface, inst) => ({ iface, inst }),
        call: async (p, method) => {
            calls.push(method);
            if (/^set|[Vv]olume$|connect/.test(method)) throw new Error('not read only: ' + method);
            if (method === 'getListMainSinks') return { listMainSinks: sinks || [{ sinkID: 1024, name: 'MainSink' }, { sinkID: 7, name: 'Phone' }] };
            return {};
        },
        on: async (p, name, fn) => { subs[name] = fn; },
    };
    return { signals, subs, calls, logs, log: { info: (s) => logs.push(s) } };
}

test('the cabin sink is the one named MainSink, else 1', () => {
    assert.strictEqual(mainSinkOf({ l: [{ sinkID: 3, name: 'Rear' }, { sinkID: 1024, name: 'MainSink' }] }), 1024);
    assert.strictEqual(mainSinkOf([{ sinkID: 3, name: 'Rear' }]), 1);
    assert.strictEqual(mainSinkOf(null), 1);
});

test('a level only from property 44 in 0 to 100, for 2 s; muted from the mute state; read only', async () => {
    const c = car();
    let now = 0;
    const v = new Volume({ signals: c.signals, log: c.log, clock: () => now });
    assert.strictEqual(await v.start(), true);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(v.sink, 1024);
    assert.deepStrictEqual(Object.keys(c.subs).sort(), ['mainSinkSoundPropertyChanged', 'sinkMuteStateChanged', 'volumeChanged']);
    assert.strictEqual(v.shown(), null);
    c.subs.mainSinkSoundPropertyChanged({ sinkID: 1024, soundProperty: { type: 44, value: 23 } });
    assert.deepStrictEqual(v.shown(), { level: 23, muted: false });
    now = 1999; assert.ok(v.shown());
    now = 2000; assert.strictEqual(v.shown(), null, 'gone after 2 s');
    c.subs.mainSinkSoundPropertyChanged({ sinkID: 7, soundProperty: { type: 44, value: 80 } });
    assert.strictEqual(v.shown(), null, 'another sink: not ours');
    c.subs.mainSinkSoundPropertyChanged({ sinkID: 1024, soundProperty: { type: 3, value: 5 } });
    c.subs.mainSinkSoundPropertyChanged({ sinkID: 1024, soundProperty: { type: 44, value: 140 } });
    assert.strictEqual(v.shown(), null, 'another property or out of range: nothing');
    c.subs.sinkMuteStateChanged({ sinkID: 1024, muteState: 'MS_MUTED' });
    assert.deepStrictEqual(v.shown(), { level: 23, muted: true });
    c.subs.sinkMuteStateChanged({ sinkID: 1024, muteState: 2 });
    assert.strictEqual(v.shown().muted, false);
    for (let i = 0; i < 10; i++) c.subs.volumeChanged({ sinkID: 1024, volume: 50 + i });
    assert.strictEqual(c.logs.filter((s) => /raw volumeChanged/.test(s)).length, 6, 'raw values only logged, six');
    assert.deepStrictEqual(c.calls, ['getListMainSinks']);
});

test('no kit or no audio manager: nothing, no throw', async () => {
    assert.strictEqual(await new Volume({ signals: {} }).start(), false);
    const v = new Volume({ signals: { proxy: () => Promise.reject(new Error('no')), on: () => {} } });
    assert.strictEqual(await v.start(), false);
    assert.strictEqual(v.shown(), null);
});

test('the declaration has no method that sets anything', () => {
    Object.keys(SIGNALS).forEach((k) => (SIGNALS[k]._methods || []).forEach((m) => assert.ok(!/^set|connect|[Vv]olume/.test(m), m)));
});

test('the pill shows the level, or Muted', () => {
    const draw = (s) => {
        const rec = new Recorder(1600, 520), texts = [], t0 = rec.text.bind(rec);
        rec.text = (str, x, y, z, col, o) => { texts.push(String(str)); return t0(str, x, y, z, col, o); };
        for (let i = 0; i < 40; i++) UI.volumePill(rec, s);
        return texts;
    };
    const e = Date.now() + 250; while (Date.now() < e) { /* the fade in */ }
    assert.ok(draw({ level: 37, muted: false }).indexOf('37') >= 0);
    assert.ok(draw({ level: 37, muted: true }).indexOf('Muted') >= 0);
});

(async () => {
    let bad = 0;
    for (const t of tests) {
        try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { bad++; console.log('FAIL ' + t[0] + ': ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + bad + ' failed');
    if (bad) process.exitCode = 1;
})();
