/*
   Toolkit: MD5 (RFC 1321)
   Web Crypto has no MD5, yet MD5 sums still label many downloads.
   MD5 is broken for security: the tools that use it say so and offer
   it only to compare checksums. window.ToolkitMD5.hex(bytes) returns
   the digest of a Uint8Array as 32 lowercase hex digits;
   window.ToolkitMD5.create() returns a hasher fed in parts with
   update(bytes), for files too large to hold in memory at once.
 */

(function initMD5() {
  'use strict';

  const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const CONSTANTS = new Int32Array(64).map((_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32) | 0);
  const TURNS = new Uint8Array(64).map((_, step) => SHIFTS[(step >> 4) * 4 + (step % 4)]);
  const PLACES = new Uint8Array(64).map((_, step) => [step, 5 * step + 1, 3 * step + 5, 7 * step][step >> 4] % 16);

  function create() {
    const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476);
    const words = new Int32Array(16);
    const pending = new Uint8Array(64);
    let pendingLength = 0;
    let total = 0;

    // Whole numbers of 32 bits with a sign throughout: engines are several times slower with larger ones.
    function compress(bytes, offset) {
      for (let index = 0; index < 16; index += 1) {
        const at = offset + index * 4;
        words[index] = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
      }
      let a = state[0];
      let b = state[1];
      let c = state[2];
      let d = state[3];
      for (let step = 0; step < 64; step += 1) {
        let mix;
        if (step < 16) mix = (b & c) | (~b & d);
        else if (step < 32) mix = (d & b) | (~d & c);
        else if (step < 48) mix = b ^ c ^ d;
        else mix = c ^ (b | ~d);
        const shift = TURNS[step];
        const sum = (a + mix + CONSTANTS[step] + words[PLACES[step]]) | 0;
        a = d;
        d = c;
        c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
      }
      state[0] += a;
      state[1] += b;
      state[2] += c;
      state[3] += d;
    }

    const hasher = {
      update(bytes) {
        total += bytes.length;
        let offset = 0;
        if (pendingLength) {
          offset = Math.min(64 - pendingLength, bytes.length);
          pending.set(bytes.subarray(0, offset), pendingLength);
          pendingLength += offset;
          if (pendingLength < 64) return hasher;
          compress(pending, 0);
          pendingLength = 0;
        }
        for (; offset + 64 <= bytes.length; offset += 64) compress(bytes, offset);
        pending.set(bytes.subarray(offset));
        pendingLength = bytes.length - offset;
        return hasher;
      },
      hex() {
        // Message + 0x80 + zero padding + 64-bit little-endian bit length.
        const tail = new Uint8Array(pendingLength < 56 ? 64 : 128);
        tail.set(pending.subarray(0, pendingLength));
        tail[pendingLength] = 0x80;
        const view = new DataView(tail.buffer);
        view.setUint32(tail.length - 8, (total % 0x20000000) * 8, true);
        view.setUint32(tail.length - 4, Math.floor(total / 0x20000000), true);
        for (let offset = 0; offset < tail.length; offset += 64) compress(tail, offset);
        const digest = new DataView(new ArrayBuffer(16));
        state.forEach((value, index) => digest.setUint32(index * 4, value, true));
        return [...new Uint8Array(digest.buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      }
    };
    return hasher;
  }

  function hex(bytes) {
    return create().update(bytes).hex();
  }

  window.ToolkitMD5 = Object.freeze({ hex, create });
}());
