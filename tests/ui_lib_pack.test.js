// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * lib/ui.js shared screens: the head unit's free space on About (parseDf, headUnitSpace), the mode badge (modeBadge,
 * modeOf) and the link keyboard (LINK_KEYS, LINK_WORDS, linkPress). Plain node, Node 8 compatible:
 *
 *   node tests/ui_lib_pack.test.js
 */
const assert = require('assert');
const path = require('path');
const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
function capture(draw) {
    const rec = new Recorder(1600, 520), texts = [], t0 = rec.text.bind(rec);
    rec.text = (s, x, y, z, c, o) => { texts.push([String(s), Math.round(x), Math.round(y), z]); return t0(s, x, y, z, c, o); };
    draw(rec);
    return { rec: rec, texts: texts };
}

const DF = 'Filesystem     1K-blocks    Used Available Use% Mounted on\n/dev/mmcblk0p20  15625000 9375000   5468750  64% /var/opt\n';
const WRAPPED = 'Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/mapper/a-very-long-volume-name\n  2000000 1000000 900000 53% /\n';

test('df -k is read: total, used, free and the reserved rest, in bytes', () => {
    const v = UI.parseDf(DF);
    assert.deepStrictEqual(v, { total: 15625000 * 1024, used: 9375000 * 1024, free: 5468750 * 1024, reserved: (15625000 - 9375000 - 5468750) * 1024 });
    assert.strictEqual(UI.parseDf(WRAPPED).total, 2000000 * 1024, 'a long name wraps the numbers to the next line');
    assert.strictEqual(UI.parseDf(''), null);
    assert.strictEqual(UI.parseDf('Filesystem 1K-blocks\nnothing here\n'), null);
    assert.strictEqual(UI.parseDf('h\n/dev/x 100 90 50 90% /\n'), null, 'used and free over the total: not believed');
});

test('free space: /var/opt first, / when it fails, one reading at a time, again only after a minute', () => {
    const asked = [];
    let held = null;
    const run = (p, cb) => { asked.push(p); held = cb; };
    assert.strictEqual(UI.headUnitSpace(1e9, run), null, 'nothing known yet');
    assert.deepStrictEqual(asked, ['/var/opt']);
    UI.headUnitSpace(1e9 + 10, run);
    assert.deepStrictEqual(asked, ['/var/opt'], 'never two at once');
    held(new Error('timeout'));
    assert.deepStrictEqual(asked, ['/var/opt', '/'], 'the next filesystem');
    held(null, DF);
    const v = UI.headUnitSpace(1e9 + 20, run);
    assert.strictEqual(v.path, '/');
    assert.strictEqual(v.free, 5468750 * 1024);
    assert.deepStrictEqual(asked, ['/var/opt', '/'], 'not again within a minute');
    UI.headUnitSpace(1e9 + 60000, run);
    assert.deepStrictEqual(asked, ['/var/opt', '/', '/var/opt'], 'again after a minute');
    held(null, DF);
    assert.strictEqual(UI.headUnitSpace(1e9 + 60001, run).path, '/var/opt');
});

test('About shows the free space beside Send a report, decimal GB', () => {
    const f = capture((rec) => UI.aboutSection(rec, 40, 120, 1200, 380, { onReport: () => {}, onLog: () => {} }));
    const line = f.texts.filter((t) => /GB free of/.test(t[0]))[0];
    assert.ok(line, 'shown');
    assert.strictEqual(line[0], '5.6 GB free of 16.0 GB, 0.8 GB reserved');
    const send = f.texts.filter((t) => t[0] === 'Send a report')[0];
    assert.ok(!send || line[1] > send[1], 'right of the buttons');
});

test('the mode badge: demo first, then no link, then armed or not', () => {
    assert.strictEqual(UI.modeOf({ demo: true, link: false, armed: true }), 'demo');
    assert.strictEqual(UI.modeOf({ link: false, armed: true }), 'nolink');
    assert.strictEqual(UI.modeOf({ armed: true, link: true }), 'live');
    assert.strictEqual(UI.modeOf({ link: true }), 'off');
    assert.strictEqual(UI.modeOf(), 'off', 'nothing known: the controls are off');
    const words = Object.keys(UI.MODE_WORDS).map((k) => {
        let w = 0;
        const f = capture((rec) => { w = UI.modeBadge(rec, 100, 50, k); });
        assert.ok(w >= 130, k + ' ' + w);
        const t = f.texts.filter((q) => q[0] === UI.MODE_WORDS[k][0])[0];
        assert.ok(t, k + ' drawn');
        assert.ok(f.rec.textWidth(t[0], 18, { font: 'bold', literal: true }) + 40 <= w, k + ' fits its pill');
        return t[0];
    });
    assert.deepStrictEqual(words, ['DEMO', 'CONTROLS OFF', 'LIVE', 'NO LINK']);
});

