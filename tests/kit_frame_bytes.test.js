// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Bytes the kit sends the renderer on a mode switch (T744, T352, I273), the atlas and layer messages written from
 * their own buffers (renderd.js _writeParts, I391) and the stall meter (stall.js).
 *   node tests/kit_frame_bytes.test.js
 *
 * A page of cached layers (a background and one line per mode) switched six times: the first frame sends the
 * fonts and layers, every switch after it only the frame that points at layers the renderer already holds.
 */
const assert = require('assert');
const path = require('path');
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const { RenderClient } = require(path.join(RT, 'renderd'));
const rec = require(path.join(RT, 'record'));
const stall = require(path.join(RT, 'stall'));
const log = { info() {}, warn() {}, error() {} };

// a stand-in socket: every write kept, cork and uncork counted
function client(native) {
    const c = new RenderClient('p96_test', log, {});
    const out = { writes: [], corked: 0, uncorked: 0 };
    c.sock = { write(b) { out.writes.push(Buffer.from(b)); return true; }, cork() { out.corked++; }, uncork() { out.uncorked++; }, bufferSize: 0 };
    c.connected = true; c.ready = true; c.native = !!native; c.placement = { x: 0, y: 0, w: 1920, h: 720, scale: 1 };
    out.bytes = () => out.writes.reduce((n, b) => n + b.length, 0);
    out.messages = () => {
        const all = Buffer.concat(out.writes), list = [];
        let i = 0;
        while (i < all.length) {
            const type = all.readUInt32LE(i), len = all.readUInt32LE(i + 4);
            assert.ok(i + 8 + len <= all.length, 'a whole message');
            assert.strictEqual(len & 3, 0, 'a message is padded to whole words');
            list.push({ type, body: all.slice(i + 8, i + 8 + len) });
            i += 8 + len;
        }
        return list;
    };
    return { c, out };
}

// the page: a background layer with text (an atlas), and one line per mode
const MODES = ['Comfort', 'Sport', 'Sport+', 'Eco Pro', 'Individual', 'Track'];
const bg = rec.makeLayer(1920, 720, (r) => {
    r.clear([10, 12, 16, 255]);
    for (let i = 0; i < 40; i++) r.fillRect(20 + i * 46, 40, 40, 600, [30 + i, 40, 60, 255]);
    r.text('Drive mode', 60, 80, 40, [255, 255, 255, 255]);
});
const lines = MODES.map((m) => rec.makeLayer(600, 60, (r) => { r.fillRect(0, 0, 600, 60, [0, 80, 160, 255]); r.text(m, 20, 44, 36, [255, 255, 255, 255]); }));
function page(mode) {
    const r = new rec.Recorder(1920, 720);
    r.blit(bg, 0, 0);
    r.blit(lines[mode], 660, 320);
    return r;
}

[false, true].forEach((native) => {
    const { c, out } = client(native);
    // first frame: fonts, layers and the frame
    assert.ok(c.frame(page(0)), 'the first frame goes');
    const first = out.bytes();
    const kinds = out.messages().map((m) => m.type);
    assert.ok(kinds.indexOf(6) >= 0, 'the layers go');
    // six switches, each to a mode the renderer has not seen and back: only the new line's layer and the frame
    const per = [];
    for (let k = 1; k <= 6; k++) {
        const before = out.bytes();
        c.frame(page(k % MODES.length));
        per.push(out.bytes() - before);
    }
    const six = per.reduce((a, b) => a + b, 0);
    console.log((native ? 'native' : 'kit') + ': first frame ' + first + ' bytes, six mode switches ' + six + ' bytes (' + per.join(', ') + ')');
    assert.ok(six * 4 < first, 'six switches send far less than the first frame (' + six + ' against ' + first + ')');
    per.forEach((n) => assert.ok(n < 60 * 1024, 'one switch stays small (' + n + ' bytes)'));
    // a switch back to a mode already shown sends the frame alone
    const before = out.bytes();
    c.frame(page(1));
    const back = out.bytes() - before;
    assert.ok(back < 200, 'a switch back sends only the frame (' + back + ' bytes)');
    const last = out.messages().pop();
    assert.strictEqual(last.type, 7, 'and that is a frame');
    // atlas and layer messages hold exactly what msg() would have built: head, then the kit's own buffer
    const msgs = out.messages();
    const atl = msgs.find((m) => m.type === 4);
    if (atl) {
        const id = atl.body.readUInt32LE(0), f = rec.atlasById(id);
        assert.ok(f && atl.body.slice(12, 12 + f.alpha.length).equals(Buffer.from(f.alpha.buffer, f.alpha.byteOffset, f.alpha.length)), 'the atlas body is the font\'s alpha');
    }
    const lay = msgs.find((m) => m.type === 6 && m.body.readUInt32LE(0) === bg.layerId);
    const w = Buffer.from(bg.words.buffer, bg.words.byteOffset, bg.words.byteLength);
    assert.ok(lay.body.slice(12).equals(w), 'the layer body is its words');
    assert.strictEqual(lay.body.readFloatLE(4), bg.w);
    assert.strictEqual(out.corked, out.uncorked, 'every cork is undone');
    assert.ok(out.corked >= 1 + MODES.length, 'atlas and layer messages go corked');
});

// a file sink gets the same bytes, and the count follows every write
{
    const fs = require('fs'), os = require('os');
    const file = path.join(os.tmpdir(), 'p96-kit-frame-bytes-' + process.pid + '.bin');
    const c = new RenderClient('p96_test', log, {});
    c.fd = fs.openSync(file, 'w'); c.ready = true; c.placement = { x: 0, y: 0, w: 1920, h: 720, scale: 1 };
    c.frame(page(2));
    fs.closeSync(c.fd); c.fd = null;
    const size = fs.statSync(file).size;
    fs.unlinkSync(file);
    assert.strictEqual(c.bytesOut, size, 'bytesOut counts what was written');
}

// stall meter: 400 ms late logs one line, at most one per 5 s, the ones in between counted on the next
{
    let t = 0, tick = null;
    const lines = [];
    const s = stall.start({
        proc: { memoryUsage: () => ({ rss: 50 * 1048576, heapUsed: 20 * 1048576 }) }, note: (lvl, m) => lines.push(lvl + ' ' + m), hooks: null,
        now: () => t, setInterval: (f) => { tick = f; return { unref() {} }; }, clearInterval() {},
    });
    t += 100; tick();
    t += 300; tick();                                   // 200 ms late: not a stall
    assert.strictEqual(lines.length, 0);
    t += 700; tick();                                   // stood 600 ms
    assert.strictEqual(lines.length, 1);
    assert.ok(/^WARN stall: the app stood 600 ms, rss 50 MB, heap 20 MB$/.test(lines[0]), lines[0]);
    t += 900; tick();                                   // within 5 s: held
    t += 1000; tick();
    assert.strictEqual(lines.length, 1, 'one line per 5 s');
    t += 5000; tick();                                  // stood 4900 ms, the two held counted
    assert.strictEqual(lines.length, 2);
    assert.ok(/stood 4900 ms.*\(2 more since the last line\)$/.test(lines[1]), lines[1]);
    assert.deepStrictEqual(s.stats(), { count: 4, worstMs: 4900 });
    s.stop();
    assert.ok(/longest garbage collection 37 ms/.test(stall.line(500, 37.2, null, 0)));
    // the real perf_hooks of this Node: starts and stops without throwing
    stall.gcWatch().stop();
}

console.log('kit frame bytes: ok');
