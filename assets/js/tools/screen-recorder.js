/* Toolkit: assets/js/tools/screen-recorder.js
   Records a screen, a window or a tab with getDisplayMedia and MediaRecorder,
   with the tab or system sound and the microphone mixed in where the browser
   allows it. Recordings stay in the page until they are downloaded; WebM files
   get the duration browsers leave out, so players can seek in them. */
(function initScreenRecorder() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Formats */

  // Label, extension and the MIME types to try, best first.
  const FORMATS = [
    { id: 'mp4', label: 'MP4, H.264', ext: 'mp4', types: ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'] },
    { id: 'vp9', label: 'WebM, VP9', ext: 'webm', types: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'] },
    { id: 'vp8', label: 'WebM, VP8', ext: 'webm', types: ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm'] },
    { id: 'av1', label: 'WebM, AV1', ext: 'webm', types: ['video/webm;codecs=av01,opus', 'video/webm;codecs=av1,opus', 'video/webm;codecs=av01', 'video/webm;codecs=av1'] }
  ];

  // The formats this browser can record, each with the first type it accepts.
  function pickFormats(isSupported) {
    const found = [];
    for (const format of FORMATS) {
      const type = format.types.find((candidate) => {
        try { return isSupported(candidate); } catch { return false; }
      });
      if (type) found.push({ id: format.id, label: format.label, ext: format.ext, type });
    }
    return found;
  }

  /* WebM duration */

  const ID = { EBML: 0x1a45dfa3, SEGMENT: 0x18538067, INFO: 0x1549a966, SCALE: 0x2ad7b1, DURATION: 0x4489, SEEKHEAD: 0x114d9b74, CUES: 0x1c53bb6b, CLUSTER: 0x1f43b675 };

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

  // The header of the element at a position: its ID, size and where its data starts and ends.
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

  // Segment Info of a WebM file: where it is, its time scale and its duration element.
  // The bytes can be only the start of the file, as long as Info is in them.
  function findInfo(bytes) {
    const header = readElement(bytes, 0);
    if (!header || header.id !== ID.EBML) return null;
    const segment = readElement(bytes, header.end);
    if (!segment || segment.id !== ID.SEGMENT) return null;
    let position = segment.start;
    while (position < segment.end) {
      const element = readElement(bytes, position);
      if (!element || element.unknown) return null;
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

  // The duration a WebM file states, in milliseconds, or null.
  function readWebmDuration(buffer) {
    const bytes = new Uint8Array(buffer);
    const info = findInfo(bytes);
    if (!info || !info.duration || !(info.duration.value > 0)) return null;
    return (info.duration.value * info.scale) / 1000000;
  }

  /* Whether an index (SeekHead or Cues) comes before the first Cluster: true,
     false, or null when that cannot be told from these bytes. It walks the
     Segment's elements one by one, so bytes inside the video data that happen
     to look like an index ID are never read as one. */
  function indexBeforeClusters(bytes, segment) {
    const end = Math.min(segment.end, bytes.length);
    for (let position = segment.start; position < end;) {
      const element = readElement(bytes, position);
      if (!element) return null;
      if (element.id === ID.CLUSTER) return false;
      if (element.id === ID.SEEKHEAD || element.id === ID.CUES) return true;
      if (element.unknown) return null;
      position = element.end;
    }
    return null;
  }

  // An 8-byte EBML size.
  function sizeBytes(value) {
    const out = new Uint8Array(8);
    out[0] = 0x01;
    let rest = value;
    for (let index = 7; index >= 1; index -= 1) { out[index] = rest % 256; rest = Math.floor(rest / 256); }
    return out;
  }

  /* Browsers write WebM recordings without a duration, so players cannot seek
     in them. This writes the duration into Segment Info. An empty duration is
     filled in place; otherwise one is added, which moves the data after it, so
     that is done only when no index (SeekHead or Cues) comes before the first
     Cluster. The bytes can be only the start of the file: the rest follows the
     returned bytes unchanged.
     Returns { status, bytes }: written (bytes is the new start), present (the
     file states a duration), index (an index points into the file), or
     unreadable (not WebM as expected, or the bytes end too soon). */
  function patchWebmDuration(bytes, milliseconds) {
    const info = findInfo(bytes);
    if (!info || !(milliseconds > 0)) return { status: 'unreadable', bytes };
    const value = (milliseconds * 1000000) / info.scale;
    if (info.duration) {
      if (info.duration.value > 0) return { status: 'present', bytes };
      const length = info.duration.end - info.duration.start;
      if (length !== 8 && length !== 4) return { status: 'unreadable', bytes };
      const copy = bytes.slice();
      const view = new DataView(copy.buffer, info.duration.start, length);
      if (length === 8) view.setFloat64(0, value);
      else view.setFloat32(0, value);
      return { status: 'written', bytes: copy };
    }
    const index = indexBeforeClusters(bytes, info.segment);
    if (index !== false) return { status: index ? 'index' : 'unreadable', bytes };
    const { element, segment } = info;
    const duration = new Uint8Array(11);
    duration.set([0x44, 0x89, 0x88]);
    new DataView(duration.buffer).setFloat64(3, value);
    const idStart = infoStart(bytes, element);
    // Info's size is rewritten in 8 bytes; a known Segment size grows by what was added.
    const added = duration.length + 8 - element.sizeLength;
    const parts = [
      bytes.subarray(0, segment.sizeAt),
      segment.unknown ? bytes.subarray(segment.sizeAt, segment.start) : sizeBytes(segment.end - segment.start + added),
      bytes.subarray(segment.start, idStart),
      bytes.subarray(idStart, element.sizeAt),
      sizeBytes(element.end - element.start + duration.length),
      bytes.subarray(element.start, element.end),
      duration,
      bytes.subarray(element.end)
    ];
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return { status: 'written', bytes: out };
  }

  // The same for a whole file in memory; the file comes back as it was when nothing is written.
  function fixWebmDuration(buffer, milliseconds) {
    const result = patchWebmDuration(new Uint8Array(buffer), milliseconds);
    return result.status === 'written' ? result.bytes.buffer : buffer;
  }

  /* The same for a recording: only the start of the file is read and changed,
     and the new file is made of that start and the rest of the old one, so a
     long recording is never copied in memory. Returns { blob, status }. */
  async function fixWebmBlob(blob, milliseconds) {
    let status = 'unreadable';
    for (const size of [65536, 1048576]) {
      const head = new Uint8Array(await blob.slice(0, size).arrayBuffer());
      const result = patchWebmDuration(head, milliseconds);
      status = result.status;
      if (status === 'written') return { blob: new Blob([result.bytes, blob.slice(head.length)], { type: blob.type }), status };
      // Only an unreadable start is worth reading again, and only when there is more of it.
      if (status !== 'unreadable' || head.length >= blob.size) break;
    }
    return { blob, status };
  }

  // Where an element's ID starts, from where its size starts.
  function infoStart(bytes, element) {
    for (let length = 1; length <= 4; length += 1) {
      const id = readVint(bytes, element.sizeAt - length, true);
      if (id && id.length === length && id.value === ID.INFO) return element.sizeAt - length;
    }
    return element.sizeAt - 4;
  }

  /* Text */

  // 75 500 ms → "1:15", an hour or more → "1:02:03".
  function formatClock(milliseconds) {
    const total = Math.max(0, Math.floor(milliseconds / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
  }

  const pad = (value) => String(value).padStart(2, '0');
  // screen-recording-2026-12-09-14-05-09.webm, in local time.
  const fileName = (date, ext) => `screen-recording-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.${ext}`;

  const ERRORS = {
    NotAllowedError: 'Screen sharing was cancelled or is blocked. Press Start recording and choose what to share.',
    SecurityError: 'Screen sharing is blocked on this page by the browser\'s settings.',
    NotFoundError: 'There is nothing this browser can share.',
    NotReadableError: 'The screen could not be captured. The system may block it: on a Mac, allow screen recording for the browser in System Settings, Privacy and Security.',
    AbortError: 'The screen could not be captured. Try again.'
  };
  const errorMessage = (error) => ERRORS[error?.name] || 'The recording could not be started.';

  window.ToolkitScreenRecorder = Object.freeze({ pickFormats, fixWebmDuration, fixWebmBlob, readWebmDuration, formatClock, fileName, errorMessage });

  /* Page */

  const field = (id) => document.getElementById(id);
  const formatEl = field('srFormat');
  const qualityEl = field('srQuality');
  const rateEl = field('srRate');
  const systemEl = field('srSystem');
  const micEl = field('srMic');
  const countdownEl = field('srCountdown');
  const startBtn = field('srStart');
  const pauseBtn = field('srPause');
  const stopBtn = field('srStop');
  const errorEl = field('srError');
  const noteEl = field('srNote');
  const announceEl = field('srAnnounce');
  const stage = field('srStage');
  const preview = field('srPreview');
  const placeholder = field('srPlaceholder');
  const countEl = field('srCount');
  const timeEl = field('srTime');
  const sizeEl = field('srSize');
  const stateEl = field('srState');
  const takesBox = field('srTakesBox');
  const takesEl = field('srTakes');
  if (!formatEl || !startBtn || !preview) return;

  const supported = Boolean(navigator.mediaDevices?.getDisplayMedia) && typeof window.MediaRecorder === 'function';
  const formats = supported ? pickFormats((type) => MediaRecorder.isTypeSupported(type)) : [];

  let session = null;
  let takeCount = 0;
  const takes = [];

  const announce = (text) => { announceEl.textContent = text; };
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${(bytes / 1048576).toFixed(1)} MB`);

  function showError(text) {
    errorEl.textContent = t(text);
    errorEl.hidden = false;
  }

  function setState(text) {
    stateEl.textContent = t(text);
  }

  function fillFormats() {
    formatEl.replaceChildren(...formats.map((format) => {
      const option = document.createElement('option');
      option.value = format.id;
      option.textContent = format.label;
      return option;
    }));
    if (!formats.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = t('None available');
      formatEl.append(option);
    }
  }

  function setControls(recording) {
    for (const element of [formatEl, qualityEl, rateEl, systemEl, micEl, countdownEl]) element.disabled = recording;
    startBtn.hidden = recording;
    pauseBtn.hidden = !recording;
    stopBtn.hidden = !recording;
  }

  function stopTracks(streams) {
    for (const stream of streams) for (const track of stream?.getTracks() || []) track.stop();
  }

  /* Tab or system sound and the microphone become one track; one source is
     used as it is. The audio context is made when Start is pressed, while the
     click still counts as the person's own action: one made later, after the
     sharing and microphone prompts, can start suspended and record silence. */
  function newAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    try { return AudioContextClass ? new AudioContextClass() : null; } catch { return null; }
  }

  function mixAudio(sources, context) {
    const tracks = sources.flatMap((stream) => stream.getAudioTracks());
    if (tracks.length <= 1 || !context) return { tracks, context: null };
    context.resume().catch(() => {});
    const destination = context.createMediaStreamDestination();
    for (const track of tracks) context.createMediaStreamSource(new MediaStream([track])).connect(destination);
    return { tracks: destination.stream.getAudioTracks(), context };
  }

  function elapsed() {
    if (!session?.startedAt) return 0;
    const now = session.pausedAt || performance.now();
    return now - session.startedAt - session.pausedFor;
  }

  function tick() {
    if (!session) return;
    // Sharing can end without an event reaching the page; the track's state still says so.
    if (session.stream.getVideoTracks()[0]?.readyState === 'ended') { stop(); return; }
    timeEl.textContent = formatClock(elapsed());
    sizeEl.textContent = formatSize(session.bytes);
  }

  async function start() {
    errorEl.hidden = true;
    noteEl.hidden = true;
    const format = formats.find((item) => item.id === formatEl.value) || formats[0];
    if (!format) return;
    const rate = Number(rateEl.value) || 30;
    // Two sound sources need mixing; see mixAudio.
    const mixer = systemEl.checked && micEl.checked ? newAudioContext() : null;
    let display;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: rate, max: rate } },
        audio: systemEl.checked,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        systemAudio: 'include'
      });
    } catch (error) {
      mixer?.close().catch(() => {});
      showError(errorMessage(error));
      return;
    }
    let microphone = null;
    const notes = [];
    if (micEl.checked) {
      try {
        microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        notes.push(t('The microphone could not be started, so it is not in the recording.'));
      }
    }
    if (systemEl.checked && !display.getAudioTracks().length) {
      notes.push(t('This browser or the chosen screen gave no sound. Chrome and Edge share the sound of a tab, and of the whole screen on Windows.'));
    }
    if (notes.length) {
      noteEl.textContent = notes.join(' ');
      noteEl.hidden = false;
    }
    const video = display.getVideoTracks()[0];
    const { tracks, context } = mixAudio([display, microphone].filter(Boolean), mixer);
    if (mixer && !context) mixer.close().catch(() => {});
    const stream = new MediaStream([video, ...tracks]);
    session = { format, display, microphone, context, stream, recorder: null, chunks: [], bytes: 0, startedAt: 0, pausedAt: 0, pausedFor: 0, timer: 0, cancelled: false, countdown: 0 };
    preview.srcObject = display;
    preview.play().catch(() => {});
    stage.classList.add('dt-stage--live');
    placeholder.hidden = true;
    setControls(true);
    pauseBtn.disabled = true;
    video.addEventListener('ended', () => stop());
    if (countdownEl.checked) {
      setState('Starting');
      for (let left = 3; left > 0; left -= 1) {
        if (!session || session.cancelled) return;
        countEl.textContent = String(left);
        countEl.hidden = false;
        announce(String(left));
        await new Promise((resolve) => { session.countdown = setTimeout(resolve, 1000); });
      }
      countEl.hidden = true;
      if (!session || session.cancelled) return;
    }
    record();
  }

  function record() {
    const current = session;
    const bits = Number(qualityEl.value) * 1000;
    let recorder;
    try {
      recorder = new MediaRecorder(current.stream, { mimeType: current.format.type, videoBitsPerSecond: bits, audioBitsPerSecond: 128000 });
    } catch {
      try { recorder = new MediaRecorder(current.stream); } catch (error) { finish(current); showError(errorMessage(error)); return; }
    }
    current.recorder = recorder;
    recorder.addEventListener('dataavailable', (event) => {
      if (!event.data?.size) return;
      current.chunks.push(event.data);
      current.bytes += event.data.size;
    });
    recorder.addEventListener('stop', () => save(current));
    recorder.addEventListener('error', () => { showError('The recording stopped because of an error in the browser.'); stop(); });
    try {
      recorder.start(1000);
    } catch (error) {
      finish(current);
      setState('Stopped');
      showError(errorMessage(error));
      return;
    }
    current.startedAt = performance.now();
    current.timer = setInterval(tick, 250);
    pauseBtn.disabled = false;
    setState('Recording…');
    stage.classList.add('sr-stage--recording');
    announce(t('Recording started.'));
    tick();
  }

  function pause() {
    const recorder = session?.recorder;
    if (!recorder) return;
    if (recorder.state === 'recording') {
      recorder.pause();
      session.pausedAt = performance.now();
      pauseBtn.textContent = t('Resume');
      setState('Paused');
      stage.classList.remove('sr-stage--recording');
      announce(t('Paused.'));
    } else if (recorder.state === 'paused') {
      recorder.resume();
      session.pausedFor += performance.now() - session.pausedAt;
      session.pausedAt = 0;
      pauseBtn.textContent = t('Pause');
      setState('Recording…');
      stage.classList.add('sr-stage--recording');
      announce(t('Recording again.'));
    }
  }

  function stop() {
    const current = session;
    if (!current || current.stopping) return;
    current.stopping = true;
    current.cancelled = true;
    clearTimeout(current.countdown);
    countEl.hidden = true;
    if (current.recorder && current.recorder.state !== 'inactive') {
      if (current.pausedAt) { current.pausedFor += performance.now() - current.pausedAt; current.pausedAt = 0; }
      current.duration = elapsed();
      current.width = preview.videoWidth;
      current.height = preview.videoHeight;
      setState('Saving');
      current.recorder.stop();
    } else {
      setState('Stopped');
    }
    finish(current);
  }

  // Turns everything off; the recording itself is saved by the recorder's stop event.
  function finish(current) {
    clearInterval(current.timer);
    stopTracks([current.display, current.microphone]);
    current.context?.close().catch(() => {});
    if (session === current) session = null;
    preview.srcObject = null;
    stage.classList.remove('dt-stage--live', 'sr-stage--recording');
    placeholder.hidden = false;
    pauseBtn.textContent = t('Pause');
    setControls(false);
  }

  async function save(current) {
    if (!current.chunks.length) { setState('Stopped'); return; }
    const type = current.chunks[0].type || current.format.type.split(';')[0];
    let blob = new Blob(current.chunks, { type });
    // Players can seek only in a WebM file that states its duration.
    let seekable = true;
    if (current.format.ext === 'webm' && current.duration > 0) {
      try {
        const fixed = await fixWebmBlob(blob, current.duration);
        blob = fixed.blob;
        seekable = fixed.status === 'written' || fixed.status === 'present';
      } catch { seekable = false; }
    }
    takeCount += 1;
    addTake({ blob, number: takeCount, duration: current.duration, format: current.format, width: current.width, height: current.height, date: new Date(), seekable });
    timeEl.textContent = formatClock(current.duration);
    sizeEl.textContent = formatSize(blob.size);
    setState('Saved');
    announce(t('Recording saved below. Download it before you leave the page.'));
  }

  function addTake(take) {
    take.url = URL.createObjectURL(take.blob);
    take.saved = false;
    takes.push(take);
    const item = document.createElement('li');
    item.className = 'sr-take';
    const video = document.createElement('video');
    video.className = 'sr-take__video';
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.src = take.url;
    video.setAttribute('aria-label', `${t('Recording')} ${take.number}`);
    const meta = document.createElement('p');
    meta.className = 'sr-take__meta';
    meta.dataset.i18nSkip = '';
    const parts = [`${t('Recording')} ${take.number}`, formatClock(take.duration), formatSize(take.blob.size), take.format.label];
    if (take.width && take.height) parts.push(`${take.width}\u00a0×\u00a0${take.height}`);
    meta.textContent = parts.join(' · ');
    const extra = [];
    if (!take.seekable) {
      const warning = document.createElement('p');
      warning.className = 'sr-take__warning';
      warning.textContent = t('The length could not be written into this file, so some players cannot skip around in it. It plays from the start as normal.');
      extra.push(warning);
    }
    const actions = document.createElement('div');
    actions.className = 'mt-toolbar';
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'btn btn--primary btn--sm';
    download.textContent = t('Download');
    download.addEventListener('click', () => {
      const anchor = document.createElement('a');
      anchor.href = take.url;
      anchor.download = fileName(take.date, take.format.ext);
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      take.saved = true;
      if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn--ghost btn--sm';
    remove.textContent = t('Delete');
    remove.addEventListener('click', () => {
      URL.revokeObjectURL(take.url);
      takes.splice(takes.indexOf(take), 1);
      item.remove();
      takesBox.hidden = !takes.length;
      announce(t('Recording deleted.'));
      startBtn.focus();
    });
    actions.append(download, remove);
    item.append(video, meta, ...extra, actions);
    takesEl.prepend(item);
    takesBox.hidden = false;
  }

  fillFormats();
  if (!supported || !formats.length) {
    startBtn.disabled = true;
    showError('This browser cannot record the screen. Screen recording works in Chrome, Edge, Firefox and Safari on a computer; phones and tablets do not allow it.');
  }
  setState('Ready');

  startBtn.addEventListener('click', start);
  pauseBtn.addEventListener('click', pause);
  stopBtn.addEventListener('click', stop);
  // Leaving the page loses recordings that were not downloaded.
  window.addEventListener('beforeunload', (event) => {
    if (session || takes.some((take) => !take.saved)) { event.preventDefault(); event.returnValue = ''; }
  });
})();
