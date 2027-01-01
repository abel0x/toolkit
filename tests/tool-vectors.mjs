#!/usr/bin/env node
/* Known-answer checks for tools without vectors in the other suites, run against the real pages in Firefox. */
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign, constants } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { gzipSync, deflateRawSync, crc32 } from 'node:zlib';
import { withFirefox } from './browser-session.mjs';

// JWTs signed here with Node's own crypto, so the decoder's verification is
// checked against an independent implementation.
const b64url = (data) => Buffer.from(data).toString('base64url');
function jwt(alg, signer, extraHeader = {}) {
  const head = b64url(JSON.stringify({ alg, typ: 'JWT', ...extraHeader }));
  const body = b64url(JSON.stringify({ sub: 'mira', name: 'Çağrı Öz', iat: 1767225600 }));
  return `${head}.${body}.${b64url(signer(Buffer.from(`${head}.${body}`)))}`;
}
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = { 'P-256': generateKeyPairSync('ec', { namedCurve: 'P-256' }), 'P-384': generateKeyPairSync('ec', { namedCurve: 'P-384' }), 'P-521': generateKeyPairSync('ec', { namedCurve: 'P-521' }) };
const ed = generateKeyPairSync('ed25519');
const pem = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' });
const jwk = (pair) => pair.publicKey.export({ format: 'jwk' });
const secret = 'toolkit-demo-secret-with-enough-length';
const secret64 = Buffer.from('binary\u0000secret\u00ffbytes').toString('base64');
const JWT_CASES = [
  ['HS256 secret', jwt('HS256', (d) => createHmac('sha256', secret).update(d).digest()), secret, false, 'valid'],
  ['HS512 base64 secret', jwt('HS512', (d) => createHmac('sha512', Buffer.from(secret64, 'base64')).update(d).digest()), secret64, true, 'valid'],
  ['RS256 PEM', jwt('RS256', (d) => sign('sha256', d, rsa.privateKey)), pem(rsa), false, 'valid'],
  ['RS384 JWK', jwt('RS384', (d) => sign('sha384', d, rsa.privateKey)), JSON.stringify(jwk(rsa)), false, 'valid'],
  ['PS256 PEM', jwt('PS256', (d) => sign('sha256', d, { key: rsa.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })), pem(rsa), false, 'valid'],
  ['ES256 PEM', jwt('ES256', (d) => sign('sha256', d, { key: ec['P-256'].privateKey, dsaEncoding: 'ieee-p1363' })), pem(ec['P-256']), false, 'valid'],
  ['ES384 JWK', jwt('ES384', (d) => sign('sha384', d, { key: ec['P-384'].privateKey, dsaEncoding: 'ieee-p1363' })), JSON.stringify(jwk(ec['P-384'])), false, 'valid'],
  ['ES512 PEM', jwt('ES512', (d) => sign('sha512', d, { key: ec['P-521'].privateKey, dsaEncoding: 'ieee-p1363' })), pem(ec['P-521']), false, 'valid'],
  ['EdDSA PEM', jwt('EdDSA', (d) => sign(null, d, ed.privateKey)), pem(ed), false, 'valid'],
  ['JWKS by kid', jwt('RS256', (d) => sign('sha256', d, rsa.privateKey), { kid: 'b' }), JSON.stringify({ keys: [{ ...jwk(otherRsa), kid: 'a' }, { ...jwk(rsa), kid: 'b' }] }), false, 'valid'],
  ['wrong secret', jwt('HS256', (d) => createHmac('sha256', secret).update(d).digest()), 'not-the-secret', false, 'invalid'],
  ['wrong RSA key', jwt('RS256', (d) => sign('sha256', d, rsa.privateKey)), pem(otherRsa), false, 'invalid'],
  ['tampered payload', (() => { const [h, , sig] = jwt('RS256', (d) => sign('sha256', d, rsa.privateKey)).split('.'); return `${h}.${b64url(JSON.stringify({ sub: 'admin' }))}.${sig}`; })(), pem(rsa), false, 'invalid'],
  ['alg none', `${b64url(JSON.stringify({ alg: 'none' }))}.${b64url(JSON.stringify({ sub: 'x' }))}.`, secret, false, 'invalid'],
  ['algorithm confusion', jwt('HS256', (d) => createHmac('sha256', pem(rsa)).update(d).digest()), pem(rsa), false, 'error']
];

// A QR code drawn from the vendored generator, for the camera test.
const qrSandbox = {};
vm.runInNewContext(readFileSync(new URL('../assets/js/vendor/qrcode-generator.js', import.meta.url), 'utf8'), qrSandbox);
const qrCode = qrSandbox.qrcode(0, 'M');
qrCode.addData('https://example.com/from-the-camera');
qrCode.make();
const QR_MODULES = Array.from({ length: qrCode.getModuleCount() }, (_, row) => Array.from({ length: qrCode.getModuleCount() }, (_, col) => qrCode.isDark(row, col) ? 1 : 0));

// Small videos made with ffmpeg (tests/fixtures/video/make.sh) and what ffprobe
// reads from them: every packet's time, keyframe flag and hash, and the
// decoder configuration ffmpeg writes when it copies each track into an MP4.
const VIDEO_EXPECTED = readFileSync(new URL('./fixtures/video/expected.json', import.meta.url), 'utf8');

// Archives made by other programs or built to mislead (tests/fixtures/analysis/make.py).
const analysisFixture = (name) => readFileSync(new URL(`./fixtures/analysis/${name}`, import.meta.url)).toString('base64');
// Small files that once froze the page: each holds very much of something.
const HOSTILE = (() => {
  const block = (name, size, kind) => {
    const bytes = Buffer.alloc(512);
    bytes.write(name, 0, 'latin1'); bytes.write('0000644\x000000000\x000000000\0', 100, 'latin1');
    bytes.write(`${size.toString(8).padStart(11, '0')}\x0000000000000\0        ${kind}`, 124, 'latin1'); bytes.write('ustar\x0000', 257, 'latin1');
    bytes.write(`${bytes.reduce((total, byte) => total + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    return bytes;
  };
  const pax = (kind, key, value) => { const rest = ` ${key}=${value}\n`; let total = rest.length + 1; while (String(total).length + rest.length !== total) total += 1; const data = Buffer.from(`${total}${rest}`); return Buffer.concat([block('pax', data.length, kind), data, Buffer.alloc((512 - (data.length % 512)) % 512)]); };
  const files = (count) => Array.from({ length: count }, (_, n) => block(`f${n}`, 0, '0'));
  const tape = (...parts) => gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)])).toString('base64');
  // One ZIP entry of 256 MB of zeros, written by hand: Node has no ZIP writer.
  const zeros = Buffer.alloc(256 << 20); const packed = deflateRawSync(zeros); const sum = crc32(zeros);
  const numbers = Buffer.alloc(26); numbers.writeUInt16LE(20, 0); numbers.writeUInt16LE(8, 4); numbers.writeUInt32LE(0x21, 8); numbers.writeUInt32LE(sum, 10); numbers.writeUInt32LE(packed.length, 14); numbers.writeUInt32LE(zeros.length, 18); numbers.writeUInt16LE(5, 22);
  const name = Buffer.from('z.bin'); const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), numbers, name, packed]);
  const central = Buffer.concat([Buffer.from('PK\x01\x02\x14\0', 'latin1'), numbers, Buffer.alloc(14), name]);
  const end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return {
    'owner.tar.gz': tape(pax('g', 'uname', 'u'.repeat(4194304)), ...files(200)), 'name.tar.gz': tape(pax('x', 'path', `${'n'.repeat(16000000)}.txt`), ...files(1)),
    'zeros.gz': gzipSync(zeros).toString('base64'), 'zeros.zip': Buffer.concat([local, central, end]).toString('base64')
  };
})();
// What every Analysis page test needs: files from bytes, a way to choose them, and what a click saves or copies.
const ANALYSIS = `
    const bytesOf = (base64) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const choose = (selector, file) => { const files = new DataTransfer(); files.items.add(file); $(selector).files = files.files; $(selector).dispatchEvent(new Event('change', { bubbles: true })); };
    const until = async (test) => { for (let i = 0; i < 300 && !test(); i += 1) await wait(20); return Boolean(test()); };
    const saved = []; const copied = [];
    const createUrl = URL.createObjectURL; URL.createObjectURL = (blob) => { saved.push({ blob }); return createUrl.call(URL, blob); };
    HTMLAnchorElement.prototype.click = function click() { saved[saved.length - 1].name = this.download; };
    window.copyToClipboard = (value) => { copied.push(value); };
    // While broken, no file can be read, as when it was deleted after being chosen; slow holds back the first read only.
    const readBlob = Blob.prototype.arrayBuffer; let broken = false; let slow = 0;
    const readText = Blob.prototype.text; const hold = async () => { if (slow) { const time = slow; slow = 0; await wait(time); } if (broken) throw new DOMException('gone', 'NotFoundError'); };
    Blob.prototype.arrayBuffer = async function arrayBuffer() { await hold(); return readBlob.call(this); };
    Blob.prototype.text = async function text() { await hold(); return readText.call(this); };
    const stats = (list) => [...$(list).querySelectorAll('.dt-stat')].map((item) => item.querySelector('dt').textContent + '=' + item.querySelector('dd').textContent);
    const stat = (list, label) => [...$(list).querySelectorAll('.dt-stat')].find((item) => item.querySelector('dt').textContent === label)?.querySelector('dd').textContent;
`;

const failures = [];
// A 64×48 JPEG with EXIF (camera, exposure, GPS, orientation 6) and a comment, made with Pillow.
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QG0RXhpZgAATU0AKgAAAAgACAEPAAIAAAAGAAAAbgEQAAIAAAAHAAAAdAESAAMAAAABAAYAAAExAAIAAAANAAAAfAE7AAIAAAAFAAAAioKYAAIAAAAHAAAAkIdpAAQAAAABAAAAmIglAAQAAAABAAABJgAAAABDYW5vbgBFT1MgUjYAAFRvb2xraXQgdGVzdAAAQXk/ZQAAPyAyMDI2AAAAB4KaAAUAAAABAAAA8oKdAAUAAAABAAAA+ognAAMAAAABAZAAAJADAAIAAAAUAAABApIJAAMAAAABAAEAAJIKAAUAAAABAAABFqQ0AAIAAAAIAAABHgAAAAAAAAABAAAA+gAAAA4AAAAFMjAyNjoxMToxNCAxMDoyMDozMAAAAAAyAAAAAVJGIDUwbW0AAAYAAQACAAAAAk4AAAAAAgAFAAAAAwAAAXQAAwACAAAAAkUAAAAABAAFAAAAAwAAAYwABQABAAAAAQAAAAAABgAFAAAAAQAAAaQAAAAAAAAAJgAAAAEAAAAZAAAAAQAAAmkAAAAyAAAAGwAAAAEAAAAIAAAAAQAAAB4AAAABAAAAeAAAAAH//gAHaGVsbG//2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDOooor5s+4CiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//9k=';
// A 2.5-second fragmented MP4 that Chromium's MediaRecorder made (32 × 32,
// H.264 and Opus). Its tracks state 0.05 s, which Firefox believed.
const CHROME_MP4 = 'AAAAJGZ0eXBpc29tAAACAGlzb21pc282aXNvMmF2YzFtcDQxAAAEn21vb3YAAAB4bXZoZAEAAAAAAAAA50Bg3QAAAADnQGDdAAAD6AAAAAAAAAAAAAEAAAEAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIidHJhawAAAGh0a2hkAQAAAwAAAADnQGDdAAAAAOdAYN0AAAABAAAAAAAAAAAAAAXyAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAgAAAAIAAAAAABsm1kaWEAAAAsbWRoZAEAAAAAAAAA50Bg3QAAAADnQGDdAAB1MAAAAAAAAAXyVcQAAAAAAC1oZGxyAAAAAAAAAAB2aWRlAAAAAAAAAAAAAAAAVmlkZW9IYW5kbGVyAAAAAVFtaW5mAAAAFHZtaGQAAAABAAAAAAAAAAAAAAAlZGluZgAAAB1kcmVmAAAAAAAAAAEAAAANdXJsIAAAAAEAAAABEHN0YmwAAAAQc3RzYwAAAAAAAAAAAAAAEHN0dHMAAAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0Y28AAAAAAAAAAAAAAMRzdHNkAAAAAAAAAAEAAAC0YXZjMQAAAAAAAAABAAAAAQAAAAAAAAAAAAAAAAAgACAASAAAAEgAAAAAAAAAAQtBVkMxIENvZGluZwAAAAAAAAAAAAAAAAAAAAAAAAAAABj//wAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAAAAAAAAAAAAACdhdmNDAULACv/hABBnQsAKjGiUm4CGgIPCIRqAAQAEaM48gAAAABNjb2xybmNseAABAA0AAYAAAAG1dHJhawAAAGh0a2hkAQAAAwAAAADnQGDdAAAAAOdAYN0AAAACAAAAAAAAAAAAAAW1AAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABRW1kaWEAAAAsbWRoZAEAAAAAAAAA50Bg3QAAAADnQGDdAAC7gAAAAAAAAAW1VcQAAAAAAC1oZGxyAAAAAAAAAABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAAORtaW5mAAAAEHNtaGQAAAAAAAAAAAAAACVkaW5mAAAAHWRyZWYAAAAAAAAAAQAAAA11cmwgAAAAAQAAAACnc3RibAAAABBzdHNjAAAAAAAAAAAAAAAQc3R0cwAAAAAAAAAAAAAAFHN0c3oAAAAAAAAAAAAAAAAAAAAQc3RjbwAAAAAAAAAAAAAAW3N0c2QAAAAAAAAAAQAAAEtPcHVzAAAAAAAAAAEAAAAAAAAAAAACABAAAAAAu4AAAAAAABRidHJ0AAAAAAAAAAAAAAAAAAAAE2RPcHMAAg8AAAC7gAAAAAAAAEhtdmV4AAAAIHRyZXgAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAAAAAAAgdHJleAAAAAAAAAACAAAAAQAAAAAAAAAAAAAAAAAAAcRtb29mAAAAEG1maGQAAAAAAAAAAQAAAQB0cmFmAAAAFHRmaGQAAgAgAAAAAQEBAAAAAAAUdGZkdAEAAAAAAAAAAAAAAAAAANB0cnVuAQADBQAAABcAAAHMAgAAAAAABb8AAAAcAAADhAAAAB4AAAODAAAAHQAAA4UAAAA1AAAHBwAAADgAAAOEAAAASwAAA4QAAAAdAAADhwAAABoAAAN+AAAAGwAAA4UAAAAmAAADhAAAACcAAAODAAAAJAAAA4UAAAArAAAHCwAAACwAAAOBAAAALgAAA4MAAAAZAAADiwAAABwAAAOFAAAAHAAAA3gAAAAYAAADlAAAACYAAAN3AAAAKAAAA8UAAAAeAAAD5wAAACwAAACsdHJhZgAAABR0ZmhkAAIAIAAAAAICAAAAAAAAFHRmZHQBAAAAAAAAAAAAAAAAAAB8dHJ1bgEAAwEAAAANAAAFJAAADD8AAAA7AAAJwAAAADQAAAxBAAAAMAAAC74AAAAqAAAKQwAAACsAAAvFAAAAMAAACjwAAAArAAALvwAAAC0AAAxAAAAASAAACcYAAAA5AAAMSgAAAEYAAAvKAAAAQwAAA/AAAABHAAAGLW1kYXQAAAAYZbgABBP//+CKKAAR8cAA3HAAECyTdbrwAAAAGmHgAH5BPN//8EUV8cAAQC44AAgNYnWeRZ/AAAAAGWHgAL5Hzf//BFF+OAAID8cAAQHMTrPIs/gAAAAxYeAA/kF/hSKAYoBigGKAYoBigGKAYoBigGKAYoBigGKAYoBigGKAY4AMcAcb3zyZ3wAAADRh4AE+Qf+FIoBigGKAYoBigGKAYoBigGKAYoBigGKAYoBigGKAYoBjgAxwACONxd8XIr5/AAAAR2HgAX5C/hSKAAQigAEIoABCKAAQigAEIoABCKAAQigAEIoABCKAAQigAEIoABCKAAQigAEIoABCKAAQjgAEY4ABXE7zyPP4AAAAGWHgAb5Bv4UqqqqqqqqqqrxwHG69i5F7P4AAAAAWYeAB/kE/hS7u7u7u7u7u6OA4nzyZ/AAAABdh4AI+R/hS7u7u7u7u7u4+OAOJ3nkefwAAACJh4AJ+QX+FIrFYrFYrFYrFYrFYrFYrFYrFdHAAcb755M74AAAAI2HgAr5Bf4UisVisVisVisVisVisVisVisVj44ADje+eTO+AAAAAIGHgAv5B/4Uu7u7u7u7u7uPjgAE8bijvm//+FiP398/gAAAAJ2HgAz5An8BCBSKxWKxWKxRisUYrFYrFYrFGKxRj44ABPE+eQrE/gAAAAChh4AN+QL/ARAUisVisVisVisVisVisVisVisVjmOAAXxuK3xcgrfP4AAAAKmHgA75Av8BEBSKxWKxWKxWKxWKxWKxWKxWKxWOAAWjgAGcbit8XIK3z+AAAABVh4AP+QP/qOAAejjm//+Hq+eQXn8AAAAAYYeAEPkC/4UqqqqqqqqqqqOAAU+J88mfwAAAAGGHgBH5A3+FKqqqqqqqqqqjgAGPifPJn8AAAABRh4AS+QP/qOAAa/1HAANfPILxHgAAAACJh4AT+QE/wPgUqqqqqqqqqqqOAAIAHzf//D1fN//8PEXz+AAAAJGHgBT5AV/A+BSLi4uLi4uLi4uLi4uLi4uLjgACAVHcT55M/gAAAABph4AV+QF/4UqqqqqqqqqqqOAAIBUdxPnkz+AAAAChh4AW+QFf4UijFGKMUYoxRijFGKMUYoxRijFGKMUY4AAgDRw4nzyZ/GOFgqL0HWjMnvYsucM8H8RK4HHAKEmK9QkBXHqI5aWht6GD7+9DXuIsdrWPBPyGpmrMIoa0Yzu9798AY7bxtxaiPiazrTndExL9NLB2DIhedk/EPr4SAOHG51eJq3/Ocsvn3GbUXRc7QQlVY8G5AGO28bcWnuV0IuroS4ECDsO5/y0OQtQZsLY2PjdSyxvC0V9Hb1Met/B50/fFmxhnwGO28bcWX0thQN6O+mu3Rb6791pZRI1+NVJ4eZC0UYxNS1SQEl1XJLEmgGO28bcWos+PsSbuqtngypld4E+vibpqm+2+5hSqWaBrArhnxo8NrJInt1xjtvG3FqLPkgjjAq6JKwAR9R280xACLY3u2NaKVALEFfB+m3Ok9JvmiXBFSTNVQcBjtvG3FqI+JrOtOdr4Q1bLndzA4XgxkN4yxjurqg7V7RnnUH97vOQLlkXgY7bxtxae5XQi6uhPOtXSQQH/p8mS5uajOataQf1Pz/Yec1iuSiBg3tPJzmUAY7sI4zehz934Qf3FjpInb7aNMpzm9fiVPl5d14U1xZRT4zNDUFsCY2ATa544Wkjnxh1NX9JQD2zB1g317Eq8zFPHiE1Bs3YAY7o+bCOTzNf3MafVJXQOdECJLXnTxbNDnT/WCxbv+Kap32J+G4VoMbzicUaG6gXKQ3ISIq7jvN7QY7nvUPiiSrCOV/b7JikUO4wMFhoGU67PClt0qFb/cnqrwhmefBLoc0DMySVVqUcmJWFfH1tMgvfPQ3m1ERTlSrFyGjm1aGO6a8RySF/2XACCtTH+oJJppd2QXQa3CEdzJUQFA53FoozyH1AklJoaAAxbErvSgYmQI2UzAqJDoPrb+gfcW1Z0YbBjuypUJB/MejPAFfGRqT2ypiCURJGgVsby3zs75k8hsUcw09Ay7Vma2q+iPEEtGgvvHn4R7GvpkprZny8zooawGaaWffbQYAAABtG1vb2YAAAAQbWZoZAAAAAAAAAACAAAA+HRyYWYAAAAUdGZoZAACACAAAAABAQEAAAAAABR0ZmR0AQAAAAAAAAAAAF2yAAAAyHRydW4BAAMFAAAAFgAAAbwCAAAAAAADdgAAAB0AAAOEAAAAHQAAA4EAAAAgAAADhgAAAE0AAAOBAAAAPQAAA44AAAA4AAADegAAACoAAAODAAAAGgAABwkAAAAYAAADggAAACgAAAOEAAAAHQAAA4UAAAAmAAADgQAAACYAAAORAAAAKQAAA4UAAAAnAAADeQAAABgAAAOAAAAAHAAABwYAAAAhAAADjQAAAC8AAAN9AAAAGgAAA4sAAAAqAAAD5wAAACgAAACkdHJhZgAAABR0ZmhkAAIAIAAAAAICAAAAAAAAFHRmZHQBAAAAAAAAAAAAkkgAAAB0dHJ1bgEAAwEAAAAMAAAFBQAAC9YAAABDAAAKLgAAAEYAAAu6AAAARQAADD4AAABFAAAJwAAAAEgAAAxKAAAAQwAAC80AAAA5AAAKOgAAAEUAAAvIAAAAQQAACicAAAA5AAALygAAAEcAAAPwAAAANwAABmVtZGF0AAAAGWW4AAY///+CKKAfHAAEBSOAAIIMR7ze9eAAAAAZYeAAfkCfN//8EVeOAAIHUcAAQVcT55M/gAAAABxh4AC+QN83//wRRQAfHAAEGKOAAILOJxXPIK5/AAAASWHgAP5A/8BABSKAAVigAFYoABWKAAVigAFYoABWKAAVigAFYoABWKAAVigAFYoABWKAAVigAFYoABWKAAVjgAFI4ABrE+eTP4AAAAA5YeABPkCf4UigAxQAYoAMUAGKADFABigAxQAYoAMUAGKADFABigAxQAYoAMUAGOABjgAEMTiueR5/AAAANGHgAX5D/hSKAxQGKAxQGKAxQGKAxQGKAxQGKAxQGKAxQGKAxQGOAY4Ac3//wvfv6zyCuI8AAAAmYeABvkCP4UijFGKMUYoxRijFGKMUYoxRijFGKMUY4Y4cTvPTz+AAAAAWYeAB/kG/gpu7u97vo4H6o4H6Ijhz7wAAABRh4AI+Qv4KaqqrWq/HA4nF55BefwAAACRh4AJ+R/hSKYpimKYpimKYpimKYpimKYpimKY4xwADGJ88mfwAAAAZYeACvkF/hSqqqqqqqqqqvHAA43X2eRZ3wAAAACJh4AL+Qf+FIuLi4uLi4uLi4uLi4uLi4uOxwACWN/sXJ9n8AAAAImHgAz5An+FIuLi4uLi4uLi4uLi4uLi4uODHAAKYnF55Fn8AAAAlYeADfkC/4UimKYpimKYpimKYpimKYpimKYpimOxwAC2J88mfwAAAACNh4AO+QN/hSLi4uLi4uLi4uLi4uLi4uLjgMcAApicXnkF5/AAAABRh4AP+QEf6jgAH9mw//w9fzyCufwAAABhh4AQ+QN/hS7u7u7u7u7u44ABnYnzyZ/AAAAAdYeAEfkD/4Uu7u7u7u7u7uOAAb2bD//D1/PIK5/AAAAArYeAEvkBH8BABSKxWKxWKxWKxWKxWKxWKxWKxWOAAIEMc5sP/8PX88grn8AAAABZh4AT+QEfwEAo4AB/fUcAA/s8griPAAAAAJmHgBT5AV/AQAUisVisVisVisVisVisVisVisVjgACAXH4nzyZ/AAAAAJGHgBX5AX/hSKxWKxWKxWKxWKxWKxWKxWKxWOAAIBcfifPJn8Bjue2/tC7Nfg1kKlX/ljYu+f4AyWI7H088yYgzgn0GbCinFYzuWe+RqgY/pAWl4/657hB+5BjmZ4NWadCuQXL+RpIgY7slsadFhj9hQ+YkTQGFCbTGI1Nmxv8QJD2C/I9t9XguTOvCJjLbxdGCEetN3MkMC/xPBZ/u/p1f4cpxX6TdnJANaClbyGO8sk6ihXogOqdSkofSUgqsF9qRMskTm9vHgF3kCr2KOeZKKM9yx+vZ9FUj6lB78xP9/9W3ISqRdkWv0B4Uzh9gwvobAGO8E2MLURjt9LfTcSaeuVDDkjnlAw46kJND18uySDg3U+Yq/Llw0TBaXTqU2G3LcscdoP6aivVqKQLvLbjSH+3UJ3JbgGO79wAmXXBPIBg1351edikZuMxKwsRW3vV0mcFONvBSwCncfOYgLc11DMsRHr9hqBMAnXzBqnsYrfUpxu3G6Rli1aoUsUHYwGO7Ja3xCgh4WCLAEFe7arbT6iwks/sQEWR9Twv4PHMkfOrZoK6FMaBrvIDx9sMZMKk6g71ZuzLLO+idTg6lPxt/+4BjuXef+dPM1/cxugXtfcxmO/oWkN94+Y6TaA6F01JxjvrLvZJmA8o5SSvk4tNTPRQDqcDaehBetBBjue9Q+KJKsI5X9vsZsHHnlKj1aqILbBj7Mu9XLqz3knmVHV/XiG83AJs/KYa1yS7X9p9UAO5+6N5FYzg+j338xDGPXGBjumvEckhf9lwAgrUxyYK5VAxpBLmVwKdH/jTYMJgN6tgt7MJiyKSOK86Q29+Uj0t/sVO384l+KBS+tEMBdEN9eGO7KlQkH8x6M8AV8ZGpWy1SEvZN9EW60SCz4RUmQu5oWSsjoeTIk3ZRXqMtKJvWnsSBxoCxa8neBGO6jr7D20nnNK5VecJSmrbxT5wZAe7aJP9ELNi6MiyA0ExOcxjmCMS0Uc/O3PPtoeTKAVr5UoN+edf3hOBRqIUvbTKeBQYAY7rCUml8nLETqkDYryg1qKMhj0+g9yrVba4SOV/yP/s6KEnxw7Ngp8ZdHfSIWMlRJj8Q4sD80AAABxG1vb2YAAAAQbWZoZAAAAAAAAAADAAABAHRyYWYAAAAUdGZoZAACACAAAAABAQEAAAAAABR0ZmR0AQAAAAAAAAAAALIDAAAA0HRydW4BAAMFAAAAFwAAAcwCAAAAAAADhAAAABwAAAOMAAAAPAAAA34AAAAfAAADgQAAABoAAAcFAAAAQQAAA4gAAABMAAADgAAAACgAAAOEAAAAKAAAA4MAAAAcAAADhQAAAB0AAAOEAAAAJgAAA4MAAAAeAAADgwAAAB4AAAcJAAAALAAAA4EAAAAxAAADhgAAAB4AAAODAAAAEwAAA4QAAAAcAAADgwAAABgAAAOCAAAAIgAAA4YAAAAfAAADhAAAACYAAAPnAAAAHgAAAKx0cmFmAAAAFHRmaGQAAgAgAAAAAgIAAAAAAAAUdGZkdAEAAAAAAAAAAAEaXgAAAHx0cnVuAQADAQAAAA0AAAUcAAAJqwAAAEUAAAw5AAAAOgAAC8IAAABFAAAKPwAAAEcAAAvBAAAARgAACkcAAABDAAALuwAAAEoAAAxAAAAAOAAACcIAAABKAAAMPwAAAEEAAAvBAAAAQQAACjwAAABFAAAD8AAAAEcAAAbGbWRhdAAAABhluAACD///4IooAB/xwABADjgACCxJ114AAAA4YeAAfkCf4UigBigBigBigBigBigBigBigBigBigBigBigBigBigBigBigBjgAEY4ABPE4vPIs/gAAAAbYeAAvkH83//wRRQB8cAAQKY4AAgpYnFc8jz+AAAAFmHgAP5AnxuLjgACCHHAAEEzE+eTP4AAAAA9YeABPkC/4UigAYoAGKABigAYoAGKABigAYoAGKABigAYoAGKABigAYoAGKABigAY4ABGOAATxOLzyC8/gAAAAEhh4AF+QX+FIoABaKAAWigAFooABaKAAWigAFooABaKAAWigAFooABaKAAWigAFooABaKAAWigAFooABaOAAXjgAHcbr2eRZ3wAAAAkYeABvkCP4UimKYpimKYpimKYpimKYpimKYpimODHBxOs+s/gAAAAJGHgAf5Ar+FIpimKYpimKYpimKYpimKYpimKYpjjHBxO88mfwAAAABhh4AI+Qb+FLu7u7u7u7u7o4DicVzyPP4AAAAAZYeACfkL7hS7u7u7u7u7u4+OA4nFHPIK5/AAAACJh4AK+Q/gICFIrcVu7u4rcVu7u9HAAc3//wvfv755BXEPgAAAAGmHgAv5D+AkANIUu7u7u7u7u7uPjgA4nzyZ/AAAAGmHgAz5Bf4Uu7u7u7u7u7vRwAHG4o6zyCufwAAAAKGHgA35An9hSKMUYoxRijFGKMUYoxRijFGKMUYoxRjmOAAVxPiZHn8AAAAAtYeADvkP7hSKMUYoxRijFGKMUYoxRijFGKMUYoxRjmOAAdzf//C9+/rPIK4jwAAAAGmHgA/5B/2FLu7u7u7u7u7jgGOA4jKQZ5Hn8AAAAD2HgBD5B/uo4ABD4nzyZ/AAAABhh4AR+QL/hSqqqqqqqqqqo4ABb4nzyZ/AAAAAUYeAEvkDf6jgAFv9RwAC3zyC8R4AAAAAeYeAE/kBH8D4FKqqqqqqqqqqjgAHvm//+Hq+eQXn8AAAAG2HgBT5AT/A+BSqqqqqqqqqqo4AAgCfE+eTP4AAAACJh4AV+QF/4Ui4uLi4uLi4uLi4uLi4uLi44AAgFR3E+eTP4AAAAGmHgBb5AZ/hSqqqqqqqqqqo4AAgKR3E+eTP4GO8kA8juNqFbpu4+aQbm4ZBJ3jHiGvrsVYylrBWbTwe6ZJC9uk5l1448U26b7AT/3RT2OLOG4PVmVlZ3vncKHDQEGz96GO5u0pOhxmaXuarD4Yx7WMyHmOUnWBhoxoux4G7211PEiH9oscC9IgT5afhMadNgCZb8crIyBuQJERju+wvdL9NloJWIl1MicnByrYsqW5N/rIaQ/iNlp010uhgHgBhZk1bKoKgbtlYHl77HNYYFF0YYQnMdFL3oydsRsLTuEBju+uRfrayXXOx5+hAcGm1YS5SMRQMiA1cWXyEkr+15Nj6+fKKHe4dML0/+nGErq8xfX0eTNp7RyACaTvINTIo6UjjJeUkqGO6js6SEqQnrEJMMYyx5AYndKU/HRSLXZU56rhXJfMrxc0WbBGADSh55CZSMNbnaxglotdVGPCfm4V6yzDt+vMAbYU/VgBjvLJOooV6IDqnUpKH0lIasr5zxIxKn/LXt/nwMm/sbtECBOFLYAyzYYrHGPAxvKhD1d20Oz83zoh9PXYE4hKOQI08Y7wKhQQVBzrVvMciY8Zb50FqFBvbEVsYTGqJVsE/8ebFz2l944G+WYW4Bxy0t9nKe8ciKK2vzlvWGGODURa7SYExiAkCPEwWDgBjuypUJB/MejPAFfGSQwhATA1QiC97R2yptWP9A0WC0e65EQG490ei/ecCxRK7K1jrGogHbyxTzGO6jr7D20nnNK5VecJmQSbGXd+6/MUu6nRiv1swOKJIaTj9Gg67rTZEcmR6qXNKky6QOh5w9lz6xeRZjmuGDZeWeLXuTK/sDB/AY7qOtxbk4tsSq/BtEIP2hcJIBhKUOhYPWW9UdQmKrqRA64zdrkJc62AS3JLUfkHbqqNU3VGsCarbPB9TTFuWeMBjvLJOooV6IDqnUpKH0lGru1PuuXspMAjrq9/40jj9UbBhU4Q3kolSKbFe29S0Yp+IMbLO0H3SbpGuIEyZzlTiwGO8E2MLURjt9LfTcSaGppxGesFeYNQtFyUE5lyvSbPfQg6thcQ/fYNUgILR/VT0uQKc0AuoyW7GuAqrMTSvclH6tuGiAGO79wAmXXBPIBg1342vpObcuNBha3crF8/dok//ctM2Xs0AaNmUlsk/3l3VNHgJ/rfvwmXyU0M5UfkOmDE3/DmHdQNKVatoAAAD0bW9vZgAAABBtZmhkAAAAAAAAAAQAAACAdHJhZgAAABR0ZmhkAAIAIAAAAAEBAQAAAAAAFHRmZHQBAAAAAAAAAAABDW0AAABQdHJ1bgEAAwUAAAAHAAAA/AIAAAAAAAOAAAAAHwAAA4UAAABBAAADhgAAAB4AAAOLAAAAHQAAA3sAAAA8AAADggAAADYAAAPnAAAALgAAAFx0cmFmAAAAFHRmaGQAAgAgAAAAAgIAAAAAAAAUdGZkdAEAAAAAAAAAAAGsGgAAACx0cnVuAQADAQAAAAMAAAI3AAAKNgAAAEoAAAvGAAAAOAAAA/AAAABDAAACCG1kYXQAAAAbZbgAAo///+CKKAAa8cAAQBI4AAgqxG95t714AAAAPWHgAH5An+FIoADFAAYoADFAAYoADFAAYoADFAAYoADFAAYoADFAAYoADFAAYoADFAAY4ABCOAAQxPnkz+AAAAAaYeAAvkH83//wRRT44AAgVRwABBPxOLzyLP4AAAAZYeAA/kH83//wRRR8cAAQOI4AAge4nzyZ/AAAADhh4AE+QJ/hSKADFABigAxQAYoAMUAGKADFABigAxQAYoAMUAGKADFABigAxQAY4AGOAAQxPnkz+AAAADJh4AF+QX+FIoAxQBigDFAGKAMUAYoAxQBigDFAGKAMUAYoAxQBigDFAGOAY4AcT55M/gAAACph4AG+Qv4UigxQYoMUGKDFBigxQYoMUGKDFBigxQYoMUGOGOBxO88jz+AY7t2Akf65zx1RS1EKXYNJSqaguMjt+iZZIVNG0mc2D+OurX3A5a40H7qQwgz/8FDAkAhkV6VfZMF6ekbm52AZiWUFLEe2mcHKOhjusJSaXycsROqQNivKCmnzW64XcF3jJhEwmH22Btbh66QoJVRVVjhaLKnDge1/N0XVkg5bKXqAGO8sk6ihXogOqdSkofSUR7/drMSOfL1bj/mXbuUxVYKRaYumJjJRTpbXvQJt370KExiKmdbTKONWv0BRTDUFljshTg==';
let checked = 0;
const toolsChecked = new Set();

await withFirefox(async (page) => {
  await page.viewport(1280, 900);

  // Each body runs in the page and returns [description, actual, expected] triples.
  // VECTORS_ONLY=slug,slug runs just those tools while working on them.
  const only = process.env.VECTORS_ONLY ? new Set(process.env.VECTORS_ONLY.split(',')) : null;
  async function check(slug, body) {
    if (only && !only.has(slug)) return;
    toolsChecked.add(slug);
    await page.navigate(`/tools/${slug}.html`);
    const results = await page.evaluate(async (source) => {
      const $ = (selector) => document.querySelector(selector);
      const wait = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));
      const set = (selector, value, event = 'input') => {
        const element = $(selector);
        if (element.type === 'checkbox' || element.type === 'radio') element.checked = value;
        else element.value = value;
        // Browsers fire both input and change for selects and checkboxes.
        element.dispatchEvent(new Event('input', { bubbles: true }));
        if (event === 'change') element.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const click = (selector) => $(selector).click();
      const text = (selector) => $(selector).textContent.replace(/\s+/g, ' ').trim();
      const value = (selector) => $(selector).value;
      window.showToast = () => {};
      try {
        return await (new Function('$', 'wait', 'set', 'click', 'text', 'value', `return (async () => { ${source} })();`))($, wait, set, click, text, value);
      } catch (error) {
        return [['page script', `threw ${error.message}`, 'no error']];
      }
    }, body);
    for (const [description, actual, expected] of results) {
      checked += 1;
      const pass = expected && typeof expected === 'object' && Object.hasOwn(expected, 'includes')
        ? String(actual).includes(expected.includes)
        : JSON.stringify(actual) === JSON.stringify(expected);
      if (!pass) failures.push(`${slug}: ${description}\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`);
    }
  }

  await check('json-to-typescript', `
    set('#tsInput', '[{"id": 1, "name": "Ada", "tags": ["x"]}, {"id": 2, "name": null, "score": 9.5}]'); await wait(200);
    const types = value('#tsOutput');
    const stats = text('#tsStats');
    set('#tsStyle', 'type', 'change'); await wait(200);
    const alias = value('#tsOutput');
    set('#tsInput', '{"a": 1,}'); await wait(200);
    return [['optional and nullable fields', types, { includes: 'export interface RootItem {\\n  id: number;\\n  name: string | null;\\n  tags?: string[];\\n  score?: number;\\n}' }],
      ['array root', types, { includes: 'export type Root = RootItem[];' }], ['type style', alias, { includes: 'export type RootItem = {' }],
      ['stats', stats, '1 type'], ['trailing comma error', text('#tsError'), { includes: 'Line 1, column 9' }]];`);

  await check('json-to-go', `
    set('#j2cInput', '{"user_id": 9007199254740993, "html_url": "u", "nick": "a", "tags": [], "pos": {"x": 1.5}}'); await wait(200);
    const plain = value('#j2cOutput');
    set('#j2cInput', '[{"a": 1, "b": "x"}, {"a": 2}]'); set('#j2cPointers', true, 'change'); await wait(200);
    return [['initialisms and int64', plain, { includes: 'UserID  int64  \`json:"user_id"\`' }], ['URL initialism', plain, { includes: 'HTMLURL string' }],
      ['empty array is any', plain, { includes: '[]any' }], ['nested struct', plain, { includes: 'type Pos struct {\\n\\tX float64 \`json:"x"\`\\n}' }],
      ['pointer for optional', value('#j2cOutput'), { includes: 'B *string \`json:"b,omitempty"\`' }], ['array root', value('#j2cOutput'), { includes: 'type Root []RootItem' }]];`);

  await check('json-to-rust', `
    set('#j2cInput', '{"type": "a", "self": 1, "firstName": "A", "extra": null, "items": [{"id": 1}, {"id": 2, "note": "n"}]}'); await wait(200);
    const serde = value('#j2cOutput');
    set('#j2cStyle', 'plain', 'change'); await wait(200);
    return [['raw identifier', serde, { includes: 'pub r#type: String,' }], ['self cannot be raw', serde, { includes: '#[serde(rename = "self")]\\n    pub self_: i64,' }],
      ['snake case rename', serde, { includes: '#[serde(rename = "firstName")]\\n    pub first_name: String,' }],
      ['null is Value', serde, { includes: 'pub extra: Option<serde_json::Value>,' }],
      ['optional skipped', serde, { includes: '#[serde(default, skip_serializing_if = "Option::is_none")]\\n    pub note: Option<String>,' }],
      ['plain has no serde', value('#j2cOutput').includes('serde('), false]];`);

  await check('json-to-python', `
    set('#j2cInput', '{"class": "x", "2fa": true, "when": null, "items": [{"n": 1}, {"n": 2.5}]}'); await wait(200);
    const dataclass = value('#j2cOutput');
    set('#j2cStyle', 'pydantic', 'change'); await wait(200);
    const pydantic = value('#j2cOutput');
    set('#j2cStyle', 'typeddict', 'change'); await wait(200);
    return [['dataclass', dataclass, { includes: '@dataclass\\nclass Root:' }], ['int and float merge', dataclass, { includes: 'n: float' }],
      ['keyword field', pydantic, { includes: 'class_: str = Field(alias="class")' }], ['digit field', pydantic, { includes: 'n_2fa: bool = Field(alias="2fa")' }],
      ['TypedDict keeps odd keys', value('#j2cOutput'), { includes: 'Root = TypedDict("Root", {' }]];`);

  await check('json-to-java', `
    set('#j2cInput', '{"aB": 1, "xCoord": 2, "isOpen": true, "list": [1, 2]}'); await wait(200);
    const record = value('#j2cOutput');
    set('#j2cStyle', 'class', 'change'); await wait(200);
    const bean = value('#j2cOutput');
    set('#j2cAnnotations', 'none', 'change'); set('#j2cInput', '{"first-name": "A"}'); await wait(200);
    return [['record', record, { includes: 'public record Root(' }], ['boxed list', record, { includes: 'List<Long> list' }],
      ['getter name for xCoord', bean, { includes: '@JsonProperty("xCoord") public long getXCoord()' }],
      ['boolean getter', bean, { includes: 'public boolean isOpen()' }], ['comment without annotations', value('#j2cOutput'), { includes: '/* "first-name" */ private String firstName;' }],
      ['file named after root', document.querySelector('#j2cOutput').dataset.saveAs, 'Root.java']];`);

  await check('json-to-csharp', `
    set('#j2cInput', '{"id": 1, "name": "A", "parent": null, "kids": [{"id": 2}]}'); await wait(200);
    const stj = value('#j2cOutput');
    set('#j2cAnnotations', 'newtonsoft', 'change'); set('#j2cStyle', 'record', 'change'); await wait(200);
    return [['System.Text.Json', stj, { includes: '[JsonPropertyName("name")]\\n    public string Name { get; set; } = default!;' }],
      ['nullable object', stj, { includes: 'public object? Parent { get; set; }' }], ['nullable context', stj, { includes: '#nullable enable' }],
      ['Newtonsoft record', value('#j2cOutput'), { includes: '[JsonProperty("id")]\\n    public long Id { get; init; }' }]];`);

  await check('json-to-kotlin', `
    set('#j2cInput', '{"tags": [], "user_name": "a", "fun": 1}'); await wait(200);
    const kx = value('#j2cOutput');
    set('#j2cAnnotations', 'moshi', 'change'); await wait(200);
    return [['JsonElement import for any items', kx, { includes: 'import kotlinx.serialization.json.JsonElement' }],
      ['SerialName rename', kx, { includes: '@SerialName("user_name") val userName: String' }], ['keyword in backticks', kx, { includes: 'val \`fun\`: Long' }],
      ['Moshi adapter', value('#j2cOutput'), { includes: '@JsonClass(generateAdapter = true)' }]];`);

  await check('docker-run-to-compose', `
    set('#dcInput', 'docker run -d --name web -p 8080:80 -e "GREETING=hello world" -v ./site:/usr/share/nginx/html:ro --restart=always --rm nginx:1.27 nginx -g "daemon off;"'); await wait(200);
    const compose = value('#dcOutput');
    const notes = text('#dcNotes');
    set('#dcInput', 'docker run -e "A=1 nginx'); await wait(200);
    const quoteError = text('#dcError');
    set('#dcDirection', 'run', 'change'); set('#dcInput', 'services:\\n  app:\\n    image: myapp\\n    ports: ["80:8080"]\\n    depends_on:\\n      db:\\n        condition: service_healthy\\n  db:\\n    image: postgres:17\\n'); await wait(200);
    return [['service and image', compose, { includes: 'services:\\n  web:\\n    image: nginx:1.27' }], ['quoted port', compose, { includes: '- "8080:80"' }],
      ['environment map', compose, { includes: 'GREETING: hello world' }], ['command list', compose, { includes: '- "-g"\\n      - daemon off;' }],
      ['--rm note', notes, { includes: '--rm has no Compose key' }], ['unclosed quote', quoteError, 'A double quote is not closed.'],
      ['default network', value('#dcOutput'), { includes: 'docker network create app_default' }],
      ['service name alias', value('#dcOutput'), { includes: '-p 80:8080 \\\\\\n  --network app_default \\\\\\n  --network-alias app \\\\\\n  myapp' }],
      ['depends_on order', value('#dcOutput').indexOf('postgres:17') < value('#dcOutput').indexOf('myapp'), true],
      ['health condition note', text('#dcNotes'), { includes: 'app: docker run does not wait for db (service_healthy)' }],
      ['saves as a shell script', document.querySelector('#dcOutput').dataset.saveAs, 'docker-run.sh']];`);

  await check('code-beautifier', `
    set('#cbInput', '<div class="a"><p>Hi <b>there</b></p><pre>  keep\\n   me</pre><style>body{margin:0}</style></div>'); await wait(200);
    const html = value('#cbOutput');
    const htmlStats = text('#cbStats');
    const htmlName = document.querySelector('#cbOutput').dataset.saveAs;
    set('#cbInput', '/* theme */ :root{--a:1}@media (max-width:600px){.a,.b{color:red}}'); await wait(200);
    const css = value('#cbOutput');
    const cssName = document.querySelector('#cbOutput').dataset.saveAs;
    set('#cbIndent', 'tab', 'change'); set('#cbInput', 'function f(a,b){return a/b+/x/g.test("s")}const t=\\\`a\\\${1+2}\\\`;let y=1\\n[1,2].map(x=>x)'); await wait(200);
    const js = value('#cbOutput');
    set('#cbIndent', '4', 'change'); set('#cbBlank', '0', 'change'); set('#cbInput', 'a=1\\n\\n\\n\\nb=2'); await wait(200);
    const noBlank = value('#cbOutput');
    set('#cbBlank', '1', 'change'); await wait(100);
    const oneBlank = value('#cbOutput');
    set('#cbWrap', '80', 'change'); set('#cbInput', 'const longVariableName = someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree, four);'); await wait(200);
    const wrapped = value('#cbOutput');
    set('#cbLanguage', 'css', 'change'); set('#cbWrap', '0', 'change'); set('#cbInput', 'if(a){b:1}'); await wait(200);
    const forced = text('#cbStats');
    set('#cbLanguage', 'auto', 'change'); set('#cbInput', 'class A{constructor(){}}'); await wait(200);
    return [['HTML indent', html, '<div class="a">\\n  <p>Hi <b>there</b></p>\\n  <pre>  keep\\n   me</pre>\\n  <style>\\n    body {\\n      margin: 0\\n    }\\n  </style>\\n</div>\\n'],
      ['HTML detected', htmlStats, 'HTML (detected), 10 lines'], ['HTML file name', htmlName, 'formatted.html'],
      ['CSS after a comment', css, '/* theme */\\n:root {\\n  --a: 1\\n}\\n\\n@media (max-width:600px) {\\n\\n  .a,\\n  .b {\\n    color: red\\n  }\\n}\\n'],
      ['CSS file name', cssName, 'formatted.css'],
      ['JavaScript with tabs', js, 'function f(a, b) {\\n\\treturn a / b + /x/g.test("s")\\n}\\nconst t = \\\`a\\\${1+2}\\\`;\\nlet y = 1[1, 2].map(x => x)\\n'],
      ['no blank lines', noBlank, 'a = 1\\nb = 2\\n'], ['one blank line', oneBlank, 'a = 1\\n\\nb = 2\\n'],
      ['line length 80', wrapped, 'const longVariableName = someFunction(argumentNumberOne, argumentNumberTwo,\\n    argumentNumberThree, four);\\n'],
      ['chosen language', forced, 'CSS, 3 lines'], ['class is JavaScript', text('#cbStats'), { includes: 'JavaScript (detected)' }],
      ['JavaScript file name', document.querySelector('#cbOutput').dataset.saveAs, 'formatted.js']];`);

  await check('curl-converter', `
    set('#ccLanguage', 'python', 'change');
    set('#ccInput', "curl 'https://api.example.com/v1/items?page=2' \\\\\\n  -X POST -H 'Content-Type: application/json' -H 'Authorization: Bearer demo-token-123' \\\\\\n  --data-raw '{\\"name\\":\\"Ada\\",\\"ok\\":true}' --compressed -k -m 30"); await wait(200);
    const python = value('#ccOutput');
    const pyName = $('#ccOutput').dataset.saveAs;
    const stats = text('#ccStats');
    set('#ccLanguage', 'fetch', 'change'); await wait(100);
    const fetchCode = value('#ccOutput');
    const fetchNotes = text('#ccNotes');
    set('#ccLanguage', 'go', 'change'); await wait(100);
    const go = value('#ccOutput');
    set('#ccLanguage', 'php', 'change'); await wait(100);
    const php = value('#ccOutput');
    const phpName = $('#ccOutput').dataset.saveAs;
    set('#ccLanguage', 'go', 'change'); set('#ccInput', "curl -F 'meta=@info.json;type=application/json' -F name=report https://up.example.com/files -Z"); await wait(200);
    const goForm = value('#ccOutput');
    const formNotes = text('#ccNotes');
    set('#ccInput', "curl -H 'Accept: b"); await wait(200);
    const quoteError = text('#ccError');
    set('#ccInput', 'curl -d a=1 -F b=c https://example.com'); await wait(200);
    return [['Python JSON body', python, { includes: "json_data = {\\n    'name': 'Ada',\\n    'ok': True,\\n}" }],
      ['Python call', python, { includes: "response = requests.post(\\n    'https://api.example.com/v1/items?page=2',\\n    headers=headers,\\n    json=json_data,\\n    verify=False,\\n    timeout=30,\\n)" }],
      ['Python file name', pyName, 'request.py'], ['method and host', stats, 'POST api.example.com'],
      ['fetch body', fetchCode, { includes: "body: JSON.stringify({\\n    \\"name\\": \\"Ada\\",\\n    \\"ok\\": true\\n  }),\\n  signal: AbortSignal.timeout(30000)" }],
      ['fetch cannot skip TLS checks', fetchNotes, 'fetch cannot turn off certificate checks (-k).'],
      ['Go raw string body', go, { includes: 'body := strings.NewReader(\`{"name":"Ada","ok":true}\`)' }],
      ['Go insecure transport', go, { includes: 'TLSClientConfig: &tls.Config{InsecureSkipVerify: true},' }],
      ['PHP options', php, { includes: "curl_setopt($ch, CURLOPT_CUSTOMREQUEST, 'POST');" }], ['PHP timeout', php, { includes: 'curl_setopt($ch, CURLOPT_TIMEOUT, 30);' }],
      ['PHP file name', phpName, 'request.php'],
      ['Go multipart file', goForm, { includes: 'part1, err := writer.CreateFormFile("meta", "info.json")' }],
      ['Go multipart field', goForm, { includes: 'writer.WriteField("name", "report")' }],
      ['unknown option note', formNotes, { includes: 'Option -Z is not known and was left out.' }],
      ['content type note', formNotes, { includes: "Go's CreateFormFile sends meta as application/octet-stream, not application/json." }],
      ['unclosed quote', quoteError, 'A single quote is not closed.'], ['-F with -d', text('#ccError'), '-F and -d cannot be used together.']];`);

  await check('string-escape', `
    set('#seFormat', 'json', 'change'); set('#seInput', 'Tab\\there "q" \\\\ é 😀\\n'); await wait(200);
    const json = value('#seOutput');
    const jsonStats = text('#seStats');
    set('#seAscii', 'escape', 'change'); await wait(100);
    const jsonAscii = value('#seOutput');
    set('#seFormat', 'python', 'change'); await wait(100);
    const pyAscii = value('#seOutput');
    set('#seFormat', 'csharp', 'change'); await wait(100);
    const csAscii = value('#seOutput');
    set('#seFormat', 'java', 'change'); set('#seInput', 'a\\u0000b\\u001b'); await wait(200);
    const javaControl = value('#seOutput');
    set('#seFormat', 'sql', 'change'); set('#seInput', "O'Brien's"); await wait(200);
    const sql = value('#seOutput');
    const sqlAsciiOff = $('#seAscii').disabled;
    set('#seFormat', 'regex', 'change'); set('#seInput', 'a.b*c(1)[x]{2}|$^/?+-'); await wait(200);
    const regex = value('#seOutput');
    const regexMatches = ['', 'u', 'v'].every((flag) => new RegExp('^' + regex + '$', flag).test('a.b*c(1)[x]{2}|$^/?+-'));
    set('#seMode', 'unescape', 'change'); set('#seFormat', 'javascript', 'change'); set('#seInput', 'Hi\\\\n\\\\t\\\\"x\\\\" \\\\u0130 \\\\u{1F600} \\\\x41'); await wait(200);
    const js = value('#seOutput');
    const jsStats = text('#seStats');
    set('#seFormat', 'json', 'change'); set('#seInput', 'ok\\\\nthen\\\\q'); await wait(200);
    const jsonError = text('#seError');
    set('#seFormat', 'python', 'change'); set('#seInput', '\\\\101\\\\x41\\\\U0001F600'); await wait(200);
    return [['JSON escape', json, 'Tab\\\\there \\\\"q\\\\" \\\\\\\\ é 😀\\\\n'], ['escaped count', jsonStats, '5 characters escaped'],
      ['JSON beyond ASCII as UTF-16', jsonAscii, 'Tab\\\\there \\\\"q\\\\" \\\\\\\\ \\\\u00E9 \\\\uD83D\\\\uDE00\\\\n'],
      ['Python beyond ASCII', pyAscii, { includes: '\\\\xe9 \\\\U0001f600' }], ['C# beyond ASCII', csAscii, { includes: '\\\\u00E9 \\\\U0001F600' }],
      ['Java controls as octal', javaControl, 'a\\\\000b\\\\033'], ['SQL doubles quotes', sql, "O''Brien''s"], ['SQL has no ASCII option', sqlAsciiOff, true],
      ['regex escapes', regex, 'a\\\\.b\\\\*c\\\\(1\\\\)\\\\[x\\\\]\\\\{2\\\\}\\\\|\\\\$\\\\^\\\\/\\\\?\\\\+-'], ['regex matches itself with every flag', regexMatches, true],
      ['JavaScript unescape', js, 'Hi\\n\\t"x" İ 😀 A'], ['decoded count', jsStats, '7 escapes decoded'],
      ['invalid JSON escape', jsonError, 'Line 1, column 9: \\\\q is not a valid escape in JSON.'],
      ['Python octal, hex and long escapes', value('#seOutput'), 'AA😀']];`);

  await check('gitignore-generator', `
    set('#giSelected', 'Node,Global/macOS'); await wait(100);
    const two = value('#giOutput');
    const twoStats = text('#giStats');
    const pressed = [...document.querySelectorAll('.gi-chip[aria-pressed="true"]')].map((chip) => chip.textContent);
    click('.gi-chip[data-id="Python"]'); await wait(50);
    const threeStats = text('#giStats');
    set('#giSearch', 'visual stu'); await wait(50);
    const shown = [...document.querySelectorAll('.gi-chip')].filter((chip) => !chip.hidden).map((chip) => chip.textContent);
    const hiddenGroups = [...document.querySelectorAll('.gi-group')].filter((group) => group.hidden).length;
    $('#giSearch').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(50);
    const afterEnter = $('#giSelected').value;
    const searchCleared = $('#giSearch').value;
    click('.gi-chip[data-id="VisualStudio"]'); click('.gi-chip[data-id="Global/VisualStudioCode"]');
    set('#giComments', 'remove', 'change'); set('#giCustom', '*.log\\n!keep.log\\n*.log\\n.env'); await wait(300);
    const stripped = value('#giOutput');
    const fourStats = text('#giStats');
    click('#giClear'); await wait(50);
    return [['header names the templates', two, { includes: '# Node, macOS\\n# Templates from https://github.com/github/gitignore\\n\\n### Node ###\\n# Logs\\nlogs\\n' }],
      ['macOS section', two, { includes: '\\n\\n### macOS ###\\n# General\\n.DS_Store\\n' }], ['ends with one newline', two.endsWith('\\n') && !two.endsWith('\\n\\n'), true],
      ['two templates', twoStats, '2 templates, 113 patterns'], ['chips follow the field', pressed, ['Node', 'macOS']], ['chip adds', threeStats, '3 templates, 212 patterns'],
      ['search filters', shown, ['Visual Studio', 'Visual Studio Code']], ['empty groups hide', hiddenGroups, 4],
      ['Enter adds the first match', afterEnter, 'Node,Global/macOS,Python,VisualStudio'], ['search clears', searchCleared, ''],
      ['comments left out', stripped, { includes: '### Node ###\\nlogs\\n*.log\\nnpm-debug.log*\\n' }],
      ['repeat after a negation is kept', stripped, { includes: '### Custom ###\\n*.log\\n!keep.log\\n*.log\\n.env\\n' }],
      ['stats', fourStats, '4 templates, 224 patterns'], ['clear keeps your own rules', value('#giOutput'), '### Custom ###\\n*.log\\n!keep.log\\n*.log\\n.env\\n'],
      ['clear disables itself', $('#giClear').disabled, true]];`);

  await check('barcode-generator', `
    let saved = '';
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function captureDownload() { saved = this.download; };
    set('#bcType', 'ean13', 'change'); set('#bcData', '400638133393'); await wait(250);
    const eanNotes = text('#bcNotes');
    const eanBars = $('#bcPreview svg path').getAttribute('d').match(/M/g).length;
    const eanLabel = $('#bcPreview [role="img"]').getAttribute('aria-label');
    click('#bcSvg'); await wait(50);
    const svgName = saved;
    click('#bcPng'); await wait(400);
    const pngName = saved;
    HTMLAnchorElement.prototype.click = realClick;
    set('#bcData', '4006381333932'); await wait(250);
    const wrongCheck = text('#bcError');
    const disabled = $('#bcPng').disabled;
    set('#bcType', 'upca', 'change'); set('#bcData', '03600029145'); await wait(250);
    const upc = $('#bcPreview [role="img"]').getAttribute('aria-label');
    set('#bcType', 'ean8', 'change'); set('#bcData', '9638507'); await wait(250);
    const ean8 = text('#bcNotes');
    set('#bcType', 'code39', 'change'); set('#bcCheck', true, 'change'); set('#bcData', 'code 39'); await wait(250);
    const c39 = text('#bcNotes');
    const checkShown = !$('#bcCheckRow').hidden;
    set('#bcData', 'a_b'); await wait(250);
    const c39Error = text('#bcError');
    set('#bcType', 'code128', 'change'); set('#bcData', 'Hello'); await wait(250);
    const stats = text('#bcStats');
    const values = window.ToolkitBarcode.code128Values;
    return [['EAN-13 check digit added', eanNotes, 'The check digit 1 was added.'], ['EAN-13 has 30 bars', eanBars, 30],
      ['EAN-13 value', eanLabel, 'EAN-13: 4006381333931'], ['SVG file name', svgName, 'ean13-4006381333931.svg'], ['PNG file name', pngName, 'ean13-4006381333931.png'],
      ['wrong check digit', wrongCheck, 'The check digit should be 1, not 2.'], ['no download on error', disabled, true],
      ['UPC-A check digit', upc, 'UPC-A: 036000291452'], ['EAN-8 check digit', ean8, 'The check digit 4 was added.'],
      ['Code 39 mod 43 and capitals', c39, 'The check character R was added.Code 39 has no lowercase letters, so the text is in capitals.'],
      ['Code 39 option shown', checkShown, true], ['Code 39 refuses _', c39Error, { includes: 'Code 39 cannot hold “_”' }],
      ['Code 128 size with quiet zones', stats, '110 modules, 220 × 117 px'],
      ['Code 128 set B', values('Hello'), [104, 40, 69, 76, 76, 79, 76, 106]], ['Code 128 set C', values('123456'), [105, 12, 34, 56, 44, 106]],
      ['Code 128 shortest mix', values('AB12345'), [104, 33, 34, 17, 99, 23, 45, 7, 106]], ['Code 128 set A for a tab', values('\\tA'), [103, 73, 33, 36, 106]]];`);

  await check('cubic-bezier', `
    set('#cbValue', 'ease-in-out'); await wait(50);
    const fromKeyword = [$('#cbX1').value, $('#cbY1').value, $('#cbX2').value, $('#cbY2').value];
    const keyword = text('#cbName');
    set('#cbValue', 'cubic-bezier(1.2, 0, 0, 1)'); await wait(50);
    const xError = text('#cbError');
    set('#cbValue', 'cubic-bezier(.17,.67,.83,.67);'); await wait(50);
    const pasted = [$('#cbX1').value, $('#cbY2').value, $('#cbError').hidden];
    click('[data-cb-preset="out-back"]'); await wait(50);
    const preset = [$('#cbValue').value, $('[data-cb-preset="out-back"]').getAttribute('aria-pressed'), text('#cbName')];
    set('#cbY1', '-0.5'); await wait(50);
    const typed = $('#cbValue').value;
    const graph = $('#cbGraph');
    const matrix = graph.getScreenCTM();
    const at = (x, y) => new DOMPoint(x * 200, (1 - y) * 200).matrixTransform(matrix);
    const start = at(0.34, -0.5);
    const end = at(0.8, 0.2);
    graph.dispatchEvent(new PointerEvent('pointerdown', { clientX: start.x, clientY: start.y, pointerId: 1, bubbles: true }));
    graph.dispatchEvent(new PointerEvent('pointermove', { clientX: end.x, clientY: end.y, pointerId: 1, bubbles: true }));
    graph.dispatchEvent(new PointerEvent('pointerup', { clientX: end.x, clientY: end.y, pointerId: 1, bubbles: true }));
    const dragged = $('#cbValue').value;
    const sample = window.ToolkitCubicBezier.sample;
    return [['keyword to points', fromKeyword, ['0.42', '0', '0.58', '1']], ['keyword named', keyword, 'Same as the CSS keyword ease-in-out'],
      ['x out of range', xError, 'x1 and x2 must be between 0 and 1, or CSS ignores the value.'], ['pasted value', pasted, ['0.17', '0.67', true]],
      ['preset', preset, ['cubic-bezier(0.34, 1.56, 0.64, 1)', 'true', 'Preset: out-back']], ['typed point', typed, 'cubic-bezier(0.34, -0.5, 0.64, 1)'],
      ['dragged point', dragged, 'cubic-bezier(0.8, 0.2, 0.64, 1)'],
      ['linear is identity', sample([0, 0, 1, 1], 0.3).toFixed(6), '0.300000'], ['ease-in-out is symmetric', sample([0.42, 0, 0.58, 1], 0.5).toFixed(6), '0.500000'],
      ['ease at a quarter', sample([0.25, 0.1, 0.25, 1], 0.25).toFixed(4), '0.4085'], ['ease at half', sample([0.25, 0.1, 0.25, 1], 0.5).toFixed(4), '0.8024']];`);

  await check('keyboard-event', `
    const capture = $('#keCapture');
    capture.focus();
    const press = (init, type = 'keydown') => { const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }); capture.dispatchEvent(event); return event; };
    const ctrlS = press({ key: 's', code: 'KeyS', keyCode: 83, ctrlKey: true });
    const byKey = $('#keCheck').value;
    set('#keMatch', 'code', 'change');
    const byCode = $('#keCheck').value;
    const shiftA = press({ key: 'A', code: 'KeyA', keyCode: 65, shiftKey: true });
    const shiftByCode = $('#keCheck').value;
    set('#keMatch', 'key', 'change');
    const shiftByKey = $('#keCheck').value;
    const tab = press({ key: 'Tab', code: 'Tab', keyCode: 9 });
    press({ key: 'k', code: 'KeyK', keyCode: 75, ctrlKey: true });
    const paletteClosed = !document.querySelector('.command-palette:not([hidden])');
    press({ key: 'Shift', code: 'ShiftRight', keyCode: 16, shiftKey: true, location: 2 });
    const location = [...$('#keDetails').children].find((node, index, all) => all[index - 1]?.textContent === 'event.location').textContent;
    const shiftOwn = $('#keCheck').value;
    const quote = press({ key: "'", code: 'Quote', keyCode: 222 });
    const quoted = $('#keCheck').value;
    const rowsBefore = $('#keLog').rows.length;
    press({ key: 'x', code: 'KeyX', keyCode: 88 }, 'keyup');
    const keyupIgnored = $('#keLog').rows.length === rowsBefore;
    set('#keKeyup', true, 'change');
    press({ key: 'x', code: 'KeyX', keyCode: 88 }, 'keyup');
    const firstRow = [...$('#keLog').rows[0].cells].map((cell) => cell.textContent);
    set('#kePrevent', false, 'change');
    const free = press({ key: 'b', code: 'KeyB', keyCode: 66, ctrlKey: true });
    click('#keClear');
    return [['Ctrl+S by key', byKey, "event.ctrlKey && event.key === 's'"], ['Ctrl+S by code', byCode, "event.ctrlKey && event.code === 'KeyS'"],
      ['browser action stopped', ctrlS.defaultPrevented, true], ['Shift kept by code', shiftByCode, "event.shiftKey && event.code === 'KeyA'"],
      ['Shift in the character', shiftByKey, "event.key === 'A'"], ['Tab still moves focus', tab.defaultPrevented, false],
      ['site shortcuts stay out', paletteClosed, true], ['right Shift', location, '2 (Right)'], ['modifier on its own', shiftOwn, "event.key === 'Shift'"],
      ['quote escaped', quoted, "event.key === '\\\\''"], ['quote stopped', quote.defaultPrevented, true], ['keyup off by default', keyupIgnored, true],
      ['keyup logged', firstRow, ['keyup', 'x', 'KeyX', '88', '', '']], ['prevent off', free.defaultPrevented, false], ['log cleared', $('#keLog').rows.length, 0]];`);

  await check('color-blindness', `
    const C = window.ToolkitColorBlindness;
    let saved = '';
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function captureDownload() { saved = this.download; };
    set('#cbsColors', '#ff0000, rgb(214, 39, 40)'); await wait(300);
    const head = [...document.querySelectorAll('#cbsSwatches th')].map((cell) => cell.textContent);
    const rows = [...document.querySelectorAll('#cbsSwatches tbody tr')].map((row) => [...row.querySelectorAll('code')].map((code) => code.textContent));
    click('#cbsSample'); await wait(600);
    const views = document.querySelectorAll('.cbs-view').length;
    document.querySelector('.cbs-save[data-type="protan"]').click(); await wait(600);
    const fileName = saved;
    set('#cbsSeverity', '60', 'input'); await wait(400);
    const milder = [...document.querySelectorAll('#cbsSwatches th')].map((cell) => cell.textContent);
    const valueText = $('#cbsSeverity').getAttribute('aria-valuetext');
    set('#cbsType', 'achroma', 'change'); await wait(400);
    const single = [document.querySelectorAll('.cbs-view').length, $('#cbsSeverity').disabled];
    HTMLAnchorElement.prototype.click = realClick;
    const files = new DataTransfer(); files.items.add(new File(['not an image'], 'notes.txt', { type: 'text/plain' }));
    $('#cbsFile').files = files.files; $('#cbsFile').dispatchEvent(new Event('change')); await wait(100);
    return [['red, protanopia', C.simulateColor([255, 0, 0], 'protan'), [109, 95, 0]], ['red, deuteranopia', C.simulateColor([214, 39, 40], 'deutan', 100), [139, 124, 31]],
      ['green, protanomaly 60', C.simulateColor([44, 160, 44], 'protan', 60), [143, 148, 36]], ['blue, tritanomaly 35', C.simulateColor([31, 119, 180], 'tritan', 35), [35, 121, 170]],
      ['orange, deuteranomaly 45 between steps', C.simulateColor([255, 128, 0], 'deutan', 45), [218, 158, 0]],
      ['severity 0 changes nothing', C.simulateColor([12, 200, 99], 'tritan', 0), [12, 200, 99]], ['achromatopsia is luminance', C.simulateColor([255, 0, 0], 'achroma'), [127, 127, 127]],
      ['colour list', C.parseColors('#f00, #00FF7f\\nrgb(1, 2, 3) rgba(300 0 0 / .5) nope'), [[255, 0, 0], [0, 255, 127], [1, 2, 3], [255, 0, 0]]],
      ['table headers', head, ['Colour', 'Protanopia', 'Deuteranopia', 'Tritanopia', 'Achromatopsia']],
      ['table values', rows, [['#ff0000', '#6d5f00', '#a39000', '#ff000f', '#7f7f7f'], ['#d62728', '#615725', '#8b7c1f', '#ec002b', '#6f6f6f']]],
      ['sample shows five views', views, 5], ['download name', fileName, 'sample-chart-protanopia.png'],
      ['milder forms', milder, ['Colour', 'Protanomaly', 'Deuteranomaly', 'Tritanomaly', 'Achromatopsia']], ['severity read out', valueText, '60% (anomalous trichromacy)'],
      ['one type, severity off', single, [2, true]], ['not an image', text('#cbsError'), 'Choose an image file (PNG, JPEG, WebP, GIF or SVG).']];`);

  await check('markdown-table', `
    const M = window.ToolkitMarkdownTable;
    const ragged = '|Key|Action|Scope|\\n|:-|:-:|-:|\\n|Ctrl+K|Find tools|Everywhere|\\n|?|Shortcut help|Every page|\\n|\`a|b\`|Code with a pipe|Docs|';
    set('#mtInput', ragged); click('#mtImport'); await wait(100);
    const note = text('#mtNote');
    const markdown = $('#mtOutput').value;
    const previewAlign = getComputedStyle(document.querySelectorAll('#mtPreview th')[1]).textAlign;
    set('#mtFormat', 'html', 'change'); await wait(50);
    const html = [$('#mtOutput').dataset.saveAs, $('#mtAligned').disabled, $('#mtOutput').value.split('\\n')[4]];
    set('#mtFormat', 'markdown', 'change');
    document.querySelector('[data-remove-column="1"]').click(); await wait(50);
    const removed = $('#mtOutput').value.split('\\n')[0];
    const last = document.querySelector('.mt-cell[data-row="3"][data-column="1"]');
    last.focus(); last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await wait(50);
    const added = [document.querySelectorAll('#mtGrid tbody tr').length, document.activeElement.dataset.row];
    set('#mtInput', '   '); click('#mtImport'); await wait(50);
    const empty = [text('#mtNote'), $('#mtNote').dataset.kind];
    return [['import note', note, 'Read 4 rows and 3 columns from a Markdown table.'],
      ['aligned Markdown', markdown, '| Key    |      Action      |      Scope |\\n| :----- | :--------------: | ---------: |\\n| Ctrl+K |    Find tools    | Everywhere |\\n| ?      |  Shortcut help   | Every page |\\n| \`a\\\\|b\` | Code with a pipe |       Docs |'],
      ['preview keeps alignment', previewAlign, 'center'], ['HTML output', html, ['table.html', true, '      <th style="text-align: center">Action</th>']],
      ['column removed', removed, '| Key    |      Scope |'], ['Enter adds a row', added, [5, '4']], ['nothing to import', empty, ['Paste or type some data to import.', 'error']],
      ['short table', M.toMarkdown([['a', 'bb'], ['ccc', 'd']], ['', 'right']), '| a   |  bb |\\n| --- | --: |\\n| ccc |   d |'],
      ['compact', M.toMarkdown([['x', 'y'], ['1', '2']], ['center', ''], { aligned: false }), '| x | y |\\n| :-: | --- |\\n| 1 | 2 |'],
      ['pipe and line break', M.toMarkdown([['h'], ['a|b\\nc']], ['']), '| h         |\\n| --------- |\\n| a\\\\|b<br>c |'],
      ['code span keeps its pipe', M.splitMarkdownRow('| \`a|b\` | x \\\\| y |'), ['\`a|b\`', 'x | y']],
      ['semicolon CSV', [M.parse('a;b\\n"x;y";2').rows, M.parse('a;b\\n"x;y";2').format], [[['a', 'b'], ['x;y', '2']], ';']],
      ['spreadsheet cells', M.parse('a\\tb\\n"x\\ny"\\t"say ""hi"""').rows, [['a', 'b'], ['x\\ny', 'say "hi"']]],
      ['HTML table', [M.parse('<table><tr><th align="right">A</th><th colspan="2">B</th></tr><tr><td>1<br>2</td><td>3</td><td>4</td></tr></table>').rows, M.parse('<table><tr><th align="right">A</th><th colspan="2">B</th></tr></table>').align], [[['A', 'B', ''], ['1\\n2', '3', '4']], ['right', '', '']]],
      ['HTML escaped', M.toHtml([['A', 'B'], ['<1>', 'x\\ny']], ['', 'center']), '<table>\\n  <thead>\\n    <tr>\\n      <th>A</th>\\n      <th style="text-align: center">B</th>\\n    </tr>\\n  </thead>\\n  <tbody>\\n    <tr>\\n      <td>&lt;1&gt;</td>\\n      <td style="text-align: center">x<br>y</td>\\n    </tr>\\n  </tbody>\\n</table>'],
      ['wide characters', ['表格', '😀', 'é', '👨‍👩‍👧', 'abc'].map(M.displayWidth), [4, 2, 1, 2, 3]],
      ['transpose', M.transpose([['a', 'b'], ['1', '2'], ['3', '4']], ['right', 'left']), { rows: [['a', '1', '3'], ['b', '2', '4']], align: ['right', '', ''] }]];`);

  await check('image-color-picker', `
    const P = window.ToolkitImageColorPicker;
    const copied = []; const copy = window.copyToClipboard; window.copyToClipboard = (textValue) => copied.push(textValue);
    const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 2;
    const ctx = canvas.getContext('2d');
    [['#ff0000', 0, 0, 3, 1], ['#0000ff', 3, 0, 1, 1], ['#ff0000', 0, 1, 1, 1], ['#00ff00', 1, 1, 1, 1], ['#0000ff', 2, 1, 2, 1]].forEach(([fill, x, y, w, h]) => { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); });
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([blob], 'grid.png', { type: 'image/png' }));
    $('#icpFile').files = files.files; $('#icpFile').dispatchEvent(new Event('change')); await wait(400);
    const shown = $('#icpCanvas');
    const box = shown.getBoundingClientRect();
    shown.dispatchEvent(new MouseEvent('click', { clientX: box.left + box.width * (1.5 / 4), clientY: box.top + box.height * (1.5 / 2), bubbles: true }));
    const clicked = [$('#icpHex').value, $('#icpRgb').value, text('#icpPosition')];
    shown.focus();
    shown.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    shown.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
    shown.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const keyed = [$('#icpHex').value, text('#icpPosition'), [...document.querySelectorAll('.icp-chip code')].map((code) => code.textContent), text('#icpAnnounce')];
    const tiles = [...document.querySelectorAll('.icp-tile')].map((tile) => tile.getAttribute('aria-label'));
    click('#icpCopyPalette');
    set('#icpSize', '3', 'change'); await wait(50);
    document.querySelector('.icp-chip').click();
    window.copyToClipboard = copy;
    const notImage = new DataTransfer(); notImage.items.add(new File(['{}'], 'data.json', { type: 'application/json' }));
    $('#icpFile').files = notImage.files; $('#icpFile').dispatchEvent(new Event('change')); await wait(100);
    const data = new Uint8ClampedArray([...Array(50)].flatMap(() => [255, 0, 0, 255]).concat([...Array(30)].flatMap(() => [0, 0, 255, 255]), [...Array(20)].flatMap(() => [0, 255, 0, 255]), [...Array(10)].flatMap(() => [9, 9, 9, 0])));
    const square = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]);
    return [['click picks the pixel', clicked, ['#00ff00', 'rgb(0, 255, 0)', 'x 1, y 1']],
      ['arrow keys and Enter', keyed, ['#0000ff', 'x 3, y 0', ['#0000ff', '#00ff00'], 'Picked #0000ff']],
      ['main colours with shares', tiles, ['#ff0000, 50%', '#0000ff, 38%', '#00ff00, 13%']],
      ['palette as CSS', copied[0], ':root {\\n  --color-1: #ff0000;\\n  --color-2: #0000ff;\\n  --color-3: #00ff00;\\n}'], ['picked colour copies its HEX', copied[1], '#0000ff'],
      ['not an image', text('#icpError'), 'Choose an image file (PNG, JPEG, WebP, GIF or SVG).'],
      ['formats', P.formats([38, 70, 83]), { hex: '#264653', rgb: 'rgb(38, 70, 83)', hsl: 'hsl(197, 37%, 24%)', oklch: P.formats([38, 70, 83]).oklch }],
      ['OKLCH of red', P.formats([255, 0, 0]).oklch, 'oklch(62.8% 0.258 29.2)'], ['OKLCH of white', P.formats([255, 255, 255]).oklch, 'oklch(100% 0 0)'],
      ['alpha', [P.formats([255, 0, 0, 128]).hex, P.formats([255, 0, 0, 128]).rgb], ['#ff000080', 'rgba(255, 0, 0, 0.502)']],
      ['3 × 3 average at a corner', P.average(square, 2, 2, 0, 0, 3), [128, 64, 128, 255]], ['one pixel', P.average(square, 2, 2, 1, 1, 1), [0, 0, 255, 255]],
      ['median cut', P.palette(data, 3).map(({ rgb, share }) => [rgb, share]), [[[255, 0, 0], 0.5], [[0, 0, 255], 0.3], [[0, 255, 0], 0.2]]],
      ['no more colours than there are', P.palette(data, 8).length, 3]];`);

  await check('camera-test', `
    const C = window.ToolkitCameraTest;
    const before = [$('#camPhoto').disabled, $('#camPlaceholder').hidden, $('#camStop').hidden];
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
    click('#camStart'); await wait(100);
    const denied = text('#camError');
    // A canvas stands in for the camera: its stream behaves like a webcam's.
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const paint = setInterval(() => { ctx.fillStyle = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'); ctx.fillRect(0, 0, 640, 480); }, 30);
    let asked = null;
    const fake = canvas.captureStream(30);
    // Firefox leaves a canvas track unnamed; Chromium gives it a random label.
    const label = fake.getVideoTracks()[0].label || 'Unnamed camera';
    navigator.mediaDevices.getUserMedia = async (constraints) => { asked = constraints; return fake; };
    const urls = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { urls.push(blob); return create(blob); };
    click('#camStart'); await wait(1500);
    const stats = Object.fromEntries([...document.querySelectorAll('#camStats .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    click('#camPhoto'); await wait(400);
    const photo = $('.dt-photo a');
    const running = [$('#camStart').hidden, $('#camStop').hidden, $('#camPhoto').disabled, $('#camVideo').classList.contains('dt-video--mirror')];
    click('#camStop'); await wait(50);
    // The tab is hidden while the browser asks: the camera must not start behind the user's back.
    let grant; const late = canvas.captureStream(30);
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => { grant = resolve; });
    click('#camStart'); await wait(50);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    grant(late); await wait(100);
    delete document.hidden;
    const raced = [late.getVideoTracks()[0].readyState, $('#camStart').hidden, $('#camVideo').srcObject, text('#camError')];
    clearInterval(paint); URL.createObjectURL = create;
    return [['idle', before, [true, false, true]], ['denied', denied, "Camera access was denied. Allow it in the browser's site settings and try again."],
      ['asked constraints', asked, { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }],
      ['delivered', [stats['Camera'] === label, stats['Delivered resolution'], stats['Asked resolution'], stats['Aspect ratio'], stats['Megapixels']], [true, '640 × 480 (SD)', '1280 × 720', '4:3', '0.3 MP']],
      ['measured', /^\\d+\\.\\d fps$/.test(stats['Measured frame rate'] || ''), true], ['running', running, [true, false, false, true]],
      ['photo', [photo?.download, urls[0]?.type, $('.dt-photo img')?.alt], ['camera-photo-1-640x480.png', 'image/png', 'Photo 1, 640 × 480']],
      ['stopped', [$('#camStart').hidden, $('#camVideo').srcObject, $('#camStats').children.length], [false, null, 0]],
      ['hidden while asking', raced, ['ended', false, null, 'The camera was not started because the tab was hidden while the browser asked. Press Start camera to try again.']],
      ['aspect ratios', [C.aspectRatio(1920, 1080), C.aspectRatio(640, 480), C.aspectRatio(1080, 1920), C.aspectRatio(1366, 768), C.aspectRatio(2560, 1080), C.aspectRatio(0, 0)], ['16:9', '4:3', '9:16', '1.78:1', '2.37:1', '']],
      ['megapixels', C.megapixels(1920, 1080), 2.0736],
      ['names', [C.resolutionName(3840, 2160), C.resolutionName(2560, 1440), C.resolutionName(1920, 1080), C.resolutionName(1080, 1920), C.resolutionName(1280, 720), C.resolutionName(640, 480), C.resolutionName(320, 240)], ['4K UHD', 'QHD', 'Full HD', 'Full HD', 'HD', 'SD', '']],
      ['constraints', C.constraintsFor({ deviceId: 'abc', resolution: '1920x1080', fps: '30' }), { video: { deviceId: { exact: 'abc' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false }],
      ['default constraints', C.constraintsFor({}), { video: true, audio: false }],
      ['errors', [C.errorMessage({ name: 'NotFoundError' }), C.errorMessage({ name: 'Weird' })], ['No camera was found on this device.', 'The camera could not be started.']]];`);

  await check('microphone-test', `
    const M = window.ToolkitMicrophoneTest;
    const sine = new Float32Array(48000).map((_, index) => 0.5 * Math.sin(2 * Math.PI * 1000 * index / 48000));
    const level = M.levels(sine);
    const square = M.levels(new Float32Array([1, -1, 1, -1]));
    const silent = M.levels(new Float32Array(16));
    const wav = new Uint8Array(M.encodeWav([new Float32Array([0, 0.5, -0.5, 1, -1, 1.5]), new Float32Array([0.25, -0.25, 0.001, -0.001, 0.75, -2])], 8000));
    const hex = [...wav].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('busy', 'NotReadableError'); };
    click('#micStart'); await wait(100);
    const busy = text('#micError');
    let asked = null;
    const audio = new AudioContext();
    const tone = audio.createOscillator(); const out = audio.createMediaStreamDestination(); tone.connect(out); tone.start();
    navigator.mediaDevices.getUserMedia = async (constraints) => { asked = constraints; return out.stream; };
    set('#micNoise', false, 'change');
    click('#micStart'); await wait(400);
    const stats = Object.fromEntries([...document.querySelectorAll('#micStats .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    const running = [$('#micStart').hidden, $('#micStop').hidden, $('#micRecordBox').hidden, $('#micPlaceholder').hidden];
    // Stopping the microphone mid-recording still keeps the recording.
    click('#micRecord'); await wait(700);
    click('#micStop'); await wait(1000);
    const kept = [$('#micRecordBox').hidden, $('#micPlay').disabled];
    // The tab is hidden while the browser asks: the microphone must not start behind the user's back.
    const late = audio.createMediaStreamDestination(); tone.connect(late);
    let grant;
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => { grant = resolve; });
    click('#micStart'); await wait(50);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    grant(late.stream); await wait(100);
    delete document.hidden;
    const raced = [late.stream.getAudioTracks()[0].readyState, $('#micStart').hidden, text('#micError')];
    tone.stop(); audio.close();
    return [['sine RMS', level.rms.toFixed(6), '0.353553'], ['sine dBFS', [level.rmsDb.toFixed(4), level.peakDb.toFixed(4), level.clipped], ['-9.0309', '-6.0206', false]],
      ['full-scale square', [square.rmsDb, square.clipped], [0, true]], ['silence', [silent.rms, silent.rmsDb === -Infinity], [0, true]],
      ['meter', [M.meterPercent(-60), M.meterPercent(-30), M.meterPercent(0), M.meterPercent(6), M.meterPercent(-Infinity), M.meterPercent(-75)], [0, 50, 100, 100, 0, 0]],
      ['states', [M.levelState(-70, false), M.levelState(-40, false), M.levelState(-20, false), M.levelState(-5, false), M.levelState(-20, true)], ['Silent', 'Quiet', 'Good', 'Loud', 'Clipping']],
      ['16-bit stereo WAV (read back with Python wave)', hex, '524946463c00000057415645666d74201000000001000200401f0000007d000004001000646174611800000000000020004000e000c02100ff7fdfff0080ff5fff7f0080'],
      ['busy', busy, 'The microphone is in use by another app or could not be started. Close the other app and try again.'],
      ['asked processing', asked, { audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true }, video: false }],
      ['running', running, [true, false, false, true]], ['sample rate', stats['Sample rate'], { includes: ' Hz' }],
      ['stopped', [$('#micStart').hidden, text('#micLevel'), $('#micMeter').getAttribute('aria-valuetext')], [false, '-', 'Silent']],
      ['recording kept after stop', kept, [false, false]], ['hidden while asking', raced, ['ended', false, 'The microphone was not started because the tab was hidden while the browser asked. Press Start microphone to try again.']]];`);

  await check('gamepad-tester', `
    const G = window.ToolkitGamepadTester;
    // The page looks at the controller once a frame: wait for frames too, which come late on a busy computer.
    const seen = async (time) => { await wait(time); for (let n = 0; n < 3; n += 1) await new Promise((resolve) => requestAnimationFrame(resolve)); };
    const idle = [$('#gpMain').hidden, text('#gpStatus')];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', index: 0, connected: true, mapping: 'standard', timestamp: 1, buttons, axes: [0.04, -0.03, 0, 0] };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad, null, null, null], configurable: true });
    const connected = new Event('gamepadconnected'); connected.gamepad = pad; window.dispatchEvent(connected);
    await seen(150);
    buttons[0] = { pressed: true, touched: true, value: 1 }; buttons[7] = { pressed: true, touched: true, value: 0.75 }; pad.timestamp += 1;
    await seen(200);
    const on = [...document.querySelectorAll('#gpSvg .gp-on')].map((element) => element.dataset.button).sort();
    const trigger = $('[data-fill="7"]').getAttribute('width');
    buttons[0] = { pressed: false, touched: false, value: 0 }; pad.timestamp += 1;
    await seen(300);
    const log = [...$('#gpLog').rows].map((row) => [...row.cells].slice(1).map((cell) => cell.textContent));
    const details = Object.fromEntries([...document.querySelectorAll('#gpDetails .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    const lists = [$('#gpButtons').children.length, $('#gpAxes').children.length, document.querySelector('#gpButtons li:nth-child(8) .gp-btn__value').textContent, document.querySelector('#gpAxes li .gp-btn__value').textContent];
    const shown = [$('#gpMain').hidden, text('#gpStatus'), text('#gpTested'), text('#gpPlotText0'), $('#gpRumble').hidden];
    // An analog trigger near the middle does not flicker: once pressed it lets go only below 45%.
    const firstDetail = $('#gpDetails').firstChild;
    const rows = $('#gpLog').rows.length;
    buttons[7] = { pressed: true, touched: true, value: 0.5 }; pad.timestamp += 1; await seen(120);
    const held = $('#gpLog').rows.length - rows;
    buttons[7] = { pressed: false, touched: true, value: 0.4 }; pad.timestamp += 1; await seen(120);
    const letGo = [$('#gpLog').rows.length - rows, $('#gpLog').rows[0].cells[2].textContent];
    await seen(200);
    const sameDetails = $('#gpDetails').firstChild === firstDetail;
    click('#gpReset'); await seen(250);
    const reset = text('#gpTested');
    Object.defineProperty(navigator, 'getGamepads', { value: () => [null, null, null, null], configurable: true });
    const gone = new Event('gamepaddisconnected'); gone.gamepad = pad; window.dispatchEvent(gone);
    await seen(100);
    return [['waiting', idle, [true, 'Connect a controller by USB or Bluetooth and press any button on it. Browsers only show a controller to a page after one of its buttons is pressed.']],
      ['diagram', [on, trigger], [['0', '7'], '48']],
      ['log', log.slice(0, 4), [['1', 'Released: Bottom face button (A / ✕)', '0'], ['1', 'Pressed: Right trigger (RT / R2)', '0.75'], ['1', 'Pressed: Bottom face button (A / ✕)', '1'], ['1', 'Connected', 'Wireless Controller']]],
      ['details', [details['Name'], details['Vendor ID'], details['Product ID'], details['Mapping'], details['Buttons'], details['Axes'], details['Vibration']], ['Wireless Controller', '054c', '09cc', 'standard', '17', '4', 'Not supported']],
      ['lists', lists, [17, 4, '0.75', '+0.0400']],
      ['connected', shown, [false, 'Controller connected: Wireless Controller. Press every button and move both sticks around their edges.', 'Buttons tested: 2 / 17', 'X +0.040 · Y -0.030 · distance 5% · after dead zone 0.00, 0.00', true]],
      ['trigger hysteresis', [held, letGo], [0, [1, 'Released: Right trigger (RT / R2)']]], ['details updated in place', sameDetails, true],
      ['reset', reset, 'Buttons tested: 0 / 17'], ['disconnected', [$('#gpMain').hidden, text('#gpStatus'), $('#gpLog').rows[0].cells[2].textContent], [true, 'Controller disconnected. Connect a controller by USB or Bluetooth and press any button on it. Browsers only show a controller to a page after one of its buttons is pressed.', 'Disconnected']],
      ['Chrome id', G.parseId('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), { name: 'Wireless Controller', vendor: '054c', product: '09cc' }],
      ['Firefox id', G.parseId('45e-2ea-Microsoft X-Box One S pad'), { name: 'Microsoft X-Box One S pad', vendor: '045e', product: '02ea' }],
      ['XInput id', G.parseId('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), { name: 'Xbox 360 Controller', vendor: '', product: '' }],
      ['names', [G.buttonName(0), G.buttonName(16), G.buttonName(20), G.buttonName(0, false), G.axisName(3), G.axisName(5), G.axisName(0, false)], ['Bottom face button (A / ✕)', 'Home button', 'Button 20', 'Button 0', 'Right stick Y', 'Axis 5', 'Axis 0']],
      ['dead zone', [G.applyDeadzone(0.05, 0, 0.1), G.applyDeadzone(1, 0, 0.1), G.applyDeadzone(0.55, 0, 0.1).map((v) => +v.toFixed(6)), G.applyDeadzone(0.3, 0.4, 0.2).map((v) => +v.toFixed(6)), G.applyDeadzone(0.6, 0.8, 0.1).map((v) => +v.toFixed(6))], [[0, 0], [1, 0], [0.5, 0], [0.225, 0.3], [0.6, 0.8]]],
      ['directions', [G.bucketOf(1, 0), G.bucketOf(0, 1), G.bucketOf(-1, 0), G.bucketOf(0, -1)], [0, 18, 36, 54]],
      ['range', G.rangeStats([1, 0.9, 0, 0]), { covered: 0.5, average: 0.95 }]];`);

  await check('screen-test', `
    const S = window.ToolkitScreenTest;
    const steady = Array.from({ length: 60 }, () => 16.667);
    const jittered = [...Array.from({ length: 40 }, () => 6.944), 13.9, 20.8, 6.9, 7.0];
    const stats = Object.fromEntries([...document.querySelectorAll('#scrStats .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    const patterns = [...document.querySelectorAll('#scrPatterns .st-pattern')].map((button) => button.textContent);
    const key = (name) => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    click('#scrStart'); await wait(100);
    const stage = $('#scrStage');
    const opened = [stage.hidden, stage.parentElement === document.body, document.documentElement.classList.contains('st-open'), text('#scrHintName'), $('#scrCanvas').width > 0];
    key('ArrowRight'); key('ArrowRight'); const forward = text('#scrHintName');
    key('ArrowLeft'); key('ArrowLeft'); key('ArrowLeft'); const wrapped = text('#scrHintName');
    stage.click(); const clicked = text('#scrHintName');
    key('h'); const hint = $('#scrHint').classList.contains('st-hint--hidden');
    key('Escape'); await wait(50);
    const closed = [stage.hidden, document.documentElement.classList.contains('st-open'), document.activeElement === $('#scrStart')];
    document.querySelectorAll('#scrPatterns .st-pattern')[8].click(); await wait(50);
    const direct = text('#scrHintName'); $('#scrClose').click();
    return [['60 Hz', S.refreshRate(steady).toFixed(2), '60.00'], ['144 Hz with dropped frames', Math.round(S.refreshRate(jittered)), 144],
      ['too few frames', S.refreshRate([16, 17]), 0], ['nearest rates', [S.nearestRate(59.94), S.nearestRate(143.2), S.nearestRate(119.6), S.nearestRate(97), S.nearestRate(93), S.nearestRate(0)], [60, 144, 120, 100, 93, 0]],
      ['aspect ratios', [S.aspectRatio(1920, 1080), S.aspectRatio(1440, 900), S.aspectRatio(2560, 1080), S.aspectRatio(1366, 768), S.aspectRatio(1080, 2400), S.aspectRatio(0, 5)], ['16:9', '16:10', '2.37:1', '1.78:1', '9:20', '']],
      ['gamuts', [S.gamutName({ rec2020: true, p3: true, srgb: true }), S.gamutName({ p3: true, srgb: true }), S.gamutName({ srgb: true }), S.gamutName({})], ['Rec. 2020', 'Display P3', 'sRGB', 'Not reported']],
      ['stats', Object.keys(stats), ['Screen', 'Pixel ratio', 'Screen in device pixels', 'Browser window', 'Aspect ratio', 'Refresh rate', 'Measured frame interval', 'Colour depth', 'Colour gamut', 'HDR', 'Orientation', 'Touch points']],
      ['screen size', stats['Screen'], screen.width + ' × ' + screen.height],
      ['patterns', [patterns.length, patterns[0], patterns[11], S.patterns.length], [12, 'Black', 'Moving block', 12]],
      ['opened', opened, [false, true, true, '1 / 12 · Black', true]], ['keys', [forward, wrapped, clicked], ['3 / 12 · Red', '12 / 12 · Moving block', '1 / 12 · Black']],
      ['hint toggled off', hint, true], ['closed', closed, [true, false, true]], ['open at a pattern', direct, '9 / 12 · Black and white levels'],
      ['closed again', $('#scrStage').hidden, true]];`);

  await check('mouse-test', `
    const M = window.ToolkitMouseTest;
    const pad = $('#moPad');
    const mouse = (type, button) => { const event = new MouseEvent(type, { button, bubbles: true, cancelable: true }); pad.dispatchEvent(event); return event.defaultPrevented; };
    const wheel = (deltaY, deltaX = 0) => { const event = new WheelEvent('wheel', { deltaY, deltaX, deltaMode: 1, bubbles: true, cancelable: true }); pad.dispatchEvent(event); return event.defaultPrevented; };
    const blocked = [mouse('mousedown', 0), mouse('contextmenu', 2)]; mouse('mouseup', 0);
    await wait(150);
    mouse('mousedown', 0); mouse('mouseup', 0); mouse('mousedown', 0); mouse('mouseup', 0);
    mouse('mousedown', 2); mouse('mouseup', 2); mouse('mousedown', 4); mouse('mouseup', 4);
    const row = (button) => [...$('#moButtons tr[data-row="' + button + '"]').cells].map((cell) => cell.textContent);
    const rows = [row(0).slice(0, 2), row(2), row(4).slice(0, 2), row(3)];
    const faults = [$('#moButtons tr[data-row="0"]').className, $('#moAlert').hidden, text('#moAlert').startsWith('Possible double-click fault: Left button, ')];
    const lit = [...document.querySelectorAll('#moSvg .gp-done')].map((part) => part.dataset.button).sort();
    set('#moThreshold', '30', 'change'); await wait(20);
    const relaxed = row(0)[2];
    const scroll = [wheel(3)]; await wait(150); wheel(3); wheel(-3);
    const wheelText = [text('#moWheel'), text('#moWheelInfo')];
    const log = [...$('#moLog').rows].map((tableRow) => tableRow.cells[1].textContent);
    click('#moReset'); await wait(20);
    const reset = [row(0), text('#moWheel'), text('#moWheelInfo'), $('#moAlert').hidden, document.querySelectorAll('#moSvg .gp-done').length];
    const times = Array.from({ length: 50 }, (_, index) => index * 1.0);
    const slow = Array.from({ length: 50 }, (_, index) => index * 8);
    return [['prevents browser actions', [...blocked, scroll[0]], [true, true, true]],
      ['button rows', rows, [['Left button', '3'], ['Right button', '1', '0', '-'], ['Forward button', '1'], ['Back button', '0', '0', '-']]],
      ['double-click fault', faults, ['mo-row--done mo-row--fault', false, true]], ['diagram', lit, ['0', '2', '4']],
      ['lower limit recounts', [relaxed, $('#moThreshold').value], ['1', '30']],
      ['wheel', wheelText, ['↑ 1 · ↓ 2', 'Wrong-way steps: 1']],
      ['log', [log[0], log[2], log.includes('Too fast: Left button'), log.includes('Pressed: Forward button')], ['Wheel ↑ 3 lines', 'Wheel ↓ 3 lines', true, true]],
      ['reset', reset, [['Left button', '0', '0', '-'], '↑ 0 · ↓ 0', 'Wrong-way steps: 0', true, 0]],
      ['names', [M.buttonName(0), M.buttonName(1), M.buttonName(3), M.buttonName(7)], ['Left button', 'Middle button (wheel)', 'Back button', 'Button 7']],
      ['polling', [Math.round(M.rateFromTimes(times)), Math.round(M.rateFromTimes(slow)), M.rateFromTimes([0, 1, 2])], [1000, 125, 0]],
      ['nearest polling', [M.nearestPollingRate(980), M.nearestPollingRate(470), M.nearestPollingRate(60), M.nearestPollingRate(7600)], [1000, 500, 60, 8000]],
      ['clicks per second', M.clicksPerSecond([100, 500, 900, 1200, 1600], 1650), 3],
      ['wheel directions', [M.wheelDirection(0, -3), M.wheelDirection(0, 120), M.wheelDirection(-40, 2), M.wheelDirection(15, 0), M.wheelDirection(0, 0)], ['up', 'down', 'left', 'right', null]],
      ['reversed', [M.isReversed('down', 'up', 40), M.isReversed('down', 'up', 150), M.isReversed('down', 'down', 10), M.isReversed(null, 'up', 5)], [true, false, false, false]]];`);

  await check('speaker-test', `
    const S = window.ToolkitSpeakerTest;
    const wav = new Uint8Array(S.encodeWav([new Float32Array([0, 0.5, -0.5, 1, -1, 1.5]), new Float32Array([0.25, -0.25, 0.001, -0.001, 0.75, -2])], 8000));
    const hex = [...wav].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    const tone = await S.renderTone({ frequency: 1000, type: 'sine', seconds: 1, channel: 'left', gainDb: -6 });
    const left = tone.getChannelData(0); const right = tone.getChannelData(1);
    let peak = 0; let sum = 0; let rightPeak = 0;
    for (let index = 4800; index < 43200; index += 1) { peak = Math.max(peak, Math.abs(left[index])); sum += left[index] * left[index]; rightPeak = Math.max(rightPeak, Math.abs(right[index])); }
    const both = await S.renderTone({ frequency: 440, type: 'square', seconds: 0.5, channel: 'both', gainDb: -20 });
    let squarePeak = 0; const bothLeft = both.getChannelData(0); const bothRight = both.getChannelData(1); let same = true;
    for (let index = 2400; index < 21600; index += 1) { squarePeak = Math.max(squarePeak, Math.abs(bothLeft[index])); if (bothLeft[index] !== bothRight[index]) same = false; }
    const idle = [text('#spTone'), text('#spNote'), $('#spFreqSlider').value, text('#spVolumeOut')];
    click('#spTone'); await wait(150);
    const playing = [text('#spTone'), $('#spLeftBox').classList.contains('sp-speaker--on'), $('#spRightBox').classList.contains('sp-speaker--on')];
    document.querySelector('[data-freq="1000"]').click(); set('#spChannel', 'right', 'change'); await wait(50);
    const changed = [$('#spFreq').value, $('#spFreqSlider').value, text('#spNote'), $('#spLeftBox').classList.contains('sp-speaker--on'), $('#spRightBox').classList.contains('sp-speaker--on')];
    click('#spAlternate'); await wait(250);
    const alternating = [text('#spTone'), text('#spAlternate'), $('#spLeftBox').classList.contains('sp-speaker--on'), $('#spRightBox').classList.contains('sp-speaker--on')];
    click('#spAlternate'); await wait(50);
    const stopped = [text('#spAlternate'), text('#spAnnounce'), document.querySelectorAll('.sp-speaker--on').length];
    set('#spFreq', '27.5'); $('#spFreq').dispatchEvent(new Event('change', { bubbles: true }));
    const low = [$('#spFreq').value, text('#spNote')];
    set('#spVolume', '-35'); const volume = text('#spVolumeOut');
    return [['16-bit stereo WAV (read back with Python wave)', hex, '524946463c00000057415645666d74201000000001000200401f0000007d000004001000646174611800000000000020004000e000c02100ff7fdfff0080ff5fff7f0080'],
      ['1 kHz sine at -6 dBFS on the left', [tone.numberOfChannels, tone.length, tone.sampleRate, peak.toFixed(3), Math.sqrt(sum / 38400).toFixed(3), rightPeak], [2, 48000, 48000, '0.501', '0.354', 0]],
      ['square at -20 dBFS on both', [squarePeak > 0.09 && squarePeak < 0.13, same], [true, true]],
      ['gain', [S.dbToGain(0), S.dbToGain(-20).toFixed(4), S.dbToGain(-6).toFixed(4)], [1, '0.1000', '0.5012']],
      ['notes', [S.noteName(440), S.noteName(1000), S.noteName(261.63), S.noteName(27.5), S.noteName(0)], [{ note: 'A4', cents: 0 }, { note: 'B5', cents: 21 }, { note: 'C4', cents: 0 }, { note: 'A0', cents: 0 }, null]],
      ['log slider', [S.frequencyToSlider(20), S.frequencyToSlider(20000), S.frequencyToSlider(632.46), Math.round(S.sliderToFrequency(500)), S.frequencyToSlider(5), S.frequencyToSlider(99999)], [0, 1000, 500, 632, 0, 1000]],
      ['sweep', [S.sweepFrequency(20, 20000, 10, 0), S.sweepFrequency(20, 20000, 10, 5).toFixed(2), S.sweepFrequency(20, 20000, 10, 99)], [20, '632.46', 20000]],
      ['clamp', [S.clampFrequency(5), S.clampFrequency(30000), S.clampFrequency(NaN)], [20, 20000, 440]],
      ['idle', idle, ['Play tone', 'A4', '447', '-20 dB']], ['playing', playing, ['Stop', true, true]],
      ['changed while playing', changed, ['1000', '566', 'B5 +21 cents', false, true]],
      ['one sound at a time', alternating, ['Play tone', 'Stop', true, false]], ['stopped', stopped, ['Play left, then right', 'Sound stopped.', 0]],
      ['low A', low, ['27.5', 'A0']], ['volume', volume, '-35 dB']];`);

  await check('keyboard-test', `
    const K = window.ToolkitKeyboardTest;
    const area = $('#kbArea');
    area.focus();
    const key = (type, code, name, extra = {}) => area.dispatchEvent(new KeyboardEvent(type, { code, key: name, bubbles: true, cancelable: true, ...extra }));
    $('#kbForm').value = 'ansi'; $('#kbForm').dispatchEvent(new Event('change'));
    const total = text('#kbTested');
    key('keydown', 'KeyA', 'a');
    const lit = $('[data-code="KeyA"]').classList.contains('kb-key--on');
    key('keydown', 'KeyS', 's'); key('keydown', 'KeyD', 'd');
    const held = [text('#kbHeld'), text('#kbHeldSub')];
    key('keyup', 'KeyA', 'a'); key('keyup', 'KeyS', 's'); key('keyup', 'KeyD', 'd');
    const released = [$('[data-code="KeyA"]').classList.contains('kb-key--on'), $('[data-code="KeyA"]').classList.contains('kb-key--done'), text('#kbHeldSub'), text('#kbTested')];
    await wait(60);
    key('keydown', 'KeyA', 'a'); key('keyup', 'KeyA', 'a');
    const calm = $('#kbAlert').hidden;
    key('keydown', 'KeyA', 'a'); key('keyup', 'KeyA', 'a');
    const chatter = [$('#kbAlert').hidden, text('#kbAlert').startsWith('Possible key chatter: A (KeyA), '), $('[data-code="KeyA"]').classList.contains('kb-key--fault')];
    key('keydown', 'KeyF', 'f'); await wait(40);
    for (let n = 0; n < 4; n += 1) { key('keydown', 'KeyF', 'f', { repeat: true }); await wait(30); }
    key('keyup', 'KeyF', 'f');
    const repeat = [/^\\d+(\\.\\d)? per second$/.test(text('#kbRepeat')), /^Delay: \\d+ ms$/.test(text('#kbRepeatSub')), text('#kbHeld')];
    key('keydown', 'Quote', 'i'); key('keyup', 'Quote', 'i');
    const learned = $('[data-code="Quote"]').textContent;
    key('keydown', 'IntlBackslash', '<'); key('keyup', 'IntlBackslash', '<');
    const iso = [$('#kbForm').value, $('[data-code="IntlBackslash"]')?.classList.contains('kb-key--done'), $('[data-code="Quote"]').textContent, text('#kbTested')];
    key('keydown', 'F13', 'F13'); key('keyup', 'F13', 'F13');
    const other = [$('#kbOtherWrap').hidden, text('#kbOther')];
    const log = [...$('#kbLog').rows].slice(0, 2).map((row) => row.cells[1].textContent);
    key('keydown', 'Escape', 'Escape'); key('keyup', 'Escape', 'Escape');
    const stayed = document.activeElement === area;
    key('keydown', 'Escape', 'Escape');
    const left = document.activeElement === $('#kbForm');
    $('#kbSize').value = 'tkl'; $('#kbSize').dispatchEvent(new Event('change'));
    const tkl = [text('#kbTested'), Boolean($('[data-code="Numpad5"]'))];
    click('#kbReset');
    const reset = [text('#kbTested'), $('#kbLogWrap').hidden, $('#kbAlert').hidden, $('#kbOtherWrap').hidden];
    const overlap = (board) => {
      const keys = board.keys;
      for (let i = 0; i < keys.length; i += 1) for (let j = i + 1; j < keys.length; j += 1) {
        const a = keys[i]; const b = keys[j];
        if (a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9) return a.code + '/' + b.code;
      }
      return keys.every((k) => k.x >= 0 && k.y >= 0 && k.x + k.w <= board.width + 1e-9 && k.y + k.h <= board.height + 1e-9) ? '' : 'outside';
    };
    const codes = (form, size) => new Set(K.layout(form, size).keys.map((k) => k.code)).size;
    return [['empty board', total, '0 / 104'], ['held key lit', lit, true], ['three held', held, ['3', 'Held now: 3']],
      ['released', released, [false, true, 'Held now: 0', '3 / 104']], ['a calm second press', calm, true],
      ['chatter', chatter, [false, true, true]], ['key repeat', repeat, [true, true, '3']],
      ['label learned from the key', learned, 'I'], ['ISO key switches the layout', iso, ['iso', true, 'I', '6 / 105']],
      ['key not on the board', other, [false, 'F13']], ['log', log, ['Released: F13', 'Pressed: F13']],
      ['one Esc is a key', stayed, true], ['two Esc leave', left, true], ['tenkeyless', tkl, ['7 / 88', false]],
      ['reset', reset, ['0 / 88', true, true, true]],
      ['key counts', [K.layout('ansi', 'full').keys.length, K.layout('ansi', 'tkl').keys.length, K.layout('iso', 'full').keys.length, K.layout('iso', 'tkl').keys.length], [104, 87, 105, 88]],
      ['unique codes', [codes('ansi', 'full'), codes('iso', 'full')], [104, 105]],
      ['no overlaps', [overlap(K.layout('ansi', 'full')), overlap(K.layout('iso', 'full')), overlap(K.layout('ansi', 'tkl'))], ['', '', '']],
      ['Mac labels', K.layout('ansi', 'full', 'mac').keys.filter((k) => /^(Meta|Alt)Left$/.test(k.code)).map((k) => k.label), ['⌘', '⌥']],
      ['default layout', [K.defaultForm('tr-TR'), K.defaultForm('en-US'), K.defaultForm('en-GB'), K.defaultForm('de'), K.defaultForm('ja-JP'), K.defaultForm('pt-BR')], ['iso', 'ansi', 'iso', 'iso', 'ansi', 'iso']],
      ['labels', [K.keyLabel('ı', 'tr'), K.keyLabel('i', 'tr'), K.keyLabel('ß', 'de'), K.keyLabel('Dead'), K.keyLabel(' '), K.keyLabel('ö')], ['I', 'İ', 'ß', '', '', 'Ö']],
      ['repeat stats', K.repeatStats([500, 520], [33, 34, 33, 5000]), { delay: 510, rate: 1000 / 33 }]];`);

  await check('touch-test', `
    const T = window.ToolkitTouchTest;
    const stage = $('#tsStage');
    const box = stage.getBoundingClientRect();
    const fire = (type, id, x, y, extra = {}) => stage.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true, width: 20, height: 24, pressure: 0.5, ...extra }));
    const idle = [$('#tsPlaceholder').hidden, text('#tsNow'), text('#tsCoverage')];
    fire('pointerdown', 1, 50, 50); fire('pointerdown', 2, 150, 80); fire('pointerdown', 3, 250, 120);
    const three = [text('#tsNow'), text('#tsMost'), $('#tsPlaceholder').hidden];
    fire('pointerup', 3, 250, 120);
    const two = [text('#tsNow'), text('#tsMost')];
    await wait(150);
    const stats = Object.fromEntries([...document.querySelectorAll('#tsStats .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    fire('pointerup', 1, 50, 50); fire('pointerup', 2, 150, 80);
    const grid = document.querySelector('input[name="tsMode"][value="grid"]');
    grid.checked = true; grid.dispatchEvent(new Event('change', { bubbles: true }));
    click('#tsClear');
    const { cols, rows } = T.gridSize(box.width, box.height);
    const middle = box.height / 2;
    fire('pointerdown', 4, 1, middle); fire('pointermove', 4, box.width - 1, middle); fire('pointerup', 4, box.width - 1, middle);
    const row = [text('#tsCoverageSub'), text('#tsCoverage')];
    fire('pointerdown', 9, 10, 10, { pointerType: 'pen', pressure: 0.75, tiltX: 10, tiltY: -5, width: 1, height: 1 });
    await wait(150);
    const pen = Object.fromEntries([...document.querySelectorAll('#tsStats .dt-stat')].map((group) => [group.firstChild.textContent, group.lastChild.textContent]));
    fire('pointerup', 9, 10, 10, { pointerType: 'pen' });
    click('#tsClear');
    const cleared = [text('#tsCoverage'), text('#tsNow')];
    return [['idle', idle, [false, '0', '0%']], ['three fingers', three, ['3', 'Most at once: 3', true]], ['one lifted', two, ['2', 'Most at once: 3']],
      ['finger details', [stats['Last input'], stats['Pressure'], stats['Contact size'], stats['Tilt']], ['Finger', '50%', '20 × 24 px', '-']],
      ['a swipe fills one row', row, [cols + ' / ' + (cols * rows) + ' cells', Math.round(100 / rows) + '%']],
      ['pen', [pen['Last input'], pen['Pressure'], pen['Tilt'], pen['Contact size']], ['Pen', '75%', 'X 10° · Y -5°', 'Not reported']],
      ['cleared', cleared, ['0%', '0']],
      ['device supports', text('#tsSupported'), String(navigator.maxTouchPoints || 0)],
      ['grid size', [T.gridSize(480, 320), T.gridSize(100, 100)], [{ cols: 10, rows: 7 }, { cols: 4, rows: 4 }]],
      ['cell index', [T.cellIndex(0, 0, 480, 320, 10, 7), T.cellIndex(479, 319, 480, 320, 10, 7), T.cellIndex(480, 320, 480, 320, 10, 7), T.cellIndex(-1, 5, 480, 320, 10, 7), T.cellIndex(250, 100, 480, 320, 10, 7)], [0, 69, 69, -1, 25]],
      ['cells along a stroke', [T.cellsAlong(0, 10, 479, 10, 480, 320, 10, 7).length, T.cellsAlong(5, 5, 475, 315, 480, 320, 10, 7).includes(69), T.cellsAlong(5, 5, 5, 5, 480, 320, 10, 7)], [10, true, [0]]],
      ['report rate', [Math.round(T.rateFromTimes(Array.from({ length: 30 }, (_, i) => i * 1000 / 120))), T.rateFromTimes([0, 8, 16])], [120, 0]]];`);

  await check('device-info', `
    const D = window.ToolkitDeviceInfo;
    for (let n = 0; n < 40 && $('#diCopy').disabled; n += 1) await wait(100);
    const sections = [...document.querySelectorAll('.di-section h2')].map((heading) => heading.textContent);
    const value = (label) => [...document.querySelectorAll('#diSections .dt-stat')].find((group) => group.firstChild.textContent === label)?.lastChild.textContent;
    const pending = [...document.querySelectorAll('#diSections dd')].filter((item) => item.textContent === 'Checking…').length;
    let copied = '';
    const copy = window.copyToClipboard;
    window.copyToClipboard = (body) => { copied = body; };
    click('#diCopy');
    window.copyToClipboard = copy;
    return [['sections', sections, ['Browser', 'System', 'Display', 'Graphics', 'Storage', 'Network', 'Video formats it can play', 'Audio formats it can play', 'Image formats it can show', 'Formats it can record', 'Web features']],
      ['every answer arrived', [pending, $('#diCopy').disabled, $('#diDownload').disabled], [0, false, false]],
      ['user agent', value('User agent') === navigator.userAgent, true],
      ['formats every browser has', [value('WebP'), value('WAV'), value('Web Workers'), value('WebAssembly')], ['Yes', 'Yes', 'Yes', 'Yes']],
      ['yes and no marked', [document.querySelector('#diSections .di-yes') !== null, [...document.querySelectorAll('#diSections .di-yes dd')].every((item) => item.textContent.startsWith('Yes'))], [true, true]],
      ['report', [copied.startsWith('Device report · '), copied.includes('\\nBrowser\\n  Browser: '), copied.includes('\\n  WebP: Yes\\n')], [true, true, true]],
      ['Chrome on Windows', D.parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'), { browser: 'Chrome', version: '131.0.0.0', engine: 'Blink', os: 'Windows 10 or 11' }],
      ['Edge', D.parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86'), { browser: 'Edge', version: '131.0.2903.86', engine: 'Blink', os: 'Windows 10 or 11' }],
      ['Firefox on Linux', D.parseUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'), { browser: 'Firefox', version: '133.0', engine: 'Gecko', os: 'Linux' }],
      ['Safari on iPhone', D.parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'), { browser: 'Safari', version: '18.1', engine: 'WebKit', os: 'iOS 18.1' }],
      ['Chrome on iPhone is WebKit', D.parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'), { browser: 'Chrome', version: '131.0.6778.73', engine: 'WebKit', os: 'iOS 17.4' }],
      ['Samsung Internet', D.parseUserAgent('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36'), { browser: 'Samsung Internet', version: '26.0', engine: 'Blink', os: 'Android 14' }],
      ['Safari on a Mac', D.parseUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'), { browser: 'Safari', version: '18.1', engine: 'WebKit', os: 'macOS' }],
      ['unknown', D.parseUserAgent('curl/8.5.0'), { browser: '', version: '', engine: '', os: '' }],
      ['Windows from client hints', [D.windowsName('15.0.0'), D.windowsName('13.0.0'), D.windowsName('10.0.0'), D.windowsName('0.3.0'), D.windowsName('')], ['Windows 11', 'Windows 11', 'Windows 10', 'Windows 7, 8 or 8.1', 'Windows']],
      ['bytes', [D.formatBytes(0), D.formatBytes(1536), D.formatBytes(10 * 1024 ** 3), D.formatBytes(300 * 1024 ** 2), D.formatBytes(-1)], ['0 B', '1.5 KB', '10 GB', '300 MB', '']],
      ['report text', D.reportText([{ name: 'A', items: [['x', '1'], ['y', '2']] }, { name: 'B', items: [] }], 'T'), 'T\\n\\nA\\n  x: 1\\n  y: 2\\n\\nB\\n']];`);

  await check('screen-recorder', `
    const R = window.ToolkitScreenRecorder;
    const idle = [$('#srStart').disabled, $('#srPause').hidden, $('#srStop').hidden, text('#srState')];
    const vp8 = [...$('#srFormat').options].some((option) => option.value === 'vp8');
    // A canvas with a tone stands in for the shared screen.
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext('2d'); let frame = 0;
    const paint = setInterval(() => { frame += 1; ctx.fillStyle = 'hsl(' + (frame * 7 % 360) + ' 70% 50%)'; ctx.fillRect(0, 0, 320, 180); }, 30);
    const audio = new AudioContext(); const tone = audio.createOscillator(); const sink = audio.createMediaStreamDestination(); tone.connect(sink); tone.start();
    let asked = null; let shared = null;
    navigator.mediaDevices.getDisplayMedia = async () => { const error = new Error('denied'); error.name = 'NotAllowedError'; throw error; };
    set('#srCountdown', false, 'change');
    click('#srStart'); await wait(100);
    const denied = [text('#srError'), $('#srStart').hidden];
    navigator.mediaDevices.getDisplayMedia = async (constraints) => { asked = constraints; shared = new MediaStream([...canvas.captureStream(30).getVideoTracks(), sink.stream.getAudioTracks()[0].clone()]); return shared; };
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    set('#srFormat', 'vp8', 'change');
    click('#srStart'); await wait(1300);
    const live = [$('#srStart').hidden, $('#srPause').hidden, $('#srStop').hidden, text('#srState'), text('#srTime'), $('#srError').hidden, $('#srFormat').disabled];
    click('#srPause'); await wait(50);
    const paused = [text('#srState'), text('#srPause')];
    await wait(400);
    click('#srPause'); await wait(500);
    click('#srStop');
    for (let n = 0; n < 40 && !$('.sr-take'); n += 1) await wait(100);
    const take = blobs[blobs.length - 1];
    const stated = take ? R.readWebmDuration(await take.arrayBuffer()) : null;
    const video = $('.sr-take__video');
    await new Promise((resolve) => { if (video.readyState >= 1) resolve(); video.onloadedmetadata = resolve; video.onerror = resolve; setTimeout(resolve, 3000); });
    const saved = [text('#srState'), $('#srStart').hidden, shared.getVideoTracks()[0].readyState, take?.type.split(';')[0], text('.sr-take__meta').startsWith('Recording 1 · 0:01 · '), text('.sr-take__meta').includes('WebM, VP8 · 320 × 180')];
    // The browser's own Stop sharing button ends the track, and with it the recording.
    click('#srStart'); await wait(800);
    shared.getVideoTracks()[0].stop();
    for (let n = 0; n < 40 && document.querySelectorAll('.sr-take').length < 2; n += 1) await wait(100);
    const ended = [document.querySelectorAll('.sr-take').length, $('#srStart').hidden, text('.sr-take__meta').startsWith('Recording 2 · ')];
    document.querySelector('.sr-take .btn--ghost').click();
    const deleted = [document.querySelectorAll('.sr-take').length, $('#srTakesBox').hidden];
    // Sound and microphone together: the mixer is made on the click, before the sharing prompt, and runs.
    const RealContext = window.AudioContext; const made = []; let madeBeforePrompt = -1;
    window.AudioContext = class extends RealContext { constructor(...args) { super(...args); made.push(this); } };
    const voice = audio.createOscillator(); voice.frequency.value = 660; const voiceSink = audio.createMediaStreamDestination(); voice.connect(voiceSink); voice.start();
    navigator.mediaDevices.getDisplayMedia = async () => { madeBeforePrompt = made.length; await wait(50); shared = new MediaStream([...canvas.captureStream(30).getVideoTracks(), sink.stream.getAudioTracks()[0].clone()]); return shared; };
    const getUserMedia = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = async () => new MediaStream([voiceSink.stream.getAudioTracks()[0].clone()]);
    set('#srMic', true, 'change');
    click('#srStart'); await wait(1200);
    const mixerState = made[0]?.state;
    click('#srStop');
    for (let n = 0; n < 40 && document.querySelectorAll('.sr-take').length < 2; n += 1) await wait(100);
    const mixedTake = blobs[blobs.length - 1];
    let loudest = 0;
    try { const decoded = await audio.decodeAudioData(await mixedTake.arrayBuffer()); for (const sample of decoded.getChannelData(0)) loudest = Math.max(loudest, Math.abs(sample)); } catch { loudest = -1; }
    const mixed = [made.length, madeBeforePrompt, mixerState, loudest > 0.05, made[0]?.state, document.querySelector('.sr-take__warning') === null];
    window.AudioContext = RealContext; navigator.mediaDevices.getUserMedia = getUserMedia; set('#srMic', false, 'change'); voice.stop();
    // An MP4 take, where the browser records MP4 (Chromium; Firefox does not).
    const mp4Option = [...$('#srFormat').options].find((option) => option.value.startsWith('mp4'));
    let mp4Take = true;
    if (mp4Option) {
      set('#srFormat', mp4Option.value, 'change');
      click('#srStart'); await wait(1500); click('#srStop');
      for (let n = 0; n < 40 && document.querySelectorAll('.sr-take').length < 3; n += 1) await wait(100);
      const mp4Video = $('.sr-take__video');
      await new Promise((resolve) => { if (mp4Video.readyState >= 1) resolve(); mp4Video.onloadedmetadata = resolve; mp4Video.onerror = resolve; setTimeout(resolve, 3000); });
      const mp4Bytes = new Uint8Array(await blobs[blobs.length - 1].arrayBuffer());
      const mp4Moov = window.ToolkitMp4.boxes(mp4Bytes).find((box) => box.kind === 'moov');
      const mp4Movie = window.ToolkitMp4.movieHeader(mp4Bytes.subarray(mp4Moov.start, mp4Moov.end));
      mp4Take = Number.isFinite(mp4Video.duration) && mp4Video.duration > 1.2 && $('.sr-take__warning') === null && mp4Movie.extends > 1.2;
      set('#srFormat', 'vp8', 'change');
    }
    // The Opus note shows only beside MP4 with Opus sound.
    const opusOption = document.createElement('option'); opusOption.value = 'mp4-opus'; $('#srFormat').append(opusOption);
    set('#srFormat', 'mp4-opus', 'change');
    const opusNote = [$('#srFormatNote').hidden, text('#srFormatNote').startsWith('This browser records MP4 sound as Opus')];
    set('#srFormat', 'vp8', 'change'); opusOption.remove();
    const opusNoteGone = $('#srFormatNote').hidden;
    clearInterval(paint); tone.stop(); audio.close(); URL.createObjectURL = create;
    // A real Chrome MP4: Firefox showed it as 0.05 s; fixed, it lasts 2.5 s in every browser and can be sought.
    const M = window.ToolkitMp4;
    const chrome = Uint8Array.from(atob('${CHROME_MP4}'), (c) => c.charCodeAt(0));
    const playMp4 = async (blob) => {
      const video = document.createElement('video'); video.muted = true; video.src = URL.createObjectURL(blob);
      await new Promise((resolve) => { video.onloadedmetadata = resolve; video.onerror = resolve; setTimeout(resolve, 4000); });
      const duration = video.duration;
      let sought = -1;
      video.currentTime = 2;
      await new Promise((resolve) => { video.onseeked = () => { sought = video.currentTime; resolve(); }; setTimeout(resolve, 3000); });
      URL.revokeObjectURL(video.src);
      return [Math.round(duration * 100) / 100, sought];
    };
    const fixedChrome = await M.fixFragmentedBlob(new Blob([chrome], { type: 'video/mp4' }), 1);
    const fixedBytes = new Uint8Array(await fixedChrome.blob.arrayBuffer());
    const played = await playMp4(fixedChrome.blob);
    const durationsOf = (bytes) => {
      const moov = M.boxes(bytes).find((box) => box.kind === 'moov'); const data = bytes.subarray(moov.start, moov.end);
      return M.boxes(data).filter((box) => box.kind === 'trak').map((trak) => { const mdhd = M.childBox(data, M.childBox(data, trak, 'mdia'), 'mdhd'); return new DataView(data.buffer, data.byteOffset + mdhd.start + 24, 8).getBigUint64(0) > 0n; });
    };
    const chromeMoov = (bytes) => { const moov = M.boxes(bytes).find((box) => box.kind === 'moov'); return bytes.subarray(moov.start, moov.end); };
    const tailOf = (bytes) => bytes.subarray(Math.max(0, bytes.length - 4194304));
    const movie = M.movieHeader(chromeMoov(fixedBytes));
    // The same patch is held back where moving bytes would break the file.
    const absolute = chrome.slice(); { const moof = M.boxes(absolute).find((box) => box.kind === 'moof'); const traf = M.childBox(absolute, moof, 'traf'); const tfhd = M.childBox(absolute, traf, 'tfhd'); absolute[tfhd.start + 3] |= 1; }
    const withIndex = new Uint8Array([...chrome, 0, 0, 0, 16, 0x6d, 0x66, 0x72, 0x6f, 0, 0, 0, 0, 0, 0, 0, 16]);
    const plain = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0, 0, 0, 8, 0x6d, 0x64, 0x61, 0x74]);
    const guards = [M.patchFragmented(absolute, 2.5, tailOf(absolute)), M.patchFragmented(withIndex, 2.5, tailOf(withIndex)), M.patchFragmented(plain, 2.5, plain), M.patchFragmented(new Uint8Array(64).fill(7), 2.5, null), M.patchFragmented(fixedBytes, 2.5, tailOf(fixedBytes))];
    const guarded = guards.map((result, index) => [result.status, result.bytes.length - [absolute, withIndex, plain, { length: 64 }, fixedBytes][index].length]);
    // A minimal WebM: EBML header, Segment of unknown size, Info with a time scale, one empty Cluster.
    const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x81, 0x77];
    const info = [0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40];
    const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x83, 0xe7, 0x81, 0x00];
    const webm = (segmentSize, extra = []) => new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, ...segmentSize, ...info, ...extra, ...cluster]).buffer;
    const unknown = webm([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    const patched = R.fixWebmDuration(unknown, 1234);
    const known = webm([0x80 | (info.length + cluster.length)]);
    const knownPatched = new Uint8Array(R.fixWebmDuration(known, 2500));
    const withCues = webm([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0x1c, 0x53, 0xbb, 0x6b, 0x80]);
    const withSeekHead = webm([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0x11, 0x4d, 0x9b, 0x74, 0x80]);
    const once = R.fixWebmDuration(unknown, 1000);
    // Video data that happens to hold the Cues and SeekHead IDs: a SimpleBlock in a Cluster.
    const payload = [0x81, 0x00, 0x00, 0x80, 0x1c, 0x53, 0xbb, 0x6b, 0x11, 0x4d, 0x9b, 0x74, 0x42];
    const blockCluster = [0x1f, 0x43, 0xb6, 0x75, 0x80 | (payload.length + 2), 0xa3, 0x80 | payload.length, ...payload];
    const lookalike = new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...info, ...blockCluster]).buffer;
    // An element of unknown size before the first Cluster leaves the file alone.
    const unsure = webm([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0x16, 0x54, 0xae, 0x6b, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    // A 6 MB recording is patched from its first bytes only; the rest is the old file, not a copy.
    const big = new Uint8Array(6 * 1048576); big.fill(0x1c); for (let i = 0; i < big.length; i += 4) big.set([0x1c, 0x53, 0xbb, 0x6b], i);
    const size8 = (value) => [0x01, 0, 0, 0, (value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    const bigCluster = [0x1f, 0x43, 0xb6, 0x75, ...size8(big.length + 9), 0xa3, ...size8(big.length)];
    const recording = new Blob([new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...info, ...bigCluster]), big], { type: 'video/webm' });
    const reads = []; const read = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { reads.push(this.size); return read.call(this); };
    let fixedBig; let fixedOnce;
    try { fixedBig = await R.fixWebmBlob(recording, 61000); fixedOnce = await R.fixWebmBlob(new Blob([once]), 5000); } finally { Blob.prototype.arrayBuffer = read; }
    const bigBytes = new Uint8Array(await fixedBig.blob.arrayBuffer());
    const sameTail = bigBytes.length === recording.size + 18 && bigBytes.subarray(bigBytes.length - big.length).every((byte, i) => byte === big[i]);
    return [['idle', idle, [false, true, true, 'Ready']], ['WebM VP8 offered', vp8, true],
      ['sharing cancelled', denied, ['Screen sharing was cancelled or is blocked. Press Start recording and choose what to share.', false]],
      ['asked for', [asked?.video, asked?.audio], [{ frameRate: { ideal: 30, max: 30 } }, true]],
      ['recording', live, [true, false, false, 'Recording…', '0:01', true, true]], ['paused', paused, ['Paused', 'Resume']],
      ['saved', saved, ['Saved', false, 'ended', 'video/webm', true, true]],
      ['sound and microphone mixed', mixed, [1, 1, 'running', true, 'closed', true]],
      ['an MP4 take plays with its length', mp4Take, true], ['Opus note beside MP4 with Opus only', [opusNote, opusNoteGone], [[false, true], true]],
      ['a Chrome MP4 fixed: durations zero, mehd added', [fixedChrome.status, fixedBytes.length - chrome.length, durationsOf(chrome), durationsOf(fixedBytes), Math.round(movie.extends * 1000), Math.round(M.fragmentEnd(chromeMoov(fixedBytes), tailOf(fixedBytes)) * 1000)], ['written', 20, [true, true], [false, false], 2512, 2512]],
      ['the fixed MP4 plays 2.5 s and seeks', played, [2.51, 2]],
      ['held back where bytes would move, or nothing to do', guarded, [['written', 0], ['written', 0], ['plain', 0], ['unreadable', 0], ['present', 0]]],
      ['duration written', stated > 1300 && stated < 2600, true], ['seekable in the browser', Number.isFinite(video.duration) && video.duration > 1.2, true],
      ['Stop sharing ends it', ended, [2, false, true]], ['deleted', deleted, [1, false]],
      ['duration added', [R.readWebmDuration(unknown), R.readWebmDuration(patched), patched.byteLength - unknown.byteLength], [null, 1234, 18]],
      ['known Segment size grows', [R.readWebmDuration(knownPatched.buffer), knownPatched[13], knownPatched.slice(14, 21).reduce((sum, byte) => sum * 256 + byte, 0)], [2500, 0x01, info.length + cluster.length + 18]],
      ['an index stops it', [R.fixWebmDuration(withCues, 1000) === withCues, R.fixWebmDuration(withSeekHead, 1000) === withSeekHead], [true, true]], ['a stated duration is kept', R.readWebmDuration(R.fixWebmDuration(once, 5000)), 1000],
      ['index IDs inside the video data do not stop it', [R.readWebmDuration(R.fixWebmDuration(lookalike, 4321)), R.fixWebmDuration(lookalike, 4321).byteLength - lookalike.byteLength], [4321, 18]],
      ['an unknown size before the first Cluster stops it', R.fixWebmDuration(unsure, 1000) === unsure, true],
      ['a long recording is patched from its start', [fixedBig.status, R.readWebmDuration(await fixedBig.blob.slice(0, 4096).arrayBuffer()), sameTail, Math.max(...reads) <= 65536, fixedBig.blob.type], ['written', 61000, true, true, 'video/webm']],
      ['a stated duration is reported', fixedOnce.status, 'present'],
      ['formats', R.pickFormats((type) => type === 'video/webm;codecs=vp8' || type === 'video/mp4').map((format) => format.id + ' ' + format.type), ['vp8 video/webm;codecs=vp8', 'mp4-any video/mp4']],
      ['MP4 with AAC comes first', R.pickFormats(() => true).map((format) => format.label), ['MP4, H.264 + AAC', 'WebM, VP9', 'WebM, VP8', 'WebM, AV1']],
      ['MP4 with Opus comes after WebM', R.pickFormats((type) => !type.includes('mp4a') && !type.includes('av01') && !type.includes('av1')).map((format) => format.label), ['WebM, VP9', 'WebM, VP8', 'MP4, H.264 + Opus']],
      ['clock', [R.formatClock(0), R.formatClock(75500), R.formatClock(3723000)], ['0:00', '1:15', '1:02:03']],
      ['file name', R.fileName(new Date(2026, 11, 9, 14, 5, 9), 'webm'), 'screen-recording-2026-12-09-14-05-09.webm'],
      ['blocked by the system', R.errorMessage({ name: 'NotReadableError' }), { includes: 'allow screen recording for the browser' }]];`);

  await check('audio-trimmer', `
    const A = window.ToolkitAudioTrimmer;
    const rate = 22050; const length = rate * 3;
    const left = new Float32Array(length); const right = new Float32Array(length);
    for (let i = rate; i < rate * 2; i += 1) { left[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / rate); right[i] = -left[i]; }
    const wav = A.encodeWav([left, right], rate, 16);
    const files = new DataTransfer(); files.items.add(new File([wav], 'tone.wav', { type: 'audio/wav' }));
    $('#atFile').files = files.files; $('#atFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 40 && $('#atEditor').hidden; n += 1) await wait(100);
    await wait(100);
    const loaded = [text('#atSource'), value('#atStart'), value('#atEnd'), text('#atResult'), text('#atSize')];
    click('#atSilence');
    const silence = [value('#atStart'), value('#atEnd'), text('#atLength')];
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; let name = ''; HTMLAnchorElement.prototype.click = function () { name = this.download; };
    // Saving is done in parts, so wait for the file.
    const savedFile = async (count) => { for (let n = 0; n < 100 && blobs.length < count; n += 1) await wait(50); };
    set('#atFadeIn', '100', 'change');
    click('#atDownload'); await savedFile(1);
    const out = new DataView(await blobs[0].arrayBuffer());
    const saved = [name, out.getUint32(24, true), out.getUint16(22, true), (out.byteLength - 44) / 4, out.getInt16(44, true)];
    set('#atDepth', '24', 'change'); set('#atMono', true, 'change');
    const size = text('#atSize');
    click('#atDownload'); await savedFile(2);
    const mono = new DataView(await blobs[1].arrayBuffer());
    const mono24 = [mono.getUint16(22, true), mono.getUint16(34, true), mono.byteLength];
    set('#atMono', false, 'change'); set('#atDepth', '16', 'change');
    $('#atStart').value = '1,5'; $('#atStart').dispatchEvent(new Event('change'));
    set('#atMode', 'remove', 'change');
    const removed = [text('#atLength'), text('#atResult'), $('.at-selection').classList.contains('at-selection--remove')];
    $('#atEnd').value = 'soon'; $('#atEnd').dispatchEvent(new Event('change'));
    const invalid = [$('#atEnd').classList.contains('is-invalid'), text('#atLength')];
    const handle = $('#atHandleStart'); handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    const keyed = [handle.getAttribute('aria-valuetext'), value('#atStart')];
    click('#atSample'); await wait(100);
    const sample = [text('#atSource'), value('#atMode'), value('#atEnd')];
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    const chars = (value) => [...value].map((c) => c.charCodeAt(0));
    const reader = (bytes) => async (start, length) => bytes.subarray(start, start + length);
    const guess = async (list) => { const bytes = list instanceof Uint8Array ? list : new Uint8Array(list); const found = await A.estimateLength(reader(bytes), bytes.length); return found && { seconds: Math.round(found.seconds * 1000) / 1000, channels: found.channels, rate: found.rate }; };
    const le = (value, size) => Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) % 256);
    const be = (value, size) => le(value, size).reverse();
    // An hour of stereo FLAC at 44.1 kHz, as far as its header says.
    const hourFlac = [...chars('fLaC'), 0x80, 0, 0, 34, 0x10, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0, ...be(3600 * 44100, 4), ...new Array(16).fill(0)];
    const frame = (head, length) => [...head, ...new Array(length - head.length).fill(0)];
    const cbr = new Array(20).fill(0).flatMap(() => frame([0xff, 0xfb, 0x90, 0x00], 417));
    const xing = [...chars('ID3'), 3, 0, 0, 0, 0, 0, 100, ...new Array(100).fill(0), ...frame([0xff, 0xfb, 0x90, 0x00, ...new Array(32).fill(0), ...chars('Xing'), 0, 0, 0, 1, ...be(3000, 4)], 417), ...frame([0xff, 0xfb, 0x90, 0x00], 417)];
    const oggPage = (type, granule, segment) => [...chars('OggS'), 0, type, ...le(granule, 8), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, segment.length, ...segment];
    const opus = [...oggPage(2, 0, [...chars('OpusHead'), 1, 2, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0]), ...new Array(500).fill(7), ...oggPage(4, 48000 * 90, [0])];
    const box = (kind, body) => [...be(8 + body.length, 4), ...chars(kind), ...body];
    const mvhd = box('mvhd', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...be(1000, 4), ...be(125500, 4), ...new Array(80).fill(0)]);
    const movie = [...box('ftyp', [...chars('isom'), 0, 0, 2, 0]), ...box('mdat', new Array(3000).fill(1)), ...box('moov', mvhd)];
    const float64 = (value) => { const out = new Uint8Array(8); new DataView(out.buffer).setFloat64(0, value); return [...out]; };
    const ebmlHead = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x81, 0x77, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
    const webmTimed = [...ebmlHead, 0x15, 0x49, 0xa9, 0x66, 0x92, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x44, 0x89, 0x88, ...float64(61000), 0x1f, 0x43, 0xb6, 0x75, 0x80];
    const webmOpen = [...ebmlHead, 0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x1f, 0x43, 0xb6, 0x75, 0x80];
    const aiff = [...chars('FORM'), ...be(46, 4), ...chars('AIFF'), ...chars('COMM'), ...be(18, 4), 0, 1, ...be(88200, 4), 0, 16, 0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0, ...chars('SSND'), ...be(8, 4), 0, 0, 0, 0, 0, 0, 0, 0];
    // Fragmented MP4, as MediaRecorder in Chrome writes it: mvhd says 0, the length is where the last fragment ends.
    const full = (kind, version, body) => box(kind, [version, 0, 0, 0, ...body]);
    const trak = box('trak', [...full('tkhd', 0, [...new Array(8).fill(0), ...be(1, 4), ...new Array(68).fill(0)]), ...box('mdia', full('mdhd', 0, [...new Array(8).fill(0), ...be(1000, 4), ...be(0, 4), 0, 0, 0, 0]))]);
    const fragMoov = (movie, extra = []) => box('moov', [...full('mvhd', 0, [...new Array(8).fill(0), ...be(1000, 4), ...be(movie, 4), ...new Array(80).fill(0)]), ...trak, ...box('mvex', [...extra, ...full('trex', 0, [...be(1, 4), ...be(1, 4), ...be(40, 4), 0, 0, 0, 0, 0, 0, 0, 0])])]);
    const fragment = (run) => [...box('moof', [...full('mfhd', 0, be(7, 4)), ...box('traf', [...full('tfhd', 0, be(1, 4)), ...full('tfdt', 1, be(60000, 8)), ...run])]), ...box('mdat', new Array(200).fill(9))];
    const withDurations = [...box('trun', [0, 0, 1, 0, ...be(2, 4), ...be(500, 4), ...be(500, 4)])];
    const withDefaults = [...box('trun', [0, 0, 0, 0, ...be(3, 4)])];
    const ftyp = box('ftyp', [...chars('iso5'), 0, 0, 2, 0]);
    const fragmented = [...ftyp, ...fragMoov(0), ...fragment([0x6d, 0x6f, 0x6f, 0x66]), ...fragment(withDurations)];
    const fragmentDefaults = [...ftyp, ...fragMoov(0), ...fragment(withDefaults)];
    const fragmentMehd = [...ftyp, ...fragMoov(0, full('mehd', 0, be(90000, 4)))];
    const fragmentAfterSamples = [...ftyp, ...fragMoov(5000), ...fragment(withDurations)];
    // WebM from MediaRecorder: no duration, so the last Cluster's time; a stray Cluster ID without a Timecode is skipped.
    const webmClusters = [...ebmlHead, 0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x1f, 0x43, 0xb6, 0x75, 0x84, 0xe7, 0x82, 0x03, 0xe8, 0x1f, 0x43, 0xb6, 0x75, 0x85, 0xe7, 0x83, 0x00, 0xee, 0x48, 0xa3, 0x81, 0x00, 0x1f, 0x43, 0xb6, 0x75, 0x00, 0x00];
    const lengths = [await guess(wav), await guess(hourFlac), await guess(cbr), await guess(xing), await guess(opus), await guess(movie), await guess(webmTimed), await guess(webmOpen), await guess(aiff), await guess(new Array(64).fill(7)),
      await guess(fragmented), await guess(fragmentDefaults), await guess(fragmentMehd), await guess(fragmentAfterSamples), await guess(webmClusters)];
    // A file that would take more memory than is safe is not opened until asked.
    const longFile = (name) => { const list = new DataTransfer(); list.items.add(new File([new Uint8Array(hourFlac)], name, { type: 'audio/flac' })); $('#atFile').files = list.files; $('#atFile').dispatchEvent(new Event('change')); };
    longFile('long.flac');
    for (let n = 0; n < 40 && $('#atLarge').hidden; n += 1) await wait(50);
    const warned = [$('#atLarge').hidden, text('#atLargeText'), text('#atSource'), document.activeElement?.id];
    click('#atLargeCancel');
    const cancelled = [$('#atLarge').hidden, text('#atSource')];
    longFile('long.flac');
    for (let n = 0; n < 40 && $('#atLarge').hidden; n += 1) await wait(50);
    click('#atLargeOpen');
    for (let n = 0; n < 60 && $('#atError').hidden; n += 1) await wait(50);
    const opened = [$('#atLarge').hidden, text('#atError')];
    // A video is mostly picture: ten minutes of sound with 320 MB of file still asks, as both are in memory at once.
    const megabyte = new Blob([new Uint8Array(1048576)]);
    const tenMinutes = [...hourFlac.slice(0, 22), ...be(600 * 44100, 4), ...hourFlac.slice(26)];
    const drop = (parts, name, type) => { const list = new DataTransfer(); list.items.add(new File(parts, name, { type })); $('#atFile').files = list.files; $('#atFile').dispatchEvent(new Event('change')); };
    const asked = async () => { for (let n = 0; n < 60 && $('#atLarge').hidden; n += 1) await wait(50); const shown = !$('#atLarge').hidden; const said = text('#atLargeText'); click('#atLargeCancel'); return [shown, said]; };
    drop([new Uint8Array(tenMinutes)], 'short.flac', 'audio/flac'); await wait(300);
    const smallAlone = $('#atLarge').hidden;
    drop([new Uint8Array(tenMinutes), ...new Array(320).fill(megabyte)], 'talk.flac', 'audio/flac');
    const withFile = await asked();
    drop(new Array(257).fill(megabyte), 'clip.mov', 'video/quicktime');
    const unknownBig = await asked();
    drop(new Array(200).fill(megabyte), 'clip.mov', 'video/quicktime'); await wait(300);
    const unknownSmall = $('#atLarge').hidden;
    // Saving and playing work part by part; the samples are those of the earlier whole-file render.
    const ramp = (index, count) => (1 - Math.cos((Math.PI * (index + 0.5)) / count)) / 2;
    function reference(channels, sampleRate, options) {
      const length = channels[0]?.length || 0;
      const start = Math.max(0, Math.min(length, Math.round(options.start * sampleRate)));
      const end = Math.max(start, Math.min(length, Math.round(options.end * sampleRate)));
      let out;
      if (options.mode === 'remove') {
        const before = start;
        const after = length - end;
        const fade = Math.min(Math.round(0.01 * sampleRate), before, after);
        out = channels.map((channel) => {
          const result = new Float32Array(before + after - fade);
          result.set(channel.subarray(0, before - fade), 0);
          for (let index = 0; index < fade; index += 1) {
            const gain = ramp(index, fade);
            result[before - fade + index] = channel[before - fade + index] * (1 - gain) + channel[end + index] * gain;
          }
          result.set(channel.subarray(end + fade), before);
          return result;
        });
      } else {
        out = channels.map((channel) => channel.slice(start, end));
      }
      if (options.mono && out.length > 1) {
        const mixed = new Float32Array(out[0].length);
        for (const channel of out) for (let index = 0; index < mixed.length; index += 1) mixed[index] += channel[index] / out.length;
        out = [mixed];
      }
      const frames = out[0]?.length || 0;
      const fadeIn = Math.min(frames, Math.round((options.fadeIn || 0) / 1000 * sampleRate));
      const fadeOut = Math.min(frames, Math.round((options.fadeOut || 0) / 1000 * sampleRate));
      for (const channel of out) {
        for (let index = 0; index < fadeIn; index += 1) channel[index] *= ramp(index, fadeIn);
        for (let index = 0; index < fadeOut; index += 1) channel[frames - 1 - index] *= ramp(index, fadeOut);
      }
      if (options.normalize) {
        let peak = 0;
        for (const channel of out) for (let index = 0; index < frames; index += 1) peak = Math.max(peak, Math.abs(channel[index]));
        if (peak > 0) {
          const gain = 10 ** (-1 / 20) / peak;
          for (const channel of out) for (let index = 0; index < frames; index += 1) channel[index] *= gain;
        }
      }
      return out;
    }
    const big = 600000; const noise = (seed) => { let x = seed; return Float32Array.from({ length: big }, (_, i) => { x = (x * 1103515245 + 12345) % 2147483648; return 0.6 * Math.sin(i / 37) + (x / 2147483648 - 0.5) * 0.3; }); };
    const pair = [noise(1), noise(2)];
    const cases = [{ start: 1, end: 11.5, mode: 'keep', fadeIn: 300, fadeOut: 500, normalize: true },
      { start: 262140 / 48000, end: 9, mode: 'remove', fadeIn: 50, fadeOut: 20, mono: true, normalize: true },
      { start: 0, end: big / 48000, mode: 'keep' }, { start: 0, end: 0.004, mode: 'remove' }];
    const same = (a, b) => a.length === b.length && a.every((channel, c) => channel.length === b[c].length && channel.every((v, i) => Object.is(v, b[c][i])));
    const equal = cases.map((options) => same(A.render(pair, 48000, options), reference(pair, 48000, options)));
    const bytesEqual = [];
    let parts = 0;
    for (const [options, bits] of [[cases[0], 16], [cases[1], 24], [cases[1], 32]]) {
      const made = new Uint8Array(await (await A.wavBlob(pair, 48000, options, bits, () => { parts += 1; })).arrayBuffer());
      const expected = new Uint8Array(A.encodeWav(reference(pair, 48000, options), 48000, bits));
      bytesEqual.push(made.length === expected.length && made.every((v, i) => v === expected[i]));
    }
    const bytes = (list) => new Uint8Array(list);
    const ascii = (value) => [...value].map((c) => c.charCodeAt(0));
    const flac = bytes([...ascii('fLaC'), 0, 0, 0, 34, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0, 0, 0]);
    const ogg = bytes([...ascii('OggS'), 0, 2, ...new Array(20).fill(0), 1, 19, ...ascii('OpusHead'), 1, 2]);
    const mp4 = bytes([0, 0, 0, 16, ...ascii('ftypM4A '), 0, 0, 0, 0, 0, 0, 0, 0, ...ascii('mp4a'), ...new Array(24).fill(0), 0xac, 0x44, 0, 0]);
    const ones = new Float32Array(1000).fill(1);
    const kept = A.render([ones], 1000, { start: 0.1, end: 0.6, mode: 'keep', fadeIn: 100, fadeOut: 0 })[0];
    const cut = A.render([ones, ones], 1000, { start: 0.2, end: 0.5, mode: 'remove' });
    const mixed = A.render([ones, new Float32Array(1000)], 1000, { start: 0, end: 1, mode: 'keep', mono: true });
    const loud = A.render([new Float32Array(10).fill(0.5)], 1000, { start: 0, end: 0.01, mode: 'keep', normalize: true })[0];
    const quiet = new Float32Array(1000); quiet[100] = 0.2; quiet[199] = -0.2; quiet[500] = 0.001;
    const deep = new DataView(A.encodeWav([new Float32Array([-1, 1])], 8000, 24));
    const float = new DataView(A.encodeWav([new Float32Array([0.25])], 8000, 32));
    const tag = (view, at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
    return [['loaded at its own rate', loaded, ['tone.wav · 0:03.000 · 22,050 Hz · Stereo', '0:00.000', '0:03.000', '0:03.000', '258.4 KB']],
      ['trim silence', silence, ['0:00.950', '0:02.050', '0:01.100']],
      ['saved WAV', saved, ['tone-trimmed.wav', 22050, 2, 24255, 0]], ['size before saving', size, '71.1 KB'], ['24-bit mono', mono24, [1, 24, 44 + 24255 * 3]],
      ['cut out with a crossfade', removed, ['0:00.550', '0:02.440', true]], ['bad time', invalid, [true, '0:00.550']],
      ['edge moved with Shift', keyed, ['0:00.500', '0:00.500']], ['sample resets the mode', sample, ['sample.wav · 0:06.000 · 44,100 Hz · Stereo', 'keep', '0:06.000']],
      ['sample rates', [A.sniffSampleRate(wav), A.sniffSampleRate(flac), A.sniffSampleRate(bytes([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0])), A.sniffSampleRate(bytes([...ascii('ID3'), 4, 0, 0, 0, 0, 0, 2, 0, 0, 0xff, 0xfb, 0x94, 0, 0, 0, 0, 0])), A.sniffSampleRate(ogg), A.sniffSampleRate(mp4), A.sniffSampleRate(bytes(new Array(16).fill(7)))], [22050, 44100, 44100, 48000, 48000, 44100, 0]],
      ['times', [A.parseTime('1:02.5'), A.parseTime('62.5'), A.parseTime('1:00:02'), A.parseTime('2,5'), A.parseTime('abc'), A.parseTime('-3')], [62.5, 62.5, 3602, 2.5, null, null]],
      ['time text', [A.formatTime(62.5), A.formatTime(3602.25), A.formatTime(0)], ['1:02.500', '1:00:02.250', '0:00.000']],
      ['sound found', [A.findSound([quiet], 1000, -50, 0.01), A.findSound([new Float32Array(50)], 1000)], [{ start: 90, end: 210 }, null]],
      ['keep with a fade in', [kept.length, kept[0] < 0.001, kept[99] < 1, kept[100], kept[499]], [500, true, true, 1, 1]],
      ['cut length', [cut.length, cut[0].length, cut[1][400]], [2, 690, 1]], ['mono', [mixed.length, mixed[0][10]], [1, 0.5]],
      ['normalised to -1 dBFS', Math.round(loud[0] * 1e6) / 1e6, 0.891251],
      ['24-bit samples', [deep.getUint8(44), deep.getUint8(45), deep.getUint8(46), deep.getUint8(47), deep.getUint8(48), deep.getUint8(49)], [0, 0, 0x80, 0xff, 0xff, 0x7f]],
      ['32-bit float with its fact chunk', [float.byteLength, float.getUint32(4, true), float.getUint32(16, true), float.getUint16(20, true), float.getUint16(36, true), tag(float, 38), float.getUint32(42, true), float.getUint32(46, true), tag(float, 50), float.getUint32(54, true), float.getFloat32(58, true)], [62, 54, 18, 3, 0, 'fact', 4, 1, 'data', 4, 0.25]],
      ['length from the header', lengths, [{ seconds: 3, channels: 2, rate: 22050 }, { seconds: 3600, channels: 2, rate: 44100 }, { seconds: 0.521, channels: 2, rate: 44100 }, { seconds: 78.367, channels: 2, rate: 44100 }, { seconds: 90, channels: 2, rate: 48000 }, { seconds: 125.5, channels: 2, rate: 0 }, { seconds: 61, channels: 2, rate: 48000 }, null, { seconds: 2, channels: 1, rate: 44100 }, null,
        { seconds: 61, channels: 2, rate: 0 }, { seconds: 60.12, channels: 2, rate: 0 }, { seconds: 90, channels: 2, rate: 0 }, { seconds: 61, channels: 2, rate: 0 }, { seconds: 61, channels: 2, rate: 48000 }]],
      ['memory of an hour of stereo', A.decodedBytes({ seconds: 3600, channels: 2, rate: 44100 }, 44100), 1270080000],
      ['a long file asks first', warned, [false, 'This file is about 1:00:00 long. Opening it takes about 1.2 GB of memory, which can make the tab crash, especially on a phone. Cut it into shorter parts first, or open it anyway.', 'sample.wav · 0:06.000 · 44,100 Hz · Stereo', 'atLargeOpen']],
      ['cancelled', cancelled, [true, 'sample.wav · 0:06.000 · 44,100 Hz · Stereo']],
      ['opened anyway, memory named when it fails', opened, [true, 'This file could not be decoded. The browser may not support its format, or the file may be too long for the memory the browser can use. Try converting it to WAV or MP3, or cutting it into shorter parts.']],
      ['the file counts too', [smallAlone, withFile], [true, [true, 'This file is about 10:00 long. Opening it takes about 521.9 MB of memory, which can make the tab crash, especially on a phone. Cut it into shorter parts first, or open it anyway.']]],
      ['unknown length asks by size', [unknownBig, unknownSmall], [[true, 'This file is 257 MB, and its length could not be read in advance. Opening it reads the whole file into memory and then decodes its sound, which can make the tab crash, especially on a phone. Cut it into shorter parts first, or open it anyway.'], true]],
      ['part-by-part render matches the whole-file one', equal, [true, true, true, true]],
      ['WAV saved in parts matches', [bytesEqual, parts === 6], [[true, true, true], true]],
      ['too long for WAV', [A.wavFits(3600 * 48000 * 6, 2, 32), A.wavFits(3600 * 48000, 2, 32)], [false, true]],
      ['file names', [A.outputName('talk.final.mp3'), A.outputName('noext'), A.outputName('a:b.wav')], ['talk.final-trimmed.wav', 'noext-trimmed.wav', 'a-b-trimmed.wav']]];`);

  // A GIF reader of its own, written apart from the encoder (as giflib reads):
  // every frame composited, with its delay, transparency and the loop count.
  const GIF_READER = `
    const lzwDecode = (data, min) => {
      const clear = 1 << min; const end = clear + 1;
      let codeSize = min + 1; let next = clear + 2; let prev = -1; let bit = 0;
      const prefix = new Int32Array(4096); const suffix = new Uint8Array(4096);
      for (let i = 0; i < clear; i += 1) suffix[i] = i;
      const expand = (code) => { const s = []; let c = code; while (c > end) { s.push(suffix[c]); c = prefix[c]; } s.push(c); return s.reverse(); };
      const out = [];
      while (bit + codeSize <= data.length * 8) {
        let code = 0;
        for (let i = 0; i < codeSize; i += 1, bit += 1) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
        if (code === clear) { codeSize = min + 1; next = clear + 2; prev = -1; continue; }
        if (code === end) break;
        if (prev < 0) { out.push(...expand(code)); prev = code; continue; }
        let entry;
        if (code < next) entry = expand(code);
        else if (code === next) { const before = expand(prev); entry = [...before, before[0]]; }
        else throw new Error('bad code ' + code);
        if (next < 4096) { prefix[next] = prev; suffix[next] = entry[0]; next += 1; if (next === 1 << codeSize && codeSize < 12) codeSize += 1; }
        for (const value of entry) out.push(value);
        prev = code;
      }
      return out;
    };
    const readGif = (bytes) => {
      const u16 = (p) => bytes[p] | (bytes[p + 1] << 8);
      const width = u16(6); const height = u16(8); const packed = bytes[10];
      let p = 13; let table = new Uint8Array(0);
      if (packed & 0x80) { table = bytes.slice(13, 13 + 3 * (1 << ((packed & 7) + 1))); p += table.length; }
      const screen = new Uint8Array(width * height * 3); const frames = []; let loop = null; let control = null;
      while (p < bytes.length) {
        const kind = bytes[p]; p += 1;
        if (kind === 0x3b) break;
        if (kind === 0x21) {
          const label = bytes[p]; p += 1;
          if (label === 0xf9) control = { disposal: (bytes[p + 1] >> 2) & 7, transparent: bytes[p + 1] & 1 ? bytes[p + 4] : -1, delay: u16(p + 2) };
          if (label === 0xff && String.fromCharCode(...bytes.slice(p + 1, p + 12)) === 'NETSCAPE2.0') loop = u16(p + 14);
          while (bytes[p] !== 0) p += bytes[p] + 1;
          p += 1; continue;
        }
        if (kind !== 0x2c) throw new Error('bad block ' + kind);
        const x = u16(p); const y = u16(p + 2); const w = u16(p + 4); const h = u16(p + 6); p += 9;
        const min = bytes[p]; p += 1; const data = [];
        while (bytes[p] !== 0) { for (let i = 1; i <= bytes[p]; i += 1) data.push(bytes[p + i]); p += bytes[p] + 1; }
        p += 1;
        const indices = lzwDecode(data, min);
        for (let i = 0; i < w * h; i += 1) {
          if (indices[i] === control?.transparent) continue;
          const at = ((y + Math.floor(i / w)) * width + x + (i % w)) * 3;
          screen.set(table.subarray(indices[i] * 3, indices[i] * 3 + 3), at);
        }
        frames.push({ x, y, w, h, count: indices.length, delay: control?.delay, transparent: control?.transparent, disposal: control?.disposal, rgb: screen.slice(), indices });
        control = null;
      }
      return { header: String.fromCharCode(...bytes.slice(0, 6)), width, height, colors: table.length / 3, loop, frames };
    };
    const pixel = (gif, frame, x, y) => Array.from(gif.frames[frame].rgb.slice((y * gif.width + x) * 3, (y * gif.width + x) * 3 + 3));
    const near = (a, b, tolerance = 40) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance);
    // The sample clip's block is red, green, blue and yellow in its four seconds.
    const SECOND_COLOURS = [[229, 72, 77], [48, 164, 108], [0, 144, 255], [255, 197, 61]];
  `;

  await check('video-to-gif', `
    ${GIF_READER}
    const G = window.ToolkitVideoToGif;
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const names = []; const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    const lastGif = async () => new Uint8Array(await blobs.filter((blob) => blob.type === 'image/gif').pop().arrayBuffer());
    const makeAndWait = async () => {
      const before = blobs.length;
      click('#vgMake');
      for (let n = 0; n < 600 && !(blobs.length > before && !$('#vgResult').hidden && !$('#vgMake').disabled); n += 1) await wait(50);
      return readGif(await lastGif());
    };
    // Pure parts: timing, delays, palette and LZW.
    const times = G.frameTimes(0, 1, 4).map((time) => Math.round(time * 1000));
    const fast = G.frameTimes(0, 4, 10, 2).length;
    const spread = G.delays(3, 15);
    const histogram = G.createHistogram();
    G.addToHistogram(histogram, new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 255, 10, 20, 30, 255, 0, 0, 255, 255]));
    const palette = G.buildPalette(histogram, 255).map((colour) => colour.join(',')).sort();
    const reduced = G.buildPalette(histogram, 2).length;
    let seed = 7; const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const noisePalette = Array.from({ length: 255 }, (_, i) => [i, (i * 7) % 256, (i * 13) % 256]);
    const noise = Uint8Array.from({ length: 301 * 199 }, () => Math.floor(random() * 255));
    const second = noise.map((value, index) => (index % 301 > 100 && index % 301 < 140 && index > 301 * 50 && index < 301 * 90 ? (value + 1) % 255 : value));
    const encoded = G.createGif(301, 199, noisePalette, { loop: false }); encoded.add(noise, 5); encoded.add(noise, 5); encoded.add(second, 7);
    const noiseGif = readGif(new Uint8Array(await encoded.finish().arrayBuffer()));
    const sameIndices = (frame, expected) => frame.every((value, index) => value === expected[index]);
    const rect = noiseGif.frames[1] && [noiseGif.frames[1].x, noiseGif.frames[1].y, noiseGif.frames[1].w, noiseGif.frames[1].h];
    const tiny = G.createGif(1, 1, [[255, 0, 0]]); tiny.add(new Uint8Array([0]), 10);
    const tinyGif = readGif(new Uint8Array(await tiny.finish().arrayBuffer()));
    // The page, with the sample clip.
    click('#vgSample');
    for (let n = 0; n < 100 && $('#vgEditor').hidden; n += 1) await wait(50);
    const loaded = [text('#vgSource'), value('#vgStart'), value('#vgEnd'), value('#vgWidth'), text('#vgFrames'), text('#vgDimensions'), text('#vgPlays'), $('#vgMake').disabled];
    set('#vgFps', '10', 'change'); set('#vgWidth', '160'); set('#vgColors', '64', 'change');
    const settings = [text('#vgFrames'), text('#vgDimensions'), text('#vgPlays')];
    const gif = await makeAndWait();
    const colours = gif.frames.map((frame, index) => near(pixel(gif, index, 24, 24), SECOND_COLOURS[Math.floor(index / 10)]));
    const browserFirst = await (async () => {
      const bitmap = await createImageBitmap(blobs.filter((blob) => blob.type === 'image/gif').pop());
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      for (let i = 0, j = 0; i < data.length; i += 4, j += 3) if (data[i] !== gif.frames[0].rgb[j] || data[i + 1] !== gif.frames[0].rgb[j + 1] || data[i + 2] !== gif.frames[0].rgb[j + 2]) return 'differs at ' + j / 3;
      return 'same';
    })();
    const decoderCheck = await (async () => {
      if (typeof ImageDecoder === 'undefined') return 'same';
      const decoder = new ImageDecoder({ data: await (blobs.filter((blob) => blob.type === 'image/gif').pop()).arrayBuffer(), type: 'image/gif' });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      const { image } = await decoder.decode({ frameIndex: count - 1 });
      const canvas = document.createElement('canvas'); canvas.width = gif.width; canvas.height = gif.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); image.close();
      const data = context.getImageData(0, 0, gif.width, gif.height).data; const last = gif.frames[gif.frames.length - 1].rgb;
      for (let i = 0, j = 0; i < data.length; i += 4, j += 3) if (data[i] !== last[j] || data[i + 1] !== last[j + 1] || data[i + 2] !== last[j + 2]) return 'last frame differs at ' + j / 3;
      return count === gif.frames.length ? 'same' : 'frame count ' + count;
    })();
    const made = [gif.header, gif.width, gif.height, gif.colors, gif.loop, gif.frames.length, gif.frames.every((frame) => frame.delay === 10), gif.frames.slice(1).every((frame) => frame.transparent === 63 && frame.disposal === 1), text('#vgResultFrames'), /^\\d/.test(text('#vgFileSize'))];
    click('#vgDownload');
    // Twice as fast, played once, 16 colours with dither.
    set('#vgSpeed', '2', 'change'); set('#vgLoop', 'once', 'change'); set('#vgColors', '16', 'change'); set('#vgDither', true, 'change');
    const faster = [text('#vgFrames'), text('#vgPlays')];
    const dithered = await makeAndWait();
    const used = new Set(); dithered.frames.forEach((frame) => frame.indices.forEach((index) => used.add(index)));
    const ditherResult = [dithered.frames.length, dithered.loop, dithered.colors, [...used].every((index) => index < 16), near(pixel(dithered, 19, 24, 24), SECOND_COLOURS[3], 70)];
    // A part from 1.5 s to 2.5 s.
    set('#vgSpeed', '1', 'change'); set('#vgDither', false, 'change'); set('#vgStart', '1.5'); set('#vgEnd', '0:02.5');
    const part = await makeAndWait();
    const partColours = [near(pixel(part, 0, 24, 24), SECOND_COLOURS[1]), near(pixel(part, part.frames.length - 1, 24, 24), SECOND_COLOURS[2]), part.frames.length];
    // Mistakes are named and make nothing.
    const mistakes = [];
    for (const [start, end, width] of [['2', '1', '160'], ['x', '2', '160'], ['0', '2', '8'], ['9', '10', '160']]) {
      set('#vgStart', start); set('#vgEnd', end); set('#vgWidth', width);
      const before = blobs.length; click('#vgMake'); await wait(100);
      mistakes.push([text('#vgError'), blobs.length === before, text('#vgFrames')]);
    }
    // Stop part way: no GIF, the button comes back.
    set('#vgStart', '0'); set('#vgEnd', '4'); set('#vgWidth', '480'); set('#vgFps', '25', 'change');
    const beforeStop = blobs.length; click('#vgMake'); await wait(300);
    const stopShown = !$('#vgCancel').hidden; click('#vgCancel');
    for (let n = 0; n < 100 && $('#vgMake').disabled; n += 1) await wait(50);
    const stopped = [stopShown, blobs.length === beforeStop, $('#vgResult').hidden, text('#vgMake'), $('#vgCancel').hidden, text('#vgAnnounce')];
    // Other files: a WebM recorded here (Chrome's states no duration), sound only, and not a video.
    const recordCanvas = document.createElement('canvas'); recordCanvas.width = 64; recordCanvas.height = 48;
    const paintContext = recordCanvas.getContext('2d'); let hue = 0;
    const painting = setInterval(() => { hue = (hue + 20) % 360; paintContext.fillStyle = 'hsl(' + hue + ' 80% 50%)'; paintContext.fillRect(0, 0, 64, 48); }, 40);
    const recorder = new MediaRecorder(recordCanvas.captureStream(25), { mimeType: 'video/webm' }); const parts = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const recorded = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start(); await wait(1300); recorder.stop(); await recorded; clearInterval(painting);
    const open = async (file) => {
      const transfer = new DataTransfer(); transfer.items.add(file); $('#vgFile').files = transfer.files;
      $('#vgError').hidden = true; $('#vgEditor').hidden = true;
      $('#vgFile').dispatchEvent(new Event('change'));
      for (let n = 0; n < 200 && $('#vgEditor').hidden && $('#vgError').hidden; n += 1) await wait(50);
    };
    await open(new File(parts, 'canvas.webm', { type: 'video/webm' }));
    const webmLength = window.ToolkitMedia.parseTime(text('#vgSource').split(' · ')[2]);
    const webm = [text('#vgSource').startsWith('canvas.webm · 64 × 48 · '), webmLength > 0.9 && webmLength < 2.5, value('#vgWidth')];
    const webmGif = await makeAndWait();
    const webmMade = [webmGif.width, webmGif.height, webmGif.frames.length > 0];
    // Chrome's own MP4 recording, unfixed: Firefox read 0.05 s from it until its length was written.
    await open(new File([Uint8Array.from(atob('${CHROME_MP4}'), (c) => c.charCodeAt(0))], 'chrome.mp4', { type: 'video/mp4' }));
    const chromeLength = window.ToolkitMedia.parseTime(text('#vgSource').split(' · ')[2]);
    set('#vgFps', '10', 'change'); set('#vgEnd', '2.5');
    const chromeGif = await makeAndWait();
    const chrome = [Math.round(chromeLength * 10) / 10, text('#vgFrames'), chromeGif.frames.length > 5];
    const rate = 8000; const wav = new DataView(new ArrayBuffer(44 + rate * 2));
    [[0, 0x52494646], [8, 0x57415645], [12, 0x666d7420], [36, 0x64617461]].forEach(([at, word]) => wav.setUint32(at, word));
    wav.setUint32(4, 36 + rate * 2, true); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); wav.setUint32(40, rate * 2, true);
    for (let i = 0; i < rate; i += 1) wav.setInt16(44 + i * 2, Math.round(8000 * Math.sin(i / 3)), true);
    await open(new File([wav.buffer], 'tone.wav', { type: 'audio/wav' }));
    const soundOnly = [text('#vgError'), $('#vgEditor').hidden];
    await open(new File(['not a video at all'], 'notes.mp4', { type: 'video/mp4' }));
    const broken = [text('#vgError'), $('#vgEditor').hidden];
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ['frame times', times, [1, 251, 501, 751]], ['twice as fast', fast, 20], ['delays keep time', spread, [7, 6, 7]],
      ['palette keeps few colours exactly', palette, ['0,0,255', '10,20,30', '200,100,50']], ['palette size limit', reduced, 2],
      ['LZW through many table resets', [noiseGif.frames.length, sameIndices(noiseGif.frames[0].indices, noise), noiseGif.frames[0].delay, noiseGif.loop], [2, true, 10, null]],
      ['only the changed rectangle', [rect, noiseGif.frames[1].delay, noiseGif.frames[1].transparent], [[101, 50, 39, 40], 7, 255]],
      ['the changed frame decodes', noiseGif.frames[1].rgb.every((value, index) => value === noisePalette[second[Math.floor(index / 3)]][index % 3]), true],
      ['one pixel', [tinyGif.width, tinyGif.frames.length, Array.from(tinyGif.frames[0].rgb), tinyGif.loop], [1, 1, [255, 0, 0], 0]],
      ['sample loaded', loaded, ['sample-clip.mp4 · 480 × 270 · 0:04.000', '0:00.000', '0:04.000', '480', '48', '480 × 270', '4 sec', false]],
      ['readouts follow settings', settings, ['40', '160 × 90', '4 sec']],
      ['the GIF', made, ['GIF89a', 160, 90, 64, 0, 40, true, true, '40', true]],
      ['every frame shows its second', colours.every(Boolean), true],
      ['the browser decodes the same first frame', browserFirst, 'same'], ['ImageDecoder agrees, where there is one', decoderCheck, 'same'],
      ['download name', names, ['sample-clip.gif']],
      ['speed readouts', faster, ['20', '2 sec']], ['dithered, played once', ditherResult, [20, null, 16, true, true]],
      ['a part of the video', partColours, [true, true, 10]],
      ['mistakes', mistakes, [['The end must come after the start.', true, '-'], ['Type the start and end as seconds or minutes, such as 1:02.5.', true, '-'], ['Choose a width from 16 to 1280 pixels.', true, '-'], ['The start is after the end of the video.', true, '-']]],
      ['stopped', stopped, [true, true, true, 'Make GIF', true, 'Stopped.']],
      ['a recorded WebM opens with its length', webm, [true, true, '64']], ['and makes a GIF', webmMade, [64, 48, true]],
      ['a Chrome MP4 opens with its real length', chrome, [2.5, '25', true]],
      ['sound only', soundOnly, ['This file has no picture. Choose a video file.', true]],
      ['not a video', broken, ['This browser cannot play this video. Try an MP4 (H.264) or WebM file.', true]]];`);

  await check('video-frame-extractor', `
    ${GIF_READER}
    const F = window.ToolkitFrameExtractor;
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const names = []; const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    const units = [F.partTimes(0, 4, 'every', 1.5), F.partTimes(1, 3, 'count', 3), F.partTimes(2, 9, 'count', 1), F.partCount(0, 4, 'every', 0.04), F.uniqueNames(['a.png', 'a.png', 'b', 'a.png']), F.frameName('My: clip.mov', 62.5, 'image/jpeg'), F.frameName('clip', 3725, 'image/webp')];
    click('#vfSample');
    for (let n = 0; n < 100 && $('#vfEditor').hidden; n += 1) await wait(50);
    const loaded = [text('#vfSource'), value('#vfStart'), value('#vfEnd'), value('#vfWidth'), text('#vfCount'), text('#vfTime'), $('#vfResults').hidden, text('#vfAmountLabel'), $('#vfQuality').disabled];
    const items = () => [...document.querySelectorAll('.vf-item')];
    const extract = async (button = '#vfExtract') => {
      const before = items().length; click(button);
      for (let n = 0; n < 400 && ($(button).disabled || items().length === before) && $('#vfError').hidden; n += 1) await wait(50);
      await wait(50);
    };
    const colourOf = async (element) => {
      const image = element.querySelector('img'); if (!image.complete) await new Promise((resolve) => { image.onload = resolve; });
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const scale = image.naturalWidth / 480;
      return [Array.from(context.getImageData(Math.round(72 * scale), Math.round(72 * scale), 1, 1).data.slice(0, 3)), image.naturalWidth, image.naturalHeight];
    };
    const which = (rgb) => SECOND_COLOURS.findIndex((colour) => near(rgb, colour));
    // Every second from 0 to 4: five PNG frames, the last one the clip's last frame.
    await extract();
    const pngs = [];
    for (const item of items()) { const [rgb, width, height] = await colourOf(item); pngs.push([which(rgb), width, height]); }
    const firstPng = new Uint8Array(await blobs.find((blob) => blob.type === 'image/png').arrayBuffer());
    const chunks = []; for (let p = 8; p < firstPng.length;) { const size = new DataView(firstPng.buffer).getUint32(p); chunks.push(String.fromCharCode(...firstPng.slice(p + 4, p + 8))); p += 12 + size; }
    const keep = ['IHDR', 'PLTE', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'IDAT', 'IEND'];
    const captions = items().map((item) => item.querySelector('.vf-item__caption').textContent.split(' · ').slice(0, 2).join(' · '));
    const labels = [items()[2].querySelector('img').alt, items()[2].querySelectorAll('button')[0].getAttribute('aria-label'), items()[2].querySelectorAll('button')[1].getAttribute('aria-label'), text('#vfTotal').split(' · ')[0], text('#vfAnnounce')];
    // Three frames, evenly from 1 s to 3 s, as half-size JPEG.
    set('#vfMode', 'count', 'change');
    const countMode = [text('#vfAmountLabel'), value('#vfAmount'), text('#vfCount')];
    set('#vfAmount', '3'); set('#vfStart', '1'); set('#vfEnd', '0:03'); set('#vfFormat', 'image/jpeg', 'change'); set('#vfWidth', '240');
    await extract();
    const jpegs = [];
    for (const item of items().slice(5)) { const [rgb, width, height] = await colourOf(item); jpegs.push([which(rgb), width, height]); }
    const jpegTypes = [blobs.filter((blob) => blob.type === 'image/jpeg').length, $('#vfQuality').disabled];
    // WebP, where the browser writes it.
    const webpOffered = !$('#vfFormat option[value="image/webp"]').disabled;
    set('#vfFormat', 'image/webp', 'change'); set('#vfAmount', '1'); set('#vfStart', '0.5');
    await extract();
    const webp = webpOffered ? blobs[blobs.length - 1].type : 'image/webp';
    // The frame the player is on, exactly that frame.
    set('#vfFormat', 'image/png', 'change'); set('#vfWidth', '480');
    const player = $('#vfVideo'); const sought = new Promise((resolve) => player.addEventListener('seeked', resolve, { once: true })); player.currentTime = 2.5; await sought; await wait(50);
    const playerTime = text('#vfTime');
    await extract('#vfCapture');
    const captured = items()[items().length - 1];
    const capture = [which((await colourOf(captured))[0]), captured.querySelector('.vf-item__caption').textContent.split(' · ')[0]];
    // One frame saved; then all of them in a ZIP whose names are unique and whose files are the frames.
    items()[0].querySelectorAll('button')[0].click();
    const before = blobs.length; click('#vfZip');
    for (let n = 0; n < 100 && blobs.length === before; n += 1) await wait(50);
    const zip = new Uint8Array(await blobs[blobs.length - 1].arrayBuffer()); const view = new DataView(zip.buffer);
    let end = zip.length - 22; while (view.getUint32(end, true) !== 0x06054b50) end -= 1;
    const entries = []; for (let p = view.getUint32(end + 16, true), n = 0; n < view.getUint16(end + 10, true); n += 1) { const nameLength = view.getUint16(p + 28, true); entries.push([new TextDecoder().decode(zip.slice(p + 46, p + 46 + nameLength)), view.getUint32(p + 20, true), view.getUint32(p + 16, true)]); p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true); }
    const firstFrame = new Uint8Array(await blobs.find((blob) => blob.type === 'image/png').arrayBuffer());
    const zipResult = [blobs[blobs.length - 1].type, entries.length, new Set(entries.map((entry) => entry[0])).size, entries[0][0], entries[0][1] === firstFrame.length, entries[0][2] === window.ToolkitZip.crc32(firstFrame), entries.map((entry) => entry[0].split('.').pop()).join(',')];
    const downloads = names.slice();
    // Remove one, then all.
    const count = items().length; items()[1].querySelectorAll('button')[1].click(); await wait(50);
    const removedOne = [items().length === count - 1, document.activeElement?.tagName];
    click('#vfClear'); await wait(50);
    const cleared = [items().length, $('#vfResults').hidden, document.activeElement?.id];
    // Mistakes and limits.
    const mistakes = [];
    for (const [mode, amount, start, end] of [['every', '0.01', '0', '4'], ['count', '2.5', '0', '4'], ['count', '400', '0', '4'], ['every', '1', '3', '1'], ['every', '1', '7', '9'], ['every', '1', 'soon', '4']]) {
      set('#vfMode', mode, 'change'); set('#vfAmount', amount); set('#vfStart', start); set('#vfEnd', end);
      $('#vfError').hidden = true; click('#vfExtract'); await wait(100);
      mistakes.push([$('#vfError').hidden ? '' : text('#vfError'), items().length]);
    }
    set('#vfWidth', '8'); set('#vfStart', '0'); set('#vfEnd', '1'); set('#vfMode', 'every', 'change'); $('#vfError').hidden = true; click('#vfExtract'); await wait(100);
    const narrow = [text('#vfError'), items().length];
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ['part times', units, [[0, 1.5, 3], [1, 2, 3], [2], 101, ['a.png', 'a-2.png', 'b', 'a-3.png'], 'My- clip-1-02.500.jpg', 'clip-1:02:05.000'.replace(/:/g, '-') + '.webp']],
      ['sample loaded', loaded, ['sample-clip.mp4 · 480 × 270 · 0:04.000', '0:00.000', '0:04.000', '480', '5 frames', 'The player is at 0:00.000', true, 'Seconds between frames', true]],
      ['one frame a second, each its second', pngs, [[0, 480, 270], [1, 480, 270], [2, 480, 270], [3, 480, 270], [3, 480, 270]]],
      ['PNG keeps only the picture', chunks.every((chunk) => keep.includes(chunk)) && chunks.includes('IDAT'), true],
      ['captions', captions, ['0:00.000 · 480 × 270', '0:01.000 · 480 × 270', '0:02.000 · 480 × 270', '0:03.000 · 480 × 270', '0:04.000 · 480 × 270']],
      ['labels and announcement', labels, ['Frame at 0:02.000', 'Download the frame at 0:02.000', 'Remove the frame at 0:02.000', '5 frames', '5 frames saved.']],
      ['count mode', countMode, ['Number of frames', '10', '10 frames']],
      ['three evenly, half size, JPEG', [jpegs, jpegTypes], [[[1, 240, 135], [2, 240, 135], [3, 240, 135]], [3, false]]],
      ['WebP where offered', webp, 'image/webp'],
      ['the player frame', [playerTime, capture], ['The player is at 0:02.500', [2, '0:02.500']]],
      ['ZIP of every frame', zipResult, ['application/zip', 10, 10, 'sample-clip-0-00.000.png', true, true, 'png,png,png,png,png,jpg,jpg,jpg,webp,png']],
      ['downloads', downloads, ['sample-clip-0-00.000.png', 'sample-clip-frames.zip']],
      ['remove one', removedOne, [true, 'BUTTON']], ['remove all', cleared, [0, true, 'vfCapture']],
      ['mistakes', mistakes, [['Choose at least 0.04 seconds between frames.', 0], ['Choose a whole number of frames, 1 or more.', 0], ['That would keep 400 frames, and this page keeps at most 300. Download and remove some, take fewer, or choose a shorter part.', 0], ['The end must come after the start.', 0], ['The start is after the end of the video.', 0], ['Type the start and end as seconds or minutes, such as 1:02.5.', 0]]],
      ['too narrow', narrow, ['Choose a width from 16 to 7680 pixels.', 0]]];`);

  await check('video-trimmer', `
    ${GIF_READER}
    const V = window.ToolkitVideoFile;
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const names = []; const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    // Plays a cut file: its length, and which second of the sample the frames at some times come from.
    const play = async (blob, times) => {
      const url = URL.createObjectURL(blob);
      const opened = await window.ToolkitMedia.openVideo(url);
      const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const seconds = [];
      for (const time of times) {
        await window.ToolkitMedia.seek(opened.video, time);
        context.drawImage(opened.video, 0, 0, 480, 270);
        seconds.push(SECOND_COLOURS.findIndex((colour) => near(Array.from(context.getImageData(72, 72, 1, 1).data.slice(0, 3)), colour)));
      }
      window.ToolkitMedia.closeVideo(opened.video);
      return [Math.round(opened.duration * 10) / 10, seconds];
    };
    click('#vtSample');
    for (let n = 0; n < 100 && $('#vtEditor').hidden; n += 1) await wait(50);
    const loaded = [text('#vtSource').replace(/ · [^·]+ · /, ' · '), value('#vtStart'), value('#vtEnd'), text('#vtFrom'), text('#vtLength'), text('#vtNote')];
    set('#vtStart', '1.5'); set('#vtEnd', '3.2');
    const before = [text('#vtFrom'), text('#vtTo'), text('#vtLength'), text('#vtNote')];
    set('#vtSnap', 'after', 'change');
    const after = [text('#vtFrom'), text('#vtLength')];
    set('#vtSnap', 'before', 'change');
    const cut = async () => {
      const count = blobs.length; click('#vtCut');
      for (let n = 0; n < 200 && (blobs.filter((blob) => /^(video|audio)\\//.test(blob.type)).length === 0 || $('#vtCut').disabled || blobs.length === count); n += 1) await wait(50);
      await wait(50);
      return blobs.filter((blob) => /^(video|audio)\\//.test(blob.type)).pop();
    };
    const first = await cut();
    const firstPlay = await play(first, [0.2, 1.2, 2.1]);
    const shown = [$('#vtResult').hidden, first.type, text('#vtSize').split(' · ')[1], text('#vtAnnounce').startsWith('Cut ready.')];
    click('#vtDownload');
    // Starting on a keyframe, and snapping forward.
    set('#vtStart', '2'); set('#vtEnd', '4');
    const onKey = text('#vtNote');
    const second = await cut();
    const secondPlay = await play(second, [0.2, 1.5]);
    set('#vtStart', '0:00.4'); set('#vtEnd', '1.5'); set('#vtSnap', 'after', 'change');
    const third = await cut();
    const thirdPlay = await play(third, [0.2]);
    set('#vtSnap', 'before', 'change');
    // The keyframe buttons move the player.
    const player = $('#vtVideo');
    const sought = () => new Promise((resolve) => player.addEventListener('seeked', resolve, { once: true }));
    let moved = sought(); player.currentTime = 2.5; await moved;
    moved = sought(); click('#vtNextKey'); await moved; const next = player.currentTime;
    moved = sought(); click('#vtPrevKey'); await moved; const previous = player.currentTime;
    // Recordings made here with the browser's own MediaRecorder: a WebM of live clusters and, where the browser writes it, a fragmented MP4.
    const record = async (mimeType, name) => {
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(30);
      // A tone as the sound track, for cutting the sound alone.
      const audio = new AudioContext(); await audio.resume();
      const tone = audio.createOscillator(); const sink = audio.createMediaStreamDestination();
      tone.connect(sink); tone.start();
      stream.addTrack(sink.stream.getAudioTracks()[0]);
      const recorder = new MediaRecorder(stream, { mimeType });
      const pieces = []; recorder.ondataavailable = (event) => pieces.push(event.data);
      const started = performance.now();
      let frame = 0;
      const draw = () => { context.fillStyle = ['#e5484d', '#30a46c', '#0090ff'][Math.floor((performance.now() - started) / 1000) % 3]; context.fillRect(0, 0, 160, 90); context.fillStyle = '#fff'; context.fillRect(frame++ % 160, 40, 10, 10); };
      const timer = setInterval(draw, 33); draw();
      const heard = audio.currentTime;
      recorder.start(1000);
      await wait(3200);
      // The clock of the sound falls behind on a busy computer: the part cut below ends at 2 seconds of it.
      for (let n = 0; n < 500 && audio.currentTime - heard < 3; n += 1) await wait(20);
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      const lasted = (performance.now() - started) / 1000;
      recorder.stop(); await stopped; clearInterval(timer); stream.getTracks().forEach((track) => track.stop()); tone.stop(); await audio.close();
      const recordedFile = new File(pieces, name, { type: mimeType });
      const opened = await V.open(recordedFile);
      const keys = V.keyframes(opened);
      const made = await V.trim(opened, keys[keys.length - 1] > 1 ? 1.2 : 0, 2.6);
      const url = URL.createObjectURL(made.blob);
      const video = await window.ToolkitMedia.openVideo(url);
      // The cut can be sought (its cues), to the middle and back to the start.
      let sought = true;
      try { await window.ToolkitMedia.seek(video.video, (made.to - made.from) / 2); await window.ToolkitMedia.seek(video.video, 0.05); } catch { sought = false; }
      window.ToolkitMedia.closeVideo(video.video);
      // The sound alone, cut exactly: an M4A or a WebM of sound that plays for as long as the part.
      const sound = await V.trim(opened, 0.5, 2, { soundOnly: true });
      const player = document.createElement('audio'); player.preload = 'auto';
      const loaded = new Promise((resolve) => { player.onloadedmetadata = () => resolve(player.duration); player.onerror = () => resolve(-1); });
      player.src = URL.createObjectURL(sound.blob);
      const soundLength = await loaded;
      const soundResult = [V.hasSound(opened), sound.blob.type, Math.abs(soundLength - (sound.to - sound.from)) < 0.15, Math.abs(sound.from - 0.5) < 0.1, sound.to];
      return [[opened.kind, keys.length >= 1, keys[0], Math.abs(opened.duration - lasted) < 0.5, made.blob.type, Math.abs(video.duration - (made.to - made.from)) < 0.15, made.to, sought], soundResult, recordedFile];
    };
    const [recorded, recordedSound, recordingFile] = await record('video/webm', 'recording.webm');
    const [recordedMp4, recordedMp4Sound] = MediaRecorder.isTypeSupported('video/mp4') ? await record('video/mp4', 'recording.mp4') : [['mp4', true, 0, true, 'video/mp4', true, 2.6, true], [true, 'audio/mp4', true, true, 2]];
    // Sound only on the page: the sample clip (still open) has no sound, the recording has.
    const noSound = [$('#vtKeep option[value="sound"]').disabled, value('#vtKeep')];
    const files = new DataTransfer(); files.items.add(recordingFile);
    $('#vtFile').files = files.files; $('#vtFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && !text('#vtSource').startsWith('recording.webm'); n += 1) await wait(50);
    set('#vtKeep', 'sound', 'change'); set('#vtStart', '0.5'); set('#vtEnd', '2');
    const soundPlan = [$('#vtKeep option[value="sound"]').disabled, $('#vtSnap').disabled, text('#vtFrom'), text('#vtNote')];
    const soundCut = await cut();
    click('#vtDownload');
    // WebM sound starts on the block that holds the start, a few hundredths of a second before it.
    const soundPage = [soundCut.type, /^recording-0-00\\.(4[5-9]\\d|500)\\.webm$/.test(names[names.length - 1])];
    set('#vtKeep', 'all', 'change');
    click('#vtSample');
    for (let n = 0; n < 100 && !text('#vtSource').startsWith('sample-clip'); n += 1) await wait(50);
    // Mistakes.
    const mistakes = [];
    for (const [start, end, snap] of [['3', '1', 'before'], ['9', '12', 'before'], ['soon', '2', 'before'], ['3.5', '4', 'after']]) {
      set('#vtSnap', snap, 'change'); set('#vtStart', start); set('#vtEnd', end);
      $('#vtError').hidden = true; click('#vtCut'); await wait(50);
      mistakes.push([text('#vtError'), text('#vtFrom')]);
    }
    let refused = '';
    try { await V.open(new File([new Uint8Array(64)], 'noise.mp4')); } catch (error) { refused = [error instanceof V.VideoFileError, error.message].join(' '); }
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ['sample loaded', loaded, ['sample-clip.mp4 · 0:04.000 · 4 keyframes', '0:00.000', '0:04.000', '0:00.000', '0:04.000', 'The start is on a keyframe, so the part starts exactly there.']],
      ['snapped back', before, ['0:01.000', '0:03.200', '0:02.200', 'There is no keyframe at 0:01.500, so the part starts at the keyframe at 0:01.000.']],
      ['snapped forward', after, ['0:02.000', '0:01.200']],
      ['the cut plays from the keyframe', firstPlay, [2.2, [1, 2, 3]]],
      ['result', shown, [false, 'video/mp4', '0:02.200', true]],
      ['download name', names.slice(0, 1), ['sample-clip-0-01.000.mp4']],
      ['on a keyframe', [onKey, secondPlay], ['The start is on a keyframe, so the part starts exactly there.', [2, [2, 3]]]],
      ['snapped forward and cut', thirdPlay, [0.5, [1]]],
      ['keyframe buttons', [next, previous], [3, 2]],
      ['a browser recording', recorded, ['webm', true, 0, true, 'video/webm', true, 2.6, true]],
      ['an MP4 browser recording', recordedMp4, ['mp4', true, 0, true, 'video/mp4', true, 2.6, true]],
      ['the sound of a WebM recording', recordedSound, [true, 'audio/webm', true, true, 2]],
      ['the sound of an MP4 recording', recordedMp4Sound, [true, 'audio/mp4', true, true, 2]],
      ['no sound in the sample', noSound, [true, 'all']],
      ['sound only on the page', [soundPlan, soundPage], [[false, true, '0:00.500', 'Only the sound is kept, so the part starts where you chose or a few hundredths of a second before.'], ['audio/webm', true]]],
      ['mistakes', mistakes, [['The end must come after the start.', '-'], ['The start is after the end of the video.', '-'], ['Type the start and end as seconds or minutes, such as 1:02.5.', '-'], ['No keyframe lies between the start and the end. Move the end later or snap the start back.', '-']]],
      ['not a video', refused, 'true This file is not an MP4, MOV, WebM or Matroska video.']];`);

  await check('video-inspector', `
    const V = window.ToolkitVideoFile;
    // Builds small MP4 files with the codec boxes ffmpeg writes, to check what the inspector reads from them.
    const hexBytes = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));
    const n32 = (value) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, value >>> 0); return out; };
    const n16 = (value) => { const out = new Uint8Array(2); new DataView(out.buffer).setUint16(0, value); return out; };
    const zeros = (count) => new Uint8Array(count);
    const text4 = (value) => new TextEncoder().encode(value);
    const join = (parts) => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };
    const mbox = (kind, ...parts) => { const body = join(parts); return join([n32(body.length + 8), text4(kind), body]); };
    const packLanguage = (code) => n16(((code.charCodeAt(0) - 0x60) << 10) | ((code.charCodeAt(1) - 0x60) << 5) | (code.charCodeAt(2) - 0x60));
    const MATRIX = { 0: [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000], 90: [0, 0x10000, 0, 0xffff0000, 0, 0, 0, 0, 0x40000000] };
    function videoEntry(kind, width, height, config) {
      return mbox(kind, zeros(6), n16(1), zeros(16), n16(width), n16(height), n32(0x480000), n32(0x480000), zeros(4), n16(1), zeros(32), n16(0x18), n16(0xffff), config);
    }
    function soundEntry(kind, channels, rate, config) {
      return mbox(kind, zeros(6), n16(1), zeros(8), n16(channels), n16(16), zeros(4), n32(rate * 65536), config);
    }
    function trak(track, offset) {
      const { id, handler, timescale, delta, sizes, language, rotation, entry, width = 0, height = 0 } = track;
      const duration = delta * sizes.length;
      const tkhd = mbox('tkhd', n32(3), zeros(8), n32(id), zeros(4), n32(duration), zeros(8), zeros(4), n16(handler === 'soun' ? 0x100 : 0), zeros(2), ...MATRIX[rotation || 0].map(n32), n32(width * 65536), n32(height * 65536));
      const mdhd = mbox('mdhd', zeros(4), zeros(8), n32(timescale), n32(duration), language ? packLanguage(language) : n16(0x55c4), zeros(2));
      const hdlr = mbox('hdlr', zeros(8), text4(handler), zeros(12), zeros(1));
      const stbl = mbox('stbl',
        mbox('stsd', zeros(4), n32(1), entry),
        mbox('stts', zeros(4), n32(1), n32(sizes.length), n32(delta)),
        ...(handler === 'vide' ? [mbox('stss', zeros(4), n32(1), n32(1))] : []),
        mbox('stsc', zeros(4), n32(1), n32(1), n32(sizes.length), n32(1)),
        mbox('stsz', zeros(4), n32(0), n32(sizes.length), ...sizes.map(n32)),
        mbox('stco', zeros(4), n32(1), n32(offset)));
      return mbox('trak', tkhd, mbox('mdia', mdhd, hdlr, mbox('minf', stbl)));
    }
    // ftyp, moov, then mdat with every sample: the moov comes first (fast start).
    function buildMp4(brand, tracks, created) {
      const ftyp = mbox('ftyp', text4(brand), zeros(4), text4(brand), text4('isom'));
      const stamp = created ? (Date.parse(created) - Date.UTC(1904, 0, 1)) / 1000 : 0;
      const moovFor = (offsets) => mbox('moov', mbox('mvhd', zeros(4), n32(stamp), n32(stamp), n32(1000), n32(4000), n32(0x10000), n16(0x100), zeros(10), ...MATRIX[0].map(n32), zeros(24), n32(tracks.length + 1)), ...tracks.map((track, index) => trak(track, offsets[index])));
      const head = ftyp.length + moovFor(tracks.map(() => 0)).length + 8;
      const offsets = [];
      let at = head;
      for (const track of tracks) { offsets.push(at); at += track.sizes.reduce((sum, size) => sum + size, 0); }
      const data = zeros(at - head);
      return new File([ftyp, moovFor(offsets), mbox('mdat', data)], 'built.mp4', { type: 'video/mp4' });
    }
    // The configuration boxes ffmpeg wrote (hvcC cut to its header), some changed to other profiles.
    const HVCC = mbox('hvcC', hexBytes('0101600000009000000000003cf000fcfdf8f800000f00'));
    const AV1C = mbox('av1C', hexBytes('81084c000a0b0200000521e7fde017c002'));
    const VPCC = mbox('vpcC', hexBytes('01000000021fa20202020000'));
    const ESDS_HE_AAC = mbox('esds', hexBytes('000000000380808025000100048080801740150000000001f4000001de7205808080052b92080000068080800102'));
    const ESDS_MP3 = mbox('esds', hexBytes('00000000038080801b000200048080800d6b150000000000f9fe0000f9fe068080800102'));
    const DOPS = mbox('dOps', hexBytes('000101380000bb80000000'));
    const FILES = {
      hevc: () => buildMp4('isom', [
        { id: 1, handler: 'vide', timescale: 30000, delta: 1001, sizes: [40, 10, 10, 10], rotation: 90, language: 'tur', width: 1920, height: 1080, entry: videoEntry('hvc1', 1920, 1080, HVCC) },
        { id: 2, handler: 'soun', timescale: 44100, delta: 1024, sizes: [20, 20, 20, 20, 20], language: 'eng', entry: soundEntry('mp4a', 2, 44100, ESDS_HE_AAC) }
      ], '2024-05-06T07:08:09Z'),
      av1: () => buildMp4('isom', [
        { id: 1, handler: 'vide', timescale: 25, delta: 1, sizes: [40, 10, 10], width: 640, height: 360, entry: videoEntry('av01', 640, 360, AV1C) },
        { id: 2, handler: 'soun', timescale: 48000, delta: 960, sizes: [20, 20, 20], entry: soundEntry('Opus', 2, 48000, DOPS) }
      ]),
      vp9: () => buildMp4('isom', [
        { id: 1, handler: 'vide', timescale: 1000, delta: 40, sizes: [40, 10], width: 320, height: 240, entry: videoEntry('vp09', 320, 240, VPCC) },
        { id: 2, handler: 'soun', timescale: 44100, delta: 1152, sizes: [20, 20], entry: soundEntry('mp4a', 1, 44100, ESDS_MP3) }
      ])
    };
    const pick = (info) => info.tracks.map((track) => [track.kind, track.codec, track.codecString, track.profile || null, track.level || null, track.width || null, track.height || null, track.rotation ?? null, track.frameRate ? Number(track.frameRate.toFixed(2)) : null, track.language, track.channels || null, track.sampleRate || null, track.bitDepth || null, track.frames]);
    const described = {};
    for (const [name, make] of Object.entries(FILES)) described[name] = V.describe(await V.open(make()));
    const hevc = described.hevc;
    // The page, with the sample clip: its sections, in English and in Turkish.
    const copied = []; const copy = window.copyToClipboard; window.copyToClipboard = (value) => copied.push(value);
    const names = []; const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    const read = () => [...document.querySelectorAll('#viSections section')].map((section) => [section.querySelector('h2').textContent, ...[...section.querySelectorAll('.dt-stat')].map((group) => group.querySelector('dt').textContent + '=' + group.querySelector('dd').textContent)]);
    click('#viSample');
    for (let n = 0; n < 100 && $('#viResult').hidden; n += 1) await wait(50);
    const page = read();
    click('#viCopy');
    const json = JSON.parse(copied[0]);
    click('#viDownload');
    // A file of our own, then something that is not a video.
    const files = new DataTransfer(); files.items.add(FILES.hevc());
    $('#viFile').files = files.files; $('#viFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && !text('#viSource').startsWith('built.mp4'); n += 1) await wait(50);
    const built = read().map((section) => section.filter((line) => /^(Video|Sound) track|^(Rotation|Language|Codec string|Level|Channels|Created|Fast start)/.test(line)));
    const junk = new DataTransfer(); junk.items.add(new File(['not a video at all'], 'notes.txt'));
    $('#viFile').files = junk.files; $('#viFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && $('#viError').hidden; n += 1) await wait(50);
    const refused = [$('#viResult').hidden, text('#viError')];
    window.copyToClipboard = copy; HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ['HEVC with HE-AAC, turned and with languages', [hevc.container, hevc.created.toISOString(), hevc.fastStart, hevc.mimeType, pick(hevc)], ['MP4', '2024-05-06T07:08:09.000Z', true, 'video/mp4; codecs="hvc1.1.6.L60.90, mp4a.40.5"', [
        ['video', 'HEVC (H.265)', 'hvc1.1.6.L60.90', 'Main', '2', 1920, 1080, 90, 29.97, 'tur', null, null, null, 4],
        ['audio', 'AAC', 'mp4a.40.5', 'HE-AAC', null, null, null, null, null, 'eng', 2, 44100, null, 5]]]],
      ['AV1 10-bit with Opus', [described.av1.mimeType, pick(described.av1)], ['video/mp4; codecs="av01.0.08M.10, opus"', [
        ['video', 'AV1', 'av01.0.08M.10', 'Main', '4.0', 640, 360, 0, 25, null, null, null, 10, 3],
        ['audio', 'Opus', 'opus', null, null, null, null, null, null, null, 2, 48000, null, 3]]]],
      ['VP9 profile 2 with MP3', [described.vp9.mimeType, pick(described.vp9)], ['video/mp4; codecs="vp09.02.31.10, mp4a.6B"', [
        ['video', 'VP9', 'vp09.02.31.10', '2', '3.1', 320, 240, 0, 25, null, null, null, 10, 2],
        ['audio', 'MP3', 'mp4a.6B', null, null, null, null, null, null, null, 1, 44100, null, 2]]]],
      ['the sample on the page', page, [
        ['File', 'Container=MP4 (isom)', 'Size=19.8 KB', 'Length=0:04.000', 'Overall bit rate=41 kbit/s', 'Fast start=Yes', 'Plays in this browser=Yes', 'MIME type with codecs=video/mp4; codecs="avc1.4D4015"'],
        ['Video track 1', 'Codec=H.264 (AVC)', 'Codec string=avc1.4D4015', 'Profile=Main', 'Level=2.1', 'Picture size=480 × 270', 'Rotation (clockwise)=0°', 'Frame rate=25 fps', 'Frames=100', 'Keyframes=4', 'A keyframe every=1 s', 'Longest gap between keyframes=1 s', 'Frames out of order (B-frames)=Yes', 'Bit rate=37 kbit/s', 'Data=18 KB', 'Language=Not set']]],
      ['copy and download', [json.name, json.tracks[0].codecString, json.playsInThisBrowser, json.created, names], ['sample-clip.mp4', 'avc1.4D4015', 'yes', null, ['sample-clip-info.json']]],
      ['a file of our own on the page', built, [
        ['Fast start=Yes', 'Created=May 6, 2024, 7:08 AM UTC'],
        ['Video track 1', 'Codec string=hvc1.1.6.L60.90', 'Level=2.0', 'Rotation (clockwise)=90°', 'Language=Turkish (tur)'],
        ['Sound track 2', 'Codec string=mp4a.40.5', 'Channels=2 (stereo)', 'Language=English (eng)']]],
      ['not a video', refused, [true, 'This file is not an MP4, MOV, WebM or Matroska video.']]];`);

  await check('video-to-mp4', `
    const V = window.ToolkitVideoFile;
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const names = []; const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    // Records a moment of canvas pictures and a tone in a format this browser records, or null if it does not.
    const record = async (mimeType, name, withPicture = true) => {
      if (!MediaRecorder.isTypeSupported(mimeType)) return null;
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
      const context = canvas.getContext('2d');
      const stream = withPicture ? canvas.captureStream(30) : new MediaStream();
      const audio = new AudioContext(); await audio.resume();
      const tone = audio.createOscillator(); const sink = audio.createMediaStreamDestination();
      tone.connect(sink); tone.start();
      stream.addTrack(sink.stream.getAudioTracks()[0]);
      const recorder = new MediaRecorder(stream, { mimeType });
      const pieces = []; recorder.ondataavailable = (event) => pieces.push(event.data);
      let frame = 0;
      const timer = setInterval(() => { context.fillStyle = ['#e5484d', '#30a46c', '#0090ff'][frame++ % 3]; context.fillRect(0, 0, 160, 90); }, 33);
      recorder.start(1000);
      await wait(2200);
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.stop(); await stopped; clearInterval(timer); stream.getTracks().forEach((track) => track.stop()); tone.stop(); await audio.close();
      return new File(pieces, name, { type: mimeType.split(';')[0] });
    };
    // Converts a file, then plays the MP4: its kind, what it holds, and whether it plays for as long and can be sought.
    const convert = async (file) => {
      const source = V.describe(await V.open(file));
      let made;
      try { made = await V.toMp4(await V.open(file)); } catch (error) { return ['refused', error instanceof V.VideoFileError, error.message, error.values]; }
      const info = V.describe(await V.open(new File([made.blob], 'out.mp4', { type: made.blob.type })));
      const element = document.createElement(made.blob.type.startsWith('audio/') ? 'audio' : 'video'); element.preload = 'auto'; element.muted = true;
      const loaded = new Promise((resolve) => { element.onloadedmetadata = () => resolve(element.duration); element.onerror = () => resolve(-1); });
      element.src = URL.createObjectURL(made.blob);
      const length = await loaded;
      let sought = length > 0;
      if (sought) {
        const seek = (time) => new Promise((resolve) => { const done = () => resolve(true); element.addEventListener('seeked', done, { once: true }); element.currentTime = time; setTimeout(() => resolve(false), 5000); });
        sought = (await seek(length / 2)) && (await seek(0.05));
      }
      // Recorders differ in which track they write first.
      const codecs = (tracks) => tracks.map((track) => track.codec).sort().join('+');
      return [made.blob.type, info.fastStart, Boolean(info.fragmented), codecs(info.tracks), codecs(source.tracks.filter((track) => track.kind === 'video' || track.kind === 'audio')), made.leftOut, Math.abs(length - source.duration) < 0.15, sought];
    };
    const results = [];
    const recordings = [
      ['video/webm;codecs=vp9,opus', 'vp9.webm'], ['video/x-matroska;codecs=avc1,opus', 'h264.mkv'], ['video/mp4', 'fragments.mp4']
    ];
    for (const [type, name] of recordings) {
      const file = await record(type, name);
      // Firefox records none of these: VP8 WebM only.
      if (!file) continue;
      const done = await convert(file);
      results.push(['a ' + name + ' recording', [done[0], done[1], done[2], done[3] === done[4], done[5], done[6], done[7]], ['video/mp4', true, false, true, [], true, true]]);
    }
    // VP8 (every browser's plain WebM recording) cannot go into an MP4.
    const vp8 = await convert(await record('video/webm', 'vp8.webm'));
    // Sound alone becomes an M4A.
    const soundFile = await record('audio/webm', 'sound.webm', false);
    const sound = await convert(soundFile);
    // The page: the sample clip (an MP4) rewritten, then a sound recording, then mistakes.
    const blobsBefore = blobs.length;
    click('#vmSample');
    for (let n = 0; n < 100 && $('#vmEditor').hidden; n += 1) await wait(50);
    const sourceLine = text('#vmSource');
    click('#vmConvert');
    for (let n = 0; n < 100 && $('#vmResult').hidden; n += 1) await wait(50);
    click('#vmDownload');
    const sample = [sourceLine.replace(/^sample-clip\\.mp4 · [^·]+ · /, ''), text('#vmTracks'), $('#vmNote').hidden, names[0], blobs.slice(blobsBefore).filter((blob) => blob.type === 'video/mp4').length];
    const files = new DataTransfer(); files.items.add(soundFile);
    $('#vmFile').files = files.files; $('#vmFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && !text('#vmSource').startsWith('sound.webm'); n += 1) await wait(50);
    const resultHidden = $('#vmResult').hidden;
    click('#vmConvert');
    for (let n = 0; n < 100 && $('#vmResult').hidden; n += 1) await wait(50);
    click('#vmDownload');
    const soundPage = [resultHidden, text('#vmTracks'), names[names.length - 1]];
    const vp8Files = new DataTransfer(); vp8Files.items.add(await record('video/webm', 'vp8.webm'));
    $('#vmFile').files = vp8Files.files; $('#vmFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && !text('#vmSource').startsWith('vp8.webm'); n += 1) await wait(50);
    click('#vmConvert');
    for (let n = 0; n < 100 && $('#vmError').hidden; n += 1) await wait(50);
    const refusedPage = [$('#vmResult').hidden, text('#vmError')];
    const junk = new DataTransfer(); junk.items.add(new File(['not a video at all'], 'notes.txt'));
    $('#vmFile').files = junk.files; $('#vmFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && $('#vmEditor').hidden === false; n += 1) await wait(50);
    const junkPage = [$('#vmEditor').hidden, text('#vmError')];
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ...results,
      ['a VP8 recording', vp8, ['refused', true, 'The picture of this video is {{codec}}, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.', { codec: 'VP8' }]],
      ['a sound recording', [sound[0], sound[1], sound[3], sound[5], sound[6], sound[7]], ['audio/mp4', true, 'Opus', [], true, true]],
      ['the sample on the page', sample, ['0:04.000 · MP4 · H.264 (AVC)', 'H.264 (AVC)', true, 'sample-clip.mp4', 1]],
      ['a sound recording on the page', soundPage, [true, 'Opus', 'sound.m4a']],
      ['a VP8 recording on the page', refusedPage, [true, 'The picture of this video is VP8, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.']],
      ['not a video', junkPage, [true, 'This file is not an MP4, MOV, WebM or Matroska video.']]];`);

  // Video to MP4 and the Video Trimmer on files ffmpeg made, read back with a
  // small MP4 reader of the test's own: every sample must be the source's
  // packet, byte for byte, with its keyframe flag and its time.
  await check('video-to-mp4', `
    const V = window.ToolkitVideoFile;
    const EXPECTED = ${VIDEO_EXPECTED};
    const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const fourcc = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
    const boxes = (bytes, start, end) => {
      const out = [];
      for (let at = start; at + 8 <= end;) {
        let size = view(bytes).getUint32(at); let head = 8;
        if (size === 1) { size = Number(view(bytes).getBigUint64(at + 8)); head = 16; } else if (size === 0) size = end - at;
        out.push({ kind: fourcc(bytes, at + 4), body: at + head, end: at + size });
        at += size;
      }
      return out;
    };
    const child = (bytes, box, kind) => boxes(bytes, box.body, box.end).find((item) => item.kind === kind);
    const hash = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('');
    // The part of a configuration box that says how to decode: for esds the
    // object type and the decoder-specific info, since its bit rates vary.
    const configHash = async (kind, bytes) => {
      if (kind !== 'esds') return hash(bytes);
      const tags = {};
      for (let at = 4; at < bytes.length;) {
        const tag = bytes[at++]; let size = 0;
        for (let n = 0; n < 4; n += 1) { const byte = bytes[at++]; size = (size << 7) | (byte & 0x7f); if (!(byte & 0x80)) break; }
        tags[tag] = bytes.subarray(at, at + size);
        at = tag === 3 ? at + 3 : tag === 4 ? at + 13 : at + size;
      }
      return hash(new Uint8Array([tags[4][0], ...(tags[5] || [])]));
    };
    async function readMp4(bytes) {
      const d = view(bytes);
      const version = (box) => bytes[box.body];
      const top = boxes(bytes, 0, bytes.length);
      const moov = top.find((box) => box.kind === 'moov');
      const mvhd = child(bytes, moov, 'mvhd');
      const movieScale = d.getUint32(mvhd.body + (version(mvhd) === 1 ? 20 : 12));
      const tracks = [];
      for (const trak of boxes(bytes, moov.body, moov.end).filter((box) => box.kind === 'trak')) {
        const mdia = child(bytes, trak, 'mdia'); const mdhd = child(bytes, mdia, 'mdhd');
        const scale = d.getUint32(mdhd.body + (version(mdhd) === 1 ? 20 : 12));
        const handler = fourcc(bytes, child(bytes, mdia, 'hdlr').body + 8);
        const stbl = child(bytes, child(bytes, mdia, 'minf'), 'stbl');
        const get = (kind) => child(bytes, stbl, kind);
        const table = (box, width, read) => Array.from({ length: d.getUint32(box.body + 4) }, (_, i) => read(box.body + 8 + i * width));
        const entryAt = get('stsd').body + 8;
        const entry = fourcc(bytes, entryAt + 4);
        // Sound entries of version 1 and 2 (QuickTime) are longer.
        const entryBoxes = boxes(bytes, entryAt + 8 + (handler === 'vide' ? 78 : ({ 1: 44, 2: 64 }[d.getUint16(entryAt + 16)] || 28)), entryAt + d.getUint32(entryAt));
        const config = entryBoxes.find((box) => ['avcC', 'hvcC', 'av1C', 'vpcC', 'esds', 'dOps'].includes(box.kind));
        const dts = []; let clock = 0;
        for (const [count, delta] of table(get('stts'), 8, (at) => [d.getUint32(at), d.getUint32(at + 4)])) for (let n = 0; n < count; n += 1) { dts.push(clock); clock += delta; }
        const offsetsInTime = [];
        const ctts = get('ctts');
        if (ctts) for (const [count, offset] of table(ctts, 8, (at) => [d.getUint32(at), version(ctts) === 1 ? d.getInt32(at + 4) : d.getUint32(at + 4)])) for (let n = 0; n < count; n += 1) offsetsInTime.push(offset);
        const stss = get('stss');
        const sync = stss ? new Set(table(stss, 4, (at) => d.getUint32(at) - 1)) : null;
        const stsz = get('stsz'); const sameSize = d.getUint32(stsz.body + 4); const count = d.getUint32(stsz.body + 8);
        const sizes = Array.from({ length: count }, (_, i) => sameSize || d.getUint32(stsz.body + 12 + i * 4));
        const co64 = get('co64');
        const chunks = co64 ? table(co64, 8, (at) => Number(d.getBigUint64(at))) : table(get('stco'), 4, (at) => d.getUint32(at));
        const runs = table(get('stsc'), 12, (at) => [d.getUint32(at), d.getUint32(at + 4)]);
        const where = [];
        chunks.forEach((chunk, index) => {
          const perChunk = runs.filter(([first]) => first - 1 <= index).pop()[1];
          for (let n = 0, at = chunk; n < perChunk && where.length < count; n += 1) { where.push(at); at += sizes[where.length - 1]; }
        });
        // The edit list: empty edits delay the track, then it starts at a media time.
        let delay = 0; let start = 0; let shownFor = null;
        const edts = child(bytes, trak, 'edts');
        if (edts) {
          const elst = child(bytes, edts, 'elst'); const wide = version(elst) === 1;
          for (const [length, media] of table(elst, wide ? 20 : 12, (at) => wide ? [Number(d.getBigUint64(at)), Number(d.getBigInt64(at + 8))] : [d.getUint32(at), d.getInt32(at + 4)])) {
            if (media === -1) delay += length / movieScale; else { start = media; shownFor = Math.round((length / movieScale) * 1e6); break; }
          }
        }
        const samples = [];
        for (let i = 0; i < count; i += 1) samples.push([Math.round(((dts[i] + (offsetsInTime[i] || 0) - start) / scale + delay) * 1e6), !sync || sync.has(i) ? 1 : 0, await hash(bytes.subarray(where[i], where[i] + sizes[i]))]);
        tracks.push({ handler, entry: config ? [entry, config.kind, await configHash(config.kind, bytes.subarray(config.body, config.end))] : [entry, 'no configuration box among', entryBoxes.map((box) => box.kind).join(' ')], samples, shownFor });
      }
      return { order: top.map((box) => box.kind).filter((kind) => kind !== 'free'), tracks };
    }
    // Compares samples with the packets they should be: the same count, bytes
    // and keyframes, and times within the tolerance (Matroska counts in ms).
    const differences = (samples, packets, tolerance, shift = 0) => {
      const found = [];
      if (samples.length !== packets.length) found.push(samples.length + ' samples, not ' + packets.length);
      samples.forEach((sample, i) => {
        const packet = packets[i]; if (!packet) return;
        if (sample[2] !== packet[2]) found.push('sample ' + i + ' has other bytes');
        if (sample[1] !== packet[1]) found.push('sample ' + i + (sample[1] ? ' is' : ' is not') + ' a keyframe');
        if (Math.abs(sample[0] - (packet[0] - shift)) > tolerance) found.push('sample ' + i + ' at ' + sample[0] + ' us, not ' + (packet[0] - shift));
      });
      return found.slice(0, 4);
    };
    const load = async (name) => new File([await (await fetch('/tests/fixtures/video/' + name)).arrayBuffer()], name);
    const results = [];
    for (const [name, tracks] of Object.entries(EXPECTED)) {
      const made = await V.toMp4(await V.open(await load(name)));
      const read = await readMp4(new Uint8Array(await made.blob.arrayBuffer()));
      const tolerance = /[.](mkv|webm)$/.test(name) ? 1000 : 1;
      /* The fragmented file has no edit list, so ffprobe shows its first
         frame at 0.2 s (after two B-frames) and stretches the first sound
         packet to meet it. The MP4 shows that frame at 0 and moves the sound
         by as much, so they stay in step. */
      const shift = name === 'fragmented.mp4' ? 200000 : 0;
      results.push([name + ': plain MP4, index first', [made.blob.type, read.order, made.leftOut], ['video/mp4', ['ftyp', 'moov', 'mdat'], []]]);
      results.push([name + ': tracks as ffmpeg writes them', read.tracks.map((track) => [track.handler, ...track.entry]), tracks.map((track) => [track.kind === 'video' ? 'vide' : 'soun', ...track.entry])]);
      results.push([name + ': every frame and sound packet', read.tracks.map((track, i) => differences(track.samples, tracks[i].packets, tolerance, shift)), tracks.map(() => [])]);
    }
    // A MOV with PCM sound: the picture alone, the sound named. ProRes: refused.
    const pcm = await V.toMp4(await V.open(await load('pcm-sound.mov')));
    const pcmRead = await readMp4(new Uint8Array(await pcm.blob.arrayBuffer()));
    results.push(['PCM sound left out', [pcm.leftOut, pcmRead.tracks.map((track) => track.handler + ' ' + track.entry[0] + ' ' + track.samples.length)], [['PCM'], ['vide avc1 5']]]);
    let prores;
    try { await V.toMp4(await V.open(await load('prores.mov'))); prores = 'converted'; } catch (error) { prores = [error instanceof V.VideoFileError, error.message, error.values]; }
    results.push(['ProRes refused', prores, [true, 'The picture of this video is {{codec}}, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.', { codec: 'Apple ProRes 422 Proxy' }]]);
    /* The Video Trimmer on the MOV: from 0.55 s to 1.2 s starts on the
       keyframe at 0.5 s, so the part holds that frame and the ones after,
       and the sound from one frame before it. The frame shown at 1.3 s is
       kept too, as the B-frames at 1.1 and 1.2 s need it, and the edit list
       stops showing at 1.2 s. Sound alone starts at 0.55 s exactly, through
       the edit list. Each sample must be the source's, shown at its source
       time less the start. */
    const mov = EXPECTED['h264-aac.mov'];
    const runOf = (samples, packets, shift) => {
      const first = packets.findIndex((packet) => packet[2] === samples[0][2]);
      return [first, differences(samples, packets.slice(first, first + samples.length), 1, shift)];
    };
    const cut = await V.trim(await V.open(await load('h264-aac.mov')), 0.55, 1.2);
    const cutRead = await readMp4(new Uint8Array(await cut.blob.arrayBuffer()));
    const [video, sound] = cutRead.tracks;
    results.push(['trimmed MOV: frames from the keyframe at 0.5 s', [runOf(video.samples, mov[0].packets, 500000), video.samples.length, video.shownFor], [[5, []], 8, 700000]]);
    results.push(['trimmed MOV: sound from the frame before the part', [runOf(sound.samples, mov[1].packets, 500000)[1], sound.samples[0][0] < 0, sound.samples[1][0] <= 0], [[], true, true]]);
    const soundCut = await V.trim(await V.open(await load('h264-aac.mov')), 0.55, 1.2, { soundOnly: true });
    const soundRead = await readMp4(new Uint8Array(await soundCut.blob.arrayBuffer()));
    const m4a = soundRead.tracks[0];
    const firstAfter = m4a.samples.find((sample) => sample[0] >= 0);
    results.push(['sound alone as M4A', [soundCut.blob.type, soundRead.order, soundRead.tracks.length, runOf(m4a.samples, mov[1].packets, 550000)[1]], ['audio/mp4', ['ftyp', 'moov', 'mdat'], 1, []]]);
    results.push(['sound alone from 0.55 to 1.2 s', [firstAfter[0] < 23220, m4a.shownFor], [true, 650000]]);
    return results;`);

  await check('image-redactor', `
    const R = window.ToolkitImageRedactor;
    click('#irSample');
    for (let n = 0; n < 40 && $('#irEditor').hidden; n += 1) await wait(50);
    await wait(150);
    const canvas = $('#irCanvas');
    const at = (x, y) => { const box = canvas.getBoundingClientRect(); return { clientX: box.left + (x / 960) * box.width, clientY: box.top + (y / 540) * box.height }; };
    const fire = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, bubbles: true, ...at(x, y) }));
    const start = [text('#irInfo'), $('#irUndo').disabled, $('#irColorGroup').hidden, $('#irStrengthGroup').hidden];
    const shownWarning = () => !$('#irWarning').hidden && $('#irWarning').getBoundingClientRect().height > 0;
    const boxWarning = shownWarning();
    fire('pointerdown', 210, 292); fire('pointermove', 330, 310); fire('pointermove', 450, 322); fire('pointerup', 450, 322);
    set('input[name="irStyle"][value="pixelate"]', true, 'change');
    const switched = [$('#irColorGroup').hidden, $('#irStrengthGroup').hidden];
    const pixelWarning = [shownWarning(), text('#irWarning').startsWith('Not safe for text.')];
    set('input[name="irStyle"][value="blur"]', true, 'change');
    const blurWarning = shownWarning();
    set('input[name="irStyle"][value="pixelate"]', true, 'change');
    fire('pointerdown', 210, 180); fire('pointermove', 520, 205); fire('pointerup', 520, 205);
    // A click on the image adds nothing; a click on an area chooses it.
    fire('pointerdown', 600, 400); fire('pointermove', 601, 401); fire('pointerup', 601, 401);
    fire('pointerdown', 300, 300); fire('pointerup', 300, 300);
    await wait(100);
    const drawn = [text('#irInfo'), $('input[name="irStyle"]:checked').value, $('#irDelete').disabled, shownWarning()];
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; const names = []; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    click('#irDownload'); await wait(500);
    const png = new Uint8Array(await blobs[0].arrayBuffer());
    const chunks = []; for (let p = 8; p < png.length;) { const size = new DataView(png.buffer).getUint32(p); chunks.push(String.fromCharCode(...png.slice(p + 4, p + 8))); p += 12 + size; }
    const bitmap = await createImageBitmap(blobs[0]); const check = document.createElement('canvas'); check.width = bitmap.width; check.height = bitmap.height;
    const draw = check.getContext('2d'); draw.drawImage(bitmap, 0, 0);
    const box = draw.getImageData(215, 296, 230, 22).data; let notBlack = 0; for (let i = 0; i < box.length; i += 4) if (box[i] || box[i + 1] || box[i + 2]) notBlack += 1;
    const email = draw.getImageData(216, 184, 300, 18).data; const colours = new Set(); for (let i = 0; i < email.length; i += 4) colours.add(email[i] + ',' + email[i + 1] + ',' + email[i + 2]);
    const untouched = [...draw.getImageData(100, 450, 1, 1).data];
    set('#irFormat', 'image/jpeg', 'change'); click('#irDownload'); await wait(500);
    const jpegBytes = new Uint8Array(await blobs[1].arrayBuffer()); const markers = [];
    for (let p = 2; p + 4 <= jpegBytes.length && jpegBytes[p] === 0xff && jpegBytes[p + 1] !== 0xda;) { markers.push(jpegBytes[p + 1].toString(16)); p += 2 + (jpegBytes[p + 2] << 8 | jpegBytes[p + 3]); }
    const jpeg = [names[1], blobs[1]?.type, markers.filter((m) => /^e[1-9a-f]$/.test(m) && m !== 'e2')];
    click('#irUndo'); await wait(50);
    const undone = text('#irInfo');
    canvas.focus(); canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(50);
    const added = [text('#irInfo'), $('#irDelete').disabled];
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); await wait(50);
    const removed = text('#irInfo');
    click('#irClear'); await wait(50);
    const cleared = [text('#irInfo'), $('#irClear').disabled];
    URL.createObjectURL = create; HTMLAnchorElement.prototype.click = anchorClick;
    const image = new ImageData(new Uint8ClampedArray([10, 0, 0, 255, 30, 0, 0, 255, 200, 0, 0, 255, 0, 0, 0, 255, 20, 0, 0, 255, 40, 0, 0, 255, 100, 0, 0, 255, 100, 0, 0, 255]), 4, 2);
    R.pixelate(image.data, 4, { x: 0, y: 0, w: 4, h: 2 }, 2);
    const flat = new ImageData(new Uint8ClampedArray(new Array(5 * 5 * 4).fill(90)), 5, 5);
    R.blur(flat.data, 5, { x: 0, y: 0, w: 5, h: 5 }, 2);
    const dot = new ImageData(5, 5); dot.data[(2 * 5 + 2) * 4] = 250; for (let i = 3; i < dot.data.length; i += 4) dot.data[i] = 255;
    R.blur(dot.data, 5, { x: 1, y: 1, w: 3, h: 3 }, 1);
    return [['loaded', start, ['960 × 540 · 0 areas covered', true, false, true]], ['style switches its setting', switched, [true, false]],
      ['text warning beside pixels and blur only', [boxWarning, pixelWarning, blurWarning], [false, [true, true], true]],
      ['two areas, a click chooses one', drawn, ['960 × 540 · 2 areas covered', 'box', false, false]],
      ['PNG holds only image data', [...new Set(chunks)], ['IHDR', 'IDAT', 'IEND']], ['solid box', notBlack, 0], ['pixels', colours.size < 60, true],
      ['outside untouched', untouched, [255, 255, 255, 255]], ['names', [names[0], jpeg[0], jpeg[1]], ['sample-screenshot-redacted.png', 'sample-screenshot-redacted.jpg', 'image/jpeg']], ['JPEG has no EXIF or other app data', jpeg[2], []],
      ['undo', undone, '960 × 540 · 1 area covered'], ['Enter adds an area', added, ['960 × 540 · 2 areas covered', false]],
      ['Delete removes it', removed, '960 × 540 · 1 area covered'], ['remove all', cleared, ['960 × 540 · 0 areas covered', true]],
      ['block averages', [...image.data].filter((_, i) => i % 4 === 0), [25, 25, 100, 100, 25, 25, 100, 100]],
      ['blur keeps a flat colour', flat.data.every((v) => v === 90), true],
      ['blur stays in its area', [dot.data[0], dot.data[(2 * 5 + 2) * 4] < 250, dot.data[(1 * 5 + 1) * 4] > 0, dot.data[(2 * 5 + 2) * 4 + 3]], [0, true, true, 255]],
      ['clamped', R.clampRect({ x: -5, y: 2.5, w: 10, h: -3 }, 20, 20), { x: 0, y: 0, w: 5, h: 3 }],
      ['outside the image', R.clampRect({ x: 30, y: 0, w: 5, h: 5 }, 20, 20), null],
      ['hit test', [R.hitTest([{ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }], 7, 7, 1), R.hitTest([{ x: 0, y: 0, w: 10, h: 10 }], 10.5, 10.5, 1), R.hitTest([{ x: 0, y: 0, w: 10, h: 10 }], 30, 30, 1)], [{ index: 1, corner: false }, { index: 0, corner: true }, null]],
      ['effect size', [R.effectSize(6, 960, 540), R.effectSize(1, 4000, 3000), R.effectSize(10, 100, 100)], [14, 13, 22]],
      ['file names', [R.outputName('Screenshot 2026.png', 'png'), R.outputName('a/b.jpeg', 'jpg')], ['Screenshot 2026-redacted.png', 'a-b-redacted.jpg']],
      ['PNG text and EXIF dropped', (() => {
        const chunk = (kind, size) => [0, 0, 0, size, ...[...kind].map((c) => c.charCodeAt(0)), ...new Array(size).fill(1), 9, 9, 9, 9];
        const built = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', 13), ...chunk('tEXt', 6), ...chunk('eXIf', 4), ...chunk('sRGB', 1), ...chunk('IDAT', 3), ...chunk('IEND', 0)]);
        const out = new Uint8Array(R.cleanPng(built.buffer)); const kinds = [];
        for (let p = 8; p < out.length;) { kinds.push(String.fromCharCode(...out.slice(p + 4, p + 8))); p += 12 + new DataView(out.buffer).getUint32(p); }
        return [kinds, out.length, R.cleanPng(new Uint8Array([1, 2, 3]).buffer).byteLength];
      })(), [['IHDR', 'sRGB', 'IDAT', 'IEND'], 8 + 25 + 13 + 15 + 12, 3]]];`);

  await check('semver-calculator', `
    set('#svRange', '^0.2.3'); set('#svVersions', '0.2.3\\n0.2.9\\n0.3.0\\n0.2.4-beta.1\\nnope'); await wait(100);
    const rows = [...document.querySelectorAll('#svResults tr')].map((row) => row.cells[0].textContent + '=' + row.cells[1].textContent);
    const meaning = text('#svMeaning');
    const summary = text('#svSummary');
    set('#svPrerelease', true, 'change'); await wait(100);
    const withPre = text('#svSummary');
    set('#svLeft', '1.0.0-alpha.10'); set('#svRight', '1.0.0-alpha.9'); await wait(100);
    const compare = text('#svCompare');
    set('#svBump', '1.4.2-rc.1'); set('#svPreid', 'rc'); await wait(100);
    const bumps = [...document.querySelectorAll('#svBumps tr')].map((row) => row.cells[0].textContent + '=' + row.cells[1].textContent);
    return [['caret on 0.x', meaning, { includes: '>=0.2.3 <0.3.0-0' }], ['sorted results', rows.slice(0, 4), ['0.3.0=No', '0.2.9=Matches', '0.2.4-beta.1=No', '0.2.3=Matches']],
      ['invalid version', rows[4], 'nope=Not a valid version'], ['summary', summary, '2 of 4 versions match; the highest is 0.2.9.'],
      ['include pre-releases', withPre, '3 of 4 versions match; the highest is 0.2.9.'],
      ['numeric pre-release order', compare, { includes: '1.0.0-alpha.10 > 1.0.0-alpha.9' }],
      ['bumps from a pre-release', bumps, ['major=2.0.0', 'minor=1.5.0', 'patch=1.4.2', 'premajor=2.0.0-rc.0', 'preminor=1.5.0-rc.0', 'prepatch=1.4.3-rc.0', 'prerelease=1.4.2-rc.2']]];`);

  await check('rot13', `
    set('#rot13Input', 'Hello, World! İ 123');
    click('#rot13ApplyBtn');
    const once = value('#rot13Output');
    set('#rot13Input', once); click('#rot13ApplyBtn');
    return [['ROT13', once, 'Uryyb, Jbeyq! İ 123'], ['round trip', value('#rot13Output'), 'Hello, World! İ 123']];`);

  await check('hash', `
    set('#hashInput', 'abc'); click('#hashGenBtn'); await wait(300);
    const all = text('#hashResults');
    return [
      ['SHA-1 abc', all, { includes: 'a9993e364706816aba3e25717850c26c9cd0d89d' }],
      ['SHA-256 abc', all, { includes: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }],
      ['SHA-512 abc', all, { includes: 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f' }]
    ];`);

  await check('url-codec', `
    set('#urlInput', 'a b&c=ç/ü?#'); click('#urlEncodeBtn');
    const encoded = value('#urlOutput');
    set('#urlInput', '%E2%82%AC%20x'); click('#urlDecodeBtn');
    return [['encode', encoded, 'a%20b%26c%3D%C3%A7%2F%C3%BC%3F%23'], ['decode', value('#urlOutput'), '€ x']];`);

  await check('temperature', `
    set('#tempC', '100'); await wait(50);
    const boil = [value('#tempF'), value('#tempK'), value('#tempRa'), value('#tempRe')].map(Number);
    set('#tempF', '-40'); await wait(50);
    return [['100 °C → F, K, Ra, Ré', boil, [212, 373.15, 671.67, 80]], ['-40 °F → °C', Number(value('#tempC')), -40]];`);

  await check('percentage', `
    set('#m1x', '15'); set('#m1y', '200');
    set('#m2x', '50'); set('#m2y', '75');
    set('#m3x', '30'); set('#m3y', '120');
    await wait(50);
    return [['15% of 200', text('#m1res'), '30'], ['50 is ?% of 75', text('#m2res'), { includes: '66.6666' }], ['30 → 120 change', text('#m3res'), '+300%']];`);

  await check('aspect-ratio', `
    set('#arW', '1920'); set('#arH', '1080'); await wait(50);
    const ratio = text('#arRatioOut');
    set('#arOrigW', '1920'); set('#arOrigH', '1080'); set('#arKnownSide', 'W', 'change'); set('#arKnownVal', '1280'); await wait(50);
    return [['1920×1080 ratio', ratio, { includes: '16 : 9' }], ['resize width 1280', Number(value('#arOtherVal')), 720]];`);

  await check('color-converter', `
    set('#colorHex', '#ff8000'); await wait(50);
    return [['hex → rgb', value('#colorRGB').replace(/\\s/g, ''), 'rgb(255,128,0)'], ['hex → hsl', value('#colorHSL').replace(/\\s/g, ''), 'hsl(30,100%,50%)']];`);

  await check('csv-to-json', `
    set('#csv2j-input', 'name,city\\n"Doe, Jane",İzmir\\n"Say ""hi""",Ankara');
    click('#csv2j-btn');
    return [['quoted CSV', JSON.parse(value('#csv2j-output')), [{ name: 'Doe, Jane', city: 'İzmir' }, { name: 'Say "hi"', city: 'Ankara' }]]];`);

  await check('find-replace', `
    set('#fr-input', 'Cat cat CAT'); set('#fr-find', 'cat'); set('#fr-replace', 'dog');
    set('#fr-case', false, 'change'); set('#fr-regex', false, 'change'); set('#fr-global', true, 'change');
    click('#fr-replace-btn');
    const insensitive = value('#fr-output');
    set('#fr-case', true, 'change'); click('#fr-replace-btn');
    const sensitive = value('#fr-output');
    set('#fr-input', 'a.b.c'); set('#fr-find', '.'); set('#fr-replace', '-'); set('#fr-case', false, 'change');
    click('#fr-replace-btn');
    const literalDot = value('#fr-output');
    set('#fr-regex', true, 'change'); set('#fr-input', '2024-01-05'); set('#fr-find', '(\\\\d+)-(\\\\d+)-(\\\\d+)'); set('#fr-replace', '$3/$2/$1');
    click('#fr-replace-btn');
    return [['case-insensitive', insensitive, 'dog dog dog'], ['case-sensitive', sensitive, 'Cat dog CAT'], ['literal dot', literalDot, 'a-b-c'], ['regex groups', value('#fr-output'), '05/01/2024']];`);

  await check('json-formatter', `
    set('#jsonInput', '{"b":[1,2],"a":"ç"}'); click('#jsonBeautifyBtn');
    const pretty = value('#jsonOutput');
    click('#jsonMinifyBtn');
    const minified = value('#jsonOutput');
    const falsy = [];
    for (const raw of ['0', 'false', 'null', '""']) { set('#jsonInput', raw); click('#jsonBeautifyBtn'); falsy.push(value('#jsonOutput')); }
    set('#jsonInput', '{"a":[1,{"b":null}],"e":{},"s":"x"}');
    set('#jsonIndent', '4', 'change'); click('#jsonBeautifyBtn');
    const four = value('#jsonOutput').split('\\n')[1];
    set('#jsonIndent', 'tab', 'change');
    const tab = value('#jsonOutput').split('\\n')[1];
    set('input[name="jsonView"][value="tree"]', true, 'change'); await wait(20);
    const tree = { textHidden: $('#jsonOutput').hidden, open: document.querySelectorAll('#jsonTree details[open]').length, text: $('#jsonTree').innerText.replace(/\\s+/g, ' ').trim() };
    click('#jsonExpandBtn');
    const expanded = document.querySelectorAll('#jsonTree details[open]').length + '/' + document.querySelectorAll('#jsonTree details').length;
    set('#jsonInput', JSON.stringify(Array.from({ length: 450 }, (_, index) => index))); click('#jsonBeautifyBtn');
    const firstBatch = document.querySelectorAll('#jsonTree .json-children > .json-row').length;
    click('.json-more'); click('.json-more');
    const allRows = document.querySelectorAll('#jsonTree .json-children > .json-row').length;
    return [['beautify', pretty, '{\\n  "b": [\\n    1,\\n    2\\n  ],\\n  "a": "ç"\\n}'], ['minify', minified, '{"b":[1,2],"a":"ç"}'],
      ['0, false, null and "" are valid JSON', falsy, ['0', 'false', 'null', '""']],
      ['4-space indent', four, '    "a": ['], ['tab indent re-formats at once', tab, '\\t"a": ['],
      ['tree view', tree, { textHidden: true, open: 2, text: '{3 keys "a": [2 items 0: 1, 1: {…}1 key ], "e": {}, "s": "x" }' }],
      ['expand all', expanded, '3/3'],
      ['450 items drawn 200 at a time', [firstBatch, allRows, $('.json-more')], [200, 450, null]]];`);

  await check('json-minifier', `
    set('#jmin-input', '{ "a" : [ 1 , 2 ] ,\\n "s": " x  y " }'); click('#jmin-btn');
    return [['minify keeps string spaces', value('#jmin-output'), '{"a":[1,2],"s":" x  y "}']];`);

  await check('json-sorter', `
    set('#jsort-input', '{"b":1,"a":{"d":1,"c":2}}'); set('#jsort-dir', false, 'change'); click('#jsort-btn');
    return [['sorted keys (nested)', JSON.stringify(JSON.parse(value('#jsort-output'))), '{"a":{"c":2,"d":1},"b":1}']];`);

  await check('json-validator', `
    set('#jval-input', '{"a":1}'); click('#jval-btn'); await wait(50);
    const good = text('#jval-badge');
    set('#jval-input', '{"a":1,}'); click('#jval-btn'); await wait(50);
    return [['valid badge', good.toLowerCase(), { includes: 'valid' }], ['invalid badge', text('#jval-badge').toLowerCase(), { includes: 'invalid' }]];`);

  await check('text-diff', `
    const line = (node) => node.className.replace(/^diff-line diff-line--/, '') + ':' + [...node.children].map((part) => part.textContent).join(' ').replace(/\\s+/g, ' ').trim();
    const rows = (selector) => [...document.querySelectorAll(selector)].map(line);
    set('#diffA', 'Pack the map\\nBring tea\\nMeet at nine\\nsame end');
    set('#diffB', 'Pack the map\\nBring warm tea\\nMeet at ten\\nextra\\nsame end');
    click('#diffCompareBtn'); await wait(30);
    const summary = text('#diffSummary');
    const unified = rows('#diffOutput > .diff-line');
    const marks = [...document.querySelectorAll('.diff-word')].map((node) => node.textContent);
    set('input[name="diffView"][value="split"]', true, 'change'); await wait(30);
    const split = [...document.querySelectorAll('.diff-row')].map((row) => [...row.children].map(line).join(' | '));
    set('input[name="diffView"][value="unified"]', true, 'change');
    set('#diffA', 'Hello   World\\nkeep'); set('#diffB', 'hello world\\nkeep'); click('#diffCompareBtn'); await wait(30);
    const strict = text('#diffSummary');
    set('#diffIgnoreSpace', true, 'change'); await wait(30);
    const spaceOnly = text('#diffSummary');
    set('#diffIgnoreCase', true, 'change'); await wait(30);
    const both = text('#diffSummary');
    // 3000 lines with a change in the middle: the common start and end are set aside.
    const long = Array.from({ length: 3000 }, (_, index) => 'line ' + index);
    const edited = long.slice(); edited[1500] = 'changed';
    set('#diffIgnoreSpace', false, 'change'); set('#diffIgnoreCase', false, 'change');
    set('#diffA', long.join('\\n')); set('#diffB', edited.join('\\n')); click('#diffCompareBtn'); await wait(30);
    return [
      ['summary', summary, '+ 3 additions − 2 deletions ≡ 2 unchanged'],
      ['unified rows with old and new line numbers', unified, ['same:1 1 Pack the map', 'del:2 − Bring tea', 'del:3 − Meet at nine', 'add:2 + Bring warm tea', 'add:3 + Meet at ten', 'add:4 + extra', 'same:4 5 same end']],
      ['changed words marked', marks, ['nine', 'warm', 'ten']],
      ['side by side pairs', split, ['same:1 Pack the map | same:1 Pack the map', 'del:2 − Bring tea | add:2 + Bring warm tea', 'del:3 − Meet at nine | add:3 + Meet at ten', 'empty: | add:4 + extra', 'same:4 same end | same:5 same end']],
      ['case and spaces differ', strict, '+ 1 addition − 1 deletion ≡ 1 unchanged'],
      ['ignoring whitespace only', spaceOnly, '+ 1 addition − 1 deletion ≡ 1 unchanged'],
      ['ignoring whitespace and case', both, '✓ No differences with the chosen options.'],
      ['3000-line file', text('#diffSummary'), '+ 1 addition − 1 deletion ≡ 2999 unchanged']
    ];`);

  await check('regex-tester', `
    // The pattern runs in a worker, so results arrive a moment later, on a busy computer much later.
    const settle = async () => {
      for (let turn = 0; turn < 250 && !$('#regexStats').textContent && $('#regexError').hidden; turn += 1) await wait(20);
    };
    set('#regexTest', 'Date: 2024-01-05, 2025-12-31');
    set('#regexPattern', '(?<y>\\\\d{4})-(\\\\d{2})-(\\\\d{2})'); set('#regexFlags', 'g'); set('#regexReplace', '$3/$2/$<y> [$&]'); await settle();
    const all = [value('#regexResult'), text('#regexReplaceCount'), text('#regexStats'), text('.group-value')];
    set('#regexFlags', ''); await settle();
    const first = [value('#regexResult'), text('#regexReplaceCount')];
    set('#regexFlags', 'gi'); set('#regexReplace', ''); await settle();
    const removed = value('#regexResult');
    set('#regexPattern', '(');
    const invalid = [$('#regexError').hidden, value('#regexResult')];
    // A pattern that backtracks for ever is stopped and the page keeps working.
    set('#regexTest', 'a'.repeat(40) + '!'); set('#regexPattern', '(a+)+$');
    const tick = performance.now(); await wait(20); const responsive = performance.now() - tick < 200;
    await wait(800);
    const stopped = [$('#regexError').hidden, text('#regexError').startsWith('The pattern took longer than half a second'), text('#regexStats')];
    set('#regexPattern', 'a+!'); await settle();
    const recovered = [$('#regexError').hidden, text('#regexStats')];
    // Only the first 5000 matches are drawn, so a huge result cannot freeze the page.
    set('#regexTest', 'ab'.repeat(6000)); set('#regexFlags', 'g'); set('#regexPattern', 'b'); await settle();
    const capped = [text('#regexStats'), document.querySelectorAll('#regexHighlight mark').length, $('#regexHighlight').textContent.length];
    return [
      ['replace every match with groups', all, ['Date: 05/01/2024 [2024-01-05], 31/12/2025 [2025-12-31]', '2 replacement(s) made', '2 matches', '2024']],
      ['without g only the first', first, ['Date: 05/01/2024 [2024-01-05], 2025-12-31', '1 replacement(s) made']],
      ['empty replacement removes', removed, 'Date: , '],
      ['invalid pattern clears the result', invalid, [false, '']],
      ['runaway pattern stopped', [responsive, stopped], [true, [false, true, '']]], ['works again after a stop', recovered, [true, '1 match']],
      ['highlights capped', capped, ['6000 matches · Only the first 5000 matches are highlighted.', 5000, 12000]]
    ];`);

  await check('markdown', `
    const files = [];
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { files.push(blob); return 'blob:test'; };
    const anchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { files.push(this.download); };
    set('#mdInput', '# Işık & Çay <b>x</b>\\n\\nSome **bold** [site](https://example.com).');
    click('#mdHtmlBtn');
    const page = await files[0].text();
    set('#mdInput', '');
    click('#mdHtmlBtn');
    URL.createObjectURL = createObjectURL;
    HTMLAnchorElement.prototype.click = anchorClick;
    return [
      ['file name from the first heading', files[1], 'isik-cay-b-x-b.html'],
      ['HTML type', files[0].type, 'text/html;charset=utf-8'],
      ['standalone page', page.startsWith('<!DOCTYPE html>') && page.includes('<meta charset="utf-8" />') && !page.includes('<script'), true],
      ['escaped title', page.match(/<title>(.*)<\\/title>/)[1], 'Işık &amp; Çay &lt;b&gt;x&lt;/b&gt;'],
      ['body is the preview', page.includes('<p>Some <strong>bold</strong> <a href="https://example.com"'), true],
      ['nothing to download when empty', files.length, 2]
    ];`);

  // 1.8.1: the bugs found by the tool review.
  await check('sql-formatter', `
    set('#sql-input', "select a from t where b = 'it''s  two' -- note\\nand c in (select d from e)"); set('#sql-upper', true, 'change'); click('#sql-btn');
    return [['escaped quote, spaces in a string, comment and subquery kept', value('#sql-output'),
      "SELECT a\\nFROM t\\nWHERE b = 'it''s  two' -- note\\n  AND c IN (\\n    SELECT d\\n    FROM e\\n  )"]];`);

  await check('yaml-to-json', `
    set('#y2j-input', 'services:\\n  web:\\n    image: "nginx:1.25"  # pinned\\n    ports: [80, "443:443"]\\n    command: |\\n      run\\n      serve\\nbase: &b {x: 1}\\nchild:\\n  <<: *b\\n  y: 0o17'); click('#y2j-btn');
    return [['flow lists, block text, anchors, merges', JSON.parse(value('#y2j-output')),
      { services: { web: { image: 'nginx:1.25', ports: [80, '443:443'], command: 'run\\nserve\\n' } }, base: { x: 1 }, child: { x: 1, y: 15 } }]];`);

  await check('base64', `
    set('#b64Input', '8J-Ri0hp'); click('#b64DecodeBtn');
    const urlSafe = value('#b64Output');
    set('#b64Input', 'SGVs\\nbG8'); click('#b64DecodeBtn');
    const wrapped = value('#b64Output');
    set('#b64UrlSafe', true, 'change'); set('#b64Input', '👋Hi??'); click('#b64EncodeBtn');
    return [['URL-safe alphabet', urlSafe, '👋Hi'], ['line breaks and no padding', wrapped, 'Hello'], ['URL-safe output', value('#b64Output'), '8J-Ri0hpPz8']];`);

  await check('number-base', `
    set('#numDec', '255'); set('#numDec', '12.5');
    const stale = [value('#numBin'), value('#numHex'), $('#numError').hidden];
    set('#numHex', '0xFF'); const prefixed = value('#numDec');
    set('#numBin', '1111 0000'); const grouped = value('#numDec');
    return [['invalid input clears the others and explains', stale, ['', '', false]], ['0x prefix', prefixed, '255'], ['grouped binary', grouped, '240'], ['error gone', $('#numError').hidden, true]];`);

  await check('color-converter', `
    const read = (input) => { set('#colorHex', input); return [value('#colorRGB'), $('#colorError').hidden]; };
    return [['8-digit hex keeps alpha', read('#ff000080'), ['rgba(255, 0, 0, 0.502)', true]], ['short hex', read('abc'), ['rgb(170, 187, 204)', true]],
      ['colour name', read('rebeccapurple'), ['rgb(102, 51, 153)', true]], ['hsl with alpha', read('hsl(120 100% 25% / 50%)'), ['rgba(0, 128, 0, 0.5)', true]],
      ['unknown colour', read('not a colour')[1], false], ['alpha in OKLCH', (read('#ff000080'), value('#colorOKLCH')), 'oklch(62.8% 0.258 29.2 / 0.502)']];`);

  await check('hex-codec', `
    set('#hexInput', '0x48, 0x69'); click('#hexDecodeBtn');
    const prefixed = value('#hexOutput');
    set('#hexInput', 'zz'); click('#hexDecodeBtn');
    return [['0x and commas', prefixed, 'Hi'], ['an error clears the old result', value('#hexOutput'), '']];`);

  await check('timestamp', `
    set('#tsUnixInput', '1700000000000'); click('#tsSecBtn'); click('#tsToDateBtn'); await wait(30);
    const result = text('#tsUnixResult');
    return [['13 digits read as milliseconds', result, { includes: '2023-11-14T22:13:20.000Z' }], ['and says so', result, { includes: 'Read as milliseconds' }]];`);

  await check('case-converter', `
    const card = (label) => [...document.querySelectorAll('#caseGrid .case-card')].find((node) => node.querySelector('.case-type-label').textContent === label).querySelector('.case-value').textContent;
    set('#caseInput', 'İSTANBUL IŞIK'); await wait(20);
    const turkish = card('lowercase');
    set('#caseInput', 'XMLHttpRequest userID'); await wait(20);
    return [['Turkish text lowers by Turkish rules', turkish, 'istanbul ışık'], ['English text keeps I → i', card('lowercase'), 'xmlhttprequest userid'],
      ['camelCase words are split', card('snake_case'), 'xml_http_request_user_id'], ['CONSTANT_CASE', card('CONSTANT_CASE'), 'XML_HTTP_REQUEST_USER_ID']];`);

  await check('deduplicate-lines', `
    set('#dd-case-insensitive', true, 'change'); set('#dd-input', 'IŞIK\\nışık\\nİstanbul\\nistanbul\\nIstanbul'); click('#dd-dedup-btn');
    return [['Turkish and English case folding', value('#dd-output'), 'IŞIK\\nİstanbul']];`);

  await check('text-sorter', `
    set('#ts-input', 'şeker\\nsu\\nırmak\\nİnci\\nfile10\\nfile2\\nçay\\ncam'); click('#ts-sort-btn');
    return [['Turkish alphabet and natural numbers', value('#ts-output'), 'cam\\nçay\\nfile2\\nfile10\\nırmak\\nİnci\\nsu\\nşeker']];`);

  // Every CSV tool reads through core/csv.js. Nothing in a cell may be lost or changed without an error.
  await check('csv-to-json', `
    const C = window.ToolkitCsv;
    let said = '';
    window.showToast = (message) => { said = message; };
    const convert = (text, delimiter = 'auto') => {
      set('#csv2j-delimiter', delimiter, 'change'); set('#csv2j-input', text); click('#csv2j-btn');
      return [value('#csv2j-output') ? JSON.parse(value('#csv2j-output')) : null, said];
    };
    const done = 'Converted to JSON!';
    return [
      ['a row wider than the header keeps every cell', convert('a,b\\nx,y,z\\n1,2'), [[{ a: 'x', b: 'y', column_3: 'z' }, { a: '1', b: '2', column_3: '' }], done]],
      ['a delimiter at the end of every line makes no column', convert('a,b,\\n1,2,\\n3,,'), [[{ a: '1', b: '2' }, { a: '3', b: '' }], done]],
      ['two headers with one name keep both columns', convert('a,a,a_2,\\n1,2,3,4'), [[{ a: '1', a_3: '2', a_2: '3', column_4: '4' }], done]],
      ['spaces at either end of a cell stay', convert('a,b\\n x ,tail \\n'), [[{ a: ' x ', b: 'tail ' }], done]],
      ['tab-separated text whose first header is empty', convert('\\tb\\n1\\t2'), [[{ column_1: '1', b: '2' }], done]],
      ['last cells of a tab-separated row are empty', convert('a\\tb\\tc\\n1\\t\\t', 'tab'), [[{ a: '1', b: '', c: '' }], done]],
      ['a quote inside an unquoted cell', convert('size,part\\n5" pipe,x"y'), [[{ size: '5" pipe', part: 'x"y' }], done]],
      ['spaces around a quoted cell', convert('name, "full, name" \\nx, "y, z"'), [[{ name: 'x', 'full, name': 'y, z' }], done]],
      ['an unclosed quote', convert('a,b\\n\\n"x,y'), [null, 'Line 3: A quoted field is not closed.']],
      ['text after a closing quote', convert('a,b\\n"x"y,z'), [null, 'Line 2: There is text after a closing quote.']],
      ['only a header', convert('a,b'), [null, 'CSV needs at least a header and one data row.']],
      ['rows of delimiters at the end, a byte order mark and empty lines', convert('\\uFEFF\\n \\na,b\\r\\n1,"2\\r\\n3"\\r\\n,\\r\\n'), [[{ a: '1', b: '2\\n3' }], done]],
      ['delimiters inside quotes are not counted', C.detect('"a;b;c",d\\n'), ','], ['a quote in a header does not hide the delimiter', C.detect('5" pipe;b\\n1,2,3'), ';'],
      ['names that differ only in case', C.columnNames(['ID', 'id', 'column_4'], 4, (name) => name.toLowerCase()), ['ID', 'id_2', 'column_4', 'column_4_2']]];`);
  // A list of 200,000 items is too long to be the arguments of one call.
  await check('jsonpath-tester', `
    const list = Array(200000).fill({ a: 1 });
    return [['every item of a long list', window.ToolkitJsonPath.evaluate(list, '$[*]').length, 200000], ['the same further in', window.ToolkitJsonPath.evaluate({ list }, '$..[*]').length, 400001]];`);
  await check('html-to-markdown', `
    const lines = (html) => window.ToolkitHtmlToMarkdown.convert(html).split('\\n').length;
    return [['a table of 150,000 rows', lines('<table>' + '<tr><td>1</td></tr>'.repeat(150000) + '</table>'), 150001], ['150,000 paragraphs', lines('<div>' + '<p>a</p>'.repeat(150000) + '</div>'), 299999]];`);
  await check('markdown-table', `
    const table = window.ToolkitMarkdownTable.parse('a,b\\n' + '1,2\\n'.repeat(200000));
    return [['the first 500 of 200,001 rows', [table.rows.length, table.cut, table.rows[1]], [500, true, ['1', '2']]]];`);
  await check('csv-to-sql', `
    const api = window.ToolkitCsvToSql; const csv = window.ToolkitCsv;
    const sql = (text, more = {}) => api.generate(api.readInput(text, 'csv', true), { table: 'shop.items', dialect: 'sqlite', batch: 100, create: true, ...more }).sql;
    const dotted = sql('user.name,constructor,__proto__\\nMira,Ferrari,x');
    const many = sql('id,name\\n' + Array.from({ length: 200000 }, (_, n) => n + ',a').join('\\n'), { batch: Infinity }).split('\\n').length;
    set('#c2sInput', 'id\\n1'); await wait(20);
    const before = value('#c2sOutput');
    const real = Object.hasOwn;
    Object.hasOwn = () => { throw new RangeError('made for the test'); };
    set('#c2sInput', 'id\\n2'); Object.hasOwn = real; await wait(20);
    const after = [value('#c2sOutput'), $('#c2sError').hidden, text('#c2sError')]; set('#c2sInput', 'id\\n3'); await wait(20);
    const json = api.generate(api.readInput('[{"id":1,"constructor":"Ferrari"},{"id":2}]', 'json', true), { table: 'cars', dialect: 'sqlite', batch: 100 }).sql;
    const began = performance.now(); const names = csv.columnNames(Array(16384).fill('a'), 16384); const quick = performance.now() - began < 1000;
    return [['a dot belongs to the column, and names of Object are names', dotted, 'CREATE TABLE "shop"."items" (\\n  "user.name" TEXT,\\n  "constructor" TEXT,\\n  "__proto__" TEXT\\n);\\n\\nINSERT INTO "shop"."items" ("user.name", "constructor", "__proto__") VALUES (\\'Mira\\', \\'Ferrari\\', \\'x\\');'],
      ['200,000 rows', many, 200006], ['an unexpected error leaves no old result and is told', [before !== '', ...after, $('#c2sError').hidden], [true, '', false, 'The SQL could not be written: made for the test', true]],
      ['a JSON row without a field called constructor', json, 'INSERT INTO "cars" ("id", "constructor") VALUES\\n  (1, \\'Ferrari\\'),\\n  (2, NULL);'],
      ['one header thousands of times', [names[1], names[16383], new Set(names).size, quick], ['a_2', 'a_16384', 16384, true]], ['numbers of a name already written', csv.columnNames(['a', 'a_2', 'a', 'a'], 4), ['a', 'a_2', 'a_3', 'a_4']],
      ['commas within numbers', csv.parse('1,5;2,5\\n3,5;4'), [['1,5', '2,5'], ['3,5', '4']]], ['commas between words', csv.parse('a,b;c,d'), [['a', 'b;c', 'd']]], ['two commas in one cell are no decimal signs', csv.parse('1,2,3;4,5'), [['1', '2', '3;4', '5']]], ['only numbers', csv.parse('1,5,2'), [['1', '5', '2']]],
      ['the line sep= of Excel', csv.parse('sep=;\\r\\na,b;c'), [['a,b', 'c']]], ['a header called sep=', csv.parse('sep=x,b\\n1,2'), [['sep=x', 'b'], ['1', '2']]]];
  `);
  await check('csv-to-sql', `
    const api = window.ToolkitCsvToSql;
    const read = (text) => { const { columns, rows } = api.readInput(text, 'auto', true); return [columns, rows]; };
    return [['spaces at the end of the last cell', read('a,b\\nx,tail '), [['a', 'b'], [['x', 'tail ']]]],
      ['tab-separated text whose first header is empty', read('\\tb\\n1\\t2'), [['column_1', 'b'], [['1', '2']]]],
      ['more cells than headers', read('a, a\\n1,2,3'), [['a', 'a_2', 'column_3'], [['1', '2', '3']]]]];`);
  await check('csv-viewer', `
    let said = '';
    window.showToast = (message) => { said = message; };
    const show = (text) => { set('#csvViewerInput', text); click('#csvViewerRun'); return [...document.querySelectorAll('#csvViewerResult tr')].map((row) => [...row.cells].map((cell) => cell.textContent)); };
    return [['tab-separated', show('a\\tb\\n1\\t 2 '), [['a', 'b'], ['1', ' 2 ']]], ['a quote inside a cell', show('a,b\\n5" pipe,x\\n6" pipe,y'), [['a', 'b'], ['5" pipe', 'x'], ['6" pipe', 'y']]],
      ['an unclosed quote', [show('a,b\\n"x,y'), said], [[], 'Line 2: A quoted field is not closed.']]];`);
  await check('markdown-table', `
    const kept = value('#mtOutput');
    set('#mtInput', 'a,b\\n"x,y'); click('#mtImport'); await wait(50);
    return [['an unclosed quote is refused and the table stays', [text('#mtNote'), $('#mtNote').dataset.kind, value('#mtOutput') === kept], ['Line 2: A quoted field is not closed.', 'error', true]],
      ['a quote inside a cell', window.ToolkitMarkdownTable.parse('a,b\\n5" pipe,x').rows, [['a', 'b'], ['5" pipe', 'x']]]];`);
  await check('csv-to-json', `
    set('#csv2j-input', 'ad;yaş;şehir\\nAli;30;"İzmir; Karşıyaka"'); click('#csv2j-btn');
    return [['semicolon CSV is detected', JSON.parse(value('#csv2j-output')), [{ ad: 'Ali', 'yaş': '30', 'şehir': 'İzmir; Karşıyaka' }]]];`);

  await check('password-strength', `
    const rate = (password) => { set('#psInput', password); return [text('#psLabel'), text('#psFeedback')]; };
    const [team, teamHints] = rate('Galatasaray1905'); const [leet, leetHints] = rate('P@ssw0rd!'); const [row] = rate('qwerty123'); const [random] = rate('Xk9#vR2!pLq7$wE4');
    return [['word + year is weak', /weak/i.test(team), true], ['says why', teamHints, { includes: 'common word' }], ['and about the year', teamHints, { includes: 'year' }],
      ['letter swaps do not hide a word', /weak/i.test(leet) && leetHints.includes('common word'), true], ['common password', row, 'Very Weak'], ['random stays strong', random, 'Very Strong']];`);

  await check('favicon-generator', `
    const api = window.ToolkitFavicon;
    const ico = await api.icoFile();
    const view = new DataView(ico.buffer);
    const entries = [0, 1, 2].map((index) => [ico[6 + index * 16], view.getUint32(6 + index * 16 + 12, true)]);
    const pngAt = entries.every(([, offset]) => ico[offset] === 0x89 && ico[offset + 1] === 0x50);
    const manifest = JSON.parse(api.manifest());
    let zip;
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { zip = blob; return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {};
    click('#fgZip'); await wait(1500);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const bytes = new Uint8Array(await zip.arrayBuffer()); const names = []; const zipView = new DataView(bytes.buffer);
    for (let at = 0; at + 46 < bytes.length; at += 1) if (zipView.getUint32(at, true) === 0x02014b50) { const length = zipView.getUint16(at + 28, true); names.push(new TextDecoder().decode(bytes.slice(at + 46, at + 46 + length))); }
    // An all-red image fills the icon; a transparent circle leaves the corners empty.
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 600;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 600, 600);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([blob], 'red.png', { type: 'image/png' }));
    set('input[name="fgSource"][value="image"]', true, 'change'); $('#fgImage').files = files.files; $('#fgImage').dispatchEvent(new Event('change')); await wait(300);
    set('#fgShape', 'circle', 'change'); set('#fgTransparent', true, 'change'); await wait(50);
    const pixel = (id, x, y) => [...document.getElementById(id).getContext('2d').getImageData(x, y, 1, 1).data];
    return [['ICO holds 16, 32 and 48', entries.map(([size]) => size), [16, 32, 48]], ['ICO images are PNG', pngAt, true],
      ['manifest', [manifest.icons.length, manifest.display, manifest.icons[1].sizes], [2, 'standalone', '512x512']],
      ['ZIP contents', names, ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png', 'site.webmanifest', 'favicon-snippet.html']],
      ['snippet', value('#fgSnippet'), { includes: '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />' }],
      ['image fills the centre', pixel('fgCanvas512', 256, 256), [255, 0, 0, 255]], ['transparent corner', pixel('fgCanvas512', 2, 2)[3], 0],
      ['Apple icon stays opaque', pixel('fgCanvas180', 2, 2)[3], 255]];`);

  await check('url-parser', `
    set('#urlInput', 'https://user:pw@xn--trkiye-3ya.example/a%20b'); click('#parseBtn'); await wait(30);
    const result = text('#urlResult');
    return [['username', result, { includes: 'user' }], ['password', result, { includes: 'pw' }], ['Unicode host', result, { includes: 'türkiye.example' }], ['decoded path', result, { includes: '/a b' }]];`);

  await check('js-minifier', `
    set('#jsmin-input', 'function  add ( a , b ) {\\n  // sum\\n  return a + b ;\\n}\\nconst r = /\\\\/\\\\//g; const t = \`a  \${ b }\`;'); click('#jsmin-btn');
    return [['whitespace and comments go, regex and template stay', value('#jsmin-output'), 'function add(a,b){return a+b;}\\nconst r=/\\\\/\\\\//g;const t=\`a  \${b}\`;']];`);

  await check('css-minifier', `
    set('#cssmin-input', '.a {\\n  color : red ;\\n}\\n:root { --x: 1px; }\\n.b > .c { margin : 0 auto ; }'); click('#cssmin-btn');
    return [['spaces around punctuation go, custom properties do not stop it', value('#cssmin-output'), '.a{color:red}:root{--x:1px}.b>.c{margin:0 auto}']];`);

  await check('html-minifier', `
    set('#hmin-input', '<!DOCTYPE html>\\n<html>\\n  <body>\\n    <p class = "x">a   b</p>\\n  </body>\\n</html>'); click('#hmin-btn');
    return [['doctype no longer stops it', value('#hmin-output'), '<!DOCTYPE html><html><body><p class="x">a b</p></body></html>']];`);

  // 1.8.3: overlapping tools grow their own features.
  await check('json-validator', `
    const schema = JSON.stringify({ type: 'object', required: ['name', 'age'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 2 }, age: { type: 'integer', minimum: 0 }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, home: { $ref: '#/$defs/home' } },
      $defs: { home: { type: 'object', required: ['city'] } } });
    set('#jval-input', '{"name":"A","age":-1.5,"tags":["x","x"],"home":{},"extra":true}'); set('#jval-schema', schema); click('#jval-btn');
    const problems = [...document.querySelectorAll('#jval-errors li')].map((item) => item.textContent);
    const badge = text('#jval-badge');
    set('#jval-input', '{"name":"Ada","age":36}'); click('#jval-btn');
    return [['schema problems with JSON paths', problems, ['/name Must be at least 2 characters long.', '/age Expected integer, found number.', '/age Must be at least 0.',
        '/tags Item 1 repeats an earlier item.', '/home Missing required property "city".', '/ Property "extra" is not allowed.']],
      ['badge', badge, 'Valid JSON, does not match the schema ✗'], ['matching data', text('#jval-badge'), 'Valid JSON, matches the schema ✓']];`);

  await check('json-minifier', `
    set('#jmin-input', '{\\n  // compiler options\\n  "compilerOptions": { "strict": true, /* on */ "lib": ["es2022",], },\\n  "url": "http://a//b",\\n}'); click('#jmin-btn');
    const jsonc = value('#jmin-output');
    set('#jmin-ascii', true, 'change'); set('#jmin-input', '{"ad":"Çağrı"}'); click('#jmin-btn');
    return [['comments and trailing commas', jsonc, '{"compilerOptions":{"strict":true,"lib":["es2022"]},"url":"http://a//b"}'], ['ASCII escapes', value('#jmin-output'), '{"ad":"\\\\u00c7a\\\\u011fr\\\\u0131"}']];`);

  await check('find-replace', `
    set('#fr-case', false, 'change'); set('#fr-regex', true, 'change'); set('#fr-global', false, 'change');
    set('#fr-input', 'ab ab'); set('#fr-find', '(a)(b)'); set('#fr-replace', '$2$1'); click('#fr-replace-btn');
    const groups = [value('#fr-output'), text('#fr-stats')];
    set('#fr-global', true, 'change'); set('#fr-regex', false, 'change');
    set('#fr-input', 'Merhaba dünya. Merhaba!'); set('#fr-find', 'Merhaba'); set('#fr-replace', 'Selam');
    click('#fr-add-rule'); const second = document.querySelector('.fr-rule--extra');
    second.querySelector('.fr-find').value = 'dünya'; second.querySelector('.fr-replace').value = 'herkes';
    click('#fr-replace-btn');
    return [['groups count once, not three times', groups, ['ba ab', '1 match(es) replaced.']],
      ['two rules in order', value('#fr-output'), 'Selam herkes. Selam!'], ['per-rule counts', text('#fr-stats'), '3 match(es) replaced. (Rule 1: 2, Rule 2: 1)']];`);

  await check('open-graph', `
    set('#ogTitle', 'Toolkit'); set('#ogDesc', 'Tools'); set('#ogUrl', 'https://www.example.com/x'); set('#ogImage', 'http://example.com/a.png');
    set('input[name="ogPlatform"][value="whatsapp"]', true, 'change'); await wait(20);
    const whatsapp = [$('#ogPreview').className, text('#prevUrl')];
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 630;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([blob], 'card.png', { type: 'image/png' }));
    $('#ogImageFile').files = files.files; $('#ogImageFile').dispatchEvent(new Event('change')); await wait(300);
    const checks = text('#ogChecks');
    return [['WhatsApp card', whatsapp, ['og-card og-card--whatsapp og-card--small', 'example.com']], ['title length', checks, { includes: 'Title: 7 characters' }],
      ['plain HTTP image flagged', checks, { includes: '! Image URL should use HTTPS.' }], ['local image size', checks, { includes: '✓ Chosen image: 1200 × 630 px' }],
      ['remote image never loaded', performance.getEntriesByType('resource').some((entry) => entry.name.includes('example.com')), false]];`);

  await check('image-metadata', `
    const bytes = Uint8Array.from(atob(JPEG_PLACEHOLDER), (c) => c.charCodeAt(0));
    const files = new DataTransfer(); files.items.add(new File([bytes], 'photo.jpg', { type: 'image/jpeg' }));
    $('#imFile').files = files.files; $('#imFile').dispatchEvent(new Event('change')); await wait(400);
    const shown = text('#imMeta');
    const saved = [];
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#imStrip'); await wait(50);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const blob = saved.find((item) => item instanceof Blob);
    const clean = window.ToolkitImageMetadata.inspect(new Uint8Array(await blob.arrayBuffer()));
    return [['camera', shown, { includes: 'EOS R6' }], ['exposure', shown, { includes: '1/250 s' }], ['aperture', shown, { includes: 'f/2.8' }],
      ['GPS in decimal', shown, { includes: '38.420094' }], ['location warning', shown, { includes: 'says where it was taken' }],
      ['file name', saved.find((item) => typeof item === 'string'), 'photo-clean.jpg'],
      ['cleaned: no GPS, camera or comment, orientation kept', [clean.tags['gps:2'], clean.tags['ifd0:271'], clean.texts.length, clean.tags['ifd0:274']], [undefined, undefined, 0, 6]]];`.replace('JPEG_PLACEHOLDER', `'${JPEG}'`));

  await check('qr-batch', `
    await wait(300);
    set('#qrbNamed', true, 'change'); set('#qrbValues', 'Masa 1, https://example.com/1\\n"Bahçe, sol"; https://example.com/2\\nMasa 1, https://example.com/3'); click('#qrbGenerate'); await wait(100);
    const zipShown = !$('#qrbZip').hidden;
    let zip;
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { zip = blob; return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {};
    click('#qrbZip'); await wait(400);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const names = []; const view = new DataView(bytes.buffer);
    for (let at = 0; at + 46 < bytes.length; at += 1) {
      if (view.getUint32(at, true) === 0x02014b50) { const length = view.getUint16(at + 28, true); names.push(new TextDecoder().decode(bytes.slice(at + 46, at + 46 + length))); }
    }
    return [['ZIP button', zipShown, true], ['local file header', [...bytes.slice(0, 4)], [80, 75, 3, 4]], ['names from the first column, made unique', names, ['Masa 1.png', 'Bahçe, sol.png', 'Masa 1-2.png']]];`);

  await check('image-to-base64', `
    let opened = 0; $('#i2bFile').click = () => { opened += 1; };
    const zone = $('#i2bDrop');
    for (const key of ['Enter', ' ', 'a']) zone.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return [['drop zone opens with Enter and Space', opened, 2]];`);

  await check('credit-card-validator', `
    const api = window.ToolkitCardValidator;
    const networks = ['4111111111111111', '9792030000001230', '378282246310005', '5555555555554444', '2221000000000009', '6011111111111117', '3530111333300000', '6200000000000005', '1234567812345670'].map(api.detect);
    set('#ccNumber', '5555 5555 5555 4445');
    const typo = text('#ccChecks');
    set('#ccNumber', '3782-822463-10005'); set('#ccExpiry', '01/20'); set('#ccCvc', '123');
    const amex = [text('#ccFormatted'), text('#ccNetwork'), text('#ccChecks')];
    set('#ccNumber', '9792 0300 0000 1230'); set('#ccExpiry', ''); set('#ccCvc', '');
    const troy = text('#ccFacts') + ' ' + text('#ccNote');
    return [['networks', networks, ['Visa', 'Troy', 'American Express', 'Mastercard', 'Mastercard', 'Discover', 'JCB', 'UnionPay', null]],
      ['Luhn', [api.luhn('4111111111111111'), api.luhn('4111111111111112')], [true, false]],
      ['a mistyped digit and the right one', typo, { includes: 'Check digit is wrong (Luhn): the last digit would be 4.' }],
      ['Amex grouping', amex[0], '3782 822463 10005'], ['Amex network', amex[1], 'American Express'],
      ['expired card', amex[2], { includes: 'Expiry date has passed.' }], ['Amex code is 4 digits', amex[2], { includes: '✕ Security code: 4 digits, on the front of the card.' }],
      ['Troy is national', troy, { includes: '9: National assignment' }], ['Troy note', troy, { includes: 'Interbank Card Center' }]];`);

  await check('country-time-zones', `
    const api = window.ToolkitCountryZones;
    const at = (iso) => new Date(iso);
    const offsets = [api.offsetMinutes('Europe/Istanbul', at('2026-07-01T00:00Z')), api.offsetMinutes('America/New_York', at('2026-01-15T00:00Z')),
      api.offsetMinutes('America/New_York', at('2026-07-15T00:00Z')), api.offsetMinutes('Asia/Kolkata', at('2026-01-15T00:00Z')),
      api.offsetMinutes('Asia/Kathmandu', at('2026-01-15T00:00Z')), api.offsetMinutes('America/St_Johns', at('2026-01-15T00:00Z'))];
    const change = api.nextChange('America/New_York', at('2026-01-01T00:00Z'));
    const noon = api.instantFor('Europe/Istanbul', 2026, 11, 15, 12, 0).toISOString();
    set('#ctzCountry', 'US', 'change'); await wait(20);
    const us = [document.querySelectorAll('#ctzZones tr').length, text('#ctzSummary')];
    set('#ctzCountry', 'TR', 'change'); await wait(20);
    const turkey = [document.querySelectorAll('#ctzZones tr').length, text('#ctzZones'), text('#ctzSame')];
    set('#ctzFrom', 'Europe/Istanbul', 'change'); set('#ctzWhen', '2026-11-15T12:00'); await wait(20);
    return [['offsets in minutes', offsets, [180, -300, -240, 330, 345, -210]], ['formatted offset', api.formatOffset(-210), 'UTC−03:30'],
      ['next US change', [change.at.toISOString(), change.offset], ['2026-03-08T07:00:00.000Z', -240]],
      ['Istanbul noon in UTC', noon, '2026-11-15T09:00:00.000Z'], ['Istanbul has no daylight saving', api.dst('Europe/Istanbul', at('2026-07-01T00:00Z')), 'none'],
      ['United States zones', us[0] > 20, true], ['summary', us[1], { includes: 'time zones.' }],
      ['Türkiye has one zone', turkey[0], 1], ['zone row', turkey[1], { includes: 'Europe/Istanbul' }], ['shares UTC+03:00', turkey[2], { includes: 'UTC+03:00' }],
      ['converted to UTC', text('#ctzConverted'), { includes: '09:00' }]];`);

  await check('image-compressor', `
    await wait(200);
    // Two noisy 800×600 photos-to-be: noise does not compress for free.
    const make = async (name, seed) => {
      const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 600;
      const ctx = canvas.getContext('2d'); const data = ctx.createImageData(800, 600); let x = seed;
      for (let i = 0; i < data.data.length; i += 4) { x = (x * 1103515245 + 12345) >>> 0; data.data[i] = x & 255; data.data[i + 1] = (x >> 8) & 255; data.data[i + 2] = (x >> 16) & 255; data.data[i + 3] = 255; }
      ctx.putImageData(data, 0, 0);
      return new File([await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))], name, { type: 'image/png' });
    };
    const files = new DataTransfer(); files.items.add(await make('a.png', 1)); files.items.add(await make('b.png', 2));
    $('#imageCompressInput').files = files.files; $('#imageCompressInput').dispatchEvent(new Event('change', { bubbles: true }));
    const picked = text('#imageCompressFileName');
    set('#imageMaxWidth', '1920'); set('#imageMaxHeight', '300'); set('#imageFormat', 'image/jpeg', 'change'); set('#imageQuality', '90'); set('#imageTargetKb', '20');
    const made = new Map(); const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { const url = createObjectURL.call(URL, blob); made.set(url, blob); return url; };
    click('#imageCompressRun');
    for (let i = 0; i < 200 && document.querySelectorAll('#imageCompressResult .ic-row a').length < 2; i += 1) await wait(50);
    URL.createObjectURL = createObjectURL;
    const rows = [...document.querySelectorAll('#imageCompressResult .ic-row')].map((row) => row.textContent);
    const sizes = [...document.querySelectorAll('#imageCompressResult .ic-row a')].map((link) => link.download);
    const blobs = [...document.querySelectorAll('#imageCompressResult .ic-row a')].map((link) => made.get(link.href));
    document.querySelector('#imageCompressResult .ic-row button').click(); await wait(50);
    set('#imageCompareSlider', '30');
    return [['two files chosen', picked, '2 files selected'], ['height limit', rows[0], { includes: '800×600 → 400×300' }],
      ['names', sizes, ['a-compressed.jpeg', 'b-compressed.jpeg']], ['target size reached', blobs.every((blob) => blob.size <= 20 * 1024 && blob.type === 'image/jpeg'), true],
      ['summary and ZIP', text('#imageCompressResult'), { includes: 'Download all (ZIP)' }],
      ['before/after view', [$('#imageCompare').hidden, $('#imageCompareBefore').style.clipPath], [false, 'inset(0px 70% 0px 0px)']]];`);

  await check('image-metadata', `
    const bytes = Uint8Array.from(atob(JPEG_PLACEHOLDER), (c) => c.charCodeAt(0));
    const files = new DataTransfer(); files.items.add(new File([bytes], 'photo.jpg', { type: 'image/jpeg' }));
    $('#imFile').files = files.files; $('#imFile').dispatchEvent(new Event('change')); await wait(400);
    const prefilled = [$('#imEdit').hidden, value('#imEditDate'), document.querySelector('input[name="imEditGps"][value="keep"]').checked];
    set('#imEditDescription', 'Galata Kulesi'); set('#imEditArtist', 'Ayşe'); set('#imEditCopyright', '© 2026 Ayşe');
    set('input[name="imEditGps"][value="set"]', true, 'change'); set('#imEditLat', '41.025658'); set('#imEditLon', '28,974155');
    const saved = []; const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#imWrite'); await wait(50);
    const edited = window.ToolkitImageMetadata.inspect(new Uint8Array(await saved[0].arrayBuffer()));
    // Batch: the JPEG twice and a PNG with a text chunk-free canvas image.
    const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 4;
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const batch = new DataTransfer(); batch.items.add(new File([bytes], 'a.jpg', { type: 'image/jpeg' })); batch.items.add(new File([bytes], 'b.jpg', { type: 'image/jpeg' })); batch.items.add(new File([png], 'c.png', { type: 'image/png' }));
    $('#imBatch').files = batch.files; $('#imBatch').dispatchEvent(new Event('change')); await wait(400);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const zip = saved.find((item, index) => index > 1 && item instanceof Blob);
    const zipBytes = new Uint8Array(await zip.arrayBuffer()); const names = []; const view = new DataView(zipBytes.buffer);
    for (let at = 0; at + 46 < zipBytes.length; at += 1) if (view.getUint32(at, true) === 0x02014b50) { const length = view.getUint16(at + 28, true); names.push(new TextDecoder().decode(zipBytes.slice(at + 46, at + 46 + length))); }
    return [['editor prefilled', prefilled, [false, '2026-11-14T10:20:30', true]], ['edited file name', saved[1], 'photo-edited.jpg'],
      ['written fields', [edited.tags['ifd0:270'], edited.tags['ifd0:315'], edited.tags['ifd0:33432']], ['Galata Kulesi', 'Ayşe', '© 2026 Ayşe']],
      ['new GPS (comma accepted)', [edited.tags['gps:1'], edited.tags['gps:2'][0], edited.tags['gps:2'][1], edited.tags['gps:4'][0], edited.tags['gps:4'][1]], ['N', 41, 1, 28, 58]],
      ['camera kept', [edited.tags['ifd0:271'], edited.tags['exif:33434'], edited.tags['ifd0:274']], ['Canon', 0.004, 6]],
      ['batch ZIP', names, ['a-clean.jpg', 'b-clean.jpg', 'c-clean.png']], ['batch note', text('#imBatchNote'), { includes: '3 cleaned, 0 skipped' }]];`.replace('JPEG_PLACEHOLDER', `'${JPEG}'`));

  await check('image-metadata', `
    const api = window.ToolkitImageMetadata;
    const bytes = Uint8Array.from(atob(JPEG_PLACEHOLDER), (c) => c.charCodeAt(0));
    const load = async (data, name) => { const files = new DataTransfer(); files.items.add(new File([data], name, { type: 'image/jpeg' })); $('#imFile').files = files.files; $('#imFile').dispatchEvent(new Event('change')); await wait(400); };
    await load(bytes, 'photo.jpg');
    const unsignedHidden = $('#imVerify').hidden;
    const saved = []; const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#imKeyNew'); await wait(300);
    const keyText = await saved[0].text(); const keyName = saved[1]; const keyInfo = text('#imKeyInfo');
    set('#imSigner', 'Ayşe Yılmaz'); click('#imSign'); await wait(300);
    const signed = new Uint8Array(await saved[2].arrayBuffer()); const signedName = saved[3];
    // Editing the metadata keeps the signature: it covers the picture only.
    await load(signed, 'photo-signed.jpg');
    const shown = [$('#imVerify').hidden, text('#imVerify')];
    set('#imEditArtist', 'Başkası'); click('#imWrite'); await wait(100);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const edited = new Uint8Array(await saved.filter((item) => item instanceof Blob).pop().arrayBuffer()); const editedName = saved[saved.length - 1];
    const state = async (data) => (await api.verifyFile(data, api.inspect(data))).state;
    const tampered = signed.slice(); tampered[tampered.length - 20] ^= 1;
    const cleaned = api.strip(signed, api.inspect(signed));
    // The saved key file signs again with the same fingerprint.
    const reloaded = await api.loadKey(JSON.parse(keyText));
    return [['no signature, no box', unsignedHidden, true], ['key file', [keyName, JSON.parse(keyText).type], ['toolkit-signing-key.json', 'toolkit:signing-key']],
      ['fingerprint shown', keyInfo, { includes: 'Fingerprint: ' + reloaded.fingerprint }], ['signed file name', signedName, 'photo-signed.jpg'],
      ['verified on load', shown[0], false], ['signer shown', shown[1], { includes: 'Signed and unchanged since. Signer: Ayşe Yılmaz' }],
      ['signed copy still has its camera data', api.inspect(signed).tags['ifd0:271'], 'Canon'],
      ['edited metadata keeps a valid signature', [editedName, await state(edited), api.inspect(edited).tags['ifd0:315']], ['photo-signed-edited.jpg', 'valid', 'Başkası']],
      ['changed picture detected', await state(tampered), 'changed'], ['stripped file has no signature', await state(cleaned), 'none']];`.replace('JPEG_PLACEHOLDER', `'${JPEG}'`));

  await check('port-reference', `
    const api = window.ToolkitPorts;
    const all = text('#portCount');
    set('#portQuery', '5432'); await wait(20);
    const postgres = [text('#portInfo'), text('#portRows'), text('#portCommands')];
    set('#portQuery', '22'); await wait(20);
    const ssh = text('#portInfo');
    set('#portQuery', '6667'); await wait(20);
    const irc = [text('#portInfo'), text('#portRows')];
    set('#portQuery', '50000'); await wait(20);
    const dynamic = text('#portInfo');
    set('#portQuery', '70000'); await wait(20);
    const tooBig = text('#portInfo');
    set('#portQuery', 'redis'); await wait(20);
    const byName = [text('#portRows'), $('#portInfo').hidden];
    set('#portQuery', ''); set('#portCategory', 'database', 'change'); await wait(20);
    const databases = [...document.querySelectorAll('#portRows tr')].every((row) => /Database|SQL|Redis|Mongo|Cassandra|Elastic|Influx|Couch|Memcached|Oracle/i.test(row.textContent));
    return [['whole list', all, { includes: ' ports' }], ['5432 is PostgreSQL', postgres[1], { includes: 'PostgreSQL' }],
      ['5432 is a user port', postgres[0], { includes: 'User port (1024-49151)' }], ['5432 not blocked', postgres[0], { includes: 'Browsers can open web addresses on this port.' }],
      ['commands use the port', postgres[2], { includes: 'lsof -nP -iTCP:5432 -sTCP:LISTEN' }],
      ['22 needs root and is blocked', [ssh.includes('CAP_NET_BIND_SERVICE'), ssh.includes('Browsers refuse')], [true, true]],
      ['6667 inside the IRC range', irc[1], { includes: '6665-6669' }], ['6667 blocked', irc[0], { includes: 'Browsers refuse' }],
      ['50000 outgoing on all three', dynamic, { includes: 'Linux, Windows, macOS' }], ['50000 dynamic', dynamic, { includes: 'Dynamic port (49152-65535)' }],
      ['out of range', tooBig, { includes: 'Ports go from 0 to 65535.' }], ['search by name', byName[0], { includes: '6379' }], ['no number, no port facts', byName[1], true],
      ['category filter', databases, true],
      ['bad ports from the Fetch standard', [api.blocked.size, api.blocked.has(10080), api.blocked.has(8080)], [83, true, false]],
      ['describe 1023 / 1024', [api.describe(1023).privileged, api.describe(1024).privileged, api.describe(32768).linuxEphemeral, api.describe(61000).linuxEphemeral], [true, false, true, false]]];`);

  await check('subnet-calculator', `
    const api = window.ToolkitSubnet;
    set('#snInput', '192.168.1.10/24'); await wait(20);
    const home = text('#snResult');
    const split = [value('#snSplit'), text('#snSplitNote'), text('#snSubnets')];
    set('#snCheck', '192.168.1.200'); const inside = text('#snCheckResult');
    set('#snCheck', '192.168.2.1'); const outside = text('#snCheckResult');
    set('#snInput', '10.1.2.3 255.255.240.0'); await wait(20);
    const masked = text('#snResult');
    set('#snInput', '172.16.5.4/31'); await wait(20);
    const p2p = text('#snResult');
    set('#snInput', '2001:db8:abcd:12::1/48'); await wait(20);
    const v6 = [text('#snResult'), value('#snSplit'), text('#snSplitNote')];
    set('#snInput', '10.0.0.5-10.0.0.20'); await wait(20);
    const range = [text('#snResult'), $('#snSplitBox').hidden];
    set('#snInput', '192.168.1.256/24'); await wait(20);
    const bad = [$('#snError').hidden, text('#snError'), text('#snResult')];
    const format = (input) => api.formatV6(api.parseInput(input).value);
    return [['network', home, { includes: '192.168.1.0/24' }], ['netmask', home, { includes: '255.255.255.0' }],
      ['wildcard', home, { includes: '0.0.0.255' }], ['broadcast', home, { includes: '192.168.1.255' }],
      ['usable range', home, { includes: '192.168.1.1 - 192.168.1.254' }], ['usable hosts', home, { includes: '254' }],
      ['private', home, { includes: 'Private (RFC 1918)' }], ['reverse zone', home, { includes: '1.168.192.in-addr.arpa' }],
      ['split into /26 by default', split[0], '26'], ['four /26 networks', split[1], '4 networks.'], ['third /26', split[2], { includes: '192.168.1.128/26' }],
      ['inside', inside, '✓ Inside 192.168.1.0/24'], ['outside', outside, '✕ Not inside 192.168.1.0/24'],
      ['dotted mask', masked, { includes: '10.1.0.0/20' }], ['host bits note', masked, { includes: 'host bits were cleared' }],
      ['/31 keeps both addresses', p2p, { includes: '172.16.5.4 - 172.16.5.5' }],
      ['IPv6 network', v6[0], { includes: '2001:db8:abcd::/48' }], ['IPv6 documentation', v6[0], { includes: 'Documentation' }],
      ['IPv6 full form', v6[0], { includes: '2001:0db8:abcd:0012:0000:0000:0000:0001' }], ['IPv6 split to /64', v6[1], '64'],
      ['65,536 /64 networks, first 256 listed', v6[2], 'Showing the first 256 of 65,536.'],
      ['range to CIDR', range[0], { includes: '16 addresses in 5 CIDR blocks.' }], ['range blocks', range[0], { includes: '10.0.0.8/29' }], ['no split for a range', range[1], true],
      ['bad octet', bad.slice(0, 2), [false, 'Each IPv4 number must be between 0 and 255.']], ['no result on error', bad[2], ''],
      ['RFC 5952 forms', ['2001:0db8:0000:0000:0000:ff00:0042:8329', '2001:db8:0:0:1:0:0:1', '::ffff:192.0.2.1', '0:0:0:0:0:0:0:1'].map(format),
        ['2001:db8::ff00:42:8329', '2001:db8::1:0:0:1', '::ffff:192.0.2.1', '::1']],
      ['CGNAT', api.addressType(4, api.parseInput('100.64.1.1').value, 32), 'Shared address space for carrier-grade NAT (RFC 6598)']];`);

  await check('jsonpath-tester', `
    const api = window.ToolkitJsonPath;
    const prefilled = [JSON.parse(value('#jpOutput')), text('#jpCount')];
    click('[data-jp-query="$..price"]'); await wait(20);
    const prices = JSON.parse(value('#jpOutput'));
    set('input[name="jpShow"][value="paths"]', true, 'change'); await wait(20);
    const paths = value('#jpOutput').split('\\n');
    set('input[name="jpShow"][value="values"]', true, 'change');
    set('#jpQuery', "$.store.book[?@.price < 10 && @.category == 'fiction'].title"); await wait(20);
    const filtered = JSON.parse(value('#jpOutput'));
    set('#jpQuery', '$.store.book[?@.price <'); await wait(20);
    const badQuery = [$('#jpError').hidden, text('#jpError'), value('#jpOutput')];
    set('#jpJson', '{"a": 1,}'); set('#jpQuery', '$.a'); await wait(20);
    const badJson = text('#jpError');
    const doc = { a: [3, 5, 1, 2, 4, 6, { b: 'j' }, { b: 'k' }, { b: {} }, { b: 'kilo' }], o: { p: 1, q: 2, r: 3, s: 5, t: { u: 6 } }, e: 'f' };
    const values = (query, data = doc) => api.evaluate(data, query).map((node) => node.value);
    const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    return [['prefilled bookstore authors', prefilled, [['Nigel Rees', 'Evelyn Waugh', 'Herman Melville', 'J. R. R. Tolkien'], '4 matches']],
      ['descendant prices', prices, [8.95, 12.99, 8.99, 22.99, 399]], ['normalized paths', [paths[0], paths[4]], ["$['store']['book'][0]['price']", "$['store']['bicycle']['price']"]],
      ['filter with && and ==', filtered, ['Moby Dick']],
      ['bad query', badQuery, [false, 'The query is not valid: Expected a value, a query or a function. (at character 24)', '']],
      ['bad JSON', badJson, { includes: 'The JSON is not valid:' }],
      ['RFC 9535 slices', [values('$[1:3]', letters), values('$[5:1:-2]', letters), values('$[::-1]', letters).join('')], [['b', 'c'], ['f', 'd'], 'gfedcba']],
      ['RFC 9535 filters', [values('$.a[?@>3.5]'), values('$.a[?@<2 || @.b == "k"]'), values('$.o[?@>1 && @<4]'), values('$.a[?@.b == $.x]')],
        [[5, 4, 6], [1, { b: 'k' }], [2, 3], [3, 5, 1, 2, 4, 6]]],
      ['RFC 9535 functions', [values('$.a[?match(@.b, "[jk]")]'), values('$.a[?search(@.b, "[jk]")]').length, values('$[?count(@.*) == 1]', { a: { x: 1 }, b: { x: 1, y: 2 } })],
        [[{ b: 'j' }, { b: 'k' }], 3, [{ x: 1 }]]],
      ['descendant union', values('$.o..[?@<3, ?@<3]'), [1, 2, 1, 2]],
      ['escaped path', api.evaluate({ "it's": 1 }, '$["it\\'s"]')[0].path, "$['it\\\\'s']"]];`);

  await check('json-schema-generator', `
    const api = window.ToolkitJsonSchemaGenerator;
    set('#jsgInput', '{"id":42,"name":"Ada","email":"ada@example.com","joined":"2026-11-15T09:30:00Z","roles":["admin"],"manager":null,"score":9.5}'); await wait(20);
    const one = JSON.parse(value('#jsgOutput'));
    set('#jsgSamples', true, 'change');
    set('#jsgInput', '[{"order":1001,"total":19,"items":[{"sku":"A1","qty":2}]},{"order":1002,"total":5.5,"coupon":"X","items":[{"sku":"B7","qty":1,"gift":true}],"note":null}]'); await wait(20);
    const many = JSON.parse(value('#jsgOutput'));
    set('#jsgDraft', '07', 'change'); set('#jsgRequired', 'none', 'change'); set('#jsgStrict', true, 'change'); await wait(20);
    const options = JSON.parse(value('#jsgOutput'));
    const nullable = api.generate([{ v: { a: 1 } }, { v: null }], { draft: '2020-12', required: 'seen', formats: true, strict: false });
    const named = api.generate([{ id: 1 }, { constructor: 'x' }], { draft: '2020-12', required: 'seen', formats: true, strict: false });
    return [['draft 2020-12', one.$schema, 'https://json-schema.org/draft/2020-12/schema'],
      ['a field called constructor', [named.properties.id.type, Object.hasOwn(named.properties, 'constructor') && named.properties.constructor.type], ['integer', 'string']],
      ['types', [one.properties.id.type, one.properties.score.type, one.properties.manager.type, one.properties.roles.items.type], ['integer', 'number', 'null', 'string']],
      ['formats', [one.properties.email.format, one.properties.joined.format], ['email', 'date-time']], ['required in order', one.required, ['id', 'name', 'email', 'joined', 'roles', 'manager', 'score']],
      ['samples merged: integer and number', [many.type, many.properties.total.type], ['object', 'number']], ['only shared keys required', many.required, ['order', 'total', 'items']],
      ['array items merged', many.properties.items.items.required, ['sku', 'qty']], ['optional key kept', many.properties.items.items.properties.gift.type, 'boolean'],
      ['draft-07, no required, closed', [options.$schema, 'required' in options, options.additionalProperties], ['http://json-schema.org/draft-07/schema#', false, false]],
      ['nullable object', nullable.properties.v.type, ['object', 'null']]];`);

  await check('jwt-signer', `
    const api = window.ToolkitJwtSigner;
    const jwtio = await api.sign('HS256', { alg: 'HS256', typ: 'JWT' }, { sub: '1234567890', name: 'John Doe', iat: 1516239022 }, { secret: 'your-256-bit-secret', encoding: 'text' });
    click('#jwsSign'); await wait(100);
    const noSecret = [$('#jwsError').hidden, text('#jwsError')];
    set('#jwsSecret', 'a-string-secret-at-least-256-bits-long'); click('#jwsSign'); await wait(100);
    const hs = value('#jwsToken');
    const b64 = (part) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('a-string-secret-at-least-256-bits-long'), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const [h1, p1, s1] = hs.split('.');
    const sig1 = Uint8Array.from(atob(s1.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s1.length % 4) % 4)), (c) => c.charCodeAt(0));
    const hsValid = await crypto.subtle.verify('HMAC', key, sig1, new TextEncoder().encode(h1 + '.' + p1));
    set('#jwsSecret', 'short'); click('#jwsSign'); await wait(100);
    const shortNote = text('#jwsNote');
    set('#jwsAlg', 'ES256', 'change');
    const header = JSON.parse(value('#jwsHeader')).alg;
    const boxes = [$('#jwsSecretBox').hidden, $('#jwsKeyBox').hidden];
    click('#jwsGenerate'); await wait(300);
    click('#jwsSign'); await wait(200);
    const es = value('#jwsToken').split('.');
    const spki = value('#jwsPublic').replace(/-----[^-]+-----|\\s/g, '');
    const publicKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(spki), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const sig2 = Uint8Array.from(atob(es[2].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - es[2].length % 4) % 4)), (c) => c.charCodeAt(0));
    const esValid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, sig2, new TextEncoder().encode(es[0] + '.' + es[1]));
    set('#jwsKey', value('#jwsPublic')); click('#jwsSign'); await wait(100);
    const publicError = text('#jwsError');
    const eddsa = await api.generateKeyPair('EdDSA');
    const ed = await api.sign('EdDSA', { typ: 'JWT' }, { a: 1 }, { text: eddsa.privatePem });
    return [['jwt.io HS256 example', jwtio.token.split('.')[2], 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'], ['short-secret warning', jwtio.warnings.length, 1],
      ['no secret', noSecret, [false, 'Enter a secret.']], ['HS256 header', b64(h1), { alg: 'HS256', typ: 'JWT' }], ['HS256 payload', b64(p1).name, 'Ada Lovelace'], ['HS256 verifies', hsValid, true],
      ['short secret note', shortNote, 'HS256 needs a secret of at least 32 bytes (RFC 7518); this one has 5.'],
      ['alg follows the menu', header, 'ES256'], ['key box for ES256', boxes, [true, false]], ['ES256 header', b64(es[0]).alg, 'ES256'], ['ES256 verifies with the generated public key', esValid, true],
      ['public key refused', publicError, 'This is a public key. Signing needs the private key.'], ['EdDSA signs', b64(ed.token.split('.')[0]).alg, 'EdDSA']];`);

  await check('html-to-markdown', `
    const md = (html, bullet = '-', em = '*') => window.ToolkitHtmlToMarkdown.convert(html, { bullet, em, strong: em + em });
    set('#h2mInput', '<h2>Hi <em>there</em></h2><p>A <a href="https://example.com/a b" title="Ex">link</a> and <code>x</code>.</p>'); await wait(20);
    const page = value('#h2mOutput');
    set('#h2mBullet', '*', 'change'); set('#h2mInput', '<ul><li>one</li><li>two</li></ul>'); await wait(20);
    const star = value('#h2mOutput');
    return [['heading and inline', page, '## Hi *there*\\n\\nA [link](<https://example.com/a b> "Ex") and \`x\`.'], ['bullet option', star, '* one\\n* two'],
      ['nested and ordered lists', md('<ol start="3"><li>three<ul><li>sub</li></ul></li><li>four</li></ol>'), '3. three\\n   - sub\\n4. four'],
      ['task list', md('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>'), '- [x] done\\n- [ ] todo'],
      ['code block with language', md('<pre><code class="language-js">const a = 1;\\nconsole.log(\`a\`);</code></pre>'), '\`\`\`js\\nconst a = 1;\\nconsole.log(\`a\`);\\n\`\`\`'],
      ['fence longer than backticks inside', md('<pre>a \`\`\` b</pre>'), '\`\`\`\`\\na \`\`\` b\\n\`\`\`\`'],
      ['table with alignment', md('<table><tr><th>A</th><th align="right">B|C</th></tr><tr><td>1</td><td>2</td></tr></table>'), '| A | B\\\\|C |\\n| --- | ---: |\\n| 1 | 2 |'],
      ['quote', md('<blockquote><p>One</p><p>Two</p></blockquote>'), '> One\\n>\\n> Two'],
      ['escapes', md('<p>2 * 3 = 6 and _x_ [y]</p><p># not a heading</p><p>1. not a list</p>'), '2 \\\\* 3 = 6 and \\\\_x\\\\_ \\\\[y\\\\]\\n\\n\\\\# not a heading\\n\\n1\\\\. not a list'],
      ['emphasis spaces moved out', md('<p>a<strong> bold </strong>b</p>', '-', '_'), 'a __bold__ b'],
      ['line break, image, strike, hr', md('<p>a<br>b</p><p><img src="i.png" alt="pic"> <del>old</del></p><hr>'), 'a\\\\\\nb\\n\\n![pic](i.png) ~~old~~\\n\\n---'],
      ['scripts and javascript links dropped', md('<p>x<script>alert(1)</script><a href="javascript:alert(1)">y</a></p><style>p{}</style>'), 'xy']];`);

  await check('csv-to-sql', `
    const api = window.ToolkitCsvToSql;
    set('#c2sTable', 'products'); set('#c2sInput', 'id,name,price,in_stock\\n1,"Tea, green",4.5,true\\n2,O\\'Brien,7,false\\n3,,3,'); await wait(20);
    const pg = value('#c2sOutput');
    const stats = text('#c2sStats');
    set('#c2sDialect', 'sqlserver', 'change'); set('#c2sBatch', '1', 'change'); await wait(20);
    const ms = value('#c2sOutput');
    set('#c2sInput', 'a,b\\n"open'); await wait(20);
    const bad = [$('#c2sError').hidden, text('#c2sError'), value('#c2sOutput')];
    const json = api.generate(api.readInput('[{"id":1,"tags":["x"],"ok":true,"note":"C:\\\\\\\\tmp"},{"id":2,"extra":"é"}]', 'auto', true), { table: 'db.t', dialect: 'mysql', batch: 100, create: true, emptyIsNull: true, transaction: true }).sql;
    const sqlite = api.generate(api.readInput('zip;n\\n007;1\\n34000;2', 'auto', true), { table: 't', dialect: 'sqlite', batch: Infinity, create: true, emptyIsNull: true }).sql;
    return [['PostgreSQL CREATE TABLE', pg, { includes: 'CREATE TABLE "products" (\\n  "id" INTEGER,\\n  "name" TEXT,\\n  "price" NUMERIC,\\n  "in_stock" BOOLEAN\\n);' }],
      ['PostgreSQL rows', pg, { includes: "(1, 'Tea, green', 4.5, TRUE),\\n  (2, 'O''Brien', 7, FALSE),\\n  (3, NULL, 3, NULL);" }], ['stats', stats, '3 rows, 4 columns'],
      ['SQL Server one row per INSERT', ms.split('\\n').filter((line) => line.startsWith('INSERT')).length, 3], ['SQL Server names and BIT', ms, { includes: "INSERT INTO [products] ([id], [name], [price], [in_stock]) VALUES (1, 'Tea, green', 4.5, 1);" }],
      ['unclosed quote', bad, [false, 'Line 2: A quoted field is not closed.', '']],
      ['MySQL JSON, backslashes, transaction', [json.startsWith('START TRANSACTION;'), json.includes('\`db\`.\`t\`'), json.includes("'[\\"x\\"]'"), json.includes("'C:\\\\\\\\tmp'"), json.trim().endsWith('COMMIT;')], [true, true, true, true, true]],
      ['leading zeros stay text, semicolon CSV', sqlite, { includes: '"zip" TEXT,\\n  "n" INTEGER' }], ['zip value quoted', sqlite, { includes: "('007', 1)" }]];`);

  await check('toml-json-converter', `
    const api = window.ToolkitToml;
    set('#tjToml', 'title = "Toolkit"\\nbig = 9223372036854775807\\nwhen = 1979-05-27T07:32:00-08:00\\nday = 1979-05-27\\nratio = 0.5\\nflags = [true, false]\\n\\n[server]\\nport = 8_080\\n\\n[[fruit]]\\nname = "apple"\\n[fruit.physical]\\ncolor = "red"\\n\\n[[fruit]]\\nname = "banana"'); await wait(20);
    const json = value('#tjJson');
    const data = JSON.parse(json);
    set('#tjToml', 'a = 1\\nb = 2\\na = 3'); await wait(20);
    const duplicate = [$('#tjError').hidden, text('#tjError')];
    set('#tjToml', '[x]\\ny = 1\\n[x]\\nz = 2'); await wait(20);
    const tableTwice = text('#tjError');
    set('#tjToml', 'n = 0123'); await wait(20);
    const leading = text('#tjError');
    set('#tjToml', 'title = "x"\\n[owner]\\nname = "Ada"');
    set('input[name="tjDirection"][value="json"]', true, 'change'); await wait(20);
    const carried = [value('#tjToml').startsWith('{'), $('#tjNullsOption').hidden, text('#tjLeftLabel'), text('#tjRightLabel')];
    set('#tjToml', '{"name":"kettle","version":"0.3.1","deps":{"serde":{"version":"1","features":["derive"]}},"bin":[{"name":"a"},{"name":"b"}],"empty":null}'); await wait(20);
    const nullError = text('#tjError');
    set('#tjSkipNulls', true, 'change'); await wait(20);
    const toml = value('#tjJson');
    const roundTrip = JSON.parse(api.toJson(api.parse(toml)));
    const q3 = '"'.repeat(3);
    return [['strings and 64-bit integers', json, { includes: '"big": 9223372036854775807' }], ['offset date-time', data.when, '1979-05-27T07:32:00-08:00'],
      ['local date', data.day, '1979-05-27'], ['underscores in integers', data.server.port, 8080], ['arrays of tables', data.fruit.map((item) => item.name), ['apple', 'banana']],
      ['sub-table of the last array item', data.fruit[0].physical.color, 'red'], ['float stays a float', json, { includes: '"ratio": 0.5' }],
      ['duplicate key', duplicate, [false, 'The key “a” is defined twice. (line 3, column 1)']], ['table defined twice', tableTwice, { includes: 'The table “x” is defined twice.' }],
      ['leading zeros', leading, { includes: 'Leading zeros are not allowed in numbers.' }],
      ['direction switch carries the result over', carried, [true, false, 'JSON', 'TOML']], ['null needs the option', nullError, 'TOML has no null (at empty).'],
      ['JSON to TOML', toml, 'name = "kettle"\\nversion = "0.3.1"\\n\\n[deps.serde]\\nversion = "1"\\nfeatures = ["derive"]\\n\\n[[bin]]\\nname = "a"\\n\\n[[bin]]\\nname = "b"\\n'],
      ['round trip', roundTrip, { name: 'kettle', version: '0.3.1', deps: { serde: { version: '1', features: ['derive'] } }, bin: [{ name: 'a' }, { name: 'b' }] }],
      ['inline tables are closed', (() => { try { api.parse('a = { b = 1 }\\na.c = 2'); return 'accepted'; } catch (error) { return error.message; } })(), 'Cannot add keys to “a” here: it is already defined.'],
      ['multi-line strings', api.parse('s = ' + q3 + '\\nline one \\\\\\n   still one\\nline two' + q3).s, 'line one still one\\nline two']];`);

  await check('dotenv-checker', `
    const api = window.ToolkitEnvChecker;
    set('#envInput', 'DATABASE_URL=postgres://localhost/app\\nPORT = 3000\\nGREETING=Hello world\\nTHEME=#000\\nURL=http://\${HOST}:\${PORT}\\nPORT=4000\\nKEY="multi\\nline"\\nBROKEN'); await wait(20);
    const summary = text('#envSummary');
    const issues = [...document.querySelectorAll('#envIssues tr')].map((row) => row.textContent);
    const hidden = text('#envVars');
    set('#envShow', true, 'change'); await wait(20);
    const shown = text('#envVars');
    const json = JSON.parse(value('#envJson'));
    set('#envExample', 'DATABASE_URL=\\nREDIS_URL=\\nPORT='); await wait(20);
    const compared = [...document.querySelectorAll('#envIssues tr')].map((row) => row.textContent).filter((row) => row.startsWith('-'));
    set('#envInput', 'A=1\\nB="two"'); set('#envExample', ''); await wait(20);
    const clean = [text('#envSummary'), $('#envIssuesWrap').hidden];
    return [['summary', summary, '7 variables: 1 error, 5 warnings.'],
      ['spaces around =', issues.some((row) => row.startsWith('2') && row.includes('Spaces around “=”')), true],
      ['unquoted spaces', issues.some((row) => row.startsWith('3') && row.includes('a shell would cut it')), true],
      ['value read as a comment', issues.some((row) => row.startsWith('4') && row.includes('THEME="#000"')), true],
      ['unset reference', issues.some((row) => row.includes('URL refers to HOST')), true], ['repeated key', issues.some((row) => row.startsWith('6') && row.includes('already set on line 2')), true],
      ['not KEY=value', issues.some((row) => row.startsWith('9') && row.includes('not KEY=value')), true],
      ['values hidden by default', hidden.includes('postgres'), false], ['values shown', shown.includes('postgres://localhost/app'), true],
      ['multi-line double quotes', json.KEY, 'multi\\nline'], ['later value wins', json.PORT, '4000'],
      ['compared with the example', compared, ['-✕ ErrorREDIS_URL is in the example file but not set here.', '-i NoteGREETING is set here but not in the example file.', '-i NoteTHEME is set here but not in the example file.', '-i NoteURL is set here but not in the example file.', '-i NoteKEY is set here but not in the example file.']],
      ['clean file', clean, ['✓ 2 variables, no problems found.', true]],
      ['export and single quotes', api.parse("export A='keep $HOME'").vars[0], { key: 'A', value: 'keep $HOME', line: 1, quote: "'" }]];`);

  await check('box-shadow-generator', `
    const start = text('#bsCode');
    const applied = getComputedStyle($('#bsPreview')).boxShadow;
    click('[data-bs-preset="layered"]'); await wait(20);
    const layered = [(text('#bsCode').match(/rgba\\(/g) || []).length, document.querySelectorAll('#bsLayers button').length];
    click('[data-bs-preset="hard"]'); set('#bsInset', true, 'change'); set('#bsColor', '#ff0000'); set('#bsAlpha', '50'); await wait(20);
    const edited = text('#bsCode');
    click('#bsAdd'); await wait(20);
    const added = [document.querySelectorAll('#bsLayers button').length, $('#bsRemove').disabled];
    click('#bsRemove'); await wait(20);
    return [['default', start, 'box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.25);'], ['applied to the preview', applied.includes('30px'), true],
      ['five smooth layers', layered, [5, 5]], ['inset, colour and opacity', edited, 'box-shadow: inset 6px 6px 0 0 rgba(255, 0, 0, 0.5);'],
      ['add and remove a layer', [...added, document.querySelectorAll('#bsLayers button').length], [2, false, 1]]];`);

  await check('border-radius-generator', `
    const api = window.ToolkitBorderRadius;
    const start = text('#brCode');
    set('#brLink', false, 'change'); set('#br-tr-h', '40'); await wait(20);
    const one = text('#brCode');
    click('[data-br-preset="leaf"]'); await wait(20);
    const leaf = [text('#brCode'), $('#brUnit').value];
    // A blob is drawn at random: with chosen numbers its CSS is known, also when a side has a shorter form.
    const random = window.secureRandInt;
    const blob = async (...picks) => { window.secureRandInt = () => picks.shift(); click('[data-br-preset="blob"]'); await wait(20); return text('#brCode'); };
    const blobs = [await blob(5, 45, 25, 25), await blob(5, 15, 25, 45)];
    window.secureRandInt = random;
    const applied = getComputedStyle($('#brPreview')).borderTopLeftRadius;
    set('#brEllipse', false, 'change'); click('[data-br-preset="rounded"]'); set('#brUnit', '%', 'change'); await wait(20);
    const percent = text('#brCode');
    return [['default', start, 'border-radius: 24px;'], ['one corner', one, 'border-radius: 24px 40px 24px 24px;'],
      ['three-value form', api.shorthand(['1px', '2px', '3px', '2px']), ['1px', '2px', '3px']], ['two-value form', api.shorthand(['1px', '2px', '1px', '2px']), ['1px', '2px']],
      ['leaf', leaf, ['border-radius: 0 50%;', '%']], ['blobs are elliptical in %', blobs, ['border-radius: 30% 70% / 50%;', 'border-radius: 30% 70% 60% 40% / 50% 70% 30% 50%;']],
      ['blob applied', applied.includes('%'), true], ['px to % against the preview width', percent, 'border-radius: 7%;']];`);

  await check('flexbox-playground', `
    const start = $('#fxCode').textContent;
    const items = document.querySelectorAll('#fxBox .fx-item').length;
    set('#fxJustify', 'space-between', 'change'); set('#fxAlignItems', 'center', 'change'); set('#fxGap', '16'); await wait(20);
    const container = $('#fxCode').textContent;
    const applied = getComputedStyle($('#fxBox')).justifyContent;
    click('#fxBox .fx-item:nth-child(2)'); await wait(20);
    const panel = [$('#fxItemPanel').hidden, text('#fxItemTitle')];
    set('#fxGrow', '2'); set('#fxSelf', 'flex-end', 'change'); set('#fxOrder', '-1'); await wait(20);
    const item = $('#fxCode').textContent;
    set('#fxCount', '3'); await wait(20);
    const fewer = document.querySelectorAll('#fxBox .fx-item').length;
    click('#fxItemReset'); await wait(20);
    return [['default', start, '.container {\\n  display: flex;\\n  gap: 8px;\\n}'], ['five items', items, 5],
      ['container properties', container, '.container {\\n  display: flex;\\n  justify-content: space-between;\\n  align-items: center;\\n  gap: 16px;\\n}'],
      ['applied', applied, 'space-between'], ['item picked', panel, [false, 'Item 2']],
      ['item properties', item, { includes: '.item-2 {\\n  flex: 2 1 auto;\\n  align-self: flex-end;\\n  order: -1;\\n}' }],
      ['item count', fewer, 3], ['reset item', $('#fxCode').textContent.includes('.item-2'), false]];`);

  await check('css-grid-generator', `
    const api = window.ToolkitGrid;
    const start = $('#grCode').textContent;
    const columns = getComputedStyle($('#grBox')).gridTemplateColumns.split(' ').length;
    click('[data-gr-preset="holy"]'); await wait(20);
    const holy = [$('#grCode').textContent, [...document.querySelectorAll('#grBox .gr-item')].map((item) => item.textContent), $('#grCountRow').hidden];
    const header = $('#grBox .gr-item').getBoundingClientRect().width > $('#grBox').getBoundingClientRect().width * 0.8;
    set('#grAreas', '"a a"\\n"a b"'); await wait(20);
    const notRect = [$('#grError').hidden, text('#grError')];
    set('#grAreas', '"a b"\\n"c"'); await wait(20);
    const ragged = text('#grError');
    set('#grAreas', ''); set('#grColumns', 'repeat(3, potato)'); await wait(20);
    const badTemplate = text('#grError');
    set('#grColumns', 'repeat(auto-fill, minmax(120px, 1fr))'); set('#grColumnGap', '20'); set('#grRowGap', '8'); await wait(20);
    return [['default', start, '.container {\\n  display: grid;\\n  grid-template-columns: repeat(3, 1fr);\\n  grid-template-rows: auto;\\n  gap: 12px;\\n}'], ['three columns applied', columns, 3],
      ['areas in the CSS', holy[0], { includes: 'grid-template-areas:\\n    "header header header"\\n    "nav main aside"\\n    "footer footer footer";' }],
      ['one item per area', holy[1], ['header', 'nav', 'main', 'aside', 'footer']], ['no item count with areas', holy[2], true], ['header spans the width', header, true],
      ['area classes', holy[0], { includes: '.footer { grid-area: footer; }' }],
      ['not a rectangle', notRect, [false, 'The area “a” is not a rectangle.']], ['ragged rows', ragged, 'Every row of areas needs the same number of cells.'],
      ['invalid template', badTemplate, '“repeat(3, potato)” is not a valid column template.'],
      ['different gaps', $('#grCode').textContent, { includes: 'gap: 8px 20px;' }], ['parse unquoted lines', api.parseAreas('a b\\nc c').names, ['a', 'b', 'c']]];`);

  await check('image-converter', `
    const api = window.ToolkitImageConverter;
    // 200×100: left half red, right half blue.
    const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = '#0000ff'; ctx.fillRect(100, 0, 100, 100);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const load = async (blob, name) => { const files = new DataTransfer(); files.items.add(new File([blob], name, { type: blob.type })); $('#icFile').files = files.files; $('#icFile').dispatchEvent(new Event('change')); await wait(300); };
    const pixel = async (blob, x, y) => { const bitmap = await createImageBitmap(blob); const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; const g = c.getContext('2d'); g.drawImage(bitmap, 0, 0); const d = g.getImageData(x, y, 1, 1).data; return [bitmap.width, bitmap.height, d[0] > 200 ? 'red' : d[2] > 200 ? 'blue' : 'other']; };
    await load(png, 'test.png');
    const opened = [$('#icEditor').hidden, text('#icSource'), value('#icWidth'), value('#icHeight')];
    set('#icRatio', '1:1', 'change'); await wait(20);
    const square = api.state().crop;
    set('#icWidth', '50'); await wait(20);
    const locked = value('#icHeight');
    const squareBlob = await api.render();
    const squarePixels = [await pixel(squareBlob, 10, 25), await pixel(squareBlob, 40, 25)];
    set('#icRatio', 'free', 'change'); click('#icFlipX'); await wait(50);
    const flipped = await pixel(await api.render(), 10, 50);
    click('#icRotateRight'); await wait(50);
    const turned = [api.state().rotation, value('#icWidth'), value('#icHeight')];
    const rotatedBlob = await api.render();
    const rotatedPixel = await pixel(rotatedBlob, 50, 10);
    set('#icFormat', 'image/jpeg', 'change'); await wait(20);
    const jpegUi = [$('#icQualityRow').hidden, $('#icBgRow').hidden];
    const jpeg = await api.render();
    const saved = []; const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#icDownload'); await wait(300);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#00ff00"/></svg>'], { type: 'image/svg+xml' });
    await load(svg, 'logo.svg');
    const svgUi = [$('#icSvgRow').hidden, value('#icFormat')];
    set('#icSvgScale', '4', 'change'); await wait(50);
    const svgOut = await createImageBitmap(await api.render());
    return [['editor opens', opened, [false, 'test.png · 200 × 100 px · ' + (png.size < 1024 ? png.size + ' B' : (png.size / 1024).toFixed(1) + ' KB'), '200', '100']],
      ['1:1 crop centred', square, { x: 50, y: 0, w: 100, h: 100 }], ['height follows width', locked, '50'],
      ['square output: red then blue', squarePixels, [[50, 50, 'red'], [50, 50, 'blue']]],
      ['flip swaps the halves', flipped, [200, 100, 'blue']], ['rotate right', turned, [90, '100', '200']], ['rotated pixel', rotatedPixel, [100, 200, 'blue']],
      ['JPEG shows quality and background', jpegUi, [false, false]], ['JPEG output', jpeg.type, 'image/jpeg'],
      ['download name and type', [saved.find((item) => typeof item === 'string'), saved.find((item) => item instanceof Blob)?.type], ['test-100x200.jpg', 'image/jpeg']],
      ['result line', text('#icResult'), { includes: 'Saved test-100x200.jpg' }],
      ['SVG opens as PNG with a scale option', svgUi, [false, 'image/png']], ['SVG drawn at 4×', [svgOut.width, svgOut.height], [160, 80]]];`);

  await check('pdf-merger', `
    const api = window.ToolkitPdfMerger;
    // Each page is as wide as its label, so the order can be read back.
    const make = async (widths) => { const doc = await PDFLib.PDFDocument.create(); widths.forEach((width) => doc.addPage([width, 400])); return new Blob([await doc.save()], { type: 'application/pdf' }); };
    const widths = async (bytes) => (await PDFLib.PDFDocument.load(bytes)).getPages().map((page) => Math.round(page.getWidth()));
    const files = new DataTransfer();
    files.items.add(new File([await make([101, 102, 103])], 'a.pdf', { type: 'application/pdf' }));
    files.items.add(new File([await make([201, 202])], 'b.pdf', { type: 'application/pdf' }));
    files.items.add(new File([new Blob(['not a pdf'])], 'notes.pdf', { type: 'application/pdf' }));
    $('#pmFiles').files = files.files; $('#pmFiles').dispatchEvent(new Event('change')); await wait(600);
    const rows = [...document.querySelectorAll('#pmList tr')].map((row) => [...row.cells].slice(0, 3).map((cell) => cell.textContent));
    const all = await widths(await api.merge());
    const summary = text('#pmSummary');
    set('#pmList tr:nth-child(1) .pm-pages', '3, 1'); await wait(20);
    document.querySelector('#pmList tr:nth-child(2) .pm-actions button').click(); await wait(20);
    const reordered = await widths(await api.merge());
    set('#pmList tr:nth-child(2) .pm-pages', '2-9'); await wait(20);
    const badRange = text('#pmSummary');
    const ranges = [api.parseRanges('', 4), api.parseRanges('2-3, 1', 4), api.parseRanges('3-', 5), api.parseRanges('-2', 5)];
    return [['bad file left out', rows, [['⠿1', 'a.pdf', '3'], ['⠿2', 'b.pdf', '2']]], ['all pages in order', all, [101, 102, 103, 201, 202]],
      ['summary', summary, '5 pages from 2 files.'], ['moved up and a range used', reordered, [201, 202, 103, 101]],
      ['range outside the file', badRange, 'Pages 2-9 are outside 1-3.'], ['range forms', ranges, [[0, 1, 2, 3], [1, 2, 0], [2, 3, 4], [0, 1]]]];`);

  await check('pdf-page-editor', `
    const api = window.ToolkitPdfPageEditor;
    const doc = await PDFLib.PDFDocument.create();
    [101, 102, 103, 104, 105].forEach((width) => doc.addPage([width, 400]));
    doc.getPage(4).setRotation(PDFLib.degrees(90));
    const files = new DataTransfer(); files.items.add(new File([await doc.save()], 'report.pdf', { type: 'application/pdf' }));
    $('#peFile').files = files.files; $('#peFile').dispatchEvent(new Event('change')); await wait(500);
    const read = async (bytes) => (await PDFLib.PDFDocument.load(bytes)).getPages().map((page) => [Math.round(page.getWidth()), page.getRotation().angle]);
    const opened = [$('#peEditor').hidden, text('#peSource').startsWith('report.pdf · 5 pages'), document.querySelectorAll('#pePages .pe-tile').length];
    set('#peRange', '2, 4'); click('#peSelectRange'); await wait(20);
    const picked = text('#peStatus');
    click('#peRotateRight'); await wait(20);
    const extracted = await read(await api.actions.extract());
    click('#peSelectNone'); set('#peRange', '1'); click('#peSelectRange'); click('#peDelete'); await wait(20);
    document.querySelectorAll('#pePages .pe-tile')[4].querySelector('.pe-move').click(); await wait(20);
    const edited = await read(await api.actions.edited());
    const status = text('#peStatus');
    set('#peSplitMode', 'every', 'change'); set('#peSplitEvery', '2'); await wait(20);
    const every = await api.actions.split();
    set('#peSplitMode', 'ranges', 'change'); set('#peSplitRanges', '1-2, 4-'); await wait(20);
    const ranges = await api.actions.split();
    const saved = []; const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#peSplit'); await wait(400);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    return [['opens', opened, [false, true, 5]], ['pick by range', picked, '2 selected · 5 of 5 pages kept'],
      ['extract picked pages, rotated', extracted, [[102, 90], [104, 90]]],
      ['delete page 1, move 5 before 4, rotations kept', edited, [[102, 90], [103, 0], [105, 90], [104, 90]]], ['status after delete', status, '0 selected · 4 of 5 pages kept'],
      ['every 2 pages', every.map((part) => part.name), ['report-2-3.pdf', 'report-5-4.pdf']],
      ['by original page ranges, deleted pages left out', ranges.map((part) => part.name), ['report-2.pdf', 'report-4-5.pdf']],
      ['ZIP download', [saved.find((item) => typeof item === 'string'), saved.find((item) => item instanceof Blob)?.type], ['report-split.zip', 'application/zip']],
      ['paper names', [api.paperName(595.28, 841.89), api.paperName(792, 612), api.paperName(300, 300)], ['A4', 'Letter', '106 × 106 mm']]];`);

  await check('pdf-page-editor', `
    // Page previews: pdf.js is downloaded only on request, then each page is drawn.
    const api = window.ToolkitPdfPageEditor;
    const doc = await PDFLib.PDFDocument.create();
    for (const [width, height] of [[300, 400], [400, 300], [300, 400]]) {
      const page = doc.addPage([width, height]);
      page.drawRectangle({ x: 0, y: 0, width, height: height / 2, color: PDFLib.rgb(1, 0, 0) });
    }
    const files = new DataTransfer(); files.items.add(new File([await doc.save()], 'shapes.pdf', { type: 'application/pdf' }));
    $('#peFile').files = files.files; $('#peFile').dispatchEvent(new Event('change')); await wait(400);
    const fetchedBefore = performance.getEntriesByType('resource').some((entry) => entry.name.includes('pdfjs'));
    click('#peThumbs');
    for (let i = 0; i < 100 && !(api.previews() === 3 && $('#peThumbs').hidden); i += 1) await wait(100);
    const canvases = [...document.querySelectorAll('#pePages canvas.pe-thumb')];
    const bottom = canvases[0].getContext('2d').getImageData(Math.floor(canvases[0].width / 2), canvases[0].height - 3, 1, 1).data;
    const top = canvases[0].getContext('2d').getImageData(Math.floor(canvases[0].width / 2), 3, 1, 1).data;
    set('#peRange', '1'); click('#peSelectRange'); click('#peRotateRight'); await wait(20);
    const turned = document.querySelector('#pePages canvas.pe-thumb');
    return [['pdf.js not fetched before asking', fetchedBefore, false], ['three previews', [api.previews(), canvases.length], [3, 3]],
      ['red lower half drawn', [bottom[0] > 200 && bottom[1] < 80, top[0] > 200 && top[1] > 200], [true, true]],
      ['button gone, no warning', [$('#peThumbs').hidden, text('#peThumbsNote')], [true, '']],
      ['preview turns with the page', turned.width > turned.height, true],
      ['every sheet shows its preview', document.querySelectorAll('#pePages .pe-sheet--preview').length, 3]];`);

  await check('pdf-page-editor', `
    // Opening another PDF while previews are drawn: the old run stops and the new file gets its own previews.
    const api = window.ToolkitPdfPageEditor;
    const make = async (n, width, colour) => { const d = await PDFLib.PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([width, 842]).drawRectangle({ x: 0, y: 0, width, height: 842, color: colour }); return d.save(); };
    const open = async (bytes, name) => { const dt = new DataTransfer(); dt.items.add(new File([bytes], name, { type: 'application/pdf' })); $('#peFile').files = dt.files; $('#peFile').dispatchEvent(new Event('change')); await wait(400); };
    await open(await make(60, 595, PDFLib.rgb(1, 0, 0)), 'red.pdf');
    click('#peThumbs'); await wait(600);
    await open(await make(3, 420, PDFLib.rgb(0, 0, 1)), 'blue.pdf');
    for (let i = 0; i < 100 && !(api.previews() === 3 && $('#peThumbs').hidden); i += 1) await wait(100);
    await wait(800);
    const colours = [...document.querySelectorAll('#pePages canvas.pe-thumb')].map((c) => { const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data; return d[2] > 200 && d[0] < 80 ? 'blue' : d[0] > 200 ? 'red' : 'other'; });
    // An encrypted PDF (an /Encrypt entry, as owner-password files have) gets the explanation.
    const locked = await PDFLib.PDFDocument.create(); locked.addPage([200, 200]);
    locked.context.trailerInfo.Encrypt = locked.context.obj({ Filter: 'Standard', V: 2, R: 3 });
    const toasts = []; const original = window.showToast; window.showToast = (message) => toasts.push(message);
    await open(await locked.save({ useObjectStreams: false }), 'locked.pdf');
    window.showToast = original;
    return [['only the new file is previewed', [api.previews(), colours], [3, ['blue', 'blue', 'blue']]],
      ['still showing the new file', document.querySelectorAll('#pePages .pe-tile').length, 3],
      ['owner-password explanation', toasts[0], { includes: 'Print it to a new PDF' }]];`);

  await check('image-converter', `
    // A browser that cannot draw more than one megapixel (as iPhone Safari cannot draw more than 16.7).
    const api = window.ToolkitImageConverter;
    api.limitCanvas(1000000);
    const canvas = document.createElement('canvas'); canvas.width = 2000; canvas.height = 1000;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#00ff00'; ctx.fillRect(0, 0, 2000, 1000);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'wide.png', { type: 'image/png' }));
    $('#icFile').files = dt.files; $('#icFile').dispatchEvent(new Event('change')); await wait(400);
    const state = api.state();
    const fitted = await createImageBitmap(await api.render());
    set('#icWidth', '1800'); await wait(20);
    let refused = '';
    try { await api.render(); } catch (error) { refused = error.message; }
    api.limitCanvas(null);
    return [['worked on at the largest size that fits', state.canvas, [1414, 707]], ['notice', text('#icNotice'), 'This browser cannot draw images this large, so the image is worked on at 1414 × 707 px.'],
      ['output within the limit', [fitted.width, fitted.height], [1414, 707]], ['too large an output is refused', refused, 'This browser cannot draw an image that large. Try 1414 × 707 px or smaller.']];`);

  await check('csv-to-sql', `
    // Large input waits for a pause in typing; the parsed rows are reused for option changes.
    const rows = ['id,name']; for (let i = 0; i < 30000; i += 1) rows.push(i + ',name ' + i);
    set('#c2sInput', rows.join('\\n'));
    const right = value('#c2sOutput');
    await wait(400);
    const later = value('#c2sOutput');
    set('#c2sTable', 'people'); await wait(400);
    const people = value('#c2sOutput');
    // A long result: the page shows its beginning; Copy, Download and Select all give everything.
    const out = $('#c2sOutput'); const note = () => [$('.long-output-note').hidden, text('.long-output-note')];
    const whole = window.ToolkitCsvToSql.generate(window.ToolkitCsvToSql.readInput(rows.join('\\n'), 'csv', true), { table: 'people', dialect: 'postgresql', batch: 100, create: true, emptyIsNull: true }).sql;
    const cut = [out.value === whole.split('\\n').slice(0, 2000).join('\\n'), ...note()];
    const taken = []; const realCopy = window.copyToClipboard; window.copyToClipboard = (copied) => taken.push(copied === whole); click('#c2sCopy'); window.copyToClipboard = realCopy;
    const saved = []; const createObjectURL = URL.createObjectURL; const anchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); }; HTMLAnchorElement.prototype.click = () => {};
    document.querySelector('[data-tool-io="save"][data-tool-io-for="#c2sOutput"]').click();
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    taken.push(await saved[0].text() === whole);
    const selected = (from, to) => { out.focus(); out.setSelectionRange(from, to); const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }); out.dispatchEvent(event); return [event.defaultPrevented, event.clipboardData.getData('text/plain') === whole]; };
    const all = selected(0, out.value.length); const some = selected(0, 10);
    const sized = async (count, batch, line) => { set('#c2sCreate', false, 'change'); set('#c2sBatch', batch, 'change'); set('#c2sInput', 'a\\n' + (line + '\\n').repeat(count)); await wait(500); return [out.value.split('\\n').length, out.wholeText === null, ...note()]; };
    const exact = await sized(2000, '1', 'x'); const over = await sized(2001, '1', 'x'); const wide = await sized(1, '1', 'x'.repeat(300000)); const wideRows = await sized(50, '1', 'x'.repeat(9000));
    set('#c2sInput', 'a\\n"b'); await wait(20); const failed = [out.value, out.wholeText, ...note()];
    set('#c2sCreate', true, 'change'); set('#c2sBatch', '100', 'change');
    return [['the first 2,000 lines are shown', cut, [true, false, 'Only the first 2,000 of 30,305 lines are shown. Copy and Download give the whole result.']], ['Copy and Download give everything', taken, [true, true]],
      ['so does copying all that is selected, but not a part', [all, some], [[true, true], [false, false]]],
      ['2,000 lines are not cut, 2,001 are', [exact, over], [[2000, true, true, ''], [2000, false, false, 'Only the first 2,000 of 2,001 lines are shown. Copy and Download give the whole result.']]],
      ['one line of 300,000 letters', [out.maxLength, ...wide], [-1, 1, false, false, 'Only the first 200,000 characters are shown. Copy and Download give the whole result.']],
      ['long lines are cut at the end of one', wideRows, [22, false, false, 'Only the first 22 of 50 lines are shown. Copy and Download give the whole result.']],
      ['an error leaves nothing to copy', failed, ['', null, true, '']],
      ['nothing done while typing', right, ''], ['done after the pause', later.startsWith('CREATE TABLE "my_table"'), true], ['table name applied', people.startsWith('CREATE TABLE "people"'), true]];`);

  // The other tools with long results show their beginning in the same way (core/long-output.js).
  const LONG = {
    'csv-to-json': ['#csv2j-input', '#csv2j-btn', '#csv2j-output', '#csv2j-copy', "'id,name\\n' + lines((i) => i + ',n' + i)", "'id,name\\n1,a'", '12002', '"n2999"'],
    'yaml-to-json': ['#y2j-input', '#y2j-btn', '#y2j-output', '#y2j-copy', "lines((i) => '- id: ' + i + '\\n  name: n' + i)", "'a: 1'", '12002', '"n2999"'],
    'json-to-yaml': ['#j2y-input', '#j2y-btn', '#j2y-output', '#j2y-copy', "JSON.stringify(list)", "'[1]'", '9000', '"n2999"'],
    'json-sorter': ['#jsort-input', '#jsort-btn', '#jsort-output', '#jsort-copy', "JSON.stringify(list)", "'[1]'", '12002', '"n2999"'],
    'json-formatter': ['#jsonInput', '#jsonBeautifyBtn', '#jsonOutput', '#jsonCopyBtn', "JSON.stringify(list)", "'[1]'", '12002', '"n2999"'],
    'xml-formatter': ['#xml-input', '#xml-format-btn', '#xml-output', '#xml-copy', "'<r>' + lines((i) => '<a>n' + i + '</a>') + '</r>'", "'<r/>'", '3002', '<a>n2999</a>'],
    'xml-to-json': ['#xmlJsonInput', '#xmlJsonRun', '#xmlJsonOutput', '[data-tool-io="copy"]', "'<r>' + lines((i) => '<a>n' + i + '</a>') + '</r>'", "'<r/>'", '9006', '"n2999"'],
    'sitemap-generator': ['#sitemapUrls', '#sitemapRun', '#sitemapOutput', '[data-tool-io="copy"]', "lines((i) => 'https://example.com/n' + i)", "'https://example.com/'", '15003', '<loc>https://example.com/n2999</loc>'],
    'toml-json-converter': ['#tjToml', '', '#tjJson', '#tjCopy', "lines((i) => '[[row]]\\nid = ' + i + '\\nname = \"n' + i + '\"')", "'a = 1'", '12004', '"n2999"'],
    'code-beautifier': ['#cbInput', '', '#cbOutput', '#cbCopy', "lines((i) => 'function n' + i + '() { return 1; }')", "'let a = 1;'", '', 'function n2999('],
    'sql-formatter': ['#sql-input', '#sql-btn', '#sql-output', '#sql-copy', "lines((i) => \"SELECT a FROM n\" + i + \";\")", "'SELECT 1'", '', 'n2999'],
    'binary-text': ['#binInput', '#binEncodeBtn', '#binOutput', '#binCopyBtn', "'a'.repeat(30000) + 'b'", "'a'", '', '01100010']
  };
  for (const [slug, [input, run, output, copyButton, long, short, total, end]] of Object.entries(LONG)) {
    await check(slug, `
      const list = Array.from({ length: 3000 }, (_, id) => ({ id, name: 'n' + id })); const lines = (make) => list.map((_, i) => make(i)).join('\\n');
      const out = $('${output}'); const note = $('.long-output-note'); const go = async (text) => { set('${input}', text); ${run ? `click('${run}');` : ''} await wait(${slug === 'code-beautifier' ? 900 : 60}); };
      const taken = []; const write = navigator.clipboard?.writeText; const realCopy = window.copyToClipboard;
      window.copyToClipboard = (text) => taken.push(text); if (navigator.clipboard) Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async (text) => { taken.push(text); } });
      const copied = async () => { taken.length = 0; click('${copyButton}'); await wait(20); return taken[0]; };
      await go(${long}); const shown = out.value; const message = note.textContent; const hidden = note.hidden; const whole = await copied();
      const saveButton = document.querySelector('[data-tool-io="save"]') || $('#sitemapDownload'); const saved = []; const createObjectURL = URL.createObjectURL; const anchorClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); }; HTMLAnchorElement.prototype.click = () => {};
      saveButton?.click(); URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
      const file = saved[0] ? await saved[0].text() : whole;
      ${slug === 'json-formatter' ? `set('#jsonIndent', 'tab', 'change'); const tabs = (await copied()).includes('\\t\\t"name": "n2999"'); set('#jsonIndent', '2', 'change');
      const radio = (view) => { const button = $('input[name="jsonView"][value="' + view + '"]'); button.checked = true; button.dispatchEvent(new Event('change', { bubbles: true })); return getComputedStyle(note).display === 'none'; };
      const views = [radio('tree'), radio('text')];` : ''}
      ${slug === 'toml-json-converter' ? `const json = $('input[name="tjDirection"][value="json"]'); json.checked = true; json.dispatchEvent(new Event('change', { bubbles: true })); await wait(50);
      const carried = [$('#tjToml').value === whole, (await copied()).includes('name = "n2999"')]; const toml = $('input[name="tjDirection"][value="toml"]'); toml.checked = true; toml.dispatchEvent(new Event('change', { bubbles: true }));` : ''}
      await go(${short}); const after = [note.hidden, note.textContent, out.wholeText, await copied() === out.value];
      window.copyToClipboard = realCopy; if (write) delete navigator.clipboard.writeText;
      return [['only the beginning is shown', [hidden, shown.split('\\n').length <= 2000, shown.length <= 200000, whole.length > shown.length, whole.startsWith(shown)], [false, true, true, true, true]],
        ['Copy gives everything', whole.trimEnd().slice(-200).includes('${end}'), true], ['Download gives everything', file === whole, true],
        ['the note', message, ${slug === 'binary-text' ? "'Only the first 200,000 characters are shown. Copy gives the whole result.'" : `'Only the first 2,000 of ' + (${total || "whole.split('\\n').length"}).toLocaleString('en') + ' lines are shown. ${slug === 'toml-json-converter' ? 'Copy gives' : 'Copy and Download give'} the whole result.'`}],
        ${slug === 'json-formatter' ? "['a new indent is in the whole result', tabs, true], ['the tree has no note', views, [true, false]]," : ''}${slug === 'toml-json-converter' ? "['turning round carries all of it over', carried, [true, true]]," : ''}
        ['a short result has no note', after, [true, '', null, true]]];`);
  }

  await check('xml-to-json', `
    set('#xmlJsonInput', '<r><constructor>1</constructor><toString/><__proto__>2</__proto__><a>1</a><a>2</a><a>3</a></r>'); click('#xmlJsonRun'); await wait(20);
    return [['names JavaScript objects already have', value('#xmlJsonOutput').replace(/\\s+/g, ''), '{"r":{"constructor":{"#text":"1"},"toString":"","__proto__":{"#text":"2"},"a":[{"#text":"1"},{"#text":"2"},{"#text":"3"}]}}']];`);

  await check('css-minifier', `
    // Its time once grew with the square of the length: 1 MB took Chromium 13 seconds.
    const rules = []; for (let i = 0; i < 27000; i += 1) rules.push('.c' + i + ' { color: red; margin: 0 1px; }');
    set('#cssmin-input', rules.join('\\n')); const start = performance.now(); click('#cssmin-btn'); const took = performance.now() - start;
    return [['the whole style sheet', value('#cssmin-output') === rules.map((_, i) => '.c' + i + '{color:red;margin:0 1px}').join(''), true], ['1 MB within five seconds', took < 5000, true]];`);

  await check('dotenv-checker', `
    set('#envInput', 'A=1\\nPRICE="costs $5"\\nKEY="line1\\nline2"\\nmy-var=x'); await wait(20);
    const out = {};
    for (const format of ['shell', 'docker', 'compose', 'k8s']) { set('#envFormat', format, 'change'); await wait(10); out[format] = [value('#envJson'), text('#envExportNote')]; }
    const saved = []; const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { saved.push(blob); return createObjectURL.call(URL, blob); };
    const anchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    click('#envDownload'); await wait(50);
    URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = anchorClick;
    return [['shell quoting', out.shell[0], "export A='1'\\nexport PRICE='costs $5'\\nexport KEY='line1\\nline2'"], ['shell skips bad names', out.shell[1], { includes: 'my-var is left out' }],
      ['docker env-file', out.docker[0], 'A=1\\nPRICE=costs $5\\n# KEY is left out: --env-file cannot hold values with line breaks.\\nmy-var=x'],
      ['compose escapes $', out.compose[0], 'services:\\n  app:\\n    environment:\\n      A: "1"\\n      PRICE: "costs $$5"\\n      KEY: "line1\\\\nline2"\\n      my-var: "x"'],
      ['kubernetes secret', out.k8s[0], { includes: 'kind: Secret' }], ['kubernetes note', out.k8s[1], { includes: 'base64-encoded, not encrypted' }],
      ['download name follows the format', saved.find((item) => typeof item === 'string'), 'secret.yaml']];`);

  await check('subnet-calculator', `
    set('#snList', '10.0.0.0/24\\n10.0.1.0/24\\n10.0.2.7\\n192.168.0.0/25\\n192.168.0.128/25\\n10.0.0.9 # inside\\n2001:db8::/49\\n2001:db8:0:8000::/49\\nnonsense'); await wait(20);
    return [['fewest blocks', value('#snSummaryOut').split('\\n'), ['10.0.0.0/23', '10.0.2.7/32', '192.168.0.0/24', '2001:db8::/48']],
      ['stats', text('#snSummaryStats'), '8 entries → 4 blocks'], ['bad line reported', [$('#snListError').hidden, text('#snListError')], [false, 'Line 9: Not a valid IP address: nonsense']]];`);

  await check('jwt-signer', `
    const api = window.ToolkitJwtSigner;
    // RFC 7638 section 3.1: the thumbprint of its example RSA key.
    const rfc = { kty: 'RSA', e: 'AQAB', n: '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw' };
    const thumb = await api.thumbprint(rfc);
    set('#jwsKid', 'k-2026'); set('#jwsSecret', 'a-string-secret-at-least-256-bits-long'); click('#jwsNbf'); click('#jwsSign'); await wait(150);
    const [h, p] = value('#jwsToken').split('.');
    const b64 = (part) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    const link = $('#jwsDecoderLink');
    const shared = JSON.parse(atob(link.getAttribute('href').split('#share=1.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    set('#jwsKid', ''); set('#jwsAlg', 'ES256', 'change'); click('#jwsGenerate'); await wait(300);
    const copied = []; const copy = window.copyToClipboard; window.copyToClipboard = (textValue) => copied.push(textValue);
    click('#jwsCopyJwks'); await wait(100); window.copyToClipboard = copy;
    const jwks = JSON.parse(copied[0]);
    return [['RFC 7638 example thumbprint', thumb, 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs'], ['kid in the header', b64(h).kid, 'k-2026'], ['nbf claim', typeof b64(p).nbf, 'number'],
      ['decoder link carries only the token', [link.hidden, link.getAttribute('href').startsWith('jwt-decoder.html#share=1.'), shared], [false, true, [value('#jwsToken')]]],
      ['JWKS from the generated key', [jwks.keys.length, jwks.keys[0].kty, jwks.keys[0].crv, jwks.keys[0].alg, jwks.keys[0].use, 'd' in jwks.keys[0], jwks.keys[0].kid.length], [1, 'EC', 'P-256', 'ES256', 'sig', false, 43]]];`);

  await check('jwt-decoder', `
    // A token handed over by the JWT Signer's link (the fragment only).
    const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    location.hash = '#share=1.' + btoa(JSON.stringify([token])).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); await wait(300);
    return [['token filled in', value('#jwtInput'), token], ['decoded', text('#jwtResults'), { includes: 'John Doe' }]];`);

  await check('json-schema-generator', `
    set('#jsgSamples', true, 'change'); set('#jsgEnums', true, 'change'); set('#jsgRanges', true, 'change');
    set('#jsgInput', '[{"status":"open","n":3,"v":null},{"status":"closed","n":-2.5,"v":"x"},{"status":"open","n":10,"v":"y"},{"status":"open","n":4,"v":"x"}]'); await wait(20);
    const schema = JSON.parse(value('#jsgOutput'));
    const link = $('#jsgValidate');
    const shared = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(link.getAttribute('href').split('#share=1.')[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    return [['enum', schema.properties.status.enum, ['open', 'closed']], ['range', [schema.properties.n.minimum, schema.properties.n.maximum], [-2.5, 10]],
      ['nullable enum lists null', schema.properties.v.enum, ['x', 'y', null]],
      ['validator link: first sample and schema', [link.hidden, JSON.parse(shared[0]), JSON.parse(shared[1]).properties.status.enum], [false, { status: 'open', n: 3, v: null }, ['open', 'closed']]]];`);

  await check('flexbox-playground', `
    click('[data-fx-preset="navbar"]'); await wait(20);
    const navbar = $('#fxCode').textContent;
    click('[data-fx-preset="cards"]'); await wait(20);
    const cards = [$('#fxCode').textContent, document.querySelectorAll('#fxBox .fx-item').length, value('#fxWrap')];
    return [['navbar', navbar, '.container {\\n  display: flex;\\n  align-items: center;\\n  gap: 16px;\\n}\\n\\n.item-1 {\\n  flex: 1 1 auto;\\n}'],
      ['cards wrap with a basis', [cards[0].includes('flex-wrap: wrap;'), cards[0].includes('.item-7 {\\n  flex: 1 1 120px;\\n}'), cards[1], cards[2]], [true, true, 7, 'wrap']]];`);

  await check('css-grid-generator', `
    const cells = () => [...document.querySelectorAll('#grPainter .gr-cell')];
    const start = cells().length;
    set('#grPaintName', 'header'); cells()[0].click(); cells()[1].click(); cells()[2].click(); await wait(20);
    set('#grPaintName', 'side'); cells()[3].click(); set('#grPaintName', 'main'); cells()[4].click(); cells()[5].click(); await wait(20);
    const areas = value('#grAreas');
    const placed = [...document.querySelectorAll('#grBox .gr-item')].map((item) => item.textContent);
    set('#grPaintName', 'side'); cells()[8].click(); await wait(20);
    const broken = text('#grError');
    return [['3 × 3 cells from three columns', start, 9], ['areas written', areas, '"header header header"\\n"side main main"\\n". . ."'], ['items per area', placed, ['header', 'side', 'main']],
      ['a split area is refused', broken, 'The area “side” is not a rectangle.']];`);

  await check('html-to-markdown', `
    const md = (html) => window.ToolkitHtmlToMarkdown.convert(html, { bullet: '-', em: '*', strong: '**' });
    return [['sup and sub kept as HTML', md('<p>E = mc<sup>2</sup>, H<sub>2</sub>O and <mark>this</mark></p>'), 'E = mc<sup>2</sup>, H<sub>2</sub>O and <mark>this</mark>'],
      ['line break in a table cell', md('<table><tr><th>A</th></tr><tr><td>one<br>two</td></tr></table>'), '| A |\\n| --- |\\n| one<br>two |']];`);

  await check('image-converter', `
    // The crop box from the keyboard.
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 300; canvas.getContext('2d').fillRect(0, 0, 400, 300);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'k.png', { type: 'image/png' }));
    $('#icFile').files = dt.files; $('#icFile').dispatchEvent(new Event('change')); await wait(300);
    set('#icRatio', '1:1', 'change'); await wait(20);
    const key = (name, extra = {}) => $('#icCrop').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra }));
    const api = window.ToolkitImageConverter;
    const start = api.state().crop;
    key('ArrowLeft'); const moved = api.state().crop;
    key('ArrowRight', { altKey: true }); const nudged = api.state().crop;
    key('ArrowLeft', { shiftKey: true }); const resized = api.state().crop;
    return [['start', start, { x: 50, y: 0, w: 300, h: 300 }], ['arrow moves 10 px', moved.x, 40], ['Alt moves 1 px', nudged.x, 41],
      ['Shift resizes and keeps 1:1', [resized.w, resized.h], [290, 290]], ['size fields follow', value('#icWidth'), '290'], ['focusable button', $('#icCrop').tagName, 'BUTTON']];`);

  await check('pdf-merger', `
    const make = async (widths) => { const d = await PDFLib.PDFDocument.create(); widths.forEach((w) => d.addPage([w, 400])); return new Blob([await d.save()], { type: 'application/pdf' }); };
    const dt = new DataTransfer(); dt.items.add(new File([await make([101])], 'a.pdf', { type: 'application/pdf' })); dt.items.add(new File([await make([202])], 'b.pdf', { type: 'application/pdf' })); dt.items.add(new File([await make([303])], 'c.pdf', { type: 'application/pdf' }));
    $('#pmFiles').files = dt.files; $('#pmFiles').dispatchEvent(new Event('change')); await wait(500);
    const transfer = new DataTransfer();
    document.querySelectorAll('#pmList .pm-handle')[2].dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true }));
    document.querySelectorAll('#pmList tr')[0].dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    await wait(20);
    const order = [...document.querySelectorAll('#pmList tr')].map((row) => row.cells[1].textContent);
    const widths = (await PDFLib.PDFDocument.load(await window.ToolkitPdfMerger.merge())).getPages().map((page) => Math.round(page.getWidth()));
    return [['dragged to the top', order, ['c.pdf', 'a.pdf', 'b.pdf']], ['merged in the new order', widths, [303, 101, 202]]];`);

  await check('box-shadow-generator', `
    set('input[name="bsOut"][value="tailwind"]', true, 'change'); await wait(10);
    const box = $('#bsCode').textContent;
    set('input[name="bsMode"][value="text"]', true, 'change'); await wait(10);
    const textTw = $('#bsCode').textContent;
    const hidden = [$('#bsSpreadRow').hidden, $('#bsInsetRow').hidden, $('#bsText').hidden, $('#bsPreview').hidden];
    set('input[name="bsOut"][value="css"]', true, 'change'); await wait(10);
    return [['Tailwind box shadow', box, 'shadow-[0_10px_30px_-5px_rgba(0,0,0,0.25)]'], ['Tailwind text shadow', textTw, { includes: 'text-shadow-[0_10px_30px_rgba(0,0,0,0.25)]' }],
      ['text mode hides box-only controls', hidden, [true, true, false, true]], ['text-shadow CSS', $('#bsCode').textContent, 'text-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);'],
      ['applied to the text', getComputedStyle($('#bsText')).textShadow.includes('30px'), true]];`);

  await check('border-radius-generator', `
    set('input[name="brOut"][value="tailwind"]', true, 'change'); await wait(10);
    const plain = $('#brCode').textContent;
    set('#brEllipse', true, 'change'); set('#brLink', false, 'change'); set('#br-tl-v', '10'); await wait(10);
    return [['Tailwind', plain, 'rounded-[24px]'], ['elliptical Tailwind keeps the slash', $('#brCode').textContent, 'rounded-[24px/10px_24px_24px]']];`);

  await check('flexbox-playground', `
    set('input[name="fxOut"][value="tailwind"]', true, 'change'); click('[data-fx-preset="sidebar"]'); await wait(10);
    return [['Tailwind classes', $('#fxCode').textContent, '<div class="flex gap-3">\\n  <div class="shrink-0 basis-[30%]">1</div>\\n  <div class="grow">2</div>\\n</div>']];`);

  await check('css-grid-generator', `
    set('input[name="grOut"][value="tailwind"]', true, 'change'); click('[data-gr-preset="sidebar"]'); await wait(10);
    const simple = $('#grCode').textContent.split('\\n')[0];
    set('#grAreas', '"head head"\\n"nav main"'); set('#grColumnGap', '20'); await wait(10);
    return [['columns as an arbitrary value', simple, '<div class="grid grid-cols-[240px_1fr] grid-rows-[auto] gap-3">'],
      ['areas as an arbitrary property', $('#grCode').textContent.split('\\n')[0], "<div class=\\"grid grid-cols-[240px_1fr] grid-rows-[auto] [grid-template-areas:'head_head'_'nav_main'] gap-x-5 gap-y-3\\">"],
      ['items name their area', $('#grCode').textContent, { includes: '<div class="[grid-area:nav]">nav</div>' }]];`);

  await check('csv-to-sql', `
    set('#c2sInput', 'id,name,active\\n1,Tea,true\\n2,Coffee,false'); set('#c2sDialect', 'sqlite', 'change'); await wait(20);
    set('#c2sConflict', 'update', 'change'); await wait(20);
    const noKey = text('#c2sError');
    set('#c2sKey', 'id', 'change'); await wait(20);
    const upsert = value('#c2sOutput');
    const selects = document.querySelectorAll('#c2sTypes select');
    const autoLabel = selects[2].options[0].textContent;
    selects[0].value = 'text'; selects[0].dispatchEvent(new Event('change')); await wait(20);
    set('#c2sDialect', 'sqlserver', 'change'); set('#c2sConflict', 'skip', 'change'); await wait(20);
    return [['key needed for updates', noKey, 'Pick the key column that identifies existing rows.'],
      ['SQLite upsert', upsert, { includes: 'ON CONFLICT ("id") DO UPDATE SET "name" = excluded."name", "active" = excluded."active";' }],
      ['primary key in CREATE TABLE', upsert, { includes: 'PRIMARY KEY ("id")' }], ['Auto shows the inferred type', autoLabel, 'Auto (boolean)'],
      ['type override quotes the ids', value('#c2sOutput'), { includes: "('1', 'Tea', 1)" }], ['SQL Server MERGE without update', value('#c2sOutput').includes('WHEN MATCHED'), false],
      ['SQL Server MERGE inserts new rows', value('#c2sOutput'), { includes: 'WHEN NOT MATCHED THEN INSERT ([id], [name], [active]) VALUES (source.[id], source.[name], source.[active]);' }]];`);

  await check('subnet-calculator', `
    set('#snPlanBase', '192.168.10.0/24'); set('#snPlanNeeds', 'Office 100\\nLab: 50\\nWi-Fi guests 25\\nLink to branch 2'); await wait(20);
    const rows = [...document.querySelectorAll('#snPlan tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent));
    const note = text('#snPlanNote');
    set('#snPlanBase', '10.0.0.0/26'); set('#snPlanNeeds', 'A 50\\nB 20'); await wait(20);
    return [['planned largest first', rows.map((row) => [row[0], row[2]]), [['Office', '192.168.10.0/25'], ['Lab', '192.168.10.128/26'], ['Wi-Fi guests', '192.168.10.192/27'], ['Link to branch', '192.168.10.224/30']]],
      ['room per subnet', rows.map((row) => row[5]), ['126', '62', '30', '2']], ['free space listed', note, '228 of 256 addresses used. Still free: 192.168.10.228/30, 192.168.10.232/29, 192.168.10.240/28'],
      ['does not fit', text('#snPlanError'), 'B (20 hosts) does not fit: 10.0.0.0/26 has no room left for a /27.']];`);

  await check('country-time-zones', `
    const api = window.ToolkitCountryZones;
    // 16 November 2026: Istanbul is UTC+3, London UTC+0, New York UTC-5.
    const two = api.bestRuns(api.meetingHours(['Europe/Istanbul', 'Europe/London'], 2026, 11, 16));
    const three = api.bestRuns(api.meetingHours(['Europe/Istanbul', 'Europe/London', 'America/New_York'], 2026, 11, 16));
    // The planner is drawn when the page is idle; wait for it.
    for (let i = 0; i < 100 && !document.querySelector('#ctzMeetZones .ctz-meet-chip'); i += 1) await wait(20);
    const start = document.querySelectorAll('#ctzMeetZones .ctz-meet-chip').length;
    set('#ctzMeetAdd', 'Asia/Tokyo', 'change'); click('#ctzMeetAddBtn'); await wait(20);
    const rows = document.querySelectorAll('#ctzMeetGrid tr').length;
    const cells = document.querySelectorAll('#ctzMeetGrid tr:first-child td').length;
    return [['Istanbul and London share 12:00-17:00 Istanbul time', two, [{ start: 12, end: 16 }]], ['adding New York leaves no shared hour', three, []],
      ['a zone added', document.querySelectorAll('#ctzMeetZones .ctz-meet-chip').length, start + 1], ['a row per zone, 24 hours', [rows, cells], [start + 1, 24]]];`);

  await check('pdf-page-editor', `
    // Page numbers and a watermark land upright, also on a page shown turned by 90 degrees.
    const doc = await PDFLib.PDFDocument.create(); doc.addPage([400, 300]); doc.addPage([400, 300]).setRotation(PDFLib.degrees(90));
    const dt = new DataTransfer(); dt.items.add(new File([await doc.save()], 'stamp.pdf', { type: 'application/pdf' }));
    $('#peFile').files = dt.files; $('#peFile').dispatchEvent(new Event('change')); await wait(400);
    set('#peNumbers', true, 'change'); set('#peNumberPos', 'bottom-right', 'change'); set('#peNumberFormat', 'of', 'change'); set('#peWatermark', 'TASLAK ğışİ');
    const bytes = await window.ToolkitPdfPageEditor.actions.edited();
    const lib = await import('../assets/js/vendor/pdfjs.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '../assets/js/vendor/pdfjs.worker.min.mjs';
    const loading = lib.getDocument({ data: bytes, isEvalSupported: false });
    const pdf = await loading.promise;
    const inspect = async (number) => {
      const page = await pdf.getPage(number); const viewport = page.getViewport({ scale: 1 });
      const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
      const ctx = canvas.getContext('2d'); await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const dark = (x, y, w, h, limit = 200) => { const d = ctx.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < limit) n += 1; return n; };
      const W = canvas.width; const H = canvas.height;
      return { size: [W, H], corner: dark(W - 70, H - 30, 64, 26) > 5, otherCorner: dark(0, H - 30, 64, 26) > 5, middle: dark(W / 2 - 40, H / 2 - 20, 80, 40, 245) > 20 };
    };
    const first = await inspect(1); const second = await inspect(2);
    await loading.destroy();
    return [['page 1: number bottom right, watermark in the middle', [first.size, first.corner, first.otherCorner, first.middle], [[400, 300], true, false, true]],
      ['page 2 turned: still bottom right as shown', [second.size, second.corner, second.otherCorner, second.middle], [[300, 400], true, false, true]]];`);

  await check('images-to-pdf', `
    const image = async (w, h, colour) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, w, h); return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.9)); };
    const dt = new DataTransfer(); dt.items.add(new File([await image(300, 200, '#f00')], 'wide.jpg', { type: 'image/jpeg' })); dt.items.add(new File([await image(200, 300, '#00f')], 'tall.jpg', { type: 'image/jpeg' }));
    $('#ipFiles').files = dt.files; $('#ipFiles').dispatchEvent(new Event('change')); await wait(400);
    const listed = [...document.querySelectorAll('#ipList tr')].map((row) => row.cells[2].firstChild.textContent);
    const sizes = async () => (await PDFLib.PDFDocument.load(await window.ToolkitImagesToPdf.make())).getPages().map((page) => [Math.round(page.getWidth()), Math.round(page.getHeight())]);
    const a4 = await sizes();
    document.querySelector('#ipList tr .pm-actions button:nth-child(2)').click(); await wait(20);
    set('#ipPaper', 'fit', 'change'); set('#ipMargin', 'none', 'change');
    const fit = await sizes();
    return [['both listed', listed, ['wide.jpg', 'tall.jpg']], ['A4 follows each image', a4, [[842, 595], [595, 842]]], ['moved down and pages at image size', fit, [[150, 225], [225, 150]]],
      ['orientation hidden for image-sized pages', $('#ipOrientationRow').hidden, true], ['summary', text('#ipSummary'), '2 images, one page each.']];`);

  await check('pdf-to-images', `
    // This page does not load pdf-lib; the test brings it to make its PDF.
    await new Promise((resolve) => { const script = document.createElement('script'); script.src = '../assets/js/vendor/pdf-lib.min.js'; script.onload = resolve; document.head.append(script); });
    const doc = await PDFLib.PDFDocument.create();
    for (const colour of [PDFLib.rgb(1, 0, 0), PDFLib.rgb(0, 1, 0), PDFLib.rgb(0, 0, 1)]) doc.addPage([595.28, 841.89]).drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: colour });
    const dt = new DataTransfer(); dt.items.add(new File([await doc.save()], 'report.pdf', { type: 'application/pdf' }));
    $('#p2iFile').files = dt.files; $('#p2iFile').dispatchEvent(new Event('change'));
    for (let i = 0; i < 100 && $('#p2iEditor').hidden; i += 1) await wait(100);
    set('#p2iRange', '2-3'); set('#p2iFormat', 'image/jpeg', 'change'); set('#p2iDpi', '72', 'change');
    await window.ToolkitPdfToImages.convert();
    const images = window.ToolkitPdfToImages.images();
    const colour = async (blob) => { const b = await createImageBitmap(blob); const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); const d = g.getImageData(10, 10, 1, 1).data; return [b.width, b.height, d[1] > 200 && d[0] < 80 ? 'green' : d[2] > 200 && d[0] < 80 ? 'blue' : 'other']; };
    return [['opened', text('#p2iSource').startsWith('report.pdf · 3 pages'), true], ['names', images.map((image) => image.name), ['report-2.jpg', 'report-3.jpg']],
      ['JPEG at 72 DPI with the page colours', [await colour(images[0].blob), await colour(images[1].blob), images[0].blob.type], [[595, 841, 'green'], [595, 841, 'blue'], 'image/jpeg']],
      ['ZIP offered for several pages', $('#p2iZip').hidden, false], ['thumbnails', document.querySelectorAll('#p2iPages .p2i-tile').length, 2],
      ['a second file replaces the first', await (async () => { const d2 = await PDFLib.PDFDocument.create(); d2.addPage([200, 200]); const t2 = new DataTransfer(); t2.items.add(new File([await d2.save()], 'two.pdf', { type: 'application/pdf' })); $('#p2iFile').files = t2.files; $('#p2iFile').dispatchEvent(new Event('change')); for (let i = 0; i < 50 && !text('#p2iSource').startsWith('two.pdf'); i += 1) await wait(100); return [text('#p2iSource').startsWith('two.pdf · 1 page'), document.querySelectorAll('#p2iPages .p2i-tile').length]; })(), [true, 0]]];`);

  await check('json-diff', `
    set('#jdiff-a', '{"a":1,"b":2,"c":{"d":1}}'); set('#jdiff-b', '{"a":1,"b":3,"c":{"d":1,"e":2}}'); click('#jdiff-btn'); await wait(50);
    const out = text('#jdiff-results');
    set('#jdiff-b', '{"a":1,"b":2,"c":{"d":1}}'); click('#jdiff-btn'); await wait(50);
    return [['2 differences', out, { includes: '2 differences' }], ['changed path', out, { includes: 'b' }], ['added path', out, { includes: 'c.e' }], ['identical', text('#jdiff-results'), { includes: 'identical' }]];`);

  await check('jwt-decoder', `
    // {"alg":"HS256","typ":"JWT"} . {"sub":"1234567890","name":"John Doe","iat":1516239022}
    set('#jwtInput', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c');
    click('#jwtDecodeBtn'); await wait(50);
    const out = text('#jwtResults');
    return [['header alg', out, { includes: 'HS256' }], ['payload name', out, { includes: 'John Doe' }], ['payload sub', out, { includes: '1234567890' }]];`);

  await check('line-numbers', `
    set('#ln-input', 'a\\nb\\nc'); set('#ln-start', '9'); set('#ln-sep', '. '); click('#ln-apply-btn');
    return [['numbering from 9', value('#ln-output'), '9. a\\n10. b\\n11. c']];`);

  await check('text-sorter', `
    set('#ts-input', 'banana\\nApple\\ncherry\\n10\\n9'); click('#ts-sort-btn');
    return [['default sort keeps every line', value('#ts-output').split('\\n').sort(), ['10', '9', 'Apple', 'banana', 'cherry'].sort()]];`);

  await check('text-cleaner', `
    set('#tc-trim', true, 'change'); set('#tc-blank', true, 'change'); set('#tc-spaces', true, 'change'); set('#tc-special', false, 'change');
    set('#tc-input', '  a   b  \\n\\n\\n  ç  \\n'); click('#tc-clean-btn');
    return [['trim, blank lines, spaces', value('#tc-output').trim(), 'a b\\nç']];`);

  await check('sql-formatter', `
    set('#sql-input', "select id, name from users where name = 'select from' and age > 3 order by id"); set('#sql-upper', true, 'change'); click('#sql-btn');
    const out = value('#sql-output');
    return [['keywords upper-cased', out, { includes: 'SELECT' }], ['WHERE on its own line', /\\nWHERE /.test(out), true], ['string literal untouched', out, { includes: "'select from'" }]];`);

  await check('xml-formatter', `
    set('#xml-input', '<a><b x="1">t</b><c/></a>'); click('#xml-format-btn');
    const pretty = value('#xml-output');
    click('#xml-minify-btn');
    const minified = value('#xml-output').trim();
    set('#xml-input', '<a><!-- x > y --><![CDATA[1 > 0]]><b>t</b></a>'); click('#xml-format-btn');
    return [['format', pretty.trim(), '<a>\\n  <b x="1">t</b>\\n  <c/>\\n</a>'], ['minify', minified, '<a><b x="1">t</b><c/></a>'],
      ['comment and CDATA with >', value('#xml-output').trim(), '<a>\\n  <!-- x > y -->\\n  <![CDATA[1 > 0]]>\\n  <b>t</b>\\n</a>']];`);

  await check('url-parser', `
    set('#urlInput', 'https://user:pw@example.com:8080/p/a%20b?x=1&y=%C3%A7#frag'); click('#parseBtn'); await wait(50);
    const result = text('#urlResult'); const params = text('#urlParams');
    return [['host', result, { includes: 'example.com' }], ['port', result, { includes: '8080' }], ['hash', result, { includes: '#frag' }], ['decoded param', params, { includes: 'ç' }]];`);

  await check('url-builder', `
    set('#ubBase', 'https://example.com'); click('#ubAddPath'); click('#ubAddParam'); await wait(20);
    const path = document.querySelector('#ubPathRows input'); path.value = 'a b'; path.dispatchEvent(new Event('input', { bubbles: true }));
    const [key, val] = document.querySelectorAll('#ubParamRows input'); key.value = 'q'; key.dispatchEvent(new Event('input', { bubbles: true }));
    val.value = 'ç&x'; val.dispatchEvent(new Event('input', { bubbles: true }));
    set('#ubHash', 'top'); await wait(20);
    const assembled = value('#ubOutput');
    path.value = 'docs/a%20b/c?d'; path.dispatchEvent(new Event('input', { bubbles: true }));
    return [['assembled URL', assembled, 'https://example.com/a%20b?q=%C3%A7%26x#top'], ['nested, pre-encoded and ? in path', value('#ubOutput'), 'https://example.com/docs/a%20b/c%3Fd?q=%C3%A7%26x#top']];`);

  await check('unit-converter', `
    set('#baseFontSize', '16'); set('#viewportWidth', '1000'); set('#viewportHeight', '800');
    set('#fromUnit', 'px', 'change'); set('#toUnit', 'rem', 'change'); set('#inputValue', '24'); await wait(50);
    const rem = text('#convResult');
    set('#toUnit', 'vw', 'change'); await wait(50);
    return [['24px → rem', rem, { includes: '1.5' }], ['24px → vw', text('#convResult'), { includes: '2.4' }]];`);

  await check('uuid-validator', `
    document.querySelector('#uuidInput').value = '123e4567-e89b-42d3-a456-426614174000\\nnot-a-uuid\\n00000000-0000-0000-0000-000000000000\\n018f3e5c-7b2a-7c3d-9e4f-0123456789ab\\n123e4567-e89b-42d3-c456-426614174000';
    click('#validateBtn'); await wait(50);
    const list = text('#uuidResultList');
    return [['summary', text('#uuidSummary'), '3 valid / 2 invalid'], ['v4', list, { includes: 'v4: Random · RFC 9562 variant' }], ['v7', list, { includes: 'v7: Unix time-ordered' }], ['nil', list, { includes: 'Nil UUID' }]];`);

  await check('mime-lookup', `
    set('#mime-mode-ext', true, 'change'); set('#mime-input', '.SVG'); click('#mime-btn');
    const ext = text('#mime-result');
    set('#mime-mode-mime', true, 'change'); set('#mime-input', 'application/json'); click('#mime-btn');
    return [['.svg', ext, { includes: 'image/svg+xml' }], ['application/json', text('#mime-result'), { includes: '.json' }]];`);

  await check('user-agent', `
    set('#uaInput', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0'); click('#uaParseBtn'); await wait(50);
    const out = text('#uaResult');
    return [['browser', out, { includes: 'Firefox 128' }], ['OS', out, { includes: 'Windows' }], ['engine', out, { includes: 'Gecko' }]];`);

  await check('timestamp', `
    set('#tsUnixInput', '1700000000'); click('#tsSecBtn'); click('#tsToDateBtn'); await wait(50);
    return [['ISO 8601', text('#tsUnixResult'), { includes: '2023-11-14T22:13:20.000Z' }]];`);

  await check('ascii', `
    document.querySelector('#asciiInput').value = 'Aç😀'; click('#asciiConvertBtn'); await wait(50);
    const table = text('#asciiTableWrap');
    return [['A = 65', table, { includes: '65' }], ['ç = 231', table, { includes: '231' }], ['emoji = 128512 (one row)', table, { includes: '128512' }], ['three rows', document.querySelectorAll('#asciiTableBody tr').length, 3]];`);

  await check('http-status', `
    set('#http-search', '404'); await wait(50);
    return [['404', text('#http-grid'), { includes: 'Not Found' }], ['only one match', document.querySelectorAll('#http-grid .http-card').length, 1]];`);

  await check('robots-generator', `
    click('#rgBlockAll'); set('#rgSitemap', 'https://example.com/sitemap.xml'); await wait(50);
    const out = value('#rgOutput');
    return [['disallow all', out, { includes: 'Disallow: /' }], ['sitemap line', out, { includes: 'Sitemap: https://example.com/sitemap.xml' }]];`);

  await check('password-strength', `
    set('#psInput', 'password'); await wait(50);
    const weak = text('#psLabel');
    set('#psInput', 'k7#Qz!v9Lr$2Wm@x'); await wait(50);
    return [['common password is weakest', weak.toLowerCase(), { includes: 'weak' }], ['long mixed password is strong', text('#psLabel').toLowerCase(), { includes: 'strong' }]];`);

  await check('svg-optimizer', `
    set('#svgRmComments', true, 'change'); set('#svgRmMeta', true, 'change');
    set('#svgInput', '<?xml version="1.0"?><!-- note --><svg xmlns="http://www.w3.org/2000/svg"><metadata>x</metadata><rect width="1" height="1"/></svg>');
    click('#svgOptimizeBtn'); await wait(50);
    const out = value('#svgOutput');
    return [['comment removed', out.includes('note'), false], ['metadata removed', out.includes('metadata'), false], ['shape kept', out, { includes: '<rect' }]];`);

  // bcryptjs 3.0.3 (vendored): OpenBSD/jBCrypt vectors under every prefix a
  // hash may carry, the $2b$ default, and the 72-byte note.
  await check('bcrypt', `
    const vectors = [
      ['abc', '$2a$06$If6bvum7DFjUnE9p2uDeDu0YHzrHM6tf.iqN8.yx.jNN1ILEf7h0i'],
      ['abcdefghijklmnopqrstuvwxyz', '$2a$06$.rCVZVOThsIa97pEDOxvGuRRgzG64bvtJ0938xuqzv18d3ZpQhstC'],
      ['~!@#$%^&*()      ~!@#$%^&*()PNBFRD', '$2a$06$fPIsBO8qRqkjj273rfaOI.HtSV9jLDpTbZn782DC6/t7qT67P6FfO']
    ];
    const verify = async (password, hash) => {
      set('#bcryptVerifyPw', password); set('#bcryptVerifyHash', hash);
      click('#bcryptVerifyBtn');
      for (let i = 0; i < 100 && $('#bcryptVerifyBtn').disabled; i += 1) await wait(20);
      await wait(20);
      return text('#bcryptVerifyResult');
    };
    const results = [];
    for (const [password, hash] of vectors) {
      for (const prefix of ['$2a$', '$2b$', '$2y$']) {
        results.push([prefix + ' ' + password.slice(0, 12) + ' matches', await verify(password, prefix + hash.slice(4)), { includes: 'Password matches' }]);
      }
      results.push(['wrong password for ' + password.slice(0, 12), await verify(password + '!', hash), { includes: 'does not match' }]);
    }
    set('#bcryptInput', 'Toolkit test'); set('#bcryptCost', '4');
    click('#bcryptGenBtn');
    for (let i = 0; i < 100 && !value('#bcryptOutput'); i += 1) await wait(20);
    const fresh = value('#bcryptOutput');
    results.push(['new hashes use $2b$', fresh.slice(0, 7), '$2b$04$']);
    results.push(['a new hash verifies', await verify('Toolkit test', fresh), { includes: 'Password matches' }]);
    set('#bcryptInput', 'ğ'.repeat(36));
    results.push(['72 bytes exactly: no note', $('#bcryptLengthNote').hidden, true]);
    set('#bcryptInput', 'ğ'.repeat(36) + 'a');
    results.push(['73 bytes: the note shows', $('#bcryptLengthNote').hidden, false]);
    set('#bcryptVerifyPw', 'x'.repeat(73));
    results.push(['the verify field warns too', $('#bcryptVerifyLengthNote').hidden, false]);
    return results;`);

  // MD5 (md5.js) in the Hash Generator: RFC 1321 vectors.
  await check('hash', `
    const md5 = async (input) => { set('#hashInput', input); click('#hashGenBtn'); await wait(150);
      const card = [...document.querySelectorAll('.hash-card')].find((node) => node.querySelector('.hash-algo-badge').textContent === 'MD5');
      return card ? card.querySelector('.hash-value').textContent : 'no MD5 card'; };
    return [
      ['md5("abc")', await md5('abc'), '900150983cd24fb0d6963f7d28e17f72'],
      ['md5("message digest")', await md5('message digest'), 'f96b697d7cb7938d525a2f31aaf161d0'],
      ['md5(UTF-8)', await md5('çay'), ${JSON.stringify(createHash('md5').update('çay').digest('hex'))}],
      ['MD5 is marked legacy', !!document.querySelector('.hash-legacy-note[title^="MD5"]'), true]];`);

  await check('file-checksum', `
    document.getElementById('algoMD5').checked = true;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['The quick brown fox jumps over the lazy dog'], 'fox.txt'));
    const input = document.getElementById('checksumFileInput');
    input.files = transfer.files; input.dispatchEvent(new Event('change'));
    await wait(400);
    return [['file MD5', document.querySelector('main').innerText.includes('9e107d9d372bb6826bd81d3542a419d6'), true]];`);

  await check('uuid', `
    set('#uuidVersion', '7', 'change'); set('#uuidCount', '20');
    click('#uuidGenBtn'); await wait(150);
    const values = [...document.querySelectorAll('.uuid-value')].map((node) => node.textContent.trim());
    const times = values.map((uuid) => parseInt(uuid.replace(/-/g, '').slice(0, 12), 16));
    return [['20 v7 UUIDs', values.length, 20],
      ['all RFC 9562 v7', values.every((uuid) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid)), true],
      ['in ascending order', values.every((uuid, index) => index === 0 || uuid > values[index - 1]), true],
      ['unique', new Set(values).size, 20],
      ['timestamp is now', times.every((ms) => Math.abs(ms - Date.now()) < 60000), true]];`);

  await check('uuid-validator', `
    set('#uuidInput', '017F22E2-79B0-7CC3-98C4-DC0C0C07398F'); click('#validateBtn'); await wait(50);
    return [['RFC 9562 v7 example dated', document.querySelector('main').innerText, { includes: 'Created 2022-02-22 19:22:22 UTC' }]];`);

  await check('color-converter', `
    const convert = (hex) => { set('#colorHex', hex); return [value('#colorOKLCH'), value('#colorHWB')]; };
    const [redL, redH] = convert('#ff0000'); const [indigoL, indigoH] = convert('#6366f1'); const [greyL] = convert('#808080');
    return [['red OKLCH (CSS Color 4)', redL, 'oklch(62.8% 0.258 29.2)'], ['red HWB', redH, 'hwb(0 0% 0%)'],
      ['#6366f1 OKLCH', indigoL, 'oklch(58.5% 0.204 277.1)'], ['#6366f1 HWB', indigoH, 'hwb(239 39% 5%)'], ['grey has no chroma', greyL, 'oklch(60% 0 0)']];`);

  await check('password', `
    document.getElementById('pwdModeWords').click(); await wait(400);
    set('#pwdSeparator', '-', 'change'); set('#pwdWordLanguage', 'en', 'change'); await wait(300);
    const words = document.getElementById('pwdOutput').textContent.split('-');
    const label = text('#strengthLabel');
    document.getElementById('pwdCapitalize').click(); document.getElementById('pwdAddNumber').click(); await wait(300);
    const fancy = document.getElementById('pwdOutput').textContent.split('-');
    set('#pwdWordLanguage', 'tr', 'change'); await wait(400);
    const turkish = document.getElementById('pwdOutput').textContent;
    return [['six words by default', words.length, 6], ['3-10 lower-case letters each', words.every((word) => /^[a-z]{3,10}$/.test(word)), true],
      ['bits shown', label, { includes: 'bits' }],
      ['capitalized', fancy.every((word) => /^[A-Z]/.test(word)), true], ['one digit added', fancy.join('').replace(/[^0-9]/g, '').length, 1],
      ['Turkish word list', /^(\\p{Lu}\\p{Ll}{2,9}\\d?-){5}\\p{Lu}\\p{Ll}{2,9}\\d?$/u.test(turkish), true]];`);

  // JWT signatures, checked against tokens Node signed above.
  for (const [name, token, key, base64, verdict] of JWT_CASES) {
    await check('jwt-decoder', `
      set('#jwtInput', ${JSON.stringify(token)}); set('#jwtKey', ${JSON.stringify(key)});
      document.getElementById('jwtKeyBase64').checked = ${base64};
      click('#jwtDecodeBtn'); click('#jwtVerifyBtn');
      for (let i = 0; i < 100 && $('#jwtVerifyResult').hidden; i += 1) await wait(20);
      await wait(50);
      return [[${JSON.stringify(`JWT ${name}`)}, $('#jwtVerifyResult').className.replace('jwt-verify__result jwt-verify__result--', ''), ${JSON.stringify(verdict)}],
        [${JSON.stringify(`JWT ${name} decodes UTF-8 claims`)}, text('#jwtResults').includes('Çağrı Öz'), ${Buffer.from(token.split('.')[1], 'base64url').toString('utf8').includes('Çağrı Öz')}]];`);
  }

  // The QR reader's camera: a canvas stream showing a QR code stands in for it.
  await check('qr-reader', `
    const modules = ${JSON.stringify(QR_MODULES)};
    const size = 8, quiet = 4, canvas = document.createElement('canvas');
    canvas.width = canvas.height = (modules.length + quiet * 2) * size;
    const ctx = canvas.getContext('2d');
    const draw = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#000';
      modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect((x + quiet) * size, (y + quiet) * size, size, size); })); };
    draw(); const keepDrawing = setInterval(draw, 100);
    const stream = canvas.captureStream(10);
    navigator.mediaDevices.getUserMedia = async () => stream;
    click('#qrCameraBtn');
    for (let i = 0; i < 100 && !document.querySelector('.qr-read-text'); i += 1) await wait(50);
    clearInterval(keepDrawing);
    return [['camera reads the code', document.querySelector('.qr-read-text')?.textContent, 'https://example.com/from-the-camera'],
      ['camera stops after reading', stream.getTracks().every((track) => track.readyState === 'ended'), true],
      ['preview hidden again', $('#qrCamera').hidden, true]];`);

  /* Analysis: the engines are checked against other programs in
     analysis-vectors.mjs; these check that the pages show what they found. */
  await check('binary-inspector', `${ANALYSIS}
    const data = new Uint8Array(1000);
    for (let i = 0; i < 1000; i += 1) data[i] = i < 256 ? i : 0;
    new TextEncoder().encodeInto('needle', data.subarray(700)); new TextEncoder().encodeInto('NEEDLE', data.subarray(900));
    [...'wide text'].forEach((letter, i) => { data[800 + i * 2] = letter.charCodeAt(0); });
    choose('#biFile', new File([data], 'things.png'));
    await until(() => stat('#biStats', 'Entropy'));
    const cell = (offset) => $('#biGrid [data-offset="' + offset + '"]');
    const picked = () => [...document.querySelectorAll('#biGrid [aria-selected="true"]')].map((node) => Number(node.dataset.offset));
    const key = async (name, options = {}) => { document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options })); await wait(60); };
    const results = [];
    const add = (...item) => results.push(item);
    const first = [...document.querySelectorAll('#biGrid tbody tr')];
    add('rows and bytes', [first.length, document.querySelectorAll('#biGrid [data-offset]').length], [24, 384]);
    add('row 2 as hex', [...first[2].querySelectorAll('[data-offset]')].map((node) => node.textContent).join(' '), '20 21 22 23 24 25 26 27 28 29 2A 2B 2C 2D 2E 2F');
    add('row 2 as text', first[2].querySelector('.an-hex__text').textContent, ' !"#$%&\\'()*+,-./');
    add('size', stat('#biStats', 'File size'), '1000 Bytes (1,000 bytes)');
    add('zero bytes', stat('#biStats', 'Zero bytes'), '724 (72.4%)');
    cell(16).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); await wait(60);
    add('little endian', [stat('#biValues', 'uint16 / int16'), stat('#biValues', 'uint32 / int32'), stat('#biValues', 'uint8 / int8')], ['4,368 / 4,368', '319,951,120 / 319,951,120', '16 / 16']);
    click('input[name="biOrder"][value="big"]'); await wait(60);
    add('big endian', stat('#biValues', 'uint32 / int32'), '269,554,195 / 269,554,195');
    add('one byte selected', text('#biSelection'), 'Selected: the byte at 0x10 (16)');
    await key('ArrowRight', { shiftKey: true }); await key('ArrowDown', { shiftKey: true });
    add('selection by keys', [picked().length, picked()[0], picked().at(-1), text('#biSelection')], [18, 16, 33, 'Selected: 0x10 to 0x21, 18 bytes']);
    add('focus stays on the cursor', document.activeElement.dataset.offset, '33');
    add('one tab stop', document.querySelectorAll('#biGrid [tabindex="0"]').length, 1);
    set('#biFormat', 'c', 'change'); cell(1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); cell(3).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true })); await wait(60);
    click('#biCopy'); await wait(60); set('#biFormat', 'hex', 'change'); click('#biCopy'); await wait(60); set('#biFormat', 'base64', 'change'); click('#biCopy'); await wait(60);
    add('copies', copied, ['{ 0x01, 0x02, 0x03 }', '01 02 03', 'AQID']);
    click('#biSave'); await wait(30);
    add('saved selection', [saved.at(-1).name, [...new Uint8Array(await saved.at(-1).blob.arrayBuffer())]], ['things.png-1-3.bin', [1, 2, 3]]);
    await key('End', { ctrlKey: true });
    add('last byte', [document.activeElement.dataset.offset, text('#biPosition'), $('#biNext').disabled, stat('#biValues', 'uint16 / int16')], ['999', '0x270 to 0x3E7 of 1,000 bytes', true, '- / -']);
    await key('ArrowDown'); add('no row below', document.activeElement.dataset.offset, '999');
    const page = () => [document.activeElement.dataset.offset, text('#biPosition').split(' of')[0]];
    await key('PageUp'); add('a page up', page(), ['615', '0x260 to 0x3DF']);
    await key('Home', { ctrlKey: true }); await key('ArrowUp'); await key('ArrowLeft'); add('nothing before the first byte', page(), ['0', '0x0 to 0x17F']);
    await key('PageDown'); add('a page down', page(), ['384', '0x10 to 0x18F']);
    await key('End'); add('end of the row', page()[0], '399'); await key('ArrowRight'); add('on to the next row', page(), ['400', '0x20 to 0x19F']);
    await key('ArrowLeft'); await key('Home'); add('start of the row', page()[0], '384'); await key('ArrowUp'); add('a row up', page()[0], '368'); await key('PageDown'); await key('PageDown'); add('never past the last byte', page()[0], '999');
    await key('Home', { ctrlKey: true });
    const turn = async (button) => { click(button); await wait(60); return [text('#biPosition').split(' of')[0], $('#biPrev').disabled, $('#biNext').disabled]; };
    add('pages', [await turn('#biNext'), await turn('#biNext'), await turn('#biPrev'), await turn('#biPrev')], [['0x180 to 0x2FF', false, false], ['0x270 to 0x3E7', false, true], ['0xF0 to 0x26F', false, false], ['0x0 to 0x17F', true, false]]);
    // Every value at 0x40, computed with Python's struct, uuid and datetime.
    click('input[name="biOrder"][value="little"]'); set('#biOffset', '40h'); click('#biGo'); await wait(80);
    add('values, little endian', stats('#biValues'), ['Binary=01000000', 'uint8 / int8=64 / 64', 'uint16 / int16=16,704 / 16,704', 'uint32 / int32=1,128,415,552 / 1,128,415,552', 'uint64=5,135,868,584,551,137,600', 'int64=5,135,868,584,551,137,600', 'float16=2.625', 'float32=194.25488', 'float64=2.3127085096212408E35', 'ULEB128=64 (1 byte)', 'SLEB128=-64 (1 byte)', 'UTF-8 character=@ (U+0040)', 'Unix time (32-bit)=2005-10-04 08:45:52 UTC', 'Windows FILETIME=-', 'MS-DOS date and time=2013-10-02 08:10:00', 'GUID=43424140-4544-4746-4849-4a4b4c4d4e4f']);
    click('input[name="biOrder"][value="big"]'); await wait(60);
    add('values, big endian', [stat('#biValues', 'uint64'), stat('#biValues', 'float16'), stat('#biValues', 'float32'), stat('#biValues', 'float64')], ['4,630,054,748,589,213,255', '2.126953125', '3.0196693', '34.51767781622453']);
    // The entropy of each 256 bytes, also from Python, as the height of its bar out of 64.
    const canvas = $('#biMapCanvas'); const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, 64).data;
    const barAt = (x) => Array.from({ length: 64 }, (_, y) => pixels[(y * canvas.width + x) * 4 + 3]).filter(Boolean).length;
    add('entropy bars', [canvas.width, [0, 192, 384, 576].map(barAt), [190, 191, 767].map(barAt)], [768, [64, 1, 2, 4], [64, 0, 0]]);
    add('highest entropy', [text('#biMapNote'), stat('#biStats', 'Entropy'), stat('#biStats', 'Different byte values'), stat('#biStats', 'Text characters')], [{}, '3.037 of 8 bits per byte', '256 of 256', '119 (11.9%)'].map((item, i) => (i ? item : 'Highest: 8 bits at 0x0. Values near 8 mean compressed, encrypted or random data; text is usually between 4 and 5.')));
    canvas.scrollIntoView(); const box = canvas.getBoundingClientRect(); canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: box.left + box.width * 0.6 })); await wait(80);
    add('a click on the map', text('#biSelection'), 'Selected: the byte at 0x200 (512)');
    set('#biOffset', '0x100'); click('#biGo'); await wait(60);
    add('go to hex', [text('#biSelection'), cell(256) !== null], ['Selected: the byte at 0x100 (256)', true]);
    set('#biOffset', '1000'); click('#biGo'); add('past the end', [text('#biError'), $('#biOffset').getAttribute('aria-invalid')], ['The file ends at 0x3E7.', 'true']);
    set('#biOffset', 'zz'); click('#biGo'); add('not an offset', text('#biError'), 'Type an offset as a number (4096) or in hex (0x1000).');
    set('#biOffset', '0'); click('#biGo'); await wait(60); add('error cleared', $('#biError').hidden, true);
    set('#biSearch', '6E 65 ?? 64'); click('#biFind'); await until(() => /Match/.test(text('#biMatches')));
    add('hex search', [text('#biMatches'), picked()], ['Match 1 of 1, at 0x2BC', [700, 701, 702, 703]]);
    set('#biSearchKind', 'utf-8', 'change'); set('#biIgnoreCase', true, 'change'); set('#biSearch', 'needle'); click('#biFind'); await until(() => /of 2/.test(text('#biMatches')));
    add('any case, from the cursor', text('#biMatches'), 'Match 1 of 2, at 0x2BC');
    click('#biNextMatch'); await wait(80); add('next match', [text('#biMatches'), picked()[0]], ['Match 2 of 2, at 0x384', 900]);
    click('#biNextMatch'); await wait(80); add('around to the first', text('#biMatches'), 'Match 1 of 2, at 0x2BC');
    set('#biSearch', 'absent'); click('#biFind'); await until(() => /No/.test(text('#biMatches'))); add('no match', [text('#biMatches'), $('#biNextMatch').disabled], ['No matches.', true]);
    set('#biSearchKind', 'hex', 'change'); set('#biSearch', 'F'); click('#biFind'); await wait(40); add('half a byte', text('#biError'), { includes: 'pairs of hex digits' });
    set('#biMinLength', '5'); click('#biStrings'); await until(() => /found/.test(text('#biStringsStatus')));
    const listed = () => [...document.querySelectorAll('#biStringsBody tr')].map((row) => [...row.cells].map((node) => node.textContent).join('|'));
    add('strings', listed().slice(1), ['0x2BC|ASCII|needle', '0x320|UTF-16LE|wide text', '0x384|ASCII|NEEDLE']);
    set('#biStringsFilter', 'WIDE'); add('filtered strings', listed(), ['0x320|UTF-16LE|wide text']);
    $('#biStringsBody button').click(); await wait(80); add('a string selects its bytes', [picked()[0], picked().length], [800, 18]);
    set('#biStringsFilter', 'NEEDLE'); $('#biStringsBody button').click(); await wait(80); add('an ASCII string too', [picked()[0], picked().length], [700, 6]); set('#biStringsFilter', 'WIDE');
    click('#biStringsSave'); add('saved strings', await saved.at(-1).blob.text(), '0x00000320\\tUTF-16LE\\twide text\\n');
    choose('#biFile', new File([bytesOf('iVBORw0KGgoAAAANSUhEUg==')], 'photo.jpg')); await until(() => /PNG/.test(stat('#biStats', 'File type')) && stat('#biStats', 'Entropy'));
    add('type from the content', [stat('#biStats', 'File type'), stat('#biStats', 'MIME type'), text('#biNote')], ['PNG (Picture)', 'image/png', 'The name ends in .jpg, but the content is PNG.']);
    add('a new file starts afresh', [$('#biStringsResult').hidden, text('#biMatches'), document.querySelectorAll('#biGrid [data-offset]').length], [true, '', 16]);
    choose('#biFile', new File([], 'none')); await wait(60); add('empty file', [text('#biError'), $('#biResult').hidden], ['This file is empty.', true]);
    click('#biSample'); await until(() => !$('#biResult').hidden); add('sample', text('#biSource'), 'sample.bin · 4 KB');
    // Matches on every page, one of them across the edge of two pages.
    const spread = new Uint8Array(4096); const places = [...Array.from({ length: 41 }, (_, i) => 50 + i * 100), 767].sort((a, b) => a - b);
    for (const at of places) spread.set([0xab, 0xcd], at);
    choose('#biFile', new File([spread], 'spread.bin')); await until(() => stat('#biStats', 'Zero bytes') === '4,012 (98%)');
    set('#biSearchKind', 'hex', 'change'); set('#biSearch', 'AB CD'); click('#biFind'); await until(() => /of 42/.test(text('#biMatches')));
    const lit = () => [...document.querySelectorAll('#biGrid td.an-hex--match[data-offset]')].map((node) => Number(node.dataset.offset));
    const within = (from, to) => places.flatMap((at) => [at, at + 1]).filter((at) => at >= from && at < to);
    add('matches on the first page', lit(), within(0, 384)); click('#biNext'); await wait(50); click('#biNext'); await wait(50);
    add('matches on the third page', [lit()[0], lit()], [768, within(768, 1152)]);
    click('#biPrevMatch'); await wait(80); add('back around to the last match', [text('#biMatches'), picked()], ['Match 42 of 42, at 0xFD2', [4050, 4051]]);
    set('#biOffset', '1000'); click('#biGo'); await wait(50); click('#biFind'); await until(() => /0x41A/.test(text('#biMatches'))); add('the search starts at the selection', text('#biMatches'), 'Match 12 of 42, at 0x41A');
    // More matches than are kept, more strings than are shown.
    const many = Array.from({ length: 450 }, (_, i) => 'text' + (1000 + i) + '\\n').join('') + 'x'.repeat(12000);
    choose('#biFile', new File([many.replaceAll('\\n', '\\0')], 'many.txt')); await until(() => stat('#biStats', 'Zero bytes')?.startsWith('450 '));
    set('#biSearch', '78'); click('#biFind'); await until(() => /first/.test(text('#biMatches'))); add('more matches than are kept', text('#biMatches'), 'Match 1 of the first 10,000 (12,450 in all), at 0x2');
    set('#biMinLength', '1'); click('#biStrings'); add('shortest string too short', [text('#biError'), $('#biMinLength').getAttribute('aria-invalid')], ['The shortest string must be between 2 and 1000 characters.', 'true']);
    set('#biMinLength', '8'); click('#biStrings'); await until(() => /found/.test(text('#biStringsStatus')));
    const more = () => [text('#biStringsStatus'), document.querySelectorAll('#biStringsBody tr').length, $('#biStringsMore').hidden];
    const steps = [more()]; click('#biStringsMore'); steps.push(more()); click('#biStringsMore'); steps.push(more());
    add('strings in parts', steps, [['451 strings found, 200 shown', 200, false], ['451 strings found, 400 shown', 400, false], ['451 strings found, 451 shown', 451, true]]);
    add('a very long string is cut on the page', document.querySelector('#biStringsBody tr:last-child').cells[2].textContent, 'x'.repeat(2000) + '…');
    set('#biStringsKind', 'utf16', 'change'); click('#biStrings'); await until(() => /No strings/.test(text('#biStringsStatus'))); add('no UTF-16 strings', [text('#biStringsStatus'), $('#biStringsResult').hidden], ['No strings of this length.', true]);
    // Two searches: the first is held back and must not replace the second.
    const big = new Uint8Array(3 << 20); big.set([1, 2, 3], 2500000);
    choose('#biFile', new File([big], 'big.bin')); await until(() => stat('#biStats', 'Zero bytes')?.startsWith('3,145,725 '));
    set('#biSearch', '00'); slow = 400; click('#biFind'); await wait(30); set('#biSearch', '01 02 03'); click('#biFind'); await wait(700);
    add('only the newest search counts', [text('#biMatches'), picked()], ['Match 1 of 1, at 0x2625A0', [2500000, 2500001, 2500002]]);
    set('#biOffset', '0'); click('#biGo'); await wait(60); cell(0).focus(); await key('End', { ctrlKey: true, shiftKey: true }); const copies = copied.length; click('#biCopy'); await wait(60);
    add('too much to copy', [copied.length - copies, text('#biError')], [0, 'Up to 1 MB can be copied at once. Save the selection as a file instead.']);
    // The file is gone: every action says so.
    const gone = 'This file could not be read. It may have been moved or changed; choose it again.'; const told = [];
    broken = true;
    for (const action of [() => click('#biFind'), () => click('#biStrings'), () => { set('#biOffset', '0x180000'); click('#biGo'); }, () => click('#biPrev')]) { $('#biError').hidden = true; action(); await until(() => !$('#biError').hidden); told.push(text('#biError')); }
    add('a file that is gone', [told, text('#biMatches'), text('#biStringsStatus')], [[gone, gone, gone, gone], '', '']);
    choose('#biFile', new File(['x'], 'gone.txt')); await wait(80); add('a file that cannot be opened', [text('#biError'), $('#biResult').hidden], [gone, true]);
    return results;`);

  await check('file-comparison', `${ANALYSIS}
    const pair = async (a, b) => { choose('#fcFileA', new File([a], 'a.txt')); choose('#fcFileB', new File([b], 'b.txt')); await wait(30); await until(() => !$('#fcResult').hidden && !text('#fcStatus')); };
    const rows = () => [...document.querySelectorAll('#fcBody tr')].map((row) => [...row.cells].map((node) => node.textContent).join('|'));
    const marked = (pane) => [...document.querySelectorAll(pane + ' td.an-hex--match')].map((node) => node.textContent).join(' ');
    const results = []; const add = (...item) => results.push(item);
    choose('#fcFileA', new File(['x'], 'only.txt')); await wait(60); add('one file is not enough', [text('#fcStatus'), $('#fcResult').hidden], ['Choose the other file to compare.', true]);
    await pair('same text\\n', 'same text\\n');
    add('identical', [text('#fcVerdict'), $('#fcDifferences').hidden, $('#fcVerdict').className], ['The files are identical: every byte is the same.', true, 'an-verdict an-verdict--same']);
    await pair('one\\ntwo\\nthree\\n', 'one\\ntwO\\nthree\\n');
    add('one byte', [text('#fcVerdict'), stat('#fcStats', 'First difference'), stat('#fcStats', 'Line and byte of the first difference'), stat('#fcStats', 'Differing bytes at the same positions'), rows()], ['The files differ.', '0x6 (6)', 'line 2, byte 3', '1', ['1|Changed|0x6 · 1 byte|0x6 · 1 byte']]);
    add('the byte is marked in both', [marked('#fcPaneA'), marked('#fcPaneB')], ['6F', '4F']);
    add('other words', text('#fcTextNote'), { includes: 'their wording differs' });
    await pair('one\\ntwo\\n', 'one\\r\\ntwo\\r\\n');
    add('only line endings', text('#fcTextNote'), 'The text is the same. The files differ only in the line endings. First file: UTF-8, LF, Lines: 2. Second file: UTF-8, CRLF, Lines: 2.');
    await pair('start', 'start and more');
    add('a start of the other', [text('#fcVerdict'), stat('#fcStats', 'Bytes only in the longer file'), rows()], ['The files differ: the shorter one is the start of the longer one.', '9', ['1|Only in the second file|-|0x5 · 9 bytes']]);
    const noise = Uint8Array.from({ length: 3000 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 24));
    const changed = new Uint8Array([...noise.slice(0, 1000), 1, 2, 3, ...noise.slice(1000, 2000), ...noise.slice(2010)]);
    await pair(noise, changed);
    add('same positions: nearly all differs', Number(stat('#fcStats', 'Differing bytes at the same positions').replace(',', '')) > 1500, true);
    click('input[name="fcMode"][value="aligned"]'); await until(() => stat('#fcStats', 'Added bytes'));
    add('aligned', [rows(), stat('#fcStats', 'Added bytes'), stat('#fcStats', 'Removed bytes')], [['1|Only in the second file|-|0x3E8 · 3 bytes', '2|Only in the first file|0x7D0 · 10 bytes|-'], '3', '10']);
    add('the added bytes are marked', [marked('#fcPaneA'), marked('#fcPaneB'), $('#fcPrev').disabled], ['', '01 02 03', true]);
    click('#fcNext'); await wait(60); add('next difference', [text('#fcWhere'), marked('#fcPaneB'), marked('#fcPaneA').split(' ').length, $('#fcNext').disabled], ['Difference 2 of 2', '', 10, true]);
    click('#fcCopy'); const report = JSON.parse(copied.at(-1));
    add('report', [report.identical, report.method, report.differences], [false, 'aligned', [{ type: 'added', firstOffset: 1000, firstLength: 0, secondOffset: 1000, secondLength: 3 }, { type: 'removed', firstOffset: 2000, firstLength: 10, secondOffset: 2003, secondLength: 0 }]]);
    choose('#fcFileB', new File([noise], 'same.bin')); await until(() => /identical/.test(text('#fcVerdict'))); add('a new second file is compared at once', $('#fcDifferences').hidden, true);
    broken = true; click('#fcSample'); await until(() => !$('#fcError').hidden); add('files that are gone', [text('#fcError'), $('#fcResult').hidden, text('#fcStatus')], ['One of the files could not be read. It may have been moved or changed; choose it again.', true, '']); broken = false;
    click('input[name="fcMode"][value="same"]');
    await pair('ab\\nXd\\nlonger', 'ab\\ncd\\n');
    add('the first file is longer', rows(), ['1|Changed|0x3 · 1 byte|0x3 · 1 byte', '2|Only in the first file|0x6 · 6 bytes|-']);
    click('#fcCopy'); const words = (textOf, lines, finalNewline) => ({ text: textOf, encoding: 'UTF-8', bom: false, lineEnding: 'LF', finalNewline, lines });
    const full = JSON.parse(copied.at(-1)); delete full.text;
    add('whole report', full, { first: { name: 'a.txt', size: 12, type: 'ASCII' }, second: { name: 'b.txt', size: 6, type: 'ASCII' }, identical: false, firstDifference: 3, line: 2, differingBytes: 1, differingRanges: 1, equalStart: 3, equalEnd: 0, method: 'same position',
      differences: [{ type: 'changed', firstOffset: 3, firstLength: 1, secondOffset: 3, secondLength: 1 }, { type: 'removed', firstOffset: 6, firstLength: 6, secondOffset: 6, secondLength: 0 }], differencesListed: 2 });
    click('#fcDownload'); add('saved report', [saved.at(-1).name, await saved.at(-1).blob.text()], ['a.txt-comparison.json', copied.at(-1)]);
    const zeros = new Uint8Array(12000); const ones = Uint8Array.from({ length: 12000 }, (_, i) => i % 2);
    await pair(zeros, ones);
    const listed = () => [text('#fcCount'), rows().length, $('#fcMore').hidden];
    add('more differences than are kept', listed(), ['6,000 differences; the first 5,000 are listed', 100, false]);
    click('#fcMore'); add('the next hundred', [listed()[1], rows().at(-1)], [200, '200|Changed|0x18F · 1 byte|0x18F · 1 byte']);
    document.querySelectorAll('#fcBody button')[149].click(); await wait(60);
    add('a chosen difference', [text('#fcWhere'), $('#fcPaneA th').textContent, document.querySelector('#fcBody .an-row--current').cells[0].textContent, marked('#fcPaneB').split(' ').length], ['Difference 150 of 5,000', '00000100', '150', 96]);
    click('#fcPrev'); await wait(60); add('and the one before', text('#fcWhere'), 'Difference 149 of 5,000');
    click('#fcCopy'); add('a long report', [JSON.parse(copied.at(-1)).differences.length, JSON.parse(copied.at(-1)).differingRanges, JSON.parse(copied.at(-1)).differencesListed], [5000, 6000, 5000]);
    click('input[name="fcMode"][value="aligned"]'); await until(() => stat('#fcStats', 'Added bytes'));
    const heavy = new Uint8Array(33 << 20); const other = heavy.slice(); other[5] = other[20000000] = 1;
    const mode = () => [$('input[name="fcMode"]:checked').value, $('input[name="fcMode"][value="aligned"]').disabled, text('#fcModeNote')];
    await pair(heavy, other); add('over 32 MB only the same positions', [mode(), rows(), $('#fcTextNote').hidden], [['same', true, 'Finding insertions works for files up to 32 MB.'], ['1|Changed|0x5 · 1 byte|0x5 · 1 byte', '2|Changed|0x1312D00 · 1 byte|0x1312D00 · 1 byte'], true]);
    await wait(250); broken = true; click('#fcNext'); // The first pane has replaced the part read last.
    await until(() => !$('#fcError').hidden); add('gone while looking', text('#fcError'), { includes: 'could not be read' }); broken = false;
    await pair('same size', 'SAME size'); add('starts at the first difference again', [text('#fcWhere'), $('#fcError').hidden], ['Difference 1 of 1', true]);
    await pair('', ''); add('two empty files', text('#fcVerdict'), { includes: 'identical' });
    await pair('', 'x'); add('an empty file and another', [rows(), mode()], [['1|Only in the second file|-|0x0 · 1 byte'], ['same', false, '']]);
    return results;`);

  await check('archive-inspector', `${ANALYSIS}
    const files = ${JSON.stringify(Object.fromEntries(['infozip.zip', 'hostile-names.zip', 'hidden.zip', 'bad-crc.zip', 'plain.tar.gz', 'hostile.tar', 'encrypted.zip', 'cut.gz', 'mismatch.zip', 'aes128.zip', 'deep.tar.gz'].map((name) => [name, analysisFixture(name)])))};
    const open = async (name, bytes = bytesOf(files[name])) => { choose('#aiFile', new File([bytes], name)); await wait(20); await until(() => !text('#aiStatus')); };
    const rows = () => [...document.querySelectorAll('#aiBody tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const found = () => [...document.querySelectorAll('#aiFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const results = []; const add = (...item) => results.push(item);
    await open('infozip.zip');
    add('counts', [stat('#aiStats', 'Archive format'), stat('#aiStats', 'Files'), stat('#aiStats', 'Folders'), stat('#aiStats', 'Links and other entries')], ['ZIP', '6', '7', '1']);
    add('nothing to report', [found(), $('#aiClean').hidden], [[], false]);
    const readme = rows().find((cells) => cells[0] === 'readme.txt');
    add('an entry', [readme[1], readme[2], readme[4], readme[6], readme[7], readme[8]], ['File', '16 Bytes', 'Stored', 'rwxr-xr-x', 'EF3F9250', '-']);
    add('a link and its target', rows().some((cells) => cells[0] === 'data/link.txt→ ../readme.txt' && cells[1] === 'Link'), true);
    add('size after compression', [stat('#aiStats', 'Unpacked size'), stat('#aiStats', 'Size after compression')], ['9.5 KB', '38.6%']);
    click('#aiCopy'); const one = JSON.parse(copied.at(-1)).entries.find((entry) => entry.path === 'data/repeat.txt'); delete one.offset;
    add('an entry in the report', one, { path: 'data/repeat.txt', type: 'file', size: 8400, packedSize: 64, method: 'Deflate', crc32: '8be40601', modified: '2026-01-01 01:02:04', mode: '0644' });
    add('packed size', rows().find((cells) => cells[0] === 'data/repeat.txt')[3], '64 Bytes (0.8%)');
    click('#aiCheck'); await until(() => /match/.test(text('#aiProgress'))); add('all sound', text('#aiProgress'), 'Entries that match their checksum: 7 of 7.');
    set('#aiFilter', 'REPEAT'); add('filter', [rows().length, rows()[0][0], text('#aiCount')], [1, 'data/repeat.txt', '1 of 14 entries shown']);
    $('#aiBody button').click(); await until(() => saved.length); add('saved entry', [saved.at(-1).name, (await saved.at(-1).blob.text()) === 'The same line again.\\n'.repeat(400), saved.at(-1).blob.type], ['repeat.txt', true, 'application/octet-stream']);
    await open('hostile-names.zip');
    add('a new archive clears the filter', [value('#aiFilter'), text('#aiProgress'), rows().length], ['', '', 14]);
    add('dangers', [found().filter((item) => item.startsWith('danger')).length, $('#aiClean').hidden, found().some((item) => item.includes('Zip Slip') && item.includes(': 2.'))], [4, true, true]);
    add('reversed name is shown as a code', rows().some((cells) => cells[0].startsWith('cod\\\\u202Egpj.exe')), true);
    set('#aiFlagged', true, 'change'); add('only entries with findings', rows().every((cells) => !['README', 'ordinary.txt', 'safe/../fine.txt'].includes(cells[0])) && rows().length, 11);
    click('#aiCopy'); const report = JSON.parse(copied.at(-1)); add('report', [report.format, report.entries.length, report.entries[0].findings], ['zip', 14, ['path-traversal']]);
    await open('names.zip', window.ToolkitZip.zip(['\\u{1F468}\\u200D\\u{1F469}.png', 'index.html.js', 'x'].map((name) => ({ name, data: new Uint8Array(1) }))));
    add('ordinary names are notes, not alarms', [found().map((item) => item.split(':')[0]), $('#aiClean').hidden, rows().map((cells) => cells[0])], [['info Names with joining characters (U+200C, U+200D)', 'info Scripts with a second ending, such as index.html.js or data.csv.js'], false, ['\\u{1F468}\\\\u200D\\u{1F469}.pngjoining characters', 'index.html.jsscript file', 'x']]);
    const started = performance.now(); await open('deep.tar.gz'); const took = performance.now() - started;
    add('a very deep path', [found(), $('#aiClean').hidden, rows()[0][0].length < 400 && JSON.parse((click('#aiCopy'), copied.at(-1))).entries[0].path.length > 128000, took < 4000 || took], [['warning Paths more than 100 folders deep: 1. Ordinary archives have none, and many programs fail or hang on them.'], true, true, true]);
    // The page has to answer while it works: the longest time without a turn, up to and with the drawing of the result.
    const hostile = ${JSON.stringify(HOSTILE)};
    const watched = async (work) => { let longest = 0; let last = performance.now(); const look = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }; const clock = setInterval(look, 10); await work(); await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20))); look(); clearInterval(clock); return longest < 1500 || Math.round(longest); };
    const alive = {}; const shownThen = {};
    for (const name of Object.keys(hostile)) { const bytes = bytesOf(hostile[name]); alive[name] = await watched(() => open(name, bytes)); shownThen[name] = [found().map((line) => line.split(/[:.]/)[0].replace(/1,0[0-9][0-9]/, 'about 1,000')), rows().length, Math.max(...rows().flat().map((cell) => cell.length)) < 500]; if (name === 'name.tar.gz') { click('#aiCopy'); shownThen.report = JSON.parse(copied.at(-1)).entries[0].path.length; shownThen.ends = rows()[0][0].slice(-20); } }
    add('hostile files never hold the page', alive, { 'owner.tar.gz': true, 'name.tar.gz': true, 'zeros.gz': true, 'zeros.zip': true });
    add('what is said about them', shownThen, { 'owner.tar.gz': [['warning Only the first 7 entries are listed'], 7, true], 'name.tar.gz': [['warning Names longer than 255 characters or bytes'], 1, true], report: 16000004, ends: 'nnnn.txtvery long name'.slice(-20), 'zeros.gz': [['warning The contents are about 1,000 times larger than the archive'], 1, true], 'zeros.zip': [['warning The contents are about 1,000 times larger than the archive'], 1, true] });
    add('nor does checking', await watched(async () => { click('#aiCheck'); await until(() => /match/.test(text('#aiProgress'))); }), true); add('and it is sound', text('#aiProgress'), 'Entries that match their checksum: 1 of 1.');
    await open('hidden.zip'); add('hidden entry', found()[0], 'danger A file that the archive\\'s list leaves out: hidden.txt, at 0x2F. Most programs will not show it.');
    await open('mismatch.zip'); add('two names', rows()[0][0], { includes: 'its own header says: b.txt' });
    await open('bad-crc.zip'); click('#aiCheck'); await until(() => /match/.test(text('#aiProgress'))); add('damage is named', [text('#aiProgress'), rows().map((cells) => cells[8]), [...document.querySelectorAll('#aiBody tr')].map((row) => row.cells[8].className)], ['Entries that match their checksum: 1 of 2. Damaged: 1.', ['Matches', 'Wrong checksum'], ['an-nowrap an-good', 'an-nowrap an-bad']]);
    const before = saved.length; document.querySelectorAll('#aiBody button')[1].click(); await until(() => !$('#aiError').hidden); add('damaged content is not saved', [saved.length - before, text('#aiError')], [0, 'bad.txt was not saved: its contents are damaged (wrong checksum).']);
    await open('plain.tar.gz'); add('tar.gz', [stat('#aiStats', 'Archive format'), stat('#aiStats', 'gzip checksum'), $('#aiCheck').hidden, rows().find((cells) => cells[0] === './readme.txt').slice(5, 7)], ['TAR + gzip', 'Matches', true, ['2026-01-01 01:02:03 UTC', 'rwxr-xr-x mira/users']]);
    const count = saved.length; [...document.querySelectorAll('#aiBody tr')].find((row) => row.cells[0].textContent === './readme.txt').querySelector('button').click(); await until(() => saved.length > count); add('saved from tar.gz', await saved.at(-1).blob.text(), 'Hello, archive.\\n');
    click('#aiCopy'); const tar = JSON.parse(copied.at(-1));
    add('every entry of a TAR as tarfile reads it', [tar.format, tar.findings, tar.entries.map(({ offset, packedSize, ...entry }) => ({ ...entry, path: entry.path.replace(/(.)[/]$/, '$1') }))], ['tar.gz', [], [{"path": ".", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0700", "owner": "mira/users"}, {"path": "./data", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./data/T\\u00fcrk\\u00e7e \\u015feker.txt", "type": "file", "size": 13, "modified": "2026-01-01 01:02:03 UTC", "mode": "0644", "owner": "mira/users"}, {"path": "./data/link.txt", "type": "symlink", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0777", "owner": "mira/users", "link": "../readme.txt"}, {"path": "./data/noise.bin", "type": "file", "size": 1280, "modified": "2026-01-01 01:02:03 UTC", "mode": "0644", "owner": "mira/users"}, {"path": "./data/repeat.txt", "type": "file", "size": 8400, "modified": "2026-01-01 01:02:03 UTC", "mode": "0644", "owner": "mira/users"}, {"path": "./empty.txt", "type": "file", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0644", "owner": "mira/users"}, {"path": "./long", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name/folder-with-a-long-name", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name", "type": "directory", "size": 0, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}, {"path": "./long/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/folder-with-a-long-name/and-a-file-with-a-long-name-too.txt", "type": "file", "size": 5, "modified": "2026-01-01 01:02:03 UTC", "mode": "0644", "owner": "mira/users"}, {"path": "./readme.txt", "type": "file", "size": 16, "modified": "2026-01-01 01:02:03 UTC", "mode": "0755", "owner": "mira/users"}]]);
    click('#aiDownload'); add('saved report', [saved.at(-1).name, await saved.at(-1).blob.text()], ['plain.tar.gz-contents.json', copied.at(-1)]);
    const crowd = window.ToolkitZip.zip(Array.from({ length: 450 }, (_, i) => ({ name: 'file-' + (1000 + i) + (i === 449 ? '.pdf.exe' : '.txt'), data: new Uint8Array(1) })));
    await open('crowd.zip', crowd); const part = () => [text('#aiCount'), rows().length, $('#aiMore').hidden];
    const steps = [part()]; click('#aiMore'); steps.push(part()); click('#aiMore'); steps.push(part());
    add('entries in parts', steps, [['200 of 450 entries shown', 200, false], ['400 of 450 entries shown', 400, false], ['450 of 450 entries shown', 450, true]]);
    set('#aiFlagged', true, 'change'); add('one finding among many', [part(), rows()[0][0]], [['1 of 450 entries shown', 1, true], 'file-1449.pdf.exedisguised program']);
    await open('heavy.zip', window.ToolkitZip.zip([{ name: 'heavy.bin', data: new Uint8Array(3 << 20) }, { name: 'light.txt', data: new Uint8Array(9) }]));
    broken = true; click('#aiCheck'); await until(() => !$('#aiError').hidden); add('gone while checking', [text('#aiError'), text('#aiProgress'), $('#aiCheck').disabled], ['This file could not be read. It may have been moved or changed; choose it again.', '', false]);
    await open('gone.zip', crowd); add('gone before opening', [text('#aiError'), $('#aiResult').hidden], ['This file could not be read. It may have been moved or changed; choose it again.', true]); broken = false;
    await open('aes128.zip'); click('#aiCheck'); await until(() => /match/.test(text('#aiProgress')));
    add('AES', [rows()[0][4], rows()[0][8], text('#aiProgress'), $('#aiClean').hidden], ['', 'Encrypted', 'Entries that match their checksum: 0 of 1. Not checked, because they are encrypted or packed with another method: 1.', false].map((item, i) => (i ? item : 'Deflate + AES-128')));
    await open('cut.gz'); add('cut tar.gz', [found()[0], rows().length > 0], ['warning The file ends too early: it is incomplete, and the last entries may be missing.', true]);
    await open('hostile.tar'); add('hostile tar', found().filter((item) => item.startsWith('danger')).length, 3);
    await open('encrypted.zip'); add('encrypted entries cannot be saved', [document.querySelectorAll('#aiBody button').length, found().length], [0, 1]);
    await open('photo.png', bytesOf('iVBORw0KGgoAAAANSUhEUg==')); add('not an archive', [text('#aiError'), $('#aiResult').hidden], [{}, true].map((item, i) => (i ? item : 'This is not an archive this tool can read. It opens ZIP, TAR, gzip and TAR.GZ files, and files built on ZIP such as JAR, APK, DOCX and EPUB.')));
    await open('a.7z', bytesOf('N3q8ryccAAQAAAAA')); add('7z is named', text('#aiError'), 'This is a 7-Zip file. This tool does not open that format; it reads ZIP, TAR, gzip and TAR.GZ.');
    click('#aiSample'); await until(() => /sample/.test(text('#aiSource'))); add('sample has findings', [found().length, $('#aiError').hidden], [3, true]);
    return results;`);

  await check('har-inspector', `${ANALYSIS}
    const recorded = ${JSON.stringify(Object.fromEntries(['chromium', 'firefox'].map((name) => [name, analysisFixture(`recorded-${name}.har`)])))};
    const PLANTED = ['SESSION-abc123def456', 'oauthcode-7f3a9b2c', 'st-5512aa99', 'csrf-99aa88bb77cc', 'hunter2-long-pass', 'other-Secret-1', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'rt-0011223344556677', 'AUTHCOOKIE-998877665544'];
    const open = async (name, content) => { choose('#hiFile', new File([content], name)); await wait(40); await until(() => /Loaded/.test(text('#hiStatus')) || !$('#hiError').hidden); };
    const list = (selector) => [...document.querySelectorAll(selector + ' li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const rows = () => [...document.querySelectorAll('#hiBody tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const clean = async () => { const before = saved.length; click('#hiSave'); await until(() => (saved.length > before && !$('#hiSave').disabled) || !$('#hiError').hidden); return saved.length > before ? saved.at(-1).blob.text() : null; };
    const results = []; const add = (...item) => results.push(item);
    for (const browser of ['chromium', 'firefox']) {
      const source = new TextDecoder().decode(bytesOf(recorded[browser]));
      await open(browser + '.har', source);
      add(browser + ' requests', rows().map((cells) => [cells[0], cells[1], cells[2], cells[4]]), [['1', 'GET', '302', 'Page'], ['2', 'GET', '200', 'Page'], ['3', 'GET', '200', 'Style'], ['4', 'GET', '200', 'Image'], ['5', 'POST', '200', 'Data'], ['6', 'GET', '200', 'Data'], ['7', 'POST', '200', 'Other'], ['8', 'GET', '404', 'Other'], ['9', 'GET', '500', 'Other']].map((row, i) => (i === 8 ? row.slice(0, 3).concat(rows()[8][4]) : row)));
      add(browser + ' findings', list('#hiFindings'), ['danger Requests the server failed on (status 500 and above): 1.', 'warning Requests the server refused (status 400 to 499): 1.', 'info Redirects: 1. Each one costs another round trip.']);
      add(browser + ' secrets', list('#hiSecrets').slice(0, 4).map((line) => line.replace(/^(.*?): \\d+, different ones: (\\d+)\\..*/, '$1 $2')), ['danger Cookie values found 3', 'danger Sign-in data and keys found in headers 2', 'danger Keys found in addresses 3', 'danger Passwords and keys found in bodies 5']);
      add(browser + ' notes are honest', [$('#hiNoSecrets').hidden, $('#hiClean').hidden, list('#hiSecrets').length], [true, true, 5]);
      const copy = await clean();
      add(browser + ' cleaned copy', [saved.at(-1).name, saved.at(-1).blob.type, PLANTED.filter((secret) => copy.includes(secret)), PLANTED.filter((secret) => !source.includes(secret)), JSON.parse(copy).log.entries.length], [browser + '-cleaned.har', 'application/json', [], [], 9]);
      add(browser + ' says what is left', list('#hiRemoved').map((line) => line.split(' ')[0] + ' ' + line.includes('still holds bodies')), ['info false', 'warning true']);
      click('#hiCopy'); const report = JSON.parse(copied.at(-1));
      add(browser + ' report holds no secret', [PLANTED.filter((secret) => copied.at(-1).includes(secret)), report.requests.length, report.requests[1].url.replace(/:\\d+/, ''), report.secrets], [[], 9, 'http://127.0.0.1/page?code=REMOVED&state=REMOVED&lang=tr', { cookies: 3, headers: 2, urls: 3, fields: 5 }]);
    }
    const once = ['3kT9xQ7m', 'Vb2Zp5Wd'].join('');
    await open('once.har', JSON.stringify({ log: { version: '1.2', entries: ['/reset-password/' + once, '/x'].map((path) => ({ startedDateTime: '2026-12-30T10:00:00Z', time: 1, request: { method: 'GET', url: 'https://a.example' + path, headers: [{ name: 'X-Auth-Key', value: once + 'k' }] }, response: { status: 200, headers: [], content: { size: 1, mimeType: 'text/html', text: 'x' } } })) } }));
    add('a key for one use in a path is pointed out', [list('#hiFindings').map((line) => line.split('. ')[0]), [...document.querySelectorAll('#hiBody .an-tag')].map((node) => node.textContent), $('#hiClean').hidden], [['warning Addresses with a long random part in their path: 1'], ['key in the path?'], true]);
    const onceCopy = await clean(); add('and stays, while the key in a header goes', [onceCopy.includes('/reset-password/' + once), onceCopy.includes(once + 'k')], [true, false]);
    const hidden = 'Zk39x' + 'Pq7LmT2'; const said = (mimeType, body) => ({ startedDateTime: '2026-01-01T00:00:00Z', time: 1, request: { method: 'POST', url: 'https://a.example/x', httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1, postData: { mimeType, text: body } }, response: { status: 200, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { mimeType, size: body.length, text: body }, redirectURL: '', headersSize: -1, bodySize: -1 }, cache: {}, timings: { send: 0, wait: 1, receive: 0 } });
    await open('bodies.har', JSON.stringify({ log: { version: '1.2', creator: { name: 'x', version: '1' }, entries: [said('application/json', JSON.stringify({ fields: [{ name: 'password', value: hidden }] })), said('application/json', JSON.stringify({ query: 'mutation { login(password:"' + hidden + '") { id } }' })), said('text/yaml', 'user: mira' + String.fromCharCode(10) + 'password: ' + hidden), said('text/plain', 'user=mira password=' + hidden)] } }));
    add('passwords in bodies of every form are counted', list('#hiSecrets')[0].split('. ')[0], 'danger Passwords and keys found in bodies: 8, different ones: 1.');
    const shared = await clean(); add('and none is left', [shared.includes(hidden), shared.split('REMOVED').length - 1, shared.includes('user: mira')], [false, 8, true]);
    await open('firefox.har', new TextDecoder().decode(bytesOf(recorded.firefox))); await clean();
    set('#hiCookies', false, 'change'); add('changing a choice clears the old answer', list('#hiRemoved'), []);
    const kept = await clean(); add('cookies stay when asked, and it is said', [kept.includes('sid=SESSION-abc123def456'), kept.includes('hunter2-long-pass'), list('#hiRemoved').some((line) => line.startsWith('danger') && line.includes('not chosen'))], [true, false, true]);
    set('#hiCookies', true, 'change'); set('#hiRequestBodies', true, 'change'); set('#hiResponseBodies', true, 'change');
    const bare = JSON.parse(await clean()).log.entries; add('whole bodies', [bare.filter((entry) => entry.response.content.text && entry.response.content.text !== 'REMOVED').length, bare.filter((entry) => entry.request.postData?.text && entry.request.postData.text !== 'REMOVED').length, list('#hiRemoved').map((line) => line.split(' ')[0])], [0, 0, ['info']]);
    set('#hiAllParams', true, 'change'); add('all parameters', JSON.parse(await clean()).log.entries[1].request.url.replace(/:\\d+/, ''), 'http://127.0.0.1/page?code=REMOVED&state=REMOVED&lang=REMOVED');
    for (const id of ['#hiAllParams', '#hiRequestBodies', '#hiResponseBodies']) set(id, false, 'change');
    document.querySelectorAll('#hiBody button')[4].click();
    add('one request', [text('#hiDetailsTitle'), document.activeElement.id, stat('#hiDetailStats', 'Method'), stat('#hiDetailStats', 'Status'), text('#hiDetailParts').includes('"password":"hunter2-long-pass"'), text('#hiDetailParts').includes('"refresh_token":"rt-0011223344556677"'), [...document.querySelectorAll('#hiDetailParts h3')].map((node) => node.textContent), document.querySelector('#hiBody .an-row--current').cells[0].textContent], ['Request 5', 'hiDetailsTitle', 'POST', '200 OK', true, true, ['Request headers', 'Request body', 'Response headers', 'Response body'], '5']);

    const entry = (n, more = {}) => ({ startedDateTime: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), time: more.time ?? 100, request: { method: more.method || 'GET', url: more.url || 'https://a.example/item/' + n, httpVersion: 'h2', headers: more.headers || [], queryString: [], cookies: [], headersSize: 10, bodySize: 0 }, response: { status: more.status ?? 200, statusText: more.statusText || '', httpVersion: 'h2', headers: [], cookies: [], content: { size: more.size ?? 10, mimeType: more.mime || 'image/png', ...(more.text === undefined ? {} : { text: more.text }), ...(more.encoding ? { encoding: more.encoding } : {}) }, redirectURL: '', headersSize: 0, bodySize: more.size ?? 10 }, cache: {}, timings: { send: 1, wait: 98, receive: 1 } });
    const har = (entries, more = {}) => JSON.stringify({ log: { version: '1.2', creator: { name: 'test', version: '1' }, entries, ...more } });
    await open('quiet.har', har([entry(0), entry(1)]));
    add('nothing found is not called proof', [$('#hiNoSecrets').hidden, text('#hiNoSecrets'), $('#hiClean').hidden, list('#hiSecrets'), $('#hiDetails').hidden, stat('#hiStats', 'Duration')], [false, 'The checks found no cookies, keys or passwords. That does not prove there are none.', false, [], true, '1,100 ms']);
    await open('none.har', har([])); add('no requests', [$('#hiEmpty').hidden, $('#hiTools').hidden, $('#hiTableWrap').hidden, stat('#hiStats', 'Requests')], [false, true, true, '0']);
    const evil = '<img src=x onerror=window.hacked=1>'; const bidi = String.fromCharCode(0x202E);
    await open('evil.har', har([entry(0, { url: 'https://a.example/' + evil + bidi, method: evil, statusText: evil, mime: evil, text: evil + bidi, headers: [{ name: evil, value: evil }, null, 5] })], { creator: { name: evil, version: '' } }));
    document.querySelector('#hiBody button').click(); await wait(50);
    add('hostile text stays text', [window.hacked, document.querySelectorAll('#hiResult img').length, document.querySelector('#hiDetailParts pre').textContent, text('#hiBody').includes(bidi)], [undefined, 0, evil + '\\u202E', false].map((item, i) => (i === 2 ? evil + String.fromCharCode(92) + 'u202E' : item)));
    await open('body.har', har([entry(0, { text: 'x'.repeat(25000), mime: 'text/plain' }), entry(1, { text: 'iVBORw0KGgo=', encoding: 'base64' }), entry(2, { text: btoa('plain words'), encoding: 'base64', mime: 'text/plain' })]));
    const bodies = []; for (const index of [0, 1, 2]) { document.querySelectorAll('#hiBody button')[index].click(); bodies.push([document.querySelector('#hiDetailParts pre')?.textContent.length ?? null, text('#hiDetailParts').slice(-46)]); }
    add('long, binary and packed bodies', [bodies[0][0], bodies[0][1], bodies[1], bodies[2][0]], [20000, 'Only the first 20,000 characters are shown.'.padStart(46, 'x'), [null, 'Response bodyThis body is not text.'], 11]);

    await open('crowd.har', har(Array.from({ length: 450 }, (_, n) => entry(n, { size: n === 7 ? 5000000 : 1000 + n, time: n === 300 ? 4000 : 50, status: n === 449 ? 503 : 200, mime: n % 2 ? 'image/png' : 'text/css' }))));
    const part = () => [text('#hiCount'), rows().length, $('#hiMore').hidden]; const steps = [part()]; click('#hiMore'); steps.push(part()); click('#hiMore'); steps.push(part());
    add('requests in parts', steps, [['200 of 450 requests shown', 200, false], ['400 of 450 requests shown', 400, false], ['450 of 450 requests shown', 450, true]]);
    set('#hiSort', 'time', 'change'); const slowest = rows()[0][0]; set('#hiSort', 'size', 'change'); const largest = rows().slice(0, 2).map((cells) => cells[0]); set('#hiSort', 'order', 'change');
    add('sorted', [slowest, largest, rows()[0][0]], ['301', ['8', '450'], '1']);
    set('#hiFlagged', true, 'change'); add('only with findings', rows().map((cells) => cells[0]), ['8', '301', '450']);
    set('#hiFlagged', false, 'change'); set('#hiType', 'style', 'change'); set('#hiFilter', 'ITEM/44'); add('kind and address together', rows().map((cells) => cells[0]), ['45', '441', '443', '445', '447', '449']);
    set('#hiFilter', 'nowhere'); add('no match', part(), ['0 of 450 requests shown', 0, true]);
    click('#hiDownload'); add('the report holds every request, filtered or not', [saved.at(-1).name, JSON.parse(await saved.at(-1).blob.text()).requests.length], ['crowd.har-requests.json', 450]);

    const cells = har([entry(0, { time: 2500, status: 404 }), { ...entry(2, { status: 503, statusText: 'Down' }), time: 7.25 }, { ...entry(5, { status: 0 }), startedDateTime: 'never', time: null }, { ...entry(8), time: 2000, _fromCache: 'disk' }, entry(4, { url: 'https://b.example/' + 'p'.repeat(400), size: -1 })]);
    await open('cells.har', cells); const bar = (index) => { const style = document.querySelectorAll('#hiBody tr')[index].querySelector('.an-when__bar')?.style; return style ? [style.getPropertyValue('left').includes('100% - 2px'), /([\\d.]+)%\\)?$/.exec(style.getPropertyValue('left'))?.[1], style.getPropertyValue('width')] : null; };
    add('the time bars', [bar(0), bar(1), bar(2), bar(3), bar(4)], [[true, '0', '25%'], [true, '20', '0.0725%'], null, [true, '80', '20%'], [true, '40', '1%']]);
    add('cells of odd requests', rows().map((row) => [row[2], row[5], row[6], row[7]]), [['404', '10 Bytes', '2,500 ms', '+0 ms'], ['503', '10 Bytes', '7.3 ms', '+2,000 ms'], ['none', '10 Bytes', '100 ms', '-'], ['200', 'from cache', '2,000 ms', '+8,000 ms'], ['200', '-', '100 ms', '+4,000 ms']]);
    add('colours of the status', [...document.querySelectorAll('#hiBody tr')].map((row) => row.cells[2].className), ['an-number an-warn', 'an-number an-bad', 'an-number an-bad', 'an-number', 'an-number']);
    add('a long path is cut', [rows()[4][3], document.querySelector('#hiBody tr:nth-child(2)').cells[2].title], ['/' + 'p'.repeat(199) + '…' + 'p'.repeat(100) + 'b.example', 'Down']);
    add('sums say when they are incomplete', [stat('#hiStats', 'Transferred').slice(0, 9), stat('#hiStats', 'Duration'), stat('#hiStats', 'Servers')], ['at least ', '10 s', '2']);
    click('#hiCopy'); add('the report of odd requests', JSON.parse(copied.at(-1)).requests.map((item) => [item.status, item.timeMs, item.startMs, item.contentType, item.contentBytes, item.transferredBytes === undefined, item.findings]), [[404, 2500, 0, 'image/png', 10, false, ['client-error', 'slow']], [503, 7.25, 2000, 'image/png', 10, false, ['server-error']], [0, 100, null, 'image/png', 10, false, ['failed']], [200, 2000, 8000, 'image/png', 10, false, ['slow']], [200, 100, 4000, 'image/png', null, true, null]]);
    add('its head', (({ name, creator, browser, started, durationMs }) => [name, creator, browser, started, durationMs])(JSON.parse(copied.at(-1))), ['cells.har', 'test 1', undefined, '2026-01-01T00:00:00.000Z', 10000]);
    await open('timeless.har', har([{ ...entry(0, { status: 302, headers: [{ name: 'X-Empty' }, { name: 'X-Zero', value: 0 }] }), startedDateTime: '', serverIPAddress: '192.0.2.7' }].map((item) => ({ ...item, response: { ...item.response, redirectURL: '/next' } })))); document.querySelector('#hiBody button').click();
    add('no times, a redirect and its server', [stats('#hiStats').map((line) => line.split('=')[0]), stat('#hiDetailStats', 'Server address'), stat('#hiDetailStats', 'Leads to'), [...document.querySelectorAll('#hiDetailParts tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent)), [...document.querySelectorAll('#hiDetailStats .dt-stat')].map((item) => item.className.trim()).filter((name) => name !== 'dt-stat').length], [['Requests', 'Servers', 'Transferred', 'Made by'], '192.0.2.7', '/next', [['X-Empty', ''], ['X-Zero', '0']], 2]);
    const files = saved.length; click('#hiSave'); click('#hiSave'); await until(() => !$('#hiSave').disabled); await wait(80); add('two clicks save one copy', [saved.length - files, text('#hiCleaning')], [1, '']);
    click('#hiSave'); add('while the copy is made', [$('#hiSave').disabled, text('#hiCleaning')], [true, 'Making the copy…']); await open('next.har', har([entry(0)])); await wait(80); add('a new file stops the copy of the old one', [saved.length - files, list('#hiRemoved'), $('#hiSave').disabled], [1, [], false]);
    document.querySelector('#hiBody button').click(); window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the view', [$('#hiDetails').hidden, $('#hiResult').hidden, rows().length], [false, false, 1]);
    const refused = {}; for (const [name, content] of [['empty', ''], ['cut', har([entry(0)]).slice(0, -9)], ['other', '{"a":1}'], ['text', 'hello'], ['list', '[]']]) { await open(name, content); refused[name] = [text('#hiError').split(/[.:]/)[0], $('#hiResult').hidden, text('#hiStatus')]; }
    add('files that are no recording', refused, { empty: ['This file is empty', true, ''], cut: ['This file is damaged or incomplete', true, ''], other: ['This is JSON, but not a HAR recording', true, ''], text: ['This is not a HAR file', true, ''], list: ['This is JSON, but not a HAR recording', true, ''] });
    broken = true; await open('gone.har', har([entry(0)])); add('gone', [text('#hiError'), $('#hiResult').hidden], ['This file could not be read. It may have been moved or changed; choose it again.', true]); broken = false;
    slow = 400; choose('#hiFile', new File([har([entry(0), entry(1), entry(2)])], 'slow.har')); await wait(60); await open('quick.har', har([entry(0)])); await wait(600);
    add('the last file chosen wins', [text('#hiSource').split(' ')[0], rows().length], ['quick.har', 1]);
    click('#hiSample'); await until(() => /sample/.test(text('#hiSource'))); const sampled = await clean();
    add('the sample shows each kind of finding', list('#hiFindings').map((line) => line.replace(/\\. .*/, '.')), ['danger Requests the server failed on (status 500 and above): 1.', 'warning Requests the server refused (status 400 to 499): 1.', 'warning Requests that took a second or longer: 2.', 'warning Answers of 1 MB or more: 1.', 'info Text answers sent without compression: 1.']);
    add('sample', [rows().length, list('#hiSecrets').length, $('#hiError').hidden, /a1b2c3d4|not-a-real|eyJ/.test(sampled)], [8, 5, true, false]);
    return results;`);
  await check('http-message-diff', `${ANALYSIS}
    const NL = String.fromCharCode(10);
    const run = (a, b) => { $('#hdA').value = a; $('#hdB').value = b; click('#hdCompare'); };
    const rows = () => [...document.querySelectorAll('#hdBody tr')].map((row) => [...row.cells].map((node) => [...node.childNodes].map((part) => part.textContent).join(' ')));
    const notes = () => [...document.querySelectorAll('#hdNoteList li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const shown = (name) => set('input[name="hdShow"][value="' + name + '"]', true, 'change');
    const results = []; const add = (...item) => results.push(item);
    click('#hdCompare'); add('nothing pasted', [text('#hdError'), $('#hdResult').hidden], ['Paste a message into both fields.', true]);
    click('#hdSample');
    add('sample', [text('#hdVerdict'), stats('#hdStats'), $('#hdNotes').hidden, text('#hdCount')], ['The messages differ. Real differences: 3.', ['First message=200 OK', 'Second message=200', 'Real differences=3', 'Fields that change every time=1', 'Same meaning, written another way=6', 'Bodies=Compared as JSON'], true, '10 of 10 differences shown']);
    add('real ones first', rows().slice(0, 4), [['Real difference', 'Set-Cookie session', 'Other cookie attributes', 'session=abc; Path=/; HttpOnly; Secure', 'session=abc; path=/; httponly'], ['Real difference', 'Body user.id', 'Another type of value', '42', '"42"'], ['Real difference', 'Body user.roles[1]', 'Only in the second message', '-', '"admin"'], ['Changes every time', 'Header Date', 'Different value', 'Thu, 15 Jan 2026 09:30:00 GMT', 'Thu, 15 Jan 2026 09:31:12 GMT']]);
    shown('real'); add('only real ones', [rows().length, text('#hdCount')], [3, '3 of 3 differences shown']);
    click('#hdSwap'); add('swapped', [rows().length, rows()[2].slice(2), text('#hdVerdict')], [3, ['Only in the first message', '"admin"', '-'], 'The messages differ. Real differences: 3.']);
    click('#hdCopy'); const report = JSON.parse(copied.at(-1)); add('report', [report.counts, report.first.version, report.second.status, report.differences.length, report.differences.filter((item) => item.weight === 'real').map((item) => item.name)], [{ real: 3, varies: 1, form: 6 }, 'HTTP/2', 200, 10, ['session', 'user.id', 'user.roles[1]']]);
    click('#hdDownload'); add('saved report', [saved.at(-1).name, await saved.at(-1).blob.text() === copied.at(-1)], ['http-differences.json', true]);
    shown('all');
    run('GET /a?x=1&y=2 HTTP/1.1' + NL + 'Host: a.example' + NL + 'Accept: */*', 'GET /a?y=2&x=1 HTTP/1.1' + NL + 'accept: */*' + NL + 'host: a.example'); add('same meaning', [text('#hdVerdict'), $('#hdVerdict').className, rows().every((cells) => cells[0] === 'Same meaning')], ['No real differences: the messages mean the same.', 'an-verdict an-verdict--same', true]);
    const same = 'HTTP/1.1 204 No Content' + NL + 'X-A: 1'; run(same, same); add('identical', [text('#hdVerdict'), $('#hdDifferences').hidden, rows().length], ['The messages are the same.', true, 0]);
    run('GET / HTTP/1.1' + NL + 'Host: a' + NL + 'Content-Length: 3' + NL + 'Transfer-Encoding: chunked', 'HTTP/1.1 200 OK'); add('request and response, with a smuggling sign', [rows()[0][2], notes().some((note) => note.startsWith('danger First message') && note.includes('request smuggling'))], ['One is a request, the other a response', true]);
    run('X-A: 1' + NL + 'no colon here' + NL + 'nor here', 'X-A: 2'); add('notes name their line and are grouped', notes(), ['danger First message, line 2: A header line without a colon was skipped: no colon here The same on further lines: 1.']);
    const evil = '<img src=x onerror=window.hacked=1>'; run('X-A: ' + evil + NL + evil + ': 1', 'X-A: b'); await wait(50); add('hostile text stays text', [window.hacked, document.querySelectorAll('#hdResult img').length, rows().some((cells) => cells[3] === evil)], [undefined, 0, true]);
    const many = (value) => 'HTTP/1.1 200 OK' + NL + NL + JSON.stringify(Array.from({ length: 450 }, (_, n) => value + n)); run(many('a'), many('b')); const steps = [[rows().length, text('#hdCount'), $('#hdMore').hidden]]; click('#hdMore'); click('#hdMore'); steps.push([rows().length, text('#hdCount'), $('#hdMore').hidden]);
    add('differences in parts', steps, [[200, '200 of 450 differences shown', false], [450, '450 of 450 differences shown', true]]);
    run('HTTP/1.1 200 OK' + NL + NL + 'one' + NL + 'two', 'HTTP/1.1 200 OK' + NL + NL + 'one' + NL + 'TWO'); add('text by line', rows(), [['Real difference', 'Body, line 2', 'Different value', 'two', 'TWO']]);
    add('results are on show', [$('#hdResult').hidden, $('#hdDifferences').hidden, $('#hdMore').hidden, $('#hdTableWrap').hidden, $('#hdError').hidden], [false, false, true, false, true]);
    run('X-A: ' + 'v'.repeat(2500), 'X-A: ' + 'v'.repeat(2000)); add('long values are cut', rows()[0].slice(3).map((cell) => cell.length), [2001, 2000]); add('only headers', stats('#hdStats').slice(0, 2), ['First message=Only headers', 'Second message=Only headers']);
    run('GET /' + 'q'.repeat(400) + ' HTTP/1.1' + NL + 'Host: a', 'HTTP/1.1 200 OK' + NL + 'X-B: 1' + NL + 'X-B 2'); add('long first line, note of the second message', [stat('#hdStats', 'First message').length, notes().map((note) => note.slice(0, 31))], [301, ['danger Second message, line 3: ']]);
    click('#hdCopy'); const second = JSON.parse(copied.at(-1)); add('problems in the report', [second.first.problems, second.second.problems, second.first.method, second.second.reason, 'reason' in second.first], [[], [{ code: 'no-colon', line: 3, detail: 'X-B 2' }], 'GET', 'OK', false]);
    run('HTTP/1.1 200 OK' + NL + 'Date: a', 'HTTP/1.1 200 OK' + NL + 'Date: b'); add('only a changing field', [text('#hdVerdict'), $('#hdDifferences').hidden, rows()], ['No real differences: the messages mean the same.', false, [['Changes every time', 'Header Date', 'Different value', 'a', 'b']]]);
    shown('real'); add('then nothing real to list', [rows().length, $('#hdTableWrap').hidden, text('#hdCount')], [0, true, '0 of 0 differences shown']); shown('all');
    window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the result', [$('#hdResult').hidden, rows().length], [false, 1]);
    run('HTTP/1.1 200 OK', 'just words'); add('not a message', [text('#hdError').slice(0, 41), $('#hdResult').hidden], ['The second text is not an HTTP message: i', true]);
    run('just words', 'HTTP/1.1 200 OK'); add('nor the first', text('#hdError').slice(0, 40), 'The first text is not an HTTP message: i');
    const before = copied.length; click('#hdCopy'); add('nothing to copy then', copied.length, before);
    return results;`);
  await check('log-inspector', `${ANALYSIS}
    const NL = String.fromCharCode(10);
    const logs = ${JSON.stringify(Object.fromEntries(['access', 'syslog', 'go-slog-json', 'python-logging'].map((name) => [name, analysisFixture(`log-${name}.txt`)])))};
    const open = async (name, content, options) => { choose('#liFile', new File([content], name, options)); await wait(20); await until(() => /Loaded/.test(text('#liStatus')) || !$('#liError').hidden); await settled(); };
    const settled = async () => { await wait(60); await until(() => !/Searching/.test(text('#liFiltered'))); await wait(60); };
    const list = () => [...document.querySelectorAll('#liFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const rows = (body = '#liBody') => [...document.querySelectorAll(body + ' tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const level = (name) => $('#liLevels input[value="' + name + '"]');
    const results = []; const add = (...item) => results.push(item);
    const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
    click('#liSample'); await until(() => /Loaded/.test(text('#liStatus'))); await settled();
    add('sample', stats('#liStats'), ['Entries=300', 'Lines=302', 'Log format=Lines with a time', 'Errors=26 (8.7%)', 'Warnings=9', 'First time=2026-01-15 09:00:00 UTC', 'Last time=2026-01-15 10:59:30 UTC', 'Duration=2 h 0 min', 'Time zone=Given, shown in UTC']);
    add('sample findings', list().map((line) => line.slice(0, 40)), ['danger Many errors at once: 26 in the minute', 'info One message makes up more than half o'].map((line) => line.slice(0, 40)));
    add('messages', rows('#liGroups').map((cells) => cells.slice(0, 3)), [['240', 'Info', 'INFO request <*> finished in <*> ms'], ['26', 'Error', 'ERROR cannot reach database at <*>, attempt <*>'], ['24', 'Debug', 'DEBUG cache holds <*> items'], ['9', 'Warning', 'WARN queue is long: <*> jobs waiting'], ['1', 'Info', 'INFO database is back']]);
    for (const name of ['debug', 'info', 'warn']) level(name).checked = false; $('#liLevels').dispatchEvent(new Event('change')); await settled();
    add('one level', [text('#liFiltered'), rows().length, new Set(rows().map((cells) => cells[2])).size, rows().at(-1)[3].split(NL).length], ['26 of 300 entries match', 26, 1, 3]);
    click('#liSave'); await until(() => saved.length); const errorsSaved = (await saved.at(-1).blob.text()).trim().split(NL);
    add('saved entries keep their stack trace', [saved.at(-1).name, errorsSaved.length, errorsSaved.filter((line) => line.includes('ERROR')).length, errorsSaved.at(-1).trim()], ['sample-filtered.log', 28, 26, 'at retry (db.js:88)']);
    click('#liReset'); await settled(); add('cleared', [text('#liFiltered'), text('#liCount'), [...document.querySelectorAll('#liLevels input')].every((box) => box.checked)], ['', '100 of 300 log entries shown', true]);
    $('#liBars').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); add('the chosen bar is marked', [...$('#liBars').children].map((column, index) => (column.classList.contains('an-bar--current') ? index : -1)).filter((index) => index >= 0), [1]); add('parts of a bar', [...$('#liBars').children[12].children].map((part) => [part.className, part.style.getPropertyValue('height')]), [['an-bar__error', '64.6667%'], ['an-bar__warn', '2.48718%'], ['an-bar__other', '29.8462%']]);
    set('#liText', 'DATABASE'); $('#liText').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await settled(); add('text in any case', text('#liFiltered'), '27 of 300 entries match');
    click('#liReset'); await settled(); document.querySelectorAll('#liGroups button')[3].click(); await settled(); add('one message', [text('#liFiltered'), document.querySelectorAll('#liGroups button')[3].getAttribute('aria-pressed')], ['9 of 300 entries match', 'true']);
    document.querySelectorAll('#liGroups button')[3].click(); await settled(); add('and back', text('#liCount'), '100 of 300 log entries shown');
    const total = [...document.querySelectorAll('#liBars > *')].length; const key = (name) => $('#liBars').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    add('bars', [total, $('#liChart').hidden], [24, false]); key('End'); key('ArrowLeft'); add('a bar named by the keyboard', text('#liBar'), '2026-01-15 10:50:00 to 2026-01-15 10:54:59. Entries: 11, errors: 0, warnings: 0');
    key('Home'); key('ArrowLeft'); add('no bar before the first', text('#liBar').slice(0, 19), '2026-01-15 09:00:00');
    const bar = $('#liBars').children[12]; const box = bar.getBoundingClientRect(); $('#liBars').dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width / 2, bubbles: true })); add('a bar under the pointer', text('#liBar'), '2026-01-15 10:00:00 to 2026-01-15 10:04:59. Entries: 39, errors: 26, warnings: 1');
    key('Enter'); await settled(); add('a chosen bar filters', [text('#liFiltered'), rows()[0][1], rows().at(-1)[1], value('#liFrom').slice(0, 16), value('#liTo')], ['39 of 300 entries match', '2026-01-15 10:00:00.000', '2026-01-15 10:04:30.000', '2026-01-15T10:00', '2026-01-15T10:04:59']);
    click('#liCopy'); const report = JSON.parse(copied.at(-1)); add('summary', [report.entries, report.matching, report.levels.error, report.first, report.findings[0].code, report.messages[1].count, report.timeZone], [300, 39, 26, '2026-01-15T09:00:00.000Z', 'error-burst', 26, 'utc']);
    click('#liDownload'); add('saved summary', [saved.at(-1).name, await saved.at(-1).blob.text() === copied.at(-1)], ['sample.log-summary.json', true]);

    await open('access.log', bytesOf(logs.access)); const source = new TextDecoder().decode(bytesOf(logs.access)).trim().split(NL); const statuses = source.map((line) => Number(/" (\\d{3}) /.exec(line)?.[1]));
    add('a web log', [stat('#liStats', 'Entries'), stat('#liStats', 'Log format'), stat('#liStats', 'Errors').split(' ')[0], stat('#liStats', 'Warnings'), value('#liFrom'), rows().length, rows()[0][3]], [String(source.length), 'Web server access log', String(statuses.filter((status) => status >= 500).length), String(statuses.filter((status) => status >= 400 && status < 500).length), '', Math.min(100, source.length), source[0]]);
    await open('sys', bytesOf(logs.syslog), { lastModified: Date.UTC(2026, 11, 30) }); add('no year in the times', [stat('#liStats', 'Time zone'), list().some((line) => line.includes('The year 2026 was taken')), / UTC/.test(stat('#liStats', 'First time'))], ['Not given', true, false]);
    await open('slog.json', bytesOf(logs['go-slog-json'])); add('JSON lines', stat('#liStats', 'Log format'), 'JSON lines');
    const packed = await new Response(new Blob([bytesOf(logs.access)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(); await open('access.log.gz', packed); add('packed with gzip', [stat('#liStats', 'Entries'), rows()[0][3]], [String(source.length), source[0]]);
    const evil = '<img src=x onerror=window.hacked=1>'; await open('evil.log', at(0) + ' ERROR ' + evil + String.fromCharCode(27) + '[2J' + String.fromCharCode(0x202E)); add('hostile text stays text', [window.hacked, document.querySelectorAll('#liResult img').length, rows()[0][3].endsWith(evil + String.fromCharCode(92) + 'u001B[2J' + String.fromCharCode(92) + 'u202E'), list().some((line) => line.startsWith('warning Lines with terminal commands'))], [undefined, 0, true, true]);
    const long = Array.from({ length: 250 }, (_, n) => at(n) + ' INFO kind' + String.fromCharCode(97 + (n % 20)) + ' event').join(NL); await open('long.log', long); const part = () => [text('#liCount'), rows().length, $('#liMore').hidden]; const steps = [part()]; click('#liMore'); await settled(); click('#liMore'); await settled(); steps.push(part());
    add('entries in parts', steps, [['100 of 250 log entries shown', 100, false], ['250 of 250 log entries shown', 250, true]]); const groups = [rows('#liGroups').length, $('#liMoreGroups').hidden]; click('#liMoreGroups'); add('messages in parts', [groups, rows('#liGroups').length, $('#liMoreGroups').hidden], [[10, false], 20, true]);
    const mixed = [at(0) + ' INFO start', at(1) + ' WARN low', at(2) + ' FATAL stop', '{"time":"' + at(3) + '","level":"error","msg":"json"}', at(200000) + ' INFO ' + 'w'.repeat(5000)].join(NL); await open('mixed.log', mixed);
    add('several formats, most frequent first', [stat('#liStats', 'Log format'), stat('#liStats', 'Duration'), stat('#liStats', 'Errors')], ['Lines with a time (80%), JSON lines (20%)', '2.3 days', '2 (40%)']);
    add('colours of the levels', [...document.querySelectorAll('#liBody tr')].map((row) => [row.cells[2].textContent, row.cells[2].className]), [['Info', 'an-nowrap'], ['Warning', 'an-nowrap an-warn'], ['Fatal', 'an-nowrap an-bad'], ['Error', 'an-nowrap an-bad'], ['Info', 'an-nowrap']]);
    add('a long entry is cut', [rows()[4][3].length, rows()[4][3].endsWith('w…')], [4001, true]);
    level('info').checked = false; $('#liLevels').dispatchEvent(new Event('change')); await settled(); window.dispatchEvent(new Event('toolkit:languagechange')); await settled(); add('a language change keeps the filter', [text('#liFiltered'), level('info').checked, level('warn').checked, rows().length], ['3 of 5 entries match', false, true, 3]);
    await open('short.log', [at(0) + ' INFO a', at(42) + ' INFO b'].join(NL)); add('seconds', stat('#liStats', 'Duration'), '42 s'); const last = $('#liBars').lastElementChild.getBoundingClientRect(); $('#liBars').dispatchEvent(new MouseEvent('click', { clientX: last.left + last.width / 2, bubbles: true, detail: 1 })); await settled(); add('a click on a bar', [text('#liFiltered'), rows()[0][3].slice(-6)], ['1 of 2 entries match', 'INFO b']);
    await open('zones.log', ['2026-01-01 00:00:00 INFO a', '2026-01-01T00:05:00Z INFO b', '2026-01-01 00:09:00 INFO c'].join(NL)); add('mixed zones', [stat('#liStats', 'Time zone'), stat('#liStats', 'Duration'), list().some((line) => line.startsWith('warning Some times have a time zone'))], ['Given in some entries', '9 min', true]);
    await open('long.log', long);
    set('#liFrom', '2026-01-01T00:01:00'); set('#liTo', '2026-01-01T00:01:09'); click('#liApply'); await settled(); add('both ends of a time belong to it', [text('#liFiltered'), rows()[0][1].slice(11, 19), rows().at(-1)[1].slice(11, 19)], ['10 of 250 entries match', '00:01:00', '00:01:09']);
    set('#liTo', '2025-01-01T00:00:00'); click('#liApply'); await settled(); add('nothing matches', [text('#liFiltered'), $('#liTableWrap').hidden, $('#liSave').disabled, $('#liChart').hidden], ['0 of 250 entries match', true, true, true]);
    click('#liReset'); await settled(); broken = true; set('#liText', 'kind'); click('#liApply'); await until(() => !$('#liError').hidden); add('gone while searching', [text('#liError'), text('#liFiltered')], ['This file could not be read. It may have been moved or changed; choose it again.', '']);
    const count = saved.length; $('#liSave').disabled = false; click('#liSave'); await wait(100); add('nothing saved from a missing file', saved.length, count);
    await open('gone.log', long); add('gone before opening', [text('#liError'), $('#liResult').hidden], ['This file could not be read. It may have been moved or changed; choose it again.', true]); broken = false;
    const refused = {}; for (const [name, content] of [['empty', ''], ['picture', bytesOf('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ')], ['zip', window.ToolkitZip.zip([{ name: 'a.log', data: new Uint8Array(5) }])]]) { await open(name, content); refused[name] = [text('#liError').split(/[.:]/)[0], $('#liResult').hidden]; }
    add('files that are no log', refused, { empty: ['This file has no entries', true], picture: ['This is not a text file, so it cannot be read as a log', true], zip: ['This is an archive', true] });
    slow = 400; choose('#liFile', new File([long], 'slow.log')); await wait(50); await open('quick.log', at(0) + ' INFO only'); await wait(600); add('the last file chosen wins', [text('#liSource').split(' ')[0], rows().length], ['quick.log', 1]);
    await open('plain.txt', 'one' + NL + 'two' + NL); add('no times', [$('#liChart').hidden, stats('#liStats').length, rows().map((cells) => cells.slice(1))], [true, 5, [['-', '-', 'one'], ['-', '-', 'two']]]);
    return results;`);

  await check('sensitive-data-scanner', `${ANALYSIS}
    const NL = String.fromCharCode(10);
    const finished = () => until(() => /^Done/.test(text('#sdStatus')) || !$('#sdError').hidden);
    const open = async (name, content) => { choose('#sdFile', new File([content], name)); await finished(); };
    const paste = async (value, words = '') => { set('#sdText', value); set('#sdWords', words); click('#sdRun'); await finished(); };
    const rows = () => [...document.querySelectorAll('#sdBody tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const list = () => [...document.querySelectorAll('#sdFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const kinds = () => [...document.querySelectorAll('#sdKinds label')].map((label) => label.textContent.trim());
    const kind = async (name, on) => { set('#sdKinds input[value="' + name + '"]', on, 'change'); };
    const results = []; const add = (...item) => results.push(item);
    click('#sdSample'); await finished(); const secret = 'violet-Kettle-42'; const sampleText = value('#sdText');
    add('sample', [text('#sdSource'), ...stats('#sdStats')], ['Pasted text', 'Found values=11', 'Different values=9', 'Keys and passwords=5', 'Personal data=5', 'Network addresses=1', 'Lines=13']);
    add('what matters first', list().map((line) => line.slice(0, 34)), ['danger Keys and passwords: 4. Taking', 'warning Personal data: 2. Sharing t'].map((line) => line.slice(0, 34)));
    add('kinds', kinds(), ['Access key (1)', 'Password (3)', 'Sign-in header (1)', 'Email address (1)', 'Phone number (1)', 'Payment card (1)', 'IBAN (1)', 'Date of birth (1)', 'IP address (1)']);
    const before = value('#sdText'); await paste('const API_KEY: &str = "Zk39x' + 'Pq7LmT2";' + NL + 'gizliAnahtar = "Zk39x' + 'Pq7LmT3"' + NL + 'ara: 0532 123 45 67' + NL + 'doğrulama kodu: 483920');
    add('typed names, other languages, codes', kinds(), ['Secret value (3)', 'Phone number (1)']); await paste(before);
    add('findings', rows().map((cells) => cells.slice(0, 4).join('|')), ['4|Password · DB_PASSWORD|****|The words beside it say so', '5|Access key · AWS|****MPLE|Nothing else has this form; reserved for examples', '6|Password · postgres://|****|Nothing else has this form', '8|IP address|****3.24|Nothing else has this form; reserved for examples', '8|Sign-in header · Bearer|****|The words beside it say so', '9|Password · postgres://|****|The same value was found elsewhere',
      '11|Email address|****.com|Nothing else has this form; reserved for examples', '11|Phone number|****0132|Nothing else has this form; reserved for examples', '12|Payment card · Visa|****1111|Its check digits or content are right; made for tests', '12|IBAN · GB|****4 32|Its check digits or content are right', '12|Date of birth|****|The words beside it say so']);
    add('no secret is shown before it is asked for', $('#sdResult').textContent.includes('Kettle'), false);
    set('#sdShow', true, 'change'); add('shown when asked for', [rows()[0][2], rows()[8][2]], [secret, '4111 1111 1111 1111']); set('#sdShow', false, 'change'); add('and hidden again', rows()[0][2], '****');
    const cleaned = () => { click('#sdCopy'); return copied.at(-1); };
    add('the copy', [cleaned().split(NL)[3], cleaned().split(NL)[8], cleaned().split(NL)[11], cleaned() === text('#sdPreview') + NL || cleaned() === $('#sdPreview').textContent], ['DB_PASSWORD=[PASSWORD]', '2026-01-15 09:14:03 connect failed for user shop ([PASSWORD])', 'Card [CARD], IBAN [IBAN], born on [BIRTH-DATE]', true]);
    set('#sdStyle', 'number', 'change'); add('numbers', [cleaned().split(NL)[3], cleaned().split(NL)[8].slice(-14), $('#sdPreview').textContent.includes('[PASSWORD-1]')], ['DB_PASSWORD=[PASSWORD-1]', '([PASSWORD-1])', true]);
    set('#sdStyle', 'mask', 'change'); add('stars', [cleaned().split(NL)[3], cleaned().split(NL)[11]], ['DB_PASSWORD=****', 'Card ****1111, IBAN ****4 32, born on ****']); set('#sdStyle', 'label', 'change');
    // One value kept: everywhere it stands, and nothing else.
    const buttons = () => [...document.querySelectorAll('#sdBody button')]; buttons()[0].focus(); buttons()[0].click();
    add('a value kept', [buttons().map((button) => button.textContent).filter((state) => state !== 'Taken out'), document.activeElement === buttons()[0], buttons()[0].getAttribute('aria-label'), cleaned().split(secret).length - 1, $('#sdPreview').textContent.split(secret).length - 1, cleaned().includes('[CARD]')], [['Stays', 'Stays', 'Stays'], true, 'Stays: the value of line 4. Press to take it out.', 3, 3, true]);
    click('#sdReport'); let report = JSON.parse(await saved.at(-1).blob.text()); add('the report', [saved.at(-1).name, report.lines, report.complete, report.kinds.password, report.findings.length, report.findings[0], JSON.stringify(report).includes('Kettle'), report.name], ['text-report.json', 13, true, 3, 11, { line: 4, column: 13, kind: 'password', detail: 'DB_PASSWORD', value: '****', reason: 'context', takenOut: false }, false, undefined]);
    buttons()[0].click(); add('and taken out again', [cleaned().includes(secret), buttons()[0].textContent], [false, 'Taken out']);
    await kind('password', false); add('a kind left in', [cleaned().split(secret).length - 1, text('#sdCount'), rows().length, cleaned().includes('[EMAIL]')], [3, '8 of 8 found values shown', 8, true]);
    window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the choice', [rows().length, $('#sdKinds input[value="password"]').checked, $('#sdKinds input[value="email"]').checked], [8, false, true]);
    for (const box of document.querySelectorAll('#sdKinds input')) box.checked = false; $('#sdKinds').dispatchEvent(new Event('change')); add('nothing chosen', [$('#sdTableWrap').hidden, cleaned() === sampleText], [true, true]);
    click('#sdSave'); add('a pasted text is saved', [saved.at(-1).name, await saved.at(-1).blob.text() === sampleText], ['text-cleaned.txt', true]);

    await paste('Ask Mira or MIRA about project Falcon, not Miranda.', 'mira' + NL + 'project falcon'); add('own words', [kinds(), cleaned(), rows().map((cells) => cells[2])], [['Your own word (3)'], 'Ask [WORD] or [WORD] about [WORD], not Miranda.', ['****', '****', '****']]);
    await paste('x', Array.from({ length: 1100 }, (_, n) => 'word' + n).join(NL)); add('too many own words', text('#sdStatus'), 'Done. Only the first 1,000 words of your own were looked for.');
    await paste('Nothing here but words.'); add('nothing found', [$('#sdFound').hidden, list(), stat('#sdStats', 'Found values'), text('#sdStatus')], [true, ['info Nothing was found. That does not prove that nothing is there: names, postal addresses and keys of unknown forms are not recognised.'], '0', 'Done.']);
    await paste('-----BEGIN PRIVATE KEY-----' + NL + 'QUJD'.repeat(16) + NL + NL + 'mail lin' + String.fromCharCode(0x200b) + '@acme.com'); add('a key cut short and hidden letters', [list().map((line) => line.slice(0, 38)), rows()[0][1], rows()[0][3]], [['danger Keys and passwords: 1. Taking the', 'warning A private key has no end line. L', 'warning Characters that cannot be seen:'].map((line) => line.slice(0, 38)), 'Private key', 'Nothing else has this form; its end is missing']);
    const claims = (exp) => ['{"alg":"HS256"}', JSON.stringify({ exp })].map((part) => btoa(part).replace(/=/g, '')).join('.') + '.c2ln'; await paste(claims(1700000000) + ' ' + claims(33333333333) + ' ' + claims(1e15)); add('until when a token is valid', rows().map((cells) => cells[3]), ['Its check digits or content are right; expired on 2023-11-14', 'Its check digits or content are right; valid until 3026-04-17', 'Its check digits or content are right']);
    const evil = '<img src=x onerror=window.hacked=1>'; await paste('password="' + evil + 'a1"' + NL + evil + ' ' + String.fromCharCode(0x202E)); set('#sdShow', true, 'change'); add('hostile text stays text', [window.hacked, document.querySelectorAll('#sdResult img').length, $('#sdPreview').textContent.includes(evil)], [undefined, 0, true]);
    set('#sdShow', false, 'change');

    // Files keep every byte that is not taken out.
    const latin = Uint8Array.from('caf' + String.fromCharCode(0xe9) + ' lin@acme.com ' + String.fromCharCode(0x81) + String.fromCharCode(13, 10), (letter) => letter.charCodeAt(0)); await open('notes.old.log', latin); click('#sdSave');
    add('an old text file', [text('#sdSource').split(' ')[0], saved.at(-1).name, [...bytesOf(btoa(String.fromCharCode(...new Uint8Array(await saved.at(-1).blob.arrayBuffer()))))].map((byte) => String.fromCharCode(byte)).join(''), list().some((line) => line.startsWith('info The text is not UTF-8'))], ['notes.old.log', 'notes.old-cleaned.log', 'caf' + String.fromCharCode(0xe9) + ' [EMAIL] ' + String.fromCharCode(0x81, 13, 10), true]);
    const wide = new Uint8Array([0xff, 0xfe, ...[...'to lin@acme.com'].flatMap((letter) => [letter.charCodeAt(0), 0])]); await open('wide', wide); click('#sdSave'); add('a UTF-16 file', [saved.at(-1).name, [...new Uint8Array(await saved.at(-1).blob.arrayBuffer())]], ['wide-cleaned', [0xff, 0xfe, ...[...'to [EMAIL]'].flatMap((letter) => [letter.charCodeAt(0), 0])]]);
    const long = Array.from({ length: 1500 }, (_, n) => 'user' + n + '@acme.com wrote').join(NL); await open('long.txt', long); const part = () => [rows().length, text('#sdCount'), $('#sdMore').hidden]; const steps = [part()]; click('#sdMore'); steps.push(part()); click('#sdMore'); click('#sdMore'); steps.push(part());
    add('findings in parts', steps, [[100, '100 of 1,500 found values shown', false], [600, '600 of 1,500 found values shown', false], [1500, '1,500 of 1,500 found values shown', true]]);
    add('a long copy is shown in part', [/^Only the beginning/.test(text('#sdPart')), $('#sdPreview').textContent.includes('@acme'), $('#sdPreview').textContent.length < 20001, cleaned().startsWith($('#sdPreview').textContent), cleaned().split('[EMAIL]').length], [true, false, true, true, 1501]);
    const refused = {}; for (const [name, content] of [['empty', ''], ['spaces', null], ['picture', bytesOf('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ')], ['zip', bytesOf('UEsDBBQAAAAIAA==')]]) { if (content === null) await paste('  ' + NL); else await open(name, content); refused[name] = [text('#sdError').split(/[.:]/)[0], $('#sdResult').hidden, text('#sdStatus')]; }
    add('files that can not be scanned', refused, { empty: ['There is nothing to scan', true, ''], spaces: ['There is nothing to scan', true, ''], picture: ['This is not a text file', true, ''], zip: ['This is a ZIP archive or an Office document', true, ''] });
    const count = saved.length; click('#sdSave'); click('#sdReport'); click('#sdCopy'); add('nothing saved without a result', saved.length, count);
    broken = true; await open('gone.txt', 'lin@acme.com'); add('a missing file', text('#sdError'), 'This file could not be read. It may have been moved or changed; choose it again.'); broken = false;
    slow = 400; choose('#sdFile', new File(['old@acme.com'], 'slow.txt')); await wait(50); choose('#sdFile', new File(['lin@acme.com bob@acme.com'], 'quick.txt')); await wait(700); add('the last file chosen wins', [text('#sdSource').split(' ')[0], rows().length, $('#sdError').hidden], ['quick.txt', 2, true]);
    return results;`);
  await check('ioc-extractor', `${ANALYSIS}
    const NL = String.fromCharCode(10); const BACK = String.fromCharCode(92);
    const finished = () => until(() => /^Done/.test(text('#icStatus')) || !$('#icError').hidden);
    const open = async (name, content) => { choose('#icFile', new File([content], name)); await finished(); };
    const paste = async (value) => { set('#icText', value); click('#icRun'); await finished(); };
    const rows = () => [...document.querySelectorAll('#icBody tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const values = () => rows().map((cells) => cells[1]);
    const list = () => [...document.querySelectorAll('#icFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const results = []; const add = (...item) => results.push(item);
    click('#icSample'); await finished();
    add('sample', [text('#icSource'), ...stats('#icStats'), text('#icCount')], ['Pasted text', 'Different indicators=12', 'Places in the text=11', 'Written safely=3', 'Lines=11', 'Listed: 12.']);
    add('notes on it', list().map((line) => line.slice(0, 40)), ['warning Hashes of an empty file: 1. They match', 'info File names that could also be domains: 1.'].map((line) => line.slice(0, 40)));
    add('indicators', rows().map((cells) => cells.join('|')), ['Web address|hxxps[://]invoice-portal[.]example/view.php?id=77|1|4|reserved for examples', 'Domain|invoice-portal[.]example|1|4|reserved for examples; from a web address', 'IPv4 address|198[.]51[.]100[.]7|1|9|reserved for examples; ports: 8443', 'Network|203[.]0[.]113[.]0/24|1|9|reserved for examples', 'Email address|billing[@]invoice-portal[.]example|1|3|reserved for examples',
      'SHA-256|9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08|1|5|-', 'MD5|d41d8cd98f00b204e9800998ecf8427e|1|10|hash of an empty file', 'File name|invoice.zip|1|4|could also be a domain', 'File path|C:' + BACK + 'Users' + BACK + 'Public' + BACK + 'Music' + BACK + 'update.exe|1|7|-', 'Registry key|HKCU' + BACK + 'Software' + BACK + 'Microsoft' + BACK + 'Windows' + BACK + 'CurrentVersion' + BACK + 'Run' + BACK + 'Updater|1|8|-', 'CVE number|CVE-2021-44228|1|9|-', 'ATT&CK technique|T1059.001|1|10|-']);
    set('#icPublic', true, 'change'); add('only public addresses', [text('#icCount'), rows()[0][0]], ['Listed: 7. Left out: 5.', 'SHA-256']); set('#icPublic', false, 'change');

    await paste('http://evil.com/?u=http://evil2.com/a http://3627734734/ 45.77.10.1-45.77.10.9 main.rs C:/Users/a/b.exe expyuzz4wqqyqhjn.onion');
    add('nothing written safely can be opened', values(), ['hxxp[://]evil[.]com/?u=hxxp[://]evil2[.]com/a', 'hxxp[://]3627734734/', 'evil[.]com', 'expyuzz4wqqyqhjn[.]onion', '216[.]58[.]214[.]206', '45[.]77[.]10[.]1', '45[.]77[.]10[.]9', 'C:/Users/a/b.exe']);
    await paste('hxxp://evil[.]com:81/a evil.com http://www.evil.net/ 8.8.8.8 10.0.0.1 =x@evil.org' + NL + 'AS64500 0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe x.exe');
    add('hosts of web addresses', values(), ['hxxp[://]evil[.]com:81/a', 'hxxp[://]www[.]evil[.]net/', 'evil[.]com', 'www[.]evil[.]net', '8[.]8[.]8[.]8', '10[.]0[.]0[.]1', 'x[@]evil[.]org', 'x.exe', '0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe', 'AS64500']);
    set('#icHosts', false, 'change'); add('without them', [values().includes('www[.]evil[.]net'), values().includes('evil[.]com'), text('#icCount')], [false, true, 'Listed: 9. Left out: 1.']); set('#icHosts', true, 'change');
    set('#icSafe', false, 'change'); add('as they are', values().slice(0, 3), ['http://evil.com:81/a', 'http://www.evil.net/', 'evil.com']); click('#icCopy'); add('the list', copied.at(-1).split(NL), values()); set('#icSafe', true, 'change'); click('#icCopy'); add('the safe list', [copied.at(-1).split(NL)[0], copied.at(-1).split(NL).length], ['hxxp[://]evil[.]com:81/a', 10]);
    click('#icCsv'); const csv = await saved.at(-1).blob.arrayBuffer(); add('CSV', [saved.at(-1).name, [...new Uint8Array(csv)].slice(0, 3), new TextDecoder().decode(csv).split(String.fromCharCode(13, 10)).slice(0, 2)], ['text-indicators.csv', [0xef, 0xbb, 0xbf], ['type,indicator,count,first_line,ports,note', 'url,hxxp[://]evil[.]com:81/a,1,1,81,']]);
    click('#icJson'); add('JSON', [saved.at(-1).name, JSON.parse(await saved.at(-1).blob.text())[0], JSON.parse(await saved.at(-1).blob.text())[3]], ['text-indicators.json', { kind: 'url', value: 'hxxp[://]evil[.]com:81/a', count: 1, firstLine: 1, ports: [81] }, { kind: 'domain', value: 'www[.]evil[.]net', count: 1, firstLine: 1, fromUrl: true }]);
    click('#icStix'); const stix = JSON.parse(await saved.at(-1).blob.text()); add('STIX', [saved.at(-1).name, stix.type, stix.objects.length, new Set(stix.objects.map((object) => object.id)).size, stix.objects[0].pattern, text('#icCount')], ['text-indicators.stix.json', 'bundle', 9, 9, "[url:value = 'http://evil.com:81/a']", 'STIX has no place for some kinds, so these are not in the file: 1']);
    set('#icIgnore', 'evil.com' + NL + '10.0.0.0/8 # ours'); add('left out', [values().some((value) => value.includes('evil[.]com')), values().includes('10[.]0[.]0[.]1'), values().includes('www[.]evil[.]net'), text('#icCount'), $('#icError').hidden], [false, false, true, 'Listed: 7. Left out: 3.', true]);
    set('#icIgnore', '10.0.0.0/99'); add('no network', [text('#icError'), values().length], ['This is not a network, so nothing is left out for it: 10.0.0.0/99', 10]); set('#icIgnore', ''); add('and corrected', $('#icError').hidden, true);
    for (const box of document.querySelectorAll('#icKinds input')) box.checked = box.value === 'crypto'; $('#icKinds').dispatchEvent(new Event('change')); const count = saved.length; click('#icStix'); add('only a kind without a place in STIX', [values().length, rows()[0][4], saved.length - count, text('#icError')], [1, 'Ethereum', 0, 'STIX has no place for these kinds of indicators.']);
    window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the choice', [values().length, $('#icKinds input[value="url"]').checked], [1, false]);
    set('#icKinds input[value="crypto"]', false, 'change'); add('no kind chosen', [$('#icTableWrap').hidden, ...['icCopy', 'icCsv', 'icJson', 'icStix'].map((id) => $('#' + id).disabled)], [true, true, true, true, true]);

    const evil = '<img src=x onerror=window.hacked=1>'; await paste('http://evil.com/' + evil + ' C:' + BACK + evil + '.exe ' + String.fromCharCode(0x202E) + 'evil.com'); add('hostile text stays text', [window.hacked, document.querySelectorAll('#icResult img').length, rows().length > 1], [undefined, 0, true]);
    await paste('only words here'); add('nothing found', [$('#icFound').hidden, list()], [true, ['info No indicators were found in this text.']]);
    await open('Report.2.TXT', Array.from({ length: 1500 }, (_, n) => 'host' + n + '.evil.com').join(NL)); const part = () => [rows().length, $('#icMore').hidden]; const steps = [part()]; click('#icMore'); steps.push(part()); click('#icMore'); steps.push(part()); add('indicators in parts', [text('#icSource').split(' ')[0], steps, text('#icCount')], ['Report.2.TXT', [[200, false], [1200, false], [1500, true]], 'Listed: 1,500.']);
    click('#icCopy'); click('#icJson'); add('files hold all of them', [copied.at(-1).split(NL).length, saved.at(-1).name, JSON.parse(await saved.at(-1).blob.text()).length], [1500, 'Report.2-indicators.json', 1500]);
    const refused = {}; for (const [name, content] of [['empty', ''], ['spaces', null], ['picture', bytesOf('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ')], ['zip', bytesOf('UEsDBBQAAAAIAA==')]]) { if (content === null) await paste('  ' + NL); else await open(name, content); refused[name] = [text('#icError').split(/[.:]/)[0], $('#icResult').hidden, text('#icStatus')]; }
    add('files that can not be read', refused, { empty: ['There is nothing to read', true, ''], spaces: ['There is nothing to read', true, ''], picture: ['This is not a text file', true, ''], zip: ['This is a ZIP archive or an Office document', true, ''] });
    broken = true; await open('gone.txt', 'evil.com'); add('a missing file', text('#icError'), 'This file could not be read. It may have been moved or changed; choose it again.'); broken = false;
    slow = 400; choose('#icFile', new File(['old.evil.com'], 'slow.txt')); await wait(50); choose('#icFile', new File(['evil.com evil.net'], 'quick.txt')); await wait(700); add('the last file chosen wins', [text('#icSource').split(' ')[0], rows().length, $('#icError').hidden], ['quick.txt', 2, true]);
    return results;`);

  await check('pcap-inspector', `${ANALYSIS}
    const NL = String.fromCharCode(10);
    const files = ${JSON.stringify(Object.fromEntries(['real-web.pcap', 'real-tls.pcap', 'real-dns.pcap', 'real-scan.pcap', 'real-mail.pcap', 'made-tcp.pcap', 'form-packed.pcap.gz', 'form-mixed.pcapng'].map((name) => [name, analysisFixture(`captures/${name}`)])))};
    const open = async (name, content) => { choose('#piFile', new File([content], name)); await wait(20); await until(() => /^Loaded/.test(text('#piStatus')) || !$('#piError').hidden); };
    const show = (name) => open(name, bytesOf(files[name]));
    const rows = (body = '#piBody') => [...document.querySelectorAll(body + ' tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const list = () => [...document.querySelectorAll('#piFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const view = (name) => { set('#piView', name, 'change'); return rows('#piViewBody'); };
    const filter = (words) => { set('#piText', words); click('#piApply'); return text('#piFiltered'); };
    const key = (name) => $('#piBars').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    const results = []; const add = (...item) => results.push(item);
    click('#piSample'); await until(() => /^Loaded/.test(text('#piStatus')));
    add('sample', stats('#piStats'), ['Packets=12', 'Bytes on the wire=944 Bytes', 'Conversations=3', 'Addresses=3', 'First packet=2026-01-15 09:00:00.000 UTC', 'Duration=1.2 s', 'File format=pcap 2.4', 'Recorded on=Ethernet']);
    add('sample findings', list(), ['danger Sign-ins sent without encryption: 1. Everyone on the way could read the passwords, and so can everyone who gets this file.', 'warning Connections that were refused: 1.', 'info Requests sent without encryption (http): 1.']);
    add('views', [...$('#piView').options].map((item) => item.textContent), ['Conversations (3)', 'Addresses (3)', 'Protocols (3)', 'Names asked for (DNS) (1)', 'HTTP requests (1)', 'Sign-ins without encryption (1)']);
    add('conversations', rows('#piViewBody'), [['192.0.2.10:50100 → 198.51.100.20:80', 'Show', 'HTTP', 'shop.example', '8', '676 Bytes', '430 ms', 'closed'], ['192.0.2.10:53001 → 192.0.2.1:53', 'Show', 'DNS', '-', '2', '160 Bytes', '18 ms', '-'], ['192.0.2.10:50101 → 198.51.100.20:8080', '-', 'TCP', 'shop.example', '2', '108 Bytes', '30 ms', 'refused']]);
    add('addresses', view('addresses'), [['192.0.2.10', '-', '7', '564 Bytes', '5', '380 Bytes'], ['198.51.100.20', 'shop.example', '4', '292 Bytes', '6', '492 Bytes'], ['192.0.2.1', '-', '1', '88 Bytes', '1', '72 Bytes']]);
    add('names', view('names'), [['shop.example', 'A', '1', 'NOERROR', '198.51.100.20']]);
    add('requests', view('requests'), [['6', 'GET', 'shop.example/account', '200']]);
    add('sign-ins, without the password', view('logins'), [['6', 'HTTP sign-in', 'mira', '192.0.2.10:50100 → 198.51.100.20:80']]);
    add('packets', [rows().length, rows()[0], rows()[6][4], rows()[11][4], text('#piCount')], [12, ['1', '2026-01-15 09:00:00.000000', '192.0.2.10:53001', '192.0.2.1:53', 'DNS', '72'], 'HTTPsent again', 'TCPbroken off', '12 of 12 packets shown']);
    add('nothing but a wish is open', [$('#piTalk').hidden, $('#piPacket').hidden, text('#piFiltered')], [true, true, '']);

    view('conversations'); $('#piViewBody button[aria-label^="Show the data"]').click(); await until(() => /GET/.test(text('#piTalkText')));
    add('the data in order, sent again only once', [text('#piTalkText').split('GET /account').length, text('#piTalkText').includes('Hello, Mira'), text('#piTalkNote'), $('#piTalkText').children.length, document.activeElement.id], [2, true, '192.0.2.10:50100 → 198.51.100.20:80: 84 Bytes · 198.51.100.20:80 → 192.0.2.10:50100: 76 Bytes', 4, 'piTalkText']);
    click('#piTalkB'); add('one side saved', [saved.at(-1).name, (await saved.at(-1).blob.text()).split(NL).at(-1)], ['sample-2-b.bin', 'Hello, Mira']);
    click('#piTalkA'); add('and the other', [saved.at(-1).name, saved.at(-1).blob.size], ['sample-2-a.bin', 84]);
    click('#piTalkClose'); add('closed', [$('#piTalk').hidden, document.activeElement.id], [true, 'piView']);

    rows(); $('#piBody tr:nth-child(6) button').click(); await until(() => !$('#piPacket').hidden);
    add('one packet', [text('#piPacketTitle'), stats('#piLayers')[1], stats('#piLayers')[2].includes('Flags: PSH, ACK'), $('#piHex').textContent.split(NL)[0], $('#piHex').textContent.split(NL).length, $('#piBody tr:nth-child(6)').className], ['Packet 6', 'IPv4=Sent from: 192.0.2.10 · Sent to: 198.51.100.20 · Length: 124 · Time to live: 64 · Protocol number: 6 · Identifier: 0', true, '0000  02 00 00 00 00 14 02 00 00 00 00 0a 08 00 45 00  ..............E.', 9, 'an-row--current']);

    add('a port', filter('50101'), '2 of 12 packets match'); add('several words', filter('192.0.2.1 dns'), '2 of 12 packets match'); add('nothing', [filter('nowhere'), $('#piTableWrap').hidden, $('#piSave').disabled, $('#piChart').hidden], ['0 of 12 packets match', true, true, true]);
    set('#piText', 'HTTP'); $('#piText').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); add('Enter filters', [text('#piFiltered'), rows().map((row) => row[0])], ['3 of 12 packets match', ['6', '7', '8']]);
    click('#piReset'); add('cleared', [text('#piFiltered'), value('#piText'), rows().length], ['', '', 12]);
    set('#piMarked', true, 'change'); add('repeated packets and resets', rows().map((row) => row[0]), ['7', '12']); click('#piReset'); add('unticked', $('#piMarked').checked, false);
    view('conversations'); $('#piViewBody tr:nth-child(2) button').click(); add('one conversation', [text('#piFiltered'), document.activeElement.id], ['2 of 12 packets match · 192.0.2.10:53001 → 192.0.2.1:53', 'piTableWrap']);
    view('addresses'); $('#piViewBody tr:nth-child(3) button').click(); add('an address by its button', [value('#piText'), text('#piFiltered')], ['192.0.2.1', '2 of 12 packets match']); click('#piReset');

    add('chart', [$('#piBars').children.length, [...$('#piBars').children].filter((bar) => bar.querySelector('.an-bar__error')).length, text('#piScale')], [62, 2, '2026-01-15 09:00:00.000 UTC2026-01-15 09:00:01.240 UTC']);
    key('End'); add('the last bar', text('#piBar'), '2026-01-15 09:00:01.220 to 2026-01-15 09:00:01.240. Packets: 1, bytes: 54, repeated or reset: 1'); key('ArrowRight'); key('Enter'); add('a chosen bar', [text('#piFiltered'), rows().map((row) => row[0])], ['1 of 12 packets match · 2026-01-15 09:00:01.220 to 2026-01-15 09:00:01.240', ['12']]);
    click('#piReset'); key('Home'); key('ArrowLeft'); key('ArrowRight'); add('a bar by the keyboard', [...$('#piBars').children].findIndex((bar) => bar.classList.contains('an-bar--current')), 1);
    const last = $('#piBars').lastElementChild.getBoundingClientRect(); $('#piBars').dispatchEvent(new MouseEvent('click', { clientX: last.left + last.width / 2, bubbles: true, detail: 1 })); add('a bar by a click', rows().map((row) => row[0]), ['12']); click('#piReset');

    filter('dns'); click('#piSave'); await until(() => /filtered/.test(saved.at(-1).name)); const part = new Uint8Array(await saved.at(-1).blob.arrayBuffer()); add('packets saved', [saved.at(-1).name, part.length], ['sample-filtered.pcap', 24 + 2 * 16 + 160]);
    await open('part.pcap', part); add('and opened again', [stat('#piStats', 'Packets'), rows().map((row) => row[4]), value('#piText')], ['2', ['DNS', 'DNS'], '']);
    click('#piSample'); await until(() => text('#piSource').startsWith('sample') && /^Loaded/.test(text('#piStatus')) && !$('#piResult').hidden); click('#piCopy'); const report = JSON.parse(copied.at(-1));
    add('summary', [report.packets, report.matching, report.first, report.findings.map((item) => item.code), report.conversations[0].a, report.names[0].answers, report.signIns, copied.at(-1).includes('made-up')], [12, 12, '2026-01-15T09:00:00.000Z', ['logins', 'refused', 'clear-http'], '192.0.2.10:50100', ['198.51.100.20'], [{ packet: 6, kind: 'http-basic' }], false]);
    click('#piDownload'); add('saved summary', [saved.at(-1).name, await saved.at(-1).blob.text() === copied.at(-1)], ['sample-summary.json', true]);

    await show('real-web.pcap'); add('real web traffic', [stat('#piStats', 'Packets'), stat('#piStats', 'Conversations'), text('#piCount'), rows().length, $('#piMore').hidden], ['143', '8', '100 of 143 packets shown', 100, false]); click('#piMore'); add('the rest of the packets', [rows().length, $('#piMore').hidden], [143, true]);
    add('failed requests are marked', [...new Set(view('requests').map((row) => row[3]))].includes('404') && [...document.querySelectorAll('#piViewBody .an-warn')].every((node) => Number(node.textContent) >= 400), true);
    view('requests'); $('#piViewBody button').click(); await until(() => !$('#piPacket').hidden); add('from a request to its packet', [text('#piPacketTitle'), document.activeElement.id], ['Packet ' + rows('#piViewBody')[0][0], 'piHex']);
    await show('real-tls.pcap'); add('encrypted connections', view('secure').map((row) => row.slice(1, 4)), [['shop.example', 'TLS 1.3', 'TLS_AES_128_GCM_SHA256'], ['shop.example', 'TLS 1.2', 'ECDHE_ECDSA_AES_256_GCM_SHA384'], ['other.example', 'TLS 1.3', 'TLS_AES_256_GCM_SHA384'], ['-', 'TLS 1.3', 'TLS_AES_256_GCM_SHA384'], ['old.example', 'TLS 1.0', 'ECDHE_ECDSA_AES_256_CBC_SHA']]);
    add('an old version stands out', [list().some((line) => line.includes('outdated version of TLS: 1, the first with TLS 1.0')), [...document.querySelectorAll('#piViewBody .an-warn')].map((node) => node.textContent)], [true, ['TLS 1.0']]);
    await show('real-scan.pcap'); add('a scan', list()[0], 'warning 10.9.0.2 tried 30 ports of 10.9.0.1 without getting through. This is what a port scan looks like.'); add('conversations in parts', [rows('#piViewBody').length, $('#piViewMore').hidden], [25, false]); click('#piViewMore'); add('the rest of them', [rows('#piViewBody').length, $('#piViewMore').hidden], [32, true]);
    await show('real-mail.pcap'); add('sign-ins of old protocols', view('logins').map((row) => row.slice(1, 3)), [['FTP', 'mira'], ['SMTP', 'mira@example'], ['POP3', 'mira'], ['IMAP', 'mira']]);
    await show('made-tcp.pcap'); const talks = [...document.querySelectorAll('#piViewBody button[aria-label^="Show the data"]')]; let gap = ''; for (const button of talks) { $('#piTalkText').textContent = ''; button.click(); await until(() => $('#piTalkText').children.length); if (text('#piTalkText').includes('[missing')) gap = text('#piTalkText'); } add('missing data is said', gap.includes('[missing: 10 Bytes]'), true);
    await show('form-packed.pcap.gz'); add('packed with gzip', stat('#piStats', 'Packets'), '8'); filter('dns'); click('#piSave'); await until(() => saved.at(-1).name.startsWith('form')); add('its packets saved', saved.at(-1).name, 'form-packed-filtered.pcap');
    await show('form-mixed.pcapng'); click('#piSave'); await until(() => saved.at(-1).name.startsWith('form-mixed')); add('links of two kinds', saved.at(-1).name, 'form-mixed-filtered.pcapng');

    // Names in packets are other people's words.
    const evil = '<img src=x onerror=window.hacked=1>'; const letters = (words) => Uint8Array.from(words, (letter) => letter.charCodeAt(0)); const body = letters('GET /' + evil.replaceAll(' ', '+') + ' HTTP/1.1' + String.fromCharCode(13, 10) + 'Host: ' + evil + String.fromCharCode(0x1b) + String.fromCharCode(13, 10, 13, 10));
    const frame = new Uint8Array(54 + body.length); const view2 = new DataView(frame.buffer); view2.setUint16(12, 0x800); frame[14] = 0x45; view2.setUint16(16, 40 + body.length); frame[23] = 6; frame.set([192, 0, 2, 1], 26); frame.set([192, 0, 2, 2], 30); view2.setUint16(34, 1234); view2.setUint16(36, 80); frame[46] = 0x50; frame[47] = 24; frame.set(body, 54);
    await open('evil.pcap', new Blob([new Uint32Array([0xa1b2c3d4, 0x00040002, 0, 0, 65535, 1]), new Uint32Array([1767225600, 0, frame.length, frame.length]), frame])); view('requests'); $('#piBody button').click(); view('conversations'); $('#piViewBody button[aria-label^="Show the data"]').click(); await until(() => /GET/.test(text('#piTalkText'))); view('requests');
    add('hostile text stays text', [window.hacked, document.querySelectorAll('#piResult img').length, rows('#piViewBody')[0][2].includes('<img')], [undefined, 0, true]);

    // One conversation from its parts: [from the server, place, bytes, place reached by the other side].
    const EOL = String.fromCharCode(13, 10); const utf8 = (words) => new TextEncoder().encode(words);
    const talkOf = (parts) => new Blob([new Uint32Array([0xa1b2c3d4, 0x00040002, 0, 0, 65535, 1]), ...parts.flatMap(([back, place, data, reached = 1], n) => { const bytes = new Uint8Array(54 + data.length); const at = new DataView(bytes.buffer); at.setUint16(12, 0x800); bytes[14] = 0x45; at.setUint16(16, 40 + data.length); bytes[23] = 6; bytes.set([192, 0, 2, back ? 2 : 1], 26); bytes.set([192, 0, 2, back ? 1 : 2], 30); at.setUint16(34, back ? 80 : 1234); at.setUint16(36, back ? 1234 : 80); at.setUint32(38, place); at.setUint32(42, reached); bytes[46] = 0x50; bytes[47] = 0x18; bytes.set(data, 54); return [new Uint32Array([1767225600 + n, 0, bytes.length, bytes.length]), bytes]; })]);
    const talkText = async () => { view('conversations'); $('#piTalkText').textContent = ''; $('#piViewBody button[aria-label^="Show the data"]').click(); await until(() => $('#piTalkText').children.length); return text('#piTalkText'); };
    const words = utf8('GET / HTTP/1.1' + EOL + 'X: g' + String.fromCharCode(252) + 'n' + EOL + EOL); const inside = words.indexOf(0xc3) + 1;
    await open('letter.pcap', talkOf([[false, 1, words.slice(0, inside)], [false, 1 + inside, words.slice(inside)]])); add('a letter cut between two packets', [(await talkText()).includes('g' + String.fromCharCode(252) + 'n'), $('#piTalkText').children.length], [true, 2]);
    await open('many.pcap', talkOf(Array.from({ length: 6000 }, (_, n) => [n % 2 === 1, 1 + n, utf8('a')]))); await talkText(); add('very many pieces are not all drawn', [$('#piTalkText').children.length < 5100, $('#piTalkText').children.length > 1000], [true, true]);
    const ask = utf8('GET /one HTTP/1.1' + EOL + 'Host: a.example' + EOL + EOL); const reply = utf8('HTTP/1.1 200 OK' + EOL + 'Content-Length: 0' + EOL + EOL);
    await open('lost.pcap', talkOf([[false, 1, ask], [true, 1, reply, 1 + ask.length], [false, 1 + ask.length, ask, 1 + reply.length], [false, 1 + 2 * ask.length, ask, 1 + 2 * reply.length], [true, 1 + 2 * reply.length, reply, 1 + 3 * ask.length]])); add('an answer that was not captured', view('requests').map((row) => row[3]), ['200', 'answer not captured', '200']);
    const secret = ['x7y8', 'z9'].join(''); const asking = utf8('GET /l?user=ali&password=' + secret + '&api_key=' + secret + ' HTTP/1.1' + EOL + 'Host: a.example' + EOL + 'Authorization: Bearer ' + secret + EOL + EOL);
    await open('secret.pcap', talkOf([[false, 1, asking]])); add('no password in the list of requests', [view('requests').map((row) => row[2]), text('#piViewNote').includes('[PASSWORD]'), view('logins').map((row) => row.slice(1, 3))], [['a.example/l?user=ali&password=[PASSWORD]&api_key=[SECRET]'], true, [['HTTP access token', '-'], ['Form with a password', 'ali']]]);
    click('#piCopy'); add('none in the summary', copied.at(-1).includes(secret), false);
    const once = ['3kT9xYz8', '1LmQpR72'].join(''); await open('once.pcap', talkOf([[false, 1, utf8('GET /reset-password/' + once + '?max_tokens=5&key=' + once + ' HTTP/1.1' + EOL + 'Host: a.example' + EOL + EOL)]]));
    add('a key in the path is pointed out', [view('requests').map((row) => row[2]), [...document.querySelectorAll('#piFindings li')].filter((item) => item.textContent.includes('Requests with a long random part in their address: 1.')).length], [['a.example/reset-password/' + once + '?max_tokens=5&key=[SECRET]'], 1]);
    await open('lost.pcap', talkOf([[false, 1, ask], [true, 1, reply, 1 + ask.length], [false, 1 + ask.length, ask, 1 + reply.length], [false, 1 + 2 * ask.length, ask, 1 + 2 * reply.length], [true, 1 + 2 * reply.length, reply, 1 + 3 * ask.length]]));
    add('an address with its port', [filter('192.0.2.1:1234'), rows().length, filter('192.0.2.1:80'), filter('http 192.0.2.2:80').split(' ')[0]], ['', 5, '0 of 5 packets match', '']); click('#piReset');

    const refused = {}; for (const [name, content] of [['empty', ''], ['words', 'not a capture at all, only words'], ['picture', bytesOf('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ')], ['header', new Uint32Array([0xa1b2c3d4, 0x00040002, 0, 0, 65535, 1])]]) { await open(name, content); refused[name] = [text('#piError').split(/[.:]/)[0], $('#piResult').hidden, text('#piStatus')]; }
    add('files that are no capture', refused, { empty: ['This file holds no packets', true, ''], words: ['This is not a network capture', true, ''], picture: ['This is not a network capture', true, ''], header: ['This file holds no packets', true, ''] });
    await show('real-dns.pcap'); add('the message goes away', [$('#piError').hidden, $('#piResult').hidden], [true, false]);
    const count = saved.length; broken = true; const GONE = 'This file could not be read. It may have been moved or changed; choose it again.'; $('#piBody button').click(); await until(() => !$('#piError').hidden); add('gone: a packet', [text('#piError'), $('#piPacket').hidden], [GONE, true]);
    click('#piSave'); await until(() => !$('#piError').hidden); await wait(50); add('gone: nothing saved', [text('#piError'), saved.length - count], [GONE, 0]);
    view('conversations'); $('#piViewBody button[aria-label^="Show the data"]').click(); await until(() => !$('#piError').hidden); add('gone: a conversation', [text('#piError'), $('#piTalk').hidden], [GONE, true]);
    await open('gone.pcap', bytesOf(files['real-dns.pcap'])); add('gone before opening', [text('#piError'), $('#piResult').hidden], [GONE, true]); broken = false;
    slow = 400; choose('#piFile', new File([bytesOf(files['real-web.pcap'])], 'slow.pcap')); await wait(50); await show('real-dns.pcap'); await wait(600); add('the last file chosen wins', [text('#piSource').split(' ')[0], stat('#piStats', 'Packets')], ['real-dns.pcap', '32']);
    filter('dns'); window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the filter', [value('#piText'), text('#piFiltered').split(' ')[0] === String(rows().length)], ['dns', true]);
    return results;`);

  await check('executable-inspector', `${ANALYSIS}
    const files = ${JSON.stringify(Object.fromEntries(['elf-hard', 'elf-soft', 'elf-s390', 'elf-object.o', 'pe-64.exe', 'pe-signed.exe', 'pe-lld.exe', 'pe-overlay.exe', 'macho-universal', 'macho-stripped', 'elf-partial', 'elf-library.so'].map((name) => [name, analysisFixture(`programs/${name}.gz`)])))};
    const unpack = async (name) => new Uint8Array(await new Response(new Blob([bytesOf(files[name])]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const programs = {}; for (const name of Object.keys(files)) programs[name] = await unpack(name);
    const open = async (name, content) => { choose('#eiFile', new File([content], name)); await wait(20); await until(() => /^Loaded/.test(text('#eiStatus')) || !$('#eiError').hidden); };
    const show = (name) => open(name, programs[name]);
    const rows = (body = '#eiViewBody') => [...document.querySelectorAll(body + ' tr')].map((row) => [...row.cells].map((node) => node.textContent));
    const list = () => [...document.querySelectorAll('#eiFindings li')].map((item) => item.className.split('--')[1] + ' ' + item.querySelector('.an-finding__text').textContent);
    const view = (name) => { set('#eiView', name, 'change'); return rows(); };
    const guards = () => Object.fromEntries(rows('#eiGuardBody').map((row) => [/\\((.*)\\)/.exec(row[0])?.[1] || row[0], row[1]]));
    const results = []; const add = (...item) => results.push(item);
    click('#eiSample'); await until(() => /^Loaded/.test(text('#eiStatus')));
    add('sample', stats('#eiStats'), ['Kind=Program', 'File format=PE, 64 bits', 'Processor=x86-64', 'System=Windows, in a terminal', 'Byte order=little-endian', 'Starts at=0x140001000', 'Build date=2026-01-15 09:00 UTC', 'Oldest Windows version=6.0', 'Linker version=14.40', 'Path of the debugging symbols=C:' + String.fromCharCode(92) + ['Users', 'mira', 'sample', 'sample.pdb'].join(String.fromCharCode(92))]);
    add('sample findings', list(), ['warning Memory that may be both written and run: .text. Code put there by an attacker could run.', 'info After the end of the program follow 24 Bytes of other data (ZIP). Installers do this, and so does hidden data.', 'info The program is not signed, so nothing in it says who made it.', 'info The path of the debugging symbols names a user of the computer it was built on: mira.']);
    add('sample protections', [guards(), [...document.querySelectorAll('#eiGuardBody td:nth-child(2)')].map((node) => node.className.split(' ')[1])], [{ ASLR: 'switched off', 'Wide random addresses': 'switched off', DEP: 'switched on', GS: 'cannot be told', 'Control Flow Guard': 'switched off', CET: 'switched off' }, ['an-warn', 'an-warn', 'an-good', 'an-muted', 'an-warn', 'an-warn']]);
    add('what it could do', rows('#eiAbleBody'), [['Use the network', 'WSAStartup, connect'], ['Start other programs', 'CreateProcessW'], ['Notice that it is being examined', 'IsDebuggerPresent']]);
    add('no signature, no verdict', [text('#eiSignature'), $('#eiVerdict').hidden], ['There is no signature in this file.', true]);
    add('views', [...$('#eiView').options].map((item) => item.textContent), ['Sections (2)', 'Libraries needed (2)', 'Functions needed (5)']);
    add('sections', rows(), [['.text', '0x140001000', '1 KB', '1 KB', 'rwx', '3'], ['.rdata', '0x140002000', '512 Bytes', '512 Bytes', 'r--', '2.32']]);
    add('functions', view('imports')[3], ['WSAStartup', 'WS2_32.dll']); set('#eiText', 'KERNEL'); add('by the name of a library', [text('#eiViewCount'), rows().map((row) => row[0])], ['3 of 3 shown', ['CreateProcessW', 'IsDebuggerPresent', 'ExitProcess']]); set('#eiText', 'zzz'); add('no such name', [text('#eiViewCount'), $('#eiViewWrap').hidden], ['0 of 0 shown', true]); view('libraries'); add('another view starts afresh', [value('#eiText'), rows()], ['', [['KERNEL32.dll', '3', 'at the start'], ['WS2_32.dll', '2', 'at the start']]]);
    const hash = async (name, bytes) => [...new Uint8Array(await crypto.subtle.digest(name, bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await show('pe-64.exe'); add('checksums', [rows('#eiHashes').map((row) => row[0]), rows('#eiHashes')[0][1], rows('#eiHashes')[1][1]], [['SHA-256', 'SHA-1', 'MD5', 'Imphash'], await hash('SHA-256', programs['pe-64.exe']), await hash('SHA-1', programs['pe-64.exe'])]);
    document.querySelectorAll('#eiHashes button')[1].click(); add('one copied', [copied.at(-1), document.querySelectorAll('#eiHashes button')[1].getAttribute('aria-label')], [await hash('SHA-1', programs['pe-64.exe']), 'Copy SHA-1']);
    add('version data', ['Company', 'Description', 'File version', 'File version (number)', 'Product', 'Odd', 'Rights asked for'].map((name) => stat('#eiStats', name)), ['Örnek Yazılım', 'A program for tests', '1.2.3.4', '1.2.3.4', 'Sample', 'x', 'administrator']);
    add('only notes', [text('#eiVerdict'), list().every((line) => line.startsWith('info'))], ['Nothing else stands out in how the file is built. That does not say that the program is harmless.', true]);
    await show('pe-signed.exe'); add('who signed', text('#eiSignature').replace(/\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d/g, 'DAY'), 'The signature names Example Signer (Example Software Ltd). The certificate was issued by Test Root CA. It is valid from DAY to DAY (UTC). Whether the signature is genuine was not checked.');
    await show('pe-lld.exe'); add('a library loaded late', view('libraries').map((row) => row[2]), ['when needed']);
    await show('elf-hard'); add('ELF protections', guards(), { PIE: 'switched on', NX: 'switched on', RELRO: 'switched on', 'Stack guard': 'switched on', FORTIFY: 'switched on' }); add('ELF', [stat('#eiStats', 'System'), stat('#eiStats', 'Symbols'), stat('#eiStats', 'Oldest C library (glibc)'), list(), text('#eiVerdict').length > 0], ['System V', 'with debugging data', '2.38', [], true]); add('no build date in ELF', stat('#eiStats', 'Build date'), undefined);
    await show('elf-soft'); add('ELF without protections', [guards(), list()], [{ PIE: 'switched off', NX: 'switched off', RELRO: 'switched off', 'Stack guard': 'switched off' }, ['warning Data on the stack may run as code.']]);
    await show('elf-partial'); add('a folder anybody can write to', [guards().RELRO, list()], ['partly on', ['warning Libraries are looked for in /tmp/lib, where other users may be able to put their own.']]);
    await show('elf-library.so'); add('a library', [stat('#eiStats', 'Kind'), stat('#eiStats', 'Name it gives itself'), view('exports').map((row) => row[0]).filter((name) => name.startsWith('shared')).sort()], ['Library', 'libsample.so.1', ['shared_function', 'shared_value']]);
    await show('elf-s390'); add('the other byte order', [stat('#eiStats', 'Processor'), stat('#eiStats', 'Byte order'), stat('#eiStats', 'Libraries'), $('#eiAble').hidden], ['IBM S/390', 'big-endian', 'built in, none needed', true]);
    await show('elf-object.o'); add('an object file', [stat('#eiStats', 'Kind'), $('#eiGuards').hidden, stat('#eiStats', 'Starts at')], ['Object file, not yet linked', true, undefined]);
    await show('macho-universal'); const options = [...$('#eiPart').options].map((item) => item.textContent.split(' ')[0]); add('several processors', [$('#eiParts').hidden, [...options].sort(), stat('#eiStats', 'Processor') === options[0]], [false, ['ARM64', 'x86-64'], true]);
    set('#eiPart', '1', 'change'); await until(() => stat('#eiStats', 'Processor') === options[1] && /^Loaded/.test(text('#eiStatus'))); add('the other one', [stat('#eiStats', 'Processor'), value('#eiPart'), $('#eiResult').hidden], [options[1], '1', false]);
    set('#eiPart', String(options.indexOf('ARM64')), 'change'); await until(() => stat('#eiStats', 'Processor') === 'ARM64' && /^Loaded/.test(text('#eiStatus'))); add('ad hoc', text('#eiSignature'), 'Signed without a name (ad hoc): it shows whether the file was changed, but not who made it.');
    await show('macho-stripped'); add('one processor again', [$('#eiParts').hidden, stat('#eiStats', 'Symbols'), stat('#eiStats', 'Oldest system version')], [true, 'taken out', '10.14']);
    click('#eiCopy'); const report = JSON.parse(copied.at(-1)); add('summary', [report.format, report.kind, report.machine, report.protections.pie, report.signature, report.libraries[0].name, report.hashes['SHA-256'] === await hash('SHA-256', programs['macho-stripped'])], ['Mach-O', 'program', 'x86-64', 'yes', null, '/usr/lib/libSystem.B.dylib', true]);
    click('#eiDownload'); add('saved summary', [saved.at(-1).name, await saved.at(-1).blob.text() === copied.at(-1)], ['macho-stripped-summary.json', true]);

    const evil = '<img src=x onerror=window.hacked=1>'; const bad = programs['elf-partial'].slice(); const path = [...bad].findIndex((_, at) => String.fromCharCode(...bad.subarray(at, at + 8)) === '/tmp/lib'); bad.set([...evil.slice(0, 15)].map((letter) => letter.charCodeAt(0)), path); await open('evil' + String.fromCharCode(0x202E) + '<b>', bad);
    add('hostile text stays text', [window.hacked, document.querySelectorAll('#eiResult img, #eiResult b').length, stat('#eiStats', 'Folders searched for libraries').startsWith('<img src=x'), text('#eiSource').startsWith('evil' + String.fromCharCode(92) + 'u202E<b>')], [undefined, 0, true, true]);
    const many = new Uint8Array(64 + 64 * 700); many.set(programs['elf-s390'].slice(0, 64)); const numbers = new DataView(many.buffer); numbers.setBigUint64(32, 0n); numbers.setBigUint64(40, 64n); numbers.setUint16(56, 0); numbers.setUint16(58, 64); numbers.setUint16(60, 700); numbers.setUint16(62, 0); await open('many', many); const steps = [[rows().length, $('#eiMore').hidden]]; click('#eiMore'); steps.push([rows().length, $('#eiMore').hidden]); click('#eiMore'); steps.push([rows().length, $('#eiMore').hidden]); add('sections in parts', steps, [[100, false], [500, false], [699, true]]);

    const dos = new Uint8Array(128); dos.set([77, 90]);
    const refused = {}; for (const [name, content] of [['empty', ''], ['words', 'only words here'], ['script', '#!/bin/sh'], ['java', bytesOf('yv66vgAAAEEAHQoAAg==')], ['dos', dos], ['cut', programs['elf-hard'].slice(0, 20)]]) { await open(name, content); refused[name] = [text('#eiError').split(/[.:]/)[0], $('#eiResult').hidden, text('#eiStatus')]; }
    add('files that are no program', refused, { empty: ['This file is empty', true, ''], words: ['This is not a program', true, ''], script: ['This is a script', true, ''], java: ['This is a compiled Java class, not a program for a processor', true, ''], dos: ['This is a program for MS-DOS, which this tool does not take apart', true, ''], cut: ['This program is damaged', true, ''] });
    const RealWorker = Worker; const sums = [];
    for (const Other of [class { constructor() { throw new Error('none here'); } }, class extends RealWorker { constructor() { super('/missing.worker.js'); } }, RealWorker]) { window.Worker = Other; await show('pe-64.exe'); sums.push(rows('#eiHashes').map((row) => row[1]).join() + text('#eiError')); }
    window.Worker = RealWorker; add('checksums without a worker', [sums[0] === sums[2], sums[1] === sums[2], sums[2].length], [true, true, 64 + 40 + 32 + 32 + 3]);
    broken = true; await open('gone.exe', programs['elf-soft']); add('a missing file', [text('#eiError'), $('#eiResult').hidden], ['This file could not be read. It may have been moved or changed; choose it again.', true]); broken = false;
    slow = 400; choose('#eiFile', new File([programs['elf-hard']], 'slow')); await wait(50); await show('elf-soft'); await wait(600); add('the last file chosen wins', [text('#eiSource').split(' ')[0], $('#eiError').hidden, list().length], ['elf-soft', true, 1]);
    view('imports'); set('#eiText', 'printf'); const before = rows().length; window.dispatchEvent(new Event('toolkit:languagechange')); add('a language change keeps the view', [value('#eiView'), value('#eiText'), rows().length === before, before > 0], ['imports', 'printf', true, true]);
    return results;`);

  // Generators: verify invariants rather than exact values.
  await check('uuid', `
    const button = [...document.querySelectorAll('main button')].find((node) => /generate/i.test(node.textContent));
    button.click(); await wait(100);
    const values = [...document.querySelectorAll('.uuid-value')].map((node) => node.textContent.trim());
    return [['generated', values.length > 0, true], ['all RFC 4122 v4', values.every((uuid) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid)), true], ['unique', new Set(values).size, values.length]];`);
});

if (failures.length) console.log(`\n${failures.length} known-answer failure(s):\n  ${failures.join('\n  ')}`);
assert.equal(failures.length, 0, 'Tool output did not match the known answers above.');
console.log(`Tool vectors passed: ${checked} known-answer checks across ${toolsChecked.size} tools.`);
