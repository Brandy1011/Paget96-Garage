// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * T689 (F205): every timer and event handler of the HUD is guarded. An error thrown from a timer or a socket's event
 * ends the app, and on the head unit an app's first crash wipes its data folder, the second uninstalls it. A body is
 * guard.wrap() or safe() (nav.js), or the cluster-render client's own _safe(), or only ends a wait (res, rej, end), or
 * catches its own. Listeners of the cluster-render client go through its emit(), which catches them. Plain node:
 *
 *   node tests/p96_hud_timers.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const DIR = path.join(__dirname, '..', 'apps', 'p96_hud');
const src = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('every timer and event handler in every file of the HUD is guarded', () => {
    const OK = /^(guard\.wrap\(|safe\(|this\._safe\(|(res|rej|end)\s*[,)]|\(\) => \{ try \{|\(\) => end\(|\(e\) => end\(|\(\) => \{ clearTimeout\(t\); try)/;
    // cluster-render listeners: the client's emit() catches them (tested below)
    const CR = /^this\.cr\.on\('/;
    const bare = [];
    fs.readdirSync(DIR).filter((f) => /\.js$/.test(f)).forEach((f) => {
        src(f).split(/\r?\n/).forEach((l, i) => {
            if (/^\s*(\*|\/\/)/.test(l)) return;
            const re = /\b(setTimeout|setInterval)\(|([\w.]+)\.(on|once)\('[\w-]+',\s*/g;
            let m;
            while ((m = re.exec(l))) {
                const rest = l.slice(m.index + m[0].length);
                if (OK.test(rest)) continue;
                if (CR.test(l.slice(m.index).replace(/^\s+/, '')) && f !== 'cluster_render_client.js') continue;
                if (f === 'cluster_render_client.js' && /^\(\) => \{\}\)/.test(rest)) continue;          // socket 'error': nothing to do
                if (f === 'mapget.js' && /^\(\) => \{ try \{ req\.abort\(\); \}/.test(rest)) continue;
                if (f === 'mapget.js' && /^\(b\) => \{ idle\(\); n \+= b\.length;[^\n]*try \{ onData\(b\); \} catch/.test(rest)) continue;
                if (f === 'mapget.js' && /^\(b\) => \{$/.test(rest)) continue;                          // gz data, checked below
                bare.push(f + ':' + (i + 1) + ' ' + rest.slice(0, 50));
            }
        });
    });
    assert.deepStrictEqual(bare, []);
    assert.ok(/try \{ gz\.unpipe\(out\); out\.end\(\); \} catch/.test(src('mapget.js')), 'the unpack limit catches its own');
});

test('every cluster-render client of the HUD reports a failure to the log', () => {
    ['glass.js', 'panel.js', 'coldmark.js'].forEach((f) => {
        assert.ok(/this\.cr = this\._client\(\);\s*\n\s*this\.cr\.onFail = \(where, e\) => this\.log\.warn\(/.test(src(f)), f);
    });
});

const { ClusterRender } = require('../apps/p96_hud/cluster_render_client');

test('a listener that throws is reported, not thrown into the socket', () => {
    const cr = new ClusterRender('p96_test', '/nowhere');
    const said = [];
    cr.onFail = (where, e) => said.push(where + ': ' + e.message);
    cr.on('status', () => { throw new Error('bad text'); });
    assert.doesNotThrow(() => cr._event({ ev: 'status', text: 'x' }));
    assert.deepStrictEqual(said, ['status: bad text']);
    // with no onFail, or one that throws itself, still nothing leaves
    cr.onFail = () => { throw new Error('log gone'); };
    assert.doesNotThrow(() => cr._event({ ev: 'status', text: 'x' }));
    cr.onFail = null;
    assert.doesNotThrow(() => cr._event({ ev: 'status', text: 'x' }));
    // a good listener still gets its event and the emit's answer
    let got = null;
    const cr2 = new ClusterRender('p96_test', '/nowhere');
    cr2.on('budget', (cap) => { got = cap; });
    assert.strictEqual(cr2.emit('budget', 300), true);
    assert.strictEqual(got, 300);
    assert.strictEqual(cr2.emit('nobody'), false);
});

test('a socket handler that throws is reported, the client goes on', () => {
    const cr = new ClusterRender('p96_test', '/nowhere');
    const said = [];
    cr.onFail = (where, e) => said.push(where + ': ' + e.message);
    const sock = new EventEmitter();
    sock.destroy = () => {};
    cr.sock = sock;
    cr._data = () => { throw new Error('torn frame'); };
    const h = cr._safe('data', (d) => { if (cr.sock === sock) cr._data(d); });
    assert.doesNotThrow(() => h(Buffer.alloc(8)));
    assert.deepStrictEqual(said, ['data: torn frame']);
});

test('the reconnect after a close is guarded too', () => {
    const s = src('cluster_render_client.js');
    assert.ok(/sock\.on\('close', this\._safe\('close'/.test(s));
    assert.ok(/setTimeout\(this\._safe\('reconnect'/.test(s));
    assert.ok(/sock\.on\('connect', this\._safe\('connect'/.test(s));
    assert.ok(/sock\.on\('data', this\._safe\('data'/.test(s) && /sock\.on\('drain', this\._safe\('drain'/.test(s));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(tests.length + ' tests, ' + failed + ' failed');
    if (failed) process.exit(1);
})();
