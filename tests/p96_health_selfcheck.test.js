// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/* Health's Self check (T497): twelve rows, each ok, a warning, failed or not checked with why, within the deadline. */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const SC = require(path.join(APP, 'selfcheck'));
const M = require(path.join(APP, 'model'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const ok = (v) => ({ ok: true, value: v });

const ALL = {
    lease: ok({ dns: ['192.168.43.1'], own: true }), dns: ok('185.199.108.153'), tls: ok(true), clock: ok({ now: Date.UTC(2026, 11, 16, 12, 0), floor: Date.UTC(2026, 11, 11) }),
    link: ok(true), units: ok(31), signals: ok(1200), saved: ok(120000), dataBytes: ok(420000), storage: ok({ life: 2, eol: 1 }), freeMb: ok(1400),
    renderer: ok({ kind: 'auto', drawnMs: 40 }),
};

test('twelve rows, all ok when everything answered', () => {
    const rs = SC.rows(ALL);
    assert.strictEqual(rs.length, 12);
    rs.forEach((r) => assert.strictEqual(r.state, 'ok', r.name + ': ' + r.text));
    assert.deepStrictEqual(rs.map((r) => r.key), ['uplink', 'dns', 'tls', 'clock', 'link', 'units', 'signals', 'saved', 'data', 'storage', 'memory', 'renderer']);
    assert.ok(/31 answered/.test(rs[5].text));
    assert.ok(/Garage GPU/.test(rs[11].text));
});

test('offline: the internet rows say why they were not checked, the rest still run', () => {
    const rs = SC.rows(Object.assign({}, ALL, { lease: ok(null), dns: ok(null), tls: ok(null) }));
    assert.strictEqual(rs[0].state, 'warm');
    assert.deepStrictEqual([rs[1].state, rs[1].text], ['not', 'not checked: offline']);
    assert.deepStrictEqual([rs[2].state, rs[2].text], ['not', 'not checked: offline']);
    assert.strictEqual(rs[4].state, 'ok');
});

test('a failed name lookup fails its row and leaves the secure connection not checked', () => {
    const rs = SC.rows(Object.assign({}, ALL, { dns: { ok: false, error: new Error('the name could not be looked up (ENOTFOUND)') } }));
    assert.strictEqual(rs[1].state, 'bad');
    assert.ok(/ENOTFOUND/.test(rs[1].text));
    assert.deepStrictEqual([rs[2].state, rs[2].text], ['not', 'not checked: the name lookup failed']);
});

test('the clock behind, low memory, worn storage, no scan yet and a probe too late each say so', () => {
    const rs = SC.rows(Object.assign({}, ALL, { clock: ok({ now: Date.UTC(2024, 0, 1), floor: Date.UTC(2026, 11, 11) }), freeMb: ok(250),
        storage: ok({ life: 11, eol: 3 }), units: ok(null), signals: { ok: false, late: true }, storageNone: null }));
    const by = {}; rs.forEach((r) => { by[r.key] = r; });
    assert.strictEqual(by.clock.state, 'warm'); assert.ok(/2024-01-01/.test(by.clock.text));
    assert.strictEqual(by.memory.state, 'bad');
    assert.strictEqual(by.storage.state, 'bad'); assert.ok(/past its rated life/.test(by.storage.text));
    assert.deepStrictEqual([by.units.state, by.units.text], ['not', 'not checked: no scan yet, open the Faults page']);
    assert.deepStrictEqual([by.signals.state, by.signals.text], ['not', 'not checked: no answer in time']);
});

test('nothing gathered: every row is there, each not checked or a warning, none ok', () => {
    const rs = SC.rows({});
    assert.strictEqual(rs.length, 12);
    rs.forEach((r) => assert.ok(r.state === 'not' || r.state === 'warm', r.name + ' ' + r.state));
    rs.filter((r) => r.state === 'not').forEach((r) => assert.ok(/^not checked: /.test(r.text), r.text));
});

test('the log line names every row and its state', () => {
    assert.strictEqual(SC.logLine(SC.rows(ALL)).split(', ').length, 12);
    assert.ok(/Internet uplink ok/.test(SC.logLine(SC.rows(ALL))));
});

test('the page comes last, after Head unit, on every car', () => {
    const p = M.pagesFor({}, {});
    assert.strictEqual(p[p.length - 1], M.SELFCHECK_PAGE);
    assert.strictEqual(p[p.length - 2], M.HEADUNIT_PAGE);
    assert.strictEqual(require(path.join(APP, 'view')).TABS[M.SELFCHECK_PAGE], 'Self check');
});

test('the self check sends nothing about the car: the internet rows ask our pages only, on a tap', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const body = src.slice(src.indexOf('async function selfCheckRun'), src.indexOf('/** The free memory for the Overview'));
    assert.ok(body.length > 200);
    assert.ok(!/live\.vin|carKey|P\.carKey|readVin/.test(body));
    assert.ok(/Online\.get\(Online\.BASE \+ 'MANIFEST\.json'/.test(body));
    // run only from the tap (A.selfCheck), never from a timer or on start
    assert.strictEqual((src.match(/selfCheck\b(?!Run)/g) || []).length, 3, 'defined, guarded once for the tap, and its own name');
});

(async () => {
    // the deadline: a probe that never settles is "late", the others keep their values, all within the time given
    const t0 = Date.now();
    const f = await SC.gather({ fast: () => 7, slow: () => new Promise(() => {}), bad: () => { throw new Error('boom'); }, rej: () => Promise.reject(new Error('no')) }, { deadlineMs: 150 });
    const ms = Date.now() - t0;
    tests.push(['gather: values, errors and a late probe, by the deadline', () => {
        assert.deepStrictEqual(f.fast, { ok: true, value: 7 });
        assert.strictEqual(f.slow.late, true);
        assert.strictEqual(f.bad.ok, false); assert.strictEqual(f.bad.error.message, 'boom');
        assert.strictEqual(f.rej.ok, false);
        assert.ok(ms < 1000, ms + ' ms');
    }]);
    let failed = 0;
    for (const [name, fn] of tests) {
        try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
