#!/usr/bin/env node
/* The engines behind the Analysis tools, run in Node against independent
   programs: archives made and read by other software (tests/fixtures/analysis),
   GNU strings and cmp, and zlib. Then the same engines on thousands of cut and
   damaged files, where they may refuse but never hang, crash or invent data.
   Needs strings (binutils) and cmp (diffutils). ANALYSIS_ONLY=archive,inflate
   runs just those groups; ANALYSIS_SEED repeats a run. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

// The groups are independent: a full run gives each its own process, two at a time.
if (!process.env.ANALYSIS_ONLY) {
  const waiting = ['damage', 'inflate', 'compare', 'binary', 'archive,types'];
  let failed = false;
  await Promise.all([0, 1].map(async () => {
    while (waiting.length) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ANALYSIS_ONLY: waiting.shift() }, stdio: 'inherit' });
      if (await new Promise((resolve) => { child.on('close', resolve); })) failed = true;
    }
  }));
  if (failed) { console.error('Analysis vectors failed.'); process.exit(1); }
  console.log('Analysis vectors passed: DEFLATE, archives, damaged files, bytes, file types and comparisons match zlib, zipfile, tarfile, strings and cmp.');
  process.exit(0);
}

const root = new URL('../', import.meta.url);
const fixtures = new URL('./fixtures/analysis/', import.meta.url);

// The scripts attach to window; run here in Node's own realm, which keeps typed arrays fast.
const window = {};
for (const name of ['zip', 'binary', 'inflate', 'archive', 'file-compare']) {
  new Function('window', readFileSync(new URL(`assets/js/core/${name}.js`, root), 'utf8'))(window);
}
const { ToolkitBinary: binary, ToolkitInflate: inflater, ToolkitArchive: archives, ToolkitFileCompare: compare, ToolkitZip: zipper } = window;

const only = new Set(process.env.ANALYSIS_ONLY.split(','));
const seed = Number(process.env.ANALYSIS_SEED) || 20261228;
let checked = 0;
const failures = [];
let group = '';
function equal(what, actual, expected) {
  checked += 1;
  try { assert.deepStrictEqual(actual, expected); } catch {
    const show = (value) => String(JSON.stringify(value, (key, item) => (typeof item === 'bigint' ? `${item}n` : item))).slice(0, 700);
    failures.push(`${group}: ${what}\n      expected ${show(expected)}\n      actual   ${show(actual)}`);
  }
}
const run = async (name, body) => { if (!only.has(name)) return; group = name; await body(); };

// A small repeatable generator (mulberry32).
let state = seed;
function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const below = (limit) => Math.floor(random() * limit);
const randomBytes = (length, values = 256) => Uint8Array.from({ length }, () => below(values));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const join = (parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const file = (bytes, name = 'file') => new File([bytes], name);
const fixture = (name) => readFileSync(new URL(name, fixtures));
const openBytes = (bytes, name) => archives.open(file(bytes, name));
const codes = (archive) => archive.issues.map((issue) => issue.code).sort();
const expected = JSON.parse(fixture('expected.json'));
const DAY = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

const work = mkdtempSync(path.join(tmpdir(), 'toolkit-analysis-'));
function program(command, args, options = {}) {
  const result = spawnSync(command, args, { maxBuffer: 1 << 28, env: { ...process.env, LC_ALL: 'C' }, ...options });
  if (result.error) throw new Error(`${command} is needed for this suite: ${result.error.message}`);
  return result;
}

/* ---------- DEFLATE ---------- */

async function unpackDeflate(bytes, start = 0, { window: step } = {}) {
  const parts = [];
  const result = {};
  // Reads of odd sizes put every kind of field across a boundary.
  const read = async (offset, length) => bytes.subarray(offset, Math.min(bytes.length, offset + (step ? Math.min(step, length) : length)));
  for await (const part of inflater.inflate(read, start, bytes.length, result)) parts.push(part);
  return { data: join(parts), end: result.end };
}

await run('inflate', async () => {
  const samples = [
    ['nothing', Buffer.alloc(0)], ['one byte', Buffer.from('a')], ['zeros', Buffer.alloc(700000)], ['noise', Buffer.from(randomBytes(300000))],
    ['few values', Buffer.from(randomBytes(400000, 3))], ['source code', readFileSync(new URL('build.py', root))], ['a picture', readFileSync(new URL('assets/images/logo.png', root))],
    ['far matches', Buffer.concat([Buffer.from(randomBytes(32768)), Buffer.alloc(0)].flatMap((part) => [part, part, part]))]
  ];
  for (const [name, data] of samples) {
    for (const options of [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: zlib.constants.Z_FIXED }, { strategy: zlib.constants.Z_HUFFMAN_ONLY }, { strategy: zlib.constants.Z_RLE }, { memLevel: 1 }]) {
      const packed = zlib.deflateRawSync(data, options);
      const { data: unpacked, end } = await unpackDeflate(packed);
      equal(`${name} ${JSON.stringify(options)}`, [sha256(unpacked), unpacked.length, end], [sha256(data), data.length, packed.length]);
    }
  }
  // Something after the stream: it must stop exactly where the stream does.
  for (let round = 0; round < 60; round += 1) {
    const data = Buffer.from(randomBytes(below(3000), 1 + below(255)));
    const before = below(40);
    const packed = zlib.deflateRawSync(data, { level: below(10) });
    const { data: unpacked, end } = await unpackDeflate(Buffer.concat([Buffer.from(randomBytes(before)), packed, Buffer.from(randomBytes(20))]), before);
    equal(`stops at the end, round ${round}`, [unpacked.equals(data), end], [true, before + packed.length]);
  }
  // Damaged streams: the same verdict and the same bytes as zlib.
  let accepted = 0;
  for (let round = 0; round < 6000; round += 1) {
    const data = Buffer.from(randomBytes(1 + below(400), 1 + below(60)));
    const packed = Buffer.from(zlib.deflateRawSync(data, { level: below(10), strategy: below(5) }));
    if (round % 3 === 0) for (let at = 0; at < packed.length; at += 1) { if (random() < 0.3) packed[at] = below(256); } else packed[below(packed.length)] ^= 1 << below(8);
    const input = round % 5 === 0 ? packed.subarray(0, below(packed.length)) : packed;
    let theirs = null;
    try { theirs = zlib.inflateRawSync(input); } catch { /* refused */ }
    let ours = null;
    try { ours = (await unpackDeflate(input)).data; } catch (error) { if (!(error instanceof inflater.InflateError)) throw error; }
    if (theirs) accepted += 1;
    equal(`damaged stream ${round}`, ours && ours.toString('base64'), theirs && theirs.toString('base64'));
  }
  equal('some damaged streams are still readable', accepted > 100, true);
});

/* ---------- Archives other programs made ---------- */

async function content(archive, entry) {
  const result = await archives.unpack(archive, entry);
  return { status: result.status, sha256: result.parts && sha256(join(result.parts)) };
}

