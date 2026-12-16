#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
"""The Store tool p96-player in player/prebuilt/: the committed head unit binary and the files beside it.

    python3 player/tools/prebuilt.py make [folder]   # after `sh player/build.sh`; folder: where yt-dlp, qjs and
                                                     # cacert.pem were downloaded (only to take new ones)
    python3 player/tools/prebuilt.py check           # the copies match their sources, the binary matches the sources

prebuilt/SOURCE_SHA256 is a fingerprint of everything the binary is built from (src/, docker/, Makefile; line endings
ignored). THIRD names the programs of others, taken as released: their address and sha256. To update one, change both
here, download it and run make with its folder.
"""
import hashlib
import os
import shutil
import sys

R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
PRE = os.path.join(R, 'prebuilt')
SUM = os.path.join(PRE, 'SOURCE_SHA256')
COPIES = {
    'p96-ytdlp.py': 'py/p96-ytdlp.py',
    'p96-player-sound.service': 'systemd/p96-player-sound.service',
    'LICENSE': '../LICENSE',
    'NOTICE': '../NOTICE',
    'LICENSE.third-party': 'LICENSE.third-party',
}
THIRD = {
    'yt-dlp': ('https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp',
               '64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf'),
    'qjs': ('https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-linux-x86_64',
            '85ded23b9fabe8c1644fc40a8d2bbdd71157affcbd807359c618cc717ee24d7d'),
    'cacert.pem': ('https://curl.se/ca/cacert.pem',
                   'e356a5219f234da64b8589947e3a6f1ed9fc0906358c8d354d804bf3c0ff2f12'),
}


def read(p):
    with open(p, 'rb') as f:
        return f.read()


def source_hash():
    h = hashlib.sha256()
    for rel in ['src/' + n for n in sorted(os.listdir(os.path.join(R, 'src')))] + ['docker/Dockerfile', 'Makefile']:
        h.update(rel.encode() + b'\0' + read(os.path.join(R, rel)).replace(b'\r\n', b'\n') + b'\0')
    return h.hexdigest()


def make(folder):
    b = os.path.join(R, 'build', 'p96-player')
    if not os.path.isfile(b):
        sys.exit('no build/p96-player: build it first (sh player/build.sh)')
    os.makedirs(PRE, exist_ok=True)
    shutil.copy(b, os.path.join(PRE, 'p96-player'))
    for dst, src in COPIES.items():
        shutil.copy(os.path.join(R, src), os.path.join(PRE, dst))
    if folder:
        for name in THIRD:
            shutil.copy(os.path.join(folder, name), os.path.join(PRE, name))
    for name in ('p96-player', 'qjs'):
        os.chmod(os.path.join(PRE, name), 0o755)
    with open(SUM, 'w', newline='\n') as f:
        f.write(source_hash() + '\n# sha256 of player/ src/, docker/, Makefile (tools/prebuilt.py) this binary was built from\n')
    return check()


def check():
    bad = []
    try:
        have = read(SUM).split()[0].decode()
    except (OSError, IndexError):
        have = None
    if have != source_hash():
        bad.append('prebuilt/p96-player was built from other sources: build again, then prebuilt.py make')
    if not os.path.isfile(os.path.join(PRE, 'p96-player')):
        bad.append('prebuilt/p96-player missing')
    for dst, src in COPIES.items():
        a, b = os.path.join(PRE, dst), os.path.join(R, src)
        if not os.path.isfile(a) or read(a).replace(b'\r\n', b'\n') != read(b).replace(b'\r\n', b'\n'):
            bad.append('prebuilt/%s differs from %s: prebuilt.py make' % (dst, src))
    for name, (url, want) in THIRD.items():
        p = os.path.join(PRE, name)
        if not os.path.isfile(p) or hashlib.sha256(read(p)).hexdigest() != want:
            bad.append('prebuilt/%s is not the one from %s' % (name, url))
    for b in bad:
        print('FAIL', b)
    if not bad:
        print('ok   prebuilt/ matches its sources')
    return 1 if bad else 0


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'make':
        sys.exit(make(sys.argv[2] if len(sys.argv) > 2 else None))
    sys.exit(check())
