// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Video's YouTube part (apps/p96_video/youtube.js) against a stand-in for yt-dlp: which links go through it, its fixed
 * arguments (the address and the words always after --), the address and the videos read from its JSON, its errors in
 * words, the short memory and one question per address at a time, a program that does not start, that takes too long
 * or that says too much, the search typed on the screen, the results beside the links, and the YouTube page in every
 * state. Plain node, Node 8 compatible:
 *
 *   node tests/p96_video_youtube.test.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const YT = require(path.join(ROOT, 'apps', 'p96_video', 'youtube'));
const M = require(path.join(ROOT, 'apps', 'p96_video', 'model'));
const P = require(path.join(ROOT, 'apps', 'p96_video', 'pages'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));
require(path.join(ROOT, 'lib', 'cartime')).source('system');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const ONE = JSON.stringify({ id: 'abcdefghijk', title: 'A lap', duration: 552.4, url: 'https://rr1.example.googlevideo.com/videoplayback?x=1' });
const LIVE = JSON.stringify({ id: 'abcdefghijl', title: 'Live', is_live: true, duration: null, url: 'https://manifest.example.com/hls/index.m3u8' });
const SEARCH = JSON.stringify({ entries: [
    { id: 'aaaaaaaaaa1', title: 'G20 on track', channel: 'Channel A', duration: 552 },
    { id: 'aaaaaaaaaa1', title: 'the same one again', channel: 'Channel A', duration: 552 },
    { id: 'UCxxxxxxxxxxxxxxxxxxxxxx', title: 'a channel', ie_key: 'YoutubeTab' },
    { id: 'aaaaaaaaaa2', title: 'Live now', uploader: 'Channel B', live_status: 'is_live' },
    { id: 'bad id', title: 'junk' }, null, 5,
    { id: 'aaaaaaaaaa3', title: 'x\u0000y\nz', duration: 'long' },
] });

