// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Log viewer (kit/runtime/logview.js, T357) and the hidden support sheet (T452, support.js): a log read in 64 KB
 * windows from its end, errors red, Issues only with their stack lines, Older, a log not readable here says why, the
 * Info page; the car's last raw replies with their age; five taps within 3 s open the support sheet; the runtime
 * wires both.
 *
 *   node tests/kit_logview.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const LV = require(path.join(RT, 'logview'));
const support = require(path.join(RT, 'support'));
const { Recorder } = require(path.join(RT, 'record'));
const themes = require(path.join(RT, 'themes'));

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const T = themes.theme();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-logview-'));
const ln = (i, lvl, msg) => '2026-12-16T10:' + String(Math.floor(i / 60) % 60).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0') + '.000Z ' + lvl + ' ' + msg;

// a log of 3000 lines (more than 64 KB), an error with a stack near its end
const lines = [];
for (let i = 0; i < 3000; i++) lines.push(ln(i, 'INFO', 'line ' + i + ' ' + 'x'.repeat(30)));
lines.push(ln(3000, 'ERROR', 'boom WBA12345678901234'), '    at f (/data/apps/x/main.js:120:7)', '    at g (/data/apps/x/model.js:40:2)');
lines.push(ln(3001, 'WARN', 'slow'), ln(3002, 'INFO', 'last line'));
const LOG = path.join(dir, 'p96_x.log');
fs.writeFileSync(LOG, lines.join('\n') + '\n');

function draw(sh) { const r = new Recorder(1600, 520); return { r, targets: sh.draw(r, T) || [] }; }

test('a window of 64 KB from the end, whole lines only; the window before ends where it began', () => {
    const w = LV.readWindow(LOG);
    assert.ok(w.start > 0, 'the file is longer than a window');
    assert.strictEqual(w.lines[w.lines.length - 1], ln(3002, 'INFO', 'last line'));
    assert.ok(Buffer.byteLength(w.lines.join('\n')) <= LV.WINDOW);
    assert.ok(/^2026-12-16T/.test(w.lines[0]), 'the first line whole');
    const b = LV.readWindow(LOG, w.start);
    assert.strictEqual(b.lines.concat(w.lines).join('\n'), fs.readFileSync(LOG, 'utf8').slice(b.start).replace(/\n$/, ''), 'the two windows meet');
});

test('Issues only: the warnings and errors with their stack lines', () => {
    const got = LV.issues(lines.slice(-7));
    assert.deepStrictEqual(got, lines.slice(-5, -1));
});

test('shown: time without the date, errors red, warnings yellow, a VIN masked', () => {
    const s = LV.shown(lines.slice(-5), T);
    assert.strictEqual(s[0].text, '-- 2026-12-16 (UTC)');
    assert.strictEqual(s[1].text, '10:50:00 ERROR boom <VIN>');
    assert.strictEqual(s[1].color, '#e5332a');
    assert.strictEqual(s[2].color, '#e5332a', 'its stack lines red too');
    assert.strictEqual(s[4].color, T.warn);
});

test('the Log viewer opens at the newest lines; Issues only, Up, Older; a log not readable says why; Info', () => {
    const sh = LV.logViewSheet({ logs: () => [{ app: 'p96_x', file: LOG }, { app: 'p96_y', why: 'EACCES', dir: '/x' }], app: 'p96_x', version: '1.0' });
    let d = draw(sh);
    const shown = sh.shownText();
    assert.strictEqual(shown[shown.length - 1], '10:50:02 last line');
    assert.ok(shown.length >= 12, 'a page of lines: ' + shown.length);
    // Issues only
    const names = ['p96_x', 'All lines', 'Up', 'Down', 'Older', 'As QR', 'Done'];
    assert.strictEqual(d.targets.length, names.length);
    d.targets[1].act(); d = draw(sh);
    assert.deepStrictEqual(sh.shownText(), ['-- 2026-12-16 (UTC)', '10:50:00 ERROR boom <VIN>', '    at f (/data/apps/x/main.js:120:7)', '    at g (/data/apps/x/model.js:40:2)', '10:50:01 WARN slow']);
    d.targets[1].act(); d = draw(sh);
    // Up a page, then Older reads more
    const before = sh.shownText().slice();
    d.targets[2].act(); d = draw(sh);
    assert.notDeepStrictEqual(sh.shownText(), before);
    d.targets[4].act(); d = draw(sh);
    assert.ok(sh.shownText().length > 5);
    // As QR: plain codes of the lines shown
    d.targets[5].act(); d = draw(sh);
    assert.ok(d.targets.length >= 5, 'the QR sheet in its place');
    sh.back(); d = draw(sh);
    // the next log: not readable here
    d.targets[0].act(); draw(sh);
    assert.ok(/p96_y: not readable here \(EACCES\)/.test(sh.shownText()[0]));
    // Info
    d.targets[0].act(); draw(sh);
    const info = sh.shownText().join('\n');
    assert.ok(/^App: p96_x 1\.0/m.test(info) && /^User: /m.test(info) && /^Node: v\d/m.test(info), info);
    assert.strictEqual(sh.press(), null, 'the controller on the first button');
});

