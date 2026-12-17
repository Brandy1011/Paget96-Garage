'use strict';
// Datalog's files wait while a measurement runs or may begin (T700, I364): saver.js, and the model's busy()
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Saver, LEARNED_MS } = require('../apps/p96_datalog/saver');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-saver-'));
const f = (n) => path.join(dir, n);
const read = (n) => { try { return fs.readFileSync(f(n), 'utf8'); } catch (e) { return null; } };

// not held: written at once, a failure thrown to the caller
{
    const s = new Saver();
    s.write(f('a.json'), '1');
    assert.strictEqual(read('a.json'), '1');
    assert.throws(() => s.write(path.join(dir, 'no', 'x.json'), '1'));
}
// held: nothing while busy, the newest text once calm
{
    const s = new Saver();
    let busy = true;
    s.hold(() => busy);
    s.write(f('runs.json'), 'first');
    s.write(f('runs.json'), 'second');
    assert.strictEqual(read('runs.json'), null);
    assert.strictEqual(s.tick(1000), 0);
    assert.strictEqual(read('runs.json'), null);
    busy = false;
    assert.strictEqual(s.tick(2000), 1);
    assert.strictEqual(read('runs.json'), 'second');
    assert.strictEqual(s.waiting, 0);
}
// a busy() that throws counts as busy; the whole file through a temp file; null removes it
{
    const s = new Saver();
    s.hold(() => { throw new Error('x'); });
    s.write(f('w.json'), 'whole', { whole: true });
    assert.strictEqual(s.tick(1), 0);
    s.hold(() => false);
    s.tick(2);
    assert.strictEqual(read('w.json'), 'whole');
    assert.ok(!fs.existsSync(f('w.json.tmp')));
    s.write(f('w.json'), null);
    s.tick(3);
    assert.strictEqual(read('w.json'), null);
}
// a learned value at most every 20 s, flush() writes everything
{
    const s = new Saver();
    s.hold(() => false);
    s.write(f('shifts.json'), 'a', { learned: true });
    s.tick(100000);
    assert.strictEqual(read('shifts.json'), 'a');
    s.write(f('shifts.json'), 'b', { learned: true });
    assert.strictEqual(s.tick(100000 + LEARNED_MS - 1), 0);
    assert.strictEqual(read('shifts.json'), 'a');
    assert.strictEqual(s.tick(100000 + LEARNED_MS), 1);
    assert.strictEqual(read('shifts.json'), 'b');
    s.write(f('shifts.json'), 'c', { learned: true });
    s.hold(() => true);
    s.flush();
    assert.strictEqual(read('shifts.json'), 'c');
}
// a failed write while held is logged, never thrown
{
    const s = new Saver();
    const warned = [];
    s.hold(() => false, { warn: (m) => warned.push(m) });
    s.write(path.join(dir, 'no', 'y.json'), '1');
    assert.doesNotThrow(() => s.tick(1));
    assert.strictEqual(warned.length, 1);
}
// the model: busy while a run waits or runs, a pull or a braking goes on, or the pedal is at 60 % or more
{
    const { Model } = require('../apps/p96_datalog/model');
    const m = new Model({ settings: { get: () => undefined }, dataDir: null, demo: () => false });
    const base = m.busy();
    assert.strictEqual(typeof base, 'boolean');
    m.real = { state: 'ready' };
    assert.strictEqual(m.busy(), true);
    m.real = { state: 'run' };
    assert.strictEqual(m.busy(), true);
    m.real = { state: 'wait' };
    m.realDyno = { cur: null }; m.realLaps = { cur: null }; m.realBrakes = { tries: {} }; m.realRolls = { tries: {} }; m.pedalNow = 20;
    assert.strictEqual(m.busy(), false);
    m.pedalNow = 60;
    assert.strictEqual(m.busy(), true);
    m.pedalNow = null; m.realBrakes = { tries: { 1000: {} } };
    assert.strictEqual(m.busy(), true);
    m.realBrakes = { tries: {} }; m.realDyno = { cur: {} };
    assert.strictEqual(m.busy(), true);
    m.realDyno = { cur: null }; m.realLaps = { cur: {} };
    assert.strictEqual(m.busy(), true);
}
// every tracker of Datalog writes through the saver, none with its own writeFileSync
{
    const app = path.join(__dirname, '..', 'apps', 'p96_datalog');
    ['runs.js', 'dyno.js', 'shifts.js', 'laps.js', 'brakes.js', 'rolling.js', 'beforeafter.js', 'model.js'].forEach((n) => {
        const src = fs.readFileSync(path.join(app, n), 'utf8');
        assert.ok(!/writeFileSync/.test(src), n + ' writes on its own');
        assert.ok(/SV\.saver\.write\(/.test(src), n + ' does not write through the saver');
    });
}
// the saver, the cockpit sets and the notes in main.js write through kit durable writeWhole, flushed before the swap (F402)
{
    const app = path.join(__dirname, '..', 'apps', 'p96_datalog');
    ['saver.js', 'cockpit.js', 'main.js'].forEach((n) => {
        const src = fs.readFileSync(path.join(app, n), 'utf8');
        assert.ok(!/writeFileSync/.test(src), n + ' writes without durable');
        assert.ok(/durable\.writeWhole\(/.test(src), n + ' does not write through durable');
    });
}
fs.rmSync ? fs.rmSync(dir, { recursive: true, force: true }) : null;
console.log('p96_datalog_saver: ok');