test('which links go through yt-dlp: YouTube, its playlists and channels, other sites; files, streams and lists do not', () => {
    ['youtube', 'ytlist', 'ytchannel', 'site'].forEach((k) => assert.ok(YT.needs(k), k));
    ['file', 'hls', 'list', 'protected', 'bad', undefined].forEach((k) => assert.ok(!YT.needs(k), String(k)));
    assert.ok(YT.needs(M.kindOf('youtu.be/abcdefghijk').kind));
    assert.ok(!YT.needs(M.kindOf('media.example.com/a.mp4').kind));
});
test('arguments: fixed, the address and the words always after --, one file not above 720', () => {
    const a = YT.resolveArgs('-o/etc/x');
    assert.strictEqual(a[a.length - 2], '--'); assert.strictEqual(a[a.length - 1], '-o/etc/x');
    assert.ok(a.indexOf('-j') >= 0 && a.indexOf('--no-playlist') >= 0 && a[a.indexOf('-f') + 1] === YT.FORMAT);
    assert.ok(/height<=720/.test(YT.FORMAT) && /av01/.test(YT.FORMAT));
    const s = YT.searchArgs('  --exec\nrm  -rf  ');
    assert.strictEqual(s[s.length - 2], '--');
    assert.strictEqual(s[s.length - 1], 'ytsearch' + YT.FOUND_MAX + ':--exec rm -rf', 'one line, single spaces, after --');
    assert.strictEqual(YT.cleanWords('x'.repeat(300)).length, YT.MAX_WORDS);
});
test('the address: the first video with an http address, live or with its length', () => {
    const r = YT.parseResolved(ONE);
    assert.deepStrictEqual(r, { ok: true, url: 'https://rr1.example.googlevideo.com/videoplayback?x=1', audio: null, ua: null, dur: 552.4, live: false, title: 'A lap' });
    const l = YT.parseResolved('not json\n' + LIVE + '\n' + ONE);
    assert.ok(l.ok && l.live && l.dur === 0 && /m3u8$/.test(l.url), 'a playlist: the first line that is a video');
    // YouTube's picture and sound come from two addresses, opened with the name yt-dlp asked with
    const two = { title: 'B', duration: 10, requested_formats: [{ url: 'https://a.example/v', http_headers: { 'User-Agent': 'Mozilla/5.0' } }, { url: 'https://a.example/s' }] };
    assert.deepStrictEqual(YT.parseResolved(JSON.stringify(two)), { ok: true, url: 'https://a.example/v', audio: 'https://a.example/s', ua: 'Mozilla/5.0', dur: 10, live: false, title: 'B' });
    two.requested_formats[1].url = 'file:///etc/passwd';
    assert.ok(!YT.parseResolved(JSON.stringify(two)).ok, 'both addresses are checked');
    assert.ok(!YT.parseResolved('').ok);
    assert.ok(!YT.parseResolved(JSON.stringify({ url: 'file:///etc/passwd' })).ok, 'only http and https');
    assert.ok(!YT.parseResolved(JSON.stringify({ url: 'https://x.example/a b' })).ok);
    assert.ok(!YT.parseResolved(JSON.stringify({ url: 'https://x.example/' + 'a'.repeat(20000) })).ok, 'not an endless address');
});
test('the search: YouTube videos only, each once, cleaned, live without a length', () => {
    const l = YT.parseSearch(SEARCH);
    assert.deepStrictEqual(l.map((x) => x.id), ['yt:aaaaaaaaaa1', 'yt:aaaaaaaaaa2', 'yt:aaaaaaaaaa3']);
    assert.strictEqual(l[0].url, 'https://www.youtube.com/watch?v=aaaaaaaaaa1');
    assert.strictEqual(l[0].label, 'Channel A'); assert.strictEqual(l[0].dur, 552); assert.ok(l[0].yt && l[0].kind === 'youtube');
    assert.ok(l[1].live && l[1].dur === 0 && l[1].label === 'Channel B');
    assert.strictEqual(l[2].name, 'x y z'); assert.strictEqual(l[2].dur, 0); assert.strictEqual(l[2].label, 'YouTube');
    assert.strictEqual(M.kindOf(l[0].url).kind, 'youtube', 'a video found is a YouTube link');
    assert.strictEqual(YT.parseSearch('nope'), null);
    assert.strictEqual(YT.parseSearch('{}'), null);
    const many = { entries: [] };
    for (let i = 0; i < 30; i++) many.entries.push({ id: 'bbbbbbbbb' + (i < 10 ? '0' : '') + i, title: 't' + i });
    assert.strictEqual(YT.parseSearch(JSON.stringify(many)).length, YT.FOUND_MAX);
});
test('errors in words: sign in, not there, no internet, a site yt-dlp does not know, anything else', () => {
    assert.ok(/never signs in/.test(YT.explain('ERROR: [youtube] x: Sign in to confirm your age').why));
    assert.ok(/not available/.test(YT.explain('ERROR: [youtube] x: Private video').why));
    const n = YT.explain('ERROR: Unable to download webpage: <urlopen error [Errno -3] Temporary failure in name resolution>');
    assert.ok(n.net && /No internet: YouTube/.test(n.why));
    assert.ok(/the site/.test(YT.explain('getaddrinfo failed', true).why));
    const u = YT.explain('ERROR: Unsupported URL: https://x.example/');
    assert.ok(u.unsupported);
    assert.ok(/updated/.test(YT.explain('ERROR: something new').why));
    assert.ok(/site did not/.test(YT.explain('', true).why));
    assert.strictEqual(YT.errLine('WARNING: a\nERROR: [youtube] abc: at https://www.youtube.com/watch?v=abc gone'), 'ERROR: [youtube] abc: at <address> gone');
});
test('typing the words: single spaces, none first, delete, clear, the length limit', () => {
    let s = '';
    [' ', 'g', '2', '0', ' ', ' ', 'space', 't', 'r', 'a', 'c', 'k'].forEach((k) => { s = YT.typeWords(s, k); });
    assert.strictEqual(s, 'g20 track');
    assert.strictEqual(YT.typeWords(s, 'del'), 'g20 trac');
    assert.strictEqual(YT.typeWords(s, 'clear'), '');
    assert.strictEqual(YT.typeWords(s, '\n'), s);
    assert.strictEqual(YT.typeWords('x'.repeat(100), 'y').length, YT.MAX_WORDS);
    assert.strictEqual(YT.typeWords('x'.repeat(100), ' ').length, YT.MAX_WORDS);
});

