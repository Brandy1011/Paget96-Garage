// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// lib/ui.js cards hold their digits with g.hold as the kit gauges do (T715, I226): the number written changes at most
// every 200 ms (or g.hold ms) while the arc follows every value; without g.hold every value is written.
//   node tests/ui_hold.test.js
const assert = require('assert');
const UI = require('../lib/ui');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

/** A canvas that does nothing but keep the texts and the arcs drawn. */
function canvas() {
    const texts = [], arcs = [];
    const base = { w: 1600, h: 900, textScale: 1, texts: texts, arcs: arcs,
        text: (s) => { texts.push(String(s)); return 10; }, textWidth: () => 10, arc: function () { arcs.push(arguments[5]); } };
    return new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => 0) });
}
let clock = 1.8e12;
const realNow = Date.now;
Date.now = () => clock;
process.on('exit', () => { Date.now = realNow; });

const draw = {
    stat: (cv, g, k) => UI.stat(cv, 20, 20 + k, 400, 200, g),
    values: (cv, g, k) => UI.values(cv, 20, 300 + k, 400, 120, [g]),
    ring: (cv, g, k) => UI.ring(cv, 800 + k, 400, 150, Object.assign({ min: 0, max: 8000 }, g)),
};
Object.keys(draw).forEach((name, k) => {
    test(name + ': with hold the digits change at most every 200 ms', () => {
        const g = { label: 'Engine speed ' + name, unit: 'rpm', smooth: false, hold: true, decimals: 0 };
        const shown = (v) => { const cv = canvas(); draw[name](cv, Object.assign({}, g, { value: v }), k); return cv.texts; };
        assert(shown(3000).indexOf('3000') >= 0, 'the first value at once');
        clock += 50;
        const t = shown(3150);
        assert(t.indexOf('3000') >= 0 && t.indexOf('3150') < 0, 'held: ' + t);
        clock += 160;
        assert(shown(3300).indexOf('3300') >= 0, 'the newest once 200 ms are up');
        clock += 1000;
    });
    test(name + ': without hold every value is written', () => {
        const g = { label: 'Engine speed free ' + name, unit: 'rpm', smooth: false, decimals: 0 };
        const shown = (v) => { const cv = canvas(); draw[name](cv, Object.assign({}, g, { value: v }), k + 7); return cv.texts; };
        shown(3000);
        clock += 50;
        assert(shown(3150).indexOf('3150') >= 0);
        clock += 1000;
    });
});

test('ring: the arc follows every value while the digits hold', () => {
    const g = { label: 'Arc', min: 0, max: 8000, smooth: false, hold: 500, decimals: 0 };
    const at = (v) => { const cv = canvas(); UI.ring(cv, 300, 300, 150, Object.assign({}, g, { value: v })); return cv; };
    const a = at(2000);
    clock += 100;
    const b = at(6000);
    assert(b.texts.indexOf('2000') >= 0, 'digits held for 500 ms: ' + b.texts);
    assert.notDeepStrictEqual(a.arcs.slice(-1), b.arcs.slice(-1), 'the arc moved');
});
