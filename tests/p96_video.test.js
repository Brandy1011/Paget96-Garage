// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';   // these tests check the page's own tab bar (the header menu is off)
/**
 * Video's tests: what a link is, protected services refused, m3u lists, the links kept in the car (add, the same one
 * again, favourite, folder, remove, where it stopped, saved and read back), the picture only while parked, the phone
 * page (its code, wrong codes, the body limit, escaping), and every page drawn. Plain node, Node 8 compatible:
 *
 *   node tests/p96_video.test.js
 */
const assert = require('assert');
const http = require('http');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'apps', 'p96_video', 'model'));
const P = require(path.join(ROOT, 'apps', 'p96_video', 'pages'));
const Phone = require(path.join(ROOT, 'apps', 'p96_video', 'phone'));
const SPEC = require(path.join(ROOT, 'apps', 'p96_video', 'app.json'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
require(path.join(ROOT, 'lib', 'cartime')).source('system');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const T0 = new Date(2026, 11, 10, 22, 0, 0).getTime();

/* ---------- what a link is ---------- */
test('kinds: files, streams, lists, YouTube, other sites', () => {
    const k = (u) => M.kindOf(u).kind;
    assert.strictEqual(k('https://media.example.com/a/holiday.mp4'), 'file');
    assert.strictEqual(M.kindOf('http://10.0.0.5:8080/film.MKV').label, '10.0.0.5, MKV');
    assert.strictEqual(k('https://x.example/clip.webm?token=1'), 'file');
    assert.strictEqual(k('https://tv.example.com/live/news.m3u8'), 'hls');
    assert.strictEqual(k('https://tv.example.com/all.m3u'), 'list');
    assert.strictEqual(k('https://www.youtube.com/watch?v=abc123'), 'youtube');
    assert.strictEqual(k('https://youtu.be/abc123'), 'youtube');
    assert.strictEqual(k('https://m.youtube.com/shorts/abc123'), 'youtube');
    assert.strictEqual(k('https://www.youtube.com/playlist?list=PL1'), 'ytlist');
    assert.strictEqual(k('https://www.youtube.com/@somechannel'), 'ytchannel');
    assert.strictEqual(k('https://vimeo.com/12345'), 'site');
    assert.strictEqual(k('example.com/video.mp4'), 'file');
});
test('protected services and no links are refused, with the reason', () => {
    ['https://www.netflix.com/watch/80100172', 'https://play.max.com/x', 'https://www.disneyplus.com/video/1', 'https://www.primevideo.com/detail/1',
        'https://www.amazon.de/gp/video/detail/B0', 'https://tv.apple.com/show/1'].forEach((u) => {
        assert.strictEqual(M.kindOf(u).kind, 'protected', u);
        assert.ok(/protected/.test(M.refusal(M.kindOf(u))), u);
    });
    assert.strictEqual(M.kindOf('https://www.amazon.de/dp/B0').kind, 'site', 'a shop page is not video');
    ['', '   ', 'not a link', 'javascript:alert(1)', 'file:///etc/passwd', 'ftp://x.example/a.mp4', 'http://', 'https://a b.example/x.mp4', null, 'x'.repeat(2100)].forEach((u) => {
        assert.strictEqual(M.kindOf(u).kind, 'bad', String(u).slice(0, 30));
        assert.ok(M.refusal(M.kindOf(u)));
    });
});
test('m3u: names from EXTINF, relative addresses resolved, junk left out', () => {
    const l = M.parseM3U('﻿#EXTM3U\r\n#EXTINF:-1 tvg-id="a",News One\r\nhttp://tv.example/1.m3u8\r\n\r\n#EXTINF:-1,\r\nlive/2.m3u8\r\n# a comment\r\nnot a link\r\n',
        'http://tv.example/lists/all.m3u');
    assert.deepStrictEqual(l.slice(0, 2), [{ name: 'News One', url: 'http://tv.example/1.m3u8' }, { name: '2', url: 'http://tv.example/lists/live/2.m3u8' }]);
    assert.ok(l.every((x) => /^https?:\/\/[^\s]+$/.test(x.url)), 'every entry a full address without spaces');
    const big = []; for (let i = 0; i < 2500; i++) big.push('http://x.example/' + i + '.mp4');
    assert.strictEqual(M.parseM3U(big.join('\n')).length, 2000);
    assert.deepStrictEqual(M.parseM3U(''), []);
});
test('m3u: quoted commas, pictures and groups, HLS is one stream, nothing guessed or protected', () => {
    const l = M.parseM3U('#EXTM3U\n#EXTINF:-1 tvg-logo="https://img.example/a,b.png" group-title="News, world",News 24\nhttps://tv.example/n.m3u8\n' +
        '#EXTINF:1512 tvg-logo="javascript:x",Garage build, part 3\nfilms/garage-3.mkv\n' +
        '#EXTINF:-1,Netflix\nhttps://www.netflix.com/watch/1\njavascript:alert(1)\n/abs/path.mp4\n', 'https://tv.example/lists/all.m3u');
    assert.deepStrictEqual(l, [
        { name: 'News 24', url: 'https://tv.example/n.m3u8', logo: 'https://img.example/a,b.png', group: 'News, world' },
        { name: 'Garage build, part 3', url: 'https://tv.example/lists/films/garage-3.mkv' },
        { name: 'path', url: 'https://tv.example/abs/path.mp4' }]);
    const hls = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\nlow/index.m3u8\n';
    assert.ok(M.isHLS(hls) && !M.isHLS('#EXTM3U\nhttps://x.example/a.mp4\n'));
    assert.deepStrictEqual(M.parseM3U(hls, 'https://x.example/a.m3u'), [], 'an HLS playlist is played as one stream');
    assert.deepStrictEqual(M.parseM3U('relative.mp4\nx.example/b.mp4\nhttps://x.example/c.mp4'), [{ name: 'c', url: 'https://x.example/c.mp4' }],
        'without a base a relative address is not taken for a site');
});
test('names and times', () => {
    assert.strictEqual(M.nameFrom('https://media.example.com/a/Holiday_2025.mp4'), 'Holiday 2025');
    assert.strictEqual(M.nameFrom('https://tv.example.com/live/index.m3u8'), 'tv.example.com');
    assert.strictEqual(M.cleanName('  a\u0000b\n c  '), 'a b c');
    assert.strictEqual(M.cleanName('x'.repeat(200)).length, M.MAX_NAME);
    assert.deepStrictEqual([0, 7, 1122, 3873, -1, NaN, null].map(M.fmtTime), ['0:00', '0:07', '18:42', '1:04:33', '--', '--', '--']);
});

/* ---------- the links kept in the car ---------- */
test('links: add, the same one again, favourite, folder, remove, filters', () => {
    const l = new M.Links();
    const a = l.add({ url: 'https://media.example.com/film.mp4', name: 'Film', folder: 'Films' }, T0);
    assert.ok(a.ok && a.link.id && a.link.kind === 'file' && a.link.folder === 'Films');
    assert.ok(!l.add({ url: 'https://www.netflix.com/watch/1' }).ok);
    const b = l.add({ url: 'https://tv.example/live.m3u8' }, T0);
    assert.ok(b.link.live, 'm3u8 is live');
    assert.strictEqual(l.list[0], b.link, 'newest first');
    const again = l.add({ url: 'https://media.example.com/film.mp4', name: 'Film, new name' });
    assert.ok(again.again && l.list.length === 2 && a.link.name === 'Film, new name');
    assert.ok(!l.add({ url: 'https://x.example/a.mp4', folder: 'Nope' }).link.folder);
    assert.deepStrictEqual(l.filters(), ['All', 'Live', 'Films']);
    l.favourite(a.link.id);
    assert.deepStrictEqual(l.filters(), ['All', 'Live', 'Films', 'Favourites']);
    assert.deepStrictEqual(l.shown('Favourites').map((x) => x.id), [a.link.id]);
    assert.deepStrictEqual(l.shown('Live').map((x) => x.id), [b.link.id]);
    assert.ok(l.rename(b.link.id, 'News') && b.link.name === 'News' && !l.rename(b.link.id, '  '));
    assert.ok(l.remove(b.link.id) && !l.get(b.link.id) && !l.remove(b.link.id));
});
test('links: at most 500', () => {
    const l = new M.Links();
    for (let i = 0; i < M.MAX_LINKS; i++) assert.ok(l.add({ url: 'https://x.example/' + i + '.mp4' }).ok);
    const r = l.add({ url: 'https://x.example/one-more.mp4' });
    assert.ok(!r.ok && /500/.test(r.why));
});
test('links: where it stopped, live has none, near the end starts again', () => {
    const l = new M.Links(), id = l.add({ url: 'https://x.example/a.mp4' }).link.id, live = l.add({ url: 'https://x.example/b.m3u8' }).link.id;
    l.position(id, 600, 1800, T0);
    assert.strictEqual(l.resumeAt(id), 600);
    l.position(id, 1790, 1800);
    assert.strictEqual(l.resumeAt(id), 0, 'the last 30 s: from the start next time');
    l.position(id, 10, 1800);
    assert.strictEqual(l.resumeAt(id), 0, 'the first 20 s are not worth continuing');
    l.position(live, 500, 'live');
    assert.strictEqual(l.resumeAt(live), 0);
});
test('links: saved and read back, a bad saved entry left out', () => {
    const l = new M.Links();
    const id = l.add({ url: 'https://x.example/a.mp4', name: 'A', folder: 'Music' }).link.id;
    l.favourite(id); l.position(id, 300, 900);
    const json = JSON.parse(JSON.stringify(l.toJSON()));
    json.links.push({ url: 'https://www.netflix.com/x' }, { url: 'nonsense' }, null);
    const back = new M.Links(json);
    assert.strictEqual(back.list.length, 1);
    assert.deepStrictEqual([back.list[0].name, back.list[0].folder, back.list[0].fav, back.resumeAt(id)], ['A', 'Music', true, 300]);
    assert.ok(Number(back.add({ url: 'https://x.example/b.mp4' }).link.id) > Number(id), 'new ids after the saved ones');
    assert.strictEqual(new M.Links(null).list.length, 0);
});

/* ---------- the picture only while parked ---------- */
test('park: no speed no picture, standing 5 s picture, moving at once sound only', () => {
    const p = new M.Park();
    assert.strictEqual(p.state(T0), 'unknown');
    assert.ok(!p.picture(T0));
    p.feed(0, T0);
    assert.strictEqual(p.state(T0 + 4000), 'driving', 'stopped only a moment');
    assert.ok(p.picture(T0 + 5000));
    p.feed(0, T0 + 6000);
    assert.ok(p.picture(T0 + 11000), 'standing, its last answer 5 s old');
    assert.strictEqual(p.state(T0 + 11001), 'unknown', 'a standing speed older than 5 s: the answers stopped, no picture (F250)');
    for (let s = 7000; s <= 60000; s += 1000) p.feed(0, T0 + s);
    assert.ok(p.picture(T0 + 60000), 'read every second while standing: parked');
    p.feed(12, T0 + 61000);
    assert.ok(!p.picture(T0 + 61000));
    assert.strictEqual(p.state(T0 + 61000 + 16000), 'unknown', 'a moving car that goes quiet is not known');
    p.feed(0, T0 + 80000);
    assert.ok(!p.picture(T0 + 82000) && p.picture(T0 + 85000));
    p.feed(null, T0 + 90000);
    assert.strictEqual(p.state(T0 + 90000), 'unknown');
    p.feed(500, T0 + 91000);
    assert.strictEqual(p.state(T0 + 91000), 'unknown', 'an impossible speed is no speed');
});

test('car fields: the speed against known values, a no value code never a number, nothing sent is empty (F230, F280)', () => {
    const k = (raw) => M.speedKmh({ speedVehicleCentreOfGravity: raw });
    assert.deepStrictEqual([k(0), k(64), k(6400), k(3200), k(1)], [0, 1, 100, 50, 0.015625]);
    assert.deepStrictEqual([k(65535), k(65536), k(-1), k(NaN), k('6400'), k(null)], [null, null, null, null, null, null], 'a code or a wrong type is no value');
    assert.deepStrictEqual([M.speedKmh(undefined), M.speedKmh(null), M.speedKmh({}), M.speedKmh(6400)], [null, null, null, null], 'never sent: empty, not 0');
    assert.strictEqual(M.SPEED_NONE, 65535);
    const p = new M.Park();
    for (let s = 0; s <= 10000; s += 1000) p.feed(k(65535), T0 + s);
    assert.strictEqual(p.state(T0 + 10000), 'unknown', 'the no value code is not a standing car: no picture');
    for (let s = 11000; s <= 20000; s += 1000) p.feed(k(0), T0 + s);
    assert.strictEqual(p.state(T0 + 20000), 'parked', 'a real 0 stands');
});

/* ---------- the phone page ---------- */
function req(port, method, p, body) {
    return new Promise((ok, no) => {
        const r = http.request({ host: '127.0.0.1', port: port, method: method, path: p, headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {} }, (res) => {
            let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; }); res.on('end', () => ok({ status: res.statusCode, body: s, headers: res.headers }));
        });
        r.on('error', no);
        if (body) r.write(body);
        r.end();
    });
}
const asyncTests = [];
asyncTests.push(['phone page: the code, saving, escaping, wrong codes close it', async () => {
    const l = new M.Links(), port = 18096 + Math.floor(Math.random() * 500);
    const pg = new Phone.PhonePage({ host: '127.0.0.1', port: port, folders: M.FOLDERS, onAdd: (o) => { const r = l.add(o); return { ok: r.ok, why: r.why, name: r.ok ? r.link.name : '' }; } });
    pg.start();
    await new Promise((ok) => setTimeout(ok, 50));
    const a = pg.address(), k = a.split('k=')[1];
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/add\?k=[A-Z2-9]{8}$/.test(a), a);
    assert.strictEqual((await req(port, 'GET', '/add?k=' + k)).status, 200);
    assert.strictEqual((await req(port, 'GET', '/')).status, 404);
    const ok = await req(port, 'POST', '/add', 'k=' + k + '&url=' + encodeURIComponent('https://x.example/a.mp4') + '&name=' + encodeURIComponent('<b>Hi</b>') + '&folder=Films');
    assert.strictEqual(ok.status, 200);
    assert.ok(ok.body.indexOf('&lt;b&gt;Hi&lt;/b&gt;') >= 0 && ok.body.indexOf('<b>Hi') < 0, 'escaped');
    assert.ok(/default-src 'none'/.test(ok.headers['content-security-policy']));
    assert.deepStrictEqual([l.list.length, l.list[0].folder], [1, 'Films']);
    const nf = await req(port, 'POST', '/add', 'k=' + k + '&url=' + encodeURIComponent('https://www.netflix.com/watch/1'));
    assert.ok(nf.status === 400 && /protected/.test(nf.body));
    const big = await req(port, 'POST', '/add', 'k=' + k + '&url=' + 'x'.repeat(5000)).catch(() => ({ status: 413 }));
    assert.strictEqual(big.status, 413);
    for (let i = 0; i < Phone.MAX_BAD - 1; i++) assert.strictEqual((await req(port, 'GET', '/add?k=WRONG' + i)).status, 403);
    assert.strictEqual((await req(port, 'POST', '/add', 'k=NOPE&url=https://x.example/b.mp4')).status, 403);
    assert.ok(pg.closed && !pg.running() && pg.address() === null, 'closed after ' + Phone.MAX_BAD + ' wrong codes');
    assert.strictEqual(l.list.length, 1);
    pg.start();
    assert.ok(!pg.running(), 'stays closed until the page is left');
    pg.stop();
    await new Promise((ok2) => setTimeout(ok2, 300));
    pg.start();
    await new Promise((ok2) => setTimeout(ok2, 100));
    assert.ok(pg.running() && pg.address().split('k=')[1] !== k, 'a new code each time');
    pg.stop();
}]);
test('phone page: the local address, never loopback or link-local', () => {
    assert.strictEqual(Phone.localAddress({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }], w: [{ address: '169.254.3.4', family: 'IPv4' },
        { address: 'fe80::1', family: 'IPv6' }, { address: '192.168.1.50', family: 'IPv4', internal: false }] }), '192.168.1.50');
    assert.strictEqual(Phone.localAddress({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] }), null);
    assert.ok(Phone.page('A"<', ['Films']).indexOf('A&quot;&lt;') >= 0);
});

