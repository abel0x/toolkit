/* Toolkit: assets/js/core/file-compare.js
   window.ToolkitFileCompare: compares two files byte by byte at the same
   positions, aligns them to find what was inserted or removed, and says when
   two texts differ only in how they are stored. It shows no text of its own. */
(function initFileCompare() {
  'use strict';

  const CHUNK = 1024 * 1024;

  /* Every byte against the byte at the same position. Resolves to null when
     keepGoing() turned false. A range is a run of bytes that all differ;
     line and column (in bytes, from 1) say where the first one is, as cmp does. */
  async function samePosition(a, b, { limit = 5000, keepGoing = () => true, onProgress = () => {} } = {}) {
    const shared = Math.min(a.size, b.size);
    const ranges = [];
    let rangeCount = 0;
    let differing = 0;
    let first = null;
    let line = 1;
    let lineStart = 0;
    let open = -1;
    const close = (end) => {
      if (open < 0) return;
      rangeCount += 1;
      differing += end - open;
      if (ranges.length < limit) ranges.push({ offset: open, length: end - open });
      open = -1;
    };
    for (let offset = 0; offset < shared; offset += CHUNK) {
      const length = Math.min(CHUNK, shared - offset);
      const [left, right] = await Promise.all([a.read(offset, length), b.read(offset, length)]);
      if (!keepGoing()) return null;
      for (let index = 0; index < length; index += 1) {
        if (left[index] !== right[index]) {
          if (first === null) first = offset + index;
          if (open < 0) open = offset + index;
        } else {
          if (open >= 0) close(offset + index);
          if (first === null && left[index] === 10) { line += 1; lineStart = offset + index + 1; }
        }
      }
      onProgress((offset + length) / shared);
    }
    close(shared);
    if (first === null && a.size !== b.size) first = shared;
    const identical = first === null;
    // How many bytes at the ends are equal, not counting those before the first difference.
    let suffix = 0;
    if (!identical) {
      const most = shared - Math.min(first, shared);
      while (suffix < most) {
        const length = Math.min(CHUNK, most - suffix);
        const [left, right] = await Promise.all([a.read(a.size - suffix - length, length), b.read(b.size - suffix - length, length)]);
        if (!keepGoing()) return null;
        let index = length;
        while (index > 0 && left[index - 1] === right[index - 1]) index -= 1;
        suffix += length - index;
        if (index) break;
      }
    }
    return { identical, sizeA: a.size, sizeB: b.size, first, line: identical ? null : line, column: identical ? null : first - lineStart + 1, differing, extra: Math.abs(a.size - b.size), ranges, rangeCount, suffix };
  }

  /* ---------- Alignment ---------- */

  const PRIME = 0x01000193;

  /* Blocks of A that occur once in A and once in B, found with a rolling hash
     and confirmed byte by byte, as [a, b] pairs. */
  function uniqueBlocks(a, aFrom, aTo, b, bFrom, bTo, size) {
    const blocks = Math.floor((aTo - aFrom) / size);
    if (!blocks || bTo - bFrom < size) return [];
    const slots = 1 << Math.min(26, Math.ceil(Math.log2(blocks * 2 + 2)));
    const mask = slots - 1;
    const keys = new Int32Array(slots);
    const places = new Int32Array(slots).fill(-1); // the block's number, -2 when it occurs twice
    const hits = new Int32Array(slots).fill(-1); // its place in B, -2 when there are two
    const spread = (hash) => (hash ^ (hash >>> 15)) & mask;
    for (let block = 0; block < blocks; block += 1) {
      let hash = 0;
      for (let at = aFrom + block * size, end = at + size; at < end; at += 1) hash = (Math.imul(hash, PRIME) + a[at]) | 0;
      let slot = spread(hash);
      while (places[slot] !== -1 && keys[slot] !== hash) slot = (slot + 1) & mask;
      keys[slot] = hash;
      places[slot] = places[slot] === -1 ? block : -2;
    }
    let top = 1;
    for (let index = 0; index < size - 1; index += 1) top = Math.imul(top, PRIME);
    let hash = 0;
    for (let at = bFrom; at < bFrom + size - 1; at += 1) hash = (Math.imul(hash, PRIME) + b[at]) | 0;
    for (let at = bFrom + size - 1; at < bTo; at += 1) {
      hash = (Math.imul(hash, PRIME) + b[at]) | 0;
      let slot = spread(hash);
      while (places[slot] !== -1 && keys[slot] !== hash) slot = (slot + 1) & mask;
      if (places[slot] >= 0) hits[slot] = hits[slot] === -1 ? at - size + 1 : -2;
      hash = (hash - Math.imul(top, b[at - size + 1])) | 0;
    }
    const pairs = [];
    for (let slot = 0; slot < slots; slot += 1) {
      if (places[slot] < 0 || hits[slot] < 0) continue;
      const from = aFrom + places[slot] * size;
      let same = 0;
      while (same < size && a[from + same] === b[hits[slot] + same]) same += 1;
      if (same === size) pairs.push([from, hits[slot]]);
    }
    return pairs.sort((x, y) => x[0] - y[0]);
  }

  // The longest run of pairs that goes forward in both files (patience sorting).
  function forwardPairs(pairs) {
    const piles = [];
    const before = new Int32Array(pairs.length).fill(-1);
    pairs.forEach(([, place], index) => {
      let low = 0;
      let high = piles.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (pairs[piles[middle]][1] < place) low = middle + 1; else high = middle;
      }
      if (low) before[index] = piles[low - 1];
      piles[low] = index;
    });
    const chain = [];
    for (let index = piles.length ? piles[piles.length - 1] : -1; index >= 0; index = before[index]) chain.push(pairs[index]);
    return chain.reverse();
  }

  /* The steps that turn A into B: { type, a, aLength, b, bLength } with type
     "equal", "replace", "insert" or "delete". In order they cover both files
     whole. Blocks that occur once in each file anchor the alignment, larger
     ones first; what is left between anchors is a difference. */
  function align(a, b, { sizes = [64, 24, 8] } = {}) {
    const steps = [];
    const push = (type, aFrom, aLength, bFrom, bLength) => {
      if (!aLength && !bLength) return;
      const last = steps[steps.length - 1];
      if (last && last.type === 'equal' && type === 'equal') { last.aLength += aLength; last.bLength += bLength; return; }
      if (last && last.type !== 'equal' && type !== 'equal') {
        last.aLength += aLength;
        last.bLength += bLength;
        last.type = last.aLength && last.bLength ? 'replace' : last.aLength ? 'delete' : 'insert';
        return;
      }
      steps.push({ type, a: aFrom, aLength, b: bFrom, bLength });
    };
    // Work still to do, last first, so that steps come out in order.
    const work = [{ aFrom: 0, aTo: a.length, bFrom: 0, bTo: b.length, level: 0 }];
    while (work.length) {
      const job = work.pop();
      if (job.equal) { push('equal', job.aFrom, job.aTo - job.aFrom, job.bFrom, job.bTo - job.bFrom); continue; }
      let { aFrom, aTo, bFrom, bTo } = job;
      const { level } = job;
      let start = 0;
      while (aFrom + start < aTo && bFrom + start < bTo && a[aFrom + start] === b[bFrom + start]) start += 1;
      push('equal', aFrom, start, bFrom, start);
      aFrom += start;
      bFrom += start;
      let end = 0;
      while (aTo - end > aFrom && bTo - end > bFrom && a[aTo - end - 1] === b[bTo - end - 1]) end += 1;
      aTo -= end;
      bTo -= end;
      if (end) work.push({ equal: true, aFrom: aTo, aTo: aTo + end, bFrom: bTo, bTo: bTo + end });
      if (aFrom === aTo || bFrom === bTo) { push(aFrom === aTo ? 'insert' : 'delete', aFrom, aTo - aFrom, bFrom, bTo - bFrom); continue; }
      if (level >= sizes.length) {
        if (aTo - aFrom === bTo - bFrom) {
          // Changed in place: equal stretches of 4 bytes or more stay equal.
          for (let index = 0, length = aTo - aFrom; index < length;) {
            let same = index;
            while (same < length && a[aFrom + same] === b[bFrom + same]) same += 1;
            if (same - index >= 4) { push('equal', aFrom + index, same - index, bFrom + index, same - index); index = same; continue; }
            let stop = same;
            while (stop < length && a[aFrom + stop] !== b[bFrom + stop]) stop += 1;
            push('replace', aFrom + index, stop - index, bFrom + index, stop - index);
            index = stop;
          }
        } else {
          push('replace', aFrom, aTo - aFrom, bFrom, bTo - bFrom);
        }
        continue;
      }
      const chain = forwardPairs(uniqueBlocks(a, aFrom, aTo, b, bFrom, bTo, sizes[level]));
      const jobs = [];
      let aAt = aFrom;
      let bAt = bFrom;
      for (const [aPlace, bPlace] of chain) {
        // An earlier anchor grown forward may already cover this one, or part of it.
        if (aPlace < aAt || bPlace < bAt) continue;
        let grow = sizes[level];
        while (aPlace + grow < aTo && bPlace + grow < bTo && a[aPlace + grow] === b[bPlace + grow]) grow += 1;
        jobs.push({ aFrom: aAt, aTo: aPlace, bFrom: bAt, bTo: bPlace, level: level + 1 });
        jobs.push({ equal: true, aFrom: aPlace, aTo: aPlace + grow, bFrom: bPlace, bTo: bPlace + grow });
        aAt = aPlace + grow;
        bAt = bPlace + grow;
      }
      jobs.push({ aFrom: aAt, aTo, bFrom: bAt, bTo, level: level + 1 });
      while (jobs.length) work.push(jobs.pop());
    }
    const totals = { equal: 0, inserted: 0, deleted: 0 };
    for (const step of steps) {
      if (step.type === 'equal') totals.equal += step.aLength;
      else { totals.deleted += step.aLength; totals.inserted += step.bLength; }
    }
    return { steps, ...totals };
  }

  /* ---------- Text ---------- */

  // How a text is stored, or null when the bytes are not text.
  function describeText(bytes) {
    const [first, second, third] = bytes;
    const wide = first === 0xff && second === 0xfe ? 'UTF-16LE' : first === 0xfe && second === 0xff ? 'UTF-16BE' : null;
    const bom = Boolean(wide) || (first === 0xef && second === 0xbb && third === 0xbf);
    if (wide && bytes.length % 2) return null;
    let text;
    try {
      text = new TextDecoder(wide || 'utf-8', { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text)) return null;
    let crlf = 0;
    let lf = 0;
    let cr = 0;
    for (let at = 0; at < text.length; at += 1) {
      const code = text.charCodeAt(at);
      if (code === 13) { if (text.charCodeAt(at + 1) === 10) { crlf += 1; at += 1; } else cr += 1; } else if (code === 10) lf += 1;
    }
    const finalNewline = /[\r\n]$/.test(text);
    const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
    return { text, encoding: wide || 'UTF-8', bom, lineEnding: kinds.length > 1 ? 'mixed' : kinds[0] || null, finalNewline, lines: crlf + lf + cr + (text && !finalNewline ? 1 : 0) };
  }

  /* Two texts: what about their storage differs, and whether that is all.
     only: the list of "encoding", "bom", "line-endings", "trailing-spaces" and
     "final-newline" that explains every difference, or null when the words differ. */
  function compareText(bytesA, bytesB) {
    const a = describeText(bytesA);
    const b = describeText(bytesB);
    if (!a || !b) return null;
    const steps = [
      ['line-endings', (text) => text.replace(/\r\n?/g, '\n')],
      ['final-newline', (text) => text.replace(/[\r\n]+$/, '')],
      ['trailing-spaces', (text) => text.replace(/[ \t]+$/gm, '')]
    ];
    const same = (chosen) => {
      const change = (text) => steps.reduce((value, [reason, apply]) => (chosen.includes(reason) ? apply(value) : value), text);
      return change(a.text) === change(b.text);
    };
    // All of them together first; then each one that is not needed is dropped.
    let needed = steps.map(([reason]) => reason);
    const explained = same(needed);
    if (explained) for (const reason of [...needed].reverse()) if (same(needed.filter((other) => other !== reason))) needed = needed.filter((other) => other !== reason);
    const only = a.encoding !== b.encoding ? ['encoding', ...needed] : a.bom !== b.bom ? ['bom', ...needed] : needed;
    const strip = ({ text, ...rest }) => rest;
    return { a: strip(a), b: strip(b), only: explained && only.length ? only : null };
  }

  window.ToolkitFileCompare = Object.freeze({ samePosition, align, describeText, compareText });
}());
