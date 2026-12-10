/* TOOLKIT: assets/js/core/ebml.js
   window.ToolkitEbml: reads the EBML structure of WebM and Matroska files.
   Shared by the Screen Recorder, which writes the duration into its WebM
   recordings, and the Audio Trimmer, which reads how long a file is before
   decoding it. The bytes can be only part of a file: anything that runs
   past their end reads as null. */
(function initEbml() {
  'use strict';

  const ID = Object.freeze({
    EBML: 0x1a45dfa3, SEGMENT: 0x18538067, INFO: 0x1549a966, SCALE: 0x2ad7b1, DURATION: 0x4489,
    SEEKHEAD: 0x114d9b74, CUES: 0x1c53bb6b, CLUSTER: 0x1f43b675, TIMECODE: 0xe7
  });

  // An EBML variable-length number: element IDs keep their length marker, sizes lose it.
  function readVint(bytes, position, keepMarker) {
    const first = bytes[position];
    if (first === undefined || first === 0) return null;
    let length = 1;
    let mask = 0x80;
    while (!(first & mask)) { length += 1; mask >>= 1; }
    let value = keepMarker ? first : first & (mask - 1);
    let unknown = (first & (mask - 1)) === mask - 1;
    for (let index = 1; index < length; index += 1) {
      const byte = bytes[position + index];
      if (byte === undefined) return null;
      value = value * 256 + byte;
      if (byte !== 0xff) unknown = false;
    }
    return { value, length, unknown };
  }

  // The header of the element at a position: its ID, size and where its data
  // starts and ends. An element of unknown size runs to the end of the bytes.
  function readElement(bytes, position) {
    const id = readVint(bytes, position, true);
    if (!id) return null;
    const size = readVint(bytes, position + id.length, false);
    if (!size) return null;
    const start = position + id.length + size.length;
    return { id: id.value, start, end: size.unknown ? bytes.length : start + size.value, unknown: size.unknown, sizeAt: position + id.length, sizeLength: size.length };
  }

  const readUint = (bytes, start, end) => { let value = 0; for (let index = start; index < end; index += 1) value = value * 256 + bytes[index]; return value; };
  function readFloat(bytes, start, end) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
    if (end - start === 4) return view.getFloat32(0);
    if (end - start === 8) return view.getFloat64(0);
    return NaN;
  }

  // Segment Info: where it is, its time scale (nanoseconds per tick) and its
  // duration element, or null. Info must lie wholly in the bytes.
  function findInfo(bytes) {
    const header = readElement(bytes, 0);
    if (!header || header.id !== ID.EBML) return null;
    const segment = readElement(bytes, header.end);
    if (!segment || segment.id !== ID.SEGMENT) return null;
    let position = segment.start;
    while (position < segment.end) {
      const element = readElement(bytes, position);
      if (!element || element.unknown || element.id === ID.CLUSTER) return null;
      if (element.id === ID.INFO) {
        if (element.end > bytes.length) return null;
        const info = { segment, element, scale: 1000000, duration: null };
        let child = element.start;
        while (child < element.end) {
          const item = readElement(bytes, child);
          if (!item || item.end > element.end) return null;
          if (item.id === ID.SCALE) info.scale = readUint(bytes, item.start, item.end) || 1000000;
          if (item.id === ID.DURATION) info.duration = { start: item.start, end: item.end, value: readFloat(bytes, item.start, item.end) };
          child = item.end;
        }
        return info;
      }
      position = element.end;
    }
    return null;
  }

  // The duration the file states, in seconds, or null.
  function statedSeconds(bytes) {
    const info = findInfo(bytes);
    if (!info?.duration || !(info.duration.value > 0)) return null;
    return (info.duration.value * info.scale) / 1e9;
  }

  /* The timecode of the last Cluster in some bytes from the end of a file, in
     ticks of the time scale, or null. A Cluster ID counts only when a valid
     size and a Timecode element follow it, so stray bytes are not taken for one. */
  function lastClusterTime(tail) {
    for (let position = tail.length - 8; position >= 0; position -= 1) {
      if (tail[position] !== 0x1f || tail[position + 1] !== 0x43 || tail[position + 2] !== 0xb6 || tail[position + 3] !== 0x75) continue;
      const cluster = readElement(tail, position);
      if (!cluster) continue;
      const timecode = readElement(tail, cluster.start);
      if (!timecode || timecode.id !== ID.TIMECODE || timecode.unknown || timecode.end - timecode.start > 8 || timecode.end > tail.length) continue;
      return readUint(tail, timecode.start, timecode.end);
    }
    return null;
  }

  window.ToolkitEbml = Object.freeze({ ID, readVint, readElement, readUint, readFloat, findInfo, statedSeconds, lastClusterTime });
})();
