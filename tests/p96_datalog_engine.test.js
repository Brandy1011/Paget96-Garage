// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog Engine page (T321, I245): every value the engine unit answers with its identifier, the value it makes and
// the bytes that came back, or why none came (no answer, busy, refused with its code, left out, out of range, not on
// this car); an OBD stand-in names its PID; the link chip; every text fits the screen.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'apps', 'p96_datalog');
const M = require(path.join(APP, 'maths'));
const D = require(path.join(APP, 'dme'));
const UI = require(path.join(ROOT, 'lib', 'ui'));
const { Model } = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

// parseMulti hands out each identifier's bytes as they came, also a no value code
const raws = {};
const got = M.parseMulti([0x62, 0x58, 0x0F, 0x58, 0x59, 0x27, 0xFF], D.DIDS, raws);
assert.deepStrictEqual(raws, { '580F': [0x58], '5927': [0xFF] });
assert.strictEqual(got['580F'], 0x58 * 0.75 - 48);
assert.ok(!('5927' in got), 'FF is the wastegate\'s no value code');

// note: bytes and value, or the reason
const r = new D.DmeReader({}, {});
r.note(['580F', '5927', '4A2D'], [0x62, 0x58, 0x0F, 0x58, 0x59, 0x27, 0xFF], got, raws);
let rows = r.details(), by = (id) => rows.filter((x) => x.id === id)[0];
assert.deepStrictEqual(by('580F').raw, [0x58]);
assert.strictEqual(by('580F').value, 18);
assert.strictEqual(by('580F').why, null);
assert.deepStrictEqual(by('5927').raw, [0xFF]);
assert.strictEqual(by('5927').value, null);
assert.strictEqual(by('5927').why, 'out of range');
assert.strictEqual(by('4A2D').why, 'left out');
assert.strictEqual(by('5891').why, 'reading', 'never asked');
r.note(['5891'], [0x7F, 0x22, 0x31], {}, {});
r.note(['5814'], [0x7F, 0x22, 0x21], {}, {});
r.note(['5896'], null, {}, {});
rows = r.details();
assert.strictEqual(by('5891').why, 'refused');
assert.strictEqual(by('5891').code, 0x31);
assert.strictEqual(by('5814').why, 'busy');
assert.strictEqual(by('5896').why, 'no answer');
// asked on its own three times while the unit answered, never given: not on this car
r.tries.torque = D.SINGLE_TRIES;
assert.strictEqual(r.details().filter((x) => x.id === '5891')[0].why, 'not on this car');
// one that once gave a value is never called not on this car
r.seen.pedal = true; r.tries.pedal = 9;
assert.strictEqual(r.details().filter((x) => x.id === '5814')[0].why, 'busy');
assert.strictEqual(rows.length, Object.keys(D.DIDS).length, 'every identifier, in order');