test('the link keyboard types a link: pieces whole or not at all, no spaces', () => {
    let t = '';
    ['https://', 'youtu.be/', 'a', 'B', '_', '-', '.', '?', '=', '&', '1'].forEach((k) => { t = UI.linkPress(t, k, 200); });
    assert.strictEqual(t, 'https://youtu.be/aB_-.?=&1');
    assert.strictEqual(UI.linkPress('abc', 'space', 200), 'abc');
    assert.strictEqual(UI.linkPress('abc', 'delete', 200), 'ab');
    assert.strictEqual(UI.linkPress('abcdefgh', '.com', 10), 'abcdefgh', 'a piece that does not fit is not typed in part');
    assert.strictEqual(UI.linkPress('abcdefgh', 'x', 10), 'abcdefghx');
});

test('the link keyboard draws every key and piece as a target, inside the field\'s width', () => {
    const pressed = [];
    const f = capture((rec) => UI.keyboard({ text: 'https://', max: 200, id: 'lk', keys: UI.LINK_KEYS, words: UI.LINK_WORDS, onKey: (k) => pressed.push(k) })(rec, 100, 120, 1000));
    const keys = f.rec.targets.filter((q) => /^lk\|/.test(q.key));
    const want = UI.LINK_KEYS.join('').length + UI.LINK_WORDS.length;
    assert.strictEqual(keys.length, want);
    keys.forEach((q) => assert.ok(q.x >= 100 - 0.5 && q.x + q.w <= 1100 + 0.5, q.key + ' inside'));
    assert.ok(!keys.some((q) => q.key === 'lk|space'), 'no space key');
    keys.filter((q) => q.key === 'lk|https://' || q.key === 'lk|delete').forEach((q) => q.run ? q.run() : q.fn && q.fn());
    // the default keyboard is unchanged: space and delete on its last row
    const d = capture((rec) => UI.keyboard({ text: '', max: 20, id: 'dk', onKey: () => {} })(rec, 100, 120, 1000));
    const dk = d.rec.targets.filter((q) => /^dk\|/.test(q.key)).map((q) => q.key);
    assert.ok(dk.indexOf('dk|space') >= 0 && dk.indexOf('dk|delete') >= 0);
    assert.strictEqual(dk.length, UI.KEYS.join('').length + 2);
});

test('typing is locked while the car moves: no key takes a press, the text stays, a line says why (T314)', () => {
    const f = capture((rec) => UI.keyboard({ text: 'my note', max: 40, id: 'mk', moving: true, onKey: () => { throw new Error('typed while moving'); } })(rec, 100, 120, 1000));
    assert.strictEqual(f.rec.targets.filter((q) => /^mk\|/.test(q.key)).length, 0, 'no key pressable');
    assert.ok(f.texts.some((t) => t[0] === 'my note'), 'the text typed so far stays');
    assert.ok(f.texts.some((t) => t[0] === 'Typing waits until the car stands'));
    const still = capture((rec) => UI.keyboard({ text: 'my note', max: 40, id: 'mk', moving: false, onKey: () => {} })(rec, 100, 120, 1000));
    assert.strictEqual(still.rec.targets.filter((q) => /^mk\|/.test(q.key)).length, UI.KEYS.join('').length + 2);
});

const CAT = { interfaces: {
    'de.bmw.infotainment.vehicle.DataPowerTrain2CRC': { fields: { rPMEngineMaximumAllowed: { getter: true }, torque: { getter: true } } },
    'de.bmw.infotainment.vehicle.CDS': { fields: { statusGearIndicator: {}, statusEngineSpeed2: {}, statusWarmUpLimit: {} } },
    'x.Other': { fields: { speed: {} } },
} };

