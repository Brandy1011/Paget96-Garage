// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Settings save only what is not at its default (T623): a later change of a default in app.json reaches a car that
 * never chose that setting; a file saved whole before sheds its default keys at the next save; the kit's marks and
 * keys the schema does not name stay. The class is cut from kit/runtime/mgu.js (that file needs the head unit's SDK).
 *
 *   node tests/kit_settings_save.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('class Settings {');
const to = src.indexOf('\n}\n', from);
assert.ok(from >= 0 && to > from, 'class Settings found in mgu.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-settings-'));
const log = { info() {}, warn() {}, error() {} };
// eslint-disable-next-line no-new-func
const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', src.slice(from, to + 2) + '\nreturn Settings;')(fs, path, dir, log);

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const file = path.join(dir, 'settings.json');
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const clean = () => { [file, path.join(dir, 'settings-history.json')].forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* none */ } }); };

test('only a setting off its default is written', () => {
    clean();
    const s = new Settings([{ key: 'units', default: 'metric' }, { key: 'size', default: 3 }]);
    s.set('size', 5, 'user');
    assert.deepStrictEqual(saved(), { size: 5 });
    s.set('size', 3, 'user');
    assert.deepStrictEqual(saved(), {});
});

test('a new default reaches a car that never chose the setting', () => {
    clean();
    new Settings([{ key: 'units', default: 'metric' }, { key: 'size', default: 3 }]).set('units', 'imperial', 'user');
    const s = new Settings([{ key: 'units', default: 'metric' }, { key: 'size', default: 4 }]);
    assert.strictEqual(s.get('size'), 4);
    assert.strictEqual(s.get('units'), 'imperial', 'the user choice stays');
});

test('a file saved whole before sheds its default keys at the next save; marks and own keys stay', () => {
    clean();
    fs.writeFileSync(file, JSON.stringify({ units: 'metric', size: 3, _themeV: 2, learned: [1, 2] }));
    const s = new Settings([{ key: 'units', default: 'metric' }, { key: 'size', default: 3 }, { key: 'list', default: [1] }]);
    s.set('size', 6, 'user');
    assert.deepStrictEqual(saved(), { size: 6, _themeV: 2, learned: [1, 2] });
    s.set('list', [1], 'user');
    assert.ok(!('list' in saved()), 'an equal array is a default too');
});

test('a reset to defaults leaves only the marks', () => {
    clean();
    const s = new Settings([{ key: 'size', default: 3, reset: 2 }]);
    s.set('size', 9, 'user');
    assert.deepStrictEqual(saved(), { size: 9, _reset_size: 2 });
    s.resetDefaults();
    assert.deepStrictEqual(saved(), { _reset_size: 2 });
    assert.strictEqual(s.get('size'), 3);
});

clean();
try { fs.rmdirSync(dir); } catch (e) { /* left in the temp folder */ }
console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
