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
