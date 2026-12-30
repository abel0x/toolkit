#!/usr/bin/env node
/* The engines behind the Analysis tools, run in Node against independent
   programs: archives made and read by other software (tests/fixtures/analysis),
   GNU strings, cmp, diff and grep, zlib, Node's HTTP parser, and recordings and
   logs that browsers and logging libraries wrote. Then the same engines on thousands of cut and
   damaged files, where they may refuse but never hang, crash or invent data.
   Needs strings (binutils), cmp and diff (diffutils) and grep. ANALYSIS_ONLY=har,log
   runs just those groups; ANALYSIS_SEED repeats a run. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import zlib from 'node:zlib';

// The groups are independent: a full run gives each its own process, two at a time.
if (!process.env.ANALYSIS_ONLY) {
  const waiting = ['damage', 'inflate', 'compare', 'binary', 'archive,types', 'har', 'har-secrets', 'http', 'log', 'patterns,ioc', 'sensitive', 'formats', 'patterns-slow'];
  // A group missing here would never be run.
  const listed = new Set(waiting.join().split(','));
  const written = [...readFileSync(fileURLToPath(import.meta.url), 'utf8').matchAll(/^await run\('([\w-]+)'/gm)].map((match) => match[1]);
  assert.deepStrictEqual(written.filter((name) => !listed.has(name)), [], 'Groups that are not in the list of groups to run');
  let failed = false;
  await Promise.all([0, 1].map(async () => {
    while (waiting.length) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ANALYSIS_ONLY: waiting.shift() }, stdio: 'inherit' });
      if (await new Promise((resolve) => { child.on('close', resolve); })) failed = true;
    }
  }));
  if (failed) { console.error('Analysis vectors failed.'); process.exit(1); }
  console.log('Analysis vectors passed: DEFLATE, archives, damaged files, bytes, file types, comparisons, HAR recordings, HTTP messages, logs, check digits and addresses match the programs they were compared with.');
  process.exit(0);
}

const root = new URL('../', import.meta.url);
const fixtures = new URL('./fixtures/analysis/', import.meta.url);

// The scripts attach to window; run here in Node's own realm, which keeps typed arrays fast.
const window = {};
for (const name of ['zip', 'binary', 'inflate', 'archive', 'file-compare', 'json-exact', 'secret-names', 'har', 'http-message', 'log']) {
  new Function('window', readFileSync(new URL(`assets/js/core/${name}.js`, root), 'utf8'))(window);
}
for (const name of ['data/tlds', 'core/patterns', 'core/sensitive', 'core/ioc']) new Function('window', readFileSync(new URL(`assets/js/${name}.js`, root), 'utf8'))(window);
const { ToolkitBinary: binary, ToolkitInflate: inflater, ToolkitArchive: archives, ToolkitFileCompare: compare, ToolkitZip: zipper, ToolkitHar: har, ToolkitHttpMessage: http, ToolkitLog: logs, ToolkitPatterns: patterns, ToolkitSensitive: sensitive, ToolkitIoc: ioc } = window;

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
  // A character nobody sees must not hide the ending of a program.
  const J = '\u200d';
  equal('endings behind unseen characters', await withPaths(`1.pdf${J}.exe`, `2.pdf.${J}exe`, `3.pdf.exe${J}`, '4.pdf\u200c.exe', `5.pdf.e${J}xe`, `6.pd${J}f.exe`, `7.html${J}.js`, '8.pdf\u00ad.exe', '9.pdf.exe\ufe0f', `10.pdf${J}.app/Contents/x`, `a.pdf      .${J}exe`),
    ['joiner,disguised-program', 'joiner,disguised-program', 'joiner,disguised-program', 'joiner,disguised-program', 'hidden-character,disguised-program', 'hidden-character,disguised-program', 'joiner,disguised-program', 'disguised-program', 'disguised-program', 'joiner,disguised-program', 'joiner,disguised-program']);
  equal('emoji, Persian words and ordinary endings stay as they are', await withPaths('\u{1F468}\u200d\u{1F469}.exe', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645.pdf', '\u2764\ufe0f.png', 'b.pdf\u200d', 'c\u{1F468}\u200d\u{1F469}.html'), ['joiner', 'joiner', '', 'joiner', 'joiner']);
  equal('where a long name begins', await withPaths('n'.repeat(255), 'n'.repeat(256), `${'n'.repeat(255)}/${'m'.repeat(255)}`, `d/${'n'.repeat(256)}/x`), ['', 'long-name', '', 'long-name']);
  // ext4 counts bytes: 128 letters of two bytes are too long there, and so are 86 of three and 64 emoji of four.
  equal('a long name in bytes', await withPaths('\u015f'.repeat(127), '\u015f'.repeat(128), `${'\u015f'.repeat(127)}n`, `${'\u015f'.repeat(127)}nn`, '\u4e2d'.repeat(85), '\u4e2d'.repeat(86), '\u{1F600}'.repeat(63), '\u{1F600}'.repeat(64), `${'\u4e2d'.repeat(85)}/${'\u4e2d'.repeat(85)}`),
    ['', 'long-name', '', 'long-name', '', 'long-name', '', 'long-name', '']);
  equal('a long name is a warning', (await archives.open(zipper.zip([{ name: 'n'.repeat(300), data: Buffer.from('x') }]))).issues, [{ code: 'long-name', count: 1, level: 'warning' }]);

  // pax headers: a few kilobytes of gzip can hold millions of records that count for every entry after them.
  const paxLine = (key, value) => { const rest = ` ${key}=${value}\n`; const length = Buffer.byteLength(rest); let total = length + 1; while (String(total).length + length !== total) total += 1; return Buffer.from(`${total}${rest}`); };
  const paxHead = (kind, ...lines) => { const data = Buffer.concat(lines); return Buffer.concat([tarBlock([0x70], data.length, kind), data, Buffer.alloc((512 - (data.length % 512)) % 512)]); };
  const empties = (count) => Buffer.concat(Array.from({ length: count }, (_, n) => tarBlock(Buffer.from(`f${n}`), 0, '0')));
  const manyRecords = Buffer.concat(Array.from({ length: 300000 }, (_, n) => paxLine(`k${n}`, 'v')));
  for (const [what, count, limit, tape] of [
    ['300,000 shared records', 100, 3000, [paxHead('g', manyRecords, paxLine('uname', 'mira')), empties(100)]],
    ['300,000 shared records and more shared headers', 200, 4000, [paxHead('g', manyRecords, paxLine('uname', 'mira')), ...Array.from({ length: 200 }, (_, n) => Buffer.concat([paxHead('g', paxLine(`z${n}`, 'v')), tarBlock(Buffer.from(`f${n}`), 0, '0')]))]],
    ['a time of eight million digits', 400, 3000, [paxHead('g', paxLine('mtime', '1'.repeat(8000000)), paxLine('uname', 'mira')), empties(400)]]
  ]) {
    const started = Date.now();
    const { entries, issues } = await openBytes(zlib.gzipSync(Buffer.concat([...tape, ending])), 'a.tar.gz');
    const took = Date.now() - started;
    equal(`${what}: read, and in time`, [entries.length, entries.at(-1).path, entries.at(-1).owner.split('/')[0], issues, took < limit || took], [count, `f${count - 1}`, 'mira', [], true]);
  }
  const owners = await openBytes(zlib.gzipSync(Buffer.concat([paxHead('g', paxLine('uname', 'u'.repeat(4194304))), empties(200), ending])), 'a.tar.gz');
  equal('owners count towards the length of the list', [owners.entries.length, owners.issues], [7, [{ code: 'limit', values: { count: 7 }, level: 'warning' }]]);
  const heirs = await openBytes(Buffer.concat([paxHead('g', paxLine('uname', 'all'), paxLine('gname', 'g'), paxLine('mtime', '1767229323.5')), tarBlock([0x61], 0, '0'), paxHead('x', paxLine('uname', 'one'), paxLine('path', 'long/b')), tarBlock([0x62], 0, '0'), paxHead('g', paxLine('gname', 'h')), tarBlock([0x63], 0, '0'), paxHead('x', paxLine('uname', '')), tarBlock([0x64], 0, '0'), ending]));
  equal('shared and own records', heirs.entries.map((entry) => [entry.path, entry.owner, entry.modified]), [['a', 'all/g', '2026-01-01 01:02:03'], ['long/b', 'one/g', '2026-01-01 01:02:03'], ['c', 'all/h', '2026-01-01 01:02:03'], ['d', '0/h', '2026-01-01 01:02:03']]);
  equal('a size that is no number', (await openBytes(Buffer.concat([paxHead('x', paxLine('size', '9'.repeat(200))), tarBlock([0x61], 0, '0'), ending]))).issues.map((issue) => issue.code), ['header-damaged']);
  // The work leaves room for other work, and stops soon after it is no longer wanted.
  const zeros = zlib.gzipSync(Buffer.alloc(200 << 20));
  let gap = 0; let last = Date.now(); const clock = setInterval(() => { gap = Math.max(gap, Date.now() - last); last = Date.now(); }, 5);
  equal('200 MB from a small file', (await openBytes(zeros, 'zeros.gz')).unpacked, 200 << 20);
  clearInterval(clock);
  equal('never long without a turn', gap < 1000 || gap, true);
  let wanted = true; setTimeout(() => { wanted = false; }, 100); const stopping = Date.now();
  equal('stopped partway', [await archives.open(Object.assign(new Blob([zeros]), { name: 'zeros.gz' }), { keepGoing: () => wanted }), Date.now() - stopping < 1000], [null, true]);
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

/* ---------- HAR ---------- */

