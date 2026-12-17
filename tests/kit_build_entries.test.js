// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/tools/build.py "entries" (T219, I159): an app's tiles past its main one. Each is an entry point of its own in the
 * package (its own name, uuid, text and icon, in order under the app's tile), its text beside the title, its map flag
 * in app-spec.json for the kit; an app without entries keeps the one tile as before; a wrong entry stops the build.
 * Needs python3:
 *
 *   node tests/kit_build_entries.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip kit_build_entries.test.js: no python'); process.exit(0); }

function py(lines, arg) {
    const code = ['import json, sys', "sys.path.insert(0, 'kit/tools')", 'import build', 'spec = json.loads(sys.argv[1])'].concat(lines).join('\n');
    const r = cp.spawnSync(PY, ['-c', code, JSON.stringify(arg)], { cwd: ROOT, encoding: 'utf8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const parts = (spec) => {
    const r = py(['eps = build.entry_points(spec, spec["id"], spec["id"] + "_icon.png")',
        'xml, ui, strings, ids = build.build_ui(spec)',
        'print(json.dumps({"eps": eps, "rt": build.entry_spec(spec), "strings": strings}))'], spec);
    assert.strictEqual(r.status, 0, r.err);
    return JSON.parse(r.out);
};
const app = { id: 'p96_x', title: 'X app', version: '1.0.0', screens: [{ name: 'MAIN', kind: 'canvas' }] };

let n = 0;
const ok = (name) => { n++; console.log('ok   ' + name); };

// no entries: the one tile, as it was
const one = parts(app);
assert.strictEqual(one.eps.length, 1);
assert.strictEqual(one.eps[0].name, 'P96_X_ENTRY');
assert.strictEqual(one.eps[0].textId, 'SID_P96_X_TITLE');
assert.strictEqual(one.eps[0].icon, 'p96_x_icon.png');
assert.strictEqual(one.eps[0].insertionOrder, 0);
assert.strictEqual(one.eps[0].insertionStateId, 20974);
assert.deepStrictEqual(one.rt, []);
ok('an app without entries keeps its one tile');

// two entries: each its own tile under the app's
const two = parts(Object.assign({}, app, { entries: [{ name: 'SAVE', title: 'Save the log', iconGlyph: 'SL', map: false }, { name: 'STATUS', title: 'X status' }] }));
assert.deepStrictEqual(two.eps.map((e) => e.name), ['P96_X_ENTRY', 'P96_X_SAVE', 'P96_X_STATUS']);
assert.deepStrictEqual(two.eps.map((e) => e.insertionOrder), [0, 1, 2]);
assert.deepStrictEqual(two.eps.map((e) => e.icon), ['p96_x_icon.png', 'p96_x_save_icon.png', 'p96_x_status_icon.png']);
assert.strictEqual(new Set(two.eps.map((e) => e.uuid)).size, 3, 'a uuid each');
assert.strictEqual(two.eps[0].uuid, one.eps[0].uuid, 'the app\'s own tile keeps its uuid');
assert.strictEqual(two.strings[two.eps[1].textId], 'Save the log');
assert.strictEqual(two.strings[two.eps[2].textId], 'X status');
two.eps.slice(1).forEach((e) => ['insertionStateId', 'insertionMode', 'bookmarkable', 'private', 'appearance'].forEach((k) => assert.strictEqual(e[k], two.eps[0][k], k)));
assert.deepStrictEqual(two.rt, [{ name: 'SAVE', uuid: two.eps[1].uuid, map: false }, { name: 'STATUS', uuid: two.eps[2].uuid, map: true }]);
ok('two entries: a tile each under the app\'s, own uuid, text and icon; map for the kit in app-spec.json');

// wrong ones stop the build
[[{ title: 'no name' }], [{ name: 'save', title: 'lower case' }], [{ name: 'ENTRY', title: 'the main one' }],
    [{ name: 'A', title: 'a' }, { name: 'A', title: 'twice' }], [{ name: 'A' }], [{ name: 'A', title: 'a', map: 'no' }],
    [{ name: 'A', title: 'a' }, { name: 'B', title: 'b' }, { name: 'C', title: 'c' }, { name: 'D', title: 'd' }], 'A'].forEach((entries) => {
    const r = py(['try:', '    build.entries_of(spec)', '    print("built")', 'except SystemExit as e:', '    print("refused: " + str(e))'], Object.assign({}, app, { entries }));
    assert.strictEqual(r.status, 0, r.err);
    assert.ok(/^refused: /.test(r.out), JSON.stringify(entries) + ': ' + r.out);
});
ok('a wrong entry stops the build (no name, lower case, ENTRY, twice, no title, map not true or false, more than 3, not a list)');
console.log(n + ' passed');
