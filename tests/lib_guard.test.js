// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * lib/guard.js (F286, T653): an app's own timers never end the app. A throw and a rejected promise are logged once a
 * minute per name with the count, counted errors trip after TRIP_N in TRIP_MS, reset() starts clean, the kill file
 * keeps it tripped while it is there, and a log that throws is swallowed too.
 *
 *   node tests/lib_guard.test.js
 */
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'lib', 'guard'));

let failed = 0, count = 0;
const test = async (name, fn) => {
    count++;
    try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
};
const mk = (opts) => {
    const lines = [], st = { t: 0 };
    const g = new G.Guard({ warn: (m) => lines.push(String(m)) }, Object.assign({ tag: 'lights', now: () => st.t }, opts || {}));
    return { g, lines, st };
};

(async () => {
    await test('a throw is caught, logged with the tag, its place and once a minute with the count', () => {
        const { g, lines, st } = mk();
        const f = g.wrap('poll', () => { throw new Error('bad read'); });
        assert.strictEqual(f(), undefined);
        assert.strictEqual(lines.length, 1);
        assert(/^lights: poll failed: bad read \(lib_guard\.test\.js:\d+\)$/.test(lines[0]), lines[0]);
        for (let i = 0; i < 3; i++) { st.t += 1000; f(); }
        assert.strictEqual(lines.length, 1, 'quiet inside the minute');
        st.t += G.LOG_EVERY_MS; f();
        assert.strictEqual(lines.length, 2);
        assert(/\(3 more since the last line\)/.test(lines[1]), lines[1]);
        assert.strictEqual(g.count('poll'), 5);
        assert.strictEqual(g.tripped(), false, 'uncounted errors never trip');
    });

    await test('a return value and this pass through', () => {
        const { g } = mk();
        const o = { k: 7, f: g.wrap('x', function (a) { return this.k + a; }) };
        assert.strictEqual(o.f(3), 10);
    });

    await test('a rejected promise is caught the same way', async () => {
        const { g, lines } = mk();
        let unhandled = null;
        const on = (e) => { unhandled = e; };
        process.on('unhandledRejection', on);
        g.wrap('save', async () => { throw new Error('disk full'); })();
        await new Promise((r) => setTimeout(r, 20));
        process.removeListener('unhandledRejection', on);
        assert.strictEqual(unhandled, null);
        assert.strictEqual(g.count('save'), 1);
        assert(/save failed: disk full/.test(lines[0]), lines[0]);
    });

    await test('counted errors trip after TRIP_N in TRIP_MS, slower ones do not; reset starts clean', () => {
        const { g, st } = mk();
        const f = g.wrap('show', () => { throw new Error('x'); }, true);
        for (let i = 0; i < G.TRIP_N; i++) { f(); st.t += G.TRIP_MS / (G.TRIP_N - 1) + 1; }
        assert.strictEqual(g.tripped(), false, 'spread over more than TRIP_MS');
        const s = mk(), h = s.g.wrap('show', () => { throw new Error('x'); }, true);
        for (let i = 0; i < G.TRIP_N - 1; i++) { h(); s.st.t += 100; }
        assert.strictEqual(s.g.tripped(), false);
        h();
        assert.strictEqual(s.g.tripped(), true);
        assert(s.lines.some((l) => /stopped until turned off and on/.test(l)));
        s.g.reset();
        assert.strictEqual(s.g.tripped(), false);
        h();
        assert.strictEqual(s.g.tripped(), false, 'one error after reset');
    });

    await test('the kill file keeps it tripped while it is there, looked for at most every KILL_EVERY_MS', () => {
        let there = false, looks = 0;
        const { g, lines, st } = mk({ killFile: 'D:/x/DISABLE', exists: () => { looks++; return there; } });
        assert.strictEqual(g.tripped(), false);
        there = true;
        assert.strictEqual(g.tripped(), false, 'not looked again yet');
        st.t += G.KILL_EVERY_MS;
        assert.strictEqual(g.tripped(), true);
        assert.strictEqual(looks, 2);
        assert(lines.some((l) => /kill file is there/.test(l)));
        there = false; st.t += G.KILL_EVERY_MS;
        assert.strictEqual(g.tripped(), false);
        assert(/kill file is gone/.test(lines[lines.length - 1]));
    });

    await test('a log that throws and no log at all end nothing', () => {
        const g = new G.Guard({ warn() { throw new Error('log broke'); } }, { now: () => 0 });
        const f = g.wrap('a', () => { throw new Error('x'); }, true);
        for (let i = 0; i < G.TRIP_N; i++) f();
        assert.strictEqual(g.tripped(), true);
        const n = new G.Guard(null);
        n.wrap('b', () => { throw new Error('y'); })();
        assert.strictEqual(n.count('b'), 1);
        assert.strictEqual(n.tag, 'app');
    });

    console.log((failed ? 'FAILED ' + failed + ' of ' : 'all ') + count + (failed ? '' : ' passed'));
    process.exit(failed ? 1 : 0);
})();
