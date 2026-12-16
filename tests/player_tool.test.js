// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Store tool p96-player (player/prebuilt, listed in mgu-repo.json): every file is there and in git, the binary is the
 * one the sources build, the programs of others are the released ones, the sound service can not restart the head unit,
 * and Video asks for this version and looks for the files where the tool puts them.
 *   node tests/player_tool.test.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..'), PRE = path.join(ROOT, 'player', 'prebuilt');
let failed = 0;
function check(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + (e && e.message || e)); } }
const json = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const comp = json(PRE, 'component.json'), video = json(ROOT, 'apps', 'p96_video', 'app.json');
const unit = fs.readFileSync(path.join(PRE, 'p96-player-sound.service'), 'utf8');

check('the binary, the copies and the programs of others are what the sources say (prebuilt.py check)', () => {
    cp.execFileSync(process.platform === 'win32' ? 'python' : 'python3', [path.join(ROOT, 'player', 'tools', 'prebuilt.py'), 'check'], { stdio: 'pipe' });
});
check('component.json: every file is there and in git, the two programs executable', () => {
    assert.strictEqual(comp.id, 'p96-player'); assert.strictEqual(comp.kind, 'tool');
    comp.files.map((f) => f.path).concat(comp.units.map((u) => u.name)).forEach((f) => {
        assert.ok(fs.existsSync(path.join(PRE, f)), f);
        assert.notStrictEqual(cp.spawnSync('git', ['check-ignore', '-q', path.join(PRE, f)], { cwd: ROOT }).status, 0, f + ' is gitignored');
    });
    assert.deepStrictEqual(comp.files.filter((f) => f.mode === '0755').map((f) => f.path), ['p96-player', 'qjs']);
    const ls = cp.execFileSync('git', ['ls-files', '-s', 'player/prebuilt/p96-player', 'player/prebuilt/qjs'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
    assert.ok(ls.length === 2 && ls.every((l) => /^100755 /.test(l)), 'executable in git');
    assert.ok(!('crashNames' in comp) && !('mguProvides' in comp) && !('postInstall' in comp));
});
check('the repository lists it and Video requires this version', () => {
    const t = json(ROOT, 'mgu-repo.json').tools.filter((x) => x.id === 'p96-player')[0];
    assert.ok(t && t.path === 'player/prebuilt' && t.optional === true);
    assert.deepStrictEqual(t.mguHmi, video.mguHmi); assert.deepStrictEqual(comp.mguHmi, video.mguHmi);
    assert.strictEqual(video.requires['p96-player'], comp.version);
    assert.ok(fs.readFileSync(path.join(ROOT, 'player', 'src', 'p96.h'), 'utf8').indexOf('"' + comp.version + '"') > 0, 'the binary says the same version');
    assert.strictEqual(video.internet, true);
});
check('Video looks for the files where the tool puts them', () => {
    const src = fs.readFileSync(path.join(ROOT, 'apps', 'p96_video', 'main.js'), 'utf8');
    assert.ok(src.indexOf("'/var/opt/p96-player/current/'") > 0);
    ['p96-player', 'p96-ytdlp.py', 'cacert.pem'].forEach((f) => assert.ok(src.indexOf("HOME + '" + f + "'") > 0 && comp.files.some((x) => x.path === f), f));
});
check('the sound service: on recmgr\'s list, gives up with success, no core dump, small (F341, F220)', () => {
    assert.deepStrictEqual(comp.recmgr, ['p96-player-sound']);
    const exec = /^ExecStart=(.*)$/m.exec(unit)[1];
    assert.ok(/exit 0; fi/.test(exec) && !/exit 1/.test(exec) && !/^ExecStartPre=/m.test(unit));
    assert.ok(/exec \/var\/opt\/p96-player\/current\/p96-player --sound-service'$/.test(exec));
    assert.ok(/^LimitCORE=1$/m.test(unit) && /^CPUQuota=25%$/m.test(unit) && /^TasksMax=16$/m.test(unit) && /^RuntimeDirectory=p96-player$/m.test(unit));
});
check('the licenses of what it carries are in it', () => {
    const l = fs.readFileSync(path.join(PRE, 'LICENSE.third-party'), 'utf8'), n = fs.readFileSync(path.join(PRE, 'NOTICE'), 'utf8');
    ['GNU LESSER GENERAL PUBLIC LICENSE', 'Apache License', 'Fabrice Bellard', 'Jean-loup Gailly', 'yt-dlp', 'Mozilla'].forEach((w) => assert.ok(l.indexOf(w) >= 0, w));
    assert.ok(/FFmpeg 8\.1\.4/.test(n) && /quickjs-ng/.test(n));
});
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
