/* Toolkit: assets/js/core/executable.js
   window.ToolkitExecutable: programs and libraries of Linux and other Unix
   systems (ELF), Windows (PE) and macOS (Mach-O) taken apart without running
   them: what they are, their sections, the libraries and functions they need,
   how they are protected, who signed them and what stands out. It gives
   codes; the words for them are in the page's script. */
(function initExecutable() {
  'use strict';

  const { entropyOf } = window.ToolkitBinary;

  class ExecutableError extends Error {
    constructor(code) { super(code); this.name = 'ExecutableError'; this.code = code; }
  }

  const MAX_BYTES = 512 * 1024 * 1024;
  const MAX_SECTIONS = 65536;
  const MAX_NAMES = 200000;
  const MAX_LETTERS = 32 * 1024 * 1024; // in all names together
  const MAX_PLACES = 2048; // sections looked through for an address
  const TURN = 40;
  const PART = 1024 * 1024; // an even number, for the checksum

  /* ---------- Reading ---------- */

  // Numbers at an offset; beyond the end they are 0, and "past" remembers it.
  function reader(bytes, little = true) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const inside = (at, size) => at >= 0 && at + size <= bytes.length;
    return {
      bytes, little, size: bytes.length, inside,
      u8: (at) => (inside(at, 1) ? bytes[at] : 0),
      u16: (at) => (inside(at, 2) ? view.getUint16(at, little) : 0),
      u32: (at) => (inside(at, 4) ? view.getUint32(at, little) : 0),
      u64: (at) => (inside(at, 8) ? view.getBigUint64(at, little) : 0n),
      // A size or offset; one no file can have becomes a number past every end.
      n64: (at) => (inside(at, 8) ? Number(view.getBigUint64(at, little)) : 0)
    };
  }

  const utf8 = new TextDecoder();
  // Text up to a zero byte, or to the end of the room it has.
  function textAt(bytes, at, most = 4096) {
    if (!(at >= 0) || at >= bytes.length) return '';
    let end = at;
    const last = Math.min(bytes.length, at + most);
    while (end < last && bytes[end]) end += 1;
    return utf8.decode(bytes.subarray(at, end));
  }
  function wideAt(bytes, at, most) {
    let text = '';
    for (let place = at; place + 1 < bytes.length && text.length < most; place += 2) { const code = bytes[place] | (bytes[place + 1] << 8); if (!code) break; text += String.fromCharCode(code); }
    return text;
  }
  const hexOf = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  // Compares from the last letter on, and goes on by as much as the byte there allows (Horspool).
  function indexOf(bytes, words, from = 0, to = bytes.length) {
    const letters = Uint8Array.from(words, (letter) => letter.charCodeAt(0));
    const last = letters.length - 1;
    const steps = new Uint8Array(256).fill(letters.length);
    for (let n = 0; n < last; n += 1) steps[letters[n]] = last - n;
    const end = Math.min(to, bytes.length) - letters.length;
    for (let at = Math.max(0, from); at <= end; at += steps[bytes[at + last]]) {
      let n = last;
      while (n >= 0 && bytes[at + n] === letters[n]) n -= 1;
      if (n < 0) return at;
    }
    return -1;
  }

  const blank = (format) => ({
    format, kind: 'program', machine: '', bits: 32, little: true, entry: null, base: null, system: '', time: null, facts: [], sections: [], segments: [], libraries: [], exports: [], exportCount: 0, symbols: 0, protections: [], signature: null, version: [], manifest: '', overlay: null, issues: [], limited: false, names: 0, letters: 0
  });
  // Whether there is room for one more name. A small file may point at the same long text again and again.
  function hasRoom(result, name) {
    result.letters += name.length + 1;
    result.names += 1;
    if (result.names > MAX_NAMES || result.letters > MAX_LETTERS) result.limited = true;
    return !result.limited;
  }
  const fact = (result, code, value) => { if (value !== '' && value !== null && value !== undefined) result.facts.push({ code, value }); };
  const protect = (result, code, state) => result.protections.push({ code, state });
  const issue = (result, level, code, values = {}) => result.issues.push({ level, code, values });

  /* ---------- ELF ---------- */

  const ELF_MACHINES = { 0: 'None', 2: 'SPARC', 3: 'x86', 4: 'Motorola 68000', 8: 'MIPS', 15: 'PA-RISC', 18: 'SPARC32PLUS', 20: 'PowerPC', 21: 'PowerPC 64', 22: 'IBM S/390', 40: 'ARM', 42: 'SuperH', 43: 'SPARC V9', 50: 'Itanium', 62: 'x86-64', 83: 'AVR', 93: 'ARC', 94: 'Xtensa', 105: 'MSP430', 164: 'Hexagon', 183: 'ARM64', 224: 'AMD GPU', 243: 'RISC-V', 247: 'BPF', 252: 'C-SKY', 258: 'LoongArch' };
  const ELF_SYSTEMS = { 0: 'System V', 1: 'HP-UX', 2: 'NetBSD', 3: 'Linux', 6: 'Solaris', 7: 'AIX', 8: 'IRIX', 9: 'FreeBSD', 12: 'OpenBSD', 64: 'ARM EABI', 97: 'ARM', 255: 'Standalone' };

  function elf(bytes) {
    const result = blank('ELF');
    const wide = bytes[4] === 2;
    if ((bytes[4] !== 1 && !wide) || (bytes[5] !== 1 && bytes[5] !== 2) || bytes.length < (wide ? 64 : 52)) throw new ExecutableError('damaged');
    const file = reader(bytes, bytes[5] === 1);
    const { u16, u32, u64, n64 } = file;
    const word = wide ? n64 : u32;
    const address = wide ? u64 : (at) => BigInt(u32(at));
    const type = u16(16);
    result.bits = wide ? 64 : 32;
    result.little = file.little;
    result.machine = ELF_MACHINES[u16(18)] || `0x${u16(18).toString(16)}`;
    result.system = ELF_SYSTEMS[bytes[7]] || String(bytes[7]);
    result.entry = address(24);
    const segmentsAt = word(wide ? 32 : 28);
    const sectionsAt = word(wide ? 40 : 32);
    const segmentSize = u16(wide ? 54 : 42);
    let segmentCount = u16(wide ? 56 : 44);
    const sectionSize = u16(wide ? 58 : 46);
    let sectionCount = u16(wide ? 60 : 48);
    let namesIndex = u16(wide ? 62 : 50);

    const readSection = (at) => (wide
      ? { nameAt: u32(at), type: u32(at + 4), flags: n64(at + 8), address: u64(at + 16), offset: n64(at + 24), size: n64(at + 32), link: u32(at + 40), info: u32(at + 44), entry: n64(at + 56) }
      : { nameAt: u32(at), type: u32(at + 4), flags: u32(at + 8), address: BigInt(u32(at + 12)), offset: u32(at + 16), size: u32(at + 20), link: u32(at + 24), info: u32(at + 28), entry: u32(at + 36) });
    const sections = [];
    const least = wide ? 64 : 40;
    if (sectionsAt && sectionSize >= least) {
      // Counts too large for their field stand in the first section.
      const first = readSection(sectionsAt);
      if (!sectionCount) sectionCount = first.size;
      if (namesIndex === 0xffff) namesIndex = first.link;
      if (segmentCount === 0xffff) segmentCount = first.info;
      const room = Math.max(0, Math.floor((bytes.length - sectionsAt) / sectionSize));
      if (sectionCount > room) issue(result, 'warning', 'cut', { what: 'sections' });
      for (let n = 0; n < Math.min(sectionCount, room, MAX_SECTIONS); n += 1) sections.push(readSection(sectionsAt + n * sectionSize));
      const names = sections[namesIndex];
      for (const section of sections) section.name = names ? textAt(bytes, names.offset + section.nameAt, 300) : '';
    }
    const segments = [];
    if (segmentsAt && segmentSize >= (wide ? 56 : 32)) {
      const room = Math.max(0, Math.floor((bytes.length - segmentsAt) / segmentSize));
      if (segmentCount > room) issue(result, 'warning', 'cut', { what: 'segments' });
      for (let n = 0; n < Math.min(segmentCount, room, MAX_SECTIONS); n += 1) {
        const at = segmentsAt + n * segmentSize;
        segments.push(wide
          ? { type: u32(at), flags: u32(at + 4), offset: n64(at + 8), address: u64(at + 16), stored: n64(at + 32), size: n64(at + 40) }
          : { type: u32(at), offset: u32(at + 4), address: BigInt(u32(at + 8)), stored: u32(at + 16), size: u32(at + 20), flags: u32(at + 24) });
      }
    }
    const loads = segments.filter((segment) => segment.type === 1);
    // Where in the file an address is, or -1.
    const places = loads.slice(0, MAX_PLACES);
    const place = (at) => { for (const segment of places) if (at >= segment.address && at < segment.address + BigInt(Math.floor(segment.stored))) return segment.offset + Number(at - segment.address); return -1; };
    if (loads.length) result.base = loads.reduce((low, segment) => (segment.address < low ? segment.address : low), loads[0].address);

    result.sections = sections.slice(1).map((section) => ({ name: section.name, address: section.address, size: section.size, offset: section.offset, stored: section.type === 8 ? 0 : section.size, read: true, write: Boolean(section.flags & 1), run: Boolean(section.flags & 4), loaded: Boolean(section.flags & 2) }));
    const SEGMENTS = { 0: 'NULL', 1: 'LOAD', 2: 'DYNAMIC', 3: 'INTERP', 4: 'NOTE', 6: 'PHDR', 7: 'TLS', 0x6474e550: 'GNU_EH_FRAME', 0x6474e551: 'GNU_STACK', 0x6474e552: 'GNU_RELRO', 0x6474e553: 'GNU_PROPERTY' };
    result.segments = segments.map((segment) => ({ name: SEGMENTS[segment.type] || `0x${segment.type.toString(16)}`, address: segment.address, size: segment.size, offset: segment.offset, stored: segment.stored, read: Boolean(segment.flags & 4), write: Boolean(segment.flags & 2), run: Boolean(segment.flags & 1) }));

    /* What the loader reads: libraries, search paths, flags. */
    const dynamic = segments.find((segment) => segment.type === 2) || sections.find((section) => section.type === 6);
    const tags = new Map();
    const needed = [];
    if (dynamic) {
      const step = wide ? 16 : 8;
      const end = Math.min(bytes.length, dynamic.offset + (dynamic.stored ?? dynamic.size));
      for (let at = dynamic.offset; at + step <= end; at += step) {
        const tag = word(at);
        if (!tag) break;
        const value = address(at + step / 2);
        if (tag === 1) needed.push(value); else if (!tags.has(tag)) tags.set(tag, value);
        if (needed.length > MAX_NAMES) break;
      }
    }
    const flag = (tag) => Number(tags.get(tag) ?? 0n);
    const strings = tags.has(5) ? place(tags.get(5)) : -1;
    const named = (offset) => (strings < 0 ? '' : textAt(bytes, strings + Number(offset)));
    const libraries = [];
    const byName = new Map(); // the first library of each name
    const library = (name) => { const item = { name, functions: [], delayed: false }; libraries.push(item); if (!byName.has(name)) byName.set(name, item); return item; };
    for (const offset of needed) { const name = named(offset); if (!hasRoom(result, name)) break; library(name); }

    /* Symbols, and which version of which library each belongs to. */
    const dynamicSymbols = sections.find((section) => section.type === 11);
    let symbolsAt = dynamicSymbols ? dynamicSymbols.offset : tags.has(6) ? place(tags.get(6)) : -1;
    let symbolCount = 0;
    const symbolSize = wide ? 24 : 16;
    if (dynamicSymbols) symbolCount = Math.floor(dynamicSymbols.size / symbolSize);
    else if (tags.has(4)) symbolCount = u32(place(tags.get(4)) + 4);
    else if (tags.has(0x6ffffef5) && place(tags.get(0x6ffffef5)) >= 0) {
      // The GNU table holds no count: the longest chain ends at the last symbol.
      const at = place(tags.get(0x6ffffef5));
      const buckets = u32(at);
      const offset = u32(at + 4);
      const start = at + 16 + u32(at + 8) * (wide ? 8 : 4);
      let highest = 0;
      for (let n = 0; n < Math.min(buckets, bytes.length / 4); n += 1) highest = Math.max(highest, u32(start + n * 4));
      if (highest >= offset) { while (file.inside(start + (buckets + highest - offset) * 4, 4) && !(u32(start + (buckets + highest - offset) * 4) & 1)) highest += 1; symbolCount = highest + 1; } else symbolCount = offset;
      // With nothing exported that table says little; the names usually follow right after the symbols.
      const room = strings - symbolsAt;
      if (symbolsAt >= 0 && room > 0 && room % symbolSize < 8) symbolCount = Math.max(symbolCount, Math.floor(room / symbolSize));
    }
    if (symbolsAt < 0) symbolCount = 0;
    symbolCount = Math.max(0, Math.min(symbolCount, Math.floor((bytes.length - symbolsAt) / symbolSize)));
    const versions = new Map(); // number -> [version, library]
    let highestGlibc = '';
    let looked = 0;
    const newer = (one, two) => { const a = one.split('.').map(Number); const b = two.split('.').map(Number); for (let n = 0; n < 4; n += 1) if ((a[n] || 0) !== (b[n] || 0)) return (a[n] || 0) > (b[n] || 0); return false; };
    if (tags.has(0x6ffffffe)) {
      let at = place(tags.get(0x6ffffffe));
      for (let n = 0; at >= 0 && n < Math.min(flag(0x6fffffff), 4096); n += 1) {
        const owner = named(u32(at + 4));
        let item = at + u32(at + 8);
        for (let m = 0; m < u16(at + 2) && versions.size < 4096 && (looked += 1) < 20000 && file.inside(item, 16); m += 1) {
          const version = named(u32(item + 8));
          versions.set(u16(item + 6) & 0x7fff, [version, owner]);
          const match = /^GLIBC_(\d+(?:\.\d+)+)$/.exec(version);
          if (match && (!highestGlibc || newer(match[1], highestGlibc))) [, highestGlibc] = match;
          if (!u32(item + 12)) break;
          item += u32(item + 12);
        }
        if (!u32(at + 12)) break;
        at += u32(at + 12);
      }
    }
    const versionsAt = tags.has(0x6ffffff0) ? place(tags.get(0x6ffffff0)) : -1;
    const symbolAt = (at) => (wide ? { name: u32(at), info: bytes[at + 4], section: u16(at + 6), value: u64(at + 8) } : { name: u32(at), info: bytes[at + 12], section: u16(at + 14), value: BigInt(u32(at + 4)) });
    const stringsAt = dynamicSymbols && sections[dynamicSymbols.link] ? sections[dynamicSymbols.link].offset : strings;
    const imports = [];
    let canary = false;
    const checked = [];
    for (let n = 1; n < symbolCount; n += 1) {
      const symbol = symbolAt(symbolsAt + n * symbolSize);
      if (!symbol.name || stringsAt < 0) continue;
      const kind = symbol.info & 15;
      if (kind === 3 || kind === 4) continue;
      const name = textAt(bytes, stringsAt + symbol.name);
      if (!hasRoom(result, name)) break;
      if (/^__(?:stack_chk_(?:fail|guard)|stack_smash_handler)/.test(name)) canary = true;
      if (symbol.section === 0) {
        if (/^__\w+_chk$/.test(name)) checked.push(name);
        imports.push({ name, from: versionsAt < 0 ? null : versions.get(u16(versionsAt + n * 2) & 0x7fff) || null });
      } else if (symbol.info >> 4) { result.exportCount += 1; result.exports.push(name); }
    }
    const loose = { name: '', functions: [], delayed: false };
    for (const { name, from } of imports) {
      const owner = from && (byName.get(from[1]) || library(from[1]));
      (owner || loose).functions.push(from ? `${name}@${from[0]}` : name);
    }
    if (loose.functions.length) libraries.push(loose);
    result.libraries = libraries;

    const table = sections.find((section) => section.type === 2);
    if (table) {
      result.symbols = Math.floor(Math.min(table.size, Math.max(0, bytes.length - table.offset)) / symbolSize);
      const link = sections[table.link];
      // The names of the full table also tell of a stack guard in a program without libraries.
      if (!canary && link && indexOf(bytes, '__stack_chk_fail', link.offset, Math.min(bytes.length, link.offset + link.size)) >= 0) canary = true;
    }

    /* Notes: the build number, the oldest Linux, processor protection. */
    const notes = [...sections.filter((section) => section.type === 7), ...(sections.length ? [] : segments.filter((segment) => segment.type === 4))];
    let guards = null;
    for (const note of notes.slice(0, 64)) {
      const end = Math.min(bytes.length, note.offset + (note.stored ?? note.size));
      for (let at = note.offset; at + 12 <= end;) {
        const nameSize = u32(at);
        const dataSize = u32(at + 4);
        const kind = u32(at + 8);
        const name = textAt(bytes, at + 12, Math.min(nameSize, 64));
        const align = kind === 5 && name === 'GNU' && wide ? 8 : 4;
        const data = at + 12 + Math.ceil(nameSize / 4) * 4;
        if (data + dataSize > end) break;
        if (name === 'GNU' && kind === 3) fact(result, 'build-id', hexOf(bytes.subarray(data, data + Math.min(dataSize, 64))));
        else if (name === 'GNU' && kind === 1 && dataSize >= 16 && u32(data) === 0) fact(result, 'oldest-linux', `${u32(data + 4)}.${u32(data + 8)}.${u32(data + 12)}`);
        else if (name === 'Go' && kind === 4) fact(result, 'go-build-id', textAt(bytes, data, dataSize));
        else if (name === 'GNU' && kind === 5) {
          for (let place2 = data; place2 + 8 <= data + dataSize;) {
            const property = u32(place2);
            const size = u32(place2 + 4);
            if (property === 0xc0000002 || property === 0xc0000000) guards = u32(place2 + 8);
            place2 += 8 + Math.ceil(size / align) * align;
          }
        }
        at = data + Math.ceil(dataSize / align) * align;
      }
    }

    const interpreter = segments.find((segment) => segment.type === 3);
    const loader = interpreter ? textAt(bytes, interpreter.offset, interpreter.stored) : '';
    const dynamicFlags = flag(0x6ffffffb);
    // Some libraries can be started too and name a loader. Only programs have a place for a debugger to look.
    const isPie = type === 3 && Boolean(dynamicFlags & 0x08000000 || (loader && !tags.has(14) && [21, 0x70000016, 0x70000035].some((tag) => tags.has(tag))));
    const isModule = type === 1 && sections.some((section) => section.name === '.modinfo');
    result.kind = type === 1 ? (isModule ? 'kernel-module' : 'object') : type === 4 ? 'core' : type === 2 || isPie ? 'program' : type === 3 ? (tags.has(14) || loader || !loads.some((segment) => result.entry && result.entry >= segment.address && result.entry < segment.address + BigInt(Math.floor(segment.size)) && segment.flags & 1) || !(dynamicFlags & 0x08000000) ? 'library' : 'program') : 'unknown';
    if (type === 1 || !result.entry) result.entry = null;
    if ((!dynamic && (type === 2 || type === 3)) || (isPie && !loader && !needed.length)) fact(result, 'static', true);
    fact(result, 'loader', loader);
    if (tags.has(14)) fact(result, 'own-name', named(tags.get(14)));
    const paths = [tags.has(29) ? named(tags.get(29)) : '', tags.has(15) ? named(tags.get(15)) : ''].filter(Boolean);
    fact(result, 'search-path', paths.join(':'));
    fact(result, 'glibc', highestGlibc);

    const comment = sections.find((section) => section.name === '.comment');
    if (comment) for (const text of [...new Set(utf8.decode(bytes.subarray(comment.offset, comment.offset + Math.min(comment.size, 65536))).split('\0').filter(Boolean))].slice(0, 5)) fact(result, 'compiler', text);
    goVersion(bytes, result, sections.find((section) => section.name === '.go.buildinfo'));
    if (isModule) { const info = sections.find((section) => section.name === '.modinfo'); for (const text of utf8.decode(bytes.subarray(info.offset, info.offset + Math.min(info.size, 65536))).split('\0')) { const match = /^(description|license|author|vermagic)=(.+)$/s.exec(text); if (match) fact(result, `module-${match[1]}`, match[2]); } }
    const debug = sections.some((section) => /^\.z?debug_info$/.test(section.name));
    if (type !== 1) fact(result, 'symbol-table', debug ? 'debug' : table ? 'full' : 'stripped');

    if (type === 2 || type === 3) {
      const stack = segments.find((segment) => segment.type === 0x6474e551);
      if (result.kind === 'program') protect(result, 'pie', isPie || type === 3 ? 'yes' : 'no');
      protect(result, 'nx', stack ? (stack.flags & 1 ? 'no' : 'yes') : 'unknown');
      const now = tags.has(24) || flag(30) & 8 || dynamicFlags & 1;
      const relro = segments.find((segment) => segment.type === 0x6474e552);
      // Without a loader the table of functions is full from the start, but it may still lie outside the part made read-only.
      const functionTable = sections.find((section) => section.name === '.got.plt');
      const open = functionTable && functionTable.size > (wide ? 24 : 12) && relro && functionTable.address + BigInt(functionTable.size) > relro.address + BigInt(relro.size);
      protect(result, 'relro', relro ? (now || (!dynamic && !open) ? 'yes' : 'partial') : 'no');
      protect(result, 'canary', canary ? 'yes' : table || imports.length ? 'no' : 'unknown');
      if (checked.length) protect(result, 'fortify', 'yes');
      if (guards !== null) { const arm = u16(18) === 183; protect(result, arm ? 'bti' : 'ibt', guards & 1 ? 'yes' : 'no'); protect(result, arm ? 'pac' : 'shstk', guards & 2 ? 'yes' : 'no'); }
      if (stack && stack.flags & 1) issue(result, 'warning', 'exec-stack');
      if (tags.has(22) || flag(30) & 4) issue(result, 'warning', 'text-relocations');
      const loadsBoth = loads.filter((segment) => (segment.flags & 3) === 3);
      if (loadsBoth.length) issue(result, 'warning', 'writable-code', { names: 'LOAD', count: loadsBoth.length });
      const unsafe = paths.join(':').split(':').filter((path) => path && !/^(?:\/|\$ORIGIN|\$\{ORIGIN\})/.test(path) || /^\/(?:tmp|var\/tmp|dev\/shm)(?:\/|$)/.test(path));
      if (unsafe.length || paths.some((path) => path.split(':').includes(''))) issue(result, 'warning', 'search-path', { path: unsafe[0] || '.' });
      // The big-endian PowerPC 64 entry is the address of a record that holds the address.
      if (result.entry && !(u16(18) === 21 && !file.little) && !loads.some((segment) => segment.flags & 1 && result.entry >= segment.address && result.entry < segment.address + BigInt(Math.floor(segment.size)))) issue(result, 'warning', 'entry-outside');
    }
    for (const segment of loads) if (segment.offset + segment.stored > bytes.length) { issue(result, 'warning', 'cut', { what: 'data' }); break; }
    if (type !== 4) {
      const end = Math.max(sectionsAt ? sectionsAt + sectionSize * sections.length : 0, segmentsAt + segmentSize * segments.length, ...result.sections.map((section) => section.offset + section.stored), ...segments.map((segment) => segment.offset + segment.stored));
      if (end < bytes.length) result.overlay = { offset: end, size: bytes.length - end };
    }
    return result;
  }

  function goVersion(bytes, result, section) {
    let at = section ? section.offset : -1;
    if (at < 0) { at = indexOf(bytes, '\xff Go buildinf:', 0, Math.min(bytes.length, 64 * 1024 * 1024)); if (at < 0) return; }
    if (indexOf(bytes, '\xff Go buildinf:', at, at + 14) !== at) return;
    // Since Go 1.18 the version stands right there, after its length.
    if (bytes[at + 15] & 2) { const size = bytes[at + 32]; if (size < 128) fact(result, 'go', utf8.decode(bytes.subarray(at + 33, at + 33 + size))); } else fact(result, 'go', '?');
  }

  /* ---------- PE ---------- */

  const PE_MACHINES = { 0x14c: 'x86', 0x162: 'MIPS', 0x166: 'MIPS', 0x1a2: 'SuperH', 0x1c0: 'ARM', 0x1c2: 'ARM Thumb', 0x1c4: 'ARM Thumb-2', 0x1f0: 'PowerPC', 0x200: 'Itanium', 0xebc: 'EFI byte code', 0x5032: 'RISC-V 32', 0x5064: 'RISC-V 64', 0x6232: 'LoongArch 32', 0x6264: 'LoongArch 64', 0x8664: 'x86-64', 0xa641: 'ARM64EC', 0xa64e: 'ARM64X', 0xaa64: 'ARM64' };
  const SUBSYSTEMS = { 1: 'native', 2: 'window', 3: 'console', 5: 'os2', 7: 'posix', 9: 'window-ce', 10: 'efi', 11: 'efi', 12: 'efi', 13: 'efi', 14: 'xbox', 16: 'boot' };

  function pe(bytes) {
    const result = blank('PE');
    const file = reader(bytes);
    const { u8, u16, u32, u64 } = file;
    const head = u32(60);
    if (!file.inside(head, 24)) throw new ExecutableError('damaged');
    const count = u16(head + 6);
    const optionalSize = u16(head + 20);
    const traits = u16(head + 22);
    const optional = head + 24;
    const magic = u16(optional);
    if (magic !== 0x10b && magic !== 0x20b) throw new ExecutableError('damaged');
    const wide = magic === 0x20b;
    result.bits = wide ? 64 : 32;
    result.machine = PE_MACHINES[u16(head + 4)] || `0x${u16(head + 4).toString(16)}`;
    result.base = wide ? u64(optional + 24) : BigInt(u32(optional + 28));
    const entry = u32(optional + 16);
    result.entry = entry ? result.base + BigInt(entry) : null;
    const fileAlign = u32(optional + 36);
    const headerSize = u32(optional + 60);
    const subsystem = u16(optional + 68);
    const options = u16(optional + 70);
    result.system = SUBSYSTEMS[subsystem] || String(subsystem);
    result.kind = traits & 0x2000 ? 'library' : subsystem === 1 ? 'driver' : 'program';
    result.time = u32(head + 8);
    fact(result, 'needs-windows', `${u16(optional + 48)}.${u16(optional + 50)}`);
    fact(result, 'linker', `${u8(optional + 2)}.${String(u8(optional + 3)).padStart(2, '0')}`);

    const sectionsAt = optional + optionalSize;
    const room = Math.max(0, Math.floor((bytes.length - sectionsAt) / 40));
    if (count > room) issue(result, 'warning', 'cut', { what: 'sections' });
    const symbolTable = u32(head + 12);
    const longNames = symbolTable ? symbolTable + u32(head + 16) * 18 : -1;
    for (let n = 0; n < Math.min(count, room); n += 1) {
      const at = sectionsAt + n * 40;
      const short = textAt(bytes, at, 8);
      const long = /^\/(\d{1,7})$/.exec(short);
      const flags = u32(at + 36);
      result.sections.push({ name: long && longNames > 0 ? textAt(bytes, longNames + Number(long[1]), 300) || short : short, address: result.base + BigInt(u32(at + 12)), rva: u32(at + 12), size: u32(at + 8), offset: u32(at + 20), stored: u32(at + 16), read: Boolean(flags & 0x40000000), write: Boolean(flags & 0x80000000), run: Boolean(flags & 0x20000000), loaded: true });
    }
    // Windows rounds the start of a section down to 512 bytes.
    const start = (section) => (fileAlign >= 512 ? section.offset - (section.offset % 512) : section.offset);
    const places = result.sections.slice(0, MAX_PLACES);
    /* Sections may lie on top of one another, and the first one counts. Between two
       borders the answer is always the same one, so it is looked for only once. */
    const borders = [...new Set(places.flatMap((section) => [section.rva, section.rva + Math.max(section.size, section.stored)]))].sort((a, b) => a - b);
    const owners = new Map();
    const sectionAt = (rva) => {
      let low = 0;
      for (let high = borders.length; low < high;) { const middle = (low + high) >> 1; if (borders[middle] <= rva) low = middle + 1; else high = middle; }
      if (!owners.has(low)) owners.set(low, places.find((section) => rva >= section.rva && rva < section.rva + Math.max(section.size, section.stored)));
      return owners.get(low);
    };
    const place = (rva) => {
      const section = sectionAt(rva);
      if (section) { const away = rva - section.rva; return away < section.stored ? start(section) + away : -1; }
      return rva < Math.min(headerSize || bytes.length, bytes.length) ? rva : -1;
    };
    const directories = Math.min(u32(optional + (wide ? 108 : 92)), 16);
    const directory = (n) => { const at = optional + (wide ? 112 : 96) + n * 8; return n < directories && at + 8 <= optional + optionalSize ? { rva: u32(at), size: u32(at + 4) } : { rva: 0, size: 0 }; };
    const nameAt = (rva) => { const at = rva ? place(rva) : -1; return at < 0 ? '' : textAt(bytes, at, 1024); };

    /* Imports: a table of libraries, each with a list of names or numbers. */
    const order = [];
    function functions(library, rva) {
      const step = wide ? 8 : 4;
      let at = rva ? place(rva) : -1;
      for (; at >= 0 && file.inside(at, step); at += step) {
        const low = u32(at);
        const high = wide ? u32(at + 4) : 0;
        if (!low && !high) return;
        if (result.limited) return;
        const numbered = (wide ? high : low) >>> 31;
        const name = numbered ? `#${low & 0xffff}` : nameAt(low + 2);
        if (!name || !hasRoom(result, name)) return;
        library.functions.push(name);
      }
    }
    const imported = directory(1);
    for (let at = imported.rva ? place(imported.rva) : -1; at >= 0 && file.inside(at, 20) && result.libraries.length < 4096; at += 20) {
      const name = nameAt(u32(at + 12));
      if (!u32(at + 12) || !name) break;
      const library = { name, functions: [], delayed: false };
      functions(library, place(u32(at)) >= 0 && u32(at) ? u32(at) : u32(at + 16));
      result.libraries.push(library);
      order.push(library);
    }
    const late = directory(13);
    for (let at = late.rva ? place(late.rva) : -1; at >= 0 && file.inside(at, 32) && result.libraries.length < 8192; at += 32) {
      // Old linkers wrote addresses here instead of offsets from the base.
      const offset = u32(at) & 1 ? 0 : Number(result.base & 0xffffffffn);
      const name = nameAt(u32(at + 4) - offset);
      if (!u32(at + 4) || !name) break;
      const library = { name, functions: [], delayed: true };
      functions(library, u32(at + 16) - offset);
      result.libraries.push(library);
    }

    const exported = directory(0);
    const exportsAt = exported.rva ? place(exported.rva) : -1;
    if (exportsAt >= 0 && file.inside(exportsAt, 40)) {
      fact(result, 'own-name', nameAt(u32(exportsAt + 12)));
      const list = place(u32(exportsAt + 32));
      const total = Math.min(u32(exportsAt + 24), Math.floor(bytes.length / 4));
      result.exportCount = Math.min(u32(exportsAt + 20), Math.floor(bytes.length / 4));
      for (let n = 0; list >= 0 && n < total && file.inside(list + n * 4, 4); n += 1) { const name = nameAt(u32(list + n * 4)); if (!hasRoom(result, name)) break; result.exports.push(name); }
    }

    /* Resources: the version, the manifest. */
    const resources = directory(2);
    const resourcesAt = resources.rva ? place(resources.rva) : -1;
    let looked = 0;
    const types = new Map();
    function visit(offset, depth, type) {
      const at = resourcesAt + offset;
      if (!file.inside(at, 16)) return;
      const total = u16(at + 12) + u16(at + 14);
      for (let n = 0; n < total && file.inside(at + 16 + n * 8, 8); n += 1) {
        if ((looked += 1) > 20000) return;
        const id = u32(at + 16 + n * 8);
        const next = u32(at + 20 + n * 8);
        const kind = depth ? type : id;
        if (next >>> 31) { if (depth < 2) visit(next & 0x7fffffff, depth + 1, kind); continue; }
        const data = resourcesAt + next;
        if (!file.inside(data, 16)) continue;
        types.set(kind, (types.get(kind) || 0) + 1);
        const from = place(u32(data));
        const size = u32(data + 4);
        if (from < 0) continue;
        if (kind === 16 && !result.version.length) result.version = versionInfo(bytes, from, Math.min(bytes.length, from + size));
        else if (kind === 24 && !result.manifest) result.manifest = utf8.decode(bytes.subarray(from, from + Math.min(size, 65536))).replace(/^\ufeff/, '');
      }
    }
    if (resourcesAt >= 0) visit(0, 0, 0);
    const level = /requestedExecutionLevel[^>]*\blevel\s*=\s*["'](\w+)["']/.exec(result.manifest);
    if (level) fact(result, 'rights', level[1]);

    /* Debugging data: the path of the symbols, and builds without a date. */
    const debug = directory(6);
    const debugAt = debug.rva ? place(debug.rva) : -1;
    let extended = 0;
    let reproducible = false;
    for (let n = 0; debugAt >= 0 && n < Math.min(Math.floor(debug.size / 28), 64); n += 1) {
      const at = debugAt + n * 28;
      const kind = u32(at + 12);
      const data = u32(at + 24);
      if (kind === 2 && indexOf(bytes, 'RSDS', data, data + 4) === data) fact(result, 'symbols-path', textAt(bytes, data + 24, 1024));
      else if (kind === 16) reproducible = true;
      else if (kind === 20) extended = u32(data);
    }

    /* .NET */
    const clr = directory(14);
    const clrAt = clr.rva ? place(clr.rva) : -1;
    let managed = false;
    if (clrAt >= 0 && file.inside(clrAt, 24)) {
      managed = true;
      const metadata = place(u32(clrAt + 8));
      fact(result, 'dotnet', metadata >= 0 && u32(metadata) === 0x424a5342 ? textAt(bytes, metadata + 16, Math.min(u32(metadata + 12), 64)) : '?');
      // "Any CPU" programs say x86 but run as 64 bits where they can.
      if (result.machine === 'x86' && u32(clrAt + 16) & 1 && !(u32(clrAt + 16) & 2)) fact(result, 'any-cpu', true);
    }
    goVersion(bytes, result, null);

    /* Protections. */
    const config = directory(10);
    const configAt = config.rva ? place(config.rva) : -1;
    const configSize = configAt < 0 ? 0 : u32(configAt);
    const field = (small, large) => (configSize >= (wide ? large + 8 : small + 4) ? (wide ? u64(configAt + large) : BigInt(u32(configAt + small))) : 0n);
    const movable = Boolean(options & 0x40);
    protect(result, 'aslr', movable ? (traits & 1 && !managed ? 'no' : 'yes') : 'no');
    if (wide) protect(result, 'high-entropy', movable && options & 0x20 ? 'yes' : 'no');
    protect(result, 'dep', wide || options & 0x100 ? 'yes' : 'no');
    if (!managed) {
      protect(result, 'cookie', field(60, 88) ? 'yes' : configSize ? 'no' : 'unknown');
      protect(result, 'cfg', options & 0x4000 ? 'yes' : 'no');
      if (!wide && result.machine === 'x86') protect(result, 'safe-seh', options & 0x400 ? 'yes' : field(64, 96) && field(68, 104) ? 'yes' : 'no');
      if (result.machine === 'x86-64') protect(result, 'cet', extended & 1 ? 'yes' : 'no');
    }
    if (options & 0x80) protect(result, 'integrity', 'yes');

    /* The signature stands after the program, and its place is an offset. */
    const security = directory(4);
    if (security.rva && security.size >= 8) result.signature = signature(bytes, security.rva, security.size);

    fact(result, 'reproducible', reproducible || null);
    if (!result.time || result.time === 0xffffffff || reproducible) result.time = null;
    else if (result.time > Date.now() / 1000 + 86400) issue(result, 'info', 'future-time');

    const running = result.sections.filter((section) => section.write && section.run);
    if (running.length) issue(result, 'warning', 'writable-code', { names: running.slice(0, 5).map((section) => section.name || '?').join(', '), count: running.length });
    if (entry && !managed) { const home = result.sections.find((section) => entry >= section.rva && entry < section.rva + Math.max(section.size, section.stored)); if (!home || !home.run) issue(result, 'warning', 'entry-outside'); }
    const tls = directory(9);
    const tlsAt = tls.rva ? place(tls.rva) : -1;
    if (tlsAt >= 0) {
      const list = wide ? u64(tlsAt + 24) : BigInt(u32(tlsAt + 12));
      const at = list > result.base ? place(Number(list - result.base)) : -1;
      let calls = 0;
      while (at >= 0 && calls < 1000 && (wide ? u64(at + calls * 8) : BigInt(u32(at + calls * 4)))) calls += 1;
      if (calls) issue(result, 'info', 'tls-callbacks', { count: calls });
    }
    for (const section of result.sections) if (section.stored && start(section) + section.stored > bytes.length) { issue(result, 'warning', 'cut', { what: 'data' }); break; }
    if (security.rva && security.rva + security.size > bytes.length) issue(result, 'warning', 'cut', { what: 'signature' });
    const written = u32(optional + 64);
    // Adding up a large file takes long, so open() does it in parts.
    if (written) result.checksum = { written, at: optional + 64 };
    const end = Math.max(headerSize, sectionsAt + count * 40, ...result.sections.map((section) => (section.stored ? section.offset + section.stored : 0)), symbolTable ? longNames + Math.max(4, u32(longNames)) : 0);
    // What follows the last section: first any data of the program's own, then the signature.
    const until = security.rva >= end && security.rva + security.size <= bytes.length ? security.rva : bytes.length;
    if (end < until && until - end > 8) result.overlay = { offset: end, size: until - end };
    else if (until !== bytes.length && security.rva + security.size < bytes.length) result.overlay = { offset: security.rva + security.size, size: bytes.length - security.rva - security.size };
    result.order = order;
    return result;
  }

  // The sum Windows checks for drivers: 16-bit words with carry, without the field itself, plus the size.
  async function checksum(bytes, at, keepGoing) {
    let sum = 0;
    const even = bytes.length & ~1;
    const done = await inParts(even, (from, to) => {
      for (let place = from; place < to; place += 2) {
        if (place === at || place === at + 2) continue;
        sum += bytes[place] | (bytes[place + 1] << 8);
        if (sum > 0xffff) sum = (sum & 0xffff) + 1;
      }
    }, keepGoing);
    if (!done) return null;
    if (even < bytes.length) { sum += bytes[even]; if (sum > 0xffff) sum = (sum & 0xffff) + 1; }
    return (sum + bytes.length) >>> 0;
  }

  // VS_VERSIONINFO: blocks in blocks, each with a length, a name and a value.
  function versionInfo(bytes, from, to) {
    const { u16, u32 } = reader(bytes);
    const found = [];
    const even = (at) => from + ((at - from + 3) & ~3);
    let blocks = 0;
    const walk = (at, end, depth) => {
      while (at + 6 <= end && (blocks += 1) < 2000) {
        const size = u16(at);
        if (size < 6) return;
        const stop = Math.min(end, at + size);
        const valueSize = u16(at + 2);
        const name = wideAt(bytes, at + 6, 256);
        const value = even(at + 6 + (name.length + 1) * 2);
        if (depth === 0 && name === 'VS_VERSION_INFO') {
          if (valueSize >= 52 && u32(value) === 0xfeef04bd) found.push(['fixed-file', [u16(value + 10), u16(value + 8), u16(value + 14), u16(value + 12)].join('.')], ['fixed-product', [u16(value + 18), u16(value + 16), u16(value + 22), u16(value + 20)].join('.')]);
          walk(even(value + valueSize), stop, 1);
        } else if (depth === 1 && name === 'StringFileInfo') walk(value, stop, 2);
        else if (depth === 2) { walk(value, stop, 3); return; } // the first language only
        else if (depth === 3 && name) found.push([name, wideAt(bytes.subarray(0, stop), value, 2000)]);
        at = even(at + size);
      }
    };
    walk(from, to, 0);
    return found;
  }

  /* ---------- Signatures ---------- */

  // One DER value: { tag, from, to, next }, or null when it is damaged.
  function der(bytes, at, end) {
    if (at + 2 > end) return null;
    let size = bytes[at + 1];
    let from = at + 2;
    if (size & 0x80) {
      const count = size & 0x7f;
      if (!count || count > 4 || from + count > end) return null;
      size = 0;
      for (let n = 0; n < count; n += 1) size = size * 256 + bytes[from + n];
      from += count;
    }
    return from + size > end ? null : { tag: bytes[at], start: at, from, to: from + size, next: from + size };
  }
  function children(bytes, item, most = 1000) {
    const list = [];
    for (let at = item.from; at < item.to && list.length < most;) { const child = der(bytes, at, item.to); if (!child) break; list.push(child); at = child.next; }
    return list;
  }
  const derText = (bytes, item) => (item.tag === 30 ? Array.from({ length: (item.to - item.from) >> 1 }, (_, n) => String.fromCharCode((bytes[item.from + n * 2] << 8) | bytes[item.from + n * 2 + 1])).join('') : utf8.decode(bytes.subarray(item.from, item.to)));
  // The common name in a list of name parts, or the organisation.
  function person(bytes, name) {
    const parts = {};
    for (const set of children(bytes, name)) for (const pair of children(bytes, set)) { const [id, value] = children(bytes, pair); if (id && value) parts[hexOf(bytes.subarray(id.from, id.to))] ??= derText(bytes, value); }
    return { name: parts['550403'] || parts['55040a'] || '', company: parts['55040a'] || '' };
  }
  const derTime = (bytes, item) => { const text = utf8.decode(bytes.subarray(item.from, item.to)); const match = (item.tag === 23 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/).exec(text); if (!match) return null; const year = item.tag === 23 ? (Number(match[1]) < 50 ? 2000 : 1900) + Number(match[1]) : Number(match[1]); return Date.UTC(year, match[2] - 1, match[3], match[4], match[5], match[6] || 0); };

  // Who signed, from the PKCS #7 data. The signature itself is not checked.
  function signer(bytes, from, to) {
    const none = { name: '', company: '', issuer: '', from: null, to: null };
    const outer = der(bytes, from, to);
    if (!outer || outer.tag !== 0x30) return none;
    const content = children(bytes, outer)[1];
    const signed = content && children(bytes, content)[0];
    if (!signed) return none;
    const parts = children(bytes, signed);
    const store = parts.find((part) => part.tag === 0xa0);
    const signers = parts.filter((part) => part.tag === 0x31).at(-1);
    const info = signers && children(bytes, signers)[0];
    const id = info && children(bytes, info)[1];
    const [issuer, serial] = id ? children(bytes, id) : [];
    const same = (one, two) => one.to - one.start === two.to - two.start && hexOf(bytes.subarray(one.start, one.to)) === hexOf(bytes.subarray(two.start, two.to));
    for (const certificate of store ? children(bytes, store) : []) {
      const body = children(bytes, certificate)[0];
      if (!body) continue;
      const fields = children(bytes, body);
      const at = fields[0]?.tag === 0xa0 ? 1 : 0;
      if (!issuer || !serial || !fields[at + 4] || !same(fields[at], serial) || !same(fields[at + 2], issuer)) continue;
      const [first, last] = children(bytes, fields[at + 3]).map((item) => derTime(bytes, item));
      return { ...person(bytes, fields[at + 4]), issuer: person(bytes, fields[at + 2]).name, from: first ?? null, to: last ?? null };
    }
    return none;
  }

  function signature(bytes, at, size) {
    const { u16, u32 } = reader(bytes);
    const length = u32(at);
    if (u16(at + 6) !== 2 || length < 8 || at + length > bytes.length || length > size) return { kind: 'unreadable', name: '', company: '', issuer: '', from: null, to: null };
    return { kind: 'present', ...signer(bytes, at + 8, at + length) };
  }

  /* ---------- Mach-O ---------- */

  const MACH_MACHINES = { 7: 'x86', 0x01000007: 'x86-64', 12: 'ARM', 0x0100000c: 'ARM64', 0x0200000c: 'ARM64 (32-bit)', 18: 'PowerPC', 0x01000012: 'PowerPC 64' };
  const MACH_KINDS = { 1: 'object', 2: 'program', 4: 'core', 6: 'library', 7: 'loader', 8: 'bundle', 9: 'library', 10: 'symbols', 11: 'driver' };
  const PLATFORMS = { 1: 'macOS', 2: 'iOS', 3: 'tvOS', 4: 'watchOS', 5: 'bridgeOS', 6: 'Mac Catalyst', 7: 'iOS Simulator', 8: 'tvOS Simulator', 9: 'watchOS Simulator', 10: 'DriverKit', 11: 'visionOS', 12: 'visionOS Simulator' };
  const machineName = (type, subtype) => (type === 0x0100000c && (subtype & 0xffffff) === 2 ? 'ARM64e' : MACH_MACHINES[type] || `0x${type.toString(16)}`);
  const dotted = (value) => `${value >>> 16}.${(value >>> 8) & 255}${value & 255 ? `.${value & 255}` : ''}`;

  function macho(bytes) {
    const result = blank('Mach-O');
    const lead = hexOf(bytes.subarray(0, 4));
    const file = reader(bytes, lead === 'cffaedfe' || lead === 'cefaedfe');
    const { u8, u16, u32, u64, n64 } = file;
    const wide = lead === 'cffaedfe' || lead === 'feedfacf';
    if (bytes.length < (wide ? 32 : 28)) throw new ExecutableError('damaged');
    const type = u32(12);
    const flags = u32(24);
    result.bits = wide ? 64 : 32;
    result.little = file.little;
    result.machine = machineName(u32(4), u32(8));
    result.kind = MACH_KINDS[type] || 'unknown';
    let at = wide ? 32 : 28;
    const count = u32(16);
    const end = Math.min(bytes.length, at + u32(20));
    let symtab = null;
    let codeAt = 0;
    let codeSize = 0;
    let entryOffset = null;
    let restricted = false;
    let own = '';
    const paths = [];
    for (let n = 0; n < count && at + 8 <= end; n += 1) {
      const command = u32(at);
      const size = u32(at + 4);
      if (size < 8 || at + size > end) { issue(result, 'warning', 'cut', { what: 'segments' }); break; }
      const text = (offset) => textAt(bytes.subarray(0, at + size), at + offset);
      if (command === 0x19 || command === 1) {
        const large = command === 0x19;
        const right = u32(at + (large ? 60 : 44));
        const segment = { name: textAt(bytes, at + 8, 16), address: large ? u64(at + 24) : BigInt(u32(at + 24)), size: large ? n64(at + 32) : u32(at + 28), offset: large ? n64(at + 40) : u32(at + 32), stored: large ? n64(at + 48) : u32(at + 36), read: Boolean(right & 1), write: Boolean(right & 2), run: Boolean(right & 4) };
        result.segments.push(segment);
        const step = large ? 80 : 68;
        const first = at + (large ? 72 : 56);
        for (let m = 0; m < Math.min(u32(at + (large ? 64 : 48)), Math.floor((at + size - first) / step)); m += 1) {
          const place = first + m * step;
          const kind = u32(place + (large ? 64 : 56));
          const empty = [1, 12, 18].includes(kind & 255);
          const length = large ? n64(place + 40) : u32(place + 36);
          result.sections.push({ name: `${textAt(bytes, place + 16, 16)},${textAt(bytes, place, 16)}`, address: large ? u64(place + 32) : BigInt(u32(place + 32)), size: length, offset: u32(place + (large ? 48 : 40)), stored: empty ? 0 : length, read: true, write: segment.write && segment.name !== '__TEXT', run: Boolean(kind & 0x80000400), loaded: true });
        }
      } else if ([0xc, 0x80000018, 0x8000001f, 0x20, 0x80000023].includes(command)) {
        result.libraries.push({ name: text(u32(at + 8)), functions: [], delayed: command === 0x80000018 || command === 0x20, version: dotted(u32(at + 16)) });
      } else if (command === 0xd) own = text(u32(at + 8));
      else if (command === 0x8000001c) paths.push(text(u32(at + 8)));
      else if (command === 0xe || command === 0xf) fact(result, 'loader', text(u32(at + 8)));
      else if (command === 0x1b) fact(result, 'uuid', hexOf(bytes.subarray(at + 8, at + 24)).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5').toUpperCase());
      else if (command === 0x80000028) entryOffset = n64(at + 8);
      else if (command === 5) result.entry = threadEntry(file, u32(4), at, at + size);
      else if (command === 0x32) { result.system = PLATFORMS[u32(at + 8)] || String(u32(at + 8)); fact(result, 'needs-system', dotted(u32(at + 12))); if (u32(at + 16)) fact(result, 'made-with', dotted(u32(at + 16))); } else if ([0x24, 0x25, 0x2f, 0x30].includes(command)) { result.system ||= { 0x24: 'macOS', 0x25: 'iOS', 0x2f: 'tvOS', 0x30: 'watchOS' }[command]; fact(result, 'needs-system', dotted(u32(at + 8))); if (u32(at + 12)) fact(result, 'made-with', dotted(u32(at + 12))); } else if (command === 2) symtab = { at: u32(at + 8), count: u32(at + 12), names: u32(at + 16), size: u32(at + 20) };
      else if (command === 0x1d) { codeAt = u32(at + 8); codeSize = u32(at + 12); } else if ((command === 0x21 || command === 0x2c) && u32(at + 16)) restricted = true;
      at += size;
    }
    const textSegment = result.segments.find((segment) => segment.name === '__TEXT');
    if (textSegment) result.base = textSegment.address;
    if (entryOffset !== null && textSegment) result.entry = textSegment.address + BigInt(Math.floor(entryOffset - textSegment.offset));
    fact(result, 'own-name', own);
    fact(result, 'search-path', paths.join(':'));

    /* Symbols: imports say which of the libraries they belong to. */
    let canary = false;
    let debug = false;
    let locals = 0;
    if (symtab) {
      const step = wide ? 16 : 12;
      const total = Math.max(0, Math.min(symtab.count, Math.floor((bytes.length - symtab.at) / step)));
      result.symbols = total;
      const loose = { name: '', functions: [], delayed: false };
      for (let n = 0; n < total; n += 1) {
        const place = symtab.at + n * step;
        const kind = u8(place + 4);
        if (kind & 0xe0) { debug = true; continue; }
        const index = u32(place);
        if (!(kind & 1)) { locals += 1; if (type !== 1 || kind & 0x0e) continue; }
        if (index >= symtab.size) continue;
        const name = textAt(bytes, symtab.names + index);
        if (/^___stack_chk_(?:fail|guard)$/.test(name)) canary = true;
        if (!hasRoom(result, name)) break;
        if ((kind & 0x0e) === 0) {
          const number = (u16(place + 6) >> 8) & 255;
          (flags & 0x80 && number >= 1 && number <= result.libraries.length && number < 253 ? result.libraries[number - 1] : loose).functions.push(name);
        } else if (!(kind & 0x10)) { result.exportCount += 1; result.exports.push(name); }
      }
      if (loose.functions.length) result.libraries.push(loose);
    }
    goVersion(bytes, result, result.sections.find((section) => section.name.endsWith(',__go_buildinfo')) || (type === 1 ? { offset: -2 } : null));
    if (type !== 1) fact(result, 'symbol-table', debug || result.sections.some((section) => section.name.startsWith('__DWARF')) ? 'debug' : locals ? 'full' : 'stripped');

    if (codeAt && codeSize) result.signature = codeSignature(bytes, codeAt, Math.min(bytes.length, codeAt + codeSize), result);
    if (result.kind !== 'object' && result.kind !== 'symbols' && result.kind !== 'core') {
      if (result.kind === 'program') protect(result, 'pie', flags & 0x200000 ? 'yes' : 'no');
      // Only Intel programs can ask for a stack or heap that runs.
      protect(result, 'nx', flags & 0x20000 ? 'no' : 'yes');
      protect(result, 'canary', canary ? 'yes' : symtab ? 'no' : 'unknown');
      if (result.signature) protect(result, 'hardened', result.signature.hardened ? 'yes' : 'no');
      if (flags & 0x20000) issue(result, 'warning', 'exec-stack');
    }
    if (restricted) issue(result, 'info', 'encrypted');
    const both = result.segments.filter((segment) => segment.write && segment.run);
    if (both.length && type !== 1) issue(result, 'warning', 'writable-code', { names: both.slice(0, 5).map((segment) => segment.name).join(', '), count: both.length });
    if (result.entry !== null && result.kind === 'program' && !result.segments.some((segment) => segment.run && result.entry >= segment.address && result.entry < segment.address + BigInt(Math.floor(segment.size)))) issue(result, 'warning', 'entry-outside');
    if (result.segments.some((segment) => segment.stored && segment.offset + segment.stored > bytes.length)) issue(result, 'warning', 'cut', { what: 'data' });
    const last = Math.max(end, codeAt + codeSize, symtab ? Math.max(symtab.at + symtab.count * (wide ? 16 : 12), symtab.names + symtab.size) : 0, ...result.segments.map((segment) => segment.offset + segment.stored));
    if (last < bytes.length) result.overlay = { offset: last, size: bytes.length - last };
    return result;
  }

  // Old programs start with the processor's registers given one by one.
  function threadEntry(file, machine, at, end) {
    const place = { 7: 16 + 40, 0x01000007: 16 + 128, 12: 16 + 60, 0x0100000c: 16 + 256, 18: 16, 0x01000012: 16 }[machine];
    if (place === undefined || at + place + 8 > end) return null;
    return machine & 0x01000000 ? file.u64(at + place) : BigInt(file.u32(at + place));
  }

  function codeSignature(bytes, at, end, result) {
    const { u32 } = reader(bytes, false);
    const found = { kind: 'unreadable', name: '', company: '', issuer: '', from: null, to: null, hardened: false };
    if (u32(at) !== 0xfade0cc0) return found;
    let signed = false;
    for (let n = 0; n < Math.min(u32(at + 8), 64) && at + 20 + n * 8 <= end; n += 1) {
      const place = at + u32(at + 16 + n * 8);
      const magic = u32(place);
      const size = u32(place + 4);
      if (place + size > end || size < 8) continue;
      if (magic === 0xfade0c02 && found.kind === 'unreadable') {
        found.kind = u32(place + 12) & 2 ? 'adhoc' : 'present';
        found.hardened = Boolean(u32(place + 12) & 0x10000);
        fact(result, 'identifier', textAt(bytes.subarray(0, place + size), place + u32(place + 20)));
        if (u32(place + 8) >= 0x20200 && u32(place + 48)) fact(result, 'team', textAt(bytes.subarray(0, place + size), place + u32(place + 48)));
      } else if (magic === 0xfade7171) for (const [, key] of utf8.decode(bytes.subarray(place + 8, place + Math.min(size, 262144))).matchAll(/<key>([^<]{1,200})<\/key>\s*(?!<false)/g)) fact(result, 'entitlement', key);
      else if (magic === 0xfade0b01 && size > 8) { signed = true; Object.assign(found, signer(bytes, place + 8, place + size)); }
    }
    if (found.kind === 'present' && !signed) found.kind = 'adhoc';
    return found;
  }

  // The programs inside a universal file, or null when it is a Java class.
  function universal(bytes) {
    const { u32, n64 } = reader(bytes, false);
    const wide = bytes[3] === 0xbf;
    const count = u32(4);
    if (!count || count > 40) return null;
    const step = wide ? 32 : 20;
    const parts = [];
    for (let n = 0; n < count; n += 1) {
      const at = 8 + n * step;
      if (at + step > bytes.length) return null;
      parts.push({ machine: machineName(u32(at), u32(at + 4)), offset: wide ? n64(at + 8) : u32(at + 8), size: wide ? n64(at + 16) : u32(at + 12) });
    }
    return parts;
  }

  /* ---------- What a program can do, by the functions it asks for ---------- */

  const ABILITIES = [
    ['other-processes', /^(?:CreateRemoteThread(?:Ex)?|WriteProcessMemory|VirtualAllocEx|NtWriteVirtualMemory|NtCreateThreadEx|QueueUserAPC|SetThreadContext|NtUnmapViewOfSection|ptrace|process_vm_writev|task_for_pid|mach_vm_write)$/],
    ['keyboard', /^(?:SetWindowsHookEx[AW]|GetAsyncKeyState|GetKeyboardState|RegisterRawInputDevices|CGEventTapCreate|XQueryKeymap|XRecordEnableContext)$/],
    ['screen', /^(?:BitBlt|PrintWindow|CGWindowListCreateImage|CGDisplayCreateImage|XGetImage|XShmGetImage)$/],
    ['downloads', /^(?:URLDownloadToFile[AW]|URLDownloadToCacheFile[AW]|InternetOpenUrl[AW]|InternetReadFile|WinHttpReadData|HttpSendRequest[AW]|curl_easy_perform)$/],
    ['network', /^(?:connect|bind|listen|accept4?|sendto|recvfrom|getaddrinfo|gethostbyname|WSAStartup|WSAConnect|WSASocket[AW]|socket)$/],
    ['starts-programs', /^(?:CreateProcess(?:AsUser|WithToken|WithLogon)?[AW]|ShellExecute(?:Ex)?[AW]|WinExec|system|popen|fork|vfork|execv?[elp]*|posix_spawnp?)$/],
    ['registry', /^(?:RegSetValue(?:Ex)?[AW]|RegCreateKey(?:Ex)?[AW]|RegDeleteKey(?:Ex)?[AW]|RegDeleteValue[AW]|SHSetValue[AW])$/],
    ['services', /^(?:CreateService[AW]|StartService[AW]|ChangeServiceConfig2?[AW]|OpenSCManager[AW])$/],
    ['detects-debuggers', /^(?:IsDebuggerPresent|CheckRemoteDebuggerPresent|NtQueryInformationProcess|OutputDebugString[AW])$/],
    ['loads-code', /^(?:LoadLibrary(?:Ex)?[AW]|LdrLoadDll|GetProcAddress|dlopen|dlsym|mmap64?|mprotect|VirtualProtect)$/],
    ['encrypts', /^(?:CryptEncrypt|BCryptEncrypt|CryptAcquireContext[AW]|EVP_EncryptInit(?:_ex2?)?|CCCrypt|CryptUnprotectData)$/],
    ['rights', /^(?:AdjustTokenPrivileges|OpenProcessToken|ImpersonateLoggedOnUser|setuid|seteuid|setresuid|capset|AuthorizationExecuteWithPrivileges)$/]
  ];
  function abilities(result) {
    const found = new Map();
    for (const { functions } of result.libraries) for (const item of functions) {
      const at = item.indexOf('@');
      const name = (at > 0 ? item.slice(0, at) : item).replace(result.format === 'Mach-O' ? /^_/ : /^$/, '').replace(/\$.*$/, '');
      for (const [code, pattern] of ABILITIES) if (pattern.test(name)) { if (!found.has(code)) found.set(code, []); if (!found.get(code).includes(name)) found.get(code).push(name); }
    }
    return ABILITIES.filter(([code]) => found.has(code)).map(([code]) => ({ code, functions: found.get(code) }));
  }

  /* ---------- Opening ---------- */

  const PACKERS = [[/^UPX[0-9!]|^\.?upx/i, 'UPX'], [/^\.aspack|^\.adata$/i, 'ASPack'], [/^\.themida|^\.winlice/i, 'Themida'], [/^\.vmp\d/i, 'VMProtect'], [/^\.petite/i, 'Petite'], [/^\.MPRESS/i, 'MPRESS'], [/^\.enigma/i, 'Enigma'], [/^PEC2|^pec\d?$/i, 'PECompact'], [/^\.nsp\d/i, 'NsPack']];

  // Goes through a large file without holding the page up. False when keepGoing() says to stop.
  async function inParts(length, work, keepGoing) {
    let turn = Date.now();
    for (let at = 0; at < length; at += PART) {
      work(at, Math.min(length, at + PART));
      if (Date.now() - turn < TURN) continue;
      await new Promise((resolve) => { setTimeout(resolve); });
      if (!keepGoing()) return false;
      turn = Date.now();
    }
    return true;
  }

  async function digest(name, bytes) {
    return hexOf(new Uint8Array(await crypto.subtle.digest(name, bytes)));
  }

  /* Takes the file apart. part chooses one of the programs in a universal
     file. hash(buffer) may give the checksums of the whole file; it takes the
     bytes away, and gives null when it cannot. Resolves to null when
     keepGoing() says to stop. */
  async function open(file, { part = 0, keepGoing = () => true, hash = null } = {}) {
    if (!file.size) throw new ExecutableError('empty');
    if (file.size > MAX_BYTES) throw new ExecutableError('too-large');
    const whole = new Uint8Array(await file.arrayBuffer());
    if (!keepGoing()) return null;
    const lead = hexOf(whole.subarray(0, 4));
    let bytes = whole;
    let parts = [];
    if (lead === 'cafebabe' || lead === 'cafebabf') {
      parts = universal(whole);
      if (!parts) throw new ExecutableError(lead === 'cafebabe' ? 'java' : 'damaged');
      const chosen = parts[Math.min(part, parts.length - 1)];
      if (chosen.offset + 28 > whole.length) throw new ExecutableError('damaged');
      bytes = whole.subarray(chosen.offset, Math.min(whole.length, chosen.offset + chosen.size));
    }
    const start = hexOf(bytes.subarray(0, 4));
    let result;
    if (start === '7f454c46') result = elf(bytes);
    else if (start.startsWith('4d5a')) {
      const at = bytes.length >= 64 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(60, true) : 0;
      const kind = textAt(bytes, at, 2);
      if (at >= 64 || (at && kind === 'PE')) {
        if (hexOf(bytes.subarray(at, at + 4)) === '50450000') result = pe(bytes);
        else throw new ExecutableError(['NE', 'LE', 'LX'].includes(kind) ? 'old-windows' : at < bytes.length ? 'dos' : 'damaged');
      } else throw new ExecutableError('dos');
    } else if (['cffaedfe', 'cefaedfe', 'feedfacf', 'feedface'].includes(start)) result = macho(bytes);
    else throw new ExecutableError(start === '23212f62' || start.startsWith('2321') ? 'script' : 'not-executable');
    result.parts = parts;
    result.part = parts.length ? Math.min(part, parts.length - 1) : 0;
    result.size = bytes.length;

    if (result.checksum) {
      const right = await checksum(bytes, result.checksum.at, keepGoing);
      if (right === null) return null;
      if (right !== result.checksum.written) issue(result, 'info', 'checksum');
    }

    // How random each section is: over 7.2 of 8 bits is packed, encrypted or a picture.
    let turn = Date.now();
    let budget = bytes.length * 2 + 65536; // sections may be made to lie on top of one another
    for (const section of result.sections) {
      const counts = new Float64Array(256);
      const from = Math.min(section.offset, bytes.length);
      const to = Math.min(bytes.length, from + section.stored);
      budget -= Math.max(0, to - from);
      if (budget < 0) { section.entropy = null; continue; }
      for (let at = from; at < to;) {
        const stop = Math.min(to, at + 4194304);
        for (; at < stop; at += 1) counts[bytes[at]] += 1;
        if (Date.now() - turn > TURN) { await new Promise((resolve) => { setTimeout(resolve); }); turn = Date.now(); if (!keepGoing()) return null; }
      }
      section.entropy = to > from ? entropyOf(counts, to - from) : null;
    }
    const packer = result.sections.map((section) => PACKERS.find(([pattern]) => pattern.test(section.name))?.[1]).find(Boolean) || (result.format === 'ELF' && indexOf(bytes, 'UPX!', 0, Math.min(bytes.length, 4096)) >= 0 ? 'UPX' : null);
    const dense = result.sections.filter((section) => section.run && section.stored >= 4096 && section.entropy > 7.2);
    if (packer) issue(result, 'warning', 'packer', { name: packer });
    else if (dense.length) issue(result, 'warning', 'packed', { names: dense.slice(0, 5).map((section) => section.name || '?').join(', '), count: dense.length });
    if (result.overlay) {
      const { offset, size } = result.overlay;
      result.overlay.type = window.ToolkitBinary.identify(bytes.subarray(offset, offset + Math.min(size, window.ToolkitBinary.IDENTIFY_BYTES)))?.name || '';
      issue(result, 'info', 'overlay', { size, offset, type: result.overlay.type });
    }
    if (result.format === 'PE' && !result.signature) issue(result, 'info', 'unsigned');
    if (result.signature?.kind === 'unreadable') issue(result, 'warning', 'signature-unreadable');
    if (result.limited) issue(result, 'info', 'limited', { count: MAX_NAMES });
    const paths = result.facts.filter((item) => item.code === 'symbols-path').map((item) => /(?:\\|\/)(?:Users|home)(?:\\|\/)([^\\/]+)/i.exec(item.value)).find(Boolean);
    if (paths) issue(result, 'info', 'user-name', { name: paths[1] });
    result.abilities = abilities(result);

    result.hashes = hash ? await hash(whole.buffer) : null;
    if (!keepGoing()) return null;
    if (!result.hashes) {
      const all = whole.length ? whole : new Uint8Array(await file.arrayBuffer());
      const md5 = window.ToolkitMD5.create();
      if (!(await inParts(all.length, (from, to) => md5.update(all.subarray(from, to)), keepGoing))) return null;
      result.hashes = { 'SHA-256': await digest('SHA-256', all), 'SHA-1': await digest('SHA-1', all), MD5: md5.hex() };
    }
    /* The hash of the imports, by which kin are found. Functions given by
       number have names in that hash which only the library knows. */
    if (result.order?.length && !result.limited && !result.order.some((library) => library.functions.some((name) => name[0] === '#' && /^(?:ws2_32|wsock32|oleaut32)\.dll$/i.test(library.name)))) {
      const list = result.order.flatMap((library) => { const name = library.name.toLowerCase().replace(/\.(?:dll|ocx|sys)$/, ''); return library.functions.map((item) => `${name}.${item[0] === '#' ? `ord${item.slice(1)}` : item.toLowerCase()}`); });
      if (list.length) result.hashes.Imphash = window.ToolkitMD5.hex(new TextEncoder().encode(list.join(',')));
    }
    delete result.checksum;
    delete result.order;
    delete result.names;
    delete result.letters;
    if (!keepGoing()) return null;
    const order = { danger: 0, warning: 1, info: 2 };
    result.issues.sort((a, b) => order[a.level] - order[b.level]);
    return result;
  }

  window.ToolkitExecutable = Object.freeze({ open, ExecutableError, MAX_BYTES });
}());
