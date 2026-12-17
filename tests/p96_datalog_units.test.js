// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog: Power, Pressure, Torque and Mixture as one set with Units (T221, T245, lib/units.js). Datalog lists the
// four rows; the screen converts with them; values stay hp worked out from Nm, bar, Nm and lambda inside.
//   node tests/p96_datalog_units.test.js
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const U = require(path.join(__dirname, '..', 'lib', 'units'));
const P = require(path.join(APP, 'pages'));
const { APP_ROWS } = require(path.join(APP, 'model'));

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.01, what + ': ' + a + ' is not ' + b);
const stub = (vals, v, o) => Object.assign({ v: v || {}, h1: {}, has: (k) => !!(v && k in v), setting: (k) => (k in vals ? vals[k] : null) }, o || {});

// the four rows are listed, so the choices show in Datalog's Settings
{
    const rows = APP_ROWS;
    const keys = rows.map((r) => r && r.key);
    [U.KEY, U.POWER_KEY, U.PRESS_KEY, U.TORQUE_KEY, U.MIX_KEY].forEach((k) => assert.ok(keys.indexOf(k) >= 0, k + ' is not listed'));
    console.log('ok   Units, Power, Pressure, Torque and Mixture are listed');
}
// power: hp from the dyno shown as kW when the driver picks kW, the other unit beside it
{
    const kw = P.units(stub({ units: 'metric', powerUnit: 'kw' }));
    near(kw.powerOfHp(100), 74.57, 'kW');
    assert.strictEqual(kw.powerU, 'kW');
    assert.strictEqual(kw.otherPower(100), '100 hp');
    const hp = P.units(stub({ units: 'metric', powerUnit: 'hp' }));
    near(hp.powerOfHp(100), 100, 'hp stays hp');
    assert.strictEqual(hp.otherPower(100), '75 kW');
    // Match speed: kW with km/h, hp with mph
    assert.strictEqual(P.units(stub({ units: 'metric', powerUnit: 'match' })).powerU, 'kW');
    assert.strictEqual(P.units(stub({ units: 'imperial', powerUnit: 'match' })).powerU, 'hp');
    assert.strictEqual(kw.powerOfHp(null), null, 'no value stays none');
    console.log('ok   power in the Power choice');
}
// torque and pressure: their own choices win over Units
{
    const u = P.units(stub({ units: 'metric', torqueUnit: 'lbft', pressUnit: 'kpa' }));
    near(u.torque(100), 73.7562, 'lb-ft');
    assert.strictEqual(u.torqueU, 'lb-ft');
    assert.strictEqual(u.otherTorque(100), '100 Nm');
    near(u.press(1.2), 120, 'kPa');
    assert.strictEqual(u.pressU, 'kPa');
    const t = P.tileSpec(stub({ units: 'metric', torqueUnit: 'lbft', pressUnit: 'psi' }, { torque: 400, rail: 200 }), 'torque');
    near(t.value, 295.02, 'torque tile');
    assert.strictEqual(t.unit, ' lb-ft');
    const r = P.tileSpec(stub({ units: 'metric', pressUnit: 'psi' }, { rail: 200 }), 'rail');
    near(r.value, 2900.76, 'fuel rail tile in psi');
    console.log('ok   torque and pressure in their own choices');
}
// mixture: lambda as before; AFR with the fuel's own ratio
{
    const l = P.tileSpec(stub({ units: 'metric' }, { lambda: 0.85 }), 'lambda');
    assert.strictEqual(l.value, 0.85, 'lambda by default');
    const petrol = P.units(stub({ mixUnit: 'afr' }));
    near(petrol.mix(1), 14.7, 'petrol');
    const e85 = P.units(stub({ mixUnit: 'afr' }, { ethanol: 85 }));
    near(e85.mix(1), 14.7 * 0.15 + 9.0 * 0.85, 'E85 from the engine');
    const diesel = P.units(stub({ mixUnit: 'afr' }, {}, { car: () => ({ diesel: true }) }));
    near(diesel.mix(1), 14.5, 'diesel');
    const a = P.tileSpec(stub({ mixUnit: 'afr' }, { lambda: 0.85 }), 'lambda');
    near(a.value, 12.495, 'AFR tile');
    assert.strictEqual(a.decimals, 1);
    assert.strictEqual(a.caption, 'air to fuel');
    console.log('ok   mixture as lambda or AFR');
}
console.log('p96_datalog_units: ok');
