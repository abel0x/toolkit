/* Toolkit: assets/js/tools/speaker-test.js
   Tests speakers and headphones with the Web Audio API: pink noise on the
   left, the right or both, an in-phase and out-of-phase test, a logarithmic
   frequency sweep and a tone generator that can save its tone as a WAV file.
   Every sound stops when the page is hidden or left. */
(function initSpeakerTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const MIN_HZ = 20;
  const MAX_HZ = 20000;
  const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const dbToGain = (db) => 10 ** (db / 20);
  const clampFrequency = (value) => Math.min(MAX_HZ, Math.max(MIN_HZ, Number.isFinite(value) ? value : 440));

  // The tone slider runs 0..1000 on a logarithmic scale from 20 Hz to 20 kHz.
  const sliderToFrequency = (position) => MIN_HZ * (MAX_HZ / MIN_HZ) ** (position / 1000);
  const frequencyToSlider = (frequency) => Math.round((1000 * Math.log(clampFrequency(frequency) / MIN_HZ)) / Math.log(MAX_HZ / MIN_HZ));

  // The nearest note of equal temperament with A4 at 440 Hz, and how far off it is in cents.
  function noteName(frequency) {
    if (!(frequency > 0)) return null;
    const midi = 69 + 12 * Math.log2(frequency / 440);
    const nearest = Math.round(midi);
    let cents = Math.round((midi - nearest) * 100);
    if (Object.is(cents, -0)) cents = 0;
    return { note: `${NOTES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`, cents };
  }

  // The frequency of an exponential sweep after `elapsed` of `duration` seconds.
  const sweepFrequency = (from, to, duration, elapsed) => from * (to / from) ** Math.min(1, Math.max(0, elapsed / duration));

  // 16-bit PCM WAV from one Float32Array per channel.
  function encodeWav(channels, sampleRate) {
    const count = channels.length;
    const frames = count ? channels[0].length : 0;
    const dataSize = frames * count * 2;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const text = (offset, value) => { for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); };
    text(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, count, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * count * 2, true);
    view.setUint16(32, count * 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, dataSize, true);
    let offset = 44;
    for (let frame = 0; frame < frames; frame += 1) {
      for (let channel = 0; channel < count; channel += 1) {
        const value = Math.max(-1, Math.min(1, channels[channel][frame]));
        view.setInt16(offset, value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff), true);
        offset += 2;
      }
    }
    return buffer;
  }

  // Connects a mono node to the left, the right or both inputs of a stereo merger.
  function route(context, node, channel, invertRight = false) {
    const merger = context.createChannelMerger(2);
    if (channel !== 'right') node.connect(merger, 0, 0);
    if (channel !== 'left') {
      if (invertRight) {
        const invert = context.createGain();
        invert.gain.value = -1;
        node.connect(invert);
        invert.connect(merger, 0, 1);
      } else {
        node.connect(merger, 0, 1);
      }
    }
    return merger;
  }

  // The tone the generator plays, rendered offline: band-limited like the live one.
  async function renderTone({ frequency, type = 'sine', seconds = 10, channel = 'both', gainDb = -20, sampleRate = 48000 }) {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const context = new Offline(2, Math.round(seconds * sampleRate), sampleRate);
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.value = clampFrequency(frequency);
    const envelope = context.createGain();
    const level = dbToGain(gainDb);
    envelope.gain.setValueAtTime(0, 0);
    envelope.gain.linearRampToValueAtTime(level, 0.01);
    envelope.gain.setValueAtTime(level, seconds - 0.01);
    envelope.gain.linearRampToValueAtTime(0, seconds);
    oscillator.connect(envelope);
    route(context, envelope, channel).connect(context.destination);
    oscillator.start(0);
    oscillator.stop(seconds);
    return context.startRendering();
  }

  window.ToolkitSpeakerTest = Object.freeze({ dbToGain, clampFrequency, sliderToFrequency, frequencyToSlider, noteName, sweepFrequency, encodeWav, renderTone });

  /* Page */

  const field = (id) => document.getElementById(id);
  const volumeEl = field('spVolume');
  const volumeOut = field('spVolumeOut');
  const announceEl = field('spAnnounce');
  const leftBox = field('spLeftBox');
  const rightBox = field('spRightBox');
  const alternateBtn = field('spAlternate');
  const fromEl = field('spFrom');
  const toEl = field('spTo');
  const durationEl = field('spDuration');
  const sweepBtn = field('spSweep');
  const sweepFreqEl = field('spSweepFreq');
  const sweepBar = field('spSweepBar');
  const freqEl = field('spFreq');
  const sliderEl = field('spFreqSlider');
  const waveEl = field('spWave');
  const channelEl = field('spChannel');
  const toneBtn = field('spTone');
  const downloadBtn = field('spDownload');
  const noteEl = field('spNote');
  if (!toneBtn || !volumeEl) return;

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const number = (value, digits = 0) => new Intl.NumberFormat(document.documentElement.lang || 'en', { maximumFractionDigits: digits }).format(value);
  const hz = (value) => (value >= 1000 ? `${number(value / 1000, value >= 10000 ? 1 : 2)} kHz` : `${number(value, value < 100 ? 1 : 0)} Hz`);

  let context = null;
  let master = null;
  let noise = null;
  let active = null;

  function audio() {
    if (!context) {
      context = new AudioContextClass();
      master = context.createGain();
      master.gain.value = dbToGain(Number(volumeEl.value));
      master.connect(context.destination);
    }
    // Not awaited: without a user gesture some browsers leave the promise pending.
    context.resume().catch(() => {});
    return context;
  }

  // Three seconds of pink noise (Paul Kellet's filter), looped without a click:
  // the noise that follows the loop's end is crossfaded into its start.
  function pinkNoise() {
    if (noise) return noise;
    const length = context.sampleRate * 3;
    const fade = Math.round(context.sampleRate * 0.05);
    noise = context.createBuffer(1, length, context.sampleRate);
    const data = noise.getChannelData(0);
    const raw = new Float32Array(length + fade);
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      raw[index] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
    }
    // Equal-power crossfade (the two noises are unrelated), so the level stays even.
    data.set(raw.subarray(0, length));
    for (let index = 0; index < fade; index += 1) {
      const angle = (index / fade) * Math.PI / 2;
      data[index] = raw[index] * Math.sin(angle) + raw[length + index] * Math.cos(angle);
    }
    let peak = 0;
    for (let index = 0; index < length; index += 1) peak = Math.max(peak, Math.abs(data[index]));
    for (let index = 0; index < length; index += 1) data[index] = (data[index] / peak) * 0.9;
    return noise;
  }

  function envelope(start) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(1, start + 0.02);
    return gain;
  }

  function light(left, right) {
    leftBox.classList.toggle('sp-speaker--on', left);
    rightBox.classList.toggle('sp-speaker--on', right);
  }

  function setLabel(button, playing) {
    if (!button) return;
    button.textContent = t(playing ? 'Stop' : button.dataset.label);
  }

  function stopAll(announce = true) {
    if (!active) return;
    const current = active;
    active = null;
    const message = current.stop();
    setLabel(current.button, false);
    light(false, false);
    if (announce) announceEl.textContent = message || t('Sound stopped.');
  }

  // Starts a sound owned by one button; pressing that button again stops it.
  function play(button, start) {
    if (active && active.button === button) {
      stopAll();
      return;
    }
    stopAll(false);
    audio();
    active = { button, ...start() };
    setLabel(button, true);
  }

  // Ends sources with a short fade so nothing clicks.
  function fadeOut(gain, sources) {
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + 0.03);
    for (const source of sources) {
      try { source.stop(now + 0.05); } catch {}
    }
  }

  function noiseSource() {
    const source = context.createBufferSource();
    source.buffer = pinkNoise();
    source.loop = true;
    return source;
  }

  const CHANNEL_NAMES = { left: 'Left', right: 'Right', both: 'Both' };

  function burst(channel) {
    // A start a moment ahead cannot fall in the past, which would click.
    const now = context.currentTime + 0.02;
    const source = noiseSource();
    const gain = envelope(now);
    gain.gain.setValueAtTime(1, now + 1.8);
    gain.gain.linearRampToValueAtTime(0, now + 1.85);
    source.connect(gain);
    const merger = route(context, gain, channel);
    merger.connect(master);
    source.start(now);
    source.stop(now + 1.9);
    light(channel !== 'right', channel !== 'left');
    announceEl.textContent = `${t('Playing')}: ${t(CHANNEL_NAMES[channel])}`;
    source.onended = () => { if (active?.source === source) stopAll(false); };
    return { source, stop: () => fadeOut(gain, [source]) };
  }

  // Left for a second, then right, until stopped (at most a minute).
  function alternate() {
    const now = context.currentTime + 0.02;
    const source = noiseSource();
    const left = context.createGain();
    const right = context.createGain();
    const cycle = 2.6;
    const cycles = 23;
    for (const gain of [left, right]) gain.gain.setValueAtTime(0, 0);
    for (let index = 0; index < cycles; index += 1) {
      const start = now + index * cycle;
      for (const [gain, offset] of [[left, 0], [right, 1.3]]) {
        gain.gain.setValueAtTime(0, start + offset);
        gain.gain.linearRampToValueAtTime(1, start + offset + 0.02);
        gain.gain.setValueAtTime(1, start + offset + 0.98);
        gain.gain.linearRampToValueAtTime(0, start + offset + 1);
      }
    }
    const merger = context.createChannelMerger(2);
    source.connect(left);
    source.connect(right);
    left.connect(merger, 0, 0);
    right.connect(merger, 0, 1);
    merger.connect(master);
    source.start(now);
    source.stop(now + cycles * cycle);
    let shown = '';
    const timer = setInterval(() => {
      const phase = (context.currentTime - now) % cycle;
      const side = phase < 1 ? 'left' : phase >= 1.3 && phase < 2.3 ? 'right' : '';
      light(side === 'left', side === 'right');
      if (side && side !== shown) announceEl.textContent = `${t('Playing')}: ${t(CHANNEL_NAMES[side])}`;
      shown = side;
    }, 50);
    source.onended = () => { if (active?.source === source) stopAll(false); };
    return {
      source,
      stop: () => {
        clearInterval(timer);
        fadeOut(left, [source]);
        fadeOut(right, []);
      }
    };
  }

  function phase(inverted) {
    const now = context.currentTime + 0.02;
    const source = noiseSource();
    const gain = envelope(now);
    source.connect(gain);
    route(context, gain, 'both', inverted).connect(master);
    source.start(now);
    light(true, true);
    announceEl.textContent = `${t('Playing')}: ${t(inverted ? 'Out of phase' : 'In phase')}`;
    return { source, stop: () => fadeOut(gain, [source]) };
  }

  function sweep() {
    const from = Number(fromEl.value);
    const to = Math.max(from * 2, Number(toEl.value));
    const duration = Number(durationEl.value);
    const now = context.currentTime + 0.02;
    const oscillator = context.createOscillator();
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + duration);
    const gain = envelope(now);
    gain.gain.setValueAtTime(1, now + duration - 0.03);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    oscillator.connect(gain);
    route(context, gain, 'both').connect(master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.01);
    light(true, true);
    let frame = 0;
    let last = from;
    const step = () => {
      const elapsed = context.currentTime - now;
      last = sweepFrequency(from, to, duration, elapsed);
      sweepFreqEl.textContent = hz(last);
      sweepBar.style.width = `${Math.min(100, Math.max(0, (elapsed / duration) * 100))}%`;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    oscillator.onended = () => { if (active?.source === oscillator) stopAll(false); };
    return {
      source: oscillator,
      stop: () => {
        cancelAnimationFrame(frame);
        fadeOut(gain, [oscillator]);
        sweepFreqEl.textContent = hz(last);
        return `${t('Sweep stopped at')} ${hz(last)}`;
      }
    };
  }

  function toneSettings() {
    return { frequency: clampFrequency(Number(freqEl.value)), type: waveEl.value, channel: channelEl.value };
  }

  function tone() {
    const settings = toneSettings();
    const now = context.currentTime + 0.02;
    const oscillator = context.createOscillator();
    oscillator.type = settings.type;
    oscillator.frequency.setValueAtTime(settings.frequency, now);
    const gain = envelope(now);
    oscillator.connect(gain);
    let merger = route(context, gain, settings.channel);
    merger.connect(master);
    let channel = settings.channel;
    let stopped = false;
    let reroute = 0;
    oscillator.start(now);
    light(settings.channel !== 'right', settings.channel !== 'left');
    announceEl.textContent = `${t('Playing')}: ${hz(settings.frequency)}`;
    return {
      source: oscillator,
      tone: true,
      update() {
        const next = toneSettings();
        oscillator.type = next.type;
        oscillator.frequency.setTargetAtTime(next.frequency, context.currentTime, 0.015);
        light(next.channel !== 'right', next.channel !== 'left');
        if (next.channel === channel) return;
        channel = next.channel;
        // Fade out, move to the other channel and fade back in, so it does not click.
        const at = context.currentTime;
        gain.gain.cancelScheduledValues(at);
        gain.gain.setValueAtTime(gain.gain.value, at);
        gain.gain.linearRampToValueAtTime(0, at + 0.015);
        clearTimeout(reroute);
        reroute = setTimeout(() => {
          if (stopped) return;
          gain.disconnect();
          merger.disconnect();
          merger = route(context, gain, channel);
          merger.connect(master);
          const back = context.currentTime;
          gain.gain.setValueAtTime(0, back);
          gain.gain.linearRampToValueAtTime(1, back + 0.015);
        }, 25);
      },
      stop: () => {
        stopped = true;
        clearTimeout(reroute);
        fadeOut(gain, [oscillator]);
      }
    };
  }

  function renderNote() {
    const frequency = clampFrequency(Number(freqEl.value));
    const note = noteName(frequency);
    if (!note) noteEl.textContent = '';
    else noteEl.textContent = note.cents ? `${note.note} ${note.cents > 0 ? '+' : '−'}${number(Math.abs(note.cents))} ${t('cents')}` : note.note;
  }

  // nav.js fills the track on input; a value set here needs the same.
  function moveSlider(position) {
    sliderEl.value = String(position);
    sliderEl.style.setProperty('--val', `${Number(sliderEl.value) / 10}%`);
  }

  function setFrequency(value, fromSlider = false) {
    const frequency = clampFrequency(value);
    const rounded = frequency >= 100 ? Math.round(frequency) : Math.round(frequency * 10) / 10;
    freqEl.value = String(rounded);
    if (!fromSlider) moveSlider(frequencyToSlider(rounded));
    renderNote();
    if (active?.tone) active.update();
  }

  async function download() {
    if (!(window.OfflineAudioContext || window.webkitOfflineAudioContext)) {
      showToast(t('This browser cannot make audio files.'), 'error');
      return;
    }
    const settings = toneSettings();
    downloadBtn.disabled = true;
    try {
      const buffer = await renderTone({ ...settings, gainDb: Number(volumeEl.value) });
      const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
      const url = URL.createObjectURL(new Blob([encodeWav(channels, buffer.sampleRate)], { type: 'audio/wav' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `tone-${String(Math.round(settings.frequency * 10) / 10).replace('.', '_')}hz-${settings.type}-${settings.channel}.wav`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(t('Downloaded!'), 'success');
    } catch {
      showToast(t('This browser cannot make audio files.'), 'error');
    } finally {
      downloadBtn.disabled = false;
    }
  }

  function renderVolume() {
    const db = Number(volumeEl.value);
    volumeOut.textContent = `${number(db)} dB`;
    volumeEl.setAttribute('aria-valuetext', `${number(db)} dB`);
    if (master) master.gain.setTargetAtTime(dbToGain(db), context.currentTime, 0.02);
  }

  if (!AudioContextClass) {
    document.querySelectorAll('.card button').forEach((button) => { button.disabled = true; });
    announceEl.textContent = t('This browser cannot play generated sound.');
  }

  volumeEl.addEventListener('input', renderVolume);
  alternateBtn.addEventListener('click', () => play(alternateBtn, alternate));
  document.querySelectorAll('[data-channel]').forEach((button) => {
    button.addEventListener('click', () => play(button, () => burst(button.dataset.channel)));
  });
  document.querySelectorAll('[data-phase]').forEach((button) => {
    button.addEventListener('click', () => play(button, () => phase(button.dataset.phase === 'out')));
  });
  sweepBtn.addEventListener('click', () => play(sweepBtn, sweep));
  toneBtn.addEventListener('click', () => play(toneBtn, tone));
  downloadBtn.addEventListener('click', download);
  freqEl.addEventListener('input', () => {
    const value = Number(freqEl.value);
    if (value >= MIN_HZ && value <= MAX_HZ) {
      moveSlider(frequencyToSlider(value));
      renderNote();
      if (active?.tone) active.update();
    }
  });
  freqEl.addEventListener('change', () => setFrequency(Number(freqEl.value)));
  sliderEl.addEventListener('input', () => setFrequency(sliderToFrequency(Number(sliderEl.value)), true));
  sliderEl.addEventListener('keydown', (event) => {
    // Arrow keys step a semitone, which is easier to hear than one slider step.
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const up = event.key === 'ArrowUp' || event.key === 'ArrowRight';
    setFrequency(clampFrequency(Number(freqEl.value)) * 2 ** ((up ? 1 : -1) / 12));
  });
  document.querySelectorAll('[data-freq]').forEach((button) => {
    button.addEventListener('click', () => setFrequency(Number(button.dataset.freq)));
  });
  for (const element of [waveEl, channelEl]) element.addEventListener('change', () => { if (active?.tone) active.update(); });
  // Never leave a tone playing behind the user's back.
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAll(false); });
  window.addEventListener('pagehide', () => stopAll(false));

  renderVolume();
  renderNote();
}());
