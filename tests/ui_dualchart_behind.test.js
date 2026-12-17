// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// lib/ui.js dualChart draws a pinned baseline pull behind the two curves (T716, T125, I111): thin and faint, on its
// own x points, against its side's axis, which grows to hold it; points outside the x range are left out.
//   node tests/ui_dualchart_behind.test.js
const assert = require('assert');
const UI = require('../lib/ui');
const test = (name, fn) => { fn(); console.log('ok   ' + name); };

/** A canvas that keeps the strokes (points, width, colour) and the texts drawn on it and on its layers. */
function canvas() {
    const strokes = [], texts = [];
    const base = { w: 1600, h: 900, textScale: 1, strokes: strokes, texts: texts,
        stroke: (pts, w, c) => { strokes.push({ pts: pts.map((p) => p.slice()), w: w, c: c }); },
        text: (s) => { texts.push(String(s)); return 10; }, textWidth: () => 10 };
    return new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => 0) });
}
const xs = [2000, 3000, 4000, 5000, 6000];
const left = { values: [100, 150, 200, 230, 220], color: '#ff6a3d', unit: 'hp', name: 'Power' };
const right = { values: [300, 340, 350, 330, 290], color: '#4aa3ff', unit: 'Nm', name: 'Torque' };
const opts = (o) => Object.assign({ smooth: false, xTicks: [2000, 4000, 6000], xUnit: 'rpm' }, o);
let at = 0;
const draw = (o) => { const cv = canvas(); cv.y0 = 20 + (at++) * 3; UI.dualChart(cv, 20, cv.y0, 900, 500, xs, left, right, opts(o)); return cv; };

test('without behind: two curves, as before', () => {
    assert.strictEqual(draw({}).strokes.length, 2);
});

test('a baseline on its own x points is drawn first, thinner and faint', () => {
    const cv = draw({ behind: [{ side: 'left', xs: [2500, 3500, 4500, 5500], values: [90, 140, 180, 200] }] });
    assert.strictEqual(cv.strokes.length, 3);
    const b = cv.strokes[0];
    assert(b.w < cv.strokes[1].w, 'thinner than the curves');
    assert.notStrictEqual(b.c, cv.strokes[1].c, 'not the full colour of its side');
});

test('the axis grows to hold a baseline above the current pull', () => {
    // the axes and their numbers are a cached layer; the torque curve's top sits lower once its axis is taller
    const top = (cv, k) => Math.min.apply(null, cv.strokes[k].pts.map((p) => p[1] - (cv.y0 || 0)));
    const plain = draw({});
    const tall = draw({ behind: [{ side: 'right', values: [400, 520, 560, 500, 450] }] });
    assert(top(tall, 2) > top(plain, 1) + 20, 'torque drawn lower: ' + top(plain, 1) + ' -> ' + top(tall, 2));
    assert(top(tall, 0) < top(tall, 2), 'the baseline peak above the current pull');
});

test('baseline points outside the x range are left out, short or empty ones are not drawn', () => {
    const cv = draw({ xRange: [2000, 6000], behind: [{ side: 'left', xs: [1000, 3000, 5000, 7000], values: [50, 140, 210, 260] },
        { side: 'left', values: [5] }, null] });
    assert.strictEqual(cv.strokes.length, 3);
    const lo = 20 + 0, hi = 20 + 900;
    cv.strokes[0].pts.forEach((p) => assert(p[0] >= lo && p[0] <= hi, 'inside the card: ' + p[0]));
});
