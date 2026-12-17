// SPDX-License-Identifier: MIT
// Copyright (c) 2026 cauliflowermossgrape (Redline's kit/tools/test_redline_nav.js, idrive7-apps), MIT License.
// Adapted for Paget96 Garage's HUD app by Danijel Markov (Paget96), 2026.
'use strict';
// The HUD's directions, the data side (apps/p96_hud/nav.js, Redline's decoder and tracker): the decoder on the
// replies a G21 sent with CarPlay / Apple Maps (2026-11-09, street names already replaced by their length), the
// tracker's freshness and give-way rules on a driven clock, then the probe feeding Nav, and Nav's arrow names.
// Then the limiter (apps/p96_hud/limiter.js). Node 8 compatible.
//   node tests/p96_hud_nav.test.js
const fs = require('fs'), os = require('os'), path = require('path');
const Nav = require('../apps/p96_hud/nav');
const Limiter = require('../apps/p96_hud/limiter');

const tally = { checks: 0, fails: 0 };
const ok = (cond, msg) => { tally.checks++; if (!cond) { tally.fails++; console.log('FAIL ' + msg); } };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

// ---- the car's replies -------------------------------------------------------------------------------------------
const FIX = path.join(__dirname, 'fixtures', 'redline-nav-carplay-2026-11-09.txt');
const rows = fs.readFileSync(FIX, 'utf8').trim().split(/\r?\n/).map((l) => {   // CRLF in a Windows checkout
    const m = l.match(/^(\S+) nav: (\S+) (?:(\S+) )?= (.*)$/);
    return m ? { t: Date.parse(m[1]), src: m[2], field: m[3] || '', v: JSON.parse(m[4]) } : null;
}).filter((r) => r);
const replies = rows.filter((r) => r.src === 'events');
const laneRows = rows.filter((r) => r.field === 'currentLaneGuiding');
ok(replies.length === 149 && laneRows.length > 100, 'the fixture has the drive\'s replies (' + replies.length + ' events, ' + laneRows.length + ' lanes)');

// every reply decodes, its first event is a manoeuvre with a distance; the second (the turn after it) has none
const firsts = [], kinds = {};
replies.forEach((r, i) => {
    const d = Nav.decodeEvents(r.v);
    if (!d.ok) { ok(false, 'reply ' + i + ' decodes: ' + d.error); return; }
    ok(d.events.length === d.raw, 'reply ' + i + ': every event is a manoeuvre (' + d.events.length + '/' + d.raw + ')');
    const m = d.events[0];
    firsts.push(m);
    kinds[m.kind] = (kinds[m.kind] || 0) + 1;
    ok(m.dist && /^\d+(\.\d+)?$/.test(m.dist) && (m.unit === 'm' || m.unit === 'km'), 'reply ' + i + ': the next turn has a distance (' + m.dist + ' ' + m.unit + ')');
    ok(/^<\d+ chars>$/.test(m.road), 'reply ' + i + ': its description is the road (' + m.road + ')');
    if (d.events[1]) ok(d.events[1].dist === null && d.events[1].unit === null, 'reply ' + i + ': the turn after it, unit NONE: no distance');
});
eq(Object.keys(kinds).sort().map((k) => k + ' ' + kinds[k]), ['branch 41', 'destination 5', 'roundabout 13', 'turn 90'], 'the drive\'s next turns by kind');

// the first reply: left in 1 km
eq(Nav.decodeEvents(replies[0].v).events[0], { kind: 'turn', dir: 'LEFT', geom: null, exit: null, exitAngle: null, side: null, flag: null, stop: null, dist: '1', unit: 'km', uk: false, road: '<12 chars>', unreliable: false, dtd: 8985 },
    'first reply: a left turn in 1 km (rawDistance 1 isn\'t metres)');
// directions seen
const dirs = {};
firsts.filter((m) => m.kind === 'turn').forEach((m) => { dirs[m.dir] = true; });
eq(Object.keys(dirs).sort(), ['LEFT', 'RIGHT', 'STRAIGHT_ON'], 'turn directions seen');
// the motorway exit counted down from 4.7 km to metres
const exits = firsts.filter((m) => m.kind === 'branch');
ok(exits.every((m) => m.dir === 'BRANCH_LEFT'), 'the exit is BRANCH_LEFT');
ok(exits[0].dist === '5.1' && exits[0].unit === 'km' && exits.some((m) => m.dist === '4.7') && exits.some((m) => m.unit === 'm'), 'the exit counts down from 5.1 km into metres (' + exits[0].dist + ' ' + exits[0].unit + ')');
ok(Nav.metres(exits[0]) === 5100, '5.1 km is 5100 m');
// the roundabout: first exit at 307 degrees, island on the left
const rb = firsts.filter((m) => m.kind === 'roundabout')[0];
ok(rb.exit === 1 && rb.exitAngle === 307 && rb.side === 'left' && rb.dir === null, 'roundabout: exit 1 at 307, anticlockwise (' + Nav.describe(rb) + ')');
// arrival on the left
const dest = firsts.filter((m) => m.kind === 'destination')[0];
ok(dest.dir === 'LEFT', 'destination on the left');
// distances only ever count down for one turn (the same kind and direction in a row)
let rises = 0;
for (let i = 1; i < firsts.length; i++) {
    const a = firsts[i - 1], b = firsts[i];
    if (a.kind === b.kind && a.dir === b.dir && a.road === b.road && Nav.metres(b) > Nav.metres(a) + 150) rises++;
}
ok(rises <= 2, 'distances count down per turn (' + rises + ' rises)');
// metres() from the car's text
ok(Nav.metres({ dist: '1,234', unit: 'ft' }) === 1234 * 0.3048 && Nav.metres({ dist: '1,5', unit: 'km' }) === 1500, 'metres(): "1,234 ft" is thousands, "1,5 km" a decimal comma');
ok(Nav.metres({ dist: '450', unit: 'm' }) === 450 && Nav.metres({ dist: '0,5', unit: 'km' }) === 500 && Nav.metres({ dist: null, unit: null }) === null, 'metres() reads 450 m, 0,5 km, none');

// ---- lanes ---------------------------------------------------------------------------------------------------------
const lanes = laneRows.map((r) => Nav.decodeLanes(r.v));
ok(lanes.some((l) => l === null), 'rows: [] decode to no lanes');
const pats = {};
lanes.filter((l) => l).forEach((l) => { pats[l.lanes.map((x) => (x.hi ? '*' : '') + x.follow + (x.others.length ? '/' + x.others.join('+') : '')).join(' ') + ' rec' + l.rec] = true; });
eq(Object.keys(pats).sort(), [
    'NONE/LEFT *RIGHT/STRAIGHT_ON rec1',
    '*SLIGHT_LEFT NONE/STRAIGHT_ON NONE/STRAIGHT_ON rec0',
    '*STRAIGHT_ON *STRAIGHT_ON NONE/RIGHT rec1',
    '*STRAIGHT_ON NONE/RIGHT rec0',
    'NONE/STRAIGHT_ON *RIGHT/UTURN_RIGHT rec1',
].sort(), 'the drive\'s five lane pictures');
const three = lanes.filter((l) => l && l.lanes.length === 3 && l.lanes[2].others[0] === 'RIGHT')[0];
eq(three, { lanes: [{ follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'NONE' }, { follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [], hi: true, info: 'NONE' }, { follow: 'NONE', follows: [], others: ['RIGHT'], hi: false, info: 'NONE' }],
    rec: 1, markers: ['DASHED', 'DASHED', 'DASHED', 'DASHED'] }, '3 lanes: two straight on highlighted, the right one not');
// BMW's and the phone's lane lines are the same data
const phone = laneRows.filter((r) => r.src === 'phone'), bmw = laneRows.filter((r) => r.src === 'guidance');
ok(phone.every((p) => bmw.some((g) => JSON.stringify(g.v) === JSON.stringify(p.v))), 'the phone\'s lane rows are BMW\'s');

