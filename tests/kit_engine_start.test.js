// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The engine start's kind (kit/runtime/enginestart.js, T713, I338): the first of a trip after 3 min off or an off not
 * seen, a restart within 3 min or while moving, nothing for an engine already running when the app started; the stop
 * kept in RAM for an app restarted in between; Car.onEngineStart from the car's own engine speed.
 *
 *   node tests/kit_engine_start.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EngineStart } = require(path.join(__dirname, '..', 'kit', 'runtime', 'enginestart'));
const signals = require(path.join(__dirname, '..', 'kit', 'runtime', 'signals'));
const Car = require(path.join(__dirname, '..', 'kit', 'runtime', 'car'));

let failed = 0, count = 0;
const test = (name, fn) => {
    count++;
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};

const ram = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-start-'));
let t = 1000;                                       // head unit uptime, s
const make = (id) => new EngineStart(id || 'a', { ramDir: ram, uptime: () => t });

test('a restart within 3 min, the first of a trip after 3 min or more', () => {
    const es = make('a1');
    const seen = [];
    es.on((k) => seen.push(k));
    assert.strictEqual(es.feed(800), null, 'running at the app start tells nothing');
    assert.strictEqual(es.feed(0), null);
    t += 60;
    assert.strictEqual(es.feed(900), 'restart');
    assert.strictEqual(es.feed(1200), null, 'running on: no new start');
    es.feed(0);
    t += 180;
    assert.strictEqual(es.feed(700), 'first');
    assert.deepStrictEqual(seen, ['restart', 'first']);
    assert.strictEqual(es.last, 'first');
});
test('an off the app never saw counts as a new trip', () => {
    const es = make('a2');
    assert.strictEqual(es.feed(0), null);
    t += 5;
    assert.strictEqual(es.feed(800), 'first');
});
test('a start while moving (a hybrid) is a restart, never a new trip', () => {
    const es = make('a3');
    es.feed(800); es.feed(0);
    t += 600;
    assert.strictEqual(es.feed(1500, 50), 'restart');
});
test('no value changes nothing', () => {
    const es = make('a4');
    es.feed(800); es.feed(0);
    [undefined, null, NaN, 'x'].forEach((v) => assert.strictEqual(es.feed(v), null));
    t += 10;
    assert.strictEqual(es.feed(800), 'restart');
});
test('an app restarted between the stop and the start still knows the stop (RAM copy)', () => {
    const one = make('a5');
    one.feed(800); one.feed(0);
    t += 30;
    const two = make('a5');                         // a new run of the same app
    two.feed(0);
    t += 30;
    assert.strictEqual(two.feed(800), 'restart');
    two.feed(0);
    t += 400;
    const three = make('a5');
    three.feed(0);
    assert.strictEqual(three.feed(800), 'first');
});
test('a RAM folder that cannot be written: this run still knows', () => {
    const es = new EngineStart('a6', { ramDir: path.join(ram, 'no', 'such'), uptime: () => t });
    es.feed(800); es.feed(0);
    t += 10;
    assert.strictEqual(es.feed(800), 'restart');
});
test('a listener that throws does not stop the others', () => {
    const es = make('a7');
    let got = null;
    es.on(() => { throw new Error('x'); });
    es.on((k) => { got = k; });
    es.feed(0); es.feed(800);
    assert.strictEqual(got, 'first');
});
test('Car.onEngineStart from the engine speed, in rpm units', () => {
    const handlers = {};
    signals.watch = (iface, ver, fields) => { handlers[iface] = Object.assign(handlers[iface] || {}, fields); return new Promise(() => {}); };
    const log = { info() {}, warn() {}, error() {} };
    const car = new Car({ log, spec: { id: 'carstart', config: {} }, signals, settings: { get() {} } }, ['rpm', 'speed']);
    const kinds = [];
    assert.strictEqual(car.engineStartKind(), null);
    car.onEngineStart((k) => kinds.push(k));
    car.engineStart.ramDir = ram;
    car.engineStart.up = () => t;
    car.engineStart.file = path.join(ram, 'carstart.json');
    const rpm = handlers['de.bmw.infotainment.vehicle.CDS'].statusEngineSpeed2;
    rpm({ actualValueRPMEngineCrankshaft: 0 });
    t += 1;
    rpm({ actualValueRPMEngineCrankshaft: 3200 });     // 800 rpm
    rpm({ actualValueRPMEngineCrankshaft: 100 });      // 25 rpm: at rest
    t += 20;
    rpm({ actualValueRPMEngineCrankshaft: 3200 });
    assert.deepStrictEqual(kinds, ['first', 'restart']);
    assert.strictEqual(car.engineStartKind(), 'restart');
});

try { fs.rmSync(ram, { recursive: true, force: true }); } catch (e) { /* left in the temp folder */ }
console.log(count + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
