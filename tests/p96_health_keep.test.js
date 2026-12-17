// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's own file and maintenance log (I171, T231): every save leaves the one before as .bak, a file that cannot be
 * read is moved aside and never written over, Health goes on from the .bak; the log keeps at most 500 entries. Plain
 * node, Node 8 compatible:
 *
 *   node tests/p96_health_keep.test.js
 */
const assert = require('assert');
const path = require('path');
const Keep = require(path.join(__dirname, '..', 'apps', 'p96_health', 'keep'));
const M = require(path.join(__dirname, '..', 'apps', 'p96_health', 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

/** A stand-in for fs: files maps a path to its text. */
function fakeFs(files) {
    const no = (p) => { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; throw e; };
    return {
        files: files,
        readFileSync: (p) => (Object.prototype.hasOwnProperty.call(files, p) ? files[p] : no(p)),
        writeFileSync: (p, s) => { files[p] = String(s); },
        statSync: (p) => (Object.prototype.hasOwnProperty.call(files, p) ? {} : no(p)),
        unlinkSync: (p) => { if (!Object.prototype.hasOwnProperty.call(files, p)) no(p); delete files[p]; },
        renameSync: (a, b) => { if (!Object.prototype.hasOwnProperty.call(files, a)) no(a); files[b] = files[a]; delete files[a]; },
    };
}
const F = '/data/health.json', T0 = Date.UTC(2026, 11, 16, 10, 0, 0);

t('a whole file is read as it is', () => {
    const fs = fakeFs({ [F]: '{"km":100}' });
    const k = Keep.load(fs, F, T0);
    assert.deepStrictEqual(k, { data: { km: 100 }, from: 'file', damaged: null });
});
t('a save keeps the one before as .bak', () => {
    const fs = fakeFs({ [F]: '{"km":100}' });
    Keep.write(fs, F, '{"km":120}');
    assert.strictEqual(fs.files[F], '{"km":120}');
    assert.strictEqual(fs.files[F + '.bak'], '{"km":100}');
    Keep.write(fs, F, '{"km":130}');
    assert.strictEqual(fs.files[F + '.bak'], '{"km":120}');
    assert.ok(!(F + '.tmp' in fs.files));
});
t('the first save makes no .bak', () => {
    const fs = fakeFs({});
    Keep.write(fs, F, '{"km":1}');
    assert.deepStrictEqual(Object.keys(fs.files), [F]);
});
t('a damaged file is moved aside, never written over, and Health goes on from the .bak', () => {
    const fs = fakeFs({ [F]: '{"km":1', [F + '.bak']: '{"km":90}' });
    const k = Keep.load(fs, F, T0);
    assert.deepStrictEqual(k.data, { km: 90 });
    assert.strictEqual(k.from, 'bak');
    assert.strictEqual(k.damaged, F + '.damaged-2026-12-16T10-00-00-000Z');
    assert.strictEqual(fs.files[k.damaged], '{"km":1', 'kept as it was');
    // the next save does not touch it, and the .bak it came from becomes the .bak again
    Keep.write(fs, F, '{"km":91}');
    assert.strictEqual(fs.files[k.damaged], '{"km":1');
    assert.strictEqual(fs.files[F], '{"km":91}');
});
t('a file that is not an object counts as damaged; neither whole: empty', () => {
    const fs = fakeFs({ [F]: '[1,2]', [F + '.bak']: 'null' });
    const k = Keep.load(fs, F, T0);
    assert.strictEqual(k.data, null); assert.strictEqual(k.from, null); assert.ok(k.damaged);
});
t('a save that stopped between its two renames: the .bak is read', () => {
    const fs = fakeFs({ [F + '.bak']: '{"km":50}', [F + '.tmp']: '{"km":5' });
    const k = Keep.load(fs, F, T0);
    assert.deepStrictEqual([k.data, k.from, k.damaged], [{ km: 50 }, 'bak', null]);
});
t('first start: nothing at all', () => {
    assert.deepStrictEqual(Keep.load(fakeFs({}), F, T0), { data: null, from: null, damaged: null });
});
t('the maintenance log keeps the newest 500', () => {
    let log;
    for (let i = 0; i < 510; i++) log = M.logDone(log, { key: 'air', km: i * 10, t: T0 + i });
    assert.strictEqual(log.length, M.LOG_MAX); assert.strictEqual(M.LOG_MAX, 500);
    assert.strictEqual(log[0].km, 100, 'the oldest went first');
    assert.strictEqual(M.logDone({ bad: 1 }, { key: 'oil', km: 1, t: T0 }).length, 1, 'anything else counts as empty');
    assert.strictEqual(M.logDone([null, { key: 3 }], { key: 'oil', km: 1, t: T0 }).length, 1, 'odd entries dropped');
});
t('the line for one item', () => {
    const log = [{ key: 'air', km: 45000, t: T0 - 400 * 86400000 }, { key: 'oil', km: 50000, t: T0 - 10 * 86400000 }, { key: 'air', km: 75000, t: T0 }];
    assert.ok(/^Done before: 16 Dec 2026 at 75.000 km counted by Health, 2 times in all\.$/.test(M.doneLine(log, 'air', 'metric')), M.doneLine(log, 'air', 'metric'));
    assert.ok(/^Done before: \d+ \w{3} 2026 at 50.000 km counted by Health\.$/.test(M.doneLine(log, 'oil', 'metric')), M.doneLine(log, 'oil', 'metric'));
    assert.strictEqual(M.doneLine(log, 'coolant'), null);
    assert.strictEqual(M.doneLine(undefined, 'air'), null);
    // the car's odometer, when it was read at the time, wins over Health's own count (T269)
    assert.ok(/at 48.212 km on the odometer\.$/.test(M.doneLine([{ key: 'oil', km: 300, odo: 48212, t: T0 }], 'oil', 'metric')));
});

// the odometer and the modifications (I201, T269)
t('the odometer reply, OBD 01 A6', () => {
    assert.strictEqual(M.parseOdometer([0x41, 0xA6, 0x00, 0x07, 0x5B, 0x4D]), 48212.5);
    assert.strictEqual(M.parseOdometer([0x7F, 0x01, 0x12]), null, 'a refusal is no value');
    assert.strictEqual(M.parseOdometer([0x41, 0xA6, 0x00, 0x07]), null, 'a short reply is no value');
    assert.strictEqual(M.parseOdometer([0x41, 0x01, 0, 0, 0, 1]), null, 'another PID');
    assert.strictEqual(M.parseOdometer([0x41, 0xA6, 0, 0, 0, 0]), null, '0 km is not a car');
    assert.strictEqual(M.parseOdometer([0x41, 0xA6, 0xFF, 0xFF, 0xFF, 0xFF]), null, 'the top of the range is not a distance');
    assert.strictEqual(M.parseOdometer(null), null);
});
t('the odometer line says its source and quality, never a made-up value', () => {
    const now = T0;
    let r = M.odoReading({ km: 48212, at: now - 30000, counted: 100 }, 100, null, now, 'metric');
    assert.strictEqual(r.quality, 'live'); assert.strictEqual(r.source, 'car'); assert.ok(/48.212 km, from the car$/.test(r.text), r.text);
    r = M.odoReading({ km: 48212, at: now - 2 * 3600000, counted: 100 }, 160, null, now, 'metric');
    assert.strictEqual(r.quality, 'stale'); assert.strictEqual(r.source, 'car + counted');
    assert.ok(/about 48.272 km: the car's 48.212 km 2 h ago plus the km Health counted since$/.test(r.text), r.text);
    r = M.odoReading({ km: 48212, at: now - 600000, counted: 100 }, 50, null, now, 'metric');
    assert.strictEqual(r.source, 'car', 'a count that went back is not added'); assert.ok(/from the car 10 min ago$/.test(r.text), r.text);
    assert.strictEqual(M.odoReading(null, 5, 'unsupported', now).quality, 'unsupported');
    assert.strictEqual(M.odoReading(null, 5, 'error', now).quality, 'error');
    r = M.odoReading(null, 5, null, now);
    assert.strictEqual(r.quality, 'none'); assert.strictEqual(r.text, 'Odometer: --');
    assert.strictEqual(M.ODO_REFUSED, 3, 'three refusals and it is not asked again until restart');
    // the source named (I313, T380)
    assert.ok(/48.212 km, from the cluster$/.test(M.odoReading({ km: 48212, at: now - 1000, counted: 0, src: 'cluster' }, 0, null, now, 'metric').text));
    assert.ok(/48.212 km, from the engine unit$/.test(M.odoReading({ km: 48212, at: now - 1000, counted: 0, src: 'engine' }, 0, null, now, 'metric').text));
});
t('the cluster odometer, 22 D122, and the order the sources are asked in (I313, T380)', () => {
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x22, 0x00, 0x00, 0xBC, 0x54]), 48212);
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x22, 0x00, 0xFF, 0xFF, 0xFF]), null, 'FFFFFF is no value');
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x22, 0xFF, 0xFF, 0xFF, 0xFF]), null, 'FFFFFFFF is no value');
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x22, 0x00, 0x00, 0xBC]), null, 'a short reply is no value');
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x22, 0x00, 0x00, 0xBC, 0x54, 0x00]), null, 'a reply of another length is no value');
    assert.strictEqual(M.parseClusterOdometer([0x62, 0xD1, 0x0D, 0x00, 0x00, 0xBC, 0x54]), null, 'another identifier');
    assert.strictEqual(M.parseClusterOdometer([0x7F, 0x22, 0x31]), null);
    assert.deepStrictEqual(M.odoOrder(null), ['cluster', 'engine']);
    assert.deepStrictEqual(M.odoOrder('engine'), ['engine', 'cluster'], 'the one that answered first');
    assert.deepStrictEqual(M.odoOrder('cluster'), ['cluster', 'engine']);
});
t('modifications: the log, what is fitted now, one line', () => {
    let log;
    log = M.logMod(log, { name: 'Exhaust', on: true, t: T0 - 3 * 86400000, km: 10 });
    log = M.logMod(log, { name: 'Intake', on: true, t: T0 - 2 * 86400000, km: 20, odo: 48000 });
    log = M.logMod(log, { name: 'Exhaust', on: false, t: T0 - 86400000, km: 30 });
    assert.deepStrictEqual(M.modsFitted(log), ['Intake']);
    log = M.logMod(log, { name: 'Exhaust', on: true, t: T0, km: 40 });
    assert.deepStrictEqual(M.modsFitted(log), ['Intake', 'Exhaust'], 'fitted again comes last');
    assert.deepStrictEqual(M.modsFitted({ bad: 1 }), []);
    assert.strictEqual(M.logMod([null, { name: 3 }], { name: 'Wheels', on: true, t: T0 }).length, 1, 'odd entries dropped');
    let big;
    for (let i = 0; i < 510; i++) big = M.logMod(big, { name: 'Wheels', on: i % 2 === 0, t: T0 + i });
    assert.strictEqual(big.length, M.LOG_MAX);
    assert.ok(/^Intake fitted \d+ \w{3} 2026 at 48.000 km on the odometer$/.test(M.modLine(log[1], 'metric')), M.modLine(log[1], 'metric'));
    assert.ok(/^Exhaust removed \d+ \w{3} 2026 at 30 km counted by Health$/.test(M.modLine(log[2], 'metric')), M.modLine(log[2], 'metric'));
    assert.ok(M.MODS.length >= 10 && M.MODS.indexOf('Exhaust') >= 0);
});

