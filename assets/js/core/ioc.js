/* Toolkit: assets/js/core/ioc.js
   window.ToolkitIoc: takes indicators of compromise out of a report, a mail or
   a log: addresses, domains, hashes, files, registry keys, CVE and ATT&CK
   numbers. Reports write addresses so that no one opens them by accident
   (hxxps://evil[.]example); they are read as what they mean and can be written
   either way. assets/js/core/patterns.js does the looking. Kinds and notes are
   codes; the page has the words. */
(function initIoc() {
  'use strict';

  const { free, COLON_START, openJson, MAX_FOUND, createBreather, scan, settle, createLines, parseIPv4, parseIPv6, formatIPv6, classOfIPv4, classOfIPv6, classOfDomain, isVersion } = window.ToolkitPatterns;

  const KINDS = ['url', 'domain', 'ipv4', 'ipv6', 'cidr', 'email', 'sha256', 'sha1', 'md5', 'sha512', 'ssdeep', 'file', 'path', 'registry', 'cve', 'attack', 'crypto', 'asn', 'mac'];

  /* ---------- Reading what was written safely ---------- */

  const DOTS = '\\[\\s?(?:\\.|,|dot|punkt|nokta)\\s?\\]|\\(\\s?(?:\\.|dot|nokta)\\s?\\)|\\{\\s?(?:\\.|dot|nokta)\\s?\\}|<\\s?(?:\\.|dot)\\s?>';
  const ATS = '\\[\\s?(?:@|at)\\s?\\]|\\(\\s?(?:@|at)\\s?\\)|\\{\\s?(?:@|at)\\s?\\}|<\\s?at\\s?>';
  const SAFE = new RegExp([
    '(?:(?<![a-z0-9])|(?<=%[0-9a-f]{2}))(?:h(?:xx|\\*\\*|__|--|xt|tx|\\.\\.)ps?|http\\[s\\]|(?:https?|ftps?)(?=\\[)|fxps?|meow)(?=\\s?(?:[[({]\\s?:|:))', // the scheme
    '(?<=(?<![a-z0-9])(?:h(?:xx|tt)ps?|fxps?|ftps?)):\\\\\\\\(?=[\\p{L}\\p{N}])', // hxxp:\\evil.example
    '(?:\\[:\\/\\/\\]|\\[:\\/\\/|\\(:\\/\\/\\)|:\\[\\/\\/\\]|\\[:\\]\\/\\/|\\(:\\)\\/\\/|\\{:\\}\\/\\/)', // ://
    '\\[:\\]', '\\[\\/\\]',
    `(?<=[\\p{L}\\p{N}\\]])[ \\t]?(?:${DOTS})[ \\t]?(?=[\\p{L}\\p{N}[])`,
    `(?<=[\\p{L}\\p{N}_])[ \\t]?(?:${ATS})[ \\t]?(?=[\\p{L}\\p{N}[])`,
    '(?<=[\\p{L}\\p{N}])(?:\\[\\.|\\.\\]|[。．｡])(?=[\\p{L}\\p{N}])',
    '(?<=[\\p{L}\\p{N}])(?<!\\\\[^.\\s\\\\][^\\s]{0,80})\\\\\\.(?=[\\p{L}\\p{N}])', // evil\.example, but not C:\Users\.ssh
    '(?<=[\\p{L}\\p{N}]\\.)\\[(?:[a-z]{2,12})\\]'
  ].join('|'), 'giu');
  const isColon = (text) => text === '[:]';
  function meaning(found) {
    const plain = found.trim().toLowerCase();
    if (/^(?:h|meow)/.test(plain)) return plain.endsWith('ps') || plain.endsWith('[s]') ? 'https' : 'http';
    if (/^f/.test(plain)) return /s$/.test(plain) ? 'ftps' : 'ftp';
    if (plain.includes('//') || plain === ':\\\\') return '://';
    if (isColon(plain)) return ':';
    if (plain === '[/]') return '/';
    if (/@|at/.test(plain) && !/^\[[a-z]{3,}\]$/.test(plain)) return '@';
    if (/^\[(?!dot|punkt|nokta)[a-z]+\]$/.test(plain)) return plain.slice(1, -1);
    return '.';
  }

  /* { text, places, back }: the text as it is meant; places are where something was written
     safely in it. Line breaks stay, so lines are the same; back(at) gives the place in the original. */
  async function refang(source, { keepGoing = () => true, step = 512 * 1024 } = {}) {
    const breathe = createBreather(keepGoing);
    const parts = [];
    const places = [];
    const shifts = []; // how much shorter the text is than the original after each place
    let length = 0;
    let shift = 0;
    for (let start = 0; start < source.length;) {
      let stop = Math.min(source.length, start + step);
      if (stop < source.length) { const line = source.lastIndexOf('\n', stop); if (line > start) stop = line + 1; }
      const piece = source.slice(start, stop);
      let done = 0;
      for (const match of piece.matchAll(SAFE)) {
        const put = meaning(match[0]);
        if (put === match[0]) continue;
        const before = piece.slice(done, match.index);
        parts.push(before, put);
        length += before.length;
        places.push(length);
        length += put.length;
        shift += match[0].length - put.length;
        shifts.push(shift);
        done = match.index + match[0].length;
      }
      parts.push(piece.slice(done));
      length += piece.length - done;
      start = stop;
      if (!(await breathe())) return null;
    }
    // The first place at or after "at".
    const seek = (at) => { let low = 0; let high = places.length; while (low < high) { const middle = (low + high) >> 1; if (places[middle] < at) low = middle + 1; else high = middle; } return low; };
    return { text: parts.join(''), touched: (from, to) => { const index = seek(from); return index < places.length && places[index] < to; }, back: (at) => { const index = seek(at); return at + (index ? shifts[index - 1] : 0); } };
  }

  // Written so that no program makes a link of it.
  function defang(kind, value) {
    if (kind === 'url') {
      const match = /^([a-z][a-z0-9+.-]*:\/\/)?([^/?#]*)([^]*)$/i.exec(value);
      const scheme = (text) => text.replace(/^http/i, 'hxxp').replace(/^ftp/i, 'fxp').replace('://', '[://]');
      const host = (text) => text.replace(/\./g, '[.]').replace(/@/g, '[@]');
      // Another address may stand in the path or behind a "=", and programs make links of that one too.
      const rest = match[3].replace(/((?:https?|ftps?|wss?):\/\/)([^/?#&\s]*)|(?<=[=@]|%40|\/\/|%2F%2F)[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/giu, (found, start, name) => (start ? scheme(start) + host(name) : host(found)));
      return `${scheme(match[1] || '')}${host(match[2])}${rest}`;
    }
    if (kind === 'domain' || kind === 'ipv4' || kind === 'cidr') return kind === 'cidr' && value.includes(':') ? value.replace(/:/g, '[:]') : value.replace(/\./g, '[.]');
    if (kind === 'ipv6') return value.replace(/:/g, '[:]');
    if (kind === 'email') return value.replace('@', '[@]').replace(/\./g, '[.]');
    return value;
  }

  /* ---------- SHA-256, for the check digits of coin addresses ---------- */

  const primes = [];
  for (let n = 2; primes.length < 64; n += 1) if (primes.every((prime) => n % prime)) primes.push(n);
  const fraction = (value) => ((value - Math.floor(value)) * 4294967296) | 0;
  const K = primes.map((prime) => fraction(Math.cbrt(prime)));
  const H = primes.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
  function sha256(bytes) {
    const size = (((bytes.length + 8) >> 6) + 1) * 64;
    const data = new DataView(new ArrayBuffer(size));
    bytes.forEach((value, at) => data.setUint8(at, value));
    data.setUint8(bytes.length, 0x80);
    data.setUint32(size - 4, bytes.length * 8);
    const state = Int32Array.from(H);
    const w = new Int32Array(64);
    const turn = (value, by) => (value >>> by) | (value << (32 - by));
    for (let at = 0; at < size; at += 64) {
      for (let n = 0; n < 64; n += 1) w[n] = n < 16 ? data.getInt32(at + n * 4) : (w[n - 16] + w[n - 7] + (turn(w[n - 15], 7) ^ turn(w[n - 15], 18) ^ (w[n - 15] >>> 3)) + (turn(w[n - 2], 17) ^ turn(w[n - 2], 19) ^ (w[n - 2] >>> 10))) | 0;
      let [a, b, c, d, e, f, g, h] = state;
      for (let n = 0; n < 64; n += 1) {
        const one = (h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[n] + w[n]) | 0;
        const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        [h, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0];
      }
      [a, b, c, d, e, f, g, h].forEach((value, index) => { state[index] += value; });
    }
    const result = new DataView(new ArrayBuffer(32));
    state.forEach((value, index) => result.setInt32(index * 4, value));
    return new Uint8Array(result.buffer);
  }

  const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const COINS = { 0: 'Bitcoin', 5: 'Bitcoin', 48: 'Litecoin', 50: 'Litecoin', 30: 'Dogecoin', 65: 'Tron' };
  function coinOfBase58(text) {
    const bytes = new Uint8Array(25);
    for (const character of text) {
      let carry = BASE58.indexOf(character);
      for (let at = 24; at >= 0; at -= 1) { carry += bytes[at] * 58; bytes[at] = carry & 255; carry >>= 8; }
      if (carry) return null;
    }
    // Each 1 at the start stands for a zero byte.
    if (/^1*/.exec(text)[0].length !== (bytes.findIndex(Boolean) + 26) % 26) return null;
    const sum = sha256(sha256(bytes.subarray(0, 21)));
    return bytes.subarray(21).every((value, at) => value === sum[at]) ? COINS[bytes[0]] || null : null;
  }

  // BIP 173 and 350.
  const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  function coinOfBech32(text) {
    if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
    const plain = text.toLowerCase();
    const cut = plain.lastIndexOf('1');
    const name = plain.slice(0, cut);
    const data = [...plain.slice(cut + 1)].map((character) => BECH32.indexOf(character));
    if (data.includes(-1) || data.length < 14) return null;
    let sum = 1;
    for (const value of [...[...name].map((character) => character.charCodeAt(0) >> 5), 0, ...[...name].map((character) => character.charCodeAt(0) & 31), ...data]) {
      const top = sum >>> 25;
      sum = ((sum & 0x1ffffff) << 5) ^ value;
      [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((part, bit) => { if ((top >> bit) & 1) sum ^= part; });
    }
    return (sum >>> 0) === (data[0] ? 0x2bc830a3 : 1) ? { bc: 'Bitcoin', ltc: 'Litecoin' }[name] : null;
  }

  /* Keccak, which SHA-3 is made of, for the check of Monero addresses: 32 bytes. "mark" is the first byte after the text. */
  const ROUNDS = [];
  for (let n = 0, register = 1; n < 24; n += 1) {
    let value = 0n;
    for (let bit = 0; bit < 7; bit += 1) { if (register & 1) value ^= 1n << BigInt(2 ** bit - 1); register = (register << 1) ^ (register & 128 ? 0x171 : 0); }
    ROUNDS.push(value);
  }
  const WIDE = (1n << 64n) - 1n;
  const roll = (value, by) => (by ? ((value << BigInt(by)) | (value >> BigInt(64 - by))) & WIDE : value);
  function keccak(bytes, mark = 1) {
    const rate = 136;
    const data = new Uint8Array((Math.floor(bytes.length / rate) + 1) * rate);
    data.set(bytes);
    data[bytes.length] ^= mark;
    data[data.length - 1] ^= 0x80;
    const view = new DataView(data.buffer);
    let state = new Array(25).fill(0n);
    for (let start = 0; start < data.length; start += rate) {
      for (let n = 0; n < rate / 8; n += 1) state[n] ^= view.getBigUint64(start + n * 8, true);
      for (const round of ROUNDS) {
        const sums = [0, 1, 2, 3, 4].map((x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20]);
        state = state.map((lane, n) => lane ^ sums[(n + 4) % 5] ^ roll(sums[(n + 1) % 5], 1));
        const moved = new Array(25);
        moved[0] = state[0];
        for (let step = 0, x = 1, y = 0; step < 24; step += 1) { const to = (2 * x + 3 * y) % 5; moved[y + 5 * to] = roll(state[x + 5 * y], (((step + 1) * (step + 2)) / 2) % 64); x = y; y = to; }
        state = moved.map((lane, n) => { const row = n - (n % 5); return lane ^ (~moved[row + ((n + 1) % 5)] & WIDE & moved[row + ((n + 2) % 5)]); });
        state[0] ^= round;
      }
    }
    const result = new DataView(new ArrayBuffer(32));
    for (let n = 0; n < 4; n += 1) result.setBigUint64(n * 8, state[n], true);
    return new Uint8Array(result.buffer);
  }

  // Monero writes every 8 bytes as 11 letters. An address is one byte that says its kind, 64 or 72 bytes and 4 of its Keccak.
  const PART_LETTERS = [0, 2, 3, 5, 6, 7, 9, 10, 11];
  function isMonero(text) {
    const bytes = [];
    for (let at = 0; at < text.length; at += 11) {
      const part = text.slice(at, at + 11);
      const size = PART_LETTERS.indexOf(part.length);
      let value = 0n;
      for (const character of part) value = value * 58n + BigInt(BASE58.indexOf(character));
      if (size < 1 || value >> BigInt(size * 8)) return false;
      for (let n = size - 1; n >= 0; n -= 1) bytes.push(Number((value >> BigInt(n * 8)) & 255n));
    }
    const body = Uint8Array.from(bytes.slice(0, -4));
    if (bytes[0] !== (text.length === 106 ? 19 : text[0] === '8' ? 42 : 18)) return false;
    const sum = keccak(body);
    return bytes.slice(-4).every((value, at) => value === sum[at]);
  }

  /* ---------- What the rules look for ---------- */

  const one = (kind, from, value, more = {}) => [{ kind, value, from, to: from + value.length, ...more }];
  // A finding shorter than its match: what comes after it is looked at again.
  const upTo = (to, hit) => Object.assign([{ ...hit, to }], { resume: to });
  const scopeNote = (scope) => (scope === 'public' ? undefined : scope === 'example' ? 'example' : scope === 'private' || scope === 'link-local' || scope === 'loopback' ? 'private' : 'reserved');

  // Signs of other scripts and pictures end an address: http://evil.example。
  const FOREIGN = /[\u3000-\u303f\uff00-\uff0f\uff1a-\uff20\p{Extended_Pictographic}]/u;
  // A closing bracket at the end belongs to the address only when it was opened there.
  function trimEnd(found) {
    const cut = found.search(FOREIGN);
    const text = (cut < 0 ? found : found.slice(0, cut)).replace(/(?:%0[ad]|%20){1,20}$/i, '');
    let end = text.length;
    const extra = {}; // how many more brackets of each kind are closed than opened
    while (end) {
      const last = text[end - 1];
      const at = ')]}'.indexOf(last);
      if (at >= 0) {
        extra[last] ??= text.slice(0, end).split(last).length - text.slice(0, end).split('([{'[at]).length;
        if (extra[last] <= 0) break;
        extra[last] -= 1;
      } else if (!/[.,;:!?'*_"’”»…]/.test(last)) break;
      end -= 1;
    }
    return text.slice(0, end);
  }

  // The name or address of a host: { kind, value, note } or null.
  function readHost(host) {
    const plain = host.replace(/^\[(.*)\]$/, '$1');
    const six = plain.includes(':') ? parseIPv6(plain) : null;
    if (six) return { kind: 'ipv6', value: formatIPv6(six), note: scopeNote(classOfIPv6(six)) };
    const four = parseIPv4(plain);
    if (four !== null) return { kind: 'ipv4', value: plain, note: scopeNote(classOfIPv4(four)) };
    const name = plain.toLowerCase().replace(/\.$/, '');
    if (!/^(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]{0,61}[\p{L}\p{N}_])?\.)+[\p{L}\p{N}-]{2,63}$/u.test(name) || name.length > 253) return null;
    const scope = classOfDomain(name);
    return scope ? { kind: 'domain', value: name, note: scopeNote(scope) } : null;
  }

  /* http://3627734734/ and http://0330.072.0326.0316/ open 216.58.214.206: browsers read an address of one to
     four numbers, each written as 10, 012 or 0xa, and the last one fills what is left. */
  function readNumbers(host) {
    const parts = host.replace(/\.$/, '').split('.');
    if (parts.length > 4 || !parts.every((part) => /^(?:0x[0-9a-f]*|0[0-7]*|[1-9]\d*)$/i.test(part) && part.length < 40)) return null;
    const numbers = parts.map((part) => (/^0x/i.test(part) ? parseInt(part.slice(2) || '0', 16) : part.length > 1 && part[0] === '0' ? parseInt(part, 8) : Number(part)));
    const last = numbers.pop();
    if (numbers.some((number) => number > 255) || last >= 256 ** (4 - numbers.length)) return null;
    const value = numbers.reduce((sum, number, at) => sum + number * 256 ** (3 - at), last);
    return { kind: 'ipv4', value: [24, 16, 8, 0].map((by) => (value / 2 ** by) & 255).join('.'), note: scopeNote(classOfIPv4(value)) };
  }

  const HOST = '(?:[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_-]{0,61}[\\p{L}\\p{N}_])?\\.){1,12}[\\p{L}\\p{N}-]{1,62}[\\p{L}\\p{N}]';
  const url = {
    pattern: free(/(?<![\p{Script=Latin}\p{N}+.-])(?:https?|ftps?|sftp|wss?|tcp|udp|ldaps?|smb|ssh|rdp|telnet|socks[45]?):\/\/[^\s"<>`{}|\\^\u0000-\u001f\u2028\u2029]{2}[^\s"<>`{}|\\^\u0000-\u001f\u2028\u2029]*/giu), hints: ['://'],
    find([found], text, at) {
      // In http://evil.example/a'dan the ending belongs to the sentence.
      const whole = trimEnd(trimEnd(found.replace(/&(?:lt|gt|quot|nbsp|#39|#34);[^]*$/i, '')).replace(/(?<=[\p{L}\p{N}/])['’]\p{L}{1,12}$/u, ''));
      const parts = /^([a-z0-9]+):\/\/((?:[^/?#]*@)?)(\[[^\]]*\]|[^/?#:]*)((?::\d{1,5})?)([^]*)$/i.exec(whole);
      if (!parts || !parts[3]) return null;
      const numbers = readNumbers(parts[3]);
      const host = readHost(parts[3]) || numbers;
      if (!host && !/^[\w-]+$/.test(parts[3])) return null;
      const name = host && host !== numbers ? (host.kind === 'ipv6' ? `[${host.value}]` : host.value) : parts[3].toLowerCase();
      return [{ kind: 'url', value: `${parts[1].toLowerCase()}://${parts[2]}${name}${parts[4]}${parts[5].replace(/&amp;/g, '&')}`, from: at, to: at + whole.length, note: host ? host.note : 'private', host, port: parts[4].slice(1) }];
    }
  };

  // ?url=https%3A%2F%2Fevil.example%2Fa in a link that leads on to another.
  const encodedUrl = {
    pattern: free(/(?<![\p{L}\p{N}+.-])(?:https?|ftp)%3A(?:%2F){2}(?:(?!%(?:20|0[ad]|22|3[ce]))[^\s"'<>`&;\\]){3,4000}/giu), hints: ['%3A', '%3a'],
    find([found], text, at) {
      let plain;
      try { plain = decodeURIComponent(found.replace(/%$|%.$/, '')); } catch { return null; }
      const hit = url.find([plain.split(/[\s"<>]/, 1)[0]], text, at)?.[0];
      return hit ? [{ ...hit, to: at + found.length }] : null;
    }
  };

  // Files whose ending is also a domain's: update.zip and run.sh, but not when written evil[.]zip.
  const BOTH = new Set(['sh', 'py', 'pl', 'ps', 'zip', 'mov', 'so', 'app', 'com', 'cab', 'bat', 'pub']);
  // Endings that names in programs seldom have, so that what stands around them says less.
  const SURE = /^(?:com|net|org|ru|cn|su|xyz|biz|onion|i2p)$/i;
  // Files of programmers whose endings are also those of Serbia and Moldova.
  const SOURCE = /^(?:main|lib|mod|build|tests?|utils?|error|errors|config|types|server|client|parser|handler|cli|app)\.rs$|^(?:readme|changelog|contributing|license|security|index|todo|notes|install|usage|faq|history|authors|code_of_conduct|support|roadmap|summary)\.md$/i;
  const domain = {
    // Also after *. and in the free form of a mail address with two @.
    pattern: free(new RegExp(`(?<![\\p{L}\\p{N}@.%+\\\\-])(?:\\*\\.)?${HOST}(?![\\p{L}\\p{N}]|-(?!>)|\\.[\\p{L}\\p{N}])`, 'gu')), hints: ['.'],
    find([written], text, start, { touched }) {
      // _evil.example_ is in italics, _dmarc.evil.example a name of its own.
      const found = written.replace(/^\*\./, '').replace(/^_+(?=[^_])/, (signs) => (/^_/.test(text.slice(start + written.length)) ? '' : signs));
      const at = start + written.length - found.length;
      const host = readHost(found);
      if (!host || host.kind !== 'domain') return null;
      const safe = touched(at, at + found.length);
      const ending = found.slice(found.lastIndexOf('.') + 1);
      if (!safe) {
        // System.Net, node.Name: code, not a name on the Internet.
        if (/[A-Z]/.test(ending) && found !== found.toUpperCase() && !/^com$/i.test(ending) && !(SURE.test(ending) && ending === ending.toUpperCase() && ending !== 'NET')) return null;
        if (SOURCE.test(found) || (/^(?:rs|md)$/.test(ending) && /[\w.]\/$/.test(text.slice(Math.max(0, at - 2), at)))) return null;
        const after = text.slice(at + found.length, at + found.length + 40);
        // evil.com[1] and evil.com(C2) in a report, but not list.top(1) or data.id[0].
        const remark = SURE.test(ending) && /^(?:\[\d{1,3}\](?!\.?[\w([]|=)|\([\p{L}\p{N}][\p{L}\p{N} _-]{0,30}\)(?!\.?[\w([]|;| ?\{))/u.test(after);
        if (!remark && /^(?:[([]| ?[=+-]?= )/.test(after)) return null;
        // evil.sh/gate.php is an address; Notes.app/Contents and a.zip/b.txt are places in a folder or an archive.
        const served = /^(?:sh|py|pl|ps|app)$/.test(ending) && /^(?::\d{1,5})?\/(?!Contents\b)[^\s"'<>)\]]/.test(after) && !/[\w.~]\/$/.test(text.slice(Math.max(0, at - 2), at));
        if (BOTH.has(ending) && ending !== 'com' && !served && found.split('.').length === 2) return null;
      }
      // evil.example/gate.php without its scheme.
      const rest = /^(?::(\d{1,5}))?(\/[^\s"<>`{}|\\^]{0,4000})?/.exec(text.slice(at + found.length, at + found.length + 4010));
      if (rest[2] && rest[2].length > 1) {
        const whole = trimEnd(found + rest[0]);
        if (whole.length > found.length + (rest[1] ? rest[1].length + 1 : 0) + 1) return [{ kind: 'url', value: host.value + whole.slice(found.length), from: at, to: at + whole.length, note: host.note, host, port: rest[1] || '' }];
      }
      return [{ kind: 'domain', value: host.value, from: at, to: at + found.length, note: host.note, port: rest[1] || '' }];
    }
  };
  const ipv4 = {
    // Also both ends of 1.2.3.4-1.2.3.9.
    pattern: free(/(?<![A-Za-z0-9.])(?:(?<=(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}-)|(?<!-))\d{1,3}(?:\.\d{1,3}){3}(?:\/(\d{1,2})(?![A-Za-z0-9/]|\.\w))?(?![A-Za-z0-9]|-(?!\d{1,3}(?:\.\d{1,3}){3}(?![\w.-]*\w))|\.\d)(?::(\d{1,5})(?![\d.:]))?/g, '\\d'), hints: ['.'],
    find(match, text, at, { touched }) {
      const value = /^[\d.]+/.exec(match[0])[0];
      const number = parseIPv4(value);
      if (number === null || (!touched(at, at + value.length) && isVersion(text, at))) return null;
      const note = scopeNote(classOfIPv4(number));
      if (match[1] && Number(match[1]) < 33) return [{ kind: 'cidr', value: `${value}/${Number(match[1])}`, from: at, to: at + value.length + 1 + match[1].length, note }];
      return one('ipv4', at, value, { note, port: match[2] && Number(match[2]) < 65536 ? match[2] : '' });
    }
  };
  const ipv6 = {
    pattern: new RegExp(`${COLON_START}(?=[0-9A-Fa-f]{0,4}:[0-9A-Fa-f]{0,4}:)[0-9A-Fa-f:]{2,39}(?:(?<=:)\\d{1,3}(?:\\.\\d{1,3}){3})?(?<!(?<!:):)(?:\\/(\\d{1,3})(?![A-Za-z0-9/]|\\.\\w))?(?![A-Za-z0-9]|:[\\w:]|\\.\\d)`, 'g'), hints: [':'],
    find(match, text, at) {
      const found = match[0].replace(/\/.*$/, '');
      const groups = /\d/.test(found) ? parseIPv6(found) : null;
      if (!groups) return null;
      const note = scopeNote(classOfIPv6(groups));
      // list[16::] is code.
      if (note === 'reserved' && !match[1]) return null;
      if (match[1] && Number(match[1]) < 129) return [{ kind: 'cidr', value: `${formatIPv6(groups)}/${Number(match[1])}`, from: at, to: at + match[0].length, note }];
      return [{ kind: 'ipv6', value: formatIPv6(groups), from: at, to: at + found.length, note }];
    }
  };
  const email = {
    pattern: free(new RegExp(`(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}_+-][\\p{L}\\p{N}._+'-]{0,80}(?:@|%40)(${HOST})(?![\\p{L}\\p{N}-])`, 'gu')), hints: ['@', '%40'],
    find(match, text, at) {
      const host = readHost(match[1]);
      if (!host || host.kind !== 'domain' || (/^git@/.test(match[0]) && text[at + match[0].length] === ':')) return null;
      return [{ kind: 'email', value: `${match[0].slice(0, -match[1].length).replace('%40', '@')}${host.value}`, from: at, to: at + match[0].length, note: host.note }];
    }
  };

  // Hashes of nothing at all, which stand in many reports by mistake.
  const EMPTY = new Set(['d41d8cd98f00b204e9800998ecf8427e', 'da39a3ee5e6b4b0d3255bfef95601890afd80709', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e']);
  const HASHES = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };
  const hash = {
    pattern: free(/(?<![A-Za-z0-9$])(?:[0-9a-fA-F]{128}|[0-9a-fA-F]{64}|[0-9a-fA-F]{40}|[0-9a-fA-F]{32})(?![A-Za-z0-9])/g, '[0-9a-fA-F]'),
    find([found], text, at) {
      const value = found.toLowerCase();
      if (!/[a-f]/.test(value) || !/\d/.test(value) || new Set(value).size < 5) return null;
      return one(HASHES[value.length], at, value, { note: EMPTY.has(value) ? 'empty' : undefined });
    }
  };
  const ssdeep = {
    pattern: /(?<![\w:+/])\d{1,12}:[A-Za-z0-9+/]{6,64}:[A-Za-z0-9+/]{3,64}(?![\w:+/])/g, hints: [':'],
    find: ([value], text, at) => (3 * 2 ** Math.round(Math.log2(Number(value.slice(0, value.indexOf(':'))) / 3)) === Number(value.slice(0, value.indexOf(':'))) && /[A-Za-z]/.test(value) ? one('ssdeep', at, value) : null)
  };
  const cve = { pattern: free(/(?<![A-Za-z0-9])CVE[-\u2010-\u2013_ ](\d{4})[-\u2010-\u2013_ ](\d{4,7})(?!\d)/gi, 'C'), find: (match, text, at) => (Number(match[1]) > 1998 ? [{ kind: 'cve', value: `CVE-${match[1]}-${match[2]}`, from: at, to: at + match[0].length }] : null) };
  const attack = { pattern: free(/(?<![A-Za-z0-9.-])(?:T1\d{3}(?:\.\d{3})?|TA00\d\d)(?![A-Za-z0-9-]|\.\d)/g, 'T'), find: ([value], text, at) => one('attack', at, value) };
  // AS400 is also a computer of IBM: only a word about networks makes it a number.
  const asn = { pattern: free(/(?<![\w.-])ASN? ?(\d{1,10})(?![\w-]|[.,]\d)/g), hints: ['AS'], find: (match, text, at) => ((match[0] !== 'AS400' || /\b(?:asn?|bgp|autonomous|peer|prefix|route|routing|origin|whois)\b/i.test(text.slice(Math.max(0, at - 60), at) + text.slice(at + 5, at + 65))) && Number(match[1]) > 0 && Number(match[1]) < 4294967295 ? [{ kind: 'asn', value: `AS${Number(match[1])}`, from: at, to: at + match[0].length }] : null) };
  const mac = {
    pattern: new RegExp(`${COLON_START}[0-9A-Fa-f]{2}(?:(?::[0-9A-Fa-f]{2}){5}|(?:-[0-9A-Fa-f]{2}){5})(?![A-Za-z0-9-]|:\\w)`, 'g'), hints: [':', '-'],
    find: ([value], text, at) => (/^(?:00.){5}00$|^(?:ff.){5}ff$/i.test(value) ? null : one('mac', at, value.toLowerCase().replace(/-/g, ':')))
  };
  const base58 = {
    pattern: free(/(?<![\w/+-])[13LMDAT9][1-9A-HJ-NP-Za-km-z]{25,34}(?![\w/+=-])/g),
    find([value], text, at) { const coin = /\d/.test(value) && coinOfBase58(value); return coin ? one('crypto', at, value, { coin }) : null; }
  };
  const bech32 = {
    pattern: free(/(?<![\w/+-])(?:bc|ltc)1[02-9ac-hj-np-z]{14,74}(?![\w/+=-])/gi),
    find([value], text, at) { const coin = coinOfBech32(value); return coin ? one('crypto', at, value.toLowerCase(), { coin }) : null; }
  };
  const monero = {
    pattern: free(/(?<![\w/+-])[48][1-9A-HJ-NP-Za-km-z]{94}(?:[1-9A-HJ-NP-Za-km-z]{11})?(?![\w/+=-])/g),
    find: ([value], text, at) => (isMonero(value) ? one('crypto', at, value, { coin: 'Monero' }) : null)
  };
  // Its check is in the capitals and needs another hash, so here the form decides.
  const ethereum = { pattern: free(/(?<![\w/+-])0x[0-9a-fA-F]{40}(?!\w)/g), hints: ['0x'], find: ([value], text, at) => (/^0x0*$/.test(value) ? null : one('crypto', at, value, { coin: 'Ethereum' })) };

  const HIVES = { HKEY_LOCAL_MACHINE: 'HKLM', HKEY_CURRENT_USER: 'HKCU', HKEY_CLASSES_ROOT: 'HKCR', HKEY_USERS: 'HKU', HKEY_CURRENT_CONFIG: 'HKCC' };
  const registry = {
    pattern: free(/(?<![\w\\])(HKEY_(?:LOCAL_MACHINE|CURRENT_USER|CLASSES_ROOT|USERS|CURRENT_CONFIG)|HK(?:LM|CU|CR|U|CC)):?(?:\\{1,2}[^\s\\"'`<>|,;][^\\"'`<>|,;\r\n\t]{0,254}(?=\\)){0,30}\\{1,2}[^\s\\"'`<>|,;]{1,255}/gi), hints: ['HK', 'hk'],
    find(match, text, at) {
      // Names of keys have spaces, but "HKLM\a and HKCU\b" are two keys.
      const cut = /\s+(?:\S{1,20}\s+)?HK(?:EY_|(?:LM|CU|CR|U|CC):?\\)/i.exec(match[0]);
      const whole = trimEnd(cut ? match[0].slice(0, cut.index) : match[0]);
      const hive = match[1].toUpperCase();
      return upTo(at + whole.length, { kind: 'registry', value: `${HIVES[hive] || hive}${whole.slice(match[1].length).replace(/^:/, '').replace(/\\\\/g, '\\')}`, from: at });
    }
  };
  const windowsPath = {
    pattern: free(/(?<![\p{L}\p{N}_\\])(?:[A-Za-z]:|%[A-Za-z_()0-9]{2,40}%|\\\\(?:\?\\|\.\\)?[\p{L}\p{N}_.$-]{1,100}(?=\\))(?:\\{1,2}[^\s\\/:*?"`<>|,;][^\\/:*?"`<>|\r\n\t]{0,254}(?=\\)){0,30}\\{1,2}[^\s\\/:*?"`<>|,;]{0,255}/gu), hints: ['\\'],
    find([found], text, at) {
      // A folder may have spaces in its name, but "C:\a.exe and \\host\b" are two paths.
      const cut = /\.[A-Za-z][A-Za-z0-9]{1,3}[,;.]?\s/.exec(found);
      const whole = trimEnd((cut ? found.slice(0, cut.index + cut[0].trimEnd().length) : found).replace(/(\.[A-Za-z0-9]{1,4})(?:['’]\p{L}{1,12}|&\S*)$/u, '$1'));
      return whole.length > 4 ? upTo(at + whole.length, { kind: 'path', value: whole.replace(/(?<=.)\\\\/g, '\\'), from: at }) : null;
    }
  };
  // In quotes a path reaches up to the other one, with spaces in every part: "C:\Evil Corp\a b.exe".
  const quotedPath = {
    pattern: /(?<=(["'`]))(?:(?:[A-Za-z]:|%[A-Za-z_()0-9]{2,40}%|\\\\[\p{L}\p{N}_.$-]{1,100})\\[^/:*?"'`<>|\r\n\t]{1,1000}|(?:~|\/(?:etc|tmp|var|usr|home|opt|bin|root|srv|mnt|private|Users|Library|Applications|System))\/[^\\:*?"'`<>|\r\n\t]{1,1000})(?=\1)/gu, hints: ['"', "'", '`'],
    // Its last part has an ending, or "/etc/passwd and more" would be one.
    find([found], text, at) { return / /.test(found) && !/ [^\\/.]*$|\s$|\.[A-Za-z][A-Za-z0-9]{1,3}[,;.]?\s|\s[-/]/.test(found) ? one('path', at, found.replace(/(?<=.)\\\\/g, '\\')) .map((hit) => ({ ...hit, to: at + found.length })) : null; }
  };
  // C:/Users/mira/a.exe, as many programs write it.
  const drivePath = {
    pattern: free(/(?<![\p{L}\p{N}_])[A-Zcd]:\/(?!\/)(?:(?:Program Files(?: \(x86\))?|Documents and Settings)\/)?[^\s"'<>|:;,*?`()]{1,1000}/gu), hints: [':/'],
    find([found], text, at) { const value = trimEnd(found); return value.length > 4 ? one('path', at, value) : null; }
  };
  const unixPath = {
    pattern: free(/(?<![\p{Script=Latin}\p{N}_./~)\]-])(?:~\/\.?|\/(?:etc|tmp|var|usr|home|opt|bin|sbin|dev|root|lib|boot|srv|mnt|run|proc|private|Users|Library|Applications|System|data|sdcard)\/)[\p{L}\p{N}_.@%+~-](?:[^\s"'<>|:;,*?`()&\\]|(?<=\/Application)\\? (?=Support\/)){0,1000}/gu, '[~/]'), hints: ['/'],
    find([found], text, at) { const value = trimEnd(found); return value.length > 4 ? one('path', at, value.replace('\\ ', ' ')).map((hit) => ({ ...hit, to: at + value.length })) : null; }
  };
  const ENDINGS = 'exe|dll|sys|scr|cpl|ocx|drv|com|pif|bat|cmd|ps1|psm1|psd1|vbs|vbe|vba|js|jse|wsf|wsh|sct|hta|lnk|url|msi|msix|msp|appx|jar|class|war|apk|aab|ipa|dex|dmg|pkg|deb|rpm|appimage|elf|so|dylib|ko|sh|bash|py|pyc|pyw|pl|rb|php|phtml|asp|aspx|ashx|jsp|jspx|cfm|doc|docx|docm|dot|dotm|xls|xlsx|xlsm|xlsb|xll|ppt|pptx|pptm|ppam|rtf|pdf|one|chm|iso|img|vhd|vhdx|zip|rar|7z|gz|tgz|tar|cab|ace|arj|bin|dat|tmp|dmp|log|txt|csv|xml|json|ini|inf|reg|cfg|conf|key|pem|sqlite|db|bak|htm|html|svg|png|jpg|gif|ico|swf|torrent';
  const fileName = {
    pattern: free(new RegExp(`(?<![\\p{L}\\p{N}_.\\\\/@%-])[\\p{L}\\p{N}_][\\p{L}\\p{N}_.()+~-]{0,120}\\.(?:${ENDINGS})(?![\\p{L}\\p{N}(-]|\\.[\\p{L}\\p{N}])`, 'giu')), hints: ['.'],
    find([found], text, start, { touched }) {
      // In run(evil.exe the name begins after the bracket, in evil(1).exe it does not.
      const at = start + (/\([^()]*$/.exec(found)?.index ?? -1) + 1;
      const value = found.slice(at - start);
      const ending = value.slice(value.lastIndexOf('.') + 1).toLowerCase();
      if (touched(at, at + value.length) || (ending === 'com' && !/^(?:command|format|more|mode|tree|chcp|edit|win|loadfix|graftabl)\.com$/i.test(value))) return null;
      // Node.js and the like are names of programs.
      if (/^(?:node|vue|react|next|nuxt|express|three|d3|backbone|ember|angular|require|discord|asp)\.js$/i.test(value)) return null;
      return one('file', at, value, { note: BOTH.has(ending) && ending !== 'com' && window.ToolkitTlds.has(ending) && value.split('.').length === 2 ? 'ending' : undefined });
    }
  };

  const RULES = [url, encodedUrl, registry, quotedPath, windowsPath, drivePath, email, unixPath, hash, ssdeep, cve, ethereum, base58, bech32, monero, mac, ipv6, ipv4, fileName, domain, attack, asn];

  /* ---------- Putting them together ---------- */

  // Lines such as example.org, 10.0.0.0/8 or *.corp.example that are to be left out.
  function readIgnored(source) {
    const names = new Set();
    const networks = [];
    const values = new Set();
    const wrong = [];
    for (const line of source.split(/\r?\n/)) {
      const text = line.replace(/#.*$/, '').trim().toLowerCase().replace(/\[\.\]/g, '.');
      if (!text) continue;
      const [address, bits] = text.split('/');
      const four = parseIPv4(address);
      const six = four === null ? parseIPv6(address) : null;
      const width = four !== null ? 32 : 128;
      const name = text.replace(/^\*?\./, '');
      if (four !== null || six) {
        const length = bits === undefined ? width : /^\d{1,3}$/.test(bits) ? Number(bits) : NaN;
        if (length >= 0 && length <= width) networks.push({ width, length, value: big(four ?? six) >> BigInt(width - length) }); else wrong.push(line.trim());
      } else if (/^[^\s/@:\\]+\.[^\s/@:\\.]+$/.test(name) || INSIDE_NAME.test(name)) names.add(name);
      else values.add(text);
    }
    return { names, networks, values, wrong };
  }
  const INSIDE_NAME = /^[\p{L}\p{N}-]{2,63}$/u;
  const big = (address) => (typeof address === 'number' ? BigInt(address) : address.reduce((sum, group) => (sum << 16n) + BigInt(group), 0n));
  function isIgnored(item, { names, networks, values }) {
    if (values.has(item.value.toLowerCase())) return true;
    const host = item.kind === 'url' ? item.host : item.kind === 'email' ? { kind: 'domain', value: item.value.slice(item.value.lastIndexOf('@') + 1) } : item;
    if (!host) return false;
    if (host.kind === 'domain') {
      for (let name = host.value; name; name = name.includes('.') ? name.slice(name.indexOf('.') + 1) : '') if (names.has(name)) return true;
      return false;
    }
    const four = parseIPv4(host.value.split('/')[0]);
    const address = four ?? (host.kind === 'ipv6' || host.kind === 'cidr' ? parseIPv6(host.value.split('/')[0]) : null);
    if (address === null) return names.has(item.value.toLowerCase());
    const width = four !== null ? 32 : 128;
    return networks.some((network) => network.width === width && (host.kind !== 'cidr' || Number(host.value.split('/')[1]) >= network.length) && big(address) >> BigInt(width - network.length) === network.value);
  }

  /* { items, total, lines, complete }: every indicator once, in the order of KINDS and then of the
     text, with how often it stands there, its first line, its ports and what is to be known of it. */
  async function extract(source, { keepGoing = () => true, onProgress = () => {}, limit = MAX_FOUND, step, ahead } = {}) {
    const inner = await openJson(source, { keepGoing });
    if (inner === undefined) return null;
    const safe = await refang(inner ? inner.text : source, { keepGoing });
    if (!safe) return null;
    const { text } = safe;
    const rules = RULES.map((rule) => ({ ...rule, find: (match, whole, at) => rule.find(match, whole, at, safe) }));
    const result = await scan(text, rules, { keepGoing, onProgress, limit, step, ahead });
    if (!result) return null;
    const lines = createLines(source);
    const back = (at) => (inner ? inner.back(safe.back(at)) : safe.back(at));
    const known = new Map();
    const breathe = createBreather(keepGoing);
    let total = 0;
    const add = (hit, value, from, derived) => {
      const key = `${hit.kind} ${value}`;
      let item = known.get(key);
      if (!item) known.set(key, item = { kind: hit.kind, value, count: 0, line: lines.place(back(from)).line, from: back(from), note: hit.note, coin: hit.coin, host: hit.host || undefined, ports: [], safe: 0, derived });
      item.count += 1;
      if (!derived) { item.derived = false; if (safe.touched(hit.from, hit.to)) item.safe += 1; }
      if (hit.port && !item.ports.includes(hit.port) && item.ports.length < 20) item.ports.push(hit.port);
    };
    for (const hit of settle(result.found)) {
      // What is left of a finding that another one covers in part is no indicator.
      if (hit.part) continue;
      total += 1;
      add(hit, hit.value, hit.from, false);
      if (hit.kind === 'url' && hit.host) add({ ...hit.host, port: hit.port, from: hit.from, to: hit.to }, hit.host.value, hit.from, true);
      if (total % 512 === 0 && !(await breathe())) return null;
    }
    const items = [...known.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.from - b.from);
    return { items, total, lines: lines.count, complete: result.complete };
  }

  /* ---------- Handing them on ---------- */

  // A name with letters of other scripts as the network writes it, xn--….
  const ascii = (name) => { try { return new URL(`http://${name}`).hostname; } catch { return name; } };

  // A cell that a spreadsheet would take for a formula starts with a quote.
  const cell = (value) => { const text = /^[=+\-@\t\r]/.test(String(value)) ? `'${value}` : String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
  const toCsv = (items, write) => `${[['type', 'indicator', 'count', 'first_line', 'ports', 'note'], ...items.map((item) => [item.kind, write(item), item.count, item.line, item.ports.join(' '), item.coin || item.note || ''])].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

  const quote = (value) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const PATTERNS = {
    url: (value) => `url:value = ${quote(value)}`, domain: (value) => `domain-name:value = ${quote(ascii(value))}`, ipv4: (value) => `ipv4-addr:value = ${quote(value)}`, ipv6: (value) => `ipv6-addr:value = ${quote(value)}`,
    cidr: (value) => `ipv${value.includes(':') ? 6 : 4}-addr:value = ${quote(value)}`, email: (value) => `email-addr:value = ${quote(value)}`, md5: (value) => `file:hashes.MD5 = ${quote(value)}`, sha1: (value) => `file:hashes.'SHA-1' = ${quote(value)}`,
    sha256: (value) => `file:hashes.'SHA-256' = ${quote(value)}`, sha512: (value) => `file:hashes.'SHA-512' = ${quote(value)}`, ssdeep: (value) => `file:hashes.SSDEEP = ${quote(value)}`, file: (value) => `file:name = ${quote(value)}`,
    registry: (value) => `windows-registry-key:key = ${quote(value.replace(/^HK(?:LM|CU|CR|U|CC)(?=\\)/, (short) => Object.keys(HIVES).find((name) => HIVES[name] === short)))}`, mac: (value) => `mac-addr:value = ${quote(value)}`, asn: (value) => `autonomous-system:number = ${value.slice(2)}`
  };
  PATTERNS.path = (value) => {
    const at = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
    const folder = value.slice(0, at) || value.slice(0, 1);
    return at === value.length - 1 ? `directory:path = ${quote(folder)}` : `file:name = ${quote(value.slice(at + 1))} AND file:parent_directory_ref.path = ${quote(folder)}`;
  };

  // A STIX 2.1 bundle. Addresses of coins have no place in STIX and are counted in "left".
  function toStix(items, { now = new Date(), uuid = () => crypto.randomUUID() } = {}) {
    const time = now.toISOString();
    const base = (type) => ({ type, spec_version: '2.1', id: `${type}--${uuid()}`, created: time, modified: time });
    let left = 0;
    const objects = [];
    for (const { kind, value, count, line } of items) {
      if (kind === 'cve') objects.push({ ...base('vulnerability'), name: value, external_references: [{ source_name: 'cve', external_id: value }] });
      else if (kind === 'attack' && !value.startsWith('TA')) objects.push({ ...base('attack-pattern'), name: value, external_references: [{ source_name: 'mitre-attack', external_id: value }] });
      else if (PATTERNS[kind]) objects.push({ ...base('indicator'), name: value, description: `Found in the text ${count === 1 ? 'once' : `${count} times`}, first on line ${line}.`, pattern: `[${PATTERNS[kind](value)}]`, pattern_type: 'stix', pattern_version: '2.1', valid_from: time });
      else left += 1;
    }
    return { bundle: { type: 'bundle', id: `bundle--${uuid()}`, objects }, left };
  }

  window.ToolkitIoc = Object.freeze({ KINDS: Object.freeze(KINDS), extract, refang, defang, readIgnored, isIgnored, toCsv, toStix, sha256, keccak });
}());
