// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// F111: a signal an app listens to reaches it only when its app.json "signals" lists the interface and the field: the
// installer builds the app's SOME/IP set from that list alone, and a field left out never arrives on the car (Datalog's
// sideways g, steering wheel, accelerator and boost from lib/bus.js stood at -- or "not on this car"). For every app:
// what it asks lib/bus.js (Bus.start) and the kit's Car (new Car) for is listed.
//   node tests/signals.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const Bus = require(path.join(ROOT, 'lib', 'bus'));
const CarMod = require(path.join(ROOT, 'kit', 'runtime', 'car'));
const Car = CarMod.Car || CarMod;
const Sleep = require(path.join(ROOT, 'kit', 'runtime', 'sleep'));

/**
 * The interfaces and fields an app's own code watches: ctx.signals.watch('<iface>', '1', { field: ... }) and the
 * [IFACE, { field: ... }] lists the apps hand to watch(). Interface names from string literals or the file's
 * const NAME = 'de.bmw...' lines. Read from the source, so a list built another way is not seen.
 */
function watched(src) {
    const consts = {};
    src.replace(/const\s+([^;]*?);/g, (all, body) => { body.replace(/(\w+)\s*=\s*'(de\.bmw\.[\w.]+|com\.harman\.[\w.]+)'/g, (a, k, v) => { consts[k] = v; }); return all; });
    const out = [];
    const re = /(?:watch\(\s*|\[\s*)('(?:de\.bmw|com\.harman)\.[\w.]+'|[A-Z][A-Z0-9_]*)\s*,\s*(?:'[^']*'\s*,\s*)?\{/g;
    let m;
    while ((m = re.exec(src))) {
        const iface = m[1][0] === "'" ? m[1].slice(1, -1) : consts[m[1]];
        if (!iface) continue;
        let i = re.lastIndex, depth = 1;
        const start = i, keys = [];
        for (; i < src.length && depth > 0; i++) {
            const ch = src[i];
            if (ch === '{' || ch === '(' || ch === '[') depth++;
            else if (ch === '}' || ch === ')' || ch === ']') depth--;
        }
        const body = src.slice(start, i - 1);
        // the top-level keys only: strip nested brackets first
        let flat = '', d = 0;
        for (const ch of body) { if ('{(['.indexOf(ch) >= 0) d++; if (d === 0) flat += ch; if ('})]'.indexOf(ch) >= 0) d--; }
        flat.replace(/(?:^|,)\s*(?:\/\/[^\n]*\n\s*)*(\w+)\s*:/g, (a, k) => { keys.push(k); return a; });
        keys.forEach((k) => out.push([iface, k]));
    }
    return out;
}

// Issues 3 and 12: iDrive 8 refuses a whole app when one field is asked for in a way its unit does not have, and nothing
// there takes it out of the list first. The accelerator and the navigation's position are sent by the car by themselves,
// so they are only listened to ("s"), never read ("r" needs a getter).
const EVENTS_ONLY = [['de.bmw.powertrain.AcceleratorPedal', 'AngleAcceleratorPedal'], ['de.bmw.infotainment.navigation.positioning.Positioning', 'currentLocation']];
fs.readdirSync(path.join(ROOT, 'apps')).forEach((app) => {
    const f = path.join(ROOT, 'apps', app, 'app.json');
    if (!fs.existsSync(f)) return;
    const signals = JSON.parse(fs.readFileSync(f, 'utf8')).signals || {};
    EVENTS_ONLY.forEach(([iface, field]) => { if (signals[iface]) assert.strictEqual(signals[iface][field], 's', app + ': ' + field + ' is only listened to'); });
});

let failed = 0, n = 0;
const listed = (spec, iface, field) => {
    const s = (spec.signals || {})[iface];
    return !!(s && (s === '*' || (typeof s === 'object' && Object.prototype.hasOwnProperty.call(s, field))));
};
const arr = (src) => { try { return eval(src); } catch (e) { return null; } };   // a literal list from the source
fs.readdirSync(path.join(ROOT, 'apps')).forEach((app) => {
    const dir = path.join(ROOT, 'apps', app), main = path.join(dir, 'main.js');
    if (!fs.existsSync(main)) return;
    const src = fs.readFileSync(main, 'utf8'), spec = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8'));
    const need = [];
    const b = /Bus\.start\([^,]+,[^,]+,\s*(\[[^\]]*\])/.exec(src);
    if (b) {
        const ids = arr(b[1]) || [];
        ids.forEach((id) => { const s = Bus.SIGNALS[id]; if (s) [s[1]].concat(s[4] || []).forEach((f) => need.push([s[0], f, 'lib/bus.js ' + id])); });
        // boost comes in the car's own pressure unit (lib/bus.js reads Vehicle statusNewCurrentUnitsStatusExt)
        if (ids.indexOf('boost') >= 0) need.push(['de.bmw.infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', 'lib/bus.js boost unit']);
    }
    const c = /new Car\([^,]+,\s*(\[[^\]]*\])/.exec(src);
    if (c) (arr(c[1]) || []).forEach((g) => { const s = Car.SIGNALS[g]; if (s) s.slice(1).forEach((f) => need.push([s[0], f, 'Car ' + g])); });
    fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).forEach((f) => {
        watched(fs.readFileSync(path.join(dir, f), 'utf8')).forEach((q) => need.push([q[0], q[1], f + ' watches']));
    });
    // a diagnostic link lets a parked car sleep only when the app hears that it is parked (kit/runtime/sleep.js)
    const all = fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join(' ');
    if (/(?:require|kit)\((?:'\.\/kit\/|')(?:readonly-)?diag'\)/.test(all)) need.push(['com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', '_methods', 'its diagnostic link']);
    if ((spec.signals || {})['com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu']) Sleep.FIELDS.forEach((f) => need.push([Sleep.IFACE, f, 'kit/sleep.js']));
    need.forEach((q) => {
        n++;
        if (!listed(spec, q[0], q[1])) { failed++; console.log('FAIL ' + app + ': ' + q[2] + ' needs ' + q[0].split('.').pop() + '.' + q[1] + ' in app.json signals'); }
    });
});
console.log(failed ? failed + ' of ' + n + ' missing' : 'ok   every signal an app asks lib/bus.js and Car for is in its app.json (' + n + ')');
process.exit(failed ? 1 : 0);