// a baseline and only what differs from it (I266, T344)
t('baseline: the snapshot, then deviations only, the worst first', () => {
    const S0 = { at: T0, score: { value: 92 }, battery: { rest: 12.62 },
        units: [{ addr: 0x12, dtcs: [{ code: '120408', mem: 'fault' }, { code: 'AAAAAA', mem: 'info' }] }, { addr: 0x40, dtcs: [{ code: '801C20', mem: 'fault' }] }, { addr: 0x29, dtcs: [] }],
        service: [{ id: 1, name: 'Engine oil', color: 'ok', left: '9 000 km left' }, { id: 2, name: 'Brake fluid', color: 'ok', left: '20 months left' }] };
    const b = M.baselineOf(S0, T0);
    assert.deepStrictEqual(b.units, [0x12, 0x29, 0x40]);
    assert.deepStrictEqual(b.faults, ['18|120408|fault', '64|801C20|fault'], 'info memory notes are not faults');
    assert.strictEqual(b.score, 92); assert.strictEqual(b.rest, 12.62);
    assert.deepStrictEqual(M.baselineDiff(b, S0), [], 'nothing differs from itself');
    // later: the score down 6, a new fault, 801C20 gone from a unit that answered, the brakes unit quiet, the
    // voltage 0.3 V lower, the oil now due soon
    const S1 = { at: T0 + 86400000, score: { value: 86 }, battery: { rest: 12.32 },
        units: [{ addr: 0x12, dtcs: [{ code: '120408', mem: 'fault' }, { code: '2A8200', mem: 'fault' }] }, { addr: 0x40, dtcs: [] }],
        service: [{ id: 1, name: 'Engine oil', color: 'warm', left: '900 km left' }, { id: 2, name: 'Brake fluid', color: 'ok', left: '19 months left' }] };
    const d = M.baselineDiff(b, S1), texts = d.map((x) => x.kind + ' ' + x.text);
    assert.strictEqual(d[0].kind, 'bad'); assert.ok(/^New fault in .+: 2A8200$/.test(d[0].text), d[0].text);
    assert.ok(texts.some((x) => /^warm Score 92 then, 86 now$/.test(x)), texts.join(' | '));
    assert.ok(texts.some((x) => /^ok Gone from .+: 801C20$/.test(x)), texts.join(' | '));
    assert.ok(texts.some((x) => /^warm .+ did not answer this time$/.test(x)), texts.join(' | '));
    assert.ok(texts.some((x) => x === 'warm Resting voltage 12.62 V then, 12.32 V now'), texts.join(' | '));
    assert.ok(texts.some((x) => x === 'warm Engine oil: 900 km left'), texts.join(' | '));
    assert.ok(!texts.some((x) => /Brake fluid/.test(x)), 'an item still fine is no deviation');
    // a fault of a unit that did not answer is never gone
    const S2 = Object.assign({}, S0, { units: [S0.units[0], S0.units[2]] });
    assert.ok(!M.baselineDiff(b, S2).some((x) => /801C20/.test(x.text)));
    // small moves are no deviation; no scan yet says nothing about faults or units
    const S3 = { at: T0, score: { value: 90 }, battery: { rest: 12.5 }, units: null, service: S0.service };
    assert.deepStrictEqual(M.baselineDiff(b, S3), []);
    assert.deepStrictEqual(M.baselineDiff(null, S1), []);
});