// ---- other shapes (not seen on the drive yet; the names are the service's) -------------------------------------
const fd = (d, u) => ({ distance: d, unit: u, rawDistance: 1 });
eq(Nav.decodeEvent({ alongMainRoad: { mainRoadDirection: 'LEFT', formattedDistance: fd('300', 'METER') } }).kind + Nav.decodeEvent({ alongMainRoad: { mainRoadDirection: 'LEFT', formattedDistance: fd('300', 'METER') } }).dir, 'keepLEFT', 'alongMainRoad: keep left');
eq(Nav.decodeEvent({ laneChange: { changeSide: 'RIGHT', formattedDistance: fd('200', 'METER') } }).kind, 'lanechange', 'laneChange');
eq(Nav.decodeEvent({ branch: { branchType: 'HIGHWAY_OUT_RIGHT', formattedDistance: fd('0.5', 'MILE_US') } }).unit, 'mi', 'miles');
eq(Nav.decodeEvent({ intersection: { direction: 'HARD_RIGHT', formattedDistance: fd('800', 'FEET') } }).unit, 'ft', 'feet');
eq(Nav.decodeEvent({ roundabout: { exitNumber: 3, exitAngle: -90, driveDirection: 'RIGHT', formattedDistance: fd('150', 'YARD') } }), { kind: 'roundabout', dir: null, geom: null, exit: 3, exitAngle: 270, side: 'right', flag: null, stop: null, dist: '150', unit: 'yd', uk: true, road: '', unreliable: false, dtd: null }, 'roundabout, left-hand traffic, angle wrapped');
eq(Nav.decodeEvent({ ferry: { formattedDistance: fd('2', 'KM') } }).kind, 'follow', 'an unknown kind with a distance: follow the route');
ok(Nav.decodeEvent({ pointOfInterest: { formattedDistance: fd('2', 'KM') } }) === null, 'a point of interest isn\'t a turn');
ok(Nav.decodeEvent({ laneGuiding: { lanes: [] } }) === null && Nav.decodeEvent(null) === null && Nav.decodeEvent({ a: {}, b: {} }) === null, 'not a manoeuvre: null');
ok(Nav.decodeEvent({ intersection: { direction: 'LEFT', formattedDistance: fd('', 'METER') } }).dist === null, 'an empty distance is none');
// replies that say nothing
eq(Nav.decodeEvents({ GuidanceEventListError: 'NOT_AVAILABLE' }), { ok: false, error: 'NOT_AVAILABLE', events: [], raw: 0, uids: [] }, 'an error reply');
eq(Nav.decodeEvents({ GuidanceEventListError: 'NO_ERROR', viewContent: [] }).error, 'no view', 'no view');
eq(Nav.decodeEvents({ GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [] }] }), { ok: true, error: null, events: [], raw: 0, uids: [] }, 'no events: ok, no turn');
ok(Nav.decodeEvents('x').ok === false && Nav.decodeEvents(null).ok === false, 'nonsense: not ok');
// enum values as numbers (another firmware): the turn still shows, with the number as its direction
ok(Nav.decodeEvent({ intersection: { direction: 2, formattedDistance: fd('100', 4) } }).dir === 'LEFT' && Nav.decodeEvent({ intersection: { direction: 2, formattedDistance: fd('100', 4) } }).unit === 'm', 'numeric enums: the catalog\'s numbers (direction 2 = LEFT, unit 4 = METER)');
// anything not a direction gives no arrow (the dot), never a guess (2026-11-09 bug review: these drew straight on)
ok(Nav.decodeEvent({ intersection: { formattedDistance: fd('100', 'METER') } }).dir === 'NONE', 'an intersection with no direction: NONE');
ok(Nav.decodeEvent({ intersection: { direction: 'WIGGLE', formattedDistance: fd('100', 'METER') } }).dir === 'NONE' && Nav.decodeEvent({ intersection: { direction: 42, formattedDistance: fd('100', 'METER') } }).dir === 'NONE', 'an unknown direction (name or number): NONE');
ok(Nav.decodeEvent({ branch: { formattedDistance: fd('100', 'METER') } }).dir === 'NONE', 'a branch with no type: NONE');
ok(Nav.decodeEvent({ roundabout: { exitNumber: 1, exitAngle: 90, driveDirection: 2, formattedDistance: fd('100', 'METER') } }).side === 'right', 'driveDirection 2 = RIGHT');
// F312: no driveDirection is right hand traffic (most countries), so an exit behind is a U-turn to the left
{
    const none = Nav.decodeEvent({ roundabout: { exitNumber: 4, exitAngle: 180, formattedDistance: fd('100', 'METER') } });
    ok(none.side === 'right' && Nav.arrowOf(none) === 'UTURN_LEFT', 'no traffic side: right, the U-turn to the left (' + none.side + ', ' + Nav.arrowOf(none) + ')');
    ok(Nav.decodeEvent({ roundabout: { exitNumber: 1, exitAngle: 90, driveDirection: 1, formattedDistance: fd('100', 'METER') } }).side === 'left', 'driveDirection 1 = LEFT kept');
}
ok(Nav.decodeLanes({ rows: [{ lanes: [{ directionToFollow: 5, otherDirections: [1, 99], isHighlighted: true, additionalLaneInfo: 9 }] }] }).lanes[0].follow === 'RIGHT' &&
    Nav.decodeLanes({ rows: [{ lanes: [{ directionToFollow: 5, otherDirections: [1, 99], isHighlighted: true, additionalLaneInfo: 9 }] }] }).lanes[0].others.join() === 'STRAIGHT_ON' &&
    Nav.decodeLanes({ rows: [{ lanes: [{ directionToFollow: 5, otherDirections: [1, 99], isHighlighted: true, additionalLaneInfo: 9 }] }] }).lanes[0].info === 'BLOCKED', 'lanes with numbers: 5 = RIGHT, 1 = STRAIGHT_ON, 99 dropped, info 9 = BLOCKED');
// the wrapped form ({ maneuver: { ... } }) and conclusiveDart
ok(Nav.decodeEvents({ viewContent: [{ eventsInView: [{ maneuver: { intersection: { direction: 'SLIGHT_LEFT', formattedDistance: fd('799', 'METER') } } }] }] }).events[0].dir === 'SLIGHT_LEFT', 'events wrapped in maneuver');
ok(Nav.decodeDart({ maneuver: { pointOfInterest: {} } }) === null && Nav.decodeDart({}) === null, 'CarPlay\'s empty conclusiveDart: nothing');
ok(Nav.decodeDart({ maneuver: { intersection: { direction: 'RIGHT', formattedDistance: fd('300', 'METER') } } }).dir === 'RIGHT', 'BMW\'s own conclusiveDart');
// the log line never carries the street
const named = Nav.decodeEvent({ intersection: { direction: 'LEFT', formattedDistance: fd('450', 'METER'), description: { elements: [{ text: 'Example' }, { text: 'Street' }] } } });
ok(named.road === 'Example Street' && Nav.describe(named) === 'turn LEFT 450 m <14 chars>', 'describe(): the road as its length (' + Nav.describe(named) + ')');
// road numbers as plates (T438): at the start of the road text, E-roads their own kind, the rest stays the name
eq(Nav.platesOf('A10 / E19 Berlin'), { plates: [{ num: 'A10', kind: 'road' }, { num: 'E19', kind: 'europe' }], name: 'Berlin' }, 'two numbers and a name');
eq(Nav.platesOf('s111 Amsterdam').plates.length, 1, 'a Dutch city route');
eq(Nav.platesOf('Hauptstrasse 12'), { plates: [], name: 'Hauptstrasse 12' }, 'a street with a house number has no plate');
eq(Nav.platesOf('Example Street').plates.length, 0, 'a name only');
eq(Nav.platesOf(null), { plates: [], name: '' }, 'no road');
// the plates in the country's colours (T438): from the map pack's country, E-roads stay green, unknown stays plain
{
    const de = Nav.platesIn(Nav.platesOf('A10 / E19 / B96 Berlin').plates, 'DE');
    eq(de.map((p) => p.color || p.kind), ['blue', 'europe', 'yellow'], 'Germany: A blue, E green, B yellow');
    eq(Nav.platesIn(Nav.platesOf('AP7').plates, 'ES')[0].color, 'blue', 'Spain: a two letter prefix');
    eq(Nav.platesIn(Nav.platesOf('M25').plates, 'gb')[0].color, 'blue', 'Britain, the code in any case');
    eq(Nav.platesIn(Nav.platesOf('A1').plates, 'RS')[0].color, undefined, 'a country not listed: the plain plate');
    eq(Nav.platesIn(Nav.platesOf('A1').plates, null)[0].color, undefined, 'no map pack: the plain plate');
    eq(Nav.platesIn(Nav.platesOf('A4').plates, 'US-CA')[0].color, undefined, 'a state code is read by its country');
    eq(Nav.platesIn(null, 'DE'), [], 'no plates');
}
{
    const HD = require('../apps/p96_hud/hud-draw'), { Canvas } = require('../kit/runtime/canvas');
    const c = new Canvas(HD.IW, HD.IH);
    HD.draw(c, { layout: 'turn', rpm: 2000, shift: 6000, redline: 6500, max: 7000, turn: { dir: 'LEFT', dist: '300', unit: 'm', road: 'A10 / E19 Berlin', plates: Nav.platesOf('A10 / E19 Berlin').plates, name: 'Berlin' } });
    ok(c.d.some((v, i) => i % 4 === 1 && v > 200), 'the plates drawn');
}

