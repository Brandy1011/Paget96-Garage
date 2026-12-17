# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
"""A read only support ZIP made from a computer, for a support case when an app does not open or the Store is gone.

    python tools/support_zip.py root@192.168.x.x [--out garage-support.zip] [--port 22] [--fresh-host-key]
    python tools/support_zip.py --show        (prints what would run on the head unit, runs nothing)

One SSH session runs a fixed list of reading commands on the head unit (versions, service states, the boot id, the
installed apps, the renderer's state, the newest journal lines of our services and the apps' own logs) and nothing
else: no command that writes, restarts or repairs is in the list, and the list is checked for that before it is sent.
mgu-deploy is never called: before deploy 0.8.10 its status repairs and restarts things when run as root.

Before anything goes into the ZIP, VINs, MAC and IP addresses, e-mail addresses, positions and keys, tokens and
passwords are replaced by <VIN>, <MAC>, <IP>, <EMAIL>, <POS> and <KEY>. Every piece is listed in SUMMARY.txt as taken,
cut or missing (with why); a missing piece is never shown as healthy.

Limits: 30 minutes of journal and at most 200 lines a stream, 256 KB a log, 4 MB in all, 12 s a command and 120 s for
the whole session. The head unit's SSH host key can change at a restart; --fresh-host-key then trusts the key it
offers for this one run, in a temporary known hosts file, instead of stopping on the changed key.
"""
import argparse
import datetime
import io
import os
import re
import shlex
import subprocess
import sys
import tempfile
import zipfile

PIECE_MAX = 256 * 1024
ZIP_MAX = 4 * 1024 * 1024
SESSION_S = 120
COMMAND_S = 12
JOURNAL = '--no-pager -b --since "-30min" -n 200 -o short-monotonic'
APPS = '/var/opt/public/oap'

# (file in the ZIP, what it is, the command). Reading only: checked by read_only() before the session starts.
PIECES = [
    ('system/uname.txt', 'kernel and machine', 'uname -a'),
    ('system/os-release.txt', 'the system release', 'cat /etc/os-release'),
    ('system/boot-id.txt', 'this start of the head unit', 'cat /proc/sys/kernel/random/boot_id'),
    ('system/uptime.txt', 'time since the start and load', 'cat /proc/uptime /proc/loadavg'),
    ('system/disk.txt', 'free space', 'df -k /var/opt /run /tmp'),
    ('system/memory.txt', 'free memory', 'cat /proc/meminfo'),
    ('services/states.txt', 'service states',
     'systemctl show --no-pager -p Id,LoadState,ActiveState,SubState,ExecMainStatus,NRestarts '
     'p96-renderd.service p96-renderd-hmi.service mgu-inputgate-guard.service mgu-inputgate-check.service '
     'hmi.service hmi8.service'),
    ('services/failed.txt', 'failed services', 'systemctl list-units --no-pager --no-legend --state=failed'),
    ('apps/installed.txt', 'installed apps', 'ls -la ' + APPS),
    ('apps/folders.txt', 'each app folder', 'for d in ' + APPS + '/oap_*; do echo "== $d"; ls -la "$d" "$d/data"; done'),
    ('renderer/files.txt', 'the renderer files', 'ls -la /var/opt/p96-renderd /var/opt/p96-renderd/current /var/opt/mgu-inputgate'),
    ('renderer/status.json', 'the renderer build state', 'cat /var/opt/mgu-render/status.json'),
    ('journal/p96-renderd.txt', 'the renderer journal', 'journalctl ' + JOURNAL + ' -u p96-renderd.service'),
    ('journal/p96-renderd-hmi.txt', 'the renderer HMI journal', 'journalctl ' + JOURNAL + ' -u p96-renderd-hmi.service'),
    ('journal/mgu-inputgate.txt', 'the input gate journal', 'journalctl ' + JOURNAL + ' -u mgu-inputgate-guard.service'),
    ('journal/hmi.txt', 'the HMI journal', 'journalctl ' + JOURNAL + ' -u hmi.service -u hmi8.service'),
    ('journal/oap.txt', 'journal lines of the apps', 'journalctl ' + JOURNAL.replace('-n 200', '-n 2000')
     + ' | grep -i -E "oap|mgu|p96" | tail -n 200'),
    ('logs/', 'the apps\' own logs',
     'for f in ' + APPS + '/oap_*/data/*.log; do [ -f "$f" ] && echo "@@LOG $f" && tail -c ' + str(PIECE_MAX) + ' "$f"; done; true'),
    # The Store's own screen cuts a failed install short ("AppManager::installPackage ... nothing is installed"):
    # the whole message, since this start of the head unit, is in the journal (F425). It runs over many lines: the
    # first names installPackage and stops at what the installer was given, the reason is in the last ("... failed due
    # to IFConfigGenerator::generate() Interface ... not found"), so those lines are taken too.
    ('journal/store-install.txt', 'the Store\'s install errors, whole',
     'journalctl --no-pager -b -o short-monotonic -n 20000'
     + ' | grep -i -E "installPackage|AppManager|nothing is installed|failed due to|SomeipInterfaces|ConfigGenerator|AclGenerator"'
     + ' | tail -n 200'),
]

