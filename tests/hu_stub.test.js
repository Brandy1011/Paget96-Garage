// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/tools/hu-stub.js, the emulator's app process (kit/tools/emu.js forks it): a built app (Video, as a preview
 * build) starts in it over IPC as emu.js runs it. It says its spec and values, the app's modules are read, its entry
 * screen opens, a setting from the panel is saved, the driver goes along only while one is known (T642, T748).
 *
 *   node tests/hu_stub.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP = 'p96_video';

let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip hu_stub.test.js: no python'); process.exit(0); }
// built as tools/build.py ships it (lib/ as garage_*.js), the way tools/emu.py lays the apps out for the emulator
const built = cp.execFileSync(PY, [path.join(ROOT, 'tools', 'build.py'), APP, '--preview-only'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 }).toString();
const DIST = (/offline preview in (.+?) \(NO SDK/.exec(built) || [])[1] || path.join(ROOT, 'dist', APP);

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'hustub-'));
const env = Object.assign({}, process.env, { MGU_EMU_CLOSED: '' });
delete env.MGU_RENDERD_SOCKET; delete env.MGU_RENDERD_FILE;
const ch = cp.fork(path.join(ROOT, 'kit', 'tools', 'hu-stub.js'), [DIST, data], { cwd: data, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
const got = [];
let err = '';
ch.stderr.on('data', (d) => { err += d; });
ch.on('message', (m) => got.push(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => {
    for (let k = 0; k < 600; k++) { const x = fn(); if (x) return x; await sleep(20); }
    throw new Error('never: ' + what + '\n' + got.filter((m) => m.t === 'log').map((m) => m.l + ' ' + m.s).slice(-15).join('\n') + err);
};
const last = (t) => got.filter((m) => m.t === t).slice(-1)[0];

(async () => {
    const spec = await until(() => last('spec'), 'spec');
    assert.strictEqual(spec.spec.id, APP);
    assert.ok(Array.isArray(spec.spec.settings) && spec.spec.settings.length, 'the settings schema');
    assert.ok(spec.values && typeof spec.values === 'object');
    assert.ok(!('driver' in spec), 'no driver known: none sent');
    await until(() => last('loaded'), 'loaded');
    const sc = await until(() => got.filter((m) => m.t === 'screens' && m.stack.length).slice(-1)[0], 'the entry screen opened');
    assert.strictEqual(sc.stack[0], spec.spec.screens[0].name);
    assert.ok(!got.some((m) => m.t === 'log' && m.l === 'error'), 'no error in the log:\n' + got.filter((m) => m.t === 'log' && m.l === 'error').map((m) => m.s).join('\n'));

    // a setting from the panel: told back and saved in the data folder
    const row = spec.spec.settings.filter((s) => s.type === 'choice' && (s.options || []).length > 1)[0];
    const to = row.options.map((o) => o[0]).filter((v) => v !== spec.values[row.key])[0];
    got.length = 0;
    ch.send({ t: 'set', k: row.key, v: to });
    const st = await until(() => last('settings'), 'settings after a set');
    assert.strictEqual(st.values[row.key], to);
    assert.ok(!('driver' in st));
    await until(() => { try { return JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))[row.key] === to; } catch (e) { return false; } }, 'saved');

    // a driver profile: along with the values from then on; none again: null once
    got.length = 0;
    ch.send({ t: 'driver', v: 'p2' });
    assert.strictEqual((await until(() => last('settings'), 'settings with a driver')).driver, 'p2');
    got.length = 0;
    ch.send({ t: 'set', k: row.key, v: spec.values[row.key] });
    assert.strictEqual((await until(() => last('settings'), 'settings after a set')).driver, 'p2');
    got.length = 0;
    ch.send({ t: 'driver', v: null });
    assert.strictEqual((await until(() => last('settings'), 'settings without a driver')).driver, null);

    // the HMI's back: the stack empties (the emulator shows its app picker)
    got.length = 0;
    ch.send({ t: 'hmi', a: 'home' });
    assert.deepStrictEqual((await until(() => last('screens'), 'screens after home')).stack, []);
    console.log('ok   hu-stub: spec, loaded, entry screen, a setting saved, the driver along, home');
})().then(() => console.log('all passed'), (e) => { console.error('FAIL ' + (e && e.stack || e)); process.exitCode = 1; })
    // the app's process goes first (its working folder is the data folder: Windows keeps it while it runs)
    .then(() => new Promise((res) => { ch.once('exit', res); ch.kill(); setTimeout(res, 3000); }))
    .then(() => { try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* the temp folder's own cleanup */ } });