// ---- every kind in the car's catalog (GuidanceEventUnion, 22 members) -------------------------------------------
{
    const ev = (kind, body) => { const e = {}; e[kind] = Object.assign({ formattedDistance: fd('500', 'METER') }, body || {}); return e; };
    const TURNS = { intersection: 'turn', branch: 'branch', roundabout: 'roundabout', destinationManeuver: 'destination', laneChange: 'lanechange', alongMainRoad: 'keep', vehicleTransportation: 'transport' };
    const MEMBERS = ['pointOfInterest', 'intersection', 'tunnel', 'branch', 'roundabout', 'destinationManeuver', 'placeholderElement', 'laneGuiding', 'trafficEvent',
        'trafficFlowItem', 'routeSegmentItem', 'laneChange', 'tollgate', 'border', 'vehicleTransportation', 'passiveManeuver', 'speedLimitAssist', 'speedCamera',
        'speedSectionCamera', 'dangerousCurve', 'schoolZone', 'alongMainRoad'];
    MEMBERS.forEach((k) => {
        const m = Nav.decodeEvent(ev(k));
        if (TURNS[k]) ok(m && m.kind === TURNS[k], k + ': a manoeuvre (' + (m && m.kind) + ')');
        else ok(m === null && Nav.SKIP[k], k + ': not a turn, skipped');
    });
    // an info event ahead of the turn doesn't hide it
    const r = Nav.decodeEvents({ viewContent: [{ eventsInView: [ev('tunnel'), ev('tollgate', { tollGateType: 'TOLL_GATE' }), ev('placeholderElement', { type: 'LOADING_INDICATOR' }),
        ev('intersection', { direction: 'RIGHT', formattedDistance: fd('900', 'METER') })] }] });
    ok(r.events.length === 1 && r.events[0].dir === 'RIGHT' && r.events[0].dist === '900', 'a tunnel, a toll gate and a placeholder ahead: the turn after them is the next turn');
    // a kind newer than the catalog, with a distance: the dot, not a guess
    ok(Nav.decodeEvent(ev('hovercraft')).kind === 'follow', 'a kind newer than the catalog: follow the route');
    // detailedGeometry carried when it says something
    ok(Nav.decodeEvent(ev('branch', { branchType: 'HIGHWAY_OUT_RIGHT', detailedGeometry: 'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_LEFT' })).geom === 'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_LEFT', 'detailedGeometry kept');
    ok(Nav.decodeEvent(ev('intersection', { direction: 'LEFT', detailedGeometry: 'UNDEFINED' })).geom === null, 'UNDEFINED geometry: none');
    // stopovers, ferries, trains
    const stop = Nav.decodeEvent(ev('destinationManeuver', { position: 'RIGHT', isCheckeredFlag: false, stopOverNumber: 2 }));
    ok(stop.flag === false && stop.stop === 2 && /stopover 2/.test(Nav.describe(stop)), 'a stopover: no flag, its number (' + Nav.describe(stop) + ')');
    ok(Nav.decodeEvent(ev('destinationManeuver', { position: 'NOT_DIGITIZED', isCheckeredFlag: true, stopOverNumber: 0 })).dir === 'NOT_DIGITIZED', 'a destination off the map');
    ok(Nav.decodeEvent(ev('vehicleTransportation', { type: 'CAR_TRAIN' })).dir === 'CAR_TRAIN' && Nav.decodeEvent(ev('vehicleTransportation', { type: 'FERRY' })).dir === 'FERRY', 'ferry and car train');
    ok(Nav.decodeEvent(ev('intersection', { direction: 'NONE' })).dir === 'NONE', 'TurnDirection NONE kept (drawn as follow the route)');
    // the catalog itself, when it's here (reference/ is git-ignored: CI skips this)
    const CAT = path.join(__dirname, '..', '..', 'reference', 'someip-interfaces.json');
    if (fs.existsSync(CAT)) {
        const D = JSON.parse(fs.readFileSync(CAT, 'utf8')).datatypes, T = (n) => D['de.bmw.infotainment.navigation.GuidingTypes.' + n];
        eq(T('GuidanceEventUnion').members.map((x) => x.name).sort(), MEMBERS.slice().sort(), 'the catalog\'s union members are the ones checked');
        eq(Object.keys(T('DestinationPosition').items).sort(), ['CENTER', 'LEFT', 'NOT_DIGITIZED', 'RIGHT'], 'destination positions');
        eq(Object.keys(T('VehicleTransportationType').items).sort(), ['CAR_TRAIN', 'FERRY'], 'transport types');
    } else console.log('(the car\'s catalog is not here: its cross-check skipped)');
}

// ---- "then": the turn close behind the next one -------------------------------------------------------------------
{
    // the drive (CarPlay): a second turn with no distance; shown after a turn, not after a straight on (it may be
    // km on), and never the turn just made (2026-11-10 drive: a roundabout straight on, "then" a left / right)
    const two = replies.filter((r) => r.v.viewContent[0].eventsInView.length === 2);
    const T = Nav.Tracker();
    T.field('carplay', 'projectedGuidanceActive', true, 0);
    const shown = {};
    two.forEach((r) => {
        T.events(r.v, r.t); const v = T.view('route', r.t), e = Nav.decodeEvents(r.v).events;
        const key = e[0].kind + ' ' + (e[0].dir || e[0].exit) + ' > ' + e[1].kind + ' ' + (e[1].dir || '');
        shown[key] = (shown[key] || '') + (v.show && v.show.then ? 'y' : 'n');
    });
    const all = (k, c) => !!shown[k] && shown[k].split('').every((x) => x === c);
    ok(all('turn STRAIGHT_ON > turn RIGHT', 'n'), 'the drive, 07:27:33: straight on listed with the right just taken: no "then" (' + shown['turn STRAIGHT_ON > turn RIGHT'] + ')');
    ok(all('turn STRAIGHT_ON > branch BRANCH_LEFT', 'n'), 'the drive: straight on, the exit 5.1 km on: no "then"');
    ok(all('branch BRANCH_LEFT > turn RIGHT', 'y') && shown['branch BRANCH_LEFT > turn RIGHT'].length > 10, 'the drive: the motorway exit, then right: "then" every time');
    ok(all('roundabout 1 > destination LEFT', 'y'), 'the drive: the roundabout (exit 1, a turn), then the destination: "then"');
    ok(Nav.staleThen([3, 2]) && !Nav.staleThen([3, 4]) && !Nav.staleThen([3]) && !Nav.staleThen([null, 2]), 'an older second event is the turn just made');
    const nod = { kind: 'turn', dir: 'LEFT', dist: null, unit: null, dtd: 100, road: '' };
    ok(Nav.thenOf({ kind: 'roundabout', exit: 2, exitAngle: 10, dist: '300', unit: 'm', dtd: 100, road: '' }, nod) === null, 'a roundabout straight on (10 degrees), then a turn with no gap: no "then"');
    ok(Nav.thenOf({ kind: 'roundabout', exit: 1, exitAngle: 307, dist: '300', unit: 'm', dtd: 100, road: '' }, nod) !== null, 'a first roundabout exit (a turn), then a turn: "then"');
    const one = replies.filter((r) => r.v.viewContent[0].eventsInView.length === 1)[0];
    T.events(one.v, one.t);
    ok(T.view('route', one.t).show.then === null, 'one turn only: no "then"');
    const exitThenRight = two.map((r) => Nav.decodeEvents(r.v).events).filter((e) => e[0].kind === 'branch' && e[1].dir === 'RIGHT')[0];
    ok(exitThenRight && Nav.thenOf(exitThenRight[0], exitThenRight[1]).dir === 'RIGHT', 'the motorway exit, then right');
    ok(/then turn RIGHT$/.test(Nav.describe(Object.assign({}, exitThenRight[0], { lanes: null, then: Nav.thenOf(exitThenRight[0], exitThenRight[1]) }))), 'logged: "... then turn RIGHT"');
    // with distances (BMW's own navigation): only within THEN_M of the next turn
    const ev = (dir, d, dtd) => ({ kind: 'turn', dir: dir, dist: String(d), unit: 'm', dtd: dtd, road: '' });
    ok(Nav.thenOf(ev('RIGHT', 300, 5000), ev('LEFT', 350, 4950)).gap === 50, '50 m after: "then", 50 m (from the distances to the destination)');
    // from the turns' own rounded texts: close enough to decide, not exact enough to print (it wobbled 100 / 150 m)
    ok(Nav.thenOf(ev('RIGHT', 300, null), ev('LEFT', 420, null)) !== null && Nav.thenOf(ev('RIGHT', 300, null), ev('LEFT', 420, null)).gap === null, '120 m after (from the rounded texts): "then", no number');
    ok(Nav.thenOf(ev('RIGHT', 300, 5000), ev('RIGHT', 300, 5000)) === null, 'the same turn listed twice: no "then"');
    ok(Nav.thenOf(ev('RIGHT', 300, 5000), ev('LEFT', 700, 4600)) === null, '400 m after: no "then"');
    ok(Nav.thenOf(ev('RIGHT', 300, 5000), ev('LEFT', 300 + Nav.THEN_M, 5000 - Nav.THEN_M)) !== null, 'exactly ' + Nav.THEN_M + ' m: still "then"');
    ok(Nav.thenOf(ev('RIGHT', 300, null), { kind: 'turn', dir: 'LEFT', dist: '2', unit: 'km', dtd: null, road: '' }) === null, 'a later turn with a distance but no gap known: no "then"');
    ok(Nav.thenOf(ev('RIGHT', 300, 5000), { kind: 'follow', dir: 'x', dist: null, unit: null, dtd: null }) === null, 'an unknown kind after: no "then"');
}

