// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Video's player side (apps/p96_video/player.js) against a stand-in for the native program: the picture told before
 * the address and only while allowed, play, pause, seek inside the video, a live stream without seeking, a lost
 * connection tried again where it stopped and given up after five tries, the program ending by itself, Previous and
 * Next in the list, a real child process speaking the line protocol, and the player's page (the controls row, the
 * whole screen only while parked and playing). Plain node, Node 8 compatible:
 *
 *   node tests/p96_video_player.test.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const PL = require(path.join(ROOT, 'apps', 'p96_video', 'player'));
const M = require(path.join(ROOT, 'apps', 'p96_video', 'model'));
const P = require(path.join(ROOT, 'apps', 'p96_video', 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
require(path.join(ROOT, 'lib', 'cartime')).source('system');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

/** A stand-in program: keeps what it was told, answers when the test says. */
function fake() {
    const fns = { line: [], exit: [] }, f = { sent: [], killed: false };
    f.write = (l) => { f.sent.push(JSON.parse(l)); };
    f.kill = () => { f.killed = true; };
    f.on = (ev, fn) => { fns[ev].push(fn); };
    f.say = (o) => fns.line.forEach((fn) => fn(typeof o === 'string' ? o : JSON.stringify(o)));
    f.exit = () => fns.exit.forEach((fn) => fn());
    f.cmds = () => f.sent.map((m) => m.cmd);
    return f;
}
function rig() {
    const r = { t: 1000, procs: [] };
    r.pl = new PL.Player({ now: () => r.t, start: () => { const f = fake(); r.procs.push(f); return f; } });
    r.last = () => r.procs[r.procs.length - 1];
    return r;
}
const FILM = { id: '1', url: 'https://media.example.com/film.mp4', dur: 0 };
const LIVE = { id: '2', url: 'https://tv.example.com/news.m3u8', live: true };

test('open: the picture first (off until allowed), then the address and the place it stopped', () => {
    const r = rig();
    assert.ok(r.pl.open(FILM, 125, r.t));
    assert.deepStrictEqual(r.last().sent, [{ cmd: 'picture', on: false }, { cmd: 'open', url: FILM.url, at: 125 }]);
    assert.strictEqual(r.pl.state, 'opening');
    assert.strictEqual(r.pl.says(r.t), 'Opening...');
    r.last().say({ ev: 'playing', dur: 1122 });
    assert.strictEqual(r.pl.state, 'playing');
    assert.strictEqual(r.pl.dur, 1122);
    r.last().say({ ev: 'pos', at: 126.5 });
    assert.strictEqual(r.pl.at, 126.5);
    assert.strictEqual(r.pl.says(r.t), null);
});
test('picture: sent when it changes, and to a new program before its address', () => {
    const r = rig();
    r.pl.open(FILM, 0, r.t);
    r.pl.picture(false); r.pl.picture(false);
    assert.deepStrictEqual(r.last().cmds(), ['picture', 'open'], 'nothing new while it stays off');
    r.pl.picture(true); r.pl.picture(true);
    assert.deepStrictEqual(r.last().sent.slice(2), [{ cmd: 'picture', on: true }]);
    r.pl.picture(false);
    assert.deepStrictEqual(r.last().sent[3], { cmd: 'picture', on: false }, 'driving: off at once');
    r.pl.open(LIVE, 0, r.t);
    assert.deepStrictEqual(r.last().sent[0], { cmd: 'picture', on: false });
});
test('pause, go on, seek inside the video, skip 10 s; a live stream does not seek', () => {
    const r = rig();
    r.pl.open(FILM, 0, r.t);
    const f = r.last();
    f.say({ ev: 'playing', dur: 600 });
    r.pl.toggle(); assert.strictEqual(r.pl.state, 'paused');
    r.pl.toggle(); assert.strictEqual(r.pl.state, 'playing');
    f.say({ ev: 'pos', at: 100 });
    assert.ok(r.pl.skip(10)); assert.strictEqual(r.pl.at, 110);
    assert.ok(r.pl.skip(-200)); assert.strictEqual(r.pl.at, 0, 'not before the start');
    assert.ok(r.pl.seek(5000)); assert.strictEqual(r.pl.at, 599, 'not past the end');
    assert.deepStrictEqual(f.cmds().slice(2), ['pause', 'resume', 'seek', 'seek', 'seek']);
    r.pl.open(LIVE, 300, r.t);
    assert.strictEqual(r.last().sent[1].at, 0, 'a live stream starts at now');
    r.last().say({ ev: 'playing', live: true });
    assert.ok(!r.pl.skip(10) && !r.pl.seek(0));
    assert.ok(r.procs[0].killed, 'the first program is ended for the second link');
});
test('a lost connection: tried again where it stopped, after 2, 5, 10, 20, 30 s, given up after five', () => {
    const r = rig();
    r.pl.open(FILM, 0, r.t);
    r.last().say({ ev: 'playing', dur: 600 });
    r.last().say({ ev: 'pos', at: 42 });
    r.last().say({ ev: 'stall' });
    assert.strictEqual(r.pl.says(r.t), 'Waiting for the internet...');
    r.t += PL.STALL_MS - 1; r.pl.tick(r.t);
    assert.strictEqual(r.pl.state, 'stalled', 'a short wait is not a loss');
    r.t += 2; r.pl.tick(r.t);
    assert.strictEqual(r.pl.state, 'retry');
    assert.ok(r.procs[0].killed);
    assert.ok(/Trying again in 2 s/.test(r.pl.says(r.t)), r.pl.says(r.t));
    r.t += 2000; r.pl.tick(r.t);
    assert.strictEqual(r.procs.length, 2);
    assert.deepStrictEqual(r.last().sent[1], { cmd: 'open', url: FILM.url, at: 42 }, 'where it stopped');
    // a second played clears the count
    r.last().say({ ev: 'pos', at: 43 });
    assert.strictEqual(r.pl.state, 'playing'); assert.strictEqual(r.pl.tries, 0);
    // now five tries that never play
    for (let i = 0; i < PL.RETRY_MS.length; i++) {
        r.last().say({ ev: 'error', net: true, why: 'Connection reset.' });
        assert.strictEqual(r.pl.state, 'retry', 'try ' + i);
        r.t += PL.RETRY_MS[i]; r.pl.tick(r.t);
        assert.strictEqual(r.last().sent[1].at, 43);
    }
    r.last().say({ ev: 'error', net: true, why: 'Connection reset.' });
    assert.strictEqual(r.pl.state, 'failed');
    assert.ok(/^No connection: Connection reset\. Play tries again\.$/.test(r.pl.says(r.t)));
    assert.strictEqual(r.procs.length, 2 + PL.RETRY_MS.length);
});
test('an error not from the connection stops at once; the program ending while it plays is a loss; the end', () => {
    let r = rig();
    r.pl.open(FILM, 0, r.t);
    r.last().say({ ev: 'error', why: 'This video cannot be decoded.' });
    assert.strictEqual(r.pl.state, 'failed'); assert.strictEqual(r.pl.says(r.t), 'This video cannot be decoded.');
    r = rig();
    r.pl.open(FILM, 0, r.t);
    r.last().say({ ev: 'playing', dur: 60 });
    r.last().exit();
    assert.strictEqual(r.pl.state, 'retry');
    r = rig();
    r.pl.open(FILM, 0, r.t);
    r.last().say({ ev: 'playing', dur: 60 });
    r.last().say({ ev: 'end' });
    assert.strictEqual(r.pl.state, 'ended'); assert.ok(r.last().killed);
    r.pl.tick(r.t + 60000);
    assert.strictEqual(r.procs.length, 1, 'no try after the end');
    // no program at all
    const none = new PL.Player({ start: () => null });
    none.open(FILM, 0, 0);
    assert.strictEqual(none.state, 'failed');
});
test('lines from the program: rubbish, long lines and unknown events change nothing', () => {
    const r = rig();
    r.pl.open(FILM, 0, r.t);
    ['', 'not json', '{"ev":5}', '[]', 'null', JSON.stringify({ ev: 'pos', at: -3 }), JSON.stringify({ ev: 'pos', at: 'x' }),
        JSON.stringify({ ev: 'what' }), JSON.stringify({ ev: 'pos', at: 1, pad: 'x'.repeat(5000) })].forEach((l) => r.last().say(l));
    assert.strictEqual(r.pl.state, 'opening'); assert.strictEqual(r.pl.at, 0);
    // a program that was replaced is not heard any more
    const old = r.last();
    r.pl.open(LIVE, 0, r.t);
    old.say({ ev: 'end' }); old.exit();
    assert.strictEqual(r.pl.state, 'opening');
    r.pl.stop();
    assert.strictEqual(r.last().cmds().pop(), 'stop'); assert.strictEqual(r.pl.state, 'idle'); assert.strictEqual(r.pl.id, null);
});
test('previous and next in the list shown; previous a few seconds in starts this one again', () => {
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    assert.strictEqual(PL.neighbour(list, 'b', 1, 0), 'c');
    assert.strictEqual(PL.neighbour(list, 'b', -1, 2), 'a');
    assert.strictEqual(PL.neighbour(list, 'b', -1, 30), 'b');
    assert.strictEqual(PL.neighbour(list, 'c', 1, 0), null);
    assert.strictEqual(PL.neighbour(list, 'a', -1, 0), null);
    assert.strictEqual(PL.neighbour(list, 'x', 1, 0), null);
});
test('a real child process: the line protocol both ways', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96video-'));
    const script = path.join(dir, 'standin.js');
    // answers open with playing and two places, then ends; writes what it heard to a file
    fs.writeFileSync(script, [
        "'use strict';",
        "const fs = require('fs'); const heard = [];",
        "let buf = '';",
        "process.stdin.setEncoding('utf8');",
        "process.stdin.on('data', (s) => { buf += s; let n; while ((n = buf.indexOf('\\n')) >= 0) { const m = JSON.parse(buf.slice(0, n)); buf = buf.slice(n + 1); heard.push(m.cmd);",
        "  fs.writeFileSync(process.argv[2], JSON.stringify(heard));",
        "  if (m.cmd === 'open') process.stdout.write(JSON.stringify({ ev: 'playing', dur: 9 }) + '\\n' + JSON.stringify({ ev: 'pos', at: 1 }) + '\\n{\"ev\":\"pos\",' + '\"at\":2}\\n');",
        "  if (m.cmd === 'stop') process.exit(0); } });",
    ].join('\n'));
    const log = path.join(dir, 'heard.json');
    const spawnIt = (file, args, opts) => cp.spawn(process.execPath, [script, log], opts);
    const p = PL.program('p96-player', spawnIt);
    const got = [];
    let exited = false;
    p.on('line', (l) => got.push(JSON.parse(l)));
    p.on('exit', () => { exited = true; });
    p.write(JSON.stringify({ cmd: 'picture', on: false }));
    p.write(JSON.stringify({ cmd: 'open', url: FILM.url, at: 0 }));
    // a cold start of a second node on a busy PC (a virus scanner reading the new script) can take seconds: wait long
    const tidy = () => { for (const f of [log, script]) { try { fs.unlinkSync(f); } catch (e) { /* not there or held */ } } try { fs.rmdirSync(dir); } catch (e) { /* held */ } };
    return waitFor(() => got.length >= 3, 20000).then(() => {
        assert.deepStrictEqual(got, [{ ev: 'playing', dur: 9 }, { ev: 'pos', at: 1 }, { ev: 'pos', at: 2 }]);
        p.write(JSON.stringify({ cmd: 'stop' }));
        return waitFor(() => exited, 20000);
    }).then(() => {
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(log, 'utf8')), ['picture', 'open', 'stop']);
        p.write('after the end changes nothing');
        tidy();
    }, (e) => { if (!exited) p.kill(); tidy(); throw e; });
});
function waitFor(ok, ms) {
    const until = Date.now() + ms;
    return new Promise((res, rej) => {
        const look = () => { if (ok()) res(); else if (Date.now() > until) rej(new Error('timed out')); else setTimeout(look, 20); };
        look();
    });
}

