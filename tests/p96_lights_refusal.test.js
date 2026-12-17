// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * T735: a light command the car refuses with NRC 22 (conditions not correct) is said in plain words on the page, not
 * only as a code in the log. A fake body controller answers the session and refuses the light function with 7F 2E 22.
 *
 *   node tests/p96_lights_refusal.test.js
 */
const assert = require('assert');
const S = require('../apps/p96_lights/strobe');
const { Lamps } = require('../apps/p96_lights/lamps');

const log = { info() {}, warn() {}, error() {} };

function lamps(answer) {
    let t = 0;
    const diag = { physical: async (target, sid, data) => answer(sid, data) };
    const l = new Lamps({ diag, log, allowed: () => null, now: () => t, sleep: async (ms) => { t += ms; } });
    l.kind = 'fn';
    return l;
}

(async () => {
    // the words
    assert.strictEqual(S.refusal(null), 'no answer');
    assert.ok(/^not now, the car's conditions are not right \(NRC 22\)$/.test(S.refusal([0x7F, 0x2E, 0x22])));
    assert.strictEqual(S.refusal([0x7F, 0x2E, 0x31]), 'NRC 31', 'another code stays its code');
    assert.strictEqual(S.refusedWhy(null), '', 'no answer: nothing added');
    assert.strictEqual(S.refusedWhy([0x50, 0x03]), '', 'an answer is no refusal');
    assert.ok(/conditions are not right \(NRC 22\)\)$/.test(S.refusedWhy([0x7F, 0x10, 0x22])));

    // a sequence whose light function (the note is the line pages.js gateLine shows on Outside and Sequence) the car refuses with NRC 22: the page's line says it in words
    const l = lamps((sid) => sid === 0x10 ? [0x50, 0x03] : sid === 0x2E ? [0x7F, 0x2E, 0x22] : null);
    await l.play([['high']], { beatMs: 250, loops: 1 });
    assert.strictEqual(l.noteType, 'warn');
    assert.ok(/^Sequence stopped: refused \(not now, the car's conditions are not right \(NRC 22\)\)$/.test(l.note), l.note);

    // the session itself refused with NRC 22
    const s = lamps((sid) => sid === 0x10 ? [0x7F, 0x10, 0x22] : null);
    await s.play([['high']], {});
    assert.ok(/refused the diagnostic session \(not now, the car's conditions are not right \(NRC 22\)\)$/.test(s.note), s.note);

    console.log('p96_lights_refusal: ok');
})().catch((e) => { console.error(e); process.exit(1); });