const openHar = (data, name = 'a.har') => har.open(file(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data), name));
// A recording with one entry; request and response fields are added to the usual ones.
const recording = (request = {}, response = {}, more = {}, log = {}) => ({ log: { version: '1.2', creator: { name: 'test', version: '1' }, ...log, entries: [{ startedDateTime: '2026-12-29T10:00:00.000Z', time: 10, request: { method: 'GET', url: 'https://example.com/', httpVersion: 'HTTP/2', cookies: [], headers: [], queryString: [], headersSize: -1, bodySize: 0, ...request }, response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/2', cookies: [], headers: [], content: { size: 0, mimeType: 'text/plain' }, redirectURL: '', headersSize: -1, bodySize: 0, ...response }, cache: {}, timings: { send: 1, wait: 8, receive: 1 }, ...more }] } });
const cleaned = async (data, options) => { const result = await har.clean(await openHar(data), options); return { ...result, document: JSON.parse(result.text), entry: JSON.parse(result.text).log.entries[0] }; };

/* What must hold for every cleaned copy: the same shape, and every changed
   text is the old one with parts replaced by REMOVED and nothing else. */
const loose = (text) => { try { return decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return text; } };
function onlyRemoved(before, after, where = '') {
  if (typeof before !== 'object' || before === null) {
    if (before === after) return null;
    if (typeof after !== 'string') return `${where}: ${JSON.stringify(after)}`;
    const fits = (one, two) => { let at = 0; const parts = two.split('REMOVED'); return parts.length > 1 && one.startsWith(parts[0]) && one.endsWith(parts.at(-1)) && parts.every((part) => { const found = one.indexOf(part, at); if (found < 0) return false; at = found + part.length; return true; }); };
    const text = (value) => (typeof value === 'number' ? String(value) : value);
    const plain = (value) => { try { return Buffer.from(value, 'base64').toString(); } catch { return value; } };
    return fits(text(before), after) || fits(loose(text(before)), loose(after)) || fits(plain(before), plain(after)) ? null : `${where}: ${String(before).slice(0, 200)} -> ${after.slice(0, 200)}`;
  }
  if (typeof after !== 'object' || after === null || Object.keys(before).join() !== Object.keys(after).join()) return `${where}: another shape`;
  for (const key of Object.keys(before)) { const wrong = onlyRemoved(before[key], after[key], `${where}/${key}`); if (wrong) return wrong; }
  return null;
}
// Whether a text holds a secret in any spelling: as it is, percent-encoded, JSON-escaped or in base64.
function leaks(text, secret) {
  const inside = (value) => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)].some((form) => value.includes(form) || value.toLowerCase().includes(form.toLowerCase()));
  if (inside(text) || inside(loose(text))) return true;
  return JSON.stringify(JSON.parse(text), (key, value) => { if (typeof value === 'string' && value.length > 15 && /^[A-Za-z0-9+/]+=*$/.test(value) && inside(Buffer.from(value, 'base64').toString())) return `LEAK ${secret}`; return value; }).includes(`LEAK ${secret}`);
}

await run('har', async () => {
  const big = Buffer.from('Türkçe metin').toString('base64');
  equal('bodies to show', [{ text: 'a' }, { text: big, encoding: 'base64' }, { text: '/w==', encoding: 'base64' }, { text: '' }, null, { size: 4 }].map((body) => har.bodyOf(body)), [{ text: 'a', binary: false }, { text: 'Türkçe metin', binary: false }, { text: '', binary: true }, null, null, null]);
  const zero = (await openHar({ log: { version: '1.2', entries: [{ startedDateTime: '2026-01-01T00:00:00Z', time: 0, request: { method: 'GET', url: 'https://a.example/', httpVersion: 'h3' }, response: { status: 200, content: { size: 0 }, bodySize: 0, headersSize: 0 } }] } })).entries[0];
  equal('nothing is a number too, and the request names the protocol', [zero.time, zero.size, zero.transferred, zero.version], [0, 0, 0, 'h3']);
  const PLANTED = ['SESSION-abc123def456', 'oauthcode-7f3a9b2c', 'st-5512aa99', 'csrf-99aa88bb77cc', 'hunter2-long-pass', 'other-Secret-1', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'rt-0011223344556677', 'AUTHCOOKIE-998877665544'];
  for (const browser of ['chromium', 'firefox']) {
    const source = fixture(`recorded-${browser}.har`).toString();
    const original = JSON.parse(source);
    const recorded = await openHar(source);
    equal(`${browser}: the requests`, recorded.entries.map((entry) => [entry.method, entry.status, entry.path, entry.type]), [['GET', 302, '/start', 'document'], ['GET', 200, '/page', 'document'], ['GET', 200, '/a.css', 'style'], ['GET', 200, '/p.png', 'image'], ['POST', 200, '/login', 'data'], ['GET', 200, '/api/me', 'data'], ['POST', 200, '/form', 'other'], ['GET', 404, '/missing', 'other'], ['GET', 500, '/boom', 'data']]);
    equal(`${browser}: findings`, recorded.issues, [{ level: 'danger', code: 'server-error', count: 1, values: undefined }, { level: 'warning', code: 'client-error', count: 1, values: undefined }, { level: 'info', code: 'redirect', count: 1, values: undefined }]);
    equal(`${browser}: times`, [recorded.start, Math.round(recorded.duration * 1000)], [Date.parse(original.log.entries[0].startedDateTime), Math.round(1000 * (Math.max(...original.log.entries.map((entry) => Date.parse(entry.startedDateTime) + entry.time)) - Date.parse(original.log.entries[0].startedDateTime)))]);
    equal(`${browser}: every planted secret is in the recording`, PLANTED.filter((secret) => !leaks(source, secret)), []);
    equal(`${browser}: each kind counts its different values`, [recorded.secrets.distinct, recorded.secrets.bodies], [{ cookies: 3, headers: 2, urls: 3, fields: 5 }, { request: 2, response: original.log.entries.filter((entry) => entry.response.content.text).length, messages: 0 }]);
    const copy = await har.clean(recorded);
    equal(`${browser}: none is left in the copy`, PLANTED.filter((secret) => leaks(copy.text, secret)), []);
    equal(`${browser}: nothing else changed`, onlyRemoved(original, JSON.parse(copy.text)), null);
    equal(`${browser}: the recording itself is untouched`, recorded.document, original);
    equal(`${browser}: what was counted beforehand is what was taken out`, { ...copy.places, elsewhere: 0 }, recorded.secrets.places);
    const again = await har.clean(await openHar(copy.text));
    equal(`${browser}: cleaning twice changes nothing more`, [again.text === copy.text, Object.values(again.places).every((count) => count === 0)], [true, true]);
    for (const word of ['mira@example.com', 'theme=REMOVED', 'Bearer REMOVED', 'lang=tr', '"user\\":\\"mira']) equal(`${browser}: ${word} stays`, copy.text.includes(word), true);
    const strict = JSON.parse((await har.clean(recorded, { requestBodies: true, responseBodies: true, allParams: true })).text);
    equal(`${browser}: without bodies`, [JSON.stringify(strict).includes('mira'), JSON.stringify(strict).includes('refresh_token'), strict.log.entries.some((entry) => 'text' in entry.response.content), strict.log.entries[4].request.postData.text, strict.log.entries[1].request.url.split('?')[1]], [false, false, false, 'REMOVED', 'code=REMOVED&state=REMOVED&lang=REMOVED']);
    const kept = await har.clean(recorded, { cookies: false, headers: false, urls: false, fields: false });
    equal(`${browser}: nothing chosen, nothing changed`, JSON.parse(kept.text), original);
  }

  // Header by header. Each secret goes and its surroundings stay.
  const header = async (name, value) => (await cleaned(recording({ headers: [{ name, value }] }))).entry.request.headers[0].value;
  const J = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N';
  for (const [name, value, wanted] of [
    ['Authorization', 'Basic bWlyYTpwYXNz', 'Basic REMOVED'], ['authorization', 'Bearer abc', 'Bearer REMOVED'], ['Authorization', 'rawkey', 'REMOVED'], ['Proxy-Authorization', 'Digest username="mira", response="1"', 'Digest REMOVED'], ['Authorization', 'my secret words', 'REMOVED'],
    ['Cookie', 'a=1; b="x y"; c', 'a=REMOVED; b=REMOVED; REMOVED'], ['cookie', 'token=a=b==', 'token=REMOVED'], ['Cookie', 'a=; b=2', 'a=; b=REMOVED'], ['Set-Cookie', 'id=5; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure\nz=9; Path=/x', 'id=REMOVED; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure\nz=REMOVED; Path=/x'],
    ['X-Api-Key', 'k1', 'REMOVED'], ['x-auth-token', 'k', 'REMOVED'], ['X-CSRF-Token', 'k', 'REMOVED'], ['X-Amz-Security-Token', 'k', 'REMOVED'], ['Ocp-Apim-Subscription-Key', 'k', 'REMOVED'], ['X-Goog-IAP-JWT-Assertion', 'k', 'REMOVED'], ['X-Forwarded-Access-Token', 'k', 'REMOVED'],
    ['X-Custom', `v=${J}; x`, 'v=REMOVED; x'], ['Sec-WebSocket-Protocol', `chat, ${J}`, 'chat, REMOVED'], ['X-Any', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'REMOVED'],
    [':path', '/cb?code=123&x=1', '/cb?code=REMOVED&x=1'], ['Referer', 'https://a.example/?token=t#x', 'https://a.example/?token=REMOVED#x'], ['Location', 'done?session=1&ok=2', 'done?session=REMOVED&ok=2'], ['Refresh', '0; url=/next?key=abc', '0; url=/next?key=REMOVED'], ['Link', '<https://a.example/x?sig=1>; rel="next"', '<https://a.example/x?sig=REMOVED>; rel="next"'],
    ['Referer', 'https://mira:pw@a.example/x', 'https://REMOVED@a.example/x'], ['Location', '/x;jsessionid=AB12?y=1', '/x;jsessionid=REMOVED?y=1'], ['Location', '/#access_token=abc&token_type=bearer', '/#access_token=REMOVED&token_type=bearer'], ['Location', 'https://a.example/#/route?token=x&tab=2', 'https://a.example/#/route?token=REMOVED&tab=2'],
    ['Location', '/login?next=https%3A%2F%2Fb.example%2F%3Ftoken%3Dabc%26p%3D1', '/login?next=https%3A%2F%2Fb.example%2F%3Ftoken%3DREMOVED%26p%3D1'], ['Location', '/x?auth=Bearer%20abc&v=2', '/x?auth=REMOVED&v=2'], ['Location', `/x?h=Bearer%20${J}`, '/x?h=Bearer%20REMOVED'],
    ['Accept', 'text/html,application/xml;q=0.9', 'text/html,application/xml;q=0.9'], ['Access-Control-Allow-Headers', 'authorization, x-csrf-token', 'authorization, x-csrf-token'], ['Sec-Fetch-Site', 'same-origin', 'same-origin'], ['User-Agent', 'Mozilla/5.0 (X11; Linux x86_64)', 'Mozilla/5.0 (X11; Linux x86_64)'], ['WWW-Authenticate', 'Bearer realm="x"', 'Bearer realm="x"'], ['X-RateLimit-Remaining-Tokens', '1000', '1000'],
    ['Content-Security-Policy', "default-src 'self' https://a.example; img-src *", "default-src 'self' https://a.example; img-src *"], ['ETag', '"33a64df551425fcc55e4d42a148795d9f25f89d4"', '"33a64df551425fcc55e4d42a148795d9f25f89d4"'], ['Host', 'example.com', 'example.com'], ['Location', '/x?page=2&sort=name&q=a%20b+c', '/x?page=2&sort=name&q=a%20b+c'], ['Cookie', '=v', '=REMOVED'], ['Cookie', '', '']
  ]) equal(`header ${name}: ${value.slice(0, 60)}`, await header(name, value), wanted);

  // Bodies: the fields with secret names, in every form a body can have.
  const body = async (text, mimeType, more = {}) => (await cleaned(recording({ method: 'POST', postData: { mimeType, text, ...more } }))).entry.request.postData.text;
  const answer = async (text, mimeType, more = {}) => (await cleaned(recording({}, { content: { size: text.length, mimeType, text, ...more } }))).entry.response.content.text;
  for (const [text, type, wanted] of [
    ['{"user":"mira","password":"p\\"q\\\\","n":1}', 'application/json', '{"user":"mira","password":"REMOVED","n":1}'], ['{ "a": {"clientSecret" : "s"}, "token_type":"Bearer", "max_tokens": 5 }', 'application/json', '{ "a": {"clientSecret" : "REMOVED"}, "token_type":"Bearer", "max_tokens": 5 }'],
    ['{"otp":123456,"count":7}', 'application/json', '{"otp":"REMOVED","count":7}'], ['{"body":"{\\"password\\":\\"x y\\",\\"a\\":\\"b\\"}"}', 'application/json', '{"body":"{\\"password\\":\\"REMOVED\\",\\"a\\":\\"b\\"}"}'], ['{"body":"{\\"password\\":\\"x\\\\\\"y\\",\\"a\\":\\"b\\"}"}', 'application/json', '{"body":"{\\"password\\":\\"REMOVED\\",\\"a\\":\\"b\\"}"}'],
    ['{"password":"cut sho', 'application/json', '{"password":"REMOVED'], ['user=mira&password=a%26b&x=1', 'application/x-www-form-urlencoded', 'user=mira&password=REMOVED&x=1'], ['user=mira&pwd=1', '', 'user=mira&pwd=REMOVED'], ['data=%7B%22password%22%3A%22abc%22%7D', 'application/x-www-form-urlencoded', 'data=%7B%22password%22%3A%22REMOVED%22%7D'],
    ['<login><user>mira</user><Password>x</Password></login>', 'text/xml', '<login><user>mira</user><Password>REMOVED</Password></login>'], ['<s:Token a="1">x</s:Token>', 'text/xml', '<s:Token a="1">REMOVED</s:Token>'],
    ['--b\r\nContent-Disposition: form-data; name="password"\r\n\r\nabc\r\n--b\r\nContent-Disposition: form-data; name="x"\r\n\r\nabcd\r\n--b--\r\n', 'multipart/form-data; boundary=b', '--b\r\nContent-Disposition: form-data; name="password"\r\n\r\nREMOVED\r\n--b\r\nContent-Disposition: form-data; name="x"\r\n\r\nabcd\r\n--b--\r\n'],
    ['{"next":"https:\\/\\/a.example\\/?token=abc&x=1"}', 'application/json', '{"next":"https:\\/\\/a.example\\/?token=REMOVED&x=1"}']
  ]) equal(`body ${text.slice(0, 60)}`, await body(text, type), wanted);
  for (const [text, type, wanted] of [
    ['{"password":"Your password","tokenHint":"Token"}', 'application/json', '{"password":"Your password","tokenHint":"Token"}'], ['{"access_token":"a1b2","expires_in":3600}', 'application/json', '{"access_token":"REMOVED","expires_in":3600}'],
    ['<input type="hidden" name="authenticity_token" value="Ab+1/x=="><input name="q" value="cats">', 'text/html', '<input type="hidden" name="authenticity_token" value="REMOVED"><input name="q" value="cats">'], ['<input name=token value=ab1>', 'text/html', '<input name=token value=REMOVED>'], ["<meta content='z9' name='csrf-token'>", 'text/html', "<meta content='REMOVED' name='csrf-token'>"],
    ['<script>window.csrfToken = "abc123def456"; const name = "abc123def457";</script>', 'text/html', '<script>window.csrfToken = "REMOVED"; const name = "abc123def457";</script>'], ['plain words about a password: nothing', 'text/plain', 'plain words about a password: nothing']
  ]) equal(`answer ${text.slice(0, 60)}`, await answer(text, type), wanted);
  equal('a body in base64', Buffer.from(await answer(Buffer.from('{"token":"abc1"}').toString('base64'), 'application/json', { encoding: 'base64' }), 'base64').toString(), '{"token":"REMOVED"}');
  equal('a picture stays as it is', await answer('iVBORw0KGgo=', 'image/png', { encoding: 'base64' }), 'iVBORw0KGgo=');

  // Places no list of HAR fields names.
  const everywhere = await cleaned(recording({ url: 'https://a.example/?token=tok-1234567890', headers: [{ name: 'Cookie', value: 'sid=c00kie-value-1234' }] }, { redirectURL: '/x?code=c1', content: { size: 1, mimeType: 'text/plain', text: 'you are c00kie-value-1234 and tok-1234567890' } },
    { _initiator: { type: 'script', url: 'https://a.example/app.js?key=k1', stack: { callFrames: [{ url: 'https://a.example/app.js?key=k2' }] } }, _webSocketMessages: [{ type: 'send', data: '{"token":"ws1"}' }, { type: 'receive', data: 'c00kie-value-1234' }], _extra: { authorization: 'Bearer z', headers: { cookie: 'x=1' } } },
    { pages: [{ id: 'p', title: 'https://a.example/?token=tok-1234567890', startedDateTime: '2026-12-29T10:00:00.000Z', pageTimings: {} }] }));
  equal('titles, initiators, messages and own fields', [everywhere.document.log.pages[0].title, everywhere.entry._initiator.url, everywhere.entry._initiator.stack.callFrames[0].url, everywhere.entry._webSocketMessages.map((item) => item.data), everywhere.entry._extra, everywhere.entry.response.redirectURL, everywhere.entry.response.content.text],
    ['https://a.example/?token=REMOVED', 'https://a.example/app.js?key=REMOVED', 'https://a.example/app.js?key=REMOVED', ['{"token":"REMOVED"}', 'REMOVED'], { authorization: 'Bearer REMOVED', headers: { cookie: 'x=REMOVED' } }, '/x?code=REMOVED', 'you are REMOVED and REMOVED']);
  equal('counted as found elsewhere', everywhere.places.elsewhere, 3);
  const messages = () => recording({}, {}, { _webSocketMessages: [{ type: 'send', data: 'out' }, { type: 'receive', data: 'in' }] });
  const kept = async (options) => (await cleaned(messages(), options)).entry._webSocketMessages.map((item) => item.data);
  equal('messages by direction', [await kept({ requestBodies: true }), await kept({ responseBodies: true }), (await openHar(messages())).secrets.bodies.messages], [['REMOVED', 'in'], ['out', 'REMOVED'], 2]);
  const parameters = await cleaned(recording({ method: 'POST', queryString: [{ name: 'code', value: 'a b' }, { name: 'q', value: 'a+b & c' }, { name: 'n', value: 5 }], postData: { mimeType: 'multipart/form-data', params: [{ name: 'password', value: 'x' }, { name: 'file', fileName: 'a.txt', value: 'hello' }] } }));
  equal('lists of parameters', [parameters.entry.request.queryString.map((item) => item.value), parameters.entry.request.postData.params.map((item) => item.value)], [['REMOVED', 'a+b & c', 5], ['REMOVED', 'hello']]);
  equal('short and common values are not hunted', (await cleaned(recording({ headers: [{ name: 'Cookie', value: 'lang=en; ok=true; when=2026-12-29T10:00:00.000Z' }] }, { content: { size: 1, mimeType: 'text/plain', text: 'en true' } }))).entry.response.content.text, 'en true');
  const elsewhere = async (name, value, text, more = {}) => (await cleaned(recording({ headers: [{ name, value }] }, { content: { size: 1, mimeType: 'text/plain', text, ...more } }))).entry.response.content.text;
  equal('which values are looked for elsewhere', [await elsewhere('X-Token', 'undefined', 'is undefined'), await elsewhere('X-Token', 'abcdefghijklmnopqrs', 'abcdefghijklmnopqrs'), await elsewhere('X-Token', 'abcdefghijklmnopqrst', 'abcdefghijklmnopqrst'), await elsewhere('X-Token', 'abcdef7', 'abcdef7'), await elsewhere('X-Token', 'abcdefg7', 'abcdefg7'), await elsewhere('Cookie', 'a=abcdefghij7', 'abcdefghij7'), await elsewhere('Cookie', 'a=abcdefghijk7', 'abcdefghijk7'), await elsewhere('Cookie', 'a=abcdefghijkl', 'abcdefghijkl')],
    ['is undefined', 'abcdefghijklmnopqrs', 'REMOVED', 'abcdef7', 'REMOVED', 'abcdefghij7', 'REMOVED', 'abcdefghijkl']);
  equal('found inside a body in base64', Buffer.from(await elsewhere('X-Token', 'abcdefg7', Buffer.from('it is abcdefg7.').toString('base64'), { encoding: 'base64' }), 'base64').toString(), 'it is REMOVED.');
  const notText = Buffer.concat([Buffer.from('{"token":"abc"}'), Buffer.from([0xff])]).toString('base64');
  equal('base64 that is no text stays', await answer(notText, 'application/json', { encoding: 'base64' }), notText);
  equal('dates in the file stay', (await cleaned(recording({ headers: [{ name: 'X-Token', value: '2026-12-29T10:00:00.000Z' }] }))).entry.startedDateTime, '2026-12-29T10:00:00.000Z');

  // Secrets put at random into random places and spellings, always among other data.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const word = (length, from = letters) => Array.from({ length }, () => from[below(from.length)]).join('');
  for (let round = 0; round < 400; round += 1) {
    const secret = `${word(3)}${word(6 + below(30), `${letters}-_.~+/=%&"\\ü`)}${below(10)}${word(2)}`;
    const urlSafe = encodeURIComponent(secret);
    const names = ['token', 'access_token', 'api_key', 'password', 'X-Session-Id', 'clientSecret'];
    const name = names[below(names.length)];
    const noise = () => word(4 + below(8));
    const places = [
      () => recording({ url: `https://a.example/${noise()}?a=${noise()}&${name}=${urlSafe}&b=${noise()}` }), () => recording({ headers: [{ name: 'Authorization', value: `Bearer ${secret}` }] }), () => recording({ headers: [{ name: 'X-Auth-Token', value: secret }] }),
      () => recording({ headers: [{ name: 'cookie', value: `a=${noise()}; s=${urlSafe}` }] }), () => recording({}, { cookies: [{ name: 's', value: secret, path: '/' }] }), () => recording({ postData: { mimeType: 'application/json', text: JSON.stringify({ x: noise(), [name]: secret, y: [1] }) } }),
      () => recording({ postData: { mimeType: 'application/x-www-form-urlencoded', text: `x=${noise()}&${name}=${urlSafe}` } }), () => recording({}, { content: { size: 1, mimeType: 'application/json', encoding: 'base64', text: Buffer.from(JSON.stringify({ [name]: secret })).toString('base64') } }), () => recording({ queryString: [{ name, value: secret }] })
    ];
    const document = places[below(places.length)]();
    // The same value once more, in a body that gives no hint of it.
    const forms = [secret, urlSafe, JSON.stringify(secret).slice(1, -1)];
    document.log.entries.push(recording({}, { content: { size: 1, mimeType: 'text/plain', text: `${noise()} ${forms[below(3)]} ${noise()}` } }).log.entries[0]);
    const result = await har.clean(await openHar(document));
    equal(`round ${round}: ${secret} is gone`, [leaks(result.text, secret), onlyRemoved(document, JSON.parse(result.text))], [false, null]);
  }

  // Finding many values at once gives what replacing them one after another gives.
  for (let round = 0; round < 300; round += 1) {
    const some = Array.from({ length: 1 + below(12) }, () => word(8 + below(6), 'ab'));
    let text = Array.from({ length: below(20) }, () => (below(2) ? some[below(some.length)] : word(below(9), 'abc'))).join('');
    const ours = await har.createFinder(some)(text, () => '#');
    const longest = [...new Set(some)].sort((a, b) => b.length - a.length);
    let theirs = '';
    while (text) { const found = longest.find((value) => text.startsWith(value)); theirs += found ? '#' : text[0]; text = text.slice(found ? found.length : 1); }
    equal(`many values, round ${round}`, ours, theirs);
  }

  // Describing requests.
  const one = async (...parts) => (await openHar(recording(...parts))).entries[0];
  equal('time is the sum of its phases when not given', [(await one({}, {}, { time: undefined, timings: { blocked: 1, dns: -1, connect: 30, ssl: 20, send: 1, wait: 2, receive: 3 } })).time, (await one({}, {}, { time: -1, timings: {} })).time], [37, null]);
  equal('how long the recording is', [(await openHar(recording({}, {}, { time: undefined, timings: {} }))).duration, (await openHar(recording())).duration, (await openHar(recording({}, {}, { startedDateTime: 'x' }))).duration], [0, 10, null]);
  equal('bytes over the network', [(await one({}, { headersSize: 100, bodySize: 50 })).transferred, (await one({}, { headersSize: -1, bodySize: 50 })).transferred, (await one({}, { bodySize: -1 })).transferred, (await one({}, { bodySize: 5, _transferSize: 77 })).transferred, (await one({}, { bodySize: 5 }, { _fromCache: 'disk' })).transferred], [150, 50, null, 77, 0]);
  equal('kinds', await Promise.all(['text/html; charset=x', 'text/css', 'application/javascript', 'image/svg+xml', 'font/woff2', 'video/mp4', 'application/vnd.api+json', 'text/plain'].map(async (mimeType) => (await one({}, { content: { mimeType } })).type)), ['document', 'style', 'script', 'image', 'font', 'media', 'data', 'other']);
  equal('an address taken apart', (({ scheme, host, path }) => [scheme, host, path])(await one({ url: 'HTTPS://u:p@a.example:8443/x/y;z?q=/#f' })), ['https', 'a.example:8443', '/x/y;z']);
  const issuesOf = async (...parts) => (await openHar(recording(...parts))).issues.map((issue) => issue.code);
  equal('findings', [await issuesOf({ url: 'http://a.example/' }), await issuesOf({ url: 'http://localhost:3000/' }), await issuesOf({ url: 'http://127.0.0.1/' }), await issuesOf({}, { status: 0 }), await issuesOf({}, { status: 599 }), await issuesOf({}, { status: 499 }), await issuesOf({}, { status: 400 }), await issuesOf({}, { status: 500 }), await issuesOf({}, { status: 300 }), await issuesOf({}, { status: 299 }), await issuesOf({}, { status: 304 }), await issuesOf({}, { status: 301 }), await issuesOf({}, {}, { time: 999.9 }), await issuesOf({}, {}, { time: 1000 }), await issuesOf({}, { bodySize: 1048576 }), await issuesOf({}, { bodySize: 1048575 })],
    [['insecure'], [], [], ['failed'], ['server-error'], ['client-error'], ['client-error'], ['server-error'], ['redirect'], [], [], ['redirect'], [], ['slow'], ['large'], []]);
  const page = (headers, size, mimeType = 'text/html') => ({ headers, bodySize: size, content: { size, mimeType } });
  equal('text sent without compression', [await issuesOf({}, page([], 10240)), await issuesOf({}, page([], 10239)), await issuesOf({}, page([{ name: 'Content-Encoding', value: 'br' }], 10240)), await issuesOf({}, page([], 10240, 'image/png'))], [['uncompressed'], [], [], []]);
  const twice = recording(); twice.log.entries.push(...recording().log.entries, ...recording({ method: 'POST' }).log.entries, null, 5, {});
  const both = await openHar(twice);
  equal('repeated requests and entries that are none', [both.entries.length, both.issues, both.entries.map((entry) => entry.issues)], [3, [{ level: 'info', code: 'repeated', count: 1, values: undefined }, { level: 'warning', code: 'unreadable', count: 3 }], [[], ['repeated'], []]]);

  const pairOf = async (...parts) => { const pair = recording(...parts); pair.log.entries.push(...recording(...parts).log.entries); return (await openHar(pair)).issues.map((issue) => issue.code); };
  equal('what is not a repeated request', [await pairOf(), await pairOf({}, { status: 404 }), await pairOf({}, {}, { _fromCache: 'memory' }), await pairOf({ method: 'POST' }), await pairOf({ url: '' }), await pairOf({}, {}, { _resourceType: 'websocket' })], [['repeated'], ['client-error'], [], [], [], []]);
  // What cannot be read, and what is odd but can.
  const refused = async (data) => { try { await openHar(data); return 'opened'; } catch (error) { if (!(error instanceof har.HarError)) throw error; return error.code; } };
  equal('refused files', [await refused(Buffer.alloc(0)), await refused('hello'), await refused('{"log":{"entries":['), await refused('{}'), await refused('[]'), await refused('{"log":{"entries":{}}}'), await refused('null'), await refused('{"log":null}'), await refused('\ufeff{"log":{"entries":[]}}'), await refused(`${'['.repeat(100)}`)], ['empty', 'not-json', 'damaged', 'not-har', 'not-har', 'not-har', 'not-har', 'not-har', 'opened', 'damaged']);
  equal('stopped', [await har.open(file(JSON.stringify(recording())), { keepGoing: () => false })], [null]);
  const kinds = [null, 5, 'x', true, [], {}, [null], [[]], { value: 5 }, -1, '\ud800', '__proto__'];
  for (let round = 0; round < 3000; round += 1) {
    // Any value in any place, with a secret elsewhere that must still go.
    const document = recording({ headers: [{ name: 'Cookie', value: 'sid=Always-Gone-123' }], url: 'https://a.example/?q=1' }, { content: { size: 1, mimeType: 'application/json', text: '{"a":"b"}' } });
    const spots = []; const visit = (node) => { for (const key of Object.keys(node)) { spots.push([node, key]); if (node[key] && typeof node[key] === 'object') visit(node[key]); } };
    visit(document.log.entries[0]);
    const targets = spots.filter(([node, key]) => !(node.name === 'Cookie') && !['headers', 'request', '0'].includes(key));
    for (let change = 1 + below(3); change > 0; change -= 1) { const [node, key] = targets[below(targets.length)]; node[key] = kinds[below(kinds.length)]; }
    const text = JSON.stringify(document).replace(/"__proto__"/g, () => (below(2) ? '"__proto__"' : '"x"'));
    const result = await har.clean(await openHar(text));
    equal(`odd value, round ${round}`, [result.text.includes('Always-Gone-123'), onlyRemoved(JSON.parse(text), JSON.parse(result.text))], [false, null]);
  }
  const named = await har.clean(await openHar('{"log":{"entries":[{"request":{"url":"/?token=abc","__proto__":{"token":"zzz"}}}]}}'));
  equal('a field named __proto__', named.text.replace(/\s/g, ''), '{"log":{"entries":[{"request":{"url":"/?token=REMOVED","__proto__":{"token":"REMOVED"}}}]}}');

  // Files made to hold the page: each is dealt with quickly.
  const long = 400000;
  for (const [name, document] of Object.entries({
    'many quotes': recording({}, { content: { mimeType: 'application/json', text: '"\\'.repeat(long) } }), 'open strings': recording({}, { content: { mimeType: 'application/json', text: `{"token":"${'\\"a\\":'.repeat(long)}` } }), 'first letters of a token': recording({}, { content: { mimeType: 'text/plain', text: 'eyJ'.repeat(long) } }),
    'one long value': recording({}, { content: { mimeType: 'application/json', text: JSON.stringify({ token: 'x'.repeat(2e7), y: `eyJ${'a'.repeat(2e7)}` }) } }), 'spaces': recording({}, { content: { mimeType: 'multipart/x', text: `"a"${' '.repeat(long)}"b"${' '.repeat(long)}${'\n--'.repeat(long)}` } }), 'tags': recording({}, { content: { mimeType: 'text/html', text: '<input <a:b '.repeat(long) } }),
    'addresses': recording({ url: `https://${'@;=?#&'.repeat(long)}` }), 'addresses in addresses': recording({ url: `/?a=${encodeURIComponent('/?a='.repeat(100000))}` }), 'values alike': recording({ headers: [{ name: 'Cookie', value: Array.from({ length: 3000 }, (_, n) => `a=aaaaaaaaaaaa${'a'.repeat(n % 300)}1`).join(';') }] }, { content: { mimeType: 'text/plain', text: 'a'.repeat(300000) } }),
    'dots': recording({}, { content: { mimeType: 'text/plain', text: `eyJaaaaaaaa.aaaaaaaa${'.a'.repeat(long)}` } })
  })) {
    const started = Date.now();
    await har.clean(await openHar(document));
    const took = Date.now() - started;
    equal(`${name}: in time`, took < 6000 || took, true);
    if (process.env.ANALYSIS_TIMES) console.log(name, took);
  }
  let nested = '{"log":{"entries":[],"x":'; nested += `${'['.repeat(200000)}${']'.repeat(200000)}}}`;
  const deep = await openHar(nested);
  let code = 'cleaned'; try { await har.clean(deep); } catch (error) { code = error.code; }
  equal('nested too deep to write again', ['too-deep', 'cleaned'].includes(code), true);
  equal('an address for a report', har.cleanAddress('https://a.example/?q=1&token=x'), 'https://a.example/?q=1&token=REMOVED');
});

/* Secrets under the many names people give them, in every place a recording has. Each goes from the whole
   copy, in any spelling, and nothing but secrets does. Keys are joined here, so that none stands in this file. */
await run('har-secrets', async () => {
  const V = ['Kx7Qm2Vb', '9Tz4Wp8L'].join('');
  const E = encodeURIComponent;
  const asked = (text, mimeType = 'application/json', more = {}) => recording({ method: 'POST', postData: { mimeType, text, ...more } });
  const answered = (text, mimeType = 'application/json') => recording({}, { content: { size: text.length, mimeType, text } });
  const socket = (data, type = 'receive') => recording({}, {}, { _webSocketMessages: [{ type, data }] });
  const gone = async (name, document, secret = V) => {
    equal(`${name}: the secret is in the recording`, leaks(JSON.stringify(document), secret), true);
    const { text } = await har.clean(await openHar(document));
    equal(name, [leaks(text, secret), onlyRemoved(JSON.parse(JSON.stringify(document)), JSON.parse(text))], [false, null]);
  };
  const stays = async (name, document) => equal(`${name} stays`, JSON.parse((await har.clean(await openHar(document))).text), document);

  // Headers.
  for (const name of ['X-Auth-Key', 'X-Auth', 'X-Session', 'X-Session-Key', 'X-User-Key', 'X-Master-Key', 'X-Functions-Key', 'X-Parse-Master-Key', 'X-Encryption-Key', 'X-Appwrite-Key', 'X-Key', 'X-Api-Key', 'X-Amz-Server-Side-Encryption-Customer-Key', 'X-Access-Code', 'X-OTP', 'X-Pin', 'X-Sid', 'X-Client-Key', 'X-Authentication', 'Authentication', 'Session-Key', 'Master-Key', 'Private-Token', 'X-Vault-Token', 'X-Hasura-Admin-Secret', 'X-Password']) {
    for (const spelled of [name, name.toLowerCase(), name.toUpperCase()]) {
      await gone(`request header ${spelled}`, recording({ headers: [{ name: spelled, value: V }] }));
      await gone(`response header ${spelled}`, recording({}, { headers: [{ name: spelled, value: V }] }));
    }
    await gone(`own field ${name}`, recording({}, {}, { _headers: { [name]: V } }));
  }
  for (const [name, value] of [['X-Cache-Key', 'home/12345'], ['x-cache-key', 'a1b2c3d4e5'], ['X-Cdn-Cache-Key', 'a1b2c3d4'], ['X-Idempotency-Key', 'abc12345'], ['Idempotency-Key', 'abc12345'], ['X-Surrogate-Key', 'p1 p2'], ['Surrogate-Key', 'p1 p2'], ['X-Keyboard', 'q1234567'], ['X-Request-Id', 'a1b2c3d4'], ['X-Author', 'mira1234'], ['X-Session-Count', '12345678'], ['Sec-WebSocket-Key', 'dGhlIHNhbXBsZQ=='], ['X-RateLimit-Limit-Tokens', '90000'], ['X-Monkey', 'b4nana'], ['Access-Control-Allow-Headers', 'x-auth-key, x-session']]) {
    await stays(`header ${name}`, recording({ headers: [{ name, value }] }, { headers: [{ name, value }] }));
  }

  // Names of fields.
  const NAMES = ['sifre', 'şifre', 'ŞİFRE', 'Şifre', 's\u0327ifre', 'yeniSifre', 'yeni_şifre', 'sifreTekrar', 'kullaniciSifresi', 'parola', 'yeniParola', 'passwort', 'neuesPasswort', 'kennwort', 'contraseña', 'contrasena', 'nuevaContraseña', 'clave', 'senha', 'novaSenha', 'motDePasse', 'mdp', 'wachtwoord', 'hasło', 'heslo', 'lösenord', 'пароль', '密码', 'パスワード', '비밀번호',
    'encryptionKey', 'encryption_key', 'signingKey', 'sessionKey', 'masterKey', 'userKey', 'functionsKey', 'recoveryCode', 'recovery-code', 'backupCode', 'mfaCode', 'twoFactorCode', 'otpCode', 'smsCode', 'securityCode', 'securityAnswer', 'recoveryKey', 'pinCode', 'authKey', 'accountKey', 'client_secret', 'password', 'password2', 'passwordConfirm', 'accessTokenV2'];
  const latin = (name) => [...name].map((letter) => (letter.charCodeAt(0) < 128 ? letter : `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)).join('');
  for (const name of NAMES) {
    const json = JSON.stringify({ a: 1, [name]: V, b: 'x' });
    const escaped = json.replace(/[^\x20-\x7e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`);
    for (const [place, document] of Object.entries({
      'JSON sent': asked(json), 'JSON received': answered(json), 'JSON in ASCII': asked(escaped), 'JSON in JSON': answered(JSON.stringify({ body: json })), 'JSON in ASCII in JSON': answered(JSON.stringify({ body: escaped })),
      form: asked(`a=1&${E(name)}=${V}&b=2`, 'application/x-www-form-urlencoded'), address: recording({ url: `https://a.example/x?${E(name)}=${V}&b=1` }), 'address after #': recording({ url: `https://a.example/x#${E(name)}=${V}&b=1` }), 'address as it is typed': recording({ url: `https://a.example/x?a=1&${name}=${V}` }),
      'address in a body': answered(JSON.stringify({ next: `https://a.example/x?${E(name)}=${V}` })), queryString: recording({ queryString: [{ name, value: V }] }), params: recording({ postData: { mimeType: 'multipart/form-data', params: [{ name, value: V }] } }),
      multipart: asked(`--b\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${V}\r\n--b--`, 'multipart/form-data; boundary=b'), input: answered(`<input name="${name}" value="${V}">`, 'text/html'), 'message received': socket(json), 'message sent': socket(json, 'send'),
      list: answered(JSON.stringify({ a: [1], [name]: [V, `${V}b`], c: ['x'] })), 'open list': answered(`{"${name}": [ "x1" , "${V}`),
      ...(/^[\p{L}_]+$/u.test(name) ? { XML: asked(`<a><${name}>${V}</${name}></a>`, 'text/xml'), script: answered(`var ${name} = "${V}";`, 'text/html') } : {})
    })) await gone(`${name}, ${place}`, document);
  }
  for (const name of ['contraseña', 'şifre']) await gone(`${name}, a form in an older encoding`, asked(`a=1&${name === 'şifre' ? '%FEifre' : latin(name)}=${V}`, 'application/x-www-form-urlencoded'));
  for (const name of ['mfaCode', 'recoveryCode', 'smsCode', 'otp', 'sifre', 'password']) equal(`${name}, a number`, (await cleaned(answered(`{"a":1,"${name}":48213377,"b":2}`))).entry.response.content.text, `{"a":1,"${name}":"REMOVED","b":2}`);
  for (const [name, value] of Object.entries({ token_type: 'Bearer', max_tokens: 4096, total_tokens: '4096x', prompt_tokens: 17, passwordStrength: 'strong1', passwordHint: 'dog name', sifreleme: 'AES-256', sifrelemeTuru: 'AES-GCM', keyboard: 'qwerty-tr1', monkey: 'banana1', userKeyboard: 'tr-q1', author: 'mira k1', passenger: 'mira k1', compass: 'north1', tokenizer: 'bpe-100k', secretary: 'mira k1', primaryKey: 'id_1234567', sortKey: 'date_12345', cacheKey: 'home_12345', publicKey: 'BFq1Kx7Qm2Vb9T', code: 'ERR_12345', hasLocation: 'yes, 1', storageKey: 'toolkit-theme-v1', expiresIn: '3600s1' })) {
    await stays(`field ${name}`, answered(JSON.stringify({ [name]: value })));
    await stays(`field ${name} sent`, asked(JSON.stringify({ [name]: value })));
  }

  // Keys in the path of an address.
  const K = ['AAHkx7Qm2Vb9Tz4', 'Wp8LdFgHjKlQwErTyUi0'].join('');
  const small = K.toLowerCase();
  const id = '1'.repeat(18);
  for (const [name, url, key] of [
    ['Telegram', `https://api.telegram.org/bot123456789:${K}/sendMessage`, K], ['Telegram, a file', `https://api.telegram.org/file/bot123456789:${K}/photos/a.jpg`, K], ['Slack', `https://hooks.slack.com/services/T0AB12CD3/B0AB12CD3/${K}`, K], ['Slack, a workflow', `https://hooks.slack.com/workflows/T0AB12CD3/A0AB12CD3/123456/${K}`, K], ['Slack, a trigger', `https://hooks.slack.com/triggers/T0AB12CD3/123456/${K}`, K],
    ['Discord', `https://discord.com/api/webhooks/${id}/${K}`, K], ['Discord, a version', `https://discord.com/api/v10/webhooks/${id}/${K}/messages/1`, K], ['Discord, the old name', `https://discordapp.com/api/webhooks/${id}/${K}`, K], ['Discord, canary', `https://canary.discord.com/api/webhooks/${id}/${K}?wait=true`, K],
    ['Teams', `https://acme.webhook.office.com/webhookb2/11-22@33/IncomingWebhook/${K}/44-55`, K], ['Zapier', `https://hooks.zapier.com/hooks/catch/1234567/${small}/`, small], ['Make', `https://hook.eu1.make.com/${small}`, small], ['IFTTT', `https://maker.ifttt.com/trigger/ev/with/key/${K}`, K]
  ]) {
    const { host, pathname, search } = new URL(url);
    for (const [place, document] of Object.entries({
      request: recording({ url }), ':path': recording({ headers: [{ name: ':authority', value: host }, { name: ':path', value: pathname + search }], ...(name === 'Make' ? { url } : {}) }), Referer: recording({ headers: [{ name: 'Referer', value: url }] }), redirect: recording({}, { redirectURL: url }), initiator: recording({}, {}, { _initiator: { type: 'script', url } }),
      'in an address': recording({ url: `https://a.example/?next=${E(url)}` }), 'in text': answered(`see ${url} now`, 'text/plain'), 'in JSON': answered(JSON.stringify({ url })), 'in JSON with \\/': answered(JSON.stringify({ url }).replace(/\//g, '\\/')), 'in a form': asked(`url=${E(url)}&b=1`, 'application/x-www-form-urlencoded'), 'in a message': socket(url)
    })) await gone(`${name}, ${place}`, document, key);
  }
  for (const url of ['https://a.example/bot/list', 'https://a.example/robots/12345', 'https://api.example/webhooks/123/events', 'https://a.example/services/web/design-and-development', 'https://a.example/hooks/use-state', 'https://www.make.com/en/integrations', 'https://github.com/a/b/commit/0123456789abcdef0123456789abcdef01234567']) await stays(url, recording({ url }));
  equal('what is left of such an address', har.cleanAddress(`https://discord.com/api/webhooks/${id}/${K}?wait=true`), `https://discord.com/api/webhooks/${id}/REMOVED?wait=true`);

  // The shortest key and number of each service, and one letter less.
  const X = (length) => 'aB3xK9'.repeat(9).slice(0, length);
  for (const [name, before, shortest, less] of [
    ['Telegram', '/bot12345:', X(20), X(19)], ['Discord', `/webhooks/${'1'.repeat(15)}/`, X(20), X(19)], ['Slack', '/services/TA0000/BA0000/', X(12), X(11)], ['Slack workflow', '/workflows/TA0000/123/', X(12), X(11)], ['Slack trigger', '/triggers/EZ9999/A09/1Z9/123/', X(12), X(11)],
    ['Teams', '/IncomingWebhook/', X(16), X(15)], ['Zapier', '/hooks/catch/123/', X(5), X(4)], ['Zapier, standard', '/hooks/standard/123/', X(5), X(4)], ['IFTTT', '/with/key/', X(10), X(9)], ['Make', '.make.com/', `${'a1'.repeat(11)}09`, `${'a1'.repeat(11)}0`], ['Integromat', '.integromat.com/', `${'z9'.repeat(12)}`, `${'z9'.repeat(11)}z`]
  ]) equal(`${name}, where a key begins`, [har.cleanAddress(`https://a${before}${shortest}`), har.cleanAddress(`https://a${before}${less}`)], [`https://a${before}REMOVED`, `https://a${before}${less}`]);
  for (const [name, path] of [['Telegram', `/bot1234:${X(20)}`], ['Discord', `/webhooks/${'1'.repeat(14)}/${X(20)}`], ['Slack', `/services/TA000/BA0000/${X(12)}`], ['Slack', `/services/TA0000/BA000/${X(12)}`], ['Slack workflow', `/workflows/TA000/123/${X(12)}`], ['Slack workflow', `/workflows/TA0000/12/${X(12)}`], ['Zapier', `/hooks/catch/12/${X(5)}`], ['Make', `.make.com/${'a1'.repeat(12)}-of-things`]]) equal(`${name}, numbers too short: ${path}`, har.cleanAddress(`https://a${path}`), `https://a${path}`);
  equal('every part of a Teams address', har.cleanAddress(`https://a/IncomingWebhook/${X(32)}/${X(36)}/${X(8)}?a=1`), 'https://a/IncomingWebhook/REMOVED?a=1');
  const sentence = (length) => 'enter your new password again and confirm your password'.padEnd(length, '.');
  equal('how long the words of a page may be', await Promise.all([60, 61].map(async (length) => (await cleaned(answered(JSON.stringify({ password: sentence(length) })))).entry.response.content.text.includes('REMOVED'))), [false, true]);

  // Short values of an answer.
  for (const [name, value] of [['client_secret', 'qwvbzkfjrmxlpdh'], ['password', 'kirmiziKediUcuyor'], ['password', 'correct horse 77'], ['password', 'mavi balina'], ['token', 'abcdefgh'], ['api_key', 'qwertyuiop'], ['access_token', 'some words here'], ['secret', 'secret of mine'], ['sifre', 'kedi kopek'], ['password', 'Password1'], ['password', 'my old dog'], ['password', 'password of rex'], ['password', 'show me again'], ['pin', 'abcd efgh']]) {
    for (const [place, document] of Object.entries({ JSON: answered(JSON.stringify({ [name]: value })), 'JSON in JSON': answered(JSON.stringify({ b: JSON.stringify({ [name]: value }) })), XML: answered(`<a><${name}>${value}</${name}></a>`, 'text/xml'), message: socket(JSON.stringify({ [name]: value })), list: answered(JSON.stringify({ [name]: [value] })) })) await gone(`${name} "${value}", ${place}`, document, value);
    const twice = answered(JSON.stringify({ [name]: value }));
    twice.log.entries.push(answered(`it is ${value}.`, 'text/plain').log.entries[0]);
    await gone(`${name} "${value}", said again elsewhere`, twice, value);
  }
  for (const [name, value] of [['password', 'Password'], ['password', 'Your password'], ['password', 'Enter your password'], ['password', 'Forgot your password?'], ['password', 'is required'], ['password', 'Passwords do not match'], ['password', 'Şifreniz'], ['sifre', 'Şifre'], ['şifre', 'Yeni şifre'], ['parola', 'Parolanızı girin'], ['passwort', 'Passwort eingeben'], ['contraseña', 'Contraseña'], ['clave', 'Clave'], ['password', 'Пароль'], ['token', 'token'], ['accessToken', 'access_token'], ['credentials', 'include'], ['Please enter a JWT token', 'Bitte ein Token eingeben'], ['password', ''], ['token', 'null'], ['password', 'password']]) {
    await stays(`"${name}": "${value}"`, answered(JSON.stringify({ [name]: value })));
  }

  // A key for one use in a path is pointed out, and stays.
  const warned = async (path, type = 'text/html') => (await openHar(recording({ url: `https://a.example${path}` }, { content: { size: 1, mimeType: type } }))).issues.map((issue) => `${issue.level} ${issue.code}`).join();
  const yes = 'warning key-in-path';
  const once = ['3kT9xQ7m', 'Vb2Zp5Wd'].join('');
  for (const [path, wanted, type] of [
    [`/reset-password/${once}`, yes], [`/reset-password/${once}?a=1`, yes], [`/reset-password/${once}/`, yes], [`/tr/sifre-sifirla/${once}`, yes], [`/parola-yenile/${once}`, yes], [`/invite/${once}`, yes], [`/verify/email/x`, ''], [`/api/verify/${once}`, yes, 'application/json'], [`/magic/${'a1'.repeat(8)}`, yes], [`/magic/${'a1'.repeat(7)}a`, ''], ['/reset-password/how-to-reset-it-safely', ''], [`/reset-password/${'1'.repeat(20)}`, ''], ['/reset-password/6f9619ff-8b86-4d01-b42d-00cf4fc964ff', yes],
    [`/x/${once}${once}`, yes], [`/x/${once}${once.slice(1)}`, ''], [`/x/${'a1'.repeat(20)}`, ''], ['/orders/6f9619ff-8b86-4d01-b42d-00cf4fc964ff', ''], [`/${once}${once}/a.js`, '', 'text/javascript'], [`/${once}${once}`, '', 'image/png'], ['/', ''], ['/articles/2026/12/a-long-name-of-an-article-about-things', ''], [`/bot123456789:${K}/getMe`, '', 'application/json'], [`/x/${E(`${once}=`)}${once}`, yes]
  ]) equal(`warning for ${path} ${type || ''}`, await warned(path, type), wanted);
  await stays('a key for one use', recording({ url: `https://a.example/reset-password/${once}` }));

  // Values of many megabytes in the new places.
  for (const [name, document] of Object.entries({
    'a long key in a path': recording({ url: `https://a.example/webhooks/${id}/${'aB3'.repeat(4e6)}` }), 'a path of parts': recording({ url: `https://a.example/IncomingWebhook/${'aB3aB3aB3aB3aB3aB3/'.repeat(4e5)}` }), 'beginnings of paths': answered('/services/T00000/bot12345:/webhooks/workflows/T00000/'.repeat(1e5), 'text/plain'), 'long names': answered(`{"${'ş'.repeat(2e6)}":"x"}`),
    'a list without an end': answered(`{"token":[${'"abcdefgh1",'.repeat(4e5)}`), 'escapes': answered(`{"${'\\u015f'.repeat(4e5)}":"x"}`), 'words of a page': answered(JSON.stringify({ password: 'password '.repeat(1e6) })), 'slashes': recording({ url: `https://a.example${'/reset'.repeat(4e5)}` })
  })) {
    const started = Date.now();
    await har.clean(await openHar(document));
    const took = Date.now() - started;
    equal(`${name}: in time`, took < 6000 || took, true);
    if (process.env.ANALYSIS_TIMES) console.log(name, took);
  }
});

/* ---------- HTTP messages ---------- */

const told = (a, b) => { const result = http.compare(http.parse(a), http.parse(b)); return result.changes.map(({ part, kind, code, name, a: one, b: two }) => [part, kind, code, name, one, two].map((item) => (item === null ? '-' : item)).join('|')); };
const realOf = (a, b) => http.compare(http.parse(a), http.parse(b)).counts.real;

await run('http', async () => {
  const kinds = (one, two) => http.compare(http.parse(one), http.parse(two)).changes.map((change) => `${change.kind} ${change.code}`);
  equal('separators inside quoted strings', [kinds('If-Match: "1, 2", "b"', 'If-Match: "b", "1, 2"'), kinds('If-Match: "1\\", 2", "b"', 'If-Match: "b", "1\\", 2"'), kinds('If-Match: "1, 2", "b"', 'If-Match: "2, 1", "b"')].map((list) => list.join()), ['form spelling', 'form spelling', 'real changed']);
  // Node's own HTTP parser reads the same bytes.
  const received = [];
  const server = createServer((request, response) => { const parts = []; request.on('data', (part) => parts.push(part)).on('end', () => { received.push({ method: request.method, target: request.url, raw: request.rawHeaders, body: Buffer.concat(parts).toString() }); response.end(); }); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const names = ['Accept', 'X-One', 'x-two', 'X_Three', 'Content-Language', 'Via'];
  const values = ['a', 'a, b', 'text/html;q=0.5', '"quoted, text"', 'x: y', '', 'caf\u00e9'.normalize('NFD').replace(/[^ -~]/g, ''), '  spaced  ', '\ttab\t'];
  const pick = (list) => list[below(list.length)];
  for (let round = 0; round < 150; round += 1) {
    const body = pick(['', 'hello', '{"a": 1}', 'one\r\ntwo\r\n', 'x'.repeat(below(300))]);
    const chunked = below(3) === 0;
    let sent = body;
    if (chunked) { sent = ''; for (let at = 0; at < body.length;) { const length = 1 + below(40); const part = body.slice(at, at + length); sent += `${part.length.toString(16)}${below(4) ? '' : ';ext=1'}\r\n${part}\r\n`; at += length; } sent += '0\r\n\r\n'; }
    const lines = [`${pick(['GET', 'POST', 'DELETE', 'PATCH'])} ${pick(['/', '/a/b?c=d&e', '*', '/%7Euser'])} HTTP/1.1`, 'Host: a.example', ...Array.from({ length: below(6) }, () => `${pick(names)}:${pick([' ', '', '  '])}${pick(values)}`), chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${body.length}`, 'Connection: close'];
    const text = `${lines.join('\r\n')}\r\n\r\n${sent}`;
    const before = received.length;
    await new Promise((resolve) => { const socket = connect(server.address().port, '127.0.0.1', () => socket.end(text)); socket.on('close', resolve).on('error', resolve).resume(); });
    if (received.length === before) continue;
    const theirs = received.at(-1);
    const ours = http.parse(text);
    equal(`request ${round}`, [ours.method, ours.target, ours.headers.flatMap(({ name, value }) => [name, value]), ours.body, ours.notes.filter(({ code }) => code !== 'chunked')], [theirs.method, theirs.target, theirs.raw, theirs.body, []]);
    equal(`request ${round} against itself`, http.compare(ours, http.parse(text)).changes, []);
  }
  server.close();
  equal('the parser had something to compare', received.length > 130, true);

  // First lines and copies without one.
  const read = (text) => { const { kind, method, target, version, status, reason, headers, body, notes } = http.parse(text); return [kind, method ?? status, target ?? reason, version, headers.map(({ name, value }) => `${name}=${value}`).join(), body, notes.map(({ code, line, name }) => [code, line, name].filter((item) => item !== undefined && item !== 0).join(':')).join()]; };
  equal('responses', [read('HTTP/1.1 404 Not Found\r\nA: b\r\n\r\nx'), read('HTTP/2 200\na: b'), read('http/1.0 200 ok  \n\n')], [['response', 404, 'Not Found', 'HTTP/1.1', 'A=b', 'x', ''], ['response', 200, '', 'HTTP/2', 'a=b', '', ''], ['response', 200, 'ok', 'HTTP/1.0', '', '', '']]);
  equal('requests', [read('\n\nGET /a b HTTP/1.1\nHost: x\n'), read('GET /x\nA: b'), read('GET https://a.example/ HTTP/1.1\nHost: x')], [['request', 'GET', '/a b', 'HTTP/1.1', 'Host=x', '', 'target-space:3'], ['request', 'GET', '/x', null, 'A=b', '', ''], ['request', 'GET', 'https://a.example/', 'HTTP/1.1', 'Host=x', '', '']]);
  equal('only headers', [read('Accept: a\nB: c'), read(':method: GET\n:path: /x?y\n:scheme: https\n:authority: a.example\naccept: b'), read(':status: 204\nserver: x')], [['headers', null, null, null, 'Accept=a,B=c', '', ''], ['request', 'GET', '/x?y', null, 'Host=a.example,accept=b', '', ''], ['response', 204, '', null, 'server=x', '', '']]);
  equal('nothing to read', [http.parse(''), http.parse(' \n\r\n'), http.parse('just words'), http.parse('two words\nmore')], [null, null, null, null]);
  equal('a response before the response', read('HTTP/1.1 100 Continue\n\nHTTP/1.1 200 Connection established\n\nHTTP/1.1 201 Created\nA: b\n\nx'), ['response', 201, 'Created', 'HTTP/1.1', 'A=b', 'x', 'interim:100 Continue,interim:200 Connection established']);
  equal('switching protocols is the response itself', read('HTTP/1.1 101 Switching Protocols\n\nHTTP/1.1 200 OK\n\n')[1], 101);
  equal('notes on the whole message have no line', http.parse('HTTP/1.1 200 OK\nTransfer-Encoding: chunked\n\n1\na\n0\n\n').notes, [{ code: 'chunked', line: 0, name: undefined }]);
  equal('notes', [
    'GET / HTTP/1.1', 'GET / HTTP/1.1\nHost: a\nHost: a', 'POST / HTTP/1.1\nHost: a\nContent-Length: 3\nContent-Length: 4\n\nabc', 'POST / HTTP/1.1\nHost: a\nContent-Length: 3\nTransfer-Encoding: chunked\n\nabc', 'POST / HTTP/1.1\nHost: a\nContent-Length: 9\n\nabc', 'POST / HTTP/1.1\nHost: a\nContent-Length: x\n\nabc',
    'GET / HTTP/1.1\nHost: a\nA : b', 'GET / HTTP/1.1\nHost: a\n  more', 'GET / HTTP/1.1\nHost: a\nnonsense', 'GET / HTTP/1.1\nHost: a\nB@d: x', 'GET / HTTP/1.1\nHost: a\nA: x\u0001y', 'GET / HTTP/x\nHost: a', 'HTTP/1.1 200 OK\nA: b\n\nHTTP/1.1 404 Not Found\n\n'
  ].map((text) => read(text)[6]), ['no-host', 'two-hosts', 'two-lengths:3, 4', 'length-and-chunked', 'length-mismatch:9 / 3', 'bad-length:x', 'name-space:3:A', 'folded:3:Host', 'no-colon:3:nonsense', 'bad-name:3:B@d', 'control:3:A', 'version:1:HTTP/x', 'more-messages:4']);
  equal('lengths that fit one reading of the line breaks', ['a\nb', 'a\nb\n', 'a\r\nb', '\u00fc'].map((body, index) => read(`HTTP/1.1 200 OK\nContent-Length: ${[4, 3, 4, 2][index]}\n\n${body}`)[6]), ['', '', '', '']);
  equal('chunks that do not fit are left alone', [read('HTTP/1.1 200 OK\nTransfer-Encoding: chunked\n\n5\nabc\n0\n\n')[5], read('HTTP/1.1 200 OK\nTransfer-Encoding: chunked\n\nalready joined')[5], read('HTTP/1.1 200 OK\nTransfer-Encoding: chunked\n\n2\n\u00fc\n1;x=y\na\n0\n\n')[5]], ['5\nabc\n0\n\n', 'already joined', '\u00fca']);

  // The kind of each difference. A wrong "form" would hide a change; a wrong "real" would cry wolf.
  const H = (header) => `GET / HTTP/1.1\nHost: a\n${header}`;
  for (const [a, b, wanted] of [
    ['X-A: 1', 'x-a: 1', ['headers|form|name-case|-|X-A|x-a']], ['X-A: 1\nX-B: 2', 'X-B: 2\nX-A: 1', ['headers|form|order|-|-|-']], ['X-A: a, b', 'X-A: a\nX-A: b', ['headers|form|joined|X-A|a, b|a\nb']], ['X-A: a\nX-A: b', 'X-A: b\nX-A: a', ['headers|real|changed|X-A|a\nb|b\na']],
    ['X-A: a,b', 'X-A: a, b', ['headers|real|changed|X-A|a,b|a, b']], ['Vary: A,b', 'Vary: B, a', ['headers|form|spelling|Vary|A,b|B, a']], ['Cache-Control: no-cache, MAX-AGE=0', 'Cache-Control: max-age=0,no-cache', ['headers|form|spelling|Cache-Control|no-cache, MAX-AGE=0|max-age=0,no-cache']], ['Cache-Control: max-age=0', 'Cache-Control: max-age=1', ['headers|real|changed|Cache-Control|max-age=0|max-age=1']],
    ['Via: a, b', 'Via: b, a', ['headers|real|changed|Via|a, b|b, a']], ['Accept: a/b;q=1, c/d', 'Accept: a/b; q=1,c/d', ['headers|form|spelling|Accept|a/b;q=1, c/d|a/b; q=1,c/d']], ['Accept: a/b, c/d', 'Accept: c/d, a/b', ['headers|real|changed|Accept|a/b, c/d|c/d, a/b']],
    ['Content-Type: Text/HTML; Charset="UTF-8"', 'Content-Type: text/html;charset=utf-8', ['headers|form|spelling|Content-Type|Text/HTML; Charset="UTF-8"|text/html;charset=utf-8']], ['Content-Type: text/html', 'Content-Type: text/html;charset=utf-8', ['headers|real|changed|Content-Type|text/html|text/html;charset=utf-8']], ['Content-Type: a/b; V=X', 'Content-Type: a/b; v=x', ['headers|real|changed|Content-Type|a/b; V=X|a/b; v=x']],
    ['ETag: W/"a"', 'ETag: "a"', ['headers|real|changed|ETag|W/"a"|"a"']], ['Authorization: Bearer a', 'Authorization: Bearer A', ['headers|real|changed|Authorization|Bearer a|Bearer A']], ['X-Request-Id: 1', 'X-Request-Id: 2', ['headers|varies|changed|X-Request-Id|1|2']], ['X-A: 1', 'X-B: 1', ['headers|real|removed|X-A|1|-', 'headers|real|added|X-B|-|1']], ['Date: 1', 'X: 1', ['headers|varies|removed|Date|1|-', 'headers|real|added|X|-|1']],
    ['Connection: keep-alive', 'X: 1', ['headers|form|framing|Connection|keep-alive|-', 'headers|real|added|X|-|1']], ['Content-Length: 5', 'Content-Length: 6', ['headers|real|changed|Content-Length|5|6']], ['Strict-Transport-Security: max-age=1; includeSubDomains', 'Strict-Transport-Security: includesubdomains;max-age=1', ['headers|form|spelling|Strict-Transport-Security|max-age=1; includeSubDomains|includesubdomains;max-age=1']],
    ['Cookie: a=1; b=2', 'Cookie: b=2; a=1', ['cookie|form|order|-|-|-']], ['Cookie: a=1; b=2', 'Cookie: a=1\nCookie: b=2', []], ['Cookie: a=1; b=2', 'Cookie: a=2; c=2', ['cookie|real|changed|a|1|2', 'cookie|real|removed|b|2|-', 'cookie|real|added|c|-|2']], ['Cookie: A=1', 'Cookie: a=1', ['cookie|real|removed|A|1|-', 'cookie|real|added|a|-|1']],
    ['Set-Cookie: a=1; Path=/; Secure', 'Set-Cookie: a=1; secure; path=/', ['set-cookie|form|spelling|a|a=1; Path=/; Secure|a=1; secure; path=/']], ['Set-Cookie: a=1; Path=/A', 'Set-Cookie: a=1; Path=/a', ['set-cookie|real|attributes|a|a=1; Path=/A|a=1; Path=/a']], ['Set-Cookie: a=1', 'Set-Cookie: a=2', ['set-cookie|real|cookie-value|a|a=1|a=2']], ['Set-Cookie: a=1; Secure', 'Set-Cookie: a=2', ['set-cookie|real|changed|a|a=1; Secure|a=2']], ['Set-Cookie: a=1\nSet-Cookie: b=1', 'Set-Cookie: b=1', ['set-cookie|real|removed|a|a=1|-']], ['Set-Cookie: a=1; SameSite=Lax', 'Set-Cookie: a=1; samesite=lax', ['set-cookie|form|spelling|a|a=1; SameSite=Lax|a=1; samesite=lax']]
  ]) {
    equal(`${a} / ${b}`, told(H(a), H(b)), wanted);
    const { counts } = http.compare(http.parse(H(a)), http.parse(H(b)));
    equal(`${a} / ${b}: counts`, counts, Object.fromEntries(['real', 'varies', 'form'].map((kind) => [kind, wanted.filter((item) => item.split('|')[1] === kind).length])));
  }
  const L = (line) => `${line} HTTP/1.1\nHost: a.example`;
  for (const [a, b, wanted] of [
    ['GET /a?x=1&y=2', 'GET /a?y=2&x=1', ['query|form|order|-|-|-']], ['GET /a?x=1&x=2', 'GET /a?x=2&x=1', ['query|real|changed|x|1|2', 'query|real|changed|x|2|1']], ['GET /~a?q=%7e', 'GET /%7Ea?q=~', ['start|form|path|-|/~a|/%7Ea', 'query|form|encoding|q|%7e|~']], ['GET /a%2fb', 'GET /a/b', ['start|real|path|-|/a%2fb|/a/b']], ['GET /a%2fb', 'GET /a%2Fb', ['start|form|path|-|/a%2fb|/a%2Fb']],
    ['GET /a?q=a+b', 'GET /a?q=a%20b', ['query|real|changed|q|a+b|a%20b']], ['GET /a', 'POST /a', ['start|real|method|-|GET|POST']], ['GET /a', 'get /a', ['start|real|method|-|GET|get']], ['GET /a?x', 'GET /a', ['query|real|removed|x||-']], ['GET http://A.example/a', 'GET /a', ['start|form|target-host|-|http://A.example/a|/a']], ['GET http://b.example/a', 'GET /a', ['start|real|target-host|-|http://b.example/a|/a']], ['GET /a#x', 'GET /a', []]
  ]) equal(`${a} / ${b}`, told(L(a), L(b)), wanted);
  equal('first lines of responses', [told('HTTP/1.1 200 OK\nA: b', 'HTTP/1.1 200 Fine\nA: b'), told('HTTP/1.1 200 OK\nA: b', 'HTTP/2 201 OK\nA: b'), told('HTTP/1.1 200 OK\nA: b', 'GET / HTTP/1.1\nA: b'), told('HTTP/1.1 200 OK\nA: b', 'A: b')], [['start|form|reason|-|OK|Fine'], ['start|form|version|-|HTTP/1.1|HTTP/2', 'start|real|status|-|200 OK|201 OK'], ['start|real|kind|-|response|request'], ['start|form|no-first-line|-|-|-']]);

  // Bodies.
  const B = (type, body) => `HTTP/1.1 200 OK\nContent-Type: ${type}\n\n${body}`;
  const bodies = (type, a, b) => { const result = http.compare(http.parse(B(type, a)), http.parse(B(type, b))); return [result.body, ...result.changes.filter(({ part }) => part === 'body').map(({ kind, code, name, a: one, b: two }) => [kind, code, name, one, two].map((item) => item ?? '-').join('|'))]; };
  equal('JSON written differently', bodies('application/json', '{"a":1.0,"b":"\\u0041"}', '{\n "b": "A", "a": 1e0 }'), ['json', 'form|json-form|-|-|-']);
  equal('JSON values', bodies('text/plain', '{"a":1,"b":[1,2,3],"c d":null,"e":{"f":1}}', '{"a":2,"b":[0,1,3],"e":{"f":"1"},"g":true}'), ['json', 'real|changed|a|1|2', 'real|added|b[0]|-|0', 'real|removed|b[1]|2|-', 'real|removed|["c d"]|null|-', 'real|type|e.f|1|"1"', 'real|added|g|-|true']);
  equal('numbers a program would round', bodies('application/json', '[12345678901234567890]', '[12345678901234567891]'), ['json', 'real|changed|[0]|12345678901234567890|12345678901234567891']);
  equal('one name twice', bodies('application/json', '{"a":1,"a":2}', '{"a":2}'), ['json', 'real|repeated-keys|-|-|-']);
  equal('forms', [bodies('application/x-www-form-urlencoded', 'a=1&b=x+y', 'b=x%20y&a=2'), bodies('application/x-www-form-urlencoded', 'a=1&b=2', 'a=1&b=2&')], [['form', 'real|changed|a|1|2', 'form|encoding|b|x+y|x%20y', 'form|order|-|-|-'], ['form', 'form|encoding|-|-|-']]);
  equal('text', [bodies('text/plain', 'a\nb\nc', 'a\nx\nc\nd'), bodies('text/plain', 'a\r\nb', 'a\nb\n'), bodies('text/plain', 'a \nb', 'a\nc'), bodies('text/plain', '', 'x'), bodies('text/plain', 'x', '\n')], [['text', 'real|changed|2|b|x', 'real|added|4|-|d'], ['text', 'form|line-ends|-|-|-'], ['text', 'real|changed|2|b|c', 'form|line-ends|-|-|-'], ['text', 'real|body-added|-|-|x'], ['text', 'real|body-removed|-|x|-']]);
  const parts = (boundary, value) => `--${boundary}\r\nContent-Disposition: form-data; name="a"\r\n\r\n${value}\r\n--${boundary}--\r\n`;
  equal('parts with another boundary', [told(B('multipart/form-data; boundary=x1', parts('x1', 'v')), B('multipart/form-data; boundary="y22"', parts('y22', 'v'))), told(B('multipart/form-data; boundary=x1', parts('x1', 'v')), B('multipart/form-data; boundary=y22', parts('y22', 'w'))).slice(1)], [['headers|form|boundary|Content-Type|multipart/form-data; boundary=x1|multipart/form-data; boundary="y22"', 'body|form|boundary|-|-|-'], ['body|real|changed|4|v|w']]);
  equal('a length that follows from the body', [told('HTTP/1.1 200 OK\nContent-Length: 1\n\na', 'HTTP/1.1 200 OK\nContent-Length: 2\n\nab')[0], told('HTTP/1.1 200 OK\nContent-Length: 1\n\na', 'HTTP/1.1 200 OK\nContent-Length: 2\n\na')[0]], ['headers|form|length-follows|Content-Length|1|2', 'headers|real|changed|Content-Length|1|2']);

  // JSON: a difference is reported exactly when the parsed values differ.
  const value = (depth) => { const kind = below(depth ? 7 : 5); return kind === 0 ? below(4) : kind === 1 ? pick(['', 'a', 'b"', '\u00fc']) : kind === 2 ? null : kind === 3 ? below(2) === 1 : kind === 4 ? below(100) / 8 : kind === 5 ? Array.from({ length: below(5) }, () => value(depth - 1)) : Object.fromEntries(Array.from({ length: below(5) }, () => [pick(['a', 'b', 'c.d', '1', '']), value(depth - 1)])); };
  const shuffled = (item) => (Array.isArray(item) ? item.map(shuffled) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, shuffled(inner)]).sort(() => random() - 0.5)) : item);
  // Follows the listed changes from the first value to the second.
  const rebuilt = (from, changes) => {
    const root = { value: structuredClone(from) };
    const steps = (name) => ['value', ...[...name.matchAll(/\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]|([^.[\]]+)/g)].map((match) => (match[1] !== undefined ? Number(match[1]) : match[2] !== undefined ? JSON.parse(match[2]) : match[3]))];
    const reach = (path) => path.slice(0, -1).reduce((node, key) => node[key], root);
    for (const { name, b } of changes.filter(({ code, a }) => ['changed', 'type'].includes(code) && a !== null)) { const path = steps(name); reach(path)[path.at(-1)] = JSON.parse(b); }
    return root.value;
  };
  for (let round = 0; round < 1500; round += 1) {
    const from = value(3); const other = below(3) ? structuredClone(from) : value(3);
    if (below(2) && other && typeof other === 'object' && Object.keys(other).length) other[pick(Object.keys(other))] = value(1);
    const to = shuffled(other);
    const [x, y] = [JSON.stringify(from, null, below(3)), JSON.stringify(to, null, below(3))];
    if (![from, to].some((item) => item && typeof item === 'object')) continue;
    const result = http.compare(http.parse(B('application/json', x)), http.parse(B('application/json', y)));
    equal(`JSON ${round}: ${x} / ${y}`, result.counts.real === 0, isDeepStrictEqual(from, to));
    // Without insertions the changes are a complete recipe.
    if (result.changes.every(({ code }) => ['changed', 'type', 'json-form'].includes(code))) equal(`JSON ${round}: the changes lead to the second value`, isDeepStrictEqual(rebuilt(from, result.changes), to), true);
  }
  // Text: as few added and removed lines as GNU diff finds.
  for (let round = 0; round < 120; round += 1) {
    const lines = () => Array.from({ length: 1 + below(30) }, () => pick(['a', 'b', 'c', 'd', 'e']));
    const one = lines(); const two = below(2) ? lines() : [...one]; if (below(2)) two.splice(below(two.length), below(3), ...lines().slice(0, 3));
    if (!two.length) two.push('z');
    writeFileSync(path.join(work, 'one'), `${one.join('\n')}\n`); writeFileSync(path.join(work, 'two'), `${two.join('\n')}\n`);
    const theirs = program('diff', ['--minimal', path.join(work, 'one'), path.join(work, 'two')]).stdout.toString().split('\n').filter((item) => /^[<>]/.test(item)).length;
    const { changes } = http.compare(http.parse(`A: b\n\n${one.join('\n')}`), http.parse(`A: b\n\n${two.join('\n')}`));
    equal(`text ${round}`, changes.filter(({ kind }) => kind === 'real').reduce((sum, { a, b }) => sum + (a !== null) + (b !== null), 0), theirs);
  }
  // Swapping the messages swaps the sides and changes nothing else.
  const mirror = { added: 'removed', removed: 'added', 'body-added': 'body-removed', 'body-removed': 'body-added' };
  const sides = (one, two, turned) => http.compare(http.parse(one), http.parse(two)).changes.map(({ kind, code, a, b }) => JSON.stringify(turned ? [kind, mirror[code] || code, b, a] : [kind, code, a, b])).sort();
  for (let round = 0; round < 600; round += 1) {
    const some = () => Array.from({ length: 1 + below(9) }, () => pick(['a', 'b', 'c', 'd']));
    const [one, two] = [some(), some()];
    for (const write of [(list) => `A: b\n\n${list.join('\n')}`, (list) => B('application/json', JSON.stringify(list))]) equal(`swapped ${round}: ${one} and ${two}`, sides(write(two), write(one), true), sides(write(one), write(two), false));
  }
  for (const [a, b] of [[H('A: 1\nB: 2\nCookie: x=1'), H('b: 3\nCookie: x=2; y=1')], [B('application/json', '[1,2,3]'), B('text/plain', '[2,4]')]]) equal('either way round', [realOf(a, b), realOf(a, a)], [realOf(b, a), 0]);

  // Any text at all: read or refused, never a crash, and never different from itself.
  const pieces = ['GET / HTTP/1.1', 'HTTP/1.1 200 OK', '\n', '\r\n', '\n\n', ':', ' ', '\t', 'Host: a', 'Content-Length: 5', 'Transfer-Encoding: chunked', 'Cookie: a=1;;=', 'Set-Cookie: ;', 'Content-Type: multipart/x; boundary=', '5\nhello\n0\n\n', '{"a":', '[1', '\0', '\ud800', '%', '%zz', '"', ':status: 200', '\ufeff', 'Vary: ,,', 'x'];
  for (let round = 0; round < 4000; round += 1) {
    const make = () => Array.from({ length: below(12) }, () => pick(pieces)).join('');
    const [a, b] = [make(), make()];
    const [x, y] = [http.parse(a), http.parse(b)];
    if (x) equal(`odd text ${round} against itself: ${JSON.stringify(a)}`, http.compare(x, http.parse(a)).counts, { real: 0, varies: 0, form: 0 });
    if (x && y) equal(`odd texts ${round}: ${JSON.stringify([a, b])}`, http.compare(x, y).counts.real, http.compare(y, x).counts.real);
  }
  const N = 200000;
  for (const [name, a, b] of [['spaces', `GET /${' '.repeat(N)}x HTTP/1.1\nA: ${' '.repeat(N)}x\n\n${'\n'.repeat(N)}x${' '.repeat(N)}y`, 'GET / HTTP/1.1\nA: x\n\nx'], ['nested', `a: b\n\n${'['.repeat(N)}${']'.repeat(N)}`, `a: b\n\n${'['.repeat(N)}1${']'.repeat(N)}`], ['nested and changed', `a: b\n\n${'{"a":['.repeat(700)}1${']}'.repeat(700)}`, `a: b\n\n${'{"a":['.repeat(700)}2${']}'.repeat(700)}`], ['many lines', `a: b\n\n${Array.from({ length: 5000 }, (_, i) => `l${i}`).join('\n')}`, `a: b\n\n${Array.from({ length: 4900 }, (_, i) => `k${i}`).join('\n')}`],
    ['many arrays', `a: b\n\n${JSON.stringify(Array.from({ length: 400 }, (_, i) => Array.from({ length: 900 }, (__, j) => i * j)))}`, `a: b\n\n${JSON.stringify(Array.from({ length: 400 }, (_, i) => Array.from({ length: 900 }, (__, j) => i * j + 1)))}`], ['folded lines', `a: b\n${' c\n'.repeat(N)}`, 'a: b'], ['many headers', Array.from({ length: 50000 }, (_, i) => `h${i}: 1`).join('\n'), Array.from({ length: 50000 }, (_, i) => `h${i}: 2`).join('\n')], ['a long value', `Content-Type: x; a="${'\\"'.repeat(N)}"`, `Content-Type: x; a="${'\\"'.repeat(N - 1)}"`], ['chunks', `HTTP/1.1 200 OK\nTransfer-Encoding: chunked\n\n${'1\na\n'.repeat(N)}0\n\n`, 'a: b']]) {
    const started = Date.now();
    const result = http.compare(http.parse(a), http.parse(b));
    const took = Date.now() - started;
    equal(`${name}: in time and within the limit`, [took < 6000 || took, result.changes.length <= 3 * http.MAX_CHANGES, result.counts.real > 0], [true, true, true]);
    if (process.env.ANALYSIS_TIMES) console.log(name, took);
  }
});

/* ---------- Logs ---------- */

const openLog = (data, options, more = {}) => logs.open(new File([data], 'a.log', { lastModified: Date.UTC(2027, 0, 9), ...more }), options);
const everything = async (log) => { const list = []; for (let index = 0; index < log.count; index += 1) list.push(await logs.read(log, index)); return list; };

await run('log', async () => {
  // The programs that wrote these logs were given the same events.
  const events = JSON.parse(fixture('logs.json'));
  const LEVEL = { debug: 'debug', info: 'info', warn: 'warn', error: 'error' };
  for (const [name, format, zone, seconds, unlike = {}] of [
    ['python-logging', 'stamped', 'none', false], ['ruby-logger', 'stamped', 'none', false], ['go-slog-json', 'json', 'utc', false], ['go-slog-text', 'logfmt', 'utc', false], ['syslog-5424', 'syslog-5424', 'utc', false], ['syslog', 'syslog', 'none', true], ['nginx-error', 'nginx-error', 'none', true], ['apache-error', 'apache-error', 'none', false], ['access', 'access', 'utc', true, { debug: 'info' }]
  ]) {
    const data = fixture(`log-${name}.txt`);
    const log = await openLog(data);
    const entries = await everything(log);
    equal(`${name}: every event`, entries.map(({ time, level }) => [time, level]), events.map(({ time, level }) => [seconds ? time - time % 1000 : time, unlike[level] || LEVEL[level]]));
    equal(`${name}: format, zone and lines`, [log.formats, log.zone, log.lineCount], [{ [format]: events.length }, zone, Number(program('wc', ['-l', '-'], { input: data }).stdout.toString().trim().split(' ')[0])]);
    equal(`${name}: the entries are the whole file`, entries.map(({ text }) => text).join('\n').concat('\n') === data.toString(), true);
    equal(`${name}: findings`, log.issues.map((issue) => issue.code).filter((code) => code !== 'gap'), name === 'syslog' ? ['year-assumed'] : []);
    if (name !== 'access') equal(`${name}: messages of one kind are one group`, log.groups.map((group) => group.count).sort((a, b) => a - b), Object.values(Object.groupBy(events, ({ level }) => level)).map((list) => list.length).sort((a, b) => a - b));
    // Read in pieces of any size, the result is the same.
    for (const chunk of [1, 7, 64, 1000]) { const again = await openLog(data, { chunk }); equal(`${name}: in pieces of ${chunk}`, [again.count, again.lineCount, sha256(again.times.slice(0, again.count)), sha256(again.offsets.slice(0, again.count)), sha256(again.lengths.slice(0, again.count)), again.groups], [log.count, log.lineCount, sha256(log.times.slice(0, log.count)), sha256(log.offsets.slice(0, log.count)), sha256(log.lengths.slice(0, log.count)), log.groups]); if (data.length > 30000 && chunk === 1) break; }
    // Searching, against grep.
    for (const word of ['QUEUE', '.1', 'nothing like this']) {
      const found = [...await logs.find(log, { text: word })];
      if (name !== 'python-logging') {
        const theirs = program('grep', ['-n', '-i', '-F', '--', word], { input: data }).stdout.toString();
        equal(`${name}: search for ${word}`, found.map((index) => log.lines[index]), theirs.split('\n').filter(Boolean).map((item) => Number(item.split(':')[0])));
        equal(`${name}: saving what was found`, await (await logs.extract(log, Uint32Array.from(found))).text(), theirs.replace(/^\d+:/gm, ''));
      } else equal(`${name}: search for ${word}`, found, entries.filter(({ text }) => text.toLowerCase().includes(word.toLowerCase())).map(({ index }) => index));
    }
    const some = await logs.find(log, { levels: new Set(['error', 'warn']), from: events[50].time, to: events[200].time });
    equal(`${name}: levels and times`, [...some], entries.filter(({ level, time }) => ['error', 'warn'].includes(level) && time >= events[50].time && time < events[200].time).map(({ index }) => index));
    const chart = logs.timeline(log);
    equal(`${name}: the timeline holds every entry`, [chart.bins.reduce((sum, bin) => sum + bin.total, 0), chart.bins.reduce((sum, bin) => sum + bin.error, 0), chart.bins.reduce((sum, bin) => sum + bin.warn, 0), chart.bins.length <= 96, chart.bins.length > 20], [240, log.levels[5], log.levels[4], true, true]);
  }

  // One line at a time: [text, format, time, zone given, level].
  const T = '2026-12-29T10:00:00.000Z';
  for (const [text, format, time, zoned, level] of [
    ['127.0.0.1 - frank [10/Oct/2000:13:55:36 -0700] "GET /apache_pb.gif HTTP/1.0" 200 2326', 'access', '2000-10-10T20:55:36.000Z', true, 'info'], ['::1 - - [29/Dec/2026:13:00:00 +0300] "\\x16\\x03" 400 -', 'access', T, true, 'warn'], ['a.example:443 1.2.3.4 - - [29/Dec/2026:10:00:00 +0000] "POST /a HTTP/2.0" 503 0 "r" "u \\" a"', 'access', T, true, 'error'],
    ['2026-12-29 10:00:00,000 WARN x', 'stamped', T, false, 'warn'], ['2026-12-29T13:00:00+03:00 x', 'stamped', T, true, 'none'], ['2026-12-29 05:00:00 -0500 [crit] x', 'stamped', T, true, 'fatal'], ['[2026-12-29 10:00:00] local.ERROR: x', 'stamped', T, false, 'none'], ['[2026-12-29 10:00] INFO x', 'stamped', T, false, 'info'], ['2026-12-29T10:00:00Z stderr F [error] x', 'stamped', T, true, 'error'],
    ['29-Dec-2026 10:00:00.000 SEVERE [main] x', 'stamped', T, false, 'error'], ['[29-Dec-2026 10:00:00 UTC] PHP Warning:  x', 'stamped', T, true, 'warn'], ['[29-Dec-2026 10:00:00 Europe/Paris] PHP Fatal error:  x', 'stamped', T, false, 'error'], ['Tue Dec 29 10:00:00 2026 x', 'stamped', T, false, 'none'], ['Tue Dec 29 10:00:00 UTC 2026 x', 'stamped', T, true, 'none'], ['1798538400 x', 'stamped', T, true, 'none'], ['1798538400.123456 x', 'stamped', '2026-12-29T10:00:00.123Z', true, 'none'], ['[1798538400789] x', 'stamped', '2026-12-29T10:00:00.789Z', true, 'none'],
    ['E1229 10:00:00.000001 1 file.go:12] x', 'klog', '2000-12-29T10:00:00.000Z', false, 'error'], ['12-29 10:00:00.000  123  456 W Tag: x', 'logcat', '2000-12-29T10:00:00.000Z', false, 'warn'], ['Dec  9 01:02:03 host sshd[12]: error: x', 'syslog', '2000-12-09T01:02:03.000Z', false, 'error'], ['<34>1 2026-12-29T10:00:00Z h su - ID47 - x', 'syslog-5424', T, true, 'fatal'], ['<165>1 - - - - - - x', 'syslog-5424', null, false, 'info'],
    ['{"level":"warn","time":"2026-12-29T10:00:00Z","msg":"x"}', 'json', T, true, 'warn'], ['{"level":50,"time":1798538400000,"msg":"x"}', 'json', T, true, 'error'], ['{"@timestamp":"2026-12-29T10:00:00Z","log":{"level":"ERROR"},"message":"x"}', 'json', T, true, 'error'], ['{"log":"[warn] x\\n","stream":"stderr","time":"2026-12-29T10:00:00.000000001Z"}', 'json', T, true, 'warn'], ['{"__REALTIME_TIMESTAMP":"1798538400000000","PRIORITY":"3","MESSAGE":"x"}', 'json', T, true, 'error'], ['{"ts":1798538400.5,"level":"dpanic","msg":"x"}', 'json', '2026-12-29T10:00:00.500Z', true, 'fatal'], ['{"a":1}', 'json', null, false, 'none'],
    ['ts=2026-12-29T10:00:00Z lvl=eror msg="a \\"b\\""', 'logfmt', T, true, 'error'], ['level=info msg=x', 'logfmt', null, false, 'info'], ['ERROR: x', 'leveled', null, false, 'error'], ['[warning] x', 'leveled', null, false, 'warn'], ['WARNING:root:x', 'leveled', null, false, 'warn'], ['10:00:00 ERROR x', 'clock', null, false, 'error'], ['2026-12-29 13:00:00+03 x', 'stamped', T, true, 'none'], ['{"time":"29/Dec/2026:13:30:00 +0330","status":200}', 'json', T, true, 'none'],
    ...[[10, 'trace'], [20, 'debug'], [30, 'info'], [40, 'warn'], [50, 'error'], [60, 'fatal'], [7, 'debug'], [4, 'warn'], [0, 'fatal'], [9, 'none']].map(([number, level]) => [`{"level":${number}}`, 'json', null, false, level])
  ]) { const got = logs.parseLine(text); equal(text, got && [got.format, Number.isNaN(got.time) ? null : new Date(got.time).toISOString(), !got.naive && !Number.isNaN(got.time), logs.LEVELS[got.level]], [format, time, zoned, level]); }
  equal('messages', ['{"message":{"message":"in"}}', '{"err":{"code":5}}', 'level=info msg="a b"', '1.1.1.1 - - [29/Dec/2026:10:00:00 +0000] "GET /a?b HTTP/1.1" 200 1', 'I, [2026-12-29T10:00:00.1 #12]  INFO -- : hi', '2026-12-29 10:00:00 - app - INFO - hi', '<34>1 - h su - ID [a b="]"][c] \ufeffhi'].map((text) => logs.parseLine(text).message), ['in', '{"code":5}', 'a b', 'GET /a', 'INFO -- : hi', 'app - INFO - hi', 'su: hi']);
  equal('every month', ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((name) => new Date(logs.parseLine(`${name} 28 10:00:00 h a: x`).time).getUTCMonth()), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  equal('lines of no known form', ['hello world', 'error handling was added', '2026-02-30 10:00:00 x', '2026-13-01 10:00:00 x', '2026-12-29 24:00:00 x', '{"a":', '[1,2]', '{}x', '<999>x', 'a=1', '12345', 'Error', '  at foo (bar.js:1)', '1.2.3.4 - - [99/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1', '<34>1 x', 'level=info', ...['2026-00-10 10:00:00', '2026-12-00 10:00:00', '2026-12-32 10:00:00', '2026-12-29 10:60:00', '2026-12-29 10:00:61', '{"time":99999999}'].slice(0, 5).map((time) => `${time} x`)].map((text) => logs.parseLine(text)), Array(21).fill(null));
  equal('words that only look like a level', ['2026-12-29 10:00:00 no error here', '2026-12-29 10:00:00 INFO saw an ERROR page', '2026-12-29 10:00:00 MY_ERROR x', '2026-12-29 10:00:00 INFORMER x'].map((text) => logs.LEVELS[logs.parseLine(text).level]), ['none', 'info', 'none', 'none']);
  equal('a time without a fraction is exact', ['2026-12-29T10:00:00Z INFO x', '2026-12-29T10:00:00.25Z INFO x', '{"time":"2026-12-29T10:00:00Z","msg":"x"}'].map((text) => logs.parseLine(text).time - Date.UTC(2026, 11, 29, 10)), [0, 250, 0]);
  equal('the highest priority of syslog', ['<191>Dec 29 10:00:00 h a: x', '<192>Dec 29 10:00:00 h a: x'].map((text) => logs.parseLine(text)?.format ?? null), ['syslog', null]);
  const several = await openLog('INFO: one 1\nWARN: two\nINFO: one 2\nINFO: one 3\n'); const largest = several.groups.findIndex((item) => item.count === 3);
  equal('one message with other filters', [Array.from(await logs.find(several, { group: largest })), Array.from(await logs.find(several, { group: largest, text: '2' })), Array.from(await logs.find(several, { group: largest, levels: new Set(['warn']) }))], [[0, 2, 3], [2], []]);
  equal('a log read to its end says so', several.complete, true);
  equal('what changes in a message', ['user 12 logged in from 10.0.0.1:55', 'id 3f2504e0-4f89-11d3-9a0c-0305e82c3301 at 0xFF', 'hash deadbeef12 and facade', 'took 1.5ms,  2  tries', ' x '].map(logs.template), ['user <*> logged in from <*>', 'id <*> at <*>', 'hash <*> and facade', 'took <*>ms, <*> tries', 'x']);

  // Lines and entries.
  const shape = async (text, options, more) => { const log = await openLog(text, options, more); return [(await everything(log)).map((entry) => [entry.line, entry.level, entry.text]), log.issues.map((issue) => issue.code)]; };
  equal('lines that belong to the entry above', await shape('start\n2026-12-29 10:00:00 ERROR x\nTraceback:\n  File\n\nKeyError\n2026-12-29 10:00:01 INFO y\n\n'), [[[1, 'none', 'start'], [2, 'error', '2026-12-29 10:00:00 ERROR x\nTraceback:\n  File\n\nKeyError'], [7, 'info', '2026-12-29 10:00:01 INFO y']], ['unknown-lines']]);
  equal('in a web log an odd line stands alone', await shape('1.1.1.1 - - [29/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1\nodd\n  more'), [[[1, 'info', '1.1.1.1 - - [29/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1'], [2, 'none', 'odd\n  more']], ['unknown-lines']]);
  equal('plain text', await shape('a\r\nb\n\nc'), [[[1, 'none', 'a'], [2, 'none', 'b'], [4, 'none', 'c']], []]);
  equal('odd bytes', (await shape(Buffer.concat([Buffer.from('ERROR: a\n\0\0\0ERROR: b\nERROR: \x1b]0;title\x07\nERROR: \x1b[31mred\x1b[0m\nERROR: '), Buffer.from([0xff, 10])])))[1], ['zero-bytes', 'terminal', 'invalid-text']);
  equal('how many odd lines', (await openLog('ERROR: \0\nERROR: \0\nERROR: \x1b[2J\nERROR: \ufffd\nERROR: \x1b]0;\nodd\n'.replace('odd', '\todd\nERROR: \0'))).issues, [{ level: 'warning', code: 'zero-bytes', count: 3 }, { level: 'warning', code: 'terminal', count: 2 }, { level: 'info', code: 'invalid-text', count: 1 }]);
  equal('worst first', (await openLog(`odd\n${Array.from({ length: 30 }, (_, m) => `2026-12-29 10:${10 + m}:00 INFO \0\n`).join('')}${'2026-12-29 11:00:00 ERROR x\n'.repeat(12)}`)).issues.map((issue) => issue.level), ['danger', 'warning', 'info']);
  equal('a byte order mark before a time', (await shape('\ufeff2026-12-29 10:00:00 ERROR x'))[0], [[1, 'error', '2026-12-29 10:00:00 ERROR x']]);
  const crowd = await openLog(Array.from({ length: 20050 }, (_, n) => `ERROR: ${[...String(n)].map((digit) => 'abcdefghij'[digit]).join('')}\n`).join(''));
  equal('more kinds of messages than are kept', [crowd.groups.length, crowd.groups[20000].text, crowd.groups[20000].count, crowd.groups[19999].count], [20001, null, 50, 1]);
  equal('colours do not hide a level', (await shape('\x1b[2m2026-12-29T10:00:00Z\x1b[0m \x1b[31mERROR\x1b[0m x'))[0][0][1], 'error');
  equal('zones given and not', (await shape('2026-12-29 10:00:00 a\n2026-12-29T10:00:00Z b'))[1], ['mixed-zones']);
  equal('time going back', (await openLog('2026-12-29 10:00:05 a\n2026-12-29 10:00:03 b\n2026-12-29 10:00:02.500 c\n2026-12-29 10:00:01 d')).issues, [{ level: 'info', code: 'backwards', count: 2 }]);
  equal('numbers too small for a time', [99999999, 100000000].map((time) => Number.isNaN(logs.parseLine(`{"time":${time}}`).time)), [true, false]);

  // Years that were not written.
  const years = async (text, changed) => { const log = await openLog(text, {}, { lastModified: Date.parse(changed) }); return Array.from(log.times.slice(0, log.count), (time) => new Date(time).toISOString().slice(0, 10)); };
  equal('the year of the file', await years('Mar  1 10:00:00 h a: x\nMar  2 10:00:00 h a: x', '2027-03-02T10:00:01Z'), ['2027-03-01', '2027-03-02']);
  equal('the year before', await years('Dec 30 10:00:00 h a: x', '2027-01-02T00:00:00Z'), ['2026-12-30']);
  equal('over two New Years', await years('Nov 30 10:00:00 h a: x\nJan  2 10:00:00 h a: x\nJun  1 10:00:00 h a: x\nDec 31 10:00:00 h a: x\nJan  1 10:00:00 h a: x', '2027-01-02T00:00:00Z'), ['2025-11-30', '2026-01-02', '2026-06-01', '2026-12-31', '2027-01-01']);
  equal('one late line from December', await years('Dec 31 10:00:00 h a: x\nJan  1 00:00:00 h a: x\nDec 31 23:59:59 h a: x\nJan  1 00:00:01 h a: x', '2027-01-02T00:00:00Z'), ['2026-12-31', '2027-01-01', '2026-12-31', '2027-01-01']);
  equal('29 February', await years('Feb 28 10:00:00 h a: x\nFeb 29 10:00:00 h a: x\nMar  1 10:00:00 h a: x', '2028-03-02T00:00:00Z'), ['2028-02-28', '2028-02-29', '2028-03-01']);

  // Findings.
  const minute = (m, s, words) => `2026-12-29 10:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} ${words}\n`;
  const steady = Array.from({ length: 60 }, (_, m) => minute(m, 0, 'INFO tick')).join('');
  equal('errors at once', (await openLog(steady + Array.from({ length: 10 }, (_, s) => `2026-12-29 11:00:0${s} ERROR x${'abcdefghij'[s]}\n`).join(''))).issues, [{ level: 'danger', code: 'error-burst', values: { count: 10, time: Date.UTC(2026, 11, 29, 11) } }]);
  const quiet = (count) => openLog(`${steady.split('\n').slice(0, 4).join('\n')}\n${Array.from({ length: count }, (_, n) => `2026-12-29 10:04:${10 + n} ERROR ${'abcdefghijklmnop'[n]}\n`).join('')}`);
  equal('few errors, or few minutes, are no burst', [(await quiet(9)).issues, (await quiet(10)).issues.length, (await quiet(10)).peak], [[], 1, { time: Date.UTC(2026, 11, 29, 10, 4), count: 10 }]);
  equal('a silence', (await openLog(`${steady}2026-12-29 21:00:00 INFO tock\n`)).issues, [{ level: 'warning', code: 'gap', values: { from: Date.UTC(2026, 11, 29, 10, 59), length: 36060000 } }]);
  equal('one message above all', (await openLog(Array.from({ length: 100 }, (_, n) => (n < 51 ? `ERROR: disk ${n} full\n` : `ERROR: ${'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'[n - 51]}\n`)).join(''))).issues, [{ level: 'info', code: 'repeated', count: 51, values: { text: 'ERROR: disk <*> full' } }]);
  equal('only the first entries', await (async () => { const log = await openLog('ERROR: a\nERROR: b\nERROR: c\n', { limit: 2 }); return [log.count, log.complete, log.issues.map((issue) => issue.code)]; })(), [2, false, ['limit']]);

  // Other ways a log is stored.
  const text = fixture('log-access.txt');
  const plain = await openLog(text);
  const same = async (data) => { const log = await openLog(data); return [log.count, sha256(log.times.slice(0, log.count)), log.issues.map((issue) => issue.code)]; };
  const wanted = [240, sha256(plain.times.slice(0, 240)), []];
  equal('gzip, in one or two members', [await same(zlib.gzipSync(text)), await same(Buffer.concat([zlib.gzipSync(text.subarray(0, 5000)), zlib.gzipSync(text.subarray(5000))]))], [wanted, wanted]);
  equal('UTF-16 and a byte order mark', [await same(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text.toString(), 'utf16le')])), await same(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text.toString(), 'utf16le').swap16()])), await same(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]))], [wanted, wanted, wanted]);
  const cut = await openLog(zlib.gzipSync(text).subarray(0, 3000));
  equal('a cut gzip file', [cut.count > 20 && cut.count < 240, cut.issues.map((issue) => issue.code)], [true, ['gzip-damaged', 'unknown-lines']]);
  const refused = async (data) => { try { await openLog(data); return 'opened'; } catch (error) { if (!(error instanceof logs.LogError)) throw error; return error.code; } };
  equal('refused files', [await refused(''), await refused('\n \n\r\n'), await refused(zlib.gzipSync('')), await refused(Buffer.from([0x1f, 0x8b, 8, 0, 1])), await refused(fixture('infozip.zip')), await refused(fixture('plain.tar.gz')), await refused(fixture('gnu.tar')), await refused(Buffer.from(randomBytes(5000))), await refused(zlib.gzipSync(Buffer.from(randomBytes(5000))))], ['empty', 'empty', 'empty', 'gzip-damaged', 'archive', 'archive', 'archive', 'not-text', 'not-text']);
  equal('stopped', [await openLog(text, { keepGoing: () => false }), await logs.find(plain, { text: 'x' }, { keepGoing: () => false }) !== undefined], [null, true]);

  for (const data of [text, zlib.gzipSync(text)]) {
    const parts = [];
    await openLog(data, { chunk: 5000, onProgress: (part) => parts.push(part) });
    equal('progress grows to one', [parts.length > 3, parts.every((part, index) => part >= 0 && part <= 1 && (!index || part >= parts[index - 1])), parts.at(-1)], [true, true, 1]);
  equal('stopped at any moment', await Promise.all([0, 1, 2, 3].map((times) => { let left = times; return openLog(data, { chunk: 5000, keepGoing: () => (left -= 1) >= 0 }); })), [null, null, null, null]);
  }

  // Text that is not ASCII: places are bytes, not characters.
  for (let round = 0; round < 60; round += 1) {
    const list = Array.from({ length: 1 + below(40) }, (_, n) => `2026-12-29 10:00:${String(n % 60).padStart(2, '0')} INFO ${Array.from({ length: below(12) }, () => ['a', 'ş', '€', '😀', '\ufffd', ' '][below(6)]).join('')}|`);
    const log = await openLog(list.join('\n'), { chunk: 1 + below(200) });
    equal(`letters of several bytes, round ${round}`, (await everything(log)).map((entry) => entry.text), list);
  }
  const giant = `2026-12-29 10:00:00 ERROR ${'x'.repeat(3000000)}\n2026-12-29 10:00:01 INFO y\n`;
  for (const chunk of [100000, 4194304]) { const log = await openLog(giant, { chunk }); equal(`a line of three megabytes, chunk ${chunk}`, [log.count, log.lengths[0], (await logs.read(log, 0)).cut, (await logs.read(log, 1)).text, log.issues.map((issue) => issue.code)], [2, 3000026, true, '2026-12-29 10:00:01 INFO y', ['long-lines']]); }

  // Damaged logs: every byte still belongs where it was.
  for (let round = 0; round < 400; round += 1) {
    const names = ['access', 'syslog', 'go-slog-json', 'python-logging', 'syslog-5424', 'go-slog-text'];
    const data = Buffer.from(fixture(`log-${names[round % names.length]}.txt`).subarray(0, 3000 + below(4000)));
    for (let hit = below(60); hit > 0; hit -= 1) data[below(data.length)] = pickByte();
    const log = await openLog(data, { chunk: 100 + below(5000) });
    const entries = log.count;
    let ordered = true; let covered = 0;
    for (let index = 0; index < entries; index += 1) { if (index && log.offsets[index] < log.offsets[index - 1] + log.lengths[index - 1]) ordered = false; covered += log.lengths[index]; }
    const blank = data.length - covered;
    equal(`damaged log ${round}`, [ordered, blank >= 0 && blank <= data.filter((byte) => byte === 10 || byte === 13 || byte === 32 || byte === 9).length, log.groups.reduce((sum, group) => sum + group.count, 0), log.levels.reduce((sum, count) => sum + count, 0), log.lineCount], [true, true, entries, entries, data.toString('latin1').split('\n').length - (data.at(-1) === 10 ? 1 : 0)]);
  }
  function pickByte() { const byte = [10, 34, 91, 93, 32, 92, 0x1b, 0xff, 123, 45][below(12)]; return byte ?? 33 + below(90); }

  // Lines made to hold the page.
  const N = 260000;
  for (const [name, one] of Object.entries({ spaces: `${' '.repeat(N)}x`, brackets: '['.repeat(N), 'an open quote': `1.1.1.1 - - [29/Dec/2026:10:00:00 +0000] "${'\\"'.repeat(N / 2)}`, pairs: 'a=b '.repeat(N / 4), 'open pairs': `a="${'\\"a="'.repeat(N / 6)}`, letters: 'a'.repeat(N), hex: 'abcdef'.repeat(N / 6), dashes: `<34>1 ${'- '.repeat(N / 2)}`, data: `<34>1 - - - - - [${'a="]" '.repeat(N / 6)}`, escapes: '\x1b['.repeat(N / 2), json: `{"a":${'['.repeat(N)}`, digits: '1'.repeat(N) })) {
    const started = Date.now();
    await openLog(`${one}\n`.repeat(12));
    const took = Date.now() - started;
    equal(`${name}: in time`, took < 3000 || took, true);
    if (process.env.ANALYSIS_TIMES) console.log(name, took);
  }
  const started = Date.now();
  const large = await openLog(Buffer.concat(Array.from({ length: 700 }, () => text)));
  const took = Date.now() - started;
  if (process.env.ANALYSIS_TIMES) console.log('large', took, large.count);
  equal('a large log', [large.count, large.levels, took < 20000 || took], [168000, plain.levels.map((count) => count * 700), true]);
  let stops = 0;
  equal('stopped while reading', await logs.open(new File([Buffer.concat(Array.from({ length: 300 }, () => text))], 'a.log'), { keepGoing: () => (stops += 1) < 3 }), null);
});

/* ---------- What the two scanners share ---------- */

const known = JSON.parse(fixture('patterns.json'));
const letters62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const some = (length, from = letters62) => Array.from({ length }, () => from[below(from.length)]).join('');
const HEX = '0123456789abcdef';
const thrown = async (promise) => { try { await promise; return 'accepted'; } catch (error) { return error.code || error.message; } };

await run('patterns', async () => {
  const { luhn, verhoeff, mod97, crc32, parseIPv4, parseIPv6, formatIPv6, classOfIPv4, classOfIPv6, classOfDomain, readText, writeText, createLines, settle, findValues, scan, isVersion } = patterns;
  for (const [number, right] of known.luhn) equal(`Luhn ${number}`, luhn(number), right);
  for (const [number, right] of known.verhoeff) equal(`Verhoeff ${number}`, verhoeff(number), right);
  equal('the rest after 97', [mod97('97'), mod97('3214282912345698765432161182'), mod97('WEST12345698765432GB82')], [0, 1, 1]);
  for (let round = 0; round < 50; round += 1) { const text = some(below(80)); equal(`CRC-32 of ${text}`, crc32(text), zlib.crc32 ? zlib.crc32(text) : crc32(text)); }
  equal('CRC-32 known answer', crc32('123456789'), 0xcbf43926);
  for (const [text, isPublic] of known.ipv4) { const value = parseIPv4(text); equal(`IPv4 ${text}`, isPublic === null ? value : classOfIPv4(value) === 'public', isPublic); }
  for (const [text, written] of known.ipv6) { const groups = parseIPv6(text); equal(`IPv6 ${text}`, groups && formatIPv6(groups), written); }
  equal('kinds of IPv4 addresses', ['10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.1.1', '192.0.2.5', '224.0.0.1', '255.255.255.255', '0.0.0.0', '8.8.8.8'].map((text) => classOfIPv4(parseIPv4(text))), ['private', 'private', 'loopback', 'link-local', 'example', 'multicast', 'reserved', 'reserved', 'public']);
  equal('kinds of IPv6 addresses', ['::1', '::', 'fc00::1', 'fe80::1', 'ff02::1', '2001:db8::1', '3fff::1', '2606:4700::1', '4000::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8'].map((text) => classOfIPv6(parseIPv6(text))), ['loopback', 'reserved', 'private', 'link-local', 'multicast', 'example', 'example', 'public', 'reserved', 'private', 'public']);
  // The first and last address of every network with a meaning of its own, and the ones beside it.
  const edges = [['0.0.0.0/8', 'reserved'], ['10.0.0.0/8', 'private'], ['100.64.0.0/10', 'private'], ['127.0.0.0/8', 'loopback'], ['169.254.0.0/16', 'link-local'], ['172.16.0.0/12', 'private'], ['192.0.2.0/24', 'example'], ['192.168.0.0/16', 'private'], ['198.18.0.0/15', 'reserved'], ['198.51.100.0/24', 'example'], ['203.0.113.0/24', 'example'], ['224.0.0.0/4', 'multicast']];
  for (const [network, kind] of edges) {
    const [first, bits] = [parseIPv4(network.split('/')[0]), Number(network.split('/')[1])];
    const last = first + 2 ** (32 - bits) - 1;
    const inside = (value) => edges.find(([other]) => { const start = parseIPv4(other.split('/')[0]); return value >= start && value < start + 2 ** (32 - Number(other.split('/')[1])); })?.[1] || (value >= 0xf0000000 ? 'reserved' : 'public');
    equal(`the edges of ${network}`, [first, last, ...(first ? [first - 1] : []), last + 1].map(classOfIPv4), [kind, kind, ...(first ? [inside(first - 1)] : []), inside(last + 1)]);
  }
  equal('the edges of IPv6 networks', ['2001:db7:ffff::1', '2001:db8:ffff::1', '2001:db9::1', '3fff:fff::1', '3fff:1000::1', 'fbff::1', 'fdff::1', 'fe00::1', 'febf::1', 'feff::1', '1fff::1', '2000::1', '::2'].map((text) => classOfIPv6(parseIPv6(text)) === 'public'), [true, false, true, false, true, false, false, false, false, false, false, true, false]);
  equal('IPv4 within IPv6', ['::ffff:1.2.3.4', '::ffff:102:304', '1::ffff:0:1', '::fffe:1.2.3.4', '64:ff9b::1.2.3.4'].map((text) => formatIPv6(parseIPv6(text))), ['::ffff:1.2.3.4', '::ffff:1.2.3.4', '1::ffff:0:1', '::fffe:102:304', '64:ff9b::102:304']);
  equal('one digit is no number with a check digit', [luhn('0'), luhn('00'), luhn('18'), luhn('')], [false, true, true, false]);
  equal('kinds of names', ['evil.com', 'a.EXAMPLE', 'example.org', 'myexample.org', 'host.local', 'db.internal', 'main.cpp', 'x.xn--p1ai', 'x.рф', 'x.қққ', 'logo.png'].map(classOfDomain), ['public', 'example', 'example', 'public', 'private', 'private', null, 'public', 'public', null, null]);
  equal('versions and addresses', [['version ', 1], ['Chrome/', 1], ['v', 1], ['Section ', 1], ['release: ', 1], ['server ', 0], ['http://', 0], ['', 0]].map(([before, wanted]) => isVersion(`${before}1.2.3.4`, before.length) === Boolean(wanted)), new Array(8).fill(true));

  // Text files: read, and written back byte for byte.
  const text = 'Işık, key=ş1; 😀\r\nzwei\n';
  const latin = Buffer.from('caf\xe9 na\xefve \x80\x9d\x81\n', 'latin1');
  const wide = (value, big) => { const bytes = Buffer.from(value, 'utf16le'); return big ? bytes.swap16() : bytes; };
  for (const [name, bytes, encoding, mark, wanted] of [
    ['UTF-8', Buffer.from(text), 'utf-8', false, text], ['UTF-8 with a mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]), 'utf-8', true, text],
    ['UTF-16', Buffer.concat([Buffer.from([0xff, 0xfe]), wide(text)]), 'utf-16le', true, text], ['UTF-16 the other way round', Buffer.concat([Buffer.from([0xfe, 0xff]), wide(text, true)]), 'utf-16be', true, text],
    ['UTF-16 without a mark', wide('plain words here'), 'utf-16le', false, 'plain words here'], ['UTF-16 the other way round without a mark', wide('plain words here', true), 'utf-16be', false, 'plain words here'], ['one byte a letter', latin, 'windows-1252', false, 'caf\u00e9 na\u00efve \u20ac\u009d\u0081\n']
  ]) {
    const read = await readText(file(bytes));
    equal(`${name} is read`, read, { text: wanted, encoding, mark });
    equal(`${name} is written back`, join(writeText(read.text, read)).equals(bytes), true);
  }
  const all = Uint8Array.from({ length: 256 }, (_, value) => value).filter((value) => value > 31);
  const everyByte = await readText(file(Buffer.from(all)));
  equal('every byte survives', join(writeText(everyByte.text, everyByte)).equals(Buffer.from(all)), true);
  equal('files that are no text', [await thrown(readText(file(Buffer.alloc(0)))), await thrown(readText(file(Buffer.from([0xef, 0xbb, 0xbf])))), await thrown(readText(file(fixture('infozip.zip')))), await thrown(readText(file(readFileSync(new URL('assets/images/logo.png', root))))), await thrown(readText(file(Buffer.from(randomBytes(5000))))), await thrown(readText({ size: 129 * 1024 * 1024 }))], ['empty', 'empty', 'packed', 'not-text', 'not-text', 'too-large']);

  const lines = createLines('one\ntwo\r\n\nfour');
  equal('lines and columns', [lines.count, ...[0, 3, 4, 8, 9, 10, 13].map((at) => Object.values(lines.place(at)))], [4, [1, 1], [1, 4], [2, 1], [2, 5], [3, 1], [4, 1], [4, 4]]);
  const hit = (from, to, rank) => ({ from, to, rank });
  equal('one finding for a place', settle([hit(5, 9, 1), hit(0, 10, 2), hit(20, 24, 3), hit(20, 24, 1), hit(22, 30, 0), hit(30, 31, 5)]), [hit(0, 10, 2), hit(20, 24, 1), { ...hit(24, 30, 0), part: true }, hit(30, 31, 5)]);
  for (let round = 0; round < 200; round += 1) {
    const hits = Array.from({ length: below(12) }, () => { const from = below(40); return hit(from, from + 1 + below(12), below(5)); });
    const cover = (list) => { const marks = new Set(); for (const { from, to } of list) for (let at = from; at < to; at += 1) marks.add(at); return [...marks].sort((a, b) => a - b); };
    const kept = settle(hits);
    equal(`settled findings cover the same and never meet, round ${round}`, [cover(kept), kept.every((item, index) => !index || kept[index - 1].to <= item.from)], [cover(hits), true]);
  }
  for (let round = 0; round < 100; round += 1) {
    const values = Array.from({ length: 1 + below(6) }, () => some(8 + below(5), 'ab1'));
    let text_ = '';
    for (let part = 0; part < 12; part += 1) text_ += below(2) ? values[below(values.length)] : some(below(9), 'ab1');
    const wanted = [];
    for (let at = 0; at < text_.length; at += 1) { const value = [...new Set(values)].sort((a, b) => b.length - a.length).find((item) => text_.startsWith(item, at)); if (value) wanted.push({ from: at, to: at + value.length, value }); }
    equal(`values looked for everywhere, round ${round}`, await findValues(text_, values), wanted);
  }
  // A rule may give up a part of its match, and a stopped or full scan says so.
  const words = { pattern: /[a-z]+/g, find: ([value], whole, at) => [{ from: at, to: at + value.length }] };
  const firsts = { pattern: /a+b+/g, find: (match, whole, at) => Object.assign([{ from: at, to: at + 1 }], { resume: at + 1 }) };
  equal('the rest is looked at again', (await scan('xaaab', [firsts])).found.map((item) => item.from), [1, 2, 3]);
  equal('no more than the limit', [(await scan('a b c', [words], { limit: 2 })).complete, (await scan('a b c', [words], { limit: 2 })).found.length, (await scan('a b c', [words], { limit: 3 })).complete], [false, 2, true]);
  equal('a word longer than its part stays whole', (await scan(`x ${'y'.repeat(5000)} z`, [words], { step: 16, ahead: 16 })).found.map((item) => item.to - item.from), [1, 5000, 1]);
});

/* ---------- Sensitive data ---------- */

// Tokens are put together here: written out, they would look like leaks to other scanners.
const withSum = (start) => { const body = some(30); let sum = zlib.crc32 ? zlib.crc32(body) : patterns.crc32(body); let end = ''; for (let n = 0; n < 6; n += 1) { end = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[sum % 62] + end; sum = Math.floor(sum / 62); } return `${start}_${body}${end}`; };
const TOKEN_FORMS = [
  ['AWS', () => `AKIA${some(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`], ['AWS', () => `ASIA${some(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`], ['GitHub', () => withSum('ghp')], ['GitHub', () => withSum('gho')], ['GitHub', () => `ghs_${some(36)}`], ['GitHub', () => `github_pat_${some(22)}_${some(59)}`],
  ['GitLab', () => `glpat-${some(20)}`], ['GitLab', () => `gldt-${some(20)}`], ['Slack', () => `xoxb-${some(12, '0123456789')}-${some(12, '0123456789')}-${some(24)}`], ['Slack', () => `https://hooks.slack.com/services/T${some(8)}/B${some(8)}/${some(24)}`],
  ['Discord', () => `https://discord.com/api/webhooks/${some(18, '123456789')}/${some(68)}`], ['Discord', () => `${Buffer.from(some(18, '123456789')).toString('base64url')}.${some(6)}.${some(27)}`], ['Stripe', () => `sk_live_${some(24)}`], ['Stripe', () => `rk_test_${some(24)}`], ['Stripe', () => `whsec_${some(32)}`],
  ['Google', () => `AIza${some(35)}`], ['Google', () => `GOCSPX-${some(28)}`], ['Google', () => `ya29.${some(60)}`], ['', () => `sk-${some(20)}1${some(27)}`], ['npm', () => withSum('npm')], ['PyPI', () => `pypi-AgE${some(80)}`], ['RubyGems', () => `rubygems_${some(48, HEX)}`], ['crates.io', () => `cio${some(32)}`], ['NuGet', () => `oy2${some(43, 'abcdefghijklmnopqrstuvwxyz0123456789')}`],
  ['Docker', () => `dckr_pat_${some(27)}`], ['SendGrid', () => `SG.${some(22)}.${some(43)}`], ['Mailgun', () => `key-${some(32, HEX)}`], ['Mailchimp', () => `${some(32, HEX)}-us12`], ['Twilio', () => `SK${some(32, HEX)}`], ['Telegram', () => `${some(9, '123456789')}:AA${some(33)}`], ['DigitalOcean', () => `dop_v1_${some(64, HEX)}`],
  ['Shopify', () => `shpat_${some(32, HEX)}`], ['Vault', () => `hvs.${some(90)}`], ['Terraform', () => `${some(14)}.atlasv1.${some(67)}`], ['Databricks', () => `dapi${some(32, HEX)}`], ['Atlassian', () => `ATATT3${some(180)}`], ['Azure', () => `${some(3)}8Q~${some(34)}`], ['Linear', () => `lin_api_${some(40)}`], ['Postman', () => `PMAK-${some(24, HEX)}-${some(34, HEX)}`],
  ['Square', () => `sq0atp-${some(22)}`], ['Grafana', () => `glsa_${some(32)}_${some(8, HEX)}`], ['Sentry', () => `sntrys_${some(60)}`], ['Notion', () => `ntn_${some(46)}`], ['Heroku', () => `HRKU-${some(60)}`], ['Figma', () => `figd_${some(40)}`], ['New Relic', () => `NRAK-${some(27, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}`],
  ['Airtable', () => `pat${some(14)}.${some(64, HEX)}`], ['Meta', () => `EAAB${some(120)}`], ['Supabase', () => `sbp_${some(40, HEX)}`], ['Pulumi', () => `pul-${some(40, HEX)}`], ['Doppler', () => `dp.pt.${some(43)}`], ['Tailscale', () => `tskey-auth-${some(12)}-${some(24)}`], ['HubSpot', () => `pat-na1-${some(8, HEX)}-${some(4, HEX)}-${some(4, HEX)}-${some(4, HEX)}-${some(12, HEX)}`],
  ['Hugging Face', () => `hf_${some(34, 'abcdefghijklmnopqrstuvwxyzABCDEFGH')}`], ['Dropbox', () => `sl.${some(130)}`], ['age', () => `AGE-SECRET-KEY-1${some(58, 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L')}`]
];
const findingsOf = async (text, options) => { const result = await sensitive.inspect(text, options); return sensitive.choose(result).map((hit) => ({ ...hit, value: text.slice(hit.from, hit.to) })); };
const short = async (text, options) => (await findingsOf(text, options)).map((hit) => `${hit.kind} ${hit.value}`);

// The shortest key of every form: [maker, how it begins, its letters, how many of them].
const LOWER = 'abcdefghijklmnopqrstuvwxyz'; const UPPER = LOWER.toUpperCase();
const SHORTEST = [['AWS', 'AKIA', UPPER, 16], ['GitHub', 'ghs_', LOWER, 36], ['GitHub', 'github_pat_', LOWER, 40], ['GitLab', 'glpat-', LOWER, 20], ['Slack', 'xoxb-', LOWER, 10], ['Slack', 'xapp-1-', LOWER, 20], ['Slack', 'https://hooks.slack.com/services/', LOWER, 20], ['Discord', `https://discord.com/api/webhooks/${'1'.repeat(17)}/`, LOWER, 40], ['Stripe', 'sk_live_', LOWER, 16], ['Stripe', 'whsec_', LOWER, 24],
  ['Google', 'AIza', LOWER, 35], ['Google', 'GOCSPX-', LOWER, 28], ['Google', 'ya29.', LOWER, 20], ['Google', '1//0', LOWER, 30], ['', 'sk-1', LOWER, 19], ['npm', 'npm_', LOWER, 36], ['PyPI', 'pypi-AgE', LOWER, 50], ['RubyGems', 'rubygems_', HEX, 48], ['crates.io', 'cio', LOWER, 32], ['NuGet', 'oy2', LOWER, 43], ['Docker', 'dckr_pat_', LOWER, 20], ['SendGrid', `SG.${'a'.repeat(16)}.`, LOWER, 16], ['Mailgun', 'key-', HEX, 32],
  ['Twilio', 'SK', HEX, 32], ['Telegram', '12345678:AA', LOWER, 33], ['DigitalOcean', 'dop_v1_', HEX, 64], ['Shopify', 'shpat_', HEX, 32], ['Vault', 'hvs.', LOWER, 24], ['Terraform', 'abcdefghijklmn.atlasv1.', LOWER, 60], ['Databricks', 'dapi', HEX, 32], ['Atlassian', 'ATATT3', LOWER, 60], ['Azure', 'abc8Q~', LOWER, 31], ['Linear', 'lin_api_', LOWER, 40], ['Postman', `PMAK-${'a'.repeat(24)}-`, HEX, 34],
  ['Square', 'sq0atp-', LOWER, 22], ['Grafana', 'glsa_', LOWER, 32], ['Sentry', 'sntrys_', LOWER, 40], ['Notion', 'ntn_', LOWER, 43], ['Heroku', 'HRKU-', LOWER, 36], ['Figma', 'figd_', LOWER, 40], ['New Relic', 'NRAK-', UPPER, 27], ['Airtable', 'patabcdefghijklmn.', HEX, 64], ['Meta', 'EAAB', LOWER, 96], ['Supabase', 'sbp_', HEX, 40], ['Pulumi', 'pul-', HEX, 40], ['Doppler', 'dp.pt.', LOWER, 40],
  ['Tailscale', 'tskey-auth-', LOWER, 20], ['Hugging Face', 'hf_', LOWER, 34], ['Dropbox', 'sl.', LOWER, 100], ['age', 'AGE-SECRET-KEY-1', UPPER, 58]];

await run('sensitive', async () => {
  for (const [maker, start, from, least] of SHORTEST) {
    const token = start + some(least, from);
    const makers = async (text) => (await findingsOf(`k ${text} k`)).filter((hit) => hit.kind === 'token' && hit.maker === maker).map((hit) => `${hit.maker} ${hit.value}`);
    equal(`the shortest ${maker} ${start}`, [await makers(token), await makers(token.slice(0, -1))], [[`${maker} ${token}`], []]);
  }
  for (const [maker, make] of TOKEN_FORMS) {
    for (const [before, after] of [['key: ', '\n'], ['("', '")'], ['Bearer%20', '&x'], ['', '']]) {
      const token = make();
      const found = (await findingsOf(`${before}${token}${after}`)).filter((hit) => hit.kind === 'token');
      equal(`${maker} ${token.slice(0, 12)} between ${before} and ${after}`, found.map((hit) => [hit.maker, hit.value]), [[maker, token]]);
    }
    // One letter less of a fixed form, or part of a longer word, is another thing.
    equal(`${maker} within a word`, (await findingsOf(`x${make().replace(/^https/, 'xhttps')}`)).filter((hit) => hit.kind === 'token' && hit.maker === maker && hit.from === 1).length, 0);
  }
  const good = withSum('ghp');
  const bad = `${good.slice(0, 10)}${good[10] === 'a' ? 'b' : 'a'}${good.slice(11)}`;
  equal('the check characters of a token', (await findingsOf(`${good}\n${bad}`)).map((hit) => [hit.reason, hit.note]), [['checked', undefined], ['form', 'sum']]);
  equal('keys that are no secret', (await findingsOf(`AKIA${'IOSFODNN7'}EXAMPLE sk_test_${some(24)}`)).map((hit) => hit.note), ['example', 'test']);

  // Check digits against python-stdnum, telephone numbers from Google's phonenumbers.
  for (const [number, right] of known.iban) {
    equal(`IBAN ${number}`, (await short(`to ${number}.`)).includes(`iban ${number}`), right);
    const spaced = number.replace(/.{4}(?=.)/g, '$& ');
    equal(`IBAN ${spaced}`, (await short(`to ${spaced} AND MORE`)).includes(`iban ${spaced}`), right);
  }
  const BEFORE = { IN: 'Aadhaar: ', DE: 'Steuer-ID ', CA: 'SIN: ', NL: 'BSN ' };
  for (const [country, list] of Object.entries(known.ids)) {
    for (const [number, right] of list) {
      const found = (await findingsOf(`${BEFORE[country] || 'no. '}${number}, ok`)).filter((hit) => hit.kind === 'national-id' && hit.value === number);
      // A Polish number can be a Turkish one as well: then either name will do.
      equal(`${country} ${number}`, found.length > 0 && (country === 'PL' || found[0].maker === country), right || (country === 'PL' && found[0]?.maker === 'TR'));
      if (BEFORE[country]) equal(`${country} ${number} without its name`, (await findingsOf(`no. ${number}, ok`)).some((hit) => hit.maker === country), false);
    }
  }
  for (const number of known.phones) equal(`telephone ${number}`, await short(`call ${number}.`), [`phone ${number}`]);
  for (const [number, right] of known.luhn) {
    const visa = `4${number.slice(1, 15).padEnd(14, '7')}`;
    const last = '0123456789'.split('').find((digit) => patterns.luhn(visa + digit));
    const card = visa + last;
    equal(`card ${card}`, [(await short(`card ${card}`)).join(), (await short(`card ${card.replace(/.{4}(?=.)/g, '$&-')}`)).length, (await short(`card ${visa}${(Number(last) + 1) % 10}`)).filter((item) => item.startsWith('card')).length, right], [`card ${card}`, 1, 0, right]);
  }

  // Text, and what is to be found in it.
  const jwt = (claims) => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2lnbmF0dXJl`;
  const pem = (name, body = `${some(64)}\n${some(64)}\n`) => `-----BEGIN ${name}-----\n${body}-----END ${name}-----`;
  const key = pem('RSA PRIVATE KEY');
  const token = jwt({ sub: '1' });
  for (const [text, ...wanted] of [
    [`a\n${key}\nb`, `private-key ${key}`], [pem('CERTIFICATE')], [pem('PUBLIC KEY')], ['if (/-----BEGIN PRIVATE KEY-----/.test(text)) return'], ['"-----BEGIN PRIVATE KEY-----…-----END PRIVATE KEY-----"'], [JSON.stringify({ key }), `private-key ${JSON.stringify(key).slice(1, -1)}`],
    [`x ${token} y`, `jwt ${token}`],
    // Names and values, as settings files, code and command lines write them.
    ['DB_PASSWORD=hunter2', 'password hunter2'], ['export PGPASSWORD=abc123 psql', 'password abc123'], ['password: hunter', 'password hunter'], ['password: hunter # old', 'password hunter'], ["pwd = 'a b1'", 'password a b1'], ['pass="a\\"b" x', 'password a\\"b'], ['{"b":"{\\"password\\":\\"x\\\\\\"y1\\",\\"a\\":1}"}', 'password x\\\\\\"y1'],
    ['X="\\nSECRET_KEY=\\nPASS=ab12\\nY="', 'password ab12'], ['password="cut sh0rt\nnext', 'password cut sh0rt'], ['apiKey: `abc123def`', 'secret abc123def'], ['client-secret => "k9d8f7g6"', 'secret k9d8f7g6'], ['?token=ab12cd34&x=1', 'secret ab12cd34'], ['{"pin": 4821, "x": 1}', 'password 4821'], ['--password=hunter2 -v', 'password hunter2'],
    ['mysql --password hunter2 -v', 'password hunter2'], ['curl -s -u mira:pw1 https://a.io', 'password pw1'], ['sort -u a:b1'], ['<Password>x1y</Password>', 'password x1y'], ['<ns:apiKey id="1">abc12345</ns:apiKey>', 'secret abc12345'], ['Şifre: kedi1234', 'password kedi1234'], ['Contraseña: gato99', 'password gato99'], ['Passwort = Katze7', 'password Katze7'],
    ['passphrase: "correct horse battery staple"', 'password correct horse battery staple'], [`token=${'a1'.repeat(6000)} end`, `secret ${'a1'.repeat(6000)}`], [`"token":"${'a1'.repeat(6000)}"`, `secret ${'a1'.repeat(6000)}`], ['access_token: abcdefghijklmnopqrs', 'secret abcdefghijklmnopqrs'],
    ['password = userInput;'], ['password = getPassword()'], ['secret = config.secret'], ['const token = process.env.TOKEN1'], ['password: string;'], ['password: must be long'], ['"password": "Show password"'], ["api_key='${KEY1}'"], ['secret: <your secret 1>'], ['password=[PASSWORD-1]'], ['password=********'], ['token: xxxxxxxx1'], ['password: null'], ['token_type: bearer12'], ['max_tokens: 5120000'], ['password_reset_url=https://a.io/123'],
    ['password={{ vault_pw1 }}'], ['--token $TOKEN1'], ['token = token'], ['apiKey: "abc"'], ['PASS=(ab1', 'password (ab1'],
    // Headers, addresses and hashes.
    ['Authorization: Bearer abc.def-1', 'authorization abc.def-1'], ['Authorization: Basic bWlyYTpwYXNz', 'authorization bWlyYTpwYXNz'], ['the bearer of this letter said'], ['Basic understanding of things'], ['Cookie: a=1; sid=Zx81; empty=', 'cookie 1', 'cookie Zx81'], ['Set-Cookie: sid=Zx81; Path=/; Secure', 'cookie Zx81'], ['"cookie": "a=1"', 'cookie 1'],
    ['postgres://mira:s3cr3t@db.acme.com/x', 'password s3cr3t'], ['https://mira@acme.com/'], ['redis://:pw12@h1:6379', 'password pw12'], ['https://${USER}:${PASS}@h1'], [`$2b$12$${'a'.repeat(53)}`, `hash $2b$12$${'a'.repeat(53)}`], [`root:$6$salt$${'b'.repeat(86)}:19000`, `hash $6$salt$${'b'.repeat(86)}`], ['$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaA', 'hash $argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaA'],
    // People.
    ['Mira <mira.k+x@acme.co.uk>', 'email mira.k+x@acme.co.uk'], ['to=mira%40acme.com&x', 'email mira%40acme.com'], ['ışık@örnek.com', 'email ışık@örnek.com'], ['logo@2x.png'], ['git@github.com:a/b.git'], ['@decorator.name'], ['(415) 555-0132 or 212.555.9876', 'phone (415) 555-0132', 'phone 212.555.9876'], ['Tel.: 0212 555 66 77', 'phone 0212 555 66 77'], ['phoneNumber: "5321234567"', 'phone 5321234567'], ['order 5321234567'], ['2026-01-15 10:11:12'], ['+1'],
    ['3782 822463 10005', 'card 3782 822463 10005'], ['1111 4111 1111 1111 1111'], ['0.4111111111111111'], ['4111 1111-1111 1111'], ['7,4539578763621486,12,25', 'card 4539578763621486'], ['4539578763621486 12/27 123', 'card 4539578763621486'], ['4539 5787 6362 1486 12/27', 'card 4539 5787 6362 1486'], ['4539 5787 6362 1486 1227', 'card 4539 5787 6362 1486'], ['4539 5787 6362 1486 124', 'card 4539 5787 6362 1486'], ['no=4539-5787-6362-1486', 'card 4539-5787-6362-1486'], ['?c=%204539578763621486&d', 'card 4539578763621486'], ['4539 5787 6362 1486 4539 5787'],
    ['a,10000000146,b', 'national-id 10000000146'], ['?tel=%2B14155550132&x', 'phone %2B14155550132'], ['ip%3D8.8.8.8', 'ip 8.8.8.8'], ['%3DGB82WEST12345698765432', 'iban GB82WEST12345698765432'], ['SSN 536-22-1234', 'national-id 536-22-1234'], ['666-22-1234 900-22-1234 536-00-1234 536-22-0000'], ['QQ 12 34 56 C'], ['AB 12 34 56 C', 'national-id AB 12 34 56 C'], ['born on 1990-04-12', 'birth-date 1990-04-12'], ['Date of birth: April 12, 1990', 'birth-date April 12, 1990'], ['Doğum tarihi: 12.04.1990', 'birth-date 12.04.1990'], ['built on 1990-04-12'],
    // Devices.
    ['from 8.8.8.8:53, 192.168.1.4', 'ip 8.8.8.8', 'ip 192.168.1.4'], ['127.0.0.1 0.0.0.0 255.255.255.0 version 1.2.3.4 1.2.3.4.5 1.2.3.400'], ['at 12:30:45 a::b std::x'], ['[2606:4700::1111]:443', 'ip 2606:4700::1111'], ['00-1A-2b-3C-4D-5E', 'mac 00-1A-2b-3C-4D-5E'], ['00:00:00:00:00:00 ff:ff:ff:ff:ff:ff 00:1A:2B:3C:4D:5E:6F'], ['nothing to see in this line.']
  ]) equal(`in ${text.slice(0, 70)}`, await short(text), wanted);
  const cut = `-----BEGIN PRIVATE KEY-----\n${some(64)}\n${some(64)}\n`;
  equal('a key without its end', (await findingsOf(`${cut}\nOther words, here!`)).map((hit) => [hit.kind, hit.note, hit.value]), [['private-key', 'cut', cut.trimEnd()]]);
  equal('two keys, the first cut', (await findingsOf(`${cut}\n${key}`)).map((hit) => [hit.kind, hit.note]), [['private-key', 'cut'], ['private-key', undefined]]);
  equal('until when a token is valid', (await findingsOf(`${jwt({ exp: 1700000000 })} ${jwt({ exp: 'x' })}`)).map((hit) => [hit.reason, hit.expires]), [['checked', 1700000000000], ['checked', undefined]]);
  equal('which numbers are only examples', (await findingsOf('a@example.com b@acme.com 192.0.2.1 10.0.0.1 9.9.9.9 078-05-1120 +14155550132 4111111111111111 4539578763621486')).map((hit) => hit.note), ['example', undefined, 'example', 'private', undefined, 'example', 'example', 'test', undefined]);
  const MAKERS = [['Visa', 4000, 4999, [13, 16, 19]], ['Mastercard', 5100, 5599, [16]], ['Mastercard', 2221, 2720, [16]], ['American Express', 3400, 3499, [15]], ['American Express', 3700, 3799, [15]], ['Mir', 2200, 2204, [16, 17, 18, 19]], ['Troy', 9792, 9792, [16]], ['JCB', 3528, 3589, [16, 17, 18, 19]], ['Diners Club', 3000, 3059, [14, 15, 16, 17, 18, 19]], ['Diners Club', 3600, 3699, [14, 15, 16, 17, 18, 19]], ['Diners Club', 3800, 3999, [14, 15, 16, 17, 18, 19]],
    ['UnionPay', 6200, 6299, [16, 17, 18, 19]], ['Discover', 6011, 6011, [16, 17, 18, 19]], ['Discover', 6440, 6599, [16, 17, 18, 19]], ['Maestro / RuPay', 5000, 5099, [16, 17, 18, 19]], ['Maestro / RuPay', 5600, 5899, [16, 17, 18, 19]], ['Maestro / RuPay', 6000, 6099, [16, 17, 18, 19]], ['Maestro / RuPay', 6300, 6399, [16, 17, 18, 19]], ['Maestro / RuPay', 6700, 6799, [16, 17, 18, 19]], ['Maestro / RuPay', 8100, 8299, [16, 17, 18, 19]]];
  const starts = new Set(MAKERS.flatMap(([, first, last]) => [first - 1, first, last, last + 1]).filter((start) => start >= 2000 && Math.floor(start / 1000) !== 7));
  for (const start of starts) {
    for (let length = 13; length < 20; length += 1) {
      const body = `${start}${some(length - 5, '123456789')}`;
      const number = body + '0123456789'.split('').find((digit) => patterns.luhn(body + digit));
      const maker = MAKERS.find(([, first, last]) => start >= first && start <= last);
      equal(`the maker of ${number}`, (await findingsOf(`no ${number}`)).filter((hit) => hit.kind === 'card').map((hit) => hit.maker), maker?.[3].includes(length) ? [maker[0]] : []);
    }
  }
  equal('how short a word may be', await Promise.all(['pwd=abc', 'pwd=abcd', 'pwd=a1', 'pwd=ab1', 'token=ab123', 'token=abc123', `token=${'abcde'.repeat(3)}`, `token=${'abcde'.repeat(3)}f`, 'pwd="ab"', 'pwd="abc"', 'token="abc12"', 'token="abc123"'].map(async (text) => (await short(text)).length)), [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
  equal('an example is no other key', (await findingsOf(`AKIA${some(16, 'ABCDEFGH')} ghs_${some(29)}EXAMPLE`)).map((hit) => hit.note), [undefined, undefined]);
  equal('cards and their makers', await Promise.all(['5555555555554444', '378282246310005', '6011111111111117', '3530111333300000', '30569309025904', '6205500000000000004', '2223003122003222', '2200000000000004', '9792030000001230'].map(async (number) => (await findingsOf(number)).map((hit) => hit.maker).join())), ['Mastercard', 'American Express', 'Discover', 'JCB', 'Diners Club', 'UnionPay', 'Mastercard', 'Mir', 'Troy']);

  // Words of one's own, in any case and with either i.
  equal('own words', await short('MIRA met Mirabel and mira. Proje IŞIK, proje ışık; C++ and c++11, New  York', { words: ['Mira', 'Proje Işık', 'C++', 'new york'] }), ['word MIRA', 'word mira', 'word Proje IŞIK', 'word proje ışık', 'word C++', 'word c++', 'word New  York']);
  equal('the list of words', [sensitive.listWords(' a \r\n\nb\na\n'), sensitive.listWords(Array.from({ length: 1200 }, (_, n) => `w${n}`).join('\n')).length], [['a', 'b'], 1000]);

  // A secret named once is found wherever it stands.
  equal('the same value elsewhere', (await findingsOf('PASSWORD=kettle-42x\nfailed for (kettle-42x) and kettle-42xy, kettle')).map((hit) => [hit.reason, hit.from]), [['context', 9], ['repeat', 32], ['repeat', 48]]);
  equal('short values and dates are not looked for', (await findingsOf('pin=4821 4821\ntoken=2026-12-30T10:00 2026-12-30T10:00')).map((hit) => hit.reason), ['context', 'context']);

  // Cleaned copies.
  const text = 'pw: "Kettle42x", mail lin@acme.com, bob@acme.com, lin@acme.com, 4539578763621486, Kettle42x';
  const result = await sensitive.inspect(text);
  const written = (style, kinds) => sensitive.redact(text, sensitive.choose(result, kinds), style);
  equal('labels', written('label', new Set(['email'])), 'pw: "Kettle42x", mail [EMAIL], [EMAIL], [EMAIL], 4539578763621486, Kettle42x');
  equal('numbers', written('number', null), 'pw: "Kettle42x", mail [EMAIL-1], [EMAIL-2], [EMAIL-1], [CARD-1], Kettle42x');
  equal('stars', written('mask', null), 'pw: "Kettle42x", mail ****.com, ****.com, ****.com, ****1486, Kettle42x');
  equal('what a mask shows', [sensitive.mask('card', '4539578763621486'), sensitive.mask('password', 'a-long-password-1'), sensitive.mask('token', 'short'), sensitive.mask('email', `abcdefghijk${String.fromCodePoint(0x1f600)}xyz`)], ['****1486', '****', '****', '****xyz']);
  const json = '{"pin": 4821, "list": [4539578763621486,1], "a": "bob@acme.com", "n": -5}';
  equal('JSON stays JSON', JSON.parse(sensitive.redact(json, await findingsOf(json))), { pin: '[PASSWORD]', list: ['[CARD]', 1], a: '[EMAIL]', n: -5 });
  equal('counts', sensitive.countKinds(result), { email: 3, card: 1 });
  equal('hidden letters', [sensitive.hiddenLetters('a\u200bb c\u200dd \u{1f468}\u200d\u{1f469}'), sensitive.hiddenLetters('plain')], [2, 0]);
  equal('too many to list', [(await sensitive.inspect('a@acme.com '.repeat(20), { limit: 10 })).complete, (await sensitive.inspect('a@acme.com '.repeat(20), { limit: 20 })).complete], [false, true]);
  equal('a stopped scan gives nothing', await sensitive.inspect('a@acme.com '.repeat(400000), { keepGoing: () => false }), null);

  // Secrets planted among other text: all found, nothing else touched, and the size of the parts changes nothing.
  for (let round = 0; round < 150; round += 1) {
    const planted = [];
    let whole = '';
    for (let part = 0; part < 6 + below(20); part += 1) {
      const value = [() => TOKEN_FORMS[below(TOKEN_FORMS.length)][1](), () => `${some(6)}@acme.com`, () => jwt({ sub: some(9) }), () => known.iban.filter((item) => item[1])[below(50)][0], () => pem('EC PRIVATE KEY'), () => known.phones[below(200)]][below(6)]();
      if (!whole.includes(value)) planted.push(value);
      whole += `${Array.from({ length: below(12) }, () => some(1 + below(9), 'abcdefghij')).join(' ')}${below(2) ? '\n' : ' '}<${value}>${below(3) ? ' ' : '\r\n'}`;
    }
    const usual = await findingsOf(whole);
    const cleaned = sensitive.redact(whole, usual);
    equal(`round ${round}: nothing planted is left`, planted.filter((value) => cleaned.includes(value)), []);
    equal(`round ${round}: nothing else is gone`, cleaned.replace(/<[^<>]*>/g, '<>'), planted.reduce((rest) => rest, whole.replace(/<[^<>]*>/g, '<>')));
    equal(`round ${round}: a second scan finds nothing`, await short(cleaned), []);
    equal(`round ${round}: in small parts`, await findingsOf(whole, { step: 20 + below(200), ahead: 700 + below(400) }), usual);
  }
});

/* ---------- Indicators of compromise ---------- */

const indicators = async (text, options) => (await ioc.extract(text, options)).items;
const listed = async (text) => (await indicators(text)).filter((item) => !item.derived).map((item) => `${item.kind} ${item.value}`);

await run('ioc', async () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from('abc'), ...Array.from({ length: 130 }, (_, length) => Buffer.from(randomBytes(length)))]) equal(`SHA-256 of ${bytes.length} bytes`, Buffer.from(ioc.sha256(bytes)).toString('hex'), sha256(bytes));
  for (const [address, coin] of known.coins) equal(`coin ${address}`, (await indicators(`pay ${address} now`)).filter((item) => item.kind === 'crypto').map((item) => item.coin), coin ? [coin] : []);
  equal('a coin address in capitals', await listed(`pay ${known.coins.find(([address]) => address.startsWith('bc1q'))[0].toUpperCase()}`), [`crypto ${known.coins.find(([address]) => address.startsWith('bc1q'))[0]}`]);

  for (const [text, ...wanted] of [
    // Every way of writing an address so that no one opens it.
    ...['evil[.]com', 'evil(.)com', 'evil{.}com', 'evil[dot]com', 'evil(dot)com', 'evil [.] com', 'evil[.com', 'evil.]com', 'evil\\.com', 'evil[ . ]com', 'evil[DOT]com', 'evil。com', 'evil.[com]', 'evil<.>com', 'EVIL[.]COM'].map((text) => [text, 'domain evil.com']),
    ...['hxxp://evil.com/a', 'hXXp://evil.com/a', 'h**p://evil.com/a', 'hxxp[:]//evil[.]com/a', 'hxxp[://]evil[.]com/a', 'http[:]//evil.com/a', 'hxxp:[//]evil.com/a', 'meow://evil.com/a', 'http://evil[.]com[/]a', 'hxtp://evil.com/a', 'hxxp(:)//evil.com/a'].map((text) => [text, 'url http://evil.com/a']),
    ['hxxps://evil.com/a', 'url https://evil.com/a'], ['http[s]://evil.com/a', 'url https://evil.com/a'], ['fxp://evil.com/a', 'url ftp://evil.com/a'], ['bad[at]evil.com', 'email bad@evil.com'], ['bad(@)evil[.]com', 'email bad@evil.com'], ['bad [at] evil [dot] com', 'email bad@evil.com'], ['1[.]2[.]3[.]4', 'ipv4 1.2.3.4'], ['1.2.3[.]4', 'ipv4 1.2.3.4'], ['2606[:]4700[:][:]1111', 'ipv6 2606:4700::1111'],
    // Addresses in running text.
    ['See https://Evil.com/A(b)c).', 'url https://evil.com/A(b)c'], ['<a href="https://evil.com/?q=1&amp;x">', 'url https://evil.com/?q=1&x'], ['(http://1.2.3.4:8080/a)', 'url http://1.2.3.4:8080/a'], ['http://[2606:4700:0::1]/x', 'url http://[2606:4700::1]/x'], ['https://u:p@evil.com/', 'url https://u:p@evil.com/'], ['https://evil.com, https://evil.net.', 'url https://evil.com', 'url https://evil.net'], ['http://intranet/x', 'url http://intranet/x'], ['http://evil.notatld/x'],
    ['get evil.com/gate.php?x=1.', 'url evil.com/gate.php?x=1'], ['evil.com:8080', 'domain evil.com'], ['www.evil.co.uk and a_b.evil.com', 'domain www.evil.co.uk', 'domain a_b.evil.com'], ['münchen.de xn--mnchen-3ya.de', 'domain münchen.de', 'domain xn--mnchen-3ya.de'], ['evil.com.', 'domain evil.com'], ['main.cpp System.Net array.map( x.name = 1 3.14 e.g. etc.'], ['git@github.com:a/b'], ['mira@evil.com', 'email mira@evil.com'],
    ['10.0.0.0/8, 1.2.3.0/24 and 2606:4700::/32', 'cidr 10.0.0.0/8', 'cidr 1.2.3.0/24', 'cidr 2606:4700::/32'], ['1.2.3.4/99 1.2.3.4:443 1.2.3.4:99999', 'ipv4 1.2.3.4'], ['version 1.2.3.4, Chrome/1.2.3.4, 1.2.3.4.5, 01.2.3.4, section 1.2.3.4'], ['x[16::] at 12:30:45 a::b'],
    // Hashes and numbers.
    [`${sha256('a').slice(0, 32)} ${sha256('b').slice(0, 40).toUpperCase()} ${sha256('c')} ${sha256('d')}${sha256('e')}`, `sha256 ${sha256('c')}`, `sha1 ${sha256('b').slice(0, 40)}`, `md5 ${sha256('a').slice(0, 32)}`, `sha512 ${sha256('d')}${sha256('e')}`],
    [`${'0'.repeat(32)} ${'1234'.repeat(8)} ${sha256('a').slice(0, 33)} x${sha256('a')} ${'abab'.repeat(8)}`], ['CVE-2021-44228, cve-2014-0160 CVE\u20112017\u20110144 CVE-1990-1 CVE-2021-1', 'cve CVE-2021-44228', 'cve CVE-2014-0160', 'cve CVE-2017-0144'], ['T1059.001 TA0011 T1566, T2059 T10591 XT1059', 'attack T1059.001', 'attack TA0011', 'attack T1566'], ['AS13335 ASN 64500 AS0 AS99999999999', 'asn AS13335', 'asn AS64500'],
    ['3073:abcDEFghi123+/xyz:QWErtyABC 100:abcDEFghi:QWErtyABC'], [`${'abcdef'.repeat(5)}ab ${'abcdeabcde'.repeat(4)}`], ['CVE-1998-0001 CVE-1999-0001', 'cve CVE-1999-0001'], ['AS4294967294 AS4294967295 AS4294967296', 'asn AS4294967294'], ['version 1[.]2[.]3[.]4', 'ipv4 1.2.3.4'], ['https://evil.com/a_(b)_(c)))', 'url https://evil.com/a_(b)_(c)'], ['http://evil.com/x) http://evil.com/[y]]', 'url http://evil.com/x', 'url http://evil.com/[y]'],
    ['3072:abcDEFghi123+/xyz:QWErtyABC 12:30:45 1:23456:7890', 'ssdeep 3072:abcDEFghi123+/xyz:QWErtyABC'], ['00-1A-2B-3C-4D-5E', 'mac 00:1a:2b:3c:4d:5e'],
    // Files and keys.
    ['open(evil.exe) evil(1).exe (run.sh) a(b(c.dll', 'file evil.exe', 'file evil(1).exe', 'file run.sh', 'file c.dll'],
    ['invoice.zip run.sh payload.EXE Node.js evil[.]zip a.b.dll', 'domain evil.zip', 'file invoice.zip', 'file run.sh', 'file payload.EXE', 'file a.b.dll'], ['C:\\Users\\Public Files\\a.exe and \\\\host\\share\\x.dll.', 'path C:\\Users\\Public Files\\a.exe', 'path \\\\host\\share\\x.dll'], ['"C:\\\\Temp\\\\a.exe"', 'path C:\\Temp\\a.exe'], ['%APPDATA%\\Micro soft\\run.ps1, C:\\Users\\.ssh', 'path %APPDATA%\\Micro soft\\run.ps1', 'path C:\\Users\\.ssh'],
    ['/tmp/.x/kworker, ~/.ssh/id_rsa and /etc/passwd; and/or /x', 'path /tmp/.x/kworker', 'path ~/.ssh/id_rsa', 'path /etc/passwd'], ['HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\Run and HKCU\\Software\\x.', 'registry HKLM\\SOFTWARE\\Microsoft\\Windows NT\\Run', 'registry HKCU\\Software\\x'], ['HKLM:\\Software\\a', 'registry HKLM\\Software\\a'], ['nothing at all.']
  ]) equal(`in ${text.slice(0, 70)}`, await listed(text), wanted);

  const report = await ioc.extract('see hxxp://evil[.]com:81/a\nevil.com, EVIL.com:82 and 10.0.0.1\nhttp://evil.com:81/a d41d8cd98f00b204e9800998ecf8427e x.zip');
  equal('counts, lines, ports and notes', report.items.map(({ kind, value, count, line, ports, safe, derived, note }) => [kind, value, count, line, ports.join(), safe, derived, note]), [['url', 'http://evil.com:81/a', 2, 1, '81', 1, false, undefined], ['domain', 'evil.com', 4, 1, '81,82', 0, false, undefined], ['ipv4', '10.0.0.1', 1, 2, '', 0, false, 'private'], ['md5', 'd41d8cd98f00b204e9800998ecf8427e', 1, 3, '', 0, false, 'empty'], ['file', 'x.zip', 1, 3, '', 0, false, 'ending']]);
  const mixed = 'to evil.[de] and evil.com:81/a or evil.net/b, 10.1.0.0/16 1.2.3.0/32 1.2.3.0/33 2606:4700::/128 2606:4700::/129 ::1 ::1/128 127.0.0.1 fe80::1 x.exe a.b.zip run.zip user@evil.org http://1.2.3.4:99/';
  equal('places, ports and notes', (await indicators(mixed)).filter((item) => !item.derived).map(({ kind, value, from, note, ports }) => [kind, value, mixed.slice(from, from + 7), note, ports.join()]), [
    ['url', 'evil.com:81/a', 'evil.co', undefined, '81'], ['url', 'evil.net/b', 'evil.ne', undefined, ''], ['url', 'http://1.2.3.4:99/', 'http://', undefined, '99'], ['domain', 'evil.de', 'evil.[d', undefined, ''], ['ipv4', '1.2.3.0', '1.2.3.0', undefined, ''], ['ipv4', '127.0.0.1', '127.0.0', 'private', ''],
    ['ipv6', '2606:4700::', '2606:47', undefined, ''], ['ipv6', '::1', '::1 ::1', 'private', ''], ['ipv6', 'fe80::1', 'fe80::1', 'private', ''], ['cidr', '10.1.0.0/16', '10.1.0.', 'private', ''], ['cidr', '1.2.3.0/32', '1.2.3.0', undefined, ''], ['cidr', '2606:4700::/128', '2606:47', undefined, ''], ['cidr', '::1/128', '::1/128', 'private', ''],
    ['email', 'user@evil.org', 'user@ev', undefined, ''], ['file', 'x.exe', 'x.exe a', undefined, ''], ['file', 'a.b.zip', 'a.b.zip', undefined, ''], ['file', 'run.zip', 'run.zip', 'ending', '']]);
  equal('long names', [(await listed(`${'a'.repeat(63)}.com`)).length, (await listed(`${'a'.repeat(64)}.com`)).length, (await listed(`${`${'a'.repeat(49)}.`.repeat(5)}com`)).length, (await listed(`${`${'a'.repeat(49)}.`.repeat(5)}aa.com`)).length, (await listed(`${`${'a'.repeat(49)}.`.repeat(5)}aaaa.com`)).length], [1, 0, 1, 0, 0]);
  equal('totals', [report.total, report.lines, report.complete, (await ioc.extract('http://evil.com/a')).items[1].derived], [7, 3, true, true]);
  equal('a stopped reading gives nothing', await ioc.extract('evil[.]com '.repeat(400000), { keepGoing: () => false }), null);

  // Written safely and read again, everything is what it was.
  for (const item of [...report.items, ...(await indicators('https://u:p@a.evil.com:8/x?y=z.w#q 2606:4700::1111 http://[2606:4700::1111]/x 1.2.3.0/24 2606:4700::/32 bad.guy@evil.com ftp://evil.com/a C:\\a\\b.exe'))]) {
    const safe = ioc.defang(item.kind, item.value);
    if (['url', 'domain', 'ipv4', 'ipv6', 'cidr', 'email'].includes(item.kind)) equal(`${safe} can not be opened`, /https?:\/\/|\w\.\w+(?:[/:]|$)/.test(item.kind === 'url' ? safe.split('/').slice(0, 3).join('/') : safe), false);
    equal(`${safe} means ${item.value}`, (await indicators(safe)).find((found) => found.kind === item.kind)?.value, item.value);
  }
  // Places in the text as written: lines never move.
  for (let round = 0; round < 150; round += 1) {
    const planted = new Map();
    const rows = Array.from({ length: 2 + below(30) }, (_, index) => {
      if (below(2)) return some(below(30), 'abc de');
      const [kind, value] = [['domain', `${some(8, 'abcdefgh')}.net`], ['ipv4', `${1 + below(9)}.${below(256)}.${below(256)}.${below(256)}`], ['url', `https://${some(7, 'abcdefgh')}.com/${some(5)}`], ['email', `${some(5, 'xyz')}@${some(6, 'abcdefgh')}.org`], ['sha256', sha256(some(5))]][below(5)];
      if (!planted.has(`${kind} ${value}`)) planted.set(`${kind} ${value}`, index + 1);
      return `at ${below(2) ? ioc.defang(kind, value) : value} seen`;
    });
    const text = rows.join('\n');
    const items = await indicators(text);
    equal(`round ${round}: all found on their lines`, items.filter((item) => !item.derived).map((item) => `${item.kind} ${item.value} ${item.line}`).sort(), [...planted].map(([name, line]) => `${name} ${line}`).sort());
    equal(`round ${round}: in small parts`, await indicators(text, { step: 20 + below(100), ahead: 200 + below(200) }), items);
    const safe = await ioc.refang(text);
    equal(`round ${round}: places in the original`, [safe.text.split('\n').length, ...[...safe.text.matchAll(/ seen/g)].map((match) => text.slice(safe.back(match.index), safe.back(match.index) + 5))], [rows.length, ...[...text.matchAll(/ seen/g)].map(() => ' seen')]);
    equal(`round ${round}: the same meaning in small parts`, (await ioc.refang(text, { step: 40 })).text, safe.text);
  }

  // What is to be left out.
  const ignore = ioc.readIgnored('evil.com # ours\n*.corp.example\n10.0.0.0/8\n2606:4700::/32\n8.8.8.8\n1.2.3.4/40\nC:\\a.exe\n');
  equal('lines that make no sense', ignore.wrong, ['1.2.3.4/40']);
  const left = async (text) => (await indicators(text)).filter((item) => !ioc.isIgnored(item, ignore)).map((item) => item.value);
  equal('what stays', await left('evil.com www.evil.com notevil.com http://x.evil.com/a http://10.2.3.4/ a@evil.com 10.9.9.9 11.0.0.1 10.1.0.0/16 8.0.0.0/7 8.8.8.8 8.8.4.4 2606:4700::1 2606:4701::1 a.corp.example C:\\a.exe C:\\b.exe'), ['notevil.com', '11.0.0.1', '8.8.4.4', '2606:4701::1', '8.0.0.0/7', 'C:\\b.exe']);

  // Files for other programs.
  const items = await indicators('http://evil.com/a,b evil.com 1.2.3.4 2606:4700::1 1.2.3.0/24 a@evil.com C:\\dir\\it.exe /tmp/x/y HKLM\\Software\\a CVE-2021-44228 T1059.001 TA0011 AS64500 00:1a:2b:3c:4d:5e münchen.de x.exe 0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe');
  const csv = ioc.toCsv([...items, { kind: 'file', value: '=cmd"1".exe', count: 1, line: 1, ports: [] }], (item) => item.value).split('\r\n');
  equal('CSV', [csv[0], csv[1], csv.at(-2), csv.at(-1), csv.length], ['type,indicator,count,first_line,ports,note', 'url,"http://evil.com/a,b",1,1,,', `file,"'=cmd""1"".exe",1,1,,`, '', items.length + 3]);
  let serial = 0;
  const stix = ioc.toStix(items, { now: new Date(0), uuid: () => `00000000-0000-4000-8000-${String(serial += 1).padStart(12, '0')}` });
  equal('STIX objects', [stix.left, stix.bundle.objects.map((object) => object.type).filter((type) => type !== 'indicator'), stix.bundle.objects[0].id, stix.bundle.objects[0].valid_from], [2, ['vulnerability', 'attack-pattern'], 'indicator--00000000-0000-4000-8000-000000000001', '1970-01-01T00:00:00.000Z']);
  equal('STIX patterns', stix.bundle.objects.filter((object) => object.pattern).map((object) => object.pattern), ["[url:value = 'http://evil.com/a,b']", "[domain-name:value = 'evil.com']", "[domain-name:value = 'xn--mnchen-3ya.de']", "[ipv4-addr:value = '1.2.3.4']", "[ipv6-addr:value = '2606:4700::1']", "[ipv4-addr:value = '1.2.3.0/24']", "[email-addr:value = 'a@evil.com']", "[file:name = 'x.exe']",
    "[file:name = 'it.exe' AND file:parent_directory_ref.path = 'C:\\\\dir']", "[file:name = 'y' AND file:parent_directory_ref.path = '/tmp/x']", "[windows-registry-key:key = 'HKEY_LOCAL_MACHINE\\\\Software\\\\a']", '[autonomous-system:number = 64500]', "[mac-addr:value = '00:1a:2b:3c:4d:5e']"]);
});

/* ---------- The same text in other clothes ---------- */

const eachLine = (write) => (text) => text.split('\n').map(write).join('\n');
const inJson = (text) => JSON.stringify({ log: text });
const inHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// What a text looks like after other programs had it. None of it may change what is found.
const CLOTHES = {
  'as it is': (text) => text, 'Windows lines': (text) => text.replace(/\r?\n/g, '\r\n'), 'set in': eachLine((line) => `    ${line}`), tabs: eachLine((line) => `\t\t${line}`),
  reply: eachLine((line) => `> ${line}`), 'numbered lines': eachLine((line, index) => `${index + 1}: ${line}`), 'numbered as by cat': eachLine((line, index) => `   ${index + 1}\t${line}`), grep: eachLine((line, index) => `src/a.txt:${index + 1}:${line}`),
  added: eachLine((line) => `+${line}`), removed: eachLine((line) => `-${line}`), comment: eachLine((line) => `# ${line}`), 'other comment': eachLine((line) => `// ${line}`),
  log: eachLine((line) => `2026-01-02T03:04:05Z INFO  ${line}`), 'other log': eachLine((line) => `[2026-01-02 03:04:05] [worker-1] DEBUG app: ${line}`), syslog: eachLine((line) => `Jan  2 03:04:05 host app[12]: ${line}`),
  JSON: inJson, 'JSON lines': (text) => `{"n":1}\n${inJson(text)}\n{"n":2}`, 'a list': (text) => JSON.stringify(['x', text, 'y']), 'JSON in JSON': (text) => inJson(inJson(text)),
  'CSV cell': (text) => `id,note\n1,"${text.replace(/"/g, '""')}"\n`, 'web page': (text) => `<pre>${inHtml(text)}</pre>`, 'byte order mark': (text) => `\ufeff${text}`, 'far below': (text) => `${'word '.repeat(300)}\n${text}`, twice: (text) => `${text}\n\n${text}`
};
const isJsonText = (text) => text.split('\n').every((line) => { try { JSON.parse(line); return true; } catch { return false; } });

await run('formats', async () => {
  const clean = async (text) => { const hits = sensitive.choose(await sensitive.inspect(text)); return { hits, text: sensitive.redact(text, hits) }; };
  const known = JSON.parse(fixture('formats.json').toString('utf8'));
  for (const [form, kind, pattern, halves] of known) {
    const secret = halves.join('');
    const text = pattern.replaceAll('\u00a4', () => secret);
    for (const [name, dress] of Object.entries(CLOTHES)) {
      const dressed = dress(text);
      const after = (await clean(dressed)).text;
      // JSON writes the letters of the value anew where it has to.
      const forms = [secret, name === 'web page' ? inHtml(secret) : secret, secret.slice(1, -1)];
      equal(`${form}, ${kind}, ${name}: ${JSON.stringify(dressed).slice(-160)}`, [forms.some((item) => after.includes(item)), !name.startsWith('JSON') || isJsonText(after)], [false, true]);
    }
  }
  equal('formats', new Set(known.map(([form]) => form)).size > 45, true);

  // Indicators: a report in other clothes gives the same list.
  const report = 'Beacon to https://evil-site.com/gate.php?id=1&k=2 and http://185.220.101.7:8080/a on 2024.\nDrop C:\\Users\\Public\\new.exe and /tmp/.x/run.sh\nKey HKCU\\Software\\Run\\note\nMail bad@evil-site.com host cdn.bad-host.net 45.9.148.3\nHash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 CVE-2021-44228 T1059.001 AS64500\nIPv6 2606:4700:4700::1111 net 45.9.148.0/24 mac 00:1a:2b:3c:4d:5e';
  const indicators = async (text) => (await ioc.extract(text)).items.filter((item) => !item.derived).map((item) => `${item.kind} ${item.value}`).sort();
  const plain = await indicators(report);
  equal('indicators of the report', plain.length, 15);
  for (const [name, dress] of Object.entries({ ...CLOTHES, 'JSON of PHP': (text) => inJson(text).replace(/\//g, '\\/'), links: (text) => text.replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>'), 'Markdown links': (text) => text.replace(/(https?:\/\/\S+)/g, '[x]($1)') })) equal(`indicators, ${name}`, await indicators(dress(report)), plain);
  const inside = await ioc.extract(`{"a":1}\n${inJson(report)}`);
  equal('line of an indicator inside JSON', inside.items.map((item) => item.line).every((line) => line === 2), true);
  equal('a path that is no JSON keeps its signs', await indicators('open "C:\\temp\\new.exe" now'), ['path C:\\temp\\new.exe']);

  // The layers: a place in the text inside leads back to the same letter.
  for (const dress of Object.values(CLOTHES)) {
    const text = dress('alpha "beta" <gamma>\ndelta & epsilon\\zeta');
    for (const layer of [...await patterns.unwrap(text), await patterns.openJson(text)].filter(Boolean)) {
      const wrong = [...layer.text].filter((sign, at) => /[a-z]/.test(sign) && text[layer.back(at)] !== sign);
      equal(`places in ${JSON.stringify(text).slice(0, 60)}`, [wrong.join(''), layer.back(layer.text.length)], ['', text.length]);
    }
  }

  // Numbers in JSON: quotes only where the number stood alone.
  for (const [text, expected] of [
    ['{"a":"cards: 4539578763621486, 4539578763621486]","n":4539578763621486}', '{"a":"cards: [CARD], [CARD]]","n":"[CARD]"}'],
    ['{"a":"say \\"[4539578763621486]\\"","b":[4539578763621486]}', '{"a":"say \\"[[CARD]]\\"","b":["[CARD]"]}'],
    ['{"a":"password: abc12345\\\\\\"","b":1}', '{"a":"password: [PASSWORD]\\"","b":1}'],
    ['{"a":"login a password ]x1","n":[1,2]}', '{"a":"login a password [PASSWORD]","n":[1,2]}'],
    ['password=$yUrcckhXK7Qr7a', 'password=[PASSWORD]'], ['password=$DB_PASSWORD', 'password=$DB_PASSWORD'], ['password=$this->password', 'password=$this->password'],
    ['2a00:1450:4001:81b:0:0:0:200e', '[IP]'], ['h:5432:shop:mira:kettle-42', 'h:5432:shop:mira:[PASSWORD]']
  ]) equal(`cleaned ${text}`, (await clean(text)).text, expected);

  // Personal data in the same clothes, also as part of a web address.
  for (const [kind, value] of [['email', 'mira.k@acme.com'], ['phone', '+90 532 123 45 67'], ['phone', '(212) 555-9876'], ['card', '4539 5787 6362 1486'], ['card', '4539578763621486'], ['iban', 'GB82 WEST 1234 5698 7654 32'], ['national-id', '10000000146'], ['national-id', '536-22-1234'], ['ip', '8.8.4.4'], ['ip', '2606:4700::1111'], ['mac', '00:1a:2b:3c:4d:5e'], ['token', `ghs_${'aB3'.repeat(12)}`]]) {
    for (const place of [value, `a\n${value}\nb`, `a,${value},b`, `Value: ${value}`, JSON.stringify({ value }), `<v>${value}</v>`, `https://a.io/x/${encodeURIComponent(value)}/y`]) {
      for (const [name, dress] of Object.entries(CLOTHES)) {
        const { hits, text } = await clean(dress(place));
        equal(`${kind} ${place}, ${name}`, [hits.length > 0, text.includes(value) || text.includes(encodeURIComponent(value))], [true, false]);
      }
    }
  }

  // Each way of naming a value: exactly what is found, under which name.
  const named = async (text) => sensitive.choose(await sensitive.inspect(text)).map((hit) => `${hit.kind} ${hit.name}=${text.slice(hit.from, hit.to)}`);
  for (const [text, ...expected] of [
    ['- name: DB_PASSWORD\n  value: kettle-42x', 'password DB_PASSWORD=kettle-42x'], ['{"key":"api_key","value":"kettle-42x"}', 'secret api_key=kettle-42x'], ['- name: COLOUR\n  value: kettle-42x'],
    ['<input name="password" value="kettle-42x">', 'password password=kettle-42x'], ['<input value="kettle-42x" type="text" name="password">', 'password password=kettle-42x'], ['<input name="city" value="kettle-42x">'],
    ['Content-Disposition: form-data; name="password"\r\n\r\nkettle-42x\r\n--b', 'password password=kettle-42x'], ['Content-Disposition: form-data; name="password"\r\nContent-Type: text/plain\r\n\r\nkettle-42x\r\n--b', 'password password=kettle-42x'],
    ["define('DB_PASSWORD', 'kettle-42x');", 'password DB_PASSWORD=kettle-42x'], ['form.append("password", "kettle-42x")', 'password password=kettle-42x'], ['env["API_KEY"] = "kettle-42x"', 'secret API_KEY=kettle-42x'], ["define('CITY', 'kettle-42x');"],
    ['The password is kettle-42x now', 'password password=kettle-42x'], ['| password | kettle-42x |', 'password password=kettle-42x'], ['The password is required now'], ['The password is wrong'],
    ['run --password kettle-42x --v', 'password --password=kettle-42x'], ['run --city kettle-42x --v'], ['run --password --v'], ['mysql -u root -pkettle-42x shop', 'password mysql -p=kettle-42x'], ['mkdir -p kettle-42x'], ["sshpass -p 'kettle 42x' ssh a", 'password sshpass -p=kettle 42x'],
    ['curl -u mira:kettle-42x https://a.io', 'password curl -u=kettle-42x'], ["curl --user 'mira:kettle 42x' https://a.io", 'password curl -u=kettle 42x'], ['curl -u mira https://a.io'], ['sort -u mira:kettle-42x'],
    ['ENV DB_PASSWORD kettle-42x\n', 'password DB_PASSWORD=kettle-42x'], ['setx API_KEY kettle-42x\n', 'secret API_KEY=kettle-42x'], ['ENV PATH kettle-42x\n'], ['machine a.io login mira password kettle-42x\n', 'password password=kettle-42x'], ['requirepass kettle-42x\n', 'password requirepass=kettle-42x'],
    ['h:5432:shop:mira:kettle-42x\n', 'password .pgpass=kettle-42x'], ['*:*:*:mira:kettle-42x', 'password .pgpass=kettle-42x'], ['h:54:shop:mira:kettle-42x'],
    ['user,password,city\nmira,kettle-42x,Izmir\nlin,"moon,42x",Bonn\n', 'password password=kettle-42x', 'password password=moon,42x'], ['user;token\nmira;kettle-42x\n', 'secret token=kettle-42x'], ['user\tpassword\nmira\tkettle-42x\n', 'password password=kettle-42x'],
    ['| user | password |\n|---|---|\n| mira | kettle-42x |\n', 'password password=kettle-42x'], ['user,password\nmira,kettle-42x,3\n'], ['user,city\nmira,kettle-42x\n'], ['| user | password |\n\nmira | kettle-42x\n'],
    ['Cookie: a=kettle; b=42', 'cookie a=kettle', 'cookie b=42'], ['Cookie: a=[COOKIE]; b=42', 'cookie b=42'], ['Set-Cookie: sid=[COOKIE-3]; Path=/'], ['Set-Cookie: sid=${sid}; Path=/'], ['password=[PASSWORD]&x=1'], ['password=[PHONE-12] y'], ['password=[kettle-42x', 'password password=[kettle-42x'],
    ['say "password=\\"kettle-42x\\"" twice', 'password password=kettle-42x'], ['x = "password: kettle42x\\" y"', 'password password=kettle42x'], ['password=kettle-42\\\nnext', 'password password=kettle-42\\'],
    ['id,note\n1,"{""password"":""kettle-42x""}"\n', 'password password=kettle-42x'], ['&lt;password&gt;kettle-42x&lt;/password&gt;', 'password password=kettle-42x'], ['?q=%7B%22password%22%3A%22kettle-42x%22%7D', 'password password=kettle-42x'],
    ['Cookie: a="kettle 42"; b=42', 'cookie a="kettle 42"', 'cookie b=42'], ['Set-Cookie: sid="kettle"; Path=/', 'cookie sid="kettle"'], ['{"h":"Cookie: a=b; c=\\"x\\""}', 'cookie a=b', 'cookie c=\\"x\\"'], ['{"h":"Cookie: a=","b":"kettle"}'],
    ['{"a":"login b password kettle42x\\nRUN \\"b\\""}', 'password password=kettle42x'], ['{"a":"login b password kettle42x","c":"d"}', 'password password=kettle42x'], ['{"a":"ENV API_KEY kettle42x\\ty\\nz"}', 'secret API_KEY=kettle42x'], ['{"a":"ENV API_KEY kettle\\\\n42x\\nz"}', 'secret API_KEY=kettle\\\\n42x'],
    ['{"a":"password is kettle42x\\"z\\"","b":1}', 'password password=kettle42x\\"z\\"'], ['x = "ENV API_KEY kettle42x\\" y"', 'secret API_KEY=kettle42x\\"'], ['x="Cookie: a=kettle\\"', 'cookie a=kettle'],
    ['{"a":{"password":null,"b":"kettle-42x"}}'], ['{"a":"</b>password</b>","n":[1,2]}'], ['["password","kettle"]'],
    ['{"log":"the \\u0070assword: kettle-42x"}', 'password password=kettle-42x'], ['{"log":"user,password\\nmira,kettle\\u002d42x\\n"}', 'password password=kettle\\u002d42x']
  ]) equal(`named: ${JSON.stringify(text)}`, await named(text), expected);

  // What each layer makes of a text.
  const opened = async (text) => (await patterns.unwrap(text)).map((layer) => layer.text);
  for (const [text, ...expected] of [
    ['nothing here'], ['a "b" c'], ['x "a\\"b\\u0041\\/\\t\\z" y', 'x \na"bA/\tz\n y'], ['"open \\" and\n"a\\nb"', '"open \\" and\n\na\nb\n'], ['a,"b ""c"" d",e', 'a,\nb "c" d\n,e'], ['a,"b\nc",e', 'a,\nb\nc\n,e'],
    ['&lt;a&gt; &amp;amp; &#39;', "<a> &amp; '", "<a> & '"], ['%22a%3A b%zz %C3', '"a: b%zz %C3'], ['100%25 of', '100% of'], ['<pre class="x">a</pre>b', '\na\nb'],
    ['++90', '+90', '90'], ['> > a\n+b\n-c\n# d\n12: e\n3|f\nx.py:4:g', 'a\nb\nc\nd\ne\nf\ng'], ['2026-01-02 03:04:05,678 ERROR [main] app.Main: x\nJan  2 03:04:05 host cron[7]: y', 'x\ny'], ['--password x\n++y']
  ]) equal(`opened: ${JSON.stringify(text)}`, await opened(text), expected);
  const json = async (text) => (await patterns.openJson(text))?.text ?? null;
  equal('opened JSON', [await json('{"a":"b"}'), await json('"C:\\temp"'), await json('{"a":"b\\nc"}'), await json('{"a":"b\\nc"}\nno {"a":"b\\nc"}\n[{"a":"d\\\\e"}]\n')], [null, null, '{"a":\nb\nc\n}', '{"a":\nb\nc\n}\nno {"a":"b\\nc"}\n[{"a":\nd\\e\n}]\n']);
  let asked = 0;
  const later = { keepGoing: () => (asked += 1) < 1 };
  const long = `${inJson(report)}\n`.repeat(20000);
  equal('stopped while texts are opened', [await patterns.unwrap(long, later), await patterns.openJson(long, later)], [null, undefined]);
  const few = await sensitive.inspect('password\nx,password\n' + 'a,kettle-42x\n'.repeat(50), { limit: 20 });
  equal('no more than asked for', [few.found.length, few.complete], [20, false]);

  // Whatever is put together at random: places in order, JSON stays JSON, parts change nothing, safe spellings can be read back.
  const signs = [' ', '\n', '\r\n', '\t', ', ', '; ', '=', ': ', '="', '" ', "='", "' ", ' (', ') ', '|', '<b>', '</b>', '&', '/', '\\', '\\n', '%20', '","', '":"', '{"a":"', '"}', '[', ']', '\\"', '""', ' is ', '. ', '\u3002', '\u{1f600}'];
  const things = [() => pick(['password', 'token', 'api_key', 'PIN', 'user', 'x']), () => randomText(1 + below(14)), () => '4539578763621486', () => '+905321234567', () => 'a@b.com', () => '8.8.4.4', () => '2606:4700::1111', () => 'http://evil.com/a', () => `ghs_${'aB3'.repeat(12)}`, () => pick(['Bearer ', 'Cookie: a=b; c=', 'curl -u ', 'ENV ', 'mysql -p', 'login a password ', 'hxxp://', '[.]', '-----BEGIN PRIVATE KEY-----\n', 'C:\\', 'HKLM\\', '/tmp/', 'CVE-2021-1234'])];
  const pick = (list) => list[below(list.length)];
  const randomText = (length) => Array.from({ length }, () => pick([...'abcXYZ0189'])).join('');
  for (let round = 0; round < 2500; round += 1) {
    const text = Array.from({ length: 2 + below(14) }, () => pick(things)() + pick(signs)).join('');
    const { hits } = await clean(text);
    equal(`places in ${JSON.stringify(text)}`, hits.every((hit, index) => hit.from >= (index ? hits[index - 1].to : 0) && hit.to > hit.from && hit.to <= text.length), true);
    const whole = JSON.stringify({ note: text, n: [1, 2] });
    const after = (await clean(whole)).text;
    equal(`still JSON: ${whole} as ${after}`, isJsonText(after), true);
    equal(`in parts: ${JSON.stringify(text)}`, [sensitive.choose(await sensitive.inspect(text, { step: 40, ahead: 900 })), await ioc.extract(text, { step: 40, ahead: 900 })], [hits, await ioc.extract(text)]);
    for (const { kind, value } of (await ioc.extract(text)).items) if (['url', 'domain', 'ipv4', 'ipv6', 'cidr'].includes(kind)) equal(`written safely: ${value}`, (await ioc.extract(ioc.defang(kind, value))).items.find((item) => item.kind === kind)?.value, value);
  }
});

/* ---------- Texts made to be slow ---------- */

await run('patterns-slow', async () => {
  const size = 400_000;
  const fill = (part) => part.repeat(Math.ceil(size / part.length));
  const texts = Object.fromEntries(['a', 'a.', '1', '1 ', 'a@', '[.]', 'a[.]', '\\a', 'a\\.', 'password=', 'password="', 'pass=(', 'pass=${', 'pass="\\\\', '-----BEGIN PRIVATE KEY-----', 'eyJ', 'eyJhbGciOiJIUzI1NiJ9.', 'http://', 'a:', '1:', '/tmp/', 'C:\\a b', 'HKLM\\a ', 'curl ', 'curl -u ', 'Bearer ', '<password ', '<password>', ' ', '\n', '-', 'ab12', 'born', 'tel: 1 ', 'AIza', '1A', 'GB82', '+1 ', '%40', '$2b$', '"', '\\"', ',"', ',""', ',"a\n', '&lt;', '&amp;amp;', '%22', '<pre ', '> ', '+\n', '1:', 'a.b:1:', '2026-01-01 00:00:00 [a] ', 'h:5432:a:b:', 'name="xy"\n\t \n ', '{"a":"b\\"c"},', 'password,b\n', 'ş.', '_', 'sk-', 'Cookie: a=1;'].map((part) => [part, fill(part)]));
  Object.assign(texts, { 'open brackets': `http://a.com/${fill('(')}`, 'closing brackets': `http://a.com/${fill(')')}`, 'one long value': `password="${fill('a')}`, 'one long key': `-----BEGIN PRIVATE KEY-----\n${fill('QUJD')}`, 'one long token': `sk-${fill('a1')}`, 'spaces in a path': `C:\\${fill('a ')}`, 'many cookies': `Cookie: a=1;${fill(' b=2;')}`, 'one curl': `curl ${fill('-u ')}`, 'one string': `"${fill('\\"')}`, 'one cell': `,${fill('""a')}` });
  for (const [name, text] of Object.entries(texts)) {
    for (const [what, look] of [['sensitive', () => sensitive.inspect(text)], ['ioc', () => ioc.extract(text)]]) {
      const start = Date.now();
      await look();
      const time = Date.now() - start;
      equal(`${what}: ${name.replace(/\n/g, '\\n')} took ${time} ms`, time < 2500, true);
    }
  }
});

rmSync(work, { recursive: true, force: true });
if (failures.length) console.log(`\n${failures.length} failure(s), seed ${seed}:\n  ${failures.slice(0, 40).join('\n  ')}`);
assert.equal(failures.length, 0, 'The analysis engines did not match the reference programs.');
console.log(`  ${process.env.ANALYSIS_ONLY}: ${checked} checks (seed ${seed})`);
