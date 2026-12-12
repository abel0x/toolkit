/* Toolkit: file-checksum.js */
(function initFileChecksum() {
  'use strict';

  // Files up to this size are read at once and hashed by Web Crypto. Larger ones
  // (ISO images and the like) are read in parts and hashed by the streaming
  // hashers below, so the tab never holds a multi-gigabyte buffer.
  const STREAM_ABOVE = 128 * 1024 * 1024;
  const CHUNK_SIZE = 4 * 1024 * 1024;

  // SHA-2 constants are the fractional parts of square and cube roots of the first primes
  // (FIPS 180-4, 4.2.2, 4.2.3, 5.3.3, 5.3.5); SHA-256 uses the upper 32 bits of SHA-512's.
  function rootFractions(count, degree) {
    const primes = [];
    for (let candidate = 2; primes.length < count; candidate += 1) {
      if (primes.every((prime) => candidate % prime)) primes.push(candidate);
    }
    const power = BigInt(degree);
    return primes.flatMap((prime) => {
      const target = BigInt(prime) << (64n * power);
      let root = 1n << (BigInt(target.toString(2).length) / power + 1n);
      for (;;) {
        const next = ((power - 1n) * root + target / root ** (power - 1n)) / power;
        if (next >= root) break;
        root = next;
      }
      return [Number((root >> 32n) & 0xffffffffn) | 0, Number(root & 0xffffffffn) | 0];
    });
  }
  const K512 = Int32Array.from(rootFractions(80, 3));
  const IV512 = Int32Array.from(rootFractions(8, 2));
  const K256 = K512.filter((_, index) => index % 2 === 0 && index < 128);
  const IV256 = IV512.filter((_, index) => index % 2 === 0);

  // Buffers input into whole blocks; Merkle-Damgård padding with a big-endian bit length.
  function blockHasher(blockSize, compress, digest) {
    const pending = new Uint8Array(blockSize);
    let pendingLength = 0;
    let total = 0;
    const hasher = {
      update(bytes) {
        total += bytes.length;
        let offset = 0;
        if (pendingLength) {
          offset = Math.min(blockSize - pendingLength, bytes.length);
          pending.set(bytes.subarray(0, offset), pendingLength);
          pendingLength += offset;
          if (pendingLength < blockSize) return hasher;
          compress(pending, 0);
          pendingLength = 0;
        }
        for (; offset + blockSize <= bytes.length; offset += blockSize) compress(bytes, offset);
        pending.set(bytes.subarray(offset));
        pendingLength = bytes.length - offset;
        return hasher;
      },
      hex() {
        const lengthSize = blockSize / 8;
        const tail = new Uint8Array(pendingLength + 1 + lengthSize <= blockSize ? blockSize : blockSize * 2);
        tail.set(pending.subarray(0, pendingLength));
        tail[pendingLength] = 0x80;
        const view = new DataView(tail.buffer);
        view.setUint32(tail.length - 8, Math.floor(total / 0x20000000));
        view.setUint32(tail.length - 4, (total % 0x20000000) * 8);
        for (let offset = 0; offset < tail.length; offset += blockSize) compress(tail, offset);
        return [...digest()].map((word) => (word >>> 0).toString(16).padStart(8, '0')).join('');
      }
    };
    return hasher;
  }

  const readWord = (bytes, at) => (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];

  function sha1() {
    const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);
    const words = new Int32Array(80);
    return blockHasher(64, (bytes, offset) => {
      for (let index = 0; index < 16; index += 1) words[index] = readWord(bytes, offset + index * 4);
      for (let index = 16; index < 80; index += 1) {
        const mixed = words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16];
        words[index] = (mixed << 1) | (mixed >>> 31);
      }
      let a = state[0]; let b = state[1]; let c = state[2]; let d = state[3]; let e = state[4];
      for (let index = 0; index < 80; index += 1) {
        let f;
        let k;
        if (index < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
        else if (index < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (index < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
        else { f = b ^ c ^ d; k = 0xca62c1d6; }
        const next = (((a << 5) | (a >>> 27)) + f + e + k + words[index]) | 0;
        e = d;
        d = c;
        c = (b << 30) | (b >>> 2);
        b = a;
        a = next;
      }
      state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e;
    }, () => state);
  }

  function sha256() {
    const state = Int32Array.from(IV256);
    const words = new Int32Array(64);
    const rotate = (value, bits) => (value >>> bits) | (value << (32 - bits));
    return blockHasher(64, (bytes, offset) => {
      for (let index = 0; index < 16; index += 1) words[index] = readWord(bytes, offset + index * 4);
      for (let index = 16; index < 64; index += 1) {
        const low = words[index - 15];
        const high = words[index - 2];
        const sigma0 = rotate(low, 7) ^ rotate(low, 18) ^ (low >>> 3);
        const sigma1 = rotate(high, 17) ^ rotate(high, 19) ^ (high >>> 10);
        words[index] = (words[index - 16] + sigma0 + words[index - 7] + sigma1) | 0;
      }
      let a = state[0]; let b = state[1]; let c = state[2]; let d = state[3];
      let e = state[4]; let f = state[5]; let g = state[6]; let h = state[7];
      for (let index = 0; index < 64; index += 1) {
        const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        const choose = (e & f) ^ (~e & g);
        const temp1 = (h + sum1 + choose + K256[index] + words[index]) | 0;
        const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + sum0 + majority) | 0;
      }
      state[0] += a; state[1] += b; state[2] += c; state[3] += d;
      state[4] += e; state[5] += f; state[6] += g; state[7] += h;
    }, () => state);
  }

  // SHA-512 keeps each 64-bit word as a high and a low 32-bit half (words[2i], words[2i + 1]).
  // A 64-bit sum adds the low halves as exact doubles and moves the carry into the high half;
  // a rotation by 32 + n swaps the halves and rotates by n.
  function sha512() {
    const state = Int32Array.from(IV512);
    const words = new Int32Array(160);
    const CARRY = 0x100000000;
    return blockHasher(128, (bytes, offset) => {
      for (let index = 0; index < 32; index += 1) words[index] = readWord(bytes, offset + index * 4);
      for (let index = 32; index < 160; index += 2) {
        const xh = words[index - 30]; const xl = words[index - 29];
        const yh = words[index - 4]; const yl = words[index - 3];
        // sigma0 = rotr 1 ^ rotr 8 ^ shr 7; sigma1 = rotr 19 ^ rotr 61 ^ shr 6
        const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
        const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
        const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6);
        const s1l = ((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26));
        const low = (s1l >>> 0) + (words[index - 13] >>> 0) + (s0l >>> 0) + (words[index - 31] >>> 0);
        words[index] = s1h + words[index - 14] + s0h + words[index - 32] + (low / CARRY | 0) | 0;
        words[index + 1] = low | 0;
      }
      let ah = state[0]; let al = state[1]; let bh = state[2]; let bl = state[3];
      let ch = state[4]; let cl = state[5]; let dh = state[6]; let dl = state[7];
      let eh = state[8]; let el = state[9]; let fh = state[10]; let fl = state[11];
      let gh = state[12]; let gl = state[13]; let hh = state[14]; let hl = state[15];
      for (let index = 0; index < 160; index += 2) {
        // Sum1(e) = rotr 14 ^ rotr 18 ^ rotr 41; Sum0(a) = rotr 28 ^ rotr 34 ^ rotr 39
        const sum1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
        const sum1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
        const chooseH = (eh & fh) ^ (~eh & gh);
        const chooseL = (el & fl) ^ (~el & gl);
        const low1 = (hl >>> 0) + (sum1l >>> 0) + (chooseL >>> 0) + (K512[index + 1] >>> 0) + (words[index + 1] >>> 0);
        const temp1h = hh + sum1h + chooseH + K512[index] + words[index] + (low1 / CARRY | 0) | 0;
        const temp1l = low1 | 0;
        const sum0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
        const sum0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
        const majorityH = (ah & bh) ^ (ah & ch) ^ (bh & ch);
        const majorityL = (al & bl) ^ (al & cl) ^ (bl & cl);
        hh = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el;
        const lowE = (dl >>> 0) + (temp1l >>> 0);
        eh = dh + temp1h + (lowE / CARRY | 0) | 0;
        el = lowE | 0;
        dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al;
        const lowA = (temp1l >>> 0) + (sum0l >>> 0) + (majorityL >>> 0);
        ah = temp1h + sum0h + majorityH + (lowA / CARRY | 0) | 0;
        al = lowA | 0;
      }
      const result = [ah, al, bh, bl, ch, cl, dh, dl, eh, el, fh, fl, gh, gl, hh, hl];
      for (let index = 0; index < 16; index += 2) {
        const low = (state[index + 1] >>> 0) + (result[index + 1] >>> 0);
        state[index] = state[index] + result[index] + (low / CARRY | 0) | 0;
        state[index + 1] = low | 0;
      }
    }, () => state);
  }

  function createHasher(algo) {
    if (algo === 'MD5') return window.ToolkitMD5.create();
    return { 'SHA-1': sha1, 'SHA-256': sha256, 'SHA-512': sha512 }[algo]();
  }

  const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

  // Resolves to { algo: hex } or to null when isCurrent() turns false (another file was picked).
  async function hashFile(file, algos, { onProgress = () => {}, isCurrent = () => true, streamAbove = STREAM_ABOVE, chunkSize = CHUNK_SIZE } = {}) {
    const hashes = {};
    if (file.size <= streamAbove) {
      const buffer = await file.arrayBuffer();
      if (!isCurrent()) return null;
      for (const algo of algos) {
        // Web Crypto has no MD5; md5.js computes it (to compare checksums only).
        hashes[algo] = algo === 'MD5' ? window.ToolkitMD5.hex(new Uint8Array(buffer)) : toHex(await crypto.subtle.digest(algo, buffer));
        if (!isCurrent()) return null;
      }
      return hashes;
    }
    const hashers = algos.map(createHasher);
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const chunk = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());
      if (!isCurrent()) return null;
      hashers.forEach((hasher) => hasher.update(chunk));
      onProgress(Math.min(offset + chunkSize, file.size) / file.size);
    }
    algos.forEach((algo, index) => { hashes[algo] = hashers[index].hex(); });
    return hashes;
  }

  window.ToolkitFileChecksum = Object.freeze({ hashFile, createHasher });

  const drop = document.getElementById('checksumDrop');
  const fileInput = document.getElementById('checksumFileInput');
  const results = document.getElementById('checksumResults');
  const resultInner = document.getElementById('checksumResultInner');
  const progress = document.getElementById('checksumProgress');
  const progressBar = document.getElementById('checksumProgressBar');
  const progressLabel = document.getElementById('checksumProgressLabel');

  if (!drop) return;

  // Each selection gets a sequence number so a slower, older file cannot
  // overwrite the results of the file the user picked last, and stops reading.
  let latestRun = 0;

  function setDropHighlight(on) {
    drop.style.borderColor = on ? 'var(--accent)' : '';
    drop.style.background = on ? 'var(--accent-dim)' : '';
  }

  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInput.click(); }
  });
  drop.addEventListener('dragover', (event) => { event.preventDefault(); setDropHighlight(true); });
  drop.addEventListener('dragleave', () => setDropHighlight(false));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    setDropHighlight(false);
    const file = event.dataTransfer.files[0];
    if (file) processFile(file);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) processFile(fileInput.files[0]);
  });

  // Copy buttons are rendered with the results; one delegated listener serves them all.
  resultInner.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy-value]');
    if (button) copyToClipboard(button.dataset.copyValue, button.dataset.copyLabel);
  });

  function getSelectedAlgos() {
    return ['MD5', 'SHA-1', 'SHA-256', 'SHA-512'].filter((algo) => document.getElementById('algo' + algo.replace('-', ''))?.checked);
  }

  function setProgress(fraction) {
    progressBar.style.width = Math.round(fraction * 100) + '%';
  }

  async function processFile(file) {
    const algos = getSelectedAlgos();
    if (!algos.length) {
      showToast('Select at least one algorithm.', 'error');
      return;
    }

    const run = ++latestRun;
    progress.style.display = 'block';
    results.style.display = 'none';
    setProgress(0);
    progressLabel.textContent = file.size > STREAM_ABOVE ? 'Hashing a large file in parts…' : 'Computing hashes…';

    try {
      const hashes = await hashFile(file, algos, {
        isCurrent: () => run === latestRun,
        onProgress: (fraction) => { if (run === latestRun) setProgress(fraction); }
      });
      if (hashes) renderResults(file, hashes, algos);
    } catch {
      if (run !== latestRun) return;
      progress.style.display = 'none';
      showToast('Failed to read file.', 'error');
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderResults(file, hashes, algos) {
    progress.style.display = 'none';
    setProgress(0);

    const summary = element('div', 'ix-f267e3');
    const name = element('p', 'ix-668afc', file.name);
    const details = element('p', 'ix-75a20e', formatBytes(file.size) + ' · ' + (file.type || 'unknown type'));
    name.setAttribute('data-i18n-skip', '');
    details.setAttribute('data-i18n-skip', '');
    summary.append(name, details);

    const list = element('div', 'ix-8f3ba3');
    algos.forEach((algo) => {
      const hash = hashes[algo] || '';
      const code = element('code', 'font-mono ix-9ecc74', hash);
      code.setAttribute('data-i18n-skip', '');
      const copy = element('button', 'btn btn-ghost ix-ee468f', 'Copy');
      copy.type = 'button';
      copy.dataset.copyValue = hash;
      copy.dataset.copyLabel = algo + ' hash';
      const row = element('div', 'ix-a31385');
      row.append(code, copy);
      const item = element('div');
      item.append(element('p', 'ix-12bf27', algo), row);
      list.append(item);
    });

    resultInner.replaceChildren(summary, list);
    results.style.display = 'block';
    showToast('Checksums computed!', 'success');
  }
})();
