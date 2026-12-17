// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Health's battery reads shared with our other apps (T709, I217): a reading of the last 3 s is taken, the car is asked
// only for what is missing and only when no other app of ours is asking, and what Health read is put for the others.
//   node tests/p96_health_battread.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BattShare, FRESH_MS } = require('../lib/battshare');
const { BattRead } = require('../apps/p96_health/battread');
const CHG = require('../apps/p96_health/charging');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hbr-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* left in the system temp */ } });
const clock = { t: 1.8e12 };
const share = (app) => new BattShare({ app: app, tmp: dir, now: () => clock.t });
const clean = () => fs.readdirSync(dir).forEach((n) => fs.unlinkSync(path.join(dir, n)));
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a reading of another app of the last 3 s is taken, the car is not asked', async () => {
    clean();
    share('p96_standby').put({ volts: 12.55, source: 'sensor' });
    const b = new BattRead({ share: share('p96_health') });
    let asked = 0;
    const r = await b.read(['volts'], async () => { asked++; return { volts: 13 }; });
    assert.strictEqual(asked, 0);
    assert.strictEqual(r.volts, 12.55);
    assert.strictEqual(r.source, 'sensor');
    assert.strictEqual(r.own, false);
    assert.deepStrictEqual(r.shared, ['volts']);
});

test('none fresh: Health asks the car, puts it for the others and lets the claim go', async () => {
    clean();
    share('p96_standby').put({ volts: 12.0 });
    clock.t += FRESH_MS + 1;
    const b = new BattRead({ share: share('p96_health') });
    const r = await b.read(['volts'], async (missing) => { assert.deepStrictEqual(missing, ['volts']); return { volts: 14.1, source: 'engine' }; });
    assert.strictEqual(r.volts, 14.1);
    assert.strictEqual(r.own, true);
    const got = share('p96_standby').take();
    assert.strictEqual(got.app, 'p96_health');
    assert.deepStrictEqual(got.readings, { volts: 14.1, source: 'engine' });
    assert.strictEqual(share('p96_standby').busy(), false, 'claim let go');
});

test('another app is asking: nothing is asked, the values stay missing this round', async () => {
    clean();
    const s = share('p96_standby');
    assert(s.claim());
    const b = new BattRead({ share: share('p96_health') });
    let asked = 0;
    const r = await b.read(['volts'], async () => { asked++; return { volts: 12.2 }; });
    assert.strictEqual(asked, 0);
    assert.strictEqual(r.volts, null);
    assert.strictEqual(r.busy, true);
    assert.strictEqual(b.mayAsk(), false, 'the start dip waits too');
    s.release();
    assert.strictEqual(b.mayAsk(), true);
    b.release();
});

test('only the missing values are asked; a taken value is never put again with a new time', async () => {
    clean();
    share('p96_standby').put({ volts: 12.4, source: 'sensor' });
    const b = new BattRead({ share: share('p96_health') });
    const r = await b.read(['volts', 'ibsCurrent', 'ibsTemp'], async (missing) => {
        assert.deepStrictEqual(missing, ['ibsCurrent', 'ibsTemp']);
        return { ibsCurrent: -3.2, ibsTemp: null };
    });
    assert.strictEqual(r.volts, 12.4);
    assert.strictEqual(r.ibsCurrent, -3.2);
    assert.strictEqual(r.ibsTemp, null);
    const mine = JSON.parse(fs.readFileSync(path.join(dir, 'p96-battery-p96_health.json'), 'utf8'));
    assert.deepStrictEqual(mine.readings, { ibsCurrent: -3.2 }, 'no volts of Standby, no null');
});

test('a read that fails lets the claim go and throws on', async () => {
    clean();
    const b = new BattRead({ share: share('p96_health') });
    await assert.rejects(b.read(['volts'], async () => { throw new Error('link'); }), /link/);
    assert.strictEqual(share('p96_standby').claim(), true, 'free again');
});

test('a share that throws: Health reads for itself as before', async () => {
    const bad = { take() { throw new Error('x'); }, claim() { throw new Error('x'); }, release() { throw new Error('x'); }, put() { throw new Error('x'); } };
    const b = new BattRead({ share: bad });
    const r = await b.read(['volts'], async () => ({ volts: 12.7 }));
    assert.strictEqual(r.volts, 12.7);
    assert.strictEqual(r.own, true);
});

test('the battery sensor\'s values have their own names, never a high voltage battery\'s', () => {
    assert.deepStrictEqual(CHG.BATTERY, { current: 'ibsCurrent', temp: 'ibsTemp' });
    Object.keys(CHG.BATTERY).forEach((k) => assert(CHG.DIDS[k], k));
});

test('main.js asks the 12 V voltage of the car only through the share', () => {
    const src = fs.readFileSync(path.join(__dirname, '../apps/p96_health/main.js'), 'utf8');
    const reads = src.split('\n').filter((l) => /volts\(\)\.read\(/.test(l));
    assert.strictEqual(reads.length, 1, 'one own read: ' + reads.join(' | '));
    assert(/const ownVolts = async/.test(src.split('\n')[src.split('\n').indexOf(reads[0]) - 1]), 'it is ownVolts');
    assert.strictEqual((src.match(/batt\.read\(/g) || []).length, 2, 'the overview and the charging page');
    assert(/batt\.mayAsk\(\)/.test(src) && /batt\.release\(\)/.test(src), 'the start dip claims and lets go');
});

(async () => {
    for (const [name, fn] of tests) { await fn(); console.log('ok   ' + name); }
})().catch((e) => { console.error(e); process.exit(1); });