await run('archive', async () => {
  for (const [name, wanted] of Object.entries(expected.zip)) {
    const archive = await openBytes(fixture(name), name);
    equal(`${name} is a ZIP`, archive.format, 'zip');
    equal(`${name} paths`, archive.entries.map((entry) => entry.path), wanted.entries.map((entry) => entry.path));
    for (const [index, entry] of archive.entries.entries()) {
      const other = wanted.entries[index] || {};
      equal(`${name} ${entry.path} numbers`, [entry.size, entry.packed, entry.crc, entry.storedMethod, entry.encrypted, entry.comment || ''], [other.size, other.packed, other.crc, other.method, other.encrypted, other.comment]);
      equal(`${name} ${entry.path} folder`, entry.type === 'directory', other.directory);
      equal(`${name} ${entry.path} date`, DAY.test(entry.modified) && Math.abs(Date.parse(`${entry.modified}Z`) - Date.parse(`${other.dos}Z`)) <= 2000, true);
      const { status, sha256: hash } = await content(archive, entry);
      if (other.encrypted) equal(`${name} ${entry.path} is locked`, status, 'encrypted');
      // zipfile also refuses an entry whose two names differ; here that is a finding.
      else if (other.error) equal(`${name} ${entry.path} is refused`, ['checksum', 'size', 'corrupt'].includes(status) || entry.issues.includes('header-mismatch'), true);
      else if (![0, 8].includes(other.method)) equal(`${name} ${entry.path} method`, status, 'unsupported');
      else if (other.sha256) equal(`${name} ${entry.path} content`, [status, hash], ['ok', other.sha256]);
    }
  }
  for (const [name, wanted] of Object.entries(expected.tar)) {
    const archive = await openBytes(fixture(name), name);
    equal(`${name} format`, archive.format, name.endsWith('.gz') ? 'tar.gz' : 'tar');
    const plain = (value) => value.replace(/^\.(?:\/|$)/, '').replace(/\/$/, '');
    equal(`${name} entries`, archive.entries.map((entry) => [plain(entry.path), entry.size, entry.mode, entry.modified, entry.type, entry.link || '', entry.owner]),
      wanted.entries.map((entry) => [plain(entry.path), entry.size, entry.mode, new Date(entry.mtime * 1000).toISOString().slice(0, 19).replace('T', ' '), entry.type, entry.link, entry.owner]));
    for (const [index, entry] of archive.entries.entries()) {
      const other = wanted.entries[index] || {};
      if (other.sha256) equal(`${name} ${entry.path} content`, await content(archive, entry), { status: 'no-checksum', sha256: other.sha256 });
      if (other.sparse) equal(`${name} ${entry.path} is sparse`, [entry.sparse, (await content(archive, entry)).status], [true, 'unsupported']);
    }
  }
  for (const [name, wanted] of Object.entries(expected.gzip)) {
    const archive = await openBytes(fixture(name), name);
    equal(`${name} one entry`, [archive.format, archive.entries.length, archive.entries[0].size, archive.verified], ['gzip', 1, wanted.size, true]);
    equal(`${name} content`, await content(archive, archive.entries[0]), { status: 'ok', sha256: wanted.sha256 });
  }
  const named = await openBytes(fixture('named.gz'), 'other.gz');
  equal('gzip keeps the name and date in its header', [named.entries[0].path, named.entries[0].modified], ['notes.txt', '2026-01-01 01:02:03']);
  equal('gzip without a name uses the file\'s', (await openBytes(fixture('members.gz'), 'log.txt.gz')).entries[0].path, 'log.txt');

  // Sound archives: no alarm where there is nothing to report.
  const QUIET = { 'infozip.zip': [], 'infozip-stored.zip': [], 'streamed.zip': [], 'streamed64.zip': [], 'zip64.zip': [], 'comment.zip': [], 'encrypted.zip': ['encrypted'], 'methods.zip': ['unsupported-method'],
    'v7.tar': [], 'ustar.tar': [], 'gnu.tar': [], 'pax.tar': [], 'libarchive.tar': [], 'sparse-gnu.tar': [], 'sparse-pax.tar': [], 'hardlink.tar': [], 'base256.tar': [], 'plain.tar.gz': [], 'named.gz': [], 'padded.gz': [], 'members.gz': ['members'],
    'zero-gap.zip': [], 'letters.zip': [], 'zip64-end.zip': [], 'zip64-end-moved.zip': [], 'dates.zip': [], 'hosts.zip': [], 'backwards.zip': [], 'long-link-gnu.tar': [], 'long-link-pax.tar': [], 'descriptors.zip': [], 'extras.zip': [], 'aes128.zip': ['encrypted'], 'aes256.zip': ['encrypted'], 'signed.apk.zip': ['signing-block'], 'mixed.tar': [], 'large.tar.gz': [] };
  for (const [name, wanted] of Object.entries(QUIET)) equal(`${name} findings`, codes(await openBytes(fixture(name), name)), wanted);

  // Hostile ones: exactly the findings each was built for, on the right entries.
  const HOSTILE = { 'duplicate.zip': ['duplicate'], 'prefix.zip': ['prefix-data'], 'trailing.zip': ['trailing-data'], 'bomb.zip': ['high-ratio'], 'two-ends.zip': ['ambiguous-end', 'prefix-data'], 'mismatch.zip': ['header-mismatch'],
    'hidden.zip': ['hidden-entry'], 'overlap.zip': ['header-mismatch', 'overlap'], 'directory-size.zip': ['directory-size'], 'bad-crc.zip': [], 'bad-size.zip': [], 'no-end.tar': ['no-end'], 'cut.tar': ['truncated'], 'damaged.tar': ['header-damaged'], 'trailing.tar': ['trailing-data'],
    'bad-crc.gz': ['gzip-checksum'], 'bad-size.gz': ['gzip-size'], 'cut.gz': ['truncated'], 'trailing.gz': ['trailing-data'],
    'gap.zip': ['gap-data'], 'gap-end.zip': ['gap-data'], 'late-gap.zip': ['gap-data'], 'wrong-descriptor.zip': ['gap-data'], 'lost.zip': ['header-damaged', 'hidden-entry'], 'huge.tar': ['truncated'], 'bad-pax.tar': ['header-damaged'], 'bad-pax-length.tar': ['header-damaged'] };
  for (const [name, wanted] of Object.entries(HOSTILE)) equal(`${name} findings`, codes(await openBytes(fixture(name), name)), wanted);
  // Where the foreign data is, and how much: each file was built with it at a known place.
  const where = async (name, code) => { const { values } = (await openBytes(fixture(name), name)).issues.find((issue) => issue.code === code); return [values.offset, values.bytes]; };
  equal('places of foreign data', [await where('gap.zip', 'gap-data'), await where('gap-end.zip', 'gap-data'), await where('late-gap.zip', 'gap-data'), await where('prefix.zip', 'prefix-data'), await where('trailing.zip', 'trailing-data'),
    await where('trailing.tar', 'trailing-data'), await where('trailing.gz', 'trailing-data'), await where('signed.apk.zip', 'signing-block')],
  [[37, 11], [37, 12], [37, 70001], [0, 17], [fixture('comment.zip').length, 23], [2048, 5], [fixture('named.gz').length, 8], [43, 56]]);
  // Every optional field of a gzip header at once, with the header's own checksum. gzip itself is asked too.
  const gzipHeader = (wrong) => {
    const head = Buffer.concat([Buffer.from([31, 139, 8, 2 | 4 | 8 | 16, 0, 0, 0, 0, 0, 3]), Buffer.from([5, 0]), Buffer.from('extra'), Buffer.from('name.txt\0a comment\0')]);
    const check = Buffer.alloc(2);
    check.writeUInt16LE((zlib.crc32(head) & 0xffff) ^ wrong);
    const tail = Buffer.alloc(8);
    tail.writeUInt32LE(zlib.crc32(Buffer.from('hello')));
    tail.writeUInt32LE(5, 4);
    return Buffer.concat([head, check, zlib.deflateRawSync('hello'), tail]);
  };
  const checkedHeader = await openBytes(gzipHeader(0), 'x.gz');
  equal('gzip header with a checksum', [zlib.gunzipSync(gzipHeader(0)).toString(), checkedHeader.entries.map((entry) => [entry.path, entry.size]), checkedHeader.issues], ['hello', [['name.txt', 5]], []]);
  // Every letter of the old DOS character set, against Python's table (kept in expected.json).
  const everyLetter = Buffer.from(fixture('letters.zip'));
  equal('names in code page 437', (await openBytes(everyLetter)).entries.map((entry) => entry.path).join(''), expected.cp437);
  const dates = await openBytes(fixture('dates.zip'));
  equal('which date counts', dates.entries.map((entry) => [entry.path, entry.modified, entry.utc]), [['ntfs-then-unix', '2026-01-02 01:02:03', true], ['unix-then-ntfs', '2026-01-02 01:02:03', true], ['access-only', '2026-01-01 01:02:02', false], ['other-ntfs-tag', '2026-01-01 01:02:02', false], ['short-ntfs', '2026-01-01 01:02:02', false], ['before-1970', '1969-12-31 00:00:00', true]]);
  equal('permissions only from systems that have them', (await openBytes(fixture('hosts.zip'))).entries.map((entry) => [entry.path, entry.type, entry.mode ?? null]), [['unix', 'file', 0o640], ['mac', 'file', 0o600], ['unix-none', 'file', null], ['dos', 'file', null], ['dos-folder', 'directory', null], ['unix-16', 'file', null]]);
  equal('a gzip comment', checkedHeader.comment, 'a comment');

  // Each number of an entry's own header, changed alone, is a mismatch with the directory.
  const findingsOf = async (bytes) => (await openBytes(bytes)).entries[0].issues;
  const patched = (name, change) => { const copy = Buffer.from(fixture(name)); change(copy); return copy; };
  equal('unchanged headers', [await findingsOf(fixture('gap-end.zip')), await findingsOf(fixture('descriptors.zip'))], [[], []]);
  for (const [field, at] of [['flags', 6], ['method', 8], ['CRC', 14], ['packed size', 18], ['size', 22], ['name', 30]]) equal(`own header: ${field}`, await findingsOf(patched('gap-end.zip', (copy) => { copy[at] ^= 1; })), ['header-mismatch']);
  const first = (await openBytes(fixture('descriptors.zip'))).entries[0];
  const numbers = [[14, first.crc], [18, first.packed], [22, first.size]];
  for (const [at, right] of numbers) {
    equal(`written ahead, right number at ${at}`, await findingsOf(patched('descriptors.zip', (copy) => { copy.writeUInt32LE(right, at); })), []);
    equal(`written ahead, wrong number at ${at}`, await findingsOf(patched('descriptors.zip', (copy) => { copy.writeUInt32LE(right + 1, at); })), ['header-mismatch']);
    equal(`written ahead, ZIP64 mark at ${at}`, await findingsOf(patched('descriptors.zip', (copy) => { copy.writeUInt32LE(0xffffffff, at); })), at === 14 ? ['header-mismatch'] : []);
  }
  // A header by hand, for the two ways of adding up its bytes and a pax value that is not UTF-8.
  const tarBlock = (nameBytes, size, kind, signed = false) => {
    const block = Buffer.alloc(512);
    Buffer.from(nameBytes).copy(block);
    block.write('0000644\x000000000\x000000000\0', 100, 'latin1');
    block.write(`${size.toString(8).padStart(11, '0')}\x0000000000000\0        ${kind}`, 124, 'latin1');
    block.write('ustar\x0000', 257, 'latin1');
    const sum = block.reduce((total, byte) => total + (signed && byte > 127 ? byte - 256 : byte), 0);
    block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    return block;
  };
  const ending = Buffer.alloc(1024);
  const oldName = [0xe7, 0x61, 0xfe]; // Latin letters above 127 in one byte each
  for (const signed of [false, true]) {
    const tape = Buffer.concat([tarBlock(oldName, 0, '0', signed), ending]);
    writeFileSync(path.join(work, 'sum.tar'), tape);
    equal(`tar accepts the ${signed ? 'signed' : 'unsigned'} sum`, program('tar', ['-tf', path.join(work, 'sum.tar')]).status, 0);
    equal(`${signed ? 'signed' : 'unsigned'} header sum`, (await openBytes(tape)).entries.length, 1);
  }
  const record = Buffer.concat([Buffer.from('12 path=a'), Buffer.from([0xe7]), Buffer.from('b\n')]);
  equal('a pax name that is not UTF-8', [record.length, (await openBytes(Buffer.concat([tarBlock([0x78], 12, 'x'), record, Buffer.alloc(500), tarBlock([0x79], 0, '0'), ending]))).entries.map((entry) => [entry.path.length, entry.path[0], entry.path[2]])], [12, [[3, 'a', 'b']]]);
  for (const name of ['infozip.zip', 'large.tar.gz']) equal(`${name}, stopped`, await archives.open(Object.assign(new Blob([fixture(name)]), { name }), { keepGoing: () => false }), null);
  equal('a ZIP comment is read whole', (await openBytes(fixture('comment.zip'))).comment, expected.zip['comment.zip'].comment);
  const lost = await openBytes(fixture('lost.zip'));
  equal('entries whose header is not there', lost.entries.map((entry) => entry.issues), [[], ['header-damaged'], ['header-damaged']]);
  equal('counts of findings', (await openBytes(fixture('lost.zip'))).issues.find((issue) => issue.code === 'header-damaged').count, 2);
  const extras = await openBytes(fixture('extras.zip'));
  equal('extra fields', extras.entries.map((entry) => [entry.path, entry.modified, entry.utc]), [['ntfs.txt', '2026-01-01 01:02:03', true], ['\u015feker.txt', '2026-01-01 01:02:02', false], ['stale.txt', '2026-01-01 01:02:02', false], ['\u00e7a\u00ef\u00df.txt', '2026-01-01 01:02:02', false], ['cut.txt', '2026-01-01 01:02:02', false]]);
  equal('AES entries', await Promise.all([128, 256].map(async (bits) => { const [entry] = (await openBytes(fixture(`aes${bits}.zip`))).entries; return [entry.aes, entry.encrypted, ['Stored', 'Deflate'].includes(entry.method)]; })), [[128, true, true], [256, true, true]]);
  equal('method names', (await openBytes(fixture('methods.zip'))).entries.map((entry) => entry.method), ['Stored', 'Deflate', 'BZIP2', 'LZMA']);
  equal('a size beyond octal', (await openBytes(fixture('huge.tar'))).entries.map((entry) => [entry.path, entry.size, entry.issues]), [['huge.bin', 9 * 2 ** 33, ['truncated']]]);
  equal('names and owners from every kind of header', (await openBytes(fixture('mixed.tar'))).entries.map((entry) => [entry.path, entry.type, entry.owner]), [['old/', 'directory', '1000/1000'], ['under/a/prefix/file', 'file', '1000/1000'], ['from pax/a', 'file', 'me/1000'], ['next', 'file', 'me/1000']]);
  equal('nothing after a damaged pax header', (await openBytes(fixture('bad-pax.tar'))).entries.length, 0);
  for (const name of ['infozip.zip', 'plain.tar.gz', 'streamed.zip', 'large.tar.gz']) {
    const wanted = (expected.zip[name] || expected.tar[name]).entries;
    const archive = await openBytes(fixture(name), name);
    equal(`${name} totals`, [archive.unpacked, archive.size], [wanted.reduce((sum, entry) => sum + entry.size, 0), fixture(name).length]);
  }
  // Paths, in archives made here so that every spelling can be tried.
  const withPaths = async (...paths) => (await archives.open(zipper.zip(paths.map((name) => ({ name, data: Buffer.from('x') }))))).entries.map((entry) => entry.issues.join());
  equal('one path in several spellings', await withPaths('a/b.txt', './a/b.txt', 'a//b.txt', 'a/c/../b.txt', 'a/B.txt'), ['', 'duplicate', 'duplicate', 'duplicate', 'case-collision']);
  equal('a folder listed twice, and a file in its place', await withPaths('d/', 'd/', 'd', 'e', 'e/'), ['', '', 'duplicate', '', 'duplicate']);
  equal('paths that climb', await withPaths('..', 'a/..', 'a/../..', '..a/b', 'a..', '...', 'x/..\\..\\y'), ['path-traversal', '', 'path-traversal', '', 'windows-name', 'windows-name', 'path-traversal,backslash']);
  equal('absolute paths', await withPaths('\\\\server\\x', 'c:x', '/', 'cc:x'), ['absolute-path,backslash', 'absolute-path', 'absolute-path', 'windows-name']);
  equal('programs in disguise', await withPaths('a.docx.js', 'a.txt.gz', 'setup.exe', 'a.pdf .exe', 'a.pdf_.scr', 'my.report.v2.pdf', 'a.tar.gz', 'list.txt.lnk'), ['disguised-program', 'nested-archive', '', 'disguised-program', 'disguised-program', '', 'nested-archive', 'disguised-program']);
  equal('more programs in disguise', await withPaths('a.pdf.sh', 'bill.pdf.desktop', 'report.docx.docm', 'x.pdf.AppImage', 'a.png.command', 'r.xls.xlsm', 's.ppt.pptm', 'install.sh', 'report.docm', 'a.tar.sh', 'App.app'),
    [...Array(7).fill('disguised-program'), '', '', '', '']);
  equal('a macOS program is a folder, named once', await withPaths('r\u00e9sum\u00e9.pdf.app/Contents/Info.plist', 'r\u00e9sum\u00e9.pdf.app/Contents/MacOS/run', 'r\u00e9sum\u00e9.pdf.app/Icon', 'b.pdf.app/', 'b.pdf.app/x', 'Real.app/Contents/x', 'notes.pdf/x.app'), ['disguised-program', '', '', 'disguised-program', '', '', '']);
  equal('scripts of web projects', await withPaths('index.html.js', 'data.csv.js', 'a.htm.JS', 'a.html.jse', 'a.html.exe', 'a.pdf.js', 'index.html        .js', 'app.js'), ['script-suffix', 'script-suffix', 'script-suffix', 'disguised-program', 'disguised-program', 'disguised-program', 'disguised-program', '']);
  equal('joining characters', await withPaths('\u{1F468}\u200d\u{1F469}\u200d\u{1F467}.png', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645.txt', 'inv\u200doice.txt', 'inv\u200c\u200doice.txt', '\u{1F468}\u200d\u{1F469}\u202ex', 'a\u200e', 'a\u200f'),
    ['joiner', 'joiner', 'hidden-character', 'hidden-character', 'hidden-character', 'hidden-character', 'hidden-character']);
  equal('how serious each is', (await archives.open(zipper.zip(['a\u{1F468}\u200d', 'i.html.js', 'a/'.repeat(101), 'a.pdf.sh'].map((name) => ({ name, data: Buffer.from('x') }))))).issues.map((issue) => [issue.code, issue.level, issue.count]),
    [['disguised-program', 'danger', 1], ['deep-path', 'warning', 1], ['joiner', 'info', 1], ['script-suffix', 'info', 1]]);
  equal('where deep begins', await withPaths(`${'a/'.repeat(99)}x`, `${'a/'.repeat(100)}x`), ['', 'deep-path']);
  // Names as long as a header allows must cost no more than reading them.
  const long = (text) => text.repeat(Math.floor(60000 / text.length));
  for (const [what, name] of Object.entries({ slashes: `${long('/')}x`, backslashes: `${long('\\')}x`, spaces: `${long(' ')}x`, folders: `${long('a/')}x`, 'steps up': `${long('../')}x`, dots: `a.pdf${long('.')}x`, joiners: `a${'\u200d'.repeat(20000)}b` })) {
    const started = Date.now();
    await withPaths(name);
    equal(`a name of 60,000 ${what} is quick`, Date.now() - started < 1000 || Date.now() - started, true);
  }
  // A few hundred bytes that once held the page for 28 seconds.
  const deepStart = Date.now();
  const deep = await openBytes(fixture('deep.tar.gz'), 'deep.tar.gz');
  equal('a path 64,000 folders deep', [deep.entries.map((entry) => [entry.path.length, entry.issues]), deep.issues, Date.now() - deepStart < 4000 || Date.now() - deepStart], [[[128001, ['deep-path']]], [{ code: 'deep-path', count: 1, level: 'warning' }], true]);
  equal('names Windows refuses', await withPaths('aux', 'nul.txt', 'com1/x', 'console', 'a<b', 'end.', 'end /x', 'com10', 'COM9', 'lpt9.txt'), ['windows-name', 'windows-name', 'windows-name', '', 'windows-name', 'windows-name', 'windows-name', '', 'windows-name', 'windows-name']);
  equal('invisible characters', await withPaths('a\u200bb', 'a\ufeffb', 'a\u2066b', 'a\u0085b', 'caf\u00e9'), ['hidden-character', 'hidden-character', 'hidden-character', 'control-character', '']);
  const byEntry = async (name) => Object.fromEntries((await openBytes(fixture(name), name)).entries.map((entry) => [entry.path, [...entry.issues].sort()]));
  equal('hostile names', await byEntry('hostile-names.zip'), {
    '../../etc/cron.d/job': ['path-traversal'], '/etc/passwd': ['absolute-path'], 'C:/Windows/evil.dll': ['absolute-path'], 'a/../../b.txt': ['path-traversal'], 'safe/../fine.txt': [],
    'invoice.pdf.exe': ['disguised-program'], 'photo.jpg            .scr': ['disguised-program'], 'cod\u202egpj.exe': ['hidden-character'], 'line\nbreak.txt': ['control-character'],
    'CON.txt': ['windows-name'], README: [], readme: ['case-collision'], 'inner.zip': ['nested-archive'], 'ordinary.txt': []
  });
  equal('hostile links', await byEntry('hostile-links.zip'), { link: ['link-outside'], 'link/planted.txt': ['through-link'], near: [], 'ordinary.txt': [] });
  // A link whose target cannot be read is still a link to whatever comes after it.
  const unread = await openBytes(patched('hostile-links.zip', (copy) => { copy.write('0', copy.indexOf('../../outside') + 6); }));
  equal('a link with a damaged target', unread.entries.slice(0, 2).map((entry) => [entry.path, entry.link ?? null, entry.issues]), [['link', null, []], ['link/planted.txt', null, ['through-link']]]);
  equal('hostile tar', await byEntry('hostile.tar'), { '../up.txt': ['path-traversal'], out: ['link-outside'], 'out/passwd': ['through-link'], root: ['special-mode'], null: ['device'], hard: ['link-outside'] });
  // Links and what lies behind them, against the plain way of asking: was any folder on the way an earlier link?
  const paxPath = (name) => { const text = `path=${name}\n`; let size = Buffer.byteLength(text) + 3; while (`${size} `.length + Buffer.byteLength(text) !== size) size += 1; const data = Buffer.from(`${size} ${text}`); return [tarBlock([0x78], data.length, 'x'), data, Buffer.alloc((512 - (data.length % 512)) % 512)]; };
  const planted = async (list) => (await openBytes(Buffer.concat([...list.flatMap(([name, link]) => [...paxPath(name), tarBlock([0x79], 0, link ? '2' : '0')]), ending]))).entries;
  let behind = 0;
  for (let round = 0; round < 1500; round += 1) {
    const names = ['a', 'b', 'a!', 'a\x01', 'a-b'];
    const list = Array.from({ length: 1 + below(12) }, () => [Array.from({ length: 1 + below(4) }, () => names[below(names.length)]).join('/'), random() < 0.4]);
    const wanted = list.map(([name, link], index) => list.slice(0, index).some(([other, isLink]) => isLink && (name.startsWith(`${other}/`) || (name === other && !link))));
    behind += wanted.filter(Boolean).length;
    equal(`links, round ${round}: ${JSON.stringify(list)}`, (await planted(list)).map((entry) => entry.issues.includes('through-link')), wanted);
  }
  equal('many entries were behind links', behind > 500 || behind, true);
  // Deep links beside deep paths, and links inside links.
  const deepLinks = Array.from({ length: 60 }, (_, index) => [`${'a/'.repeat(20000)}${index}${index % 2 ? '/x' : ''}`, index % 2 === 0]);
  const linkStart = Date.now();
  equal('deep links', (await planted([...deepLinks, [`${'a/'.repeat(20000)}0/y`, false]])).filter((entry) => entry.issues.includes('through-link')).length, 1);
  equal('deep links are quick', Date.now() - linkStart < 4000 || Date.now() - linkStart, true);
  // Names alone can fill gigabytes: the list stops in time, says so, and lets go of the page while it is checked.
  const crowdOfNames = zlib.gzipSync(Buffer.concat([...Array.from({ length: 400 }, (_, index) => [...paxPath(`${'a/'.repeat(64000)}${index}`), tarBlock([0x79], 0, '0')]).flat(), ending]));
  const crowd = await openBytes(crowdOfNames, 'names.tar.gz');
  equal('a list of very long names', [crowd.entries.length, crowd.issues.map((issue) => [issue.code, issue.count ?? issue.values.count]), crowd.verified], [262, [['limit', 262], ['deep-path', 262]], true]);
  // Under 256 headers the reader never asks whether to go on, so this can only be the check of the names.
  const fewNames = Buffer.concat([...Array.from({ length: 100 }, (_, index) => [...paxPath(`${'a/'.repeat(64000)}${index}`), tarBlock([0x79], 0, '0')]).flat(), ending]);
  equal('stopped while the names are checked', await archives.open(new Blob([fewNames]), { keepGoing: () => false }), null);
  equal('levels put danger first', (await openBytes(fixture('hostile-names.zip'))).issues.map((issue) => issue.level).join(' ').replace(/(\w+)( \1)+/g, '$1'), 'danger warning info');
  const hidden = (await openBytes(fixture('hidden.zip'))).issues[0];
  equal('the hidden entry is named', hidden.values.name, 'hidden.txt');
  const mismatch = await openBytes(fixture('mismatch.zip'));
  equal('both names of a mismatch', [mismatch.entries[0].path, mismatch.entries[0].localPath], ['a.txt', 'b.txt']);
  equal('a wrong directory size hides nothing', (await openBytes(fixture('directory-size.zip'))).entries.map((entry) => entry.path), ['one.txt', 'two.txt']);
  equal('sizes without data', (await openBytes(fixture('sizes-without-data.tar'))).entries.map((entry) => [entry.path, entry.type, entry.size]), [['link', 'symlink', 0], ['hard', 'hardlink', 0], ['pipe', 'other', 0], ['folder/', 'directory', 0], ['disk', 'device', 0], ['after.txt', 'file', 2]]);
  const statuses = async (name) => { const archive = await openBytes(fixture(name)); return Promise.all(archive.entries.map(async (entry) => (await archives.unpack(archive, entry)).status)); };
  equal('a changed byte fails the checksum', await statuses('bad-crc.zip'), ['ok', 'checksum']);
  equal('more data than promised stops', await statuses('bad-size.zip'), ['size']);
  equal('gzip checksum', await statuses('bad-crc.gz'), ['checksum']);
  equal('gzip size', await statuses('bad-size.gz'), ['size']);
  equal('cut tar entry', await statuses('cut.tar'), ['truncated']);
  equal('mode text', [0o755, 0o4755, 0o2640, 0o1777, 0o4644].map(archives.modeText), ['rwxr-xr-x', 'rwsr-xr-x', 'rw-r-S---', 'rwxrwxrwt', 'rwSr--r--']);

  // Files that are not archives, or that this tool does not open.
  const refusal = async (bytes, name) => { try { await openBytes(bytes, name); return 'opened'; } catch (error) { if (!(error instanceof archives.ArchiveError)) throw error; return [error.code, error.values.name].filter(Boolean).join(' '); } };
  equal('empty file', await refusal(Buffer.alloc(0)), 'empty');
  equal('text', await refusal(Buffer.from('just text\n')), 'not-archive ASCII');
  equal('picture', await refusal(readFileSync(new URL('assets/images/logo.png', root))), 'not-archive PNG');
  equal('7z', await refusal(Buffer.from('377abcaf271c0004000000000000', 'hex')), 'unsupported 7-Zip');
  equal('RAR', await refusal(Buffer.from('526172211a0701000000', 'hex')), 'unsupported RAR 5');
  equal('ZIP without its end', await refusal(fixture('infozip.zip').subarray(0, 2000)), 'zip-incomplete');
  let zlibRefuses = false;
  try { zlib.gunzipSync(gzipHeader(1)); } catch { zlibRefuses = true; }
  equal('gzip header with a wrong checksum', [zlibRefuses, await refusal(gzipHeader(1)), await refusal(gzipHeader(256))], [true, 'gzip-damaged', 'gzip-damaged']);
  // The end record says on which disk it and the directory are; ZIP64 has the same two fields, wider.
  for (const [name, mark, places] of [['gap-end.zip', 'PK\x05\x06', [4, 6]], ['zip64-end.zip', 'PK\x06\x06', [16, 20]]]) for (const place of places) {
    equal(`${name}, one part of several, field ${place}`, (await refusal(patched(name, (copy) => { copy[copy.lastIndexOf(mark, undefined, 'latin1') + place] = 1; }))).split(' ')[0], 'zip-split');
  }
  equal('gzip whose name never ends', await refusal(Buffer.from([31, 139, 8, 8, 0, 0, 0, 0, 0, 3, 97, 98, 99])), 'gzip-damaged');
  equal('gzip of nothing but a header', await refusal(fixture('named.gz').subarray(0, 10)), 'gzip-damaged');

  // The archives this site writes itself, read back.
  const files = [{ name: 'bir.txt', data: Buffer.from('1') }, { name: 'klas\u00f6r/iki \u{1f600}.bin', data: Buffer.from(randomBytes(5000)) }];
  const own = await archives.open(zipper.zip(files));
  equal('own archives', [codes(own), own.entries.map((entry) => entry.path), await Promise.all(own.entries.map((entry) => content(own, entry)))],
    [[], files.map((item) => item.name), files.map((item) => ({ status: 'ok', sha256: sha256(item.data) }))]);

  // Stopping: another file was chosen.
  equal('stopped gzip', await archives.open(file(fixture('plain.tar.gz')), { keepGoing: () => false }), null);
  equal('stopped zip', await archives.open(file(fixture('infozip.zip')), { keepGoing: () => false }), null);
});

/* Cut at every length and damaged at random places: the reader may refuse with
   its own error or report, but never fail in another way, take long, or call
   changed content sound. */
await run('damage', async () => {
  const names = readdirSync(fixtures).filter((name) => /\.(?:zip|tar|gz)$/.test(name));
  let opened = 0;
  let refused = 0;
  const attempt = async (bytes, name, what) => {
    const started = Date.now();
    let archive = null;
    try { archive = await openBytes(bytes, name); opened += 1; } catch (error) {
      if (!(error instanceof archives.ArchiveError)) { equal(`${name} ${what}`, `${error.name}: ${error.message}\n${error.stack}`, 'its own error'); return null; }
      refused += 1;
    }
    if (archive) {
      for (const entry of archive.entries.slice(0, 20)) {
        const result = await archives.unpack(archive, entry).catch((error) => ({ status: `threw ${error.stack}` }));
        if (!['ok', 'no-checksum', 'checksum', 'size', 'corrupt', 'truncated', 'encrypted', 'unsupported'].includes(result.status)) equal(`${name} ${what} ${entry.path}`, result.status, 'a known status');
        // "ok" means the bytes have the size and checksum the archive states.
        if (result.status === 'ok' && archive.format === 'zip') {
          const data = join(result.parts);
          if (data.length !== entry.size || zlib.crc32(data) !== entry.crc) equal(`${name} ${what} ${entry.path}`, 'called sound', 'not sound');
        }
      }
    }
    if (Date.now() - started > 4000) equal(`${name} ${what} took`, Date.now() - started, 'under 4 seconds');
    checked += 1;
    return archive;
  };
  for (const name of names) {
    const bytes = fixture(name);
    const heavy = name === 'bomb.zip';
    const step = heavy ? 600 : Math.max(1, Math.floor(bytes.length / 150));
    for (let length = 0; length < bytes.length; length += step) await attempt(bytes.subarray(0, length), name, `cut to ${length}`);
    for (let round = 0; round < (heavy ? 6 : 120); round += 1) {
      const copy = Buffer.from(bytes);
      const changes = 1 + below(4);
      // Headers are where damage misleads most: most changes go to the ends.
      for (let change = 0; change < changes; change += 1) {
        const at = random() < 0.6 ? (random() < 0.5 ? below(Math.min(600, copy.length)) : copy.length - 1 - below(Math.min(400, copy.length))) : below(copy.length);
        copy[at] = random() < 0.3 ? 255 : below(256);
      }
      await attempt(copy, name, `damaged, round ${round}, seed ${seed}`);
    }
  }
  equal('both outcomes happen', opened > 500 && refused > 500, true);
  // A single changed bit anywhere in a ZIP entry's data or a gzip file's body is always noticed.
  const zip = fixture('infozip.zip');
  const sound = await openBytes(zip);
  for (const entry of sound.entries.filter((item) => item.packed && item.type === 'file')) {
    for (let round = 0; round < 40; round += 1) {
      const copy = Buffer.from(zip);
      copy[entry.dataOffset + below(entry.packed)] ^= 1 << below(8);
      const archive = await openBytes(copy);
      const { status } = await archives.unpack(archive, archive.entries.find((item) => item.offset === entry.offset));
      if (status === 'ok') {
        // Only possible when the damaged stream still unpacks to the same bytes.
        const original = await content(sound, entry);
        equal(`${entry.path} changed bit, round ${round}`, (await content(archive, archive.entries.find((item) => item.offset === entry.offset))).sha256, original.sha256);
      } else checked += 1;
    }
  }
});

/* ---------- Bytes ---------- */

await run('binary', async () => {
  const mixed = Buffer.concat(Array.from({ length: 400 }, (_, index) => (index % 3 === 0 ? Buffer.from(randomBytes(below(60)))
    : index % 3 === 1 ? Buffer.from(Array.from({ length: below(24) }, () => String.fromCharCode(32 + below(95))).join(''), 'latin1')
      : Buffer.from(`${Array.from({ length: below(16) }, () => String.fromCharCode(32 + below(95))).join('')}`, 'utf16le'))));
  const samples = [['mixed', mixed], ['node program', readFileSync(process.execPath).subarray(0, 3 << 20)], ['logo', readFileSync(new URL('assets/images/logo.png', root))], ['tabs', Buffer.from('\tab\tc\n\x00a\x00b\x00c\x00d\x00e\x00')]];
  for (const [name, data] of samples) {
    const place = path.join(work, 'sample.bin');
    writeFileSync(place, data);
    for (const minLength of [4, 7]) {
      for (const [encoding, flag, options] of [['ASCII', 's', { utf16: false }], ['UTF-16LE', 'l', { ascii: false }]]) {
        // strings -t d prints "offset text"; -a reads the whole file.
        const lines = program('strings', ['-a', '-t', 'd', '-n', String(minLength), '-e', flag, place]).stdout.toString('latin1').split('\n').slice(0, -1);
        const theirs = lines.map((line) => /^ *(\d+) ([^]*)$/.exec(line)).map((match) => [Number(match[1]), match[2]]);
        const result = await binary.findStrings(binary.openSource(new Blob([data]), 4096), { minLength, limit: 1e6, maxText: 1e6, chunk: 1000, ...options });
        equal(`strings, ${name}, ${encoding}, ${minLength}`, result.strings.map((item) => [item.offset, item.text]), theirs);
        equal(`strings, ${name}, ${encoding}, count`, [result.total, result.complete], [theirs.length, true]);
      }
    }
  }
  equal('strings by default: 4 characters, both encodings', (await binary.findStrings(binary.openSource(new Blob(['abc\0abcd\0\0w\0i\0d\0e\0'])))).strings.map((item) => [item.offset, item.encoding, item.text]), [[4, 'ASCII', 'abcd'], [10, 'UTF-16LE', 'wide']]);
  // A part of the source, in chunks that do not divide it: nothing outside it is visited.
  const parts = [];
  const progress = [];
  await binary.eachChunk(binary.openSource(new Blob([Uint8Array.from({ length: 100 }, (_, index) => index)]), 16), (bytes, offset) => { parts.push([offset, ...bytes]); }, { from: 10, to: 35, chunk: 10, onProgress: (done) => progress.push(done) });
  equal('a range in chunks', [parts.map((part) => [part[0], part[1], part.at(-1), part.length - 1]), progress.at(-1)], [[[10, 10, 19, 10], [20, 20, 29, 10], [30, 30, 34, 5]], 1]);
  const everyByte = Uint8Array.from({ length: 257 }, (_, index) => index & 255);
  const bytesOnce = await binary.measure(binary.openSource(new Blob([everyByte])));
  equal('zeros, distinct and text bytes', [bytesOnce.zeros, bytesOnce.distinct, bytesOnce.printable], [2, 256, 98]);
  const wide = await binary.search(binary.openSource(new Blob([Buffer.from('a \u015feker \u015eEKER _eker', 'utf16le')])), binary.textPattern('\u015feker', { encoding: 'utf-16le', ignoreCase: true }));
  equal('UTF-16 beyond Latin, whose own case is kept', wide.offsets, [4]);
  equal('every letter ignores case', (await binary.search(binary.openSource(new Blob(['Az aZ @{ `['])), binary.textPattern('az', { ignoreCase: true }))).offsets, [0, 3]);
  equal('no letter next to the alphabet does', [(await binary.search(binary.openSource(new Blob(['@`[{'])), binary.textPattern('@', { ignoreCase: true }))).offsets, (await binary.search(binary.openSource(new Blob(['@`[{'])), binary.textPattern('{', { ignoreCase: true }))).offsets], [[0], [3]]);
  equal('the first and last dates', [-62135596800001, -62135596800000, 253402300799999, 253402300800000, NaN].map(binary.isoDate), [null, '0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z', null, null]);
  const capped = await binary.findStrings(binary.openSource(new Blob(['abcde\0'.repeat(50)])), { limit: 10, maxText: 3 });
  equal('strings beyond the limit are counted', [capped.total, capped.strings.length, capped.complete, capped.strings[9].offset, capped.strings[0].text, capped.strings[0].length], [50, 10, false, 54, 'abc', 5]);

  // Entropy: known values, then blocks that add up to the file.
  const measured = (data, options) => binary.measure(binary.openSource(new Blob([data])), options);
  equal('entropy of one value', (await measured(Buffer.alloc(5000))).entropy, 0);
  equal('entropy of all values equally', (await measured(Buffer.from(Array.from({ length: 25600 }, (_, index) => index % 256)))).entropy, 8);
  equal('entropy of a coin', (await measured(Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 2)))).entropy, 1);
  equal('nothing to measure', [(await measured(Buffer.alloc(0))).entropy, (await measured(Buffer.alloc(0))).blocks], [0, []]);
  const noise = randomBytes(300001, 200);
  const result = await measured(noise, { chunk: 7777, maxBlocks: 100 });
  const counts = new Array(256).fill(0);
  for (const byte of noise) counts[byte] += 1;
  equal('byte counts', [...result.counts], counts);
  const direct = -counts.filter(Boolean).reduce((sum, count) => sum + (count / noise.length) * Math.log2(count / noise.length), 0);
  equal('entropy of the file', Math.abs(result.entropy - direct) < 1e-9, true);
  equal('blocks cover the file', [result.blocks.length <= 100, result.blocks.reduce((sum, block) => sum + block.length, 0), result.blocks.every((block, index) => block.offset === index * result.blockSize)], [true, noise.length, true]);

  // Search, against a plain scan of every position, with chunks that split matches.
  for (let round = 0; round < 300; round += 1) {
    const data = randomBytes(200 + below(800), 4);
    const length = 1 + below(5);
    const values = randomBytes(length, 4);
    const mask = Uint8Array.from({ length }, () => (random() < 0.25 ? 0 : 255));
    if (!mask.some(Boolean)) mask[0] = 255;
    values.forEach((value, index) => { values[index] = value & mask[index]; });
    const wanted = [];
    for (let at = 0; at + length <= data.length; at += 1) if (values.every((value, index) => (data[at + index] & mask[index]) === value)) wanted.push(at);
    const found = await binary.search(binary.openSource(new Blob([data])), { values, mask }, { chunk: 1 + below(90) });
    equal(`search round ${round}`, [found.offsets, found.total], [wanted, wanted.length]);
  }
  const pattern = (text) => { const parsed = binary.parseHexPattern(text); return parsed && [binary.toHex(parsed.values), binary.toHex(parsed.mask)]; };
  equal('hex patterns', ['DE AD ?? ef', '0xDE, 0xAD', '\\xde\\xad', 'dead', 'D? ?e', 'de:ad:be'].map(pattern), [['dead00ef', 'ffff00ff'], ['dead', 'ffff'], ['dead', 'ffff'], ['dead', 'ffff'], ['d00e', 'f00f'], ['deadbe', 'ffffff']]);
  equal('not hex patterns', ['', 'xyz', 'D E', 'abc', '??', '12 3'].map(pattern), [null, null, null, null, null, null]);
  const textAt = async (text, options, data) => (await binary.search(binary.openSource(new Blob([data])), binary.textPattern(text, options))).offsets;
  equal('text, any case', await textAt('Key@[', { ignoreCase: true }, 'kEY@[ KEY`{ key@['), [0, 12]);
  equal('text, exact', await textAt('\u015feker', {}, 'x\u015feker \u015eeker'), [1]);
  equal('text, UTF-16', await textAt('Ab', { encoding: 'utf-16le', ignoreCase: true }, Buffer.from('xaBAb', 'utf16le')), [2, 6]);

  // Values at an offset, against Node's own readers.
  for (let round = 0; round < 500; round += 1) {
    const data = Buffer.from(randomBytes(16));
    const little = binary.valuesAt(new Uint8Array(data), true);
    const big = binary.valuesAt(new Uint8Array(data), false);
    const read = (order) => ({ uint8: data.readUInt8(), int8: data.readInt8(), uint16: data[`readUInt16${order}`](), int16: data[`readInt16${order}`](), uint32: data[`readUInt32${order}`](), int32: data[`readInt32${order}`](), uint64: data[`readBigUInt64${order}`](), int64: data[`readBigInt64${order}`](), float32: data[`readFloat${order}`](), float64: data[`readDouble${order}`]() });
    for (const [order, values] of [['LE', little], ['BE', big]]) { const wanted = read(order); equal(`values ${order} ${round}`, Object.fromEntries(Object.keys(wanted).map((key) => [key, values[key]])), wanted); }
  }
  const at = (hex, little = true) => binary.valuesAt(new Uint8Array(Buffer.from(hex, 'hex')), little);
  equal('half floats', ['003c', '00c0', 'ff7b', '0100', '007c', '00fc', '0080'].map((hex) => at(hex).float16), [1, -2, 65504, 2 ** -24, Infinity, -Infinity, -0]);
  equal('LEB128', [at('e58e26').uleb128, at('c0bb78').sleb128, at('7f').sleb128, at('80').uleb128, at('ffffffffffffffffff01').uleb128.value], [{ value: 624485n, length: 3 }, { value: -123456n, length: 3 }, { value: -1n, length: 1 }, null, 2n ** 64n - 1n]);
  equal('dates', [at('00000000').unixTime, at('ffffffff').unixTime, at('0080c1d38ddb9d01'.padEnd(16, '0')).fileTime !== null, at('004000219c5b'.slice(0, 8)).dosTime], ['1970-01-01T00:00:00.000Z', '2106-02-07T06:28:15.000Z', true, null]);
  equal('FILETIME of 1970', at('00803ed5deb19d01').fileTime, '1970-01-01T00:00:00.000Z');
  equal('DOS date', [binary.dosDate((46 << 9) | (12 << 5) | 28, (14 << 11) | (5 << 5) | 15), binary.dosDate((46 << 9) | (2 << 5) | 30, 0), binary.dosDate(0, 0)], ['2026-12-28 14:05:30', null, null]);
  const day = (46 << 9) | (1 << 5) | 1;
  equal('DOS dates that do not exist', [[(46 << 9) | (13 << 5) | 1, 0], [(46 << 9) | 1, 0], [(46 << 9) | (1 << 5), 0], [day, 24 << 11], [day, 60 << 5], [day, 30], [day, (23 << 11) | (59 << 5) | 29], [(47 << 9) | (2 << 5) | 29, 0], [(48 << 9) | (2 << 5) | 29, 0]].map(([date, time]) => binary.dosDate(date, time)), [null, null, null, null, null, null, '2026-01-01 23:59:58', null, '2028-02-29 00:00:00']);
  equal('bits', [at('00').binary, at('05').binary, at('ff').binary], ['00000000', '00000101', '11111111']);
  equal('GUID', [at('00112233445566778899aabbccddeeff').guid, at('00112233445566778899aabbccddeeff', false).guid], ['33221100-5544-7766-8899-aabbccddeeff', '00112233-4455-6677-8899-aabbccddeeff']);
  // Each value needs exactly its own length: one byte less gives nothing, and what follows changes nothing.
  const LENGTHS = { uint8: 1, int8: 1, uint16: 2, int16: 2, float16: 2, uint32: 4, int32: 4, float32: 4, uint64: 8, int64: 8, float64: 8 };
  for (const [name, length] of Object.entries(LENGTHS)) {
    equal(`${name} at the end of a file`, [at('11'.repeat(length - 1))[name], at('11'.repeat(length))[name] === null, at('11'.repeat(length))[name] === at(`${'11'.repeat(length)}ff`)[name]], [null, false, true]);
  }
  equal('LEB128 of nine, ten and eleven bytes', ['80'.repeat(8), '80'.repeat(9), '80'.repeat(10)].map((start) => at(`${start}01`).uleb128), [{ value: 1n << 56n, length: 9 }, { value: 1n << 63n, length: 10 }, null]);
  // Every first byte with the second bytes around each limit, next to the strict decoder's own view of the shortest valid start.
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let characters = 0;
  for (let lead = 0; lead < 256; lead += 1) for (const second of [0x00, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0]) for (const third of [0x41, 0x80, 0xbf]) {
    const bytes = new Uint8Array([lead, second, third, 0x80]);
    let wanted = null;
    for (let length = 1; length <= 4 && wanted === null; length += 1) { try { wanted = strict.decode(bytes.subarray(0, length)); } catch { /* not a character of this length */ } }
    if (binary.valuesAt(bytes).utf8 !== wanted) equal(`UTF-8 ${lead} ${second} ${third}`, binary.valuesAt(bytes).utf8, wanted);
    characters += 1;
  }
  checked += characters;
  equal('UTF-8', [at('c59f00').utf8, at('f09f9880').utf8, at('c0af').utf8, at('eda080').utf8, at('ff').utf8, at('c5').utf8], ['\u015f', '\u{1f600}', null, null, null, null]);
  equal('too few bytes', [at('01').uint16, at('0102').uint32, at('01020304').uint64, at('01020304').guid], [null, null, null, null]);

  // Reading in windows gives the same bytes as the file.
  const whole = randomBytes(5000);
  const source = binary.openSource(new Blob([whole]), 300);
  for (let round = 0; round < 400; round += 1) {
    const from = below(5200);
    const length = below(700);
    equal(`window read ${round}`, Buffer.from(await source.read(from, length)).equals(Buffer.from(whole.subarray(from, from + length))), true);
  }
});

