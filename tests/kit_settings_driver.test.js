// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Settings per driver (T175): a "perDriver" setting keeps one value per BMW driver profile, a profile that never chose
 * it has the shared value, other settings stay shared; kit/runtime/driver.js switches only after two readings agree,
 * a reading with no profile changes nothing, and it does nothing for an app with no per driver setting.
 *
 *   node tests/kit_settings_driver.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('class Settings {');
const to = src.indexOf('\n}\n', from);
assert.ok(from >= 0 && to > from, 'class Settings found in mgu.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-driver-'));
const log = { info() {}, warn() {}, error() {} };
// eslint-disable-next-line no-new-func
const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', src.slice(from, to + 2) + '\nreturn Settings;')(fs, path, dir, log);
const Driver = require(path.join(__dirname, '..', 'kit', 'runtime', 'driver'));

const SCHEMA = [
    { key: 'hudSize', type: 'choice', default: 'm', perDriver: true, options: [['s', 'S'], ['m', 'M'], ['l', 'L']] },
    { key: 'units', type: 'choice', default: 'metric', options: [['metric', 'Metric'], ['imperial', 'Imperial']] },
];
const file = path.join(dir, 'settings.json');
const clean = () => { [file, path.join(dir, 'settings-history.json')].forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* none */ } }); };

let failed = 0, count = 0;
const test = async (name, fn) => {
    count++;
    try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

(async () => {
    await test('a per driver setting follows the profile; a shared one does not', () => {
        clean();
        const s = new Settings(SCHEMA);
        s.set('hudSize', 'l', 'user');                 // no profile known: the shared value
        const told = [];
        s.onChange((k, v) => told.push(k + '=' + v));
        s.setDriver('A');
        assert.strictEqual(s.get('hudSize'), 'l', 'a profile that never chose it has the shared value');
        s.set('hudSize', 's', 'user');
        s.set('units', 'imperial', 'user');
        s.setDriver('B');
        assert.strictEqual(s.get('hudSize'), 'l');
        assert.strictEqual(s.get('units'), 'imperial', 'shared');
        s.setDriver('A');
        assert.strictEqual(s.get('hudSize'), 's');
        assert.deepStrictEqual(told, ['hudSize=s', 'units=imperial', 'hudSize=l', 'hudSize=s']);
        const back = new Settings(SCHEMA);            // saved: the next start has them too
        assert.strictEqual(back.get('hudSize'), 'l');
        back.setDriver('A');
        assert.strictEqual(back.get('hudSize'), 's');
        assert.strictEqual(back.display('hudSize'), 'S');
    });
    await test('a reset to defaults drops only this driver\'s own choices', () => {
        clean();
        const s = new Settings(SCHEMA);
        s.setDriver('A'); s.set('hudSize', 's', 'user');
        s.setDriver('B'); s.set('hudSize', 'l', 'user');
        s.resetDefaults();
        assert.strictEqual(s.get('hudSize'), 'm');
        s.setDriver('A');
        assert.strictEqual(s.get('hudSize'), 's', 'the other driver keeps theirs');
    });
    await test('refOf: a number, text or struct is a profile; empty, 0, -1 and null are none', () => {
        assert.strictEqual(Driver.refOf(3), '3');
        assert.strictEqual(Driver.refOf(' x '), 'x');
        assert.strictEqual(Driver.refOf({ b: 2, a: 'u' }), 'u|2');
        [null, undefined, '', 0, -1, {}, { a: '' }].forEach((v) => assert.strictEqual(Driver.refOf(v), null, JSON.stringify(v)));
    });
    await test('follow switches after two readings agree, and a reading with no profile changes nothing', async () => {
        clean();
        const s = new Settings(SCHEMA);
        let feed = null, opts = null;
        const signals = { watch: (iface, inst, h, l, o) => { assert.strictEqual(iface, Driver.IFACE); feed = h[Driver.FIELD]; opts = o; return Promise.resolve({}); } };
        await Driver.follow(signals, s, log, { listed: true });
        assert.ok(feed && opts.pollMs === Driver.POLL_MS);
        assert.strictEqual(opts.hiddenPoll, false, 'no re-reads while the app is hidden (T714)');
        feed(7);
        assert.strictEqual(s.driver, null, 'one reading switches nothing');
        feed(7);
        assert.strictEqual(s.driver, '7');
        feed(null); feed(null);
        assert.strictEqual(s.driver, '7', 'no profile: no change');
        feed(8); feed(7); feed(8);
        assert.strictEqual(s.driver, '7', 'readings that do not agree: no change');
        feed(8);
        assert.strictEqual(s.driver, '8');
    });
    await test('follow keeps its re-reads while hidden only when asked (opts.hiddenPoll true)', async () => {
        let opts = null;
        const signals = { watch: (iface, inst, h, l, o) => { opts = o; return Promise.resolve({}); } };
        await Driver.follow(signals, new Settings(SCHEMA), log, { listed: true, hiddenPoll: true });
        assert.strictEqual(opts.hiddenPoll, true);
    });
    await test('follow does nothing with no per driver setting or the interface not in the app', async () => {
        let asked = 0;
        const signals = { watch: () => { asked++; return Promise.resolve({}); } };
        assert.strictEqual(Driver.follow(signals, new Settings([SCHEMA[1]]), log, { listed: true }), null);
        assert.strictEqual(Driver.follow(signals, new Settings(SCHEMA), log, { listed: false }), null);
        await tick(5);
        assert.strictEqual(asked, 0);
    });
    clean();
    try { fs.rmdirSync(dir); } catch (e) { /* left in the temp folder */ }
    console.log(count + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
