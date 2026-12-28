/* Toolkit: assets/js/core/inflate.js
   window.ToolkitInflate.inflate(read, start, end, state): an async generator
   that unpacks a DEFLATE stream (RFC 1951) part by part. The browser's own
   DecompressionStream refuses data after the end of a stream and does not say
   where it ended, which an archive inspector has to know. */
(function initInflate() {
  'use strict';

  /* code: "corrupt" for data that is not DEFLATE, "truncated" when it ends early. */
  class InflateError extends Error {
    constructor(code) { super(code); this.name = 'InflateError'; this.code = code; }
  }

  const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DISTANCE_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  /* A decoding table indexed by the next 15 bits: symbol << 4 | code length,
     0 where no code matches. A set of lengths that asks for more codes than
     exist is refused, and so is one that leaves codes unused, except the
     single distance code (or none) that RFC 1951 allows, as zlib does. */
  function table(lengths, { mayBeIncomplete }) {
    const counts = new Uint16Array(16);
    let longest = 0;
    for (const length of lengths) { counts[length] += 1; if (length > longest) longest = length; }
    counts[0] = 0;
    let left = 1;
    for (let length = 1; length <= 15; length += 1) {
      left = left * 2 - counts[length];
      if (left < 0) throw new InflateError('corrupt');
    }
    if (left > 0 && !(mayBeIncomplete && longest <= 1)) throw new InflateError('corrupt');
    const next = new Uint16Array(16);
    for (let length = 1, code = 0; length <= 15; length += 1) { code = (code + counts[length - 1]) << 1; next[length] = code; }
    const size = 1 << Math.max(longest, 1);
    const entries = new Uint16Array(size);
    for (let symbol = 0; symbol < lengths.length; symbol += 1) {
      const length = lengths[symbol];
      if (!length) continue;
      let code = next[length];
      next[length] += 1;
      let reversed = 0;
      for (let bit = 0; bit < length; bit += 1) { reversed = (reversed << 1) | (code & 1); code >>= 1; }
      for (let index = reversed; index < size; index += 1 << length) entries[index] = (symbol << 4) | length;
    }
    return { entries, mask: size - 1 };
  }

  const FIXED = (() => {
    const lengths = new Uint8Array(288);
    lengths.fill(8, 0, 144); lengths.fill(9, 144, 256); lengths.fill(7, 256, 280); lengths.fill(8, 280, 288);
    return { literals: table(lengths, { mayBeIncomplete: false }), distances: table(new Uint8Array(32).fill(5), { mayBeIncomplete: false }) };
  })();

  const HISTORY = 32768;
  const OUTPUT = 262144;
  const INPUT = 262144;

  /* read(offset, length) resolves to the file's bytes there. The stream starts
     at start and may not pass end. Yields Uint8Arrays; when it finishes,
     state.end is the offset of the first byte after the stream. */
  async function* inflate(read, start, end, state = {}) {
    let input = new Uint8Array(0);
    let base = start; // the offset of input[0]
    let at = 0;
    let bits = 0;
    let bitCount = 0;
    // The last 32 KB written stay in front of the part being filled.
    const output = new Uint8Array(HISTORY + OUTPUT + 258);
    let write = HISTORY;
    let written = 0;

    // Makes sure the next 1 KB of input is there, or all that is left of it.
    async function refill() {
      // Whole bytes waiting in the bit buffer go back first.
      at -= bitCount >> 3;
      bitCount &= 7;
      bits &= (1 << bitCount) - 1;
      const from = base + at;
      const loaded = await read(from, Math.min(INPUT, end - from));
      input = loaded;
      base = from;
      at = 0;
      if (loaded.length < Math.min(INPUT, end - from)) end = from + loaded.length;
    }
    const low = (wanted) => input.length - at < wanted && base + input.length < end;

    function need(count) {
      while (bitCount < count) {
        if (at >= input.length) throw new InflateError('truncated');
        bits |= input[at] << bitCount;
        at += 1;
        bitCount += 8;
      }
    }
    function take(count) {
      if (!count) return 0;
      need(count);
      const value = bits & ((1 << count) - 1);
      bits >>>= count;
      bitCount -= count;
      return value;
    }
    // A code may be shorter than the table's index, so the bits after it can be missing at the end.
    function symbol({ entries, mask }) {
      while (bitCount < 15 && at < input.length) { bits |= input[at] << bitCount; at += 1; bitCount += 8; }
      const entry = entries[bits & mask];
      const length = entry & 15;
      if (!length) throw new InflateError(bitCount < 15 ? 'truncated' : 'corrupt');
      if (length > bitCount) throw new InflateError('truncated');
      bits >>>= length;
      bitCount -= length;
      return entry >> 4;
    }
    function flush() {
      const part = output.slice(HISTORY, write);
      written += part.length;
      output.copyWithin(0, write - HISTORY, write);
      write = HISTORY;
      return part;
    }

    let last = false;
    try {
      while (!last) {
        if (low(1024)) await refill();
        last = take(1) === 1;
        const type = take(2);
        if (type === 0) {
          // Whole bytes already taken into the bit buffer go back.
          bits = 0;
          at -= bitCount >> 3;
          bitCount = 0;
          const length = take(16);
          if ((length ^ take(16)) !== 0xffff) throw new InflateError('corrupt');
          let left = length;
          while (left) {
            if (at >= input.length) {
              if (base + input.length >= end) throw new InflateError('truncated');
              await refill();
              if (!input.length) throw new InflateError('truncated');
            }
            const count = Math.min(left, input.length - at, HISTORY + OUTPUT - write);
            output.set(input.subarray(at, at + count), write);
            at += count; write += count; left -= count;
            if (write >= HISTORY + OUTPUT) yield flush();
          }
          continue;
        }
        if (type === 3) throw new InflateError('corrupt');
        let { literals, distances } = FIXED;
        if (type === 2) {
          const literalCount = take(5) + 257;
          const distanceCount = take(5) + 1;
          const codeCount = take(4) + 4;
          if (literalCount > 286 || distanceCount > 30) throw new InflateError('corrupt');
          const codeLengths = new Uint8Array(19);
          for (let index = 0; index < codeCount; index += 1) codeLengths[CODE_ORDER[index]] = take(3);
          const codes = table(codeLengths, { mayBeIncomplete: false });
          const lengths = new Uint8Array(literalCount + distanceCount);
          for (let index = 0; index < lengths.length;) {
            const code = symbol(codes);
            if (code < 16) { lengths[index] = code; index += 1; continue; }
            if (code === 16 && !index) throw new InflateError('corrupt');
            const value = code === 16 ? lengths[index - 1] : 0;
            const repeat = code === 16 ? 3 + take(2) : code === 17 ? 3 + take(3) : 11 + take(7);
            if (index + repeat > lengths.length) throw new InflateError('corrupt');
            lengths.fill(value, index, index + repeat);
            index += repeat;
          }
          // Without the end-of-block code the block could never end.
          if (!lengths[256]) throw new InflateError('corrupt');
          literals = table(lengths.subarray(0, literalCount), { mayBeIncomplete: true });
          distances = table(lengths.subarray(literalCount), { mayBeIncomplete: true });
        }
        for (;;) {
          if (low(16)) await refill();
          const code = symbol(literals);
          if (code < 256) {
            output[write] = code;
            write += 1;
          } else if (code === 256) {
            break;
          } else {
            if (code > 285) throw new InflateError('corrupt');
            const length = LENGTH_BASE[code - 257] + take(LENGTH_BITS[code - 257]);
            const distanceCode = symbol(distances);
            if (distanceCode > 29) throw new InflateError('corrupt');
            const distance = DISTANCE_BASE[distanceCode] + take(DISTANCE_BITS[distanceCode]);
            if (distance > written + write - HISTORY) throw new InflateError('corrupt');
            // Byte by byte: a match may overlap the bytes it writes.
            for (let from = write - distance, stop = write + length; write < stop; write += 1, from += 1) output[write] = output[from];
          }
          if (write >= HISTORY + OUTPUT) yield flush();
        }
      }
    } catch (error) {
      // What came out before the damage is still worth having.
      if (write > HISTORY) yield flush();
      throw error;
    }
    state.end = base + at - (bitCount >> 3);
    if (write > HISTORY) yield flush();
  }

  window.ToolkitInflate = Object.freeze({ inflate, InflateError });
}());
