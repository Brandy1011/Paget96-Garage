// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Store tool p96-renderd (renderer/prebuilt, listed in mgu-repo.json): it installs beside the Store's renderer
 * and idrive7-renderd without taking anything of theirs, every Garage app requires it, and the committed binary is the one
 * the sources build (renderer/tools/prebuilt.py check).
 *   node tests/renderer_tool.test.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRE = path.join(ROOT, 'renderer', 'prebuilt');
let failed = 0;
function check(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + (e && e.message || e)); } }
/** key = value lines of a renderer conf */
function conf(p) {
    const o = {};
    fs.readFileSync(p, 'utf8').split('\n').forEach((l) => { const m = /^\s*([a-z_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) o[m[1]] = m[2]; });
    return o;
}
const comp = JSON.parse(fs.readFileSync(path.join(PRE, 'component.json'), 'utf8'));
const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
const ours = conf(path.join(PRE, 'p96-renderd.conf'));
const theirs = conf(path.join(ROOT, 'renderer', 'mgu-render.conf'));
const unit = fs.readFileSync(path.join(PRE, 'p96-renderd.service'), 'utf8');

check('the binary and the copies match their sources (prebuilt.py check)', () => {
    cp.execFileSync('python3', [path.join(ROOT, 'renderer', 'tools', 'prebuilt.py'), 'check'], { stdio: 'pipe' });
});
check('component.json: a needed, removable tool for iDrive 7 (owner 2026-11-26 20:43), every file it names is there', () => {
    assert.strictEqual(comp.id, 'p96-renderd');
    assert.strictEqual(comp.kind, 'tool');
    assert.ok(/^\d+\.\d+\.\d+$/.test(comp.version));
    assert.strictEqual(comp.optional, false);
    assert.strictEqual(comp.uninstallable, true);
    assert.deepStrictEqual(comp.mguHmi, ['ID7', 'ID8']);
    // every file is in prebuilt/ and in git: the Store's repo source installs the folder as git has it (owner
    // 2026-12-03 22:07: "file garage_car.bin is missing" while it was gitignored there)
    comp.files.forEach((f) => {
        assert.ok(fs.existsSync(path.join(PRE, f.path)), f.path);
        const ign = require('child_process').spawnSync('git', ['check-ignore', '-q', path.join(PRE, f.path)], { cwd: ROOT });
        assert.notStrictEqual(ign.status, 0, f.path + ' is gitignored: the Store would not find it');
    });
    comp.units.forEach((u) => assert.ok(fs.existsSync(path.join(PRE, u.name)), u.name));
    // Windows has no executable bit on files: there git's own mode for the file says it
    const exe = process.platform === 'win32'
        ? /^100755 /.test(cp.execFileSync('git', ['ls-files', '-s', 'renderer/prebuilt/p96-renderd'], { cwd: ROOT, encoding: 'utf8' }))
        : (fs.statSync(path.join(PRE, 'p96-renderd')).mode & 0o111) !== 0;
    assert.strictEqual(exe, true, 'binary executable in git');
});
check('it changes nothing that is not its own: no drop-ins, no preload, no mount of its own', () => {
    ['dropins', 'activate', 'deactivate', 'preload'].forEach((k) => assert.ok(!(k in comp), k));
    // the whole-screen page (owner 2026-12-03 19:39, "nas renderer sve"): its template made at install, added at boot
    // into the Store renderer's widget copy, never a mount of its own; the page box stays the Store renderer's
    assert.deepStrictEqual(comp.postInstall, ['p96-renderd-hmi.sh', '--build']);
    assert.strictEqual(ours.embed, '1');
    assert.strictEqual(ours.embed_full_only, '1', 'the page box is never ours');
    const sh = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'systemd', 'p96-renderd-hmi.sh'), 'utf8');
    assert.ok(!/^\s*mount\b/m.test(sh), 'no mount of its own');
    assert.ok(/strikes/.test(sh) && /MAX=2/.test(sh), 'out after two unhealthy HMI starts');
    assert.ok(!ours.shared_path, 'never the community socket');
    assert.ok(!ours.bridge_path, 'never display-bridge\'s socket');
});
check('it does not claim to be "a renderer": the Store\'s renderer can never be removed because of it', () => {
    assert.ok(!comp.mguProvides);
    const t = (repo.tools || []).find((x) => x.id === 'p96-renderd');
    assert.ok(t, 'listed in mgu-repo.json');
    assert.ok(!t.provides && !t.mguProvides);
    assert.strictEqual(t.path, 'renderer/prebuilt');
    assert.strictEqual(t.optional, false);
});
check('every Garage app requires it at the tool\'s version, so the Store installs it with any app (owner 2026-11-26 20:44)', () => {
    fs.readdirSync(path.join(ROOT, 'apps')).forEach((id) => {
        const p = path.join(ROOT, 'apps', id, 'app.json');
        if (fs.existsSync(p)) assert.strictEqual((JSON.parse(fs.readFileSync(p, 'utf8')).requires || {})['p96-renderd'], comp.version, id);
    });
});
check('its own socket, ivi ids and touch table, none of the other renderers\'', () => {
    assert.strictEqual(ours.socket_path, '/run/p96-renderd/render.sock');
    assert.notStrictEqual(ours.socket_path, theirs.socket_path);
    ['/run/mgu-renderd/renderd.sock', '/run/mgu-render/render.sock'].forEach((s) => assert.notStrictEqual(ours.socket_path, s));
    assert.strictEqual(ours.layer_base, '0x50390000');
    assert.strictEqual(ours.touch_table, 'p96_render');
    assert.notStrictEqual(ours.touch_table, theirs.touch_table);
    assert.strictEqual(ours.touch_port, '30574');
    assert.notStrictEqual(ours.touch_port, theirs.touch_port);
    assert.ok(ours.foreground_gate.indexOf('/var/opt/p96-renderd/current/') >= 0);
});
check('popup watch in log mode (the car run reports which popups it sees)', () => {
    assert.strictEqual(ours.popup_watch, 'log');
});
check('the unit runs our binary with our conf and removes only our touch table', () => {
    assert.ok(/^ExecStart=\/bin\/sh -c '.*; exec \/var\/opt\/p96-renderd\/current\/p96-renderd -c \/var\/opt\/p96-renderd\/current\/p96-renderd\.conf'$/m.test(unit));
    assert.strictEqual((unit.match(/^ExecStart=/mg) || []).length, 1);
    assert.ok(unit.indexOf('RuntimeDirectory=p96-renderd') >= 0);
    assert.ok(/nft delete table ip p96_render\b/.test(unit));
    assert.ok(!/mgu_render|idrive7_render|mgu-render\b|idrive7-renderd/.test(unit.replace(/^#.*$/mg, '')));
    assert.ok(/StartLimitBurst=\d+/.test(unit), 'a failing renderer gives up');
});
// F341: a unit not on recmgr's restart list, or a crashing program not on the crash handler's, can restart the head
// unit. mgu-deploy 0.8 lists every service unit and every shipped ELF by itself; `recmgr` names them for a Store
// before that (names without ".service", into [Whitelist] and [WhitelistExitSuccess], read at boot).
check('both units are on recmgr\'s restart list, and the renderer never fails while it waits for the compositor (F341)', () => {
    const names = comp.units.map((u) => u.name).filter((n) => /\.service$/.test(n)).map((n) => n.replace(/\.service$/, ''));
    assert.deepStrictEqual((comp.recmgr || []).slice().sort(), names.sort());
    (comp.recmgr || []).forEach((n) => assert.ok(/^[A-Za-z0-9:._+@-]{1,255}$/.test(n), n));
    assert.ok(!('crashNames' in comp), 'crashNames would replace the Store\'s built-in names; the ELF is listed by itself');
    const exec = /^ExecStart=(.*)$/m.exec(unit)[1];
    assert.ok(!/exit 1/.test(exec) && !/^ExecStartPre=/m.test(unit), 'no failing exit before the renderer runs');
});
// F220: a crash of a helper on the head unit must not reach the crash handler as a core dump (RLIMIT_CORE 1 skips a
// piped core_pattern; 0 does not), and the renderer stays within 2 cores and a few tasks.
check('no core dump from either unit, the renderer within 2 cores and 48 tasks (F220)', () => {
    const hmi = fs.readFileSync(path.join(PRE, 'p96-renderd-hmi.service'), 'utf8');
    [unit, hmi].forEach((u) => assert.ok(/^LimitCORE=1$/m.test(u), 'LimitCORE=1'));
    assert.ok(/^CPUQuota=200%$/m.test(unit) && /^TasksMax=48$/m.test(unit));
    assert.ok(!/^Exec\w+=[-@:!]*\+/m.test(unit + hmi), 'no + command: it would run outside these limits');
});
// F331: the Store's deploy lays zz-mgu-deploy-limits.conf (20 starts in 600 s) over every tool unit, replacing
// StartLimitBurst=5; ExecStart counts its own starts. Its shell is run here as systemd would hand it to sh ($$ and %%
// unescaped), with the times file in a temporary folder and the binary replaced by a marker.
const sh = cp.spawnSync('sh', ['-c', 'exit 0']);
if (sh.error || sh.status !== 0) console.log('skip the start count: no sh here');
else check('the sixth start within 600 s ends with success at once, older and wrong times do not count (F331)', () => {
    const line = /^ExecStart=\/bin\/sh -c '(.*)'$/m.exec(unit)[1];
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-starts-'));
    const file = path.join(dir, 'starts').replace(/\\/g, '/');
    const script = line.replace(/\$\$/g, '$').replace(/%%/g, '%')
        .split('/run/p96-renderd.starts').join(file)
        .split('/run/wayland/wayland-0').join(file)                    // a file, not a socket: use -e below
        .replace('[ ! -S ', '[ ! -e ')
        .replace(/exec \/var\/opt\/p96-renderd\/current\/p96-renderd -c \S+/, 'echo RENDERER');
    const now = Math.floor(Date.now() / 1000);
    function run(times) {
        fs.writeFileSync(file, times.join(' ') + '\n');
        const r = cp.spawnSync('sh', ['-c', script], { encoding: 'utf8' });
        return { status: r.status, out: r.stdout, kept: fs.readFileSync(file, 'utf8').trim().split(/\s+/).filter(Boolean) };
    }
    try {
        let r = run([]);
        assert.strictEqual(r.status, 0); assert.ok(/RENDERER/.test(r.out), 'the first start runs the renderer');
        assert.strictEqual(r.kept.length, 1);
        r = run([now - 500, now - 400, now - 300, now - 200]);
        assert.ok(/RENDERER/.test(r.out), 'the fifth start within 600 s still runs it');
        assert.strictEqual(r.kept.length, 5);
        r = run([now - 500, now - 400, now - 300, now - 200, now - 100]);
        assert.strictEqual(r.status, 0, 'success, so Restart=on-failure does not start it again');
        assert.ok(!/RENDERER/.test(r.out) && /stops trying/.test(r.out), 'the sixth gives up: ' + r.out);
        r = run([now - 900, now - 700, now - 300, now - 200, now - 100]);
        assert.ok(/RENDERER/.test(r.out), 'starts older than 600 s do not count');
        assert.strictEqual(r.kept.length, 4, 'and are dropped from the file');
        r = run([now + 5000, now + 4000, now + 3000, now + 2000, now + 1000, 'x1', '']);
        assert.ok(/RENDERER/.test(r.out), 'times ahead of the clock (it went back) and junk do not count');
        assert.strictEqual(r.kept.length, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
// T294: tools/status.sh, run by hand on the unit, only reads: it names every renderer socket and says who holds each
check('the status script only reads and names every renderer socket (T294)', () => {
    const p = path.join(ROOT, 'renderer', 'tools', 'status.sh');
    const src = fs.readFileSync(p, 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.ok(!/systemctl\s+(start|stop|restart|reload|kill|enable|disable|mask|reset-failed)/.test(code), 'no systemctl that changes a unit');
    assert.ok(!/\b(touch|rm|mv|cp|mkdir|kill|pkill|nft|mount|umount|tee|truncate)\s/.test(code), 'no command that writes or stops');
    assert.ok(!/>\s*[^&\s/]/.test(code.replace(/2>\/dev\/null|>\/dev\/null/g, '')), 'no redirect into a file');
    [ours.socket_path, theirs.socket_path || '/run/mgu-render/render.sock', '/run/mgu-renderd/renderd.sock', '@mgu-renderd-ccu']
        .forEach((s) => assert.ok(src.includes(s), s));
    assert.ok(/stats-log/.test(src) && /GL: /.test(src) && /llvmpipe/.test(src), 'stats switch, GL line, software GL');
    if (sh.status === 0) {
        const r = cp.spawnSync('sh', ['-n', p], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr);
    }
});
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
