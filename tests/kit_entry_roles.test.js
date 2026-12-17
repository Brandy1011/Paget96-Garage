// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/runtime/entry.js entryRoles and entryPress (T219, I159): app.json "entries" in the running app. A tile marked
 * map: false is not mapped to the main screen and its press goes to the app's handler only; without a handler it opens
 * the app; every other tile opens the app, an entry's handler told after; an app without entries maps its tile as before.
 *   node tests/kit_entry_roles.test.js
 */
const assert = require('assert');
const path = require('path');
const { entryRoles, entryPress } = require(path.join(__dirname, '..', 'kit', 'runtime', 'entry'));
const test = async (name, fn) => { await fn(); console.log('ok   ' + name); };
const quiet = { info() {}, warn() {}, error() {} };

(async () => {
    await test('an app without entries maps its one tile as before', () => {
        const r = entryRoles(['main'], undefined);
        assert.deepStrictEqual(r.map, ['main']);
        assert.deepStrictEqual(r.name, {});
    });

    const entries = [{ name: 'SAVE', uuid: 'u-save', map: false }, { name: 'LOG', uuid: 'u-log', map: true }];
    const roles = entryRoles(['main', 'u-save', 'u-log'], entries);

    await test('map: false is left unmapped, the rest mapped, names by uuid', () => {
        assert.deepStrictEqual(roles.map, ['main', 'u-log']);
        assert.deepStrictEqual(roles.name, { 'u-save': 'SAVE', 'u-log': 'LOG' });
    });

    await test('a map: false press goes to its handler only, the screen stays shut', async () => {
        const opened = [], got = [];
        const press = entryPress(roles, { SAVE: (r) => got.push(r) }, (u) => opened.push(u), quiet);
        await press('u-save', 'touch');
        assert.deepStrictEqual(got, ['touch']);
        assert.deepStrictEqual(opened, []);
    });

    await test('a map: false press without a handler opens the app, never does nothing', async () => {
        const opened = [], warned = [];
        const press = entryPress(roles, {}, (u, t) => opened.push([u, t]), { info() {}, error() {}, warn: (m) => warned.push(m) });
        await press('u-save', 'touch', 6);
        assert.deepStrictEqual(opened, [['u-save', 6]]);
        assert.ok(/SAVE/.test(warned[0]));
    });

    await test('a mapped entry opens the app, then its handler; the main tile only opens', async () => {
        const order = [];
        const press = entryPress(roles, { LOG: () => order.push('handler') }, (u) => { order.push('open ' + u); return Promise.resolve(); }, quiet);
        await press('u-log', 'touch');
        await press('main', 'touch');
        assert.deepStrictEqual(order, ['open u-log', 'handler', 'open main']);
    });

    await test('a handler that throws is logged, the press does not reject', async () => {
        const errs = [];
        const press = entryPress(roles, { SAVE: () => { throw new Error('x'); } }, () => {}, { info() {}, warn() {}, error: (m) => errs.push(m) });
        await press('u-save', 'touch');
        assert.strictEqual(errs.length, 1);
    });
})().catch((e) => { console.error(e); process.exit(1); });
