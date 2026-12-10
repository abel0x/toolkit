/* Toolkit: assets/js/tools/video-frame-extractor.js
   Saves frames of a video as images in the browser: the frame the player
   is on, or frames from a part, one every so many seconds or a number of
   them spread evenly. Each is drawn from the video at its own size or a
   smaller one and saved as PNG, JPEG or WebP, one by one or in a ZIP.
   Nothing is uploaded. */
(function initVideoFrameExtractor() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  // Frames are kept in memory until they are saved: this many at most.
  const MAX_FRAMES = 300;

  /* The times of the frames from a part: with every, one every amount
     seconds from start up to end; with count, amount frames from start to
     end, both included (one frame is the start). */
  function partTimes(start, end, mode, amount) {
    if (mode === 'count') {
      const count = Math.max(1, Math.floor(amount));
      if (count === 1) return [start];
      return Array.from({ length: count }, (_, index) => start + ((end - start) * index) / (count - 1));
    }
    const count = Math.floor((end - start) / amount + 1e-9) + 1;
    return Array.from({ length: count }, (_, index) => start + index * amount);
  }

  // How many frames partTimes gives, without making the list.
  const partCount = (start, end, mode, amount) => (mode === 'count' ? Math.max(1, Math.floor(amount)) : Math.floor((end - start) / amount + 1e-9) + 1);

  // "Holiday.mov", 62.5, "image/png" → "Holiday-1-02.500.png".
  const frameName = (name, time, type) => `${window.ToolkitMedia.baseName(name)}-${window.ToolkitMedia.formatTime(time).replace(/:/g, '-')}.${EXTENSIONS[type] || 'png'}`;

  // Names made unique for a ZIP: a second "a.png" becomes "a-2.png".
  function uniqueNames(names) {
    const seen = new Map();
    return names.map((name) => {
      const count = (seen.get(name) || 0) + 1;
      seen.set(name, count);
      return count === 1 ? name : name.replace(/(\.[^.]+)?$/, (ext) => `-${count}${ext}`);
    });
  }

  // A width and the height that keeps the video's shape.
  const outputSize = (width, videoWidth, videoHeight) => ({ width, height: Math.max(1, Math.round((width * videoHeight) / videoWidth)) });

  window.ToolkitFrameExtractor = Object.freeze({ partTimes, partCount, frameName, uniqueNames, outputSize });

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('vfDrop');
  const fileEl = field('vfFile');
  const errorEl = field('vfError');
  const editorEl = field('vfEditor');
  const sourceEl = field('vfSource');
  const videoEl = field('vfVideo');
  const captureBtn = field('vfCapture');
  const timeEl = field('vfTime');
  const formatEl = field('vfFormat');
  const qualityEl = field('vfQuality');
  const widthEl = field('vfWidth');
  const startEl = field('vfStart');
  const endEl = field('vfEnd');
  const modeEl = field('vfMode');
  const amountEl = field('vfAmount');
  const amountLabel = field('vfAmountLabel');
  const extractBtn = field('vfExtract');
  const cancelBtn = field('vfCancel');
  const countEl = field('vfCount');
  const resultsEl = field('vfResults');
  const zipBtn = field('vfZip');
  const clearBtn = field('vfClear');
  const totalEl = field('vfTotal');
  const gridEl = field('vfGrid');
  const announceEl = field('vfAnnounce');
  if (!dropEl || !editorEl || !videoEl || !gridEl) return;

  const { parseTime, formatTime, openVideo, seek, closeVideo } = window.ToolkitMedia;
  let source = null;
  let frames = [];
  let job = null;
  let opening = 0;
  let zipping = false;

  const lang = () => document.documentElement.lang || 'en';
  const announce = (message) => { announceEl.textContent = message; };
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const number = (value) => new Intl.NumberFormat(lang()).format(value);

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  // WebP is offered only where the browser can write it (not Safari).
  (function checkWebp() {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    canvas.toBlob((blob) => {
      const option = formatEl.querySelector('option[value="image/webp"]');
      if (option && blob?.type !== 'image/webp') {
        option.disabled = true;
        if (formatEl.value === 'image/webp') formatEl.value = 'image/png';
      }
    }, 'image/webp');
  })();

  function forget(frame) {
    URL.revokeObjectURL(frame.url);
  }

  function release() {
    if (source) {
      closeVideo(source.video);
      videoEl.removeAttribute('src');
      videoEl.load();
      URL.revokeObjectURL(source.url);
    }
    source = null;
  }

  function renderFrames() {
    gridEl.replaceChildren(...frames.map((frame) => {
      const item = document.createElement('li');
      item.className = 'vf-item';
      const image = document.createElement('img');
      image.className = 'vf-item__image';
      image.src = frame.url;
      image.alt = t('Frame at {time}').replace('{time}', formatTime(frame.time));
      const caption = document.createElement('span');
      caption.className = 'vf-item__caption';
      caption.textContent = `${formatTime(frame.time)} · ${frame.width} × ${frame.height} · ${formatSize(frame.blob.size)}`;
      const actions = document.createElement('div');
      actions.className = 'vf-item__actions';
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn btn--secondary btn--sm';
      save.textContent = t('Download');
      save.setAttribute('aria-label', t('Download the frame at {time}').replace('{time}', formatTime(frame.time)));
      save.addEventListener('click', () => downloadBlob(frame.blob, frame.name));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-btn vf-item__remove';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', t('Remove the frame at {time}').replace('{time}', formatTime(frame.time)));
      remove.addEventListener('click', () => {
        frames = frames.filter((item) => item !== frame);
        forget(frame);
        renderFrames();
        (gridEl.querySelector('button') || captureBtn).focus();
      });
      actions.append(save, remove);
      item.append(image, caption, actions);
      return item;
    }));
    resultsEl.hidden = frames.length === 0;
    const bytes = frames.reduce((sum, frame) => sum + frame.blob.size, 0);
    totalEl.textContent = `${number(frames.length)} ${t(frames.length === 1 ? 'frame' : 'frames')} · ${formatSize(bytes)}`;
    update();
  }

  // The part's settings, or an error message for the first one that is wrong.
  function part() {
    if (!source) return { error: t('Choose a video first.') };
    const start = parseTime(startEl.value);
    const end = parseTime(endEl.value);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: t('Type the start and end as seconds or minutes, such as 1:02.5.') };
    if (end < start) return { error: t('The end must come after the start.') };
    if (start > source.duration) return { error: t('The start is after the end of the video.') };
    const amount = Number(amountEl.value);
    const mode = modeEl.value;
    if (mode === 'every' && !(amount >= 0.04)) return { error: t('Choose at least 0.04 seconds between frames.') };
    if (mode === 'count' && !(Number.isInteger(amount) && amount >= 1)) return { error: t('Choose a whole number of frames, 1 or more.') };
    return { start, end: Math.min(end, source.duration), mode, amount };
  }

  function size() {
    const width = Number(widthEl.value);
    if (!source || !Number.isInteger(width) || width < 16 || width > 7680) return null;
    return outputSize(width, source.width, source.height);
  }

  function update() {
    // Quality applies to JPEG and WebP only.
    qualityEl.disabled = formatEl.value === 'image/png';
    const current = part();
    countEl.textContent = current.error ? '' : `${number(partCount(current.start, current.end, current.mode, current.amount))} ${t('frames')}`;
    const busy = Boolean(job) || zipping;
    extractBtn.disabled = busy || !source;
    captureBtn.disabled = busy || !source;
    zipBtn.disabled = busy || !frames.length;
    clearBtn.disabled = busy;
  }

  function setMode() {
    const count = modeEl.value === 'count';
    amountLabel.textContent = t(count ? 'Number of frames' : 'Seconds between frames');
    amountEl.min = count ? '1' : '0.04';
    amountEl.step = count ? '1' : 'any';
    amountEl.value = count ? '10' : '1';
    update();
  }

  function showTime() {
    timeEl.textContent = source ? t('The player is at {time}').replace('{time}', formatTime(videoEl.currentTime || 0)) : '';
  }

  async function load(file) {
    if (!file) return;
    if (job) job.cancelled = true;
    errorEl.hidden = true;
    release();
    const ticket = (opening += 1);
    const url = await window.ToolkitMedia.fileUrl(file);
    const name = file.name;
    try {
      const opened = await openVideo(url);
      if (ticket !== opening) { closeVideo(opened.video); return; }
      source = { ...opened, url, name };
    } catch (error) {
      URL.revokeObjectURL(url);
      if (ticket !== opening) return;
      editorEl.hidden = true;
      showError(t(error.message === 'no-video' ? 'This file has no picture. Choose a video file.' : 'This browser cannot play this video. Try an MP4 (H.264) or WebM file.'));
      return;
    }
    videoEl.src = url;
    sourceEl.textContent = `${name} · ${source.width} × ${source.height} · ${formatTime(source.duration)}`;
    startEl.value = formatTime(0);
    endEl.value = formatTime(source.duration);
    widthEl.value = String(source.width);
    editorEl.hidden = false;
    showTime();
    update();
    announce(`${t('Loaded.')} ${formatTime(source.duration)}`);
  }

  // One frame as an image Blob of the chosen type, PNG with only its picture.
  async function encode(canvas, type, quality) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    if (!blob) throw new Error('encode');
    if (blob.type !== 'image/png') return blob;
    return new Blob([window.ToolkitPng.cleanPng(await blob.arrayBuffer())], { type: 'image/png' });
  }

  /* Draws the frames at these times and keeps them. at is where the frame
     is sought: a little after its time, so a frame starting exactly then is
     the one drawn, except for the player's own frame. */
  async function take(times, mine, onProgress, exact = false) {
    const dimensions = size();
    if (!dimensions) { showError(t('Choose a width from 16 to 7680 pixels.')); return 0; }
    const type = formatEl.value;
    const quality = Number(qualityEl.value);
    const canvas = document.createElement('canvas');
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    const { video, duration, name } = source;
    let added = 0;
    for (let index = 0; index < times.length && !mine.cancelled; index += 1) {
      const time = times[index];
      await seek(video, exact ? time : Math.min(time + 0.001, Math.max(0, duration - 0.001)));
      context.drawImage(video, 0, 0, dimensions.width, dimensions.height);
      const blob = await encode(canvas, type, quality);
      if (mine.cancelled) break;
      frames.push({ time, blob, url: URL.createObjectURL(blob), name: frameName(name, time, type), width: dimensions.width, height: dimensions.height });
      added += 1;
      onProgress((index + 1) / times.length);
    }
    return added;
  }

  async function run(times, button, exact) {
    errorEl.hidden = true;
    if (frames.length + times.length > MAX_FRAMES) {
      showError(t('That would keep {count} frames, and this page keeps at most {max}. Download and remove some, take fewer, or choose a shorter part.').replace('{count}', number(frames.length + times.length)).replace('{max}', number(MAX_FRAMES)));
      return;
    }
    const mine = { cancelled: false };
    job = mine;
    cancelBtn.hidden = times.length < 2;
    update();
    const label = button.textContent;
    const percent = new Intl.NumberFormat(lang(), { style: 'percent' });
    try {
      const added = await take(times, mine, (done) => { if (times.length > 1) button.textContent = `${t('Extracting')} ${percent.format(done)}`; }, exact);
      if (added) announce(`${number(added)} ${t(added === 1 ? 'frame saved.' : 'frames saved.')}`);
    } catch {
      if (!mine.cancelled) showError(t('The video stopped giving frames. Try again, or choose a shorter part.'));
    } finally {
      if (job === mine) {
        job = null;
        button.textContent = label;
        cancelBtn.hidden = true;
      }
      renderFrames();
    }
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  }

  async function downloadZip() {
    if (!frames.length || zipping) return;
    zipping = true;
    update();
    try {
      const names = uniqueNames(frames.map((frame) => frame.name));
      const files = [];
      for (let index = 0; index < frames.length; index += 1) files.push({ name: names[index], data: new Uint8Array(await frames[index].blob.arrayBuffer()) });
      downloadBlob(window.ToolkitZip.zip(files), `${window.ToolkitMedia.baseName(source?.name || frames[0].name)}-frames.zip`);
    } catch {
      showError(t('There is not enough memory for one ZIP of every frame. Download some frames one by one, then remove them.'));
    } finally {
      zipping = false;
      update();
    }
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  field('vfSample').addEventListener('click', () => {
    window.ToolkitMedia.sampleVideo().then(load, () => showError(t('The sample video could not be loaded. Choose a video of your own.')));
  });
  captureBtn.addEventListener('click', () => { if (source) run([videoEl.currentTime || 0], captureBtn, true); });
  extractBtn.addEventListener('click', () => {
    const current = part();
    if (current.error) { showError(current.error); return; }
    run(partTimes(current.start, current.end, current.mode, current.amount), extractBtn, false);
  });
  cancelBtn.addEventListener('click', () => { if (job) job.cancelled = true; });
  zipBtn.addEventListener('click', downloadZip);
  clearBtn.addEventListener('click', () => {
    frames.forEach(forget);
    frames = [];
    renderFrames();
    captureBtn.focus();
  });
  modeEl.addEventListener('change', setMode);
  formatEl.addEventListener('change', update);
  for (const element of [startEl, endEl, amountEl]) element.addEventListener('input', update);
  for (const name of ['timeupdate', 'seeked', 'loadedmetadata']) videoEl.addEventListener(name, showTime);
  window.addEventListener('toolkit:languagechange', () => { amountLabel.textContent = t(modeEl.value === 'count' ? 'Number of frames' : 'Seconds between frames'); showTime(); renderFrames(); });
  window.addEventListener('pagehide', () => { release(); frames.forEach(forget); });
})();
