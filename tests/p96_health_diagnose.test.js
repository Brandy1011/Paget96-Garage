// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's Diagnose (T5, the Diagnose app folded into Health): a line learned per condition, a sample far off it is an
 * anomaly only once it lasts, the third time it repeats, what went off first comes first, tests compared by the noise
 * rule, the made-up drive's fault found with the boost first, everything read back after a restart, nothing asked of a
 * unit, and the page draws. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_diagnose.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const DG = require(path.join(APP, 'diagnose'));
const M = require(path.join(APP, 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + (e && e.stack || e)); }
}

const channels = [{ id: 'x', minSpread: 1 }, { id: 'y', minSpread: 0.05 }, { id: 'z', minSpread: 1 }];
const mk = () => new DG.Analyser({ channels, checks: [{ id: 'xy', x: 'x', y: 'y', bucket: (v) => (v.z > 50 ? 'high' : 'low'), minSpread: 0.05 }] });
const noise = (i) => 0.01 * Math.sin(i * 1.7);

t('analyser: a line learned, an anomaly only once it lasts, per condition, the third time repeats', () => {
    const A = mk();
    let tm = 0;
    for (let i = 0; i < 300; i++) { tm += 100; A.push(tm, { x: 100 + (i % 50), y: 0.002 * (100 + (i % 50)) + noise(i), z: 10 }); }
    const st = A.state('xy');
    assert.ok(st.level === 'ok' && st.n >= DG.LEARN_N && Math.abs(st.expected - st.actual) < 0.03);
    assert.strictEqual(A.events.length, 0);
    A.push(tm += 100, { x: 120, y: 0, z: 10 });
    assert.strictEqual(A.events.length, 0, 'one sample far off is not yet an anomaly');
    for (let i = 0; i < 6; i++) A.push(tm += 100, { x: 120, y: 0, z: 10 });
    assert.ok(A.events.length === 1 && A.events[0].bucket === 'low' && A.events[0].peakZ < -4);
    assert.strictEqual(A.state('xy').level, 'odd');
    A.push(tm += 100, { x: 120, y: 0, z: 80 });
    assert.strictEqual(A.state('xy').level, 'learning', 'another condition learns on its own');
    const back = () => { for (let i = 0; i < 40; i++) A.push(tm += 100, { x: 100 + (i % 50), y: 0.002 * (100 + (i % 50)), z: 10 }); };
    back();
    for (let k = 0; k < 2; k++) { for (let i = 0; i < 8; i++) A.push(tm += 100, { x: 120, y: 0, z: 10 }); back(); }
    assert.ok(A.events.length === 3 && !A.events[1].repeat && A.events[2].repeat);
});

t('analyser: what went off first, the biggest mover, baselines saved and back, no drift against itself', () => {
    const A = mk();
    let tm = 0;
    for (let i = 0; i < 300; i++) { tm += 100; A.push(tm, { x: 100 + (i % 50), y: 0.002 * (100 + (i % 50)) + noise(i), z: 10 + noise(i) }); }
    for (let i = 0; i < 10; i++) A.push(tm += 100, { x: 120, y: 0, z: 10 });
    for (let i = 0; i < 10; i++) A.push(tm += 100, { x: 120, y: 0, z: 40 });
    const fm = A.firstMovers(tm, 30000).filter((m) => m.at !== null);
    assert.ok(fm[0].kind === 'check' && fm[0].id === 'xy' && fm.some((m) => m.id === 'z' && m.at > fm[0].at));
    assert.strictEqual(A.movers(tm, 2000)[0].id, 'z');
    const B = mk();
    B.restore(JSON.parse(JSON.stringify(A.snapshot())));
    B.push(tm += 100, { x: 120, y: 0.24, z: 10 });
    assert.strictEqual(B.state('xy').level, 'ok', 'a restored baseline judges at once');
    const H = A.healthy();
    assert.ok(H.xy.low.n >= DG.LEARN_N);
    assert.ok(Math.abs(A.drift(H, { xy: 120 })[0].spreads) < 1e-6);
    B.restore({ lines: { xy: { low: 'nonsense' } } });   // a damaged file: a fresh line, never a throw
    B.push(tm += 100, { x: 120, y: 0.24, z: 10 });
    assert.strictEqual(B.state('xy').level, 'learning');
});

t('tests compared: within the spread is the same, a clear rise better, a clear fall worse', () => {
    const pts = (f, nz) => { const o = []; for (let r = 1000; r < 6000; r += 20) o.push([r, f(r) + nz * Math.sin(r)]); return o; };
    let c = DG.compareTests({ points: pts((r) => r / 1000, 0.2) }, { points: pts((r) => r / 1000 + 0.05, 0.2) }, 8, true);
    assert.ok(c.verdict === 'same' && c.same === 8);
    c = DG.compareTests({ points: pts((r) => r / 1000, 0.05) }, { points: pts((r) => r / 1000 + 0.5, 0.05) }, 8, true);
    assert.ok(c.verdict === 'better' && c.better === 8);
    c = DG.compareTests({ points: pts((r) => r / 1000, 0.05) }, { points: pts((r) => r / 1000 - 0.5, 0.05) }, 8, true);
    assert.strictEqual(c.verdict, 'worse');
});

