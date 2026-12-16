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
    assert.ok(/^Done before: 16 Dec 2026 at 75.000 km, 2 times in all\.$/.test(M.doneLine(log, 'air', 'metric')), M.doneLine(log, 'air', 'metric'));
    assert.ok(/^Done before: \d+ \w{3} 2026 at 50.000 km\.$/.test(M.doneLine(log, 'oil', 'metric')), M.doneLine(log, 'oil', 'metric'));
    assert.strictEqual(M.doneLine(log, 'coolant'), null);
    assert.strictEqual(M.doneLine(undefined, 'air'), null);
});

console.log(n - failed + ' of ' + n + ' passed');
if (failed) process.exitCode = 1;
