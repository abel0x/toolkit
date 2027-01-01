#!/usr/bin/env node
/* The engines behind the Analysis tools, run in Node against independent
   programs: archives made and read by other software (tests/fixtures/analysis),
   GNU strings, cmp, diff and grep, zlib, Node's HTTP parser, tshark, pyelftools,
   pefile and LIEF, and recordings and logs that browsers and logging libraries
   wrote. Then the same engines on thousands of cut and damaged files, where they may refuse but never hang, crash or invent data.
   Needs strings and readelf (binutils), cmp and diff (diffutils) and grep. ANALYSIS_ONLY=har,log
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
  const waiting = ['hostile', 'har-nested', 'hidden', 'damage', 'inflate', 'compare', 'binary', 'archive,types', 'har', 'har-secrets', 'http', 'log', 'patterns,ioc', 'sensitive', 'formats', 'patterns-slow', 'pcap', 'pcap-tcp', 'pcap-talk', 'programs'];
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
  console.log('Analysis vectors passed: DEFLATE, archives, damaged files, bytes, file types, comparisons, HAR recordings, HTTP messages, logs, check digits and addresses, network captures and programs match the software they were compared with.');
  process.exit(0);
}

const root = new URL('../', import.meta.url);
const fixtures = new URL('./fixtures/analysis/', import.meta.url);

// The scripts attach to window; run here in Node's own realm, which keeps typed arrays fast.
const window = {};
for (const name of ['zip', 'binary', 'inflate', 'archive', 'file-compare', 'json-exact', 'secret-names', 'har', 'http-message', 'log', 'pcap', 'md5', 'executable']) {
  new Function('window', readFileSync(new URL(`assets/js/core/${name}.js`, root), 'utf8'))(window);
}
for (const name of ['data/tlds', 'core/patterns', 'core/sensitive', 'core/ioc']) new Function('window', readFileSync(new URL(`assets/js/${name}.js`, root), 'utf8'))(window);
const { ToolkitBinary: binary, ToolkitInflate: inflater, ToolkitArchive: archives, ToolkitFileCompare: compare, ToolkitZip: zipper, ToolkitHar: har, ToolkitHttpMessage: http, ToolkitLog: logs, ToolkitPatterns: patterns, ToolkitSensitive: sensitive, ToolkitPcap: pcap, ToolkitExecutable: executable, ToolkitIoc: ioc } = window;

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
    ['<script>window.csrfToken = "abc123def456"; const name = "abc123def457";</script>', 'text/html', '<script>window.csrfToken = "REMOVED"; const name = "abc123def457";</script>'], ['plain words about a password, nothing more', 'text/plain', 'plain words about a password, nothing more']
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

  /* Bodies whose fields are not written as those of their format: found by the rules of the Sensitive Data Scanner. */
  for (const name of ['password', 'apiKey', 'client_secret', 'şifre', 'yeniParola', 'refresh_token', 'gizliAnahtar']) {
    for (const [kind, text, mime = 'text/plain'] of [
      ['name and value', JSON.stringify({ fields: [{ name: 'user', value: 'mira' }, { name, value: V }] }), 'application/json'], ['value and name', JSON.stringify([{ id: name, label: 'x', value: V }]), 'application/json'], ['name and value in lines', JSON.stringify({ a: [{ name, value: V }] }, null, 2), 'application/json'],
      ['GraphQL in JSON', JSON.stringify({ query: `mutation { login(user: "mira", ${name}: "${V}") { id } }` }), 'application/json'], ['GraphQL in lines in JSON', JSON.stringify({ query: `mutation {\n  login(\n    ${name}: "${V}"\n  ) { id }\n}` }), 'application/json'], ['GraphQL', `mutation { login(${name}: "${V}") { id } }`, 'application/graphql'],
      ['YAML', `user: mira\n${name}: ${V}\nport: 80\n`, 'application/yaml'], ['YAML in quotes', `a:\n  - ${name}: '${V}'\n`, 'text/yaml'], ['settings', `[db]\nuser = mira\n${name} = ${V}\n`], ['plain text', `user=mira ${name}=${V} port=80`], ['one line', `${name}: ${V}`], ['one line, no type', `${name}=${V} x`, ''], ['environment', `export ${name}="${V}"\n`], ['typed', `const ${name}: string = "${V}";`, 'text/javascript'], ['CSV', `user,${name}\nmira,${V}\n`, 'text/csv']
    ]) {
      for (const [side, document] of Object.entries({ sent: asked(text, mime), received: answered(text, mime), 'in Base64': recording({}, { content: { size: text.length, mimeType: mime || 'text/plain', encoding: 'base64', text: Buffer.from(text).toString('base64') } }), 'message sent': socket(text, 'send'), 'message received': socket(text), 'in a form': recording({ postData: { mimeType: 'multipart/form-data', params: [{ name: 'body', value: text }] } }) })) {
        const { text: copy } = await har.clean(await openHar(document));
        const plain = side === 'in Base64' ? Buffer.from(JSON.parse(copy).log.entries[0].response.content.text, 'base64').toString() : copy;
        equal(`${name}, ${kind}, ${side}`, plain.includes(V), false);
        if (mime === 'application/json' && side === 'received') equal(`${name}, ${kind}: still JSON`, (() => { try { JSON.parse(JSON.parse(copy).log.entries[0].response.content.text); return true; } catch { return false; } })(), true);
      }
    }
  }
  /* Addresses without a computer's name in headers, the thing itself inside an object, and binary messages. */
  const headed = (name, value) => recording({}, { headers: [{ name, value }] });
  for (const [name, value, kept] of [['Link', `</a?token=${V}&page=2>; rel="next", </b?page=1>; rel="first"`, '</a?token=REMOVED&page=2>; rel="next", </b?page=1>; rel="first"'], ['Content-Security-Policy-Report-Only', `default-src 'self'; report-uri /r?api_key=${V}; img-src *`, "default-src 'self'; report-uri /r?api_key=REMOVED; img-src *"], ['Reporting-Endpoints', `main="/r?access_token=${V}", b="/x"`, 'main="/r?access_token=REMOVED", b="/x"']]) {
    const document = headed(name, value);
    await gone(name, document);
    equal(`${name}: the rest stays`, JSON.parse((await har.clean(await openHar(document))).text).log.entries[0].response.headers.find((item) => item.name === name).value, kept);
  }
  for (const [name, value] of [['session', { id: V }], ['password', { value: V }], ['token', { type: 'bearer', raw: V, expires: 5 }], ['newPassword', { old: V }]]) for (const document of [asked(JSON.stringify({ a: 1, [name]: value, id: 7 })), answered(JSON.stringify({ [name]: value }, null, 2)), asked(JSON.stringify({ body: JSON.stringify({ [name]: value }) }))]) await gone(`an object called ${name}`, document);
  for (const value of [{ password: { minLength: 8, message: 'Too short' }, user: { id: 'user-12345', value: 'mira-12345' } }, { session: { id: 'main' }, item: { id: 'item-123456' } }]) await stays(`objects that hold none: ${JSON.stringify(value)}`, answered(JSON.stringify(value)));
  const binary = (data) => recording({}, {}, { _webSocketMessages: [{ type: 'send', opcode: 2, data: Buffer.from(data).toString('base64') }] });
  const message = async (data) => Buffer.from(JSON.parse((await har.clean(await openHar(binary(data)))).text).log.entries[0]._webSocketMessages[0].data, 'base64');
  equal('a binary message that is a text', JSON.parse((await message(JSON.stringify({ a: 'ç', token: V }))).toString()), { a: 'ç', token: 'REMOVED' });
  equal('a binary message that is none', (await message(Buffer.from([0xff, 0xfe, 0, 1, 2, 200]))).equals(Buffer.from([0xff, 0xfe, 0, 1, 2, 200])), true);
  for (const [what, document] of [['objects without an end', asked(`{${'"token":{"a":1,'.repeat(60000)}`)], ['slashes', headed('X-Long', `${'=/a'.repeat(200000)}?b=c`)]]) {
    const began = performance.now();
    await har.clean(await openHar(document));
    const took = performance.now() - began;
    equal(`${what}: in time`, took < 4000 || Math.round(took), true);
  }
  /* More ways to write a name and its value, in what is sent, received and said over a WebSocket. */
  for (const secret of [V, ['kedi', 'Balik41'].join('')]) {
    for (const [kind, text, mime = 'text/plain'] of [
      ['CDATA', `<login><password><![CDATA[${secret}]]></password></login>`, 'text/xml'], ['CDATA with a prefix', `<w:Password Type="x">\n <![CDATA[${secret}]]></w:Password>`, 'application/soap+xml'],
      ['value before name', JSON.stringify([{ value: secret, name: 'password' }]), 'application/json'], ['value before name in lines', JSON.stringify({ a: { value: secret, enabled: true, key: 'API_KEY' } }, null, 2), 'application/json'],
      ['a field of type password', `<input type="password" value="${secret}" name="x">`, 'text/html'], ['its type at the end', `<input value="${secret}" name="x" type=password>`, 'text/html'], ['pw', JSON.stringify({ user: 'mira', pw: secret }), 'application/json'],
      ['hexadecimal quotes', `<script>x = "{\\x22accessToken\\x22:\\x22${secret}\\x22,\\x22a\\x22:1}"</script>`, 'text/html'], ['quotes by number', `x = "{\\u0022password\\u0022:\\u0022${secret}\\u0022}"`, 'application/javascript'],
      ['a list of PHP', `a:2:{s:4:"user";s:4:"mira";s:8:"password";s:${secret.length}:"${secret}";}`], ['a list', JSON.stringify({ passwords: [secret, 'x'] }), 'application/json'], ['a list in code', `passwords = ['${secret}', "b"]`],
      ['a field of a field', `user%5Bemail%5D=a&user%5Bpassword%5D=${secret}`, 'application/x-www-form-urlencoded'], ['a connection string', `Server=x;User Id=a;Password=${secret};Pooling=true`]
    ]) for (const [side, document] of Object.entries({ sent: asked(text, mime), received: answered(text, mime), socket: socket(text) })) await gone(`${kind}, ${side}`, document, secret);
    await gone('JSON in an address', recording({ url: `https://a.example/graphql?variables=${E(JSON.stringify({ input: { password: secret } }))}&x=1`, queryString: [{ name: 'variables', value: JSON.stringify({ input: { password: secret } }) }] }), secret);
    await gone('a comment', recording({}, {}, { comment: `login with password: ${secret}` }), secret);
    await gone('a field of a program', recording({}, {}, { _notes: `password=${secret}` }), secret);
  }
  await gone('letters in a connection string', answered('Server=x;User Id=a;Password=correcthorse;', 'text/plain'), 'correcthorse');
  const protocol = (value) => recording({ headers: [{ name: 'Sec-WebSocket-Protocol', value }] });
  for (const value of [`auth, ${V}`, `access_token,${V}`, `graphql-ws, Bearer, ${V}`, `base64url.bearer.authorization.k8s.io.${V}, base64.binary.k8s.io`, `chat, ${V}${V}`]) await gone(`Sec-WebSocket-Protocol: ${value.split(V)[0]}`, protocol(value));
  for (const value of ['graphql-transport-ws', 'chat, superchat', 'base64.binary.k8s.io', 'v1.k8s.io, v2.channel.k8s.io', 'mqtt', 'actioncable-v1-json, actioncable-unsupported']) await stays(`Sec-WebSocket-Protocol: ${value}`, protocol(value));
  await stays('JSON in an address without secrets', recording({ url: `https://a.example/?filter=${E('{"page":2,"sort":"name"}')}`, queryString: [{ name: 'filter', value: '{"page":2,"sort":"name"}' }] }));
  await stays('notes', recording({}, {}, { comment: 'the second try, see page: 4', _priority: 'High', _initiator: { type: 'script', stack: { callFrames: [{ functionName: 'getToken', url: 'https://a.example/a.js', lineNumber: 4 }] } } }));
  await stays('a page about CDATA', answered('<a><![CDATA[password]]></a><input type="password" value="" name="x"><input type="text" value="hello12">', 'text/html'));

  equal('and counted when it is opened', (await openHar(asked(`user: mira\npassword: ${V}\n`, 'application/yaml'))).secrets.places.fields, 1);
  // Letters alone after such a name are taken out too: better a word too much than a password left.
  await gone('a password of letters in a sentence', answered('our db password: correcthorse', 'text/plain'), 'correcthorse');
  for (const [text, mime = 'text/plain'] of [['Forgot your password? Click here.'], ['the password is nothing special'], ['Enter your new password twice'], ['{"name":"password","value":""}', 'application/json'], ['{"name":"password","type":"text","label":"Your password"}', 'application/json'], ['{"name":"colour","value":"k9Xx7mQ2pL"}', 'application/json'], ['{"query":"query { user(id: 4) { name } }"}', 'application/json'], ['mira@a.example 0532 123 45 67 10.0.0.1'], ['{"iban":"DE89370400440532013000"}', 'application/json'], ['if (password === "") return;', 'text/javascript'], ['password: string; token: number', 'text/javascript'], [`data:image/png;base64,${'iVBORw0KGgo'.repeat(40)}`]]) for (const document of [answered(text, mime), asked(text, mime)]) await stays(text.slice(0, 50), document);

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
  const NAMES = ['sifre', 'şifre', 'ŞİFRE', 'Şifre', 's\u0327ifre', 'yeniSifre', 'yeni_şifre', 'sifreTekrar', 'kullaniciSifresi', 'kullaniciSifreleri', 'eskiŞifreler', 'passwörter', 'adgangskode', 'salasana', 'pwdHash', 'sshKey', 'hmac_key', 'resetCode', 'activation_code', 'parola', 'yeniParola', 'passwort', 'neuesPasswort', 'kennwort', 'contraseña', 'contrasena', 'nuevaContraseña', 'clave', 'senha', 'novaSenha', 'motDePasse', 'mdp', 'wachtwoord', 'hasło', 'heslo', 'lösenord', 'пароль', '密码', 'パスワード', '비밀번호',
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
  for (const [name, value] of Object.entries({ token_type: 'Bearer', max_tokens: 4096, total_tokens: '4096x', prompt_tokens: 17, passwordStrength: 'strong1', passwordHint: 'dog name', sifreleme: 'AES-256', sifrelemeTuru: 'AES-GCM', sifrelerken: 'bekle12', sifrelenmis: 'evet12', keyboard: 'qwerty-tr1', monkey: 'banana1', userKeyboard: 'tr-q1', author: 'mira k1', passenger: 'mira k1', compass: 'north1', tokenizer: 'bpe-100k', secretary: 'mira k1', primaryKey: 'id_1234567', sortKey: 'date_12345', cacheKey: 'home_12345', publicKey: 'BFq1Kx7Qm2Vb9T', code: 'ERR_12345', hasLocation: 'yes, 1', storageKey: 'toolkit-theme-v1', expiresIn: '3600s1' })) {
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

  /* A type between the name and the value, in the languages that write one, and the same without a secret. */
  {
    const V = ['Zk39x', 'Pq7LmT2'].join('');
    const only = async (text) => (await findingsOf(text)).filter((hit) => ['password', 'secret'].includes(hit.kind)).map((hit) => hit.value);
    const FORMS = [
      (n) => `const ${n}: &str = "${V}";`, (n) => `pub static ${n}: &'static str = "${V}";`, (n) => `let ${n}: String = String::from("${V}");`, (n) => `let ${n}: Option<String> = Some("${V}");`, (n) => `const ${n}: string = "${V}";`, (n) => `const ${n}: string | undefined = '${V}';`,
      (n) => `private readonly ${n}?: string = \`${V}\`;`, (n) => `let ${n}: Array<string> = ["a"], x; const ${n}2: string = "${V}"`, (n) => `var ${n} string = "${V}"`, (n) => `const ${n} string = \`${V}\``, (n) => `val ${n}: String = "${V}"`, (n) => `private const val ${n}: String? = "${V}"`,
      (n) => `let ${n}: String = "${V}"`, (n) => `${n}: str = "${V}"`, (n) => `${n}: Final[str] = '${V}'`, (n) => `${n}: Optional[str] = b"${V}"`, (n) => `#define ${n} "${V}"`, (n) => `#  define ${n}   L"${V}"`, (n) => `#define ${n} ("${V}")`, (n) => `#define ${n} ${V}`, (n) => `const char ${n}[] = "${V}";`, (n) => `char ${n}[64] = "${V}";`,
      (n) => `static const char *${n} = "${V}";`, (n) => `String ${n} = "${V}";`, (n) => `private static final String ${n} = "${V}";`, (n) => `string ${n} = @"${V}";`, (n) => `private ?string $${n} = '${V}';`
    ];
    for (const name of ['API_KEY', 'apiKey', 'password', 'dbPassword', 'client_secret', 'gizliAnahtar', 'apiAnahtari', 'api_anahtarı', 'ACCESS_TOKEN']) for (const form of FORMS) if (!/#/.test(form(name)) || /^\w+$/.test(name)) equal(form(name), await only(form(name)), [V]);
    for (const text of [`const apiKey: string = getKey("${V}a");`.replace(V, 'name'), 'password: string;', 'function f(password: string = "") {', 'const tokenType: string = "Bearer1x";', '#define PASSWORD_MAX_LENGTH 64', '#define KEY_LENGTH 32', '#define TOKEN_H', 'var password string', 'val apiKey: String = BuildConfig.KEY', 'password: str = None', 'apiKey: string = "your-api-key"', 'secret: Secret = "${SECRET1}"', `const colour: string = "${V}"`, `anahtar = "${V}"`, 'anahtarKelime = "abc12345"', 'a == "x1x1x1"'])
      equal(`${text} holds none`, await only(text), []);
  }
  // Numbers of telephones as they are written at home, codes sent for one use, and wireless networks.
  for (const number of ['0532 123 45 67', '0 532 123 45 67', '0(532) 123 45 67', '0532-123-45-67', '0532.123.45.67', '05321234567', '0532 1234567', '0212 123 45 67', '0 (312) 123 45 67']) equal(`telephone ${number}`, await short(`ara: ${number}, evde`), [`phone ${number}`]);
  for (const text of ['10532 123 45 67', '0532 123 45 678', '0592 123 45 67', '02121234567', '0212 1234567', '0.532 123', '05321234567890', 'id-05321234567', '0532 123 45', '3.05321234567']) equal(`${text} is no telephone`, (await short(`no ${text} x`)).filter((item) => item.startsWith('phone')), []);
  for (const text of ['doğrulama kodu: 483920', 'Doğrulama kodunuz 483920', 'onay kodu 483920', 'tek kullanımlık şifreniz: 483920', 'Your verification code is 483920.', 'security code: 483 920', 'Your OTP is 483920', 'one-time password: 483920', '483920 is your verification code', '483920 is your Example login code', 'Bestätigungscode: 483920', 'código de verificación: 483920', 'code de vérification : 483920', '**Verification code:** 483920'])
    equal(text, (await findingsOf(text)).filter((hit) => ['secret', 'password'].includes(hit.kind)).map((hit) => hit.value.replace(' ', '')), ['483920']);
  for (const text of ['posta kodu: 34710', 'error code: 483920', 'postal code 90210', 'country code: 4839', 'the code 483920', 'verification codes: 6', 'verification code: 483920123', 'security code 2024-11-02', 'code: 483920', 'ürün kodu 483920']) equal(`${text} is no code for one use`, (await findingsOf(text)).filter((hit) => hit.kind === 'secret'), []);
  for (const [text, ...wanted] of [['psk="Ev-Agi-2019"', 'Ev-Agi-2019'], ['wpa_psk=Ev-Agi-2019', 'Ev-Agi-2019'], ['nmcli dev wifi connect Ev password Ev-Agi-2019', 'Ev-Agi-2019'], ['nmcli device wifi connect "My Net" password "Ev Agi 2019" ifname wlan0', 'Ev Agi 2019'], ['nmcli con modify ev wifi-sec.psk Ev-Agi-2019', 'Ev-Agi-2019'], ['nmcli con modify ev 802-11-wireless-security.psk Ev-Agi-2019', 'Ev-Agi-2019'], ['nmcli dev wifi list'], ['key_mgmt=WPA-PSK']])
    equal(text, (await findingsOf(text)).map((hit) => hit.value), wanted);
  for (const [text, ...wanted] of [
    ['<password><![CDATA[Zk39xPq7]]></password>', 'Zk39xPq7'], ['<title><![CDATA[Zk39xPq7]]></title>'], ['[{"value": "Zk39xPq7", "name": "password"}]', 'Zk39xPq7'], ['[{"value":"Zk39xPq7","name":"colour"}]'], ['{"value":"a1b2c3"},{"name":"password"}'],
    ['<input type="password" value="Zk39xPq7">', 'Zk39xPq7'], ['<input type="text" value="Zk39xPq7">'], ['<input type="password"><input type="text" value="Zk39xPq7">'], ['a:1:{s:8:"password";s:8:"Zk39xPq7";}', 'Zk39xPq7'], ['s:4:"name";s:8:"Zk39xPq7";'],
    ['{"passwords": ["Zk39xPq7", "Lm42xYz8"]}', 'Zk39xPq7', 'Lm42xYz8'], ['apiKeys = ["Zk39xPq7a", \'Lm42xYz8b\']', 'Zk39xPq7a', 'Lm42xYz8b'], ['{"tokens": ["the", "ab12", "##ing"]}'], ['{"names": ["Zk39xPq7"]}'], ['user%5Bpassword%5D=Zk39xPq7&b=1', 'Zk39xPq7'], ['user[password]=Zk39xPq7&b=1', 'Zk39xPq7'], ['data[index]=value12'],
    ['Server=db;Database=a;User Id=sa;Password=correcthorse;', 'correcthorse'], ['x = 1; password = userInput;'], ['a=1;password=value;'], ['password = userInput;'], ['pw=Zk39xPq7', 'Zk39xPq7']
  ]) equal(`another way: ${text}`, (await findingsOf(text)).filter((hit) => ['secret', 'password'].includes(hit.kind)).map((hit) => hit.value), wanted);
  // Names that programs use for other things too count beside a text that can only be a key.
  const KEY = ['q7Rk2Zp9', 'Lm4Xv8Tn1Bc6'].join('');
  const asKey = async (text) => sensitive.choose(await sensitive.inspect(text, { secrets: true })).map((hit) => text.slice(hit.from, hit.to));
  for (const text of [`secret_id=${KEY}\n`, `credentials: "${KEY}"`, `passwords=${KEY}\n`, `"signature":"${KEY}"`, `"authorization": "${KEY}"`, `{"x_signature": "${'0a1b'.repeat(16)}"}`]) equal(`a key beside a common name: ${text}`, await asKey(text), [text.includes(KEY) ? KEY : '0a1b'.repeat(16)]);
  for (const text of ['passwords = load_all(path)', "credentials: 'include'", 'token_id: 50256', 'signature = inspect.signature(function2)', '"signature": "(self, name2, value)"', 'secrets: inherit', '"credentials": "same-origin"', 'max_tokens=4096', 'authorization = headers.get("Authorization2")']) equal(`a program: ${text}`, await asKey(text), []);
  equal('only secrets when asked', sensitive.choose(await sensitive.inspect('mira@evil.com 0532 123 45 67 password="Zk39xPq7" 1.2.3.4', { secrets: true })).map((hit) => hit.kind), ['password']);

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
  const text = 'note: "Kettle42x", mail lin@acme.com, bob@acme.com, lin@acme.com, 4539578763621486, Kettle42x';
  const result = await sensitive.inspect(text);
  const written = (style, kinds) => sensitive.redact(text, sensitive.choose(result, kinds), style);
  equal('labels', written('label', new Set(['email'])), 'note: "Kettle42x", mail [EMAIL], [EMAIL], [EMAIL], 4539578763621486, Kettle42x');
  equal('numbers', written('number', null), 'note: "Kettle42x", mail [EMAIL-1], [EMAIL-2], [EMAIL-1], [CARD-1], Kettle42x');
  equal('stars', written('mask', null), 'note: "Kettle42x", mail ****.com, ****.com, ****.com, ****1486, Kettle42x');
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

  /* A report of what was missed, with its neighbours: each as it stands there and what must not be found. */
  const tor = `${'abcdefgh23456777'}.onion`;
  const tor3 = `${'abcdefgh2345677'.repeat(4).slice(0, 56)}.onion`;
  for (const [text, ...wanted] of [
    [`see ${tor}, http://www.${tor3}/a and files.i2p`, `url http://www.${tor3}/a`, `domain ${tor}`, 'domain files.i2p'], ['union.onion red.onion abcdefgh2345677.onion abcdefgh23456781.onion'],
    ...['45.77.10.1-45.77.10.9', '45.77.10.1 - 45.77.10.9', '45.77.10.1\u201345.77.10.9'].map((text) => [`from ${text}, all`, 'ipv4 45.77.10.1', 'ipv4 45.77.10.9']), ['pkg-1.2.3.4 1.2.3.4-5 1.2.3.4-rc1 1.2.3.4-beta.1'],
    ...['*.evil.com', 'evil.com[1]', 'evil.com[12].', 'evil.com(C2)', 'evil.com(the server)', 'EVIL.COM', 'Evil.COM', 'Evil.Com', '(evil.com)', '[evil.com]'].map((text) => [`block ${text} now`, 'domain evil.com']), ['*.evil[.]com', 'domain evil.com'], ['at Evil-C2.COM', 'domain evil-c2.com'],
    ['System.NET Foo.Net node.Name a.com[0].b a.com[1](x) list.top(1) data.id[0] x.info(text) client.com("a") a.net(b, c) a.org() a.com(x).then a.com(x) {'],
    ['evil.sh/gate.php evil.py:81/a evil.app/x', 'url evil.sh/gate.php', 'url evil.py:81/a', 'url evil.app/x'], ['Notes.app/Contents/a run.sh a.zip/b.txt bin/run.sh/x', 'file run.sh', 'file a.zip'],
    ['http://user:p@ss@evil.com/a', 'url http://user:p@ss@evil.com/a'], ['http://a@b@c@evil.com:81/', 'url http://a@b@c@evil.com:81/'], ['http://evil.com/a@b.org', 'url http://evil.com/a@b.org'],
    ['main.rs, build.rs, lib.rs, README.md, readme.md, CHANGELOG.md src/net.rs docs/guide.md'], ['main[.]rs evil.rs evil.md https://main.rs/a', 'url https://main.rs/a', 'domain main.rs', 'domain evil.rs', 'domain evil.md'],
    ['C:/Users/mira/a.exe, D:/x/y.dll; "C:/Program Files/a b/c"', 'path C:/Users/mira/a.exe', 'path D:/x/y.dll', 'path C:/Program Files/a'], ['file:///C:/Temp/a.exe', 'path C:/Temp/a.exe'], ['http://a/ x:/y ratio a:/b'.replace('http://a/ ', '')],
    ['hxxp:\\\\evil[.]com and hxxps:\\\\evil.net', 'url http://evil.com', 'url https://evil.net'], ['\\\\host\\share\\a.dll', 'path \\\\host\\share\\a.dll'],
    ['run "C:\\Program Files\\Evil Corp\\a b.exe" /s', 'path C:\\Program Files\\Evil Corp\\a b.exe'], ['"%TEMP%\\my file.exe"', 'path %TEMP%\\my file.exe'], ['"/Users/x/My Files/a b.txt"', 'path /Users/x/My Files/a b.txt'], ['"C:\\a.exe -x C:\\b.txt"', 'path C:\\a.exe', 'path C:\\b.txt'], ['"/etc/passwd and more"', 'path /etc/passwd'],
    ['/Users/x/Library/Application Support/a/b.plist and', 'path /Users/x/Library/Application Support/a/b.plist'], ['_evil.com_ and _dmarc.evil.net', 'domain evil.com', 'domain _dmarc.evil.net'], ['evil.com->45.9.148.3', 'domain evil.com', 'ipv4 45.9.148.3'], ['evil.com-x'],
    ['an IBM AS400 server and the AS400.'], ['BGP peer AS400', 'asn AS400'], ['ASN 400', 'asn AS400'], ['AS13335 beside AS4000', 'asn AS13335', 'asn AS4000']
  ]) equal(`reported: ${text.slice(0, 70)}`, await listed(text), wanted);

  // Numbers that browsers read as an address, against the parser of Node.
  for (let round = 0; round < 1500; round += 1) {
    const parts = Array.from({ length: 1 + below(5) }, (_, index, all) => { const value = below([256, 256, 300, 65536, 2 ** 24, 2 ** 32][below(6)]); return [String(value), `0${value.toString(8)}`, `0x${value.toString(16)}`, `0X${value.toString(16).toUpperCase()}`, `00${value.toString(8)}`][below(5)]; });
    const host = `${parts.join('.')}${below(8) ? '' : '.'}`;
    let wanted = [];
    try { wanted = [new URL(`http://${host}/`).hostname]; } catch { /* no address */ }
    equal(`http://${host}/`, (await indicators(`x http://${host}/ y`)).filter((item) => item.kind === 'ipv4').map((item) => item.value), wanted);
  }
  equal('a number that is an address of the Internet', (await indicators('http://3627734734/')).map(({ kind, value, note }) => [kind, value, note]), [['url', 'http://3627734734/', undefined], ['ipv4', '216.58.214.206', undefined]]);

  // Keccak against Node's SHA-3, which only marks the end of the text in another way, and Monero addresses made with it.
  for (let length = 0; length < 300; length += 1) { const bytes = Buffer.from(randomBytes(length)); equal(`Keccak of ${length} bytes`, Buffer.from(ioc.keccak(bytes, 6)).toString('hex'), createHash('sha3-256').update(bytes).digest('hex')); }
  equal('Keccak-256 of abc', Buffer.from(ioc.keccak(Buffer.from('abc'))).toString('hex'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  const coded = (bytes) => { const letters = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; let out = ''; for (let at = 0; at < bytes.length; at += 8) { const part = bytes.subarray(at, at + 8); let value = BigInt(`0x${part.toString('hex')}`); let text = ''; for (let n = 0; n < [0, 2, 3, 5, 6, 7, 9, 10, 11][part.length]; n += 1) { text = letters[Number(value % 58n)] + text; value /= 58n; } out += text; } return out; };
  const monero = (kind, length, body = Buffer.concat([Buffer.from([kind]), Buffer.from(randomBytes(length))])) => coded(Buffer.concat([body, Buffer.from(ioc.keccak(body)).subarray(0, 4)]));
  const coins = async (text) => (await indicators(`pay ${text} now`)).filter((item) => item.kind === 'crypto').map((item) => item.coin);
  equal('a Monero address known everywhere', await coins('44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A'), ['Monero']);
  for (let round = 0; round < 60; round += 1) {
    for (const [kind, length] of [[18, 64], [42, 64], [19, 72]]) {
      const address = monero(kind, length);
      equal(`Monero ${address}`, await coins(address), ['Monero']);
      const at = 1 + below(address.length - 1);
      equal(`Monero with a wrong letter: ${address} at ${at}`, await coins(address.slice(0, at) + (address[at] === 'a' ? 'b' : 'a') + address.slice(at + 1)), []);
    }
    equal('an address of the test network', await coins(monero(53, 64)), []);
  }

  // Written safely, nothing in it can be opened: also what stands behind the first address.
  for (const one of ['evil2.com', '1.2.3.4', 'u@evil2.com', 'a.b.evil2.co.uk:81', 'u:p@evil2.com']) {
    for (const start of ['http://evil.com/', 'https://evil.com/a/b.php', 'http://1.2.3.4:81/x', 'evil.com/a']) {
      for (const link of [`?u=http://${one}/a`, `?u=https://${one}`, `/http://${one}/a?b=ftp://${one}/c`, `?a=1&u=${one}`, `?u=//${one}/a`, `#http://${one}`, `?u=http%3A%2F%2F${one}%2Fa`]) {
        const value = start + link;
        const safe = ioc.defang('url', value);
        equal(`${safe} has no open address`, /(?:https?|ftp):\/\/|(?:evil2?|co|\d)\.\w/i.test(safe), false);
        equal(`${safe} read again`, (await ioc.refang(safe)).text, value);
      }
    }
  }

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

/* ---------- Addresses without their passwords and keys ---------- */

await run('hidden', async () => {
  const { hideSecrets } = pcap;
  const E = encodeURIComponent;
  const V = ['x7y8', 'z9QQ'].join('');
  for (const [address, wanted] of [
    [`/l?user=ali&password=${V}`, '/l?user=ali&password=[PASSWORD]'], [`/l?password=${V}&user=ali`, '/l?password=[PASSWORD]&user=ali'], [`/l?user%5Bpassword%5D=${V}`, '/l?user%5Bpassword%5D=[PASSWORD]'], [`/l?user[pwd]=${V}`, '/l?user[pwd]=[PASSWORD]'], [`/?%70assword=${V}`, '/?%70assword=[PASSWORD]'],
    [`/?sifre=${V}&kullanici=ali`, '/?sifre=[PASSWORD]&kullanici=ali'], [`/?password=${V}?${V}`, '/?password=[PASSWORD]'], [`/?password=${V}=${V};${V}`, '/?password=[PASSWORD]'], [`/?a=1;password=${V};b=2`, '/?a=1;password=[PASSWORD]'], ['/?password=%E0%A4%A&x=1', '/?password=[PASSWORD]&x=1'],
    [`/a;jsessionid=${V}/b?x=1`, '/a;jsessionid=[SECRET]/b?x=1'], [`http://ali:${V}@a.example/b?c=d`, 'http://ali:[PASSWORD]@a.example/b?c=d'], [`http://ali:${V}@@a.example/b`, 'http://ali:[PASSWORD]@a.example/b'], [`/bot123456789:${V.repeat(5)}/send`, '/bot123456789:[SECRET]/send'],
    [`/r?next=${E(`https://a.example/?token=${V}&x=1`)}`, `/r?next=${E('https://a.example/?token=')}[SECRET]${E('&x=1')}`], [`/g?variables={"password":"${V}"}`, '/g?variables={"password":"[PASSWORD]"}'], [`/g?v=${E('{"pin":481516}')}`, `/g?v=${E('{"pin":"')}[PASSWORD]${E('"}')}`],
    ...[['key', V], ['code', V], ['state', V], ['nonce', V], ['ticket', `ST-${V}`], ['session', V], ['sess', V], ['csrf', V], ['jwt', V], ['signature', V], ['X-Amz-Signature', V], ['SAMLResponse', V], ['id_token_hint', V], ['card_number', '4111'], ['code', '481516'], ['contrase%F1a', V, 'PASSWORD'], ['%FEifre', V, 'PASSWORD'], ['x', `ey${'J'}${V}.${V}.${V}`], ['x', `gh${'p'}_${V.repeat(5)}`], ['max_tokens[token]', V]].map(([name, value, kind = 'SECRET']) => [`/p?a=1&${name}=${value}&b=2`, `/p?a=1&${name}=[${kind}]&b=2`]),
    [`/verify/ey${'J'}${V}.${V}.${V}/x`, '/verify/[SECRET]/x'], [`/r?next=${E(`/x?q=ey${'J'}${V}.${V}`)}`, `/r?next=${E('/x?q=')}[SECRET]`],
    ...['/', '', '*', 'a.example:443', '/a/b.html?x=1&y=&z', '/?password=', '/s?q=50%25+off&w=a%20b', '/?e=ali%40a.example&t=12:30', '/?u=https%3A%2F%2Fa.example%2Fb%3Fc%3Dd', '/?j=%7B%22page%22%3A2%7D', '/a=b/c@d', 'http://a.example:8080/x', '/?&&=&=x', '/?a=%', '/wiki/Password_reset?x={y}', '/?q=a;b;c', '/reset-password/form', '/v1?max_tokens=5&token_type=bearer&tokenUrl=abc&password_hint=dog&token_expires=3600', '/?passwordResetEnabled=true', '/?j={"max_tokens":5}', '/?state=open&code=TR&key=name&policy=public', '/?state=in%20stock%202', '/?key='].map((address) => [address, address])
  ]) equal(`hidden: ${address}`, hideSecrets(address), wanted);

  // One password in random fields, in JSON and in addresses inside addresses: no part of it may be left.
  const pick = (list) => list[below(list.length)];
  for (let round = 0; round < 4000; round += 1) {
    const secret = `Q${Array.from({ length: 6 + below(8) }, () => pick([...'abcXYZ019._~!$*()+,:@/?-=;%"\\ '])).join('')}Z9`;
    const name = pick(['password', 'passwd', 'sifre', 'api_key', 'access_token', 'client_secret', 'user[password]', 'pin', 'pwd', 'credentials[pass]']);
    const fields = Array.from({ length: below(4) }, () => `${pick(['q', 'page', 'id', 'lang', 'user'])}=${E(pick(['1', 'a b', 'x=y', 'c&d', 'ç']))}`);
    fields.splice(below(fields.length + 1), 0, below(3) ? `${below(2) ? E(name) : name}=${below(4) ? E(secret) : secret.replace(/[&%# ]/g, '_')}` : `v=${E(JSON.stringify({ a: 1, b: { [name]: secret } }))}`);
    let address = `/p?${fields.join('&')}`;
    for (let n = below(4); n; n -= 1) address = `/go?${below(2) ? 'z=1&' : ''}next=${E((below(2) ? 'https://a.example' : '') + address)}`;
    const hidden = hideSecrets(address);
    let plain = hidden;
    for (let n = 0; n < 6; n += 1) try { plain = decodeURIComponent(plain); } catch { break; }
    if (plain.includes(secret.slice(0, 5)) || !/\[(?:PASSWORD|SECRET)\]/.test(hidden)) equal(`random address ${address}`, hidden, 'without the secret');
    else equal('random address', true, true);
  }
  for (const long of ['?a='.repeat(30000), '%25'.repeat(30000), `/?a={"${'\\'.repeat(60000)}`, `/?a=${'"x":'.repeat(20000)}`, ';'.repeat(60000), `/?a=${';b=1'.repeat(20000)}`]) {
    const began = performance.now();
    hideSecrets(long);
    equal(`a long address in time: ${long.slice(0, 10)}`, performance.now() - began < 1000, true);
  }
});

/* ---------- Files made to keep a reader busy ---------- */

await run('hostile', async () => {
  // One TCP packet from a client to port 80 for each text, after the opening one.
  const captureOf = (...texts) => {
    const parts = [Buffer.from('d4c3b2a1020004000000000000000000ffff000001000000', 'hex')];
    let sequence = 1000;
    for (const text of [null, ...texts]) {
      const data = Buffer.from(text ?? '', 'latin1');
      const packet = Buffer.alloc(54 + data.length);
      packet.writeUInt16BE(0x0800, 12); packet[14] = 0x45; packet.writeUInt16BE(40 + data.length, 16); packet[22] = 64; packet[23] = 6;
      packet.set([192, 168, 1, 20, 45, 77, 10, 1], 26); packet.writeUInt16BE(40000, 34); packet.writeUInt16BE(80, 36); packet.writeUInt32BE(sequence, 38); packet[46] = 0x50; packet[47] = text === null ? 2 : 0x18; packet.writeUInt16BE(65535, 48);
      data.copy(packet, 54);
      sequence += text === null ? 1 : data.length;
      const head = Buffer.alloc(16); head.writeUInt32LE(1, 0); head.writeUInt32LE(packet.length, 8); head.writeUInt32LE(packet.length, 12);
      parts.push(head, packet);
    }
    return new File(parts, 'a.pcap');
  };
  const many = await pcap.open(captureOf('GET / HTTP/1.1\n\n'.repeat(4000)));
  equal('thousands of requests in one packet', [many.count, many.requests.length], [2, 4000]);
  const post = (type, body, more = '') => `POST /login HTTP/1.1\r\nHost: evil.test\r\n${more}Content-Type: ${type}\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
  for (const [what, text, wanted] of [
    ['a form', post('application/x-www-form-urlencoded', 'user=mira&password=x7y8z9'), ['http-form mira']], ['JSON', post('application/json', '{"email": "mira@evil.test", "password": "x7y8z9"}'), ['http-form mira@evil.test']],
    ['a form in parts', post('multipart/form-data; boundary=b', '--b\r\nContent-Disposition: form-data; name="user"\r\n\r\nmira\r\n--b\r\nContent-Disposition: form-data; name="password"\r\n\r\nx7y8z9\r\n--b--'), ['http-form mira']],
    ['a proxy', post('text/plain', 'x', `Proxy-Authorization: Basic ${Buffer.from('mira:x7y8z9').toString('base64')}\r\n`), ['http-basic mira']], ['JSON without a password', post('application/json', '{"user": "mira", "password": ""}'), []]
  ]) equal(`a sign-in with ${what}`, (await pcap.open(captureOf(text))).logins.map(({ kind, user }) => `${kind} ${user}`), wanted);

  // The value of a field that names both a user and a password is the password.
  for (const [body, user] of [['userPassword=x7y8z9', ''], ['loginPassword=x7y8z9&login=mira', 'mira'], ['account_pwd=x7y8z9&password=a&username=mira', 'mira'], ['user%5Bpassword%5D=x7y8z9&user%5Bname%5D=mira', 'mira'], ['csrf_name=abc&password=x7y8z9&email=mira%40evil.test', 'mira@evil.test'], ['userToken=x7y8z9&password=a', '']])
    equal(`the user of ${body}`, (await pcap.open(captureOf(post('application/x-www-form-urlencoded', body)))).logins.map((item) => item.user), [user]);
  for (const [body, wanted] of [['{"password": 778899, "user": "mira"}', ['mira']], ['{"pass\\u0077ord": "a\\"b", "email": "mira"}', ['mira']], ['{"a": {"credentials": {"username": "mira", "passwd": "x"}}}', ['mira']], ['{"passwordHint": "", "user": "mira"}', []], ['["password", "x"]', []]]) equal(`JSON ${body}`, (await pcap.open(captureOf(post('application/json; charset=utf-8', body)))).logins.map((item) => item.user), wanted);
  equal('a part without quotes, with a type', (await pcap.open(captureOf(post('multipart/form-data; boundary=b', '--b\r\nContent-Disposition: form-data; name=login\r\n\r\nmira\r\n--b\r\nContent-Disposition: form-data; name=password\r\nContent-Type: text/plain\r\n\r\nx7y8z9\r\n--b--')))).logins.map((item) => item.user), ['mira']);
  equal('a file is no password', (await pcap.open(captureOf(post('multipart/form-data; boundary=b', '--b\r\nContent-Disposition: form-data; name="file"; filename="password"\r\n\r\nx7y8z9\r\n--b--')))).logins, []);

  // Captures that would keep a slow reader busy for long.
  const packed = (text, count) => captureOf(...Array.from({ length: count }, () => text));
  const small = post('application/json', '{"password":"x"}');
  for (const [what, file, test] of [
    ['requests with JSON', packed(small.repeat(Math.floor(60000 / small.length)), 20), (item) => item.requests.length === 20 * Math.floor(60000 / small.length)], ['long bodies of JSON', packed(post('application/json', `{"a":"${'b'.repeat(9000)}","user":"mira","password":"x"}`).repeat(6), 20), (item) => item.requests.length === 120 && item.logins[0].count === 120], ['a long body of quotes', packed(post('application/json', '"'.repeat(16000)), 60), (item) => item.requests.length === 60], ['a long body of names', packed(post('multipart/form-data', 'name=a\r\n'.repeat(1700)), 60), (item) => item.requests.length === 60],
    ['many users', packed('GET / HTTP/1.1\r\nAuthorization: Basic bTp4\r\n\r\n'.repeat(1300), 20), (item) => item.logins[0].count === 26000]
  ]) {
    const began = performance.now();
    equal(`${what}: all of it read`, test(await pcap.open(file)), true);
    const took = performance.now() - began;
    equal(`${what}: in time`, took < 3000 || took, true);
  }

  // A library that needs one other thousands of times, and as many functions of a third.
  const count = 40000;
  const names = Buffer.from('\0L\0libz.so\0GLIBC_2.5\0f\0');
  const tags = [...Array.from({ length: count }, () => [1, 1])];
  const namesAt = 176 + (count + 8) * 16;
  const symbolsAt = (namesAt + names.length + 7) & ~7;
  const versionsAt = symbolsAt + (count + 1) * 24;
  const needsAt = (versionsAt + (count + 1) * 2 + 7) & ~7;
  const sectionsAt = needsAt + 32;
  tags.push([5, namesAt], [6, symbolsAt], [10, names.length], [0x6ffffff0, versionsAt], [0x6ffffffe, needsAt], [0x6fffffff, 1]);
  const elf = Buffer.alloc(sectionsAt + 192);
  const longs = (at, ...values) => values.forEach((value, n) => elf.writeBigUInt64LE(BigInt(value), at + n * 8));
  elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); elf.writeUInt16LE(3, 16); elf.writeUInt16LE(62, 18); elf.writeUInt32LE(1, 20); longs(32, 64, sectionsAt);
  [64, 56, 2, 64, 3, 2].forEach((value, n) => elf.writeUInt16LE(value, 52 + n * 2));
  elf.writeUInt32LE(1, 64); elf.writeUInt32LE(5, 68); longs(72, 0, 0, 0, elf.length, elf.length, 4096);
  elf.writeUInt32LE(2, 120); elf.writeUInt32LE(6, 124); longs(128, 176, 176, 176, tags.length * 16, tags.length * 16, 8);
  tags.forEach((tag, n) => longs(176 + n * 16, ...tag));
  names.copy(elf, namesAt);
  for (let n = 1; n <= count; n += 1) { elf.writeUInt32LE(21, symbolsAt + n * 24); elf[symbolsAt + n * 24 + 4] = 0x12; elf.writeUInt16LE(2, versionsAt + n * 2); }
  elf.writeUInt16LE(1, needsAt); elf.writeUInt16LE(1, needsAt + 2); elf.writeUInt32LE(3, needsAt + 4); elf.writeUInt32LE(16, needsAt + 8); elf.writeUInt16LE(2, needsAt + 22); elf.writeUInt32LE(11, needsAt + 24);
  for (const [n, type, at, size, link, entry] of [[1, 11, symbolsAt, (count + 1) * 24, 2, 24], [2, 3, namesAt, names.length, 0, 0]]) { const to = sectionsAt + n * 64; elf.writeUInt32LE(type, to + 4); longs(to + 24, at, size); elf.writeUInt32LE(link, to + 40); longs(to + 56, entry); }
  // A Windows program of 2,048 sections, the last of which names 200,000 functions; and Go's mark almost everywhere.
  const sectionsOf = 2048;
  const table = 0x188 + sectionsOf * 40;
  const listAt = table + 72;
  const windows = Buffer.alloc(listAt + 200002 * 8);
  windows.write('MZ'); windows.writeUInt32LE(0x80, 60); windows.write('PE', 0x80); windows.writeUInt16LE(0x8664, 0x84); windows.writeUInt16LE(sectionsOf, 0x86); windows.writeUInt16LE(240, 0x94); windows.writeUInt16LE(0x22, 0x96); windows.writeUInt16LE(0x20b, 0x98); windows.writeUInt32LE(16, 0x104);
  for (let n = 0; n < sectionsOf; n += 1) { const last = n === sectionsOf - 1; [last ? windows.length : 1, last ? 0x10000000 : 0x1000 * (n + 1), last ? windows.length : 1, 0].forEach((value, m) => windows.writeUInt32LE(value, 0x188 + n * 40 + 8 + m * 4)); }
  windows.writeUInt32LE(0x10000000 + table + 32, 0x110); windows.writeUInt32LE(40, 0x114); windows.write('a.dll\0\0\0\0\0fn', table);
  windows.writeUInt32LE(0x10000000 + listAt, table + 32); windows.writeUInt32LE(0x10000000 + table, table + 44); windows.writeUInt32LE(0x10000000 + listAt, table + 48);
  for (let n = 0; n < 200000; n += 1) windows.writeUInt32LE(0x10000000 + table + 8, listAt + n * 8);
  const full = Buffer.alloc(40 * 1024 * 1024, 0xff);
  elf.copy(full, 0, 0, 64); full.fill(0, 32, 64); full.writeUInt16LE(64, 52); full.writeUInt16LE(56, 54); full.writeUInt16LE(64, 58);
  for (const [what, bytes, test] of [['many sections', windows, (item) => item.libraries[0].functions.length >= 199000], ['the first letter everywhere', full, (item) => item.format === 'ELF']]) {
    const started = performance.now();
    equal(`${what}: read`, test(await executable.open(new File([bytes], 'a'))), true);
    const took = performance.now() - started;
    equal(`${what}: in time`, took < 1500 || took, true);
  }

  const began = performance.now();
  const library = await executable.open(new File([elf], 'a.so'));
  equal('libraries and functions', [library.libraries.length, library.libraries.at(-1).name, library.libraries.at(-1).functions.length, library.libraries.at(-1).functions[0]], [count + 1, 'libz.so', count, 'f@GLIBC_2.5']);
  equal('many libraries in time', performance.now() - began < 3000, true);
});

/* ---------- Keys deep inside an object with a secret name ---------- */

await run('har-nested', async () => {
  const key = 'Zq9f3Kd72LmPw8Rt5Vb1';
  const cleaned = async (body) => (await har.clean(await har.open(new File([JSON.stringify({ log: { version: '1.2', creator: { name: 'a', version: '1' }, entries: [{ time: 1, request: { method: 'POST', url: 'https://a.test/', headers: [], postData: { mimeType: 'application/json', text: JSON.stringify(body) } }, response: { status: 200, headers: [], content: {} } }] } })], 'a.har')))).text;
  for (const body of [{ password: { meta: { a: 1 }, value: key } }, { token: { access: { value: key } } }, { token: { note: 'a } b', list: [{ a: {} }], raw: key } },
    { password: { policy: { min: 8 }, old: key } }, { password: { policy: [8], current: key } }, { session: { user: { name: 'mira' }, id: key } }, { accessTokens: [{ a: [] }, { value: key }] }, { token: { access: { value: ['x', key] } } },
    { body: JSON.stringify({ token: { access: { value: key } } }) }]) equal(`removed from ${JSON.stringify(body)}`, (await cleaned(body)).includes(key), false);
  for (const body of [{ session: { user: { id: key } } }, { token: { type: 'bearer' }, value: key }, { profile: { value: key } }, { password: { policy: { old: key } } }, { token: [{ a: 1 }], value: key },
    { body: JSON.stringify({ token: { a: { b: 1 } }, value: key }) }]) equal(`kept in ${JSON.stringify(body)}`, (await cleaned(body)).includes(key), true);
  equal('numbers', JSON.parse(JSON.parse(await cleaned({ pin: { value: 482913 }, otp: { meta: { value: 7 }, value: 482913 }, price: { value: 482913 } })).log.entries[0].request.postData.text), { pin: { value: 'REMOVED' }, otp: { meta: { value: 7 }, value: 'REMOVED' }, price: { value: 482913 } });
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

/* ---------- Network captures ---------- */

const openCapture = (bytes, options) => pcap.open(file(bytes, 'a.pcap'), options);
const captureCodes = (capture) => capture.issues.map((issue) => issue.code).sort();
const everyPacket = (capture) => Array.from({ length: capture.count }, (_, index) => pcap.summary(capture, index));

// A capture file from packets: { time in seconds, bytes }, as tcpdump would write it.
function captureFile(packets, { link = 1 } = {}) {
  const head = Buffer.alloc(24);
  head.writeUInt32LE(0xa1b2c3d4, 0); head.writeUInt16LE(2, 4); head.writeUInt16LE(4, 6); head.writeUInt32LE(262144, 16); head.writeUInt32LE(link, 20);
  return Buffer.concat([head, ...packets.flatMap(({ time, bytes, length = bytes.length }) => {
    const record = Buffer.alloc(16);
    record.writeUInt32LE(Math.floor(time), 0); record.writeUInt32LE(Math.round((time % 1) * 1e6), 4); record.writeUInt32LE(bytes.length, 8); record.writeUInt32LE(length, 12);
    return [record, bytes];
  })]);
}
function ipPacket(from, to, protocol, body) {
  const bytes = Buffer.alloc(34 + body.length);
  bytes.writeUInt16BE(0x0800, 12); bytes[14] = 0x45; bytes.writeUInt16BE(20 + body.length, 16); bytes[22] = 64; bytes[23] = protocol;
  bytes.set(from, 26); bytes.set(to, 30); bytes.set(body, 34);
  return bytes;
}
function tcpPacket(from, to, fromPort, toPort, sequence, answer, flags, data = Buffer.alloc(0)) {
  const body = Buffer.alloc(20 + data.length);
  body.writeUInt16BE(fromPort, 0); body.writeUInt16BE(toPort, 2); body.writeUInt32BE(sequence >>> 0, 4); body.writeUInt32BE(answer >>> 0, 8); body[12] = 0x50; body[13] = flags; body.writeUInt16BE(65535, 14); body.set(data, 20);
  return ipPacket(from, to, 6, body);
}
function udpPacket(from, to, fromPort, toPort, data) {
  const body = Buffer.alloc(8 + data.length);
  body.writeUInt16BE(fromPort, 0); body.writeUInt16BE(toPort, 2); body.writeUInt16BE(8 + data.length, 4); body.set(data, 8);
  return ipPacket(from, to, 17, body);
}
const HERE = [192, 0, 2, 10];
const THERE = [198, 51, 100, 20];

await run('pcap', async () => {
  const answers = JSON.parse(fixture('captures.json'));
  equal('every capture has answers', readdirSync(new URL('captures/', fixtures)).sort(), Object.keys(answers).sort());
  // The same protocol under another name.
  const NAMES = { SSL: 'TLS', TLSv1: 'TLS', 'TLSv1.2': 'TLS', 'TLSv1.3': 'TLS', POP: 'POP3', '802.11': 'Wi-Fi', MDNS: 'mDNS', USB: 'Unknown', RESP: 'Redis', 'HTTP/JSON': 'HTTP' };
  for (const [name, answer] of Object.entries(answers)) {
    const capture = await openCapture(fixture(`captures/${name}`));
    const packets = everyPacket(capture);
    // tshark also gives the ports of a UDP packet around ARP and ICMP, or quoted by ICMP.
    const portless = (row) => /^(?:ARP|ICMP)/.test(row[13]);
    const withKeys = name === 'form-keys.pcapng'; // tshark reads what these keys unlock
    const shortened = name === 'real-short.pcap'; // and takes no request whose end is missing
    equal(`${name}: times and sizes`, packets.map((item) => [`${item.seconds}.${String(item.nanos).padStart(9, '0')}`, String(item.length), String(item.captured)]), answer.packets.map((row) => row.slice(0, 3)));
    equal(`${name}: ports`, packets.map((item) => [item.sourcePort, item.targetPort]), answer.packets.map((row) => (portless(row) ? [0, 0] : row[5] ? [Number(row[5]), Number(row[6])] : [Number(row[7]), Number(row[8])])));
    // tshark names the network cards for ARP, and a USB device.
    const addressed = answer.packets.map((row, index) => [index, row]).filter(([, row]) => !['ARP', 'USB'].includes(row[13]) && (/^\d+\.\d+\.\d+\.\d+$/.test(row[3]) || row[3].includes('::')));
    equal(`${name}: addresses`, addressed.map(([index]) => [packets[index].source, packets[index].target]), addressed.map(([, row]) => [row[3], row[4]]));
    const flows = new Map();
    answer.packets.forEach((row, index) => { const key = portless(row) ? null : row[9] ? `t${row[9]}` : row[10] ? `u${row[10]}` : null; if (key) flows.set(key, (flows.get(key) || new Set()).add(packets[index].flow)); });
    equal(`${name}: each conversation is one conversation`, [...flows.values()].every((set) => set.size === 1 && !set.has(null)), true);
    const flowOf = (stream) => [...flows.get(`t${stream}`)][0];
    const streams = [...flows].filter(([key]) => key[0] === 't').map(([, set]) => [...set][0]);
    equal(`${name}: no two conversations are one`, new Set(streams).size, streams.length);
    if (!withKeys) {
      equal(`${name}: protocols`, packets.flatMap((item, index) => { const wanted = answer.packets[index][13]; return (NAMES[wanted] || wanted) === item.protocol || (wanted === 'TCP' && item.flow !== null) || (wanted === 'UDP' && item.protocol === 'QUIC' && item.targetPort === 443) || (shortened && wanted === 'HTTP' && item.protocol === 'TCP') || (name === 'made-vxlan.pcap' && index > 5 && item.protocol === 'UDP') /* no tunnels, only its port */ ? [] : [[index + 1, item.protocol, wanted]]; }), []);
      if (!shortened) equal(`${name}: requests`, capture.requests.map((item) => [String(item.packet + 1), item.method, item.host, item.path]), answer.requests);
      const statuses = new Map();
      for (const [stream, status] of answer.answers) statuses.set(flowOf(stream), [...(statuses.get(flowOf(stream)) || []), Number(status)]);
      if (!shortened) equal(`${name}: answers`, [...statuses].sort(([a], [b]) => a - b), [...Map.groupBy(capture.requests.filter((item) => item.status), (item) => item.flow)].map(([flow, list]) => [flow, list.map((item) => item.status)]).sort(([a], [b]) => a - b));
    }
    const order = (one, two) => one[0] - two[0];
    equal(`${name}: TLS clients`, capture.handshakes.map((item) => [item.flow, item.name, item.protocols.join(',')]).sort(order), answer.client.map((row) => [flowOf(row[0]), row[1] || '', row[2] || '']).sort(order));
    equal(`${name}: TLS servers`, capture.handshakes.filter((item) => item.version).map((item) => [item.flow, item.number, item.cipher]).sort(order), answer.server.map((row) => [flowOf(row[0]), Number(row[2] || row[1]), Number(row[3])]).sort(order));
    const asked = new Set(capture.lookups.map((item) => item.name.toLowerCase()));
    equal(`${name}: names asked for`, answer.dns.filter((row) => row[1] && !asked.has(row[1].toLowerCase()) && !/^_|\.local$/.test(row[1])).map((row) => row[1]), []);
    for (const [stream, sides] of Object.entries(answer.streams)) {
      const followed = await pcap.follow(capture, flowOf(stream));
      const joined = [0, 1].map((side) => join(followed.parts.filter((part) => part.from === side && part.bytes).map((part) => part.bytes)).toString('hex'));
      // tshark stops at a hole nobody filled; ours says how much is missing and goes on.
      const hole = followed.parts.some((part) => part.missing);
      const same = ([a, b]) => (hole && !shortened ? joined[0].startsWith(a) && joined[1].startsWith(b) : joined[0] === a && joined[1] === b);
      equal(`${name}: data of conversation ${stream}`, same(sides) || same([...sides].reverse()), true);
    }
    // tshark also counts what arrived late as sent again.
    const repeated = packets.filter((item) => item.repeated).map((item) => item.number);
    equal(`${name}: repeated packets`, repeated.filter((number) => !answer.again.includes(number)), []);
    if (name !== 'made-tcp.pcap') equal(`${name}: repeated and late packets`, repeated.length + capture.flows.reduce((sum, item) => sum + item.late, 0), answer.again.length);
    // Bytes, sums and lists agree with one another.
    equal(`${name}: sums`, [capture.bytes, capture.protocols.reduce((sum, item) => sum + item.packets, 0), capture.hosts.reduce((sum, item) => sum + item.sent, 0)], [packets.reduce((sum, item) => sum + item.length, 0), capture.count, packets.filter((item) => item.source).length]);
  }

  const read = async (name) => openCapture(fixture(`captures/${name}`));
  const web = await read('real-web.pcap');
  equal('sign-ins on the web', web.logins.map(({ kind, user }) => [kind, user]), [['http-basic', 'mira'], ['http-form', 'mira'], ['http-basic', 'late']]);
  equal('no password is kept', /secret|hunter|made-?up/i.test(JSON.stringify(web.logins)), false);
  equal('sign-ins by mail and FTP', (await read('real-mail.pcap')).logins.map(({ kind, user }) => [kind, user]), [['ftp', 'mira'], ['smtp', 'mira@example'], ['pop3', 'mira'], ['imap', 'mira']]);
  const scan = (await read('real-scan.pcap')).issues.find((issue) => issue.code === 'port-scan');
  equal('a port scan', [scan.level, scan.count, scan.values], ['warning', 30, { address: '10.9.0.2', target: '10.9.0.1' }]);
  equal('an old version of TLS', (await read('real-tls.pcap')).issues.find((issue) => issue.code === 'old-tls').values.version, 'TLS 1.0');
  equal('keys in the file', captureCodes(await read('form-keys.pcapng')), ['keys', 'old-tls']);
  // The same traffic in every form a capture is saved in.
  const plain = await read('made-names.pcap');
  for (const name of ['form-big.pcap', 'form-nano.pcap', 'form-modified.pcap', 'form-packed.pcap.gz']) {
    const other = await read(name);
    equal(`${name} holds the same`, [everyPacket(other), other.lookups, other.flows.map(({ first, bytes }) => [first, bytes])], [everyPacket(plain), plain.lookups, plain.flows.map(({ first, bytes }) => [first, bytes])]);
  }
  equal('pcapng holds the same', everyPacket(await read('form-ng.pcapng')), everyPacket(web));

  /* Every header of every packet, field by field. */
  const FIELDS = {
    ethernet: { source: 'eth.src', target: 'eth.dst', type: 'eth.type', length: 'eth.len' }, vlan: { id: 'vlan.id' }, pppoe: { id: 'pppoe.session_id' }, wifi: { transmitter: 'wlan.ta', receiver: 'wlan.ra', protected: 'wlan.fc.protected' }, arp: { operation: 'arp.opcode', sender: 'arp.sender', asked: 'arp.dst.proto_ipv4' },
    cooked: { type: 'sll.etype', interface: 'sll.ifindex' }, ipv4: { source: 'ip.src', target: 'ip.dst', length: 'ip.len', ttl: 'ip.ttl', protocol: 'ip.proto', id: 'ip.id', fragment: 'ip.frag_offset' }, ipv6: { source: 'ipv6.src', target: 'ipv6.dst', length: 'ipv6.plen', hops: 'ipv6.hlim', protocol: 'ipv6.nxt' },
    tcp: { sourcePort: 'tcp.srcport', targetPort: 'tcp.dstport', flags: 'tcp.flags', sequence: 'tcp.seq_raw', acknowledged: 'tcp.ack_raw', window: 'tcp.window_size_value', data: 'tcp.len' }, udp: { sourcePort: 'udp.srcport', targetPort: 'udp.dstport', data: 'udp.length' }, vxlan: { id: 'vxlan.vni' }, icmp: { type: 'icmp.type', code: 'icmp.code' }, icmpv6: { type: 'icmpv6.type', code: 'icmpv6.code' }
  };
  const FLAGS = ['FIN', 'SYN', 'RST', 'PSH', 'ACK', 'URG', 'ECE', 'CWR'];
  const written = { // tshark's way of writing a value, in ours
    'tcp.flags': (value) => FLAGS.filter((_, bit) => Number(value) & (1 << bit)).sort().join(', '), 'udp.length': (value) => String(Number(value) - 8), 'ip.id': (value) => String(Number(value)), 'ip.frag_offset': (value) => String(Number(value) * 8), 'pppoe.session_id': (value) => String(Number(value)), 'wlan.fc.protected': (value) => String(/true|1/i.test(value))
  };
  for (const [name, wantedLayers] of Object.entries(JSON.parse(fixture('layers.json')))) {
    const capture = await read(name);
    for (let index = 0; index < capture.count; index += 1) {
      const one = await pcap.packet(capture, index);
      const ours = {};
      for (const layer of one.layers) for (const [code, value] of layer.fields) { const field = FIELDS[layer.name]?.[code]; if (field) (ours[field] ??= []).push(field === 'tcp.flags' ? value.split(', ').sort().join(', ') : String(value)); }
      const theirs = { ...wantedLayers[index] };
      // tshark takes any packet from this port for a tunnel, whatever it holds.
      if (theirs['udp.srcport']?.[0] === '4789') delete theirs['vxlan.vni'];
      if (theirs['ieee8021ad.id']) theirs['vlan.id'] = [...theirs['ieee8021ad.id'], ...(theirs['vlan.id'] || [])];
      if (theirs['arp.src.hw_mac']) theirs['arp.sender'] = [`${theirs['arp.src.hw_mac'][0]} ${theirs['arp.src.proto_ipv4'][0]}`];
      if (theirs['ip.flags.mf'] && !theirs['ip.flags.mf'].includes('True') && theirs['ip.frag_offset'].every((value) => value === '0')) delete theirs['ip.frag_offset'];
      for (const field of ['ieee8021ad.id', 'vlan.priority', 'arp.src.hw_mac', 'arp.src.proto_ipv4', 'ip.flags.mf']) delete theirs[field];
      // A frame of a network's own housekeeping has no layers here.
      if (!one.layers.some((layer) => layer.name === 'wifi')) for (const field of Object.keys(theirs)) if (field.startsWith('wlan.')) delete theirs[field];
      // The first piece of a packet: tshark gives the length of the whole.
      if (one.layers.some((layer) => layer.fields.some(([code, value]) => code === 'fragment' || (layer.name === 'ipv6' && code === 'protocol' && value === 44)))) { delete ours['udp.length']; delete theirs['udp.length']; }
      for (const field of Object.keys(theirs)) if (written[field]) theirs[field] = theirs[field].map(written[field]);
      equal(`${name}: headers of packet ${index + 1}`, Object.fromEntries(Object.entries(ours).sort()), Object.fromEntries(Object.entries(theirs).sort()));
    }
  }

  /* What each address sent and received, and each conversation, added up from tshark's rows. */
  for (const [name, answer] of Object.entries(answers)) {
    const capture = await read(name);
    const wantedHosts = {};
    for (const row of answer.packets) {
      if (['ARP', 'USB', '802.11', 'STP'].includes(row[13]) || !/^[\da-f.:]+$/.test(row[3]) || /^([\da-f]{2}:){5}/.test(row[3])) continue;
      const [from, to] = [row[3], row[4]].map((address) => (wantedHosts[address] ??= [0, 0, 0, 0]));
      from[0] += 1; from[1] += Number(row[1]); to[2] += 1; to[3] += Number(row[1]);
    }
    const arp = new Set(answer.packets.flatMap((row, index) => (row[13] === 'ARP' ? [index] : [])));
    const ours = Object.fromEntries(capture.hosts.map((host) => [host.address, [host.sent, host.sentBytes, host.received, host.receivedBytes]]));
    for (const index of arp) { const item = pcap.summary(capture, index); if (!item.source) continue; ours[item.source][0] -= 1; ours[item.source][1] -= item.length; ours[item.target][2] -= 1; ours[item.target][3] -= item.length; }
    equal(`${name}: addresses added up`, Object.entries(ours).filter(([, sums]) => sums.some(Boolean)).sort(), Object.entries(wantedHosts).sort());
    capture.flows.forEach((flow, number) => {
      const own = everyPacket(capture).filter((item) => item.flow === number);
      const sent = own.filter((item) => item.source === capture.hosts[flow.a].address && item.sourcePort === flow.aPort);
      const total = (list) => list.reduce((sum, item) => sum + item.length, 0);
      equal(`${name}: conversation ${number} added up`, [flow.packets, flow.bytes, flow.first], [[sent.length, own.length - sent.length], [total(sent), total(own) - total(sent)], own[0].number - 1]);
    });
    // Questions and answers about names: who asked how often, and what came back.
    const lookups = {};
    for (const [number, asked, type, isAnswer, code] of answer.dns) if (asked) { const item = (lookups[`${asked.toLowerCase()} ${type}`] ??= [0, null]); if (isAnswer === 'True') item[1] = code; else item[0] += 1; if (!number) item[0] = NaN; }
    const TYPES = { A: 1, AAAA: 28, CNAME: 5, PTR: 12, TXT: 16, SRV: 33, NS: 2, MX: 15, SOA: 6, HTTPS: 65, ANY: 255 };
    const CODES = { NOERROR: '0', FORMERR: '1', SERVFAIL: '2', NXDOMAIN: '3', NOTIMP: '4', REFUSED: '5' };
    const known = capture.lookups.filter((item) => lookups[`${item.name.toLowerCase()} ${TYPES[item.type]}`]);
    equal(`${name}: names looked up`, Object.fromEntries(known.map((item) => [`${item.name.toLowerCase()} ${TYPES[item.type]}`, [item.asked, item.code ? CODES[item.code] : null]]).sort()), Object.fromEntries(Object.entries(lookups).sort()));
  }
  const dns = await read('real-dns.pcap');
  equal('answers about names', dns.lookups.map((item) => [item.name, item.type, item.answers]).slice(0, 3), [['shop.example', 'A', ['10.9.0.1']], ['www.shop.example', 'A', dns.lookups[1].answers], ['shop.example', 'AAAA', dns.lookups[2].answers]]);
  equal('names of addresses', dns.hosts.find((host) => host.address === '10.9.0.1').names.includes('shop.example'), true);

  /* Sign-ins of real programs, against tshark where it knows the protocol. */
  const signins = (await openCapture(fixture('captures/real-signins.pcap'))).logins;
  const byShark = answers['real-signins.pcap'].signins.filter(([, number]) => answers['real-signins.pcap'].packets[number - 1][7] || answers['real-signins.pcap'].packets[number - 1][5]);
  equal('sign-ins, as tshark says', signins.filter((item) => ['http-basic', 'ldap', 'mqtt'].includes(item.kind) && item.user !== 'mira-sasl').map((item) => [item.kind, item.packet + 1, item.user]), byShark.filter(([kind]) => kind !== 'snmp').map(([kind, number, user]) => [kind, number, user.slice(0, 200)]));
  equal('names of communities', signins.filter((item) => item.kind === 'snmp').map((item) => [item.packet + 1, item.user, item.count]), [[byShark.find(([kind]) => kind === 'snmp')[1], '', 2]]);
  equal('sign-ins of every kind', signins.filter((item) => !['http-basic', 'snmp'].includes(item.kind) && !item.user.startsWith('cn=')).map((item) => `${item.kind} ${item.user}`), ['http-form mira@json.example', 'http-bearer ', 'http-form mira-parts', 'ldap mira-sasl', 'redis default', 'redis mira', 'redis mira-three', 'mqtt mira', 'mqtt mira-old', 'mqtt mira-five', 'irc mira', 'irc mira-late']);
  equal('without the passwords', JSON.stringify(signins).includes('-capture'), false);
  const tunnels = await openCapture(fixture('captures/made-vxlan.pcap'));
  equal('inside a tunnel', [tunnels.lookups.map((item) => [item.name, item.asked]), tunnels.requests.map((item) => item.host + item.path)], [[['deep.example', 6]], ['inner.example/inside']]);
  equal('numbers of virtual networks', (await Promise.all([0, 1, 4, 8, 9, 10].map((index) => pcap.packet(tunnels, index)))).map(({ layers }) => layers.filter((item) => item.name === 'vxlan').map((item) => Object.fromEntries(item.fields).id)), [[42], [16777215], [5, 6], [9], [10], [11]]);

  /* Finding packets, against a filter over what tshark says. */
  const rows = answers['real-web.pcap'].packets;
  const found = (capture, options) => Array.from(pcap.find(capture, options), (index) => index + 1);
  const wanted = (test) => rows.flatMap((row, index) => (test(row) ? [index + 1] : []));
  const ports = (row) => [row[5], row[6], row[7], row[8]];
  equal('find: everything', found(web), rows.map((_, index) => index + 1));
  equal('find: a port', found(web, { text: rows[0][5] }), wanted((row) => ports(row).includes(rows[0][5])));
  equal('find: an address', found(web, { text: '10.9.0.2' }), wanted((row) => row[3] === '10.9.0.2' || row[4] === '10.9.0.2'));
  equal('find: no address by its middle', found(web, { text: '9.0.2' }), []);
  equal('find: the beginning of an address', found(web, { text: '10.9.' }), wanted((row) => row[3].startsWith('10.9.') || row[4].startsWith('10.9.')));
  equal('find: an address with another port', found(web, { text: '10.9.0.2:1' }), []);
  equal('find: a network', found(web, { text: '10.9.0.0/30' }), wanted((row) => /^10\.9\.0\.[0-3]$/.test(row[3]) || /^10\.9\.0\.[0-3]$/.test(row[4])));
  equal('find: another network', found(web, { text: '10.9.0.8/29' }), []);
  equal('find: a protocol and a port', found(web, { text: `HTTP ${rows[0][5]}` }), found(web, { text: 'http' }).filter((number) => ports(rows[number - 1]).includes(rows[0][5])));
  equal('find: a conversation', found(web, { flow: 0 }), wanted((row) => row[9] === rows[0][9]));
  const middle = Number(rows[70][0]) * 1000;
  equal('find: a time', found(web, { from: middle }).length + found(web, { to: middle }).length, rows.length);
  equal('find: words that fit nothing', found(web, { text: 'nowhere.example' }), []);
  for (const most of [1, 7, 40, 96]) {
    const chart = pcap.timeline(web, pcap.find(web), most);
    equal(`timeline of ${most}`, [chart.bins.length <= Math.max(2, most), chart.bins.reduce((sum, bin) => sum + bin.packets, 0), chart.bins.reduce((sum, bin) => sum + bin.bytes, 0)], [true, web.count, web.bytes]);
  }

  /* Packets taken out again are the bytes of the file. */
  for (const name of ['real-web.pcap', 'made-tcp.pcap', 'real-short.pcap']) {
    const capture = await read(name);
    const out = pcap.extract(capture, pcap.find(capture));
    equal(`${name}: all packets written are the file`, [out.extension, sha256(Buffer.from(await out.blob.arrayBuffer()).subarray(24))], ['pcap', sha256(fixture(`captures/${name}`).subarray(24))]);
  }
  for (const name of Object.keys(answers)) {
    const capture = await read(name);
    const some = Uint32Array.from({ length: capture.count }, (_, index) => index).filter(() => below(3) > 0);
    if (!some.length) continue;
    const out = pcap.extract(capture, some);
    const again = await pcap.open(out.blob);
    const parts = (item) => [item.seconds, item.nanos, item.length, item.captured, item.source, item.target, item.sourcePort, item.targetPort];
    equal(`${name}: some packets written and read`, everyPacket(again).map(parts), [...some].map((index) => parts(pcap.summary(capture, index))));
    const last = some.length - 1;
    equal(`${name}: the bytes of a packet written`, Buffer.from((await pcap.packet(again, last)).bytes).equals(Buffer.from((await pcap.packet(capture, some[last])).bytes)), true);
  }
  const mixed = await read('form-mixed.pcapng');
  equal('packets from links of two kinds need pcapng', pcap.extract(mixed, pcap.find(mixed)).extension, 'pcapng');

  /* The headers of one packet. */
  const layers = await read('made-layers.pcap');
  equal('one packet inside another', (await Promise.all(everyPacket(layers).map((_, index) => pcap.packet(layers, index)))).map((item) => item.layers.map((layer) => layer.name).join('>')).filter((names) => /vlan|gre|ipv6>|pppoe/.test(names)).length > 5, true);
  const first = await pcap.packet(web, 0);
  equal('a TCP header', first.layers.map((layer) => layer.name), ['ethernet', 'ipv4', 'tcp']);
  equal('its flags and sequence', [Object.fromEntries(first.layers[2].fields).flags, first.layers[2].fields.find(([code]) => code === 'sourcePort')[1]], ['SYN', Number(rows[0][5])]);

  for (const [name, bytes, code] of [['nothing', Buffer.alloc(0), 'empty'], ['text', Buffer.from('not a capture at all, only words'), 'not-capture'], ['only a header', captureFile([]), 'empty'], ['gzip of text', zlib.gzipSync('hello world, hello world'), 'not-capture']]) {
    equal(`refused: ${name}`, await openCapture(bytes).then(() => 'read', (error) => error.code), code);
  }
  const stopped = await openCapture(fixture('captures/real-web.pcap'), { keepGoing: () => false });
  equal('stopping', stopped === null, true);
});

await run('pcap-tcp', async () => {
  /* Random conversations: pieces lost, late, sent again and overlapping, sequence numbers
     that pass 2^32. A set of the bytes that arrived is all the model needs. */
  for (let round = 0; round < 700; round += 1) {
    const sides = [0, 1].map(() => {
      const data = Buffer.from(randomBytes(1 + below(400)));
      const start = below(3) ? below(2 ** 32) : (2 ** 32 - below(300)) >>> 0;
      return { data, start, got: new Set(), highest: 0, repeated: 0, late: 0 };
    });
    const packets = [];
    let time = 1767225600;
    const send = (side, flags, from, data) => { time += below(50) / 1000 + 0.001; packets.push({ time, bytes: tcpPacket(side ? THERE : HERE, side ? HERE : THERE, side ? 9000 : 40000, side ? 40000 : 9000, sides[side].start + from, 0, flags, data) }); };
    send(0, 2, -1); send(1, 18, -1);
    const pieces = [0, 1].flatMap((side) => {
      const list = [];
      const { data } = sides[side];
      for (let at = 0; at < data.length;) { const size = Math.min(data.length - at, 1 + below(60)); if (below(12)) list.push([side, at, size]); at += size; }
      for (let extra = below(5); extra; extra -= 1) { const at = below(data.length); list.splice(below(list.length + 1), 0, [side, at, Math.min(data.length - at, 1 + below(90))]); }
      for (let swap = below(6); swap; swap -= 1) { const one = below(list.length || 1); const two = Math.min(list.length - 1, one + below(5)); if (list.length) [list[one], list[two]] = [list[two], list[one]]; }
      return list;
    });
    const waiting = [0, 1].map((side) => pieces.filter((piece) => piece[0] === side));
    const marks = [];
    while (waiting[0].length + waiting[1].length) {
      const [side, at, size] = waiting[!waiting[0].length || (waiting[1].length && below(2)) ? 1 : 0].shift();
      const model = sides[side];
      const places = Array.from({ length: size }, (_, n) => at + n);
      const probe = size === 1 && at === model.highest - 1;
      if (at < model.highest && !probe) {
        if (places.some((place) => place < model.highest && !model.got.has(place))) model.late += 1;
        else if (at + size <= model.highest) { model.repeated += 1; marks.push(packets.length + 1); }
      }
      places.forEach((place) => model.got.add(place));
      model.highest = Math.max(model.highest, at + size);
      send(side, 24, at, model.data.subarray(at, at + size));
    }
    const capture = await openCapture(captureFile(packets));
    const [flow] = capture.flows;
    equal(`round ${round}: one conversation`, [capture.flows.length, flow.opened, flow.answered], [1, true, true]);
    equal(`round ${round}: repeated and late`, [flow.repeated, flow.late], [sides[0].repeated + sides[1].repeated, sides[0].late + sides[1].late]);
    equal(`round ${round}: which were repeated`, everyPacket(capture).filter((item) => item.repeated).map((item) => item.number), marks);
    const { parts } = await pcap.follow(capture, 0);
    sides.forEach((model, side) => {
      const expectedParts = [];
      for (let place = 0; place < model.highest; place += 1) {
        const kind = model.got.has(place) ? 'data' : 'missing';
        if (expectedParts.at(-1)?.[0] !== kind) expectedParts.push([kind, []]);
        expectedParts.at(-1)[1].push(model.data[place]);
      }
      const actual = [];
      for (const part of parts.filter((item) => item.from === side)) {
        const kind = part.missing ? 'missing' : 'data';
        if (actual.at(-1)?.[0] !== kind) actual.push([kind, []]);
        if (part.missing) actual.at(-1)[1].push(...Array(part.missing).fill(0)); else actual.at(-1)[1].push(...part.bytes);
      }
      equal(`round ${round}: data of side ${side}`, actual.map(([kind, bytes]) => [kind, kind === 'data' ? Buffer.from(bytes).toString('hex') : bytes.length]), expectedParts.map(([kind, bytes]) => [kind, kind === 'data' ? Buffer.from(bytes).toString('hex') : bytes.length]));
    });
  }

  /* A request is found however it is cut into packets and in whatever order they come. */
  const request = 'POST /login?next=%2F HTTP/1.1\r\nHost: shop.example\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 25\r\n\r\nuser=mira&password=madeup';
  for (let round = 0; round < 120; round += 1) {
    const cuts = [...new Set(Array.from({ length: below(6) }, () => 1 + below(request.length - 1)))].sort((a, b) => a - b);
    const list = [0, ...cuts].map((from, index) => [from, request.slice(from, cuts[index] ?? request.length)]);
    if (round % 2) list.sort(() => random() - 0.5);
    const reply = 'HTTP/1.1 302 Found\r\nLocation: /\r\n\r\n';
    const split = below(3) ? 1 + below(reply.length - 1) : reply.length;
    const packets = [tcpPacket(HERE, THERE, 40000, 80, 99, 0, 2), tcpPacket(THERE, HERE, 80, 40000, 499, 100, 18), ...list.map(([from, text]) => tcpPacket(HERE, THERE, 40000, 80, 100 + from, 500, 24, Buffer.from(text))), ...[[0, split], [split, reply.length]].filter(([from, to]) => to > from).map(([from, to]) => tcpPacket(THERE, HERE, 80, 40000, 500 + from, 100 + request.length, 24, Buffer.from(reply.slice(from, to))))].map((bytes, index) => ({ time: 1767225600 + index / 1000, bytes }));
    const capture = await openCapture(captureFile(packets));
    equal(`a request in ${list.length} pieces, order ${list.map(([from]) => from)}, answer cut at ${split}`, [capture.requests.map(({ method, host, path: where, status }) => [method, host, where, status]), capture.logins.map(({ kind, user }) => [kind, user])], [[['POST', 'shop.example', '/login?next=%2F', 302]], [['http-form', 'mira']]]);
  }

  /* What stands out: each finding at the number where it starts, and one below. */
  const talk = (list) => openCapture(captureFile(list.map((bytes, index) => ({ time: 1767225600 + index / 100, bytes }))));
  const codesOf = async (list) => captureCodes(await talk(list));
  const issueOf = async (list, code) => { const issue = (await talk(list)).issues.find((item) => item.code === code); return issue ? [issue.level, issue.count, issue.values] : null; };
  const syn = (from, to, port, own = 40000 + port) => tcpPacket(from, to, own, port, 100, 0, 2);
  const back = (from, to, port, own = 40000 + port) => tcpPacket(to, from, port, own, 0, 101, 20);
  const repeat = (count, make) => Array.from({ length: count }, (_, index) => make(index)).flat();
  equal('14 ports are no scan', await codesOf(repeat(14, (n) => [syn(HERE, THERE, 1 + n), back(HERE, THERE, 1 + n)])), ['refused']);
  equal('15 are', await issueOf(repeat(15, (n) => [syn(HERE, THERE, 1 + n), back(HERE, THERE, 1 + n)]), 'port-scan'), ['warning', 15, { address: '192.0.2.10', target: '198.51.100.20' }]);
  equal('14 devices are no scan', await codesOf(repeat(14, (n) => [syn(HERE, [10, 0, 0, n + 1], 445)])), ['unanswered']);
  equal('15 are one', await issueOf(repeat(15, (n) => [syn(HERE, [10, 0, 0, n + 1], 445)]), 'host-scan'), ['warning', 15, { address: '192.0.2.10', port: 445 }]);
  const scanned = await talk(repeat(12, (host) => repeat(15 + host, (n) => [syn([10, 0, 1, host + 1], THERE, 1 + n)])));
  equal('the ten largest scans are listed', scanned.issues.filter((issue) => issue.code === 'port-scan').map((issue) => issue.count), [26, 25, 24, 23, 22, 21, 20, 19, 18, 17]);
  const opened = (port = 80, own = 40000) => [tcpPacket(HERE, THERE, own, port, 100, 0, 2), tcpPacket(THERE, HERE, port, own, 500, 101, 18), tcpPacket(HERE, THERE, own, port, 101, 501, 16)];
  const words = (text, sequence = 101, port = 9000) => tcpPacket(HERE, THERE, 40000, port, sequence, 501, 24, Buffer.from(text));
  equal('answered connections are not refused', await codesOf([...opened(), tcpPacket(THERE, HERE, 80, 40000, 501, 101, 20)]), ['reset']);
  equal('reset by the one who asked', await codesOf([syn(HERE, THERE, 80, 40000), tcpPacket(HERE, THERE, 40000, 80, 101, 0, 4)]), ['unanswered']);
  equal('a connection from its middle', await codesOf([words('x')]), []);
  equal('9 repeated packets', await codesOf([...opened(9000), words('abc'), ...repeat(9, () => [words('abc')])]), []);
  equal('10 repeated packets', await issueOf([...opened(9000), words('abc'), ...repeat(10, () => [words('abc')])], 'repeated'), ['warning', 10, { share: 10 / 11 }]);
  equal('10 among 500 are few', await codesOf([...opened(9000), ...repeat(490, (n) => [words('abc', 101 + n * 3)]), ...repeat(10, () => [words('abc')])]), []);
  equal('no more room', await issueOf([...opened(9000), (() => { const bytes = tcpPacket(HERE, THERE, 40000, 9000, 101, 501, 16); bytes.writeUInt16BE(0, 48); return bytes; })()], 'zero-window'), ['info', 1, undefined]);
  equal('telnet with data', await issueOf([...opened(23), words('ls', 101, 23)], 'telnet'), ['warning', 1, undefined]);
  equal('telnet without', await codesOf(opened(23)), []);
  const arp = (hardware, address) => { const bytes = Buffer.alloc(42); bytes.fill(255, 0, 6); bytes.set([2, 0, 0, 0, 0, hardware], 6); bytes.writeUInt16BE(0x0806, 12); bytes.set([0, 1, 8, 0, 6, 4, 0, 2, 2, 0, 0, 0, 0, hardware, ...address, 0, 0, 0, 0, 0, 0, 192, 0, 2, 99], 14); return bytes; };
  equal('one address, two devices', await issueOf([arp(1, HERE), arp(2, HERE), arp(1, HERE), arp(3, THERE)], 'arp'), ['warning', 1, { address: '192.0.2.10', owners: '02:00:00:00:00:01, 02:00:00:00:00:02' }]);
  equal('one device, two addresses', await codesOf([arp(1, HERE), arp(1, THERE)]), []);
  equal('packets back in time', captureCodes(await openCapture(captureFile([{ time: 1767225602, bytes: words('a') }, { time: 1767225601, bytes: words('b', 102) }, { time: 1767225601, bytes: words('c', 103) }]))), ['backwards']);
  equal('only the beginning recorded', captureCodes(await openCapture(captureFile([{ time: 1767225600, bytes: words('abcdef').subarray(0, 56), length: 60 }]))), ['short']);
  const whole = captureFile([{ time: 1767225600, bytes: words('abc') }, { time: 1767225601, bytes: words('def', 104) }]);
  equal('cut in a packet', [captureCodes(await openCapture(whole.subarray(0, whole.length - 1))), (await openCapture(whole.subarray(0, whole.length - 1))).count, captureCodes(await openCapture(whole.subarray(0, 24 + 16 + 57 + 7)))], [['cut'], 1, ['cut']]);
  const broken = Buffer.from(whole); broken.writeUInt32LE(0x7fffffff, 24 + 16 + 57 + 8);
  equal('damaged from a place on', (await openCapture(broken)).issues, [{ level: 'warning', code: 'damaged', values: { offset: 97 } }]);
  equal('a limit', [(await openCapture(whole, { limit: 1 })).count, (await openCapture(whole, { limit: 1 })).issues, captureCodes(await openCapture(whole, { limit: 2 }))], [1, [{ level: 'warning', code: 'limit', count: 1 }], []]);

  /* What a packet of UDP is, by its first bytes and its size. */
  {
    const kind = async (from, to, data) => pcap.summary(await talk([udpPacket(HERE, THERE, from, to, Buffer.from(data))]), 0).protocol;
    const guard = (type, size) => [type, 0, 0, 0, ...Array(size - 4).fill(9)];
    equal('WireGuard', await Promise.all([[1, 148], [2, 92], [3, 64], [1, 92], [2, 148], [3, 65], [4, 64], [0, 148]].map(([type, size]) => kind(40001, 40002, guard(type, size)))), ['WireGuard', 'WireGuard', 'WireGuard', 'UDP', 'UDP', 'UDP', 'UDP', 'UDP']);
    const stun = (first, size) => { const bytes = Buffer.alloc(size); bytes[0] = first; bytes.writeUInt32BE(0x2112a442, 4); return bytes; };
    equal('STUN', [await kind(40001, 40002, stun(0, 20)), await kind(40001, 40002, stun(1, 20)), await kind(40001, 40002, stun(2, 20)), await kind(40001, 40002, stun(0, 19))], ['STUN', 'STUN', 'UDP', 'UDP']);
    equal('QUIC', [await kind(40001, 443, Array(7).fill(0x40)), await kind(443, 40001, Array(7).fill(0x40)), await kind(40001, 80, Array(7).fill(0x40)), await kind(40001, 443, Array(6).fill(0x40)), await kind(40001, 443, Array(7).fill(0)), await kind(40001, 40002, Array(7).fill(0x40))], ['QUIC', 'QUIC', 'QUIC', 'UDP', 'UDP', 'UDP']);
  }

  /* Names that devices give when they ask for an address. */
  {
    const option = (code, value) => [code, value.length, ...Buffer.from(value)];
    const dhcp = (first, own, ...options) => { const head = Buffer.alloc(240); head[0] = first; head.set(own, 12); head.writeUInt32BE(0x63825363, 236); return udpPacket([0, 0, 0, 0], [255, 255, 255, 255], 68, 67, Buffer.concat([head, Buffer.from(options.flat())])); };
    const named = async (...list) => (await talk([...list, tcpPacket(HERE, THERE, 1, 2, 3, 0, 2)])).hosts.find((host) => host.address === '192.0.2.10').names;
    const name = option(12, 'kitchen');
    equal('names of devices', [await named(dhcp(1, [0, 0, 0, 0], option(53, [3]), 0, 0, name, option(50, HERE), 255)), await named(dhcp(1, HERE, name, 255)), await named(dhcp(1, HERE, option(12, 'kitchen\0'), 255)), await named(dhcp(2, HERE, name, 255)), await named(dhcp(1, [0, 0, 0, 0], name, option(50, [192, 0]), 255)), await named(dhcp(1, HERE, 255, name)), await named(dhcp(1, HERE, [12, 40, 65]))], [['kitchen'], ['kitchen'], ['kitchen'], [], [], [], []]);
  }

  /* Greetings of TLS, whole and cut at every place. */
  {
    const two = (value) => [value >> 8, value & 255];
    const extension = (type, bytes) => [...two(type), ...two(bytes.length), ...bytes];
    const sized = (bytes) => [...two(bytes.length), ...bytes];
    const greeting = (first, middle, extensions) => { const body = [3, 3, ...Array(32).fill(7), 4, 1, 2, 3, 4, ...middle, ...sized(extensions.flat())]; const message = [first, 0, ...two(body.length), ...body]; return [22, 3, 1, ...sized(message)]; };
    const names = extension(0, sized([0, ...sized([...Buffer.from('shop.example')])]));
    const ways = extension(16, sized([2, ...Buffer.from('h2'), 8, ...Buffer.from('http/1.1')]));
    const ask = greeting(1, [...sized([0x13, 1, 0x13, 2]), 1, 0], [extension(10, [0, 2, 0, 29]), names, ways, extension(43, [4, 3, 4, 3, 3])]);
    const reply = greeting(2, [0x13, 2, 0], [extension(43, [3, 4])]);
    const greeted = async (one, other = []) => {
      const list = [...opened(443), tcpPacket(HERE, THERE, 40000, 443, 101, 501, 24, Buffer.from(one))];
      if (other.length) list.push(tcpPacket(THERE, HERE, 443, 40000, 501, 101 + one.length, 24, Buffer.from(other)));
      return (await talk(list)).handshakes.map((item) => [item.name, item.version, item.cipher, item.protocols]);
    };
    equal('a greeting and its answer', await greeted(ask, reply), [['shop.example', 'TLS 1.3', 0x1302, ['h2', 'http/1.1']]]);
    equal('an answer of TLS 1.2', (await greeted(ask, greeting(2, [0xc0, 0x2f, 0], [])))[0].slice(1, 3), ['TLS 1.2', 0xc02f]);
    const parted = [...ask.slice(0, 3), ...two(50), ...ask.slice(5, 55), 22, 3, 1, ...two(ask.length - 55), ...ask.slice(55)];
    equal('a greeting in two records', await greeted(parted, reply), await greeted(ask, reply));
    for (let size = 1; size < ask.length; size += 1) equal(`a greeting cut after ${size} bytes`, (await greeted(ask.slice(0, size))).every(([name]) => name === '' || name === 'shop.example'), true);
    for (let size = 1; size < ask.length; size += 7) equal(`a greeting in two packets, ${size}`, (await talk([...opened(443), tcpPacket(HERE, THERE, 40000, 443, 101, 501, 24, Buffer.from(ask.slice(0, size))), tcpPacket(HERE, THERE, 40000, 443, 101 + size, 501, 24, Buffer.from(ask.slice(size)))])).handshakes.map((item) => item.name), ['shop.example']);
  }

  /* Links nobody knows, tags of virtual networks, and a search against a plain reading of what it promises. */
  {
    const found = (capture, options) => Array.from(pcap.find(capture, options), (index) => index + 1);
    const strange = await openCapture(captureFile([{ time: 1, bytes: Buffer.alloc(30) }, { time: 2, bytes: Buffer.alloc(30) }], { link: 147 }));
    equal('an unknown link', strange.issues, [{ level: 'info', code: 'link', count: 2, values: { link: '147' } }]);
    const plain = tcpPacket(HERE, THERE, 1, 2, 3, 0, 2);
    const tag = Buffer.concat([plain.subarray(0, 12), Buffer.from([0x88, 0xa8, 0xe0, 7, 0x81, 0, 0x6f, 0xff]), plain.subarray(12)]);
    equal('virtual networks', (await pcap.packet(await talk([tag]), 0)).layers.filter((item) => item.name === 'vlan').map((item) => Object.fromEntries(item.fields)), [{ id: 7, priority: 7 }, { id: 4095, priority: 3 }]);
    for (const name of ['made-layers.pcap', 'made-names.pcap', 'real-web.pcap']) {
      const capture = await openCapture(fixture(`captures/${name}`));
      // An address with its port, as the lists show it.
      const ends = everyPacket(capture).map((item) => [[item.source, item.sourcePort], [item.target, item.targetPort]].filter(([address]) => address).map(([address, port]) => (address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`)));
      for (const end of new Set(ends.flat())) equal(`${name}: find ${end}`, found(capture, { text: end }), ends.flatMap((item, index) => (item.includes(end) ? [index + 1] : [])));
      for (const address of new Set(capture.hosts.map((item) => item.address).filter((item) => /^[0-9a-f:]+$/.test(item) && item.includes(':')))) {
        const [head, tail = null] = address.split('::').map((part) => part.split(':').filter(Boolean));
        const long = [...head, ...Array(tail ? 8 - head.length - tail.length : 0).fill('0'), ...(tail || [])].map((part) => part.padStart(4, '0')).join(':');
        equal(`${name}: find ${long}`, found(capture, { text: long.toUpperCase() }), found(capture, { text: address }));
      }
      const every = everyPacket(capture);
      const hosts = new Map(capture.hosts.map((host) => [host.address, host.names]));
      const either = (test) => every.filter((item) => test(item.source) || test(item.target)).map((item) => item.number);
      for (const address of hosts.keys()) equal(`${name}: only ${address}`, found(capture, { text: address }), either((one) => one === address));
      for (const port of new Set(every.flatMap((item) => [item.sourcePort, item.targetPort]).filter(Boolean))) for (const text of [`${port}`, `:${port}`]) equal(`${name}: port ${text}`, found(capture, { text }), every.filter((item) => item.sourcePort === port || item.targetPort === port).map((item) => item.number));
      equal(`${name}: the start of an address`, found(capture, { text: '2001:db8:' }), either((one) => Boolean(one) && one.startsWith('2001:db8:')));
      equal(`${name}: two words`, found(capture, { text: 'tcp 80' }), found(capture, { text: 'tcp' }).filter((number) => found(capture, { text: '80' }).includes(number)));
    }
  }

  /* The rest of what one packet can be. */
  {
    const six = (address) => { const bytes = Buffer.alloc(54 + 8); bytes.writeUInt16BE(0x86dd, 12); bytes[14] = 0x60; bytes.writeUInt16BE(8, 18); bytes[20] = 17; bytes[21] = 64; bytes.set(address, 22); bytes[53] = 1; bytes.writeUInt16BE(8, 58); return bytes; };
    const written = async (hex) => pcap.summary(await talk([six(Buffer.from(hex.padStart(32, '0'), 'hex'))]), 0).source;
    equal('addresses of version 6', [await written('ffffc0000201'), await written('1ffffc0000201'), await written('20010db8000000000001000000000001'), await written('20010db8000100000001000100010001')], ['::ffff:192.0.2.1', '::1:ffff:c000:201', '2001:db8::1:0:0:1', '2001:db8:1:0:1:1:1:1']);
    const full = (flags) => { const bytes = tcpPacket(HERE, THERE, 40000, 9000, 101, 501, flags); bytes.writeUInt16BE(0, 48); return bytes; };
    equal('no room counts only while a connection is open', [await codesOf([...opened(9000), full(16)]), (await codesOf([...opened(9000), full(17)])).includes('zero-window'), (await codesOf([...opened(9000), full(20)])).includes('zero-window')], [['zero-window'], false, false]);
    const odd = arp(1, HERE); odd[18] = 8;
    equal('ARP of another kind of address', (await talk([odd])).hosts.length, 0);
    const mixed = await talk([...opened(23), words('ls', 101, 23), ...repeat(15, (n) => [syn([10, 0, 1, 1], THERE, 1 + n)]), tcpPacket(HERE, THERE, 41000, 80, 1, 1, 24, Buffer.from('GET / HTTP/1.1\r\nHost: a.example\r\nAuthorization: Basic bWlyYTp4\r\n\r\n'))]);
    const levels = mixed.issues.map((item) => item.level);
    equal('the gravest first', levels, [...levels].sort((a, b) => ['danger', 'warning', 'info'].indexOf(a) - ['danger', 'warning', 'info'].indexOf(b)));
    equal('all three levels', new Set(levels).size, 3);
  }

  /* Several requests in one packet, and answers that announce another. */
  const get = (where) => `GET /${where} HTTP/1.1\r\nHost: a.example\r\n\r\n`;
  const reply = (text, sequence = 501) => tcpPacket(THERE, HERE, 80, 40000, sequence, 101, 24, Buffer.from(text));
  const asked = await talk([...opened(), words(get('one') + get('two'), 101, 80), reply('HTTP/1.1 100 Continue\r\n\r\n'), reply('HTTP/1.1 204 No Content\r\n\r\n', 526), reply('HTTP/1.1 500 Error\r\n\r\n', 553)]);
  equal('two requests in one packet', asked.requests.map((item) => [item.path, item.status]), [['/one', 204], ['/two', 500]]);
  // Recorded out of order: the answer to HEAD stands before its request, and the next answer comes one letter first.
  const answers = 'HTTP/1.1 200 OK\r\nContent-Length: 90\r\n\r\nHTTP/1.1 404 No\r\n\r\n';
  for (const [first, second] of [[39, 40], [39, 43], [40, 41], [41, 46], [43, 60]]) {
    const early = await talk([...opened(), reply(answers.slice(0, first)), words('HEAD /one HTTP/1.1\r\nHost: a.example\r\n\r\n', 101, 80), words(get('two'), 141, 80), reply(answers.slice(first, second), 501 + first), reply(answers.slice(second), 501 + second)]);
    equal(`an answer before its request, cut at ${first} and ${second}`, early.requests.map((item) => [item.path, item.status]), [['/one', 200], ['/two', 404]]);
  }
  // A body may begin with the same letters.
  for (const cut of [39, 40, 42]) equal(`a body of words, cut at ${cut}`, (await talk([...opened(), words(get('one') + get('two'), 101, 80), reply('HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\nHTT, a wordHTTP/1.1 404 No\r\n\r\n'.slice(0, cut)), reply('HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\nHTT, a wordHTTP/1.1 404 No\r\n\r\n'.slice(cut), 501 + cut)])).requests.map((item) => item.status), [200, 404]);
  const upgraded = await talk([...opened(), words(get('socket'), 101, 80), reply('HTTP/1.1 101 Switching Protocols\r\n\r\n')]);
  equal('a change of protocol', upgraded.requests.map((item) => item.status), [101]);
  const post = (type, body) => `POST /in HTTP/1.1\r\nHost: a.example\r\nContent-Type: ${type}\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
  const form = async (text) => (await talk([...opened(), words(text, 101, 80)])).logins.map((item) => [item.kind, item.user, item.packet]);
  equal('a password in a form', await form(post('application/x-www-form-urlencoded', 'email=mira%40a.example&pass=x1')), [['http-form', 'mira@a.example', 3]]);
  const inPieces = async (text) => (await talk([...opened(), ...Array.from({ length: Math.ceil(text.length / 1400) }, (_, n) => words(text.slice(n * 1400, (n + 1) * 1400), 101 + n * 1400, 80))])).logins.map((item) => item.user);
  for (const size of [17000, 30000, 64000]) equal(`a password after ${size} letters`, await inPieces(post('application/json', `{"note":"${'x'.repeat(size)}","email":"mira","password":"x1"}`)), ['mira']);
  equal('a password in CDATA', await form(post('text/xml', '<l><user><![CDATA[mira]]></user><password> <![CDATA[x]1]]> </password></l>')), [['http-form', 'mira', 3]]);
  const query = 'mutation { login(email: "mira", password: "x\\"1") { token } }';
  equal('a password in a GraphQL query', [await form(post('application/json', JSON.stringify({ query }))), await form(post('application/graphql', query))], [[['http-form', 'mira', 3]], [['http-form', 'mira', 3]]]);
  equal('GraphQL without a password', [await form(post('application/json', JSON.stringify({ query: 'query { user(name: "password") { password } }' }))), await form(post('application/json', JSON.stringify({ query: 'how to: "x"', note: 'password: "x1"' })))], [[], []]);
  equal('a password in an address', (await form(get('in?user=mira&password=x1'))).map((item) => item[0]), ['http-form']);
  equal('an empty password', await form(post('application/x-www-form-urlencoded', 'user=mira&password=')), []);
  equal('a form without one', await form(post('application/x-www-form-urlencoded', 'user=mira&colour=red')), []);
  equal('text that is no form', await form(post('text/plain', 'user=mira&password=x1')), []);
  const plain = JSON.stringify({ username: 'mira', password: 'x1' });
  equal('JSON sent as text', await form(post('text/plain;charset=UTF-8', plain)), [['http-form', 'mira', 3]]);
  equal('no type at all', [await form(post('application/json', plain).replace(/Content-Type.*\r\n/, '')), await form(post('x', 'log=mira&pwd=x1').replace(/Content-Type.*\r\n/, ''))], [[['http-form', 'mira', 3]], [['http-form', 'mira', 3]]]);
  equal('a password in XML', await form(post('text/xml', '<s:Envelope><wsse:Username>mira</wsse:Username><wsse:Password Type="x#PasswordText">x1</wsse:Password></s:Envelope>')), [['http-form', 'mira', 3]]);
  for (const text of ['password_hint=dog&user=mira', 'passwordResetEnabled=true', 'max_tokens=5', 'token_type=bearer']) equal(`only about a password: ${text}`, await form(post('application/x-www-form-urlencoded', text)), []);
  for (const field of ['log', 'uid', 'email', 'j_username', 'usuario']) equal(`the user in ${field}`, await form(post('application/x-www-form-urlencoded', `x=1&password=x1&${field}=mira`)), [['http-form', 'mira', 3]]);
  equal('a name with an accent', await form(`GET / HTTP/1.1\r\nHost: a.example\r\nAuthorization: Basic ${Buffer.from('mirá:x1').toString('base64')}\r\n\r\n`), [['http-basic', 'mirá', 3]]);
  equal('no password in the name of a computer', (await talk([...opened(), words('GET / HTTP/1.1\r\nHost: mira:x1@a.example\r\n\r\n', 101, 80)])).requests.map((item) => item.host), ['a.example']);
  // Keys in the path are pointed out, but not names of files, questions about certificates and what is hidden anyway.
  const inPath = async (where) => { const issue = (await talk([...opened(), words(get(where), 101, 80)])).issues.find((item) => item.code === 'key-in-path'); return issue ? issue.count : 0; };
  const once = ['3kT9xYz8', '1LmQpR72'].join('');
  equal('keys in a path', await Promise.all([`reset-password/${once}`, `verify/${once}?x=1`, `a/token/${once}/b`, 'reset/123e4567-e89b-42d3-a456-426614174000', 'reset-password/form', `files/${once}`, `MFEwTzBNMEswSTAJBgUrDgMCGgUABBTk45WiKdPUwcMf8JgMC07ACYqr2AQUt2ui6qiqhIx56rTaD5iyxZV2ufQ`, `verify/ey${'J'}${once}.${once}.${once}`, `x?next=/reset/${once}`].map(inPath)), [1, 1, 1, 1, 0, 0, 0, 0, 0]);
  const mail = async (...lines) => { let at = 101; return (await talk([...opened(25), tcpPacket(THERE, HERE, 25, 40000, 501, 101, 24, Buffer.from('220 mail.example ESMTP\r\n')), ...lines.map((line) => { const bytes = words(`${line}\r\n`, at, 25); at += line.length + 2; return bytes; })])).logins.map((item) => [item.kind, item.user]); };
  const base64 = (text) => Buffer.from(text).toString('base64');
  equal('mail sign-ins', [await mail(`AUTH PLAIN ${base64('\0mira\0x1')}`), await mail('AUTH PLAIN', base64('\0mira\0x1')), await mail('AUTH LOGIN', base64('mira'), base64('x1')), await mail(`AUTH LOGIN ${base64('mira')}`, base64('x1')), await mail('AUTH LOGIN', base64('mira')), await mail('MAIL FROM:<mira>')], [[['smtp', 'mira']], [['smtp', 'mira']], [['smtp', 'mira']], [['smtp', 'mira']], [], []]);

  /* Times that do not fit the usual units come back as they were. */
  for (const [resolution, stamp] of [[9, 1767225600123456789n], [6, 1767225600123456n], [6, 18446540974473478143n], [3, 9007199254740990615n], [0, 4294967296n], [0x80 | 10, 1809638400n * 512n]]) {
    const body = tcpPacket(HERE, THERE, 1, 2, 3, 4, 16);
    const block = (type, bytes) => { const size = 12 + bytes.length; const out = Buffer.alloc(size); out.writeUInt32LE(type, 0); out.writeUInt32LE(size, 4); out.set(bytes, 8); out.writeUInt32LE(size, size - 4); return out; };
    const section = Buffer.alloc(16); section.writeUInt32LE(0x1a2b3c4d, 0); section.writeUInt16LE(1, 4); section.fill(255, 8);
    const link = Buffer.alloc(20); link.writeUInt16LE(1, 0); link.writeUInt16LE(9, 8); link.writeUInt16LE(1, 10); link[12] = resolution;
    const data = Buffer.alloc(20 + Math.ceil(body.length / 4) * 4); data.writeUInt32LE(Number(stamp >> 32n), 4); data.writeUInt32LE(Number(stamp & 0xffffffffn), 8); data.writeUInt32LE(body.length, 12); data.writeUInt32LE(body.length, 16); data.set(body, 20);
    const capture = await openCapture(Buffer.concat([block(0x0a0d0d0a, section), block(1, link), block(6, data)]));
    const unit = resolution & 0x80 ? 2n ** BigInt(resolution & 0x7f) : 10n ** BigInt(resolution);
    const time = (item) => [String(item.seconds), item.nanos];
    equal(`time in units of 1/${unit}`, time(pcap.summary(capture, 0)), [String(Number(stamp / unit)), Number(((stamp % unit) * 1000000000n) / unit)]);
    const again = await pcap.open(pcap.extract(capture, pcap.find(capture)).blob);
    equal(`time in units of 1/${unit}, written and read`, time(pcap.summary(again, 0)), time(pcap.summary(capture, 0)));
  }

  /* pcapng, block by block. */
  {
    const block = (type, ...parts) => { const bytes = Buffer.concat(parts); const size = 12 + Math.ceil(bytes.length / 4) * 4; const out = Buffer.alloc(size); out.writeUInt32LE(type, 0); out.writeUInt32LE(size, 4); out.set(bytes, 8); out.writeUInt32LE(size, size - 4); return out; };
    const u32 = (...values) => { const bytes = Buffer.alloc(values.length * 4); values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4)); return bytes; };
    const option = (code, value) => { const bytes = Buffer.alloc(4 + Math.ceil(value.length / 4) * 4); bytes.writeUInt16LE(code, 0); bytes.writeUInt16LE(value.length, 2); bytes.set(value, 4); return bytes; };
    const section = (...options) => block(0x0a0d0d0a, u32(0x1a2b3c4d, 1, 0xffffffff, 0xffffffff), ...options);
    const link = (kind, snap, ...options) => block(1, u32(kind, snap), ...options);
    const body = tcpPacket(HERE, THERE, 1, 2, 3, 4, 16);
    const enhanced = (from, seconds, bytes = body, length = bytes.length) => { const stamp = BigInt(Math.round(seconds * 1e6)); return block(6, u32(from, Number(stamp >> 32n), Number(stamp & 0xffffffffn), bytes.length, length), bytes); };
    const several = await openCapture(Buffer.concat([
      section(option(4, Buffer.from('writer 1')), option(3, Buffer.from('some system')), option(2, Buffer.from('abc'))), link(1, 0, option(2, Buffer.from('eth0'))), link(101, 0, option(2, Buffer.from('raw')), option(14, Buffer.from([16, 0, 0, 0, 0, 0, 0, 0]))),
      enhanced(0, 1000), enhanced(1, 1000, body.subarray(14)), block(0xbad, Buffer.alloc(9)), block(3, u32(body.length), body), block(5, u32(0, 0, 0), option(5, Buffer.from([7, 0, 0, 0, 0, 0, 0, 0]))),
      block(10, u32(0x544c534b, 4), Buffer.from('keys')), section(), link(12, 0), enhanced(0, 2000, body.subarray(14))
    ]));
    equal('blocks of every kind', [several.count, several.program, several.system, several.hardware, several.interfaces.map((item) => [item.link, item.name])], [4, 'writer 1', 'some system', 'abc', [[1, 'eth0'], [101, 'raw'], [12, '']]]);
    equal('their times', everyPacket(several).map((item) => (item.time === null ? null : item.seconds)), [1000, 1016, null, 2000]);
    equal('their addresses', everyPacket(several).map((item) => item.target), Array(4).fill('198.51.100.20'));
    equal('packets missed and keys', several.issues.filter((item) => ['dropped', 'keys'].includes(item.code)).map((item) => [item.code, item.count]), [['keys', 1], ['dropped', 7]]);
    const start = Buffer.concat([section(), link(1, 0)]);
    equal('a packet of no interface', [(await openCapture(Buffer.concat([start, enhanced(0, 1), enhanced(1, 1)]))).issues], [[{ level: 'warning', code: 'damaged', values: { offset: start.length + enhanced(0, 1).length } }]]);
    const long = enhanced(0, 1); long.writeUInt32LE(body.length + 3, 20);
    equal('a packet longer than its block', (await openCapture(Buffer.concat([start, enhanced(0, 1), long]))).count, 1);
    equal('a block cut off', captureCodes(await openCapture(Buffer.concat([start, enhanced(0, 1), enhanced(0, 1).subarray(0, 50)]))), ['cut']);
    equal('names of links', (await Promise.all([[0, body.subarray(14)], [1, body], [12, body.subarray(14)], [101, body.subarray(14)], [105, body], [108, body], [113, body], [127, body], [276, body], [147, body]].map(([kind, bytes]) => openCapture(captureFile([{ time: 1, bytes }], { link: kind }))))).map((item) => item.interfaces[0].linkName), ['Loopback (BSD)', 'Ethernet', 'IP', 'IP', 'Wi-Fi (802.11)', 'Loopback (OpenBSD)', 'Linux cooked', 'Wi-Fi (radiotap)', 'Linux cooked v2', '147']);
    const marked = await openCapture(fixture('captures/made-tcp.pcap'));
    equal('repeated packets and resets in the chart', pcap.timeline(marked, pcap.find(marked)).bins.reduce((sum, bin) => sum + bin.marked, 0), pcap.find(marked, { marked: true }).length);
  }

  /* Names that point at themselves, or at each other. */
  for (const tail of [[0xc0, 12], [0xc0, 14, 0xc0, 12], [1, 97, 0xc0, 12], [63, 97], [0x80, 1]]) {
    const question = Buffer.from([0, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...tail, 0, 1, 0, 1]);
    const start = Date.now();
    const capture = await openCapture(captureFile([{ time: 1767225600, bytes: udpPacket(HERE, THERE, 5000, 53, question) }]));
    equal(`a name that leads nowhere: ${tail}`, [capture.count, capture.lookups.every((item) => item.name.length < 300), Date.now() - start < 500], [1, true, true]);
  }

  /* Cut and damaged captures: read in part or refused, never a crash. */
  const files = ['made-layers.pcap', 'made-names.pcap', 'made-tcp.pcap', 'form-mixed.pcapng', 'made-wifi.pcap', 'made-radiotap.pcap', 'real-dns.pcap', 'form-packed.pcap.gz', 'made-fragments.pcap'].map((name) => fixture(`captures/${name}`));
  let slowest = 0;
  for (let round = 0; round < 2500; round += 1) {
    const bytes = Buffer.from(files[below(files.length)]);
    for (let n = 1 + below(6); n; n -= 1) {
      const at = below(bytes.length);
      if (below(3)) bytes[at] = [below(256), 0, 255][below(3)]; else if (at + 4 < bytes.length) bytes.writeUInt32LE(below(2) ? below(300) : 0xffffffff, at);
    }
    const input = below(4) ? bytes : bytes.subarray(0, below(bytes.length));
    const start = Date.now();
    try {
      const capture = await openCapture(input);
      const all = pcap.find(capture);
      const size = capture.count;
      equal(`damaged ${round}: written and read`, (await pcap.open(pcap.extract(capture, all).blob)).count, size);
      await pcap.packet(capture, below(size));
      if (capture.flows.length) await pcap.follow(capture, below(capture.flows.length));
      equal(`damaged ${round}: every packet lies inside the file`, everyPacket(capture).every((item, index) => capture.columns.offsets[index] + item.captured <= capture.blob.size), true);
    } catch (error) { equal(`damaged ${round}: ${error.stack}`, error instanceof pcap.PcapError, true); }
    slowest = Math.max(slowest, Date.now() - start);
  }
  equal(`the slowest damaged capture took ${slowest} ms`, slowest < 2000, true);

  // Many small conversations from many addresses.
  const start = Date.now();
  const crowd = await openCapture(captureFile(Array.from({ length: 60000 }, (_, index) => ({ time: 1767225600 + index / 1000, bytes: tcpPacket([10, index >> 16, (index >> 8) & 255, index & 255], THERE, 1024 + (index % 60000), 80, index, 0, 2) }))));
  equal('a crowd', [crowd.count, crowd.flows.length, crowd.hosts.length, Date.now() - start < 15000], [60000, 60000, 60001, true]);
});

/* ---------- Programs ---------- */

await run('pcap-talk', async () => {
  /* Whole conversations made up at random. What was said is known, so requests, answers and
     sign-ins can be compared one by one, however they are cut, mixed up or lost. */
  const pick = (list) => list[below(list.length)];
  const letters = (set, size) => Array.from({ length: size }, () => set[below(set.length)]).join('');
  const base64 = (text) => Buffer.from(text, 'latin1').toString('base64');
  function conversation(sourcePort, targetPort, { smallest = 1 } = {}) {
    const next = [0, 1].map(() => (below(3) ? below(2 ** 32) : (2 ** 32 - below(3000)) >>> 0));
    const packets = [];
    const send = (side, flags, text = '') => {
      const data = Buffer.from(text, 'latin1');
      packets.push(tcpPacket(side ? THERE : HERE, side ? HERE : THERE, side ? targetPort : sourcePort, side ? sourcePort : targetPort, next[side], next[1 - side], flags, data));
      next[side] = (next[side] + data.length + (flags & 3 ? 1 : 0)) >>> 0;
      return packets.length - 1;
    };
    // Says a text in pieces of any size.
    const say = (side, text) => { for (let at = 0; at < text.length;) { const size = below(2) ? 1400 : smallest + below(1400); send(side, 24, text.slice(at, at + size)); at += size; } };
    send(0, 2); send(1, 18); send(0, 16);
    return { packets, send, say };
  }
  const read = (packets) => openCapture(captureFile(packets.map((bytes, index) => ({ time: 1767225600 + index / 1000, bytes }))));
  const asked = (capture) => capture.requests.map(({ method, path: where, status }) => `${method} ${where} ${status}`).sort();

  for (let round = 0; round < 250; round += 1) {
    const { packets, say } = conversation(40000, 8080);
    const expected = [];
    const users = [];
    for (let turn = 0; turn < 1 + below(6); turn += 1) {
      let question = '';
      let reply = '';
      for (let n = 0; n < pick([1, 1, 1, 3]); n += 1) {
        const method = pick(['GET', 'GET', 'POST', 'HEAD', 'PUT']);
        const code = pick([200, 304, 404, 204, 500]);
        const form = method === 'POST' && below(3) === 0;
        // Bodies that look like messages themselves.
        let body = method === 'POST' || method === 'PUT' ? pick([letters('abc \n{}"', 1 + below(4000)), 'x=1&note=GET / HTTP/1.1\r\nHost: no\r\n\r\n', 'GET /not/a/request HTTP/1.1\r\n\r\n']) : '';
        if (form) { users.push(`u${turn}-${n}`); body = `user=u${turn}-${n}&password=made-up&pad=${'q'.repeat(below(2500))}`; }
        question += `${method} /${turn}/${n} HTTP/1.1\r\nHost: shop.example\r\n${form ? 'Content-Type: application/x-www-form-urlencoded\r\n' : ''}${body ? `Content-Length: ${body.length}\r\n` : ''}\r\n${body}`;
        const page = letters('xyz \n<>', 1 + below(3500));
        if (method === 'POST' && below(3) === 0) reply += 'HTTP/1.1 100 Continue\r\n\r\n';
        reply += `HTTP/1.1 ${code} X\r\n${code === 204 ? '' : `Content-Length: ${page.length}\r\n`}\r\n${method === 'HEAD' || code === 204 || code === 304 ? '' : page}`;
        expected.push(`${method} /${turn}/${n} ${code}`);
      }
      say(0, question);
      say(1, reply);
    }
    if (round % 2) {
      for (let n = packets.length / 6; n > 0; n -= 1) { const at = 3 + below(packets.length - 3); const some = packets.slice(at, at + 3).sort(() => random() - 0.5); packets.splice(at, some.length, ...some); }
      for (let n = packets.length / 10; n > 0; n -= 1) { const at = 3 + below(packets.length - 3); packets.splice(Math.min(packets.length, at + 1 + below(3)), 0, packets[at]); }
    }
    const capture = await read(packets);
    equal(`round ${round}: every request with its answer`, asked(capture), expected.sort());
    equal(`round ${round}: every form with a password`, capture.logins.map(({ kind, user }) => `${kind} ${user}`).sort(), users.map((user) => `http-form ${user}`).sort());
    equal(`round ${round}: in the order of the packets`, capture.requests.map((item) => item.packet), capture.requests.map((item) => item.packet).sort((a, b) => a - b));
  }

  /* Packets the capture lost. A request whose packet is there is found, at that packet;
     its status is the right one, or none at all, and then it is said why. */
  for (let round = 0; round < 250; round += 1) {
    const { packets, send, say } = conversation(40000, pick([80, 8080, 3128]));
    const requests = [];
    for (let turn = 0; turn < 1 + below(40); turn += 1) {
      const code = pick([200, 301, 404]);
      const page = letters('abc\n', below(3000));
      const at = send(0, 24, `GET /${turn} HTTP/1.1\r\nHost: shop.example\r\n${below(2) ? `Cookie: ${'c'.repeat(below(900))}\r\n` : ''}\r\n`);
      const first = send(1, 24, `HTTP/1.1 ${code} X\r\nContent-Length: ${page.length}\r\n\r\n`);
      if (page) say(1, page);
      requests.push({ turn, code, at, first });
    }
    const share = pick([3, 10, 30]);
    const kept = packets.map((_, index) => index).filter((index) => (round % 5 === 0 ? index > 5 : true) && below(100) >= share);
    if (!kept.length) continue;
    const capture = await read(kept.map((index) => packets[index]));
    const there = requests.filter(({ at }) => kept.includes(at));
    equal(`loss, round ${round}: the requests that are there`, capture.requests.map((item) => [item.path, item.packet]), there.map(({ turn, at }) => [`/${turn}`, kept.indexOf(at)]));
    equal(`loss, round ${round}: their answers`, capture.requests.map((item) => item.status), there.map(({ code, first }) => (kept.includes(first) ? code : 0)));
    const last = kept.at(-1);
    equal(`loss, round ${round}: lost answers are named so`, capture.requests.filter((item) => !item.status && !item.missed).length <= there.filter(({ first }) => first >= last - 3).length, true);
  }

  /* Sign-ins to mail and file servers, with the commands cut anywhere. */
  const sessions = {
    ftp: [21, [[1, '220 FTP ready\r\n'], [0, 'USER mira\r\n'], [1, '331 go on\r\n'], [0, 'PASS made-up\r\n'], [1, '230 in\r\n']]],
    pop3: [110, [[1, '+OK POP3 ready\r\n'], [0, 'USER mira\r\n'], [1, '+OK\r\n'], [0, 'PASS made-up\r\n']]],
    imap: [143, [[1, '* OK IMAP4rev1\r\n'], [0, 'a1 CAPABILITY\r\n'], [1, 'a1 OK\r\n'], [0, 'a2 LOGIN "mira" "made-up"\r\n']]],
    smtp: [587, [[1, '220 mail ESMTP\r\n'], [0, 'EHLO x\r\n'], [1, '250 AUTH LOGIN PLAIN\r\n'], [0, `AUTH PLAIN ${base64('\0mira\0made-up')}\r\n`]]],
    'smtp in steps': [587, [[1, '220 mail ESMTP\r\n'], [0, 'AUTH LOGIN\r\n'], [1, '334 VXNlcm5hbWU6\r\n'], [0, `${base64('mira')}\r\n`], [1, '334 UGFzc3dvcmQ6\r\n'], [0, `${base64('made-up')}\r\n`]]],
    'smtp all at once': [25, [[1, '220 mail ESMTP\r\n'], [0, `EHLO x\r\nAUTH LOGIN\r\n${base64('mira')}\r\n${base64('made-up')}\r\nMAIL FROM:<a@example.com>\r\n`]]],
    'ftp from the greeting on': [2121, [[0, '220 FTP ready\r\n'], [1, 'USER mira\r\n'], [0, '331 go on\r\n'], [1, 'PASS made-up\r\n']]],
    'imap with lengths': [143, [[1, '* OK IMAP4rev1\r\n'], [0, 'a1 LOGIN {4}\r\n'], [1, '+ go on\r\n'], [0, 'mira {7}\r\n'], [1, '+ go on\r\n'], [0, 'made-up\r\n']]],
    'imap with lengths, not waiting': [143, [[1, '* OK IMAP4rev1\r\n'], [0, 'a1 LOGIN {4+}\r\nmira {7+}\r\nmade-up\r\na2 APPEND x {4}\r\n'], [1, '+ go on\r\n'], [0, 'LOGI\r\na3 LOGOUT\r\n']]],
    'http-form in chunks': [80, [[0, 'POST /in HTTP/1.1\r\nHost: a.example\r\nContent-Type: application/x-www-form-urlencoded\r\nTransfer-Encoding: chunked\r\n\r\n7;x=y\r\nuser=mi\r\n0a\r\nra&passwor\r\n8\r\nd=made-u\r\n1\r\np\r\n0\r\nX-Sum: 1\r\n\r\nGET /next?q=1 HTTP/1.1\r\nHost: a.example\r\n\r\n'], [1, 'HTTP/1.1 204 No\r\n\r\nHTTP/1.1 204 No\r\n\r\n']]],
    irc: [6667, [[0, 'PASS made-up\r\nNICK mira\r\nUSER mira 0 * :Mira\r\n'], [1, ':irc.example 001 mira :Welcome\r\n'], [0, 'PRIVMSG #a :PASS the salt\r\n']]],
    'irc in two steps': [6667, [[0, 'NICK x\r\nAUTHENTICATE PLAIN\r\n'], [1, 'AUTHENTICATE +\r\n'], [0, `AUTHENTICATE ${base64('\0mira\0made-up')}\r\n`]]],
    'irc to a service': [6667, [[0, 'NICK mira\r\nPRIVMSG NickServ :IDENTIFY made-up\r\n']]],
    redis: [6379, [[0, '*3\r\n$4\r\nAUTH\r\n$4\r\nmira\r\n$7\r\nmade-up\r\n'], [1, '+OK\r\n'], [0, '*3\r\n$3\r\nSET\r\n$4\r\nAUTH\r\n$0\r\n\r\n*2\r\n$3\r\nGET\r\n$4\r\nAUTH\r\n']]],
    'redis on a line': [6379, [[0, 'PING\r\nAUTH mira made-up\r\n'], [1, '+OK\r\n']]],
    'redis with a greeting': [6380, [[0, '*5\r\n$5\r\nHELLO\r\n$1\r\n3\r\n$4\r\nAUTH\r\n$4\r\nmira\r\n$7\r\nmade-up\r\n']]],
    ldap: [389, [[0, '\x30\x0c\x02\x01\x01\x60\x07\x02\x01\x03\x04\0\x80\0'], [1, '\x30\x0c\x02\x01\x01\x61\x07\x0a\x01\0\x04\0\x04\0'], [0, '\x30\x81\x17\x02\x01\x02\x60\x12\x02\x01\x03\x04\x04mira\x80\x07made-up\x30\x05\x02\x01\x03\x42\0']]],
    mqtt: [1883, [[0, '\x10\x20\0\x04MQTT\x04\xc2\0\x3c\0\x05probe\0\x04mira\0\x07made-up\x31\x06\0\x01amade\xc0\0'], [1, '\x20\x02\0\0']]],
    'mqtt on another port': [9001, [[0, '\x10\x26\0\x06MQIsdp\x03\xc6\0\x3c\0\x01p\0\x01w\0\x03off\0\x04mira\0\x07made-up']]],
    'imap in two steps': [143, [[1, '* OK IMAP4rev1\r\n'], [0, 'a1 AUTHENTICATE PLAIN\r\n'], [1, '+\r\n'], [0, `${base64('\0mira\0made-up')}\r\n`]]]
  };
  for (const [name, [port, lines]] of Object.entries(sessions)) {
    for (let round = 0; round < 40; round += 1) {
      const { packets, send } = conversation(40000, port);
      for (const [side, text] of lines) for (let at = 0; at < text.length;) { const size = round && !(port === 2121 && !at && text.startsWith('220')) ? 1 + below(text.length) : text.length; send(side, 24, text.slice(at, at + size)); at += size; }
      equal(`${name}, round ${round}: one sign-in`, (await read(packets)).logins.map(({ kind, user, count }) => [kind, user, count]), [[name.split(' ')[0], 'mira', 1]]);
    }
  }
  // Bodies in chunks of any size, one request after the other: every request, and every sign-in once.
  for (let round = 0; round < 200; round += 1) {
    const { packets, send, say } = conversation(40000, 80);
    const wanted = [];
    let signs = 0;
    const parts = ['']; // after a long body the next request comes in a packet of its own
    for (let n = 1 + below(5); n; n -= 1) {
      const signing = below(2);
      const long = below(8) === 0;
      const text = JSON.stringify({ filler: `${long ? 'a'.repeat(20000) : ''}\n0\r\n${'z'.repeat(below(300))}`, user: 'mira', [signing && !long ? 'password' : 'colour']: 'made-up' });
      let sent = '';
      for (let at = 0; at < text.length;) { const size = 1 + below(long ? 9000 : 90); const piece = text.slice(at, at + size); sent += `${piece.length.toString(16)}\r\n${piece}\r\n`; at += size; }
      if (signing && !long) signs += 1;
      wanted.push(`/${round}-${n}`);
      parts.push(`${parts.pop()}POST /${round}-${n} HTTP/1.1\r\nHost: a.example\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${sent}0\r\n\r\n`, ...(long ? [''] : []));
    }
    for (const part of parts) for (let at = 0; at < part.length;) { const size = 1 + below(round % 2 ? 1400 : 200); send(0, 24, part.slice(at, at + size)); at += size; }
    say(1, 'HTTP/1.1 204 No\r\n\r\n'.repeat(wanted.length));
    const capture = await read(packets);
    equal(`chunks, round ${round}`, [capture.requests.map((item) => item.path), capture.logins.reduce((sum, item) => sum + item.count, 0)], [wanted, signs]);
  }
  const mail = conversation(40000, 587);
  mail.say(1, '220 mail ESMTP\r\n');
  mail.say(0, 'EHLO x\r\nMAIL FROM:<a@example.com>\r\nDATA\r\n');
  mail.say(0, 'Hello,\r\n\r\nplease AUTH LOGIN with your name.\r\nThe word is PASS here.\r\n.\r\n');
  equal('a mail about signing in is no sign-in', (await read(mail.packets)).logins, []);

  /* Captures made to keep a reader busy: a message of one byte a packet, and packets from anywhere. */
  const drip = (port, side, head) => { const { packets, send } = conversation(40000, port); const text = head + 'a'.repeat(40000); for (let at = 0; at < text.length; at += 1) send(side, 24, text[at]); return packets; };
  const anywhere = Array.from({ length: 10000 }, (_, index) => tcpPacket(HERE, THERE, 40000, 80, below(2 ** 32), 1, 24, Buffer.from(`GET /${index} HTTP/1.1\r\n\r\n`)));
  for (const [what, packets] of Object.entries({ request: drip(80, 0, 'GET / HTTP/1.1\r\nX: '), answer: drip(80, 1, 'HTTP/1.1 200 OK\r\nX: '), command: drip(21, 0, 'USER '), greeting: drip(443, 0, '\x16\x03\x01\x40\x00\x01\x00\xff\xf0'), 'places at random': anywhere })) {
    const started = Date.now();
    const capture = await read(packets);
    const took = Date.now() - started;
    equal(`${what}: all of it read`, capture.count, packets.length);
    equal(`${what}: in time`, took < 3000 || took, true);
  }

  /* Behind a proxy the encrypted connection begins after CONNECT. */
  const name = 'bank.example';
  const extension = Buffer.concat([Buffer.from([0, 0, 0, name.length + 5, 0, name.length + 3, 0, 0, name.length]), Buffer.from(name)]);
  const body = Buffer.concat([Buffer.from([3, 3]), Buffer.alloc(32), Buffer.from([0, 0, 2, 0x13, 1, 1, 0, 0, extension.length]), extension]);
  const record = Buffer.concat([Buffer.from([22, 3, 1, 0, body.length + 4, 1, 0, 0, body.length]), body]).toString('latin1');
  for (const joined of [false, true]) {
    const proxy = conversation(40000, 3128);
    proxy.send(0, 24, 'CONNECT bank.example:443 HTTP/1.1\r\nHost: bank.example:443\r\n\r\n');
    proxy.send(1, 24, 'HTTP/1.1 200 Connection established\r\n\r\n');
    if (joined) proxy.send(0, 24, record); else { proxy.send(0, 24, record.slice(0, 30)); proxy.send(0, 24, record.slice(30)); }
    const capture = await read(proxy.packets);
    equal(`TLS behind a proxy, ${joined ? 'in one piece' : 'in two'}`, [asked(capture), capture.handshakes.map((item) => item.name)], [['CONNECT bank.example:443 200'], [name]]);
  }
});

await run('programs', async () => {
  const { gunzipSync } = zlib;
  const answers = JSON.parse(fixture('programs.json'));
  const load = (name) => gunzipSync(fixture(`programs/${name}.gz`));
  const open = (bytes, options) => executable.open(file(bytes, 'a.exe'), options);
  equal('every program has answers', readdirSync(new URL('programs/', fixtures)).map((name) => name.replace(/\.gz$/, '')).sort(), Object.keys(answers).sort());
  const fact = (program, code) => program.facts.filter((item) => item.code === code).map((item) => item.value);
  const issues = (program) => program.issues.map((item) => item.code).sort();
  const guards = (program) => Object.fromEntries(program.protections.map(({ code, state }) => [code, state]));
  const asked = (program) => program.libraries.flatMap((library) => library.functions.map((name) => name.replace(/@.*/, ''))).sort();
  const ELF = { EM_X86_64: 'x86-64', EM_386: 'x86', EM_ARM: 'ARM', EM_AARCH64: 'ARM64', EM_MIPS: 'MIPS', EM_PPC64: 'PowerPC 64', EM_RISCV: 'RISC-V', EM_S390: 'IBM S/390' };
  for (const [name, answer] of Object.entries(answers)) {
    const bytes = load(name);
    const program = await open(bytes);
    equal(`${name}: checksums`, [program.hashes['SHA-256'], program.hashes['SHA-1'], program.hashes.MD5], ['sha256', 'sha1', 'md5'].map((kind) => createHash(kind).update(bytes).digest('hex')));
    equal(`${name}: format`, program.format, answer.format);
    if (answer.format === 'ELF') {
      equal(`${name}: head`, [program.bits, program.little, program.machine], [answer.bits, answer.little, ELF[answer.machine]]);
      equal(`${name}: entry`, String(program.entry ?? 0n), answer.type === 'ET_REL' ? '0' : answer.entry);
      equal(`${name}: sections`, program.sections.map((item) => [item.name, String(item.address), item.size, item.offset, item.write, item.run]), answer.sections);
      equal(`${name}: segments`, program.segments.map((item) => [String(item.address), item.size, item.offset, item.stored, (item.read ? 4 : 0) + (item.write ? 2 : 0) + (item.run ? 1 : 0)]), answer.segments.map((item) => [...item.slice(0, 4), item[4] & 7]));
      equal(`${name}: libraries`, program.libraries.map((item) => item.name).filter(Boolean).slice(0, answer.needed.length), answer.needed);
      // Without a table of sections pyelftools finds no functions; the same program with one says which there are.
      equal(`${name}: functions needed`, asked(program), (name === 'elf-sectionless' ? answers['elf-hard'] : answer).imports.map((item) => item.replace(/@.*/, '')).sort());
      if (name !== 'elf-sectionless') equal(`${name}: functions offered`, [...program.exports].sort(), answer.exports);
      equal(`${name}: own name and paths`, [fact(program, 'own-name')[0] || '', fact(program, 'search-path')[0] || ''], [answer.soname, answer.paths.join(':')]);
      if (answer.build) equal(`${name}: build number`, fact(program, 'build-id'), [answer.build]);
    } else if (answer.format === 'PE') {
      equal(`${name}: head`, [program.bits, program.machine, String(program.base), String(program.entry ?? '')], [answer.bits, { 0x14c: 'x86', 0x8664: 'x86-64' }[answer.machine], answer.base, answer.entry]);
      equal(`${name}: build date`, program.time, fact(program, 'reproducible').length || !answer.time ? null : answer.time);
      equal(`${name}: sections`, program.sections.map((item) => [String(item.address), item.size, item.offset, item.stored]), answer.sections.map((item) => item.slice(1, 5)));
      equal(`${name}: section names`, program.sections.map((item, index) => (answer.sections[index][0][0] === '/' ? /^\.(?:debug_|eh_frame)/.test(item.name) : item.name === answer.sections[index][0])).every(Boolean), true);
      equal(`${name}: entropy`, program.sections.every((item, index) => Math.abs((item.entropy ?? 0) - answer.sections[index][5]) < 1e-5), true);
      equal(`${name}: libraries and functions`, program.libraries.map((item) => [item.name, item.delayed, item.functions]), answer.libraries);
      equal(`${name}: functions offered`, [...program.exports].sort(), answer.exports);
      // The hash covers what is loaded at the start only.
      equal(`${name}: imphash`, program.hashes.Imphash ?? '', answer.libraries.some((item) => !item[1]) ? answer.imphash : '');
      equal(`${name}: checksum`, issues(program).includes('checksum'), answer.checksum[0] !== 0 && answer.checksum[0] !== answer.checksum[1]);
      equal(`${name}: version`, [Object.fromEntries(program.version.filter(([key]) => !key.startsWith('fixed'))), program.version.find(([key]) => key === 'fixed-file')?.[1] ?? ''], [answer.version, answer.fixed]);
      equal(`${name}: path of the symbols`, fact(program, 'symbols-path')[0] ?? '', answer.pdb);
      equal(`${name}: functions before the start`, issues(program).includes('tls-callbacks'), answer.tls);
    } else {
      for (let part = 0; part < answer.parts.length; part += 1) {
        const inside = await open(bytes, { part });
        const wanted = answer.parts[part];
        equal(`${name} ${part}: head`, [inside.bits, String(inside.entry ?? ''), Boolean(inside.signature)], [wanted.bits, wanted.entry, wanted.signed]);
        equal(`${name} ${part}: segments`, inside.segments.map((item) => [item.name, String(item.address), item.size, item.offset, item.stored, (item.read ? 1 : 0) + (item.write ? 2 : 0) + (item.run ? 4 : 0)]), wanted.segments);
        equal(`${name} ${part}: sections`, inside.sections.map((item) => [item.name, String(item.address), item.size, item.offset]), wanted.sections);
        equal(`${name} ${part}: libraries`, inside.libraries.filter((item) => item.name).map((item) => [item.name, item.version]), wanted.libraries.map(([library, version]) => [library, version.replace(/^(\d+\.\d+)\.0$/, '$1')]));
        equal(`${name} ${part}: functions`, [asked(inside), [...inside.exports].sort()], [wanted.imports, wanted.exports]);
        equal(`${name} ${part}: paths and build number`, [fact(inside, 'search-path')[0] ?? '', (fact(inside, 'uuid')[0] ?? '').replace(/-/g, '').toLowerCase()], [wanted.paths.join(':'), wanted.uuid]);
      }
    }
  }

  /* Protections, as the options in make_programs.py ask for them. */
  const guarded = async (name) => guards(await open(load(name)));
  equal('ELF with everything on', await guarded('elf-hard'), { pie: 'yes', nx: 'yes', relro: 'yes', canary: 'yes', fortify: 'yes' });
  equal('ELF with everything off', await guarded('elf-soft'), { pie: 'no', nx: 'no', relro: 'no', canary: 'no' });
  equal('ELF with some of it', await guarded('elf-partial'), { pie: 'yes', nx: 'yes', relro: 'partial', canary: 'no' });
  equal('ARM64 with marked targets', await guarded('elf-arm64'), { pie: 'no', nx: 'yes', relro: 'no', canary: 'no', bti: 'yes', pac: 'yes' });
  const strong = await guarded('pe-64.exe');
  equal('PE with random addresses', [strong.aslr, strong['high-entropy'], strong.dep], ['yes', 'yes', 'yes']);
  const weak = await guarded('pe-weak.exe');
  equal('PE without', [weak.aslr, weak['high-entropy']], ['no', 'no']);
  const linked = await guarded('pe-lld.exe');
  equal('PE with checked calls and a shadow stack', [linked.cfg, linked.cet], ['yes', 'yes']);
  equal('PE of 32 bits', (await guarded('pe-32.exe'))['safe-seh'], 'no');
  equal('Mach-O', await guarded('macho-arm64'), { pie: 'yes', nx: 'yes', canary: 'yes', hardened: 'no' });

  /* What stands out. */
  equal('a folder anybody can write to', (await open(load('elf-partial'))).issues.map(({ code, values }) => [code, values]), [['search-path', { path: '/tmp/lib' }]]);
  equal('a folder beside the library is fine', issues(await open(load('elf-library.so'))), []);
  equal('data that runs', issues(await open(load('elf-soft'))), ['exec-stack']);
  equal('code that may be written, ELF', issues(await open(load('elf-writable'))), ['writable-code']);
  equal('code that may be written, PE', issues(await open(load('pe-32.exe'))), ['unsigned', 'writable-code']);
  equal('a user in a path', (await open(load('pe-lld.exe'))).issues.find((item) => item.code === 'user-name').values, { name: 'mira' });
  equal('data after the end', (await open(load('pe-overlay.exe'))).overlay, { offset: 2560, size: 124, type: 'gzip' });
  equal('a stripped and a full table', [fact(await open(load('macho-stripped')), 'symbol-table'), fact(await open(load('macho-x64')), 'symbol-table'), fact(await open(load('elf-hard')), 'symbol-table')], [['stripped'], ['full'], ['debug']]);
  equal('rights asked for', fact(await open(load('pe-64.exe')), 'rights'), ['requireAdministrator']);
  const signed = await open(load('pe-signed.exe'));
  equal('who signed', [signed.signature.kind, signed.signature.name, signed.signature.company, signed.signature.issuer, Math.round((signed.signature.to - signed.signature.from) / 864e5), issues(signed).includes('unsigned'), signed.overlay], ['present', 'Example Signer', 'Example Software Ltd', 'Test Root CA', 700, false, null]);
  const cutSignature = load('pe-signed.exe');
  equal('a signature cut off', issues(await open(cutSignature.subarray(0, cutSignature.length - 500))).filter((code) => /cut|signature/.test(code)), ['cut', 'signature-unreadable']);
  equal('both parts of a universal file', (await open(load('macho-universal'))).parts.map((part) => part.machine).sort(), ['ARM64', 'x86-64']);
  const kinds = {};
  for (const name of ['elf-hard', 'elf-library.so', 'elf-object.o', 'pe-64.exe', 'pe-library.dll', 'macho-arm64', 'macho-library.dylib', 'macho-arm64-object.o']) kinds[name] = (await open(load(name))).kind;
  equal('a library that can be started is one', [(await open(load('elf-startable.so'))).kind, fact(await open(load('elf-startable.so')), 'loader')], ['library', ['/lib64/ld-linux-x86-64.so.2']]);
  equal('a program that needs nothing', [(await open(load('elf-static-pie'))).kind, fact(await open(load('elf-static-pie')), 'static'), fact(await open(load('elf-static')), 'static'), fact(await open(load('elf-hard')), 'static')], ['program', [true], [true], []]);
  equal('its table may be open', (await guarded('elf-static')).relro, 'partial');
  equal('kinds', Object.values(kinds), ['program', 'library', 'object', 'program', 'library', 'program', 'library', 'object']);
  equal('what it could do', (await open(load('pe-64.exe'))).abilities.map((item) => item.code), ['network', 'registry', 'detects-debuggers', 'loads-code']);

  /* Protections and versions again, as readelf reads them. */
  for (const name of Object.keys(answers).filter((item) => answers[item].format === 'ELF' && item !== 'elf-object.o')) {
    const read_ = await open(load(name));
    writeFileSync(path.join(work, 'elf'), load(name));
    const text = program('readelf', ['-lWdVn', path.join(work, 'elf')]).stdout.toString();
    const stack = /GNU_STACK .*? (R[W ]?E?)\s+0/.exec(text)?.[1];
    const readOnly = /GNU_RELRO +\S+ (0x\w+) \S+ \S+ (0x\w+)/.exec(text);
    const table = / \.got\.plt +PROGBITS +(\w+) \w+ (\w+)/.exec(program('readelf', ['-SW', path.join(work, 'elf')]).stdout.toString());
    const openTable = readOnly && table && parseInt(table[2], 16) > 24 && parseInt(table[1], 16) + parseInt(table[2], 16) > Number(readOnly[1]) + Number(readOnly[2]);
    const relro = readOnly ? (/BIND_NOW|Flags: .*NOW/.test(text) || (!/Dynamic section/.test(text) && !openTable) ? 'yes' : 'partial') : 'no';
    const state = guards(read_);
    equal(`${name}: relro and stack, as readelf says`, [state.relro, state.nx], [relro, stack ? (stack.includes('E') ? 'no' : 'yes') : 'unknown']);
    const versions = [...text.matchAll(/GLIBC_(\d+(?:\.\d+)+)/g)].map(([, version]) => version.split('.').map(Number)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || (b[2] || 0) - (a[2] || 0));
    // readelf finds versions by their section.
    if (name !== 'elf-sectionless') equal(`${name}: oldest C library`, fact(read_, 'glibc')[0] ?? '', versions.length ? versions[0].join('.') : '');
    equal(`${name}: oldest Linux`, fact(read_, 'oldest-linux')[0] ?? '', /OS: Linux, ABI: ([\d.]+)/.exec(text)?.[1] ?? '');
    equal(`${name}: loader`, fact(read_, 'loader')[0] ?? '', /interpreter: ([^\]]+)\]/.exec(text)?.[1] ?? '');
  }
  // Without its table of sections a program still names its functions: the loader's tables know them.
  for (const name of ['elf-hard', 'elf-partial', 'elf-soft', 'elf-library.so', 'elf-x86.so', 'elf-mips.so', 'elf-s390.so', 'elf-arm64.so']) {
    const bytes = load(name);
    const [size, at] = bytes[4] === 2 ? [8, 40] : [4, 32];
    const counts = bytes[4] === 2 ? 60 : 48;
    bytes.fill(0, at, at + size); bytes.fill(0, counts, counts + 4);
    const bare = await open(bytes);
    equal(`${name} without sections`, [bare.sections.length, asked(bare), [...bare.exports].sort(), bare.libraries.map((item) => item.name), fact(bare, 'symbol-table'), fact(bare, 'build-id')], [0, answers[name].imports.map((item) => item.replace(/@.*/, '')).sort(), answers[name].exports, (await open(load(name))).libraries.map((item) => item.name), ['stripped'], answers[name].build ? [answers[name].build] : []]);
  }
  const withLibrary = (await open(load('elf-hard'))).libraries.find((item) => item.name === 'libc.so.6').functions;
  equal('functions with their versions', [withLibrary.includes('__stack_chk_fail@GLIBC_2.4'), withLibrary.includes('__libc_start_main@GLIBC_2.34')], [true, true]);

  /* Facts, as the commands in make_programs.py ask for them. */
  const said = async (name, ...wantedCodes) => { const one = await open(load(name)); return wantedCodes.map((item) => fact(one, item)[0]); };
  equal('facts: macOS', await said('macho-arm64', 'needs-system', 'made-with', 'loader', 'identifier'), ['12.0', '13.3', '/usr/lib/dyld', 'macho-arm64']);
  equal('facts: a library of macOS', await said('macho-library.dylib', 'own-name', 'loader'), ['@rpath/libsample.dylib', undefined]);
  equal('facts: Windows', await said('pe-32.exe', 'needs-windows', 'linker', 'reproducible'), ['5.1', '14.00', true]);
  equal('facts: static', [await said('elf-s390', 'static'), await said('elf-hard', 'static')], [[true], [undefined]]);
  equal('facts: compilers', (await said('elf-hard', 'compiler'))[0].startsWith('GCC: (GNU)'), true);
  const early = (await open(load('pe-64.exe'))).issues.find((item) => item.code === 'tls-callbacks');
  equal('functions before the start are counted', early.values, { count: 3 }); // two of MinGW's and ours

  /* Files made here byte by byte, of kinds the compilers above do not make. */
  const dotnet = (flags, change = () => {}) => {
    const bytes = Buffer.alloc(0x600);
    bytes.write('MZ'); bytes.writeUInt32LE(0x80, 60); bytes.write('PE', 0x80); bytes.writeUInt16LE(0x14c, 0x84); bytes.writeUInt16LE(1, 0x86); bytes.writeUInt32LE(1767225600, 0x88); bytes.writeUInt16LE(224, 0x94); bytes.writeUInt16LE(0x102, 0x96);
    bytes.writeUInt16LE(0x10b, 0x98); bytes.writeUInt32LE(0x2100, 0xa8); bytes.writeUInt32LE(0x400000, 0xb4); bytes.writeUInt32LE(0x2000, 0xb8); bytes.writeUInt32LE(0x200, 0xbc); bytes.writeUInt16LE(4, 0xc8); bytes.writeUInt32LE(0x4000, 0xd0); bytes.writeUInt32LE(0x200, 0xd4); bytes.writeUInt16LE(3, 0xdc); bytes.writeUInt16LE(0x8540, 0xde); bytes.writeUInt32LE(16, 0xf4);
    bytes.writeUInt32LE(0x2000, 0xf8 + 14 * 8); bytes.writeUInt32LE(72, 0xf8 + 14 * 8 + 4);
    bytes.write('.text', 0x178); bytes.writeUInt32LE(0x400, 0x180); bytes.writeUInt32LE(0x2000, 0x184); bytes.writeUInt32LE(0x400, 0x188); bytes.writeUInt32LE(0x200, 0x18c); bytes.writeUInt32LE(0x60000020, 0x19c);
    bytes.writeUInt32LE(72, 0x200); bytes.writeUInt32LE(0x2050, 0x208); bytes.writeUInt32LE(flags, 0x210);
    bytes.writeUInt32LE(0x424a5342, 0x250); bytes.writeUInt32LE(12, 0x25c); bytes.write('v4.0.30319', 0x260);
    change(bytes);
    return open(bytes);
  };
  const managed = await dotnet(1);
  equal('.NET for any processor', [fact(managed, 'dotnet'), fact(managed, 'any-cpu'), guards(managed), issues(managed)], [['v4.0.30319'], [true], { aslr: 'yes', dep: 'yes' }, ['unsigned']]);
  equal('.NET for 32 bits', fact(await dotnet(3), 'any-cpu'), []);
  equal('.NET without its data', fact(await dotnet(1, (bytes) => bytes.writeUInt32LE(0, 0x250)), 'dotnet'), ['?']);
  equal('a driver', (await dotnet(1, (bytes) => bytes.writeUInt16LE(1, 0xdc))).kind, 'driver');
  equal('UEFI', (await dotnet(1, (bytes) => bytes.writeUInt16LE(10, 0xdc))).system, 'efi');
  equal('Windows wants a signature', guards(await dotnet(1, (bytes) => bytes.writeUInt16LE(0x85c0, 0xde))).integrity, 'yes');
  equal('no address to be loaded elsewhere', guards(await dotnet(0, (bytes) => { bytes.writeUInt32LE(0, 0xf8 + 14 * 8); bytes.writeUInt16LE(0x103, 0x96); })).aslr, 'no');

  const configured = (values) => dotnet(0, (bytes) => {
    bytes.writeUInt32LE(0, 0xf8 + 14 * 8); // no .NET
    bytes.writeUInt16LE(0x8140, 0xde); // and no word on error handlers
    bytes.writeUInt32LE(0x2200, 0xf8 + 10 * 8); bytes.writeUInt32LE(72, 0xf8 + 10 * 8 + 4);
    for (const [at, value] of Object.entries(values)) bytes.writeUInt32LE(value, 0x400 + Number(at));
  });
  const config = async (values) => { const state = guards(await configured(values)); return [state.cookie, state['safe-seh']]; };
  equal('a stack guard and listed handlers', [await config({ 0: 72, 60: 0x402000, 64: 0x402100, 68: 3 }), await config({ 0: 72, 60: 0x402000 }), await config({ 0: 72, 64: 0x402100 }), await config({ 0: 72, 68: 3 }), await config({ 0: 64, 60: 0x402000, 64: 0x402100, 68: 3 }), await config({ 0: 63, 60: 0x402000 }), await config({ 0: 0 })],
    [['yes', 'yes'], ['yes', 'no'], ['no', 'no'], ['no', 'no'], ['yes', 'no'], ['no', 'no'], ['unknown', 'no']]);
  equal('data after a signature', (await open(Buffer.concat([load('pe-signed.exe'), Buffer.from('PK\x03\x04 and more')]))).overlay, { offset: load('pe-signed.exe').length, size: 13, type: 'ZIP' });
  const tagged = load('elf-partial');
  const dynamicAt = answers['elf-partial'].sections.find((item) => item[0] === '.dynamic')[3];
  for (let at = dynamicAt; ; at += 16) if (tagged.readBigUInt64LE(at) === 21n) { tagged.writeBigUInt64LE(22n, at); break; }
  equal('code changed by the loader', issues(await open(tagged)), ['search-path', 'text-relocations']);
  for (const [folder, wanted] of [['/tmp/lib', '/tmp/lib'], ['/var/tmp', '/var/tmp'], ['/opt/lib', null], ['lib/abcd', 'lib/abcd'], ['$ORIGIN/', null], ['/opt::/x', '.'], ['/tmpfiles', null]]) {
    const bytes = load('elf-partial');
    const at = bytes.indexOf('/tmp/lib:lib:/opt/x');
    bytes.fill(0, at, at + 19); bytes.write(folder, at);
    equal(`libraries looked for in ${folder}`, (await open(bytes)).issues.find((item) => item.code === 'search-path')?.values.path ?? null, wanted);
  }
  equal('a program cut short', [issues(await open(load('elf-hard').subarray(0, 9000))).includes('cut'), issues(await open(load('macho-arm64').subarray(0, 20000))).includes('cut'), issues(await open(load('pe-64.exe').subarray(0, 9000))).includes('cut')], [true, true, true]);

  const old = ({ big = false, type = 7, flags = 0, commands = [], tail = Buffer.alloc(0), kind = 2 }) => {
    const all = Buffer.concat(commands);
    const head = Buffer.alloc(28);
    [0xfeedface, type, 0, kind, commands.length, all.length, flags].forEach((value, index) => (big ? head.writeUInt32BE(value, index * 4) : head.writeUInt32LE(value, index * 4)));
    return open(Buffer.concat([head, all, tail]));
  };
  const words = (big, ...values) => { const bytes = Buffer.alloc(values.length * 4); values.forEach((value, index) => (big ? bytes.writeUInt32BE(value, index * 4) : bytes.writeUInt32LE(value, index * 4))); return bytes; };
  const named = (text) => { const bytes = Buffer.alloc(16); bytes.write(text); return bytes; };
  const segment = (big, name, address, size, stored, right) => Buffer.concat([words(big, 1, 56), named(name), words(big, address, size, 0, stored, right, right, 0, 0)]);
  const intel = await old({ flags: 0x20000, commands: [segment(false, '__TEXT', 0x1000, 0x1000, 100, 5), segment(false, '__DATA', 0x2000, 0x1000, 0, 7), words(false, 5, 80, 1, 16, ...Array(10).fill(0), 0x1040, 0, 0, 0, 0, 0)] });
  equal('an old Intel program', [intel.bits, intel.machine, intel.entry, guards(intel), issues(intel)], [32, 'x86', 0x1040n, { pie: 'no', nx: 'no', canary: 'unknown' }, ['exec-stack', 'writable-code']]);
  const power = await old({ big: true, type: 18, flags: 0x200000, commands: [segment(true, '__TEXT', 0x1000, 0x1000, 100, 5), words(true, 5, 176, 1, 40, 0x1f00, ...Array(39).fill(0)), words(true, 0x21, 20, 0, 0, 1)] });
  equal('a PowerPC program, encrypted', [power.little, power.machine, power.entry, guards(power).pie, issues(power)], [false, 'PowerPC', 0x1f00n, 'yes', ['encrypted']]);
  equal('a start outside the code, Mach-O', issues(await old({ commands: [segment(false, '__TEXT', 0x1000, 0x1000, 100, 5), words(false, 5, 80, 1, 16, ...Array(10).fill(0), 0x9000, 0, 0, 0, 0, 0)] })), ['entry-outside']);
  const systemOf = async (number) => { const bytes = load('elf-soft'); bytes[7] = number; return (await open(bytes)).system; };
  equal('systems of ELF', [await systemOf(0), await systemOf(3), await systemOf(9), await systemOf(200)], [(await open(load('elf-soft'))).system, 'Linux', 'FreeBSD', '200']);
  equal('two segments with rights to write and run', (await old({ commands: [segment(false, '__ONE', 0x1000, 0x1000, 0, 7), segment(false, '__TWO', 0x2000, 0x1000, 0, 7)] })).issues.find((item) => item.code === 'writable-code').values, { names: '__ONE, __TWO', count: 2 });
  // A signature with a team, a hardened program and what it may do.
  {
    const four = (...values) => { const bytes = Buffer.alloc(values.length * 4); values.forEach((value, index) => bytes.writeUInt32BE(value >>> 0, index * 4)); return bytes; };
    const signed = (flags, version, team, rights) => {
      const text = Buffer.from('com.example.tool\0ABCDE12345\0');
      const directory = Buffer.concat([four(0xfade0c02, 52 + text.length, version, flags, 0, 52, 0, 0, 0, 0, 0, 0, team ? 69 : 0), text]);
      const allowed = Buffer.concat([four(0xfade7171, 8 + rights.length), Buffer.from(rights)]);
      const blob = Buffer.concat([four(0xfade0cc0, 28 + directory.length + allowed.length, 2, 0, 28, 5, 28 + directory.length), directory, allowed]);
      const head = segment(false, '__TEXT', 0x1000, 0x1000, 100, 5);
      return old({ commands: [head, words(false, 0x1d, 16, 28 + head.length + 16, blob.length)], tail: blob });
    };
    const rights = '<plist><dict><key>com.example.camera</key><true/><key>com.example.off</key><false/></dict></plist>';
    const team = await signed(0x10002, 0x20200, true, rights);
    equal('a signed program of macOS', [team.signature.kind, team.signature.hardened, fact(team, 'identifier'), fact(team, 'team'), fact(team, 'entitlement'), team.overlay], ['adhoc', true, ['com.example.tool'], ['ABCDE12345'], ['com.example.camera'], null]);
    const none = await signed(2, 0x20100, true, rights);
    equal('one of an older kind', [none.signature.hardened, fact(none, 'team')], [false, []]);
    equal('one without a team', fact(await signed(2, 0x20200, false, rights), 'team'), []);
  }
  const goInfo = Buffer.alloc(64); goInfo.write('\xff Go buildinf:', 0, 'latin1'); goInfo[14] = 8; goInfo[15] = 2; goInfo[32] = 8; goInfo.write('go1.22.3', 33);
  equal('a Go program', fact(await open(Buffer.concat([load('elf-soft'), goInfo])), 'go'), ['go1.22.3']);
  const older = Buffer.from(goInfo); older[15] = 0;
  equal('an older Go program', fact(await open(Buffer.concat([load('elf-soft'), older])), 'go'), ['?']);

  /* Changed on purpose: one field at a time. */
  const changed = async (name, change) => { const bytes = load(name); change(bytes); return open(bytes); };
  const head = load('pe-32.exe').readUInt32LE(60);
  equal('a packer by its sections', (await changed('pe-32.exe', (bytes) => bytes.write('UPX0\0', head + 24 + bytes.readUInt16LE(head + 20), 'latin1'))).issues.find((item) => item.code === 'packer'), { level: 'warning', code: 'packer', values: { name: 'UPX' } });
  equal('a start outside the code', issues(await changed('pe-32.exe', (bytes) => bytes.writeUInt32LE(0x99999, head + 40))).includes('entry-outside'), true);
  equal('a start outside the code, ELF', issues(await changed('elf-x86', (bytes) => bytes.writeUInt32LE(0x99999, 24))).includes('entry-outside'), true);
  equal('a build date to come', issues(await changed('pe-64.exe', (bytes) => bytes.writeUInt32LE(4000000000, bytes.readUInt32LE(60) + 8))).includes('future-time'), true);
  const noisy = load('elf-library.so');
  const code = (await open(noisy)).sections.findIndex((item) => item.name === '.text');
  const larger = Buffer.concat([noisy, Buffer.from(randomBytes(20000))]);
  const table = Number(noisy.readBigUInt64LE(40)) + 64 * (code + 1);
  larger.writeBigUInt64LE(BigInt(noisy.length), table + 24); larger.writeBigUInt64LE(20000n, table + 32);
  equal('code like noise', (await open(larger)).issues.find((item) => item.code === 'packed')?.values, { names: '.text', count: 1 });

  const dos = Buffer.alloc(200); dos.write('MZ'); dos.writeUInt32LE(100, 60);
  const windows3 = Buffer.from(dos); windows3.write('NE', 100);
  for (const [name, bytes, wanted] of [['nothing', Buffer.alloc(0), 'empty'], ['text', Buffer.from('hello, this is text'), 'not-executable'], ['a script', Buffer.from('#!/bin/sh\necho\n'), 'script'], ['a Java class', Buffer.from('cafebabe00000041001d0a0002', 'hex'), 'java'], ['MS-DOS', dos, 'dos'], ['Windows 3', windows3, 'old-windows'], ['four bytes', Buffer.from('7f454c46', 'hex'), 'damaged'], ['two letters', Buffer.from('MZ'), 'dos']]) {
    equal(`refused: ${name}`, await open(bytes).then(() => 'read', (error) => error.code), wanted);
  }
  equal('stopping', (await open(load('pe-64.exe'), { keepGoing: () => false })) === null, true);

  /* Cut and damaged programs. Most changes go where the headers are. */
  const programs = Object.keys(answers).filter((name) => name !== 'pe-library.dll').map((name) => [name, load(name)]);
  let slowest = 0;
  for (let round = 0; round < 12000; round += 1) {
    const [name, original] = programs[below(programs.length)];
    const bytes = Buffer.from(original);
    for (let n = 1 + below(8); n; n -= 1) {
      const at = below(below(4) ? Math.min(bytes.length, 1200) : bytes.length);
      if (below(3)) bytes[at] = [below(256), 0, 255][below(3)]; else if (at + 4 < bytes.length) bytes.writeUInt32LE([0xffffffff, 0x7fffffff, below(300), below(bytes.length)][below(4)], at);
    }
    const start = Date.now();
    try { await open(below(5) ? bytes : bytes.subarray(0, below(bytes.length))); checked += 1; } catch (error) { equal(`damaged ${round} (${name}): ${error.stack}`, error instanceof executable.ExecutableError, true); }
    slowest = Math.max(slowest, Date.now() - start);
  }
  equal(`the slowest damaged program took ${slowest} ms`, slowest < 1500, true);

  // A table of 200,000 functions that all point at one long name.
  const wide = load('elf-soft');
  const dynamic = (await open(wide)).sections;
  const symbols = dynamic.find((item) => item.name === '.dynsym');
  const sectionAt = Number(wide.readBigUInt64LE(40)) + 64 * (dynamic.indexOf(symbols) + 1);
  const entry = Buffer.alloc(24); entry.writeUInt32LE(1, 0); entry[4] = 0x12;
  const letters = Buffer.alloc(200000, 97);
  const huge = Buffer.concat([wide, Buffer.alloc(24), ...Array.from({ length: 200000 }, () => entry), letters]);
  huge.writeBigUInt64LE(BigInt(wide.length), sectionAt + 24); huge.writeBigUInt64LE(BigInt(24 * 200001), sectionAt + 32);
  const stringsAt = Number(wide.readBigUInt64LE(40)) + 64 * wide.readUInt32LE(sectionAt + 40);
  huge.writeBigUInt64LE(BigInt(huge.length - letters.length), stringsAt + 24); huge.writeBigUInt64LE(BigInt(letters.length), stringsAt + 32);
  const start = Date.now();
  const limited = await open(huge);
  equal(`one long name 200,000 times (${Date.now() - start} ms)`, [limited.issues.some((item) => item.code === 'limited'), Date.now() - start < 5000], [true, true]);
});

rmSync(work, { recursive: true, force: true });
if (failures.length) console.log(`\n${failures.length} failure(s), seed ${seed}:\n  ${failures.slice(0, 40).join('\n  ')}`);
assert.equal(failures.length, 0, 'The analysis engines did not match the reference programs.');
console.log(`  ${process.env.ANALYSIS_ONLY}: ${checked} checks (seed ${seed})`);