t('the made-up drive: the fault found each time, the boost first, kept, Freeze, a test with a held value, findings, read back', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-diag-'));
    try {
        const t0 = 1.7e12, d = new DG.Drive(t0), E = new DG.Diag({ fs, dir });
        let tm = t0;
        for (; tm < t0 + 300000; tm += 100) E.sample(d.step(tm));
        const pull = E.caught.filter((c) => c.check === 'pull'), boost = E.caught.filter((c) => c.check === 'boost');
        assert.ok(pull.length >= 3 && boost.length >= 3, 'pull ' + pull.length + ', boost ' + boost.length);
        assert.strictEqual(E.caught.filter((c) => c.check !== 'pull' && c.check !== 'boost').length, 0, 'nothing else on a normal drive');
        const first = pull[0].movers.find((m) => m.kind === 'check');
        assert.ok(first && first.id === 'boost', 'first off: ' + (first && first.id));
        assert.ok(pull[0].data.gLong.length > 100 && pull[0].data.gLong[0][0] < -20000, 'its 30 s, from 25 s before');
        assert.ok(E.A.events.some((e) => e.repeat));
        const kept = JSON.parse(fs.readFileSync(path.join(dir, 'diagnose-caught.json'), 'utf8'));
        assert.strictEqual(kept.caught.length, E.caught.length);
        assert.ok(fs.existsSync(path.join(dir, 'diagnose.json')), 'the lines saved within 5 min');
        const fz = E.freeze(tm);
        assert.ok(fz.name === 'Freeze' && fz.data.speed.length > 100);
        E.testStart({ x: 'rpm', y: 'boost', hold: 'oil', band: 0.01 });
        for (let i = 0; i < 300; i++) E.sample(d.step(tm += 100));
        const T1 = E.testStop(tm);
        assert.ok(T1 && T1.points.length > 100 && T1.hold.broke && T1.name === 'Test 1');
        E.testStart({ x: 'rpm', y: 'boost', hold: 'none' });
        for (let i = 0; i < 300; i++) E.sample(d.step(tm += 100));
        assert.strictEqual(E.testStop(tm).name, 'Test 2');
        E.testStart({ x: 'rpm', y: 'boost', hold: 'none' });
        assert.strictEqual(E.testStop(tm), null, 'too short to keep');
        assert.ok(['better', 'same', 'worse'].indexOf(E.lastTwo().cmp.verdict) >= 0);
        const f = E.findings();
        assert.ok(f.length >= 2 && /happened/.test(f[0].text) && f.some((x) => /First off its usual line: torque against boost/.test(x.text)), f.map((x) => x.text).join(' / '));
        E.saveHealthy(tm);
        const E2 = new DG.Diag({ fs, dir });
        assert.ok(E2.tests.length === 2 && E2.caught.length === E.caught.length && Object.keys(E2.A.lines).length >= 3 && E2.healthyAt === tm);
        assert.ok(E.caught.length <= DG.CAUGHT_MAX);
        fs.writeFileSync(path.join(dir, 'diagnose.json'), '{ not json');
        fs.writeFileSync(path.join(dir, 'diagnose.json.bak'), 'nor this');
        const E3 = new DG.Diag({ fs, dir });
        assert.ok(E3.tests.length === 0 && E3.caught.length === E.caught.length, 'a damaged file: starts learning again, the anomalies kept');
    } finally {
        fs.readdirSync(dir).forEach((x) => fs.unlinkSync(path.join(dir, x)));
        fs.rmdirSync(dir);
    }
});

t('demo: learned once, never saved, its pages full; nothing asked of a unit', () => {
    const now = Date.now(), d = DG.demoDiag(now), v = d.view(now);
    assert.ok(d.demo && v.checks.length === 5 && v.caught.length >= 3 && v.findings.length >= 2 && v.healthyAt && v.lastTwo);
    assert.ok(v.checks.some((c) => c.level === 'ok'));
    assert.strictEqual(DG.demoDiag(now + 1000), d, 'built once');
    assert.ok(d.lastT >= now + 900);
    const src = fs.readFileSync(path.join(APP, 'diagnose.js'), 'utf8');
    assert.ok(!/link\.|reader\.|readMany|sendTasu/.test(src));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const block = main.slice(main.indexOf('const diagValues'), main.indexOf('const diagView'));
    assert.ok(block.length > 100 && !/link\.|reader\.read/.test(block));
    assert.ok(M.pagesFor({}, {}).indexOf(M.DIAG_PAGE) >= 0);
});

t('page: the demo draws the checks, what was found, what moved first and the findings', () => {
    const VIEW = require(path.join(APP, 'view'));
    const texts = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (x) => { texts.push(String(x)); return String(x).length * 8; };
        if (k === 'textWidth') return (x, size) => String(x).length * (size || 16) * 0.5;
        return () => 0;
    } });
    const now = Date.now();
    const S = { demo: true, caps: M.ALL_CAPS, diag: DG.demoDiag(now).view(now), values: {}, cards: [], score: {} };
    VIEW.draw(cv, S, { page: M.DIAG_PAGE, mode: 'main', values: {} }, new Proxy({}, { get: () => () => {} }), 0);
    const all = texts.join(' | ');
    ['Torque against forward g', 'Torque against boost', 'Freeze', 'Save as healthy', 'Start test'].forEach((w) => assert.ok(all.indexOf(w) >= 0, w + ' in ' + all));
    assert.ok(/REPEATS/.test(all) && /First: Torque against boost off its line/.test(all), all);
    assert.strictEqual(VIEW.TABS[M.DIAG_PAGE], 'Diagnose');
});

console.log((n - failed) + ' of ' + n + ' passed');
if (failed) process.exit(1);
