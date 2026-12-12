/* TOOLKIT: assets/js/core/video-file.js
   window.ToolkitVideoFile: reads MP4, MOV, WebM and Matroska files and
   writes new ones from their frames without re-encoding them. Shared by
   the Video Trimmer, which cuts a part out (starting on a keyframe), the
   Video to MP4 converter, which moves frames into a plain MP4, and the
   Video Inspector, which describes a file's tracks. MP4 files get new
   sample tables and an edit list; WebM and Matroska files get new
   clusters and cues. Files are read in parts and frames are taken from
   them with File.slice, so a large video needs little memory. Errors meant
   for the person using the page are VideoFileError, with an English
   message that is a translation key. */
(function initVideoFile() {
  'use strict';

  // A message for the person using the page; other errors mean a broken file.
  class VideoFileError extends Error {}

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
      if (!picks.size) throw new VideoFileError('No frame of the video falls in that part.');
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
    const childrenFrom = entry.start + (version === 1 ? 44 : version === 2 ? 64 : 28);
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

  window.ToolkitVideoFile = Object.freeze({ open, trim, keyframes, hasSound, describe, VideoFileError });
})();
