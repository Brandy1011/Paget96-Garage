// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
// T177 (I118): Show an example puts a still sample on the glass for 10 s, standing only, and a press ends it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'p96_hud');
const EX = require(path.join(APP, 'example'));

let c = EX.exampleClock();
assert.strictEqual(c.step(0, null), false, 'off until pressed');
c.press(1000);
assert.strictEqual(c.step(1000, null), true, 'on after a press');
assert.strictEqual(c.left(1000), 10);
assert.strictEqual(c.step(1000 + EX.EXAMPLE_MS - 1, 0), true, 'standing keeps it');
assert.strictEqual(c.step(1000 + EX.EXAMPLE_MS, 0), false, 'ends after 10 s');
assert.strictEqual(c.left(1000 + EX.EXAMPLE_MS), 0);

c = EX.exampleClock(); c.press(0);
assert.strictEqual(c.step(500, 5), true, 'at 5 km/h it stays');
assert.strictEqual(c.step(600, 6), false, 'over 5 km/h it ends at once');
assert.strictEqual(c.step(700, 0), false, 'and stays off');

c = EX.exampleClock(); c.press(0); c.press(2000);
assert.strictEqual(c.step(2000, null), false, 'a second press ends it');
c.press(3000);
assert.strictEqual(c.step(3000, null), true, 'and a third starts it again');

const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
const pages = fs.readFileSync(path.join(APP, 'pages.js'), 'utf8');
assert.ok(/D\.frameAt\(3600, rev\(\)\)[^\n]*layout: 'turn'/.test(main), 'the demo numbers with the turn card, never the car');
assert.ok(/val\('hudOn'\) !== 'test' && example\.step/.test(main), 'Test pattern wins over the example');
assert.ok(/textAction\([^\n]*'Show an example', act\.example/.test(pages), 'Show an example on the HUD page');
assert.ok(/Show an example/.test(fs.readFileSync(path.join(APP, 'README.md'), 'utf8')), 'How to use names it');
console.log('hud_example: ok');