// ---- F311: CarPlay with Google Maps lists "0 m straight on" just past a turn, then the real next turn ---------------
{
    const it = (dir, d, uid) => ({ intersection: Object.assign({ direction: dir, uid: uid }, d === null ? {} : { formattedDistance: fd(d, 'METER') }) });
    const view = (list) => ({ viewContent: [{ eventsInView: list }] });
    const T = Nav.Tracker();
    T.field('carplay', 'projectedGuidanceActive', true, 0);
    T.events(view([it('STRAIGHT_ON', '0', 5), it('LEFT', null, 6)]), 1000);
    const s = T.view('route', 1000).show;
    ok(s && s.dir === 'LEFT' && s.dist === null, 'the 0 m straight on is skipped, the left shown without a number (' + JSON.stringify(s && { dir: s.dir, dist: s.dist }) + ')');
    const E = (dir, d) => ({ kind: 'turn', dir: dir, dist: d, unit: d === null ? null : 'm', dtd: null, road: '' });
    ok(Nav.leadOf([E('STRAIGHT_ON', '5'), E('RIGHT', null)], [1, 2]) === 1, '5 m: skipped');
    ok(Nav.leadOf([E('STRAIGHT_ON', '6'), E('RIGHT', null)], [1, 2]) === 0, '6 m: a real straight on, kept');
    ok(Nav.leadOf([E('STRAIGHT_ON', '0'), E('RIGHT', null)], [3, 2]) === 0, 'the turn after it is the one just made: kept');
    ok(Nav.leadOf([E('STRAIGHT_ON', '0'), E('STRAIGHT_ON', null)], [1, 2]) === 0, 'two straight ons: kept');
    ok(Nav.leadOf([E('STRAIGHT_ON', '0')], [1]) === 0 && Nav.leadOf([E('LEFT', '0'), E('RIGHT', null)], [1, 2]) === 0, 'alone, or a real turn first: kept');
}

// ---- the tracker on a driven clock, asked as the HUD asks (every frame; here every 200 ms) ------------------------
/** view() every 200 ms from..to (as the HUD's tick does); the last answer. */
const drive = (T, from, to, mode) => { let v = null; for (let t = from; t <= to; t += 200) v = T.view(mode || 'route', t); return v; };
{
    // Redline started after a cancelled CarPlay route: CAR_PLAY still the provider, CarPlay says it isn't guiding
    const T = Nav.Tracker();
    T.field('guidance', 'guidingProvider', 'CAR_PLAY', 1000);
    T.field('carplay', 'projectedGuidanceActive', false, 1100);
    ok(!T.routing(), 'a CAR_PLAY provider left over, CarPlay not guiding: no route, the event list not asked');
    T.field('carplay', 'projectedGuidanceActive', true, 2000);
    ok(T.routing(), '... and a CarPlay route after it counts');
    // given way on a BMW route without readable turns, then CarPlay takes the route: giving way starts over
    const B = Nav.Tracker(), b0 = 5000000;
    B.field('guidance', 'guidanceState', 'ACTIVE', b0);
    ok(drive(B, b0, b0 + Nav.GIVE_WAY_MS + 2000).giveWay, 'BMW route, no readable turn: gave way');
    B.field('carplay', 'projectedGuidanceActive', true, b0 + 20000);
    B.field('guidance', 'guidingProvider', 'CAR_PLAY', b0 + 20050);
    ok(!B.view('route', b0 + 20100).giveWay, 'the route handed to CarPlay: not giving way any more (its turns may be readable)');
}
{
    const T = Nav.Tracker();
    const t0 = 1000000;
    ok(drive(T, t0, t0 + 1000).show === null && !T.view('route', t0 + 1000).giveWay, 'nothing running: nothing, no giving way');
    T.field('guidance', 'guidingProvider', 'CAR_PLAY', t0 + 1000);
    ok(T.routing() && !drive(T, t0 + 1000, t0 + 30000).giveWay, 'CarPlay as provider alone: routing, but never giving way on it (it may stay CAR_PLAY with no route)');
    T.field('carplay', 'projectedGuidanceActive', true, t0 + 30000);
    ok(!drive(T, t0 + 30000, t0 + 30000 + Nav.GIVE_WAY_MS - 200).giveWay, 'a route for certain, no turn yet: wait (the tach, no arrow) for ' + Nav.GIVE_WAY_MS + ' ms');
    T.events(replies[0].v, t0 + 40000, t0 + 39900);
    const v = drive(T, t0 + 40000, t0 + 40000);
    ok(v.show && v.show.kind === 'turn' && v.show.dist === '1' && !v.giveWay, 'a turn: shown');
    ok(T.view('off', t0 + 40200).show === null, 'Directions off: nothing');
    ok(drive(T, t0 + 40400, t0 + 40400, 'near').show === null, '"Near turns" at 1 km: not yet');
    T.events(replies.filter((r) => /"distance":"300","unit":"METER"/.test(JSON.stringify(r.v.viewContent[0].eventsInView[0])))[0].v, t0 + 41000, t0 + 40900);
    ok(drive(T, t0 + 40600, t0 + 41000, 'near').show !== null, '"Near turns" at 300 m: shown');
    ok(drive(T, t0 + 41000, t0 + 41000 + Nav.STALE_MS).show !== null, 'still fresh at ' + Nav.STALE_MS + ' ms');
    ok(drive(T, t0 + 41000 + Nav.STALE_MS, t0 + 41200 + Nav.STALE_MS).show === null, 'stale after ' + Nav.STALE_MS + ' ms: not shown (never a stale arrow)');
    // short gaps (a failed call, the 2 s back-off, a busy native queue) show the tach without an arrow, never blank
    ok(!drive(T, t0 + 41200 + Nav.STALE_MS, t0 + 41000 + Nav.GIVE_WAY_MS - 200).giveWay, 'up to ' + Nav.GIVE_WAY_MS + ' ms since the last turn: not giving way');
    // lanes stay with their turn; a new turn drops them; rows: [] clears them
    T.events(replies[0].v, t0 + 50000, t0 + 49900);
    T.field('guidance', 'currentLaneGuiding', laneRows[0].v, t0 + 50000);
    ok(drive(T, t0 + 49800, t0 + 50500).show.lanes.lanes.length === 3, 'lanes ride with the turn');
    T.events(replies[0].v, t0 + 54000, t0 + 53900);
    ok(drive(T, t0 + 50600, t0 + 54000).show.lanes !== null, 'lanes stay with their turn (the car may send them only when they change)');
    const other = replies.filter((r) => /"direction":"RIGHT"/.test(JSON.stringify(r.v.viewContent[0].eventsInView[0])))[0].v;
    T.events(other, t0 + 54200, t0 + 54100);
    ok(drive(T, t0 + 54200, t0 + 54200).show.lanes === null, 'a new turn (a reroute): the old turn\'s lanes are dropped at once');
    T.field('guidance', 'currentLaneGuiding', laneRows[0].v, t0 + 54400);
    ok(drive(T, t0 + 54400, t0 + 54400).show.lanes !== null, 'lanes sent after it: shown');
    T.field('guidance', 'currentLaneGuiding', { rows: [], carPositionLaneIndex: 255 }, t0 + 54600);
    ok(drive(T, t0 + 54600, t0 + 54600).show.lanes === null, 'rows: [] clears the lanes');
    // one lane source wins (F345): guidance sent a row this route, so a phone's row never replaces it, nor its empty row
    const oneLane = { rows: [{ lanes: [{ directionToFollow: 'LEFT', isHighlighted: true }] }] };
    T.field('guidance', 'currentLaneGuiding', laneRows[0].v, t0 + 54650);
    T.field('phone', 'currentLaneGuiding', oneLane, t0 + 54660);
    ok(drive(T, t0 + 54670, t0 + 54670).show.lanes.lanes.length === 3, 'a phone row does not win over guidance');
    T.field('phone', 'currentLaneGuiding', { rows: [] }, t0 + 54680);
    ok(drive(T, t0 + 54690, t0 + 54690).show.lanes.lanes.length === 3, 'a phone empty row does not clear guidance lanes');
    T.field('guidance', 'currentLaneGuiding', { rows: [] }, t0 + 54700);
    ok(drive(T, t0 + 54710, t0 + 54710).show.lanes === null, 'guidance empty row clears its own lanes');
    T.field('phone', 'currentLaneGuiding', oneLane, t0 + 54720);
    ok(drive(T, t0 + 54730, t0 + 54730).show.lanes === null, 'guidance keeps the lanes for this route: no phone row after it');
    {
        // a route where only the phone sends rows: they show, and its own empty row clears them
        const Q = Nav.Tracker();
        Q.field('guidance', 'guidanceState', 'ACTIVE', t0);
        Q.events(replies[0].v, t0 + 100, t0);
        Q.field('phone', 'currentLaneGuiding', oneLane, t0 + 100);
        ok(drive(Q, t0 + 200, t0 + 200).show.lanes.lanes.length === 1, 'phone rows show while guidance sends none');
        Q.field('phone', 'currentLaneGuiding', { rows: [] }, t0 + 300);
        ok(drive(Q, t0 + 400, t0 + 400).show.lanes === null, 'phone empty row clears its lanes');
    }
    // "Near turns": lanes always show
    T.events(replies[0].v, t0 + 55000, t0 + 54900);
    T.field('guidance', 'currentLaneGuiding', laneRows[0].v, t0 + 55000);
    ok(drive(T, t0 + 54800, t0 + 55000, 'near').show !== null, '"Near turns" far away but with lanes: shown');
    // a failed query doesn't clear a turn at once; it goes stale
    T.failed('timeout');
    ok(drive(T, t0 + 55200, t0 + 55400).show !== null && T.error() === 'timeout', 'a failed query: the turn stays until stale');
    // an error reply: the old turn goes stale, no new one
    T.events({ GuidanceEventListError: 'NOT_AVAILABLE' }, t0 + 55600, t0 + 55500);
    ok(drive(T, t0 + 55600, t0 + 55600).show.src === 'events' && T.error() === 'NOT_AVAILABLE', 'an error reply keeps the last turn until stale');
    // the route ends: nothing old comes back
    T.field('guidance', 'guidingProvider', 'NONE', t0 + 56000);
    T.field('carplay', 'projectedGuidanceActive', false, t0 + 56000);
    ok(!T.routing() && drive(T, t0 + 56000, t0 + 56400).show === null && !T.view('route', t0 + 56600).giveWay, 'the route ended: nothing, no giving way');
    // BMW's own navigation: conclusiveDart, fresh while its guidance is active (sent only when it changes)
    T.field('guidance', 'guidanceState', 'ACTIVE', t0 + 60000);
    T.field('guidance', 'conclusiveDart', { maneuver: { intersection: { direction: 'HARD_RIGHT', formattedDistance: fd('250', 'METER') } } }, t0 + 60000);
    const bm = drive(T, t0 + 60000, t0 + 60400).show;
    ok(bm && bm.src === 'dart' && bm.dir === 'HARD_RIGHT', 'BMW navigation: conclusiveDart shown');
    ok(drive(T, t0 + 60400, t0 + 90000).show.dir === 'HARD_RIGHT', 'standing at the lights 30 s (no new conclusiveDart): still shown, not given way');
    T.events(replies[0].v, t0 + 90200, t0 + 90100);
    ok(drive(T, t0 + 90200, t0 + 90200).show.src === 'events', 'the event list wins over conclusiveDart');
}

