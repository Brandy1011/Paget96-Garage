// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Speed work on a running app (kit/runtime/perf.js, T434): a perf line each minute with the CPU share and memory, a CPU
 * profile and a memory report only on SIGUSR2, the last three kept, one recording at a time, never a throw.
 *
 *   node tests/kit_perf.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const perf = require(path.join(__dirname, '..', 'kit', 'runtime', 'perf'));

let failed = 0, count = 0;
const pending = [];
const test = (name, fn) => {
    count++;
    pending.push(Promise.resolve().then(fn).then(() => console.log('ok   ' + name), (e) => { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }));
};

function fakeProc() {
    const p = new EventEmitter();
    let cpu = { user: 0, system: 0 };
    p.burn = (u, s) => { cpu = { user: cpu.user + u, system: cpu.system + s }; };
    p.cpuUsage = (prev) => (prev ? { user: cpu.user - prev.user, system: cpu.system - prev.system } : { user: cpu.user, system: cpu.system });
    p.memoryUsage = () => ({ rss: 100 * 1048576, heapUsed: 20 * 1048576, heapTotal: 30 * 1048576, external: 5 * 1048576 });
    p.uptime = () => 42;
    return p;
}
function timers() {
    const t = { intervals: [], timeouts: [] };
    t.setInterval = (fn, ms) => { const h = { fn, ms }; t.intervals.push(h); return h; };
    t.clearInterval = (h) => { t.intervals = t.intervals.filter((x) => x !== h); };
    t.setTimeout = (fn, ms) => { const h = { fn, ms }; t.timeouts.push(h); return h; };
    t.clearTimeout = (h) => { t.timeouts = t.timeouts.filter((x) => x !== h); };
    return t;
}
function fakeInspector(opts) {
    const posted = [];
    class Session {
        connect() { if (opts && opts.noConnect) throw new Error('no inspector here'); }
        disconnect() { posted.push('disconnect'); }
        post(m, cb) { posted.push(m); setImmediate(() => cb(null, m === 'Profiler.stop' ? { profile: { nodes: [], startTime: 0, endTime: 1 } } : {})); }
    }
    return { Session, posted };
}
const flush = () => new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r))));

test('one perf line a minute: the CPU share of that minute and the memory', () => {
    const proc = fakeProc(), tm = timers(), lines = [];
    let t = 0;
    const p = perf.start(Object.assign({ proc, dataDir: os.tmpdir(), note: (l, m) => lines.push(l + ' ' + m), now: () => t, inspector: null }, tm));
    assert.strictEqual(tm.intervals.length, 1);
    assert.strictEqual(tm.intervals[0].ms, 60000);
    proc.burn(4.5e6, 1.5e6);            // 6 s of CPU in 60 s: 10 %
    t = 60000; tm.intervals[0].fn();
    assert.ok(/^INFO perf: cpu 10% \(user 4500 ms, system 1500 ms in 60 s\), rss 100 MB, heap 20\/30 MB, outside JS 5 MB$/.test(lines[0]), lines[0]);
    t = 120000; tm.intervals[0].fn();   // an idle minute
    assert.ok(/perf: cpu 0%/.test(lines[1]), lines[1]);
    p.stop();
    assert.strictEqual(tm.intervals.length, 0);
    assert.strictEqual(proc.listenerCount('SIGUSR2'), 0);
});

test('a memory reader that throws gives one line, never a throw', () => {
    const proc = fakeProc(), tm = timers(), lines = [];
    proc.memoryUsage = () => { throw new Error('gone'); };
    perf.start(Object.assign({ proc, dataDir: os.tmpdir(), note: (l, m) => lines.push(l + ' ' + m), inspector: null }, tm));
    tm.intervals[0].fn();
    assert.ok(/^WARN perf: no numbers \(gone\)$/.test(lines[0]), lines[0]);
});

test('nothing records until SIGUSR2; then 60 s into a .cpuprofile and a memory report; one at a time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-perf-'));
    const proc = fakeProc(), tm = timers(), lines = [], insp = fakeInspector();
    const p = perf.start(Object.assign({ proc, dataDir: dir, note: (l, m) => lines.push(l + ' ' + m), now: () => Date.UTC(2026, 11, 16, 12), inspector: insp }, tm));
    assert.deepStrictEqual(insp.posted, [], 'no profiler before a signal');
    proc.emit('SIGUSR2');
    await flush();
    assert.ok(p.recording());
    assert.deepStrictEqual(insp.posted, ['Profiler.enable', 'Profiler.start']);
    assert.strictEqual(tm.timeouts[0].ms, 60000);
    proc.emit('SIGUSR2');
    assert.ok(lines.some((l) => /already recording/.test(l)));
    tm.timeouts[0].fn();
    await flush();
    assert.ok(!p.recording());
    const names = fs.readdirSync(dir).sort();
    assert.strictEqual(names.length, 2, names.join());
    assert.ok(/^perf-\d{8}-\d{6}\.cpuprofile$/.test(names[0]), names[0]);
    const rep = JSON.parse(fs.readFileSync(path.join(dir, names[1]), 'utf8'));
    assert.strictEqual(rep.seconds, 60);
    assert.strictEqual(rep.after.rss, 100);
    assert.ok(insp.posted.indexOf('disconnect') >= 0, 'the session is closed');
    assert.ok(lines.some((l) => /CPU profile written/.test(l)));
    p.stop();
});

test('the last three profiles and reports are kept', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-perf-'));
    ['01', '02', '03', '04', '05'].forEach((n) => { fs.writeFileSync(path.join(dir, 'perf-20261216-0000' + n + '.cpuprofile'), '{}'); fs.writeFileSync(path.join(dir, 'perf-20261216-0000' + n + '.json'), '{}'); });
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    perf.prune(dir, 'perf-', '.cpuprofile', perf.KEEP);
    perf.prune(dir, 'perf-', '.json', perf.KEEP);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['perf-20261216-000003.cpuprofile', 'perf-20261216-000003.json', 'perf-20261216-000004.cpuprofile',
        'perf-20261216-000004.json', 'perf-20261216-000005.cpuprofile', 'perf-20261216-000005.json', 'settings.json']);
});

test('a Node without an inspector, or one that refuses, says so in one line', () => {
    const lines = [];
    const a = perf.start(Object.assign({ proc: fakeProc(), dataDir: os.tmpdir(), note: (l, m) => lines.push(l + ' ' + m), inspector: null }, timers()));
    a.onSignal();
    const b = perf.start(Object.assign({ proc: fakeProc(), dataDir: os.tmpdir(), note: (l, m) => lines.push(l + ' ' + m), inspector: fakeInspector({ noConnect: true }) }, timers()));
    b.onSignal();
    assert.ok(/no inspector/.test(lines[0]), lines[0]);
    assert.ok(/no CPU profile \(no inspector here\)/.test(lines[1]), lines[1]);
    assert.ok(!b.recording());
});

test('the runtime starts it', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'mgu.js'), 'utf8');
    assert.ok(/require\('\.\/perf'\)\.start\(\{ proc: process, dataDir: DATA_DIR/.test(src));
});

Promise.all(pending).then(() => {
    console.log((count - failed) + '/' + count + ' passed');
    process.exit(failed ? 1 : 0);
});