t('a save is flushed to the disk before it replaces the file (T732, F402)', () => {
    const fs = fakeFs({ [F]: '{"km":1}' }), done = [];
    const fds = {};
    let next = 3;
    fs.openSync = (p) => { const fd = next++; fds[fd] = { p: p, text: '' }; fs.files[p] = ''; return fd; };
    fs.writeSync = (fd, buf, at, len) => { fds[fd].text += buf.slice(at, at + len).toString('utf8'); return len; };
    fs.fsyncSync = (fd) => { done.push('fsync ' + (fds[fd] ? 'file' : 'dir')); };
    fs.closeSync = (fd) => { if (fds[fd]) { fs.files[fds[fd].p] = fds[fd].text; delete fds[fd]; } };
    const rename = fs.renameSync;
    fs.renameSync = (a, b) => { done.push('rename ' + path.basename(b)); rename(a, b); };
    Keep.write(fs, F, '{"km":2}');
    assert.strictEqual(fs.files[F], '{"km":2}');
    assert.strictEqual(fs.files[F + '.bak'], '{"km":1}');
    assert.strictEqual(done[0], 'fsync file', 'the new text is on the disk before any rename: ' + done.join(', '));
    assert.deepStrictEqual(Object.keys(fs.files).filter((k) => /tmp$/.test(k)), []);
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exitCode = 1;
