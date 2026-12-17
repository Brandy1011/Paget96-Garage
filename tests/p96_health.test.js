// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's tests: the score, fault parsing, the fault history, the CBS mapping and reset gate, tyres, the QR text,
 * and that the diagnostic link lets nothing but its reads and two writes through. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health.test.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const APP = path.join(__dirname, '..', 'apps', 'p96_health');
const M = require(path.join(APP, 'model'));
const { check, HealthLink } = require(path.join(APP, 'diaglink'));
const DEMO = require(path.join(APP, 'demo'));
const QR = require(path.join(__dirname, '..', 'kit', 'runtime', 'qr'));

let n = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

/* ---------- misfire bands (I55) ---------- */
test('misfire band: a known engine gets its band, marked as an estimate', () => {
    const E = require(path.join(__dirname, '..', 'lib', 'engine'));
    const b58 = M.misfireNorm(E.demoCar('b58'));
    assert.deepStrictEqual(b58, { family: 'B58', min: 0, max: 2, estimate: true });
    assert.strictEqual(M.misfireNorm(E.demoCar('s63')).family, 'S63');
    assert.strictEqual(M.misfireNorm(E.demoCar('phev')).family, 'B48');
    assert.strictEqual(M.misfireNorm({ engineCode: 'n55' }).family, 'N55');
    assert.strictEqual(M.misfireNormWords(b58), 'usually 0 to 2 since cleared on a B58');
    assert.strictEqual(M.cylStatus('misfire', 2, {}, b58), 'ok');
    assert.strictEqual(M.cylStatus('misfire', 3, {}, b58), 'warm');
    Object.keys(M.MISFIRE_NORMS).forEach((k) => assert.ok(M.MISFIRE_NORMS[k].estimate, k + ' is an estimate'));
});
test('misfire band: an unknown engine gets none and says so', () => {
    const E = require(path.join(__dirname, '..', 'lib', 'engine'));
    assert.strictEqual(M.misfireNorm(E.profile({ fuel: 'petrol', cylinders: 4 })), null);
    assert.strictEqual(M.misfireNorm(E.demoCar('ev')), null);
    assert.strictEqual(M.misfireNorm({ id: 'm50' }), null);
    assert.strictEqual(M.misfireNormWords(null), 'normal band not known for this engine');
    assert.strictEqual(M.cylStatus('misfire', 1, {}, null), 'warm');
    assert.strictEqual(M.cylStatus('misfire', 0, {}, null), 'ok');
});

