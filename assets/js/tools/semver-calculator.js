/* Toolkit: assets/js/tools/semver-calculator.js
   Semantic Versioning 2.0.0 with npm's range rules (node-semver): which
   versions a range such as ^1.2.0 || ~2.1 accepts, how two versions compare
   and what the next versions are. Ranges are rewritten into plain
   comparators so the page can show what they mean. Pre-releases match a
   range only when a comparator names the same major.minor.patch with a
   pre-release, as npm does, unless "Include pre-releases" is on. */
(function initSemverCalculator() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Versions */

  const NUMBER = '0|[1-9]\\d*';
  const IDENT = `(?:${NUMBER}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
  const VERSION = new RegExp(`^[v=\\s]*(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})(?:-(${IDENT}(?:\\.${IDENT})*))?(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`);

  // Version → { major, minor, patch (BigInt), prerelease: [string|BigInt], build: [string] } or null.
  function parse(text) {
    const match = VERSION.exec(String(text).trim());
    if (!match) return null;
    return {
      major: BigInt(match[1]), minor: BigInt(match[2]), patch: BigInt(match[3]),
      prerelease: match[4] ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? BigInt(part) : part)) : [],
      build: match[5] ? match[5].split('.') : []
    };
  }

  function format(version) {
    let out = `${version.major}.${version.minor}.${version.patch}`;
    if (version.prerelease.length) out += `-${version.prerelease.join('.')}`;
    return out;
  }

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function compareIdentifiers(a, b) {
    const numberA = typeof a === 'bigint';
    const numberB = typeof b === 'bigint';
    if (numberA && numberB) return cmp(a, b);
    if (numberA) return -1;
    if (numberB) return 1;
    return cmp(a, b);
  }

  // -1, 0 or 1; build metadata never counts.
  function compare(a, b) {
    for (const part of ['major', 'minor', 'patch']) {
      const result = cmp(a[part], b[part]);
      if (result) return result;
    }
    if (!a.prerelease.length && !b.prerelease.length) return 0;
    if (!a.prerelease.length) return 1;
    if (!b.prerelease.length) return -1;
    for (let index = 0; ; index += 1) {
      const x = a.prerelease[index];
      const y = b.prerelease[index];
      if (x === undefined && y === undefined) return 0;
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      const result = compareIdentifiers(x, y);
      if (result) return result;
    }
  }

  // Why a and b compare as they do, in words.
  function explain(a, b) {
    for (const part of ['major', 'minor', 'patch']) {
      if (a[part] !== b[part]) return t(`The ${part} numbers differ: ${a[part]} and ${b[part]}.`);
    }
    if (!a.prerelease.length && !b.prerelease.length) {
      return a.build.join('.') !== b.build.join('.') ? t('Only the build metadata differs, and it does not count.') : t('The versions are the same.');
    }
    if (!a.prerelease.length || !b.prerelease.length) return t('A pre-release comes before its release.');
    for (let index = 0; ; index += 1) {
      const x = a.prerelease[index];
      const y = b.prerelease[index];
      if (x === undefined && y === undefined) return t('The versions are the same.');
      if (x === undefined || y === undefined) return t('The pre-releases match until one ends; the shorter one comes first.');
      if (compareIdentifiers(x, y)) {
        if (typeof x === 'bigint' && typeof y === 'bigint') return t(`Pre-release identifier ${index + 1} differs: ${x} and ${y} compare as numbers.`);
        if (typeof x === 'bigint' || typeof y === 'bigint') return t(`Pre-release identifier ${index + 1} differs: a number comes before text.`);
        return t(`Pre-release identifier ${index + 1} differs: “${x}” and “${y}” compare as text (ASCII order).`);
      }
    }
  }

  function increment(version, kind, id) {
    const next = { major: version.major, minor: version.minor, patch: version.patch, prerelease: [], build: [] };
    const start = id ? [id, 0n] : [0n];
    const pre = version.prerelease.length > 0;
    switch (kind) {
      case 'major':
        if (!(pre && version.minor === 0n && version.patch === 0n)) next.major += 1n;
        next.minor = 0n; next.patch = 0n;
        break;
      case 'minor':
        if (!(pre && version.patch === 0n)) next.minor += 1n;
        next.patch = 0n;
        break;
      case 'patch':
        if (!pre) next.patch += 1n;
        break;
      case 'premajor': next.major += 1n; next.minor = 0n; next.patch = 0n; next.prerelease = start; break;
      case 'preminor': next.minor += 1n; next.patch = 0n; next.prerelease = start; break;
      case 'prepatch': next.patch += 1n; next.prerelease = start; break;
      case 'prerelease': {
        if (!pre) { next.patch += 1n; next.prerelease = start; break; }
        const parts = version.prerelease.slice();
        let index = parts.length - 1;
        while (index >= 0 && typeof parts[index] !== 'bigint') index -= 1;
        if (id && parts[0] !== id) { next.prerelease = start; break; }
        if (index < 0) parts.push(0n);
        else parts[index] += 1n;
        next.prerelease = parts;
        break;
      }
      default: throw new Error(kind);
    }
    return next;
  }

  /* Ranges */

  const PARTIAL = /^[v=\s]*(\d+|[xX*])?(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-.]+)?$/;
  const isWild = (part) => part === undefined || /^[xX*]$/.test(part);

  class RangeError_ extends Error {}

  function partial(text) {
    const match = PARTIAL.exec(text);
    if (!match || (match[1] === undefined && text.trim() !== '')) throw new RangeError_(`“${text}” is not a version.`);
    const [, major, minor, patch, pre] = match;
    if (pre && (isWild(major) || isWild(minor) || isWild(patch))) throw new RangeError_(`“${text}” has a pre-release but not a full version.`);
    return { major: isWild(major) ? null : BigInt(major), minor: isWild(minor) || isWild(major) ? null : BigInt(minor),
      patch: isWild(patch) || isWild(minor) || isWild(major) ? null : BigInt(patch), pre: pre || '' };
  }

  const v = (major, minor, patch, pre = '') => `${major}.${minor}.${patch}${pre ? `-${pre}` : ''}`;

  // One comparator token such as ^1.2, ~1, >=2.0.0-rc.1, 1.x → list of "op version".
  // With pre-releases included, npm starts open lower bounds at -0 (z).
  function desugar(op, text, z = '') {
    const p = partial(text);
    const any = p.major === null;
    if (op === '^') {
      if (any) return [];
      if (p.minor === null) return [`>=${v(p.major, 0, 0, z)}`, `<${v(p.major + 1n, 0, 0, '0')}`];
      if (p.patch === null) {
        return p.major > 0n ? [`>=${v(p.major, p.minor, 0, z)}`, `<${v(p.major + 1n, 0, 0, '0')}`]
          : [`>=${v(0, p.minor, 0, z)}`, `<${v(0, p.minor + 1n, 0, '0')}`];
      }
      // npm leaves -0 off ^1.2.3 but adds it to ^0.2.3 and ^0.0.3.
      const low = `>=${v(p.major, p.minor, p.patch, p.pre || (p.major > 0n ? '' : z))}`;
      if (p.major > 0n) return [low, `<${v(p.major + 1n, 0, 0, '0')}`];
      if (p.minor > 0n) return [low, `<${v(0, p.minor + 1n, 0, '0')}`];
      return [low, `<${v(0, 0, p.patch + 1n, '0')}`];
    }
    if (op === '~') {
      if (any) return [];
      if (p.minor === null) return [`>=${v(p.major, 0, 0)}`, `<${v(p.major + 1n, 0, 0, '0')}`];
      if (p.patch === null) return [`>=${v(p.major, p.minor, 0)}`, `<${v(p.major, p.minor + 1n, 0, '0')}`];
      return [`>=${v(p.major, p.minor, p.patch, p.pre)}`, `<${v(p.major, p.minor + 1n, 0, '0')}`];
    }
    if (op === '' || op === '=') {
      if (any) return z ? [`>=${v(0, 0, 0, z)}`] : [];
      if (p.minor === null) return [`>=${v(p.major, 0, 0, z)}`, `<${v(p.major + 1n, 0, 0, '0')}`];
      if (p.patch === null) return [`>=${v(p.major, p.minor, 0, z)}`, `<${v(p.major, p.minor + 1n, 0, '0')}`];
      return [v(p.major, p.minor, p.patch, p.pre)];
    }
    // >, >=, <, <=
    if (any) return op === '<' || op === '>' ? ['<0.0.0-0'] : [];
    if (p.patch !== null) return [`${op}${v(p.major, p.minor, p.patch, p.pre)}`];
    const minor = p.minor === null ? 0n : p.minor;
    if (op === '>=') return [`>=${v(p.major, minor, 0, z)}`];
    if (op === '<') return [`<${v(p.major, minor, 0, '0')}`];
    if (op === '>') return p.minor === null ? [`>=${v(p.major + 1n, 0, 0, z)}`] : [`>=${v(p.major, p.minor + 1n, 0, z)}`];
    /* <= */ return p.minor === null ? [`<${v(p.major + 1n, 0, 0, '0')}`] : [`<${v(p.major, p.minor + 1n, 0, '0')}`];
  }

  function hyphen(fromText, toText, z = '') {
    const from = partial(fromText);
    const to = partial(toText);
    const out = [];
    if (from.major !== null) out.push(`>=${v(from.major, from.minor ?? 0n, from.patch ?? 0n, from.patch === null ? z : from.pre || z)}`);
    if (to.major !== null) {
      if (to.minor === null) out.push(`<${v(to.major + 1n, 0, 0, '0')}`);
      else if (to.patch === null) out.push(`<${v(to.major, to.minor + 1n, 0, '0')}`);
      else if (!to.pre && z) out.push(`<${v(to.major, to.minor, to.patch + 1n, '0')}`);
      else out.push(`<=${v(to.major, to.minor, to.patch, to.pre)}`);
    }
    return out;
  }

  // Range text → [[{ op, version }]] (sets joined by ||).
  function parseRange(text, includePrerelease = false) {
    const z = includePrerelease ? '0' : '';
    const sets = String(text).split('||').map((part) => part.trim());
    return sets.map((set) => {
      const hyphenMatch = /^(\S+)\s+-\s+(\S+)$/.exec(set);
      let tokens;
      if (hyphenMatch) tokens = hyphen(hyphenMatch[1], hyphenMatch[2], z);
      else {
        // ">= 1.2.3" is read as ">=1.2.3", as npm does.
        const words = set.replace(/(\^|~>?|[<>]=?|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
        tokens = words.flatMap((word) => {
          const match = /^(\^|~>?|[<>]=?|=)?(.*)$/.exec(word);
          const op = (match[1] || '').replace('~>', '~');
          return desugar(op, match[2], z);
        });
      }
      return tokens.map((token) => {
        const match = /^([<>]=?|)(.*)$/.exec(token);
        return { op: match[1] || '=', version: parse(match[2]) };
      });
    });
  }

  function describe(sets) {
    return sets.map((set) => (set.length ? set.map(({ op, version }) => `${op === '=' ? '' : op}${format(version)}`).join(' ') : '*')).join(' || ');
  }

  function test(op, a, b) {
    const result = compare(a, b);
    return { '=': result === 0, '<': result < 0, '<=': result <= 0, '>': result > 0, '>=': result >= 0 }[op];
  }

  function satisfies(version, sets, includePrerelease = false) {
    return sets.some((set) => {
      if (!set.every(({ op, version: bound }) => test(op, version, bound))) return false;
      if (!version.prerelease.length || includePrerelease) return true;
      return set.some(({ version: bound }) => bound.prerelease.length
        && bound.major === version.major && bound.minor === version.minor && bound.patch === version.patch);
    });
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  window.ToolkitSemver = Object.freeze({ parse, format, compare, increment, parseRange, describe, satisfies });

  const rangeEl = field('svRange');
  const versionsEl = field('svVersions');
  if (!rangeEl || !versionsEl) return;
  const prereleaseEl = field('svPrerelease');
  const meaningEl = field('svMeaning');
  const rangeErrorEl = field('svRangeError');
  const resultsEl = field('svResults');
  const summaryEl = field('svSummary');
  const leftEl = field('svLeft');
  const rightEl = field('svRight');
  const compareEl = field('svCompare');
  const bumpEl = field('svBump');
  const preidEl = field('svPreid');
  const bumpsEl = field('svBumps');

  const cell = (text, className) => {
    const td = document.createElement('td');
    td.textContent = text;
    if (className) td.className = className;
    return td;
  };

  function renderRange() {
    resultsEl.replaceChildren();
    summaryEl.textContent = '';
    meaningEl.textContent = '';
    rangeErrorEl.hidden = true;
    let sets;
    try {
      sets = parseRange(rangeEl.value, prereleaseEl.checked);
    } catch (error) {
      if (!(error instanceof RangeError_)) throw error;
      rangeErrorEl.textContent = t(error.message);
      rangeErrorEl.hidden = false;
      return;
    }
    meaningEl.textContent = describe(sets);
    const lines = versionsEl.value.split(/[\n,]+/).map((line) => line.trim()).filter(Boolean);
    const rows = lines.map((text) => ({ text, version: parse(text) }));
    const valid = rows.filter((row) => row.version).sort((a, b) => compare(b.version, a.version));
    const invalid = rows.filter((row) => !row.version);
    let best = null;
    let count = 0;
    for (const row of valid) {
      const ok = satisfies(row.version, sets, prereleaseEl.checked);
      if (ok) { count += 1; if (!best) best = row; }
      const tr = document.createElement('tr');
      tr.append(cell(row.text, 'font-mono'), cell(ok ? t('Matches') : t('No'), ok ? 'sv-yes' : 'sv-no'));
      resultsEl.append(tr);
    }
    for (const row of invalid) {
      const tr = document.createElement('tr');
      tr.append(cell(row.text, 'font-mono'), cell(t('Not a valid version'), 'sv-no'));
      resultsEl.append(tr);
    }
    if (!rows.length) return;
    summaryEl.textContent = best
      ? t(`${count} of ${valid.length} versions match; the highest is ${best.text}.`)
      : t(`None of the ${valid.length} versions match.`);
  }

  function renderCompare() {
    const a = parse(leftEl.value);
    const b = parse(rightEl.value);
    if (!leftEl.value.trim() || !rightEl.value.trim()) { compareEl.textContent = ''; return; }
    if (!a || !b) { compareEl.textContent = t(`${!a ? leftEl.value.trim() : rightEl.value.trim()} is not a valid version.`); return; }
    const result = compare(a, b);
    const sign = result < 0 ? '<' : result > 0 ? '>' : '=';
    compareEl.textContent = `${format(a)} ${sign} ${format(b)}. ${explain(a, b)}`;
  }

  function renderBumps() {
    bumpsEl.replaceChildren();
    const version = parse(bumpEl.value);
    if (!version) {
      if (bumpEl.value.trim()) {
        const tr = document.createElement('tr');
        tr.append(cell(t(`${bumpEl.value.trim()} is not a valid version.`)), cell(''));
        bumpsEl.append(tr);
      }
      return;
    }
    const id = preidEl.value.trim();
    if (id && !new RegExp(`^${IDENT}$`).test(id)) {
      const tr = document.createElement('tr');
      tr.append(cell(t('A pre-release name uses letters, digits and hyphens.')), cell(''));
      bumpsEl.append(tr);
      return;
    }
    for (const kind of ['major', 'minor', 'patch', 'premajor', 'preminor', 'prepatch', 'prerelease']) {
      const tr = document.createElement('tr');
      tr.append(cell(kind, 'font-mono'), cell(format(increment(version, kind, id)), 'font-mono'));
      bumpsEl.append(tr);
    }
  }

  const later = (fn) => { let timer = 0; return () => { clearTimeout(timer); timer = setTimeout(fn, 60); }; };
  rangeEl.addEventListener('input', later(renderRange));
  versionsEl.addEventListener('input', later(renderRange));
  prereleaseEl.addEventListener('change', renderRange);
  leftEl.addEventListener('input', later(renderCompare));
  rightEl.addEventListener('input', later(renderCompare));
  bumpEl.addEventListener('input', later(renderBumps));
  preidEl.addEventListener('input', later(renderBumps));
  renderRange();
  renderCompare();
  renderBumps();
}());
