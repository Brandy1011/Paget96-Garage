// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/tools/build.py stamp_font_keys (T422): every glyph atlas a package carries gets a cacheKey made from its bytes
 * when it has none, so two apps built from different atlas files of one name never share one renderer atlas id. The
 * same file gives the same key, a changed file another; a file with its own key and a file that is not an atlas stay
 * as they are; the stamped file still reads and keeps its glyphs. Needs python3:
 *
 *   node tests/font_cache_key.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip font_cache_key.test.js: no python'); process.exit(0); }

function stamp(dir) {
    const code = ['import sys', "sys.path.insert(0, 'kit/tools')", 'import build', 'build.stamp_font_keys(sys.argv[1])'].join('\n');
    const r = cp.spawnSync(PY, ['-c', code, dir], { cwd: ROOT, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'font-key-'));
try {
    const a = path.join(tmp, 'a'), b = path.join(tmp, 'b');
    fs.mkdirSync(a); fs.mkdirSync(b);
    const num = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'fonts', 'num.json'), 'utf8');
    assert.ok(!('cacheKey' in JSON.parse(num)), 'the kit num atlas has no key of its own');
    fs.writeFileSync(path.join(a, 'num.json'), num);
    fs.writeFileSync(path.join(b, 'num.json'), num.replace('"family":"num"', '"family":"num" '));
    fs.writeFileSync(path.join(a, 'own.json'), '{"cacheKey":"x1","sizes":[]}');
    fs.writeFileSync(path.join(a, 'empty.json'), '{"sizes":[]}');
    fs.writeFileSync(path.join(a, 'other.json'), '{"a":1}');
    fs.writeFileSync(path.join(a, 'OFL.txt'), 'licence');
    stamp(a); stamp(b);

    const ja = JSON.parse(fs.readFileSync(path.join(a, 'num.json'), 'utf8'));
    const jb = JSON.parse(fs.readFileSync(path.join(b, 'num.json'), 'utf8'));
    assert.ok(/^[0-9a-f]{16}$/.test(ja.cacheKey), 'a key of 16 hex digits: ' + ja.cacheKey);
    assert.notStrictEqual(ja.cacheKey, jb.cacheKey, 'a changed file gets another key');
    assert.deepStrictEqual(ja.sizes, JSON.parse(num).sizes, 'the glyphs stay as they were');
    assert.strictEqual(fs.readFileSync(path.join(a, 'num.json'), 'utf8').replace(/"cacheKey":"[0-9a-f]{16}",/, ''), num,
        'only the key is added');

    const again = path.join(tmp, 'again');
    fs.mkdirSync(again);
    fs.writeFileSync(path.join(again, 'num.json'), num);
    stamp(again);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(again, 'num.json'), 'utf8')).cacheKey, ja.cacheKey,
        'the same file gives the same key in every app');
    stamp(again);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(again, 'num.json'), 'utf8')).cacheKey, ja.cacheKey,
        'a second stamp changes nothing');

    assert.strictEqual(fs.readFileSync(path.join(a, 'own.json'), 'utf8'), '{"cacheKey":"x1","sizes":[]}');
    assert.ok(/^\{"cacheKey":"[0-9a-f]{16}","sizes":\[\]\}$/.test(fs.readFileSync(path.join(a, 'empty.json'), 'utf8')));
    assert.strictEqual(fs.readFileSync(path.join(a, 'other.json'), 'utf8'), '{"a":1}');
    assert.strictEqual(fs.readFileSync(path.join(a, 'OFL.txt'), 'utf8'), 'licence');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('font_cache_key.test.js: ok');