/* ---------- YouTube with a stand-in run ---------- */
function rig(answer) {
    const r = { t: 1000, calls: [], warn: [], info: [] };
    r.yt = new YT.YouTube({ now: () => r.t, log: { info: (s) => r.info.push(s), warn: (s) => r.warn.push(s) },
        run: (args, ms) => { r.calls.push({ args: args, ms: ms }); return answer(args, r); } });
    return r;
}
test('resolve: the address kept for a while, one question per address at a time, asked again later', () => {
    const r = rig(() => new Promise((res) => setTimeout(() => res({ code: 0, out: ONE, err: '' }), 10)));
    const a = r.yt.resolve('https://youtu.be/abcdefghijk'), b = r.yt.resolve('https://youtu.be/abcdefghijk');
    assert.strictEqual(a, b, 'the same question while it is asked');
    return a.then((x) => {
        assert.ok(x.ok && /googlevideo/.test(x.url));
        assert.strictEqual(r.calls.length, 1); assert.strictEqual(r.calls[0].ms, YT.RESOLVE_MS);
        return r.yt.resolve('https://youtu.be/abcdefghijk');
    }).then(() => {
        assert.strictEqual(r.calls.length, 1, 'kept');
        r.t += YT.RESOLVED_KEEP_MS + 1;
        return r.yt.resolve('https://youtu.be/abcdefghijk');
    }).then(() => {
        assert.strictEqual(r.calls.length, 2, 'asked again after a while');
        assert.ok(!r.info.concat(r.warn).some((s) => /abcdefghijk|youtu\.be/.test(s)), 'the log has no address');
    });
});
test('resolve: no program, too slow, an error, a failure is not kept', () => {
    const start = rig(() => ({ code: -1, out: '', err: 'ENOENT', why: 'start' }));
    const throws = rig(() => { throw new Error('no'); });
    const slow = rig(() => Promise.resolve({ code: -1, out: '', err: '', why: 'time' }));
    const priv = rig(() => Promise.resolve({ code: 1, out: '', err: 'ERROR: [youtube] abcdefghijk: Private video' }));
    const odd = rig(() => Promise.resolve({ code: 1, out: '', err: 'ERROR: Unsupported URL: https://x.example/page' }));
    return Promise.all([start.yt.resolve('u'), throws.yt.resolve('u'), slow.yt.resolve('u'), priv.yt.resolve('u'), odd.yt.resolve('u', true)]).then((x) => {
        assert.ok(!x[0].ok && /did not start/.test(x[0].why));
        assert.ok(!x[1].ok && /did not start/.test(x[1].why));
        assert.ok(!x[2].ok && x[2].net && /did not answer in 30 s/.test(x[2].why));
        assert.ok(!x[3].ok && /not available/.test(x[3].why) && !x[3].net);
        assert.ok(!x[4].ok && x[4].unsupported);
        assert.ok(priv.warn.some((s) => /Private video/.test(s)) && !priv.warn.some((s) => /abcdefghijk/.test(s) && /https?:/.test(s)));
        return priv.yt.resolve('u');
    }).then(() => assert.strictEqual(priv.calls.length, 2, 'a failure is asked again'));
});
test('search: the videos found, kept a while by their words, the words never in the log', () => {
    const r = rig(() => Promise.resolve({ code: 0, out: SEARCH, err: '' }));
    return r.yt.search('  Secret   words ').then((x) => {
        assert.ok(x.ok && x.list.length === 3);
        assert.strictEqual(r.calls[0].args[r.calls[0].args.length - 1], 'ytsearch8:Secret words');
        return r.yt.search('secret words');
    }).then((x) => {
        assert.ok(x.ok); assert.strictEqual(r.calls.length, 1, 'the same words again are kept');
        assert.ok(!r.info.concat(r.warn).some((s) => /secret/i.test(s)), 'no words in the log');
        assert.ok(r.info.some((s) => /3 found/.test(s)));
        return r.yt.search('   ');
    }).then((x) => {
        assert.ok(!x.ok && /Type what/.test(x.why)); assert.strictEqual(r.calls.length, 1);
        const bad = rig(() => Promise.resolve({ code: 1, out: '', err: 'ERROR: getaddrinfo failed' }));
        return bad.yt.search('x').then((y) => assert.ok(!y.ok && /No internet/.test(y.why)));
    });
});

