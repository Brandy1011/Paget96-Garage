// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The app side of our renderer path on this PC: the kit's RenderClient (kit/runtime/renderd.js) on a local socket to a
 * stand-in renderer that answers HELLO with READY and takes a frame at most 60 times a second (a TICK at the next 60 Hz
 * step after each FRAME, as a compositor at 60 Hz would). It measures what the app side costs and how fast it keeps up:
 * frames taken a second, the time from a TICK to the next FRAME, JS ms a frame, bytes a frame, and how many frames
 * were the same as the one before (the ones worth sending only once a second).
 *
 * Host figures only: nothing here is drawn, no GPU is used, and no number from it says what the car shows. A car's
 * frame rate comes from the renderer's own STATS line on the car (renderer/tools/status.sh), never from this.
 *
 *   node renderer/tools/bench_host.js [--scene gauge|idle] [--seconds 5] [--json]
 *     gauge: an rpm number and a bar that change every frame; idle: the same page every frame
 *
 *   const { bench } = require('./bench_host'); await bench({ scene: 'gauge', seconds: 2 })
 */
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const RT = path.join(ROOT, 'kit', 'runtime');
const HZ = 60, STEP = 1000 / HZ;
const HELLO = 1, FRAME = 7, READY = 101, TICK = 102;
const W = 800, H = 480;
const now = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };

/** The stand-in renderer: READY on HELLO, one TICK at the next 60 Hz step after each FRAME; counts what comes in. */
function standIn(t0) {
    const got = { frames: 0, bytes: 0, same: 0, lat: [], other: 0 };
    let tickAt = 0, number = 0, prev = null, step = 0;
    const server = net.createServer((s) => {
        let buf = Buffer.alloc(0);
        s.on('error', () => {});
        s.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            while (buf.length >= 8 && buf.length >= 8 + buf.readUInt32LE(4)) {
                const type = buf.readUInt32LE(0), len = buf.readUInt32LE(4), p = buf.subarray(8, 8 + len);
                buf = buf.subarray(8 + len);
                if (type === HELLO) {
                    const b = Buffer.alloc(24);
                    [READY, 16, 4, W, H, 0].forEach((v, i) => b.writeUInt32LE(v, i * 4));
                    s.write(b);
                } else if (type === FRAME) {
                    const at = now();
                    got.frames++; got.bytes += 8 + len;
                    if (tickAt) got.lat.push(at - tickAt);
                    const h = crypto.createHash('sha1').update(p).digest('hex');
                    if (h === prev) got.same++;
                    prev = h;
                    // the compositor takes it at its next 60 Hz step after this one, and one step takes one frame: a
                    // timer may fire up to 1 ms early, so it waits on until the step is really there
                    step = Math.max(step, Math.floor((at - t0) / STEP)) + 1;
                    const due = t0 + step * STEP;
                    const tick = () => {
                        if (s.destroyed) return;
                        if (now() < due) { setTimeout(tick, Math.ceil(due - now())); return; }
                        const b = Buffer.alloc(16);
                        b.writeUInt32LE(TICK, 0); b.writeUInt32LE(8, 4); b.writeUInt32LE(++number, 8); b.writeUInt32LE(Math.round(now() - t0), 12);
                        tickAt = now();
                        s.write(b);
                    };
                    setTimeout(tick, Math.ceil(due - at));
                } else got.other += 8 + len;
            }
        });
    });
    return { server, got };
}

/** One page of the scene: frame i. */
function draw(Recorder, scene, i) {
    const r = new Recorder(W, H);
    r.clear('#000000');
    r.fillRect(0, 0, W, 60, '#1a1a1a');
    r.text('Exhaust', 20, 42, 28, '#ffffff', { literal: true });
    const rpm = scene === 'idle' ? 850 : 800 + Math.round(3000 + 2900 * Math.sin(i / 20));
    r.text(String(rpm), 40, 260, 120, '#ffffff', { literal: true });
    r.text('rpm', 360, 260, 32, '#aaaaaa', { literal: true });
    r.fillRect(40, 320, W - 80, 24, '#222222');
    r.fillRect(40, 320, Math.round((W - 80) * Math.min(1, rpm / 7000)), 24, rpm > 6000 ? '#e04030' : '#30c060');
    return r;
}