/* ---------- the pages ---------- */
const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, demoOff() {}, filter() {}, more() {}, open() {}, close() {}, fav() {}, remove() {}, play() {},
    type() {}, typeKey() {}, typeCaps() {}, typeSym() {}, typeSave() {}, typeCancel() {} };
function drawn(S, V) {
    const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
    rec.text = function (s) { out.push(String(s)); return text.apply(null, arguments); };
    P.draw(rec, Object.assign({ links: new M.Links(), status: 'LIVE', statusColor: 'ok', demo: false, now: T0, settings: Object.assign({}, P.DEFAULTS), park: 'parked',
        phone: { address: null }, added: null, player: { ready: false, why: 'later' }, report: null }, S), Object.assign({ page: 'main', tab: 0, filter: 'All', more: 0, topic: 0 }, V), 1, ACT);
    const s = out.join(' | ');
    assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(s), s);
    return { s: s, rec: rec };
}
test('pages: empty, full, more than one page, add with and without a network, a link parked and driving', () => {
    assert.ok(/Open Add a link and scan/.test(drawn({}, {}).s));
    const demo = M.Demo.links();
    const full = drawn({ links: demo }, {});
    assert.ok(/Alpine pass, onboard/.test(full.s) && /LIVE/.test(full.s) && /18:42/.test(full.s));
    assert.ok(full.rec.targets.some((q) => /^vlink\|/.test(q.key)), 'a tile opens its link');
    const many = new M.Links(); for (let i = 0; i < 20; i++) many.add({ url: 'https://x.example/' + i + '.mp4' });
    assert.ok(/1 of 3/.test(drawn({ links: many }, {}).s));
    assert.ok(/3 of 3/.test(drawn({ links: many }, { more: 9 }).s));
    assert.ok(/no local network/.test(drawn({}, { tab: 1 }).s));
    const add = drawn({ phone: { address: 'http://192.168.1.50:8096/add?k=ABCDEFGH' }, added: { ok: true, name: 'Film', at: T0 } }, { tab: 1 });
    assert.ok(/same Wi-Fi/.test(add.s) && /Saved: Film/.test(add.s) && /protected services do not play/.test(add.s));
    const id = demo.list[0].id;
    assert.ok(/later/.test(drawn({ links: demo }, { page: 'video', sel: id }).s));
    const drive = drawn({ links: demo, park: 'driving', player: { ready: true } }, { page: 'video', sel: id });
    assert.ok(/comes back when you park/.test(drive.s), drive.s);
    assert.ok(/no speed/.test(drawn({ links: demo, park: 'unknown', player: { ready: true } }, { page: 'video', sel: id }).s));
    assert.ok(drawn({ links: demo }, { page: 'video', sel: id, ask: id }).rec.targets.some((q) => /vdel/.test(q.key)), 'remove asks twice');
    drawn({}, { page: 'help' }); drawn({}, { page: 'settings' });
    Object.keys(P.INFO).forEach((k) => [0, 1.3, 5].forEach((t) => P.INFO[k].draw(new Recorder(1600, 520), 0, 0, 700, 360, t)));
    assert.ok(!P.TOPICS.some((t) => /Demo car/.test(t.text)), 'no Demo car in this app');
});
test('typing: keys, delete, the scheme only at the start, no spaces, the length limit', () => {
    let s = '';
    ['www.', 'e', 'x', '.com', '/', 'a', '.', 'm', 'p', '4'].forEach((k) => { s = M.typeKey(s, k); });
    assert.strictEqual(s, 'www.ex.com/a.mp4');
    assert.strictEqual(M.typeKey(s, 'https://'), 'https://www.ex.com/a.mp4');
    assert.strictEqual(M.typeKey('http://x.example', 'https://'), 'https://x.example', 'a typed scheme is replaced');
    assert.strictEqual(M.typeKey('abc', 'del'), 'ab');
    assert.strictEqual(M.typeKey('', 'del'), '');
    assert.strictEqual(M.typeKey('abc', 'clear'), '');
    assert.strictEqual(M.typeKey('abc', ' '), 'abc');
    assert.strictEqual(M.typeKey(undefined, 'Q'), 'Q');
    assert.strictEqual(M.typeKey('x'.repeat(2000), 'y').length, 2000);
});
test('typing page: what the address is, refused services, keys for finger and controller, upper case', () => {
    assert.ok(/For example/.test(P.typedSays('', null)[0]));
    assert.ok(/Not a whole address/.test(P.typedSays('youtu', null)[0]));
    assert.ok(/Kept as: YouTube/.test(P.typedSays('youtu.be/abc', null)[0]));
    assert.ok(/encrypted/.test(P.typedSays('netflix.com/watch/1', null)[0]));
    assert.ok(/at most/.test(P.typedSays('a.example', 'The car keeps 500 links at most.')[0]));
    const empty = drawn({}, { page: 'type', typed: { text: '' } });
    assert.ok(/For example/.test(empty.s), empty.s);
    const keys = empty.rec.targets.map((q) => q.key);
    ['vtk|q', 'vtk|1', 'vtdel', 'vtsym', 'vtcaps', 'vtp|https://', 'vtp|.com', 'p96button|vtcancel'].forEach((k) => assert.ok(keys.indexOf(k) >= 0, k + ' ' + keys.join(',')));
    assert.ok(keys.indexOf('p96button|vtsave') < 0, 'nothing to save yet');
    const caps = drawn({}, { page: 'type', typed: { text: 'youtu.be/', caps: true } });
    assert.ok(caps.rec.targets.some((q) => q.key === 'p96button|vtsave'), 'Save once something is typed');
    assert.ok(/ Q /.test(' ' + caps.s.split(' | ').join(' ') + ' ') && /Not a whole|Kept as/.test(caps.s));
    const sym = drawn({}, { page: 'type', typed: { text: 'a', sym: true } });
    assert.ok(sym.rec.targets.some((q) => q.key === 'vtk|%') && !sym.rec.targets.some((q) => q.key === 'vtk|q'));
    const long = drawn({}, { page: 'type', typed: { text: 'https://media.example.com/' + 'x'.repeat(300) + '/end.mp4' } });
    assert.ok(/^\.\.\..*end\.mp4$/.test(long.s.split(' | ').filter((w) => /end\.mp4/.test(w))[0]), 'the end of a long address shows');
    // every key stays on the screen's height and inside the page
    empty.rec.targets.filter((q) => /^vt/.test(q.key)).forEach((q) => assert.ok(q.y + q.h <= 520 && q.x >= 0 && q.x + q.w <= 1600, q.key + ' ' + JSON.stringify(q)));
    assert.ok(drawn({}, { tab: 1 }).rec.targets.some((q) => q.key === 'p96button|vtype'),'Add a link opens the typing');
});
/* ---------- a USB stick ---------- */
/** A stand-in for node's fs over a tree: { name: size } for a file, { name: {...} } for a folder, '->' for a link. */
function fakeFs(tree, reads) {
    const at = (p) => p.split('/').filter(Boolean).reduce((n, k) => (n && typeof n === 'object' ? n[k] : undefined), tree);
    const st = (n) => ({ isDirectory: () => typeof n === 'object', isFile: () => typeof n === 'number', isSymbolicLink: () => n === '->', size: typeof n === 'number' ? n : 0 });
    return {
        readdir(p, cb) { if (reads) reads.push(p); const n = at(p); setImmediate(() => (n && typeof n === 'object' ? cb(null, Object.keys(n)) : cb(new Error('ENOENT')))); },
        lstat(p, cb) { const n = at(p); setImmediate(() => (n === undefined ? cb(new Error('ENOENT')) : cb(null, st(n)))); },
    };
}
asyncTests.push(['usb: video files found a few folders deep, hidden, system, links and other files left out', async () => {
    const tree = { media: { sda1: { 'Holiday_2025.MP4': 5, 'notes.txt': 3, '.hidden.mp4': 5, 'empty.mkv': 0, 'System Volume Information': { 'x.mp4': 1 }, 'loop.mp4': '->',
        Films: { 'a film.mkv': 9, Old: { 'b.avi': 4, Deeper: { 'too deep.mp4': 1 } } } } } };
    const r = await M.scanUsb(fakeFs(tree), ['/media', '/mnt/usb']);
    assert.deepStrictEqual(r.files.map((f) => f.path), ['/media/sda1/Films/Old/b.avi', '/media/sda1/Films/a film.mkv', '/media/sda1/Holiday_2025.MP4']);
    assert.deepStrictEqual(r.roots, ['/media'], 'only the roots that exist');
    assert.strictEqual(r.files[2].ext, 'MP4');
    assert.strictEqual(r.cut, false);
    const none = await M.scanUsb(fakeFs({}), ['/media']);
    assert.deepStrictEqual([none.files, none.roots], [[], []]);
    // limits: files and folders read
    const big = { media: { s: {} } }; for (let i = 0; i < 50; i++) big.media.s['v' + (i < 10 ? '0' : '') + i + '.mp4'] = 1;
    const few = await M.scanUsb(fakeFs(big), ['/media'], { max: 20 });
    assert.strictEqual(few.files.length, 20); assert.ok(few.cut);
    const wide = { media: {} }; for (let i = 0; i < 30; i++) wide.media['d' + i] = { 'x.mp4': 1 };
    const reads = [], cut = await M.scanUsb(fakeFs(wide, reads), ['/media'], { dirs: 10 });
    assert.ok(reads.length <= 10 && cut.cut, reads.length);
}]);
test('usb: the files as videos, the place kept by path, the shelf beside the links', () => {
    assert.strictEqual(M.fileUrl('/media/sda1/My film #1.mp4'), 'file:///media/sda1/My%20film%20%231.mp4');
    assert.strictEqual(M.fileName('/media/sda1/Holiday_2025.MP4'), 'Holiday 2025');
    const u = new M.UsbFiles();
    assert.ok(u.set([{ path: '/media/sda1/a.mp4', size: 1, ext: 'MP4' }, { path: '/media/sda1/b.mkv', size: 1, ext: 'MKV' }]));
    assert.ok(!u.set([{ path: '/media/sda1/a.mp4', size: 1, ext: 'MP4' }, { path: '/media/sda1/b.mkv', size: 1, ext: 'MKV' }]), 'the same stick: no change');
    const id = 'usb:/media/sda1/a.mp4';
    assert.strictEqual(u.get(id).label, 'USB stick, MP4');
    assert.strictEqual(u.get(id).url, 'file:///media/sda1/a.mp4');
    u.position(id, 600, 3000, T0);
    assert.strictEqual(u.resumeAt(id), 600);
    u.position('usb:/media/sda1/b.mkv', 2990, 3000, T0);
    assert.strictEqual(u.resumeAt('usb:/media/sda1/b.mkv'), 0, 'near the end starts again');
    // taken out and put in again: the place comes back, also after a restart
    u.set([]);
    assert.strictEqual(u.get(id), null);
    const again = new M.UsbFiles(JSON.parse(JSON.stringify(u.toJSON())));
    again.set([{ path: '/media/sda1/a.mp4', size: 1, ext: 'MP4' }]);
    assert.strictEqual(again.resumeAt(id), 600);
    assert.strictEqual(new M.UsbFiles({ places: { x: { pos: 'a' } } }).toJSON().places.x, undefined, 'a bad saved place left out');
    const many = new M.UsbFiles(); for (let i = 0; i < 250; i++) { many.set([{ path: '/m/' + i + '.mp4', size: 1 }]); many.position('usb:/m/' + i + '.mp4', 100, 1000, i); }
    assert.ok(Object.keys(many.toJSON().places).length <= 200, 'at most 200 places kept');
    // the shelf: the filter only with videos on the stick, links untouched by the stick's ids
    const links = M.Demo.links(), shelf = new M.Shelf(links, again);
    assert.ok(shelf.filters().indexOf(M.USB_FILTER) >= 0);
    assert.ok(new M.Shelf(links, new M.UsbFiles()).filters().indexOf(M.USB_FILTER) < 0);
    assert.strictEqual(shelf.shown(M.USB_FILTER).length, 1);
    assert.strictEqual(shelf.get(id).usb, true);
    assert.strictEqual(shelf.get(links.list[0].id), links.list[0]);
    assert.strictEqual(shelf.resumeAt(id), 600);
    assert.ok(!shelf.remove(id) && !shelf.favourite(id), 'nothing removed from the stick');
    assert.strictEqual(shelf.list.length, links.list.length);
    assert.ok(shelf.remove(links.list[1].id) && shelf.list === links.list, 'the shelf follows a removed link');
    // drawn: the filter, the count, a stick's video without Favourite and Remove
    const tiles = drawn({ links: shelf }, { filter: M.USB_FILTER });
    assert.ok(/1 video on the USB stick/.test(tiles.s) && /USB stick, MP4/.test(tiles.s), tiles.s);
    const page = drawn({ links: shelf }, { page: 'video', sel: id });
    assert.ok(/Continues at 10:00/.test(drawn({ links: shelf, player: { ready: true } }, { page: 'video', sel: id }).s));
    assert.ok(!page.rec.targets.some((q) => /vfav|vdel/.test(q.key)) && page.rec.targets.some((q) => /vback/.test(q.key)));
    assert.ok(drawn({ links: shelf }, { page: 'video', sel: links.list[0].id }).rec.targets.some((q) => /vdel/.test(q.key)), 'a link keeps Remove');
});
test('app.json: a draft for iDrive 7, its settings are the pages\' defaults, no dashes', () => {
    assert.strictEqual(SPEC.id, 'p96_video');
    assert.strictEqual(SPEC.draft, true, 'stays a draft until the player is there and the owner says so');
    assert.deepStrictEqual(SPEC.mguHmi, ['ID7']);
    P.APP_ROWS.forEach((r) => assert.ok(SPEC.settings.some((s) => s.key === r.key && s.default === r.default), r.key));
    assert.ok(!/[\u2013\u2014]/.test(JSON.stringify(SPEC)));
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
(async () => {
    for (const t of asyncTests) {
        try { await t[1](); console.log('ok   ' + t[0]); }
        catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