// ---- two phones: no telling whose route (the check from jaimeen77's Cluster Redline) -----------------------------
{
    const mk = (provider, cp, aa) => { const T = Nav.Tracker(); if (provider !== undefined) T.field('guidance', 'guidingProvider', provider, 0); if (cp) T.field('carplay', 'projectedGuidanceActive', true, 0); if (aa) T.field('androidauto', 'projectedGuidanceActive', true, 0); T.events(replies[0].v, 500, 400); return T; };
    const at = (T, t) => drive(T, 0, t || 1000);
    ok(at(mk('CAR_PLAY', true, false)).show !== null, 'CarPlay named, CarPlay guiding: shown');
    ok(at(mk('ANDROID_AUTO', false, true)).show !== null, 'Android Auto named, Android Auto guiding: shown');
    const both = at(mk('CAR_PLAY', true, true));
    ok(both.show === null && both.mismatch && !both.giveWay, 'both phones guiding: no arrow, no giving way (the tach stays)');
    ok(at(mk('CAR_PLAY', false, true)).mismatch === true, 'CarPlay named, only Android Auto guiding: no arrow');
    ok(at(mk('ANDROID_AUTO', true, false)).mismatch === true, 'Android Auto named, only CarPlay guiding: no arrow');
    ok(at(mk(2, false, true)).show !== null && at(mk(1, false, true)).mismatch === true, 'providers by number (1 CarPlay, 2 Android Auto)');
    ok(!drive(mk('CAR_PLAY', true, true), 0, 1000 + Nav.GIVE_WAY_MS + 5000).giveWay, 'two phones for longer than ' + Nav.GIVE_WAY_MS + ' ms: still not giving way');
    ok(at(mk(undefined, true, false)).show !== null, 'no provider sent, CarPlay guiding: shown');
}

// ---- F408: the route signals in the log, so a drive shows whether Google Maps over Android Auto says it guides ---
{
    const T = Nav.Tracker();
    eq(Nav.routeSaid(T.signals()), 'provider ?, CarPlay guiding no turns ?, Android Auto guiding no turns ?, sure no', 'nothing sent yet');
    T.field('guidance', 'guidingProvider', 2, 0);
    eq(Nav.routeSaid(T.signals()), 'provider ANDROID_AUTO, CarPlay guiding no turns ?, Android Auto guiding no turns ?, sure no', 'Android Auto named by number, its own flag not sent');
    T.field('androidauto', 'projectedGuidanceMetadataAvailable', true, 0);
    T.field('androidauto', 'projectedGuidanceActive', true, 0);
    eq(Nav.routeSaid(T.signals()), 'provider ANDROID_AUTO, CarPlay guiding no turns ?, Android Auto guiding yes turns yes, sure yes', 'Android Auto says it guides and sends turns');
    T.field('androidauto', 'available', false, 0);
    eq(Nav.routeSaid(T.signals()), 'provider ANDROID_AUTO, CarPlay guiding no turns ?, Android Auto guiding no turns ?, sure no', 'Android Auto gone: its flags with it');
}

