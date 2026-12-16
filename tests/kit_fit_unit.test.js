// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * kit/tools/build.py fit_to_unit on a made up interface catalog: what the build leaves in the app's SOME/IP manifest
 * is what the Store's install check (mgu-store deploy/unit/mgu-deploy.js someipProblems) accepts. Members inherited
 * through "extends" count, an interface whose base the unit lacks goes whole, a getter, notifier or setter counts
 * only when set, and an interface with no instance map goes whole. Needs python3:
 *
 *   node tests/kit_fit_unit.test.js
 */
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let PY = null;
['python3', 'python'].some((p) => { try { cp.execFileSync(p, ['-c', 'pass'], { stdio: 'ignore' }); PY = p; return true; } catch (e) { return false; } });
if (!PY) { console.log('skip kit_fit_unit.test.js: no python'); process.exit(0); }

const catalog = {
    interfaces: {
        'x.Base': { fields: { baseField: { getter: true, notifier: true } }, methods: { ping: {} }, events: { tick: {} } },
        'x.Mid': { extends: 'x.Base', fields: { midField: { getter: 1, notifier: 0 } } },
        'x.Car': { extends: 'x.Mid', fields: { speed: { getter: true, notifier: true, setter: null }, gone: null }, methods: { reset: null } },
        'x.Orphan': { extends: 'x.NotHere', fields: { a: { getter: true } } },
        'x.NoInst': { fields: { b: { getter: true } } },
        'x.LoopA': { extends: 'x.LoopB', fields: { c: { getter: true } } },
        'x.LoopB': { extends: 'x.LoopA' },
    },
    instanceIDs: { 'x.Car': { Front: 1, Rear: 0 }, 'x.Orphan': { Front: 1 }, 'x.LoopA': { Front: 1 } },
};
const manifest = {
    proxies: {
        'x.Car': {
            instances: ['Front', 'Rear'],
            attributes: { speed: 'rsw', baseField: 'rs', midField: 'rs', gone: 'r', nowhere: 'r', any: '*' },
            methods: ['ping', 'reset'], broadcasts: ['tick'],
        },
        'x.Orphan': { instances: 'Front', attributes: { a: 'r' } },
        'x.NoInst': { instances: '*', attributes: { b: 'r' } },
        'x.LoopA': { instances: 'Front', attributes: { c: 'r' } },
    },
};
const spec = { signals: { 'x.Car': {}, 'x.Orphan': { _optional: 'the orphan card' }, 'x.NoInst': {}, 'x.LoopA': {} } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitunit-'));
const file = path.join(dir, 'someip-interfaces.json');
fs.writeFileSync(file, JSON.stringify(catalog));
const py = [
    'import json, sys',
    "sys.path.insert(0, 'kit/tools')",
    'from build import fit_to_unit',
    'a = json.loads(sys.argv[1])',
    'm = a["manifest"]',
    'missing = fit_to_unit(m, a["spec"], a["file"])',
    'print(json.dumps({"manifest": m, "missing": missing}))',
].join('\n');
let out;
try {
    out = JSON.parse(cp.execFileSync(PY, ['-c', py, JSON.stringify({ manifest, spec, file })], { cwd: ROOT }).toString());
} finally {
    fs.unlinkSync(file); fs.rmdirSync(dir);
}
const P = out.manifest.proxies;
const car = P['x.Car'];

// members inherited through extends (two levels) count; the old build saw only the interface's own
assert.strictEqual(car.attributes.baseField, 'rs', 'a field from the base of the base');
assert.deepStrictEqual(car.broadcasts, ['tick'], 'an event of the base');
assert.deepStrictEqual(car.methods, ['ping'], 'a method of the base kept, one whose entry is not set dropped');
// a getter, notifier or setter counts only when set
assert.strictEqual(car.attributes.speed, 'rs', 'setter null: no write');
assert.strictEqual(car.attributes.midField, 'r', 'notifier 0: no subscribe');
// a field whose entry is not set, or that is not there, goes; '*' stays for a field that is there only
assert.ok(!('gone' in car.attributes) && !('nowhere' in car.attributes) && !('any' in car.attributes));
// an instance whose id is 0 goes, as before
assert.deepStrictEqual(car.instances, ['Front']);
// a base the unit lacks: the interface goes whole (the Store would refuse the app), with the app's own reason
assert.ok(!('x.Orphan' in P));
assert.strictEqual(out.missing['x.Orphan: base interface x.NotHere'], 'the orphan card');
// no instance map: goes whole, also when any instance is asked for
assert.ok(!('x.NoInst' in P));
assert.strictEqual(out.missing['x.NoInst: instances'], 'these signals');
// a chain that runs in a circle ends at 20 deep as the Store's, which then refuses: goes whole
assert.ok(!('x.LoopA' in P));
assert.ok(Object.keys(out.missing).some((k) => /^x\.LoopA: base interface/.test(k)));
console.log('kit fit_to_unit: ok, ' + Object.keys(out.missing).length + ' things missing reported');

// "_find" (T461): the unit's own names for a field that differs per firmware, best pattern first, only with the
// access asked and there, at most max; nothing found is reported missing; a wrong rule stops the PC build
const cat2 = {
    interfaces: {
        'x.Pos': { fields: {
            latitudeWGS84: { getter: true, notifier: true }, longitudeWGS84: { getter: true, notifier: true },
            latitudeRaw: { getter: true, notifier: null }, latitudeAlt: { getter: 1, notifier: 1 }, altitude: { getter: true, notifier: true },
            longitudeOld: null, lat: { getter: true, notifier: true }, speed: { getter: true, notifier: true },
        } },
        'x.None': { fields: { other: { getter: true, notifier: true } } },
    },
    instanceIDs: { 'x.Pos': { 1: 1 }, 'x.None': { 1: 1 } },
};
const spec2 = { signals: {
    'x.Pos': { _optional: 'the position', speed: 'rs', _find: { names: ['latitude.*', 'longitude.*'], max: 2 } },
    'x.None': { _optional: 'the none card', _find: { names: ['nothing.*'] } },
} };
const py2 = [
    'import json, sys',
    "sys.path.insert(0, 'kit/tools')",
    'from build import fit_to_unit, manifest_for',
    'a = json.loads(sys.argv[1])',
    'm = manifest_for(json.loads(json.dumps(a["spec"])))',
    'found = {}',
    'missing = fit_to_unit(m, a["spec"], a["file"], found=found)',
    'bad = []',
    'for rule in ({"names": "lat"}, {"names": ["("]}, {"names": ["a"], "mode": "rw"}, {"names": ["a"], "max": 9}):',
    '    try:',
    '        manifest_for({"signals": {"x.Y": {"_find": rule}}})',
    '        bad.append(rule)',
    '    except SystemExit:',
    '        pass',
    'print(json.dumps({"p": m["proxies"], "found": found, "missing": missing, "bad": bad}))',
].join('\n');
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fitunit-'));
const file2 = path.join(dir2, 'someip-interfaces.json');
fs.writeFileSync(file2, JSON.stringify(cat2));
let o2;
try {
    o2 = JSON.parse(cp.execFileSync(PY, ['-c', py2, JSON.stringify({ spec: spec2, file: file2 })], { cwd: ROOT }).toString());
} finally {
    fs.unlinkSync(file2); fs.rmdirSync(dir2);
}
// the first pattern's names first (sorted), the raw one has no notifier; two at most, so no longitude
assert.deepStrictEqual(o2.found, { 'x.Pos': ['latitudeAlt', 'latitudeWGS84'] });
assert.deepStrictEqual(o2.p['x.Pos'].attributes, { speed: 'rs', latitudeAlt: 'rs', latitudeWGS84: 'rs' });
assert.ok(!('x.None' in o2.p), 'nothing found and nothing else asked: the interface goes');
assert.strictEqual(o2.missing['x.None: a field named like nothing.*'], 'the none card');
assert.deepStrictEqual(o2.bad, [], 'every wrong _find stops the build');
console.log('kit fit_to_unit _find: ok');
