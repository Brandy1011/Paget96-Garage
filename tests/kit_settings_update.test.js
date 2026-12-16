// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * An update keeps settings and learned values (F205, T168): the next version of an app comes with another settings
 * list in app.json (a default changed, a setting added, one taken out, a value renamed). What the driver chose and
 * what the app learned stay; a setting never chosen follows the new default; a value saved under a setting the new
 * version no longer has stays in the file, so going back a version finds it; "reset" changes a default once only.
 * The class is cut from kit/runtime/mgu.js.
 *
 *   node tests/kit_settings_update.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('class Settings {');
const to = src.indexOf('\n}\n', from);
assert.ok(from >= 0 && to > from, 'class Settings found in mgu.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-update-'));
const log = { info() {}, warn() {}, error() {} };
// eslint-disable-next-line no-new-func
const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', src.slice(from, to + 2) + '\nreturn Settings;')(fs, path, dir, log);

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const file = path.join(dir, 'settings.json');
const clean = () => ['settings.json', 'settings-history.json'].forEach((n) => { try { fs.unlinkSync(path.join(dir, n)); } catch (e) { /* none */ } });
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));

const v1 = [
    { key: 'units', default: 'metric' },
    { key: 'size', default: 3 },
    { key: 'style', default: 'round' },
    { key: 'old', default: false },
];
const v2 = [
    { key: 'units', default: 'metric' },
    { key: 'size', default: 4 },                                   // new default
    { key: 'style', default: 'circle', aliases: { round: 'circle', bars: 'columns' } },  // values renamed
    { key: 'page', default: 'main' },                              // new setting; 'old' taken out
];

test('a chosen value and a learned value stay through an update', () => {
    clean();
    const s = new Settings(v1);
    s.set('units', 'imperial');
    s.set('learnedShift', { gear2: 6100 });                        // learned by the app, not in the list
    const u = new Settings(v2);
    assert.strictEqual(u.get('units'), 'imperial');
    assert.deepStrictEqual(u.get('learnedShift'), { gear2: 6100 });
});

test('a setting never chosen follows the new default, a chosen one keeps its value', () => {
    clean();
    new Settings(v1);
    assert.strictEqual(new Settings(v2).get('size'), 4);
    clean();
    new Settings(v1).set('size', 7);
    assert.strictEqual(new Settings(v2).get('size'), 7);
});

test('a value saved before the values were renamed reads as its new name', () => {
    clean();
    new Settings(v1).set('style', 'bars');
    assert.strictEqual(new Settings(v2).get('style'), 'columns');
});

test('a new setting starts at its default', () => {
    clean();
    new Settings(v1).set('size', 5);
    assert.strictEqual(new Settings(v2).get('page'), 'main');
});

test('a setting the update took out stays in the file through a save, so going back finds it', () => {
    clean();
    new Settings(v1).set('old', true);
    new Settings(v2).set('units', 'imperial');                     // a save by the new version
    assert.strictEqual(saved().old, true);
    assert.strictEqual(new Settings(v1).get('old'), true);
});

test('"reset" brings a new default once, a later choice stays', () => {
    clean();
    new Settings(v1).set('size', 7);
    const v3 = v2.map((s) => (s.key === 'size' ? Object.assign({}, s, { reset: 1 }) : s));
    const a = new Settings(v3);
    assert.strictEqual(a.get('size'), 4);
    a.set('size', 9);
    assert.strictEqual(new Settings(v3).get('size'), 9);
});

clean();
try { fs.rmdirSync(dir); } catch (e) { /* left in the temp folder */ }
console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
