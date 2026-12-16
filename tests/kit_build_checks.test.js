// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Three checks of kit/tools/build.py:
 *   - a package that unpacks, with the spare the unit adds, to its maxDiskUsage or past it is not built (F206: the unit
 *     refuses its install); one not over twice its package gets the warning (the unit refuses its update)
 *   - a _methods or _broadcasts written as one text instead of a list stops the build (F206: the unit drops the whole
 *     interface with no word)
 *   - a package keeps only locales/garage of the kit's catalogs (F298): the runtime reads locale.json and the garage
 *     catalogs, nothing else
 *   - app.json "internet" goes into package.json as mguInternet
 * Needs python3:
 *
 *   node tests/kit_build_checks.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip kit_build_checks.test.js: no python'); process.exit(0); }

function py(lines, arg) {
    const code = ['import json, sys', "sys.path.insert(0, 'kit/tools')", 'import build'].concat(lines).join('\n');
    const r = cp.spawnSync(PY, ['-c', code, JSON.stringify(arg || null)], { cwd: ROOT, encoding: 'utf8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const MiB = 1048576;

// the disk check
const disk = py([
    'out = []',
    'for unpacked, limit in json.loads(sys.argv[1]):',
    '    try:',
    '        out.append(build.check_disk(unpacked, limit) or "ok")',
    '    except SystemExit as e:',
    '        out.append("refused: " + str(e))',
    'print(json.dumps(out))',
], [[3 * MiB, 20 * MiB], [10.5 * MiB, 20 * MiB], [19.5 * MiB, 20 * MiB], [25 * MiB, 20 * MiB]]);
assert.strictEqual(disk.status, 0, disk.err);
const d = JSON.parse(disk.out);
assert.strictEqual(d[0], 'ok', 'well inside its limit');
assert.ok(/WARNING: maxDiskUsage .* not over twice/.test(d[1]), 'over half the limit: the update warning, still built: ' + d[1]);
assert.ok(/^refused: .*E_APP_MANAGER_MAX_DISK_USAGE_EXCEEDED/.test(d[2]), 'within the spare of the limit: not built: ' + d[2]);
assert.ok(/^refused: /.test(d[3]), 'past the limit: not built');

// _methods and _broadcasts must be lists
const sig = (fields) => py([
    'spec = {"signals": {"x.Car": json.loads(sys.argv[1])}}',
    'try:',
    '    m = build.manifest_for(spec)',
    '    print(json.dumps(m["proxies"]["x.Car"]))',
    'except SystemExit as e:',
    '    print("refused: " + str(e))',
], fields);
const list = sig({ speed: 'r', _methods: ['reset'], _broadcasts: ['tick'] });
assert.strictEqual(list.status, 0, list.err);
assert.deepStrictEqual(JSON.parse(list.out).methods, ['reset']);
assert.deepStrictEqual(JSON.parse(list.out).broadcasts, ['tick']);
assert.ok(/^refused: _methods of x\.Car must be a list/.test(sig({ _methods: 'reset' }).out), 'a method as one text');
assert.ok(/^refused: _broadcasts of x\.Car must be a list/.test(sig({ _broadcasts: 'tick' }).out), 'a broadcast as one text');
assert.ok(/^refused: _methods/.test(sig({ _methods: ['reset', 3] }).out), 'a method that is not a name');

// only locales/garage stays in a package
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garage-locales-'));
try {
    const put = (p) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), '{}'); };
    ['ko.json', 'ko.tsv', 'zh-CN.json', 'ru.json', 'es.tsv', 'zh-TW.json', 'apps/p96_hud/zh-CN.json', 'garage/ru.json'].forEach(put);
    const r = py(['build.drop_unread_locales(json.loads(sys.argv[1]))'], dir);
    assert.strictEqual(r.status, 0, r.err);
    assert.deepStrictEqual(fs.readdirSync(dir), ['garage']);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'garage')), ['ru.json']);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

// the runtime reads no catalog but locale.json and locales/garage (what the build may drop rests on this)
const i18n = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'i18n.js'), 'utf8');
const reads = i18n.match(/'locales'(, '[^']+')?/g) || [];
assert.ok(reads.length > 0 && reads.every((s) => s === "'locales', 'garage'"), 'i18n.js reads ' + reads.join(' '));
// app.json "internet": true reaches the package: the Store's uplink reads mguInternet (Video played nothing without it)
const bsrc = fs.readFileSync(path.join(ROOT, 'kit', 'tools', 'build.py'), 'utf8');
assert.ok(/if spec\.get\('internet'\) is True:\s+pkg\['mguInternet'\] = True/.test(bsrc));
console.log('ok - kit_build_checks');
