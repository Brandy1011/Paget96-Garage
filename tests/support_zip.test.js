// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * tools/support_zip.py (I447, T514) against a pretend head unit (a fake ssh, never a car): only reading commands are
 * sent and mgu-deploy never is; VINs, MAC and IP addresses, e-mails, positions and keys are gone from the ZIP while the
 * boot id, paths and versions stay; a piece that failed is MISSING, never shown as taken; a log over 256 KB keeps its
 * newest end; a session cut at its time keeps what came. Needs python3:
 *
 *   node tests/support_zip.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip support_zip.test.js: no python'); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supportzip-'));
const fake = path.join(dir, 'fake_ssh.py');
const sent = path.join(dir, 'sent.txt');
// the pretend unit: keeps what it was sent, answers each piece by its number from the script
fs.writeFileSync(fake, [
    'import re, sys',
    'script = sys.stdin.read()',
    'open(sys.argv[1], "w").write(script)',
    'n = len(re.findall(r"^t \\d+ ", script, re.M))',
    'big = "old line\\n" * 40000 + "NEWEST LINE"',
    'answers = {',
    '  0: ("Linux mgu 4.14.0 #1 SMP aarch64 GNU/Linux", 0),',
    '  1: ("", 127),',
    '  2: ("1f2e3d4c-5b6a-4789-8abc-def012345678", 0),',
    '  4: ("", 1),',
    '  6: ("Id=p96-renderd.service\\nActiveState=active\\nId=hmi8.service\\nLoadState=not-found", 0),',
    '  9: ("{\\"template\\": \\"ok\\"}", 0),',
    '  12: ("VIN WBA8E1C55JA123456 seen, wlan0 at 192.168.1.20 mac 3c:a3:08:aa:bb:cc mail owner@example.com\\n"',
    '       "pos lat=48.137154 lon=11.576124 token=abcd1234secret gcid: 5f3e2d1c\\n"',
    '       "fe80::1c2b:3aff:fe4d:5e6f link, local 127.0.0.1 at 12:34:56, path /var/opt/p96-renderd/current/foreground_gate.js\\n"',
    '       "blob A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2 end", 0),',
    '  17: ("@@LOG /var/opt/public/oap/oap_1234/data/p96_health.log\\n" + big + "\\n@@LOG /var/opt/public/oap/oap_5678/data/p96_lights.log\\nlights ok", 0),',
    '}',
    'stop = int(sys.argv[2])',
    'for i in range(n):',
    '    if i == stop:',
    '        sys.stdout.write("@@P96 %d\\npartial line\\n" % i); break',
    '    out, code = answers.get(i, ("", 0))',
    '    sys.stdout.write("@@P96 %d\\n%s\\n@@P96END %d %d\\n" % (i, out, i, code))',
].join('\n'));

const py = [
    'import io, json, sys, zipfile',
    "sys.path.insert(0, 'tools')",
    'import support_zip as S',
    'a = json.loads(sys.argv[1])',
    'res = {"bad": S.read_only(), "worse": S.read_only([("x", "x", "rm -rf /"), ("y", "y", "systemctl restart hmi"), ("z", "z", "mgu-deploy status"), ("w", "w", "echo a > /etc/x")])}',
    'for stop in (99, 13):',
    '    text, cut = S.run_session("root@unit", 22, [sys.executable, a["fake"], a["sent"], str(stop)], False)',
    '    z = zipfile.ZipFile(io.BytesIO(S.build_zip(text, stop != 99)))',
    '    res[str(stop)] = {n: z.read(n).decode("utf-8") for n in z.namelist()}',
    'res["script"] = open(a["sent"]).read()',
    'print(json.dumps(res))',
].join('\n');
let r;
try {
    r = JSON.parse(cp.execFileSync(PY, ['-c', py, JSON.stringify({ fake, sent })], { cwd: ROOT, maxBuffer: 64 << 20 }).toString());
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}

