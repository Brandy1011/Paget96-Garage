// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's head unit address for SSH users (T551, Q62): the unit's own IPv4 addresses with their interface, as the
 * system lists them, loopback left out, at most three, never throws; shown on the Share page only and never in the
 * report or its QR code. Plain node, Node 8 compatible:
 *
 *   node tests/p96_health_netip.test.js
 */
const assert = require('assert');
const path = require('path');
const N = require(path.join(__dirname, '..', 'apps', 'p96_health', 'netip'));
const M = require(path.join(__dirname, '..', 'apps', 'p96_health', 'model'));

let n = 0, failed = 0;
function t(name, fn) {
    n++;
    try { fn(); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}

const v4 = (address, internal) => ({ address: address, family: 'IPv4', internal: !!internal, netmask: '255.255.255.0' });
const v6 = (address) => ({ address: address, family: 'IPv6', internal: false, netmask: 'ffff:ffff:ffff:ffff::' });

t('the unit\'s IPv4 addresses with their interface, in the order the system lists them', () => {
    const l = N.list({ lo: [v4('127.0.0.1', true)], eth0: [v4('160.48.199.16'), v6('fe80::1')], wlan0: [v4('192.168.43.20')] });
    assert.deepStrictEqual(l, [{ name: 'eth0', address: '160.48.199.16', mask: '255.255.255.0', bits: 24 }, { name: 'wlan0', address: '192.168.43.20', mask: '255.255.255.0', bits: 24 }]);
    assert.strictEqual(N.line(l), 'Head unit IP for SSH: eth0 160.48.199.16, wlan0 192.168.43.20');
});

t('loopback, IPv6 only, 0.0.0.0 and a malformed address are left out', () => {
    assert.deepStrictEqual(N.list({ lo: [v4('127.0.0.1', false)], x: [v4('0.0.0.0'), v4('300.1.1.1'), v4('1.2.3')], y: [v6('2001:db8::1')] }), []);
});

t('Node 12 style family numbers count too', () => {
    assert.deepStrictEqual(N.list({ wlan0: [{ address: '10.0.0.5', family: 4, internal: false }] }), [{ name: 'wlan0', address: '10.0.0.5', mask: null, bits: null }]);
});

t('at most three addresses and no address twice', () => {
    const l = N.list({ a: [v4('10.0.0.1'), v4('10.0.0.1')], b: [v4('10.0.0.2')], c: [v4('10.0.0.3')], d: [v4('10.0.0.4')] });
    assert.strictEqual(l.length, N.MAX);
    assert.deepStrictEqual(l.map((o) => o.address), ['10.0.0.1', '10.0.0.2', '10.0.0.3']);
});

t('an interface name that is not a plain Linux name is not drawn', () => {
    assert.deepStrictEqual(N.list({ 'bad name\n': [v4('10.0.0.1')], wlan0: [v4('10.0.0.2')] }), [{ name: 'wlan0', address: '10.0.0.2', mask: '255.255.255.0', bits: 24 }]);
});

t('nothing listed or nonsense given: an empty list and no line, never a throw', () => {
    [{}, 'x', 42, { eth0: null }, { eth0: [null, {}] }].forEach((x) => {
        assert.deepStrictEqual(N.list(x), []);
    });
    assert.strictEqual(N.line([]), '');
    assert.strictEqual(N.line(null), '');
    assert.strictEqual(N.line(undefined), '');
});

t('without a stand-in it asks the system and still gives a list', () => {
    const l = N.list();
    assert.ok(Array.isArray(l) && l.length <= N.MAX);
    l.forEach((o) => assert.ok(!/^127\./.test(o.address)));
});

t('the report never carries the address, even when the state has one', () => {
    const text = M.report({ at: Date.UTC(2026, 11, 11), km: 1000, units: 'metric', score: { value: 90, word: 'Good' }, faults: [],
        ip: [{ name: 'wlan0', address: '192.168.43.20' }] });
    assert.ok(!/192\.168\.43\.20|SSH/.test(text), text);
});

t('the devices on its network come from the kernel table: complete entries on our interfaces only (T194)', () => {
    const own = N.list({ eth0: [v4('160.48.199.16')] });
    const arp = ['IP address       HW type     Flags       HW address            Mask     Device',
        '160.48.199.20    0x1         0x2         aa:bb:cc:dd:ee:ff     *        eth0',
        '160.48.199.30    0x1         0x0         00:00:00:00:00:00     *        eth0',
        '160.48.199.16    0x1         0x2         aa:bb:cc:dd:ee:01     *        eth0',
        '10.0.0.1         0x1         0x2         aa:bb:cc:dd:ee:02     *        wlan9',
        'nonsense'].join('\n');
    const nb = N.neighbours(arp, own);
    assert.deepStrictEqual(nb, [{ name: 'eth0', address: '160.48.199.20' }]);
    assert.strictEqual(N.seenLine(nb), 'On its network: 160.48.199.20 (eth0)');
    assert.ok(!/aa:bb/.test(JSON.stringify(nb)), 'never a hardware address');
    assert.deepStrictEqual(N.neighbours('', own), []);
    assert.deepStrictEqual(N.neighbours(null, null), []);
    assert.strictEqual(N.seenLine([]), '');
    assert.strictEqual(typeof N.readArp(), 'string');
});

t('the range and mask a laptop needs, from the unit\'s own address and mask (T194)', () => {
    assert.strictEqual(N.joinLine(N.list({ eth0: [v4('160.48.199.16')] })), 'A laptop on eth0: a free address in 160.48.199.0/24, mask 255.255.255.0');
    const ll = N.list({ eth0: [{ address: '169.254.12.7', family: 'IPv4', internal: false, netmask: '255.255.0.0' }] });
    assert.strictEqual(N.joinLine(ll), 'A laptop on eth0: a free address in 169.254.0.0/16, mask 255.255.0.0');
    assert.strictEqual(N.joinLine([{ name: 'eth0', address: '10.0.0.5', mask: null, bits: null }]), '');
    assert.strictEqual(N.joinLine(null), '');
    assert.strictEqual(N.maskBits('255.0.255.0'), null);
    assert.strictEqual(N.maskBits('255.255.255.252'), 30);
});

console.log(n - failed + '/' + n + ' passed');
if (failed) process.exit(1);
