# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
"""Plays the test videos (media.sh) with the built player and looks at what came out: the frame file, what the sound
card heard and when, and the player's own lines. In the test image: sh player/tests/run.sh [name ...]"""
import array
import glob
import http.server
import json
import math
import mmap
import os
import shutil
import signal
import socket
import socketserver
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time

PLAYER = os.environ.get('PLAYER', '/src/build/p96-player')
MEDIA = '/media'
now = time.monotonic
TESTS = []


def test(f):
    TESTS.append(f)
    return f


def need(ok, *what):
    if not ok:
        raise AssertionError(' '.join(str(w) for w in what))


# ---------- the sound service with the test's sound card ----------
class Sound:
    def __init__(self, busy=False):
        self.dir = tempfile.mkdtemp()
        os.chmod(self.dir, 0o777)
        if busy:
            self.flag('busy', True)
        self.sock = self.dir + '/s.sock'
        self.p = None
        self.start()

    def start(self):
        env = dict(os.environ, LD_LIBRARY_PATH='/opt/fake', FAKE_DIR=self.dir)
        self.p = subprocess.Popen([PLAYER, '--sound-service', '--socket', self.sock], env=env, stderr=open(self.dir + '/err', 'a'))
        end = now() + 5
        while now() < end and 'ready' not in open(self.dir + '/err').read():
            time.sleep(0.02)

    def flag(self, n, on):
        p = self.dir + '/' + n
        if on:
            open(p, 'w').close()
        elif os.path.exists(p):
            os.unlink(p)

    def log(self):
        return open(self.dir + '/log').read().split('\n')[:-1] if os.path.exists(self.dir + '/log') else []

    def beeps(self):
        """[(when heard, which second by its tone)] of what the card played."""
        if not os.path.exists(self.dir + '/pcm.raw'):
            return []
        raw = open(self.dir + '/pcm.raw', 'rb').read()
        a = array.array('h', raw[:len(raw) // 4 * 4])
        when, out, last = [], [], -1e9
        for l in self.log():
            w = l.split()
            if w[0] not in ('open', 'close', 'drop', 'xrun'):
                when.append((float(w[0]), int(w[1]), int(w[2])))
        for t, at, n in when:
            for i in range(0, n, 24):
                k = at + i
                if 2 * k < len(a) and abs(a[2 * k]) > 2500:
                    if t + i / 48000 - last > 0.3:
                        part = a[2 * k:2 * (k + 2400):2]
                        cross = sum(1 for x, y in zip(part, part[1:]) if (x < 0) != (y < 0))
                        out.append((t + i / 48000, round((cross / 2 / (len(part) / 48000) - 400) / 100)))
                    last = t + i / 48000
        return out

    def close(self):
        self.p.terminate()
        self.p.wait(5)
        shutil.rmtree(self.dir, ignore_errors=True)


# ---------- the player ----------
class Player:
    def __init__(self, sound=None, env=None):
        a = [PLAYER, '--name', 'test', '--sound', sound.sock if sound else '/nonexistent/s.sock']
        self.err = tempfile.TemporaryFile()
        self.p = subprocess.Popen(a, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err, env=dict(os.environ, **(env or {})))
        self.ev, self.frames, self.map, self.path = [], [], None, None
        self.stop = False
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._watch, daemon=True).start()

    def _read(self):
        for l in self.p.stdout:
            e = json.loads(l.decode())
            e['t'] = now()
            if e['ev'] == 'video':
                f = open(e['path'], 'rb')
                self.path, self.map, self.size = e['path'], mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ), (e['w'], e['h'])
            self.ev.append(e)

    def _watch(self):
        last = None
        while not self.stop:
            m = self.map
            if m:
                h = struct.unpack('16I', m[:64])
                if h[4] != last and h[0] == 0x4656474d:
                    last = h[4]
                    base = 64 + h[5] * (h[2] * h[3] * 3 // 2)
                    row = base + h[2] * (h[3] // 2)
                    self.frames.append((now(), m[row + h[2] // 2], last))
            time.sleep(0.002)

    def say(self, **c):
        self.p.stdin.write((json.dumps(c) + '\n').encode())
        self.p.stdin.flush()

    def has(self, ev, after=0):
        return [e for e in self.ev if e['ev'] == ev and e['t'] >= after]

    def wait(self, ev, s=15, after=0):
        end = now() + s
        while now() < end:
            e = self.has(ev, after)
            if e:
                return e[-1]
            if self.p.poll() is not None:
                time.sleep(0.1)
                e = self.has(ev, after)
                if e:
                    return e[-1]
                break
            time.sleep(0.01)
        raise AssertionError('no %s in %s s: %s' % (ev, s, self.ev[-6:]))

    def flashes(self):
        out, on = [], False
        for t, y, _ in self.frames:
            if y > 128 and not on:
                out.append(t)
            on = y > 128
        return out

    def stderr(self):
        self.err.seek(0)
        return self.err.read().decode('utf8', 'replace')

    def close(self):
        self.stop = True
        if self.p.poll() is None:
            self.p.kill()
        self.p.wait()
        for f in glob.glob('/dev/shm/mgu-video-test.*'):
            os.unlink(f)


class Run:
    def __init__(self, sound=True, busy=False, env=None):
        self.s = Sound(busy) if sound else None
        self.p = Player(self.s, env)

    def __enter__(self):
        return self.p, self.s

    def __exit__(self, t, v, tb):
        if t:
            print('      events', self.p.ev[-8:])
            print('      stderr', self.p.stderr()[-1500:])
            if self.s:
                print('      sound', open(self.s.dir + '/err').read()[-500:], self.s.log()[-3:])
        self.p.close()
        if self.s:
            self.s.close()


def together(p, s, least=3, off=0.06):
    """Each flash and the tone of the same second come at the same time."""
    fl, be = p.flashes(), [b[0] for b in s.beeps()]
    d = []
    for b in be:
        n = min(fl, key=lambda f: abs(f - b)) if fl else 1e9
        if abs(n - b) < 0.45:
            d.append(n - b)
    need(len(d) >= least, 'only %d seconds were both seen and heard' % len(d), fl[:5], be[:5])
    worst = max(d, key=abs)
    need(abs(worst) < off, 'picture and sound %.0f ms apart' % (worst * 1000), [round(x * 1000) for x in d])
    return 'picture minus sound %s ms' % [round(x * 1000) for x in d]


# ---------- a server ----------
class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    root, gate, rate, seen = MEDIA, None, 0, []

    def log_message(self, *a):
        pass

    def do_GET(self):
        type(self).seen.append((self.path, self.headers.get('Range'), self.headers.get('User-Agent')))
        for code in (403, 404, 503):
            if self.path == '/%d' % code:
                self.send_response(code)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
        f = self.root + '/' + self.path.lstrip('/').split('?')[0]
        if not os.path.isfile(f):
            return self.send_error(404)
        size, a, b, r = os.path.getsize(f), 0, None, self.headers.get('Range')
        if r:
            x, y = r.split('=')[1].split('-')
            a, b = int(x), int(y) if y else None
        b = size - 1 if b is None else min(b, size - 1)
        self.send_response(206 if r else 200)
        self.send_header('Content-Length', str(b - a + 1))
        self.send_header('Accept-Ranges', 'bytes')
        if r:
            self.send_header('Content-Range', 'bytes %d-%d/%d' % (a, b, size))
        self.end_headers()
        with open(f, 'rb') as h:
            h.seek(a)
            left = b - a + 1
            while left > 0:
                if self.gate and self.gate.is_set():
                    self.connection.close()
                    return
                part = h.read(min(16384, left))
                try:
                    self.wfile.write(part)
                except OSError:
                    return
                left -= len(part)
                if self.rate:
                    time.sleep(len(part) / self.rate)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, *a):
        pass


def serve(root=MEDIA, rate=0, tls=None, host='127.0.0.1'):
    h = type('H', (Handler,), {'root': root, 'rate': rate, 'gate': threading.Event(), 'seen': []})
    s = Server((host, 0), h)
    if tls:
        c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        c.load_cert_chain(*tls)
        s.socket = c.wrap_socket(s.socket, server_side=True)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    s.h, s.url = h, '%s://%s:%d' % ('https' if tls else 'http', host, s.server_address[1])
    return s


# ---------- the tests ----------
@test
def a_file_plays():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        t0 = now()
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        e = p.wait('playing')
        need(abs(e['dur'] - 20) < 0.2 and e['live'] is False, e)
        started = e['t'] - t0
        time.sleep(5)
        pos = p.has('pos')
        need(len(pos) >= 4, 'places', pos)
        drift = [(b['at'] - a['at']) - (b['t'] - a['t']) for a, b in zip(pos[1:], pos[2:])]
        need(max(abs(x) for x in drift) < 0.08, 'the clock jumps', drift)
        need(p.size == (1280, 720), p.size)
        h = struct.unpack('16I', p.map[:64])
        need(h[1:4] == (1, 1280, 720) and h[6] == 3 and h[7] == 1 and h[8] == 0, h)
        st = os.stat(p.path)
        need(st.st_size == 64 + 3 * 1280 * 720 * 3 // 2 and st.st_mode & 0o777 == 0o600, st)
        words = together(p, s)
        n = len([f for f in p.frames if e['t'] + 1 < f[0] < e['t'] + 4])
        need(86 <= n <= 92, 'pictures in 3 s', n)
        need(not any(l.startswith('xrun') for l in s.log()), 'the sound ran dry')
        need([b[1] for b in s.beeps()][:4] == [0, 1, 2, 3], s.beeps())
        need('uid 65534' in s.log()[0], 'the sound card was opened as', s.log()[0])
        p.say(cmd='stop')
        need(p.p.wait(2) == 0, 'stop')
        need(not os.path.exists(p.path), 'the frame file stays')
        return 'started in %.2f s, %s' % (started, words)


@test
def pause_and_resume():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(2.5)
        t = now()
        p.say(cmd='pause')
        p.wait('paused', 1)
        time.sleep(2)
        late = [b for b in s.beeps() if b[0] > t + 0.1]
        need(not late, 'heard during the pause', late)
        need(not [f for f in p.frames if f[0] > t + 0.15], 'the picture moves during the pause')
        r = now()
        p.say(cmd='resume')
        time.sleep(3)
        b = s.beeps()
        need([x[1] for x in b][:5] == [0, 1, 2, 3, 4], 'seconds heard', b)
        need(b[3][0] - b[2][0] > 2.8, 'the pause', b)
        pos = [e for e in p.has('pos') if e['t'] > r][0]
        need(2.4 < pos['at'] < 3.8, pos)
        return together(p, s, 4)


@test
def seek_back_and_forth():
    srv = serve()
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url=srv.url + '/a.mp4', at=0)
        p.wait('playing')
        time.sleep(1)
        took = []
        for to in (12.5, 3.5, 16.8):
            t = now()
            p.say(cmd='seek', at=to)
            e = p.wait('pos', 5, t + 0.05)
            took.append(round(e['t'] - t, 2))
            need(to - 0.1 < e['at'] < to + 1.3, to, e)
            time.sleep(1.6)
            heard = [b[1] for b in s.beeps() if b[0] > t + 0.1]
            need(heard and heard[0] == math.ceil(to), 'asked for', to, 'heard', heard)
        # paused: the new place is shown, nothing is heard
        p.say(cmd='pause')
        time.sleep(0.2)
        n, t = len(p.frames), now()
        p.say(cmd='seek', at=8.05)
        time.sleep(1.5)
        need(len(p.frames) > n and p.frames[-1][1] > 128, 'the picture of the new place while paused', p.frames[-1], len(p.frames) - n)
        need(not [b for b in s.beeps() if b[0] > t], 'heard while paused')
        p.say(cmd='resume')
        time.sleep(1.5)
        need([b[1] for b in s.beeps() if b[0] > t + 1.4][-1] == 9, s.beeps()[-2:])
        p.say(cmd='seek', at=19)
        p.wait('end', 5)
        return 'a place after %s s, %s' % (took, together(p, s, 4))


@test
def starts_at_a_place_and_ends():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=17.5)
        p.wait('playing')
        e = p.wait('end', 6)
        need([b[1] for b in s.beeps()] == [18, 19], s.beeps())
        need(p.p.wait(2) == 0, 'the program ends')
        need(not glob.glob('/dev/shm/mgu-video-test.*'), 'the frame file stays')
        need(2 < e['t'] - p.has('playing')[0]['t'] < 3.2, 'length')


@test
def picture_off_and_on():
    with Run() as (p, s):
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(3.2)
        need(not p.frames and not p.path, 'a picture without leave')
        t = now()
        p.say(cmd='picture', on=True)
        while not p.frames and now() < t + 2:
            time.sleep(0.005)
        need(p.frames, 'no picture')
        on = p.frames[0][0] - t
        time.sleep(2.2)
        sync = together(p, s, 2)
        t = now()
        p.say(cmd='picture', on=False)
        time.sleep(0.3)
        need(p.frames[-1][0] - t < 0.12 and p.frames[-1][1] == 16, 'black at once', p.frames[-1][0] - t, p.frames[-1][1])
        n = len(p.frames)
        time.sleep(2)
        need(len(p.frames) == n, 'the picture goes on')
        need(len([b for b in s.beeps() if b[0] > t]) >= 2, 'the sound goes on')
        p.say(cmd='picture', on=True)
        time.sleep(1.5)
        need(len(p.frames) > n + 20, 'the picture comes back')
        return 'picture %.0f ms after leave, %s' % (on * 1000, sync)


@test
def picture_off_to_the_end():
    with Run() as (p, s):
        p.say(cmd='open', url='file:///media/a.mp4', at=17)
        p.wait('end', 8)
        need(not p.path, 'a frame file')


@test
def other_kinds():
    out = []
    for f, size in (('b.webm', (640, 360)), ('c.mkv', (640, 360)), ('d.mkv', (1280, 720)), ('e.ts', (1024, 576))):
        with Run() as (p, s):
            p.say(cmd='picture', on=True)
            p.say(cmd='open', url='file:///media/' + f, at=0)
            p.wait('playing')
            p.wait('end', 10)
            need(p.size == size, f, p.size)
            need(len(p.frames) > 150, f, len(p.frames))
            out.append('%s: %s' % (f, together(p, s, 4)))
            need([b[1] for b in s.beeps()] == [0, 1, 2, 3, 4, 5], f, s.beeps())
    return '\n           '.join(out)


@test
def names_with_spaces():
    with Run() as (p, s):
        p.say(cmd='open', url='file:///media/a%20b%25%C4%8D.mp4', at=0)
        p.wait('playing')


@test
def sound_only_and_picture_only():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/snd.m4a', at=17)
        p.wait('playing')
        p.wait('end', 6)
        need([b[1] for b in s.beeps()] == [17, 18, 19], s.beeps())
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/pic.mp4', at=0)
        e = p.wait('playing')
        time.sleep(3.3)
        fl = p.flashes()
        need(len(fl) >= 3 and all(abs(b - a - 1) < 0.05 for a, b in zip(fl[1:], fl[2:])), fl)
        p.say(cmd='pause')
        p.wait('paused', 1)
        time.sleep(0.1)
        n = len(p.frames)
        time.sleep(1)
        need(len(p.frames) == n, 'moves while paused')
        p.say(cmd='resume')
        time.sleep(0.5)
        need(len(p.frames) > n + 8, 'goes on')
        p.say(cmd='picture', on=False)
        time.sleep(1.5)
        p.say(cmd='seek', at=18.5)
        p.wait('end', 5)
        need(p.has('pos')[-1]['at'] > 18, e)


@test
def picture_and_sound_apart():
    srv = serve()
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url=srv.url + '/pic.mp4', audio=srv.url + '/snd.m4a', at=0, ua='Test agent 1.0')
        p.wait('playing')
        time.sleep(3)
        p.say(cmd='seek', at=10.4)
        time.sleep(3)
        need([b[1] for b in s.beeps()][-2:] == [11, 12] or [b[1] for b in s.beeps()][-2:] == [12, 13], s.beeps())
        need(all(x[2] == 'Test agent 1.0' for x in srv.h.seen), srv.h.seen[:3])
        words = together(p, s, 4)
        p.say(cmd='seek', at=18.6)
        p.wait('end', 5)
        return words


@test
def hls():
    srv = serve()
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url=srv.url + '/vod.m3u8', at=0)
        e = p.wait('playing')
        need(abs(e['dur'] - 20) < 0.3 and not e['live'], e)
        time.sleep(3)
        p.say(cmd='seek', at=11.2)
        time.sleep(2.5)
        need([b[1] for b in s.beeps()][-2:] in ([11, 12], [12, 13]), s.beeps())
        return together(p, s, 4)


@test
def live():
    d = tempfile.mkdtemp()
    ff = subprocess.Popen(['ffmpeg', '-v', 'error', '-re', '-stream_loop', '-1', '-i', MEDIA + '/a.mp4', '-c', 'copy', '-f', 'hls', '-hls_time', '2',
                           '-hls_list_size', '5', '-hls_flags', 'delete_segments', d + '/l.m3u8'], stderr=subprocess.DEVNULL)
    try:
        time.sleep(9)
        srv = serve(d)
        with Run() as (p, s):
            p.say(cmd='picture', on=True)
            p.say(cmd='open', url=srv.url + '/l.m3u8', at=30)
            e = p.wait('playing')
            need(e['live'] is True and e['dur'] == 0, e)
            time.sleep(12)
            need(not p.has('stall'), 'stalled', p.has('stall'))
            b = s.beeps()
            need(len(b) >= 11, 'seconds heard', len(b))
            return together(p, s, 8)
    finally:
        ff.kill()
        ff.wait()
        shutil.rmtree(d, ignore_errors=True)


@test
def the_connection_goes():
    srv = serve(rate=230000)
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url=srv.url + '/heavy.mp4', at=0)
        p.wait('stall', 15)                 # slower than the video: it waits and goes on
        t = p.has('stall')[0]['t']
        p.wait('pos', 25, t + 0.5)
        srv.h.gate.set()
        srv.shutdown()
        srv.server_close()
        e = p.wait('error', 30)
        need(e['net'] is True, e)
        need(p.p.wait(2) == 2, 'the program ends')
        return e['why']


