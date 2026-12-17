// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// One battery reader per car, shared among our own apps (T286, I217): a reading of the last 3 s is taken from any of our
// apps, only one app asks the car at a time, old and odd files count as nothing.
//   node tests/battshare.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BattShare, FRESH_MS, CLAIM_MS, KEEP_MS, HOLD_MS } = require('../lib/battshare');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96bat-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* left in the system temp */ } });
const clock = { t: 1.8e12 };
const mk = (app) => new BattShare({ app: app, tmp: dir, now: () => clock.t });
const clean = () => fs.readdirSync(dir).forEach((n) => fs.unlinkSync(path.join(dir, n)));

test('a reading another app put is taken for 3 s, then counts as gone', () => {
    clean();
    const h = mk('p96_health'), s = mk('p96_standby');
    assert.strictEqual(s.take(), null, 'nothing yet');
    assert(h.put({ volts: 12.6, source: 'sensor' }));
    assert.deepStrictEqual(s.take(), { app: 'p96_health', t: clock.t, readings: { volts: 12.6, source: 'sensor' }, at: { volts: clock.t, source: clock.t } });
    clock.t += FRESH_MS;
    assert(s.take(), 'still fresh at 3 s');
    clock.t += 1;
    assert.strictEqual(s.take(), null, 'gone after 3 s');
});

test('the freshest of two apps\' readings is taken', () => {
    clean();
    const h = mk('p96_health'), s = mk('p96_standby');
    h.put({ volts: 12.1 });
    clock.t += 500;
    s.put({ volts: 12.4 });
    assert.strictEqual(h.take().readings.volts, 12.4);
    assert.strictEqual(h.take().app, 'p96_standby');
});

test('one app\'s fresher file of other names never hides another app\'s fresh voltage (F485)', () => {
    clean();
    const h = mk('p96_health'), s = mk('p96_standby'), e = mk('p96_electric'), t0 = clock.t;
    s.put({ volts: 12.4, source: null });
    clock.t += 500;
    h.put({ ibsCurrent: -3.2 });                    // Health read only the current itself
    clock.t += 500;
    e.put({ hvSoc: 61, hvSocT: clock.t });
    const got = s.take();
    assert.strictEqual(got.app, 'p96_electric', 'the freshest file');
    assert.deepStrictEqual(got.readings, { hvSoc: 61, hvSocT: clock.t, ibsCurrent: -3.2, volts: 12.4, source: null });
    assert.strictEqual(got.at.volts, t0, 'each name with its own file\'s time');
    assert.strictEqual(got.at.ibsCurrent, t0 + 500);
    // a fresher voltage with no source never takes an older file's source
    clock.t += 100;
    h.put({ volts: 12.6 });
    s.put({ volts: 12.5, source: 'sensor' });
    clock.t += 100;
    h.put({ volts: 12.7, source: null });
    assert.deepStrictEqual([s.take().readings.volts, s.take().readings.source], [12.7, null]);
    // past FRESH_MS a file's names go with it: Electric's is gone, Standby's (1.2 s younger) is still there
    clock.t = t0 + 1000 + FRESH_MS + 1;
    assert.deepStrictEqual(s.take().readings, { volts: 12.7, source: null });
    assert(!('hvSoc' in s.take().readings));
});

test('a claim is said again while the app asks, past CLAIM_MS, until release or HOLD_MS (F484)', () => {
    clean();
    const set = [], cleared = [];
    const timers = { set: (f, ms) => { const k = { f: f, ms: ms, unref() { this.unrefd = true; } }; set.push(k); return k; }, clear: (k) => cleared.push(k) };
    const h = new BattShare({ app: 'p96_electric', tmp: dir, now: () => clock.t, timers: timers }), s = mk('p96_standby');
    assert.strictEqual(h.claim(), true);
    assert.strictEqual(set.length, 1, 'one keeper');
    assert.strictEqual(set[0].ms, KEEP_MS);
    assert(set[0].unrefd, 'the keeper never holds the app up');
    // a round of three 1.5 s timeouts: the keeper ticks every second
    for (let i = 0; i < 5; i++) { clock.t += KEEP_MS; set[0].f(); }
    assert.strictEqual(s.busy(), true, 'still asking after ' + (5 * KEEP_MS) + ' ms');
    assert.strictEqual(s.claim(), false);
    h.release();
    assert.deepStrictEqual(cleared, [set[0]], 'release stops the keeper');
    assert.strictEqual(s.claim(), true, 'done');
    s.release();
    // an app that never lets go loses its claim HOLD_MS after it took it
    assert.strictEqual(h.claim(), true);
    const k = set[1], t1 = clock.t;
    while (clock.t - t1 <= HOLD_MS) { clock.t += KEEP_MS; k.f(); }
    assert(cleared.indexOf(k) >= 0, 'the keeper stops by itself');
    assert.strictEqual(h.refresh(), false);
    clock.t += CLAIM_MS + 1;
    assert.strictEqual(s.claim(), true, 'its claim got old');
    s.release(); h.release();
    // a keeper whose write throws stays in the timer
    const bad = new BattShare({ app: 'p96_health', tmp: dir, now: () => clock.t, timers: timers });
    assert.strictEqual(bad.claim(), true);
    bad.write = () => { throw new Error('disk gone'); };
    assert.doesNotThrow(() => set[set.length - 1].f());
    bad.release();
    assert.strictEqual(new BattShare({ app: 'p96_x', tmp: dir }).refresh(), false, 'no claim: nothing said');
});

