/* Toolkit: assets/js/tools/camera-test.js
   Tests a webcam with getUserMedia: a live preview, the resolution and frame
   rate the camera delivers against what was asked, a measured frame rate and
   a test photo. The stream never leaves the page and stops when the page is
   hidden or left. */
(function initCameraTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  // 1920 × 1080 is 16:9. Sizes that do not reduce to a short ratio (1366 × 768)
  // are given as a decimal against 1.
  function aspectRatio(width, height) {
    if (!(width > 0 && height > 0)) return '';
    const divisor = gcd(width, height);
    const a = width / divisor;
    const b = height / divisor;
    if (a <= 32 && b <= 32) return `${a}:${b}`;
    return `${(width / height).toFixed(2)}:1`;
  }

  const megapixels = (width, height) => (width * height) / 1e6;

  // The common name for a video height, as webcams are sold.
  function resolutionName(width, height) {
    const short = Math.min(width, height);
    const long = Math.max(width, height);
    if (short >= 2160 || long >= 3840) return '4K UHD';
    if (short >= 1440) return 'QHD';
    if (short >= 1080) return 'Full HD';
    if (short >= 720) return 'HD';
    if (short >= 480) return 'SD';
    return '';
  }

  // The video constraints for a device id, a "WIDTHxHEIGHT" resolution and a
  // frame rate. Everything is "ideal", so the camera gives its nearest match
  // instead of failing.
  function constraintsFor({ deviceId = '', resolution = '', fps = '' } = {}) {
    const video = {};
    if (deviceId) video.deviceId = { exact: deviceId };
    const size = /^(\d+)x(\d+)$/.exec(resolution);
    if (size) {
      video.width = { ideal: Number(size[1]) };
      video.height = { ideal: Number(size[2]) };
    }
    if (Number(fps) > 0) video.frameRate = { ideal: Number(fps) };
    return { video: Object.keys(video).length ? video : true, audio: false };
  }

  const ERRORS = {
    NotAllowedError: 'Camera access was denied. Allow it in the browser\'s site settings and try again.',
    SecurityError: 'Camera access was denied. Allow it in the browser\'s site settings and try again.',
    NotFoundError: 'No camera was found on this device.',
    NotReadableError: 'The camera is in use by another app or could not be started. Close the other app and try again.',
    OverconstrainedError: 'The chosen camera is not available any more. Choose another one.',
    AbortError: 'The camera could not be started.'
  };
  const errorMessage = (error) => ERRORS[error?.name] || 'The camera could not be started.';

  window.ToolkitCameraTest = Object.freeze({ aspectRatio, megapixels, resolutionName, constraintsFor, errorMessage });

  /* Page */

  const field = (id) => document.getElementById(id);
  const deviceEl = field('camDevice');
  const resolutionEl = field('camResolution');
  const fpsEl = field('camFps');
  const startBtn = field('camStart');
  const stopBtn = field('camStop');
  const photoBtn = field('camPhoto');
  const fullBtn = field('camFull');
  const mirrorEl = field('camMirror');
  const gridEl = field('camGrid');
  const errorEl = field('camError');
  const announceEl = field('camAnnounce');
  const stage = field('camStage');
  const video = field('camVideo');
  const gridLines = field('camGridLines');
  const placeholder = field('camPlaceholder');
  const statsEl = field('camStats');
  const photosWrap = field('camPhotosWrap');
  const photosEl = field('camPhotos');
  if (!startBtn || !video) return;

  let stream = null;
  let starting = false;
  let frames = 0;
  let frameHandle = 0;
  let statsTimer = 0;
  let lastCount = { at: 0, frames: 0, total: 0 };
  let measured = null;
  let photoCount = 0;
  const photoUrls = [];

  const supported = Boolean(navigator.mediaDevices?.getUserMedia);

  function showError(message) {
    errorEl.textContent = message ? t(message) : '';
    errorEl.hidden = !message;
  }

  function setRunning(running) {
    startBtn.hidden = running;
    stopBtn.hidden = !running;
    photoBtn.disabled = !running;
    fullBtn.disabled = !running || !stage.requestFullscreen;
    placeholder.hidden = running;
    stage.classList.toggle('dt-stage--live', running);
  }

  async function listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput'); } catch { return; }
    const current = stream?.getVideoTracks()[0]?.getSettings().deviceId || deviceEl.value;
    const options = [new Option(t('Default camera'), '')];
    devices.forEach((device, index) => {
      if (!device.deviceId) return;
      options.push(new Option(device.label || `${t('Camera')} ${index + 1}`, device.deviceId));
    });
    deviceEl.replaceChildren(...options);
    deviceEl.value = [...deviceEl.options].some((option) => option.value === current) ? current : '';
  }

  function countFrame() {
    frames += 1;
    frameHandle = video.requestVideoFrameCallback(countFrame);
  }

  // One label and value; a div may group them inside a dl.
  function row(name, value) {
    const group = document.createElement('div');
    group.className = 'dt-stat';
    const term = document.createElement('dt');
    term.textContent = t(name);
    const description = document.createElement('dd');
    description.textContent = value;
    group.append(term, description);
    return group;
  }

  const number = (value, digits = 0) => new Intl.NumberFormat(document.documentElement.lang || 'en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

  function renderStats() {
    const track = stream?.getVideoTracks()[0];
    if (!track) {
      statsEl.replaceChildren();
      return;
    }
    const settings = track.getSettings ? track.getSettings() : {};
    const capabilities = track.getCapabilities ? track.getCapabilities() : {};
    const width = video.videoWidth || settings.width || 0;
    const height = video.videoHeight || settings.height || 0;
    const asked = resolutionEl.value ? resolutionEl.value.replace('x', ' × ') : t('Browser default');
    const name = resolutionName(width, height);
    const rows = [
      ['Camera', track.label || t('Unnamed camera')],
      ['Delivered resolution', width ? `${width} × ${height}${name ? ` (${name})` : ''}` : '-'],
      ['Asked resolution', asked],
      ['Aspect ratio', aspectRatio(width, height) || '-'],
      ['Megapixels', width ? `${number(megapixels(width, height), 1)} MP` : '-'],
      ['Reported frame rate', settings.frameRate ? `${number(settings.frameRate, settings.frameRate % 1 ? 1 : 0)} fps` : '-'],
      ['Measured frame rate', measured === null ? t('Measuring…') : `${number(measured, 1)} fps`]
    ];
    if (capabilities.width?.max && capabilities.height?.max) rows.push(['Largest size offered', `${capabilities.width.max} × ${capabilities.height.max}`]);
    if (capabilities.frameRate?.max) rows.push(['Highest frame rate offered', `${number(capabilities.frameRate.max, 0)} fps`]);
    if (settings.facingMode) rows.push(['Facing', t({ user: 'Front (user)', environment: 'Back (environment)', left: 'Left', right: 'Right' }[settings.facingMode] || settings.facingMode)]);
    statsEl.replaceChildren(...rows.map(([label, value]) => row(label, value)));
  }

  function measure() {
    const now = performance.now();
    const total = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
    if (lastCount.at) {
      const seconds = (now - lastCount.at) / 1000;
      const shown = frameHandle ? frames - lastCount.frames : total - lastCount.total;
      if (seconds > 0) measured = shown / seconds;
    }
    lastCount = { at: now, frames, total };
    renderStats();
  }

  function stop() {
    if (frameHandle && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameHandle);
    frameHandle = 0;
    clearInterval(statsTimer);
    statsTimer = 0;
    stream?.getTracks().forEach((track) => track.stop());
    const wasRunning = Boolean(stream);
    stream = null;
    video.srcObject = null;
    setRunning(false);
    statsEl.replaceChildren();
    if (wasRunning) announceEl.textContent = t('Camera stopped.');
  }

  async function start() {
    if (starting) return;
    showError('');
    if (!supported) {
      showError('This browser cannot use the camera here (it needs a secure https page).');
      return;
    }
    starting = true;
    stop();
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraintsFor({ deviceId: deviceEl.value, resolution: resolutionEl.value, fps: fpsEl.value }));
    } catch (error) {
      stream = null;
      starting = false;
      if (error?.name === 'OverconstrainedError' && deviceEl.value) deviceEl.value = '';
      showError(errorMessage(error));
      return;
    }
    starting = false;
    // The tab was hidden while the browser asked: never start the camera behind the user's back.
    if (document.hidden) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
      showError('The camera was not started because the tab was hidden while the browser asked. Press Start camera to try again.');
      return;
    }
    // A camera unplugged or taken by the system ends the track.
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      stop();
      showError('The camera stopped sending video. It may have been unplugged or taken by another app.');
    });
    video.srcObject = stream;
    setRunning(true);
    try { await video.play(); } catch {}
    frames = 0;
    measured = null;
    lastCount = { at: 0, frames: 0, total: 0 };
    if (video.requestVideoFrameCallback) frameHandle = video.requestVideoFrameCallback(countFrame);
    statsTimer = setInterval(measure, 1000);
    measure();
    await listDevices();
    renderStats();
    const track = stream?.getVideoTracks()[0];
    if (track) announceEl.textContent = `${t('Camera on')}: ${track.label || t('Unnamed camera')}`;
  }

  function takePhoto() {
    if (!stream || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      photoCount += 1;
      const url = URL.createObjectURL(blob);
      photoUrls.push(url);
      const name = `camera-photo-${photoCount}-${canvas.width}x${canvas.height}.png`;
      const item = document.createElement('li');
      item.className = 'dt-photo';
      const image = document.createElement('img');
      image.src = url;
      image.alt = `${t('Photo')} ${photoCount}, ${canvas.width} × ${canvas.height}`;
      const link = document.createElement('a');
      link.className = 'btn btn--ghost btn--sm';
      link.href = url;
      link.download = name;
      link.textContent = t('Download');
      link.setAttribute('aria-label', t(`Download photo ${photoCount}`));
      item.append(image, link);
      photosEl.prepend(item);
      while (photosEl.children.length > 6) {
        photosEl.lastElementChild.remove();
        URL.revokeObjectURL(photoUrls.shift());
      }
      photosWrap.hidden = false;
      announceEl.textContent = `${t('Photo')} ${photoCount}: ${canvas.width} × ${canvas.height}`;
    }, 'image/png');
  }

  if (!supported) {
    showError('This browser cannot use the camera here (it needs a secure https page).');
    startBtn.disabled = true;
  }

  const restart = () => { if (stream) start(); };
  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', () => {
    stop();
    startBtn.focus();
  });
  deviceEl.addEventListener('change', restart);
  resolutionEl.addEventListener('change', restart);
  fpsEl.addEventListener('change', restart);
  photoBtn.addEventListener('click', takePhoto);
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  });
  const applyView = () => {
    video.classList.toggle('dt-video--mirror', mirrorEl.checked);
    gridLines.hidden = !gridEl.checked;
  };
  mirrorEl.addEventListener('change', applyView);
  gridEl.addEventListener('change', applyView);
  applyView();
  video.addEventListener('resize', renderStats);
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (stream) listDevices(); });
  // Never leave the camera on behind the user's back.
  document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stop(); });
  window.addEventListener('pagehide', stop);
}());
