// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The record of starts and stops (kit/runtime/starts.js, T388, T418): the RAM copy tells a restart from a stop and from
 * a head unit start, a run that never said it ended shows as an unexpected end, the data copy keeps the list over a
 * head unit start, at most 30 runs; the kit's "Starts and stops" page lists them newest first.
 *
 *   node tests/kit_starts.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Starts, KINDS, KEEP, runText } = require(path.join(__dirname, '..', 'kit', 'runtime', 'starts'));
const kitpages = require(path.join(__dirname, '..', 'kit', 'runtime', 'kitpages'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-starts-'));
const data = path.join(root, 'data'), dataY = path.join(root, 'dataY'), ram = path.join(root, 'shm');
fs.mkdirSync(data); fs.mkdirSync(dataY);
let up = 0, t = 1e12;
const opts = () => ({ ramDir: ram, uptime: () => up, now: () => t, huUptime: () => 100 });
const wipeRam = () => { try { fs.readdirSync(ram).forEach((f) => fs.unlinkSync(path.join(ram, f))); fs.rmdirSync(ram); } catch (e) { /* none */ } };

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};

test('first start, a stop, started again, and a run that never said it ended', () => {
    let s = Starts.begin('p96_x', data, opts());
    assert.strictEqual(s.mine.kind, KINDS.first);
    s.reason('ENTRY_POINT');
    up = 125; s.end('stopped by MainApp'); s.end('exit code 0');
    assert.strictEqual(s.mine.end.why, 'stopped by MainApp', 'only the first end counts');
    assert.strictEqual(s.mine.end.run, 125);
    s = Starts.begin('p96_x', data, opts());
    assert.strictEqual(s.mine.kind, KINDS.again);
    // no end: killed
    s = Starts.begin('p96_x', data, opts());
    assert.strictEqual(s.mine.kind, KINDS.crash);
    const l = s.list();
    assert.deepStrictEqual(l.map((e) => e.n), [2, 1, 0], 'newest first');
    assert.strictEqual(l[2].reason, 'ENTRY_POINT');
});

test('a head unit start (RAM cleared): the data copy keeps the list, the last run ended with the head unit', () => {
    wipeRam();
    const s = Starts.begin('p96_x', data, opts());
    assert.strictEqual(s.mine.kind, KINDS.boot);
    const l = s.list();
    assert.strictEqual(l.length, 4);
    assert.ok(/head unit/.test(l[1].end.why), JSON.stringify(l[1]));
});

test('at most 30 runs; the newer copy wins when one write was cut', () => {
    let s;
    for (let i = 0; i < KEEP + 5; i++) { s = Starts.begin('p96_y', dataY, opts()); s.end('stopped by MainApp'); }
    assert.strictEqual(s.list().length, KEEP);
    fs.writeFileSync(path.join(dataY, 'starts.json'), '[{"n":0}]');     // an old data copy
    s = Starts.begin('p96_y', dataY, opts());
    assert.strictEqual(s.mine.n, KEEP + 5, 'numbered on from the RAM copy');
    fs.writeFileSync(path.join(ram, 'p96_y.json'), 'not json');
    s = Starts.begin('p96_y', dataY, opts());
    assert.strictEqual(s.mine.n, KEEP + 6, 'a broken RAM copy: the data copy');
});

test('a RAM folder that cannot be made: "started", nothing thrown', () => {
    const file = path.join(root, 'plain');
    fs.writeFileSync(file, 'x');
    const s = Starts.begin('p96_z', data, { ramDir: path.join(file, 'sub'), uptime: () => 1, now: () => t });
    assert.strictEqual(s.mine.kind, KINDS.unknown);
    s.end('stopped by SIGTERM');
    assert.strictEqual(s.list()[0].end.why, 'stopped by SIGTERM');
});

test('runText and the Starts and stops page', () => {
    assert.strictEqual(runText(45), '45 s');
    assert.strictEqual(runText(720), '12 min');
    assert.strictEqual(runText(3 * 3600 + 300), '3 h 05 min');
    const s = Starts.begin('p96_x', data, opts());
    const sheet = kitpages.startsSheet(s);
    const rows = sheet.rows();
    assert.strictEqual(rows.length, s.list().length);
    assert.strictEqual(rows[0].value, 'running now');
    assert.ok(rows.some((r) => r.color), 'the unexpected end is marked');
    const kr = kitpages.kitRows({ panic: { on: false }, saved: () => ({ history: () => [] }), starts: s });
    assert.deepStrictEqual(kr.rows().map((r) => r.label), ['Settings history', 'Starts and stops']);
    assert.deepStrictEqual(kitpages.kitRows({ panic: { on: false }, saved: () => null }).rows().map((r) => r.label), ['Settings history']);
});

try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* left in the temp folder */ }
console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
