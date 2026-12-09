#!/usr/bin/env node
/* Check the pinned vendor packages against the GitHub Advisory Database.

     node _scripts/vendor_audit.mjs DIR

   DIR holds a package.json of the versions in _data/vendor.json and its
   package-lock.json (the vendor audit workflow writes both). npm audit covers
   the whole dependency tree, which also stands for code a vendor file bundles.
   Dependencies listed in _notShipped are not in the file Toolkit publishes, so
   an advisory reached only through them is reported as a notice; any other
   advisory fails the run. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(process.argv[2] || '.');
const vendor = JSON.parse(readFileSync(join(root, '_data', 'vendor.json'), 'utf8'));
const notShipped = vendor._notShipped || {};
const pinned = Object.keys(vendor).filter((name) => !name.startsWith('_'));
const lock = JSON.parse(readFileSync(join(directory, 'package-lock.json'), 'utf8')).packages;

// Node's lookup: the nearest node_modules/<name> walking up from a package.
function locate(from, name) {
  let base = from;
  for (;;) {
    const candidate = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (lock[candidate]) return candidate;
    if (!base) return null;
    const index = base.lastIndexOf('/node_modules/');
    base = index === -1 ? '' : base.slice(0, index);
  }
}

const shipped = new Set();
for (const name of pinned) {
  const start = locate('', name);
  if (!start) throw new Error(`${name} is not in the lockfile.`);
  const queue = [start];
  const seen = new Set(queue);
  while (queue.length) {
    const path = queue.shift();
    shipped.add(path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length));
    const entry = lock[path];
    for (const dependency of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      if (path === start && (notShipped[name] || []).includes(dependency)) continue;
      const next = locate(path, dependency);
      if (next && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
}

let report;
try {
  report = execFileSync('npm', ['audit', '--json'], { cwd: directory, encoding: 'utf8' });
} catch (error) {
  // npm audit exits with 1 when it finds anything; the JSON is still on stdout.
  report = error.stdout;
}
// npm lists a package with its own advisories (objects in "via") and every
// package that depends on one (names in "via"). Only the first kind can fail:
// a shipped dependency with an advisory is listed under its own name.
const vulnerabilities = Object.values(JSON.parse(report).vulnerabilities || {});
const advisories = (item) => item.via.filter((via) => typeof via === 'object');
const failing = vulnerabilities.filter((item) => shipped.has(item.name) && advisories(item).length);
for (const item of vulnerabilities.filter((entry) => !failing.includes(entry))) {
  const reason = shipped.has(item.name)
    ? `has no advisory of its own, only through ${item.via.join(', ')}, which it does not ship`
    : 'is only used outside the published vendor files';
  console.log(`::notice::${item.name} (${item.severity}) ${reason}; not counted.`);
}
for (const item of failing) {
  console.log(`::error::${item.name} (${item.severity}) ${advisories(item).map((via) => `${via.title} ${via.url}`).join('; ')}`);
}
if (failing.length) process.exit(1);
console.log(`No advisories for the ${pinned.length} pinned packages or the code they ship (${shipped.size} packages checked).`);
