// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog before and after (T546, I454, apps/p96_datalog/beforeafter.js): drives split at 2 minutes of engine off, short
// drives dropped, a change marked by two presses within 5 s, the drives before and after compared metric by metric
// against the normal spread of the drives before, what depends on traffic only Changed or Same, kept in a file; the
// card on the Temps page.   node tests/p96_datalog_beforeafter.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const BA = require(path.join(APP, 'beforeafter'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const MIN = 60000;
/** A drive of `mins` minutes at 60 km/h, then the engine off for 3 minutes; samples every 500 ms. Returns the end. */
function drive(d, t, mins, v) {
    const end = t + mins * MIN;
    for (; t < end; t += 500) d.feed(t, Object.assign({ speed: 60, rpm: 2000 }, v));
    for (const e = t + 3 * MIN; t < e; t += 500) d.feed(t, { speed: 0, rpm: 0 });
    return t;
}

test('a drive starts over 5 km/h and ends after 2 minutes with the engine off', () => {
    const d = new BA.DriveLog({});
    let t = 1000000;
    for (let i = 0; i < 20; i++) d.feed(t += 500, { speed: 0, rpm: 800 });
    assert.strictEqual(d.cur, null, 'standing: no drive');
    t = drive(d, t, 5, { oil: 100, boost: 0.8 });
    t = drive(d, t, 4, { oil: 104, boost: 1.1 });
    assert.strictEqual(d.drives.length, 2, 'two drives');
    assert.strictEqual(d.drives[0].peak.oil, 100); assert.strictEqual(d.drives[1].peak.boost, 1.1);
    assert(Math.abs(d.drives[0].min - 5) < 0.1, 'minutes driven: ' + d.drives[0].min);
    // a stop of 1 minute with the engine off (start-stop) does not split it
    const e = new BA.DriveLog({});
    t = 5000000;
    for (const x = t + 2 * MIN; t < x; t += 500) e.feed(t, { speed: 50, rpm: 1800 });
    for (const x = t + MIN; t < x; t += 500) e.feed(t, { speed: 0, rpm: 0 });
    drive(e, t, 2, {});
    assert.strictEqual(e.drives.length, 1, 'one drive across a short engine stop');
    // nothing for more than 2 minutes (the head unit was off) ends it at its last sample
    const g = new BA.DriveLog({});
    t = 9000000;
    for (const x = t + 4 * MIN; t < x; t += 500) g.feed(t, { speed: 70, rpm: 2200 });
    const last = t - 500;
    g.feed(t + 10 * MIN, { speed: 0, rpm: 0 });
    assert.strictEqual(g.drives.length, 1, 'a gap ends it');
    assert.strictEqual(g.drives[0].end, last, 'at its last sample');
});

test('a drive under 3 minutes of driving is dropped; only values seen are kept', () => {
    const d = new BA.DriveLog({});
    let t = drive(d, 0, 2.5, { oil: 99 });
    assert.strictEqual(d.drives.length, 0, 'too short');
    t = drive(d, t, 3.5, { coolant: 95, oil: undefined, boost: 9 });
    assert.strictEqual(d.drives.length, 1);
    assert.deepStrictEqual(Object.keys(d.drives[0].peak), ['coolant'], 'no oil made up, an odd boost left out');
    assert.strictEqual(d.drives[0].fuel, undefined, 'no fuel use without a fuel rate');
    // with a fuel rate: litres per 100 km over the stretch it came
    const f = new BA.DriveLog({});
    drive(f, 0, 10, { fuelRate: 6 });
    assert(Math.abs(f.drives[0].fuel - 10) < 0.05, '6 l/h at 60 km/h is 10 l/100 km: ' + f.drives[0].fuel);
    assert(Math.abs(f.drives[0].speed - 60) < 1, 'average speed');
});

