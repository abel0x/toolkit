/* Toolkit: assets/js/tools/video-to-mp4.js
   Turns a WebM, Matroska, MOV or fragmented MP4 file into a plain MP4
   with its index first, copying the frames and the sound as they are
   (assets/js/core/video-file.js), so nothing loses quality. No upload. */
(function initVideoToMp4() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const tv = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));
  if (!window.ToolkitVideoFile) return;
  const { open, describe, toMp4, VideoFileError } = window.ToolkitVideoFile;
  /* The messages of core/video-file.js, written here so that the page's
     Turkish pack has them (that file's words are not scanned). */
  const FILE_MESSAGES = [
    'The picture of this video is {{codec}}, which an MP4 file cannot hold. Keep it as it is, or re-encode it with a video editor.',
    'This file has no picture or sound that an MP4 file can hold ({{codecs}}).',
    'This file stores its frames compressed inside the container, which this tool cannot undo.',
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
  const dropEl = field('vmDrop');
  const fileEl = field('vmFile');
  const errorEl = field('vmError');
  const editorEl = field('vmEditor');
  const sourceEl = field('vmSource');
  const convertBtn = field('vmConvert');
  const resultEl = field('vmResult');
  const outputEl = field('vmOutput');
  const noPlayEl = field('vmNoPlay');
  const sizeEl = field('vmSize');
  const tracksEl = field('vmTracks');
  const noteEl = field('vmNote');
  const downloadBtn = field('vmDownload');
  const announceEl = field('vmAnnounce');
  if (!convertBtn) return;

  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const { formatTime } = window.ToolkitMedia;

  let source = null;
  let result = null;
  let busy = false;
  let opening = 0;

  function showError(message, values) {
    errorEl.textContent = values ? tv(message, values) : t(message);
    errorEl.hidden = false;
  }

  function clearResult() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
    outputEl.removeAttribute('src');
    outputEl.load();
    resultEl.hidden = true;
  }

  // The codecs of the picture and sound tracks, such as "H.264 (AVC) + AAC".
  const codecsOf = (info) => info.tracks.filter((track) => track.kind === 'video' || track.kind === 'audio').map((track) => track.codec).join(' + ');

  function showSource() {
    if (!source) return;
    sourceEl.textContent = `${source.file.name} · ${formatSize(source.file.size)} · ${formatTime(source.info.duration)} · ${source.info.container} · ${codecsOf(source.info)}`;
  }

  function showResult() {
    if (!result) return;
    sizeEl.textContent = formatSize(result.blob.size);
    tracksEl.textContent = result.codecs || '-';
    const notes = [];
    if (result.leftOut.length) notes.push(tv('Left out, as an MP4 file cannot hold it: {{codecs}}.', { codecs: result.leftOut.join(', ') }));
    if (result.subtitles) notes.push(t('Subtitles and other tracks are left out.'));
    noteEl.textContent = notes.join(' ');
    noteEl.hidden = !notes.length;
  }

  async function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    clearResult();
    const ticket = (opening += 1);
    let opened;
    let info;
    try {
      opened = await open(file);
      info = describe(opened);
    } catch (error) {
      if (ticket !== opening) return;
      source = null;
      editorEl.hidden = true;
      if (error instanceof VideoFileError) showError(error.message, error.values);
      else showError('This video could not be read. The file may be damaged or in a format this tool does not read.');
      return;
    }
    if (ticket !== opening) return;
    source = { file, opened, info };
    showSource();
    editorEl.hidden = false;
    convertBtn.disabled = false;
    announceEl.textContent = `${t('Loaded.')} ${file.name}`;
  }

  async function convert() {
    if (!source || busy) return;
    errorEl.hidden = true;
    clearResult();
    busy = true;
    convertBtn.disabled = true;
    const mine = source;
    try {
      const made = await toMp4(mine.opened);
      // Another video was opened while this one was being converted.
      if (source !== mine) return;
      const sound = made.blob.type.startsWith('audio/');
      const info = describe(await open(new File([made.blob], 'converted.mp4', { type: made.blob.type })));
      result = {
        blob: made.blob,
        url: URL.createObjectURL(made.blob),
        name: `${window.ToolkitMedia.baseName(mine.file.name)}.${sound ? 'm4a' : 'mp4'}`,
        leftOut: made.leftOut,
        codecs: codecsOf(info),
        subtitles: mine.info.tracks.some((track) => track.kind !== 'video' && track.kind !== 'audio')
      };
      noPlayEl.hidden = true;
      outputEl.src = result.url;
      showResult();
      resultEl.hidden = false;
      announceEl.textContent = `${t('Conversion ready.')} ${formatSize(made.blob.size)}`;
    } catch (error) {
      if (source !== mine) return;
      if (error instanceof VideoFileError) showError(error.message, error.values);
      else showError('This video could not be converted. The file may be damaged.');
    } finally {
      if (source === mine) {
        busy = false;
        convertBtn.disabled = false;
      }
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

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  field('vmSample').addEventListener('click', () => {
    window.ToolkitMedia.sampleVideo().then(load, () => showError('The sample video could not be loaded. Choose a video of your own.'));
  });
  convertBtn.addEventListener('click', convert);
  downloadBtn.addEventListener('click', download);
  // A codec this browser does not play (HEVC in some browsers, say) still makes a good MP4.
  outputEl.addEventListener('error', () => { if (result) noPlayEl.hidden = false; });
  window.addEventListener('toolkit:languagechange', () => { showSource(); showResult(); });
  window.addEventListener('pagehide', clearResult);
})();
