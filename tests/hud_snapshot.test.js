// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// T387 (I342): the Test pattern's diagnosis lines kept as a json file in the data folder, the newest 10 only.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const S = require(path.join(APP, 'snapshot'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hudsnap-'));
try {
    const lines = ['renderer: up', 'hud: on', 'test: shown, confirmed'];
    const t0 = new Date(2026, 11, 17, 9, 5, 3).getTime();
    const name = S.saveDiag(path.join(dir, 'diag'), lines, { version: '0.1.209', now: t0 });
    assert.strictEqual(name, 'diag-20261217-090503.json');
    const got = JSON.parse(fs.readFileSync(path.join(dir, 'diag', name), 'utf8'));
    assert.deepStrictEqual(got, { time: t0, version: '0.1.209', lines });
    // a second press in the same second does not overwrite the first
    assert.strictEqual(S.saveDiag(path.join(dir, 'diag'), lines, { now: t0 }), 'diag-20261217-090503-2.json');
    // no lines (Show on the HUD is not Test): nothing written
    assert.throws(() => S.saveDiag(path.join(dir, 'diag'), null, { now: t0 }), /no lines/);
    assert.throws(() => S.saveDiag(null, lines, { now: t0 }), /no data folder/);
    // the newest KEEP stay
    for (let i = 1; i <= 15; i++) S.saveDiag(path.join(dir, 'diag'), lines, { now: t0 + i * 60000 });
    const left = fs.readdirSync(path.join(dir, 'diag')).sort();
    assert.strictEqual(left.length, S.KEEP);
    assert.strictEqual(left[left.length - 1], 'diag-20261217-092003.json');
    assert.strictEqual(left[0], 'diag-20261217-091103.json');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}

// the page draws the action only on the Test pattern, and main.js hands it the lines
const pages = fs.readFileSync(path.join(APP, 'pages.js'), 'utf8'), main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
assert.ok(/textAction\([^\n]*'Save these lines', act\.snapshot/.test(pages), 'Save these lines on the Test page');
assert.ok(/snapshot: \(\) => \{[\s\S]{0,200}SNAP\.saveDiag\(path\.join\(ctx\.dataDir, 'diag'\), st\.diag/.test(main), 'main.js saves st.diag');
console.log('hud_snapshot ok');
