// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Standby's 12 V read shares the battery with our other apps (T710, I217, lib/battshare.js): a reading one of them put
 * in the last 3 s is taken instead of asking the car, the car is asked only while no other app of ours asks it, what
 * Standby read is put for the others, and its claim is let go after each read. The read is Standby's own readVolts(),
 * taken from main.js, around a pretend engine unit. Plain node, Node 8 compatible:
 *
 *   node tests/p96_standby_battshare.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'apps', 'p96_standby', 'main.js'), 'utf8');
const BS = require(path.join(ROOT, 'lib', 'battshare'));
const M = require(path.join(ROOT, 'apps', 'p96_standby', 'model'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// Standby's read, from its own source, with a pretend car: { read, asked, put, voltAt(), tmp }
function standby(volts) {
    const m = /(const share = new BS\.BattShare[\s\S]*?\r?\n {8}async function readVolts\(\) \{[\s\S]*?\r?\n {8}\})\r?\n/.exec(SRC);
    assert.ok(m, 'readVolts() with the shared reader not found');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p96sb-share-'));
    process.env.P96_TMP = tmp;
    const o = { asked: 0, put: [], clock: 100000, tmp: tmp };
    const env = {
        BS, M, VOLT_MS: 10000, log: { warn() {}, info() {} }, ctx: { signals: {} },
        mono: () => o.clock, wantVolts: () => true, put: (k, v) => o.put.push([k, v]),
        ReadOnlyDiag: function () { this.init = () => Promise.resolve(); this.read = () => Promise.resolve('62 ..'); },
        source: { read: () => { o.asked++; return Promise.resolve(volts); }, source: { id: 'dme' } },
    };
    const names = Object.keys(env);
    // eslint-disable-next-line no-new-func
    const f = new Function(names.join(','), 'let link = null, linkFailed = false, voltAt = 0, reading = false;\n' + m[1] +
        '\nreturn { read: readVolts, voltAt: () => voltAt, share: share };');
    Object.assign(o, f.apply(null, names.map((k) => env[k])));
    return o;
}
const other = (app) => new BS.BattShare({ app: app });

test('a fresh reading of another of our apps is taken, the car is not asked', () => {
    const s = standby(12.4);
    assert.ok(other('p96_electric').put({ volts: 12.7, source: 'sme' }));
    return s.read().then(() => {
        assert.strictEqual(s.asked, 0);
        assert.deepStrictEqual(s.put, [['volts', 12.7]]);
    });
});

test('no reading and nobody asking: Standby asks the car, puts it for the others and lets its claim go', () => {
    const s = standby(12.4);
    return s.read().then(() => {
        assert.strictEqual(s.asked, 1);
        assert.deepStrictEqual(s.put, [['volts', 12.4]]);
        const got = other('p96_health').take();
        assert.strictEqual(got.app, 'p96_standby');
        assert.deepStrictEqual(got.readings, { volts: 12.4, source: 'dme' });
        assert.ok(!fs.readdirSync(s.tmp).some((n) => /claim/.test(n)), 'the claim was kept');
        assert.ok(other('p96_health').claim(), 'another app may not ask after Standby');
    });
});

test('another app is asking: the car is not asked, Standby tries again in a second', () => {
    const s = standby(12.4);
    const o = other('p96_electric');
    assert.ok(o.claim());
    return s.read().then(() => {
        assert.strictEqual(s.asked, 0);
        assert.deepStrictEqual(s.put, []);
        // the next try is due 1 s later, not after the whole 10 s
        assert.strictEqual(s.voltAt(), 100000 - 10000 + 1000);
        o.put({ volts: 12.6 }); o.release();
        s.clock += 1000;
        return s.read();
    }).then(() => {
        assert.strictEqual(s.asked, 0);
        assert.deepStrictEqual(s.put, [['volts', 12.6]]);
    });
});

test('no answer from the car: nothing is put, the claim is let go', () => {
    const s = standby(null);
    return s.read().then(() => {
        assert.strictEqual(s.asked, 1);
        assert.deepStrictEqual(s.put, []);
        assert.strictEqual(other('p96_health').take(), null);
        assert.ok(!fs.readdirSync(s.tmp).some((n) => /claim/.test(n)), 'the claim was kept');
    });
});

test('the built app ships the shared reader', () => {
    assert.ok(/require\('\.\/garage_battshare'\)/.test(SRC));
    const build = fs.readFileSync(path.join(ROOT, 'tools', 'build.py'), 'utf8');
    assert.ok(/'battshare\.js': 'garage_battshare\.js'/.test(build), 'build.py does not ship battshare.js');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
