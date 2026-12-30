/* Toolkit: assets/js/core/archive.js
   window.ToolkitArchive: reads the contents of ZIP (with ZIP64), TAR (v7,
   ustar, pax and GNU) and gzip files without unpacking them to disk, checks
   each entry against its checksum, and reports what could harm whoever
   unpacks the archive. Every message is a code; the page gives it words. */
(function initArchive() {
  'use strict';

  const { openSource, identify, IDENTIFY_BYTES, dosDate, isoDate } = window.ToolkitBinary;
  const { inflate, InflateError } = window.ToolkitInflate;
  const { crc32 } = window.ToolkitZip;

  /* Codes: "empty", "not-archive", "unsupported" (values.name), "zip-incomplete",
     "zip-split", "zip-damaged", "gzip-damaged", "tar-damaged". */
  class ArchiveError extends Error {
    constructor(code, values = {}) { super(code); this.name = 'ArchiveError'; this.code = code; this.values = values; }
  }

  /* A ZIP or TAR may list millions of entries in a small file. */
  const MAX_ENTRIES = 200000;
  /* So may names: a small gzip file can hold gigabytes of them. The longest real lists stay below this many characters. */
  const MAX_NAMES = 32 * 1024 * 1024;
  /* A gzip file may unpack to a thousand times its size: reading stops here. */
  const MAX_UNPACKED = 8 * 1024 ** 3;

  // Gives the browser a turn. A timer would run once a second in a tab in the background; a message does not wait.
  const pause = () => new Promise((resume) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resume(); }; port2.postMessage(null); });
  /* Long work calls this often: it lets the page live every 50 ms, whatever the file makes of the
     work, and gives false when the work is no longer wanted. */
  let turn = 0;
  const createTurns = (keepGoing) => async () => {
    if (Date.now() - turn > 50) { await pause(); turn = Date.now(); }
    return keepGoing();
  };

  const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
  const u32 = (bytes, at) => (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;
  const u64 = (bytes, at) => u32(bytes, at + 4) * 4294967296 + u32(bytes, at);

  /* ---------- Text ---------- */

  const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

  const utf8 = (bytes) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; } };

  // A ZIP name without the UTF-8 flag is code page 437 by the standard, but
  // many programs write UTF-8 there anyway; valid UTF-8 is read as such.
  function zipText(bytes) {
    const text = utf8(bytes);
    if (text !== null) return text;
    let result = '';
    for (const byte of bytes) result += byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128];
    return result;
  }

  // TAR names are bytes; those that are not UTF-8 are read as Latin-1.
  function tarText(bytes) {
    const end = bytes.indexOf(0);
    const used = end < 0 ? bytes : bytes.subarray(0, end);
    const text = utf8(used);
    if (text !== null) return text;
    let result = '';
    for (const byte of used) result += String.fromCharCode(byte);
    return result;
  }

  /* ---------- Paths ---------- */

  // Where a path leads from the folder it is unpacked in: its parts, or null
  // when ".." takes it out of that folder.
  function resolve(path, from = []) {
    const parts = [...from];
    for (const part of path.split(/[\\/]+/)) {
      if (part === '' || part === '.') continue;
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return parts;
  }

  const isAbsolute = (path) => /^(?:[\\/]|[a-z]:)/i.test(path);
  // What a double click runs: programs, scripts, shortcuts, and Office files that carry macros.
  const PROGRAM = 'exe|scr|com|pif|bat|cmd|msi|msp|hta|cpl|js|jse|vbs|vbe|wsf|wsh|ps1|lnk|jar|reg|dll|iso|img|sh|command|desktop|appimage|app|docm|xlsm|pptm';
  const DOUBLE_EXTENSION = new RegExp(`\\.(?:pdf|docx?|xlsx?|pptx?|rtf|odt|txt|csv|jpe?g|png|gif|bmp|webp|heic|mp3|wav|mp4|avi|mov|mkv|zip|rar|7z|html?)[\\s_.]*\\.(?:${PROGRAM})$`, 'i');
  const PADDED_EXTENSION = new RegExp(`\\s{5}\\.(?:${PROGRAM})$`, 'i');
  // Ordinary names in web projects (index.html.js, data.csv.js), though Windows would run them too.
  const SCRIPT_SUFFIX = /\.(?:html?|csv)\.js$/i;
  const WINDOWS_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)|[<>:"|?*]|[. ]$/i;
  // Characters that change how the rest of a name is shown, and invisible ones.
  // Joiners (U+200C, U+200D) belong in Persian or Indic words and in emoji; between Latin letters they only hide.
  const HIDDEN_CHARACTER = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\p{Script=Latin}\d][\u200c\u200d]+(?=[\p{Script=Latin}\d])/u;
  const JOINER = /[\u200c\u200d]/;
  const UNSEEN = /\p{Default_Ignorable_Code_Point}+/gu;
  // eslint-disable-next-line no-control-regex
  const CONTROL_CHARACTER = /[\x00-\x1f\x7f-\x9f]/;
  // Ordinary trees stay far below this, and many programs fail far above it.
  const DEEP = 100;
  // The longest name: 255 characters on Windows and macOS, 255 bytes on the usual file systems of Linux.
  const LONG_NAME = 255;
  const isLong = (name) => name.length > LONG_NAME || (name.length * 3 > LONG_NAME && new TextEncoder().encode(name).length > LONG_NAME);

  function pathIssues(path) {
    const issues = [];
    if (isAbsolute(path)) issues.push('absolute-path');
    if (resolve(path) === null) issues.push('path-traversal');
    if (CONTROL_CHARACTER.test(path)) issues.push('control-character');
    if (HIDDEN_CHARACTER.test(path)) issues.push('hidden-character');
    else if (JOINER.test(path)) issues.push('joiner');
    const parts = path.split(/[\\/]/).filter(Boolean);
    const name = parts.at(-1) || '';
    // An ending is what is left of it without the characters nobody sees.
    const seen = name.replace(UNSEEN, '');
    if (SCRIPT_SUFFIX.test(seen) && !PADDED_EXTENSION.test(seen) && seen === name) issues.push('script-suffix');
    else if (SCRIPT_SUFFIX.test(seen) || DOUBLE_EXTENSION.test(seen) || PADDED_EXTENSION.test(seen)) issues.push('disguised-program');
    if (parts.length > DEEP) issues.push('deep-path');
    if (parts.some(isLong)) issues.push('long-name');
    if (path.split('/').some((part) => part && part !== '.' && part !== '..' && WINDOWS_NAME.test(part)) && !/^[a-z]:/i.test(path)) issues.push('windows-name');
    if (path.includes('\\')) issues.push('backslash');
    return issues;
  }

  const LEVELS = {
    danger: ['path-traversal', 'absolute-path', 'link-outside', 'through-link', 'overlap', 'header-mismatch', 'ambiguous-end', 'hidden-entry', 'disguised-program', 'hidden-character'],
    warning: ['duplicate', 'control-character', 'case-collision', 'deep-path', 'long-name', 'high-ratio', 'device', 'special-mode', 'outside-file', 'prefix-data', 'trailing-data', 'gap-data', 'count-mismatch', 'directory-size', 'header-damaged', 'no-end', 'truncated', 'gzip-checksum', 'gzip-size', 'gzip-corrupt', 'limit', 'unpacked-limit'],
    info: ['encrypted', 'script-suffix', 'joiner', 'windows-name', 'backslash', 'nested-archive', 'unsupported-method', 'signing-block', 'updated', 'members']
  };
  const LEVEL_OF = Object.fromEntries(Object.entries(LEVELS).flatMap(([level, codes]) => codes.map((code) => [code, level])));

  /* Entries stored behind a link that came before them. Sorted, with a separator
     no key holds, a link stands right before everything inside it, so one pass
     finds them however deep the paths are. */
  function behindLinks(keys, links) {
    const found = [];
    if (!links.size) return found;
    // eslint-disable-next-line no-control-regex
    const plain = (key) => `${key.replace(/[\0\x01]/g, (character) => (character === '\0' ? '\x01\x02' : '\x01\x03')).replaceAll('/', '\0')}\0`;
    const sorted = keys.map(({ key, index }) => ({ key: plain(key), index, link: links.has(key) && links.get(key) === index }));
    sorted.sort((a, b) => (a.key < b.key ? -1 : Number(a.key > b.key)));
    const around = []; // the links the current key is in, outermost first, each with the earliest index so far
    for (const { key, index, link } of sorted) {
      while (around.length && !key.startsWith(around.at(-1).key)) around.pop();
      // A link is not inside itself, nor is a later entry with its very path.
      const outer = around.at(-1)?.key === key ? around.at(-2) : around.at(-1);
      if (outer && outer.first < index) found.push(index);
      if (link) around.push({ key, first: Math.min(index, outer ? outer.first : index) });
    }
    return found;
  }

  /* What can be said once every entry is known: the per-entry codes gathered
     into one list, with how many entries each concerns. A long list is worked
     through in short turns, so that the page stays alive; null when stopped. */
  async function review(archive, keepGoing) {
    const { entries, issues } = archive;
    const byPath = new Map();
    const byFolded = new Map();
    const links = new Map(); // the first link at each path
    const keys = [];
    const bundles = new Set();
    let unpacked = 0;
    const turns = createTurns(keepGoing);
    for (const [index, entry] of entries.entries()) {
      if (!(await turns())) return null;
      const add = (code) => { if (!entry.issues.includes(code)) entry.issues.push(code); };
      pathIssues(entry.path).forEach(add);
      unpacked += entry.size || 0;
      const parts = resolve(entry.path);
      if (parts) {
        const key = parts.join('/');
        keys.push({ key, index });
        // A macOS program is a folder: name the first entry of each one that is disguised.
        const seen = key.replace(UNSEEN, '');
        const bundle = /\.app(?:\/|$)/i.test(seen) ? parts.findIndex((part) => { const own = part.replace(UNSEEN, ''); return /\.app$/i.test(own) && DOUBLE_EXTENSION.test(own); }) : -1;
        if (bundle >= 0) {
          const folder = parts.slice(0, bundle + 1).join('/');
          if (!bundles.has(folder)) add('disguised-program');
          bundles.add(folder);
        }
        // A folder may be listed twice without harm.
        const before = byPath.get(key);
        if (before !== undefined) {
          if (!(entry.type === 'directory' && entries[before].type === 'directory')) {
            if (links.has(key) && entry.type !== 'symlink') add('through-link');
            add(archive.format === 'zip' ? 'duplicate' : 'updated');
          }
        } else {
          byPath.set(key, index);
          const folded = key.normalize('NFC').toLowerCase();
          if (byFolded.has(folded)) add('case-collision');
          else byFolded.set(folded, index);
        }
        if (entry.type === 'symlink' && entry.link !== undefined) {
          if (isAbsolute(entry.link) || resolve(entry.link, parts.slice(0, -1)) === null) add('link-outside');
        }
        if (entry.type === 'symlink' && !links.has(key)) links.set(key, index);
        if (entry.type === 'hardlink' && (isAbsolute(entry.link) || resolve(entry.link) === null)) add('link-outside');
      }
      if (entry.type === 'device') add('device');
      if (entry.type !== 'symlink' && entry.type !== 'directory' && entry.mode !== undefined && entry.mode & 0o6000) add('special-mode');
      if (entry.encrypted) add('encrypted');
      if (entry.type === 'file' && /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz|zst|cab|jar|iso)$/i.test(entry.path)) add('nested-archive');
    }
    // An earlier link that a path goes through leads elsewhere.
    for (const index of behindLinks(keys, links)) if (!entries[index].issues.includes('through-link')) entries[index].issues.push('through-link');
    archive.unpacked = unpacked;
    // A plain TAR is as large as its contents, unless they are sparse files.
    const packs = archive.format !== 'tar' || entries.some((entry) => entry.sparse);
    if (packs && unpacked >= 10 * 1024 * 1024 && unpacked / archive.size >= 100) issues.push({ code: 'high-ratio', values: { ratio: unpacked / archive.size } });
    const counts = new Map();
    for (const entry of entries) for (const code of entry.issues) counts.set(code, (counts.get(code) || 0) + 1);
    for (const [code, count] of counts) issues.push({ code, count });
    const order = { danger: 0, warning: 1, info: 2 };
    for (const issue of issues) issue.level = LEVEL_OF[issue.code] || 'warning';
    issues.sort((a, b) => order[a.level] - order[b.level]);
    return archive;
  }

  function unixType(mode) {
    const kind = mode & 0xf000;
    return { 0x8000: 'file', 0x4000: 'directory', 0xa000: 'symlink', 0x2000: 'device', 0x6000: 'device', 0x1000: 'other', 0xc000: 'other' }[kind] || null;
  }

  // "rwxr-xr-x", with s and t for the special bits.
  function modeText(mode) {
    let text = '';
    for (let shift = 6; shift >= 0; shift -= 3) {
      const special = shift === 0 ? mode & 0o1000 : mode & (shift === 6 ? 0o4000 : 0o2000);
      const letter = shift === 0 ? 't' : 's';
      const run = mode & (1 << shift);
      text += (mode & (4 << shift) ? 'r' : '-') + (mode & (2 << shift) ? 'w' : '-') + (special ? (run ? letter : letter.toUpperCase()) : run ? 'x' : '-');
    }
    return text;
  }

  // Seconds since 1970 as "2026-12-28 10:00:00", in UTC.
  function unixDate(seconds) {
    const iso = isoDate(Math.floor(seconds) * 1000);
    return iso ? iso.slice(0, 19).replace('T', ' ') : null;
  }

  /* ---------- ZIP ---------- */

  const METHODS = { 0: 'Stored', 1: 'Shrink', 6: 'Implode', 8: 'Deflate', 9: 'Deflate64', 12: 'BZIP2', 14: 'LZMA', 93: 'Zstandard', 94: 'MP3', 95: 'XZ', 96: 'JPEG', 97: 'WavPack', 98: 'PPMd', 99: 'AES' };
  const methodName = (id) => METHODS[id] || `#${id}`;

  // The end record: every place in the last 64 KB that is one and points to a directory.
  async function endRecords(source) {
    const from = Math.max(0, source.size - 65557);
    const tail = (await source.read(from, source.size - from)).slice();
    const found = [];
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail[at] !== 0x50 || u32(tail, at) !== 0x06054b50) continue;
      const position = from + at;
      const record = {
        position, disk: u16(tail, at + 4), directoryDisk: u16(tail, at + 6), count: u16(tail, at + 10), directorySize: u32(tail, at + 12), directoryOffset: u32(tail, at + 16),
        comment: tail.slice(at + 22, at + 22 + u16(tail, at + 20)), end: position + 22 + u16(tail, at + 20)
      };
      if (record.end > source.size) continue;
      let boundary = position;
      const locator = position >= 20 ? await source.read(position - 20, 20) : new Uint8Array(0);
      if (locator.length === 20 && u32(locator, 0) === 0x07064b50) {
        const declared = u64(locator, 8);
        for (const candidate of [position - 76, declared]) {
          if (candidate < 0 || candidate + 56 > source.size) continue;
          const wide = await source.read(candidate, 56);
          if (u32(wide, 0) !== 0x06064b50) continue;
          Object.assign(record, { zip64: true, disk: u32(wide, 16), directoryDisk: u32(wide, 20), count: u64(wide, 32), directorySize: u64(wide, 40), directoryOffset: u64(wide, 48) });
          boundary = candidate;
          break;
        }
      }
      // The directory is at the offset the record states or, when something was
      // put in front of the archive and its offsets are all too small, right
      // before the record. Its stated size may be wrong; the offset comes first.
      for (const start of [record.directoryOffset, boundary - record.directorySize]) {
        if (start < 0 || start > boundary) continue;
        const first = await source.read(start, 4);
        if (record.count ? first.length === 4 && u32(first, 0) === 0x02014b50 : record.directorySize === 0) {
          found.push({ ...record, boundary, start, shift: start - record.directoryOffset });
          break;
        }
      }
    }
    return found;
  }

  function zipExtra(bytes, entry, wanted) {
    for (let at = 0; at + 4 <= bytes.length;) {
      const id = u16(bytes, at);
      const length = u16(bytes, at + 2);
      const data = bytes.subarray(at + 4, at + 4 + length);
      at += 4 + length;
      if (data.length < length) return;
      if (id === 0x0001) {
        // Only the fields that overflowed are there, in this order.
        let from = 0;
        for (const field of wanted) {
          if (from + 8 > data.length) break;
          entry[field] = u64(data, from);
          from += 8;
        }
      } else if (id === 0x5455 && data[0] & 1 && data.length >= 5) {
        const date = unixDate(u32(data, 1) | 0);
        if (date) { entry.modified = date; entry.utc = true; }
      } else if (id === 0x000a && data.length >= 32 && u16(data, 4) === 1 && !entry.utc) {
        const date = isoDate(u64(data, 8) / 10000 - 11644473600000);
        if (date) { entry.modified = date.slice(0, 19).replace('T', ' '); entry.utc = true; }
      } else if (id === 0x7075 && data[0] === 1 && data.length > 5 && u32(data, 1) === crc32(entry.nameBytes)) {
        entry.path = utf8(data.subarray(5)) ?? entry.path;
      } else if (id === 0x9901 && data.length >= 7) {
        entry.aes = [0, 128, 192, 256][data[4]] || 0;
        entry.methodId = u16(data, 5);
        entry.method = methodName(entry.methodId);
      }
    }
  }

  async function readZip(source, { keepGoing, onProgress }) {
    const records = await endRecords(source);
    if (!records.length) {
      const start = await source.read(0, 4);
      if (start.length === 4 && (u32(start, 0) === 0x04034b50 || u32(start, 0) === 0x08074b50)) throw new ArchiveError('zip-incomplete');
      return null;
    }
    const turns = createTurns(keepGoing);
    const record = records[0];
    if (record.disk !== 0 || record.directoryDisk !== 0) throw new ArchiveError('zip-split');
    const archive = { format: 'zip', name: 'ZIP', size: source.size, entries: [], issues: [], comment: zipText(record.comment) };
    if (records.length > 1) archive.issues.push({ code: 'ambiguous-end' });
    // Zeros up to a round size are padding, as programs writing to a tape or pipe leave.
    const rest = await source.read(record.end, source.size - record.end);
    if (rest.some((byte) => byte !== 0)) archive.issues.push({ code: 'trailing-data', values: { bytes: rest.length, offset: record.end } });

    const directory = (await source.read(record.start, record.boundary - record.start)).slice();
    let at = 0;
    while (at + 46 <= directory.length && u32(directory, at) === 0x02014b50) {
      if (!(await turns())) return null;
      if (archive.entries.length >= MAX_ENTRIES) { archive.issues.push({ code: 'limit', values: { count: MAX_ENTRIES } }); break; }
      const nameLength = u16(directory, at + 28);
      const extraLength = u16(directory, at + 30);
      const commentLength = u16(directory, at + 32);
      const next = at + 46 + nameLength + extraLength + commentLength;
      if (next > directory.length) break;
      const nameBytes = directory.subarray(at + 46, at + 46 + nameLength);
      const flags = u16(directory, at + 8);
      const host = directory[at + 5];
      const attributes = u32(directory, at + 38);
      const entry = {
        path: zipText(nameBytes), nameBytes, type: 'file', flags, methodId: u16(directory, at + 10), storedMethod: u16(directory, at + 10),
        method: methodName(u16(directory, at + 10)), modified: dosDate(u16(directory, at + 14), u16(directory, at + 12)), utc: false,
        crc: u32(directory, at + 16), packed: u32(directory, at + 20), size: u32(directory, at + 24), offset: u32(directory, at + 42),
        encrypted: Boolean(flags & 1), issues: []
      };
      const wanted = [['size', entry.size], ['packed', entry.packed], ['offset', entry.offset]].filter(([, value]) => value === 0xffffffff).map(([field]) => field);
      zipExtra(directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength), entry, wanted);
      if (commentLength) entry.comment = zipText(directory.subarray(next - commentLength, next));
      if ((host === 3 || host === 19) && attributes >>> 16) {
        entry.mode = (attributes >>> 16) & 0o7777;
        entry.type = unixType(attributes >>> 16) || 'file';
      }
      if (entry.type === 'file' && (/[/]$/.test(entry.path) || (entry.size === 0 && attributes & 16 && host !== 3))) entry.type = 'directory';
      entry.offset += record.shift;
      archive.entries.push(entry);
      at = next;
    }
    const complete = at === directory.length;
    if (!complete && !archive.issues.some((issue) => issue.code === 'limit')) archive.issues.push({ code: 'header-damaged', values: { offset: record.start + at } });
    if (complete && directory.length !== record.directorySize) archive.issues.push({ code: 'directory-size', values: { declared: record.directorySize, found: directory.length } });
    if (archive.entries.length !== record.count && complete) archive.issues.push({ code: 'count-mismatch', values: { declared: record.count, found: archive.entries.length } });

    // Each entry's own header, in file order, against what the directory says.
    const near = openSource(source.blob, 65536);
    const inOrder = [...archive.entries].sort((a, b) => a.offset - b.offset);
    let previousEnd = 0;
    let first = true;
    for (let index = 0; index < inOrder.length; index += 1) {
      if (!(await turns())) return null;
      if (index % 256 === 0) onProgress(index / inOrder.length);
      const entry = inOrder[index];
      const header = await near.read(entry.offset, 30);
      if (entry.offset >= record.start || header.length < 30 || u32(header, 0) !== 0x04034b50) { entry.issues.push('header-damaged'); continue; }
      const flags = u16(header, 6);
      const nameLength = u16(header, 26);
      const extraLength = u16(header, 28);
      const local = { crc: u32(header, 14), packed: u32(header, 18), size: u32(header, 22), storedMethod: u16(header, 8), nameBytes: null };
      const rest = await near.read(entry.offset + 30, nameLength + extraLength);
      local.nameBytes = rest.subarray(0, nameLength);
      const wide = [['size', local.size], ['packed', local.packed]].filter(([, value]) => value === 0xffffffff).map(([field]) => field);
      if (wide.length) zipExtra(rest.subarray(nameLength), local, wide);
      entry.dataOffset = entry.offset + 30 + nameLength + extraLength;
      const end = entry.dataOffset + entry.packed;
      const sameName = local.nameBytes.length === entry.nameBytes.length && local.nameBytes.every((byte, place) => byte === entry.nameBytes[place]);
      // With flag 8 the header was written before the data: it may hold zeros,
      // or the mark for "see ZIP64", but not other numbers.
      const streamed = Boolean(flags & 8);
      // Central directory encryption (flag 13) masks the local header on purpose.
      const masked = Boolean(entry.flags & 0x2000);
      const agrees = (field) => local[field] === entry[field] || (streamed && (local[field] === 0 || (field !== 'crc' && local[field] === 0xffffffff)));
      const sameNumbers = agrees('crc') && agrees('packed') && agrees('size');
      if (!masked && (!sameName || local.storedMethod !== entry.storedMethod || !sameNumbers || (flags & 1) !== (entry.flags & 1))) {
        entry.issues.push('header-mismatch');
        if (!sameName) entry.localPath = zipText(local.nameBytes);
      }
      if (end > record.start) { entry.issues.push('outside-file'); }
      if (entry.offset < previousEnd) entry.issues.push('overlap');
      else if (entry.offset > previousEnd) await gap(previousEnd, entry.offset, first);
      first = false;
      let after = end;
      if (streamed) after += await descriptorLength(near, end, entry);
      if (end <= record.start) previousEnd = Math.max(previousEnd, after);
      entry.streamed = streamed;
    }
    if (inOrder.length && previousEnd < record.start && previousEnd > 0) await gap(previousEnd, record.start, false);
    else if (!inOrder.length && record.start > 0) await gap(0, record.start, true);

    // Bytes that belong to no entry. A local header there is a file the
    // directory does not list, so most programs never show it.
    async function gap(from, to, atStart) {
      if (to <= from) return;
      const bytes = await source.read(Math.max(from, to - 16), 16);
      if (!atStart && to === record.start && String.fromCharCode(...bytes) === 'APK Sig Block 42') { archive.issues.push({ code: 'signing-block', values: { bytes: to - from, offset: from } }); return; }
      const head = await source.read(from, 4);
      if (!atStart && head.length === 4 && u32(head, 0) === 0x04034b50) {
        const lengths = await source.read(from, 30);
        const name = lengths.length === 30 ? zipText(await source.read(from + 30, u16(lengths, 26))) : '';
        archive.issues.push({ code: 'hidden-entry', values: { offset: from, name } });
        return;
      }
      // Padding with zeros, as alignment tools leave, hides nothing.
      let zeros = !atStart;
      for (let offset = from; zeros && offset < to; offset += 65536) zeros = (await source.read(offset, Math.min(65536, to - offset))).every((byte) => byte === 0);
      if (!zeros) archive.issues.push({ code: atStart ? 'prefix-data' : 'gap-data', values: { bytes: to - from, offset: from } });
    }

    for (const entry of archive.entries) {
      if (!(await turns())) return null;
      if (!entry.encrypted && entry.type !== 'directory' && ![0, 8].includes(entry.methodId)) entry.issues.push('unsupported-method');
      // A link's target is the entry's content.
      if (entry.type === 'symlink' && !entry.encrypted && entry.size <= 4096 && entry.dataOffset !== undefined && [0, 8].includes(entry.methodId)) {
        const result = await unpackZip(source, entry, { keep: true });
        if (result.status === 'ok') entry.link = zipText(new Uint8Array(await new Blob(result.parts).arrayBuffer()));
      }
    }
    return archive;
  }

  // The record after streamed data: with or without a signature, sizes of 4 or 8 bytes.
  async function descriptorLength(near, at, entry) {
    const bytes = await near.read(at, 24);
    const signed = bytes.length >= 4 && u32(bytes, 0) === 0x08074b50 ? 4 : 0;
    if (bytes.length >= signed + 20 && u32(bytes, signed) === entry.crc && u64(bytes, signed + 4) === entry.packed && u64(bytes, signed + 12) === entry.size) return signed + 20;
    if (bytes.length >= signed + 12 && u32(bytes, signed) === entry.crc && u32(bytes, signed + 4) === entry.packed && u32(bytes, signed + 8) === entry.size) return signed + 12;
    return 0;
  }

  async function* storedParts(source, from, length) {
    for (let at = 0; at < length; at += 1048576) {
      const part = await source.read(from + at, Math.min(1048576, length - at));
      if (!part.length) throw new InflateError('truncated');
      yield part;
      if (part.length < Math.min(1048576, length - at)) throw new InflateError('truncated');
    }
  }

  /* Unpacks one ZIP entry and checks it. status: "ok", "checksum", "size",
     "corrupt", "truncated", "encrypted", "unsupported", or null when stopped. */
  async function unpackZip(source, entry, { keep = false, keepGoing = () => true } = {}) {
    if (entry.encrypted) return { status: 'encrypted' };
    if (![0, 8].includes(entry.methodId)) return { status: 'unsupported' };
    if (entry.dataOffset === undefined) return { status: 'corrupt' };
    const parts = [];
    const state = {};
    let size = 0;
    let crc = 0;
    try {
      const end = Math.min(entry.dataOffset + entry.packed, source.size);
      const stream = entry.methodId === 8 ? inflate(source.read, entry.dataOffset, end, state) : storedParts(source, entry.dataOffset, entry.packed);
      const turns = createTurns(keepGoing);
      for await (const part of stream) {
        if (!(await turns())) return { status: null };
        size += part.length;
        // More than was promised: no need to unpack a bomb to know it is wrong.
        if (size > entry.size) return { status: 'size', size };
        crc = crc32(part, crc);
        if (keep) parts.push(part.slice());
      }
    } catch (error) {
      if (error instanceof InflateError) return { status: error.code, size };
      throw error;
    }
    if (size !== entry.size || (entry.methodId === 8 && state.end !== entry.dataOffset + entry.packed)) return { status: 'size', size };
    if (crc !== entry.crc) return { status: 'checksum', size, crc };
    return { status: 'ok', size, crc, parts };
  }

  /* ---------- Streams ---------- */

  // A file read in order; skipping costs nothing.
  function fileStream(source) {
    let at = 0;
    return {
      get position() { return at; },
      async read(length) { const bytes = await source.read(at, length); at += bytes.length; return bytes; },
      async skip(length) { const count = Math.min(length, source.size - at); at += count; return count; }
    };
  }

  // The same over the parts a generator yields.
  function partStream(parts) {
    let part = new Uint8Array(0);
    let used = 0;
    let at = 0;
    let done = false;
    async function more() {
      if (done) return false;
      const next = await parts.next();
      if (next.done) { done = true; return false; }
      part = next.value;
      used = 0;
      return true;
    }
    return {
      get position() { return at; },
      async read(length) {
        if (part.length - used >= length) { const bytes = part.subarray(used, used + length); used += length; at += length; return bytes; }
        const bytes = new Uint8Array(length);
        let filled = 0;
        while (filled < length) {
          if (used >= part.length && !(await more())) break;
          const count = Math.min(length - filled, part.length - used);
          bytes.set(part.subarray(used, used + count), filled);
          filled += count; used += count; at += count;
        }
        return bytes.subarray(0, filled);
      },
      async skip(length) {
        let left = length;
        while (left) {
          if (used >= part.length && !(await more())) break;
          const count = Math.min(left, part.length - used);
          left -= count; used += count; at += count;
        }
        return length - left;
      }
    };
  }

  /* ---------- gzip ---------- */

  const SYSTEMS = { 0: 'FAT', 3: 'Unix', 7: 'Macintosh', 10: 'TOPS-20', 11: 'NTFS' };

  async function gzipHeader(source, offset) {
    const fixed = await source.read(offset, 10);
    if (fixed.length < 10 || fixed[0] !== 0x1f || fixed[1] !== 0x8b) return null;
    const flags = fixed[3];
    if (fixed[2] !== 8 || flags & 0xe0) return { damaged: true };
    const header = { modified: u32(fixed, 4) ? unixDate(u32(fixed, 4)) : null, system: SYSTEMS[fixed[9]] || null };
    let at = offset + 10;
    if (flags & 4) {
      const length = await source.read(at, 2);
      if (length.length < 2) return { damaged: true };
      at += 2 + u16(length, 0);
    }
    for (const [flag, field] of [[8, 'name'], [16, 'comment']]) {
      if (!(flags & flag)) continue;
      const bytes = await source.read(at, 65536);
      const end = bytes.indexOf(0);
      if (end < 0) return { damaged: true };
      header[field] = tarText(bytes.subarray(0, end));
      at += end + 1;
    }
    if (flags & 2) {
      const stored = await source.read(at, 2);
      if (stored.length < 2 || u16(stored, 0) !== (crc32((await source.read(offset, at - offset)).slice()) & 0xffff)) return { damaged: true };
      at += 2;
    }
    return at > source.size ? { damaged: true } : { ...header, dataOffset: at };
  }

  /* Every member of a gzip file in turn, as one stream. report gathers what was
     found: the first header, the number of members, and a problem's code. */
  async function* gunzip(source, report, { keepGoing = () => true, onProgress = () => {}, limit = MAX_UNPACKED } = {}) {
    const turns = createTurns(keepGoing);
    let offset = 0;
    report.members = 0;
    report.unpacked = 0;
    while (offset < source.size) {
      if (!(await turns())) { report.stopped = true; return; }
      const header = await gzipHeader(source, offset);
      if (!header) {
        // Zeros after the last member are padding, as gzip itself accepts.
        const rest = await source.read(offset, 65536);
        if (!(rest.every((byte) => byte === 0) && offset + rest.length === source.size)) report.trailing = { bytes: source.size - offset, offset };
        return;
      }
      if (header.damaged) { report.problem = 'gzip-corrupt'; return; }
      if (!report.members) report.header = header;
      report.members += 1;
      const state = {};
      let crc = 0;
      let size = 0;
      try {
        for await (const part of inflate(source.read, header.dataOffset, source.size, state)) {
          if (!(await turns())) { report.stopped = true; return; }
          crc = crc32(part, crc);
          size += part.length;
          report.unpacked += part.length;
          onProgress(Math.min(1, offset / source.size));
          yield part;
          if (report.unpacked > limit) { report.problem = 'unpacked-limit'; return; }
        }
      } catch (error) {
        if (!(error instanceof InflateError)) throw error;
        report.problem = error.code === 'truncated' ? 'truncated' : 'gzip-corrupt';
        return;
      }
      const trailer = await source.read(state.end, 8);
      if (trailer.length < 8) { report.problem = 'truncated'; return; }
      if (u32(trailer, 0) !== crc) { report.problem = 'gzip-checksum'; return; }
      if (u32(trailer, 4) !== size % 4294967296) { report.problem = 'gzip-size'; return; }
      offset = state.end + 8;
    }
  }

  /* ---------- TAR ---------- */

  // An octal number ended by a space or zero, or GNU's binary form (first bit set). NaN when it is neither.
  function tarNumber(bytes) {
    if (bytes[0] & 0x80) {
      const negative = bytes[0] === 0xff;
      let value = negative ? -1 : bytes[0] & 0x7f;
      for (let index = 1; index < bytes.length; index += 1) value = value * 256 + bytes[index];
      return Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : NaN;
    }
    const text = String.fromCharCode(...bytes).replace(/\0[^]*$/, '').trim();
    return text === '' ? 0 : /^[0-7]+$/.test(text) ? parseInt(text, 8) : NaN;
  }

  // The checksum counts its own field as spaces. Some old programs summed signed bytes.
  function tarChecksum(block) {
    const stored = tarNumber(block.subarray(148, 156));
    let sum = 0;
    let signed = 0;
    for (let index = 0; index < 512; index += 1) {
      const byte = index >= 148 && index < 156 ? 32 : block[index];
      sum += byte;
      signed += byte > 127 ? byte - 256 : byte;
    }
    return stored === sum || stored === signed;
  }

  const isZero = (block) => block.every((byte) => byte === 0);
  const isTarHeader = (block) => block.length === 512 && !isZero(block) && tarChecksum(block);

  /* pax records: "length key=value\n", the length counting itself. A header may
     hold millions of them, or one of many megabytes, that the reader has to
     look at again for every entry, so only these are kept. */
  const PAX_TEXT = ['path', 'linkpath', 'uname', 'gname', 'uid', 'gid', 'GNU.sparse.name'];
  const PAX_NUMBERS = ['mtime', 'size', 'GNU.sparse.realsize', 'GNU.sparse.size'];
  const PAX_KEYS = new Map([...PAX_TEXT, ...PAX_NUMBERS].map((key) => [key, PAX_NUMBERS.includes(key)]));
  // null when a record is damaged, undefined when stopped.
  async function paxRecords(bytes, turns) {
    const records = {};
    let count = 0;
    for (let at = 0; at < bytes.length;) {
      if ((count += 1) % 1024 === 0 && !(await turns())) return undefined;
      const space = bytes.indexOf(32, at);
      if (space < 0) return bytes.subarray(at).every((byte) => byte === 0) ? records : null;
      const length = Number(tarText(bytes.subarray(at, space)));
      if (!Number.isInteger(length) || length <= space - at + 1 || at + length > bytes.length || bytes[at + length - 1] !== 10) return null;
      const record = bytes.subarray(space + 1, at + length - 1);
      const equals = record.indexOf(61);
      if (equals < 0) return null;
      const key = equals < 32 ? tarText(record.subarray(0, equals)) : '';
      const value = record.subarray(equals + 1);
      // No number is this long; what is not one is dealt with where it is used.
      if (PAX_KEYS.has(key)) records[key] = PAX_KEYS.get(key) && value.length > 100 ? 'too long' : utf8(value) ?? tarText(value);
      at += length;
    }
    return records;
  }

  const TAR_TYPES = { 0: 'file', 48: 'file', 49: 'hardlink', 50: 'symlink', 51: 'device', 52: 'device', 53: 'directory', 54: 'other', 55: 'file', 83: 'file', 68: 'directory' };

  /* Reads a TAR from a stream. The caller has checked that it starts as one. */
  async function readTar(stream, archive, { keepGoing }) {
    let shared = {};
    let own = {};
    let longName = null;
    let longLink = null;
    let ended = false;
    let names = 0;
    const turns = createTurns(keepGoing);
    const text = (bytes) => tarText(bytes);
    while (!ended) {
      if (!(await turns())) return null;
      const offset = stream.position;
      const block = (await stream.read(512)).slice();
      if (!block.length) { archive.issues.push({ code: 'no-end' }); break; }
      if (block.length < 512) { archive.issues.push({ code: 'truncated', values: { offset } }); break; }
      if (isZero(block)) { ended = true; break; }
      if (!tarChecksum(block)) { archive.issues.push({ code: 'header-damaged', values: { offset } }); break; }
      const type = block[156];
      const size = tarNumber(block.subarray(124, 136));
      if (!Number.isFinite(size) || size < 0) { archive.issues.push({ code: 'header-damaged', values: { offset } }); break; }

      // Headers that describe the entry after them.
      if ([0x78, 0x67, 0x4c, 0x4b].includes(type)) { // x, g, L, K
        const padded = Math.ceil(size / 512) * 512;
        if (size > 16777216) { archive.issues.push({ code: 'header-damaged', values: { offset } }); break; }
        const data = (await stream.read(padded)).slice(0, size);
        if (data.length < size) { archive.issues.push({ code: 'truncated', values: { offset } }); break; }
        if (type === 0x4c) longName = text(data);
        else if (type === 0x4b) longLink = text(data);
        else {
          const records = await paxRecords(data, turns);
          if (records === undefined) return null;
          if (!records) { archive.issues.push({ code: 'header-damaged', values: { offset } }); break; }
          if (type === 0x67) shared = { ...shared, ...records };
          else own = records;
        }
        continue;
      }

      const pax = { ...shared, ...own };
      const magic = String.fromCharCode(...block.subarray(257, 263));
      const prefix = magic === 'ustar\0' ? text(block.subarray(345, 500)) : '';
      const shortName = text(block.subarray(0, 100));
      const path = pax['GNU.sparse.name'] || pax.path || longName || (prefix ? `${prefix}/${shortName}` : shortName);
      const link = pax.linkpath || longLink || text(block.subarray(157, 257));
      const user = pax.uname || text(block.subarray(265, 297)) || pax.uid || tarNumber(block.subarray(108, 116));
      const group = pax.gname || text(block.subarray(297, 329)) || pax.gid || tarNumber(block.subarray(116, 124));
      const owner = `${user}/${group}`;
      names += path.length + link.length + owner.length;
      if (archive.entries.length >= MAX_ENTRIES || names > MAX_NAMES) { archive.issues.push({ code: 'limit', values: { count: archive.entries.length } }); return archive; }
      const modified = pax.mtime === undefined ? tarNumber(block.subarray(136, 148)) : Number(pax.mtime);
      let length = pax.size === undefined ? size : Number(pax.size);
      if (!Number.isSafeInteger(length) || length < 0) { archive.issues.push({ code: 'header-damaged', values: { offset } }); break; }
      let kind = TAR_TYPES[type] || 'other';
      // Before ustar, a folder was a file whose name ends in a slash.
      if (kind === 'file' && path.endsWith('/')) kind = 'directory';
      // Links, devices, folders and pipes (types 1 to 6) have no data,
      // whatever their size field says.
      if (type >= 49 && type <= 54) length = 0;
      const entry = { path, type: kind, size: length, packed: length, method: null, modified: Number.isFinite(modified) ? unixDate(modified) : null, utc: true, mode: tarNumber(block.subarray(100, 108)) & 0o7777, offset, issues: [] };
      entry.owner = owner;
      if (kind === 'symlink' || kind === 'hardlink') entry.link = link;
      if (type === 83) {
        // Old GNU sparse files: the real size, then maps in further blocks.
        entry.sparse = true;
        entry.size = tarNumber(block.subarray(483, 495));
        let more = block[482];
        while (more) {
          const extension = await stream.read(512);
          if (extension.length < 512) break;
          more = extension[504];
        }
      } else if (pax['GNU.sparse.realsize'] || pax['GNU.sparse.size']) {
        entry.sparse = true;
        entry.size = Number(pax['GNU.sparse.realsize'] || pax['GNU.sparse.size']);
      }
      if (!Number.isSafeInteger(entry.size)) entry.size = length;
      entry.dataOffset = stream.position;
      archive.entries.push(entry);
      own = {};
      longName = null;
      longLink = null;
      // The padding after the last entry's data may be missing without loss.
      const skipped = await stream.skip(length);
      if (skipped < length) { entry.issues.push('truncated'); break; }
      await stream.skip((512 - (length % 512)) % 512);
    }
    if (ended) {
      // Programs fill the rest of the last record with zeros; anything else is extra.
      const after = stream.position;
      for (;;) {
        const rest = await stream.read(65536);
        if (!rest.length) break;
        if (!(await turns())) return null;
        const place = rest.findIndex((byte) => byte !== 0);
        if (place >= 0) {
          const offset = stream.position - rest.length + place;
          const total = stream.position - offset + await stream.skip(Number.MAX_SAFE_INTEGER);
          archive.issues.push({ code: 'trailing-data', values: { bytes: total, offset: Math.max(offset, after) } });
          break;
        }
      }
    }
    return archive;
  }

  async function readGzip(source, name, options) {
    const report = {};
    const parts = gunzip(source, report, options);
    const first = await parts.next();
    if (report.stopped) return null;
    if (!report.members) throw new ArchiveError('gzip-damaged');
    const head = first.done ? new Uint8Array(0) : first.value;
    if (first.done && report.problem) throw new ArchiveError(report.problem === 'truncated' ? 'gzip-truncated' : 'gzip-damaged');
    const whole = (async function* whole() { if (!first.done) { yield head; yield* parts; } })();
    const archive = { format: 'gzip', name: 'gzip', size: source.size, entries: [], issues: [], comment: report.header.comment || '' };
    if (isTarHeader(head.subarray(0, 512))) {
      archive.format = 'tar.gz';
      archive.name = 'TAR + gzip';
      const stream = partStream(whole);
      if (!(await readTar(stream, archive, options))) return null;
      // The checksum is at the end, so the rest is unpacked too.
      await stream.skip(Number.MAX_SAFE_INTEGER);
    } else {
      for await (const part of whole) void part;
      const path = report.header.name || name.replace(/\.(?:gz|gzip)$/i, '').replace(/\.svgz$/i, '.svg') || 'data';
      archive.entries.push({ path, type: 'file', size: report.unpacked, packed: source.size, method: 'Deflate', modified: report.header.modified, utc: true, offset: 0, dataOffset: 0, issues: [] });
    }
    if (report.stopped) return null;
    archive.unpackedStream = report.unpacked;
    archive.verified = !report.problem;
    if (report.problem) {
      // A cut stream also looks like a TAR without an end; one message is enough.
      archive.issues = archive.issues.filter((issue) => !['no-end', 'truncated'].includes(issue.code));
      archive.issues.push({ code: report.problem });
    }
    if (report.members > 1) archive.issues.push({ code: 'members', values: { count: report.members } });
    if (report.trailing) archive.issues.push({ code: 'trailing-data', values: report.trailing });
    return archive;
  }

  /* ---------- Entry points ---------- */

  /* Opens a File or Blob. Resolves to the archive, or to null when keepGoing()
     turned false; throws ArchiveError when it cannot be read. */
  async function open(file, { keepGoing = () => true, onProgress = () => {} } = {}) {
    const source = openSource(file);
    const options = { keepGoing, onProgress };
    if (!source.size) throw new ArchiveError('empty');
    const head = (await source.read(0, IDENTIFY_BYTES)).slice();
    let archive;
    if (head[0] === 0x1f && head[1] === 0x8b) {
      archive = await readGzip(source, file.name || '', options);
    } else if (isTarHeader(head.subarray(0, 512))) {
      archive = await readTar(fileStream(source), { format: 'tar', name: 'TAR', size: source.size, entries: [], issues: [], comment: '' }, options);
    } else {
      archive = await readZip(source, options);
      if (!archive) {
        if (!keepGoing()) return null;
        const type = identify(head);
        if (type?.kind === 'archive' || type?.kind === 'disk') throw new ArchiveError(type.name === 'TAR' ? 'tar-damaged' : 'unsupported', { name: type.name });
        throw new ArchiveError('not-archive', { name: type?.name });
      }
    }
    if (!archive) return null;
    archive.source = source;
    return review(archive, keepGoing);
  }

  /* Unpacks one entry: { status, size, parts }. A TAR keeps no checksum for an
     entry's data, so its status is "no-checksum" when all of it is there. */
  async function unpack(archive, entry, { keep = true, keepGoing = () => true } = {}) {
    if (archive.format === 'zip') return unpackZip(archive.source, entry, { keep, keepGoing });
    if (entry.type !== 'file' || entry.sparse) return { status: 'unsupported' };
    const parts = [];
    if (archive.format === 'gzip') {
      const report = {};
      for await (const part of gunzip(archive.source, report, { keepGoing })) if (keep) parts.push(part);
      if (report.stopped) return { status: null };
      const status = { 'gzip-checksum': 'checksum', 'gzip-size': 'size', 'gzip-corrupt': 'corrupt', truncated: 'truncated', 'unpacked-limit': 'unsupported' }[report.problem] || 'ok';
      return { status, size: report.unpacked, parts };
    }
    const stream = archive.format === 'tar' ? fileStream(archive.source) : partStream(gunzip(archive.source, {}, { keepGoing }));
    await stream.skip(entry.dataOffset);
    let left = entry.packed;
    const turns = createTurns(keepGoing);
    while (left) {
      const part = await stream.read(Math.min(left, 1048576));
      if (!(await turns())) return { status: null };
      if (!part.length) return { status: 'truncated', size: entry.packed - left };
      if (keep) parts.push(part.slice());
      left -= part.length;
    }
    return { status: 'no-checksum', size: entry.size, parts };
  }

  window.ToolkitArchive = Object.freeze({ open, unpack, gunzip, isTarHeader, modeText, pathIssues, ArchiveError });
}());