/* ---------- the real program ---------- */
test('run: a real child process, its output and error text; too slow is stopped; a missing program says so', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96yt-'));
    const script = path.join(dir, 'standin.js');
    fs.writeFileSync(script, [
        "'use strict';",
        "const a = process.argv.slice(2);",
        "if (a.indexOf('sleep') >= 0) setTimeout(() => {}, 60000);",
        "else { process.stdout.write(JSON.stringify({ args: a, url: 'https://x.example/v' }) + '\\n'); process.stderr.write('WARNING: hi\\n'); process.exit(a.indexOf('fail') >= 0 ? 1 : 0); }",
    ].join('\n'));
    const t0 = Date.now();
    return YT.run([process.execPath, script], YT.resolveArgs('https://youtu.be/abcdefghijk'), 10000, cp.spawn).then((r) => {
        assert.strictEqual(r.code, 0); assert.strictEqual(r.why, null);
        const o = JSON.parse(r.out);
        assert.deepStrictEqual(o.args, YT.resolveArgs('https://youtu.be/abcdefghijk'), 'the arguments as given, no shell');
        assert.ok(/WARNING: hi/.test(r.err));
        assert.ok(YT.parseResolved(r.out).ok);
        return YT.run([process.execPath, script], ['fail'], 10000, cp.spawn);
    }).then((r) => {
        assert.strictEqual(r.code, 1);
        return YT.run([process.execPath, script], ['sleep'], 300, cp.spawn);
    }).then((r) => {
        assert.strictEqual(r.why, 'time'); assert.ok(Date.now() - t0 < 9000);
        return YT.run(path.join(dir, 'p96-ytdlp-missing'), [], 5000, cp.spawn);
    }).then((r) => {
        assert.strictEqual(r.why, 'start');
        return YT.run('x', [], 5000, () => { throw new Error('cannot'); });
    }).then((r) => {
        assert.strictEqual(r.why, 'start');
        fs.unlinkSync(script); fs.rmdirSync(dir);
    });
});

/* ---------- beside the links, and the pages ---------- */
test('shelf: a video found opens like a link, has no place kept, and is saved as a link', () => {
    const links = new M.Links(), found = new YT.Found(YT.parseSearch(SEARCH)), sh = new M.Shelf(links, null, found);
    const f = sh.get('yt:aaaaaaaaaa1');
    assert.ok(f && f.name === 'G20 on track');
    assert.strictEqual(sh.resumeAt(f.id), 0);
    assert.strictEqual(sh.position(f.id, 100, 552, 0), false, 'nothing kept for a video found');
    assert.ok(!sh.kept(f.url));
    const r = sh.add({ url: f.url, name: f.name }, 0);
    assert.ok(r.ok && r.link.kind === 'youtube' && sh.kept(f.url));
    assert.strictEqual(sh.shown('All').length, 1, 'My links shows the saved one, not the results');
    assert.strictEqual(new M.Shelf(links, null).get('yt:aaaaaaaaaa1'), null);
    assert.strictEqual(YT.Found.demo().list.length, 8);
});

const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, demoOff() {}, filter() {}, more() {}, open() {}, close() {}, fav() {}, remove() {}, play() {},
    skip() {}, step() {}, type() {}, typeKey() {}, typeCaps() {}, typeSym() {}, typeSave() {}, typeCancel() {}, search() {}, saveFound() {} };