/* ---------- the player's page ---------- */
const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, demoOff() {}, filter() {}, more() {}, open() {}, close() {}, fav() {}, remove() {}, play() {},
    skip() {}, step() {}, type() {}, typeKey() {}, typeCaps() {}, typeSym() {}, typeSave() {}, typeCancel() {} };
function drawn(S, V) {
    const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
    rec.text = function (s) { out.push(String(s)); return text.apply(null, arguments); };
    const all = Object.assign({ links: M.Demo.links(), status: 'LIVE', statusColor: 'ok', demo: false, now: 0, settings: Object.assign({}, P.DEFAULTS), park: 'parked',
        phone: { address: null }, added: null, player: { ready: false, why: 'later' }, report: null }, S);
    const v = Object.assign({ page: 'video', tab: 0, filter: 'All', more: 0, topic: 0 }, V);
    P.draw(rec, all, v, 1, ACT);
    const s = out.join(' | ');
    assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(s), s);
    rec.targets.forEach((q) => assert.ok(q.x >= -20 && q.y >= -20 && q.x + q.w <= 1620 && q.y + q.h <= 540, q.key + ' ' + JSON.stringify(q)));
    return { s: s, rec: rec, keys: rec.targets.map((q) => q.key), full: P.full(all, v) };
}
test('page: the controls row; nothing to press without the player; the whole screen only parked and playing', () => {
    const links = M.Demo.links(), film = links.list.filter((l) => l.name === 'Alpine pass, onboard')[0], live = links.list.filter((l) => l.live)[0];
    const ROW = ['vprevl', 'vbk10', 'vpp', 'vfw10', 'vnextl'];
    const off = drawn({ links: links }, { sel: film.id });
    assert.ok(!off.keys.some((k) => ROW.indexOf(k) >= 0), 'the row is shown but nothing in it is pressed');
    assert.ok(/later/.test(off.s) && !off.full);
    const idle = drawn({ links: links, player: { ready: true } }, { sel: film.id });
    ROW.forEach((k) => assert.ok(idle.keys.indexOf(k) >= 0, k));
    assert.ok(/Continues at 11:13/.test(idle.s) && !idle.full, idle.s);
    const play = { ready: true, id: film.id, active: true, state: 'playing', at: 700, dur: 1122, live: false, says: null };
    const parked = drawn({ links: links, player: play }, { sel: film.id });
    assert.ok(parked.full, 'parked and playing: the whole screen');
    assert.ok(/Alpine pass, onboard/.test(parked.s) && /11:40/.test(parked.s) && /18:42/.test(parked.s), parked.s);
    ROW.concat(['vfback']).forEach((k) => assert.ok(parked.keys.indexOf(k) >= 0, k));
    ['driving', 'unknown'].forEach((pk) => {
        const d = drawn({ links: links, player: play, park: pk }, { sel: film.id });
        assert.ok(!d.full, pk + ': never the whole screen');
        assert.ok(/comes back when you park|no speed/.test(d.s), d.s);
    });
    const wait = drawn({ links: links, player: Object.assign({}, play, { state: 'stalled', says: 'Waiting for the internet...' }) }, { sel: film.id });
    assert.ok(/Waiting for the internet/.test(wait.s));
    const lv = drawn({ links: links, player: { ready: true, id: live.id, active: true, state: 'playing', at: 50, dur: 0, live: true, says: null }, park: 'driving' }, { sel: live.id });
    assert.ok(/LIVE/.test(lv.s));
    assert.ok(lv.keys.indexOf('vbk10') < 0 && lv.keys.indexOf('vfw10') < 0 && lv.keys.indexOf('vpp') >= 0, 'a live stream: no -10 and +10');
    // another link playing: this page shows its own place, not the player's
    const other = drawn({ links: links, player: play, park: 'driving' }, { sel: live.id });
    assert.ok(!other.full && !/11:40/.test(other.s));
});