@test
def addresses_that_do_not_work():
    srv = serve()
    out = []
    for url, net in (('/404', False), ('/403', False), ('/503', True), ('/f.mp4', False), ('/evil.m3u8', False)):
        with Run(sound=False) as (p, s):
            p.say(cmd='open', url=srv.url + url, at=0)
            e = p.wait('error', 20)
            need(e['net'] is net, url, e)
            out.append(url + ': ' + e['why'])
            need(p.p.wait(2) == 2, 'ends')
    for url, net in (('http://127.0.0.1:9/a.mp4', True), ('file:///media/none.mp4', False), ('ftp://x/y', False), ('/media/a.mp4', False), ('concat:/media/a.mp4', False), ('file://host/a', False)):
        with Run(sound=False) as (p, s):
            p.say(cmd='open', url=url, at=0)
            e = p.wait('error', 20)
            need(e['net'] is net, url, e)
            out.append(url + ': ' + e['why'])
    return '\n           '.join(out)


@test
def certificates():
    d = tempfile.mkdtemp()
    run = lambda *a: subprocess.run(a, cwd=d, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Test CA', '-keyout', 'ca.key', '-out', 'ca.pem')
    for name in ('good.test', 'other.test'):
        run('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=' + name, '-keyout', name + '.key', '-out', name + '.csr')
        open(d + '/ext', 'w').write('subjectAltName=DNS:' + name)
        run('openssl', 'x509', '-req', '-in', name + '.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', name + '.pem')
    dns = Dns({'good.test': '127.0.0.1'})
    out = []
    for name, ca, ok in (('good.test', True, True), ('other.test', True, False), ('good.test', False, False)):
        srv = serve(tls=(d + '/' + name + '.pem', d + '/' + name + '.key'))
        url = 'https://good.test:%d' % srv.server_address[1]
        for f in ('/a.mp4', '/vod.m3u8'):
            with Run(sound=False, env={'SSL_CERT_FILE': d + '/ca.pem' if ca else '/src/build/none.pem'}) as (p, s):
                p.say(cmd='open', url=url + f, at=0, dns=[dns.at])
                e = p.wait('playing' if ok else 'error', 20)
                if not ok:
                    need(not [x for x in srv.h.seen], 'asked for the video all the same')
                    out.append('%s%s: %s' % ('wrong name' if ca else 'unknown signer', f, e['why']))
    shutil.rmtree(d, ignore_errors=True)
    return '\n           '.join(out)


class Dns:
    """Answers A questions: after a CNAME, so the reader has to walk the answer."""
    def __init__(self, names, host='127.0.0.1', mute=False):
        self.names, self.asked, self.mute = names, [], mute
        self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.s.bind((host, 0))
        self.at = '%s:%d' % (host, self.s.getsockname()[1])
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while True:
            q, a = self.s.recvfrom(1500)
            i, n = 12, []
            while q[i]:
                n.append(q[i + 1:i + 1 + q[i]].decode())
                i += q[i] + 1
            name = '.'.join(n)
            self.asked.append(name)
            if self.mute:
                continue
            ip = self.names.get(name)
            head = q[:2] + (b'\x81\x80' if ip else b'\x81\x83') + struct.pack('>4H', 1, 2 if ip else 0, 0, 0) + q[12:i + 5]
            if ip:
                head += b'\xc0\x0c' + struct.pack('>HHIH', 5, 1, 60, 4) + b'\x01x\xc0\x0c' + b'\x01x\xc0\x0c' + struct.pack('>HHIH', 1, 1, 60, 4) + socket.inet_aton(ip)
            self.s.sendto(b'\xff\xff' + head[2:], a)     # somebody else's answer first
            self.s.sendto(head, a)


@test
def names():
    srv = serve()
    port = srv.server_address[1]
    mute, d = Dns({}, mute=True), Dns({'video.test': '127.0.0.1'})
    with Run(sound=False) as (p, s):
        t = now()
        p.say(cmd='open', url='http://video.test:%d/a.mp4' % port, at=0, dns=['127.0.0.1:9', mute.at, d.at])
        p.wait('playing', 10)
        took = now() - t
        need(mute.asked and d.asked == ['video.test'], mute.asked, d.asked)
        need(took < 4, 'slow', took)
    with Run(sound=False) as (p, s):
        p.say(cmd='open', url='http://none.test:%d/a.mp4' % port, at=0, dns=[d.at])
        e = p.wait('error', 10)
    return 'a server that is silent costs %.1f s; no such name: %s net %s' % (took, e['why'], e['net'])


@test
def without_the_sound_service():
    with Run(sound=False) as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        need(p.wait('sound', 2)['on'] is False, 'says so')
        time.sleep(3.3)
        fl = p.flashes()
        need(len(fl) >= 3 and all(abs(b - a - 1) < 0.08 for a, b in zip(fl, fl[1:])), fl)


@test
def the_sound_card_is_busy_then_free():
    with Run(busy=True) as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(2.3)
        need(not s.beeps(), 'heard')
        fl = p.flashes()
        need(len(fl) >= 2 and all(abs(b - a - 1) < 0.1 for a, b in zip(fl, fl[1:])), fl)
        s.flag('busy', False)
        need(p.wait('sound', 3)['on'] is True, 'says so')
        time.sleep(4)
        w = together(p, s, 3)
        # the service dies and comes back
        s.p.kill()
        s.p.wait()
        time.sleep(1.2)
        need(p.has('sound')[-1]['on'] is False, 'says so')
        t = now()
        s.start()
        time.sleep(4)
        need(p.has('sound')[-1]['on'] is True, 'comes back')
        need(len([b for b in s.beeps() if b[0] > t]) >= 1, 'heard again')
        pos = p.has('pos')
        drift = [(b['at'] - a['at']) - (b['t'] - a['t']) for a, b in zip(pos[1:], pos[2:])]
        need(max(abs(x) for x in drift) < 0.4, 'the clock jumps', drift)
        return w


@test
def the_sound_card_hangs():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(1)
        s.flag('stuck', True)
        t = now()
        time.sleep(3)
        pos = [e for e in p.has('pos') if e['t'] > t]
        need(len(pos) >= 2 and pos[-1]['at'] > 2.5, 'the video hangs with it', pos)
        s.flag('stuck', False)
        time.sleep(4)
        need([b for b in s.beeps() if b[0] > t + 3.5], 'heard again')


@test
def a_new_player_takes_the_sound():
    with Run() as (p, s):
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(1)
        q = Player(s)
        try:
            q.say(cmd='open', url='file:///media/a.mp4', at=10)
            q.wait('playing')
            time.sleep(1.5)
            need([b[1] for b in s.beeps()][-1] in (11, 12), s.beeps())
        finally:
            q.close()


@test
def nothing_is_held_when_it_is_over():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(1)
        path = p.path
        p.p.stdin.close()                    # the app went
        need(p.p.wait(2) == 0, 'ends with the app')
        need(not os.path.exists(path), 'the frame file stays')
        time.sleep(0.3)
        need(s.log()[-1].startswith('close'), 'the sound card stays open', s.log()[-2:])
        # killed: the next one cleans up
        q = Player(s)
        q.say(cmd='picture', on=True)
        q.say(cmd='open', url='file:///media/a.mp4', at=0)
        q.wait('video')
        q.p.kill()
        q.p.wait()
        need(os.path.exists(q.path), 'nothing to clean')
        r = Player(s)
        time.sleep(0.5)
        need(not os.path.exists(q.path), 'the old frame file stays')
        r.close()
        q.close()


@test
def the_socket_is_for_the_apps():
    s = Sound()
    st = os.stat(s.sock)
    need(st.st_mode & 0o777 == 0o660 and st.st_gid == 1200 and st.st_uid == 0, oct(st.st_mode), st.st_gid)
    try_as = lambda uid, gid: subprocess.run(['python3', '-c', 'import os,socket,sys\nos.setgroups([]);os.setgid(%d);os.setuid(%d)\ns=socket.socket(socket.AF_UNIX)\ns.connect(sys.argv[1])' % (gid, uid), s.sock],
                                             stderr=subprocess.DEVNULL).returncode
    need(try_as(1201, 1200) == 0, 'an app may')
    need(try_as(1300, 1300) != 0, 'nobody else may')
    st = open('/proc/%d/status' % s.p.pid).read()
    need('Uid:\t65534\t65534\t65534\t65534' in st and 'CapEff:\t0000000000000000' in st, st)
    need('917' in [l for l in st.split('\n') if l.startswith('Groups')][0] or 'Gid:\t917' in st, st)
    s.close()


@test
def lines_it_does_not_know():
    with Run() as (p, s):
        for l in ('', '{', 'null', '{"cmd":1}', '{"cmd":"open"}', '{"cmd":"open","url":"file:///media/a.mp4"', '{"cmd":"x","a":[1]}', '{"cmd":"' + 'x' * 70000 + '"}', '\\u', '{"cmd":"seek","at":1e999}'):
            p.p.stdin.write((l + '\n').encode())
        p.say(cmd='seek', at=5)
        p.say(cmd='open', url='file:///media/a.mp4', at=0)
        p.wait('playing')
        time.sleep(1.2)
        need(p.has('pos')[0]['at'] >= 5, p.has('pos'))


@test
def what_it_costs():
    with Run() as (p, s):
        p.say(cmd='picture', on=True)
        p.say(cmd='open', url='file:///media/heavy.mp4', at=0)
        p.wait('playing')
        time.sleep(1)
        cpu = lambda: sum(int(x) for x in open('/proc/%d/stat' % p.p.pid).read().split(') ')[1].split()[11:13]) / os.sysconf('SC_CLK_TCK')
        a, t, n = cpu(), now(), len(p.frames)
        time.sleep(8)
        st = open('/proc/%d/status' % p.p.pid).read()
        rss = [l.split()[1] for l in st.split('\n') if l.startswith('VmHWM')][0]
        n = (len(p.frames) - n) / 8
        need(n > 55, 'pictures a second', n)
        return '1280x720 60 fps 6 Mbit: %.0f %% of one core here, %.0f pictures a second, %d MB' % ((cpu() - a) / (now() - t) * 100, n, int(rss) // 1024)


if __name__ == '__main__':
    bad = 0
    for f in TESTS:
        if len(sys.argv) > 1 and f.__name__ not in sys.argv[1:]:
            continue
        try:
            w = f()
            print('ok   %s%s' % (f.__name__, ': ' + w if w else ''), flush=True)
        except Exception as e:
            bad += 1
            print('FAIL %s: %s: %s' % (f.__name__, type(e).__name__, str(e)[:700]), flush=True)
    signal.alarm(5)
    sys.exit(1 if bad else 0)