await run('types', async () => {
  const type = (bytes) => { const found = binary.identify(new Uint8Array(bytes)); return found && found.name; };
  const hex = (text) => Buffer.from(text.replace(/ /g, ''), 'hex');
  const pad = (bytes, length = 64) => Buffer.concat([bytes, Buffer.alloc(length)]);
  const CASES = [
    ['PNG', readFileSync(new URL('assets/images/logo.png', root))], ['WebP', readFileSync(new URL('assets/images/Main.webp', root))], ['MP4', readFileSync(new URL('assets/media/sample-clip.mp4', root))],
    ['Matroska', readFileSync(new URL('tests/fixtures/video/h264-aac.mkv', root))], ['WebM', readFileSync(new URL('tests/fixtures/video/vp9-10bit-opus.webm', root))], ['QuickTime', readFileSync(new URL('tests/fixtures/video/h264-aac.mov', root))],
    ['ZIP', fixture('infozip.zip')], ['TAR', fixture('ustar.tar')], ['gzip', fixture('named.gz')], ['JPEG', hex('ffd8ffe000104a464946')], ['GIF', Buffer.from('GIF89a....')], ['PDF', Buffer.from('%PDF-1.7\n')],
    ['ELF', pad(hex('7f454c46020101'))], ['Windows PE', Buffer.concat([hex(`4d5a${'00'.repeat(58)}40000000`), Buffer.from('PE\0\0')])], ['MS-DOS program', pad(hex('4d5a9000'), 100)],
    ['Java class', hex('cafebabe0000003d0010')], ['Mach-O universal', hex('cafebabe0000000200000007')], ['SQLite', Buffer.from('SQLite format 3\0')], ['WOFF2', Buffer.from('wOF2....')], ['pcap', hex('d4c3b2a1020004000000')], ['pcapng', hex('0a0d0d0a1c0000004d3c2b1a')],
    ['XZ', hex('fd377a585a000004')], ['Zstandard', hex('28b52ffd2400')], ['7-Zip', hex('377abcaf271c0004')], ['RAR 5', hex('526172211a07010033')], ['RAR 4', hex('526172211a0700cf')], ['WebAssembly', hex('0061736d01000000')],
    ['TrueType', hex('0001000000130100000400303d')], ['Windows 16-bit program', Buffer.concat([hex(`4d5a${'00'.repeat(58)}40000000`), Buffer.from('NE')])], ['BMP', pad(hex('424d36000000000000003600000028000000'))], ['ASCII', Buffer.from('BMW is a word that starts with BM')], ['ASCII', Buffer.from('MZ')], ['UTF-8', Buffer.from('T\u00fcrk\u00e7e')], ['UTF-16LE', hex('fffe410042000a00')], ['UTF-16BE', hex('feff00410042')],
['EPUB', Buffer.from(await zipper.zip([{ name: 'mimetype', data: Buffer.from('application/epub+zip') }]).arrayBuffer())]
  ];
  for (const [name, bytes] of CASES) equal(`type ${name}`, type(bytes), name);
  // Every signature, written here as the formats define it. Zeros follow, which is not text.
  const MAGIC = {
    TIFF: ['49492a00', '4d4d002a'], Photoshop: ['38425053'], 'JPEG XL': ['ff0a', '0000000c4a584c200d0a870a'], 'JPEG 2000': ['0000000c6a5020200d0a870a'], 'Apple icon': ['69636e73'], WAV: ['524946460000000057415645'], AVI: ['524946460000000041564920'], WebP: ['524946460000000057454250'],
    Ogg: ['4f676753'], FLAC: ['664c6143'], MP3: ['494433'], MIDI: ['4d546864'], 'Flash Video': ['464c5601'], PostScript: ['25215053'], RTF: ['7b5c727466'], 'Microsoft Office 97-2003 / OLE2': ['d0cf11e0a1b11ae1'], bzip2: ['425a6839314159265359', '425a6839177245385090'], GIF: ['474946383761', '474946383961'],
    LZ4: ['04224d18'], Cabinet: ['4d53434600000000'], 'Debian package': ['213c617263683e0a64656269616e2d62696e617279'], ar: ['213c617263683e0a'], 'RPM package': ['edabeedb'], cpio: ['303730373031', '303730373037'], 'Mach-O': ['cffaedfe', 'cefaedfe', 'feedfacf', 'feedface'], 'Android DEX': ['6465780a30333500'],
    'Windows shortcut': ['4c0000000114020000000000c000000000000046'], 'Binary property list': ['62706c6973743030'], HDF5: ['894844460d0a1a0a'], WOFF: ['774f4646'], OpenType: ['4f54544f00'], 'TrueType collection': ['7474636600010000', '7474636600020000'], pcap: ['d4c3b2a1', 'a1b2c3d4', '4d3cb2a1', 'a1b23c4d'],
    pcapng: ['0a0d0d0a000000001a2b3c4d', '0a0d0d0a000000004d3c2b1a'], Icon: ['000001000100']
  };
  for (const [name, signatures] of Object.entries(MAGIC)) for (const signature of signatures) {
    const bytes = pad(hex(signature));
    equal(`signature ${signature}`, type(bytes), name);
    equal(`signature ${signature}, one byte later`, type(Buffer.concat([hex('00'), bytes])) === name, false);
    if (signature.length > 4) equal(`signature ${signature}, cut`, type(hex(signature).subarray(0, -1)) === name, false);
  }
  equal('ISO 9660', type(Buffer.concat([Buffer.alloc(32769), Buffer.from('CD001')])), 'ISO 9660');
  equal('brands', ['heic', 'avif', 'M4A ', '3gp5', 'isom', 'qt  '].map((brand) => type(Buffer.concat([hex('00000018'), Buffer.from(`ftyp${brand}`), Buffer.alloc(12)]))), ['HEIC', 'AVIF', 'M4A', '3GP', 'MP4', 'QuickTime']);
  equal('BMP headers', [12, 40, 52, 56, 64, 108, 124, 41, 57, 0].map((length) => type(Buffer.concat([hex('424d'), Buffer.alloc(12), Buffer.from([length, 0, 0, 0]), Buffer.alloc(20)]))), ['BMP', 'BMP', 'BMP', 'BMP', 'BMP', 'BMP', 'BMP', null, null, null]);
  equal('Java and Mach-O share a signature', ['cafebabe00000034', 'cafebabe0000002d', 'cafebabe00000002', '00febabe00000034', 'ca00babe00000034', 'cafe00be00000034', 'cafeba0000000034'].map((start) => type(pad(hex(start)))), ['Java class', 'Java class', 'Mach-O universal', null, null, null, null]);
  const officeType = async (mime) => type(Buffer.from(await zipper.zip([{ name: 'mimetype', data: Buffer.from(mime) }]).arrayBuffer()));
  equal('OpenDocument', [await officeType('application/vnd.oasis.opendocument.text'), await officeType('application/vnd.oasis.opendocument.spreadsheet'), await officeType('application/vnd.oasis.opendocument.presentation'), await officeType('something/else')], ['OpenDocument text', 'OpenDocument spreadsheet', 'OpenDocument presentation', 'ZIP']);
  // MP3 frames without a tag: two headers as far apart as the standard says (144 or 72 x bit rate / sample rate, plus padding).
  const RATES = [[3, [44100, 48000, 32000], [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 144], [2, [22050, 24000, 16000], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], 72], [0, [11025, 12000, 8000], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], 72]];
  for (const [version, sampleRates, bitRates, factor] of RATES) for (const [rate, sampleRate] of sampleRates.entries()) for (const [index, bitRate] of bitRates.entries()) for (const padding of [0, 1]) {
    const header = Buffer.from([0xff, 0xe3 | (version << 3), ((index + 1) << 4) | (rate << 2) | (padding << 1), 0xc4]);
    const length = Math.floor((factor * bitRate * 1000) / sampleRate) + padding;
    const frames = Buffer.concat([header, Buffer.alloc(length - 4), header, Buffer.alloc(8)]);
    equal(`MP3 frames ${version} ${sampleRate} ${bitRate} ${padding}`, [type(frames), type(Buffer.concat([header, Buffer.alloc(length - 3), header, Buffer.alloc(8)]))], ['MP3', null]);
  }
  // The same distances, from header values the standard reserves: no MP3.
  for (const [what, second, third] of [['version', 0xeb, 0x90], ['sample rate', 0xfb, 0x9c], ['bit rate 0', 0xfb, 0x00], ['bit rate 15', 0xfb, 0xf0]]) {
    const header = Buffer.from([0xff, second, third, 0xc4]);
    for (let distance = 4; distance < 1500; distance += 1) {
      const kind = type(Buffer.concat([header, Buffer.alloc(distance - 4), header, Buffer.alloc(8)]));
      if (kind === 'MP3') { equal(`reserved MP3 ${what}`, distance, null); break; }
    }
    checked += 1;
  }
  const extensionsOf = async (mime) => binary.identify(new Uint8Array(await zipper.zip([{ name: 'mimetype', data: Buffer.from(mime) }]).arrayBuffer())).extensions;
  equal('OpenDocument extensions', await Promise.all(['text', 'spreadsheet', 'presentation', 'graphics'].map((kind) => extensionsOf(`application/vnd.oasis.opendocument.${kind}`))), [['odt'], ['ods'], ['odp'], ['odg']]);
  const programAt = (at, mark, size = at + 4) => { const bytes = Buffer.alloc(size); bytes.write('MZ'); bytes.writeUInt32LE(at, 60); bytes.write(mark, at, 'latin1'); return type(bytes); };
  equal('Windows programs by where MZ points', [programAt(64, 'PE\0\0'), programAt(0x1f0, 'PE\0\0'), programAt(0x7e10, 'PE\0\0'), programAt(0x180, 'NE', 0x182), programAt(0x180, 'PE\0', 0x183), programAt(0x180, 'LE\0\0')], ['Windows PE', 'Windows PE', 'Windows PE', 'Windows 16-bit program', 'MS-DOS program', 'MS-DOS program']);
  equal('unknown types', [type(hex('00010203')), type(Buffer.alloc(0)), type(randomBytes(500)), type(Buffer.from('abc\0def')), type(hex('c328')), type(hex('00010000000001000000000000'))], [null, null, null, null, null, null]);
  // A cut character at the end of the sample is still text.
  equal('text cut inside a character', type(Buffer.from('\u015f\u015f').subarray(0, 3)), 'UTF-8');
  for (let round = 0; round < 3000; round += 1) binary.identify(randomBytes(below(80), 1 + below(255)));
});