test('a video with its sound at another address: audio, the name and the servers are told; not for a file', () => {
    const r = rig();
    r.pl.dns = () => ['10.0.0.1', '10.0.0.2', '1.1.1.1', '8.8.8.8', '9.9.9.9'];
    r.pl.open({ id: '9', url: 'https://a.example/v', audio: 'https://a.example/s', ua: 'Mozilla/5.0' }, 3, r.t);
    assert.deepStrictEqual(r.last().sent[1], { cmd: 'open', url: 'https://a.example/v', at: 3, audio: 'https://a.example/s', ua: 'Mozilla/5.0', dns: ['10.0.0.1', '10.0.0.2', '1.1.1.1', '8.8.8.8'] });
    r.pl.open({ id: 'usb:a', url: 'file:///media/usb/a.mp4' }, 0, r.t);
    assert.deepStrictEqual(r.last().sent[1], { cmd: 'open', url: 'file:///media/usb/a.mp4', at: 0 });
});
test('the picture\'s file: only one of the player\'s own, gone with the program', () => {
    const r = rig();
    r.pl.open(FILM, 0, r.t);
    r.last().say({ ev: 'video', path: '/etc/passwd', w: 1, h: 1 });
    assert.strictEqual(r.pl.file, null);
    r.last().say({ ev: 'video', path: '/dev/shm/mgu-video-p96_video.123', w: 1280, h: 720 });
    r.last().say({ ev: 'sound', on: false });
    assert.strictEqual(r.pl.file, '/dev/shm/mgu-video-p96_video.123');
    assert.strictEqual(r.pl.sound, false);
    r.last().say({ ev: 'error', why: 'x', net: true });
    assert.strictEqual(r.pl.file, null); assert.strictEqual(r.pl.sound, null);
});
test('the whole screen: the controls go while it plays and any tap brings them back', () => {
    const links = M.Demo.links(), l = links.list[0], pl = { ready: true, id: l.id, active: true, state: 'playing', at: 5, dur: 100, live: false, says: null, file: '/dev/shm/mgu-video-x' };
    const on = drawn({ links: links, player: pl }, { sel: l.id }), off = drawn({ links: links, player: pl, over: false }, { sel: l.id });
    assert.ok(on.rec.targets.some((q) => q.key === 'vpp') && !on.rec.targets.some((q) => q.key === 'vfover'));
    assert.deepStrictEqual(off.rec.targets.map((q) => q.key), ['vfover']);
    assert.ok(off.rec.targets[0].w >= 1300 && off.rec.targets[0].h >= 500);
    assert.ok(/needs the Garage renderer/.test(on.s), 'a recorder is no renderer: the page says why there is no picture');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
