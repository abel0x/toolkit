/* Toolkit: assets/js/tools/video-trimmer.js
   Cuts a part out of a video without re-encoding it. The frames are copied
   as they are, so nothing loses quality and even long videos are cut in
   moments, but a cut can only start on a keyframe: the part starts at the
   keyframe before the chosen start, or the one after it. MP4 and MOV files
   (also the fragmented MP4 that browsers record) are written again as a
   plain MP4 with new sample tables; WebM and Matroska files get new
   clusters and cues. Files are read in parts and the frames are taken from
   them with File.slice, so a large video needs little memory. No upload,
   no library. */
(function initVideoTrimmer() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // A message for the person using the page; other errors mean a broken file.
  class TrimError extends Error {}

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
    if (!moovBox) throw new TrimError('This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.');
    const moov = await read(file, moovBox.at, moovBox.end);
    const root = { start: moovBox.start - moovBox.at, end: moov.length };
    const mvhd = child(moov, root, 'mvhd');
    if (!mvhd) throw new TrimError('This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.');
    const movieScale = u32(moov, mvhd.start + (moov[mvhd.start] === 1 ? 20 : 12)) || 1000;
    const defaults = new Map();
    for (const trex of children(moov, child(moov, root, 'mvex'), 'trex')) {
      defaults.set(u32(moov, trex.start + 4), {
        description: u32(moov, trex.start + 8), duration: u32(moov, trex.start + 12), size: u32(moov, trex.start + 16), flags: u32(moov, trex.start + 20)
      });
    }
    const tracks = new Map();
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
      if (handler !== 'vide' && handler !== 'soun') continue;
      const id = u32(moov, tkhd.start + (moov[tkhd.start] === 1 ? 20 : 12));
      const timescale = u32(moov, mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12));
      // The edit list says where presentation starts: empty edits delay it, the first real one names the media time shown at 0.
      let mediaTime = 0;
      let delay = 0;
      const elst = child(moov, child(moov, trak, 'edts'), 'elst');
      if (elst) {
        const version = moov[elst.start];
        for (let entry = 0, entries = u32(moov, elst.start + 4), at = elst.start + 8; entry < entries; entry += 1, at += version === 1 ? 20 : 12) {
          const duration = version === 1 ? u64(moov, at) : u32(moov, at);
          const time = version === 1 ? i64(moov, at + 8) : i32(moov, at + 4);
          if (time === -1) delay += duration / movieScale;
          else { mediaTime = time; break; }
        }
      }
      const samples = newSamples();
      tableSamples(moov, stbl, samples);
      tracks.set(id, { id, handler, timescale, mediaTime, delay, trak, tkhd, mdia, mdhd, hdlr, minf, stbl, samples });
    }
    if (!tracks.size) throw new TrimError('This file has no video or audio track to cut.');
    const fragmented = top.some((box) => box.kind === 'moof');
    for (const box of top) {
      if (box.kind !== 'moof') continue;
      fragmentSamples(await read(file, box.at, box.end), box.at, tracks, defaults);
    }
    const ftypBox = top.find((box) => box.kind === 'ftyp');
    const ftyp = ftypBox ? await read(file, ftypBox.at, ftypBox.end) : null;
    for (const track of tracks.values()) track.samples = finishSamples(track.samples, file.size);
    return { kind: 'mp4', file, moov, root, mvhd, movieScale, ftyp, fragmented, tracks: [...tracks.values()].filter((track) => track.samples.count) };
  }

  // Seconds at which a sample is shown, after the track's edit list.
  const showTime = (track, index) => (track.samples.dts[index] + track.samples.cto[index] - track.mediaTime) / track.timescale + track.delay;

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
      if (key === -1) throw new TrimError('The video has no keyframe to start from.');
      from = showTime(video, key);
      let last = -1;
      let shownEnd = from;
      for (let index = key; index < samples.count; index += 1) {
        const shown = showTime(video, index);
        if (shown < end - 1e-6) { last = index; shownEnd = Math.max(shownEnd, shown + samples.duration[index] / video.timescale); }
      }
      if (last === -1) throw new TrimError('No frame of the video falls in that part.');
      to = Math.min(end, shownEnd);
      picks.set(video, { first: key, last, skip: 0 });
    }
    for (const track of movie.tracks) {
      if (track === video) continue;
      const { samples } = track;
      let first = -1;
      let last = -1;
      for (let index = 0; index < samples.count; index += 1) {
        const shown = showTime(track, index);
        const ends = shown + samples.duration[index] / track.timescale;
        if (first === -1 && ends > from + 1e-6) first = index;
        if (shown < to - 1e-6) last = index;
      }
      if (first === -1 || last < first) continue;
      picks.set(track, { first, last, skip: Math.max(0, from - showTime(track, first)) });
    }
    if (!video) {
      if (!picks.size) throw new TrimError('No frame of the video falls in that part.');
      to = Math.min(end, Math.max(...[...picks].map(([track, pick]) => showTime(track, pick.last) + track.samples.duration[pick.last] / track.timescale)));
    }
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
          box('stsd', moov.slice(child(moov, track.stbl, 'stsd').start, child(moov, track.stbl, 'stsd').end)),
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
    const ftyp = movie.ftyp && !movie.fragmented ? movie.ftyp : box('ftyp', ascii('isom'), be32(512), ascii('isomiso2avc1mp41'));
    const bigData = dataSize + 16 > 0xffffffff;
    const mdatHeader = bigData ? concat([be32(1), ascii('mdat'), be64(dataSize + 16)]) : concat([be32(dataSize + 8), ascii('mdat')]);
    let moovBytes = build(0, false);
    const wide = ftyp.length + moovBytes.length + mdatHeader.length + dataSize > 0xffffffff;
    moovBytes = build(0, wide);
    moovBytes = build(ftyp.length + moovBytes.length + mdatHeader.length, wide);
    const parts = [ftyp, moovBytes, mdatHeader, ...ranges.map(([from, to]) => movie.file.slice(from, to))];
    return pack(parts, movie.file.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4');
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
    if (!header || header.id !== EBML.HEADER) throw new TrimError('This file is not an MP4, MOV, WebM or Matroska video.');
    const segment = await headerAt(get, header.end, file.size);
    if (!segment || segment.id !== EBML.SEGMENT) throw new TrimError('This WebM file has no segment, so it cannot be read. It may be incomplete.');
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
                blocks.push({ track: track.value, time: clusterTime + relative, key, duration, at: part.at, end: part.end, timeAt });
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
    if (!info || !tracksElement) throw new TrimError('This WebM file has no track list, so it cannot be read. It may be incomplete.');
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
    if (!blocks.length) throw new TrimError('This file has no video or audio track to cut.');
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
      if (!keys.length) throw new TrimError('The video has no keyframe to start from.');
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
    if (!keep.length || (video && !keep.some((block) => block.track === video.number))) throw new TrimError('No frame of the video falls in that part.');
    const to = Math.min(end, lastEnd(movie, keep));
    if (to <= from) throw new TrimError('No frame of the video falls in that part.');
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
    return pack([movie.headerBytes, segmentHead, seek, info, tracks, ...clusterParts, cues], docType.includes('webm') ? 'video/webm' : 'video/x-matroska');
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
    throw new TrimError('This file is not an MP4, MOV, WebM or Matroska video.');
  }

  /* Cuts [start, end) seconds out of an opened file. Resolves to
     { blob, from, to }: from is the keyframe the part starts at. */
  async function trim(opened, start, end) {
    const { movie } = opened;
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

  window.ToolkitVideoTrim = Object.freeze({ open, trim, keyframes, TrimError });

  /* ---------- Page ---------- */

  const field = (id) => document.getElementById(id);
  const dropEl = field('vtDrop');
  const fileEl = field('vtFile');
  const errorEl = field('vtError');
  const editorEl = field('vtEditor');
  const sourceEl = field('vtSource');
  const videoEl = field('vtVideo');
  const noPlayEl = field('vtNoPlay');
  const timeEl = field('vtTime');
  const startEl = field('vtStart');
  const endEl = field('vtEnd');
  const snapEl = field('vtSnap');
  const fromEl = field('vtFrom');
  const toEl = field('vtTo');
  const lengthEl = field('vtLength');
  const noteEl = field('vtNote');
  const cutBtn = field('vtCut');
  const resultEl = field('vtResult');
  const outputEl = field('vtOutput');
  const sizeEl = field('vtSize');
  const downloadBtn = field('vtDownload');
  const announceEl = field('vtAnnounce');
  if (!dropEl || !editorEl || !cutBtn || !window.ToolkitMedia) return;

  const { parseTime, formatTime } = window.ToolkitMedia;
  const tv = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const announce = (message) => { announceEl.textContent = message; };

  let source = null;
  let result = null;
  let busy = false;
  let opening = 0;

  function showError(message) {
    errorEl.textContent = t(message);
    errorEl.hidden = false;
  }

  function clearResult() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
    outputEl.removeAttribute('src');
    outputEl.load();
    resultEl.hidden = true;
  }

  function release() {
    clearResult();
    if (source) URL.revokeObjectURL(source.url);
    videoEl.removeAttribute('src');
    videoEl.load();
    source = null;
  }

  // The extension the cut keeps: the file's own when it names the format, else the format's.
  function extensionFor(name, kind) {
    const own = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase();
    const fits = kind === 'webm' ? ['webm', 'mkv', 'mka'] : ['mp4', 'm4v', 'mov', 'm4a'];
    return fits.includes(own) ? own : kind === 'webm' ? 'webm' : 'mp4';
  }

  /* The part as typed, snapped to a keyframe: { start, end, from } or { error }.
     Before snaps back to the last keyframe at or before the start, after
     forward to the first one at or after it. */
  function plan() {
    if (!source) return { error: 'Choose a video first.' };
    const start = parseTime(startEl.value);
    const end = Math.min(parseTime(endEl.value), source.duration);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'Type the start and end as seconds or minutes, such as 1:02.5.' };
    if (start >= source.duration) return { error: 'The start is after the end of the video.' };
    if (end <= start) return { error: 'The end must come after the start.' };
    const keys = source.keys;
    if (!keys) return { start, end, from: start };
    let from = keys[0];
    for (const key of keys) if (key <= start + 1e-6) from = key;
    if (snapEl.value === 'after') {
      const next = keys.find((key) => key >= start - 1e-6);
      if (next === undefined || next >= end) return { error: 'No keyframe lies between the start and the end. Move the end later or snap the start back.' };
      from = next;
    }
    return { start, end, from };
  }

  function update() {
    const current = plan();
    if (current.error) {
      fromEl.textContent = '-';
      toEl.textContent = '-';
      lengthEl.textContent = '-';
      noteEl.textContent = source ? t(current.error) : '';
    } else {
      fromEl.textContent = formatTime(current.from);
      toEl.textContent = formatTime(current.end);
      lengthEl.textContent = formatTime(current.end - current.from);
      if (!source.keys) noteEl.textContent = t('This file has no picture, so the part starts where you chose or a few hundredths of a second before.');
      else if (Math.abs(current.from - current.start) < 0.0005) noteEl.textContent = t('The start is on a keyframe, so the part starts exactly there.');
      else noteEl.textContent = tv('There is no keyframe at {{start}}, so the part starts at the keyframe at {{from}}.', { start: formatTime(current.start), from: formatTime(current.from) });
    }
    cutBtn.disabled = busy || !source;
  }

  // The file's name, size, length and keyframes, again when the language changes.
  function showSource() {
    if (!source) return;
    const keyCount = source.keys ? tv('{{count}} keyframes', { count: source.keys.length }) : t('sound only');
    sourceEl.textContent = `${source.name} · ${formatSize(source.file.size)} · ${formatTime(source.duration)} · ${keyCount}`;
  }

  function showPlayerTime() {
    timeEl.textContent = source ? `${formatTime(videoEl.currentTime || 0)} / ${formatTime(source.duration)}` : '';
  }

  async function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    release();
    const ticket = (opening += 1);
    let opened;
    try {
      opened = await open(file);
    } catch (error) {
      if (ticket !== opening) return;
      editorEl.hidden = true;
      showError(error instanceof TrimError ? error.message : 'This video could not be read. The file may be damaged or in a format this tool does not cut.');
      return;
    }
    if (ticket !== opening) return;
    const url = await window.ToolkitMedia.fileUrl(file);
    if (ticket !== opening) { URL.revokeObjectURL(url); return; }
    const keys = keyframes(opened);
    source = { file, opened, keys, url, duration: opened.duration, name: file.name, ext: extensionFor(file.name, opened.kind) };
    noPlayEl.hidden = true;
    videoEl.src = url;
    showSource();
    startEl.value = formatTime(0);
    endEl.value = formatTime(opened.duration);
    editorEl.hidden = false;
    showPlayerTime();
    update();
    announce(`${t('Loaded.')} ${formatTime(opened.duration)}`);
  }

  async function cut() {
    errorEl.hidden = true;
    const current = plan();
    if (current.error) { showError(current.error); return; }
    clearResult();
    busy = true;
    update();
    const label = cutBtn.textContent;
    cutBtn.textContent = t('Cutting…');
    const mine = source;
    try {
      const made = await trim(mine.opened, current.from, current.end);
      // Another video was opened while this one was being cut.
      if (source !== mine) return;
      const name = `${window.ToolkitMedia.baseName(mine.name)}-${formatTime(made.from).replace(/:/g, '-')}.${mine.ext}`;
      result = { blob: made.blob, url: URL.createObjectURL(made.blob), name };
      outputEl.src = result.url;
      sizeEl.textContent = `${formatSize(made.blob.size)} · ${formatTime(made.to - made.from)}`;
      resultEl.hidden = false;
      announce(`${t('Cut ready.')} ${formatSize(made.blob.size)}`);
    } catch (error) {
      if (source === mine) showError(error instanceof TrimError ? error.message : 'This video could not be cut. The file may be damaged.');
    } finally {
      busy = false;
      cutBtn.textContent = label;
      update();
    }
  }

  function download() {
    if (!result) return;
    const anchor = document.createElement('a');
    anchor.href = result.url;
    anchor.download = result.name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  }

  // Moves the player to the keyframe before or after where it is.
  function stepKeyframe(direction) {
    if (!source || !source.keys) return;
    const now = videoEl.currentTime || 0;
    const keys = source.keys;
    const target = direction < 0 ? [...keys].reverse().find((key) => key < now - 0.01) : keys.find((key) => key > now + 0.01);
    if (target !== undefined) videoEl.currentTime = target;
  }

  const setTime = (input) => {
    input.value = formatTime(videoEl.currentTime || 0);
    update();
  };

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  field('vtSample').addEventListener('click', () => {
    window.ToolkitMedia.sampleVideo().then(load, () => showError('The sample video could not be loaded. Choose a video of your own.'));
  });
  field('vtSetStart').addEventListener('click', () => setTime(startEl));
  field('vtSetEnd').addEventListener('click', () => setTime(endEl));
  field('vtPrevKey').addEventListener('click', () => stepKeyframe(-1));
  field('vtNextKey').addEventListener('click', () => stepKeyframe(1));
  videoEl.addEventListener('timeupdate', showPlayerTime);
  videoEl.addEventListener('seeked', showPlayerTime);
  // A file the browser cannot play (Matroska in some browsers, say) can still be cut.
  videoEl.addEventListener('error', () => { if (source) noPlayEl.hidden = false; });
  for (const element of [startEl, endEl]) element.addEventListener('input', update);
  snapEl.addEventListener('change', update);
  cutBtn.addEventListener('click', cut);
  downloadBtn.addEventListener('click', download);
  window.addEventListener('toolkit:languagechange', () => { update(); showSource(); showPlayerTime(); });
  window.addEventListener('pagehide', release);
})();
