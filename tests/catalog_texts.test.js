// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Store catalog's `texts` (T181, I122, mgu-store #163, #166; tools/publish_catalog.py catalog_texts()): an app's
 * title and description per language from tools/catalog_texts/<language>.json. The updater refuses a blank, untrimmed or
 * too long value, so the build refuses them first, and an id no app has. --if-changed sees new texts. Needs python3.
 *   node tests/catalog_texts.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip catalog_texts.test.js: no python'); process.exit(0); }

function run(files, ids) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garage-texts-'));
    try {
        Object.keys(files).forEach((f) => fs.writeFileSync(path.join(dir, f), typeof files[f] === 'string' ? files[f] : JSON.stringify(files[f])));
        const py = 'import json, sys; sys.path.insert(0, "tools"); import publish_catalog as P\n' +
            'a = json.loads(sys.argv[1])\n' +
            'try:\n    print(json.dumps(P.catalog_texts(set(a["ids"]), a["dir"])))\n' +
            'except SystemExit as e:\n    print("refused: " + str(e))';
        const out = cp.execFileSync(PY, ['-c', py, JSON.stringify({ ids: ids || ['p96_a', 'p96_b'], dir: dir })], { cwd: ROOT }).toString().trim().split('\n');
        const last = out[out.length - 1];
        return /^refused: /.test(last) ? last : JSON.parse(last);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const T = (title, description) => ({ title: title, description: description });

assert.deepStrictEqual(run({}), {}, 'no files: no texts');
assert.deepStrictEqual(run({ 'ru.json': { p96_a: T('А', 'Описание') }, 'de.json': { p96_a: T('A', 'Beschreibung'), p96_b: T('B', 'Text') }, 'notes.txt': 'x' }),
    { p96_a: { de: T('A', 'Beschreibung'), ru: T('А', 'Описание') }, p96_b: { de: T('B', 'Text') } }, 'each app its languages');
assert.ok(/no app p96_gone/.test(run({ 'ru.json': { p96_gone: T('A', 'B') } })), 'an id no app has');
assert.ok(/needs a title and a description/.test(run({ 'ru.json': { p96_a: { title: 'A' } } })), 'no description');
assert.ok(/needs a title and a description/.test(run({ 'ru.json': { p96_a: Object.assign(T('A', 'B'), { icon: 'x' }) } })), 'a field the Store does not know');
assert.ok(/title must be a trimmed text of 1 to 80/.test(run({ 'ru.json': { p96_a: T(' A', 'B') } })), 'untrimmed');
assert.ok(/title must be/.test(run({ 'ru.json': { p96_a: T('   ', 'B') } })), 'blank');
assert.ok(/title must be/.test(run({ 'ru.json': { p96_a: T('A'.repeat(81), 'B') } })), 'a title over 80');
assert.ok(/description must be a trimmed text of 1 to 1000/.test(run({ 'ru.json': { p96_a: T('A', 'B'.repeat(1001)) } })), 'a description over 1000');
assert.ok(/not a language code/.test(run({ 'r u.json': { p96_a: T('A', 'B') } })), 'a file name that is no language');
assert.ok(!/refused/.test(JSON.stringify(run({ 'zh-TW.json': { p96_a: T('A', 'B'.repeat(1000)) } }))), 'a region code and exactly 1000');
console.log('ok   texts: per app and language, the updater\'s rules refused at build');

// the files in the repo pass, with every app they name
const ids = fs.readdirSync(path.join(ROOT, 'apps')).filter((a) => fs.existsSync(path.join(ROOT, 'apps', a, 'app.json')));
const real = (() => {
    const py = 'import json, sys; sys.path.insert(0, "tools"); import publish_catalog as P\n' +
        'print(json.dumps(P.catalog_texts(set(json.loads(sys.argv[1])))))';
    const out = cp.execFileSync(PY, ['-c', py, JSON.stringify(ids)], { cwd: ROOT }).toString().trim().split('\n');
    return JSON.parse(out[out.length - 1]);
})();
assert.ok(real.p96_health && real.p96_health.ru, 'Health has its Russian texts');
console.log('ok   tools/catalog_texts: ' + Object.keys(real).length + ' apps with texts');

const py2 = 'import sys; sys.path.insert(0, "tools"); import publish_catalog as P\n' +
    'a = {"components": [{"id": "p96_a", "kind": "app", "version": "1.0.0"}]}\n' +
    'b = {"components": [{"id": "p96_a", "kind": "app", "version": "1.0.0", "texts": {"ru": {"title": "A", "description": "B"}}}]}\n' +
    'print(P.summary(a) == P.summary(b))';
assert.strictEqual(cp.execFileSync(PY, ['-c', py2], { cwd: ROOT }).toString().trim(), 'False', 'a catalog that gains texts is published once more');
console.log('ok   --if-changed publishes a catalog that gains texts');
