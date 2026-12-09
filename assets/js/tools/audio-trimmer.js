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

  /* The result as one Float32Array per channel.
     keep: the frames from start to end; remove: everything else, joined with
     a 10 ms crossfade so the cut does not click. Then mono, fades and peak
     normalisation to -1 dBFS, in that order. */
  function render(channels, sampleRate, options) {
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

  /* WAV: 16 or 24-bit PCM, or 32-bit float. */
  function encodeWav(channels, sampleRate, bits = 16) {
    const count = channels.length;
    const frames = count ? channels[0].length : 0;
    const bytes = bits / 8;
    const dataSize = frames * count * bytes;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const write = (offset, value) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
    write(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    write(8, 'WAVE');
    write(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, bits === 32 ? 3 : 1, true);
    view.setUint16(22, count, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * count * bytes, true);
    view.setUint16(32, count * bytes, true);
    view.setUint16(34, bits, true);
    write(36, 'data');
    view.setUint32(40, dataSize, true);
    let offset = 44;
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

  // "talk.final.mp3" → "talk.final-trimmed.wav".
  const outputName = (name) => `${(String(name || 'audio').replace(/\.[^./\\]+$/, '') || 'audio').replace(/[\\/:*?"<>|]+/g, '-')}-trimmed.wav`;

  window.ToolkitAudioTrimmer = Object.freeze({ sniffSampleRate, parseTime, formatTime, findSound, render, encodeWav, outputName });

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
  if (!dropEl || !canvas || !editorEl) return;

  const context2d = canvas.getContext('2d');
  let audio = null;
  let selection = { start: 0, end: 0 };
  let peaks = null;
  let player = null;
  let audioContext = null;
  let drag = null;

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

  async function decode(arrayBuffer) {
    const rate = sniffSampleRate(arrayBuffer);
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const usable = rate >= 3000 && rate <= 384000 ? rate : 48000;
    let decoder;
    try { decoder = new OfflineContext(1, 1, usable); } catch { decoder = new OfflineContext(1, 1, 48000); }
    return decoder.decodeAudioData(arrayBuffer);
  }

  async function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    if (!/^(audio|video)\//.test(file.type) && !/\.(mp3|wav|wave|ogg|oga|opus|m4a|aac|flac|webm|mp4|m4v|mov|aif|aiff|caf|weba)$/i.test(file.name)) {
      showError('Choose an audio file, such as MP3, WAV, M4A, OGG or FLAC, or a video with sound.');
      return;
    }
    stopPlayback();
    sourceEl.textContent = `${file.name} · ${t('Decoding…')}`;
    try {
      const buffer = await decode(await file.arrayBuffer());
      use(buffer, file.name);
    } catch {
      sourceEl.textContent = '';
      showError('This file could not be decoded. The browser may not support its format; try converting it to WAV or MP3.');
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
    sizeEl.textContent = formatSize(44 + frames * channels * (Number(depthEl.value) / 8));
    downloadBtn.disabled = frames <= 0;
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

  function toBuffer(channels) {
    const buffer = getAudioContext().createBuffer(channels.length, Math.max(1, channels[0].length), audio.sampleRate);
    channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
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
    const channels = render(audio.channels, audio.sampleRate, options());
    if (!channels[0]?.length) return;
    play(toBuffer(channels), 0, undefined, previewBtn, null, 0);
  });
  silenceBtn.addEventListener('click', () => {
    if (!audio) return;
    const found = findSound(audio.channels, audio.sampleRate);
    if (!found) { announce(t('The whole file is silent.')); return; }
    modeEl.value = 'keep';
    setSelection(found.start / audio.sampleRate, found.end / audio.sampleRate);
    announce(`${t('Silence at the start and end is left out.')} ${formatTime(selection.start)} - ${formatTime(selection.end)}`);
  });
  downloadBtn.addEventListener('click', () => {
    if (!audio) return;
    const channels = render(audio.channels, audio.sampleRate, options());
    const url = URL.createObjectURL(new Blob([encodeWav(channels, audio.sampleRate, Number(depthEl.value))], { type: 'audio/wav' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = outputName(audio.name);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  });

  /* A sample: a short tune with silence before and after */
  function sample() {
    stopPlayback();
    errorEl.hidden = true;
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
  new ResizeObserver(() => { if (audio) drawWave(); }).observe(waveEl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });
})();