// ---- giving way: rare, and for the route (the HUD slot: 3 s blank, then BMW's card until the route ends) ---------
{
    // (BMW's own navigation: a phone's route never gives way, below)
    const T = Nav.Tracker(), t0 = 2000000;
    T.field('guidance', 'guidanceState', 'ACTIVE', t0);
    ok(!drive(T, t0, t0 + Nav.GIVE_WAY_MS - 200).giveWay && drive(T, t0 + Nav.GIVE_WAY_MS - 200, t0 + Nav.GIVE_WAY_MS).giveWay, 'a BMW route, no readable turn for ' + Nav.GIVE_WAY_MS + ' ms: give way');
    // 2026-11-10, issue #91: Waze guiding over the phone, no turns Redline can read: BMW's card has none either, so the
    // tach stays (no arrow) rather than an empty HUD, for CarPlay and for Android Auto
    ['carplay', 'androidauto'].forEach((src) => {
        const W = Nav.Tracker(), wEmpty = { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [] }] };
        W.field(src, 'projectedGuidanceActive', true, 0);
        let gave = false;
        for (let t = 0; t < 90000; t += 1000) { W.events(wEmpty, t, t - 100); if (drive(W, t, t + 800).giveWay) gave = true; }
        ok(!gave && W.routing(), src + ' route, no readable turn for 90 s: never steps aside, the tach stays');
    });
    // turns coming back don't bring Redline back (the slot would be BMW's anyway): no flapping
    T.events(replies[0].v, t0 + 16000, t0 + 15900);
    ok(drive(T, t0 + 16000, t0 + 30000).giveWay, 'turns again: still out for the route (no flapping)');
    // one failed call every other second never gave way at all: a separate tracker
    const F = Nav.Tracker();
    F.field('guidance', 'guidanceState', 'ACTIVE', 0);
    let flaps = 0, prev = false;
    for (let t = 0; t < 120000; t += 200) {
        if (t % 2000 === 0 && t % 4000 !== 0) F.events(replies[0].v, t, t - 100);
        const g = F.view('route', t).giveWay;
        if (g !== prev) flaps++;
        prev = g;
    }
    ok(flaps === 0, 'every other call failing for 2 minutes: never gives way (' + flaps + ' changes)');
    // the route ends: back at once
    T.field('guidance', 'guidanceState', 'IDLE', t0 + 30200);
    ok(!drive(T, t0 + 30200, t0 + 30400).giveWay, 'the route ended: back');
    // a phone gone with its "guiding" flag left on (unplugged): after BACK_MS with nothing answering, back
    const U = Nav.Tracker();
    U.field('carplay', 'projectedGuidanceActive', true, 0);
    U.events(replies[0].v, 1000, 900);
    ok(!drive(U, 0, 1000 + Nav.BACK_MS + 400).giveWay, 'unplugged mid-route after its turns were read, the flag left on: the tach stays, no giving way');
    // a phone that guides without giving its turns (Waze): said after a while, not while its turns come
    const W = Nav.Tracker(), none = { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [] }] };
    ok(!W.mute(90000), 'no route: nothing to say');
    W.field('carplay', 'projectedGuidanceActive', true, 100000); W.events(none, 101000, 100900);
    ok(!W.mute(100000 + Nav.MUTE_MS - 1) && W.mute(100000 + Nav.MUTE_MS), 'the phone guides, no turn read: said');
    W.events(replies[0].v, 130000, 129900);
    ok(!W.mute(130500), 'a turn came: no longer');
    W.field('carplay', 'projectedGuidanceActive', false, 200000);
    ok(!W.mute(300000), 'the route ended');
    // F330: Waze guides with projectedGuidanceMetadataAvailable false, and the car's event list and lanes still hold
    // the last route's turns: none of them is shown, the page says why at once; a phone that hands turns again shows them
    ['carplay', 'androidauto'].forEach((src) => {
        const Z = Nav.Tracker();
        Z.field(src, 'projectedGuidanceActive', true, 0);
        Z.events(replies[0].v, 1000, 900);
        ok(drive(Z, 1000, 1400).show !== null, src + ': turns handed: shown');
        Z.field(src, 'projectedGuidanceMetadataAvailable', false, 2000);
        ok(drive(Z, 2000, 2400).show === null, src + ': the phone stops handing turns: the old arrow goes at once');
        Z.events(replies[0].v, 2600, 1900);
        Z.events(replies[0].v, 3000, 2900);
        Z.field('phone', 'currentLaneGuiding', null, 3000);
        ok(drive(Z, 3000, 9000).show === null, src + ': the old route still in the event list: never shown');
        ok(Z.mute(3000) && Z.routing(), src + ': said at once, the route still counts');
        Z.field(src, 'projectedGuidanceMetadataAvailable', true, 10000);
        Z.events(replies[0].v, 10500, 9900);
        ok(drive(Z, 10500, 10500).show === null, src + ': a reply asked before the turns came back: dropped');
        Z.events(replies[0].v, 11000, 10900);
        ok(drive(Z, 11000, 11200).show !== null && !Z.mute(11200), src + ': turns handed again: shown');
    });
    {
        // a car that never sends the flag: as before
        const N = Nav.Tracker();
        N.field('carplay', 'projectedGuidanceActive', true, 0);
        N.field('carplay', 'projectedGuidanceMetadataAvailable', null, 0);
        N.events(replies[0].v, 1000, 900);
        ok(drive(N, 1000, 1400).show !== null, 'no metadata flag sent: turns shown as before');
    }
    // never read (a route whose turns the event list doesn't give): gives way, back after BACK_MS of silence
    const U2 = Nav.Tracker(), empty = { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [] }] };
    U2.field('guidance', 'guidanceState', 'ACTIVE', 0);
    U2.events(empty, 1000, 900);
    ok(drive(U2, 0, 1000 + Nav.GIVE_WAY_MS).giveWay, 'no turn ever read: gives way after ' + Nav.GIVE_WAY_MS + ' ms');
    ok(!drive(U2, 1000 + Nav.GIVE_WAY_MS, 1000 + Nav.BACK_MS + 400).giveWay, 'nothing answered for ' + Nav.BACK_MS + ' ms: back (behind the BMW card if there is one)');
    // 2026-11-10: a U-turn in a cul-de-sac, Apple Maps working out the new route (empty lists, the route flag off and
    // on): Redline never gives way to the BMW "Calculating Route" card; the arrow comes back with the new turns
    const RR = Nav.Tracker();
    RR.field('carplay', 'projectedGuidanceActive', true, 0);
    RR.events(replies[0].v, 1000, 900);
    let gave = false;
    for (let t = 2000; t < 40000; t += 1000) {
        RR.events(empty, t, t - 100);
        if (t === 10000) RR.field('carplay', 'projectedGuidanceActive', false, t);
        if (t === 12000) RR.field('carplay', 'projectedGuidanceActive', true, t);
        if (drive(RR, t, t + 800).giveWay) gave = true;
    }
    ok(!gave, 'rerouting for 38 s (no turns, the flag off and on): never gives way');
    RR.events(replies[0].v, 40000, 39900);
    ok(drive(RR, 40000, 40400).show !== null, 'the new route turn: the arrow is back');
    // the source reported gone: its flag with it
    const G = Nav.Tracker();
    G.field('carplay', 'projectedGuidanceActive', true, 0);
    G.events(replies[0].v, 500, 400);
    G.field('carplay', 'available', false, 1000);
    ok(!G.routing() && drive(G, 1000, 2000).show === null, 'CarPlay reported not available: the route is over, no old arrow');
    // a cancel where the provider stays CAR_PLAY: the route ends when the "guiding" flag goes
    const C2 = Nav.Tracker();
    C2.field('guidance', 'guidingProvider', 'CAR_PLAY', 0);
    C2.field('carplay', 'projectedGuidanceActive', true, 0);
    C2.events(replies[0].v, 1000, 900);
    C2.field('carplay', 'projectedGuidanceActive', false, 2000);
    ok(drive(C2, 2000, 2400).show === null && C2.events(replies[0].v, 2500, 1900).stale, 'cancelled, provider still CAR_PLAY: no arrow, the reply in flight dropped');
    ok(!C2.routing(), 'and no route (no polling on the provider alone once a flag was seen)');
    // then BMW's own nav starts, the provider still CAR_PLAY: BMW's route, not CarPlay's (whose turns were read), so
    // with no readable turn Redline gives way to BMW's card (2026-11-10 review)
    C2.field('guidance', 'guidanceState', 'ACTIVE', 3000);
    ok(C2.routing() && drive(C2, 3000, 3000 + Nav.GIVE_WAY_MS + 400).giveWay, 'BMW nav after a cancelled CarPlay route (provider left CAR_PLAY): gives way to BMW’s card');
    // the HUD or the directions off for a while, then on: the count starts again (no give way on the first frame)
    const R = Nav.Tracker();
    R.field('carplay', 'projectedGuidanceActive', true, 0);
    R.events(replies[0].v, 1000, 900);
    drive(R, 0, 2000);
    ok(!drive(R, 60000, 61000).giveWay, 'directions back on after a minute off: not giving way at once');
    // an identical provider sent again (an availability bounce) doesn't drop the turn
    const P = Nav.Tracker();
    P.field('guidance', 'guidingProvider', 'CAR_PLAY', 0);
    P.field('carplay', 'projectedGuidanceActive', true, 0);
    P.events(replies[0].v, 1000, 900);
    P.field('guidance', 'guidingProvider', 'CAR_PLAY', 1200);
    ok(drive(P, 1000, 1400).show !== null, 'the same provider sent again: the arrow stays');
}

