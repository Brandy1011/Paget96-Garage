// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * "What Garage reads and what it may write or call", built from the apps' own manifests (I188): for every app each car
 * interface its app.json asks for, why (the app's own words in "_optional"), and whether it only reads or may also
 * write or call something (a field written "w", a method; a method such as sendTasuRequest can read as well as
 * change). Then the interfaces the kit adds to every app (kit/tools/build.py PLATFORM_PROXIES). The list is what the
 * head unit grants, so the table cannot drift from what ships.
 *
 *   node tools/data_table.js [--out <file.md>]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function short(iface) { return iface.split('.').slice(-1)[0]; }

/** One app's rows: [{ iface, why, reads, changes, required }] in its app.json's order. */
function rows(spec) {
    const sig = spec.signals || {};
    return Object.keys(sig).map((iface) => {
        const f = sig[iface] && typeof sig[iface] === 'object' ? sig[iface] : {};
        const attrs = Object.keys(f).filter((k) => k[0] !== '_');
        const writes = attrs.filter((k) => /w/.test(String(f[k])));
        const methods = Array.isArray(f._methods) ? f._methods : [];
        // "_find" (kit/tools/build.py find_rule): up to six more read only fields, named as the unit names them
        const find = f._find && Array.isArray(f._find.names) ? ['up to ' + (f._find.max || 6) + ' fields named like '
            + f._find.names.join(' or ') + ', as the unit names them'] : [];
        return {
            iface: iface,
            why: typeof f._optional === 'string' ? f._optional : '',
            required: typeof f._optional !== 'string',
            reads: attrs.filter((k) => writes.indexOf(k) < 0).concat(find),
            changes: writes.concat(methods),
        };
    });
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function appTable(spec) {
    const r = rows(spec);
    const out = ['## ' + spec.title + (spec.draft ? ' (in development)' : ''), '',
        '| Interface | Why the app asks | Reads | Writes or calls |', '| --- | --- | --- | --- |'];
    r.forEach((x) => out.push('| ' + [short(x.iface), x.why ? cell(x.why) : 'needed to run',
        x.reads.length ? cell(x.reads.join(', ')) : '', x.changes.length ? cell(x.changes.join(', ')) : ''].join(' | ') + ' |'));
    const changes = r.filter((x) => x.changes.length);
    out.push('', changes.length ? 'Writes or calls: ' + changes.map((x) => short(x.iface) + ' (' + x.changes.join(', ') + ')').join('; ') + '.'
        : 'Only reads: no field written, no method called.');
    return out.join('\n');
}

/** The interfaces kit/tools/build.py gives every app, from the build itself (python). */
function platform() {
    try {
        const py = 'import json, sys\nsys.path.insert(0, "kit/tools")\nimport build\nprint(json.dumps(build.PLATFORM_PROXIES))';
        for (const p of ['python3', 'python']) {
            try { return JSON.parse(execFileSync(p, ['-c', py], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n').pop()); } catch (e) { /* the next name */ }
        }
    } catch (e) { /* no python */ }
    return null;
}

function platformTable(proxies) {
    if (!proxies) return '## Every app\n\n(kit/tools/build.py could not be read: no python)';
    const out = ['## Every app', '', 'The kit adds these to every app, for the head unit to start, show and stop it. UserAccount',
        '(the BMW account\'s name and ids) is among them; no Garage app\'s own code reads it.', '',
        '| Interface | Fields | Methods | Broadcasts |', '| --- | --- | --- | --- |'];
    Object.keys(proxies).sort().forEach((k) => {
        const e = proxies[k] && typeof proxies[k] === 'object' ? proxies[k] : {};
        out.push('| ' + [short(k), cell(Object.keys(e.attributes || {}).join(', ')), cell((e.methods || []).join(', ')), cell((e.broadcasts || []).join(', '))].join(' | ') + ' |');
    });
    return out.join('\n');
}

function specs(root) {
    const dir = path.join(root || ROOT, 'apps');
    return fs.readdirSync(dir).sort().map((a) => path.join(dir, a, 'app.json')).filter((f) => fs.existsSync(f))
        .map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
}

function table(list, proxies) {
    return ['# What Garage reads, writes and calls', '',
        'Built from each app\'s app.json by tools/data_table.js: the head unit grants an app only what is listed here.',
        'Made again for every release with `node tools/data_table.js --out docs/DATA_TABLE.md`. The words in plain',
        'language are in [DATA.md](DATA.md).', '']
        .concat(list.map(appTable).join('\n\n'), '', platformTable(proxies), '').join('\n');
}

module.exports = { rows, appTable, table };

if (require.main === module) {
    const args = process.argv.slice(2), at = args.indexOf('--out');
    const md = table(specs(), platform());
    if (at >= 0 && args[at + 1]) fs.writeFileSync(args[at + 1], md); else process.stdout.write(md);
}