// only reading commands go to the unit; a command that writes, restarts or calls mgu-deploy is refused
assert.deepStrictEqual(r.bad, []);
assert.strictEqual(r.worse.length, 4, 'rm, systemctl restart, mgu-deploy and > are all refused');
assert.ok(!/mgu-deploy|\brm\b|restart/.test(r.script.replace(/^t\(\).*$/m, '')), 'nothing but reading in what was sent');
console.log('ok   only reading commands are sent, mgu-deploy never');
// the Store's install error, cut short on its screen, is taken whole from the journal (F425)
assert.ok(/installPackage\|AppManager\|nothing is installed/.test(r.script), 'the Store install errors are asked for');
// the message runs over many lines and the reason is in the last one (issues 3 and 12): that line is taken too
const storeGrep = new RegExp(/grep -i -E "(installPackage[^"]*)"/.exec(r.script)[1], 'i');
const message = ['[ 91.2] AppManager::installPackage(String: p96_hud) failed due to generateSomeipInterfaces::generateSomeipInterfaces({ userId: 12229,',
    '[ 91.2]   manifest: { proxies: [Object] } }) failed due to IFConfigGenerator::generate() Interface de.bmw.x.Y not found',
    '[ 91.3] wlan0: link up'];
assert.deepStrictEqual(message.map((l) => storeGrep.test(l)), [true, true, false], 'the line with the reason is taken, others are not');
console.log('ok   the Store\'s whole install error goes into the ZIP, its last line with the reason too');

const z = r['99'];
const s = z['SUMMARY.txt'];
const all = Object.keys(z).filter((n) => n !== 'SUMMARY.txt').map((n) => z[n]).join('\n');
// private data out
['WBA8E1C55JA123456', '192.168.1.20', '3c:a3:08:aa:bb:cc', 'owner@example.com', '48.137154', '11.576124', 'abcd1234secret',
    '5f3e2d1c', 'fe80::1c2b', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2'].forEach((p) => assert.ok(all.indexOf(p) < 0, p + ' left in the ZIP'));
['<VIN>', '<IP>', '<MAC>', '<EMAIL>', '<POS>', '<KEY>'].forEach((t) => assert.ok(all.indexOf(t) >= 0, t + ' put in its place'));
// what support needs stays
['1f2e3d4c-5b6a-4789-8abc-def012345678', '127.0.0.1', '12:34:56', '/var/opt/p96-renderd/current/foreground_gate.js', 'Linux mgu 4.14.0']
    .forEach((p) => assert.ok(all.indexOf(p) >= 0, p + ' kept'));
console.log('ok   VIN, MAC, IP, e-mail, position and keys removed; boot id, paths and times kept');

// a failed piece is MISSING, with its exit, never TAKEN; the summary says what MISSING means
assert.ok(/MISSING\s+system\/os-release\.txt .*exit 127, no output/.test(s), s);
assert.ok(/MISSING\s+system\/disk\.txt .*exit 1/.test(s));
assert.ok(/TAKEN\s+system\/boot-id\.txt/.test(s));
assert.ok(/says nothing about whether that part works/.test(s));
assert.ok(!('system/disk.txt' in z) && 'system/boot-id.txt' in z);
// the end marker is not in any piece, and a piece has no extra line at its end
assert.strictEqual(z['system/boot-id.txt'], '1f2e3d4c-5b6a-4789-8abc-def012345678');
assert.ok(all.indexOf('@@P96') < 0);
// logs: one file per app log, a big one keeps its newest 256 KB
const health = z['logs/p96_health-oap_1234.log'];
assert.ok(health && Buffer.byteLength(health) === 256 * 1024 && /NEWEST LINE$/.test(health), 'newest end of a big log');
assert.ok(/CUT\s+logs\/p96_health-oap_1234\.log .*newest 256 KB/.test(s));
assert.strictEqual(z['logs/p96_lights-oap_5678.log'], 'lights ok');
const size = Object.keys(z).reduce((n, k) => n + Buffer.byteLength(z[k]), 0);
assert.ok(size <= 4 * 1024 * 1024 + 8192, 'the ZIP stays within 4 MB');
console.log('ok   failed pieces MISSING, big logs cut to their newest end, ' + Object.keys(z).length + ' files');

// a session cut at its time keeps what came; the piece it was in is CUT, the rest MISSING with why
const c = r['13'];
assert.ok(/stopped at its 120 s/.test(c['SUMMARY.txt']));
assert.ok(/CUT\s+journal\/p96-renderd-hmi\.txt/.test(c['SUMMARY.txt']), c['SUMMARY.txt']);
assert.ok(/MISSING\s+journal\/hmi\.txt .*the session ended before it/.test(c['SUMMARY.txt']));
assert.ok('journal/p96-renderd.txt' in c);
console.log('ok   a cut session keeps what came and says what is missing');