# A word in a command that would change the head unit. Redirection (>), tee and the like are out too.
WRITES = re.compile(r'(>|\btee\b|\brm\b|\bmv\b|\bcp\b|\bdd\b|\bchmod\b|\bchown\b|\bmkdir\b|\btouch\b|\bkill|\breboot\b|'
                    r'\bmount\b|\bsed\s+-i|\bsystemctl\s+(start|stop|restart|reload|enable|disable|mask|kill|reset)|'
                    r'\bmgu-deploy\b|\bapt|\bdpkg\b|\bopkg\b|\bpip\b|\bcurl\b|\bwget\b|\bvacuum|--rotate|--flush)')


def read_only(pieces=PIECES):
    """The commands that would change anything, or that break the session's quoting: an empty list is safe."""
    bad = [c for _, _, c in pieces if WRITES.search(c.replace('2>&1', '')) or "'" in c]
    return bad


def remote_script(pieces=PIECES):
    """The POSIX sh script sent over SSH: each piece between markers, with its exit code, 12 s at most each."""
    out = ['t() { n="$1"; shift; echo "@@P96 $n"; if command -v timeout >/dev/null 2>&1; then timeout %d sh -c "$*" </dev/null 2>&1;'
           ' else sh -c "$*" </dev/null 2>&1; fi; r=$?; echo; echo "@@P96END $n $r"; }' % COMMAND_S]
    for i, (_, _, cmd) in enumerate(pieces):
        out.append("t %d '%s'" % (i, cmd))
    return '\n'.join(out) + '\n'


def parse(text, pieces=PIECES):
    """{index: (output, exit code or None when it never ended)} from what the session printed."""
    got, cur, buf = {}, None, []
    for line in text.replace('\r\n', '\n').splitlines(True):
        m = re.match(r'@@P96(END)? (\d+)(?: (\d+))?\s*$', line)
        if m and not m.group(1):
            cur, buf = int(m.group(2)), []
        elif m and cur is not None and int(m.group(2)) == cur:
            body = ''.join(buf)
            body = body[:-1] if body.endswith('\n') else body  # the echo before the end marker
            got[cur] = (body, int(m.group(3)) if m.group(3) else None)
            cur = None
        elif cur is not None:
            buf.append(line)
    if cur is not None:
        got[cur] = (''.join(buf), None)   # the session ended inside it (its time ran out)
    return got


