/* Toolkit: assets/js/tools/microphone-test.js
   Tests a microphone with getUserMedia and the Web Audio API: a live level in
   dBFS with peak hold and clipping, a waveform or spectrum, the settings the
   browser applied, and a five-second recording to play back and save as WAV.
   Nothing is sent anywhere; the microphone stops when the page is hidden. */
(function initMicrophoneTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const FLOOR = -60;
  const CLIP = 0.99;

  const toDb = (value) => (value > 0 ? 20 * Math.log10(value) : -Infinity);

  // RMS and peak of a block of samples in -1..1, also in dBFS.
  function levels(samples) {
    let sum = 0;
    let peak = 0;
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index];
      sum += value * value;
      const size = Math.abs(value);
      if (size > peak) peak = size;
    }
    const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
    return { rms, peak, rmsDb: toDb(rms), peakDb: toDb(peak), clipped: peak >= CLIP };
  }

  // How full the meter is, 0 to 100, for a level between FLOOR and 0 dBFS.
  const meterPercent = (db) => (Number.isFinite(db) ? Math.min(100, Math.max(0, ((db - FLOOR) / -FLOOR) * 100)) : 0);

  function levelState(rmsDb, clipped) {
    if (clipped) return 'Clipping';
    if (!(rmsDb > -50)) return 'Silent';
    if (rmsDb < -35) return 'Quiet';
    if (rmsDb <= -10) return 'Good';
    return 'Loud';
  }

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

  const ERRORS = {
    NotAllowedError: 'Microphone access was denied. Allow it in the browser\'s site settings and try again.',
    SecurityError: 'Microphone access was denied. Allow it in the browser\'s site settings and try again.',
    NotFoundError: 'No microphone was found on this device.',
    NotReadableError: 'The microphone is in use by another app or could not be started. Close the other app and try again.',
    OverconstrainedError: 'The chosen microphone is not available any more. Choose another one.'
  };
  const errorMessage = (error) => ERRORS[error?.name] || 'The microphone could not be started.';

  window.ToolkitMicrophoneTest = Object.freeze({ toDb, levels, meterPercent, levelState, encodeWav, errorMessage });

  /* Page */

  const field = (id) => document.getElementById(id);
  const deviceEl = field('micDevice');
  const viewEl = field('micView');
  const echoEl = field('micEcho');
  const noiseEl = field('micNoise');
  const gainEl = field('micGain');
  const startBtn = field('micStart');
  const stopBtn = field('micStop');
  const errorEl = field('micError');
  const announceEl = field('micAnnounce');
  const meterEl = field('micMeter');
  const fillEl = field('micFill');
  const peakMark = field('micPeakMark');
  const levelEl = field('micLevel');
  const peakEl = field('micPeak');
  const stateEl = field('micState');
  const scope = field('micScope');
  const placeholder = field('micPlaceholder');
  const statsEl = field('micStats');
  const recordBox = field('micRecordBox');
  const recordBtn = field('micRecord');
  const playBtn = field('micPlay');
  const downloadBtn = field('micDownload');
  const recordNote = field('micRecordNote');
  if (!startBtn || !scope) return;

  const supported = Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(window.AudioContext || window.webkitAudioContext);
  let context = null;
  let stream = null;
  let source = null;
  let analyser = null;
  let frame = 0;
  let starting = false;
  let timeData = null;
  let freqData = null;
  let held = { db: -Infinity, at: 0 };
  let clippedAt = -Infinity;
  let lastText = 0;
  let colours = null;
  let recorder = null;
  let recording = null;
  let player = null;
  let countdown = 0;

  const number = (value, digits = 0) => new Intl.NumberFormat(document.documentElement.lang || 'en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  // Decoded audio can overshoot full scale a little; it is shown as 0 dBFS (never -0.0).
  const dbText = (db) => (Number.isFinite(db) && db > FLOOR ? `${number((Math.round(Math.min(db, 0) * 10) / 10) || 0, 1)} dBFS` : `< ${FLOOR} dBFS`);

  function showError(message) {
    errorEl.textContent = message ? t(message) : '';
    errorEl.hidden = !message;
  }

  function readColours() {
    const style = getComputedStyle(document.documentElement);
    const pick = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    colours = { line: pick('--accent', '#888'), grid: pick('--border', '#444'), text: pick('--text-muted', '#888') };
  }

  function setRunning(running) {
    startBtn.hidden = running;
    stopBtn.hidden = !running;
    placeholder.hidden = running;
    recordBox.hidden = !running && !recording;
    recordBtn.disabled = !running || !window.MediaRecorder;
    if (!window.MediaRecorder) recordNote.textContent = t('This browser cannot record audio.');
  }

  async function listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput'); } catch { return; }
    const current = stream?.getAudioTracks()[0]?.getSettings().deviceId || deviceEl.value;
    const options = [new Option(t('Default microphone'), '')];
    devices.forEach((device, index) => {
      if (!device.deviceId || device.deviceId === 'default' || device.deviceId === 'communications') return;
      options.push(new Option(device.label || `${t('Microphone')} ${index + 1}`, device.deviceId));
    });
    deviceEl.replaceChildren(...options);
    deviceEl.value = [...deviceEl.options].some((option) => option.value === current) ? current : '';
  }

  function renderStats() {
    const track = stream?.getAudioTracks()[0];
    if (!track) {
      statsEl.replaceChildren();
      return;
    }
    const settings = track.getSettings ? track.getSettings() : {};
    const onOff = (value) => (value === undefined ? t('Not reported') : t(value ? 'On' : 'Off'));
    const latency = settings.latency || context?.baseLatency;
    const rows = [
      ['Microphone', track.label || t('Unnamed microphone')],
      ['Sample rate', `${number(settings.sampleRate || context.sampleRate)} Hz`],
      ['Channels', settings.channelCount ? String(settings.channelCount) : t('Not reported')],
      ['Echo cancellation', onOff(settings.echoCancellation)],
      ['Noise suppression', onOff(settings.noiseSuppression)],
      ['Automatic gain', onOff(settings.autoGainControl)]
    ];
    if (latency) rows.push(['Latency', `${number(latency * 1000, 1)} ms`]);
    statsEl.replaceChildren(...rows.map(([name, value]) => {
      const group = document.createElement('div');
      group.className = 'dt-stat';
      const term = document.createElement('dt');
      term.textContent = t(name);
      const description = document.createElement('dd');
      description.textContent = value;
      group.append(term, description);
      return group;
    }));
  }

  function draw() {
    const ctx = scope.getContext('2d');
    const { width, height } = scope;
    ctx.clearRect(0, 0, width, height);
    if (viewEl.value === 'spectrum') {
      analyser.getByteFrequencyData(freqData);
      // Bars on a log scale from 40 Hz to the top of the signal.
      const nyquist = context.sampleRate / 2;
      const bars = 96;
      const low = Math.log10(40);
      const high = Math.log10(nyquist);
      const barWidth = width / bars;
      ctx.fillStyle = colours.line;
      for (let bar = 0; bar < bars; bar += 1) {
        const from = 10 ** (low + ((high - low) * bar) / bars);
        const to = 10 ** (low + ((high - low) * (bar + 1)) / bars);
        const first = Math.floor((from / nyquist) * freqData.length);
        const last = Math.max(first, Math.min(freqData.length - 1, Math.floor((to / nyquist) * freqData.length)));
        let value = 0;
        for (let bin = first; bin <= last; bin += 1) value = Math.max(value, freqData[bin]);
        const size = (value / 255) * (height - 18);
        ctx.fillRect(bar * barWidth + 1, height - 18 - size, Math.max(1, barWidth - 2), size);
      }
      ctx.fillStyle = colours.text;
      ctx.font = '12px system-ui, sans-serif';
      for (const [hz, label] of [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']]) {
        if (hz >= nyquist) continue;
        const x = ((Math.log10(hz) - low) / (high - low)) * width;
        ctx.fillText(label, Math.min(width - 48, x + 3), height - 4);
      }
      return;
    }
    ctx.strokeStyle = colours.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    ctx.strokeStyle = colours.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const step = timeData.length / width;
    for (let x = 0; x < width; x += 1) {
      const value = timeData[Math.floor(x * step)];
      const y = (1 - value) * (height / 2);
      if (x) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }

  function tick(now) {
    if (!analyser) return;
    analyser.getFloatTimeDomainData(timeData);
    const level = levels(timeData);
    if (level.clipped) clippedAt = now;
    if (level.peakDb >= held.db || now - held.at > 1500) held = { db: level.peakDb, at: now };
    fillEl.style.width = `${meterPercent(level.rmsDb)}%`;
    peakMark.style.left = `${meterPercent(held.db)}%`;
    const clipping = now - clippedAt < 2000;
    meterEl.classList.toggle('dt-meter--clip', clipping);
    if (now - lastText > 200) {
      lastText = now;
      const state = t(levelState(level.rmsDb, clipping));
      levelEl.textContent = dbText(level.rmsDb);
      peakEl.textContent = dbText(held.db);
      stateEl.textContent = state;
      meterEl.setAttribute('aria-valuenow', String(Math.round(Math.max(FLOOR, Number.isFinite(level.rmsDb) ? level.rmsDb : FLOOR))));
      meterEl.setAttribute('aria-valuetext', `${dbText(level.rmsDb)}, ${state}`);
    }
    draw();
    frame = requestAnimationFrame(tick);
  }

  function stopRecording() {
    clearInterval(countdown);
    countdown = 0;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    stopRecording();
    source?.disconnect();
    source = null;
    analyser = null;
    const wasRunning = Boolean(stream);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    setRunning(false);
    statsEl.replaceChildren();
    fillEl.style.width = '0%';
    peakMark.style.left = '0%';
    meterEl.classList.remove('dt-meter--clip');
    meterEl.setAttribute('aria-valuenow', String(FLOOR));
    meterEl.setAttribute('aria-valuetext', t('Silent'));
    for (const element of [levelEl, peakEl, stateEl]) element.textContent = '-';
    scope.getContext('2d').clearRect(0, 0, scope.width, scope.height);
    if (wasRunning) announceEl.textContent = t('Microphone stopped.');
  }

  async function start() {
    if (starting) return;
    showError('');
    if (!supported) {
      showError('This browser cannot use the microphone here (it needs a secure https page).');
      return;
    }
    starting = true;
    stop();
    const audio = { echoCancellation: echoEl.checked, noiseSuppression: noiseEl.checked, autoGainControl: gainEl.checked };
    if (deviceEl.value) audio.deviceId = { exact: deviceEl.value };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch (error) {
      stream = null;
      starting = false;
      if (error?.name === 'OverconstrainedError' && deviceEl.value) deviceEl.value = '';
      showError(errorMessage(error));
      return;
    }
    starting = false;
    // The tab was hidden while the browser asked: never start the microphone behind the user's back.
    if (document.hidden) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
      showError('The microphone was not started because the tab was hidden while the browser asked. Press Start microphone to try again.');
      return;
    }
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      stop();
      showError('The microphone stopped sending sound. It may have been unplugged or taken by another app.');
    });
    context = context || new (window.AudioContext || window.webkitAudioContext)();
    // Not awaited: without a user gesture some browsers leave the promise pending.
    context.resume().catch(() => {});
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.75;
    // The analyser is not connected to the speakers, so nothing echoes back.
    source.connect(analyser);
    timeData = new Float32Array(analyser.fftSize);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    held = { db: -Infinity, at: 0 };
    clippedAt = -Infinity;
    readColours();
    setRunning(true);
    frame = requestAnimationFrame(tick);
    await listDevices();
    renderStats();
    const track = stream?.getAudioTracks()[0];
    if (track) announceEl.textContent = `${t('Microphone on')}: ${track.label || t('Unnamed microphone')}`;
  }

  function stopPlayback() {
    if (!player) return;
    player.onended = null;
    try { player.stop(); } catch {}
    player = null;
    playBtn.textContent = t('Play the recording');
  }

  function play() {
    if (player) {
      stopPlayback();
      return;
    }
    if (!recording || !context) return;
    player = context.createBufferSource();
    player.buffer = recording;
    player.connect(context.destination);
    player.onended = () => stopPlayback();
    context.resume().catch(() => {});
    player.start();
    playBtn.textContent = t('Stop playback');
  }

  function record() {
    if (!stream || !window.MediaRecorder || countdown) return;
    stopPlayback();
    const chunks = [];
    try { recorder = new MediaRecorder(stream); } catch {
      recordNote.textContent = t('This browser cannot record audio.');
      return;
    }
    recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data); });
    recorder.addEventListener('stop', async () => {
      recordBtn.disabled = !stream;
      recordBtn.textContent = t('Record 5 seconds');
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      try {
        recording = await context.decodeAudioData(await blob.arrayBuffer());
      } catch {
        recording = null;
        recordNote.textContent = t('This browser could not read back its own recording.');
        playBtn.disabled = true;
        downloadBtn.disabled = true;
        return;
      }
      // Stopping the microphone mid-recording hides the box; the recording is still worth keeping.
      recordBox.hidden = false;
      const level = levels(recording.getChannelData(0));
      recordNote.textContent = t(`Recorded ${number(recording.duration, 1)} s, peak ${dbText(level.peakDb)}`);
      playBtn.disabled = false;
      downloadBtn.disabled = false;
      playBtn.focus();
    });
    let left = 5;
    recordBtn.disabled = true;
    recordBtn.textContent = t('Recording…');
    recordNote.textContent = `${t('Recording, seconds left:')} ${left}`;
    recorder.start();
    countdown = setInterval(() => {
      left -= 1;
      if (left > 0) {
        recordNote.textContent = `${t('Recording, seconds left:')} ${left}`;
        return;
      }
      stopRecording();
    }, 1000);
  }

  function download() {
    if (!recording) return;
    const channels = Array.from({ length: recording.numberOfChannels }, (_, index) => recording.getChannelData(index));
    const url = URL.createObjectURL(new Blob([encodeWav(channels, recording.sampleRate)], { type: 'audio/wav' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'microphone-test.wav';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t('Downloaded!'), 'success');
  }

  if (!supported) {
    showError('This browser cannot use the microphone here (it needs a secure https page).');
    startBtn.disabled = true;
  }

  const restart = () => { if (stream) start(); };
  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', () => {
    stop();
    startBtn.focus();
  });
  deviceEl.addEventListener('change', restart);
  for (const element of [echoEl, noiseEl, gainEl]) element.addEventListener('change', restart);
  viewEl.addEventListener('change', () => {
    scope.setAttribute('aria-label', t(viewEl.value === 'spectrum' ? 'Live frequency spectrum of the microphone' : 'Live waveform of the microphone'));
  });
  new MutationObserver(readColours).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  recordBtn.addEventListener('click', record);
  playBtn.addEventListener('click', play);
  downloadBtn.addEventListener('click', download);
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (stream) listDevices(); });
  // Never leave the microphone on behind the user's back.
  document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stop(); });
  window.addEventListener('pagehide', () => {
    stop();
    stopPlayback();
  });
}());
