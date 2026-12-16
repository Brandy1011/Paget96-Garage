# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
"""Runs yt-dlp (the official release file beside this one, unchanged) on the head unit:

    python3 p96-ytdlp.py [--p96-dns 192.168.42.129,1.1.1.1:53] <yt-dlp arguments>

The head unit's own resolver answers only for BMW's network, so names are asked of the DNS servers the Store's uplink got
from the phone, then of public ones (as src/dns.c does for the player). The certificates come from cacert.pem beside this
file and qjs beside it runs the JavaScript YouTube wants solved. Nothing is written to the car: no cache, no settings.
"""
import os
import runpy
import select
import socket
import struct
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = ['1.1.1.1', '8.8.8.8']
STEP_S = 1.5
system = socket.getaddrinfo
known = {}


def server(s):
    """('1.2.3.4', 53) of '1.2.3.4' or '1.2.3.4:5353', '[::1]:53' too; None: not an address."""
    host, port = s.strip(), 53
    if host.startswith('['):
        host, _, p = host[1:].partition(']')
        port = p[1:] or 53
    elif host.count(':') == 1:
        host, _, port = host.partition(':')
    for fam in (socket.AF_INET, socket.AF_INET6):
        try:
            socket.inet_pton(fam, host)
            port = int(port)
            return (fam, (host, port)) if 0 < port < 65536 else None
        except (OSError, ValueError):
            pass
    return None


def question(name, qid):
    q = b''
    for part in name.rstrip('.').split('.'):
        b = part.encode('ascii' if part.isascii() else 'idna')
        if not 0 < len(b) < 64:
            raise ValueError(name)
        q += bytes([len(b)]) + b
    return qid + b'\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00', q + b'\x00\x00\x01\x00\x01'


def skip(b, i):
    while b[i]:
        if b[i] & 0xc0 == 0xc0:
            return i + 2
        i += b[i] + 1
    return i + 1


def answer(b, qid, q):
    """The addresses; [] no such name; False: the server does not say; None: not an answer to this question."""
    try:
        if b[:2] != qid or not b[2] & 0x80 or b[12:12 + len(q)].lower() != q.lower():
            return None
        if b[3] & 15 == 3:
            return []
        if b[3] & 15:
            return False
        i, out = 12 + len(q), []
        for _ in range(struct.unpack('>H', b[6:8])[0]):
            i = skip(b, i)
            kind, _, _, n = struct.unpack('>HHIH', b[i:i + 10])
            if kind == 1 and n == 4:
                out.append(socket.inet_ntoa(b[i + 10:i + 14]))
            i += 10 + n
        return out
    except (IndexError, struct.error, OSError):
        return None


def ask(name, servers):
    qid = os.urandom(2)
    head, q = question(name, qid)
    socks, left = [], list(servers)
    try:
        while left or socks:
            if left:
                fam, at = left.pop(0)
                try:
                    s = socket.socket(fam, socket.SOCK_DGRAM)
                except OSError:
                    continue
                try:
                    s.connect(at)
                    s.send(head + q)
                except OSError:
                    s.close()
                    continue
                socks.append(s)
            last, end = not left, time.monotonic() + STEP_S
            while socks and time.monotonic() < end:
                gone = False
                for s in select.select(socks, [], [], max(0, end - time.monotonic()))[0]:
                    try:
                        a = answer(s.recv(1500), qid, q)
                    except OSError:
                        a = False
                    if a or a == []:
                        return a
                    if a is False:
                        socks.remove(s)
                        s.close()
                        gone = True
                if gone:
                    break
            if last:
                break
        return []
    finally:
        for s in socks:
            s.close()


def through(servers):
    def getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
        name = host.decode() if isinstance(host, bytes) else host
        plain = not name or name == 'localhost' or flags & socket.AI_NUMERICHOST
        for fam in (socket.AF_INET, socket.AF_INET6):
            try:
                socket.inet_pton(fam, name or '')
                plain = True
            except OSError:
                pass
        if plain:
            return system(host, port, family, type, proto, flags)
        if name not in known:
            try:
                known[name] = ask(name, servers)
            except (ValueError, UnicodeError):
                known[name] = []
        if not known[name]:
            known.pop(name)
            raise socket.gaierror(socket.EAI_NONAME, 'Name or service not known')
        return [x for a in known[name] for x in system(a, port, 0, type, proto, flags)]
    return getaddrinfo


def main(args):
    own = []
    if args[:1] == ['--p96-dns']:
        own, args = [x for x in map(server, args[1].split(',')) if x][:4], args[2:]
    socket.getaddrinfo = through(own + [server(x) for x in PUBLIC])
    os.environ['SSL_CERT_FILE'] = os.path.join(HERE, 'cacert.pem')
    zipapp = os.path.join(HERE, 'yt-dlp')
    sys.argv = [zipapp, '--ignore-config', '--no-cache-dir', '--no-js-runtimes', '--js-runtimes', 'quickjs:' + os.path.join(HERE, 'qjs')] + args
    runpy.run_path(zipapp, run_name='__main__')


if __name__ == '__main__':
    main(sys.argv[1:])