/* ---------- faults ---------- */
test('19 02 reply: records after the echo and the availability mask', () => {
    const r = M.parseDtcReply([0x59, 0x02, 0xFF, 0x12, 0x04, 0x08, 0x08, 0x80, 0x1C, 0x20, 0x09], [0x02, 0x0D], 'fault');
    assert.ok(r.ok);
    assert.deepStrictEqual(r.dtcs, [{ code: '120408', status: 0x08, mem: 'fault' }, { code: '801C20', status: 0x09, mem: 'fault' }]);
});
test('19 17 reply: info memory, three request bytes', () => {
    const r = M.parseDtcReply([0x59, 0x17, 0x01, 0xFF, 0xCD, 0x8E, 0x40, 0x08], [0x17, 0x0C, 0x01], 'info');
    assert.strictEqual(r.dtcs.length, 1);
    assert.strictEqual(r.dtcs[0].code, 'CD8E40');
    assert.strictEqual(r.dtcs[0].mem, 'info');
});
test('19 reply: a refusal, the wrong sub-function, nothing', () => {
    assert.strictEqual(M.parseDtcReply([0x7F, 0x19, 0x31], [0x02, 0x0D]).nrc, 0x31);
    assert.ok(!M.parseDtcReply([0x59, 0x17, 0xFF], [0x02, 0x0D]).ok);
    assert.ok(!M.parseDtcReply(null, [0x02, 0x0D]).ok);
});
test('fault replies: a unit that ignores the mask lists every code it knows; only the asked ones count', () => {
    const r = M.parseDtcReply([0x59, 0x02, 0xFF, 1, 2, 3, 0x50, 1, 2, 4, 0x40, 1, 2, 5, 0x2F, 1, 2, 6, 0x08], [0x02, 0x0D], 'fault');
    assert.deepStrictEqual(r.dtcs.map((d) => d.code), ['010205', '010206']);
});
test('km: the speed is re-read every second, the car sends it only when it changes (F315)', () => {
    // main.js needs the head unit to start, so its watch options are read from the source
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const m = /POLL\[VEH\] = (\d+)/.exec(src);
    assert.ok(m && +m[1] <= 1000, 'Vehicle2 not re-read every second');
    assert.ok(/watch\(b\[0\], '1', b\[1\], log, POLL\[b\[0\]\] \? \{ pollMs: POLL\[b\[0\]\] \}/.test(src), 'the POLL table is not passed to the watch');
});
test('T614: a manual G8x gear from the cluster display data, used only when the gearbox and Powertrain show none', () => {
    // main.js needs the head unit to start, so the three gear handlers are taken from the source and run on a stub
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const pick = (re) => { const m = re.exec(src); assert.ok(m, 'handler not found: ' + re); return m[1]; };
    const vi = pick(/\[VI, \{ statusGearboxDrive: (\(x\) => \{.*\}) \}\],\r?\n/);
    const pt = pick(/\[PT, \{ dataDisplayGearboxSecure: (\(x\) => \{.*\}) \}\],\r?\n/);
    const dd = pick(/\[DDS, \{ functionalLibraryData: (\(x\) => \{.*\}) \}\],\r?\n/);
    const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const ifaces = JSON.stringify(app);
    assert.ok(/"de\.bmw\.infotainment\.displaydataserver\.DisplayDataServer":\{"_optional":"[^"]+","functionalLibraryData":"rs"\}/.test(ifaces), 'the cluster display data is not declared');
    const ClusterGear = require('../kit/runtime/cluster-gear');
    const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
    const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
    const make = () => {
        const live = {}, fed = [], busc = { feed: (k, v) => fed.push(v) };
        const h = new Function('live', 'busc', 'ClusterGear', 'gearOf', 'return [' + [vi, pt, dd].join(',') + '];')(live, busc, ClusterGear, gearOf);
        return { live, fed, vi: h[0], pt: h[1], dd: h[2] };
    };
    // a manual G8x: Powertrain shows nothing, the display data has the gear
    let c = make();
    c.pt({ dummy1: 0, dummy4: 0 });
    c.dd({ currentGear: 104 });
    const want = ClusterGear.readDisplay({ currentGear: 104 });
    assert.ok(want, 'readDisplay knows no gear for this value');
    assert.strictEqual(c.live.gear, want.gear);
    c.pt({ dummy1: 0, dummy4: 0 });   // an empty Powertrain value does not wipe the display data's gear
    assert.strictEqual(c.live.gear, want.gear);
    ['x', null, {}].forEach((x) => c.dd(x));
    assert.strictEqual(c.live.gear, null, 'a display value with no gear leaves a gear behind');
    // Powertrain's gear wins over the display data
    c = make();
    c.pt({ dummy1: 5, dummy4: 4 });
    const ptGear = c.live.gear;
    c.dd({ currentGear: 102 });
    assert.strictEqual(c.live.gear, ptGear, 'the display data overrode the cluster value');
    // the gearbox's own gear wins over both
    c = make();
    c.vi({ statusActualGearDrive: 'G6' });
    c.dd({ currentGear: 102 });
    c.pt({ dummy1: 5, dummy4: 4 });
    assert.strictEqual(c.live.gear, 6);
});
test('F229: every timer body is wrapped, so a throw or a rejected read is logged and the app keeps running', () => {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const all = src.match(/setInterval\(/g) || [], wrapped = src.match(/setInterval\(safe\('/g) || [];
    assert.ok(all.length >= 9, 'timers not found');
    assert.strictEqual(wrapped.length, all.length, 'a setInterval body is not wrapped in safe()');
});

test('fault replies: a status bit outside the availability mask means nothing (F346)', () => {
    // the unit supports only bits 2 and 3 (0x0C): bit 0 set on a stored fault is not "failing now"
    const r = M.parseDtcReply([0x59, 0x02, 0x0C, 1, 2, 3, 0x09, 1, 2, 4, 0x01], [0x02, 0x0D], 'fault');
    assert.deepStrictEqual(r.dtcs, [{ code: '010203', status: 0x08, mem: 'fault' }]);
    assert.strictEqual(M.faultState(r.dtcs[0].status), 'stored');
    // info memory: the mask sits after the memory selection byte
    const i = M.parseDtcReply([0x59, 0x17, 0x01, 0x08, 0xCD, 0x8E, 0x40, 0x09], [0x17, 0x0C, 0x01], 'info');
    assert.strictEqual(i.dtcs[0].status, 0x08);
    // a mask of 0 is no mask: the status stays as sent
    const z = M.parseDtcReply([0x59, 0x02, 0x00, 1, 2, 3, 0x09], [0x02, 0x0D], 'fault');
    assert.strictEqual(z.dtcs[0].status, 0x09);
});

test('Pressure, Torque and Mixture are Settings rows; torque and mixture only where the car has them (T719)', () => {
    const U = require(path.join(__dirname, '..', 'lib', 'units'));
    const VIEW = require(path.join(APP, 'view'));
    [U.PRESS_KEY, U.TORQUE_KEY, U.MIX_KEY].forEach((k) => assert.ok(VIEW.APP_ROWS.some((r) => r.key === k), k + ' listed'));
    const json = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).settings;
    [U.PRESS_ROW, U.TORQUE_ROW, U.MIX_ROW].forEach((r) => {
        const j = json.find((x) => x.key === r.key);
        assert.ok(j, r.key + ' in app.json');
        assert.strictEqual(j.default, r.default);
        assert.deepStrictEqual(j.options, r.options);
    });
    const keys = (caps) => VIEW.appRowsFor({ caps: caps }).map((r) => r.key);
    assert.ok(keys({}).indexOf(U.PRESS_KEY) >= 0);
    assert.ok(keys({}).indexOf(U.TORQUE_KEY) < 0 && keys({}).indexOf(U.MIX_KEY) < 0, 'no differential, no lambda: no rows for them');
    assert.ok(keys({ mdiff: true, lambda: true }).indexOf(U.TORQUE_KEY) >= 0 && keys({ mdiff: true, lambda: true }).indexOf(U.MIX_KEY) >= 0);
    // the page converts with every choice: kPa and AFR, the values kept in bar and lambda
    const u = U.fromSettings({ get: (k) => ({ units: 'metric', pressUnit: 'kpa', mixUnit: 'afr' })[k] });
    assert.strictEqual(Math.round(u.press(2.3)), 230);
    assert.ok(Math.abs(u.mix(1) - 14.7) < 1e-9);
    const view = fs.readFileSync(path.join(APP, 'view.js'), 'utf8');
    assert.ok(!/UNITS\.of\(\(S\.values/.test(view), 'every page takes the whole set, not the Units value alone');
});
test('Tyre warning at: shown in psi when the Units say psi, still stored in bar (T524)', () => {
    const U = require(path.join(__dirname, '..', 'lib', 'units'));
    const row = require(path.join(APP, 'view')).APP_ROWS.find((r) => r.key === 'tyreWarn');
    assert.strictEqual(row.measure, 'press');
    assert.strictEqual(U.rowIn(row, 'metric'), null, 'Metric: bar as before');
    const p = U.rowIn(row, 'metric_psi');
    assert.strictEqual(p.row.unit, 'psi');
    assert.strictEqual(p.row.decimals, 1);
    assert.ok(Math.abs(p.show(0.1) - 1.45) < 0.01, '0.1 bar shows as 1.5 psi');
    row.steps.forEach((s, i) => assert.ok(Math.abs(p.store(p.row.steps[i]) - s) < 1e-6, 'each stop comes back to its bar value'));
    // the tyre texts follow the same Units; the numbers stay in bar
    const now = { FL: 2.0, FR: 2.3, RL: 2.3, RR: 2.3 };
    const bar = M.tyreCheck(now, {}, 0.1), psi = M.tyreCheck(now, {}, 0.1, 'metric_psi');
    assert.strictEqual(bar.text, 'Front left is 0.30 bar lower than the others.');
    assert.strictEqual(psi.text, 'Front left is 4.4 psi lower than the others.');
    assert.strictEqual(psi.lowBy, 0.3);
    assert.strictEqual(psi.lowByText, '4.4 psi');
});

test('VIN from the engine and the body unit: only a clean 17 character VIN, a mismatch takes neither (I271)', () => {
    const reply = (s) => [0x62, 0xF1, 0x90].concat(Array.from(s).map((c) => c.charCodeAt(0)));
    const A = 'WBATEST0000000001', B = 'WBATEST0000000002';
    assert.strictEqual(M.vinOf(reply(A)), A);
    assert.strictEqual(M.vinOf(Buffer.from(reply(A))), A, 'a Buffer reply too');
    assert.strictEqual(M.vinOf(reply(A + '\0\0')), A, 'padding after the 17 is not read');
    assert.strictEqual(M.vinOf(reply('WBATEST000000000')), null, 'cut short');
    assert.strictEqual(M.vinOf(reply('WBATEST000000000O')), null, 'O is never in a VIN');
    assert.strictEqual(M.vinOf(reply('WBATEST' + '\0' + '000000001')), null, 'an odd byte is not left out');
    assert.strictEqual(M.vinOf([0x7F, 0x22, 0x31]), null);
    assert.strictEqual(M.vinOf([0x62, 0xF1, 0x50].concat(reply(A).slice(3))), null, 'another identifier');
    assert.strictEqual(M.vinOf(null), null);
    assert.deepStrictEqual(M.vinPick(A, A), { vin: A, mismatch: null });
    assert.deepStrictEqual(M.vinPick(A, null), { vin: A, mismatch: null });
    assert.deepStrictEqual(M.vinPick(null, B), { vin: B, mismatch: null });
    assert.deepStrictEqual(M.vinPick(null, null), { vin: null, mismatch: null });
    assert.deepStrictEqual(M.vinPick(A, B), { vin: null, mismatch: [A, B] });
    // main.js reads both units, once per start, and no longer once ever
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert.ok(/M\.vinPick\(await read\(ENGINE\), await read\(BODY\)\)/.test(main));
    assert.ok(!/P\.vinRead\s*=\s*true/.test(main));
});

test('Check Control from the cluster\' own list: empty places, hints and unnamed messages', () => {
    const msg = (a, b, c) => ({ numberCheckControlMessage1: a, numberCheckControlMessage2: b, numberCheckControlMessage3: c });
    assert.deepStrictEqual(M.ccListed(msg(0, 65534, 65534)), []);
    assert.deepStrictEqual(M.ccListed(msg(275, 40, 65534)), [275, 40]);
    assert.strictEqual(M.ccListed(msg(65535, 65535, 65535)), null, 'no value is not an empty list');
    assert.strictEqual(M.ccListed(null), null);
    const since = new Map();
    assert.deepStrictEqual(M.ccStayed([275, 40], since, 1000), []);
    assert.deepStrictEqual(M.ccStayed([275], since, 11000), [], 'the hint left');
    assert.deepStrictEqual(M.ccStayed([275], since, 1000 + M.CC_STAYS_MS), [275]);
    assert.deepStrictEqual(M.ccStayed([275, 40], since, 60000), [275], 'one that comes back starts again');
    const names = new Map([[275, 'Washer fluid low']]);
    assert.strictEqual(M.ccSays([275], names, /washer/i), true);
    assert.strictEqual(M.ccSays([275], names, /coolant/i), false);
    assert.strictEqual(M.ccSays([275, 9], names, /coolant/i), null, 'one without a name: no word');
    assert.strictEqual(M.ccSays([], names, /coolant/i), false);
});

test('0A: permanent emission faults as P codes, with and without the count byte', () => {
    assert.deepStrictEqual(M.parsePermanent([0x4A, 0x02, 0x04, 0x20, 0x01, 0x71]).dtcs.map((d) => d.code), ['P0420', 'P0171']);
    assert.deepStrictEqual(M.parsePermanent([0x4A, 0x00]).dtcs, []);
    assert.deepStrictEqual(M.parsePermanent([0x4A, 0x43, 0x00]).dtcs.map((d) => d.code), ['C0300']);
    assert.ok(!M.parsePermanent([0x7F, 0x0A, 0x11]).ok);
});
test('status byte in a word, and its bits in words', () => {
    assert.strictEqual(M.faultState(0x09), 'active');
    assert.strictEqual(M.faultState(0x08), 'stored');
    assert.strictEqual(M.faultState(0x04), 'pending');
    assert.strictEqual(M.faultState(0x00), 'history');
    assert.deepStrictEqual(M.statusWords(0x09), ['Failing at this moment', 'Confirmed and stored']);
});
test('by unit: units with faults first, the right words and colours', () => {
    const rows = M.byUnit(DEMO.units());
    assert.strictEqual(rows[0].name, 'Engine (DME)');
    assert.strictEqual(rows[0].text, '1 fault, 3 info');
    assert.strictEqual(rows[1].text, '1 fault');
    assert.strictEqual(rows[2].text, '2 info');
    assert.strictEqual(rows[2].color, 'info');
    assert.strictEqual(rows[rows.length - 1].text, 'clear');
    assert.strictEqual(M.unitName(0x5A), 'Unit 0x5A');
});

/* ---------- history ---------- */
test('history: first, gone, again, cleared; a silent unit makes nothing look gone', () => {
    const log = {};
    const sc = (at, units) => M.addScan(log, { at: at, km: null, units: units });
    const u = (addr, codes) => ({ addr: addr, dtcs: codes.map((c) => ({ code: c, status: 0x08, mem: 'fault' })) });
    let e = sc(1, [u(0x12, ['120408']), u(0x40, [])]);
    assert.deepStrictEqual(e.map((x) => x.kind), ['first']);
    e = sc(2, [u(0x12, []), u(0x40, [])]);
    assert.deepStrictEqual(e.map((x) => x.kind), ['gone']);
    e = sc(3, [u(0x40, [])]);                                  // the engine did not answer
    assert.deepStrictEqual(e, []);
    e = sc(4, [u(0x12, ['120408']), u(0x40, [])]);           // back after it had gone (its unit silent in between)
    assert.deepStrictEqual(e.map((x) => x.kind), ['again']);
    M.markCleared(log, 5);
    e = sc(6, [u(0x12, []), u(0x40, [])]);
    assert.deepStrictEqual(e.map((x) => x.kind), ['cleared']);
    const f = log.faults['18:120408:fault'];
    assert.deepStrictEqual(f.events.map((x) => x.kind), ['first', 'gone', 'again', 'cleared']);
});
test('history: still stored and failing again this drive is "again"; info memory keeps no history', () => {
    const log = {};
    M.addScan(log, { at: 1, units: [{ addr: 0x12, dtcs: [{ code: 'AA0001', status: 0x08, mem: 'fault' }, { code: 'BB', status: 8, mem: 'info' }] }] });
    const e = M.addScan(log, { at: 2, units: [{ addr: 0x12, dtcs: [{ code: 'AA0001', status: 0x0A, mem: 'fault' }] }] });
    assert.deepStrictEqual(e.map((x) => x.kind), ['again']);
    assert.strictEqual(Object.keys(log.faults).length, 1);
    assert.strictEqual(M.scanSummary(e, true), 'Since the last scan: 1 failed again. History shows each one.');
});
test('since the last scan: new, back, gone; nothing on the first scan or when nothing changed', () => {
    const log = {};
    const sc = (at, units) => M.addScan(log, { at: at, km: null, units: units });
    const u = (addr, codes) => ({ addr: addr, dtcs: codes.map((c) => ({ code: c, status: 0x08, mem: 'fault' })) });
    let e = sc(1, [u(0x12, ['120408', '120409']), u(0x40, ['801C20'])]);
    assert.strictEqual(M.scanSummary(e, false), '');           // the first scan: no previous one to compare with
    e = sc(2, [u(0x12, ['120408', '120409']), u(0x40, ['801C20'])]);
    assert.strictEqual(M.scanSummary(e, true), '');
    e = sc(3, [u(0x12, ['120408', 'AB0001']), u(0x40, [])]);
    assert.strictEqual(M.scanSummary(e, true), 'Since the last scan: 1 new, 2 gone by itself. History shows each one.');
    e = sc(4, [u(0x12, ['120408', 'AB0001', '120409'])]);  // the body unit silent: its fault not counted either way
    assert.strictEqual(M.scanSummary(e, true), 'Since the last scan: 1 back. History shows each one.');
    // the body unit answers again, with a fault never seen: it did not answer the last scan, so not "new" since it
    e = sc(5, [u(0x12, ['120408', 'AB0001', '120409']), u(0x40, ['801C21'])]);
    assert.deepStrictEqual(e.map((x) => x.kind), ['first'], 'still kept in the history');
    assert.strictEqual(M.scanSummary(e, true), '');
    e = sc(6, [u(0x12, ['120408', 'AB0001', '120409']), u(0x40, ['801C21', '801C22'])]);
    assert.strictEqual(M.scanSummary(e, true), 'Since the last scan: 1 new. History shows each one.');
});
test('history rows: newest first, present flag', () => {
    const rows = M.historyRows(DEMO.faultLog(Date.now()), 4);
    assert.strictEqual(rows[0].code, '120408');
    assert.ok(rows[0].present);
    assert.ok(!rows.filter((r) => r.code === '2A8200')[0].present);
});

/* ---------- service ---------- */
test('CBS: distance and date parsing', () => {
    assert.strictEqual(M.parseWay('4 200 km'), 4200);
    assert.strictEqual(M.parseWay('-1 500 km'), -1500);
    assert.strictEqual(M.parseWay('1000 mi'), 1609);
    assert.strictEqual(M.parseWay(''), null);
    const now = new Date(2026, 10, 26).getTime();
    assert.strictEqual(M.parseDue('09/2027', now), 10);
    assert.strictEqual(M.parseDue('15.09.2027', now), 10);
    assert.strictEqual(M.parseDue('2026-10', now), -1);
    assert.strictEqual(M.parseDue('soon', now), null);
    assert.strictEqual(M.parseDue('2027년 9월', now), 10);        // a Korean iDrive: year, month
    assert.strictEqual(M.parseDue('2027年9月', now), 10);
    assert.strictEqual(M.parseDue('9 2027', now), 10);
    assert.strictEqual(M.parseDue('2027 13', now), null);
});
test('CBS: exhaust emissions test by name, a name the font cannot draw becomes ours', () => {
    const now = new Date(2026, 10, 26).getTime();
    const it = M.cbsItems([
        { id: 0x21, name: '배기가스 검사', way: '', date: '2027년 9월', colour: 3 },
        { id: 0x30, name: '점검', way: '', date: '', colour: 3 }, { id: 0x31, name: 'Microfilter', way: '', date: '', colour: 3 },
    ], now);
    assert.deepStrictEqual(it.map((x) => x.name), ['Exhaust emissions test', 'Service item 48', 'Microfilter']);
    assert.strictEqual(it[0].left, '10 months left');
});
test('CBS: items in order, left text, colours, which are resettable', () => {
    const now = new Date(2026, 10, 26).getTime();
    const it = M.cbsItems([
        { id: 0x03, way: '', date: '07/2027', colour: 3 }, { id: 0x01, way: '4 200 km', date: '09/2027', colour: 'GREEN' },
        { id: 0x02, way: '800 km', date: '', colour: 3 }, { id: 0x20, way: '', date: '10/2026', colour: 1 },
    ], now);
    assert.deepStrictEqual(it.map((x) => x.name), ['Engine oil', 'Front brakes', 'Brake fluid', 'Inspection']);
    assert.strictEqual(it[0].left, '4 200 km left, due 09/2027', 'the nearer first, the other beside it (I416)');
    assert.strictEqual(it[0].color, 'ok');
    // the date nearer than the distance: months first, the distance after it
    const near = M.cbsItems([{ id: 0x01, way: '28 000 km', date: '02/2027', colour: 3 }], now);
    assert.strictEqual(near[0].left, '3 months left, or 28 000 km left');
    assert.deepStrictEqual(M.dueMonth('2027년 9월'), { y: 2027, mo: 9 });
    assert.strictEqual(it[1].color, 'warm');                  // under 1000 km
    assert.strictEqual(it[2].left, '8 months left');
    assert.strictEqual(it[3].color, 'bad');
    assert.ok(it[0].resettable && it[2].resettable && !it[3].resettable);
});
test('CBS reset: the cluster decides, only our five ids, the exact bytes', () => {
    assert.deepStrictEqual(M.resettableNow([0x62, 0x10, 0x02, 0x03, 0x00, 0x00, 0x64, 0x01, 0x00, 0x20, 0x00, 0x00, 0x01, 0x00, 0xFF]), [0x03, 0x01]);
    assert.strictEqual(M.resettableNow([0x7F, 0x22, 0x31]), null);
    assert.deepStrictEqual(M.resetRequest(0x03), [0x10, 0x01, 0x01, 0x03, 0x64, 0x1F, 0x80, 0x00, 0x0F, 0xFF, 0x0F, 0x3F, 0xFF, 0x00]);
    assert.throws(() => M.resetRequest(0x20));
});
test('our intervals: left, colours, a setting overrides the default', () => {
    const o = M.ourItems({ ivOil: 8000 }, { oil: 7200, plugs: 30500, air: null, gearbox: 33000, coolant: 2 });
    assert.strictEqual(o[0].leftText, '800 km');
    assert.strictEqual(o[0].color, 'warm');
    assert.strictEqual(o[2].leftText, '--');
    assert.strictEqual(o[4].leftText, '2 years');
});

test('air filter on engine km: a plug-in hybrid\'s electric km do not count; an old mark counts all km (T203)', () => {
    const now = 1e9;
    assert.strictEqual(M.engineKnownOff(0, now - 2000, now), true);
    assert.strictEqual(M.engineKnownOff(0, now - 60000, now), false);   // an old 0: not known, counted
    assert.strictEqual(M.engineKnownOff(null, null, now), false);       // no engine speed at all: counted
    assert.strictEqual(M.engineKnownOff(1500, now, now), false);
    assert.strictEqual(M.engineKmSince({ km: 1000, engKm: 400, t: 1 }, 6000, 2400), 2000);
    assert.strictEqual(M.engineKmSince({ km: 1000, t: 1 }, 6000, 2400), 5000);
    assert.strictEqual(M.engineKmSince(undefined, 6000, 2400), null);
    assert.strictEqual(M.engineKmSince({ t: 1 }, 6000, 2400), null);
    assert.strictEqual(M.engineKmSince({ km: 1000, engKm: 400 }, 6000, 300), 0);
});
test('oil intervals in Settings: 1000 km steps, short lists for the car menu; a value set in between is kept (F352)', () => {
    const rows = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).settings;
    ['ivOil', 'fvOil'].forEach((k) => {
        const r = rows.filter((x) => x.key === k)[0];
        assert.ok(r.steps.length <= 30, k + ' has ' + r.steps.length + ' values');
        assert.ok(r.steps.every((v) => v % 1000 === 0), k + ' in steps of 1000 km');
        assert.ok(r.steps.indexOf(r.default) >= 0, k + ' default is a step');
    });
    const o = M.ourItems({ ivOil: 7500 }, { oil: 7200 });
    assert.strictEqual(o[0].leftText, '300 km', 'a 500 km value from the service dialog stays as it was');
});
test('distances follow the shared Units setting; km stay inside (T52)', () => {
    assert.strictEqual(M.distText(4200), '4 200 km');
    assert.strictEqual(M.distText(4200, 'metric_psi'), '4 200 km');
    assert.strictEqual(M.distText(4200, 'imperial'), '2 610 mi');
    const now = new Date(2026, 10, 26).getTime();
    const it = M.cbsItems([{ id: 0x01, way: '4 200 km', date: '', colour: 3 }, { id: 0x02, way: '-1 609 km', date: '', colour: 1 }], now, 'imperial');
    assert.strictEqual(it[0].kmLeft, 4200);
    assert.strictEqual(it[0].left, '2 610 mi left');
    assert.strictEqual(it[1].left, '1 000 mi over');
    const o = M.ourItems({ ivOil: 8000, units: 'imperial' }, { oil: 7200 });
    assert.strictEqual(o[0].left, 800);
    assert.strictEqual(o[0].leftText, '497 mi');
    assert.ok(/yours 4 971 mi, factory 9 321 mi/.test(o[0].everyText), o[0].everyText);
    const s = DEMO.state(Date.now());
    const txt = M.report({ at: s.at, km: s.km, units: 'imperial', score: { value: 86, word: 'GOOD' }, tyres: M.tyreCheck(s.pressures, s.cold), pressures: s.pressures });
    assert.ok(/Checked .*29 919 mi\./.test(txt), txt);
    assert.ok(txt.indexOf('rear left 30.5 psi, slowly losing air') >= 0, txt);
});

/* ---------- battery, tyres ---------- */
test('battery verdicts', () => {
    assert.strictEqual(M.batteryVerdict(12.62).word, 'Healthy');
    assert.strictEqual(M.batteryVerdict(12.3).word, 'Charge it');
    assert.strictEqual(M.batteryVerdict(11.9).word, 'Weak');
    assert.strictEqual(M.batteryVerdict(12.3, 12.2).word, 'Healthy');
    assert.strictEqual(M.batteryVerdict(null).color, 'dim');
    assert.strictEqual(M.restCharge(12.7), 100);
    assert.strictEqual(M.restCharge(12.0), 0);
});
test('tyres: a slow leak in one while the others hold, and a low one', () => {
    const s = DEMO.state(Date.now());
    const ty = M.tyreCheck(s.pressures, s.cold, 0.1);
    assert.strictEqual(ty.leak, 'RL');
    assert.ok(ty.perWeek >= 0.02 && ty.perWeek <= 0.04, 'per week ' + ty.perWeek);
    assert.strictEqual(ty.low, 'RL');
    const even = M.tyreCheck({ FL: 2.2, FR: 2.2, RL: 2.2, RR: 2.21 }, {}, 0.1);
    assert.strictEqual(even.color, 'ok');
    assert.strictEqual(M.tyreCheck({}, {}).color, 'dim');
    // I206: the car's own target first; under it by the warning step matters, over it (a warm tyre) does not
    const tg = { FL: 2.5, FR: 2.5, RL: 2.8, RR: 2.8 };
    const under = M.tyreCheck({ FL: 2.5, FR: 2.52, RL: 2.6, RR: 2.75 }, {}, 0.1, 'metric', tg);
    assert.strictEqual(under.under, 'RL');
    assert.strictEqual(under.dev.RL, -0.2);
    assert.ok(under.color === 'warm' && /Rear left is 0.20 bar under the car's target/.test(under.text), under.text);
    const warmTyres = M.tyreCheck({ FL: 2.8, FR: 2.8, RL: 3.1, RR: 3.1 }, {}, 0.1, 'metric', tg);
    assert.ok(warmTyres.under === null && warmTyres.color === 'ok' && /at the car's target/.test(warmTyres.text), warmTyres.text);
    // no target or a no-value target (0): as before, the four against each other
    assert.strictEqual(M.tyreCheck({ FL: 2.2, FR: 2.2, RL: 2.2, RR: 2.21 }, {}, 0.1, 'metric', { FL: 0, FR: null }).text, 'All four hold their pressure.');
});
test('F329: a slow leak is still found when the weather cools all four tyres', () => {
    const DAYMS = 86400000, t0 = Date.UTC(2026, 9, 1);
    // 28 daily readings; the cold lowers every tyre 0.025 bar a week, the rear left loses 0.03 a week more
    const series = (perWeek) => { const a = []; for (let d = 0; d < 28; d++) a.push([t0 + d * DAYMS, 2.4 + perWeek * d / 7 + (d % 3 ? 0.002 : -0.002)]); return a; };
    const cold = { FL: series(-0.025), FR: series(-0.025), RL: series(-0.055), RR: series(-0.025) };
    const now = { FL: 2.3, FR: 2.3, RL: 2.18, RR: 2.3 };
    const ty = M.tyreCheck(now, cold, 0.2);
    assert.strictEqual(ty.leak, 'RL', 'the leak is not hidden by the cold');
    assert.ok(ty.perWeek >= 0.025 && ty.perWeek <= 0.035, 'judged against the others: ' + ty.perWeek);
    assert.ok(/more than the others/.test(ty.text), ty.text);
    // the cold alone: all four drop alike, no leak
    const allCold = M.tyreCheck(now, { FL: series(-0.03), FR: series(-0.03), RL: series(-0.03), RR: series(-0.03) }, 0.2);
    assert.strictEqual(allCold.leak, null);
    // the others do not move together (two wheels falling): no single wheel is named
    const two = M.tyreCheck(now, { FL: series(0), FR: series(-0.03), RL: series(-0.05), RR: series(0) }, 0.2);
    assert.strictEqual(two.leak, null);
});

/* ---------- score ---------- */
test('score: the demo car is 89, good', () => {
    const s = DEMO.state(Date.now());
    const fl = M.listOf(s.units, 'fault').concat(M.listOf(s.units, 'perm'));
    const sc = M.score({ faults: fl, battery: s.battery.rest, oil: 'ok', service: M.cbsItems(s.cbs, s.at), tyres: M.tyreCheck(s.pressures, s.cold), cc: 0 });
    assert.strictEqual(sc.value, 89);
    assert.strictEqual(sc.word, 'GOOD');
});
test('score: active faults cost much, capped; unknown checks cost nothing; floors at 0', () => {
    const act = (k) => { const a = []; for (let i = 0; i < k; i++) a.push({ addr: 0x12, status: 0x09, mem: 'fault' }); return a; };
    assert.strictEqual(M.score({ faults: act(1) }).value, 85);
    assert.strictEqual(M.score({ faults: act(5) }).value, 60);
    assert.strictEqual(M.score({}).value, null);
    assert.strictEqual(M.score({}).word, 'NOT CHECKED');
    const worst = M.score({ faults: act(9).concat([{ addr: 0x12, status: 8, mem: 'perm' }, { addr: 0x12, status: 8, mem: 'perm' }, { addr: 0x12, status: 8, mem: 'fault' }, { addr: 0x12, status: 8, mem: 'fault' }, { addr: 0x12, status: 8, mem: 'fault' }, { addr: 0x12, status: 8, mem: 'fault' }]),
        battery: 11.5, oil: 'low', service: [{ color: 'bad' }, { color: 'bad' }], tyres: { color: 'warm', low: 'RL', leak: 'RL' }, cc: 5 });
    assert.strictEqual(worst.value, 0);
    assert.strictEqual(worst.color, 'bad');
});

test('score: a fault costs by its unit; cluster, head unit and coding faults cost nothing', () => {
    const f = (addr, code, status) => ({ addr: addr, code: code || '120408', status: status == null ? 0x09 : status, mem: 'fault' });
    assert.strictEqual(M.faultCost(f(0x12)).cost, 15);
    assert.strictEqual(M.faultCost(f(0x60)).cost, 0);
    assert.strictEqual(M.faultCost(f(0x63)).cost, 0);
    assert.strictEqual(M.faultCost(f(0x40)).cost, 3.75);
    assert.strictEqual(M.faultCost(f(0x12, 'CD0487')).cost, 3.75);
    assert.strictEqual(M.faultCost({ addr: 0x12, mem: 'info', status: 9 }).cost, 0);
    // the owner's car: three active cluster faults and stored ones in the head unit no longer take 56 off
    const mine = [f(0x60), f(0x60), f(0x60), f(0x63, '1', 8), f(0x63, '2', 8), f(0x60, '3', 8), f(0x60, '4', 8)];
    assert.strictEqual(M.score({ faults: mine }).value, 100);
});

/* ---------- report and QR ---------- */
test('report: plain text, the lines a mechanic needs, fits one QR code', () => {
    const s = DEMO.state(Date.now());
    const fl = M.listOf(s.units, 'fault').map((f) => Object.assign({ text: 'Charge air pressure', count: 3 }, f));
    const ty = M.tyreCheck(s.pressures, s.cold);
    const txt = M.report({ at: s.at, km: s.km, score: { value: 86, word: 'GOOD' }, faults: fl, battery: 12.62, oil: 'ok',
        service: M.cbsItems(s.cbs, s.at), tyres: ty, pressures: s.pressures, parts: s.parts });
    assert.ok(/^Paget96 Garage Health report\nHealth 86 of 100, good\. Checked .*48 150 km\./.test(txt), txt);
    assert.ok(txt.indexOf('Faults: 2 stored, none active.') >= 0);
    assert.ok(txt.indexOf('12 V battery: rests at 12.62 V, healthy.') >= 0);
    assert.ok(txt.indexOf('rear left 2.10 bar, slowly losing air') >= 0);
    assert.ok(txt.indexOf('Next service parts: Oil filter') >= 0);
    const dashes = new RegExp('[' + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + ']');   // built, so no dash is in this file
    assert.ok(!dashes.test(txt));
    const q = QR.encode(Buffer.from(txt, 'utf8'), { ecl: 'L' });
    assert.ok(q.size >= 21 && q.version <= 20, 'QR version ' + q.version);
    const long = M.report({ at: 0, score: {}, faults: new Array(200).fill({ addr: 0x12, code: '120408', status: 8, mem: 'fault', text: 'x'.repeat(50) }) });
    assert.ok(Buffer.byteLength(long) <= 1000);
});

/* ---------- the diagnostic gate ---------- */
test('gate: reads pass, everything else throws', () => {
    assert.strictEqual(check(0xDF, 0x19, [0x02, 0x0D], true), 'read');
    assert.strictEqual(check(0xDF, 0x19, [0x17, 0x0C, 0x01], true), 'read');
    assert.strictEqual(check(0x12, 0x19, [0x04, 0x12, 0x04, 0x08, 0x01], false), 'read');
    assert.strictEqual(check(0x12, 0x0A, [], false), 'read');
    assert.throws(() => check(0xDF, 0x19, [0x04, 1, 2, 3, 1], true));          // details only from one unit
    assert.throws(() => check(0x40, 0x0A, [], false));                         // 0A only to the engine
    assert.throws(() => check(0x12, 0x14, [0xFF, 0xFF, 0xFF], false));         // a clear is not a read
    assert.throws(() => check(0x12, 0x31, [0x01, 0x02, 0x03], false, true));   // routines never
    assert.throws(() => check(0x12, 0x2E, [0x10, 0x01], false, true));         // writes only to the cluster's CBS
    assert.throws(() => check(0x12, 0x11, [0x01], false, true));               // no resets
    assert.throws(() => check(0x12, 0x14, [0xFF, 0x00, 0x00], false, true));   // only the whole memory
    assert.throws(() => check(0xDF, 0x10, [0x03], true, true));                // no session change to all units
    assert.throws(() => check(0xDF, 0x14, [0xFF, 0xFF, 0xFF], true, true));     // never a clear to all units (I22)
    assert.strictEqual(check(0x40, 0x14, [0xFF, 0xFF, 0xFF], false, true), 'clear');
    assert.strictEqual(check(0x60, 0x2E, M.resetRequest(0x01), false, true), 'cbs');
});
test('gate: no request while the screen is hidden; writes need a grant, a confirmation, the report and the engine off', async () => {
    const sent = [];
    const fake = { proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true),
        call: async (p, m, a) => { sent.push([a.targetAddress, a.serviceID].concat(Array.from(a.udsData))); return 'NO_ERROR'; } };
    const quiet = { info() {}, warn() {}, error() {} };
    let engineOff = false;
    const link = new HealthLink(fake, quiet, { engineStopped: () => engineOff });
    await link.init();
    assert.throws(() => link.readPermanent(), /not shown/);
    link.setShown(true);
    assert.throws(() => link.grant('clear', { confirmed: true, reportSaved: true }), /Engine/);
    engineOff = true;
    assert.throws(() => link.grant('clear', { confirmed: true }), /report/);
    assert.throws(() => link.grant('clear', {}), /confirmed/);
    assert.throws(() => link.grant('write', { confirmed: true }), /no such write/);
    const g = link.grant('cbs', { confirmed: true });
    // a cbs grant does not clear (Node 8 has no assert.rejects: checked by hand)
    let threw = false;
    try { await link.clearFaults(g, [0x12]); } catch (e) { threw = true; }
    assert.ok(threw);
    assert.strictEqual(sent.length, 0, 'nothing went out');
    // a grant is single use and stops working when the screen goes
    const g2 = link.grant('cbs', { confirmed: true });
    link.setShown(false);
    link.setShown(true);
    threw = false;
    try { await link.cbsReset(g2, M.resetRequest(0x03)); } catch (e) { threw = true; }
    assert.ok(threw);
    assert.strictEqual(sent.length, 0);
});

/* ---------- only what the car supports (owner, 18:21) ---------- */
test('capabilities: found once, a miss never takes a yes back, pages follow them', () => {
    const c = {};
    assert.strictEqual(M.found(c, 'tpms', false), true);
    assert.strictEqual(c.tpms, false);
    assert.strictEqual(M.found(c, 'tpms', true), true);
    assert.strictEqual(M.found(c, 'tpms', false), false);
    assert.strictEqual(c.tpms, true);
    // the engine pages stay until the engine unit has answered (a tap on them must open them, owner 2026-11-27 12:01)
    assert.deepStrictEqual(M.pagesFor({}, {}), [0, 8, 9, 10, 17, 18, 6, 7, 12, 13]);
    assert.deepStrictEqual(M.pagesFor({ faults: true, soc: true }, {}), [0, 1, 2, 15, 8, 9, 10, 17, 18, 6, 7, 12, 13]);
    const none = {}; M.ENGINE_CAPS.forEach((k) => { none[k] = false; });
    assert.deepStrictEqual(M.pagesFor(none, {}), [0, 17, 18, 6, 7, 12, 13]);
    assert.deepStrictEqual(M.pagesFor({ knock: true }, { engine: { engine: false } }), [0, 17, 18, 6, 7, 12, 13]);
    assert.deepStrictEqual(M.pagesFor(M.ALL_CAPS, {}), [0, 1, 2, 11, 3, 4, 5, 15, 8, 9, 10, 17, 18, 6, 7, 12, 13]);
});
test('capabilities: what the car does not report is left out of items, score and report', () => {
    const s = DEMO.state(Date.now());
    s.caps = { faults: true, cbs: true, cbsIds: [0x03], speed: true };
    M.derive(s, {}, () => 'x');
    assert.strictEqual(s.tyres, null);
    assert.deepStrictEqual(s.service.filter((i) => i.resettable).map((i) => i.id), [0x03]);
    assert.deepStrictEqual(s.ours.map((o) => o.key), ['air', 'gearbox', 'coolant']);
    assert.deepStrictEqual(s.score.checks.map((c) => c.key), ['faults', 'service']);
    assert.ok(s.report.indexOf('Tyres') < 0 && s.report.indexOf('12 V') < 0 && s.report.indexOf('Oil:') < 0, s.report);
    const none = DEMO.state(Date.now());
    none.caps = { cbs: true };
    M.derive(none, {});
    assert.ok(none.service.every((i) => !i.resettable), 'no reset before the cluster listed its items');
});

/* ---------- readiness and the clear dialog (I22) ---------- */
test('readiness PID 01: engine light, emission fault count, spark monitors supported and complete', () => {
    // MIL on, 2 faults; misfire, fuel, components supported, fuel not complete; catalyst, evap, O2, O2 heater, EGR/VVT supported, catalyst and evap not complete
    const r = M.parseReadiness([0x41, 0x01, 0x82, 0x27, 0xE5, 0x05], 0x01);
    assert.ok(r.ok);
    assert.strictEqual(r.mil, true);
    assert.strictEqual(r.dtcCount, 2);
    assert.strictEqual(r.engine, 'spark');
    assert.deepStrictEqual(r.monitors.map((m) => m.key), ['misfire', 'fuel', 'components', 'catalyst', 'evap', 'o2', 'o2Heater', 'egr']);
    const by = {}; r.monitors.forEach((m) => { by[m.key] = m.complete; });
    assert.deepStrictEqual(by, { misfire: true, fuel: false, components: true, catalyst: false, evap: false, o2: true, o2Heater: true, egr: true });
    assert.ok(r.monitors.filter((m) => m.continuous).length === 3);
    // engine light off, nothing supported but the continuous ones: only what the car has is listed
    const r2 = M.parseReadiness([0x41, 0x01, 0x00, 0x07, 0x00, 0x00], 0x01);
    assert.strictEqual(r2.mil, false);
    assert.deepStrictEqual(r2.monitors.map((m) => m.key), ['misfire', 'fuel', 'components']);
});
test('readiness PID 01: a compression ignition engine names its own monitors', () => {
    const r = M.parseReadiness([0x41, 0x01, 0x00, 0x0F, 0xC3, 0x40], 0x01);
    assert.strictEqual(r.engine, 'compression');
    assert.deepStrictEqual(r.monitors.filter((m) => !m.continuous).map((m) => m.key + (m.complete ? '+' : '-')), ['nmhc+', 'nox+', 'pm-', 'egr+']);
});
test('readiness: refusals and wrong replies give nothing; PID 41 shows this drive beside it', () => {
    assert.ok(!M.parseReadiness([0x7F, 0x01, 0x12], 0x01).ok);
    assert.ok(!M.parseReadiness([0x41, 0x41, 0, 0, 0, 0], 0x01).ok);
    assert.ok(!M.parseReadiness(null, 0x01).ok);
    assert.strictEqual(M.readiness(M.parseReadiness(null, 0x01), null), null);
    const d = DEMO.obd(), r = M.readiness(d.r01, d.r41);
    assert.strictEqual(r.total, 8);
    assert.strictEqual(r.ready, 7);
    assert.strictEqual(r.word, '1 NOT READY');
    assert.strictEqual(r.color, 'warm');
    const row = (k) => r.rows.filter((x) => x.key === k)[0];
    assert.strictEqual(row('evap').drive, 'off');
    assert.strictEqual(row('egr').drive, 'running');
    assert.strictEqual(row('catalyst').drive, 'done');
    const noDrive = M.readiness(d.r01, null);
    assert.strictEqual(noDrive.drive, false);
    assert.strictEqual(noDrive.rows[0].drive, null);
});
test('readiness: never part of the score; History gets reset, ready again and the engine light', () => {
    const s = DEMO.state(Date.now());
    M.derive(s, {}, () => 'x');
    const before = s.score.value;
    s.obd = DEMO.obdAfterClear();
    M.derive(s, {}, () => 'x');
    assert.strictEqual(s.score.value, before);
    assert.ok(s.score.checks.every((c) => c.key !== 'readiness'));
    assert.ok(/Readiness: 3 of 8 ready \(not: catalyst/.test(s.report), s.report);
    const d = DEMO.obd(), after = M.readiness(DEMO.obdAfterClear().r01), now = M.readiness(d.r01);
    assert.deepStrictEqual(M.readinessChanges(now, after).map((c) => c.text), ['Readiness reset: 4 monitors not ready']);
    assert.deepStrictEqual(M.readinessChanges(after, now).map((c) => c.text).slice(0, 2), ['Catalyst monitor ready again', 'Oxygen sensors monitor ready again']);
    const all = M.readiness(M.parseReadiness([0x41, 0x01, 0x00, 0x07, 0xE5, 0x00], 0x01));
    assert.deepStrictEqual(M.readinessChanges(now, all).map((c) => c.text), ['All readiness monitors ready again']);
    const mil = M.readiness(M.parseReadiness([0x41, 0x01, 0x81, 0x07, 0xE5, 0x04], 0x01));
    assert.deepStrictEqual(M.readinessChanges(now, mil).map((c) => c.text), ['Engine light came on']);
    assert.deepStrictEqual(M.readinessChanges(null, now), []);
});
test('clear dialog: the engine unit is not ticked, also not by All but the engine; the others are', () => {
    const units = DEMO.units().filter((u) => u.dtcs.some((d) => d.mem === 'fault'));
    units.push({ addr: 0x13, dtcs: [{ code: '111111', status: 8, mem: 'fault' }] }, { addr: 0x29, dtcs: [{ code: '222222', status: 8, mem: 'info' }] });
    assert.deepStrictEqual(M.clearDefaults(units), [0x40]);
    assert.ok(M.isEngine(0x12) && M.isEngine(0x13) && !M.isEngine(0x40));
    assert.strictEqual(M.clearWarning([0x40]), null);
    assert.strictEqual(M.clearWarning([]), null);
    assert.ok(/not ready/.test(M.clearWarning([0x40, 0x12])) && /drive cycle/.test(M.clearWarning([0x12])));
    assert.ok(/should not be cleared/.test(M.CLEAR_ENGINE_WARNING));
});
/** A stand-in canvas that keeps every text drawn and every target. */
function textCanvas() {
    const texts = [], targets = [];
    const cv = new Proxy({ textScale: 1, w: 1600, h: 520 }, { get: (o, k) => {
        if (k in o) return o[k];
        if (k === 'text') return (s) => { texts.push(String(s)); return String(s).length * 8; };
        if (k === 'textWidth') return (s, size) => String(s).length * (size || 16) * 0.5;
        if (k === 'target') return (x, y, w, h, fn, key) => targets.push({ key: key, fn: fn });
        if (k === 'targets') return targets;
        return () => 0;
    } });
    return { cv: cv, texts: texts, targets: targets };
}
test('clear dialog drawn: the warning only while the engine unit is ticked; ticking it, All but the engine', () => {
    const VIEW = require(path.join(APP, 'view'));
    const UI = require(path.join(__dirname, '..', 'lib', 'ui'));
    const units = DEMO.units().filter((u) => u.dtcs.some((d) => d.mem === 'fault'));
    let ticked = M.clearDefaults(units);
    const h = { tick: (a) => { ticked = ticked.indexOf(a) >= 0 ? ticked.filter((x) => x !== a) : ticked.concat([a]); },
        all: () => { ticked = M.clearDefaults(units); }, cancel: () => {}, run: () => {} };
    const drawn = () => { const c = textCanvas(); UI.dialog(c.cv, VIEW.clearDialog(units, ticked, h), 0, { a: 1 }); return c; };
    const warned = (c) => c.texts.some((t) => /READINESS GOES BACK/.test(t));
    let c = drawn();
    assert.deepStrictEqual(ticked, [0x40]);
    assert.ok(!warned(c), 'no warning while the engine unit is not ticked');
    assert.ok(c.texts.indexOf('needs its own tick') >= 0);
    assert.ok(c.texts.indexOf('Clear 1 fault in 1 unit?') >= 0, c.texts.join('|'));
    c.targets.filter((q) => q.key === 'tick|' + 0x12)[0].fn();
    c = drawn();
    assert.ok(warned(c), 'the warning shows once the engine unit is ticked');
    assert.ok(c.texts.indexOf('Clear 2 faults in 2 units?') >= 0);
    c.targets.filter((q) => q.key === 'clearall')[0].fn();
    c = drawn();
    assert.deepStrictEqual(ticked, [0x40]);
    assert.ok(!warned(c));
    c.targets.filter((q) => q.key === 'tick|' + 0x40)[0].fn();
    c = drawn();
    assert.ok(c.texts.indexOf('Tick the units to clear') >= 0);
    assert.ok(!c.targets.some((q) => q.key === 'p96dlg|1'), 'Yes, clear cannot be pressed with nothing ticked');
    assert.ok(/readiness is reset/.test(VIEW.clearedText([], [], true)) && !/readiness/.test(VIEW.clearedText([0x40], [], false)));
});
test('fault details: every snapshot record (at most 8, 3 s each), refusals and silence kept; the rows (I414)', async () => {
    const fake = { proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true), call: async () => 'NO_ERROR' };
    const link = new HealthLink(fake, { info() {}, warn() {}, error() {} }, { engineStopped: () => true });
    await link.init();
    link.setShown(true);
    const asked = [], code = [0x80, 0x1C, 0x20];
    const reply = (rec) => (rec === 3 ? [0x7F, 0x19, 0x31] : rec === 5 ? null : rec === 4 ? [0x59, 0x04].concat(code, [0x09, 4, 0])
        : [0x59, 0x04].concat(code, [0x09, rec, 1, 0x40, 0x0A, rec, 0x10 + rec]));
    link._send = async (kind, addr, sid, data, opts) => {
        assert.strictEqual(kind, 'read');
        asked.push([sid].concat(data, [opts && opts.timeoutMs]));
        if (data[0] === 0x03) return [0x59, 0x03].concat(code, [1], [0x80, 0x1C, 0x21, 9], code, [2], code, [3], code, [4], code, [5], code, [6]);
        if (data[0] === 0x04) return reply(data[4]);
        return null;
    };
    const c = await link.readContext(0x12, '801C20');
    assert.deepStrictEqual(c.ids, [1, 2, 3, 4, 5, 6], 'only this fault\'s records');
    assert.deepStrictEqual(asked.filter((q) => q[1] === 0x04).map((q) => [q[5], q[6]]), [[1, 3000], [2, 3000], [3, 3000], [4, 3000], [5, 3000]], 'after a silence the rest is not asked');
    assert.deepStrictEqual(c.records, [{ record: 1, did: 0x400A, data: [1, 0x11] }, { record: 2, did: 0x400A, data: [2, 0x12] },
        { record: 3, refused: 0x31 }, { record: 4, did: null, data: [] }, { record: 5, silent: true }]);
    assert.deepStrictEqual(c.snapshot, c.records[0], 'the freeze frame is the first record with values');
    const w = M.contextRows(c);
    assert.ok(w.wide);
    assert.deepStrictEqual(w.rows, [['Record 1, id 400A, BMW\'s own', '01 11'], ['Record 2, id 400A, BMW\'s own', '02 12'], ['Record 3', 'refused (31)'], ['Record 4', 'no values'], ['Record 5', 'no answer']]);
    const one = M.contextRows({ records: [c.records[0]], snapshot: c.records[0] });
    assert.ok(!one.wide);
    assert.deepStrictEqual(one.rows, [['Record 1, BMW\'s own', 'id 400A'], ['Bytes 1-2', '01 11']], 'one record: its bytes two by two, as before');
    // T290: an identifier we have no name for, by its ISO 14229 range
    assert.deepStrictEqual(M.didRange(0x400A), { text: 'BMW\'s own', own: true });
    assert.strictEqual(M.didRange(0xF190).text, 'identification');
    assert.strictEqual(M.didRange(0xF40C).text, 'OBD PID 0C');
    assert.strictEqual(M.didRange(0xF802).text, 'OBD info type 02');
    assert.strictEqual(M.didRange(0xFD10).text, 'supplier\'s own');
    assert.strictEqual(M.didRange(0xFF00).text, 'UDS version');
    assert.strictEqual(M.didRange(0x0042).text, 'reserved by ISO');
    assert.strictEqual(M.didRange(0xA650).text, 'for the law');
    assert.strictEqual(M.didRange(null), null);
    assert.strictEqual(M.didRange(0x10000), null);
    for (let d = 0; d <= 0xFFFF; d += 0x37) assert.ok(M.didRange(d), 'every identifier has a range: ' + d.toString(16));
    assert.deepStrictEqual(M.contextRows({ records: [], snapshot: null }).rows, []);
    const many = [];
    for (let i = 0; i < 12; i++) many.push(i);
    const big = M.contextRows({ records: [{ record: 1, did: 1, data: many }, { record: 2, silent: true }] });
    assert.strictEqual(big.rows[0][1], '00 01 02 03 04 05 06 07 ...');
    // drawn: four lines, the rest counted on the last
    const VIEW = require(path.join(APP, 'view'));
    const S = DEMO.state(Date.now()), d = M.listOf(S.units, 'fault')[0];
    S.demo = true;
    S.snapshots = {};             // the demo's own freeze frames would come first
    M.derive(S, {}, () => '');
    const recs = [];
    for (let i = 1; i <= 6; i++) recs.push({ record: i, did: 0x400A, data: [i, 0x10] });
    const tc = textCanvas(), A = new Proxy({}, { get: () => () => {} });
    VIEW.draw(tc.cv, S, { page: 1, mode: 'main', mem: 'fault', first: 0, detail: d, context: M.contextRows({ records: recs, snapshot: recs[0] }) }, A, 0);
    // six records on one identifier (T474): two lines, then the line of their values
    assert.ok(tc.texts.indexOf('Record 1, id 400A, BMW\'s own') >= 0 && tc.texts.indexOf('01 10') >= 0, 'a record on its line');
    assert.ok(tc.texts.indexOf('and 5 more records') >= 0 && !tc.texts.some((x) => /^Record 2/.test(x)), tc.texts.join(' | '));
    assert.ok(tc.texts.indexOf('id 400A over records 1 to 6, first two bytes as one number') >= 0, tc.texts.join(' | '));
    assert.ok(tc.texts.indexOf(String(6 * 256 + 16)) >= 0 && tc.texts.indexOf(String(256 + 16)) >= 0, 'its highest and lowest');
    // T474: a line only for two or more records with values on one identifier and one length
    const tr = M.contextTrend({ records: [{ record: 1, did: 0x400A, data: [0, 5] }, { record: 2, refused: 0x31 }, { record: 3, did: 0x400A, data: [1, 0] }] });
    assert.deepStrictEqual([tr.values, tr.records, tr.lo, tr.hi], [[5, 256], [1, 3], 5, 256]);
    assert.strictEqual(M.contextTrend({ records: [{ record: 1, did: 0x400A, data: [7] }, { record: 2, did: 0x400A, data: [9] }] }).label, 'id 400A over records 1 to 2, its byte');
    assert.strictEqual(M.contextTrend({ records: [{ record: 1, did: 0x400A, data: [0, 5] }, { record: 2, did: 0x400B, data: [0, 6] }] }), null);
    assert.strictEqual(M.contextTrend({ records: [{ record: 1, did: 0x400A, data: [0, 5] }, { record: 2, did: 0x400A, data: [0, 6, 1] }] }), null);
    assert.strictEqual(M.contextTrend({ records: [{ record: 1, did: 0x400A, data: [0, 5] }, { record: 2, silent: true }] }), null);
    assert.strictEqual(M.contextRows(c).trend.label, 'id 400A over records 1 to 2, first two bytes as one number');
    // records on more than one identifier keep four lines, the rest counted
    const mixed = recs.map((r, i) => Object.assign({}, r, { did: 0x4000 + i }));
    const tc2 = textCanvas();
    VIEW.draw(tc2.cv, S, { page: 1, mode: 'main', mem: 'fault', first: 0, detail: d, context: M.contextRows({ records: mixed, snapshot: mixed[0] }) }, A, 0);
    assert.ok(tc2.texts.indexOf('and 3 more records') >= 0 && tc2.texts.indexOf('03 10') >= 0, tc2.texts.join(' | '));
});
test('clear goes to each ticked unit, never to all units at once; readiness reads only 01 01 / 01 41', async () => {
    const sent = [];
    const fake = { proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true),
        call: async (p, m, a) => { sent.push([a.targetAddress, a.serviceID].concat(Array.from(a.udsData))); return 'NO_ERROR'; } };
    const quiet = { info() {}, warn() {}, error() {} };
    const link = new HealthLink(fake, quiet, { engineStopped: () => true });
    await link.init();
    link.setShown(true);
    const g = link.grant('clear', { confirmed: true, reportSaved: true });
    const res = await Promise.race([link.clearFaults(g, [0x40]), new Promise((r) => setTimeout(() => r('timeout'), 30000))]);
    assert.ok(sent.length > 0, 'the clear went out');
    assert.ok(sent.every((q) => q[0] === 0x40), 'only to the ticked unit: ' + JSON.stringify(sent));
    assert.ok(sent.some((q) => q[1] === 0x14));
    assert.ok(res === 'timeout' || res.failed.length === 1);
    assert.throws(() => link.readReadiness(0x02), /PID 01 or 41/);
    // the odometer (T269): 01 A6 to the engine unit and nothing else
    const before = sent.length;
    await Promise.race([link.readOdometer().catch(() => null), new Promise((r) => setTimeout(r, 2500))]);
    const odo = sent.slice(before);
    assert.ok(odo.length >= 1 && odo.every((q) => q.length === 3 && q[0] === 0x12 && q[1] === 0x01 && q[2] === 0xA6), JSON.stringify(odo));
});
test('fault words from our pages: only on a tap, nothing about the car sent, kept for offline', async () => {
    const O = require('../apps/p96_health/online');
    const T2 = require('../apps/p96_health/texts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
    assert.deepStrictEqual(O.clean('{"801C20":["A","B"],"x":["a","b"],"ABCD":["a"],"1234":[1,"b"],"BEEF01":["' + 'x'.repeat(61) + '","b"]}'), { '801C20': ['A', 'B'] });
    const off = await O.fetchTexts(dir, [0x40], { lease: null });
    assert.strictEqual(off.error, 'offline');
    const asked = [];
    const r = await O.fetchTexts(dir, [0x40, 0x12], { lease: { dns: ['1.1.1.1'] }, get: async (p) => { asked.push(p); return p.indexOf('/40.json') > 0 ? '{"AB1234":["Short","Long words"]}' : null; } });
    assert.deepStrictEqual(asked, [O.BASE + '40.json', O.BASE + '12.json'], 'only the units are asked, never the codes');
    assert.strictEqual(r.got, 1); assert.deepStrictEqual(r.missing, [0x12]);
    assert.deepStrictEqual(O.load(dir), { 40: { AB1234: ['Short', 'Long words'] } }, 'kept for offline');
    T2.setOnline(O.load(dir));
    assert.strictEqual(T2.faultText('AB1234', 'Body', false, 0x40), 'Long words');
    assert.ok(!T2.known('AB1234', 0x12) && T2.known('AB1234', 0x40));
    assert.ok(/^Fault 120408/.test(T2.faultText('120408', 'Engine', false, 0x12)), 'a demo text is not a real text');
    assert.strictEqual(T2.faultShort('120408', true), 'Charge air pressure');
    T2.setOnline({});
    assert.ok(T2.known('B7F87B', 0x63) && T2.known('B7F500', 0x63), 'the head unit faults after a flash have words');
    assert.strictEqual(T2.faultShort('B7F87B', false, 0x63), 'Audio coding mismatch');
    assert.ok(/microphone calibration/.test(T2.faultText('b7f500', 'Head unit', false, 0x63)));
});
test('fault words: a refusing phone DNS falls back to public DNS; a failure says which step, and a shared lease only', async () => {
    const O = require('../apps/p96_health/online');
    const dns = require('dns'), P = dns.Resolver.prototype, was = [P.setServers, P.resolve4], asked = [];
    P.setServers = function (s) { this._s = s; };
    P.resolve4 = function (h, cb) { asked.push(this._s.join()); if (this._s[0] === '192.168.42.129') { const e = new Error('refused'); e.code = 'ECONNREFUSED'; return cb(e); } cb(null, ['185.199.108.153']); };
    try {
        const a = await new Promise((res) => O.lookupVia(['192.168.42.129'])('paget96.github.io', {}, (e, ip) => res(e || ip)));
        assert.strictEqual(a, '185.199.108.153');
        assert.deepStrictEqual(asked, ['192.168.42.129', '1.1.1.1'], 'one server at a time, the next at once after a refusal');
        P.resolve4 = function (h, cb) { const e = new Error('refused'); e.code = 'ECONNREFUSED'; cb(e); };
        const f = await new Promise((res) => O.lookupVia(['192.168.42.129'])('x', { all: true }, (e) => res(e)));
        assert.strictEqual(O.failWords(f), 'the name could not be looked up (ECONNREFUSED)');
    } finally { P.setServers = was[0]; P.resolve4 = was[1]; }
    const c = new Error('connect'); c.code = 'ECONNREFUSED'; c.address = '185.199.108.153';
    assert.strictEqual(O.failWords(c), 'the server could not be reached (ECONNREFUSED 185.199.108.153)');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
    const r = await O.fetchTexts(dir, [0x40], { lease: { dns: ['1.1.1.1'], own: false }, get: async () => { throw c; } });
    assert.ok(/not let Health out yet: restart the head unit once/.test(r.error), r.error);
});
test('F338: fault words never take an expired certificate; "not valid yet" only while the clock is surely wrong', async () => {
    const O = require('../apps/p96_health/online');
    const floor = Date.UTC(2026, 11, 11);
    assert.ok(O.CLOCK_FLOOR >= floor);
    assert.ok(!O.datesOnly('CERT_HAS_EXPIRED', floor - 86400000, floor), 'an expired certificate is never taken');
    assert.ok(O.datesOnly('CERT_NOT_YET_VALID', floor - 86400000, floor));
    assert.ok(!O.datesOnly('CERT_NOT_YET_VALID', floor + 1, floor), 'a clock that can be right forgives nothing');
    assert.ok(!O.datesOnly('DEPTH_ZERO_SELF_SIGNED_CERT', 0, floor));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
    const fail = (code) => async (p, dns, loose) => { if (loose) return '{"AB1234":["S","L"]}'; const e = new Error(code); e.code = code; throw e; };
    const exp = await O.fetchTexts(dir, [0x40], { lease: { dns: ['1.1.1.1'] }, get: fail('CERT_HAS_EXPIRED') });
    assert.strictEqual(exp.got, 0);
    assert.ok(/CERT_HAS_EXPIRED, is the car's clock right/.test(exp.error), exp.error);
    const early = await O.fetchTexts(dir, [0x40], { lease: { dns: ['1.1.1.1'] }, get: fail('CERT_NOT_YET_VALID'), now: () => floor - 86400000 });
    assert.strictEqual(early.got, 1, 'a clock before the floor: the second, loose ask is made');
    const late = await O.fetchTexts(dir, [0x40], { lease: { dns: ['1.1.1.1'] }, get: fail('CERT_NOT_YET_VALID'), now: () => O.CLOCK_FLOOR + 1 });
    assert.strictEqual(late.got, 0);
});
test('a clear the unit answers busy (7F 14 21) is sent once more after a short wait, not reported refused (F333)', async () => {
    const fake = { proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true), call: async () => 'NO_ERROR' };
    const link = new HealthLink(fake, { info() {}, warn() {}, error() {} }, { engineStopped: () => true });
    await link.init();
    link.setShown(true);
    const answers = { 0x40: [[0x7F, 0x14, 0x21], [0x54]], 0x18: [[0x7F, 0x14, 0x21], [0x7F, 0x14, 0x21], [0x7F, 0x14, 0x21], [0x7F, 0x14, 0x21]] };
    const sent = [];
    link._send = async (kind, a, sid) => { sent.push([a, sid, Date.now()]); return answers[a].shift() || null; };
    const g = link.grant('clear', { confirmed: true, reportSaved: true });
    const res = await link.clearFaults(g, [0x40, 0x18]);
    assert.deepStrictEqual(res.cleared, [0x40], JSON.stringify(res));
    assert.deepStrictEqual(res.failed, [{ addr: 0x18, why: 'busy, try again' }]);
    const at40 = sent.filter((q) => q[0] === 0x40);
    assert.strictEqual(at40.length, 2, 'the busy unit asked twice');
    assert.ok(at40[1][2] - at40[0][2] >= 300, 'after a short wait');
    assert.ok(sent.every((q) => q[1] === 0x14), 'no session change for busy');
});
test('the info memory is cleared with 31 01 0F 06, only on the ticked units', async () => {
    const sent = [];
    const fake = { proxy: async () => ({}), on: async () => {}, onAvailable: async (p, fn) => fn(true),
        call: async (p, m, a) => { sent.push([a.targetAddress, a.serviceID].concat(Array.from(a.udsData))); return 'NO_ERROR'; } };
    const link = new HealthLink(fake, { info() {}, warn() {}, error() {} }, { engineStopped: () => true });
    await link.init();
    link.setShown(true);
    // the fake never answers: every send goes the real way (check, grant, transport) but waits 50 ms, not 8 s, so
    // two silent units no longer take 32 s, past the 15 s grant and this test's own limit, on a loaded machine (F447)
    const send = link._send.bind(link);
    link._send = (kind, a, sid, data, opts, grant) => send(kind, a, sid, data, Object.assign({}, opts, { timeoutMs: 50 }), grant);
    const g = link.grant('clear', { confirmed: true, reportSaved: true });
    const res = await link.clearFaults(g, [0x40, 0x18], 'info');
    assert.deepStrictEqual(res.failed.map((f) => f.why), ['no answer', 'no answer'], JSON.stringify(res));
    const clears = sent.filter((q) => q[1] !== 0x10);
    assert.ok(clears.length > 0 && clears.every((q) => q[1] === 0x31 && q[2] === 0x01 && q[3] === 0x0F && q[4] === 0x06), JSON.stringify(sent));
    assert.ok(sent.every((q) => q[0] === 0x40 || q[0] === 0x18), 'only the ticked units');
    assert.ok(!sent.some((q) => q[1] === 0x14), 'no fault memory clear');
    const units = [{ addr: 0x12, dtcs: [{ code: 'A', mem: 'info' }] }, { addr: 0x40, dtcs: [{ code: 'B', mem: 'info' }] }, { addr: 0x18, dtcs: [{ code: 'C', mem: 'fault' }] }];
    assert.deepStrictEqual(M.clearDefaults(units, 'info'), [0x40], 'the engine unit needs its own tick, a unit with no notes is not offered');
});

/* ---------- every engine (owner rule 2026-11-26 19:03) ---------- */
const E = require(path.join(__dirname, '..', 'lib', 'engine'));
test('Engine page: shown for cars with an engine, gone on an electric car', () => {
    const pages = (id) => M.pagesFor(M.capsForCar(E.demoCar(id)), { engine: E.demoCar(id) });
    ['b48', 'b58', 's58', 's63', 'b57', 'phev'].forEach((id) => assert.ok(pages(id).indexOf(8) >= 0, id));
    assert.strictEqual(pages('ev').indexOf(8), -1);
    assert.ok(pages('ev').indexOf(5) >= 0, 'an EV still has Fluids (coolant, washer)');
});
test('per-cylinder reads follow the cylinder count, never a fixed 4', () => {
    const count = (id, kind) => M.cylinderReads(E.demoCar(id)).filter((r) => r.kind === kind).length;
    assert.strictEqual(count('b48', 'misfire'), 4);
    assert.strictEqual(count('b58', 'misfire'), 6);
    assert.strictEqual(count('s63', 'misfire'), 8);
    assert.strictEqual(count('b57', 'ignition'), 0, 'a diesel has no ignition angle');
    assert.strictEqual(M.cylinderReads(E.demoCar('ev')).length, 0);
    // a V8: bank 2's ignition angles from the second engine unit, as cylinders 5..8
    const v8 = M.cylinderReads(E.demoCar('s63')).filter((r) => r.kind === 'ignition');
    assert.deepStrictEqual(v8.map((r) => r.cyl + '@' + r.addr.toString(16)), ['1@12', '2@12', '3@12', '4@12', '5@13', '6@13', '7@13', '8@13']);
    // a three cylinder
    assert.strictEqual(M.cylinderReads(E.profile({ fuel: 'petrol', cylinders: 3 })).filter((r) => r.kind === 'rough').length, 3);
});
test('engine values decode with BMW\'s scalings and the demo has a bar per cylinder', () => {
    assert.strictEqual(M.decodeNum(M.CYL_FMT.rough, 0x4A30, [0x62, 0x4A, 0x30, 0x00, 0x20]), 2);
    assert.strictEqual(M.decodeNum(M.ENGINE_DIDS.rail, 0x58EF, [0x62, 0x58, 0xEF, 0x7D, 0x00]), 160);
    assert.strictEqual(M.decodeNum(M.ENGINE_DIDS.knock, 0x554C, [0x62, 0x55, 0x4C, 0xFE]), -0.75);
    const v = DEMO.engineValues(0, E.demoCar('s63'));
    assert.strictEqual(Object.keys(v.cyl.misfire).length, 8);
    assert.strictEqual(Object.keys(DEMO.engineValues(0, E.demoCar('b57')).cyl.ignition).length, 0);
    assert.ok(DEMO.engineValues(0, E.demoCar('b57')).rail > 1000);
});
test('misfires from the standard monitors, where the unit refuses the BMW counters', async () => {
    const MON = require(path.join(__dirname, '..', 'apps', 'p96_health', 'monitors'));
    const one = (tid, v) => [tid, 0x24, v >> 8, v & 255, 0, 0, 0xFF, 0xFF];
    const b = one(0x0B, 3), c = one(0x0C, 260);
    assert.strictEqual(MON.misfiresOf([0x46, 0xA3].concat(b, [0xA3], c), 0xA3), 260);
    assert.strictEqual(MON.misfiresOf([0x62, 0xF6, 0xA3].concat(b, c), 0xA3), 260);
    assert.strictEqual(MON.misfiresOf([0x62, 0xF6, 0xA3].concat(b, [0xA3], c), 0xA3), 260);
    assert.strictEqual(MON.misfiresOf([0x62, 0xF6, 0xA3, 0xA3].concat(b, [0xA3], c), 0xA3), 260);
    assert.strictEqual(MON.misfiresOf([0x46, 0xA3].concat(one(0x0C, 0xFFFF)), 0xA3), null, 'no value');
    assert.strictEqual(MON.misfiresOf([0x46, 0xA3, 0x0C, 0x24, 1], 0xA3), null, 'cut off');
    assert.strictEqual(MON.misfiresOf([0x7F, 0x06, 0x12], 0xA3), null);
    const counts = [0, 7, 0, 1], asked = [];
    const car = (addr, sid, only) => async (a, s, d) => { asked.push(a); if (a !== addr || s !== sid) return only ? null : [0x7F, s, 0x31]; const m = d[d.length - 1]; return (s === 0x22 ? [0x62, 0xF6, m] : [0x46, m]).concat(one(0x0C, counts[m - 0xA2])); };
    let way = null;
    const mm = new MON.MisfireMonitors({ ask: car(0x12, 0x06), onWay: (w) => { way = w; } });
    assert.deepStrictEqual(await mm.read(4, 1, 1e6), counts);
    assert.strictEqual(way, 'obd12');
    assert.strictEqual(await mm.read(4, 1, 1e6 + 3000), null, 'not again at once');
    assert.deepStrictEqual(await mm.read(4, 1, 1e6 + 9000), counts);
    assert.ok(await mm.read(4, 1, 5), 'the clock set back does not stop it');
    assert.ok(asked.every((a) => a === 0x12), 'a car with one engine unit: never the second');
    assert.deepStrictEqual(await new MON.MisfireMonitors({ ask: car(0x13, 0x22) }).read(4, 2, 1), counts);
    // none at all: three tries, then quiet
    asked.length = 0;
    const no = new MON.MisfireMonitors({ ask: car(0, 0) });
    for (let i = 0; i < 9; i++) assert.strictEqual(await no.read(4, 1, i * 10000 + 1), null);
    assert.strictEqual(asked.length, 6);
    // what the pages make of it
    const caps = Object.assign({}, M.capsForCar(E.demoCar('b48')), { misfire: false });
    // Events (what happened to the engine) is there with or without a misfire counter: knock and the mixture count too
    assert.ok(M.pagesFor(caps, {}).indexOf(10) >= 0);
    caps.misfireWay = 'obd12';
    assert.ok(M.pagesFor(caps, {}).indexOf(10) >= 0);
    assert.deepStrictEqual([3, 49, 50, 100].map((v) => M.cylStatus('misfire', v, {}, M.DRIVE_NORM)), ['ok', 'ok', 'warm', 'bad']);
});
test('service parts per engine: glow plugs on a diesel, no engine parts on an EV', () => {
    assert.ok(M.partsFor(E.demoCar('b57')).Engine.indexOf('Glow plugs') >= 0);
    assert.strictEqual(M.partsFor(E.demoCar('ev')).Engine, undefined);
    assert.ok(M.partsFor(E.demoCar('b48')).Engine.indexOf('Spark plugs') >= 0);
});

test('Charging (owner 2026-12-10): the bands, the sensor\'s sign learned, standing and driving per mode, the problems', () => {
    const CHG = require(path.join(APP, 'charging'));
    assert(CHG.verdict(14.1, true).word === 'Charging' && CHG.verdict(13.1, true).word === 'Holding' && CHG.verdict(12.5, true).word === 'Not charging' && CHG.verdict(15.5, true).word === 'Too high', 'running bands');
    assert(CHG.verdict(12.5, false).word === 'Good' && CHG.verdict(11.9, false).word === 'Low' && CHG.verdict(11.5, false).word === 'Very low', 'engine off bands');
    // a sensor that counts charging as negative: learned from 10 moments above 14 V, then shown as into the battery
    const c = new CHG.Charging();
    for (let i = 0; i < 9; i++) c.sample({ t: i, volts: 14.3, current: -9, rpm: 1500, speed: 50, mode: 'sport' });
    assert(c.sign === 0 && c.now.batt === null, 'no direction before it is sure');
    c.sample({ t: 9, volts: 14.3, current: -9, rpm: 1500, speed: 50, mode: 'sport' });
    assert(c.sign === -1 && c.now.batt === 9, 'learned: ' + c.sign + ' ' + c.now.batt);
    for (let i = 0; i < 10; i++) c.sample({ t: 10 + i, volts: 13.0, current: -2, rpm: 750, speed: 0, mode: 'comfort' });
    const tb = c.table();
    assert(tb.drive.sport && Math.abs(tb.drive.sport.v - 14.3) < 0.01 && tb.idle.comfort && Math.abs(tb.idle.comfort.a - 2) < 0.01 && tb.drive.comfort === null, JSON.stringify(tb));
    // a drive mostly below 12.8 V: the problem comes first
    const d = new CHG.Charging({ sign: 1 });
    for (let i = 0; i < 40; i++) d.sample({ t: i, volts: 12.4, current: -5, rpm: 2000, speed: 60, mode: 'comfort' });
    assert(d.tips()[0].state === 'bad' && /not charged/.test(d.tips()[0].text), JSON.stringify(d.tips()[0]));
    // engine off: no averages, the drive counters start again
    d.sample({ t: 50, volts: 12.3, current: -20, rpm: 0, speed: 0 });
    assert(d.drive.n === 0 && !d.now.running && d.now.v.word === 'OK', JSON.stringify(d.now.v));
    // the page comes after Battery, only with the voltage
    const pg = M.pagesFor({ volts: true }, {});
    assert(pg.indexOf(M.CHARGING_PAGE) === pg.indexOf(2) + 1 && M.pagesFor({ soc: true }, {}).indexOf(M.CHARGING_PAGE) < 0, String(pg));
});

test('Head unit: the kernel\'s files read into shares, sizes and words; only ours where the others stay hidden', () => {
    const HU = require(path.join(APP, 'headunit'));
    let files = {}, procs = {};
    const proc = (pid, name, ticks, start, pages, cmd) => { procs[pid] = { stat: pid + ' (' + name + ') S 1 1 1 0 -1 4 0 0 0 0 ' + ticks + ' 0 0 0 20 0 1 0 ' + start + ' 1000000 ' + pages + ' 1 1 1', cmdline: cmd || name }; };
    const fake = {
        readFileSync(p) {
            const m = /^\/proc\/(\d+)\/(\w+)$/.exec(p), v = m ? (procs[m[1]] || {})[m[2]] : files[p];
            if (v === undefined) throw new Error('ENOENT ' + p);
            return v;
        },
        readdirSync() { return Object.keys(procs).concat(['meminfo', 'self']); },
    };
    const set = (cpu, freeKb) => {
        procs = {};
        files = { '/proc/stat': 'cpu  ' + cpu + '\ncpu0 1 1 1 1\n', '/proc/meminfo': 'MemTotal:  4096000 kB\nMemFree: 1 kB\nMemAvailable: ' + freeKb + ' kB\n', '/proc/uptime': '7200.5 1.0\n' };
    };
    const DATALOG = '/usr/bin/node\0/opt/apps/p96_datalog/kit/launch.js\0';
    const h = new HU.HeadUnit({ sizes: { p96_datalog: [50, 60, 58] } }, { fs: fake, os: { cpus: () => [1, 2, 3, 4], loadavg: () => [5.6, 5, 4] }, pid: 7 });
    // 25600 pages of 4 KB are 100 MB; the kernel's own threads (no memory) are left out
    set('100 0 0 900 0 0 0 0', 204800);
    proc(5, 'Hmi (8) x', 40, 100, 51200); proc(7, 'node', 10, 700000, 38400, DATALOG); proc(9, 'kworker', 1, 1, 0);
    let d = h.read(1000);
    assert.strictEqual(d.cpu, null, 'one reading has no share yet');
    assert.deepStrictEqual(d.apps.map((a) => [a.name, a.ours, Math.round(a.mb)]), [['Hmi (8) x', false, 200], ['Datalog', true, 150]]);
    set('300 0 0 1100 0 0 0 0', 204800);
    proc(5, 'Hmi (8) x', 120, 100, 51200); proc(7, 'node', 30, 700000, 38400, DATALOG);
    d = h.read(11000);
    assert.strictEqual(Math.round(d.cpu), 50);
    assert.deepStrictEqual(d.apps.map((a) => Math.round(a.cpu)), [20, 5], 'shares of the whole processor');
    assert.strictEqual(Math.round(d.free), 200);
    const w = HU.says(d);
    assert.ok(w[0].state === 'bad' && /Little free memory: 200 MB/.test(w[0].text), JSON.stringify(w));
    assert.ok(w.some((x) => /Datalog uses 150 MB now, more than twice its usual/.test(x.text)), JSON.stringify(w));
    assert.ok(w.some((x) => /Hmi \(8\) x takes 20 %/.test(x.text)), JSON.stringify(w));
    // the others hidden: ours alone, and it is said; the page left and opened again starts a new share
    h.rest();
    set('400 0 0 1500 0 0 0 0', 2048000);
    proc(7, 'node', 40, 700000, 12800, DATALOG);
    d = h.read(21000);
    assert.ok(d.cpu === null && d.apps.length === 1 && !d.all && HU.says(d)[0].state === 'ok');
    assert.ok(HU.says(d).some((x) => /only Paget96 apps are listed/.test(x.text)));
    // one size kept for each start of an app, also when Health itself started again
    assert.strictEqual(h.toJSON().sizes.p96_datalog.length, 4);
    const again = new HU.HeadUnit(JSON.parse(JSON.stringify(h.toJSON())), { fs: fake, os: { cpus: () => [1], loadavg: () => [1, 1, 1] }, pid: 7 });
    again.read(22000);
    assert.strictEqual(again.toJSON().sizes.p96_datalog.length, 4);
    // the files missing: nothing is shown, nothing throws
    files = {}; procs = {};
    assert.strictEqual(h.read(31000), null);
    assert.strictEqual(HU.HeadUnit.free(fake), null);
    assert.deepStrictEqual(HU.says(null), []);
    // the Overview: very low memory takes the place of a check with nothing to say, enough memory takes none
    const VW = require(path.join(APP, 'view')), DM = require(path.join(APP, 'demo'));
    const cards = (mb) => VW.overviewCards(M.derive(Object.assign(DM.state(Date.now()), { freeMb: mb }), {}, () => ''));
    const none = cards(2000), low = cards(180);
    assert.ok(!none.some((c) => c.cap === 'memory'), 'enough memory adds no card');
    assert.strictEqual(low.length, Math.min(6, none.length + 1));
    assert.ok(low[low.length - 1].cap === 'memory' && low[low.length - 1].value === '180' && low.some((c) => c.cap === 'faults'), low.map((c) => c.cap).join());
});

/* ---------- I231: the Head unit page only reads: it never writes, starts, signals or connects ---------- */
test('head unit: a reading touches the file system only to read, and the module can start, signal or connect nothing', () => {
    const src = fs.readFileSync(path.join(APP, 'headunit.js'), 'utf8');
    ['child_process', "'net'", "'http'", "'https'", "'dgram'", "'tls'", 'process.kill', '.kill(', 'spawn', 'execFile', 'execSync'].forEach((w) => assert.ok(src.indexOf(w) < 0, 'headunit.js holds ' + w));
    assert.deepStrictEqual((src.match(/require\('[^']+'\)/g) || []).sort(), ["require('fs')", "require('fs')", "require('os')"]);
    const used = [];
    const files = { '/proc/meminfo': 'MemTotal: 2000000 kB\nMemAvailable: 900000 kB\n', '/proc/stat': 'cpu  100 0 50 800 10 0 0 0\n', '/proc/uptime': '3600.0 100.0',
        '/proc/42/stat': '42 (node) S ' + Array(19).fill('1').join(' ') + ' 500 0 2000 0', '/proc/42/cmdline': 'node\0/apps/p96_health/main.js', '/proc/42/status': 'VmRSS: 8000 kB\n' };
    files['/proc/' + process.pid + '/stat'] = files['/proc/42/stat']; files['/proc/' + process.pid + '/status'] = files['/proc/42/status'];
    const fake = new Proxy({}, { get: (o, k) => {
        if (k === 'readFileSync') return (p) => { used.push(k); if (p in files) return files[p]; throw new Error('ENOENT'); };
        if (k === 'readdirSync') return () => { used.push(k); return ['42', 'self']; };
        return () => { throw new Error('headunit.js called fs.' + String(k)); };
    } });
    const { HeadUnit } = require(path.join(APP, 'headunit'));
    const h = new HeadUnit(null, { fs: fake, os: { cpus: () => [1, 2], loadavg: () => [0.5, 0.4, 0.3] }, pid: 42 });
    assert.ok(h.read(Date.now()), 'a reading');
    assert.ok(h.read(Date.now() + 10000), 'a second reading');
    assert.ok(used.length && used.every((k) => k === 'readFileSync' || k === 'readdirSync'), used.join());
});
test('head unit (I231, I261): each core, swap, the hottest sensor, the graphics clock, own memory, users and 3 minutes of growth', () => {
    const HU = require(path.join(APP, 'headunit'));
    let files = {};
    const dirs = { '/proc': ['5', '7', 'self'], '/sys/class/thermal': ['thermal_zone0', 'thermal_zone1', 'cooling_device0'], '/sys/class/hwmon': ['hwmon0'],
        '/sys/class/devfreq': ['ddr', 'gpu'] };
    const fake = {
        readFileSync(p) { if (p in files) return files[p]; throw new Error('ENOENT ' + p); },
        readdirSync(d) { if (d in dirs) return dirs[d].slice(); throw new Error('ENOENT ' + d); },
    };
    const stat = (pid, name, ticks, pages) => pid + ' (' + name + ') S 1 1 1 0 -1 4 0 0 0 0 ' + ticks + ' 0 0 0 20 0 1 0 100 1000000 ' + pages + ' 1 1 1';
    const set = (c0, c1, ticks, anonKb, base) => {
        files = { '/proc/stat': 'cpu  ' + (c0 + c1) + ' 0 0 ' + (2 * base - c0 - c1) + ' 0 0 0 0\ncpu0 ' + c0 + ' 0 0 ' + (base - c0) + '\ncpu1 ' + c1 + ' 0 0 ' + (base - c1) + '\n',
            '/proc/meminfo': 'MemTotal: 4096000 kB\nMemAvailable: 2048000 kB\nSwapTotal: 1024000 kB\nSwapFree: 921600 kB\n', '/proc/uptime': '7200 1',
            '/proc/5/stat': stat(5, 'Hmi', ticks, 51200), '/proc/5/cmdline': 'Hmi', '/proc/5/status': 'Uid:\t1003\t1003\t1003\t1003\nRssAnon:\t 102400 kB\n',
            '/proc/7/stat': stat(7, 'node', ticks, 51200), '/proc/7/cmdline': 'node\0/apps/p96_datalog/main.js', '/proc/7/status': 'Uid:\t0\nRssAnon:\t' + anonKb + ' kB\n',
            '/etc/passwd': 'root:x:0:0::/:/bin/sh\nhmi:x:1003:1003::/:/bin/false\n',
            '/sys/class/thermal/thermal_zone0/temp': '51000\n', '/sys/class/thermal/thermal_zone1/temp': '88500\n', '/sys/class/hwmon/hwmon0/temp1_input': '60000',
            '/sys/class/devfreq/ddr/cur_freq': '933000000', '/sys/class/devfreq/gpu/cur_freq': '400000000' };
    };
    const h = new HU.HeadUnit(null, { fs: fake, os: { cpus: () => [1, 2], loadavg: () => [1, 1, 1] }, pid: 7 });
    set(20, 40, 10, 51200, 200);
    let d = h.read(0);
    assert.deepStrictEqual(d.perCore, [null, null], 'no share from one reading');
    assert.strictEqual(Math.round(d.swap), 100);
    assert.strictEqual(d.temp, 88.5, 'the hottest sensor');
    assert.strictEqual(d.gpuMhz, 400, 'the graphics clock, not the memory clock');
    const hmi = d.apps.filter((a) => a.name === 'Hmi')[0], dl = d.apps.filter((a) => a.id === 'p96_datalog')[0];
    assert.strictEqual(Math.round(hmi.mb), 100, 'RssAnon, not the 200 MB of resident pages');
    assert.strictEqual(hmi.user, 'hmi'); assert.strictEqual(dl.user, null, 'ours need no user');
    assert.strictEqual(dl.grew, null);
    set(120, 60, 20, 51200 + 40 * 1024, 400);
    d = h.read(30000);
    assert.deepStrictEqual(d.perCore.map(Math.round), [50, 10]);
    assert.strictEqual(d.apps.filter((a) => a.id === 'p96_datalog')[0].grew, null, 'less than a minute of history says nothing');
    d = h.read(90000);
    assert.strictEqual(Math.round(d.apps.filter((a) => a.id === 'p96_datalog')[0].grew), 40);
    assert.strictEqual(d.history.length, 3);
    const w = HU.says(d);
    assert.ok(w.some((x) => /Datalog grew by 40 MB/.test(x.text)), JSON.stringify(w));
    assert.ok(w.some((x) => /processor is hot: 89/.test(x.text)), JSON.stringify(w));
    // the page left: the history starts again
    h.rest();
    assert.strictEqual(h.read(100000).history.length, 1);
    // a head unit without swap, sensors or a graphics clock: none of them shown
    files['/proc/meminfo'] = 'MemTotal: 4096000 kB\nMemAvailable: 2048000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n';
    delete dirs['/sys/class/thermal']; delete dirs['/sys/class/hwmon']; delete dirs['/sys/class/devfreq'];
    d = h.read(110000);
    assert.ok(d.swap === null && d.temp === null && d.gpuMhz === null, JSON.stringify([d.swap, d.temp, d.gpuMhz]));
});

/* ---------- I366: a "no value" from the car is dropped after 10 s, silence drops nothing ---------- */
test('no value: the last good reading stays 10 s, then shows as not known; a good one in time keeps it', () => {
    const due = [];
    const timers = { set: (f, ms) => { const h = { f: f, ms: ms }; due.push(h); return h; }, clear: (h) => { h.f = null; } };
    const live = { oil: 95, coolant: 88 };
    let calls = 0;
    const drop = M.noValueDrop(live, () => calls++, timers);
    drop('oil', true); drop('oil', true);
    assert.strictEqual(due.length, 1, 'one wait per reading');
    assert.strictEqual(due[0].ms, M.NO_VALUE_MS); assert.strictEqual(M.NO_VALUE_MS, 10000);
    assert.strictEqual(live.oil, 95, 'kept while the wait runs');
    due[0].f();
    assert.strictEqual(live.oil, null); assert.strictEqual(calls, 1);
    drop('coolant', true); drop('coolant', false);
    assert.strictEqual(due[1].f, null, 'a good value in time cancels the drop');
    assert.strictEqual(live.coolant, 88);
    drop('oil', true);
    assert.strictEqual(due.length, 2, 'nothing to drop once it is not known');
    // T420: why it went to "--", kept once dropped and forgotten with the next good value
    assert.deepStrictEqual(live.noValue.oil, { none: true });
    assert.strictEqual(M.noValueWords(live.noValue.oil), 'The car sent no value');
    live.coolant = 88; drop('coolant', true, { c: 212 }); due[2].f();
    assert.strictEqual(M.noValueWords(live.noValue.coolant), 'Out of range (212 °C), not shown');
    assert.strictEqual(M.noValueWords({ c: 100 }, (c) => c * 9 / 5 + 32, '°F'), 'Out of range (212 °F), not shown');
    drop.ok('coolant');
    assert.strictEqual(live.noValue.coolant, undefined);
    assert.strictEqual(M.noValueWords(null), null);
});
test('rear M differential (T448): only the known variants, no value is never a number, drawn on Fluids', () => {
    const MD = require(path.join(APP, 'mdiff'));
    const r = (did, bytes) => [0x62, did >> 8, did & 0xFF].concat(bytes);
    assert.strictEqual(MD.variantOf(r(0xF150, [0x0F, 0x25, 0x50])), '0F2550');
    assert.strictEqual(MD.variantOf([0x7F, 0x22, 0x31]), null);
    assert.strictEqual(MD.plan('0F9999'), null, 'a variant we do not know is not read');
    assert.deepStrictEqual(MD.plan('0F2550').dids, [0x4013, 0x4005, 0x4012, 0x4007, 0x401B, 0xDC47]);
    // GSD_F90: lock 241 raw -> 119 Nm, target 0x00FF none, position 3100 -> 100, 134 -> 12 rpm, oil 64 C
    const g = { 0x4013: r(0x4013, [2]), 0x4005: r(0x4005, [0, 241]), 0x4012: r(0x4012, [0, 0xFF]), 0x4007: r(0x4007, [0x0C, 0x1C]),
        0x401B: r(0x401B, [134]), 0xDC47: r(0xDC47, [0, 64]) };
    assert.deepStrictEqual(MD.decode('0F2550', g), { state: 2, running: true, lock: 119, target: null, position: 100, slip: 12, oil: 64 });
    const none = MD.decode('0F2550', { 0x4005: r(0x4005, [0xFF, 0xFF]), 0x4012: r(0x4012, [0x17, 0x80]), 0xDC47: r(0xDC47, [0xFF, 0x00]), 0x401B: r(0x401B, [0xFF]) });
    assert.strictEqual(none, null, 'every value marked none: nothing to show');
    const half = MD.decode('0F2550', { 0x4005: r(0x4005, [0, 41]), 0x4012: r(0x4012, [0x17, 0x80]), 0xDC47: r(0xDC47, [0xFF, 0x00]), 0x401B: r(0x401B, [0xFF]) });
    assert.ok(half.lock === 19 && half.target === null && half.oil === null && half.slip === null, JSON.stringify(half));
    assert.strictEqual(MD.decode('0F2550', { 0x4005: r(0x4005, [0, 0]) }).lock, 0, 'an open clutch is 0, not -1.5');
    assert.strictEqual(MD.decode('0F2550', {}), null, 'nothing answered: nothing to show');
    // GHAS10: DC4C Nm, 4012 x10 -10, 4007 x4 -100, 401B s8 x2
    assert.deepStrictEqual(MD.decode('0F1720', { 0xDC4C: r(0xDC4C, [0x01, 0xF4]), 0x4012: r(0x4012, [16]), 0x4007: r(0x4007, [30]), 0x401B: r(0x401B, [0xFB]) }),
        { state: null, running: null, lock: 500, target: 150, position: 20, slip: -10, oil: null });
    assert.strictEqual(MD.decode('0F1720', { 0xDC4C: r(0xDC4C, [0x0A, 0x00]) }), null, 'over 2500 Nm is no value');
    // the page: Fluids comes for a car with only the differential, and the card says its values
    assert.ok(M.pagesFor({ mdiff: true }).indexOf(5) >= 0);
    const VIEW = require(path.join(APP, 'view'));
    const S = DEMO.state(Date.now());
    S.demo = false; S.caps = Object.assign({}, M.ALL_CAPS, { mdiff: true });
    M.derive(S, {}, () => '');
    S.mdiff = { lock: 119, target: 150, slip: 12, oil: 64, running: true, state: 2 };
    const tc = textCanvas(), A = new Proxy({}, { get: () => () => {} });
    VIEW.draw(tc.cv, S, { page: 5, mode: 'main', values: {} }, A, 0);
    ['Lock now', '119', 'asks 150 Nm', 'Rear wheels apart', '12', '64'].forEach((s) => assert.ok(tc.texts.indexOf(s) >= 0, s + ' in ' + tc.texts.join(' | ')));
    S.mdiff = null;
    const tc2 = textCanvas();
    VIEW.draw(tc2.cv, S, { page: 5, mode: 'main', values: {} }, A, 0);
    assert.ok(tc2.texts.indexOf('Reading from the rear differential...') >= 0);
});
test('Gearbox page (T202): the demo automatic draws its oil, gear, shafts, clutch packs and bands; no reading yet says so', () => {
    const VIEW = require(path.join(APP, 'view'));
    const S = DEMO.state(Date.now(), E.demoCar('b58'));
    assert.ok(S.caps.zf && S.zf, 'the demo car has the gearbox page');
    assert.ok(M.pagesFor(S.caps, S).indexOf(M.ZF_PAGE) >= 0);
    M.derive(S, {}, () => '');
    const A = new Proxy({}, { get: () => () => {} });
    const tc = textCanvas();
    VIEW.draw(tc.cv, S, { page: M.ZF_PAGE, mode: 'main', values: {} }, A, 0);
    ['Normal', '6', 'lever in D', '1630', '-8', '412', 'locked', 'low', 'The gearbox oil temperature is normal.'].forEach((s) => assert.ok(tc.texts.indexOf(s) >= 0, s + ' in ' + tc.texts.join(' | ')));
    S.zf = null;
    const tc2 = textCanvas();
    VIEW.draw(tc2.cv, S, { page: M.ZF_PAGE, mode: 'main', values: {} }, A, 0);
    assert.ok(tc2.texts.indexOf('Reading from the gearbox...') >= 0);
});
test('Self check page (T497): a Check button before the first run, then twelve rows with their state words', () => {
    const VIEW = require(path.join(APP, 'view')), SC = require(path.join(APP, 'selfcheck'));
    const S = DEMO.state(Date.now());
    S.demo = false; S.caps = M.ALL_CAPS;
    M.derive(S, {}, () => '');
    const A = new Proxy({}, { get: () => () => {} });
    S.check = { rows: null, at: null, running: false };
    const tc = textCanvas();
    VIEW.draw(tc.cv, S, { page: M.SELFCHECK_PAGE, mode: 'main', values: {} }, A, 0);
    ['Check', 'Tap Check to run it.'].forEach((s) => assert.ok(tc.texts.indexOf(s) >= 0, s + ' in ' + tc.texts.join(' | ')));
    S.check = { rows: SC.rows({ link: { ok: true, value: true } }), at: Date.now(), running: false };
    const tc2 = textCanvas();
    VIEW.draw(tc2.cv, S, { page: M.SELFCHECK_PAGE, mode: 'main', values: {} }, A, 0);
    ['Check again', 'Internet uplink', 'Diagnostic link', 'Screen', 'OK', 'NOT CHECKED', 'open'].forEach((s) => assert.ok(tc2.texts.indexOf(s) >= 0, s + ' in ' + tc2.texts.join(' | ')));
});

(async () => {
    for (const t of tests) {
        n++;
        try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
    }
    console.log(n + ' tests, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
