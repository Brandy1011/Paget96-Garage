// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// Datalog's car fields (F230, T274): each mapped field against a known value, the no value codes never a number.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_datalog');
const { yaw, wheels, outside } = require(path.join(APP, 'carmap'));
const close = (a, b) => assert(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

// yaw: 0.005 deg/s a step from -163.84
close(yaw({ yawVelocityVehicle: 32768 }), 0);
close(yaw({ yawVelocityVehicle: 36768 }), 20);
close(yaw({ yawVelocityVehicle: 0 }), -163.84);
[65535, -1, NaN, '32768', undefined, null].forEach((x) => assert.strictEqual(yaw({ yawVelocityVehicle: x }), null, String(x)));
assert.strictEqual(yaw(null), null); assert.strictEqual(yaw({ temperatureExterior: 120 }), null, 'another field is not the yaw');
console.log('ok   yaw rate');

// outside air: 0.5 °C a step from -40
assert.strictEqual(outside({ temperatureExterior: 120 }), 20);
assert.strictEqual(outside({ temperatureExterior: 0 }), -40);
assert.strictEqual(outside({ temperatureExterior: 95 }), 7.5);
[255, -1, NaN, '120', undefined].forEach((x) => assert.strictEqual(outside({ temperatureExterior: x }), null, String(x)));
assert.strictEqual(outside(null), null); assert.strictEqual(outside({ yawVelocityVehicle: 120 }), null, 'another field is not the outside air');
console.log('ok   outside air');

// wheels: each corner from its own field (the front right with the car's small w), all four or none
const four = { actualValueRPMWheelFLH: 101, actualValueRPMwheelFRH: 102, actualValueRPMWheelRLH: 103, actualValueRPMWheelRRH: 104 };
assert.deepStrictEqual(wheels(four), { FL: 101, FR: 102, RL: 103, RR: 104 });
assert.deepStrictEqual(wheels(Object.assign({}, four, { actualValueRPMWheelFLH: 0 })).FL, 0, 'standing is 0, a value');
assert.strictEqual(wheels(Object.assign({}, four, { actualValueRPMWheelRRH: 65534 })), null);
assert.strictEqual(wheels(Object.assign({}, four, { actualValueRPMWheelRRH: 65535 })), null);
const capital = Object.assign({}, four); delete capital.actualValueRPMwheelFRH; capital.actualValueRPMWheelFRH = 102;
assert.strictEqual(wheels(capital), null, 'the front right comes only under the car\'s own name');
assert.strictEqual(wheels(null), null); assert.strictEqual(wheels(5), null);
console.log('ok   wheel speeds');

// main.js takes all three from here, none of them inline
const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
['CarMap.yaw(v)', 'CarMap.wheels(v)', 'CarMap.outside(v)'].forEach((s) => assert(src.indexOf(s) >= 0, s));
assert(!/raw \* 0\.005 - 163\.84|raw \* 0\.5 - 40/.test(src), 'no inline scale left in main.js');
console.log('ok   main.js maps through carmap.js');