// single(): the OBD stand-in names its PID and keeps its own bytes
(async () => {
    // (T723, F268) a single read counts toward "not on this car" only when its own read was answered: a reply or a
    // refusal, never busy (7F 21, 7F 78) or no reply
    for (const [reply, answered] of [[[0x7F, 0x22, 0x31], true], [[0x7F, 0x22, 0x21], false], [[0x7F, 0x22, 0x78], false], [null, false], [[0x62, 0x58, 0x91], true]]) {
        const q = new D.DmeReader({ read: async () => reply }, {});
        await q.single('lambda');
        assert.strictEqual(q.singleAnswered, answered, 'answered for ' + JSON.stringify(reply));
    }
    const link = { read: async () => [0x7F, 0x22, 0x31], physical: async () => [0x41, 0x0B, 0x96] };
    const s = new D.DmeReader(link, {});
    const v = await s.single('manifold');
    assert.strictEqual(v, 1.5);
    const e = s.details().filter((x) => x.id === '4A2D')[0];
    assert.deepStrictEqual(e.raw, [0x96]);
    assert.strictEqual(e.via, 'OBD 0B');
    assert.strictEqual(e.value, 1.5);

    // F223: once its own identifier answered, a miss is no value for PIN_MS, never its OBD form; after that, the OBD form again
    let didUp = true, obdAsked = 0;
    const pinned = new D.DmeReader({ read: async () => (didUp ? [0x62, 0x4A, 0x2D, 0x0B, 0xB8] : [0x7F, 0x22, 0x31]),
        physical: async () => { obdAsked++; return [0x41, 0x0B, 0x96]; } }, {});
    const fromDid = await pinned.single('manifold');
    assert.ok(typeof fromDid === 'number' && fromDid !== 1.5, 'the identifier\'s own value');
    didUp = false;
    assert.strictEqual(await pinned.single('manifold'), null, 'a miss right after stays a miss');
    assert.strictEqual(obdAsked, 0, 'the OBD form is not even asked');
    pinned.didAt.manifold -= D.PIN_MS;
    assert.strictEqual(await pinned.single('manifold'), 1.5, 'long after: the OBD form stands in');
    assert.strictEqual(obdAsked, 1);
    console.log('ok   F223: a value whose identifier answered is not swapped to its OBD form on one miss');

    // the page: in the tabs once the unit gave a value or in the demo; every text fits
    const vals = { demo: 'off', units: 'metric' };
    const m = new Model({ settings: { get: (k) => vals[k], set: (k, x) => { vals[k] = x; } }, demo: () => false });
    m.has = () => false;
    assert.ok(P.tabsFor(m).indexOf('Engine') < 0, 'no engine unit: no page');
    const wide = Object.keys(D.DIDS).map((k, i) => ({ id: k, name: D.DIDS[k].name, raw: i % 3 ? [0xFF, 0xFF] : null, value: i % 3 === 1 ? 1234.5 : null,
        via: i === 4 ? 'OBD 70' : null, why: i % 3 === 1 ? null : i % 3 === 2 ? 'out of range' : 'refused', code: 0x31 }));
    m.engineView = () => ({ state: 'NO ANSWER', rows: wide });
    assert.ok(P.tabsFor(m).indexOf('Engine') >= 0, 'a value came: the page');
    const bad = [], all = [];
    ['metric', 'imperial'].forEach((u) => [[1920, 720], [1440, 540]].forEach(([W, H]) => [0, 99].forEach((off) => {
        vals.units = u; m.ui.page = 'Engine'; m.ui.engOff = off;
        const cv = new Recorder(W, H), text = cv.text;
        cv.text = function (s, x, y, size, c, o) {
            const w = text.apply(this, arguments), a = o && o.align, x0 = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
            all.push(String(s));
            if (x0 < -2 || x0 + w > W + 2) bad.push(u + ' ' + W + ': "' + s + '"');
            return w;
        };
        P.draw(cv, m, 1);
    })));
    assert.strictEqual(bad.length, 0, bad.join('\n'));
    const s2 = all.join(' ');
    ['NO ANSWER', 'refused, code 31', 'FF FF, no value', '(OBD 70)', '580F', 'Fuel rail'].forEach((x) => assert.ok(s2.indexOf(x) >= 0, 'drawn: ' + x));
    // the link that never opens: NO LINK after a failed open or OPEN_MS pending, WAITING before (T758)
    assert.strictEqual(P.engineLinkState(0, 0, 50000), 'WAITING');
    assert.strictEqual(P.engineLinkState(0, 1000, 1000 + P.OPEN_MS - 1), 'WAITING');
    assert.strictEqual(P.engineLinkState(0, 1000, 1000 + P.OPEN_MS), 'NO LINK');
    assert.strictEqual(P.engineLinkState(900, 0, 1000), 'NO LINK');
    console.log('ok   Datalog Engine page: bytes, value or why none, OBD stand-in, link chip, fits (T321)');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
