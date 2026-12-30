/* Toolkit: assets/js/core/patterns.js
   window.ToolkitPatterns: what the Sensitive Data Scanner and the IOC
   Extractor share. It reads a text file of any common encoding, looks through
   it with a list of rules in parts, so that the page keeps answering, and has
   the check digits and addresses both need.

   A rule is { pattern, find, hints }. "pattern" is a global expression
   whose matches start only where a word starts, so that no text makes it slow.
   "find(match, text, at)" says what a match is: a list of { from, to, … } or
   nothing. "hints" are words without which the pattern cannot match. */
(function initPatterns() {
  'use strict';

  const MAX_BYTES = 128 * 1024 * 1024;
  const MAX_FOUND = 500_000;
  const WINDOW = 256 * 1024;
  const AHEAD = 16 * 1024; // how far a match may run past its part before it is read again
  const BEHIND = 256; // what a pattern may see before its part
  const TURN = 50;

  class PatternError extends Error {
    constructor(code) { super(code); this.name = 'PatternError'; this.code = code; }
  }
  // Gives the browser a turn. A timer would run once a second in a tab in the background; a message does not wait.
  const pause = () => new Promise((resume) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resume(); }; port2.postMessage(null); });
  function createBreather(keepGoing) {
    let turn = Date.now();
    return async () => {
      if (Date.now() - turn <= TURN) return true;
      await pause();
      turn = Date.now();
      return keepGoing();
    };
  }

  /* ---------- Text files ---------- */

  // UTF-16 without a mark: nearly every second byte is zero.
  function guessWide(bytes) {
    const length = Math.min(bytes.length, 4096) & ~1;
    let even = 0;
    let odd = 0;
    for (let at = 0; at < length; at += 2) { if (!bytes[at]) even += 1; if (!bytes[at + 1]) odd += 1; }
    if (odd > length * 0.35 && even < length * 0.02) return 'utf-16le';
    if (even > length * 0.35 && odd < length * 0.02) return 'utf-16be';
    return '';
  }

  // { text, encoding, mark }: the text without its byte order mark, and what is needed to write it back.
  async function readText(file) {
    if (!file.size) throw new PatternError('empty');
    if (file.size > MAX_BYTES) throw new PatternError('too-large');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const starts = (...values) => values.every((value, index) => bytes[index] === value);
    let encoding = 'utf-8';
    let mark = 0;
    if (starts(0xef, 0xbb, 0xbf)) mark = 3;
    else if (starts(0xff, 0xfe)) { encoding = 'utf-16le'; mark = 2; } else if (starts(0xfe, 0xff)) { encoding = 'utf-16be'; mark = 2; } else encoding = guessWide(bytes) || encoding;
    const content = bytes.subarray(mark);
    if (!content.length) throw new PatternError('empty');
    if (encoding === 'utf-8') {
      if (starts(0x50, 0x4b, 3, 4)) throw new PatternError('packed');
      if (content.subarray(0, 65536).includes(0)) throw new PatternError('not-text');
      try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content), encoding, mark: Boolean(mark) }; } catch { encoding = 'windows-1252'; }
    }
    const text = new TextDecoder(encoding, { ignoreBOM: true }).decode(content);
    // Text of one byte a character has few control characters; a picture has many.
    if (encoding === 'windows-1252') {
      // eslint-disable-next-line no-control-regex
      const odd = text.slice(0, 65536).match(/[\x00-\x08\x0e-\x1a\x1c-\x1f]/g);
      if (odd && odd.length > Math.min(text.length, 65536) / 200) throw new PatternError('not-text');
    }
    // Odd halves of UTF-16 cannot be written back as they were.
    return { text, encoding, mark: Boolean(mark) };
  }

  // The text in the encoding it came in, as parts of a Blob.
  function writeText(text, { encoding = 'utf-8', mark = false } = {}) {
    if (encoding === 'utf-8') return [...(mark ? [new Uint8Array([0xef, 0xbb, 0xbf])] : []), new TextEncoder().encode(text)];
    if (encoding === 'windows-1252') {
      const codes = new Map();
      const all = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, value) => value));
      for (let value = 0; value < 256; value += 1) codes.set(all.charCodeAt(value), value);
      const bytes = new Uint8Array(text.length);
      for (let at = 0; at < text.length; at += 1) bytes[at] = codes.get(text.charCodeAt(at)) ?? 0x3f;
      return [bytes];
    }
    const bytes = new Uint8Array(text.length * 2);
    const view = new DataView(bytes.buffer);
    for (let at = 0; at < text.length; at += 1) view.setUint16(at * 2, text.charCodeAt(at), encoding === 'utf-16le');
    return [...(mark ? [new Uint8Array(encoding === 'utf-16le' ? [0xff, 0xfe] : [0xfe, 0xff])] : []), bytes];
  }

  // Where lines start; place(at) gives the line and the column, both from 1.
  function createLines(text) {
    let count = 1;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count += 1;
    const starts = new Uint32Array(count);
    let line = 0;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts[line += 1] = at + 1;
    const lineAt = (at) => {
      let low = 0;
      let high = count - 1;
      while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= at) low = middle; else high = middle - 1; }
      return low;
    };
    return { count, place: (at) => { const index = lineAt(at); return { line: index + 1, column: at - starts[index] + 1 }; } };
  }

  /* ---------- Looking through a text ---------- */

  /* What the rules find, in the order of the text for each rule. The size of the
     parts changes nothing: each rule goes on where its last match ended, and a
     match that reaches the end of a part is looked at again with more text. */
  async function scan(text, rules, { keepGoing = () => true, onProgress = () => {}, limit = MAX_FOUND, step = WINDOW, ahead = AHEAD } = {}) {
    const breathe = createBreather(keepGoing);
    const found = [];
    const next = new Array(rules.length).fill(0);
    for (let start = 0; start < text.length; start += step) {
      const stop = Math.min(text.length, start + step);
      const from = Math.max(0, start - BEHIND);
      const piece = text.slice(from, stop + ahead);
      for (let index = 0; index < rules.length; index += 1) {
        const rule = rules[index];
        if (next[index] >= stop || (rule.hints && !rule.hints.some((hint) => piece.includes(hint)))) continue;
        const { pattern } = rule;
        pattern.lastIndex = Math.max(start, next[index]) - from;
        for (let match = pattern.exec(piece); match; match = pattern.exec(piece)) {
          if (from + match.index >= stop) break;
          let end = match.index + match[0].length;
          let last = piece.length;
          for (let more = ahead * 4; end > last - 8 && from + last < text.length; more *= 4) {
            const longer = text.slice(from, stop + more);
            last = longer.length;
            pattern.lastIndex = match.index;
            const again = pattern.exec(longer);
            if (!again || from + again.index >= stop) { match = null; break; }
            match = again;
            end = match.index + match[0].length;
          }
          if (!match) break;
          let after = from + Math.max(end, match.index + 1);
          const hits = rule.find(match, text, from + match.index) || [];
          // "resume": the pattern took in more than the finding, and the rest is still to be looked at.
          if (hits.resume > from + match.index) after = hits.resume;
          for (const hit of hits) {
            if (found.length >= limit) return { found, complete: false };
            hit.rank = index;
            found.push(hit);
            if (hit.to > after) after = hit.to;
          }
          next[index] = after;
          pattern.lastIndex = after - from;
          if (after - from > piece.length) break;
          if (!(await breathe())) return null;
        }
        if (!(await breathe())) return null;
      }
      onProgress(stop / text.length);
    }
    return { found, complete: true };
  }

  /* One finding for each place. Of two at one place the larger stays, of two
     the same size the one whose rule comes first; where two only touch, the
     later one keeps its rest, so that together they cover all that was found. */
  function settle(found) {
    const order = [...found].sort((a, b) => a.from - b.from || b.to - a.to || a.rank - b.rank);
    const kept = [];
    let end = 0;
    for (const hit of order) {
      if (hit.to <= end) continue;
      kept.push(hit.from < end ? { ...hit, from: end, part: true } : hit);
      end = hit.to;
    }
    return kept;
  }

  /* Every other place where one of the values stands, as { from, to, value }.
     Two characters say quickly that no value starts here. */
  async function findValues(text, values, { keepGoing = () => true } = {}) {
    const least = 8;
    const breathe = createBreather(keepGoing);
    const starts = new Uint8Array(65536);
    const known = new Map();
    const pair = (a, b) => (a * 251 + b) & 65535;
    for (const value of new Set(values)) {
      if (value.length < least) continue;
      starts[pair(value.charCodeAt(0), value.charCodeAt(1))] = 1;
      const key = value.slice(0, least);
      if (!known.has(key)) known.set(key, []);
      known.get(key).push(value);
    }
    for (const list of known.values()) list.sort((a, b) => b.length - a.length);
    const found = [];
    if (!known.size) return found;
    for (let at = 0; at + least <= text.length;) {
      if ((at & 0xffff) === 0 && !(await breathe())) return null;
      const list = starts[pair(text.charCodeAt(at), text.charCodeAt(at + 1))] && known.get(text.slice(at, at + least));
      const value = list && list.find((item) => text.startsWith(item, at));
      if (value) { found.push({ from: at, to: at + value.length, value }); if (!(await breathe())) return null; }
      // Goes on inside a value that was found, but stops at each step of 65,536 characters.
      at += 1;
    }
    return found;
  }

  /* ---------- Texts inside texts ---------- */

  // A text with some of its places written anew; back(at) gives the place in the text before.
  function createEdit(text) {
    const parts = [];
    const news = [0];
    const olds = [0];
    let length = 0;
    let done = 0;
    const mark = (old) => { if (news[news.length - 1] === length) olds[olds.length - 1] = old; else { news.push(length); olds.push(old); } };
    return {
      put(from, to, sign) {
        if (from > done) { parts.push(text.slice(done, from)); length += from - done; }
        if (sign) { mark(from); parts.push(sign); length += sign.length; }
        mark(to);
        done = to;
      },
      finish() {
        if (!done) return null;
        parts.push(text.slice(done));
        const back = (at) => {
          let low = 0;
          let high = news.length - 1;
          while (low < high) { const middle = (low + high + 1) >> 1; if (news[middle] <= at) low = middle; else high = middle - 1; }
          return olds[low] + at - news[low];
        };
        return { text: parts.join(''), back };
      }
    };
  }

  const ESCAPES = { n: '\n', r: '\r', t: '\t', b: ' ', f: ' ' };
  const ENTITIES = { lt: '<', gt: '>', quot: '"', amp: '&', apos: "'", '#39': "'", '#34': '"', '#x27': "'", '#x22': '"' };
  const LEVEL = '(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL)';
  // What stands before each line of a reply, a comment, a diff, a listing with line numbers, a search or a log.
  const LINE_START = new RegExp(`(?:\ufeff|[ \\t]{0,40}(?:(?:>[ \\t]?){1,10}|(?:#{1,3}|/{2,3}|\\*|;|--)[ \\t]{1,8}|(?<![+-])[+-](?![+-](?!\\d))|\\d{1,7}(?:[:|](?![0-9A-Fa-f]{0,4}:)|\\t| {2})[ \\t]?|[^\\s:]{1,200}\\.\\w{1,10}:\\d{1,7}[:-](?:\\d{1,5}[:-](?![0-9A-Fa-f]{0,4}:))?|(?:\\[?\\d{4}-\\d\\d-\\d\\d[T ]\\d\\d:\\d\\d[\\d:.,]{0,16}(?:Z|[+-]\\d\\d:?\\d\\d)?\\]?|[A-Z][a-z]{2} [ \\d]\\d \\d\\d:\\d\\d:\\d\\d(?: [\\w.-]{1,60})?)[ \\t]{1,8}(?:(?:\\[[^\\]\\r\\n]{1,60}\\]|${LEVEL}\\b[:\\]]?)[ \\t]{0,8}){0,4}(?:[\\w.$/-]{1,60}(?:\\[\\d{1,9}\\])?:[ \\t]{1,8})?)){1,3}`, 'y');

  // Opens the strings between two places; false when stopped.
  async function openStrings(text, breathe, edit, from = 0, to = text.length) {
    for (let at = text.indexOf('"', from); at >= 0 && at < to;) {
      if (!(await breathe())) return false;
      const escapes = [];
      let end = at + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== '\n') {
        if (text[end] === '\\') { escapes.push(end); end += 1; }
        end += 1;
      }
      if (text[end] !== '"') { at = text.indexOf('"', Math.max(end, at + 1)); continue; }
      if (escapes.length) {
        edit.put(at, at + 1, '\n');
        for (const place of escapes) {
          const sign = text[place + 1];
          const code = sign === 'u' && /^[0-9a-f]{4}$/i.test(text.slice(place + 2, place + 6));
          if (code) edit.put(place, place + 6, String.fromCharCode(parseInt(text.slice(place + 2, place + 6), 16)));
          else edit.put(place, place + 2, ESCAPES[sign] || sign);
        }
        edit.put(end, end + 1, '\n');
      }
      at = text.indexOf('"', end + 1);
    }
    return true;
  }

  // Each takes one layer off: { text, back }, null when there is none, undefined when stopped.
  const LAYERS = [
    // A cell of a CSV file: "He said ""no""".
    async function cells(text, breathe) {
      if (!/[^,;\t\r\n]""|""[^,;\t\r\n]|[,;\t]"[^",;\t]/.test(text)) return null;
      const edit = createEdit(text);
      for (const match of text.matchAll(/(?<![^,;\t\r\n])"(?:[^"]|""){1,100000}"(?![^,;\t\r\n"])/g)) {
        if (!(await breathe())) return undefined;
        const inside = match[0].slice(1, -1);
        if (!inside.includes('""') && !inside.includes('\n')) continue;
        const from = match.index + 1;
        edit.put(from - 1, from, '\n');
        for (let at = inside.indexOf('""'); at >= 0; at = inside.indexOf('""', at + 2)) edit.put(from + at, from + at + 2, '"');
        edit.put(from + inside.length, from + inside.length + 1, '\n');
      }
      return edit.finish();
    },
    // "a \"b\"\nc": a string with escaped signs in it becomes lines of its own.
    async function strings(text, breathe) {
      if (!/\\["'nrtu/\\]/.test(text)) return null;
      const edit = createEdit(text);
      return await openStrings(text, breathe, edit) ? edit.finish() : undefined;
    },
    async function lineStarts(text, breathe) {
      const edit = createEdit(text);
      for (let start = 0; start >= 0 && start < text.length;) {
        if (!(await breathe())) return undefined;
        LINE_START.lastIndex = start;
        const found = LINE_START.exec(text);
        if (found) edit.put(start, start + found[0].length, '');
        const end = text.indexOf('\n', start);
        start = end < 0 ? -1 : end + 1;
      }
      return edit.finish();
    },
    // &lt;password&gt; and %22password%22%3A
    async function signs(text, breathe) {
      const html = /&(?:lt|gt|quot|amp|apos|#39|#34|#x27|#x22);/i.test(text);
      const code = /<(?:pre|code|textarea)\b/i.test(text);
      const address = /%(?:2[0-9bcf]|3[acd]|7b|0a)/i.test(text);
      if (!html && !address && !code) return null;
      const edit = createEdit(text);
      for (const match of text.matchAll(/&(lt|gt|quot|amp|apos|#39|#34|#x27|#x22);|%([2-7][0-9a-f]|0[ad])|<\/?(?:pre|code|textarea)\b[^<>]{0,300}>/gi)) {
        if (match[2] ? !address : match[1] ? !html : !code) continue;
        if (!(await breathe())) return undefined;
        edit.put(match.index, match.index + match[0].length, match[1] ? ENTITIES[match[1].toLowerCase()] : match[2] ? String.fromCharCode(parseInt(match[2], 16)) : '\n');
      }
      return edit.finish();
    }
  ];

  // Only the lines that are new, each with two lines before it and one after: the rest was read before.
  async function onlyNew({ text, back }, source, breathe) {
    const parts = [];
    const news = [];
    const olds = [];
    let length = 0;
    let done = 0;
    const starts = [0, 0, 0];
    let more = 0;
    for (let start = 0; start < text.length;) {
      if (!(await breathe())) return null;
      let end = text.indexOf('\n', start) + 1;
      if (!end) end = text.length;
      const from = back(start);
      const same = (!from || source[from - 1] === '\n') && back(end) - from === end - start && source.startsWith(text.slice(start, end), from);
      if (!same || more) {
        const first = same ? start : Math.max(done, starts[0]);
        news.push(length);
        olds.push(first);
        parts.push(text.slice(first, end));
        length += end - first;
        done = end;
        more = same ? 0 : 1;
      }
      starts.shift();
      starts.push(end);
      start = end;
    }
    return { text: parts.join(''), back: (at) => {
      let low = 0;
      let high = news.length - 1;
      while (low < high) { const middle = (low + high + 1) >> 1; if (news[middle] <= at) low = middle; else high = middle - 1; }
      return back(olds[low] + at - news[low]);
    } };
  }

  /* The text as it was before it was put into JSON, a CSV cell, a web page, a log or a reply:
     one { text, back, fresh } for each time it was put into something, null when stopped. */
  async function unwrap(source, { keepGoing = () => true, depth = 3 } = {}) {
    const breathe = createBreather(keepGoing);
    const found = [];
    let last = { text: source, back: (at) => at };
    let current = last;
    // "fresh" holds only what was not read before, against the text before it.
    const keep = async () => {
      const { text, back } = last;
      const step = current.step;
      const fresh = await onlyNew({ text: current.text, back: step }, text, breathe);
      if (!fresh) return false;
      current = { text: current.text, back: (at) => back(step(at)), fresh: { text: fresh.text, back: (at) => back(fresh.back(at)) } };
      last = current;
      found.push(current);
      return true;
    };
    for (let count = 0; count < depth; count += 1) {
      const before = current;
      for (const [index, layer] of LAYERS.entries()) {
        const next = await layer(current.text, breathe);
        if (next === undefined) return null;
        if (next) {
          const { step } = current;
          current = { text: next.text, step: step && current !== last ? (at) => step(next.back(at)) : next.back };
        }
        // Read as it stands before strings are opened and signs are decoded: %40 in an address is no @ yet.
        if (index !== 1 && current !== last && !(await keep())) return null;
      }
      if (current === before) break;
    }
    return found;
  }

  /* The strings of JSON as they are meant, each on its own line, or null when nothing changes. Only
     where the whole text or a line of it is JSON: elsewhere the \\n of C:\\new is no line break. */
  async function openJson(source, { keepGoing = () => true, depth = 3 } = {}) {
    const breathe = createBreather(keepGoing);
    const isJson = (text) => { if (!/^\s*[[{]/.test(text) || !/[\]}]\s*$/.test(text)) return false; try { JSON.parse(text); return true; } catch { return false; } };
    let current = null;
    for (let count = 0; count < depth; count += 1) {
      const text = current ? current.text : source;
      if (!text.includes('\\')) break;
      const edit = createEdit(text);
      if (isJson(text)) { if (!(await openStrings(text, breathe, edit))) return undefined; }
      else {
        for (let start = 0; start < text.length;) {
          if (!(await breathe())) return undefined;
          let end = text.indexOf('\n', start);
          if (end < 0) end = text.length;
          if (/[[{ \t]/.test(text[start]) && isJson(text.slice(start, end)) && !(await openStrings(text, breathe, edit, start, end))) return undefined;
          start = end + 1;
        }
      }
      const next = edit.finish();
      if (!next) break;
      const back = current ? current.back : (at) => at;
      current = { text: next.text, back: (at) => back(next.back(at)) };
    }
    return current;
  }

  /* ---------- Check digits ---------- */

  function luhn(digits) {
    let sum = 0;
    for (let at = 0; at < digits.length; at += 1) {
      let digit = digits.charCodeAt(digits.length - 1 - at) - 48;
      if (at % 2) { digit *= 2; if (digit > 9) digit -= 9; }
      sum += digit;
    }
    return digits.length > 1 && sum % 10 === 0;
  }

  // The rest after dividing by 97, with letters as 10 to 35 (ISO 7064).
  function mod97(text) {
    let rest = 0;
    for (const character of text) {
      const value = parseInt(character, 36);
      rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
    }
    return rest;
  }

  const TURNED = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210'];
  const MOVED = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258'];
  function verhoeff(digits) {
    let check = 0;
    for (let at = 0; at < digits.length; at += 1) check = Number(TURNED[check][Number(MOVED[at % 8][Number(digits[digits.length - 1 - at])])]);
    return check === 0;
  }

  function crc32(text) {
    let crc = -1;
    for (let at = 0; at < text.length; at += 1) {
      crc ^= text.charCodeAt(at) & 255;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
  }

  /* ---------- Addresses ---------- */

  // Four numbers without leading zeros, as a number, or null.
  function parseIPv4(text) {
    if (!/^(?:(?:0|[1-9]\d{0,2})\.){3}(?:0|[1-9]\d{0,2})$/.test(text)) return null;
    const parts = text.split('.').map(Number);
    return parts.some((part) => part > 255) ? null : ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3];
  }

  // Eight groups, or null.
  function parseIPv6(text) {
    if (text.length > 45 || !/^[0-9a-f:.]+$/i.test(text)) return null;
    let rest = text;
    if (rest.includes('.')) {
      const at = rest.lastIndexOf(':') + 1;
      const four = parseIPv4(rest.slice(at));
      if (four === null || !at) return null;
      rest = `${rest.slice(0, at)}${Math.floor(four / 65536).toString(16)}:${(four % 65536).toString(16)}`;
    }
    const halves = rest.split('::');
    if (halves.length > 2) return null;
    const [head, tail] = halves.map((half) => (half ? half.split(':') : []));
    const groups = tail ? [...head, ...new Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
    if (groups.length !== 8 || (tail && head.length + tail.length > 7) || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
    return groups.map((group) => parseInt(group, 16));
  }

  // As RFC 5952 writes it: small letters, the longest run of zeros left out.
  function formatIPv6(groups) {
    if (groups.slice(0, 5).every((group) => !group) && groups[5] === 0xffff) return `::ffff:${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    let best = -1;
    let length = 1;
    for (let at = 0; at < 8; at += 1) {
      let end = at;
      while (end < 8 && !groups[end]) end += 1;
      if (end - at > length) { best = at; length = end - at; }
    }
    const write = (part) => part.map((group) => group.toString(16)).join(':');
    return best < 0 ? write(groups) : `${write(groups.slice(0, best))}::${write(groups.slice(best + length))}`;
  }

  // [first address, bits, class]: the registries of special addresses (RFC 6890 and later).
  const SPECIAL4 = [['0.0.0.0', 8, 'reserved'], ['10.0.0.0', 8, 'private'], ['100.64.0.0', 10, 'private'], ['127.0.0.0', 8, 'loopback'], ['169.254.0.0', 16, 'link-local'], ['172.16.0.0', 12, 'private'], ['192.0.0.0', 24, 'reserved'], ['192.0.2.0', 24, 'example'], ['192.168.0.0', 16, 'private'],
    ['198.18.0.0', 15, 'reserved'], ['198.51.100.0', 24, 'example'], ['203.0.113.0', 24, 'example'], ['224.0.0.0', 4, 'multicast'], ['240.0.0.0', 4, 'reserved']].map(([text, bits, name]) => [parseIPv4(text), 2 ** (32 - bits), name]);
  const classOfIPv4 = (value) => (SPECIAL4.find(([first, count]) => value >= first && value < first + count) || [])[2] || 'public';
  function classOfIPv6(groups) {
    const [first, second] = groups;
    if (groups.slice(0, 7).every((group) => !group)) return groups[7] === 1 ? 'loopback' : 'reserved';
    if (groups.slice(0, 5).every((group) => !group) && groups[5] === 0xffff) return classOfIPv4(groups[6] * 65536 + groups[7]);
    if ((first & 0xfe00) === 0xfc00) return 'private';
    if ((first & 0xffc0) === 0xfe80) return 'link-local';
    if ((first & 0xff00) === 0xff00) return 'multicast';
    if ((first === 0x2001 && second === 0xdb8) || (first === 0x3fff && second < 0x1000)) return 'example';
    // Only 2000::/3 has been given out.
    return first >= 0x2000 && first < 0x4000 ? 'public' : 'reserved';
  }

  // Names no one can register: RFC 2606 and 6761, and what routers and companies use inside.
  const EXAMPLE = /(?:^|\.)(?:example(?:\.(?:com|net|org))?|test|invalid)$/;
  const INSIDE = /(?:^|\.)(?:localhost|local|localdomain|lan|internal|intranet|corp|home|home\.arpa)$/;
  // "public", "example" or "private" for a name with a known ending, else null.
  function classOfDomain(name) {
    const plain = name.toLowerCase();
    if (EXAMPLE.test(plain)) return 'example';
    if (INSIDE.test(plain)) return 'private';
    const ending = plain.slice(plain.lastIndexOf('.') + 1);
    // Names of Tor and I2P, which IANA does not list. A name of Tor is a key: 16 or 56 letters and digits.
    if (ending === 'onion') return /(?:^|\.)(?:[a-z2-7]{16}|[a-z2-7]{56})\.onion$/.test(plain) ? 'public' : null;
    if (ending === 'i2p') return 'public';
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7f]*$/.test(ending)) return window.ToolkitTlds.has(ending) ? 'public' : null;
    try { return window.ToolkitTlds.has(new URL(`http://a.${ending}`).hostname.slice(2)) ? 'public' : null; } catch { return null; }
  }

  // Before a number of four parts, words that make it a version or the number of a section.
  const VERSION = /(?:\b(?:v|ver|version|versions|release|build|revision|section|chapter|clause|sürüm|bölüm|madde)[.:=]?\s{0,2}["']?|(?<![\w./-])[A-Za-z][\w.-]{0,40}\/)$/i;
  const isVersion = (text, at) => VERSION.test(text.slice(Math.max(0, at - 48), at));

  /* A value may also follow an escaped line break (\n in JSON and in program text) or an encoded
     sign (%20 in an address) without a gap. The pattern begins with (?<![signs]) or (?<!\p{L}). */
  // "first", a class with all signs it can start with, spares it most places.
  const free = (pattern, first = '') => new RegExp((first && `(?=${first})`) + pattern.source.replace(/^\(\?<!(?:\[((?:\\.|[^\]\\])*)\]|(\\p\{L\}))\)/, (_, signs, letter) => `(?:(?<![%${signs ?? letter}])(?!(?<=\\\\)[nrt])|(?<=\\\\[nrt])|(?<=%[0-9A-Fa-f]{2}))`), pattern.flags);
  // Where an IPv6 or a MAC address may begin: also right after a word and a colon, as in client:2001:db8::1.
  const COLON_START = '(?:(?<![\\w:.%-])(?!(?<=\\\\)[nrt])|(?<=\\\\[nrt])|(?<=%[0-9A-Fa-f]{2})|(?<=(?<![\\w:])\\w{0,30}[G-Zg-z_]\\w{0,30}:))';

  window.ToolkitPatterns = Object.freeze({ free, COLON_START, unwrap, openJson, PatternError, MAX_BYTES, MAX_FOUND, createBreather, readText, writeText, createLines, scan, settle, findValues, luhn, mod97, verhoeff, crc32, parseIPv4, parseIPv6, formatIPv6, classOfIPv4, classOfIPv6, classOfDomain, isVersion });
}());