VIN = re.compile(r'\b(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b')
MAC = re.compile(r'\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b')
IP4 = re.compile(r'\b(?!127\.0\.0\.1\b)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b')
IP6 = re.compile(r'\b(?:[0-9A-Fa-f]{1,4}:){2,7}[0-9A-Fa-f]{1,4}\b|\b(?:[0-9A-Fa-f]{1,4}:){1,6}:(?:[0-9A-Fa-f]{1,4})?\b')
EMAIL = re.compile(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+')
POS = re.compile(r'(?i)("?(?:lat|lon|lng|latitude|longitude)\w*"?\s*[:=]\s*)-?\d{1,3}\.\d+'
                 r'|-?\b\d{1,2}\.\d{4,}\s*[,;/ ]\s*-?\d{1,3}\.\d{4,}\b')
KEY = re.compile(r'(?i)(\b(?:password|passwd|pass|secret|token|api[_-]?key|key|auth\w*|gcid|cookie)"?\s*[:=]\s*"?)[^\s",;}]+'
                 r'|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----'
                 r'|\b(?:ssh-(?:rsa|ed25519)|ecdsa-sha2-\S+) [A-Za-z0-9+/=]{20,}'
                 # a long run of letters and digits (a token), not a path and not a boot or unit id (a UUID)
                 r'|(?<![\w/.-])(?![0-9a-f]{8}-[0-9a-f]{4}-)(?=[\w+=-]*\d)(?=[\w+=-]*[A-Za-z])[\w+=-]{40,}(?![\w/.])')


def scrub(text):
    """The text with private data replaced: keys first (a key can hold anything), then the rest."""
    text = KEY.sub(lambda m: (m.group(1) or '') + '<KEY>', text)
    text = EMAIL.sub('<EMAIL>', text)
    text = MAC.sub('<MAC>', text)
    text = POS.sub(lambda m: (m.group(1) or '') + '<POS>', text)
    text = IP4.sub('<IP>', text)
    text = IP6.sub(lambda m: m.group(0) if re.fullmatch(r'[0-9]{1,4}(:[0-9]{1,2}){1,2}', m.group(0)) else '<IP>', text)
    text = VIN.sub('<VIN>', text)
    return text


def cut(data):
    """At most PIECE_MAX bytes, the newest end kept; (bytes, was cut)."""
    b = data.encode('utf-8', 'replace')
    return (b[-PIECE_MAX:], True) if len(b) > PIECE_MAX else (b, False)


def build_zip(text, timed_out=False, pieces=PIECES, now=None):
    """The ZIP's bytes from a session's output, with SUMMARY.txt first."""
    got = parse(text, pieces)
    files, summary, total = [], [], 0
    stamp = (now or datetime.datetime.now()).strftime('%Y-%m-%d %H:%M')
    for i, (name, what, _) in enumerate(pieces):
        if i not in got:
            summary.append('MISSING  %-30s %s: %s' % (name, what, 'the session ended before it' if timed_out else 'no answer'))
            continue
        out, code = got[i]
        parts = [(name, out)]
        if name.endswith('/'):
            parts = [(name + os.path.basename(p.strip()).replace('.log', '') + '-'
                      + os.path.basename(os.path.dirname(os.path.dirname(p.strip()))) + '.log',
                      body[:-1] if body.endswith('\n') else body)
                     for p, body in re.findall(r'@@LOG ([^\n]*)\n([\s\S]*?)(?=@@LOG |\Z)', out)]
            if not parts:
                summary.append('MISSING  %-30s %s: no log found' % (name, what))
                continue
        for fname, body in parts:
            body = scrub(body)
            data, was_cut = cut(body)
            if code is None:
                state = 'CUT      %-30s %s: stopped at %d s, what came is kept' % (fname, what, COMMAND_S)
            elif code != 0 and not body.strip():
                summary.append('MISSING  %-30s %s: exit %d, no output' % (fname, what, code))
                continue
            elif code != 0:
                state = 'MISSING  %-30s %s: exit %d, its output is kept' % (fname, what, code)
            elif was_cut:
                state = 'CUT      %-30s %s: the newest %d KB kept' % (fname, what, PIECE_MAX // 1024)
            else:
                state = 'TAKEN    %-30s %s' % (fname, what)
            if total + len(data) > ZIP_MAX:
                summary.append('MISSING  %-30s %s: not taken, the ZIP is at its %d MB' % (fname, what, ZIP_MAX // 1048576))
                continue
            total += len(data)
            files.append((fname, data))
            summary.append(state)
    head = ['Paget96 Garage support ZIP, made %s from a computer, read only.' % stamp,
            'VINs, MAC and IP addresses, e-mails, positions and keys are replaced by <VIN>, <MAC>, <IP>, <EMAIL>, <POS>, <KEY>.',
            'MISSING means the piece could not be read: it says nothing about whether that part works.', '']
    if timed_out:
        head.insert(1, 'The session stopped at its %d s: what came before is kept.' % SESSION_S)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('SUMMARY.txt', '\n'.join(head + summary) + '\n')
        for fname, data in files:
            z.writestr(fname, data)
    return buf.getvalue()


def run_session(target, port, ssh, fresh_key):
    """(output, timed out): one SSH session that runs remote_script() with sh, 120 s at most."""
    cmd = list(ssh) + ['-p', str(port), '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=5']
    known = None
    if fresh_key:
        fd, known = tempfile.mkstemp(prefix='garage-known-hosts-')
        os.close(fd)
        cmd += ['-o', 'UserKnownHostsFile=' + known, '-o', 'StrictHostKeyChecking=no']
    cmd += [target, 'sh', '-s']
    try:
        p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            out, err = p.communicate(remote_script().encode('utf-8'), timeout=SESSION_S)
            timed_out = False
        except subprocess.TimeoutExpired:
            p.kill()
            out, err = p.communicate()
            timed_out = True
        if p.returncode not in (0, None) and not out.strip():
            sys.stderr.write(err.decode('utf-8', 'replace'))
        return out.decode('utf-8', 'replace'), timed_out
    finally:
        if known:
            os.unlink(known)


def main(argv=None):
    ap = argparse.ArgumentParser(description='A read only support ZIP from a head unit over SSH.')
    ap.add_argument('target', nargs='?', help='user@address of the head unit')
    ap.add_argument('--out', default=None, help='the ZIP to write (garage-support-<date>.zip)')
    ap.add_argument('--port', type=int, default=22)
    ap.add_argument('--ssh', default='ssh', help='the ssh command (default ssh)')
    ap.add_argument('--fresh-host-key', action='store_true', help='trust the host key offered in this run only')
    ap.add_argument('--show', action='store_true', help='print the commands, run nothing')
    a = ap.parse_args(argv)
    bad = read_only()
    if bad:
        raise SystemExit('refused, these would not only read: %s' % bad)
    if a.show:
        sys.stdout.write(remote_script())
        return 0
    if not a.target:
        ap.error('the head unit is needed, as user@address')
    text, timed_out = run_session(a.target, a.port, shlex.split(a.ssh, posix=os.name != 'nt'), a.fresh_host_key)
    if not text.strip():
        raise SystemExit('the head unit gave nothing: check the address, the SSH login and that the unit is on')
    out = a.out or 'garage-support-%s.zip' % datetime.datetime.now().strftime('%Y%m%d-%H%M')
    with open(out, 'wb') as f:
        f.write(build_zip(text, timed_out))
    print('%s written: see SUMMARY.txt in it for what was taken, cut or missing' % out)
    return 0


if __name__ == '__main__':
    sys.exit(main())
