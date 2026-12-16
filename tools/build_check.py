# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
"""Is our Store build the same every time? A byte for byte check, file by file (I283, T358).

    python tools/build_check.py --twice <app> [--preview-only]   build the app twice, compare every file
    python tools/build_check.py <a.mgu or .tgz> <b.mgu or .tgz>   compare two packages, member by member

A package's own bytes differ between two builds only by the time each file was written (a tar entry keeps it); the
gzip header has none (kit/tools/build.py gz_header_free). So the check compares what the head unit gets: every file's
name, kind, mode, size and sha256, and says each difference. Exit 0 when all match, 1 when not, 2 when it could not
run. --twice without the BMW oap-sdk on this computer compares the staged source of two previews (no package).
"""
import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def tree(folder):
    """{relative path: (kind, size, sha256)} of every file and folder under folder ('/' separators)."""
    out = {}
    for base, dirs, files in os.walk(folder):
        dirs.sort()
        for d in dirs:
            out[os.path.relpath(os.path.join(base, d), folder).replace(os.sep, '/')] = ('dir', 0, '')
        for f in sorted(files):
            p = os.path.join(base, f)
            with open(p, 'rb') as fh:
                data = fh.read()
            out[os.path.relpath(p, folder).replace(os.sep, '/')] = ('file', len(data), sha(data))
    return out


def package(path):
    """{member name: (kind, size, sha256, mode)} of a .mgu or .tgz; the times, owners and order are left out."""
    out = {}
    with tarfile.open(path, 'r:*') as tf:
        for m in tf.getmembers():
            name = m.name.rstrip('/')
            if m.isfile():
                data = tf.extractfile(m).read()
                out[name] = ('file', len(data), sha(data), m.mode & 0o777)
            elif m.isdir():
                out[name] = ('dir', 0, '', m.mode & 0o777)
            else:
                out[name] = ('link' if m.issym() or m.islnk() else 'other', 0, m.linkname, m.mode & 0o777)
    return out


def compare(a, b):
    """The differences between two listings, one line each, sorted: only in one, or not the same."""
    lines = []
    for n in sorted(set(a) | set(b)):
        if n not in b:
            lines.append('only in the first:  ' + n)
        elif n not in a:
            lines.append('only in the second: ' + n)
        elif a[n] != b[n]:
            x, y = a[n], b[n]
            what = 'kind' if x[0] != y[0] else 'size %d and %d' % (x[1], y[1]) if x[1] != y[1] else \
                'content' if x[2] != y[2] else 'mode %o and %o' % (x[3], y[3])
            lines.append('not the same (%s): %s' % (what, n))
    return lines


def build_once(app, preview, keep):
    """Builds app with tools/build.py and copies what it made to keep: the package's members, or the staged source."""
    args = [sys.executable, os.path.join(ROOT, 'tools', 'build.py'), app] + (['--preview-only'] if preview else [])
    r = subprocess.run(args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=600)
    text = r.stdout.decode('utf-8', 'replace')
    if r.returncode != 0:
        raise SystemExit('the build of %s failed:\n%s' % (app, text[-2000:]))
    if preview:
        stage = os.path.join(ROOT, '.stage', 'dist', app)
        if not os.path.isdir(stage):
            raise SystemExit('no preview at %s' % stage)
        shutil.copytree(stage, keep)
        return tree(keep)
    made = sorted((f for f in os.listdir(os.path.join(ROOT, 'dist')) if f.startswith(app + '@') and f.endswith('.mgu')),
                  key=lambda f: os.path.getmtime(os.path.join(ROOT, 'dist', f)))
    if not made:
        raise SystemExit('the build of %s made no package in dist/' % app)
    shutil.copy(os.path.join(ROOT, 'dist', made[-1]), keep + '.mgu')
    return package(keep + '.mgu')


def sdk_here():
    return all(os.path.isfile(os.path.join(ROOT, 'oap-sdk', n)) for n in ('index.js', 'package.json'))


def main(argv=None):
    ap = argparse.ArgumentParser(description='Byte for byte check of our Store build, file by file.')
    ap.add_argument('files', nargs='*', help='two packages (.mgu or .tgz) to compare')
    ap.add_argument('--twice', metavar='APP', help='build this app twice and compare')
    ap.add_argument('--preview-only', action='store_true', help='with --twice: compare two previews (no SDK needed)')
    a = ap.parse_args(argv)
    if a.twice:
        preview = a.preview_only or not sdk_here()
        if preview and not a.preview_only:
            print('no BMW oap-sdk here: comparing two previews (the staged source), not two packages')
        tmp = tempfile.mkdtemp(prefix='build-check-')
        try:
            first = build_once(a.twice, preview, os.path.join(tmp, 'a'))
            second = build_once(a.twice, preview, os.path.join(tmp, 'b'))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        what = '%s, two %s' % (a.twice, 'previews' if preview else 'packages')
    elif len(a.files) == 2:
        try:
            first, second = package(a.files[0]), package(a.files[1])
        except (OSError, tarfile.TarError) as e:
            print('could not read the packages: %s' % e)
            return 2
        what = '%s and %s' % tuple(os.path.basename(f) for f in a.files)
    else:
        ap.print_usage()
        return 2
    diff = compare(first, second)
    files = sum(1 for v in first.values() if v[0] == 'file')
    if diff:
        print('%s: %d difference(s) in %d files' % (what, len(diff), files))
        for line in diff:
            print('  ' + line)
        return 1
    print('%s: the same, byte for byte, all %d files' % (what, files))
    return 0


if __name__ == '__main__':
    sys.exit(main())
