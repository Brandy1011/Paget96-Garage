// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * tools/build_check.py (I283, T358): two packages that differ only in their files' times are the same; a changed
 * byte, a changed mode, a file only in one are each said, with the exit code. Needs python3:
 *
 *   node tests/build_check.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip build_check.test.js: no python'); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildcheck-'));
// four packages written by python's tarfile, as kit/tools/build.py writes them
const make = [
    'import gzip, io, sys, tarfile',
    'def pkg(path, files, mtime):',
    '    with gzip.GzipFile(path, "wb", mtime=0) as gz, tarfile.open(fileobj=gz, mode="w") as tf:',
    '        for name, data, mode in files:',
    '            ti = tarfile.TarInfo(name); ti.size = len(data); ti.mtime = mtime; ti.mode = mode',
    '            tf.addfile(ti, io.BytesIO(data))',
    'd = sys.argv[1]',
    'base = [("meta.json", b"{\\"id\\": 1}", 0o644), ("source/main.js", b"x = 1", 0o644)]',
    'pkg(d + "/a.mgu", base, 1000)',
    'pkg(d + "/b.mgu", base, 2000000)',
    'pkg(d + "/c.mgu", [("meta.json", b"{\\"id\\": 2}", 0o644), ("source/main.js", b"x = 1", 0o755), ("source/new.js", b"", 0o644)], 1000)',
].join('\n');
cp.execFileSync(PY, ['-c', make, dir]);
const run = (a, b) => cp.spawnSync(PY, [path.join(ROOT, 'tools', 'build_check.py'), path.join(dir, a), path.join(dir, b)], { encoding: 'utf8' });
try {
    const bytesA = fs.readFileSync(path.join(dir, 'a.mgu')), bytesB = fs.readFileSync(path.join(dir, 'b.mgu'));
    assert.ok(!bytesA.equals(bytesB), 'the packages themselves differ (the times)');
    const same = run('a.mgu', 'b.mgu');
    assert.strictEqual(same.status, 0, same.stdout + same.stderr);
    assert.ok(/the same, byte for byte, all 2 files/.test(same.stdout));
    console.log('ok   two packages that differ only in their times are the same');

    const diff = run('a.mgu', 'c.mgu');
    assert.strictEqual(diff.status, 1);
    assert.ok(/not the same \(content\): meta\.json/.test(diff.stdout), diff.stdout);
    assert.ok(/not the same \(mode 644 and 755\): source\/main\.js/.test(diff.stdout), diff.stdout);
    assert.ok(/only in the second: source\/new\.js/.test(diff.stdout), diff.stdout);
    console.log('ok   a changed byte, a changed mode and a new file are each said');

    const bad = run('a.mgu', 'nothing.mgu');
    assert.strictEqual(bad.status, 2);
    console.log('ok   a package that is not there: exit 2');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
