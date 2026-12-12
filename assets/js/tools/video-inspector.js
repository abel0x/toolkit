/* Toolkit: assets/js/tools/video-inspector.js
   Shows what is inside an MP4, MOV, WebM or Matroska file: the container,
   length and bit rate, and for each track the codec, its codec string,
   the picture size, rotation, frame rate, keyframes, sample rate,
   channels and language (assets/js/core/video-file.js reads them from the
   headers and the frame index alone). No upload. */
(function initVideoInspector() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const tv = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));
  if (!window.ToolkitVideoFile) return;
  const { open, describe, VideoFileError } = window.ToolkitVideoFile;
  /* The messages of core/video-file.js, written here so that the page's
     Turkish pack has them (that file's words are not scanned). */
  const FILE_MESSAGES = [
    'This MP4 file has no movie header (moov), so it cannot be read. It may be incomplete.',
    'This WebM file has no segment, so it cannot be read. It may be incomplete.',
    'This WebM file has no track list, so it cannot be read. It may be incomplete.',
    'This file has no video or audio track to cut.',
    'This file is not an MP4, MOV, WebM or Matroska video.'
  ];
  void FILE_MESSAGES;

  /* ---------- Page ---------- */

  const field = (id) => document.getElementById(id);
  const dropEl = field('viDrop');
  const fileEl = field('viFile');
  const errorEl = field('viError');
  const resultEl = field('viResult');
  const sourceEl = field('viSource');
  const sectionsEl = field('viSections');
  const announceEl = field('viAnnounce');
  if (!sectionsEl) return;

  const lang = () => document.documentElement.lang || 'en';
  const number = (value, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(value);
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const { formatTime } = window.ToolkitMedia;
  const yes = (value) => t(value ? 'Yes' : 'No');

  let current = null;
  let opening = 0;

  function showError(message) {
    errorEl.textContent = t(message);
    errorEl.hidden = false;
  }

  // Bits per second as kbit/s, or Mbit/s from 10 Mbit/s up.
  function bitrate(value) {
    if (!value) return '-';
    return value >= 1e7 ? `${number(value / 1e6, 1)} Mbit/s` : `${number(value / 1000)} kbit/s`;
  }

  const seconds = (value) => tv('{{value}} s', { value: number(value, 2) });

  // A language code with its name in the page's language, where the browser knows it.
  function language(code) {
    if (!code) return t('Not set');
    try {
      const name = new Intl.DisplayNames([lang()], { type: 'language' }).of(code);
      return name && name.toLowerCase() !== code.toLowerCase() ? `${name} (${code})` : code;
    } catch {
      return code;
    }
  }

  function channels(count) {
    const names = { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' };
    // Mono and stereo read the same in English and Turkish.
    return names[count] ? `${count} (${names[count]})` : String(count);
  }

  // Whether this browser says it can play the file: probably, maybe or no.
  function playable(mimeType) {
    const element = document.createElement(mimeType.startsWith('audio/') ? 'audio' : 'video');
    const answer = element.canPlayType(mimeType);
    return answer === 'probably' ? 'Yes' : answer === 'maybe' ? 'Maybe' : 'No';
  }

  const TRACK_NAMES = { video: 'Video track {{number}}', audio: 'Sound track {{number}}', subtitles: 'Subtitle track {{number}}', captions: 'Subtitle track {{number}}' };

  function sections(info) {
    const file = [
      { label: 'Container', value: info.brand && info.container !== 'WebM' ? `${info.container} (${info.brand.trim()})` : info.container },
      { label: 'Size', value: formatSize(info.size) },
      { label: 'Length', value: formatTime(info.duration) },
      { label: 'Overall bit rate', value: bitrate(info.bitrate) }
    ];
    if ('fastStart' in info) file.push({ label: 'Fast start', value: yes(info.fastStart), raw: info.fastStart ? 'Yes' : 'No' });
    if (info.fragmented) file.push({ label: 'Fragmented', value: yes(true) });
    if (info.created) file.push({ label: 'Created', value: `${info.created.toLocaleString(lang(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC` });
    if (info.writingApp) file.push({ label: 'Made with', value: info.writingApp });
    const plays = playable(info.mimeType);
    file.push({ label: 'Plays in this browser', value: t(plays), raw: plays === 'Yes' ? 'Yes' : 'No' });
    file.push({ label: 'MIME type with codecs', value: info.mimeType, wide: true });
    const list = [{ name: 'File', items: file }];
    let count = 0;
    for (const track of info.tracks) {
      count += 1;
      const items = [{ label: 'Codec', value: track.codec }];
      if (track.codecString) items.push({ label: 'Codec string', value: track.codecString });
      if (track.profile) items.push({ label: 'Profile', value: track.profile });
      if (track.level) items.push({ label: 'Level', value: track.level === 'max' ? track.level : new Intl.NumberFormat(lang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(track.level)) });
      if (track.kind === 'video') {
        if (track.width && track.height) items.push({ label: 'Picture size', value: `${track.width} × ${track.height}` });
        if ('rotation' in track) items.push({ label: 'Rotation (clockwise)', value: `${track.rotation}°` });
        if (track.frameRate) items.push({ label: 'Frame rate', value: `${number(track.frameRate, 3)} fps` });
        if (track.bitDepth) items.push({ label: 'Bit depth', value: tv('{{value}} bits', { value: track.bitDepth }) });
        if (track.frames) items.push({ label: 'Frames', value: number(track.frames) });
        if (track.keyframes) {
          items.push({ label: 'Keyframes', value: number(track.keyframes.count) });
          if (track.keyframes.count) {
            items.push({ label: 'A keyframe every', value: seconds(track.keyframes.averageGap) });
            items.push({ label: 'Longest gap between keyframes', value: seconds(track.keyframes.longestGap) });
          }
        }
        if ('reordered' in track) items.push({ label: 'Frames out of order (B-frames)', value: yes(track.reordered) });
      }
      if (track.kind === 'audio') {
        if (track.sampleRate) items.push({ label: 'Sample rate', value: `${number(track.sampleRate)} Hz` });
        if (track.channels) items.push({ label: 'Channels', value: channels(track.channels) });
        if (track.bitDepth) items.push({ label: 'Bit depth', value: tv('{{value}} bits', { value: track.bitDepth }) });
      }
      if (track.bitrate) items.push({ label: 'Bit rate', value: bitrate(track.bitrate) });
      if (track.bytes) items.push({ label: 'Data', value: formatSize(track.bytes) });
      if (track.kind === 'video' || track.kind === 'audio' || track.language) items.push({ label: 'Language', value: language(track.language) });
      if (track.name) items.push({ label: 'Name', value: track.name, wide: true });
      const title = TRACK_NAMES[track.kind] || 'Other track {{number}}';
      list.push({ name: title, number: track.id || count, items });
    }
    return list;
  }

  function render() {
    if (!current) return;
    const { info, file } = current;
    sourceEl.textContent = `${file.name} · ${formatSize(info.size)} · ${formatTime(info.duration)}`;
    sectionsEl.replaceChildren(...sections(info).map((section) => {
      const wrap = document.createElement('section');
      wrap.className = 'di-section';
      const heading = document.createElement('h2');
      heading.className = 'control-label di-heading';
      heading.textContent = section.number === undefined ? t(section.name) : tv(section.name, { number: section.number });
      const list = document.createElement('dl');
      list.className = 'dt-stats';
      list.setAttribute('data-i18n-skip', '');
      for (const item of section.items) {
        const group = document.createElement('div');
        group.className = 'dt-stat';
        if (item.wide) group.classList.add('dt-stat--wide');
        if (item.raw) group.classList.add(item.raw === 'Yes' ? 'di-yes' : 'di-no');
        const term = document.createElement('dt');
        term.textContent = t(item.label);
        const description = document.createElement('dd');
        description.textContent = item.value;
        group.append(term, description);
        list.append(group);
      }
      wrap.append(heading, list);
      return wrap;
    }));
  }

  // The description as JSON, with the file's name and the browser's answer.
  function json() {
    const { info, file } = current;
    return JSON.stringify({ name: file.name, ...info, created: info.created ? info.created.toISOString() : null, playsInThisBrowser: playable(info.mimeType).toLowerCase() }, (key, value) => (typeof value === 'number' && !Number.isInteger(value) ? Number(value.toFixed(3)) : value), 2);
  }

  async function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    const ticket = (opening += 1);
    let info;
    try {
      info = describe(await open(file));
    } catch (error) {
      if (ticket !== opening) return;
      current = null;
      resultEl.hidden = true;
      showError(error instanceof VideoFileError ? error.message : 'This video could not be read. The file may be damaged or in a format this tool does not read.');
      return;
    }
    if (ticket !== opening) return;
    current = { file, info };
    render();
    resultEl.hidden = false;
    announceEl.textContent = `${t('Loaded.')} ${file.name}`;
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  field('viSample').addEventListener('click', () => {
    window.ToolkitMedia.sampleVideo().then(load, () => showError('The sample video could not be loaded. Choose a video of your own.'));
  });
  field('viCopy').addEventListener('click', () => {
    if (current && typeof copyToClipboard === 'function') copyToClipboard(json(), 'JSON');
  });
  field('viDownload').addEventListener('click', () => {
    if (!current) return;
    const url = URL.createObjectURL(new Blob([json()], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${window.ToolkitMedia.baseName(current.file.name)}-info.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  });
  window.addEventListener('toolkit:languagechange', render);
})();