// ---- from the 2026-11-09 bug review ------------------------------------------------------------------------------
{
    const T = Nav.Tracker(), t0 = 5000000;
    T.field('carplay', 'projectedGuidanceActive', true, t0);
    T.events(replies[0].v, t0 + 1000, t0 + 900);
    // one reply with no turn in it (lane rows only) mustn't hide the HUD at once
    T.events(replies[0].v, t0 + 8000, t0 + 7900);
    T.events({ GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [{ laneGuiding: { lanes: [] } }] }] }, t0 + 9000, t0 + 8900);
    ok(!T.view('route', t0 + 9000).giveWay, 'a route running 9 s, one reply without a turn: not giving way at once');
    // a reply asked before the route ended lands after it: dropped, no old arrow
    T.field('carplay', 'projectedGuidanceActive', false, t0 + 20000);
    const late = T.events(replies[0].v, t0 + 20300, t0 + 19800);
    ok(late.stale && T.view('route', t0 + 20300).show === null, 'a reply asked before the route ended: dropped, no old arrow');
    // the same after the provider changes
    T.field('carplay', 'projectedGuidanceActive', true, t0 + 30000);
    T.events(replies[0].v, t0 + 30500, t0 + 30400);
    // the phone switched: Android Auto guiding, CarPlay stopped, BMW naming Android Auto
    T.field('androidauto', 'projectedGuidanceActive', true, t0 + 31000);
    T.field('carplay', 'projectedGuidanceActive', false, t0 + 31000);
    T.field('guidance', 'guidingProvider', 'ANDROID_AUTO', t0 + 31000);
    ok(T.events(replies[0].v, t0 + 31200, t0 + 30900).stale && T.view('route', t0 + 31200).show === null, 'a reply asked before the provider changed: dropped');
    ok(!T.events(replies[0].v, t0 + 32200, t0 + 31900).stale && T.view('route', t0 + 32200).show !== null, 'one asked after it: shown');
}

// ---- the drive replayed: what the HUD would have shown --------------------------------------------------------
{
    const T = Nav.Tracker();
    T.field('carplay', 'projectedGuidanceActive', true, replies[0].t - 1000);
    let shown = 0, gaps = 0;
    replies.forEach((r) => {
        T.events(r.v, r.t);
        const v = T.view('route', r.t + 500);
        if (v.show) shown++;
        if (v.giveWay) gaps++;
    });
    ok(shown === replies.length && gaps === 0, 'every reply of the drive shows a turn half a second later (' + shown + '/' + replies.length + ')');
}

// ---- the distance left from the phone's waypoints when it sends no turns (T439, I384) ------------------------------
{
    const wp = [{ formattedDistance: fd('3,2', 'KM') }, { isCheckeredFlag: true, formattedDistance: fd('12', 'KM') }, { formattedDistance: fd('20', 'KM') }];
    eq(Nav.decodeWaypoints(wp), { dist: '12', unit: 'km', uk: false }, 'the checkered flag entry');
    eq(Nav.decodeWaypoints({ waypoints: wp.slice(0, 1) }), { dist: '3,2', unit: 'km', uk: false }, 'else the last');
    eq(Nav.decodeWaypoints([]), null, 'none');
    eq(Nav.decodeWaypoints([{ formattedDistance: fd('', 'KM') }]), null, 'no number');
    const T = Nav.Tracker();
    T.field('phone', 'waypoints', wp, 0);
    eq(T.left(), null, 'no route: nothing');
    T.field('carplay', 'projectedGuidanceActive', true, 100);
    T.field('carplay', 'projectedGuidanceMetadataAvailable', false, 100);
    T.field('phone', 'waypoints', wp, 200);
    eq(T.left(), { dist: '12', unit: 'km', uk: false }, 'CarPlay guides without turns: the distance left');
    eq(T.view('route', 300).show, null, 'and no turn');
    T.field('carplay', 'projectedGuidanceActive', false, 400);
    eq(T.left(), null, 'the route ended: gone');

    // the arrival time beside it, from finalDestinationInfo with the zone check, only one read while no turns come
    const T10 = 10 * 3600, at = { travelTime: 1500, time: { invalid: false, hour: 10, minute: 25, seconds: 0 } };
    const n = new Nav.Nav({ signals: {} }, { info() {}, warn() {} }, { clock: () => T10 });
    n.T.field('carplay', 'projectedGuidanceActive', true, 1000);
    n.T.arrival(at, T10);
    eq(n.T.leftEta(), null, 'turns still come: not beside the distance left');
    n.T.field('carplay', 'projectedGuidanceMetadataAvailable', false, 1100);
    n.T.field('phone', 'waypoints', wp, 1200);
    eq(n.T.leftEta(), null, 'the read from before the turns stopped is gone');
    let v = n.view();
    ok(v && v.left && v.dist === '12' && v.eta === null, 'the distance left, no arrival yet (' + JSON.stringify(v) + ')');
    n.T.arrival(at, T10);
    v = n.view();
    ok(v && v.left && v.eta === '10:25', 'an arrival read while no turns come: beside it (' + JSON.stringify(v && v.eta) + ')');
    n.T.arrival(Object.assign({}, at, { time: { invalid: false, hour: 10, minute: 33, seconds: 0 } }), T10);
    eq(n.view().eta, null, 'the phone\'s time and the time left disagree: nothing');
    n.T.arrival(at, T10);
    n.T.field('carplay', 'projectedGuidanceActive', false, 1300);
    eq(n.T.leftEta(), null, 'the route ended: gone');
}

// ---- the probe feeds Nav (the app's API) -------------------------------------------------------------------------
const H = {};
let reply = replies[0].v;
const signals = {
    proxy: () => Promise.resolve({ fake: true }),
    call: () => Promise.resolve(reply),
    watch(iface, inst, handlers) { H[iface.split('.').pop()] = handlers; return Promise.resolve({ available: true, shutdown() {} }); },
};
const logged = [];
const log = { info: (m) => logged.push(m), warn: (m) => logged.push(m) };
const nav = new Nav.Nav({ signals: signals }, log);
nav.start();
ok(nav.view() === null && !nav.active(), 'no route yet: nothing to show');

// ---- Nav's arrow names (what hud-draw.js draws) --------------------------------------------------------------------
eq(Nav.arrowOf({ kind: 'turn', dir: 'SLIGHT_LEFT' }), 'SLIGHT_LEFT', 'a turn keeps its direction');
eq(Nav.arrowOf({ kind: 'turn', dir: 'NONE' }), 'STRAIGHT_ON', 'a turn with no direction: straight on');
eq(Nav.arrowOf({ kind: 'branch', dir: 'BRANCH_LEFT' }), 'SLIGHT_LEFT', 'an exit to the left: slight left');
eq(Nav.arrowOf({ kind: 'keep', dir: 'RIGHT' }), 'SLIGHT_RIGHT', 'keep right: slight right');
eq(Nav.arrowOf({ kind: 'roundabout', exitAngle: 307, side: 'left' }), 'LEFT', 'roundabout exit at 307 degrees: left');
eq(Nav.arrowOf({ kind: 'roundabout', exitAngle: 10, side: 'left' }), 'STRAIGHT_ON', 'roundabout exit at 10 degrees: straight on');
eq(Nav.arrowOf({ kind: 'roundabout', exitAngle: 90, side: 'left' }), 'RIGHT', 'roundabout exit at 90 degrees: right');
eq(Nav.arrowOf({ kind: 'destination', dir: 'LEFT' }), 'DESTINATION', 'the destination');

