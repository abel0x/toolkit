/* TOOLKIT: assets/js/core/mp4.js
   window.ToolkitMp4: reads, and for recordings fixes, the box structure of
   MP4 files. Shared by the Screen Recorder, which gives its fragmented MP4
   recordings a duration players can use, and the Audio Trimmer, which reads
   how long a file is before decoding it. The bytes can be only part of a
   file: a box that runs past their end is left out. */
(function initMp4() {
  'use strict';

  const uint32 = (bytes, at) => ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
  const kindAt = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  // A full box's 32 or 64-bit field, by the box's version.
  const wide = (bytes, at, version) => (version === 1 ? uint32(bytes, at) * 2 ** 32 + uint32(bytes, at + 4) : uint32(bytes, at));

  /* The boxes from one place to another: [{ kind, at, start, end }], where
     at is where the box begins and start where its data begins. */
  function boxes(bytes, from = 0, to = bytes.length) {
    const found = [];
    for (let position = from; position + 8 <= to;) {
      let size = uint32(bytes, position);
      let header = 8;
      if (size === 1 && position + 16 <= to) { size = uint32(bytes, position + 8) * 2 ** 32 + uint32(bytes, position + 12); header = 16; }
      else if (size === 0) size = to - position;
      if (size < header || position + size > to) break;
      found.push({ kind: kindAt(bytes, position + 4), at: position, start: position + header, end: position + size });
      position += size;
    }
    return found;
  }
  const childBox = (bytes, box, kind) => box && boxes(bytes, box.start, box.end).find((item) => item.kind === kind);
  const childBoxes = (bytes, box, kind) => (box ? boxes(bytes, box.start, box.end).filter((item) => item.kind === kind) : []);

  /* What the movie box (its data, from mvhd on) says about the length: the
     movie time scale, the seconds mvhd states, the seconds mehd states (0
     without one) and whether the file is fragmented (has mvex). */
  function movieHeader(moov) {
    const all = boxes(moov);
    const mvhd = all.find((box) => box.kind === 'mvhd');
    if (!mvhd || mvhd.end - mvhd.start < 32) return null;
    const version = moov[mvhd.start];
    const at = mvhd.start + 4 + (version === 1 ? 16 : 8);
    const scale = uint32(moov, at);
    const mvex = all.find((box) => box.kind === 'mvex');
    const mehd = childBox(moov, mvex, 'mehd');
    return {
      scale,
      stated: scale ? wide(moov, at + 4, version) / scale : 0,
      extends: scale && mehd ? wide(moov, mehd.start + 4, moov[mehd.start]) / scale : 0,
      fragmented: Boolean(mvex)
    };
  }

  /* How long a fragmented MP4 is, as MediaRecorder in Chrome writes it: the
     end of the last fragment, its decode time (tfdt) plus the durations of
     its samples (trun), in the time scale of the track. moov is the movie
     box's data, tail the file's last bytes. Null when no whole fragment is in them. */
  function fragmentEnd(moov, tail) {
    const tracks = new Map();
    for (const trak of boxes(moov).filter((box) => box.kind === 'trak')) {
      const tkhd = childBox(moov, trak, 'tkhd');
      const mdhd = childBox(moov, childBox(moov, trak, 'mdia'), 'mdhd');
      if (!tkhd || !mdhd) continue;
      const id = uint32(moov, tkhd.start + (moov[tkhd.start] === 1 ? 20 : 12));
      tracks.set(id, { scale: uint32(moov, mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12)), duration: 0 });
    }
    // A sample without a duration of its own lasts the track's default, from trex.
    for (const trex of childBoxes(moov, boxes(moov).find((box) => box.kind === 'mvex'), 'trex')) {
      const track = tracks.get(uint32(moov, trex.start + 4));
      if (track) track.duration = uint32(moov, trex.start + 12);
    }
    // The last moof: its size must hold an mfhd right after its header.
    for (let position = tail.length - 16; position >= 0; position -= 1) {
      if (tail[position + 4] !== 0x6d || kindAt(tail, position + 4) !== 'moof' || kindAt(tail, position + 12) !== 'mfhd') continue;
      const size = uint32(tail, position);
      if (size < 16 || position + size > tail.length) continue;
      let seconds = 0;
      for (const traf of boxes(tail, position + 8, position + size).filter((box) => box.kind === 'traf')) {
        const tfhd = childBox(tail, traf, 'tfhd');
        const tfdt = childBox(tail, traf, 'tfdt');
        if (!tfhd || !tfdt) continue;
        const track = tracks.get(uint32(tail, tfhd.start + 4));
        if (!track?.scale) continue;
        const flags = uint32(tail, tfhd.start) & 0xffffff;
        let at = tfhd.start + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
        const fallback = flags & 8 ? uint32(tail, at) : track.duration;
        let end = wide(tail, tfdt.start + 4, tail[tfdt.start]);
        for (const trun of childBoxes(tail, traf, 'trun')) {
          const runFlags = uint32(tail, trun.start) & 0xffffff;
          const count = uint32(tail, trun.start + 4);
          at = trun.start + 8 + (runFlags & 1 ? 4 : 0) + (runFlags & 4 ? 4 : 0);
          const fields = [0x100, 0x200, 0x400, 0x800].filter((bit) => runFlags & bit).length;
          for (let sample = 0; sample < count; sample += 1) {
            if (at + fields * 4 > trun.end) return null;
            end += runFlags & 0x100 ? uint32(tail, at) : fallback;
            at += fields * 4;
          }
        }
        seconds = Math.max(seconds, end / track.scale);
      }
      return seconds || null;
    }
    return null;
  }

  const setUint = (bytes, at, value, length) => { let rest = value; for (let index = length - 1; index >= 0; index -= 1) { bytes[at + index] = rest % 256; rest = Math.floor(rest / 256); } };

  /* Chrome writes fragmented MP4 recordings whose tracks state a tiny
     duration in tkhd and mdhd (that of the first few samples), though the
     movie box holds no samples at all. Firefox believes it, shows a video of
     a tenth of a second and cannot seek. This sets those durations to 0, as
     the format means for samples that are all in fragments, and adds the
     whole length in a mehd box when it is known (seconds), for players that
     read it there. head is the start of the file, with all of moov in it,
     and tail its end. Zeroing changes no size. Adding mehd makes moov longer
     and moves everything after it, so it is done only when nothing points
     at a place in the file: the first fragment addresses its data from its
     own moof (no base data offset, as Chrome writes it) and the file does
     not end in a fragment index (mfra), which holds absolute positions.
     Returns { status, bytes }: written, present (mehd states a length
     already), plain (not fragmented, so its own durations hold) or unreadable. */
  function patchFragmented(head, seconds, tail = null) {
    const top = boxes(head);
    if (top[0]?.kind !== 'ftyp') return { status: 'unreadable', bytes: head };
    const moovBox = top.find((box) => box.kind === 'moov');
    // A fragmented file has its small moov first; without one at the start, the file is plain.
    if (!moovBox) return { status: 'plain', bytes: head };
    if (moovBox.start - moovBox.at !== 8) return { status: 'unreadable', bytes: head };
    const moov = head.subarray(moovBox.start, moovBox.end);
    const movie = movieHeader(moov);
    if (!movie) return { status: 'unreadable', bytes: head };
    if (!movie.fragmented) return { status: 'plain', bytes: head };
    if (movie.extends > 0) return { status: 'present', bytes: head };
    const copy = head.slice();
    const base = moovBox.start;
    for (const trak of boxes(moov).filter((box) => box.kind === 'trak')) {
      const mdia = childBox(moov, trak, 'mdia');
      const stts = childBox(moov, childBox(moov, childBox(moov, mdia, 'minf'), 'stbl'), 'stts');
      // A track with samples in moov keeps the durations that describe them.
      if (!stts || uint32(moov, stts.start + 4) !== 0) continue;
      const tkhd = childBox(moov, trak, 'tkhd');
      const mdhd = childBox(moov, mdia, 'mdhd');
      if (tkhd) { const long = moov[tkhd.start] === 1; setUint(copy, base + tkhd.start + (long ? 28 : 20), 0, long ? 8 : 4); }
      if (mdhd) { const long = moov[mdhd.start] === 1; setUint(copy, base + mdhd.start + (long ? 24 : 16), 0, long ? 8 : 4); }
    }
    const length = seconds > 0 && movie.scale ? Math.round(seconds * movie.scale) : 0;
    const mvex = boxes(moov).find((box) => box.kind === 'mvex');
    const mehd = childBox(moov, mvex, 'mehd');
    if (!length) return { status: 'written', bytes: copy };
    if (mehd) {
      // An empty mehd is filled in place.
      const long = moov[mehd.start] === 1;
      setUint(copy, base + mehd.start + 4, length, long ? 8 : 4);
      return { status: 'written', bytes: copy };
    }
    const firstMoof = top.find((box) => box.kind === 'moof');
    const absolute = !firstMoof || childBoxes(head, firstMoof, 'traf').some((traf) => {
      const tfhd = childBox(head, traf, 'tfhd');
      return !tfhd || (uint32(head, tfhd.start) & 1) === 1;
    });
    const indexed = !tail || (tail.length >= 16 && kindAt(tail, tail.length - 12) === 'mfro');
    if (absolute || indexed) return { status: 'written', bytes: copy };
    // A version 1 mehd (20 bytes) goes first in mvex; moov and mvex grow by it.
    const box = new Uint8Array(20);
    setUint(box, 0, 20, 4);
    box.set([0x6d, 0x65, 0x68, 0x64, 1, 0, 0, 0], 4);
    setUint(box, 12, length, 8);
    const insertAt = base + mvex.start;
    const out = new Uint8Array(copy.length + box.length);
    out.set(copy.subarray(0, insertAt));
    out.set(box, insertAt);
    out.set(copy.subarray(insertAt), insertAt + box.length);
    setUint(out, moovBox.at, moovBox.end - moovBox.at + box.length, 4);
    setUint(out, base + mvex.at, mvex.end - mvex.at + box.length, 4);
    return { status: 'written', bytes: out };
  }

  /* The same for a recording in a Blob: only its first 64 KB are changed and
     only its last 4 MB are read for the length, so a long recording is never
     copied in memory. fallbackSeconds is used when no whole fragment is in
     those last bytes. Returns { blob, status }. */
  async function fixFragmentedBlob(blob, fallbackSeconds) {
    const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    const moovBox = boxes(head).find((box) => box.kind === 'moov');
    const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 4194304)).arrayBuffer());
    const seconds = moovBox ? fragmentEnd(head.subarray(moovBox.start, moovBox.end), tail) : null;
    const result = patchFragmented(head, seconds || fallbackSeconds, tail);
    if (result.status !== 'written') return { blob, status: result.status };
    return { blob: new Blob([result.bytes, blob.slice(head.length)], { type: blob.type }), status: 'written' };
  }

  window.ToolkitMp4 = Object.freeze({ boxes, childBox, movieHeader, fragmentEnd, patchFragmented, fixFragmentedBlob });
})();
