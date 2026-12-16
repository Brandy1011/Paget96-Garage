// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * support.js - the car's last raw reply per field, for the hidden support sheet (T452, logview.js supportSheet).
 *
 *   support.seen(key, raw)   signals.js (each field's value as it came) and diag.js (each unit's UDS frame) call it;
 *                            only the reference and the time are kept, nothing is turned to text until the sheet shows
 *   support.list()           [{ key, at, raw }], the newest first; at most MAX keys (the oldest dropped)
 *   support.rawText(raw)     a value as short text: bytes as hex, an object as JSON, cut to 160 characters
 *   support.age(ms)          "3 s", "4 min", "2 h"
 *
 * Kept in memory only, never logged or written (no value logging, T261).
 */
const MAX = 80, TEXT_MAX = 160;
const seenMap = new Map();

function now() { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; }      // steady clock, ms

function seen(key, raw) {
    try {
        if (seenMap.has(key)) seenMap.delete(key);           // (to the end: the Map's order is the newest last)
        seenMap.set(key, { at: now(), raw });
        if (seenMap.size > MAX) seenMap.delete(seenMap.keys().next().value);
    } catch (e) { /* never in the way of a value */ }
}

function list() {
    const out = [];
    seenMap.forEach((v, k) => out.push({ key: k, at: v.at, raw: v.raw }));
    return out.reverse();
}

function hexOf(a) { return Array.prototype.map.call(a, (b) => (b < 16 ? '0' : '') + (b & 255).toString(16)).join(' '); }
function rawText(raw) {
    let s;
    try {
        if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) s = hexOf(raw);
        else if (Array.isArray(raw) && raw.every((x) => typeof x === 'number' && x >= 0 && x < 256 && x % 1 === 0)) s = hexOf(raw);
        else if (raw && typeof raw === 'object') s = JSON.stringify(raw, (k, v) => (v && v.type === 'Buffer' && Array.isArray(v.data) ? hexOf(v.data) : v));
        else s = String(raw);
    } catch (e) { s = '(' + (e && e.message || e) + ')'; }
    s = String(s);
    return s.length > TEXT_MAX ? s.slice(0, TEXT_MAX) + '...' : s;
}

function age(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 120 ? s + ' s' : s < 7200 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h';
}

module.exports = { seen, list, rawText, age, now, MAX, _clear: () => seenMap.clear() };
