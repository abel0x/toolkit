/* Toolkit: assets/js/core/binary.js
   window.ToolkitBinary: what the Analysis tools share for reading files as
   bytes. A source that reads any part of a file of any size, byte counts and
   entropy, printable strings, byte pattern search, the values at an offset
   and the file type a signature names. It shows no text of its own. */
(function initBinary() {
  'use strict';

  const WINDOW = 1024 * 1024;

  /* ---------- Reading ---------- */

  /* A file read in parts. read(offset, length) resolves to the bytes there,
     fewer when the file ends first; the last window read is kept, so many
     small reads close together touch the file once. */
  function openSource(blob, windowSize = WINDOW) {
    let start = 0;
    let bytes = new Uint8Array(0);
    const load = async (from, to) => new Uint8Array(await blob.slice(from, to).arrayBuffer());
    async function read(offset, length) {
      const from = Math.min(Math.max(offset, 0), blob.size);
      const to = Math.min(from + Math.max(length, 0), blob.size);
      if (from >= start && to <= start + bytes.length) return bytes.subarray(from - start, to - start);
      if (to - from > windowSize) return load(from, to);
      const loaded = await load(from, Math.min(from + windowSize, blob.size));
      start = from;
      bytes = loaded;
      return loaded.subarray(0, to - from);
    }
    return Object.freeze({ size: blob.size, blob, read });
  }

  // Every part of the source in order: visit(bytes, offset). False from
  // keepGoing() stops the scan, which then resolves to false.
  async function eachChunk(source, visit, { keepGoing = () => true, onProgress = () => {}, from = 0, to = source.size, chunk = WINDOW } = {}) {
    for (let offset = from; offset < to; offset += chunk) {
      const bytes = await source.read(offset, Math.min(chunk, to - offset));
      if (!keepGoing()) return false;
      if (visit(bytes, offset) === false) return true;
      onProgress(Math.min(offset + chunk, to) / to);
    }
    return true;
  }

  /* ---------- Byte counts and entropy ---------- */

  // Shannon entropy in bits per byte: 0 when every byte is the same, 8 when
  // all 256 values are equally common.
  function entropyOf(counts, total) {
    if (!total) return 0;
    let sum = 0;
    for (let value = 0; value < 256; value += 1) {
      if (counts[value]) sum -= (counts[value] / total) * Math.log2(counts[value] / total);
    }
    return Math.max(0, sum);
  }

  /* Counts every byte, over the file and over up to maxBlocks equal blocks
     (of 256 bytes or more, since a shorter one cannot reach high entropy). */
  async function measure(source, { maxBlocks = 128, ...options } = {}) {
    const counts = new Float64Array(256);
    const blockSize = Math.max(256, Math.ceil(source.size / maxBlocks));
    const blocks = [];
    let blockCounts = new Float64Array(256);
    let filled = 0;
    const closeBlock = () => {
      if (!filled) return;
      blocks.push({ offset: blocks.length * blockSize, length: filled, entropy: entropyOf(blockCounts, filled) });
      for (let value = 0; value < 256; value += 1) counts[value] += blockCounts[value];
      blockCounts = new Float64Array(256);
      filled = 0;
    };
    const finished = await eachChunk(source, (bytes) => {
      for (let at = 0; at < bytes.length;) {
        const end = Math.min(bytes.length, at + blockSize - filled);
        filled += end - at;
        for (; at < end; at += 1) blockCounts[bytes[at]] += 1;
        if (filled === blockSize) closeBlock();
      }
    }, options);
    if (!finished) return null;
    closeBlock();
    let distinct = 0;
    let printable = 0;
    for (let value = 0; value < 256; value += 1) {
      if (counts[value]) distinct += 1;
      if ((value >= 0x20 && value < 0x7f) || value === 9 || value === 10 || value === 13) printable += counts[value];
    }
    return { size: source.size, counts, entropy: entropyOf(counts, source.size), distinct, zeros: counts[0], printable, blockSize, blocks };
  }

  /* ---------- Strings ---------- */

  /* Runs of at least minLength printable characters (space to ~, and tab), as
     the strings program finds them: ASCII, one byte each, and UTF-16 little
     endian, whose second byte is 0. A run may start at any offset. The two
     kinds never share a character, and neither do UTF-16 runs at even and odd
     offsets, because a byte cannot be both printable and 0. */
  function stringScanner({ minLength = 4, limit = 20000, maxText = 2000, ascii = true, utf16 = true } = {}) {
    const found = [];
    let total = 0;
    let position = 0;
    const run = () => ({ start: 0, length: 0, text: '' });
    const single = run();
    const wide = [run(), run()];
    let previous = -1;
    const printable = (byte) => (byte >= 0x20 && byte < 0x7f) || byte === 9;
    const add = (target, byte, at) => {
      if (!target.length) target.start = at;
      target.length += 1;
      if (target.length <= maxText) target.text += String.fromCharCode(byte);
    };
    const close = (target, encoding) => {
      if (target.length >= minLength) {
        total += 1;
        if (found.length < limit) found.push({ offset: target.start, length: target.length, encoding, text: target.text });
      }
      if (target.length) { target.length = 0; target.text = ''; }
    };
    return {
      push(bytes) {
        for (let index = 0; index < bytes.length; index += 1, position += 1) {
          const byte = bytes[index];
          if (ascii) {
            if (printable(byte)) add(single, byte, position);
            else if (single.length) close(single, 'ASCII');
          }
          if (utf16 && position > 0) {
            // The unit made of the byte before this one and this one.
            const target = wide[(position - 1) & 1];
            if (byte === 0 && printable(previous)) add(target, previous, position - 1);
            else if (target.length) close(target, 'UTF-16LE');
          }
          previous = byte;
        }
      },
      end() {
        close(single, 'ASCII');
        close(wide[0], 'UTF-16LE');
        close(wide[1], 'UTF-16LE');
        found.sort((a, b) => a.offset - b.offset);
        return { total, strings: found, complete: found.length === total };
      }
    };
  }

  async function findStrings(source, { minLength, limit, maxText, ascii, utf16, ...options } = {}) {
    const scanner = stringScanner({ minLength, limit, maxText, ascii, utf16 });
    return (await eachChunk(source, (bytes) => scanner.push(bytes), options)) ? scanner.end() : null;
  }

  /* ---------- Search ---------- */

  /* A typed byte pattern: "DE AD ?? EF", "0xDE, 0xAD", "\xDE\xAD" or "dead??ef".
     ? stands for any half byte. Null when it is not one. */
  function parseHexPattern(text) {
    const digits = text.replace(/0x|\\x/gi, ' ').replace(/[\s,;:_-]+/g, ' ').trim();
    if (!digits || !/^[0-9a-f? ]+$/i.test(digits)) return null;
    // Between separators, digits come in pairs, so "D E" is not read as DE.
    const groups = digits.split(' ');
    if (groups.some((group) => group.length % 2)) return null;
    const joined = groups.join('');
    const values = new Uint8Array(joined.length / 2);
    const mask = new Uint8Array(joined.length / 2);
    for (let index = 0; index < joined.length; index += 1) {
      if (joined[index] === '?') continue;
      const shift = index % 2 ? 0 : 4;
      values[index >> 1] |= parseInt(joined[index], 16) << shift;
      mask[index >> 1] |= 15 << shift;
    }
    return mask.some(Boolean) ? { values, mask } : null;
  }

  // Text as a pattern. Case is ignored for A to Z only, whose two forms differ in one bit.
  function textPattern(text, { encoding = 'utf-8', ignoreCase = false } = {}) {
    if (!text) return null;
    let values;
    if (encoding === 'utf-16le') {
      values = new Uint8Array(text.length * 2);
      for (let index = 0; index < text.length; index += 1) {
        values[index * 2] = text.charCodeAt(index) & 255;
        values[index * 2 + 1] = text.charCodeAt(index) >> 8;
      }
    } else {
      values = new TextEncoder().encode(text);
    }
    const mask = new Uint8Array(values.length).fill(255);
    if (ignoreCase) {
      const step = encoding === 'utf-16le' ? 2 : 1;
      for (let index = 0; index < values.length; index += step) {
        const letter = values[index] | 32;
        if (letter >= 0x61 && letter <= 0x7a && (step === 1 || values[index + 1] === 0)) {
          mask[index] = 0xdf;
          values[index] &= 0xdf;
        }
      }
    }
    return { values, mask };
  }

  // Every offset where the pattern matches, overlapping matches included.
  async function search(source, { values, mask }, { limit = 10000, ...options } = {}) {
    const length = values.length;
    const offsets = [];
    let total = 0;
    // The first byte matched whole is what the scan looks for.
    const anchor = mask.indexOf(255);
    const matches = (bytes, at) => {
      for (let index = 0; index < length; index += 1) if ((bytes[at + index] & mask[index]) !== values[index]) return false;
      return true;
    };
    let tail = new Uint8Array(0);
    const finished = await eachChunk(source, (chunk, offset) => {
      const bytes = new Uint8Array(tail.length + chunk.length);
      bytes.set(tail);
      bytes.set(chunk, tail.length);
      const base = offset - tail.length;
      const last = bytes.length - length;
      for (let at = 0; at <= last; at += 1) {
        if (anchor >= 0) {
          const next = bytes.indexOf(values[anchor], at + anchor);
          if (next < 0) break;
          at = next - anchor;
          if (at > last) break;
        }
        if (matches(bytes, at)) {
          total += 1;
          if (offsets.length < limit) offsets.push(base + at);
        }
      }
      tail = bytes.slice(Math.max(0, bytes.length - length + 1));
    }, options);
    return finished ? { total, offsets, complete: offsets.length === total } : null;
  }

  /* ---------- Values at an offset ---------- */

  function float16(bits) {
    const sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >> 10) & 31;
    const fraction = bits & 1023;
    if (exponent === 31) return fraction ? NaN : sign * Infinity;
    return exponent ? sign * 2 ** (exponent - 15) * (1 + fraction / 1024) : sign * 2 ** -14 * (fraction / 1024);
  }

  // LEB128, up to the ten bytes a 64-bit number takes; null when it does not end by then.
  function leb128(bytes, signed) {
    let value = 0n;
    for (let index = 0; index < Math.min(bytes.length, 10); index += 1) {
      value |= BigInt(bytes[index] & 127) << BigInt(index * 7);
      if (bytes[index] < 128) {
        if (signed && bytes[index] & 64) value -= 1n << BigInt((index + 1) * 7);
        return { value, length: index + 1 };
      }
    }
    return null;
  }

  // The UTF-8 character that starts here, or null: checked by the strict decoder.
  function utf8Character(bytes) {
    const lead = bytes[0];
    const length = lead < 0x80 ? 1 : lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf5 ? 4 : 0;
    if (!length || bytes.length < length) return null;
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
    } catch {
      return null;
    }
  }

  // An ISO date in UTC, or null outside the years 1 to 9999.
  function isoDate(milliseconds) {
    if (!Number.isFinite(milliseconds) || milliseconds < -62135596800000 || milliseconds > 253402300799999) return null;
    return new Date(milliseconds).toISOString();
  }

  // An MS-DOS date and time (16 bits each) as "2026-12-28 14:05:30", or null when it is no real date.
  function dosDate(date, time) {
    const year = 1980 + (date >> 9);
    const month = (date >> 5) & 15;
    const day = date & 31;
    const hour = time >> 11;
    const minute = (time >> 5) & 63;
    const second = (time & 31) * 2;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (month < 1 || month > 12 || day < 1 || check.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
    const two = (value) => String(value).padStart(2, '0');
    return `${year}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}:${two(second)}`;
  }

  /* The bytes (16 are enough) read as each common type. A type that needs more
     bytes than are left is null. 64-bit integers are BigInt. */
  function valuesAt(bytes, littleEndian = true) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const has = (length, read) => (bytes.length >= length ? read() : null);
    const uint32 = has(4, () => view.getUint32(0, littleEndian));
    const uint64 = has(8, () => view.getBigUint64(0, littleEndian));
    const hex = (from, to) => [...bytes.subarray(from, to)].map((byte) => byte.toString(16).padStart(2, '0'));
    return {
      uint8: has(1, () => bytes[0]),
      int8: has(1, () => view.getInt8(0)),
      binary: has(1, () => bytes[0].toString(2).padStart(8, '0')),
      uint16: has(2, () => view.getUint16(0, littleEndian)),
      int16: has(2, () => view.getInt16(0, littleEndian)),
      uint32,
      int32: has(4, () => view.getInt32(0, littleEndian)),
      uint64,
      int64: has(8, () => view.getBigInt64(0, littleEndian)),
      float16: has(2, () => float16(view.getUint16(0, littleEndian))),
      float32: has(4, () => view.getFloat32(0, littleEndian)),
      float64: has(8, () => view.getFloat64(0, littleEndian)),
      uleb128: leb128(bytes, false),
      sleb128: leb128(bytes, true),
      utf8: utf8Character(bytes),
      unixTime: uint32 === null ? null : isoDate(uint32 * 1000),
      // 100-nanosecond steps since 1601.
      fileTime: uint64 === null ? null : isoDate(Number(uint64 / 10000n) - 11644473600000),
      // The time comes first in memory when little endian, as ZIP and FAT store it.
      dosTime: has(4, () => (littleEndian ? dosDate(view.getUint16(2, true), view.getUint16(0, true)) : dosDate(view.getUint16(0), view.getUint16(2)))),
      // The first three fields follow the byte order; the last two are bytes.
      guid: has(16, () => {
        const field = (from, to) => (littleEndian ? hex(from, to).reverse() : hex(from, to)).join('');
        return `${field(0, 4)}-${field(4, 6)}-${field(6, 8)}-${hex(8, 10).join('')}-${hex(10, 16).join('')}`;
      })
    };
  }

  /* ---------- File types ---------- */

  const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length));

  /* [name, kind, MIME type, extensions, offset, signature]. The signature is
     text or hex with ?? for any byte ("hex:"). The first match wins, so longer
     signatures come before the shorter ones they start with. */
  const SIGNATURES = [
    ['PNG', 'image', 'image/png', 'png apng', 0, 'hex:89504e470d0a1a0a'],
    ['JPEG', 'image', 'image/jpeg', 'jpg jpeg jpe jfif', 0, 'hex:ffd8ff'],
    ['GIF', 'image', 'image/gif', 'gif', 0, 'GIF87a'],
    ['GIF', 'image', 'image/gif', 'gif', 0, 'GIF89a'],
    ['WebP', 'image', 'image/webp', 'webp', 0, 'hex:52494646????????57454250'],
    ['TIFF', 'image', 'image/tiff', 'tif tiff dng nef cr2 arw', 0, 'hex:49492a00'],
    ['TIFF', 'image', 'image/tiff', 'tif tiff dng nef cr2 arw', 0, 'hex:4d4d002a'],
    ['Photoshop', 'image', 'image/vnd.adobe.photoshop', 'psd psb', 0, '8BPS'],
    ['JPEG XL', 'image', 'image/jxl', 'jxl', 0, 'hex:0000000c4a584c200d0a870a'],
    ['JPEG XL', 'image', 'image/jxl', 'jxl', 0, 'hex:ff0a'],
    ['Apple icon', 'image', 'image/icns', 'icns', 0, 'icns'],
    ['JPEG 2000', 'image', 'image/jp2', 'jp2 jpx jpf', 0, 'hex:0000000c6a5020200d0a870a'],
    ['WAV', 'audio', 'audio/wav', 'wav', 0, 'hex:52494646????????57415645'],
    ['AVI', 'video', 'video/x-msvideo', 'avi', 0, 'hex:52494646????????41564920'],
    ['Ogg', 'audio', 'application/ogg', 'ogg oga ogv opus spx', 0, 'OggS'],
    ['FLAC', 'audio', 'audio/flac', 'flac', 0, 'fLaC'],
    ['MP3', 'audio', 'audio/mpeg', 'mp3', 0, 'ID3'],
    ['MIDI', 'audio', 'audio/midi', 'mid midi', 0, 'MThd'],
    ['Flash Video', 'video', 'video/x-flv', 'flv', 0, 'hex:464c5601'],
    ['PDF', 'document', 'application/pdf', 'pdf ai', 0, '%PDF-'],
    ['PostScript', 'document', 'application/postscript', 'ps eps', 0, '%!PS'],
    ['RTF', 'document', 'application/rtf', 'rtf doc', 0, '{\\rtf'],
    ['Microsoft Office 97-2003 / OLE2', 'document', 'application/x-ole-storage', 'doc xls ppt msi msg vsd mpp db', 0, 'hex:d0cf11e0a1b11ae1'],
    ['gzip', 'archive', 'application/gzip', 'gz tgz svgz', 0, 'hex:1f8b08'],
    ['bzip2', 'archive', 'application/x-bzip2', 'bz2 tbz tbz2', 0, 'hex:425a68??314159265359'],
    ['bzip2', 'archive', 'application/x-bzip2', 'bz2 tbz tbz2', 0, 'hex:425a68??177245385090'],
    ['XZ', 'archive', 'application/x-xz', 'xz txz', 0, 'hex:fd377a585a00'],
    ['Zstandard', 'archive', 'application/zstd', 'zst tzst', 0, 'hex:28b52ffd'],
    ['LZ4', 'archive', 'application/x-lz4', 'lz4', 0, 'hex:04224d18'],
    ['7-Zip', 'archive', 'application/x-7z-compressed', '7z', 0, 'hex:377abcaf271c'],
    ['RAR 5', 'archive', 'application/vnd.rar', 'rar', 0, 'hex:526172211a070100'],
    ['RAR 4', 'archive', 'application/vnd.rar', 'rar', 0, 'hex:526172211a0700'],
    ['Cabinet', 'archive', 'application/vnd.ms-cab-compressed', 'cab', 0, 'hex:4d53434600000000'],
    ['Debian package', 'archive', 'application/vnd.debian.binary-package', 'deb udeb', 0, 'hex:213c617263683e0a64656269616e2d62696e617279'],
    ['ar', 'archive', 'application/x-archive', 'a ar lib deb', 0, 'hex:213c617263683e0a'],
    ['RPM package', 'archive', 'application/x-rpm', 'rpm', 0, 'hex:edabeedb'],
    ['cpio', 'archive', 'application/x-cpio', 'cpio', 0, '070701'],
    ['cpio', 'archive', 'application/x-cpio', 'cpio', 0, '070707'],
    ['ELF', 'executable', 'application/x-elf', '', 0, 'hex:7f454c46'],
    ['Mach-O', 'executable', 'application/x-mach-binary', '', 0, 'hex:cffaedfe'],
    ['Mach-O', 'executable', 'application/x-mach-binary', '', 0, 'hex:cefaedfe'],
    ['Mach-O', 'executable', 'application/x-mach-binary', '', 0, 'hex:feedfacf'],
    ['Mach-O', 'executable', 'application/x-mach-binary', '', 0, 'hex:feedface'],
    ['WebAssembly', 'executable', 'application/wasm', 'wasm', 0, 'hex:0061736d01000000'],
    ['Android DEX', 'executable', 'application/vnd.android.dex', 'dex', 0, 'hex:6465780a30????00'],
    ['Windows shortcut', 'data', 'application/x-ms-shortcut', 'lnk', 0, 'hex:4c0000000114020000000000c000000000000046'],
    ['Binary property list', 'data', 'application/x-bplist', 'plist strings nib', 0, 'bplist00'],
    ['HDF5', 'data', 'application/x-hdf5', 'h5 hdf5 hdf', 0, 'hex:894844460d0a1a0a'],
    ['SQLite', 'database', 'application/vnd.sqlite3', 'sqlite sqlite3 db db3', 0, 'hex:53514c69746520666f726d6174203300'],
    ['WOFF2', 'font', 'font/woff2', 'woff2', 0, 'wOF2'],
    ['WOFF', 'font', 'font/woff', 'woff', 0, 'wOFF'],
    ['OpenType', 'font', 'font/otf', 'otf', 0, 'hex:4f54544f00'],
    ['TrueType collection', 'font', 'font/collection', 'ttc otc', 0, 'hex:74746366000?0000'],
    ['pcapng', 'network', 'application/x-pcapng', 'pcapng', 0, 'hex:0a0d0d0a????????1a2b3c4d'],
    ['pcapng', 'network', 'application/x-pcapng', 'pcapng', 0, 'hex:0a0d0d0a????????4d3c2b1a'],
    ['pcap', 'network', 'application/vnd.tcpdump.pcap', 'pcap cap dmp', 0, 'hex:d4c3b2a1'],
    ['pcap', 'network', 'application/vnd.tcpdump.pcap', 'pcap cap dmp', 0, 'hex:a1b2c3d4'],
    ['pcap', 'network', 'application/vnd.tcpdump.pcap', 'pcap cap dmp', 0, 'hex:4d3cb2a1'],
    ['pcap', 'network', 'application/vnd.tcpdump.pcap', 'pcap cap dmp', 0, 'hex:a1b23c4d'],
    ['Icon', 'image', 'image/x-icon', 'ico', 0, 'hex:00000100??00'],
    ['TAR', 'archive', 'application/x-tar', 'tar', 257, 'ustar'],
    ['ISO 9660', 'disk', 'application/x-iso9660-image', 'iso', 32769, 'CD001']
  ].map(([name, kind, mime, extensions, offset, signature]) => {
    const pattern = signature.startsWith('hex:') ? parseHexPattern(signature.slice(4)) : textPattern(signature);
    return { name, kind, mime, extensions: extensions ? extensions.split(' ') : [], offset, ...pattern };
  });

  /* ISO base media files name their brand after "ftyp". */
  function isoMedia(bytes) {
    if (ascii(bytes, 4, 4) !== 'ftyp') return null;
    const brand = ascii(bytes, 8, 4);
    if (/^(?:heic|heix|heim|heis|mif1|msf1)$/.test(brand)) return { name: 'HEIC', kind: 'image', mime: 'image/heic', extensions: ['heic', 'heif', 'hif'] };
    if (/^avi[fs]$/.test(brand)) return { name: 'AVIF', kind: 'image', mime: 'image/avif', extensions: ['avif'] };
    if (brand === 'qt  ') return { name: 'QuickTime', kind: 'video', mime: 'video/quicktime', extensions: ['mov', 'qt'] };
    if (/^M4[AB] $/.test(brand)) return { name: 'M4A', kind: 'audio', mime: 'audio/mp4', extensions: ['m4a', 'm4b'] };
    if (/^3g/.test(brand)) return { name: '3GP', kind: 'video', mime: 'video/3gpp', extensions: ['3gp', '3g2'] };
    return { name: 'MP4', kind: 'video', mime: 'video/mp4', extensions: ['mp4', 'm4v', 'm4a', 'm4s', 'mov'] };
  }

  // EBML files name their document type in the header's DocType element (42 82).
  function ebml(bytes) {
    if (!(bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)) return null;
    for (let at = 4; at < Math.min(bytes.length - 8, 64); at += 1) {
      if (bytes[at] === 0x42 && bytes[at + 1] === 0x82 && ascii(bytes, at + 3, 4) === 'webm') return { name: 'WebM', kind: 'video', mime: 'video/webm', extensions: ['webm'] };
    }
    return { name: 'Matroska', kind: 'video', mime: 'video/x-matroska', extensions: ['mkv', 'mka', 'mks', 'mk3d', 'webm'] };
  }

  // MZ starts every Windows and DOS program; a Windows one points to "PE".
  function windowsProgram(bytes) {
    if (bytes[0] !== 0x4d || bytes[1] !== 0x5a || bytes.length < 64) return null;
    const at = bytes[60] | (bytes[61] << 8) | (bytes[62] << 16) | (bytes[63] * 0x1000000);
    if (at + 4 <= bytes.length && ascii(bytes, at, 4) === 'PE\0\0') return { name: 'Windows PE', kind: 'executable', mime: 'application/vnd.microsoft.portable-executable', extensions: ['exe', 'dll', 'sys', 'scr', 'ocx', 'cpl', 'efi', 'drv', 'com', 'mui', 'node', 'pyd'] };
    if (at + 2 <= bytes.length && ascii(bytes, at, 2) === 'NE') return { name: 'Windows 16-bit program', kind: 'executable', mime: 'application/x-ms-ne-executable', extensions: ['exe', 'dll', 'drv', 'fon', 'cpl', 'scr', 'vbx'] };
    return { name: 'MS-DOS program', kind: 'executable', mime: 'application/x-dosexec', extensions: ['exe', 'com', 'dll', 'sys'] };
  }

  // Office, OpenDocument, Java, Android and e-book files are ZIP archives:
  // the first entries tell which. Names are read from the local headers.
  function zipFamily(bytes) {
    const signature = ascii(bytes, 0, 4);
    if (signature !== 'PK\x03\x04' && signature !== 'PK\x05\x06') return null;
    const zip = { name: 'ZIP', kind: 'archive', mime: 'application/zip', extensions: ['zip', 'jar', 'apk', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'xpi', 'crx', 'whl', 'nupkg', 'war', 'ear', 'ipa', 'aar', 'cbz', 'kmz', 'vsix', '3mf', 'usdz'] };
    if (signature === 'PK\x05\x06') return zip;
    const nameLength = bytes[26] | (bytes[27] << 8);
    const extraLength = bytes[28] | (bytes[29] << 8);
    const first = ascii(bytes, 30, Math.min(nameLength, 64));
    if (first === 'mimetype' && bytes[8] === 0 && bytes[9] === 0) {
      const from = 30 + nameLength + extraLength;
      const type = /^[\x21-\x7e]+/.exec(ascii(bytes, from, Math.min(100, bytes[22] | (bytes[23] << 8))))?.[0] || '';
      if (type === 'application/epub+zip') return { name: 'EPUB', kind: 'document', mime: type, extensions: ['epub'] };
      const document = { text: ['OpenDocument text', 'odt'], spreadsheet: ['OpenDocument spreadsheet', 'ods'], presentation: ['OpenDocument presentation', 'odp'], graphics: ['OpenDocument drawing', 'odg'] };
      const match = /^application\/vnd\.oasis\.opendocument\.(\w+)$/.exec(type);
      if (match && document[match[1]]) return { name: document[match[1]][0], kind: 'document', mime: type, extensions: [document[match[1]][1]] };
    }
    return zip;
  }

  // Text: no control characters besides the usual ones, and valid UTF-8 or a
  // UTF-16 byte order mark. The sample may cut the last character short.
  function textType(bytes) {
    if (!bytes.length) return null;
    const type = (name) => ({ name, kind: 'text', mime: 'text/plain', extensions: null });
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
    if (wide && bytes.length > 2) {
      try {
        const text = new TextDecoder(wide, { fatal: true }).decode(bytes.subarray(0, bytes.length & ~1), { stream: true });
        // eslint-disable-next-line no-control-regex
        return /[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text) ? null : type(wide === 'utf-16le' ? 'UTF-16LE' : 'UTF-16BE');
      } catch {
        return null;
      }
    }
    let high = false;
    for (const byte of bytes) {
      if (byte < 32 && byte !== 27 && !(byte >= 9 && byte <= 13)) return null;
      if (byte > 127) high = true;
    }
    if (!high) return type('ASCII');
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
      return type('UTF-8');
    } catch {
      return null;
    }
  }

  // MP3 without a tag starts with a frame; two in a row at the right distance prove it.
  function mpegFrame(bytes, at) {
    if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe6) !== 0xe2) return 0; // layer III
    const version = (bytes[at + 1] >> 3) & 3;
    const rate = [44100, 48000, 32000][(bytes[at + 2] >> 2) & 3];
    const index = bytes[at + 2] >> 4;
    if (version === 1 || !rate || !index || index === 15) return 0;
    const kilobits = version === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][index] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160][index];
    const sampleRate = rate / (version === 3 ? 1 : version === 2 ? 2 : 4);
    return Math.floor((version === 3 ? 144 : 72) * kilobits * 1000 / sampleRate) + ((bytes[at + 2] >> 1) & 1);
  }

  /* The type of a file from its first bytes (IDENTIFY_BYTES of them), or null
     when no signature matches. extensions lists the usual ones; it is null for
     plain text, which can have any. */
  const IDENTIFY_BYTES = 32774;
  function identify(bytes) {
    if (!bytes.length) return null;
    const special = isoMedia(bytes) || ebml(bytes) || zipFamily(bytes) || windowsProgram(bytes);
    if (special) return special;
    for (const { name, kind, mime, extensions, offset, values, mask } of SIGNATURES) {
      if (offset + values.length <= bytes.length && values.every((value, index) => (bytes[offset + index] & mask[index]) === value)) return { name, kind, mime, extensions };
    }
    // Java classes and universal Mach-O files share a signature; the second
    // number is a class version (45 or more) or a small count of programs.
    if (bytes.length > 8 && bytes[0] === 0xca && bytes[1] === 0xfe && bytes[2] === 0xba && bytes[3] === 0xbe) {
      return (bytes[6] << 8 | bytes[7]) >= 45 ? { name: 'Java class', kind: 'executable', mime: 'application/java-vm', extensions: ['class'] } : { name: 'Mach-O universal', kind: 'executable', mime: 'application/x-mach-binary', extensions: [] };
    }
    // TrueType: the number of tables, then the largest power of two in it times 16.
    if (bytes.length > 12 && bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) {
      const tables = (bytes[4] << 8) | bytes[5];
      if (tables && ((bytes[6] << 8) | bytes[7]) === 16 * 2 ** Math.floor(Math.log2(tables))) return { name: 'TrueType', kind: 'font', mime: 'font/ttf', extensions: ['ttf'] };
    }
    // BMP: "BM", its own size rule and a known header length.
    if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length > 18 && [12, 40, 52, 56, 64, 108, 124].includes(bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24))) return { name: 'BMP', kind: 'image', mime: 'image/bmp', extensions: ['bmp', 'dib'] };
    const frame = mpegFrame(bytes, 0);
    if (frame && mpegFrame(bytes, frame)) return { name: 'MP3', kind: 'audio', mime: 'audio/mpeg', extensions: ['mp3'] };
    return textType(bytes);
  }

  const toHex = (bytes) => { let text = ''; for (const byte of bytes) text += byte.toString(16).padStart(2, '0'); return text; };

  window.ToolkitBinary = Object.freeze({ openSource, eachChunk, entropyOf, measure, stringScanner, findStrings, parseHexPattern, textPattern, search, valuesAt, dosDate, isoDate, identify, IDENTIFY_BYTES, toHex });
}());
