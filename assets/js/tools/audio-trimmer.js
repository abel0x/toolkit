/* Toolkit: assets/js/tools/audio-trimmer.js
   Cuts a part out of an audio file, or the sound of a video, in the browser:
   the file is decoded at its own sample rate, shown as a waveform to select
   on, and saved as WAV with optional fades, mono and peak normalisation.
   Nothing is uploaded. */
(function initAudioTrimmer() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Sample rate of the source, so decoding does not resample it */

  const MP3_RATES = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];
  const text = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

  function mp3Rate(bytes) {
    let position = 0;
    if (text(bytes, 0, 3) === 'ID3' && bytes.length > 10) {
      position = 10 + ((bytes[6] & 0x7f) << 21 | (bytes[7] & 0x7f) << 14 | (bytes[8] & 0x7f) << 7 | (bytes[9] & 0x7f));
      if (bytes[5] & 0x10) position += 10;
    }
    const limit = Math.min(bytes.length - 3, position + 65536);
    for (; position < limit; position += 1) {
      if (bytes[position] !== 0xff || (bytes[position + 1] & 0xe0) !== 0xe0) continue;
      const version = (bytes[position + 1] >> 3) & 3;
      const layer = (bytes[position + 1] >> 1) & 3;
      const index = (bytes[position + 2] >> 2) & 3;
      const bitrate = bytes[position + 2] >> 4;
      if (version === 1 || layer === 0 || index === 3 || bitrate === 0 || bitrate === 15) continue;
      return MP3_RATES[version][index];
    }
    return 0;
  }

  // The sample rate a WAV, FLAC, MP3, Ogg, MP4 or WebM file declares; 0 when unknown.
  function sniffSampleRate(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.length < 12) return 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const head = text(bytes, 0, 4);
    if ((head === 'RIFF' || head === 'RF64') && text(bytes, 8, 4) === 'WAVE') {
      for (let position = 12; position + 8 <= bytes.length;) {
        const size = view.getUint32(position + 4, true);
        if (text(bytes, position, 4) === 'fmt ' && position + 16 <= bytes.length) return view.getUint32(position + 12, true);
        position += 8 + size + (size & 1);
      }
      return 0;
    }
    if (head === 'fLaC' && bytes.length >= 21) return (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4);
    if (head === 'OggS') {
      const segments = bytes[26];
      const packet = 27 + segments;
      if (text(bytes, packet, 8) === 'OpusHead') return 48000;
      if (text(bytes, packet + 1, 6) === 'vorbis' && bytes.length >= packet + 16) return view.getUint32(packet + 12, true);
      if (text(bytes, packet, 5) === '\x7fFLAC' && bytes.length >= packet + 30) return (bytes[packet + 27] << 12) | (bytes[packet + 28] << 4) | (bytes[packet + 29] >> 4);
      return 0;
    }
    if (head === '\x1a\x45\xdf\xa3') return 48000;
    if (text(bytes, 4, 4) === 'ftyp') {
      // The rate field of the 'mp4a' sample entry, a 16.16 number.
      for (let position = bytes.indexOf(0x6d); position !== -1 && position + 30 <= bytes.length; position = bytes.indexOf(0x6d, position + 1)) {
        if (text(bytes, position, 4) === 'mp4a') return view.getUint16(position + 28);
      }
      return 0;
    }
    return mp3Rate(bytes);
  }

  /* Length before decoding: a decoded file takes 4 bytes per sample and
     channel, so a long one can use more memory than the tab has. */

  const MP3_BITRATES = {
    '3-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    '3-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    '3-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256]
  };

  // An MPEG audio frame header at a position, or null.
  function mp3Frame(bytes, position) {
    if (bytes[position] !== 0xff || (bytes[position + 1] & 0xe0) !== 0xe0 || position + 4 > bytes.length) return null;
    const version = (bytes[position + 1] >> 3) & 3;
    const layer = 4 - ((bytes[position + 1] >> 1) & 3);
    const index = (bytes[position + 2] >> 2) & 3;
    const bitIndex = bytes[position + 2] >> 4;
    if (version === 1 || layer === 4 || index === 3 || bitIndex === 0 || bitIndex === 15) return null;
    const mpeg1 = version === 3;
    const table = MP3_BITRATES[`${mpeg1 ? 3 : 2}-${mpeg1 ? layer : layer === 1 ? 1 : 3}`];
    const bitrate = table[bitIndex] * 1000;
    const rate = MP3_RATES[version][index];
    const padding = (bytes[position + 2] >> 1) & 1;
    const samples = layer === 1 ? 384 : layer === 3 && !mpeg1 ? 576 : 1152;
    const length = layer === 1 ? (Math.floor((12 * bitrate) / rate) + padding) * 4 : Math.floor((samples / 8) * bitrate / rate) + padding;
    const channels = (bytes[position + 3] >> 6) === 3 ? 1 : 2;
    return { mpeg1, layer, bitrate, rate, samples, length, channels };
  }

  const ascii = (bytes, start, length) => (start + length <= bytes.length ? text(bytes, start, length) : '');
  const uint32 = (bytes, start, little) => new DataView(bytes.buffer, bytes.byteOffset + start, 4).getUint32(0, little);

  // An 80-bit extended float, as AIFF writes its sample rate.
  function extended(bytes, start) {
    const exponent = ((bytes[start] & 0x7f) << 8) | bytes[start + 1];
    const mantissa = uint32(bytes, start + 2) * 2 ** 32 + uint32(bytes, start + 6);
    return mantissa * 2 ** (exponent - 16383 - 63);
  }

  /* MP4 boxes: [{ kind, start, end }] for the boxes from start to end of
     some bytes, where start is the box's data. Stops at a box that does not fit. */
  function boxes(bytes, from = 0, to = bytes.length) {
    const found = [];
    for (let position = from; position + 8 <= to;) {
      let size = uint32(bytes, position);
      let header = 8;
      if (size === 1 && position + 16 <= to) { size = uint32(bytes, position + 8) * 2 ** 32 + uint32(bytes, position + 12); header = 16; }
      else if (size === 0) size = to - position;
      if (size < header || position + size > to) break;
      found.push({ kind: text(bytes, position + 4, 4), start: position + header, end: position + size });
      position += size;
    }
    return found;
  }
  const childBox = (bytes, box, kind) => box && boxes(bytes, box.start, box.end).find((item) => item.kind === kind);
  // A full box's 32 or 64-bit field after its version and flags, by version.
  const wide = (bytes, at, version) => (version === 1 ? uint32(bytes, at) * 2 ** 32 + uint32(bytes, at + 4) : uint32(bytes, at));

  /* How long a fragmented MP4 is, as MediaRecorder in Chrome writes it: the
     movie header says 0, and the length is the end of the last fragment,
     its decode time (tfdt) plus the durations of its samples (trun), in the
     time scale of the track. moov is the movie box, tail the file's last bytes. */
  function fragmentedSeconds(moov, tail) {
    const tracks = new Map();
    for (const trak of boxes(moov).filter((box) => box.kind === 'trak')) {
      const tkhd = childBox(moov, trak, 'tkhd');
      const mdhd = childBox(moov, childBox(moov, trak, 'mdia'), 'mdhd');
      if (!tkhd || !mdhd) continue;
      const id = uint32(moov, tkhd.start + (moov[tkhd.start] === 1 ? 20 : 12));
      tracks.set(id, { scale: uint32(moov, mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12)), duration: 0 });
    }
    // A sample without a duration of its own lasts the track's default, from trex.
    const mvex = boxes(moov).find((box) => box.kind === 'mvex');
    for (const trex of mvex ? boxes(moov, mvex.start, mvex.end).filter((box) => box.kind === 'trex') : []) {
      const track = tracks.get(uint32(moov, trex.start + 4));
      if (track) track.duration = uint32(moov, trex.start + 12);
    }
    // The last moof: its size must hold an mfhd right after its header.
    for (let position = tail.length - 16; position >= 0; position -= 1) {
      if (tail[position + 4] !== 0x6d || text(tail, position + 4, 4) !== 'moof' || text(tail, position + 12, 4) !== 'mfhd') continue;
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
        for (const trun of boxes(tail, traf.start, traf.end).filter((box) => box.kind === 'trun')) {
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

  /* About how long a file is, from its header, without decoding it:
     { seconds, channels, rate } (rate 0 when the header does not say), or
     null for a format it cannot tell. read(start, length) gives the bytes at
     a place in the file, so only small parts of it are read. */
  async function estimateLength(read, size) {
    const head = await read(0, 65536);
    if (head.length < 12) return null;
    const kind = ascii(head, 0, 4);
    if ((kind === 'RIFF' || kind === 'RF64') && ascii(head, 8, 4) === 'WAVE') {
      let format = null;
      for (let position = 12; position + 8 <= head.length;) {
        const id = ascii(head, position, 4);
        const length = uint32(head, position + 4, true);
        if (id === 'fmt ' && position + 24 <= head.length) {
          format = { channels: head[position + 10] | (head[position + 11] << 8), rate: uint32(head, position + 12, true), block: head[position + 20] | (head[position + 21] << 8) };
        }
        if (id === 'data') {
          if (!format?.block) return null;
          // A size a streaming writer left open, or RF64's placeholder, means "to the end".
          const data = length && length !== 0xffffffff && position + 8 + length <= size ? length : size - position - 8;
          return { seconds: Math.floor(data / format.block) / format.rate, channels: format.channels, rate: format.rate };
        }
        position += 8 + length + (length & 1);
      }
      return null;
    }
    if (kind === 'FORM' && /^AIF[FC]$/.test(ascii(head, 8, 4))) {
      for (let position = 12; position + 26 <= head.length;) {
        const length = uint32(head, position + 4);
        if (ascii(head, position, 4) === 'COMM') {
          const rate = extended(head, position + 16);
          return rate > 0 ? { seconds: uint32(head, position + 10) / rate, channels: (head[position + 8] << 8) | head[position + 9], rate: Math.round(rate) } : null;
        }
        position += 8 + length + (length & 1);
      }
      return null;
    }
    if (kind === 'fLaC' && head.length >= 26) {
      const rate = (head[18] << 12) | (head[19] << 4) | (head[20] >> 4);
      const total = (head[21] & 0x0f) * 2 ** 32 + uint32(head, 22);
      return rate && total ? { seconds: total / rate, channels: ((head[20] >> 1) & 7) + 1, rate } : null;
    }
    if (kind === 'OggS') {
      const packet = 27 + head[26];
      let rate = 0;
      let channels = 2;
      if (ascii(head, packet, 8) === 'OpusHead') { rate = 48000; channels = head[packet + 9]; }
      else if (ascii(head, packet + 1, 6) === 'vorbis' && packet + 16 <= head.length) { channels = head[packet + 11]; rate = uint32(head, packet + 12, true); }
      else return null;
      // The last page's granule position counts the samples so far.
      const from = Math.max(0, size - 65536);
      const tail = await read(from, size - from);
      for (let position = tail.length - 27; position >= 0; position -= 1) {
        if (tail[position] !== 0x4f || ascii(tail, position, 4) !== 'OggS' || tail[position + 4] !== 0) continue;
        const granule = uint32(tail, position + 6, true) + uint32(tail, position + 10, true) * 2 ** 32;
        if (granule > 0 && granule < 2 ** 52) return { seconds: granule / rate, channels, rate };
      }
      return null;
    }
    if (kind === '\x1a\x45\xdf\xa3') {
      const ebml = window.ToolkitEbml;
      let seconds = ebml.statedSeconds(head);
      // A recording from MediaRecorder states no duration; its last Cluster's time is close.
      if (!seconds) {
        const info = ebml.findInfo(head);
        const from = Math.max(0, size - 1048576);
        const ticks = info ? ebml.lastClusterTime(await read(from, size - from)) : null;
        seconds = ticks ? (ticks * info.scale) / 1e9 : null;
      }
      return seconds ? { seconds, channels: 2, rate: 48000 } : null;
    }
    if (ascii(head, 4, 4) === 'ftyp') {
      // The movie header in the moov box, which can be at the end of the file.
      for (let position = 0; position + 8 <= size;) {
        const box = await read(position, 16);
        if (box.length < 8) return null;
        let length = uint32(box, 0);
        const header = length === 1 ? 16 : 8;
        if (length === 1) length = uint32(box, 8) * 2 ** 32 + uint32(box, 12);
        else if (length === 0) length = size - position;
        if (length < header) return null;
        if (ascii(box, 4, 4) === 'moov') {
          const moov = await read(position + header, Math.min(length - header, 65536));
          for (let child = 0; child + 8 <= moov.length;) {
            const childLength = uint32(moov, child);
            if (ascii(moov, child + 4, 4) === 'mvhd') {
              const version = moov[child + 8];
              const at = child + 12 + (version === 1 ? 16 : 8);
              if (at + (version === 1 ? 12 : 8) > moov.length) return null;
              const scale = uint32(moov, at);
              let duration = version === 1 ? uint32(moov, at + 4) * 2 ** 32 + uint32(moov, at + 8) : uint32(moov, at + 4);
              /* In a fragmented file (one with mvex) this counts only the
                 samples in moov, often none: the whole length is in mehd, or
                 only at the end of the last fragment. */
              const mvex = boxes(moov).find((box) => box.kind === 'mvex');
              const mehd = childBox(moov, mvex, 'mehd');
              let seconds = scale ? duration / scale : 0;
              if (mehd && scale) seconds = Math.max(seconds, wide(moov, mehd.start + 4, moov[mehd.start]) / scale);
              else if (mvex && moov.length >= length - header) {
                const from = Math.max(0, size - 4194304);
                seconds = Math.max(seconds, fragmentedSeconds(moov, await read(from, size - from)) || 0);
              }
              return seconds > 0 ? { seconds, channels: 2, rate: 0 } : null;
            }
            if (childLength < 8) return null;
            child += childLength;
          }
          return null;
        }
        position += length;
      }
      return null;
    }
    // MP3, after any ID3 tag.
    let start = 0;
    if (kind.startsWith('ID3') && head.length > 10) start = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f)) + (head[5] & 0x10 ? 10 : 0);
    const bytes = start ? await read(start, 65536) : head;
    for (let position = 0; position + 4 <= bytes.length; position += 1) {
      const frame = mp3Frame(bytes, position);
      if (!frame) continue;
      // A frame is believed when the next one follows where it should, so stray bytes are skipped.
      const next = position + frame.length;
      if (next + 4 <= bytes.length && !mp3Frame(bytes, next)) continue;
      const side = frame.mpeg1 ? (frame.channels === 1 ? 17 : 32) : (frame.channels === 1 ? 9 : 17);
      const tag = ascii(bytes, position + 4 + side, 4);
      let frames = 0;
      if ((tag === 'Xing' || tag === 'Info') && bytes[position + 7 + side + 4] & 1) frames = uint32(bytes, position + 12 + side);
      else if (ascii(bytes, position + 36, 4) === 'VBRI') frames = uint32(bytes, position + 50);
      const seconds = frames ? (frames * frame.samples) / frame.rate : ((size - start - position) * 8) / frame.bitrate;
      return { seconds, channels: frame.channels, rate: frame.rate };
    }
    return null;
  }

  // Bytes a file of this length takes once decoded, at the rate it is decoded at.
  const decodedBytes = (estimate, rate) => estimate.seconds * (rate || estimate.rate || 48000) * Math.max(1, estimate.channels || 2) * 4;

  /* Time */

  // "1:02.5", "62.5", "1:00:02" or "2,5" → seconds; NaN when it is not a time.
  function parseTime(value) {
    const clean = String(value).trim().replace(',', '.');
    if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(clean)) return NaN;
    return clean.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }

  // 62.5 → "1:02.500"; an hour or more → "1:00:02.500".
  function formatTime(seconds) {
    const millis = Math.round(Math.max(0, seconds) * 1000);
    const hours = Math.floor(millis / 3600000);
    const minutes = Math.floor((millis % 3600000) / 60000);
    const rest = ((millis % 60000) / 1000).toFixed(3).padStart(6, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
  }

  /* Editing */

  // First and last frames louder than the threshold, with a little room either side.
  function findSound(channels, sampleRate, thresholdDb = -50, padSeconds = 0.05) {
    const length = channels[0]?.length || 0;
    const limit = 10 ** (thresholdDb / 20);
    const loud = (frame) => channels.some((channel) => Math.abs(channel[frame]) > limit);
    let first = 0;
    while (first < length && !loud(first)) first += 1;
    if (first === length) return null;
    let last = length - 1;
    while (last > first && !loud(last)) last -= 1;
    const pad = Math.round(padSeconds * sampleRate);
    return { start: Math.max(0, first - pad), end: Math.min(length, last + 1 + pad) };
  }

  // A raised-cosine curve from 0 to 1 over n samples.
  const ramp = (index, count) => (1 - Math.cos((Math.PI * (index + 0.5)) / count)) / 2;

  /* How the result is made from the source. keep: the frames from start to
     end; remove: everything else, joined with a 10 ms crossfade so the cut
     does not click. Then mono, fades and peak normalisation to -1 dBFS, in
     that order. The gain for normalising comes from a first pass over the
     result, so the result never has to be held in memory whole. */
  function resultPlan(channels, sampleRate, options) {
    const length = channels[0]?.length || 0;
    const start = Math.max(0, Math.min(length, Math.round(options.start * sampleRate)));
    const end = Math.max(start, Math.min(length, Math.round(options.end * sampleRate)));
    const remove = options.mode === 'remove';
    const fade = remove ? Math.min(Math.round(0.01 * sampleRate), start, length - end) : 0;
    const frames = remove ? length - end + start - fade : end - start;
    const plan = {
      remove, start, end, fade, frames, gain: 1,
      channels: options.mono && channels.length > 1 ? 1 : channels.length,
      fadeIn: Math.min(frames, Math.round((options.fadeIn || 0) / 1000 * sampleRate)),
      fadeOut: Math.min(frames, Math.round((options.fadeOut || 0) / 1000 * sampleRate))
    };
    if (options.normalize) {
      let peak = 0;
      for (let from = 0; from < frames; from += PART_FRAMES) {
        for (const channel of renderPart(channels, plan, from, Math.min(PART_FRAMES, frames - from))) {
          for (let index = 0; index < channel.length; index += 1) peak = Math.max(peak, Math.abs(channel[index]));
        }
      }
      if (peak > 0) plan.gain = 10 ** (-1 / 20) / peak;
    }
    return plan;
  }

  const PART_FRAMES = 262144;

  // Frames from..from+count of the result, one Float32Array per channel.
  function renderPart(channels, plan, from, count) {
    const to = from + count;
    let out = channels.map((channel) => {
      const part = new Float32Array(count);
      // Result frames first..last come from the source shifted by shift.
      const copy = (first, last, shift) => {
        const a = Math.max(from, first);
        const b = Math.min(to, last);
        if (a < b) part.set(channel.subarray(a + shift, b + shift), a - from);
      };
      if (!plan.remove) {
        copy(0, plan.frames, plan.start);
      } else {
        const joined = plan.start - plan.fade;
        copy(0, joined, 0);
        for (let index = Math.max(from, joined); index < Math.min(to, plan.start); index += 1) {
          const gain = ramp(index - joined, plan.fade);
          part[index - from] = channel[index] * (1 - gain) + channel[plan.end + index - joined] * gain;
        }
        copy(plan.start, plan.frames, plan.end + plan.fade - plan.start);
      }
      return part;
    });
    if (plan.channels === 1 && out.length > 1) {
      const mixed = new Float32Array(count);
      for (const channel of out) for (let index = 0; index < count; index += 1) mixed[index] += channel[index] / out.length;
      out = [mixed];
    }
    const { frames, fadeIn, fadeOut, gain } = plan;
    for (const channel of out) {
      for (let index = from; index < Math.min(to, fadeIn); index += 1) channel[index - from] *= ramp(index, fadeIn);
      for (let index = Math.max(from, frames - fadeOut); index < to; index += 1) channel[index - from] *= ramp(frames - 1 - index, fadeOut);
      if (gain !== 1) for (let index = 0; index < count; index += 1) channel[index] *= gain;
    }
    return out;
  }

  // The whole result as one Float32Array per channel.
  function render(channels, sampleRate, options) {
    const plan = resultPlan(channels, sampleRate, options);
    return renderPart(channels, plan, 0, plan.frames);
  }

  /* WAV: 16 or 24-bit PCM, or 32-bit float. A float file has the longer
     format chunk and the fact chunk the format asks of anything but PCM. */
  function wavHeader(frames, count, sampleRate, bits) {
    const float = bits === 32;
    const bytes = bits / 8;
    const dataSize = frames * count * bytes;
    const header = new ArrayBuffer(float ? 58 : 44);
    const view = new DataView(header);
    const write = (offset, value) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
    write(0, 'RIFF');
    view.setUint32(4, header.byteLength - 8 + dataSize, true);
    write(8, 'WAVE');
    write(12, 'fmt ');
    view.setUint32(16, float ? 18 : 16, true);
    view.setUint16(20, float ? 3 : 1, true);
    view.setUint16(22, count, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * count * bytes, true);
    view.setUint16(32, count * bytes, true);
    view.setUint16(34, bits, true);
    let offset = 36;
    if (float) {
      view.setUint16(36, 0, true);
      write(38, 'fact');
      view.setUint32(42, 4, true);
      view.setUint32(46, frames, true);
      offset = 50;
    }
    write(offset, 'data');
    view.setUint32(offset + 4, dataSize, true);
    return header;
  }

  // A WAV file's data size limit: its sizes are 32-bit numbers.
  const wavFits = (frames, count, bits) => 58 + frames * count * (bits / 8) <= 0xffffffff;

  // Interleaved samples of one part of the result.
  function wavSamples(channels, bits) {
    const count = channels.length;
    const frames = count ? channels[0].length : 0;
    const bytes = bits / 8;
    const buffer = new ArrayBuffer(frames * count * bytes);
    const view = new DataView(buffer);
    let offset = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      for (let channel = 0; channel < count; channel += 1) {
        const value = Math.max(-1, Math.min(1, channels[channel][frame] || 0));
        if (bits === 32) view.setFloat32(offset, channels[channel][frame] || 0, true);
        else if (bits === 24) {
          const sample = value < 0 ? Math.round(value * 0x800000) : Math.round(value * 0x7fffff);
          view.setUint8(offset, sample & 0xff);
          view.setUint8(offset + 1, (sample >> 8) & 0xff);
          view.setUint8(offset + 2, (sample >> 16) & 0xff);
        } else view.setInt16(offset, value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff), true);
        offset += bytes;
      }
    }
    return buffer;
  }

  function encodeWav(channels, sampleRate, bits = 16) {
    const header = new Uint8Array(wavHeader(channels.length ? channels[0].length : 0, channels.length, sampleRate, bits));
    const samples = new Uint8Array(wavSamples(channels, bits));
    const out = new Uint8Array(header.length + samples.length);
    out.set(header);
    out.set(samples, header.length);
    return out.buffer;
  }

  /* The result as a WAV Blob, made part by part. Every few parts the parts
     so far become one Blob, which the browser can keep out of the page's
     memory, so a long file is never held twice. onPart(done) lets the page
     update and stay responsive between parts. */
  async function wavBlob(channels, sampleRate, options, bits, onPart) {
    const plan = resultPlan(channels, sampleRate, options);
    let blob = new Blob([wavHeader(plan.frames, plan.channels, sampleRate, bits)], { type: 'audio/wav' });
    let pending = [];
    for (let from = 0; from < plan.frames; from += PART_FRAMES) {
      pending.push(wavSamples(renderPart(channels, plan, from, Math.min(PART_FRAMES, plan.frames - from)), bits));
      if (pending.length === 8 || from + PART_FRAMES >= plan.frames) {
        blob = new Blob([blob, ...pending], { type: 'audio/wav' });
        pending = [];
      }
      if (onPart) await onPart(Math.min(1, (from + PART_FRAMES) / plan.frames));
    }
    return blob;
  }

  // "talk.final.mp3" → "talk.final-trimmed.wav".
  const outputName = (name) => `${(String(name || 'audio').replace(/\.[^./\\]+$/, '') || 'audio').replace(/[\\/:*?"<>|]+/g, '-')}-trimmed.wav`;

  window.ToolkitAudioTrimmer = Object.freeze({ sniffSampleRate, estimateLength, decodedBytes, parseTime, formatTime, findSound, render, resultPlan, encodeWav, wavBlob, wavFits, outputName });

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('atDrop');
  const fileEl = field('atFile');
  const errorEl = field('atError');
  const editorEl = field('atEditor');
  const sourceEl = field('atSource');
  const waveEl = field('atWave');
  const canvas = field('atCanvas');
  const selectionEl = field('atSelection');
  const playheadEl = field('atPlayhead');
  const startHandle = field('atHandleStart');
  const endHandle = field('atHandleEnd');
  const startEl = field('atStart');
  const endEl = field('atEnd');
  const modeEl = field('atMode');
  const fadeInEl = field('atFadeIn');
  const fadeOutEl = field('atFadeOut');
  const depthEl = field('atDepth');
  const monoEl = field('atMono');
  const normalizeEl = field('atNormalize');
  const playBtn = field('atPlay');
  const previewBtn = field('atPreview');
  const silenceBtn = field('atSilence');
  const downloadBtn = field('atDownload');
  const lengthEl = field('atLength');
  const resultEl = field('atResult');
  const sizeEl = field('atSize');
  const announceEl = field('atAnnounce');
  const largeEl = field('atLarge');
  const largeText = field('atLargeText');
  const largeOpen = field('atLargeOpen');
  const largeCancel = field('atLargeCancel');
  if (!dropEl || !canvas || !editorEl || !largeEl) return;

  const context2d = canvas.getContext('2d');
  let audio = null;
  let selection = { start: 0, end: 0 };
  let peaks = null;
  let player = null;
  let audioContext = null;
  let drag = null;
  let waiting = null;
  let saving = false;

  /* Opening a file reads all of it into memory and then decodes it, so the
     file and its decoded audio are held together for a moment. Above this
     much, the page asks first: an hour of stereo at 44.1 kHz is 1.3 GB
     decoded, and a long video is mostly picture that is read but not kept. */
  const LARGE_BYTES = 512 * 1048576;
  // A file whose length cannot be read is asked about from this size on.
  const LARGE_UNKNOWN = 256 * 1048576;

  const announce = (message) => { announceEl.textContent = message; };
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const duration = () => (audio ? audio.length / audio.sampleRate : 0);

  function showError(message) {
    errorEl.textContent = t(message);
    errorEl.hidden = false;
  }

  function channelsOf(buffer) {
    return Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  }

  // The rate a file is decoded at: its own, so it is not resampled.
  const decodeRate = (rate) => (rate >= 3000 && rate <= 384000 ? rate : 48000);

  async function decode(arrayBuffer) {
    const usable = decodeRate(sniffSampleRate(arrayBuffer));
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    let decoder;
    try { decoder = new OfflineContext(1, 1, usable); } catch { decoder = new OfflineContext(1, 1, 48000); }
    return decoder.decodeAudioData(arrayBuffer);
  }

  const readFile = (file) => async (start, length) => new Uint8Array(await file.slice(start, start + length).arrayBuffer());

  // "1:02:03" for the warning, without the milliseconds.
  const roughTime = (seconds) => formatTime(Math.round(seconds)).replace(/\.\d+$/, '');

  function hideLarge() {
    largeEl.hidden = true;
    waiting = null;
  }

  async function load(file, anyway = false) {
    if (!file) return;
    errorEl.hidden = true;
    hideLarge();
    if (!/^(audio|video)\//.test(file.type) && !/\.(mp3|wav|wave|ogg|oga|opus|m4a|aac|flac|webm|mp4|m4v|mov|aif|aiff|caf|weba)$/i.test(file.name)) {
      showError('Choose an audio file, such as MP3, WAV, M4A, OGG or FLAC, or a video with sound.');
      return;
    }
    stopPlayback();
    if (!anyway) {
      let estimate = null;
      try { estimate = await estimateLength(readFile(file), file.size); } catch { /* decoded below as usual */ }
      const memory = file.size + (estimate ? decodedBytes(estimate, decodeRate(estimate.rate)) : 0);
      if (estimate ? memory > LARGE_BYTES : file.size > LARGE_UNKNOWN) {
        waiting = file;
        largeText.textContent = estimate
          ? t('This file is about {time} long. Opening it takes about {memory} of memory, which can make the tab crash, especially on a phone. Cut it into shorter parts first, or open it anyway.')
            .replace('{time}', roughTime(estimate.seconds)).replace('{memory}', formatSize(memory))
          : t('This file is {size}, and its length could not be read in advance. Opening it reads the whole file into memory and then decodes its sound, which can make the tab crash, especially on a phone. Cut it into shorter parts first, or open it anyway.')
            .replace('{size}', formatSize(file.size));
        largeEl.hidden = false;
        largeOpen.focus();
        return;
      }
    }
    sourceEl.textContent = `${file.name} · ${t('Decoding…')}`;
    try {
      const buffer = await decode(await file.arrayBuffer());
      use(buffer, file.name);
    } catch {
      sourceEl.textContent = '';
      showError('This file could not be decoded. The browser may not support its format, or the file may be too long for the memory the browser can use. Try converting it to WAV or MP3, or cutting it into shorter parts.');
    }
  }

  function use(buffer, name) {
    audio = { buffer, name, sampleRate: buffer.sampleRate, length: buffer.length, channels: channelsOf(buffer) };
    selection = { start: 0, end: duration() };
    // A new file starts with all of it selected, so keep it rather than cut everything.
    modeEl.value = 'keep';
    peaks = null;
    editorEl.hidden = false;
    const layout = audio.channels.length === 1 ? t('Mono') : audio.channels.length === 2 ? t('Stereo') : `${audio.channels.length} ${t('channels')}`;
    sourceEl.textContent = `${name} · ${formatTime(duration())} · ${new Intl.NumberFormat(document.documentElement.lang || 'en').format(audio.sampleRate)} Hz · ${layout}`;
    update();
    announce(`${t('Loaded.')} ${formatTime(duration())}`);
  }

  /* Waveform */

  function layoutCanvas() {
    const box = waveEl.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(box.width * ratio));
    const height = Math.max(1, Math.round(box.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      peaks = null;
    }
  }

  // The lowest and highest sample of every column, over all channels.
  function computePeaks(columns) {
    const result = new Float32Array(columns * 2);
    const per = audio.length / columns;
    for (let column = 0; column < columns; column += 1) {
      const from = Math.floor(column * per);
      const to = Math.max(from + 1, Math.floor((column + 1) * per));
      let low = 0;
      let high = 0;
      const step = Math.max(1, Math.floor((to - from) / 2000));
      for (const channel of audio.channels) {
        for (let index = from; index < to; index += step) {
          const value = channel[index];
          if (value < low) low = value;
          if (value > high) high = value;
        }
      }
      result[column * 2] = low;
      result[column * 2 + 1] = high;
    }
    return result;
  }

  function color(name, fallback) {
    return getComputedStyle(waveEl).getPropertyValue(name).trim() || fallback;
  }

  function drawWave() {
    if (!audio) return;
    layoutCanvas();
    const { width, height } = canvas;
    if (!peaks || peaks.length !== width * 2) peaks = computePeaks(width);
    context2d.clearRect(0, 0, width, height);
    const middle = height / 2;
    const from = (selection.start / duration()) * width;
    const to = (selection.end / duration()) * width;
    const kept = color('--text-primary', '#ddd');
    const dropped = color('--text-muted', '#777');
    const removing = modeEl.value === 'remove';
    for (let column = 0; column < width; column += 1) {
      const inside = column >= from && column < to;
      context2d.fillStyle = inside !== removing ? kept : dropped;
      const low = peaks[column * 2];
      const high = peaks[column * 2 + 1];
      const top = middle - high * middle * 0.95;
      const bottom = middle - low * middle * 0.95;
      context2d.fillRect(column, top, 1, Math.max(1, bottom - top));
    }
  }

  function placeOverlay() {
    const total = duration() || 1;
    const left = (selection.start / total) * 100;
    const right = (selection.end / total) * 100;
    selectionEl.style.left = `${left}%`;
    selectionEl.style.width = `${Math.max(0, right - left)}%`;
    selectionEl.classList.toggle('at-selection--remove', modeEl.value === 'remove');
    startHandle.style.left = `${left}%`;
    endHandle.style.left = `${right}%`;
    for (const [handle, value] of [[startHandle, selection.start], [endHandle, selection.end]]) {
      handle.setAttribute('aria-valuemin', '0');
      handle.setAttribute('aria-valuemax', String(Math.round(total * 1000) / 1000));
      handle.setAttribute('aria-valuenow', String(Math.round(value * 1000) / 1000));
      handle.setAttribute('aria-valuetext', formatTime(value));
    }
  }

  function options() {
    return {
      start: selection.start,
      end: selection.end,
      mode: modeEl.value,
      fadeIn: Math.max(0, Number(fadeInEl.value) || 0),
      fadeOut: Math.max(0, Number(fadeOutEl.value) || 0),
      mono: monoEl.checked,
      normalize: normalizeEl.checked
    };
  }

  function resultFrames() {
    const rate = audio.sampleRate;
    const start = Math.round(selection.start * rate);
    const end = Math.round(selection.end * rate);
    if (modeEl.value !== 'remove') return end - start;
    const fade = Math.min(Math.round(0.01 * rate), start, audio.length - end);
    return audio.length - (end - start) - fade;
  }

  function update() {
    if (!audio) return;
    if (document.activeElement !== startEl) startEl.value = formatTime(selection.start);
    if (document.activeElement !== endEl) endEl.value = formatTime(selection.end);
    startEl.classList.remove('is-invalid');
    endEl.classList.remove('is-invalid');
    placeOverlay();
    drawWave();
    const frames = resultFrames();
    const channels = monoEl.checked ? 1 : audio.channels.length;
    lengthEl.textContent = formatTime(selection.end - selection.start);
    resultEl.textContent = formatTime(frames / audio.sampleRate);
    const bits = Number(depthEl.value);
    sizeEl.textContent = formatSize((bits === 32 ? 58 : 44) + frames * channels * (bits / 8));
    downloadBtn.disabled = frames <= 0 || saving;
    previewBtn.disabled = frames <= 0;
  }

  function setSelection(start, end) {
    const total = duration();
    const low = Math.max(0, Math.min(total, Math.min(start, end)));
    const high = Math.max(0, Math.min(total, Math.max(start, end)));
    selection = { start: low, end: high };
    update();
  }

  /* Playback with Web Audio, which the page's security policy allows */

  function getAudioContext() {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      audioContext = new AudioContextClass();
    }
    return audioContext;
  }

  function stopPlayback() {
    if (!player) return;
    const current = player;
    player = null;
    try { current.source.stop(); } catch { /* already ended */ }
    cancelAnimationFrame(current.frame);
    playheadEl.hidden = true;
    playBtn.textContent = t('Play selection');
    previewBtn.textContent = t('Play the result');
  }

  function play(buffer, offset, length, button, from, span) {
    const contextNow = getAudioContext();
    contextNow.resume().catch(() => {});
    const source = contextNow.createBufferSource();
    source.buffer = buffer;
    source.connect(contextNow.destination);
    const startAt = contextNow.currentTime + 0.02;
    source.start(startAt, offset, length);
    player = { source, button, frame: 0 };
    button.textContent = t('Stop');
    source.addEventListener('ended', () => { if (player?.source === source) stopPlayback(); });
    playheadEl.hidden = from === null;
    const step = () => {
      if (!player || player.source !== source) return;
      if (from !== null) {
        const position = from + Math.min(span, Math.max(0, contextNow.currentTime - startAt));
        playheadEl.style.left = `${(position / duration()) * 100}%`;
      }
      player.frame = requestAnimationFrame(step);
    };
    step();
  }

  // The result as an AudioBuffer, filled part by part so it is the only copy.
  function resultBuffer() {
    const plan = resultPlan(audio.channels, audio.sampleRate, options());
    if (plan.frames <= 0) return null;
    const buffer = getAudioContext().createBuffer(plan.channels, plan.frames, audio.sampleRate);
    for (let from = 0; from < plan.frames; from += PART_FRAMES) {
      renderPart(audio.channels, plan, from, Math.min(PART_FRAMES, plan.frames - from)).forEach((channel, index) => buffer.copyToChannel(channel, index, from));
    }
    return buffer;
  }

  /* Pointer and keyboard */

  const timeAt = (clientX) => {
    const box = waveEl.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - box.left) / box.width)) * duration();
  };

  waveEl.addEventListener('pointerdown', (event) => {
    if (!audio || event.button !== 0) return;
    const handle = event.target.closest('.at-handle');
    const at = timeAt(event.clientX);
    drag = handle ? { kind: handle === startHandle ? 'start' : 'end' } : { kind: 'new', anchor: at, moved: false };
    waveEl.setPointerCapture(event.pointerId);
    event.preventDefault();
    (handle || startHandle).focus({ preventScroll: true });
  });
  waveEl.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const at = timeAt(event.clientX);
    if (drag.kind === 'start') setSelection(Math.min(at, selection.end), selection.end);
    else if (drag.kind === 'end') setSelection(selection.start, Math.max(at, selection.start));
    else {
      drag.moved = true;
      setSelection(drag.anchor, at);
    }
  });
  const endDrag = () => {
    if (drag?.kind === 'new' && !drag.moved) setSelection(drag.anchor, selection.end > drag.anchor ? selection.end : duration());
    if (drag) announce(`${t('Selection')} ${formatTime(selection.start)} - ${formatTime(selection.end)}`);
    drag = null;
  };
  waveEl.addEventListener('pointerup', endDrag);
  waveEl.addEventListener('pointercancel', endDrag);

  function nudge(handle, event) {
    const steps = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 };
    let value = handle === startHandle ? selection.start : selection.end;
    if (event.key in steps) value += steps[event.key] * (event.shiftKey ? 1 : 0.01);
    else if (event.key === 'Home') value = handle === startHandle ? 0 : selection.start;
    else if (event.key === 'End') value = handle === startHandle ? selection.end : duration();
    else return;
    event.preventDefault();
    if (handle === startHandle) setSelection(Math.min(value, selection.end), selection.end);
    else setSelection(selection.start, Math.max(value, selection.start));
  }
  startHandle.addEventListener('keydown', (event) => nudge(startHandle, event));
  endHandle.addEventListener('keydown', (event) => nudge(endHandle, event));

  function typed(input, isStart) {
    const value = parseTime(input.value);
    if (!audio || !Number.isFinite(value) || value > duration() + 0.0005) {
      input.classList.add('is-invalid');
      return;
    }
    if (isStart) setSelection(Math.min(value, selection.end), selection.end);
    else setSelection(selection.start, Math.max(value, selection.start));
  }
  startEl.addEventListener('change', () => typed(startEl, true));
  endEl.addEventListener('change', () => typed(endEl, false));
  for (const input of [startEl, endEl]) input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.dispatchEvent(new Event('change')); });
  for (const control of [modeEl, fadeInEl, fadeOutEl, depthEl, monoEl, normalizeEl]) control.addEventListener('change', update);

  playBtn.addEventListener('click', () => {
    if (!audio) return;
    const wasPlaying = player?.button === playBtn;
    stopPlayback();
    if (wasPlaying) return;
    const length = selection.end - selection.start;
    if (length <= 0) return;
    play(audio.buffer, selection.start, length, playBtn, selection.start, length);
  });
  previewBtn.addEventListener('click', () => {
    if (!audio) return;
    const wasPlaying = player?.button === previewBtn;
    stopPlayback();
    if (wasPlaying) return;
    let buffer;
    try { buffer = resultBuffer(); } catch { showError('There is not enough memory to play the result. Choose a shorter part, or save it and play the file.'); return; }
    if (!buffer) return;
    play(buffer, 0, undefined, previewBtn, null, 0);
  });
  silenceBtn.addEventListener('click', () => {
    if (!audio) return;
    const found = findSound(audio.channels, audio.sampleRate);
    if (!found) { announce(t('The whole file is silent.')); return; }
    modeEl.value = 'keep';
    setSelection(found.start / audio.sampleRate, found.end / audio.sampleRate);
    announce(`${t('Silence at the start and end is left out.')} ${formatTime(selection.start)} - ${formatTime(selection.end)}`);
  });
  downloadBtn.addEventListener('click', async () => {
    if (!audio || saving) return;
    const bits = Number(depthEl.value);
    const settings = options();
    const plan = resultPlan(audio.channels, audio.sampleRate, { ...settings, normalize: false });
    if (!wavFits(plan.frames, plan.channels, bits)) {
      showError('The result is too long for a WAV file, which holds at most 4 GB. Choose a shorter part, mono or a lower bit depth.');
      return;
    }
    errorEl.hidden = true;
    saving = true;
    downloadBtn.disabled = true;
    const label = downloadBtn.textContent;
    const percent = new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'percent' });
    let blob;
    try {
      // Between parts the button shows how far it is, and the page can draw.
      blob = await wavBlob(audio.channels, audio.sampleRate, settings, bits, async (done) => {
        downloadBtn.textContent = `${t('Saving')} ${percent.format(done)}`;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    } catch {
      showError('There is not enough memory to save the result. Choose a shorter part, mono or 16-bit, or close other tabs and try again.');
      return;
    } finally {
      saving = false;
      downloadBtn.textContent = label;
      update();
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = outputName(audio.name);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  });

  /* A sample: a short tune with silence before and after */
  function sample() {
    stopPlayback();
    errorEl.hidden = true;
    hideLarge();
    const rate = 44100;
    const length = rate * 6;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const notes = [261.63, 329.63, 392, 523.25, 392, 329.63, 261.63, 196];
    notes.forEach((frequency, note) => {
      const from = rate + note * rate * 0.5;
      for (let index = 0; index < rate * 0.48; index += 1) {
        const envelope = Math.min(1, index / 400) * Math.exp(-index / (rate * 0.18));
        const value = 0.5 * envelope * (Math.sin((2 * Math.PI * frequency * index) / rate) + 0.3 * Math.sin((4 * Math.PI * frequency * index) / rate));
        left[from + index] += value * (1 - note / 14);
        right[from + index] += value * (0.5 + note / 14);
      }
    });
    const buffer = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, length, rate).createBuffer(2, length, rate);
    buffer.copyToChannel(left, 0);
    buffer.copyToChannel(right, 1);
    use(buffer, 'sample.wav');
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  field('atSample').addEventListener('click', sample);
  largeOpen.addEventListener('click', () => { const file = waiting; hideLarge(); load(file, true); });
  largeCancel.addEventListener('click', () => { hideLarge(); dropEl.focus(); });
  new ResizeObserver(() => { if (audio) drawWave(); }).observe(waveEl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });
})();