function drawn(S, V) {
    const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
    rec.text = function (s) { out.push(String(s)); return text.apply(null, arguments); };
    // a button's label is drawn once into a layer kept between frames: its width is asked every frame
    const width = rec.textWidth.bind(rec), labels = [];
    rec.textWidth = function (s) { labels.push(String(s)); return width.apply(null, arguments); };
    const all = Object.assign({ links: new M.Shelf(new M.Links(), null, new YT.Found()), status: 'LIVE', statusColor: 'ok', demo: false, now: 0,
        settings: Object.assign({}, P.DEFAULTS), park: 'parked', phone: { address: null }, added: null, player: { ready: false, why: 'later' }, report: null,
        yt: { ready: false } }, S);
    P.draw(rec, all, Object.assign({ page: 'main', tab: 2, filter: 'All', more: 0, topic: 0 }, V), 1, ACT);
    const s = out.join(' | ');
    assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(s), s);
    rec.targets.forEach((q) => assert.ok(q.x >= -20 && q.y >= -20 && q.x + q.w <= 1620 && q.y + q.h <= 540, q.key + ' ' + JSON.stringify(q)));
    return { s: s, labels: labels.join(' | '), keys: rec.targets.map((q) => q.key) };
}
test('the YouTube page: not there yet, looking, an error, nothing found, the videos as tiles', () => {
    assert.strictEqual(P.TABS[2], 'YouTube');
    const off = drawn({}, {});
    assert.ok(/needs the Garage player/.test(off.s) && /without signing in/.test(off.s), off.s);
    // the field is never dead: without the YouTube part it opens the keyboard for a YouTube link
    assert.ok(/Type a YouTube link/.test(off.s) && !/Search YouTube/.test(off.s), off.s);
    assert.ok(off.keys.indexOf('vysfield') >= 0 && off.keys.indexOf('p96button|vysearch') >= 0, 'the field takes a press without the YouTube part');
    const first = drawn({ yt: { ready: true } }, {});
    assert.ok(/Tap Search/.test(first.s) && first.keys.indexOf('vysfield') >= 0 && first.keys.indexOf('p96button|vysearch') >= 0, first.s);
    assert.ok(/Looking on YouTube/.test(drawn({ yt: { ready: true, busy: true, query: 'a' } }, {}).s));
    assert.ok(/No internet/.test(drawn({ yt: { ready: true, why: 'No internet: YouTube could not be asked.', query: 'a' } }, {}).s));
    assert.ok(/Nothing found for "zzz"/.test(drawn({ yt: { ready: true, searched: true, query: 'zzz', list: [] } }, {}).s));
    const demo = YT.Found.demo();
    const full = drawn({ yt: { ready: true, searched: true, query: YT.DEMO_WORDS, list: demo.list } }, {});
    assert.ok(/g20 track day/.test(full.s) && /G20 on track, full lap/.test(full.s) && /Channel H/.test(full.s) && /9:12/.test(full.s), full.s);
    assert.strictEqual(full.keys.filter((k) => /^vlink\|yt:/.test(k)).length, 8);
});
test('a video found: Save to my links, then In my links; back goes to YouTube', () => {
    const links = new M.Links(), found = YT.Found.demo(), sh = new M.Shelf(links, null, found), f = found.list[0];
    const page = drawn({ links: sh, player: { ready: true } }, { page: 'video', sel: f.id });
    assert.ok(/G20 on track, full lap/.test(page.s) && /Save to my links/.test(page.labels) && /Back to YouTube/.test(page.labels), page.labels);
    assert.ok(page.keys.indexOf('p96button|vsave') >= 0 && !page.keys.some((k) => /vfav|vdel/.test(k)));
    sh.add({ url: f.url, name: f.name }, 0);
    const kept = drawn({ links: sh, player: { ready: true } }, { page: 'video', sel: f.id });
    assert.ok(/In my links/.test(kept.labels) && kept.keys.indexOf('p96button|vsave') < 0, 'saved once');
    const finding = drawn({ links: sh, player: { ready: true, id: f.id, active: true, state: 'finding', at: 0, dur: 0, live: false, says: 'Finding the video...' }, park: 'driving' },
        { page: 'video', sel: f.id });
    assert.ok(/Finding the video/.test(finding.s));
});
test('typing the words: Search in place of Save, a space key in place of the address pieces', () => {
    const t = drawn({}, { page: 'type', typed: { text: 'g20', mode: 'search' } });
    assert.ok(/Words to look for on YouTube/.test(t.s) && /Search/.test(t.labels), t.labels);
    assert.ok(t.keys.indexOf('vtp|space') >= 0 && t.keys.indexOf('vtp|https://') < 0 && t.keys.indexOf('p96button|vtsave') >= 0);
    const link = drawn({}, { page: 'type', typed: { text: 'a' } });
    assert.ok(link.keys.indexOf('vtp|space') < 0 && link.keys.indexOf('vtp|https://') >= 0, 'a link keeps its pieces');
    assert.ok(P.TOPICS.some((x) => x.title === 'YouTube' && /without signing in/.test(x.text)));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
    }
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