// ---- the arrival time on the turn card (I115): the phone's time only when it agrees with the car's clock ----------
// finalDestinationInfo as the car's catalog has it: travelTime the seconds left (all ones with no route), time the
// arrival as the phone gave it (CarPlay's may be UTC)
function arrive(travel, h, m, s, invalid) {
    return { delayTime: 4294967295, delayStatus: 0, travelTime: travel, timeOffset: { valid: false, timeZoneOffset: 0, daylightSavingOffset: 0 },
        date: { invalid: false, year: 2026, month: 12, day: 11 }, time: { invalid: invalid === true, hour: h, minute: m, seconds: s } };
}
{
    const T10 = 10 * 3600;      // the car's clock: 10:00:00
    eq(Nav.decodeArrival(arrive(4294967295, 0, 0, 0, true)), null, 'no route (all ones): no arrival');
    eq(Nav.decodeArrival(arrive(0, 10, 0, 0)), null, 'no time left: no arrival');
    eq(Nav.decodeArrival(arrive(4 * 86400 + 1, 10, 0, 0)), null, 'over 4 days left: no arrival');
    eq(Nav.decodeArrival(arrive(1500, 10, 25, 0, true)), { travel: 1500, at: null }, 'the phone\'s time marked invalid: time left only');
    eq(Nav.decodeArrival(arrive(1500, 24, 0, 0)), { travel: 1500, at: null }, 'hour 24: no phone time');
    eq(Nav.decodeArrival('x'), null, 'not a struct: no arrival');
    const A = (travel, h, m, s, invalid) => Nav.decodeArrival(arrive(travel, h, m, s, invalid));
    eq(Nav.arrivalOf(A(1500, 10, 25, 30), T10), '10:25', 'the phone\'s time 30 s off the car\'s clock plus 25 min: shown as the phone\'s');
    eq(Nav.arrivalOf(A(1500, 10, 27, 0), T10), '10:27', '2 min off: still the phone\'s');
    eq(Nav.arrivalOf(A(1500, 9, 25, 0), T10), '10:25', 'an hour off (CarPlay in UTC): the car\'s clock plus the time left');
    eq(Nav.arrivalOf(A(1500, 11, 10, 0), T10), '10:25', 'three quarter hours off (a half-hour zone and summer time): the car\'s clock plus the time left');
    eq(Nav.arrivalOf(A(1500, 10, 33, 0), T10), null, '8 min off: the two disagree, nothing shown');
    eq(Nav.arrivalOf(A(1500, 10, 25, 0), null), null, 'the car\'s clock unknown: nothing shown');
    eq(Nav.arrivalOf(A(1500, 10, 25, 0, true), T10), null, 'no phone time to check against: nothing shown');
    eq(Nav.arrivalOf(A(1200, 0, 10, 0), 23 * 3600 + 50 * 60), '00:10', 'across midnight: 23:50 plus 20 min is 00:10');
    eq(Nav.arrivalOf(A(1200, 23, 10, 0), 23 * 3600 + 50 * 60), '00:10', 'across midnight, the phone an hour behind: 00:10');

    // the tracker: only while a route runs and its turns are read; gone with the route
    const Tr = Nav.Tracker();
    Tr.field('carplay', 'projectedGuidanceActive', true, 1000);
    Tr.arrival(arrive(1500, 10, 25, 0), T10);
    eq(Tr.eta(), '10:25', 'CarPlay guiding: the arrival time');
    Tr.arrival(arrive(4294967295, 0, 0, 0, true), T10);
    eq(Tr.eta(), null, 'the car sends no route: gone');
    Tr.arrival(arrive(1500, 10, 25, 0), T10);
    Tr.field('carplay', 'projectedGuidanceMetadataAvailable', false, 2000);
    eq(Tr.eta(), null, 'the phone hands no turns (Waze): no arrival from an old route');
    Tr.field('carplay', 'projectedGuidanceMetadataAvailable', true, 3000);
    Tr.arrival(arrive(1500, 10, 25, 0), T10);
    Tr.field('carplay', 'projectedGuidanceActive', false, 4000);
    eq(Tr.eta(), null, 'the route ended: no arrival');
    Tr.field('carplay', 'projectedGuidanceActive', true, 5000);
    eq(Tr.eta(), null, 'a new route: the old arrival does not come back');
    Tr.arrival(arrive(1500, 10, 25, 0), T10);
    Tr.field('guidance', 'available', false, 6000);
    eq(Tr.eta(), null, 'the guidance service gone: no arrival');

    // on the card: Nav.view() carries it with the turn
    const n2 = new Nav.Nav({ signals: {} }, log, { clock: () => T10 });
    n2.T.field('carplay', 'projectedGuidanceActive', true, Nav.mono());
    n2.T.events(replies[0].v, Nav.mono());
    n2.T.arrival(arrive(1500, 10, 25, 0), T10);
    const v2 = n2.view();
    ok(v2 && v2.dir === 'LEFT' && v2.eta === '10:25', 'the turn card: left in 1 km, arriving 10:25 (' + JSON.stringify(v2 && v2.eta) + ')');
}

// ---- the limiter: learns the real rev limit from two plateaus, keeps the highest ---------------------------------
{
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-lim-'));
    const L = new Limiter({ dataDir: dataDir, log: { info() {}, warn() {}, error() {} } });
    let t = 0;
    // a pull: a fast climb into the cut, then the rpm bouncing on it, then off
    const pull = (top) => {
        for (let r = 3000; r < top; r += 120) { L.feed(t, { rpm: r, gear: 3, speed: 80, warm: true }, 4500, 8000); t += 50; }
        for (let k = 0; k < 16; k++) { L.feed(t, { rpm: top - (k % 2) * 60, gear: 3, speed: 90, warm: true }, 4500, 8000); t += 50; }
        L.feed(t, { rpm: 3000, gear: 4, speed: 90, warm: true }, 4500, 8000); t += 50;
    };
    pull(6520);
    ok(L.value() === null && L.waiting() === 6500, 'one plateau: waiting for a second (' + L.waiting() + ')');
    pull(6540);
    ok(L.value() === 6550, 'two plateaus within 100 rpm: learned (' + L.value() + ')');
    pull(6300);
    ok(L.value() === 6550, 'a lower plateau never lowers it');
    const again = new Limiter({ dataDir: dataDir, log: { info() {}, warn() {}, error() {} } });
    ok(again.value() === 6550, 'kept in limiter.json across a start');
    // a steady hold in gear with no fast climb before it is not the limiter
    const L2 = new Limiter({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-lim-')), log: { info() {}, warn() {}, error() {} } });
    let u = 0;
    for (let k = 0; k < 60; k++) { L2.feed(u, { rpm: 5000 + (k % 2) * 30, gear: 5, speed: 120, warm: true }, 4500, 8000); u += 50; }
    L2.feed(u, { rpm: 3000, gear: 5, speed: 120, warm: true }, 4500, 8000);
    ok(L2.value() === null && L2.waiting() === null, 'a steady hold is not a limiter');
    // a cold engine never counts
    const L3 = new Limiter({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'p96hud-lim-')), log: { info() {}, warn() {}, error() {} } });
    let w = 0;
    for (let r = 3000; r < 6500; r += 120) { L3.feed(w, { rpm: r, gear: 3, speed: 80, warm: false }, 4500, 8000); w += 50; }
    for (let k = 0; k < 16; k++) { L3.feed(w, { rpm: 6500, gear: 3, speed: 90, warm: false }, 4500, 8000); w += 50; }
    L3.feed(w, { rpm: 3000, gear: 4, speed: 90, warm: false }, 4500, 8000);
    ok(L3.waiting() === null, 'a cold engine never counts');
    L.forget();
    ok(L.value() === null, 'forget() forgets it');
}

setTimeout(() => {
    H.CarPlayManager.projectedGuidanceActive(true);
    H.Guidance.currentLaneGuiding(laneRows[0].v);
    setTimeout(() => {
        ok(logged.filter((m) => m === 'nav: route signals provider ?, CarPlay guiding yes turns ?, Android Auto guiding no turns ?, sure yes').length === 1,
            'CarPlay guiding: one route signals line (' + logged.filter((m) => /route signals/.test(m)).join(' | ') + ')');
        const v = nav.view();
        ok(nav.active(), 'CarPlay guiding: a route runs');
        ok(v && v.kind === 'turn' && v.dir === 'LEFT' && v.dist === '1' && v.unit === 'km' && v.lanes && v.lanes.lanes.length === 3 && v.eta === null,
            'probe -> tracker -> view(): left in 1 km with its lanes (' + JSON.stringify(v && { kind: v.kind, dir: v.dir, dist: v.dist, unit: v.unit }) + ')');
        reply = { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [{ intersection: { direction: 'RIGHT', formattedDistance: fd('50', 'METER'), description: { elements: [{ text: 'Example Street' }] } } }] }] };
        setTimeout(() => {
            const w = nav.view();
            ok(w && w.dir === 'RIGHT' && w.road === 'Example Street' && w.dist === '50' && w.unit === 'm', 'the next reply replaces the turn, with its street for the card');
            ok(!nav.giveWay(), 'a readable route: no giving way');
            // the arrival through the probe: this Nav has no car clock, so it is logged and never shown
            H.Guidance.finalDestinationInfo(arrive(1500, 10, 25, 0));
            ok(nav.view().eta === null && logged.indexOf('nav: arrival phone time, car clock unknown: not shown') >= 0,
                'an arrival with the car clock unknown: logged, not shown (' + logged.filter((m) => /arrival/.test(m)).join(' | ') + ')');
            nav.stop();
            console.log(tally.checks + ' checks, ' + tally.fails + ' failed');
            process.exit(tally.fails ? 1 : 0);
        }, 1300);
    }, 1300);
}, 100);
