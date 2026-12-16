// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// The vehicle order the car sends (lib/paints.js): the paint and the model from it, and what is asked when it is missing.
const assert = require('assert');
const P = require('../lib/paints');

/** Packs the five fields as the FA does: a version byte, then letters of 6 bits; two bytes of length before it. */
function pack(text) {
    let bits = '00000011';
    for (const c of text) bits += ('00000' + (c.charCodeAt(0) - 0x20).toString(2)).slice(-6);
    bits += '1000' + '000000000000';
    while (bits.length % 8) bits += '0';
    const fa = bits.match(/.{8}/g).map((x) => parseInt(x, 2));
    return [0, fa.length].concat(fa);
}
const link = (units) => ({ asked: [], read(ecu, did) { const k = ecu.toString(16) + ' ' + did.toString(16); this.asked.push(k); return Promise.resolve(units[k] ? [0x62, did >> 8, did & 255].concat(units[k]) : [0x7F, 0x22, 0x31]); } });
const ascii = (s) => Array.from(Buffer.from(s));

(async () => {
    const g20 = pack('0319G0205R110475KGSW');
    assert.deepStrictEqual(P.decodeOrder(g20), { built: { year: 2019, month: 3 }, series: 'G20', type: '5R11', paint: '475' });
    assert.strictEqual(P.modelOf(P.decodeOrder(g20)), 'G20');
    assert.strictEqual(P.modelOf(P.decodeOrder(pack('0622G0205R110475KGSW'))), 'G20');
    assert.strictEqual(P.modelOf(P.decodeOrder(pack('0722G0205R110C4EKGSW'))), 'G20 LCI');
    assert.strictEqual(P.decodeOrder(pack('0722G0205R110C4EKGSW')).paint, 'C4E');
    assert.strictEqual(P.modelOf(P.decodeOrder(pack('0123G0305R110300KGSW'))), 'G30');
    console.log('ok   month, series, type and paint out of the packed order; the G20 facelift from July 2022');

    [[], [0, 5, 1, 2], g20.slice(0, 12), ascii('G020#0319*5R11%0475&KGSW'), pack('1319G0205R110475KGSW'), pack('0319????5R110475KGSW')].forEach((b) => assert.strictEqual(P.decodeOrder(b), null));
    console.log('ok   anything else is not taken for one');

    let l = link({ '10 3f06': g20 });
    assert.deepStrictEqual(await P.detect(l), { paint: '475', model: 'G20' });
    assert.deepStrictEqual(l.asked, ['10 3f06']);
    l = link({ '40 3f06': g20 });
    assert.deepStrictEqual(await P.detect(l), { paint: '475', model: 'G20' });
    l = link({ '40 3f1c': ascii('G020#0319*5R11%0475&KGSW') });
    assert.deepStrictEqual(await P.detect(l), { paint: '475', model: null });
    l = link({});
    assert.deepStrictEqual(await P.detect(l), { paint: null, model: null });
    console.log('ok   the gateway first, then the body controller, then the order as text; nothing found is said');

    l = link({ '10 3f06': g20 });
    assert.deepStrictEqual(await P.detect(l, null, () => true), { paint: null, model: null });
    assert.deepStrictEqual(l.asked, []);
    console.log('ok   a car that is locked and left is not asked');

    // the head unit's own coding (T189): 4144 bytes, valid with 0x09 at 0x28, the data from 0x2c
    const coding = (series, trim, paint, flags) => {
        const b = Buffer.alloc(4144); b[0x28] = flags == null ? 0x09 : flags;
        b[0x2c + 0x12d + 0x1b] = series; b[0x2c + 0x3d] = trim; b[0x2c + 0x3c] = paint; return b;
    };
    assert.deepStrictEqual(P.fromCoding(coding(0x2a, 1, 0x41)), { series: 'G20', trim: 'M Sport', paintByte: 0x41, seriesByte: 0x2a, trimByte: 1 });
    assert.deepStrictEqual(P.fromCoding(coding(0x34, 8, 3, 0x0b)), { series: 'G30 LCI', trim: 'Sport Line', paintByte: 3, seriesByte: 0x34, trimByte: 8 });
    assert.deepStrictEqual(P.fromCoding(coding(0x77, 5, 3)), { series: null, trim: null, paintByte: 3, seriesByte: 0x77, trimByte: 5 });
    [coding(0x2a, 1, 0, 0x08), coding(0x2a, 1, 0, 0x01), Buffer.alloc(100), null].forEach((b) => assert.strictEqual(P.fromCoding(b), null));
    console.log('ok   series, trim and the paint number out of the head unit coding; not valid without 0x09, a short file is none');

    const fs = require('fs'), os = require('os'), path = require('path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96coding-')), file = path.join(dir, 'rawcodingdata');
    fs.writeFileSync(file, coding(0x2a, 4, 0x41));
    const lines = [], log = { info: (t) => lines.push(t), warn: (t) => lines.push(t) };
    l = link({});
    assert.deepStrictEqual(await P.detect(l, log, null, { coding: file }), { paint: null, model: 'G20' });
    assert.ok(lines.indexOf('car: head unit coding: series G20, trim xLine, paint number 0x41') >= 0, lines.join('\n'));
    l = link({ '10 3f06': pack('0722G0205R110C4EKGSW') });
    assert.deepStrictEqual(await P.detect(l, null, null, { coding: file }), { paint: 'C4E', model: 'G20 LCI' });
    l = link({ '10 3f06': g20 });
    assert.deepStrictEqual(await P.detect(l, null, () => true, { coding: file }), { paint: null, model: 'G20' });
    assert.deepStrictEqual(l.asked, []);
    assert.deepStrictEqual(await P.detect(link({}), null, null, { coding: path.join(dir, 'none') }), { paint: null, model: null });
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('ok   the coding is read from a file before any request: its series is the model where no vehicle order names one');
})().catch((e) => { console.error(e); process.exit(1); });