/* ---------- Comparison ---------- */

const patched = (a, b, steps) => {
  const parts = [];
  let aAt = 0;
  let bAt = 0;
  for (const step of steps) {
    if (step.a !== aAt || step.b !== bAt) return `a step out of place at ${aAt}, ${bAt}`;
    parts.push(step.type === 'equal' ? a.subarray(step.a, step.a + step.aLength) : b.subarray(step.b, step.b + step.bLength));
    aAt += step.aLength;
    bAt += step.bLength;
  }
  if (aAt !== a.length || bAt !== b.length) return 'not the whole files';
  return Buffer.from(join(parts)).equals(Buffer.from(b)) ? 'same' : 'different bytes';
};

await run('compare', async () => {
  const place = (name) => path.join(work, name);
  const same = async (a, b, options) => compare.samePosition(binary.openSource(new Blob([a]), 5000), binary.openSource(new Blob([b]), 5000), options);
  for (let round = 0; round < 250; round += 1) {
    const a = randomBytes(below(round % 10 ? 400 : 9000), 1 + below(20));
    let b = Uint8Array.from(a);
    for (let change = below(6); change > 0 && b.length; change -= 1) b[below(b.length)] = below(20);
    if (round % 4 === 1) b = b.slice(0, below(b.length + 1));
    if (round % 4 === 2) b = Uint8Array.from([...b, ...randomBytes(below(30), 20)]);
    writeFileSync(place('a'), a);
    writeFileSync(place('b'), b);
    // cmp -l lists every differing byte: its number from 1, then both values.
    const list = program('cmp', ['-l', place('a'), place('b')]).stdout.toString().split('\n').filter(Boolean).map((line) => Number(line.trim().split(/\s+/)[0]) - 1);
    const verdict = program('cmp', [place('a'), place('b')]);
    const result = await same(a, b, { limit: 1e6 });
    equal(`compare ${round}, same verdict as cmp`, result.identical, verdict.status === 0);
    equal(`compare ${round}, differing bytes`, result.ranges.flatMap((range) => Array.from({ length: range.length }, (_, index) => range.offset + index)), list);
    equal(`compare ${round}, totals`, [result.differing, result.rangeCount, result.extra], [list.length, result.ranges.length, Math.abs(a.length - b.length)]);
    const said = /differ: (?:byte|char) (\d+), line (\d+)/.exec(verdict.stdout.toString());
    if (said) equal(`compare ${round}, first difference`, [result.first + 1, result.line], [Number(said[1]), Number(said[2])]);
    else if (!result.identical) equal(`compare ${round}, one is the start of the other`, result.first, Math.min(a.length, b.length));
    if (!result.identical) {
      let suffix = 0;
      while (suffix < Math.min(a.length, b.length) - result.first && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
      equal(`compare ${round}, equal end`, result.suffix, suffix);
    }
  }
  const limited = await same(Buffer.from('a.b.c.d.'), Buffer.from('A.B.C.D.'), { limit: 2 });
  equal('ranges beyond the limit are counted', [limited.ranges.length, limited.rangeCount, limited.differing], [2, 4, 4]);
  equal('a stopped comparison', await same(Buffer.from('a'), Buffer.from('b'), { keepGoing: () => false }), null);

  // The proof of an alignment: applied to the first file, it gives the second.
  for (let round = 0; round < 1500; round += 1) {
    const values = [2, 5, 256][round % 3];
    const a = randomBytes(below(600), values);
    let b = [...a];
    for (let edit = below(5); edit > 0; edit -= 1) {
      const from = below(b.length + 1);
      const kind = below(4);
      if (kind === 0) b.splice(from, 0, ...randomBytes(below(40), values));
      else if (kind === 1) b.splice(from, below(40));
      else if (kind === 2) b.splice(from, below(20), ...randomBytes(below(20), values));
      else b = [...b.slice(from), ...b.slice(0, from)]; // moved
    }
    if (round % 50 === 0) b = [...randomBytes(below(600), values)];
    b = Uint8Array.from(b);
    const { steps, equal: kept, inserted, deleted } = compare.align(a, b);
    equal(`alignment ${round} rebuilds the file`, patched(a, b, steps), 'same');
    const equalSteps = steps.filter((step) => step.type === 'equal').every((step) => step.aLength === step.bLength && Buffer.from(a.subarray(step.a, step.a + step.aLength)).equals(Buffer.from(b.subarray(step.b, step.b + step.bLength))));
    equal(`alignment ${round}, equal parts are equal`, [equalSteps, kept + deleted, kept + inserted], [true, a.length, b.length]);
    equal(`alignment ${round}, types`, steps.every((step) => step.type === (step.type === 'equal' ? 'equal' : step.aLength && step.bLength ? 'replace' : step.aLength ? 'delete' : 'insert')), true);
  }
  // Its use: edits in a larger file are found, and little else is called different.
  for (let round = 0; round < 40; round += 1) {
    const a = randomBytes(200000);
    let b = Buffer.from(a);
    let edited = 0;
    for (let edit = 0; edit < 12; edit += 1) {
      const from = below(b.length);
      const added = Buffer.from(randomBytes(below(300)));
      const removed = below(300);
      edited += added.length + removed;
      b = Buffer.concat([b.subarray(0, from), added, b.subarray(from + removed)]);
    }
    const result = compare.align(a, new Uint8Array(b));
    equal(`large alignment ${round} rebuilds the file`, patched(a, b, result.steps), 'same');
    // Beside each edit up to one anchor block may be lost.
    equal(`large alignment ${round} is tight`, result.inserted + result.deleted <= edited + 12 * 32, true);
  }
  const steps = (a, b) => compare.align(new Uint8Array(Buffer.from(a)), new Uint8Array(Buffer.from(b))).steps.map((step) => `${step.type} ${step.aLength}/${step.bLength}`);
  equal('one inserted byte', steps('The quick brown fox jumps', 'The quick brown fox  jumps'), ['equal 20/20', 'insert 0/1', 'equal 5/5']);
  equal('the same file', steps('same', 'same'), ['equal 4/4']);
  equal('empty files', [steps('', ''), steps('', 'ab'), steps('ab', '')], [[], ['insert 0/2'], ['delete 2/0']]);

  const only = (a, b) => { const result = compare.compareText(new Uint8Array(Buffer.from(a)), new Uint8Array(Buffer.from(b))); return result && result.only; };
  const wide = Buffer.concat([Buffer.from('fffe', 'hex'), Buffer.from('one\ntwo\n', 'utf16le')]);
  equal('stored differently, same words', [only('one\ntwo\n', 'one\r\ntwo\r\n'), only('one\n', 'one'), only('\ufeffone\n', 'one\n'), only('one  \ntwo\n', 'one\ntwo\n'), only('one\r\ntwo', 'one\ntwo\n'), only(wide, 'one\ntwo\n'), only('a \r\nb\n', 'a\nb')],
    [['line-endings'], ['final-newline'], ['bom'], ['trailing-spaces'], ['line-endings', 'final-newline'], ['encoding'], ['line-endings', 'final-newline', 'trailing-spaces']]);
  equal('other words', [only('one\n', 'two\n'), only('one two', 'onetwo'), only('a\n\nb', 'a\nb'), only(' a', 'a'), only('same', 'same')], [null, null, null, null, null]);
  equal('not text', [only('a\0b', 'a'), only(Buffer.from('ff00', 'hex'), 'a')], [null, null]);
  equal('half a byte order mark is not one', [[0xff, 0x41], [0x41, 0xfe], [0xfe, 0x41], [0x41, 0xff], [0xef, 0xbb]].map((bytes) => compare.describeText(new Uint8Array(bytes))), [null, null, null, null, null]);
  const described = compare.describeText(new Uint8Array(Buffer.from('a\r\nb\nc')));
  equal('mixed line endings', [described.lineEnding, described.lines, described.finalNewline], ['mixed', 3, false]);
});

rmSync(work, { recursive: true, force: true });
if (failures.length) console.log(`\n${failures.length} failure(s), seed ${seed}:\n  ${failures.slice(0, 40).join('\n  ')}`);
assert.equal(failures.length, 0, 'The analysis engines did not match the reference programs.');
console.log(`  ${process.env.ANALYSIS_ONLY}: ${checked} checks (seed ${seed})`);
