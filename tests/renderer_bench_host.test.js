// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * renderer/tools/bench_host.js: the kit's client against the 60 Hz stand-in keeps up without passing 60 frames a second,
 * counts the idle page's frames as the same as before and the gauge's as new, refuses a scene it does not know, and
 * says its figures are the host's only.
 *   node tests/renderer_bench_host.test.js
 */
const assert = require('assert');
const path = require('path');
const { bench, HZ } = require(path.join(__dirname, '..', 'renderer', 'tools', 'bench_host'));

(async () => {
    const g = await bench({ scene: 'gauge', seconds: 1 });
    assert.strictEqual(HZ, 60);
    assert.ok(g.fps > 20, 'keeps up: ' + g.fps);
    assert.ok(g.fps <= HZ + 2, 'never faster than the stand-in takes: ' + g.fps);
    assert.ok(g.frames > 0 && g.bytesPerFrame > 0, 'frames came with bytes');
    assert.strictEqual(g.sameAsBefore, 0, 'the gauge changes every frame');
    assert.ok(g.tickToFrameMs.mean >= 0 && g.tickToFrameMs.max >= g.tickToFrameMs.p95, 'latency figures');
    assert.ok(/host figures only/.test(g.note), 'says it is the host only');
    console.log('ok   gauge: ' + g.fps + ' a second, ' + g.bytesPerFrame + ' bytes a frame');

    const i = await bench({ scene: 'idle', seconds: 1 });
    assert.ok(i.frames > 0 && i.sameAsBefore === i.frames, 'the idle page is the same every frame: ' + i.sameAsBefore + ' of ' + i.frames);
    console.log('ok   idle: ' + i.sameAsBefore + ' of ' + i.frames + ' the same as before');

    await assert.rejects(bench({ scene: 'doom', seconds: 1 }), /scene/);
    console.log('ok   an unknown scene is refused');
})().catch((e) => { console.log('FAIL ' + (e && e.message || e)); process.exit(1); });
