// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Settings kept across a reinstall (F205): with no settings.json yet, a settings.restore.json in the data folder or
 * the app folder above it becomes the saved settings once and is renamed settings.restore.used.json; a saved
 * settings.json always wins; a file that is not an object is left out. The class is cut from kit/runtime/mgu.js.
 *
 *   node tests/kit_settings_restore.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('class Settings {');
const to = src.indexOf('\n}\n', from);
assert.ok(from >= 0 && to > from, 'class Settings found in mgu.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-restore-'));
const dir = path.join(root, 'data');
fs.mkdirSync(dir);
const warns = [];
const log = { info() {}, warn(m) { warns.push(m); }, error() {} };
// eslint-disable-next-line no-new-func
const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', src.slice(from, to + 2) + '\nreturn Settings;')(fs, path, dir, log);

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const file = path.join(dir, 'settings.json');
const names = ['settings.json', 'settings-history.json', 'settings.restore.json', 'settings.restore.used.json'];
const clean = () => [dir, root].forEach((d) => names.forEach((n) => { try { fs.unlinkSync(path.join(d, n)); } catch (e) { /* none */ } }));
const schema = [{ key: 'units', default: 'metric' }, { key: 'size', default: 3 }];

test('a restore file in the data folder becomes the settings once', () => {
    clean();
    fs.writeFileSync(path.join(dir, 'settings.restore.json'), JSON.stringify({ size: 7, learned: [4] }));
    const s = new Settings(schema);
    assert.strictEqual(s.get('size'), 7);
    assert.deepStrictEqual(s.get('learned'), [4]);
    assert.ok(fs.existsSync(file), 'settings.json written');
    assert.ok(!fs.existsSync(path.join(dir, 'settings.restore.json')), 'restore file renamed');
    assert.ok(fs.existsSync(path.join(dir, 'settings.restore.used.json')));
});

test('a restore file in the app folder above data is found too', () => {
    clean();
    fs.writeFileSync(path.join(root, 'settings.restore.json'), JSON.stringify({ units: 'imperial' }));
    assert.strictEqual(new Settings(schema).get('units'), 'imperial');
    assert.ok(fs.existsSync(path.join(root, 'settings.restore.used.json')));
});

test('a saved settings.json wins over a restore file', () => {
    clean();
    fs.writeFileSync(file, JSON.stringify({ size: 5 }));
    fs.writeFileSync(path.join(dir, 'settings.restore.json'), JSON.stringify({ size: 9 }));
    assert.strictEqual(new Settings(schema).get('size'), 5);
    assert.ok(fs.existsSync(path.join(dir, 'settings.restore.json')), 'restore file left as it is');
});

test('a reset after a restore is not undone at the next start', () => {
    clean();
    fs.writeFileSync(path.join(dir, 'settings.restore.json'), JSON.stringify({ size: 8 }));
    new Settings(schema).resetDefaults();
    assert.strictEqual(new Settings(schema).get('size'), 3);
});

test('a restore file that is not an object is left out', () => {
    clean();
    warns.length = 0;
    fs.writeFileSync(path.join(dir, 'settings.restore.json'), '[1,2]');
    assert.strictEqual(new Settings(schema).get('size'), 3);
    assert.ok(!fs.existsSync(file), 'no settings.json from it');
    assert.ok(warns.some((w) => /not an object/.test(w)));
});

test('memory only (safe mode) neither reads nor renames a restore file', () => {
    clean();
    fs.writeFileSync(path.join(dir, 'settings.restore.json'), JSON.stringify({ size: 7 }));
    assert.strictEqual(new Settings(schema, { memoryOnly: true }).get('size'), 3);
    assert.ok(fs.existsSync(path.join(dir, 'settings.restore.json')));
});

clean();
try { fs.rmdirSync(dir); fs.rmdirSync(root); } catch (e) { /* left in the temp folder */ }
console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