function pct(a, q) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}
const r2 = (x) => Math.round(x * 100) / 100;

/** Runs the bench; resolves with the figures. */
async function bench(opts) {
    opts = Object.assign({ scene: 'gauge', seconds: 5 }, opts || {});
    if (opts.scene !== 'gauge' && opts.scene !== 'idle') throw new Error('scene: gauge or idle');
    const { RenderClient } = require(path.join(RT, 'renderd'));
    const { Recorder } = require(path.join(RT, 'record'));
    const name = 'p96bench' + process.pid + '-' + Math.floor(Math.random() * 1e6);
    const sock = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : path.join(os.tmpdir(), name + '.sock');
    const t0 = now();
    const { server, got } = standIn(t0);
    await new Promise((res, rej) => { server.once('error', rej); server.listen(sock, res); });
    const log = { info() {}, warn() {}, error() {} };
    const c = new RenderClient('p96_bench', log, { socket: sock });
    let i = 0, jsMs = 0, drawn = 0, running = true;
    const one = () => {
        if (!running) return;
        const a = now();
        c.frame(draw(Recorder, opts.scene, i++));
        jsMs += now() - a; drawn++;
    };
    let start = 0;
    c.on('ready', () => { c.place({ x: 0, y: 0, w: W, h: H, scale: 1 }); c.show(true); one(); });
    c.on('tick', () => one());
    c.connect();
    // the first second builds the font and caches; then the measured time
    await new Promise((res) => setTimeout(res, 1000));
    const base = { frames: got.frames, bytes: got.bytes, same: got.same, lat: got.lat.length, js: jsMs, drawn: drawn };
    start = now();
    await new Promise((res) => setTimeout(res, opts.seconds * 1000));
    const secs = (now() - start) / 1000;
    running = false;
    c.close();
    await new Promise((res) => server.close(() => res()));
    const frames = got.frames - base.frames, lat = got.lat.slice(base.lat), n = drawn - base.drawn;
    return {
        scene: opts.scene, seconds: r2(secs), hz: HZ,
        fps: r2(frames / secs), ofHz: r2(frames / secs / HZ),
        tickToFrameMs: { mean: r2(lat.reduce((s, x) => s + x, 0) / (lat.length || 1)), p95: r2(pct(lat, 0.95)), max: r2(lat.length ? Math.max.apply(null, lat) : 0) },
        jsMsPerFrame: r2(n ? (jsMs - base.js) / n : 0),
        bytesPerFrame: Math.round(frames ? (got.bytes - base.bytes) / frames : 0),
        sameAsBefore: got.same - base.same, frames: frames,
        note: 'host figures only: no GPU, nothing drawn; the car\'s rate is the renderer\'s STATS line',
    };
}

if (require.main === module) {
    const a = process.argv.slice(2), arg = (k, d) => { const j = a.indexOf(k); return j >= 0 ? a[j + 1] : d; };
    bench({ scene: arg('--scene', 'gauge'), seconds: Number(arg('--seconds', 5)) }).then((r) => {
        if (a.indexOf('--json') >= 0) { console.log(JSON.stringify(r)); return; }
        console.log('scene ' + r.scene + ', ' + r.seconds + ' s against a stand-in at ' + r.hz + ' Hz');
        console.log('  frames taken   ' + r.fps + ' a second (' + Math.round(r.ofHz * 100) + '% of ' + r.hz + ')');
        console.log('  tick to frame  mean ' + r.tickToFrameMs.mean + ' ms, p95 ' + r.tickToFrameMs.p95 + ' ms, max ' + r.tickToFrameMs.max + ' ms');
        console.log('  JS a frame     ' + r.jsMsPerFrame + ' ms, ' + r.bytesPerFrame + ' bytes');
        console.log('  same as before ' + r.sameAsBefore + ' of ' + r.frames);
        console.log('  ' + r.note);
    }).catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
}

module.exports = { bench, HZ };
