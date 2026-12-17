/* TOOLKIT: assets/js/core/video-file.js
   window.ToolkitVideoFile: reads MP4, MOV, WebM and Matroska files and
   writes new ones from their frames without re-encoding them. Shared by
   the Video Trimmer, which cuts a part out (starting on a keyframe), the
   Video to MP4 converter, which moves frames into a plain MP4, and the
   Video Inspector, which describes a file's tracks. MP4 files get new
   sample tables and an edit list; WebM and Matroska files get new
   clusters and cues. Files are read in parts and frames are taken from
   them with File.slice, so a large video needs little memory (byte-stream
   H.264 from Chrome's recordings is the exception: its frames are
   rewritten in memory). Errors meant for the person using the page are
   VideoFileError, with an English message that is a translation key and
   the values of its {{placeholders}}. */
(function initVideoFile() {
  'use strict';

  // A message for the person using the page; other errors mean a broken file.
  // A message for the page to show (a translation key), with the values its {{placeholders}} take.
  class VideoFileError extends Error {
    constructor(message, values = {}) {
      super(message);
      this.values = values;
    }
  }

  const read = async (file, start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer());
  const u16 = (bytes, at) => (bytes[at] << 8) | bytes[at + 1];
  const u24 = (bytes, at) => (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2];
  const u32 = (bytes, at) => ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
  const i32 = (bytes, at) => (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
  const u64 = (bytes, at) => u32(bytes, at) * 2 ** 32 + u32(bytes, at + 4);
  const i64 = (bytes, at) => i32(bytes, at) * 2 ** 32 + u32(bytes, at + 4);
  const kindAt = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }

  /* The new file as a Blob. Made of several slices of the source (a WebM
     block's time is changed in place, so every block is two parts; a
     fragmented MP4 has a run of frames per fragment), Firefox seeks in it
     to the wrong time or not at all. Such a file is copied into memory in
     16 MB pieces first. A plain MP4, its header and one run of frames,
     stays a slice of the source, so even a large one needs little memory. */
  async function pack(parts, type) {
    const blob = new Blob(parts, { type });
    if (parts.length <= 4) return blob;
    const piece = 16 * 1024 * 1024;
    const pieces = [];
    for (let at = 0; at < blob.size; at += piece) pieces.push(new Uint8Array(await blob.slice(at, at + piece).arrayBuffer()));
    return new Blob(pieces, { type });
  }

  /* ---------- MP4 and MOV ---------- */

  // The boxes in bytes[from, to): [{ kind, at, start, end }].
  function boxes(bytes, from = 0, to = bytes.length) {
    const found = [];
    for (let at = from; at + 8 <= to;) {
      let size = u32(bytes, at);
      let header = 8;
      if (size === 1 && at + 16 <= to) { size = u64(bytes, at + 8); header = 16; }
      else if (size === 0) size = to - at;
      if (size < header || at + size > to) break;
      found.push({ kind: kindAt(bytes, at + 4), at, start: at + header, end: at + size });
      at += size;
    }
    return found;
  }
  const child = (bytes, box, kind) => (box ? boxes(bytes, box.start, box.end).find((item) => item.kind === kind) : undefined);
  const children = (bytes, box, kind) => (box ? boxes(bytes, box.start, box.end).filter((item) => item.kind === kind) : []);

  // The top-level boxes of a file, reading only their headers.
  async function topBoxes(file) {
    const found = [];
    for (let at = 0; at + 8 <= file.size;) {
      const head = await read(file, at, Math.min(at + 16, file.size));
      let size = u32(head, 0);
      let header = 8;
      if (size === 1 && head.length >= 16) { size = u64(head, 8); header = 16; }
      else if (size === 0) size = file.size - at;
      if (size < header) break;
      const kind = kindAt(head, 4);
      // A cut-off last mdat still holds the frames written before the cut.
      if (at + size > file.size) { if (kind === 'mdat') found.push({ kind, at, start: at + header, end: file.size }); break; }
      found.push({ kind, at, start: at + header, end: at + size });
      at += size;
    }
    return found;
  }

  // Growable sample columns, made into typed arrays by finishSamples.
  const newSamples = () => ({ offset: [], size: [], dts: [], duration: [], cto: [], sync: [], description: [] });

  // A track's samples from its sample table (stbl) in the movie box.
  function tableSamples(bytes, stbl, samples) {
    const stsz = child(bytes, stbl, 'stsz');
    const stz2 = child(bytes, stbl, 'stz2');
    const sizes = [];
    if (stsz) {
      const fixed = u32(bytes, stsz.start + 4);
      const count = u32(bytes, stsz.start + 8);
      for (let index = 0; index < count; index += 1) sizes.push(fixed || u32(bytes, stsz.start + 12 + index * 4));
    } else if (stz2) {
      const field = bytes[stz2.start + 7];
      const count = u32(bytes, stz2.start + 8);
      for (let index = 0; index < count; index += 1) {
        const at = stz2.start + 12;
        if (field === 4) sizes.push((bytes[at + (index >> 1)] >> (index & 1 ? 0 : 4)) & 15);
        else if (field === 8) sizes.push(bytes[at + index]);
        else sizes.push(u16(bytes, at + index * 2));
      }
    }
    const count = sizes.length;
    if (!count) return;
    const durations = [];
    const stts = child(bytes, stbl, 'stts');
    if (stts) {
      for (let entry = 0, entries = u32(bytes, stts.start + 4); entry < entries; entry += 1) {
        const run = u32(bytes, stts.start + 8 + entry * 8);
        const delta = u32(bytes, stts.start + 12 + entry * 8);
        for (let index = 0; index < run && durations.length < count; index += 1) durations.push(delta);
      }
    }
    const offsets = [];
    const ctts = child(bytes, stbl, 'ctts');
    if (ctts) {
      for (let entry = 0, entries = u32(bytes, ctts.start + 4); entry < entries; entry += 1) {
        const run = u32(bytes, ctts.start + 8 + entry * 8);
        const value = i32(bytes, ctts.start + 12 + entry * 8);
        for (let index = 0; index < run && offsets.length < count; index += 1) offsets.push(value);
      }
    }
    const stss = child(bytes, stbl, 'stss');
    let syncSet = null;
    if (stss) {
      syncSet = new Set();
      for (let entry = 0, entries = u32(bytes, stss.start + 4); entry < entries; entry += 1) syncSet.add(u32(bytes, stss.start + 8 + entry * 4) - 1);
    }
    const chunkOffsets = [];
    const stco = child(bytes, stbl, 'stco');
    const co64 = child(bytes, stbl, 'co64');
    if (stco) for (let entry = 0, entries = u32(bytes, stco.start + 4); entry < entries; entry += 1) chunkOffsets.push(u32(bytes, stco.start + 8 + entry * 4));
    if (co64) for (let entry = 0, entries = u32(bytes, co64.start + 4); entry < entries; entry += 1) chunkOffsets.push(u64(bytes, co64.start + 8 + entry * 8));
    const stsc = child(bytes, stbl, 'stsc');
    const runs = [];
    if (stsc) {
      for (let entry = 0, entries = u32(bytes, stsc.start + 4); entry < entries; entry += 1) {
        const at = stsc.start + 8 + entry * 12;
        runs.push({ first: u32(bytes, at), perChunk: u32(bytes, at + 4), description: u32(bytes, at + 8) });
      }
    }
    let index = 0;
    let dts = 0;
    for (let run = 0; run < runs.length && index < count; run += 1) {
      const last = run + 1 < runs.length ? runs[run + 1].first - 1 : chunkOffsets.length;
      for (let chunk = runs[run].first; chunk <= last && index < count; chunk += 1) {
        let position = chunkOffsets[chunk - 1];
        for (let inChunk = 0; inChunk < runs[run].perChunk && index < count; inChunk += 1, index += 1) {
          samples.offset.push(position);
          samples.size.push(sizes[index]);
          samples.dts.push(dts);
          samples.duration.push(durations[index] || 0);
          samples.cto.push(offsets[index] || 0);
          samples.sync.push(syncSet ? syncSet.has(index) : true);
          samples.description.push(runs[run].description);
          position += sizes[index];
          dts += durations[index] || 0;
        }
      }
    }
  }

  // The samples a movie fragment (moof) adds to the tracks it names.
  function fragmentSamples(bytes, moofAt, tracks, defaults) {
    const moof = { start: 8, end: bytes.length };
    // Without a base offset, a track fragment's data follows the one before it (or starts at the moof).
    let previousEnd = moofAt;
    for (const traf of children(bytes, moof, 'traf')) {
      const tfhd = child(bytes, traf, 'tfhd');
      if (!tfhd) continue;
      const flags = u24(bytes, tfhd.start + 1);
      const track = tracks.get(u32(bytes, tfhd.start + 4));
      if (!track) continue;
      const preset = defaults.get(track.id) || {};
      let at = tfhd.start + 8;
      let base = flags & 0x20000 ? moofAt : previousEnd;
      if (flags & 0x1) { base = u64(bytes, at); at += 8; }
      let description = preset.description || 1;
      if (flags & 0x2) { description = u32(bytes, at); at += 4; }
      let defaultDuration = preset.duration || 0;
      if (flags & 0x8) { defaultDuration = u32(bytes, at); at += 4; }
      let defaultSize = preset.size || 0;
      if (flags & 0x10) { defaultSize = u32(bytes, at); at += 4; }
      let defaultFlags = preset.flags || 0;
      if (flags & 0x20) defaultFlags = u32(bytes, at);
      const tfdt = child(bytes, traf, 'tfdt');
      const samples = track.samples;
      const lastIndex = samples.dts.length - 1;
      let dts = tfdt
        ? (bytes[tfdt.start] === 1 ? u64(bytes, tfdt.start + 4) : u32(bytes, tfdt.start + 4))
        : lastIndex >= 0 ? samples.dts[lastIndex] + samples.duration[lastIndex] : 0;
      let position = base;
      for (const trun of children(bytes, traf, 'trun')) {
        const runFlags = u24(bytes, trun.start + 1);
        const count = u32(bytes, trun.start + 4);
        let p = trun.start + 8;
        if (runFlags & 0x1) { position = base + i32(bytes, p); p += 4; }
        let firstFlags = null;
        if (runFlags & 0x4) { firstFlags = u32(bytes, p); p += 4; }
        for (let index = 0; index < count; index += 1) {
          let duration = defaultDuration;
          let size = defaultSize;
          let sampleFlags = index === 0 && firstFlags !== null ? firstFlags : defaultFlags;
          let cto = 0;
          if (runFlags & 0x100) { duration = u32(bytes, p); p += 4; }
          if (runFlags & 0x200) { size = u32(bytes, p); p += 4; }
          if (runFlags & 0x400) { sampleFlags = u32(bytes, p); p += 4; }
          if (runFlags & 0x800) { cto = i32(bytes, p); p += 4; }
          samples.offset.push(position);
          samples.size.push(size);
          samples.dts.push(dts);
          samples.duration.push(duration);
          samples.cto.push(cto);
          // sample_is_non_sync_sample is bit 16 of the sample flags.
          samples.sync.push(!(sampleFlags & 0x10000));
          samples.description.push(description);
          position += size;
          dts += duration;
        }
      }
      previousEnd = position;
    }
  }

  /* As typed arrays. A file cut off while it was written keeps only the
     samples before the first one that runs past its end. */
  function finishSamples(samples, fileSize) {
    let count = 0;
    while (count < samples.size.length && samples.offset[count] + samples.size[count] <= fileSize) count += 1;
    return {
      count,
      offset: Float64Array.from(samples.offset),
      size: Uint32Array.from(samples.size),
      dts: Float64Array.from(samples.dts),
      duration: Uint32Array.from(samples.duration),
      cto: Int32Array.from(samples.cto),
      sync: Uint8Array.from(samples.sync, Number),
      description: Uint32Array.from(samples.description)
    };
  }

  async function readMp4(file) {
    const top = await topBoxes(file);
    const moovBox = top.find((box) => box.kind === 'moov');
    if (!moovBox) throw new VideoFileError('This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.');
    const moov = await read(file, moovBox.at, moovBox.end);
    const root = { start: moovBox.start - moovBox.at, end: moov.length };
    const mvhd = child(moov, root, 'mvhd');
    if (!mvhd) throw new VideoFileError('This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.');
    const movieScale = u32(moov, mvhd.start + (moov[mvhd.start] === 1 ? 20 : 12)) || 1000;
    const defaults = new Map();
    for (const trex of children(moov, child(moov, root, 'mvex'), 'trex')) {
      defaults.set(u32(moov, trex.start + 4), {
        description: u32(moov, trex.start + 8), duration: u32(moov, trex.start + 12), size: u32(moov, trex.start + 16), flags: u32(moov, trex.start + 20)
      });
    }
    const tracks = new Map();
    // Tracks other than picture and sound, by their handler, for the Video Inspector.
    const others = [];
    for (const trak of children(moov, root, 'trak')) {
      const tkhd = child(moov, trak, 'tkhd');
      const mdia = child(moov, trak, 'mdia');
      const mdhd = child(moov, mdia, 'mdhd');
      const hdlr = child(moov, mdia, 'hdlr');
      const minf = child(moov, mdia, 'minf');
      const stbl = child(moov, minf, 'stbl');
      if (!tkhd || !mdhd || !hdlr || !stbl) continue;
      const handler = kindAt(moov, hdlr.start + 8);
      // Only picture and sound are kept; timecode, chapter and data tracks are left out.
      if (handler !== 'vide' && handler !== 'soun') { others.push(handler); continue; }
      const id = u32(moov, tkhd.start + (moov[tkhd.start] === 1 ? 20 : 12));
      const timescale = u32(moov, mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12));
      // The edit list says where presentation starts: empty edits delay it, the first real one names the media time shown at 0.
      let mediaTime = 0;
      let delay = 0;
      // How long the first real edit shows, when it says (a file may leave out the padding at the end of its sound).
      let editLength = 0;
      const elst = child(moov, child(moov, trak, 'edts'), 'elst');
      if (elst) {
        const version = moov[elst.start];
        for (let entry = 0, entries = u32(moov, elst.start + 4), at = elst.start + 8; entry < entries; entry += 1, at += version === 1 ? 20 : 12) {
          const duration = version === 1 ? u64(moov, at) : u32(moov, at);
          const time = version === 1 ? i64(moov, at + 8) : i32(moov, at + 4);
          if (time === -1) delay += duration / movieScale;
          else { mediaTime = time; editLength = duration / movieScale; break; }
        }
      }
      const samples = newSamples();
      tableSamples(moov, stbl, samples);
      tracks.set(id, { id, handler, timescale, mediaTime, delay, editLength, trak, tkhd, mdia, mdhd, hdlr, minf, stbl, samples });
    }
    if (!tracks.size) throw new VideoFileError('This file has no video or audio track to cut.');
    const fragmented = top.some((box) => box.kind === 'moof');
    for (const box of top) {
      if (box.kind !== 'moof') continue;
      fragmentSamples(await read(file, box.at, box.end), box.at, tracks, defaults);
    }
    const ftypBox = top.find((box) => box.kind === 'ftyp');
    const ftyp = ftypBox ? await read(file, ftypBox.at, ftypBox.end) : null;
    for (const track of tracks.values()) track.samples = finishSamples(track.samples, file.size);
    const firstData = top.findIndex((box) => box.kind === 'mdat' || box.kind === 'moof');
    const fastStart = firstData === -1 || top.indexOf(moovBox) < firstData;
    return { kind: 'mp4', file, moov, root, mvhd, movieScale, ftyp, fragmented, fastStart, others, tracks: [...tracks.values()].filter((track) => track.samples.count) };
  }

  // Seconds at which a sample is shown, after the track's edit list.
  const showTime = (track, index) => (track.samples.dts[index] + track.samples.cto[index] - track.mediaTime) / track.timescale + track.delay;
  // When a track stops showing, up to its sample at index: where that sample ends, or the end of the edit list.
  const trackEnd = (track, index) => Math.min(showTime(track, index) + track.samples.duration[index] / track.timescale, track.editLength ? track.delay + track.editLength : Infinity);

  function mp4Duration(movie) {
    let longest = 0;
    for (const track of movie.tracks) {
      const { samples } = track;
      for (let index = Math.max(0, samples.count - 64); index < samples.count; index += 1) {
        longest = Math.max(longest, showTime(track, index) + samples.duration[index] / track.timescale);
      }
    }
    return longest;
  }

  /* Which samples of each track to keep. With a picture track the part
     starts at its last keyframe at or before start; sound and other tracks
     are kept from there, and their edit lists skip the bit of their first
     sample before it. Without a picture track the cut is exact. */
  function chooseMp4(movie, start, end) {
    const video = movie.tracks.find((track) => track.handler === 'vide');
    let from = start;
    let to = end;
    const picks = new Map();
    if (video) {
      const { samples } = video;
      let key = -1;
      for (let index = 0; index < samples.count; index += 1) {
        if (samples.sync[index] && showTime(video, index) <= start + 1e-6) key = index;
      }
      if (key === -1) key = samples.sync.subarray(0, samples.count).indexOf(1);
      if (key === -1) throw new VideoFileError('The video has no keyframe to start from.');
      from = showTime(video, key);
      let last = -1;
      let shownEnd = from;
      for (let index = key; index < samples.count; index += 1) {
        const shown = showTime(video, index);
        if (shown < end - 1e-6) { last = index; shownEnd = Math.max(shownEnd, shown + samples.duration[index] / video.timescale); }
      }
      if (last === -1) throw new VideoFileError('No frame of the video falls in that part.');
      to = Math.min(end, shownEnd);
      picks.set(video, { first: key, last, skip: 0 });
    }
    // The whole file (an end of Infinity) keeps every track to its own end, not just to the picture's.
    const whole = !Number.isFinite(end);
    for (const track of movie.tracks) {
      if (track === video) continue;
      const { samples } = track;
      let first = -1;
      let last = -1;
      for (let index = 0; index < samples.count; index += 1) {
        const shown = showTime(track, index);
        const ends = shown + samples.duration[index] / track.timescale;
        if (first === -1 && ends > from + 1e-6) first = index;
        if (whole || shown < to - 1e-6) last = index;
      }
      if (first === -1 || last < first) continue;
      let skip = Math.max(0, from - showTime(track, first));
      /* One sound frame before the part as well, skipped by the edit list:
         AAC frames overlap, so a decoder needs the frame before to make
         the first one right. */
      if (track.handler === 'soun' && first > 0) {
        skip += showTime(track, first) - showTime(track, first - 1);
        first -= 1;
      }
      picks.set(track, { first, last, skip });
    }
    if (!video && !picks.size) throw new VideoFileError('No frame of the video falls in that part.');
    // Sound alone ends with its last sample; the whole file also waits for sound that outlasts the picture (whose end is already known).
    const soundEnds = [...picks].filter(([track]) => track !== video).map(([track, pick]) => trackEnd(track, pick.last));
    if (!video) to = Math.min(end, Math.max(...soundEnds));
    else if (whole && soundEnds.length) to = Math.max(to, ...soundEnds);
    return { picks, from, to };
  }

  /* Writing boxes */
  const be32 = (value) => Uint8Array.of(value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
  const be64 = (value) => concat([be32(Math.floor(value / 2 ** 32)), be32(value % 2 ** 32)]);
  const ascii = (text) => Uint8Array.from(text, (character) => character.charCodeAt(0));
  const box = (kind, ...parts) => {
    const body = concat(parts);
    return concat([be32(body.length + 8), ascii(kind), body]);
  };
  const fullBox = (kind, version, flags, ...parts) => box(kind, Uint8Array.of(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...parts);

  // A table of n fixed-size rows, written by row(view, offset, index).
  function table(kind, version, rowSize, count, head, row) {
    const body = new Uint8Array(head.length + 4 + rowSize * count);
    body.set(head, 0);
    const view = new DataView(body.buffer);
    view.setUint32(head.length, count);
    for (let index = 0; index < count; index += 1) row(view, head.length + 4 + index * rowSize, index);
    return fullBox(kind, version, 0, body);
  }

  // Consecutive equal values as [count, value] runs.
  function runsOf(values) {
    const runs = [];
    for (const value of values) {
      const last = runs[runs.length - 1];
      if (last && last[1] === value) last[0] += 1;
      else runs.push([1, value]);
    }
    return runs;
  }

  // A copy of a box with a 32 or 64-bit duration field set (version 1 boxes are 64-bit).
  function withDuration(bytes, found, offsets, value) {
    const copy = bytes.slice(found.at, found.end);
    const view = new DataView(copy.buffer);
    const at = found.start - found.at + (bytes[found.start] === 1 ? offsets[1] : offsets[0]);
    if (bytes[found.start] === 1) { view.setUint32(at, Math.floor(value / 2 ** 32)); view.setUint32(at + 4, value % 2 ** 32); }
    else view.setUint32(at, Math.min(value, 0xffffffff));
    return copy;
  }

  function writeMp4(movie, choice) {
    const { moov } = movie;
    const { picks } = choice;
    const kept = [...picks.entries()].filter(([, pick]) => pick.last >= pick.first);
    // Samples in the order they lie in the file, so the tracks stay interleaved and runs of bytes stay whole.
    const order = [];
    kept.forEach(([track, pick], trackIndex) => {
      for (let index = pick.first; index <= pick.last; index += 1) order.push([track.samples.offset[index], trackIndex, index]);
    });
    order.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    // Each track must meet its samples in decode order; if a file stores them otherwise, write the tracks one after another.
    const seen = kept.map(() => -1);
    if (order.some(([, trackIndex, index]) => { const before = seen[trackIndex]; seen[trackIndex] = index; return index < before; })) {
      order.sort((a, b) => a[1] - b[1] || a[2] - b[2]);
    }
    const chunks = kept.map(() => []);
    const ranges = [];
    let position = 0;
    let current = null;
    for (const [offset, trackIndex, index] of order) {
      const { samples } = kept[trackIndex][0];
      const size = samples.size[index];
      if (current && current.track === trackIndex && current.sourceEnd === offset && current.description === samples.description[index] && current.count < 1024) {
        current.count += 1;
        current.sourceEnd += size;
      } else {
        current = { track: trackIndex, out: position, count: 1, sourceEnd: offset + size, description: samples.description[index] };
        chunks[trackIndex].push(current);
      }
      const range = ranges[ranges.length - 1];
      if (range && range[1] === offset) range[1] += size;
      else ranges.push([offset, offset + size]);
      position += size;
    }
    const dataSize = position;

    const movieScale = movie.movieScale;
    const durationOf = (choice.to - choice.from);
    const build = (mdatStart, wide) => {
      const traks = kept.map(([track, pick], trackIndex) => {
        const { samples } = track;
        const count = pick.last - pick.first + 1;
        const range = (column) => Array.from(column.subarray(pick.first, pick.last + 1));
        const durations = range(samples.duration);
        const mediaDuration = durations.reduce((sum, value) => sum + value, 0);
        const ctos = range(samples.cto);
        const sizes = range(samples.size);
        const syncs = range(samples.sync);
        const stts = runsOf(durations);
        const parts = [
          box('stsd', (movie.descriptions && movie.descriptions.get(track)) || moov.slice(child(moov, track.stbl, 'stsd').start, child(moov, track.stbl, 'stsd').end)),
          table('stts', 0, 8, stts.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, stts[index][0]); view.setUint32(at + 4, stts[index][1]); })
        ];
        if (ctos.some(Boolean)) {
          const ctts = runsOf(ctos);
          parts.push(table('ctts', ctos.some((value) => value < 0) ? 1 : 0, 8, ctts.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, ctts[index][0]); view.setInt32(at + 4, ctts[index][1]); }));
        }
        if (syncs.some((value) => !value)) {
          const list = [];
          syncs.forEach((value, index) => { if (value) list.push(index + 1); });
          parts.push(table('stss', 0, 4, list.length, new Uint8Array(0), (view, at, index) => view.setUint32(at, list[index])));
        }
        const trackChunks = chunks[trackIndex];
        const stsc = [];
        trackChunks.forEach((chunk, index) => {
          const last = stsc[stsc.length - 1];
          if (!last || last.perChunk !== chunk.count || last.description !== chunk.description) stsc.push({ first: index + 1, perChunk: chunk.count, description: chunk.description });
        });
        parts.push(table('stsc', 0, 12, stsc.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, stsc[index].first); view.setUint32(at + 4, stsc[index].perChunk); view.setUint32(at + 8, stsc[index].description); }));
        parts.push(table('stsz', 0, 4, count, new Uint8Array(4), (view, at, index) => view.setUint32(at, sizes[index])));
        if (wide) parts.push(table('co64', 0, 8, trackChunks.length, new Uint8Array(0), (view, at, index) => { const value = mdatStart + trackChunks[index].out; view.setUint32(at, Math.floor(value / 2 ** 32)); view.setUint32(at + 4, value % 2 ** 32); }));
        else parts.push(table('stco', 0, 4, trackChunks.length, new Uint8Array(0), (view, at, index) => view.setUint32(at, mdatStart + trackChunks[index].out)));
        const stbl = box('stbl', ...parts);
        /* Where presentation starts in the new media time: when the first
           sample (the keyframe) is shown, plus what to skip of the first
           sound sample. Frames decoded after the keyframe but meant to be
           shown before it (an open GOP) depend on frames left out, so they
           stay hidden. */
        const mediaTime = Math.max(0, Math.round(ctos[0] + pick.skip * track.timescale));
        const segment = Math.round(durationOf * movieScale);
        const elst = fullBox('elst', 0, 0, be32(1), be32(segment), be32(mediaTime), Uint8Array.of(0, 1, 0, 0));
        const minfParts = boxes(moov, track.minf.start, track.minf.end).filter((item) => item.kind !== 'stbl').map((item) => moov.slice(item.at, item.end));
        return box('trak',
          withDuration(moov, track.tkhd, [20, 28], segment),
          box('edts', elst),
          box('mdia',
            withDuration(moov, track.mdhd, [16, 24], mediaDuration),
            moov.slice(track.hdlr.at, track.hdlr.end),
            box('minf', ...minfParts, stbl)));
      });
      const mvhd = withDuration(moov, movie.mvhd, [16, 24], Math.round(durationOf * movieScale));
      const extras = boxes(moov, movie.root.start, movie.root.end).filter((item) => item.kind === 'udta' || item.kind === 'meta').map((item) => moov.slice(item.at, item.end));
      return box('moov', mvhd, ...traks, ...extras);
    };
    // A fragmented recording's brands (iso5, dash) promise fragments; the new file is a plain MP4.
    const ftyp = movie.soundOnly
      ? box('ftyp', ascii('M4A '), be32(0), ascii('M4A isommp42'))
      : movie.ftyp && !movie.fragmented ? movie.ftyp : box('ftyp', ascii('isom'), be32(512), ascii('isomiso2avc1mp41'));
    const bigData = dataSize + 16 > 0xffffffff;
    const mdatHeader = bigData ? concat([be32(1), ascii('mdat'), be64(dataSize + 16)]) : concat([be32(dataSize + 8), ascii('mdat')]);
    let moovBytes = build(0, false);
    const wide = ftyp.length + moovBytes.length + mdatHeader.length + dataSize > 0xffffffff;
    moovBytes = build(0, wide);
    moovBytes = build(ftyp.length + moovBytes.length + mdatHeader.length, wide);
    const parts = [ftyp, moovBytes, mdatHeader, ...ranges.map(([from, to]) => movie.file.slice(from, to))];
    return pack(parts, movie.soundOnly ? 'audio/mp4' : movie.file.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4');
  }

  /* ---------- WebM and Matroska ---------- */

  const EBML = { HEADER: 0x1a45dfa3, SEGMENT: 0x18538067, INFO: 0x1549a966, TRACKS: 0x1654ae6b, CLUSTER: 0x1f43b675, TIMECODE: 0xe7, SCALE: 0x2ad7b1, DURATION: 0x4489, ENTRY: 0xae, NUMBER: 0xd7, TYPE: 0x83, DEFAULT_DURATION: 0x23e383, SIMPLE: 0xa3, GROUP: 0xa0, BLOCK: 0xa1, BLOCK_DURATION: 0x9b, REFERENCE: 0xfb };
  // Elements that may follow a cluster at the top of a segment: one ends a cluster of unknown size.
  const SEGMENT_CHILDREN = new Set([0x114d9b74, EBML.INFO, EBML.TRACKS, 0x1c53bb6b, EBML.CLUSTER, 0x1043a770, 0x1254c367, 0x1941a469]);

  function vint(bytes, at, keepMarker) {
    const first = bytes[at];
    if (!first) return null;
    let length = 1;
    let mask = 0x80;
    while (!(first & mask)) { length += 1; mask >>= 1; }
    let value = keepMarker ? first : first & (mask - 1);
    let unknown = (first & (mask - 1)) === mask - 1;
    for (let index = 1; index < length; index += 1) {
      if (at + index >= bytes.length) return null;
      value = value * 256 + bytes[at + index];
      if (bytes[at + index] !== 0xff) unknown = false;
    }
    return { value, length, unknown };
  }

  function element(bytes, at, limit) {
    const id = vint(bytes, at, true);
    if (!id) return null;
    const size = vint(bytes, at + id.length, false);
    if (!size) return null;
    const start = at + id.length + size.length;
    return { id: id.value, at, start, end: size.unknown ? limit : Math.min(start + size.value, limit), unknown: size.unknown };
  }

  function elements(bytes, from, to) {
    const found = [];
    for (let at = from; at < to;) {
      const item = element(bytes, at, to);
      if (!item || item.end <= at) break;
      found.push(item);
      at = item.end;
    }
    return found;
  }
  const uint = (bytes, item) => { let value = 0; for (let at = item.start; at < item.end; at += 1) value = value * 256 + bytes[at]; return value; };

  function idBytes(id) {
    const out = [];
    for (let value = id; value > 0; value = Math.floor(value / 256)) out.unshift(value % 256);
    return Uint8Array.from(out);
  }
  // An element with an 8-byte size.
  const ebmlElement = (id, body) => concat([idBytes(id), Uint8Array.of(1, 0, 0, Math.floor(body.length / 2 ** 32) & 255, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255), body]);

  /* Reads a file a window at a time, so a large recording is never wholly
     in memory: get(at, length) gives bytes and the file position they start at. */
  function windowReader(file, size = 4 * 1024 * 1024) {
    let base = 0;
    let bytes = new Uint8Array(0);
    return async (at, length) => {
      if (at < base || at + length > base + bytes.length) {
        base = at;
        bytes = await read(file, at, Math.min(file.size, at + Math.max(length, size)));
      }
      return { bytes, base };
    };
  }

  /* The element header at a file position, or null past the end. Its end is
     where its size says, not where the bytes read so far stop; whole is
     false for an element that runs past limit (a file cut off while it was
     written). */
  async function headerAt(get, at, limit) {
    const { bytes, base } = await get(at, 16);
    const item = element(bytes, at - base, Infinity);
    if (!item) return null;
    const start = base + item.start;
    const end = item.unknown ? limit : base + item.end;
    return { id: item.id, at, start, end: Math.min(end, limit), unknown: item.unknown, whole: end <= limit };
  }

  async function readWebm(file) {
    const get = windowReader(file);
    const header = await headerAt(get, 0, file.size);
    if (!header || header.id !== EBML.HEADER) throw new VideoFileError('This file is not an MP4, MOV, WebM or Matroska video.');
    const segment = await headerAt(get, header.end, file.size);
    if (!segment || segment.id !== EBML.SEGMENT) throw new VideoFileError('This WebM file has no segment, so it cannot be read. It may be incomplete.');
    let info = null;
    let tracksElement = null;
    let blocks = [];
    for (let at = segment.start; at < segment.end;) {
      const item = await headerAt(get, at, segment.end);
      if (!item || item.end <= at) break;
      if (item.id === EBML.CLUSTER) {
        // A cluster of unknown size (a live recording) ends where the next top-level element starts.
        let end = item.end;
        let clusterTime = 0;
        for (let inner = item.start; inner < end;) {
          const part = await headerAt(get, inner, end);
          if (!part || part.end <= inner) { end = inner; break; }
          if (item.unknown && SEGMENT_CHILDREN.has(part.id)) { end = inner; break; }
          // A block cut off at the end of the file is left out, with anything after it.
          if ((part.id === EBML.SIMPLE || part.id === EBML.GROUP) && !part.whole) { end = inner; break; }
          if (part.id === EBML.TIMECODE) {
            const { bytes, base } = await get(part.start, part.end - part.start);
            clusterTime = uint(bytes, { start: part.start - base, end: part.end - base });
          } else if (part.id === EBML.SIMPLE || part.id === EBML.GROUP) {
            let block = part;
            let key = part.id === EBML.SIMPLE;
            let duration = null;
            let discard = 0;
            if (part.id === EBML.GROUP) {
              block = null;
              key = true;
              for (let position = part.start; position < part.end;) {
                const entry = await headerAt(get, position, part.end);
                if (!entry || entry.end <= position) break;
                if (entry.id === EBML.BLOCK) block = entry;
                else if (entry.id === EBML.REFERENCE) key = false;
                else if (entry.id === EBML.BLOCK_DURATION) {
                  const { bytes, base } = await get(entry.start, entry.end - entry.start);
                  duration = uint(bytes, { start: entry.start - base, end: entry.end - base });
                } else if (entry.id === 0x75a2) {
                  // DiscardPadding: nanoseconds of sound at the end of this block not to play (a signed number).
                  const { bytes, base } = await get(entry.start, entry.end - entry.start);
                  const size = entry.end - entry.start;
                  const value = uint(bytes, { start: entry.start - base, end: entry.end - base });
                  discard = size && bytes[entry.start - base] & 0x80 ? value - 2 ** (8 * size) : value;
                }
                position = entry.end;
              }
            }
            if (block) {
              const { bytes, base } = await get(block.start, 12);
              const track = vint(bytes, block.start - base, false);
              if (track) {
                const timeAt = block.start + track.length;
                const local = timeAt - base;
                const relative = (bytes[local] << 24 >> 16) | bytes[local + 1];
                if (part.id === EBML.SIMPLE) key = Boolean(bytes[local + 2] & 0x80);
                // dataEnd and lacing are for turning blocks into MP4 samples: a group's block may end before the group.
                blocks.push({ track: track.value, time: clusterTime + relative, key, duration, at: part.at, end: part.end, timeAt, dataEnd: block.end, lacing: (bytes[local + 2] >> 1) & 3, discard });
              }
            }
          }
          inner = part.end;
        }
        at = end;
        continue;
      }
      if (item.id === EBML.INFO || item.id === EBML.TRACKS) {
        const bytes = await read(file, item.at, item.end);
        const local = { at: item.at, start: item.start - item.at, end: item.end - item.at, bytes };
        if (item.id === EBML.INFO) info = local;
        else tracksElement = local;
      }
      if (item.unknown) break;
      at = item.end;
    }
    if (!info || !tracksElement) throw new VideoFileError('This WebM file has no track list, so it cannot be read. It may be incomplete.');
    const scaleElement = elements(info.bytes, info.start, info.end).find((entry) => entry.id === EBML.SCALE);
    const scale = scaleElement ? uint(info.bytes, scaleElement) : 1000000;
    // Only picture (type 1) and sound (type 2) tracks are kept; subtitles and other tracks are left out.
    const tracks = elements(tracksElement.bytes, tracksElement.start, tracksElement.end).filter((entry) => entry.id === EBML.ENTRY).map((entry) => {
      const fields = elements(tracksElement.bytes, entry.start, entry.end);
      const value = (id) => { const found = fields.find((field) => field.id === id); return found ? uint(tracksElement.bytes, found) : 0; };
      return { number: value(EBML.NUMBER), type: value(EBML.TYPE), frame: value(EBML.DEFAULT_DURATION) / scale, bytes: tracksElement.bytes.slice(entry.at, entry.end) };
    }).filter((track) => track.type === 1 || track.type === 2);
    const kept = new Set(tracks.map((track) => track.number));
    blocks = blocks.filter((block) => kept.has(block.track));
    // A block lasts until the next block of its track, or as long as it says, or the track's frame length.
    const lastOfTrack = new Map();
    for (const block of blocks) {
      const before = lastOfTrack.get(block.track);
      if (before && before.duration === null) before.duration = Math.max(0, block.time - before.time);
      lastOfTrack.set(block.track, block);
    }
    for (const block of lastOfTrack.values()) {
      if (block.duration === null) block.duration = (tracks.find((track) => track.number === block.track)?.frame) || 0;
    }
    if (!blocks.length) throw new VideoFileError('This file has no video or audio track to cut.');
    const headerBytes = await read(file, header.at, header.end);
    return { kind: 'webm', file, headerBytes, info, tracksElement, scale, tracks, blocks };
  }

  const seconds = (movie, ticks) => (ticks * movie.scale) / 1e9;
  // When the last of some blocks ends, in seconds (a loop: a long video has too many blocks to spread into Math.max).
  function lastEnd(movie, list) {
    let latest = -Infinity;
    for (const block of list) latest = Math.max(latest, block.time + (block.duration || 0));
    return seconds(movie, latest);
  }

  function webmDuration(movie) {
    return lastEnd(movie, movie.blocks);
  }

  function chooseWebm(movie, start, end) {
    const video = movie.tracks.find((track) => track.type === 1);
    let from = start;
    if (video) {
      const keys = movie.blocks.filter((block) => block.track === video.number && block.key);
      if (!keys.length) throw new VideoFileError('The video has no keyframe to start from.');
      const before = keys.filter((block) => seconds(movie, block.time) <= start + 1e-6);
      from = seconds(movie, (before.length ? before[before.length - 1] : keys[0]).time);
    } else {
      // Sound only: start at the block that holds the start.
      const holding = movie.blocks.filter((block) => seconds(movie, block.time) <= start + 1e-6);
      if (holding.length) from = seconds(movie, holding[holding.length - 1].time);
    }
    /* Blocks are stored in decode order but carry the time they are shown,
       so each track keeps one unbroken run: from its first block at or after
       from to its last block shown before end. A frame shown after the end
       that earlier frames are decoded from stays in. */
    const first = new Map();
    const last = new Map();
    movie.blocks.forEach((block, index) => {
      const time = seconds(movie, block.time);
      const opens = video && block.track === video.number ? block.key && Math.abs(time - from) < 1e-6 : time >= from - 1e-6;
      if (!first.has(block.track) && opens) first.set(block.track, index);
      if (first.has(block.track) && time < end - 1e-6) last.set(block.track, index);
    });
    const keep = movie.blocks.filter((block, index) => first.has(block.track) && index >= first.get(block.track) && index <= (last.get(block.track) ?? -1));
    if (!keep.length || (video && !keep.some((block) => block.track === video.number))) throw new VideoFileError('No frame of the video falls in that part.');
    const to = Math.min(end, lastEnd(movie, keep));
    if (to <= from) throw new VideoFileError('No frame of the video falls in that part.');
    return { keep, from, to };
  }

  // An unsigned integer element, in 8 bytes when wide (so its size is known before its value).
  const ebmlUint = (id, value, wide = false) => {
    const out = [];
    for (let rest = value; rest > 0 || !out.length || (wide && out.length < 8); rest = Math.floor(rest / 256)) out.unshift(rest % 256);
    return concat([idBytes(id), Uint8Array.of(0x80 | out.length), Uint8Array.from(out)]);
  };
  const SEEK = { HEAD: 0x114d9b74, ENTRY: 0x4dbb, ID: 0x53ab, POSITION: 0x53ac };
  const CUE = { CUES: 0x1c53bb6b, POINT: 0xbb, TIME: 0xb3, POSITIONS: 0xb7, TRACK: 0xf7, CLUSTER: 0xf1 };

  /* The new file: the EBML header, then a segment of a seek head, Info
     (with the new duration), Tracks (picture and sound only), clusters that
     each start at a picture keyframe, and cues that point at them so that
     players can seek. */
  async function writeWebm(movie, choice) {
    const fromTicks = Math.round((choice.from * 1e9) / movie.scale);
    const video = movie.tracks.find((track) => track.type === 1);
    const clusters = [];
    let cluster = null;
    for (const block of choice.keep) {
      const time = block.time - fromTicks;
      const relative = cluster ? time - cluster.time : 0;
      const key = video ? block.track === video.number && block.key : !cluster;
      // A new cluster at each picture keyframe, and before the 16-bit block time would overflow.
      if (!cluster || relative > 30000 || relative < -30000 || (key && cluster.blocks.length)) {
        cluster = { time: Math.max(0, time), blocks: [], size: 0, cue: key || !video };
        clusters.push(cluster);
      }
      cluster.blocks.push({ block, value: time - cluster.time });
      cluster.size += block.end - block.at;
    }

    const ticks = ((choice.to - choice.from) * 1e9) / movie.scale;
    const duration = new Uint8Array(11);
    duration.set([0x44, 0x89, 0x88]);
    new DataView(duration.buffer).setFloat64(3, ticks);
    const { bytes: infoBytes } = movie.info;
    const infoParts = elements(infoBytes, movie.info.start, movie.info.end).filter((entry) => entry.id !== EBML.DURATION).map((entry) => infoBytes.slice(entry.at, entry.end));
    const info = ebmlElement(EBML.INFO, concat([...infoParts, duration]));
    const tracks = ebmlElement(EBML.TRACKS, concat(movie.tracks.map((track) => track.bytes)));

    // Clusters, as their headers (with their new time) and the blocks: the bytes before each block's time are read and changed, the rest is a slice of the file.
    const clusterParts = [];
    const clusterStarts = [];
    let clusterBytes = 0;
    const get = windowReader(movie.file);
    for (const item of clusters) {
      const timecode = ebmlUint(EBML.TIMECODE, item.time);
      const head = ebmlElement(EBML.CLUSTER, new Uint8Array(0));
      const size = timecode.length + item.size;
      const view = new DataView(head.buffer);
      view.setUint32(head.length - 8, Math.floor(size / 2 ** 32));
      view.setUint32(head.length - 4, size % 2 ** 32);
      head[head.length - 8] = 1;
      clusterStarts.push(clusterBytes);
      clusterParts.push(head, timecode);
      for (const { block, value } of item.blocks) {
        const { bytes, base } = await get(block.at, block.timeAt + 2 - block.at);
        const blockHead = bytes.slice(block.at - base, block.timeAt + 2 - base);
        blockHead[blockHead.length - 2] = (value >> 8) & 255;
        blockHead[blockHead.length - 1] = value & 255;
        clusterParts.push(blockHead, movie.file.slice(block.timeAt + 2, block.end));
      }
      clusterBytes += head.length + size;
    }

    const seekHead = (positions) => ebmlElement(SEEK.HEAD, concat(positions.map(([id, position]) => ebmlElement(SEEK.ENTRY, concat([
      concat([idBytes(SEEK.ID), Uint8Array.of(0x80 | idBytes(id).length), idBytes(id)]),
      ebmlUint(SEEK.POSITION, position, true)])))));
    const seekLength = seekHead([[EBML.INFO, 0], [EBML.TRACKS, 0], [CUE.CUES, 0]]).length;
    const clustersAt = seekLength + info.length + tracks.length;
    const cueTrack = video ? video.number : movie.tracks[0].number;
    const cues = ebmlElement(CUE.CUES, concat(clusters.map((item, index) => (item.cue ? ebmlElement(CUE.POINT, concat([
      ebmlUint(CUE.TIME, item.time),
      ebmlElement(CUE.POSITIONS, concat([ebmlUint(CUE.TRACK, cueTrack), ebmlUint(CUE.CLUSTER, clustersAt + clusterStarts[index])]))])) : new Uint8Array(0)))));
    const seek = seekHead([[EBML.INFO, seekLength], [EBML.TRACKS, seekLength + info.length], [CUE.CUES, clustersAt + clusterBytes]]);
    const body = clustersAt + clusterBytes + cues.length;
    const segmentHead = ebmlElement(EBML.SEGMENT, new Uint8Array(0));
    const view = new DataView(segmentHead.buffer);
    view.setUint32(segmentHead.length - 8, Math.floor(body / 2 ** 32));
    view.setUint32(segmentHead.length - 4, body % 2 ** 32);
    segmentHead[segmentHead.length - 8] = 1;
    const docType = new TextDecoder('latin1').decode(movie.headerBytes);
    return pack([movie.headerBytes, segmentHead, seek, info, tracks, ...clusterParts, cues], `${movie.soundOnly ? 'audio' : 'video'}/${docType.includes('webm') ? 'webm' : 'x-matroska'}`);
  }

  /* ---------- Both ---------- */

  async function open(file) {
    const head = await read(file, 0, Math.min(12, file.size));
    if (head.length >= 4 && u32(head, 0) === EBML.HEADER) {
      const movie = await readWebm(file);
      return { movie, duration: webmDuration(movie), kind: 'webm' };
    }
    if (head.length >= 8 && /^(ftyp|moov|mdat|free|skip|wide|moof|styp|pnot)$/.test(kindAt(head, 4))) {
      const movie = await readMp4(file);
      return { movie, duration: mp4Duration(movie), kind: 'mp4' };
    }
    throw new VideoFileError('This file is not an MP4, MOV, WebM or Matroska video.');
  }

  // Whether a file has a sound track.
  const hasSound = (opened) => opened.movie.tracks.some((track) => track.handler === 'soun' || track.type === 2);

  /* The file with only its sound tracks, to cut sound alone: an MP4 becomes
     an M4A, a WebM or Matroska file one without pictures. */
  function soundOnly(movie) {
    const tracks = movie.tracks.filter((track) => track.handler === 'soun' || track.type === 2);
    if (!tracks.length) throw new VideoFileError('This file has no sound to keep.');
    if (movie.kind !== 'webm') return { ...movie, tracks, soundOnly: true };
    const numbers = new Set(tracks.map((track) => track.number));
    return { ...movie, tracks, blocks: movie.blocks.filter((block) => numbers.has(block.track)), soundOnly: true };
  }

  /* Cuts [start, end) seconds out of an opened file; with soundOnly, only
     its sound, starting where asked. Resolves to { blob, from, to }: from is
     where the part starts (with pictures, a keyframe). */
  async function trim(opened, start, end, options = {}) {
    const movie = options.soundOnly ? soundOnly(opened.movie) : opened.movie;
    if (movie.kind === 'webm') {
      const choice = chooseWebm(movie, start, end);
      return { blob: await writeWebm(movie, choice), from: choice.from, to: choice.to };
    }
    const choice = chooseMp4(movie, start, end);
    return { blob: await writeMp4(movie, choice), from: choice.from, to: choice.to };
  }

  /* The times of the picture track's keyframes, sorted, or null for a file
     without pictures (sound alone is cut exactly where asked). */
  function keyframes(opened) {
    const { movie } = opened;
    const times = [];
    if (movie.kind === 'webm') {
      const video = movie.tracks.find((track) => track.type === 1);
      if (!video) return null;
      for (const block of movie.blocks) if (block.track === video.number && block.key) times.push(seconds(movie, block.time));
    } else {
      const video = movie.tracks.find((track) => track.handler === 'vide');
      if (!video) return null;
      for (let index = 0; index < video.samples.count; index += 1) if (video.samples.sync[index]) times.push(showTime(video, index));
    }
    return times.sort((a, b) => a - b);
  }


  /* ---------- Describing a file (the Video Inspector) ---------- */

  const hex = (value, digits = 2) => value.toString(16).toUpperCase().padStart(digits, '0');
  const AVC_PROFILES = { 66: 'Baseline', 77: 'Main', 88: 'Extended', 100: 'High', 110: 'High 10', 122: 'High 4:2:2', 244: 'High 4:4:4' };
  const HEVC_PROFILES = { 1: 'Main', 2: 'Main 10', 3: 'Main Still Picture', 4: 'Range Extensions' };
  const AV1_PROFILES = ['Main', 'High', 'Professional'];
  const AAC_TYPES = { 1: 'AAC Main', 2: 'AAC-LC', 3: 'AAC SSR', 4: 'AAC LTP', 5: 'HE-AAC', 29: 'HE-AAC v2', 23: 'AAC-LD', 39: 'AAC-ELD' };

  // H.264 from its decoder configuration (avcC): name, codec string, profile and level.
  function avcInfo(bytes, start, prefix = 'avc1') {
    const profile = bytes[start + 1];
    const constraints = bytes[start + 2];
    const level = bytes[start + 3];
    const name = profile === 66 && constraints & 0x40 ? 'Constrained Baseline' : AVC_PROFILES[profile] || String(profile);
    return { codec: 'H.264 (AVC)', codecString: `${prefix}.${hex(profile)}${hex(constraints)}${hex(level)}`, profile: name, level: String(level / 10) };
  }

  // HEVC from its decoder configuration (hvcC), with the codec string of ISO/IEC 14496-15 annex E.
  function hevcInfo(bytes, start, prefix = 'hvc1') {
    const first = bytes[start + 1];
    const space = ['', 'A', 'B', 'C'][first >> 6];
    const tier = first & 0x20 ? 'H' : 'L';
    const profile = first & 0x1f;
    let compatible = u32(bytes, start + 2);
    let reversed = 0;
    for (let bit = 0; bit < 32; bit += 1) { reversed = (reversed * 2) + (compatible & 1); compatible >>>= 1; }
    const level = bytes[start + 12];
    const constraints = Array.from(bytes.subarray(start + 6, start + 12));
    while (constraints.length && !constraints[constraints.length - 1]) constraints.pop();
    const codecString = [prefix, `${space}${profile}`, reversed.toString(16).toUpperCase(), `${tier}${level}`, ...constraints.map((value) => hex(value))].join('.');
    return { codec: 'HEVC (H.265)', codecString, profile: `${HEVC_PROFILES[profile] || profile}${tier === 'H' ? ' (High tier)' : ''}`, level: String(Math.round(level / 3) / 10) };
  }

  // AV1 from its configuration (av1C).
  function av1Info(bytes, start) {
    const profile = bytes[start + 1] >> 5;
    const level = bytes[start + 1] & 0x1f;
    const tier = bytes[start + 2] & 0x80 ? 'H' : 'M';
    const depth = bytes[start + 2] & 0x40 ? (bytes[start + 2] & 0x20 ? 12 : 10) : 8;
    return { codec: 'AV1', codecString: `av01.${profile}.${String(level).padStart(2, '0')}${tier}.${String(depth).padStart(2, '0')}`, profile: `${AV1_PROFILES[profile] || profile}${tier === 'H' ? ' (High tier)' : ''}`, level: level === 31 ? 'max' : `${2 + (level >> 2)}.${level & 3}`, bitDepth: depth };
  }

  // The audio object type in an AAC AudioSpecificConfig.
  function aacType(bytes, start, end) {
    if (end - start < 1) return 2;
    const type = bytes[start] >> 3;
    return type === 31 && end - start > 1 ? 32 + (((bytes[start] & 7) << 3) | (bytes[start + 1] >> 5)) : type;
  }

  // An MPEG-4 descriptor's tag, start and end in an esds box.
  function descriptor(bytes, at, end) {
    if (at + 2 > end) return null;
    let size = 0;
    let position = at + 1;
    for (let count = 0; count < 4 && position < end; count += 1) {
      const byte = bytes[position++];
      size = (size << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) break;
    }
    return { tag: bytes[at], start: position, end: Math.min(position + size, end) };
  }

  // MP4 audio from its elementary stream descriptor (esds): AAC or MP3.
  function esdsInfo(bytes, box) {
    const es = descriptor(bytes, box.start + 4, box.end);
    if (!es || es.tag !== 3) return null;
    const flags = bytes[es.start + 2];
    // After ES_ID and flags: a stream it depends on (0x80), a URL (0x40), an OCR stream (0x20).
    let at = es.start + 3;
    if (flags & 0x80) at += 2;
    if (flags & 0x40) at += 1 + bytes[at];
    if (flags & 0x20) at += 2;
    const config = descriptor(bytes, at, es.end);
    if (!config || config.tag !== 4) return null;
    const object = bytes[config.start];
    if (object === 0x6b || object === 0x69) return { codec: 'MP3', codecString: `mp4a.${hex(object)}` };
    if (object !== 0x40 && object !== 0x67 && object !== 0x66) return { codec: `MPEG-4 audio (type ${hex(object)})`, codecString: `mp4a.${hex(object)}` };
    at = config.start + 13;
    const specific = descriptor(bytes, at, config.end);
    const type = specific && specific.tag === 5 ? aacType(bytes, specific.start, specific.end) : 2;
    return { codec: 'AAC', codecString: `mp4a.40.${type}`, profile: AAC_TYPES[type] || String(type) };
  }

  const SAMPLE_ENTRIES = { 'Opus': ['Opus', 'opus'], 'fLaC': ['FLAC', 'flac'], 'ac-3': ['AC-3 (Dolby Digital)', 'ac-3'], 'ec-3': ['E-AC-3 (Dolby Digital Plus)', 'ec-3'], 'alac': ['ALAC', 'alac'], '.mp3': ['MP3', 'mp3'], 'lpcm': ['PCM', 'lpcm'], 'sowt': ['PCM', 'sowt'], 'twos': ['PCM', 'twos'], 'apch': ['Apple ProRes 422 HQ', 'apch'], 'apcn': ['Apple ProRes 422', 'apcn'], 'apcs': ['Apple ProRes 422 LT', 'apcs'], 'apco': ['Apple ProRes 422 Proxy', 'apco'], 'ap4h': ['Apple ProRes 4444', 'ap4h'], 'mp4v': ['MPEG-4 Part 2', 'mp4v'], 'jpeg': ['Motion JPEG', 'jpeg'], 'vp08': ['VP8', 'vp08'] };

  // Where the boxes of a sound entry start: QuickTime sound descriptions of version 1 and 2 are longer.
  const soundBoxesFrom = (bytes, entry) => ({ 1: 44, 2: 64 }[u16(bytes, entry.start + 8)] || 28);

  // A sample entry's codec: from its configuration box when it has one, else its four letters.
  function entryCodec(bytes, entry, childrenFrom) {
    const inside = boxes(bytes, childrenFrom, entry.end);
    const find = (kind) => inside.find((item) => item.kind === kind);
    const format = entry.kind;
    if ((format === 'avc1' || format === 'avc3') && find('avcC')) return avcInfo(bytes, find('avcC').start, format);
    if ((format === 'hvc1' || format === 'hev1') && find('hvcC')) return hevcInfo(bytes, find('hvcC').start, format);
    if (format === 'av01' && find('av1C')) return av1Info(bytes, find('av1C').start);
    if (format === 'vp09' && find('vpcC')) {
      const at = find('vpcC').start + 4;
      const depth = bytes[at + 2] >> 4;
      return { codec: 'VP9', codecString: `vp09.${String(bytes[at]).padStart(2, '0')}.${String(bytes[at + 1]).padStart(2, '0')}.${String(depth).padStart(2, '0')}`, profile: String(bytes[at]), level: String(bytes[at + 1] / 10), bitDepth: depth };
    }
    if (format === 'mp4a' && find('esds')) return esdsInfo(bytes, find('esds')) || { codec: 'MPEG-4 audio', codecString: 'mp4a' };
    if (format === 'mp4a' && find('wave')) {
      const esds = boxes(bytes, find('wave').start, find('wave').end).find((item) => item.kind === 'esds');
      if (esds) return esdsInfo(bytes, esds) || { codec: 'AAC', codecString: 'mp4a.40.2' };
    }
    const known = SAMPLE_ENTRIES[format];
    return known ? { codec: known[0], codecString: known[1] } : { codec: format.trim() || '?', codecString: format };
  }

  // The most common of some numbers (the usual frame length; a few odd frames do not change it).
  function usual(values) {
    const counts = new Map();
    let best = 0;
    let bestCount = 0;
    for (const value of values) {
      const count = (counts.get(value) || 0) + 1;
      counts.set(value, count);
      if (count > bestCount) { best = value; bestCount = count; }
    }
    return best;
  }

  // Seconds between keyframes: how many, on average and at most.
  function keyframeGaps(times, duration) {
    if (!times.length) return { count: 0, averageGap: null, longestGap: null };
    let longest = 0;
    for (let index = 1; index < times.length; index += 1) longest = Math.max(longest, times[index] - times[index - 1]);
    longest = Math.max(longest, duration - times[times.length - 1]);
    return { count: times.length, averageGap: duration / times.length, longestGap: longest };
  }

  // A packed ISO 639-2/T language code (mdhd), or null for none or "und".
  function packedLanguage(value) {
    const code = String.fromCharCode(((value >> 10) & 31) + 0x60, ((value >> 5) & 31) + 0x60, (value & 31) + 0x60);
    return /^[a-z]{3}$/.test(code) && code !== 'und' ? code : null;
  }

  function describeMp4Track(movie, track) {
    const { moov, samples } = { moov: movie.moov, samples: track.samples };
    const stsd = child(moov, track.stbl, 'stsd');
    const entry = stsd && boxes(moov, stsd.start + 8, stsd.end)[0];
    let ticks = 0;
    let bytes = 0;
    let reordered = false;
    for (let index = 0; index < samples.count; index += 1) {
      ticks += samples.duration[index];
      bytes += samples.size[index];
      if (samples.cto[index] !== samples.cto[0]) reordered = true;
    }
    const duration = ticks / track.timescale;
    const mdhdVersion = moov[track.mdhd.start];
    const info = {
      kind: track.handler === 'vide' ? 'video' : 'audio',
      id: track.id,
      duration,
      frames: samples.count,
      bytes,
      bitrate: duration ? (bytes * 8) / duration : null,
      language: packedLanguage(u16(moov, track.mdhd.start + (mdhdVersion === 1 ? 32 : 20)))
    };
    if (!entry) return { ...info, codec: '?', codecString: '' };
    if (info.kind === 'video') {
      const tkhdVersion = moov[track.tkhd.start];
      const matrix = track.tkhd.start + (tkhdVersion === 1 ? 52 : 40);
      const a = i32(moov, matrix) / 65536;
      const b = i32(moov, matrix + 4) / 65536;
      const rotation = (Math.round((Math.atan2(b, a) * 180) / Math.PI) + 360) % 360;
      const times = [];
      for (let index = 0; index < samples.count; index += 1) if (samples.sync[index]) times.push(showTime(track, index));
      times.sort((x, y) => x - y);
      return {
        ...info,
        ...entryCodec(moov, entry, entry.start + 78),
        width: u16(moov, entry.start + 24),
        height: u16(moov, entry.start + 26),
        rotation,
        frameRate: (() => { const frame = usual(samples.duration.subarray ? samples.duration.subarray(0, samples.count) : samples.duration.slice(0, samples.count)); return frame ? track.timescale / frame : null; })(),
        reordered,
        keyframes: keyframeGaps(times, duration)
      };
    }
    // Sound: QuickTime sound descriptions of version 1 and 2 are longer.
    const version = u16(moov, entry.start + 8);
    const childrenFrom = entry.start + soundBoxesFrom(moov, entry);
    const channels = version === 2 ? u32(moov, entry.start + 40) : u16(moov, entry.start + 16);
    let sampleRate = version === 2 ? new DataView(moov.buffer, moov.byteOffset + entry.start + 32, 8).getFloat64(0) : u32(moov, entry.start + 24) / 65536;
    if (!sampleRate) sampleRate = track.timescale;
    return { ...info, ...entryCodec(moov, entry, childrenFrom), channels, sampleRate: Math.round(sampleRate) };
  }

  const MATROSKA_CODECS = {
    'V_MPEG4/ISO/AVC': 'H.264 (AVC)', 'V_MPEGH/ISO/HEVC': 'HEVC (H.265)', V_AV1: 'AV1', V_VP8: 'VP8', V_VP9: 'VP9', V_THEORA: 'Theora', 'V_MPEG4/ISO/ASP': 'MPEG-4 Part 2', V_MPEG2: 'MPEG-2', V_MJPEG: 'Motion JPEG', 'V_MS/VFW/FOURCC': 'Video for Windows',
    A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_AAC: 'AAC', 'A_MPEG/L3': 'MP3', 'A_MPEG/L2': 'MP2', A_FLAC: 'FLAC', A_AC3: 'AC-3 (Dolby Digital)', A_EAC3: 'E-AC-3 (Dolby Digital Plus)', A_DTS: 'DTS', A_TRUEHD: 'Dolby TrueHD', 'A_PCM/INT/LIT': 'PCM', 'A_PCM/FLOAT/IEEE': 'PCM (float)', A_ALAC: 'ALAC',
    'S_TEXT/UTF8': 'SubRip text', 'S_TEXT/ASS': 'ASS', 'S_TEXT/SSA': 'SSA', 'S_TEXT/WEBVTT': 'WebVTT', S_VOBSUB: 'VobSub', 'S_HDMV/PGS': 'PGS'
  };
  const MATROSKA_STRINGS = { V_VP8: 'vp8', V_VP9: 'vp9', A_OPUS: 'opus', A_VORBIS: 'vorbis', A_FLAC: 'flac', 'A_MPEG/L3': 'mp3', A_AC3: 'ac-3', A_EAC3: 'ec-3' };
  const TRACK_TYPES = { 1: 'video', 2: 'audio', 3: 'complex', 16: 'logo', 17: 'subtitles', 18: 'buttons', 32: 'control', 33: 'metadata' };
  const MKV = { CODEC: 0x86, PRIVATE: 0x63a2, LANGUAGE: 0x22b59c, BCP47: 0x22b59d, NAME: 0x536e, VIDEO: 0xe0, AUDIO: 0xe1, WIDTH: 0xb0, HEIGHT: 0xba, RATE: 0xb5, CHANNELS: 0x9f, DEPTH: 0x6264, ENCODINGS: 0x6d80, DATE: 0x4461, WRITING: 0x5741, MUXING: 0x4d80, DOCTYPE: 0x4282 };

  function describeWebm(movie) {
    const { bytes } = movie.tracksElement;
    const text = (data, item) => new TextDecoder().decode(data.subarray(item.start, item.end)).replace(/\0+$/, '');
    const number = (data, item) => (item.end - item.start === 4 || item.end - item.start === 8 ? new DataView(data.buffer, data.byteOffset + item.start, item.end - item.start)[item.end - item.start === 4 ? 'getFloat32' : 'getFloat64'](0) : uint(data, item));
    const duration = webmDuration(movie);
    const tracks = elements(bytes, movie.tracksElement.start, movie.tracksElement.end).filter((entry) => entry.id === EBML.ENTRY).map((entry) => {
      const fields = elements(bytes, entry.start, entry.end);
      const field = (id, list = fields) => list.find((item) => item.id === id);
      const value = (id) => (field(id) ? uint(bytes, field(id)) : 0);
      const codecId = field(MKV.CODEC) ? text(bytes, field(MKV.CODEC)) : '';
      const kind = TRACK_TYPES[value(EBML.TYPE)] || 'other';
      const trackNumber = value(EBML.NUMBER);
      const language = field(MKV.BCP47) ? text(bytes, field(MKV.BCP47)) : field(MKV.LANGUAGE) ? text(bytes, field(MKV.LANGUAGE)) : null;
      const info = { kind, id: trackNumber, codec: MATROSKA_CODECS[codecId] || codecId || '?', codecId, codecString: MATROSKA_STRINGS[codecId] || '', language: language && language !== 'und' ? language : null };
      if (field(MKV.NAME)) info.name = text(bytes, field(MKV.NAME));
      if (field(MKV.ENCODINGS)) info.compressed = true;
      const privateData = field(MKV.PRIVATE);
      if (privateData) {
        if (codecId === 'V_MPEG4/ISO/AVC') Object.assign(info, avcInfo(bytes, privateData.start));
        else if (codecId === 'V_MPEGH/ISO/HEVC') Object.assign(info, hevcInfo(bytes, privateData.start));
        else if (codecId === 'V_AV1') Object.assign(info, av1Info(bytes, privateData.start));
        else if (codecId.startsWith('A_AAC')) { const type = aacType(bytes, privateData.start, privateData.end); Object.assign(info, { codecString: `mp4a.40.${type}`, profile: AAC_TYPES[type] || String(type) }); }
      }
      if (codecId.startsWith('A_AAC/')) Object.assign(info, { codec: 'AAC', codecString: info.codecString || 'mp4a.40.2' });
      const own = movie.blocks.filter((block) => block.track === trackNumber);
      if (own.length) {
        let size = 0;
        for (const block of own) size += block.end - block.timeAt - 3;
        Object.assign(info, { duration, frames: own.length, bytes: size, bitrate: duration ? (size * 8) / duration : null });
      }
      const video = field(MKV.VIDEO);
      if (video) {
        const inside = elements(bytes, video.start, video.end);
        const frame = value(EBML.DEFAULT_DURATION);
        const keys = own.filter((block) => block.key).map((block) => seconds(movie, block.time)).sort((a, b) => a - b);
        Object.assign(info, {
          width: field(MKV.WIDTH, inside) ? uint(bytes, field(MKV.WIDTH, inside)) : null,
          height: field(MKV.HEIGHT, inside) ? uint(bytes, field(MKV.HEIGHT, inside)) : null,
          frameRate: frame ? 1e9 / frame : (() => { const gap = usual(own.slice(1).map((block, index) => block.time - own[index].time).filter((value) => value > 0)); return gap ? 1e9 / (gap * movie.scale) : null; })(),
          keyframes: keyframeGaps(keys, duration)
        });
      }
      const audio = field(MKV.AUDIO);
      if (audio) {
        const inside = elements(bytes, audio.start, audio.end);
        if (field(MKV.RATE, inside)) info.sampleRate = Math.round(number(bytes, field(MKV.RATE, inside)));
        info.channels = field(MKV.CHANNELS, inside) ? uint(bytes, field(MKV.CHANNELS, inside)) : 1;
        // Bit depth means something only for uncompressed and lossless sound.
        if (field(MKV.DEPTH, inside) && /^A_(PCM|FLAC|ALAC)/.test(codecId)) info.bitDepth = uint(bytes, field(MKV.DEPTH, inside));
      }
      return info;
    });
    const infoFields = elements(movie.info.bytes, movie.info.start, movie.info.end);
    const infoText = (id) => { const found = infoFields.find((item) => item.id === id); return found ? text(movie.info.bytes, found) : null; };
    const date = infoFields.find((item) => item.id === MKV.DATE);
    // DateUTC counts nanoseconds from the start of 2001 (UTC), as a signed 8-byte number.
    const created = date && date.end - date.start === 8 ? new Date(Date.UTC(2001, 0, 1) + Number(new DataView(movie.info.bytes.buffer, movie.info.bytes.byteOffset + date.start, 8).getBigInt64(0) / 1000000n)) : null;
    const docTypeAt = elements(movie.headerBytes, 0, movie.headerBytes.length)[0];
    const docTypeField = docTypeAt && elements(movie.headerBytes, docTypeAt.start, docTypeAt.end).find((item) => item.id === MKV.DOCTYPE);
    const docType = docTypeField ? text(movie.headerBytes, docTypeField) : 'matroska';
    return { container: docType === 'webm' ? 'WebM' : 'Matroska', brand: docType, duration, created, writingApp: infoText(MKV.WRITING), muxingApp: infoText(MKV.MUXING), tracks };
  }

  /* What a file holds: its container, length, size and bit rate, and for
     each track its codec (with the codec string browsers use), size, frame
     rate, rotation, keyframes, sample rate, channels and language. */
  function describe(opened) {
    const { movie } = opened;
    let out;
    if (movie.kind === 'webm') out = describeWebm(movie);
    else {
      const major = movie.ftyp ? kindAt(movie.ftyp, 8) : null;
      const version = movie.moov[movie.mvhd.start];
      const stamp = version === 1 ? u64(movie.moov, movie.mvhd.start + 4) : u32(movie.moov, movie.mvhd.start + 4);
      // MP4 times count seconds from the start of 1904 (UTC).
      const created = stamp ? new Date(Date.UTC(1904, 0, 1) + stamp * 1000) : null;
      const tracks = movie.tracks.map((track) => describeMp4Track(movie, track));
      for (const handler of movie.others) tracks.push({ kind: { text: 'subtitles', sbtl: 'subtitles', subt: 'subtitles', clcp: 'captions', tmcd: 'timecode', meta: 'metadata', hint: 'hint' }[handler] || 'other', codec: handler, codecString: '' });
      out = { container: major === 'qt  ' ? 'QuickTime (MOV)' : 'MP4', brand: major, duration: opened.duration, created: created && created.getUTCFullYear() > 1970 ? created : null, fastStart: movie.fastStart, fragmented: movie.fragmented, tracks };
    }
    out.size = movie.file.size;
    out.duration = opened.duration;
    out.bitrate = opened.duration ? (movie.file.size * 8) / opened.duration : null;
    const strings = out.tracks.filter((track) => (track.kind === 'video' || track.kind === 'audio') && track.codecString).map((track) => track.codecString);
    const hasVideo = out.tracks.some((track) => track.kind === 'video');
    const base = movie.kind === 'webm' ? (out.brand === 'webm' ? 'webm' : 'x-matroska') : 'mp4';
    out.mimeType = `${hasVideo ? 'video' : 'audio'}/${base}${strings.length ? `; codecs="${strings.join(', ')}"` : ''}`;
    return out;
  }

  /* ---------- Converting to MP4 (the Video to MP4 tool) ---------- */

  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  // VP9 levels by the most pixels a second and in a picture (VP9 bitstream spec, annex A).
  const VP9_LEVELS = [[10, 829440, 36864], [11, 2764800, 73728], [20, 4608000, 122880], [21, 9216000, 245760], [30, 20736000, 552960], [31, 36864000, 983040], [40, 83558400, 2228224], [41, 160432128, 2228224], [50, 311951360, 8912896], [51, 588251136, 8912896], [52, 1176502272, 8912896], [60, 1176502272, 35651584], [61, 2353004544, 35651584], [62, 4706009088, 35651584]];

  const be16 = (value) => Uint8Array.of((value >>> 8) & 255, value & 255);
  // An MPEG-4 descriptor: tag, size (one byte, or four with the high bit set), body.
  function descriptorBytes(tag, body) {
    const size = body.length < 128 ? Uint8Array.of(body.length) : Uint8Array.of(0x80 | (body.length >>> 21), 0x80 | ((body.length >>> 14) & 127), 0x80 | ((body.length >>> 7) & 127), body.length & 127);
    return concat([Uint8Array.of(tag), size, body]);
  }
  // An esds box for an audio stream: MPEG-4 audio (0x40) with its AudioSpecificConfig, or MP3 (0x6B).
  function esdsBox(objectType, config) {
    const decoder = descriptorBytes(4, concat([Uint8Array.of(objectType, 0x15, 0, 0, 0), be32(0), be32(0), ...(config ? [descriptorBytes(5, config)] : [])]));
    return fullBox('esds', 0, 0, descriptorBytes(3, concat([be16(0), Uint8Array.of(0), decoder, descriptorBytes(6, Uint8Array.of(2))])));
  }

  // An AudioSpecificConfig for AAC stored without one (old Matroska codec IDs).
  function aacConfig(codecId, rate, channels) {
    const type = /MAIN/.test(codecId) ? 1 : /SSR/.test(codecId) ? 3 : /LTP/.test(codecId) ? 4 : 2;
    const index = AAC_RATES.indexOf(rate);
    if (index === -1) return Uint8Array.of((type << 3) | 7, 0x80 | (rate >>> 17), (rate >>> 9) & 255, (rate >>> 1) & 255, ((rate & 1) << 7) | (channels << 3));
    return Uint8Array.of((type << 3) | (index >> 1), ((index & 1) << 7) | (channels << 3));
  }

  // The sampling rate an AudioSpecificConfig gives: AAC frames are 1024 samples at that rate.
  function aacRate(config) {
    const index = ((config[0] & 7) << 1) | (config[1] >> 7);
    if (index === 15 && config.length >= 5) return ((config[1] & 127) << 17) | (config[2] << 9) | (config[3] << 1) | (config[4] >> 7);
    return AAC_RATES[index] || 0;
  }

  // dOps (Opus in MP4) from Matroska's OpusHead: the same fields, little-endian turned big-endian.
  function opusBox(head) {
    if (head.length < 19 || String.fromCharCode(...head.subarray(0, 8)) !== 'OpusHead') return null;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const family = head[18];
    const out = [Uint8Array.of(0, head[9]), be16(view.getUint16(10, true)), be32(view.getUint32(12, true)), be16(view.getUint16(16, true) & 0xffff), Uint8Array.of(family)];
    if (family !== 0) out.push(head.subarray(19, 21 + head[9]));
    return { box: box('dOps', ...out), channels: head[9], preSkip: view.getUint16(10, true) };
  }

  // VP9's profile, bit depth and chroma from the uncompressed header of a keyframe.
  function vp9Header(bytes) {
    let bit = 0;
    const read = (count) => { let value = 0; for (let index = 0; index < count; index += 1, bit += 1) value = (value << 1) | ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1); return value; };
    if (read(2) !== 2) return null;
    const low = read(1);
    const profile = (read(1) << 1) | low;
    if (profile === 3) read(1);
    if (read(1)) return null;
    if (read(1) !== 0) return null;
    read(2);
    if (read(24) !== 0x498342) return null;
    const depth = profile >= 2 ? (read(1) ? 12 : 10) : 8;
    const space = read(3);
    let range = 0;
    let chroma = 1;
    if (space !== 7) {
      range = read(1);
      if (profile === 1 || profile === 3) { const x = read(1); const y = read(1); chroma = x && y ? 1 : x ? 2 : 3; }
    } else {
      range = 1;
      chroma = 3;
    }
    return { profile, depth, range, chroma };
  }

  // Samples of audio in an MP3 frame, and its rate, from the frame header.
  function mp3Frame(bytes) {
    for (let at = 0; at + 4 <= bytes.length; at += 1) {
      if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) continue;
      const version = (bytes[at + 1] >> 3) & 3;
      const layer = (bytes[at + 1] >> 1) & 3;
      const rates = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }[version];
      const rate = rates && rates[(bytes[at + 2] >> 2) & 3];
      if (!rate || !layer) continue;
      return { rate, samples: layer === 3 ? 384 : layer === 2 || version === 3 ? 1152 : 576 };
    }
    return null;
  }

  /* Samples at 48 kHz in an Opus packet, from its first bytes (RFC 6716,
     section 3.1): the frame length its configuration gives, times the
     number of frames. */
  function opusSamples(bytes) {
    if (!bytes.length) return 0;
    const config = bytes[0] >> 3;
    const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
    const code = bytes[0] & 3;
    const frames = code === 0 ? 1 : code < 3 ? 2 : bytes.length > 1 ? bytes[1] & 63 : 0;
    return frame * frames;
  }

  // The sizes of the frames in a laced block (Xiph, fixed or EBML lacing), and where they start.
  function laceSizes(bytes, lacing, total) {
    const count = bytes[0] + 1;
    let at = 1;
    const sizes = [];
    if (lacing === 2) {
      const each = Math.floor((total - 1) / count);
      for (let index = 0; index < count; index += 1) sizes.push(each);
      return { sizes, header: 1 };
    }
    if (lacing === 1) {
      for (let index = 0; index < count - 1; index += 1) {
        let size = 0;
        let byte;
        do { byte = bytes[at++]; size += byte; } while (byte === 255);
        sizes.push(size);
      }
    } else {
      const first = vint(bytes, at, false);
      sizes.push(first.value);
      at += first.length;
      for (let index = 1; index < count - 1; index += 1) {
        const difference = vint(bytes, at, false);
        const bias = 2 ** (7 * difference.length - 1) - 1;
        sizes.push(sizes[index - 1] + difference.value - bias);
        at += difference.length;
      }
    }
    sizes.push(total - at - sizes.reduce((sum, size) => sum + size, 0));
    return { sizes, header: at };
  }

  /* H.264 written as a byte stream (Annex B: NAL units after 00 00 01 or
     00 00 00 01 start codes), as Chrome records it into WebM and Matroska,
     with no decoder configuration. MP4 wants each NAL unit after its
     length instead, and an avcC box made from the SPS and PPS units. */
  const isAnnexB = (bytes) => bytes.length > 4 && bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || (bytes[2] === 0 && bytes[3] === 1));

  function nalUnits(bytes) {
    const units = [];
    let start = -1;
    for (let at = 0; at + 2 < bytes.length; at += 1) {
      if (bytes[at] === 0 && bytes[at + 1] === 0 && bytes[at + 2] === 1) {
        if (start !== -1) units.push(bytes.subarray(start, at > 0 && bytes[at - 1] === 0 ? at - 1 : at));
        start = at + 3;
        at += 2;
      }
    }
    if (start !== -1) units.push(bytes.subarray(start));
    // A unit's trailing zero bytes belong to the next start code.
    return units.map((unit) => { let end = unit.length; while (end > 0 && unit[end - 1] === 0) end -= 1; return unit.subarray(0, end); }).filter((unit) => unit.length);
  }

  function lengthPrefixed(bytes) {
    const units = nalUnits(bytes);
    const out = new Uint8Array(units.reduce((sum, unit) => sum + 4 + unit.length, 0));
    const view = new DataView(out.buffer);
    let at = 0;
    for (const unit of units) { view.setUint32(at, unit.length); out.set(unit, at + 4); at += 4 + unit.length; }
    return out;
  }

  function avcConfig(bytes) {
    const units = nalUnits(bytes);
    const sps = units.filter((unit) => (unit[0] & 31) === 7);
    const pps = units.filter((unit) => (unit[0] & 31) === 8);
    if (!sps.length || !pps.length || sps[0].length < 4) return null;
    return concat([Uint8Array.of(1, sps[0][1], sps[0][2], sps[0][3], 0xff, 0xe0 | sps.length), ...sps.flatMap((unit) => [be16(unit.length), unit]), Uint8Array.of(pps.length), ...pps.flatMap((unit) => [be16(unit.length), unit])]);
  }

  // The language of a Matroska track as MP4's packed ISO 639-2 code ('und' when unknown).
  function packLanguage(code) {
    const text = /^[a-z]{3}$/.test(code || '') ? code : 'und';
    return be16(((text.charCodeAt(0) - 0x60) << 10) | ((text.charCodeAt(1) - 0x60) << 5) | (text.charCodeAt(2) - 0x60));
  }

  // Whether an HEVC frame carries a VPS, SPS or PPS of its own (NAL types 32 to 34).
  function hevcParameterSetsIn(frame, hvcc) {
    const length = hvcc.length > 21 ? (hvcc[21] & 3) + 1 : 4;
    for (let at = 0; at + length < frame.length;) {
      let size = 0;
      for (let n = 0; n < length; n += 1) size = size * 256 + frame[at + n];
      const type = (frame[at + length] >> 1) & 0x3f;
      if (type >= 32 && type <= 34) return true;
      at += length + size;
    }
    return false;
  }

  // An hvcC whose VPS, SPS and PPS arrays are marked complete, as an hvc1 entry requires (ffmpeg does the same).
  function hevcComplete(hvcc) {
    const copy = hvcc.slice();
    for (let at = 23, array = 0; array < (copy[22] || 0) && at + 3 <= copy.length; array += 1) {
      const type = copy[at] & 0x3f;
      if (type >= 32 && type <= 34) copy[at] |= 0x80;
      const count = (copy[at + 1] << 8) | copy[at + 2];
      at += 3;
      for (let n = 0; n < count && at + 2 <= copy.length; n += 1) at += 2 + ((copy[at] << 8) | copy[at + 1]);
    }
    return copy;
  }

  const VIDEO_INTO_MP4 = { 'V_MPEG4/ISO/AVC': 'avc1', 'V_MPEGH/ISO/HEVC': 'hvc1', V_AV1: 'av01', V_VP9: 'vp09' };

  /* Plans each track of a WebM or Matroska file as an MP4 track: its
     sample entry, timescale and samples (where each lies in the file, how
     long it lasts, whether it is a keyframe). Tracks an MP4 cannot hold
     are left out and named in leftOut. */
  async function planWebm(movie) {
    const { bytes } = movie.tracksElement;
    const text = (item) => new TextDecoder().decode(bytes.subarray(item.start, item.end)).replace(/\0+$/, '');
    const float = (item) => (item.end - item.start === 4 ? new DataView(bytes.buffer, bytes.byteOffset + item.start, 4).getFloat32(0) : new DataView(bytes.buffer, bytes.byteOffset + item.start, 8).getFloat64(0));
    const plans = [];
    const leftOut = [];
    const entries = elements(bytes, movie.tracksElement.start, movie.tracksElement.end).filter((entry) => entry.id === EBML.ENTRY);
    for (const entry of entries) {
      const fields = elements(bytes, entry.start, entry.end);
      const field = (id, list = fields) => list.find((item) => item.id === id);
      const type = field(EBML.TYPE) ? uint(bytes, field(EBML.TYPE)) : 0;
      if (type !== 1 && type !== 2) continue;
      const number = uint(bytes, field(EBML.NUMBER));
      const codecId = field(MKV.CODEC) ? text(field(MKV.CODEC)) : '';
      const codecName = MATROSKA_CODECS[codecId] || codecId || '?';
      const privateField = field(MKV.PRIVATE);
      const codecPrivate = privateField ? bytes.slice(privateField.start, privateField.end) : null;
      const language = field(MKV.LANGUAGE) ? text(field(MKV.LANGUAGE)) : 'eng';
      const own = movie.blocks.filter((block) => block.track === number);
      if (!own.length) continue;
      // CodecDelay: nanoseconds of sound a decoder makes before the real start (AAC priming, Opus pre-skip).
      const codecDelay = field(0x56aa) ? uint(bytes, field(0x56aa)) : 0;
      if (field(MKV.ENCODINGS)) {
        if (type === 1) throw new VideoFileError('This file stores its frames compressed inside the container, which this tool cannot undo.');
        leftOut.push(codecName);
        continue;
      }
      if (type === 1) {
        const kind = VIDEO_INTO_MP4[codecId];
        let annexB = false;
        let avc = codecPrivate;
        if (kind === 'avc1' && !codecPrivate) {
          const key = own.find((block) => block.key) || own[0];
          const first = await read(movie.file, key.timeAt + 3, key.dataEnd);
          if (isAnnexB(first)) { avc = avcConfig(first); annexB = Boolean(avc); }
        }
        if (!kind || ((kind === 'hvc1' || kind === 'av01') && !codecPrivate) || (kind === 'avc1' && !avc)) {
          throw new VideoFileError('The picture of this video is {{codec}}, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.', { codec: codecName });
        }
        const video = field(MKV.VIDEO);
        const inside = video ? elements(bytes, video.start, video.end) : [];
        const width = field(MKV.WIDTH, inside) ? uint(bytes, field(MKV.WIDTH, inside)) : 0;
        const height = field(MKV.HEIGHT, inside) ? uint(bytes, field(MKV.HEIGHT, inside)) : 0;
        const displayWidth = field(0x54b0, inside) ? uint(bytes, field(0x54b0, inside)) : width;
        const displayHeight = field(0x54ba, inside) ? uint(bytes, field(0x54ba, inside)) : height;
        let config;
        let entryKind = kind;
        if (kind === 'avc1') config = box('avcC', avc);
        else if (kind === 'hvc1') {
          // hvc1 promises every parameter set in the hvcC, which players such as Safari need; frames that repeat them make it hev1.
          const key = own.find((block) => block.key) || own[0];
          const inBand = hevcParameterSetsIn(await read(movie.file, key.timeAt + 3, key.dataEnd), codecPrivate);
          entryKind = inBand ? 'hev1' : 'hvc1';
          config = box('hvcC', inBand ? codecPrivate : hevcComplete(codecPrivate));
        }
        else if (kind === 'av01') config = box('av1C', codecPrivate);
        else {
          const key = own.find((block) => block.key) || own[0];
          const header = vp9Header(await read(movie.file, key.timeAt + 3, Math.min(key.dataEnd, key.timeAt + 3 + 32))) || { profile: 0, depth: 8, range: 0, chroma: 1 };
          const fps = own.length > 1 ? own.length / Math.max(1e-3, seconds(movie, own[own.length - 1].time - own[0].time)) : 30;
          const level = (VP9_LEVELS.find(([, rate, size]) => width * height <= size && width * height * fps <= rate) || [62])[0];
          config = fullBox('vpcC', 1, 0, Uint8Array.of(header.profile, level, (header.depth << 4) | (header.chroma << 1) | header.range, 2, 2, 2, 0, 0));
        }
        const sampleEntry = box(entryKind, new Uint8Array(6), be16(1), new Uint8Array(16), be16(width), be16(height), be32(0x480000), be32(0x480000), be32(0), be16(1), new Uint8Array(32), be16(0x18), be16(0xffff), config);
        plans.push({ handler: 'vide', codec: codecName, entry: sampleEntry, timescale: Math.round(1e9 / movie.scale), blocks: own, width: displayWidth, height: displayHeight, language, annexB });
        continue;
      }
      const audio = field(MKV.AUDIO);
      const inside = audio ? elements(bytes, audio.start, audio.end) : [];
      let rate = field(MKV.RATE, inside) ? Math.round(float(field(MKV.RATE, inside))) : 8000;
      let channels = field(MKV.CHANNELS, inside) ? uint(bytes, field(MKV.CHANNELS, inside)) : 1;
      let config;
      let kind = 'mp4a';
      let frame;
      let timescale = rate;
      let preSkip = 0;
      if (codecId.startsWith('A_AAC')) {
        const asc = codecPrivate && codecPrivate.length >= 2 ? codecPrivate : aacConfig(codecId, rate, channels);
        timescale = aacRate(asc) || rate;
        frame = 1024;
        preSkip = Math.round((codecDelay * timescale) / 1e9);
        config = esdsBox(0x40, asc);
      } else if (codecId === 'A_MPEG/L3' || codecId === 'A_MPEG/L2') {
        const first = own[0];
        const head = mp3Frame(await read(movie.file, first.timeAt + 3, Math.min(first.dataEnd, first.timeAt + 3 + 600)));
        if (head) { timescale = head.rate; frame = head.samples; } else frame = 1152;
        preSkip = Math.round((codecDelay * timescale) / 1e9);
        config = esdsBox(codecId === 'A_MPEG/L3' ? 0x6b : 0x69, null);
      } else if (codecId === 'A_OPUS' && codecPrivate) {
        const opus = opusBox(codecPrivate);
        if (!opus) { leftOut.push(codecName); continue; }
        kind = 'Opus';
        timescale = 48000;
        rate = 48000;
        channels = opus.channels;
        preSkip = codecDelay ? Math.round((codecDelay * 48000) / 1e9) : opus.preSkip;
        config = opus.box;
      } else {
        leftOut.push(codecName);
        continue;
      }
      const sampleEntry = box(kind, new Uint8Array(6), be16(1), new Uint8Array(8), be16(channels), be16(16), be32(0), be32((Math.min(rate, 65535) * 65536) >>> 0), config);
      plans.push({ handler: 'soun', codec: codecName, entry: sampleEntry, timescale, blocks: own, frame, preSkip, language, opus: kind === 'Opus' });
    }
    return { plans, leftOut };
  }

  // Splits laced blocks into their frames, each a range of the file.
  async function framesOf(movie, plan) {
    const frames = [];
    for (const [blockIndex, block] of plan.blocks.entries()) {
      const start = block.timeAt + 3;
      if (!block.lacing) { frames.push({ block, blockIndex, offset: start, size: block.dataEnd - start, index: 0, count: 1 }); continue; }
      const head = await read(movie.file, start, Math.min(block.dataEnd, start + 4096));
      const { sizes, header } = laceSizes(head, block.lacing, block.dataEnd - start);
      let at = start + header;
      sizes.forEach((size, index) => { frames.push({ block, blockIndex, offset: at, size, index, count: sizes.length }); at += size; });
    }
    return frames;
  }

  /* The MP4 samples of a planned track: decode times rebuilt from the
     shown times (Matroska stores only those), so that frames shown out of
     order keep a composition offset, and sound timed by its frame length
     so that rounding to milliseconds adds no drift. */
  async function samplesOf(movie, plan) {
    const frames = await framesOf(movie, plan);
    const ticks = (time) => Math.round(seconds(movie, time) * plan.timescale);
    const count = frames.length;
    const size = new Uint32Array(count);
    const offset = new Float64Array(count);
    const duration = new Uint32Array(count);
    const cto = new Int32Array(count);
    const sync = new Uint8Array(count);
    frames.forEach((frame, index) => { size[index] = frame.size; offset[index] = frame.offset; sync[index] = frame.block.key ? 1 : 0; });
    // Byte-stream H.264 is rewritten with lengths, so its frames are read and kept in memory, 16 MB of the file at a time.
    let data = null;
    if (plan.annexB) {
      data = new Array(count);
      let windowStart = 0;
      let windowBytes = new Uint8Array(0);
      for (let index = 0; index < count; index += 1) {
        const from = frames[index].offset;
        const to = from + frames[index].size;
        if (from < windowStart || to > windowStart + windowBytes.length) {
          windowStart = from;
          windowBytes = await read(movie.file, from, Math.max(to, Math.min(movie.file.size, from + 16 * 1024 * 1024)));
        }
        const frame = windowBytes.subarray(from - windowStart, to - windowStart);
        data[index] = isAnnexB(frame) ? lengthPrefixed(frame) : frame.slice();
        size[index] = data[index].length;
      }
    }
    let first;
    if (plan.handler === 'vide') {
      const shown = frames.map((frame) => ticks(frame.block.time));
      const sorted = [...shown].sort((a, b) => a - b);
      let shift = 0;
      for (let index = 0; index < count; index += 1) shift = Math.max(shift, sorted[index] - shown[index]);
      const decode = sorted.map((value) => value - shift);
      for (let index = 0; index < count; index += 1) {
        cto[index] = shown[index] - decode[index];
        const next = index + 1 < count ? decode[index + 1] - decode[index] : 0;
        duration[index] = Math.max(0, next);
      }
      // The last frame lasts as long as the block says, or as the frame before it.
      const last = frames[count - 1].block;
      duration[count - 1] = last.duration ? ticks(last.duration) : count > 1 ? duration[count - 2] : plan.timescale / 30;
      // Showing ends when the frame shown last has been shown.
      first = { decode: decode[0], shown: sorted[0], end: sorted[count - 1] + duration[count - 1] };
    } else {
      sync.fill(1);
      // How many samples each packet makes: AAC and MP3 frames have a fixed length; an Opus packet says in its first byte.
      if (plan.opus) {
        let windowStart = 0;
        let windowBytes = new Uint8Array(0);
        for (let index = 0; index < count; index += 1) {
          const from = frames[index].offset;
          const to = from + Math.min(2, frames[index].size);
          if (from < windowStart || to > windowStart + windowBytes.length) {
            windowStart = from;
            windowBytes = await read(movie.file, from, Math.max(to, Math.min(movie.file.size, from + 4 * 1024 * 1024)));
          }
          duration[index] = opusSamples(windowBytes.subarray(from - windowStart, to - windowStart)) || 960;
        }
      } else duration.fill(plan.frame);
      /* A recorder may drop sound: where the next block starts clearly
         later than this one's packets end, the last packet lasts until then,
         so the sound after the gap stays in step with the picture. */
      for (let index = 0; index < count; index += 1) {
        const { blockIndex } = frames[index];
        const last = index + 1 === count || frames[index + 1].blockIndex !== blockIndex;
        const next = plan.blocks[blockIndex + 1];
        if (!last || !next) continue;
        let made = 0;
        for (let back = index; back >= 0 && frames[back].blockIndex === blockIndex; back -= 1) made += duration[back];
        const gap = ticks(next.time) - ticks(plan.blocks[blockIndex].time);
        if (gap - made > Math.max(made, plan.timescale / 20)) duration[index] += gap - made;
      }
      const start = ticks(plan.blocks[0].time);
      let total = 0;
      for (let index = 0; index < count; index += 1) total += duration[index];
      // Padding the last block says not to play is left out of the end.
      const padding = Math.max(0, Math.round((plan.blocks[plan.blocks.length - 1].discard * plan.timescale) / 1e9));
      first = { decode: start, shown: start, end: start + total - padding };
    }
    return { count, size, offset, duration, cto, sync, first, data };
  }

  /* Writes planned tracks as an MP4 with the index first: ftyp, moov, then
     the samples in the order they lie in the source file. */
  function writePlannedMp4(file, tracks, origin) {
    // Sound alone makes an M4A file.
    const soundOnly = tracks.every((track) => track.handler === 'soun');
    const order = [];
    tracks.forEach((track, trackIndex) => {
      for (let index = 0; index < track.samples.count; index += 1) order.push([track.samples.offset[index], trackIndex, index]);
    });
    order.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const chunks = tracks.map(() => []);
    // The data: ranges of the file ([from, to]), or frames rewritten in memory.
    const ranges = [];
    let position = 0;
    let current = null;
    for (const [offset, trackIndex, index] of order) {
      const { samples } = tracks[trackIndex];
      const length = samples.size[index];
      if (current && current.track === trackIndex && current.count < 1024) current.count += 1;
      else { current = { track: trackIndex, out: position, count: 1 }; chunks[trackIndex].push(current); }
      const range = ranges[ranges.length - 1];
      if (samples.data) ranges.push(samples.data[index]);
      else if (Array.isArray(range) && range[1] === offset) range[1] += length;
      else ranges.push([offset, offset + length]);
      position += length;
    }
    const dataSize = position;
    const movieScale = 1000;
    // Where each track starts showing, in the movie's time, and for how long.
    const timing = tracks.map((track) => {
      const { samples, timescale } = track;
      let total = 0;
      for (let index = 0; index < samples.count; index += 1) total += samples.duration[index];
      // Media time 0 is the first sample's decode time; showing starts later by the reorder delay, or Opus's pre-skip.
      const mediaTime = Math.max(0, samples.first.shown - samples.first.decode + (track.preSkip || 0));
      const shownLength = Math.max(0, samples.first.end - samples.first.shown - (track.preSkip || 0));
      const delay = Math.max(0, samples.first.shown / timescale - origin);
      return { total, mediaTime, shownLength, delay };
    });
    const movieLength = Math.max(...timing.map((time, index) => time.delay + time.shownLength / tracks[index].timescale));
    // Version 1 boxes, with 64-bit times, only where a length does not fit in 32 bits.
    const version = (value) => (value > 0xffffffff ? 1 : 0);
    const time = (wide64, value) => (wide64 ? be64(value) : be32(value));
    const matrix = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(be32);
    const build = (mdatStart, wide) => {
      const traks = tracks.map((track, trackIndex) => {
        const { samples, timescale } = track;
        const { total, mediaTime, shownLength, delay } = timing[trackIndex];
        const list = (column) => Array.from(column);
        const stts = runsOf(list(samples.duration));
        const parts = [
          fullBox('stsd', 0, 0, be32(1), track.entry),
          table('stts', 0, 8, stts.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, stts[index][0]); view.setUint32(at + 4, stts[index][1]); })
        ];
        if (samples.cto.some(Boolean)) {
          const ctts = runsOf(list(samples.cto));
          parts.push(table('ctts', 0, 8, ctts.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, ctts[index][0]); view.setInt32(at + 4, ctts[index][1]); }));
        }
        if (track.handler === 'vide' && samples.sync.some((value) => !value)) {
          const keys = [];
          samples.sync.forEach((value, index) => { if (value) keys.push(index + 1); });
          parts.push(table('stss', 0, 4, keys.length, new Uint8Array(0), (view, at, index) => view.setUint32(at, keys[index])));
        }
        const trackChunks = chunks[trackIndex];
        const stsc = [];
        trackChunks.forEach((chunk, index) => {
          const last = stsc[stsc.length - 1];
          if (!last || last.perChunk !== chunk.count) stsc.push({ first: index + 1, perChunk: chunk.count });
        });
        parts.push(table('stsc', 0, 12, stsc.length, new Uint8Array(0), (view, at, index) => { view.setUint32(at, stsc[index].first); view.setUint32(at + 4, stsc[index].perChunk); view.setUint32(at + 8, 1); }));
        parts.push(table('stsz', 0, 4, samples.count, new Uint8Array(4), (view, at, index) => view.setUint32(at, samples.size[index])));
        if (wide) parts.push(table('co64', 0, 8, trackChunks.length, new Uint8Array(0), (view, at, index) => { const value = mdatStart + trackChunks[index].out; view.setUint32(at, Math.floor(value / 2 ** 32)); view.setUint32(at + 4, value % 2 ** 32); }));
        else parts.push(table('stco', 0, 4, trackChunks.length, new Uint8Array(0), (view, at, index) => view.setUint32(at, mdatStart + trackChunks[index].out)));
        const shownMovie = Math.round((shownLength / timescale) * movieScale);
        const delayMovie = Math.round(delay * movieScale);
        const edits = [];
        if (delayMovie > 0) edits.push(concat([be32(delayMovie), be32(0xffffffff), Uint8Array.of(0, 1, 0, 0)]));
        edits.push(concat([be32(shownMovie), be32(mediaTime), Uint8Array.of(0, 1, 0, 0)]));
        const trackLength = delayMovie + shownMovie;
        const sound = track.handler === 'soun';
        const header = sound ? fullBox('smhd', 0, 0, new Uint8Array(4)) : fullBox('vmhd', 0, 1, new Uint8Array(8));
        const dinf = box('dinf', fullBox('dref', 0, 0, be32(1), fullBox('url ', 0, 1)));
        return box('trak',
          fullBox('tkhd', version(trackLength), 3, time(version(trackLength), 0), time(version(trackLength), 0), be32(trackIndex + 1), be32(0), time(version(trackLength), trackLength), new Uint8Array(8), be16(0), be16(sound ? 1 : 0), be16(sound ? 0x100 : 0), be16(0), ...matrix, be32((track.width || 0) * 65536), be32((track.height || 0) * 65536)),
          box('edts', fullBox('elst', 0, 0, be32(edits.length), ...edits)),
          box('mdia',
            fullBox('mdhd', version(total), 0, time(version(total), 0), time(version(total), 0), be32(timescale), time(version(total), total), packLanguage(track.language), be16(0)),
            fullBox('hdlr', 0, 0, be32(0), ascii(track.handler), new Uint8Array(12), ascii(sound ? 'SoundHandler\0' : 'VideoHandler\0')),
            box('minf', header, dinf, box('stbl', ...parts))));
      });
      const length = Math.round(movieLength * movieScale);
      const mvhd = fullBox('mvhd', version(length), 0, time(version(length), 0), time(version(length), 0), be32(movieScale), time(version(length), length), be32(0x10000), be16(0x100), new Uint8Array(10), ...matrix, new Uint8Array(24), be32(tracks.length + 1));
      return box('moov', mvhd, ...traks);
    };
    const ftyp = soundOnly ? box('ftyp', ascii('M4A '), be32(0), ascii('M4A isommp42')) : box('ftyp', ascii('isom'), be32(512), ascii('isomiso2mp41'));
    const bigData = dataSize + 16 > 0xffffffff;
    const mdatHeader = bigData ? concat([be32(1), ascii('mdat'), be64(dataSize + 16)]) : concat([be32(dataSize + 8), ascii('mdat')]);
    let moovBytes = build(0, false);
    const wide = ftyp.length + moovBytes.length + mdatHeader.length + dataSize > 0xffffffff;
    moovBytes = build(0, wide);
    moovBytes = build(ftyp.length + moovBytes.length + mdatHeader.length, wide);
    return pack([ftyp, moovBytes, mdatHeader, ...ranges.map((range) => (Array.isArray(range) ? file.slice(range[0], range[1]) : range))], soundOnly ? 'audio/mp4' : 'video/mp4');
  }

  // Sample entries an MP4 file holds and players read in one.
  const MP4_PICTURES = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09', 'mp4v', 'dvh1', 'dvhe', 'dva1', 'dvav']);
  const MP4_SOUNDS = new Set(['mp4a', 'Opus', 'fLaC', 'ac-3', 'ec-3', 'alac']);

  /* A sound entry as an MP4 writes it. A MOV's QuickTime sound description
     of version 1 or 2, with its configuration in a 'wave' box, becomes a
     version 0 entry with the configuration inside, as ffmpeg writes it;
     null for a codec an MP4 cannot hold. */
  function isoSoundEntry(bytes, entry) {
    if (!MP4_SOUNDS.has(entry.kind)) return null;
    const version = u16(bytes, entry.start + 8);
    const inside = boxes(bytes, entry.start + soundBoxesFrom(bytes, entry), entry.end);
    const wave = inside.find((item) => item.kind === 'wave');
    // In a 'wave': frma, an empty box named after the codec, the configuration and a terminator of zeros.
    const fromWave = wave ? boxes(bytes, wave.start, wave.end).filter((item) => item.kind !== 'frma' && item.kind !== entry.kind && item.kind !== '\0\0\0\0') : [];
    const config = [...inside.filter((item) => item.kind !== 'wave' && item.kind !== 'chan'), ...fromWave];
    if (entry.kind === 'mp4a' && !config.some((item) => item.kind === 'esds')) return null;
    if (version === 0 && !wave) return bytes.slice(entry.at, entry.end);
    const channels = version === 2 ? u32(bytes, entry.start + 40) : u16(bytes, entry.start + 16);
    const rate = version === 2 ? new DataView(bytes.buffer, bytes.byteOffset + entry.start + 32, 8).getFloat64(0) : u32(bytes, entry.start + 24) / 65536;
    return box(entry.kind, new Uint8Array(6), bytes.slice(entry.start + 6, entry.start + 8), new Uint8Array(8), be16(channels), be16(16), be32(0), be32((Math.round(Math.min(rate, 65535) * 65536)) >>> 0), ...config.map((item) => bytes.slice(item.at, item.end)));
  }

  /* The tracks of an MP4 or MOV that go into an MP4, each with the sample
     descriptions (stsd body) to write. A picture an MP4 cannot hold (ProRes,
     Motion JPEG...) is refused; such sound (PCM...) is left out and named. */
  function isoTracks(movie) {
    const { moov } = movie;
    const tracks = [];
    const descriptions = new Map();
    const leftOut = [];
    for (const track of movie.tracks) {
      const stsd = child(moov, track.stbl, 'stsd');
      const entries = stsd ? boxes(moov, stsd.start + 8, stsd.end) : [];
      const sound = track.handler === 'soun';
      const written = entries.map((entry) => (sound ? isoSoundEntry(moov, entry) : MP4_PICTURES.has(entry.kind) ? moov.slice(entry.at, entry.end) : null));
      if (entries.length && written.every(Boolean)) {
        tracks.push(track);
        descriptions.set(track, concat([moov.slice(stsd.start, stsd.start + 8), ...written]));
        continue;
      }
      const entry = entries[written.indexOf(null)];
      const codec = entry ? entryCodec(moov, entry, entry.start + (sound ? soundBoxesFrom(moov, entry) : 78)).codec : '?';
      if (!sound) throw new VideoFileError('The picture of this video is {{codec}}, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.', { codec });
      leftOut.push(codec);
    }
    return { tracks, descriptions, leftOut };
  }

  /* Turns an opened file into a plain MP4 with the index first, copying
     the frames and the sound as they are. Resolves to { blob, leftOut }:
     the codecs of sound tracks an MP4 cannot hold, left out. */
  async function toMp4(opened) {
    const { movie } = opened;
    if (movie.kind !== 'webm') {
      const { tracks, descriptions, leftOut } = isoTracks(movie);
      if (!tracks.length) throw new VideoFileError('This file has no picture or sound that an MP4 file can hold ({{codecs}}).', { codecs: leftOut.join(', ') });
      const kept = { ...movie, tracks, descriptions };
      const choice = chooseMp4(kept, 0, Infinity);
      // Without the source's ftyp the new file gets an isom one: a MOV or a fragmented MP4 becomes a plain MP4.
      const soundOnly = !tracks.some((track) => track.handler === 'vide');
      return { blob: await writeMp4({ ...kept, ftyp: null, soundOnly, file: movie.file.slice(0, movie.file.size, 'video/mp4') }, choice), leftOut };
    }
    const { plans, leftOut } = await planWebm(movie);
    if (!plans.length) throw new VideoFileError('This file has no picture or sound that an MP4 file can hold ({{codecs}}).', { codecs: leftOut.join(', ') });
    const tracks = [];
    for (const plan of plans) tracks.push({ ...plan, samples: await samplesOf(movie, plan) });
    // The movie starts when the first track does (Matroska times can start above 0, or below it).
    const origin = Math.min(...tracks.map((track) => track.samples.first.shown / track.timescale));
    return { blob: await writePlannedMp4(movie.file, tracks, Math.min(0, origin)), leftOut };
  }

  window.ToolkitVideoFile = Object.freeze({ open, trim, keyframes, hasSound, describe, toMp4, VideoFileError });
})();