test('a change is marked by two presses within 5 s; one press, or two 6 s apart, do not mark', () => {
    const d = new BA.DriveLog({});
    assert.strictEqual(d.press(1000), 'again');
    assert(d.armed(3000), 'waits for the second press');
    assert.strictEqual(d.marks.length, 0, 'one press: no mark');
    assert(!d.armed(7000), 'the wait ends after 5 s');
    assert.strictEqual(d.press(7000), 'again', 'two presses 6 s apart: the second is a first again');
    assert.strictEqual(d.marks.length, 0);
    assert.strictEqual(d.press(10000), 'marked', 'within 5 s: marked');
    assert.deepStrictEqual(d.marks, [10000]);
    assert(!d.armed(10500), 'the next press starts over');
});

/** A log with drives of the given oil and boost peaks, a mark, then drives after it. */
function log(before, after, extra) {
    const d = new BA.DriveLog({});
    let t = 0;
    const add = (p) => { d.drives.push(Object.assign({ start: t, end: t + 20 * MIN, min: 20, km: 20, speed: 60, peak: { oil: p[0], boost: p[1] } }, extra && extra(p))); t += 86400000; };
    before.forEach(add);
    if (after) { d.marks.push(t - 43200000); after.forEach(add); }
    return d;
}

test('compare: not enough says why', () => {
    assert.strictEqual(log([[100, 1]]).compare().reason, 'Mark a change first');
    const two = log([[100, 1], [102, 1]], []);
    assert.strictEqual(two.compare().reason, 'Needs 3 drives before the mark');
    assert.strictEqual(two.compare().rows, null);
    assert.strictEqual(log([[100, 1], [102, 1], [101, 1]], []).compare().reason, 'Drive once after the mark');
});

test('compare: oil within its spread, boost changed', () => {
    const c = log([[104, 1.40], [112, 1.42], [108, 1.41]], [[110, 1.58]]).compare();
    assert.strictEqual(c.reason, null);
    const oil = c.rows.filter((r) => r.key === 'oil')[0], boost = c.rows.filter((r) => r.key === 'boost')[0];
    assert.strictEqual(oil.before, 108); assert.strictEqual(oil.spread, 4);
    assert(!oil.changed, 'oil 2 C over within a spread of 4');
    assert(Math.abs(boost.spread - 0.02) < 1e-9, 'the floor: ' + boost.spread);
    assert(boost.changed, 'boost changed');
    // only the newest 5 before the mark
    const many = log([[50, 1], [50, 1], [108, 1.4], [108, 1.4], [108, 1.4], [108, 1.4], [108, 1.4]], [[108, 1.4]]).compare();
    assert.strictEqual(many.before, 5);
    assert.strictEqual(many.rows[0].before, 108);
    assert(!many.rows[0].changed && Math.abs(many.rows[0].spread - 1) < 1e-9, 'the temperature floor of 1');
});

test('compare: what depends on traffic says only Changed or Same', () => {
    const c = log([[100, 1], [100, 1], [100, 1]], [[100, 1]], () => ({ fuel: 8 })).compare();
    const f = c.rows.filter((r) => r.key === 'fuel')[0];
    assert(f && f.traffic && f.changed === false, 'same fuel use');
    assert.strictEqual(f.before, undefined, 'no numbers'); assert.strictEqual(f.after, undefined);
    let n = 0;
    const g = log([[100, 1], [100, 1], [100, 1]], [[100, 1]], () => ({ fuel: n++ < 3 ? 8 : 11 })).compare();
    assert(g.rows.filter((r) => r.key === 'fuel')[0].changed, 'fuel use changed');
});

