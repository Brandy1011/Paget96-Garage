// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/runtime/gauges.js g.hold: the digits of a readout, stat tile, radial dial and needle dial change at most every
 * 200 ms (or g.hold ms), the value in between is held; without g.hold every value is written as before. A value that
 * goes missing shows '--' at once.
 *
 *   node tests/kit_gauge_hold.test.js
 */
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'kit', 'runtime', 'gauges.js'));

let now = 1000000;
Date.now = () => now;

// a canvas that takes any call; text() remembers what was written in the 'num' font
function canvas() {
    const out = [];
    const cv = new Proxy({ textScale: 1, extra: 0 }, {
        get(o, k) {
            if (k in o) return o[k];
            if (k === 'texts') return out;
            if (k === 'textWidth') return (s, size) => String(s).length * size * 0.5;
            if (k === 'text') return (s, x, y, size, c, opt) => { if (opt && opt.font === 'num') out.push(String(s)); };
            return () => cv;
        },
    });
    return cv;
}
const T = { text: '#fff', dim: '#888', accent: '#0af', accent2: '#fa0', track: '#222', tick: '#666', crit: '#f00', name: 'test' };

function digits(draw, g) { const cv = canvas(); draw(cv, g); return cv.texts[cv.texts.length - 1]; }

const kinds = {
    readout: (cv, g) => G.readout(cv, T, 10, 10, g),
    stat: (cv, g) => G.stat(cv, T, 10, 10, 300, 200, g),
    radial: (cv, g) => G.radial(cv, T, 300, 300, 120, Object.assign({ max: 8000, smooth: false }, g)),
    needle: (cv, g) => G.needle(cv, T, 600, 300, 120, Object.assign({ max: 8000, smooth: false }, g)),
};

Object.keys(kinds).forEach((k) => {
    const d = kinds[k];
    // held: 50 ms later the first value still shows; after 200 ms the new one
    now += 10000;
    assert.strictEqual(digits(d, { value: 3000, hold: true }), '3000', k + ': first value');
    now += 50;
    assert.strictEqual(digits(d, { value: 3125, hold: true }), '3000', k + ': held within 200 ms');
    now += 160;
    assert.strictEqual(digits(d, { value: 3250, hold: true }), '3250', k + ': changed after 200 ms');
    // a number of ms
    now += 50;
    assert.strictEqual(digits(d, { value: 3500, hold: 40 }), '3500', k + ': hold 40 ms over');
    // missing value: '--' at once
    now += 10;
    assert.strictEqual(digits(d, { value: null, hold: true }), '--', k + ': missing at once');
    // no hold: every value
    now += 10000;
    assert.strictEqual(digits(d, { value: 1000 }), '1000', k + ': no hold');
    now += 10;
    assert.strictEqual(digits(d, { value: 1100 }), '1100', k + ': no hold follows every value');
});

console.log('kit_gauge_hold: ok');
