// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * How fast a start reaches "ready" (kit/runtime/mgu.js), with a stand-in for the head unit's SDK: an HMI that is slow to
 * take the settings screen's rows does not hold the app back, a tap that comes while the app starts opens it once it is
 * ready, and the record of starts (starts.js) has every step and how long an open took.
 *
 *   node tests/kit_start_order.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p96-start-'));
const js = path.join(root, 'source', 'javascript'), kit = path.join(js, 'kit');
[path.join(root, 'source'), js, kit, path.join(root, 'data'), path.join(root, 'rhmiData')].forEach((d) => fs.mkdirSync(d));
const from = path.join(__dirname, '..', 'kit', 'runtime');
fs.readdirSync(from).forEach((f) => { if (fs.statSync(path.join(from, f)).isFile()) fs.writeFileSync(path.join(kit, f), fs.readFileSync(path.join(from, f))); });
fs.writeFileSync(path.join(kit, 'app-spec.json'), JSON.stringify({ id: 'p96_t', title: 'T', version: '1.0.0',
    settings: [{ key: 'a', label: 'A', type: 'bool', default: false }], screens: [{ name: 'MAIN', kind: 'canvas', graphic: 'MAIN_GFX' }] }));
fs.writeFileSync(path.join(root, 'rhmiData', 'application.json'), JSON.stringify({ application: { entryPoints: [{ uuid: 'tile' }] } }));

const SLOW = 1500;                 // the HMI takes this long to take the settings screen's rows
const calls = [];
const slow = () => new Promise((res) => setTimeout(res, SLOW));
const comps = {};
function comp(name) {
    if (name === 'KIT_HMI_ID8') return undefined;
    if (!comps[name]) {
        const c = comps[name] = new EventEmitter();
        c.getId = () => name.length;
        c.updateResources = name === 'SETTINGS' ? slow : () => Promise.resolve();
        ['setValue', 'setRowCount', 'setProperty', 'setRowSelected'].forEach((k) => { c[k] = () => Promise.resolve(); });
    }
    return comps[name];
}
let app = null;
class OnlineApp extends EventEmitter {
    constructor() {
        super();
        app = this;
        this.startReason = 'AUTOSTART';
        const r = this.rhmiApplication = new EventEmitter();
        r.getByName = comp;
        r.mapEntryState = () => Promise.resolve();
        r.openEntryState = (uuid) => { calls.push('open ' + uuid); return Promise.resolve(); };
        r.openState = (n) => { calls.push('state ' + n); return Promise.resolve(); };
        r.closeState = () => Promise.resolve();
    }
    // the driver taps the tile while the platform's part of the start runs
    start() { return new Promise((res) => setTimeout(() => { this.emit('entryPointExecute', 'tile', 'user', 'T'); res(); }, 20)); }
    registerActive() { return Promise.resolve(); }
    registerHmiVisible() { return Promise.resolve(); }
    unregisterHmiVisible() { return Promise.resolve(); }
    getLastExecutedEntryPointUuid() { return undefined; }
    initialized() { calls.push('initialized'); this.readyAt = Date.now(); return Promise.resolve(); }
}
// anything else the kit asks of the SDK: a function that does nothing
const quiet = { info() {}, warn() {}, error() {}, debug() {}, on() {} };
const sdk = new Proxy({ OnlineApp, logging: { getSDKLogger: () => quiet } }, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? function () { return Promise.reject(new Error('not here')); } : undefined) });
const load = Module._load;
Module._load = function (id) { return id === 'oap-sdk' ? sdk : load.apply(this, arguments); };
process.env.MGU_RENDERER = 'software';
process.env.MGU_STARTS_RAM = path.join(root, 'shm');
process.env.HOME = path.join(root, 'data');
process.chdir(path.join(root, 'data'));

(async () => {
    const mgu = require(path.join(kit, 'mgu.js'));
    const t0 = Date.now();
    const ctx = await mgu.run({ async start(c) { c.loop('MAIN', 1, () => null); await slow(); } });
    const took = app.readyAt - t0;
    assert.ok(took < SLOW, 'ready after ' + took + ' ms: the settings screen\'s rows (' + SLOW + ' ms) were waited for');
    await new Promise((res) => setTimeout(res, 50));
    assert.deepStrictEqual(calls, ['initialized', 'open tile'], 'the tap made during the start opens the app once, after it is ready');
    const t = ctx.starts.mine.t;
    ['node', 'sdk', 'draw', 'init'].forEach((k) => assert.ok(Number.isFinite(t[k]), 'step ' + k));
    assert.ok(t.node <= t.sdk && t.sdk <= t.draw && t.draw <= t.init, JSON.stringify(t));
    ctx.display.onPicture();
    assert.ok(Number.isFinite(t.pic) && ctx.starts.mine.open.n === 1, JSON.stringify(ctx.starts.mine));
    assert.ok(/^AUTOSTART \d+ s after the unit, node \d+ sdk \d+ draw \d+ init \d+ pic \d+ ms, 1 opened, last \d+ max \d+ ms$/.test(ctx.starts.line()), ctx.starts.line());
    console.log('kit start order: ok (ready in ' + took + ' ms)  ' + ctx.starts.line());
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
