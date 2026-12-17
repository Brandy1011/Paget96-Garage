// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog's read links (F224, T259): a busy link is asked again after 50, 100, 150, 200 ms, counted and not logged one by one.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const { ReadOnlyDiag } = require(path.join(ROOT, 'kit', 'runtime', 'readonly-diag'));

['main.js', 'mhd.js', 'xdlink.js'].forEach((f) => {
    const src = fs.readFileSync(path.join(APP, f), 'utf8');
    const made = src.match(/new ReadOnlyDiag\([^)]*\)/g) || [];
    assert.strictEqual(made.length, 1, f + ': makes one read link');
    made.forEach((s) => assert(/\{ busyMs: 50(, lanes: 2)? \}\)$/.test(s), f + ': ' + s + ' without the 50 ms busy pause'));
    console.log('ok   ' + f + ': every read link pauses 50 ms on a busy link');
});
// the engine unit's link runs the kit's two lane trial (T451); the xDrive and MHD links stay one at a time
assert(/new ReadOnlyDiag\(ctx\.signals, log, \{ busyMs: 50, lanes: 2 \}\)/.test(fs.readFileSync(path.join(APP, 'main.js'), 'utf8')), 'main.js: two lanes');
['mhd.js', 'xdlink.js'].forEach((f) => assert(!/lanes/.test(fs.readFileSync(path.join(APP, f), 'utf8')), f + ': one at a time'));
{
    // F481: main.js makes the one read link and hands it to the xDrive and MHD links, and the engine unit's readers
    // get it without cancel(), so leaving the page does not drop the xDrive reads queued on it
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(/new XdLink\(ctx\.signals, log, ro\)/.test(main) && !/new XdLink\(ctx\.signals, log\)/.test(main), 'main.js: XdLink on the shared link');
    assert(/new MHD\.MhdLink\(ctx\.signals, log, ro\)/.test(main) && !/new MHD\.MhdLink\(ctx\.signals, log\)/.test(main), 'main.js: MhdLink on the shared link');
    assert(/new DmeReader\(keepQueue\(ro\)/.test(main) && /new Bank2Reader\(keepQueue\(link\)/.test(main), 'main.js: the engine readers cannot empty the shared queue');
    console.log('ok   F481: one read link for every Datalog read');
}
{
    const { XdLink } = require(path.join(APP, 'xdlink'));
    const { MhdLink } = require(path.join(APP, 'mhd'));
    const log = { info() {}, warn() {}, error() {} };
    const sig = { proxy: () => Promise.reject(new Error('no car')), on() {}, onAvailable() {} };
    let inits = 0;
    const asked = [];
    const ro = { init() { inits++; return Promise.resolve(this); }, read(t, d) { asked.push(t); return Promise.resolve([0x62]); },
        silent() { return false; }, wake() {}, now() { return 0; }, engine() {}, available: true };
    const x = new XdLink(sig, log, ro), h = new MhdLink(sig, log, ro);
    Promise.all([x.init(), h.init()]).then(() => Promise.all([x.read(0x29, 0xDBE1), h.read(0x1234)])).then((r) => {
        assert.strictEqual(inits, 0, 'a link handed in is started by its owner, not again');
        assert.deepStrictEqual(asked, [0x29, 0x12], 'both read on the link handed in');
        assert.deepStrictEqual(r, [[0x62], [0x62]]);
        console.log('ok   F481: the xDrive and MHD links read on the link handed in and do not start it again');
    }).catch((e) => { console.error(e); process.exitCode = 1; });
}
{
    const { lines, twoText } = require(path.join(APP, 'selftest'));
    assert.strictEqual(twoText({ lanes: 2, state: 'trial', replies: 3 }), 'trying (3 overlapped)');
    assert.strictEqual(twoText({ lanes: 2, state: 'proven', replies: 40 }), 'works (40 overlapped)');
    assert.strictEqual(twoText({ lanes: 2, state: 'off', replies: 5, why: 'the link said busy with two requests out' }),
        'off until restart: the link said busy with two requests out (5 overlapped before)');
    const two = (link) => lines({ now: 5000, link: link }).filter((s) => /^Two requests at once/.test(s));
    assert.deepStrictEqual(two({ trial: { lanes: 2, state: 'trial', replies: 0 } }), ['Two requests at once: trying (0 overlapped)']);
    assert.deepStrictEqual(two({ trial: { lanes: 1, state: 'off', replies: 0 } }), [], 'one lane: nothing said');
    assert.deepStrictEqual(two(null), []);
    console.log('ok   the two lane trial is in the report\'s self-test');
}

// the kit takes the option: the link underneath pauses busyMs a step and counts instead of logging
assert.strictEqual(typeof ReadOnlyDiag, 'function');
const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'readonly-diag.js'), 'utf8');
assert(/diag\.busyMs = \(opts && opts\.busyMs\) \|\| 100;/.test(src) && /diag\.busyLog = false;/.test(src), 'the kit reads busyMs from its options and only counts busy answers');
console.log('ok   the kit takes busyMs from the options and counts busy answers');
