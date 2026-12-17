// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * emu.js: the driver profile picked on the emulator page goes to the app (T751): kit/tools/emu.js runs an app,
 * a page sends {t:'driver', v}, the app (hu-stub.js) takes it and says it back with its settings; "none" again
 * as null; a pick stays for the next app started. Skipped without python or a WebSocket client in Node.
 */
const assert = require('assert');
const path = require('path');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const { spawn } = cp;

const ROOT = path.join(__dirname, '..');
const APP = 'p96_video';
const PORT = 18000 + (process.pid % 2000);

if (typeof WebSocket !== 'function') { console.log('skip emu-driver: no WebSocket in this Node'); process.exit(0); }

let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip emu-driver: no python'); process.exit(0); }
// the emulator as tools/emu.py lays it out (this repository's kit, the apps with lib/ as garage_*.js, an SDK stub)
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'emudrv-'));
cp.execFileSync(PY, [path.join(ROOT, 'tools', 'emu.py'), ROOT, path.join(DIR, 'emu'), '--setup-only'], { cwd: ROOT, stdio: 'ignore', timeout: 300000 });
const EMU = path.join(DIR, 'emu');
const emu = spawn(process.execPath, [path.join(EMU, 'kit', 'tools', 'emu.js'), APP, '--port', String(PORT)], { cwd: EMU, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
emu.stdout.on('data', (d) => { out += d; });
emu.stderr.on('data', (d) => { out += d; });
const end = (code, why) => {
    try { emu.kill(); } catch (e) { /* gone */ }
    setTimeout(() => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { /* in use */ } }, 300).unref();
    if (why) console.error(why + '\n' + out.slice(-3000)); process.exitCode = code; setTimeout(() => process.exit(code), 600);
};
const guard = setTimeout(() => end(1, 'emu-driver: timed out'), 90000);

const got = [];
const waiters = [];
const until = (test, what) => new Promise((res, rej) => {
    const hit = got.find(test);
    if (hit) { res(hit); return; }
    waiters.push({ test, res, what });
    setTimeout(() => rej(new Error('emu-driver: no ' + what)), 60000);
});

function connect(tries) {
    const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws');
    ws.onerror = () => { if (tries > 0) setTimeout(() => connect(tries - 1), 300); };
    ws.onopen = () => run(ws).then(() => { clearTimeout(guard); console.log('ok   emu: the picked driver to the app, none again, kept for a restart'); console.log('all passed'); end(0); },
        (e) => end(1, String(e && e.stack || e)));
    ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        const m = JSON.parse(ev.data);
        if (m.t === 'status' && m.s === 'build-error') end(1, 'emu-driver: the build failed: ' + m.text);
        got.push(m);
        for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].test(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    };
}

async function run(ws) {
    const send = (m) => ws.send(JSON.stringify(m));
    await until((m) => m.t === 'spec', 'spec');
    got.length = 0;
    send({ t: 'driver', v: 'p2' });
    assert.strictEqual((await until((m) => m.t === 'settings' && 'driver' in m, 'settings with a driver')).driver, 'p2');
    got.length = 0;
    send({ t: 'driver', v: null });
    assert.strictEqual((await until((m) => m.t === 'settings' && 'driver' in m, 'settings without a driver')).driver, null);
    // a pick stays for the next app started: a restart's spec carries it
    send({ t: 'driver', v: 'p3' });
    await until((m) => m.t === 'settings' && m.driver === 'p3', 'settings with p3');
    got.length = 0;
    send({ t: 'restart' });
    await until((m) => m.t === 'status' && m.s === 'starting', 'a restart');
    assert.strictEqual((await until((m) => (m.t === 'settings' || m.t === 'spec') && m.driver === 'p3', 'the driver after a restart')).driver, 'p3');
}

setTimeout(() => connect(100), 300);
