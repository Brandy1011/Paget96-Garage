// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/* The ZF 8HP gearbox page (T202): only known variants, only 22 reads, exact lengths, no value never a number. */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const ZF = require(path.join(APP, 'zf8hp'));
const M = require(path.join(APP, 'model'));

let n = 0, failed = 0;
function t(name, fn) { n++; try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); } }
const r = (did, bytes) => [0x62, did >> 8, did & 0xFF].concat(bytes);

t('the variant from 62 F1 50, and only the two known ones get a plan', () => {
    assert.strictEqual(ZF.variantOf([0x62, 0xF1, 0x50, 0x0F, 0x25, 0xD0, 0x01]), '0F25D0');
    assert.strictEqual(ZF.variantOf([0x7F, 0x22, 0x31]), null);
    assert.ok(ZF.plan('0F25D0') && ZF.plan('0F21E0'));
    assert.strictEqual(ZF.plan('0F21D0'), null);
    assert.strictEqual(ZF.decode('0F21D0', {}), null);
    assert.ok(ZF.plan('0F25D0').slow.indexOf(0x4441) >= 0);
    assert.strictEqual(ZF.plan('0F21E0').slow.indexOf(0x4441), -1, 'the hybrid\'s bands come in another layout');
});

t('live values decode as the unit\'s description says', () => {
    const z = ZF.decode('0F25D0', {
        0x6000: r(0x6000, [124]), 0x6005: r(0x6005, [111]), 0x601D: r(0x601D, [0xFF]),
        0xDA2A: r(0xDA2A, [0x06, 0x5E, 0x04, 0x9C]), 0xDA2E: r(0xDA2E, [8, 3]), 0xDA34: r(0xDA34, [0x06, 0x72]), 0xDA22: r(0xDA22, [0, 3]),
    });
    assert.strictEqual(z.oil, 84); assert.strictEqual(z.chip1, 71); assert.strictEqual(z.chip2, null, 'FF is no value');
    assert.strictEqual(z.input, 1630); assert.strictEqual(z.output, 1180); assert.strictEqual(z.engine, 1650);
    assert.strictEqual(z.gear, '6'); assert.strictEqual(z.selector, 'D'); assert.strictEqual(z.tcc, 'locked, low');
});

t('a reply of another length, another identifier or a refusal is no value', () => {
    const z = ZF.decode('0F25D0', { 0x6000: r(0x6000, [124, 0]), 0xDA2A: r(0xDA34, [0, 1, 0, 1]), 0xDA34: [0x7F, 0x22, 0x31], 0xDA2E: r(0xDA2E, [8, 3]) });
    assert.strictEqual(z.oil, null); assert.strictEqual(z.input, null); assert.strictEqual(z.engine, null);
    assert.strictEqual(ZF.decode('0F25D0', {}), null, 'nothing answered: nothing to show');
    // a full scale or negative shaft speed and an unknown gear are no values either
    const w = ZF.decode('0F25D0', { 0xDA2A: r(0xDA2A, [0x7F, 0xFF, 0xFF, 0xF0]), 0xDA2E: r(0xDA2E, [12, 9]), 0x6000: r(0x6000, [100]) });
    assert.strictEqual(w.input, null); assert.strictEqual(w.output, null); assert.strictEqual(w.gear, null); assert.strictEqual(w.selector, null);
    assert.strictEqual(w.oil, 60);
});

t('slow values: oil level window, hours worked, clutch packs little endian, oil bands', () => {
    const secs = new Array(23).fill(0); secs[7] = 3600 * 90; secs[16] = 3600 * 10;
    const bands = []; secs.forEach((s) => bands.push(s >>> 24, (s >> 16) & 255, (s >> 8) & 255, s & 255));
    const z = ZF.decode('0F25D0', {
        0xDB03: r(0xDB03, [70, 90]), 0xDB04: r(0xDB04, [0x02, 0x58, 0x03, 0x84]), 0x6081: r(0x6081, [0, 0x01, 0xFF, 0xFE]),
        0x413A: r(0x413A, [12, 0, 0xF8, 0xFF, 30, 0, 4, 0, 0xF0, 0xFF]), 0x4140: r(0x4140, [2, 0, 0, 0, 6, 0, 0xFF, 0xFF, 3, 0]), 0x4131: r(0x4131, [0x9C, 1, 0, 0, 0, 0, 0, 0, 0, 0]),
        0x4441: r(0x4441, bands),
    });
    assert.deepStrictEqual(z.oilWindow, [30, 50]);
    assert.deepStrictEqual(z.rpmWindow, [600, 900]);
    assert.strictEqual(z.hours, 2184.5, '131070 min');
    assert.deepStrictEqual(z.fill.pressure, [12, -8, 30, 4, -16]);
    assert.deepStrictEqual(z.fill.fast, [2, 0, 6, -1, 3]);
    assert.deepStrictEqual(z.fill.evals, [412, 0, 0, 0, 0]);
    assert.strictEqual(z.bands.length, 23);
    assert.strictEqual(z.bands[7].share, 90); assert.strictEqual(z.bands[16].hours, 10);
    // the hybrid's plan never decodes the bands, even when a reply came
    assert.strictEqual(ZF.decode('0F21E0', { 0x4441: r(0x4441, bands), 0x6000: r(0x6000, [100]) }).bands, null);
});

t('what it says: hot oil first, a hot life, the level window', () => {
    assert.strictEqual(ZF.says({ oil: 135 })[0].state, 'bad');
    assert.strictEqual(ZF.says({ oil: 125 })[0].state, 'watch');
    assert.strictEqual(ZF.says({ oil: 80 })[0].state, 'ok');
    const b = ZF.BANDS.map((band, i) => ({ band: band, hours: 1, share: i === 16 ? 6 : 0 }));
    assert.ok(ZF.says({ oil: 80, bands: b }).some((x) => /over 125 C/.test(x.text)));
    assert.ok(ZF.says({ oilWindow: [30, 50], rpmWindow: [600, 900] }).some((x) => /between 30 and 50 C and the engine between 600 and 900 rpm/.test(x.text)));
    assert.deepStrictEqual(ZF.says(null), []);
});

t('the page shows only once the gearbox named a known variant, right after Fluids', () => {
    assert.strictEqual(M.pagesFor({}, {}).indexOf(M.ZF_PAGE), -1);
    const p = M.pagesFor({ oilTemp: true, zf: true }, {});
    assert.strictEqual(p.indexOf(M.ZF_PAGE), p.indexOf(5) + 1);
    assert.strictEqual(require(path.join(APP, 'view')).TABS[M.ZF_PAGE], 'Gearbox');
});

t('read only: the gearbox code sends 22 and nothing else, and asks its variant once per start after a scan', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const body = src.slice(src.indexOf('let zfTimer'), src.indexOf('/* ---------- Head unit: every 10 s'));
    assert.ok(body.length > 500);
    assert.ok(!/link\.(write|grant|clear|send)|0x2E|0x31|0x14|0x10,/.test(body), 'no write, routine, clear or session');
    assert.ok(/reader\.read\(ZF\.UNIT/.test(body));
    assert.ok(/zfAsked = true/.test(body) && /live\.units\.some\(\(u\) => u\.addr === ZF\.UNIT\)/.test(body));
    const zsrc = fs.readFileSync(path.join(APP, 'zf8hp.js'), 'utf8');
    assert.ok(/cauliflowermossgrape\/idrive7-apps/.test(zsrc) && /MIT/.test(zsrc), 'where the identifiers come from');
});

console.log(n + ' tests, ' + failed + ' failed');
if (failed) process.exit(1);
