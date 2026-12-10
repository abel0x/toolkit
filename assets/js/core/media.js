/* TOOLKIT: assets/js/core/media.js
   window.ToolkitMedia: what the media tools share. Times typed as seconds or
   minutes (Audio Trimmer, Video to GIF, Video Frame Extractor), and a video
   opened in an element of its own, to be sought frame by frame and drawn on
   a canvas, and their sample clip (the two video tools). */
(function initMedia() {
  'use strict';

  // "62.5", "1:02.5" and "1:00:02" are seconds; anything else is NaN.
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

  /* One of some events of a media element; rejects on its error event, or
     when none comes in time. */
  function once(element, names, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const done = (event) => {
        clearTimeout(timer);
        for (const name of names) element.removeEventListener(name, done);
        element.removeEventListener('error', failed);
        resolve(event.type);
      };
      const failed = () => {
        clearTimeout(timer);
        for (const name of names) element.removeEventListener(name, done);
        element.removeEventListener('error', failed);
        reject(new Error('media-error'));
      };
      const timer = setTimeout(() => {
        for (const name of names) element.removeEventListener(name, done);
        element.removeEventListener('error', failed);
        reject(new Error('media-timeout'));
      }, timeout);
      for (const name of names) element.addEventListener(name, done);
      element.addEventListener('error', failed);
    });
  }

  /* A video from a URL, in an element of its own that the page never shows,
     ready to be sought: { video, duration, width, height }. A WebM file
     recorded by Chrome may state no duration (Infinity): seeking far past
     its end makes the browser find where it ends. Rejects with no-video for
     a file without a picture, and media-error for one the browser cannot play. */
  async function openVideo(url) {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const loaded = once(video, ['loadeddata']);
    video.src = url;
    try {
      await loaded;
      if (!video.videoWidth || !video.videoHeight) throw new Error('no-video');
      let duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        const sought = once(video, ['seeked']);
        video.currentTime = 1e7;
        await sought;
        duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : video.currentTime;
        await seek(video, 0);
      }
      if (!(duration > 0)) throw new Error('media-error');
      return { video, duration, width: video.videoWidth, height: video.videoHeight };
    } catch (error) {
      video.removeAttribute('src');
      video.load();
      throw error;
    }
  }

  /* Seeks and resolves once the frame at that time can be drawn. A video
     the browser cannot seek in still says it has sought (Chromium, from a
     server that does not answer range requests): that rejects with
     seek-failed rather than drawing the wrong frame. */
  async function seek(video, time) {
    if (Math.abs(video.currentTime - time) < 1e-6 && !video.seeking && video.readyState >= 2) return;
    const sought = once(video, ['seeked'], 10000);
    video.currentTime = time;
    await sought;
    const target = Number.isFinite(video.duration) ? Math.min(time, video.duration) : time;
    if (Math.abs(video.currentTime - target) > 0.05) throw new Error('seek-failed');
  }

  /* A file as a blob: address to open with openVideo. Chrome's
     MediaRecorder writes fragmented MP4 files whose tracks state the length
     of their first few frames, and Firefox believes it: such a file gets
     its real length first (assets/js/core/mp4.js, where the page loads it).
     Only the start of the file is changed; other files open as they are. */
  async function fileUrl(file) {
    let blob = file;
    if (window.ToolkitMp4) {
      try { blob = (await window.ToolkitMp4.fixFragmentedBlob(file, 0)).blob; } catch { blob = file; }
    }
    return URL.createObjectURL(blob);
  }

  // Lets go of a video opened with openVideo.
  function closeVideo(video) {
    if (!video) return;
    video.removeAttribute('src');
    video.load();
  }

  /* The sample clip of the video tools, drawn for them: four seconds whose
     corner block is red, green, blue and then yellow. It comes from this
     site (and the offline cache) as a File, so it opens from a blob:
     address that every browser can seek in. */
  const SAMPLE_URL = new URL('../../media/sample-clip.mp4', document.currentScript?.src || new URL('../assets/js/core/', document.baseURI));
  async function sampleVideo() {
    const response = await fetch(SAMPLE_URL);
    if (!response.ok) throw new Error('media-error');
    return new File([await response.blob()], 'sample-clip.mp4', { type: 'video/mp4' });
  }

  // "Holiday clip.mov" → "Holiday clip"; never empty, never a path or a reserved character.
  const baseName = (name, fallback = 'video') => (String(name || fallback).replace(/\.[^./\\]+$/, '') || fallback).replace(/[\\/:*?"<>|]+/g, '-');

  window.ToolkitMedia = Object.freeze({ parseTime, formatTime, once, openVideo, seek, closeVideo, sampleVideo, fileUrl, baseName });
})();