test('the drives and the marks are kept in a file, written whole', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96drives-')), file = path.join(dir, 'datalog_drives.json');
    const d = new BA.DriveLog({ file });
    let t = drive(d, 1000000, 4, { oil: 101 });
    const at = t + 1000;
    d.press(t); d.press(at);
    t = drive(d, t + 2000, 6, { oil: 103 });
    const k = new BA.DriveLog({ file });
    assert.strictEqual(k.drives.length, 2, 'two drives kept');
    assert.deepStrictEqual(k.marks, [at], 'the mark kept');
    assert.strictEqual(k.compare().reason, 'Needs 3 drives before the mark');
    assert.strictEqual(k.drives[1].peak.oil, 103);
    assert(!fs.existsSync(file + '.tmp'), 'no file left half written');
    // a long drive standing with the engine off is saved as it is, so a head unit going off keeps it
    const o = new BA.DriveLog({ file });
    for (let x = t + 4 * MIN; t < x; t += 500) o.feed(t, { speed: 80, rpm: 2500, oil: 107 });
    o.feed(t, { speed: 0, rpm: 0 });
    const again = new BA.DriveLog({ file });
    assert.strictEqual(again.drives.length, 3, 'the open drive kept');
    assert.strictEqual(again.drives[2].peak.oil, 107);
    // keeps the newest 30
    const many = new BA.DriveLog({ file: path.join(dir, 'many.json') });
    t = 0;
    for (let i = 0; i < 33; i++) t = drive(many, t, 3.2, {});
    assert.strictEqual(new BA.DriveLog({ file: path.join(dir, 'many.json') }).drives.length, BA.KEEP);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('the Temps page draws the Before and after card; two taps on Mark a change mark it', () => {
    const { Model } = require(path.join(APP, 'model'));
    const P = require(path.join(APP, 'pages'));
    const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const vals = { units: 'metric', demo: 'on' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; } }, demo: () => true });
    m.tick(Date.now());
    m.ui.page = 'Temps';
    const show = () => {
        const r = new Recorder(1920, 720), out = [], tags = [], text = r.text;
        r.text = function (s, x, y, size, col, o) {
            out.push(String(s));
            // the DEMO tag of a card: right aligned at x, its box from the letters' top to under the line
            if (String(s) === UI.DEMO_MARK && o && o.align === 'right') {
                const w = r.textWidth(s, size, { font: o.font }) + 4 * (o.spacing || 0);
                tags.push({ x: x - w, y: y - size, w: w, h: size + 4 });
            }
            return text.apply(this, arguments);
        };
        P.draw(r, m, 1);
        assert(r.words().length > 0, 'the page draws');
        // no button above a card's corner covers the DEMO tag (T546)
        const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        r.targets.filter((q) => /^p96button\|(dltempsview|dlbamark)$/.test(q.key)).forEach((q) => {
            tags.forEach((g) => assert(!hit(q, g), q.key + ' covers the DEMO tag: ' + JSON.stringify(q) + ' ' + JSON.stringify(g)));
        });
        return { r, out, tags };
    };
    const UI = require(path.join(ROOT, 'lib', 'ui'));
    let s = show();
    assert(s.tags.length > 0, 'the demo draws its DEMO tags');
    const go = s.r.targets.filter((q) => q.key === 'p96button|dltempsview')[0];
    assert(go, 'the Before and after button: ' + s.r.targets.map((q) => q.key).join(' '));
    go.run();
    s = show();
    const words = s.out.join(' | ');
    assert(s.out.indexOf('Oil temperature, peak') >= 0 && s.out.indexOf('Within normal spread') >= 0, 'the table: ' + words);
    assert(s.out.indexOf('Changed') >= 0 && s.out.indexOf('not compared') >= 0, 'boost changed, the speed not compared: ' + words);
    assert(s.out.some((x) => /^\+\/- \d+ °C$/.test(x)), 'the spread in °C: ' + words);
    const mark = () => s.r.targets.filter((q) => q.key === 'p96button|dlbamark')[0];
    mark().run();
    s = show();
    assert(s.out.indexOf('Tap again within 5 s to mark') >= 0, 'a single tap asks for a second: ' + s.out.join(' | '));
    const n = m.drives().marks.length;
    mark().run();
    assert.strictEqual(m.drives().marks.length, n + 1, 'two taps mark it');
    s = show();
    assert(s.out.indexOf('Drive once after the mark.') >= 0, 'nothing after the new mark yet: ' + s.out.join(' | '));
    // Imperial: Fahrenheit and psi
    vals.units = 'imperial';
    m.drives().marks.pop();
    s = show();
    assert(s.out.some((x) => /°F$/.test(x)) && s.out.some((x) => /psi$/.test(x)), 'Imperial: ' + s.out.join(' | '));
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
    }
    console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
