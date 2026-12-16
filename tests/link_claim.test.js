// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// A write goes before the other apps' reads (kit/runtime/link_claim.js): on the owner's G20 the drive mode colours were
// turned away (APP_REQUEST_TEMPORARILY_NOT_ACCEPTED) try after try while other apps read the car, 2026-12-12.
//   node tests/link_claim.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.MGU_LINK_CLAIMS = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-link-'));
const LC = require(path.join(__dirname, '..', 'kit', 'runtime', 'link_claim'));
const { Diag } = require(path.join(__dirname, '..', 'kit', 'runtime', 'diag'));

const quiet = { info() {}, warn() {} };
const DIR = process.env.MGU_LINK_CLAIMS;
const other = (at) => fs.writeFileSync(path.join(DIR, '999999'), String(at));
const clear = () => { fs.readdirSync(DIR).forEach((n) => fs.unlinkSync(path.join(DIR, n))); LC.reset(); };
function pretend(sent) {
    return { watch: () => Promise.resolve(), proxy: () => Promise.resolve({}),
        onAvailable(p, fn) { fn(true); return Promise.resolve(); }, on: () => Promise.resolve(),
        call(p, name, q) { sent.push({ sid: q.serviceID, at: Date.now() }); return Promise.resolve('NO_ERROR'); } };
}
async function link(sent) { const d = new Diag(pretend(sent), quiet); await d.init(); d.quiet = true; d.sleep.now = () => Date.now() + 1e9; return d; }

// The waits are read from yieldTo itself, not from the wall clock: on a busy Windows a test process stalls for
// seconds even where nothing waits (F468: one run in four failed on timing alone).
const waits = [];
const realYield = LC.yieldTo;
LC.yieldTo = async () => { const ms = await realYield(); waits.push(ms); return ms; };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a write says so: its claim is there for the other apps, never in its own way', async () => {
    clear(); waits.length = 0;
    const sent = [], d = await link(sent);
    await d.send(0x63, 0x2E, [0xDA, 0x5E, 1], { urgent: true });
    assert.ok(fs.existsSync(path.join(DIR, String(process.pid))), 'no claim written');
    assert.strictEqual(LC.others(), false, 'its own claim held it back');
    await d.send(0x63, 0x22, [0xDA, 0x5E]);
    assert.deepStrictEqual(waits, [], 'own read waited');
    assert.strictEqual(sent.length, 2);
});
test('a read waits while another app writes, and goes once the write is done', async () => {
    clear(); other(Date.now()); waits.length = 0;
    const sent = [], d = await link(sent);
    let gone = 0;
    setTimeout(() => { fs.unlinkSync(path.join(DIR, '999999')); gone = Date.now(); }, 300);
    const t = Date.now(); await d.send(0x12, 0x22, [0x58, 0x53]);
    assert.strictEqual(waits.length, 1, 'it did not wait');
    assert.strictEqual(sent.length, 1);
    // before the claim was gone it went only once its own second was up; a claim gone well inside that second let it
    // go before the second was up (a late timer on a busy machine only moves which of the two is checked)
    if (!gone || sent[0].at < gone) assert.ok(waits[0] >= LC.YIELD_MAX_MS - 50, 'went after ' + waits[0] + ' ms while the claim was still there');
    else if (gone - t < LC.YIELD_MAX_MS - 300) assert.ok(waits[0] < LC.YIELD_MAX_MS - 50, 'waited the whole ' + waits[0] + ' ms though the write was done after ' + (gone - t) + ' ms');
});
test('a read waits at most a second for a long show', async () => {
    clear(); waits.length = 0;
    const keep = setInterval(() => other(Date.now()), 100); other(Date.now());
    const sent = [], d = await link(sent);
    await d.send(0x12, 0x22, [0x58, 0x53]);
    const still = LC.others();
    clearInterval(keep);
    // the claim never went away, so the send coming back at all is the cap at work
    assert.strictEqual(still, true, 'the show claim was not seen to the end');
    assert.ok(waits[0] >= LC.YIELD_MAX_MS - 50, 'waited only ' + waits[0] + ' ms');
    assert.strictEqual(sent.length, 1);
});
test('an old claim (its app stopped) holds nothing back, and a write never waits', async () => {
    clear(); other(Date.now() - LC.FRESH_MS - 500); waits.length = 0;
    const sent = [], d = await link(sent);
    await d.send(0x12, 0x22, [0x58, 0x53]);
    assert.deepStrictEqual(waits, [], 'waited for a stale claim');
    clear(); other(Date.now());
    await d.send(0x63, 0x2E, [0xDA, 0x5E, 1], { urgent: true });
    assert.deepStrictEqual(waits, [], 'a write waited');
    assert.strictEqual(sent.length, 2);
});
test('no folder to write in: nothing waits', async () => {
    LC.reset();
    const was = process.env.MGU_LINK_CLAIMS;
    process.env.MGU_LINK_CLAIMS = path.join(DIR, 'no', 'such', 'place');
    LC.touch();
    assert.strictEqual(LC.others(), false);
    process.env.MGU_LINK_CLAIMS = was; LC.reset();
});

(async () => {
    let bad = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    clear(); fs.rmdirSync(DIR);
    if (bad) process.exit(1);
})();