test('Done and back close it; the controller walks the buttons', () => {
    const sh = LV.logViewSheet({ logs: () => [{ app: 'p96_x', file: LOG }], app: 'p96_x' });
    draw(sh);
    for (let i = 0; i < 10; i++) sh.move(1);
    assert.strictEqual(sh.press(), 'close');
    assert.strictEqual(sh.back(), 'close');
});

test('the car\'s last raw replies, newest first, with their age; bytes as hex, at most MAX kept', () => {
    support._clear();
    support.seen('CDS.statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 800 });
    support.seen('UDS from 12', Buffer.from([0x62, 0xf1, 0x90]));
    const l = support.list();
    assert.deepStrictEqual(l.map((x) => x.key), ['UDS from 12', 'CDS.statusEngineSpeed2']);
    assert.strictEqual(support.rawText(l[0].raw), '62 f1 90');
    assert.strictEqual(support.rawText(l[1].raw), '{"actualValueRPMEngineCrankshaft":800}');
    assert.strictEqual(support.rawText('x'.repeat(500)).length, 163);
    assert.strictEqual(support.age(3000), '3 s');
    assert.strictEqual(support.age(300000), '5 min');
    for (let i = 0; i < support.MAX + 10; i++) support.seen('k' + i, i);
    assert.strictEqual(support.list().length, support.MAX);
    assert.strictEqual(support.list()[0].key, 'k' + (support.MAX + 9));
});

test('the support sheet: raw replies, the renderer, Info', () => {
    support._clear();
    support.seen('UDS from 12', [0x62, 0xf1, 0x90, 0x57]);
    const sh = LV.supportSheet({ renderer: () => ['Renderer: ready'], app: 'p96_x', version: '1' });
    let d = draw(sh);
    assert.ok(/^0 s   UDS from 12 = 62 f1 90 57$/.test(sh.shownText()[0]), sh.shownText()[0]);
    d.targets[0].act(); draw(sh);
    assert.deepStrictEqual(sh.shownText(), ['Renderer: ready']);
    const bad = LV.supportSheet({ renderer: () => { throw new Error('gone'); } });
    d = draw(bad); d.targets[0].act(); draw(bad);
    assert.deepStrictEqual(bad.shownText(), ['not known: gone']);
});

test('five taps within 3 s, not four, not spread out', () => {
    const tap = LV.taps(5, 3000);
    assert.ok(![0, 500, 1000, 1500].some((t) => tap(t)));
    assert.ok(tap(2000));
    assert.ok(![3000, 4000, 7500, 11000, 14500].some((t) => tap(t)), 'more than 3 s from the first');
});

test('the runtime wires both: the Log viewer row, the five taps on the open tab, the raw replies', () => {
    const mgu = fs.readFileSync(path.join(RT, 'mgu.js'), 'utf8');
    const disp = fs.readFileSync(path.join(RT, 'display.js'), 'utf8');
    assert.ok(/label: 'Log viewer'/.test(mgu) && /logViewSheet\(/.test(mgu));
    assert.ok(/display\.onSupport = \(\) => display\.openSheet\(require\('\.\/logview'\)\.supportSheet\(/.test(mgu));
    assert.ok(/i === tl\.sel && this\.onSupport/.test(disp) && /supportLines\(\)/.test(disp));
    assert.ok(/support\.seen\(/.test(fs.readFileSync(path.join(RT, 'signals.js'), 'utf8')));
    assert.ok(/support'\)\.seen\(/.test(fs.readFileSync(path.join(RT, 'diag.js'), 'utf8')));
});

test('a faster start (T183): the QR coder, the Log viewer and the support sheet load at their first use', () => {
    const mgu = fs.readFileSync(path.join(RT, 'mgu.js'), 'utf8');
    assert.ok(!/^const [\w{}, ]+ = require\('\.\/(qrlog|logview|support|qr)'\)/m.test(mgu), 'none of them at the start');
    assert.ok(/const qrLogSheet = \(o\) => require\('\.\/qrlog'\)\.qrLogSheet\(o\)/.test(mgu));
});

test('read only: logview.js opens files only for reading', () => {
    const src = fs.readFileSync(path.join(RT, 'logview.js'), 'utf8');
    assert.ok(!/writeFile|appendFile|unlink|rename|mkdir|rmdir|openSync\([^)]*'w/.test(src));
});

console.log((count - failed) + '/' + count + ' passed');
process.exit(failed ? 1 : 0);
