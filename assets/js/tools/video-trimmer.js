/* Toolkit: assets/js/tools/video-trimmer.js
   Cuts a part out of a video without re-encoding it, with the frames and
   the sound copied as they are (assets/js/core/video-file.js), so nothing
   loses quality and even long videos are cut in moments. A part with
   pictures starts on a keyframe: the one before the chosen start, or the
   one after it. The sound alone can be kept instead. No upload. */
(function initVideoTrimmer() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  if (!window.ToolkitVideoFile) return;
  const { open, trim, keyframes, hasSound, VideoFileError } = window.ToolkitVideoFile;
  /* The messages of core/video-file.js, written here so that the page's
     Turkish pack has them (that file's words are not scanned). */
  const FILE_MESSAGES = [
    'This file has no sound to keep.',
    'No frame of the video falls in that part.',
    'The video has no keyframe to start from.',
    'This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.',
    'This WebM file has no segment, so it cannot be read. It may be incomplete.',
    'This WebM file has no track list, so it cannot be read. It may be incomplete.',
    'This file has no video or audio track to cut.',
    'This file is not an MP4, MOV, WebM or Matroska video.'
  ];
  void FILE_MESSAGES;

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
  const keepEl = field('vtKeep');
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
    // Sound alone needs no keyframe.
    if (keepEl.value === 'sound') return { start, end, from: start, sound: true };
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
      if (current.sound) noteEl.textContent = t('Only the sound is kept, so the part starts where you chose or a few hundredths of a second before.');
      else if (!source.keys) noteEl.textContent = t('This file has no picture, so the part starts where you chose or a few hundredths of a second before.');
      else if (Math.abs(current.from - current.start) < 0.0005) noteEl.textContent = t('The start is on a keyframe, so the part starts exactly there.');
      else noteEl.textContent = tv('There is no keyframe at {{start}}, so the part starts at the keyframe at {{from}}.', { start: formatTime(current.start), from: formatTime(current.from) });
    }
    cutBtn.disabled = busy || !source;
    snapEl.disabled = !source || !source.keys || keepEl.value === 'sound';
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
      showError(error instanceof VideoFileError ? error.message : 'This video could not be read. The file may be damaged or in a format this tool does not cut.');
      return;
    }
    if (ticket !== opening) return;
    const url = await window.ToolkitMedia.fileUrl(file);
    if (ticket !== opening) { URL.revokeObjectURL(url); return; }
    const keys = keyframes(opened);
    source = { file, opened, keys, url, duration: opened.duration, name: file.name, ext: extensionFor(file.name, opened.kind) };
    noPlayEl.hidden = true;
    // Sound only is offered when there is sound to keep.
    const soundOption = keepEl.querySelector('option[value="sound"]');
    soundOption.disabled = !hasSound(opened);
    if (soundOption.disabled) keepEl.value = 'all';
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
      const made = await trim(mine.opened, current.from, current.end, { soundOnly: Boolean(current.sound) });
      // Another video was opened while this one was being cut.
      if (source !== mine) return;
      // Sound alone keeps its kind of file: M4A from an MP4 or MOV, WebM from a WebM, MKA from an MKV.
      const extension = !current.sound ? mine.ext : mine.opened.kind === 'webm' ? (mine.ext === 'webm' ? 'webm' : 'mka') : 'm4a';
      const name = `${window.ToolkitMedia.baseName(mine.name)}-${formatTime(made.from).replace(/:/g, '-')}.${extension}`;
      result = { blob: made.blob, url: URL.createObjectURL(made.blob), name };
      outputEl.src = result.url;
      sizeEl.textContent = `${formatSize(made.blob.size)} · ${formatTime(made.to - made.from)}`;
      resultEl.hidden = false;
      announce(`${t('Cut ready.')} ${formatSize(made.blob.size)}`);
    } catch (error) {
      if (source === mine) showError(error instanceof VideoFileError ? error.message : 'This video could not be cut. The file may be damaged.');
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
  keepEl.addEventListener('change', update);
  cutBtn.addEventListener('click', cut);
  downloadBtn.addEventListener('click', download);
  window.addEventListener('toolkit:languagechange', () => { update(); showSource(); showPlayerTime(); });
  window.addEventListener('pagehide', release);
})();
