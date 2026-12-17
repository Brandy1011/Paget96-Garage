// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * HUD Setup (T477): the switches the other Garage apps publish (lib/ui.js, T627) listed on the HUD's own screen; a
 * tap asks the owning app to change its own setting, nothing goes to the car.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Recorder } = require('../kit/runtime/record');
const UI = require('../lib/ui');
const P = require('../apps/p96_hud/pages');
const D = require('../apps/p96_hud/demo');

const SETUP = P.TABS.indexOf('Setup');
assert.ok(SETUP > 0, 'the HUD has a Setup page');
assert.notStrictEqual(UI.iconFor('Setup'), 'list', 'Setup has an icon of its own');

// the rows: a heading per app, then its switches; an app with none is left out
const list = [
    { app: 'p96_lights', label: 'Lights', items: [{ key: 'ambient', label: 'Ambient follows the mode', value: true }, { key: 'welcome', label: 'Welcome show', value: false }] },
    { app: 'p96_empty', label: 'Empty', items: [] },
    { app: 'p96_datalog', label: 'Datalog', items: [{ key: 'autoLog', label: 'Log every drive', value: false }, { bad: 1 }] },
];
const rows = P.switchRows(list);
assert.deepStrictEqual(rows.map((r) => r.head || r.key), ['Lights', 'ambient', 'welcome', 'Datalog', 'autoLog']);
assert.deepStrictEqual(P.switchRows(null), []);

const flips = [];
const act = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, nudge() {}, recentre() {}, demoOff() {}, flip: (a, k, v) => flips.push([a, k, v]) };
const draw = (st) => {
    const rec = UI.shotRec(Recorder);
    P.draw(rec, D.frameAt(2000, {}), Object.assign({ page: 'main', tab: SETUP, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok' }, st), 1, act);
    return rec;
};
const sw = (rec, id) => rec.targets.filter((q) => q.key === 'p96tog|hudsw|' + id)[0];

// none published: the page says so and has no switch
let rec = draw({ switches: [], asked: {} });
assert.ok(!rec.targets.some((q) => /hudsw/.test(q.key)), 'no switch without an app');

// each switch flips to the other value of the owning app's own setting
rec = draw({ switches: list, asked: {} });
sw(rec, 'p96_lights/ambient').run();
sw(rec, 'p96_datalog/autoLog').run();
assert.deepStrictEqual(flips, [['p96_lights', 'ambient', false], ['p96_datalog', 'autoLog', true]]);

// an ask under way shows the asked value
flips.length = 0;
rec = draw({ switches: list, asked: { 'p96_lights/welcome': true } });
sw(rec, 'p96_lights/welcome').run();
assert.deepStrictEqual(flips, [['p96_lights', 'welcome', false]], 'the asked value is the one shown');

// a value the app did not publish is unknown (F268, T725): no toggle, never drawn as off
assert.strictEqual(P.switchRows([{ app: 'p96_x', label: 'X', items: [{ key: 'k', label: 'K' }] }])[1].value, null);
rec = draw({ switches: [{ app: 'p96_x', label: 'X', items: [{ key: 'k', label: 'K' }, { key: 'j', label: 'J', value: 'yes' }] }], asked: {} });
assert.ok(!sw(rec, 'p96_x/k') && !sw(rec, 'p96_x/j'), 'no switch for an unknown value');

// many switches: two columns, the rest counted, never drawn off the card
const many = [{ app: 'p96_many', label: 'Many', items: Array.from({ length: 40 }, (_, i) => ({ key: 'k' + i, label: 'Switch ' + i, value: i % 2 === 0 })) }];
rec = draw({ switches: many, asked: {} });
const shown = rec.targets.filter((q) => /hudsw/.test(q.key));
assert.ok(shown.length > 4 && shown.length < 40, 'some fit: ' + shown.length);
shown.forEach((q) => { const c = UI.unzoom(q.x + q.w / 2, q.y + q.h / 2); assert.ok(c.y + 15 <= UI.CONTENT_TOP + UI.hh() && c.x <= UI.W, q.key + ' inside the card'); });

// the lib's round trip the page relies on: the HUD asks, the owning app takes it
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudsw-'));
try {
    UI.publishSwitches(fs, dir, 'p96_lights', 'Lights', [{ key: 'ambient', label: 'Ambient', type: 'bool', menu: true }], () => true);
    assert.strictEqual(UI.readSwitches(fs, dir)[0].items[0].value, true);
    UI.askSwitch(fs, dir, 'p96_lights', 'ambient', false);
    assert.deepStrictEqual(UI.takeAsk(fs, dir, 'p96_lights', [{ key: 'ambient' }]), { key: 'ambient', value: false });
} finally {
    fs.readdirSync(dir).forEach((f) => fs.unlinkSync(path.join(dir, f)));
    fs.rmdirSync(dir);
}
console.log('ok   hud switches: the Setup page lists, asks and fits');
