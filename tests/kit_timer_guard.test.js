// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A throw in a kit timer or event never ends the app (F205: MainApp wipes an app's data after the first or second
 * unexpected end). The demo step (kit/runtime/car.js) goes on when an app's reset() throws, and the display's tick
 * handlers (kit/runtime/display.js) run each on its own, so one that throws stops neither the others nor the app.
 *
 *   node tests/kit_timer_guard.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
const Car = require(path.join(__dirname, '..', 'kit', 'runtime', 'car'));
const { Display } = require(path.join(__dirname, '..', 'kit', 'runtime', 'display'));

let failed = 0, count = 0;
const test = async (name, fn) => {
    count++;
    try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

signals.watch = () => new Promise(() => {});
const warned = [];
const log = { info() {}, warn(m) { warned.push(String(m)); }, error() {} };

(async () => {
    let uncaught = null;
    process.on('uncaughtException', (e) => { uncaught = e; });

    await test('the demo step goes on when an app reset() throws', async () => {
        const car = new Car({ log, spec: { config: {} }, signals, settings: { get: (k) => (k === 'demo' ? 'on' : undefined) } }, ['rpm']);
        let samples = 0;
        car.onSample(() => { samples++; }, () => { throw new Error('reset broke'); });
        await wait(400);
        assert.strictEqual(uncaught, null, 'no uncaught throw');
        assert.ok(car.demoActive, 'demo on');
        assert.ok(samples > 0, 'samples still come: ' + samples);
        assert.ok(warned.some((m) => /reset broke/.test(m)), 'the throw is logged');
    });

    await test('a tick handler that throws stops neither the others nor the app', async () => {
        const fake = { tickHandlers: [], log };
        let ran = 0;
        Display.prototype.onTick.call(fake, () => { throw new Error('tick broke'); });
        Display.prototype.onTick.call(fake, () => { ran++; });
        assert.doesNotThrow(() => Display.prototype._ticks.call(fake));
        assert.strictEqual(ran, 1);
    });

    await test('every tick handler call in display.js goes through _ticks()', async () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'runtime', 'display.js'), 'utf8');
        assert.ok(!/tickHandlers\.forEach\(\(fn\) => fn\(\)\)/.test(src), 'no raw call left');
    });

    console.log(count + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