test('the rev limit finder: catalog fields that look like a rev limit, warm-up or shift light, at most 40 (T312)', () => {
    assert.deepStrictEqual(UI.catalogMatches(CAT), ['vehicle.CDS  statusGearIndicator', 'vehicle.CDS  statusWarmUpLimit', 'vehicle.DataPowerTrain2CRC  rPMEngineMaximumAllowed']);
    assert.deepStrictEqual(UI.catalogMatches('not json'), []);
    assert.deepStrictEqual(UI.catalogMatches({}), []);
    const many = { interfaces: { a: { fields: {} } } };
    for (let i = 0; i < 60; i++) many.interfaces.a.fields['rpmLimit' + i] = {};
    assert.strictEqual(UI.catalogMatches(many).length, 40);
});

test('Data check: a section only for an app that asks for it; signal groups on the left, the finder on the right', () => {
    assert.ok(!UI.settingsSections([], [], {}).some((s) => s.n === 'Data check'), 'not for every app');
    const secs = UI.settingsSections([], [], { dataCheck: () => [] });
    assert.deepStrictEqual(secs.slice(-2).map((s) => s.n), ['Data check', 'About']);
    let reads = 0, held = null;
    const read = (cb) => { reads++; held = cb; };
    assert.strictEqual(UI.revCandidates(read), null, 'being read');
    UI.revCandidates(read);
    assert.strictEqual(reads, 1, 'read once');
    held(null, JSON.stringify(CAT));
    assert.strictEqual(UI.revCandidates(read).length, 3);
    const f = capture((rec) => UI.dataCheckSection(rec, 40, 120, 1300, 380, { dataCheck: () => [{ name: 'Car and links', ok: true }, { name: 'Engine computer', ok: false }, { name: 'Live signals', ok: null }] }));
    const words = f.texts.map((t) => t[0]);
    ['Signals that answer', 'Car and links', 'answers', 'no answer', 'not asked yet', 'vehicle.DataPowerTrain2CRC  rPMEngineMaximumAllowed'].forEach((s) => assert.ok(words.indexOf(s) >= 0, s));
});

test('switches for another app\'s menu: only marked on and off rows; an ask applies only to them, once, fresh (T627)', () => {
    const fs = require('fs'), os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96sw-'));
    const schema = [{ key: 'warmChime', label: 'Warm-up chime', type: 'bool', menu: true }, { key: 'flapOpen', label: 'Flap', type: 'bool' },
        { key: 'units', type: 'choice', menu: true }, { key: 'secret', type: 'bool', menu: true, hidden: true }];
    const rows = UI.menuSwitches(schema);
    assert.deepStrictEqual(rows.map((r) => r.key), ['warmChime'], 'only marked, shown, on and off rows');
    const vals = { warmChime: true };
    UI.publishSwitches(fs, dir, 'p96_datalog', 'Datalog', rows, (k) => vals[k]);
    fs.writeFileSync(path.join(dir, 'p96-switches-broken.json'), '{');
    const all = UI.readSwitches(fs, dir);
    assert.strictEqual(all.length, 1);
    assert.deepStrictEqual(all[0].items, [{ key: 'warmChime', label: 'Warm-up chime', value: true }]);
    assert.strictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 1000), null, 'no ask');
    UI.askSwitch(fs, dir, 'p96_datalog', 'warmChime', false, 1000);
    assert.deepStrictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 2000), { key: 'warmChime', value: false });
    assert.strictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 2000), null, 'taken once');
    UI.askSwitch(fs, dir, 'p96_datalog', 'flapOpen', true, 1000);
    assert.strictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 2000), null, 'a row not published is never switched');
    UI.askSwitch(fs, dir, 'p96_datalog', 'warmChime', true, 1000);
    assert.strictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 1000 + 61000), null, 'an old ask is dropped');
    fs.writeFileSync(path.join(dir, 'p96-switch-ask-p96_datalog.json'), JSON.stringify({ t: 1000, key: 'warmChime', value: 'yes' }));
    assert.strictEqual(UI.takeAsk(fs, dir, 'p96_datalog', rows, 1000), null, 'only true or false');
    assert.ok(!fs.existsSync(path.join(dir, 'p96-switch-ask-p96_datalog.json')), 'the note goes either way');
});

(async () => {
    let bad = 0;
    for (const t of tests) {
        try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { bad++; console.log('FAIL ' + t[0] + ': ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + bad + ' failed');
    if (bad) process.exitCode = 1;
})();