test('only one app asks the car at a time; the next may once it is done, or once its claim is old', () => {
    clean();
    const h = mk('p96_health'), s = mk('p96_standby');
    assert.strictEqual(h.claim(), true, 'no one asking');
    assert.strictEqual(s.busy(), true);
    assert.strictEqual(s.claim(), false, 'Health is asking');
    h.release();
    assert.strictEqual(s.claim(), true, 'Health is done');
    // Standby ended while asking: its claim is old after CLAIM_MS
    clock.t += CLAIM_MS + 1;
    assert.strictEqual(h.claim(), true, 'an old claim counts as gone');
    h.release();
});

/** An app whose claim is written while the other app's claim lands too (both looked before either wrote). */
function racing(app, other) {
    const otherFile = path.join(dir, 'p96-battery-claim-' + other + '.json');
    const f = Object.assign({}, fs, {
        renameSync: (a, b) => { fs.renameSync(a, b); if (/claim/.test(b)) fs.writeFileSync(otherFile, JSON.stringify({ v: 1, t: clock.t, app: other })); },
    });
    return new BattShare({ app: app, tmp: dir, now: () => clock.t, fs: f });
}
test('two claims at the same moment: the one first by name keeps it, the other gives way', () => {
    clean();
    assert.strictEqual(racing('p96_health', 'p96_standby').claim(), true, 'Health keeps it');
    clean();
    const s = racing('p96_standby', 'p96_health');
    assert.strictEqual(s.claim(), false, 'Standby gives way');
    assert(!fs.existsSync(path.join(dir, 'p96-battery-claim-p96_standby.json')), 'its claim taken back');
    // one app's own claim is never another's
    clean();
    const h = mk('p96_health');
    assert.strictEqual(h.claim(), true);
    assert.strictEqual(h.busy(), false);
    h.release();
});

test('odd files count as nothing: another version, a wrong name inside, a time far ahead, broken JSON, other makers', () => {
    clean();
    const s = mk('p96_standby'), w = (n, j) => fs.writeFileSync(path.join(dir, n), typeof j === 'string' ? j : JSON.stringify(j));
    w('p96-battery-p96_a.json', { v: 2, t: clock.t, app: 'p96_a', readings: { volts: 12 } });
    w('p96-battery-p96_b.json', { v: 1, t: clock.t, app: 'p96_x', readings: { volts: 12 } });
    w('p96-battery-p96_c.json', { v: 1, t: clock.t + 60000, app: 'p96_c', readings: { volts: 12 } });
    w('p96-battery-p96_d.json', '{ "v": 1, ');
    w('battery-reader.json', { v: 1, t: clock.t, app: 'x', readings: { volts: 12 } });
    w('p96-battery-P96-E.json', { v: 1, t: clock.t, app: 'P96-E', readings: { volts: 12 } });
    assert.strictEqual(s.take(), null);
});

test('only numbers, nothing and short words are put; an app without an id shares nothing and reads as before', () => {
    clean();
    const h = mk('p96_health');
    h.put({ volts: 12.5, source: 'engine', bad: { a: 1 }, nan: NaN, long: 'x'.repeat(41), none: null });
    assert.deepStrictEqual(h.take().readings, { volts: 12.5, source: 'engine', none: null });
    const anon = new BattShare({ tmp: dir, now: () => clock.t });
    assert.strictEqual(anon.put({ volts: 12 }), false);
    assert.strictEqual(anon.claim(), true, 'reads as before');
});

test('a folder that cannot be read or written: nothing taken, the app reads for itself', () => {
    const b = new BattShare({ app: 'p96_health', tmp: path.join(dir, 'not-there', 'deeper'), now: () => clock.t });
    assert.strictEqual(b.take(), null);
    assert.strictEqual(b.busy(), false);
    assert.strictEqual(b.put({ volts: 12 }), false);
    assert.strictEqual(b.claim(), true);
    b.release();
});

test('files are whole and readable by the other apps', () => {
    clean();
    mk('p96_health').put({ volts: 12.2 });
    const names = fs.readdirSync(dir);
    assert.deepStrictEqual(names, ['p96-battery-p96_health.json'], 'no .tmp left: ' + names);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, names[0])).mode & 0o777, 0o644);
});
