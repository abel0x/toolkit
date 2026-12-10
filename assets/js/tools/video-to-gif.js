/* Toolkit: assets/js/tools/video-to-gif.js
   Turns a part of a video into an animated GIF in the browser. Frames are
   taken from the video at the chosen rate and size, given one palette for
   the whole GIF, and stored as only the pixels that change from the frame
   before. The GIF encoder is written here: no library and no upload. */
(function initVideoToGif() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Palette: median cut over the colours of frames from across the part,
     counted in 32 levels per channel, each level keeping the average of
     the colours in it, so a picture of few colours keeps them exactly. */

  function createHistogram() {
    return { count: new Uint32Array(32768), r: new Float64Array(32768), g: new Float64Array(32768), b: new Float64Array(32768) };
  }

  // Counts the colours of RGBA pixels; step skips pixels in large frames.
  function addToHistogram(histogram, rgba, step = 1) {
    for (let index = 0; index < rgba.length; index += 4 * step) {
      const key = ((rgba[index] >> 3) << 10) | ((rgba[index + 1] >> 3) << 5) | (rgba[index + 2] >> 3);
      histogram.count[key] += 1;
      histogram.r[key] += rgba[index];
      histogram.g[key] += rgba[index + 1];
      histogram.b[key] += rgba[index + 2];
    }
  }

  // At most maxColors colours as [[r, g, b], ...]; one black colour for an empty histogram.
  function buildPalette(histogram, maxColors) {
    const bins = [];
    for (let key = 0; key < 32768; key += 1) {
      const count = histogram.count[key];
      if (count) bins.push({ count, color: [histogram.r[key] / count, histogram.g[key] / count, histogram.b[key] / count] });
    }
    if (!bins.length) return [[0, 0, 0]];
    const describe = (list) => {
      const low = [255, 255, 255];
      const high = [0, 0, 0];
      let count = 0;
      for (const bin of list) {
        count += bin.count;
        for (let channel = 0; channel < 3; channel += 1) {
          low[channel] = Math.min(low[channel], bin.color[channel]);
          high[channel] = Math.max(high[channel], bin.color[channel]);
        }
      }
      const ranges = high.map((value, channel) => value - low[channel]);
      const channel = ranges.indexOf(Math.max(...ranges));
      return { list, count, channel, score: list.length > 1 ? ranges[channel] * count : -1 };
    };
    const boxes = [describe(bins)];
    while (boxes.length < maxColors) {
      // Split the box whose colours are most spread out, weighted by how many pixels it holds.
      let pick = 0;
      for (let index = 1; index < boxes.length; index += 1) if (boxes[index].score > boxes[pick].score) pick = index;
      const box = boxes[pick];
      if (box.score < 0) break;
      const sorted = box.list.slice().sort((a, b) => a.color[box.channel] - b.color[box.channel]);
      let seen = 0;
      let cut = 1;
      for (; cut < sorted.length - 1; cut += 1) {
        seen += sorted[cut - 1].count;
        if (seen >= box.count / 2) break;
      }
      boxes.splice(pick, 1, describe(sorted.slice(0, cut)), describe(sorted.slice(cut)));
    }
    return boxes.map((box) => {
      const sum = [0, 0, 0];
      for (const bin of box.list) for (let channel = 0; channel < 3; channel += 1) sum[channel] += bin.color[channel] * bin.count;
      return sum.map((value) => Math.round(value / box.count));
    });
  }

  /* The nearest palette colour for a pixel, remembered for every colour in
     64 levels per channel once it has been looked up. */
  function createMapper(palette) {
    const cache = new Int16Array(262144).fill(-1);
    const reds = Int32Array.from(palette, (color) => color[0]);
    const greens = Int32Array.from(palette, (color) => color[1]);
    const blues = Int32Array.from(palette, (color) => color[2]);
    return (red, green, blue) => {
      const key = ((red >> 2) << 12) | ((green >> 2) << 6) | (blue >> 2);
      let found = cache[key];
      if (found >= 0) return found;
      let best = Infinity;
      for (let index = 0; index < reds.length; index += 1) {
        const dr = red - reds[index];
        const dg = green - greens[index];
        const db = blue - blues[index];
        const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (distance < best) { best = distance; found = index; }
      }
      cache[key] = found;
      return found;
    };
  }

  /* The palette index of every pixel of an RGBA frame; with dither, the
     difference from the chosen colour is spread to the pixels to the right
     and below (Floyd-Steinberg), which turns banding into fine noise. */
  function indexFrame(rgba, width, height, palette, map, dither) {
    const out = new Uint8Array(width * height);
    if (!dither) {
      for (let pixel = 0, index = 0; pixel < out.length; pixel += 1, index += 4) out[pixel] = map(rgba[index], rgba[index + 1], rgba[index + 2]);
      return out;
    }
    const clamp = (value) => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));
    let current = new Float32Array((width + 2) * 3);
    let next = new Float32Array((width + 2) * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixel = y * width + x;
        const index = pixel * 4;
        const at = (x + 1) * 3;
        const red = clamp(rgba[index] + current[at]);
        const green = clamp(rgba[index + 1] + current[at + 1]);
        const blue = clamp(rgba[index + 2] + current[at + 2]);
        const chosen = map(red, green, blue);
        out[pixel] = chosen;
        const color = palette[chosen];
        const errors = [red - color[0], green - color[1], blue - color[2]];
        for (let channel = 0; channel < 3; channel += 1) {
          const error = errors[channel];
          current[at + 3 + channel] += (error * 7) / 16;
          next[at - 3 + channel] += (error * 3) / 16;
          next[at + channel] += (error * 5) / 16;
          next[at + 3 + channel] += error / 16;
        }
      }
      [current, next] = [next, current];
      next.fill(0);
    }
    return out;
  }

  /* Bytes, gathered in blocks so a long GIF is never copied whole */

  function createWriter() {
    const chunks = [];
    let buffer = new Uint8Array(65536);
    let length = 0;
    let written = 0;
    const flush = () => {
      if (!length) return;
      chunks.push(buffer.slice(0, length));
      written += length;
      length = 0;
    };
    const byte = (value) => {
      if (length === buffer.length) { flush(); buffer = new Uint8Array(65536); }
      buffer[length] = value;
      length += 1;
    };
    return {
      byte,
      bytes: (values) => { for (const value of values) byte(value); },
      word: (value) => { byte(value & 0xff); byte((value >> 8) & 0xff); },
      size: () => written + length,
      blob: (type) => { flush(); return new Blob(chunks, { type }); }
    };
  }

  /* LZW, as GIF stores pixels: variable-width codes from minCodeSize + 1
     to 12 bits, a clear code when the table of 4096 is full, and the codes
     packed from the low bit up into sub-blocks of at most 255 bytes. The
     table is a hash of (pixel, prefix) pairs with secondary probing. */
  const HASH_SIZE = 5003;
  const hashCodes = new Int32Array(HASH_SIZE);
  const hashKeys = new Int32Array(HASH_SIZE);

  function writeLzw(writer, indices, minCodeSize) {
    writer.byte(minCodeSize);
    const block = new Uint8Array(255);
    let blockLength = 0;
    const out = (value) => {
      block[blockLength] = value;
      blockLength += 1;
      if (blockLength === 255) { writer.byte(255); writer.bytes(block); blockLength = 0; }
    };
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = clearCode + 2;
    let accumulator = 0;
    let bits = 0;
    const emit = (code) => {
      accumulator |= code << bits;
      bits += codeSize;
      while (bits >= 8) { out(accumulator & 0xff); accumulator >>>= 8; bits -= 8; }
    };
    hashKeys.fill(-1);
    emit(clearCode);
    let prefix = indices[0];
    for (let position = 1; position < indices.length; position += 1) {
      const pixel = indices[position];
      const key = (pixel << 12) | prefix;
      let slot = ((pixel << 4) ^ prefix) % HASH_SIZE;
      const step = slot === 0 ? 1 : HASH_SIZE - slot;
      let hit = false;
      while (hashKeys[slot] >= 0) {
        if (hashKeys[slot] === key) { hit = true; break; }
        slot -= step;
        if (slot < 0) slot += HASH_SIZE;
      }
      if (hit) { prefix = hashCodes[slot]; continue; }
      emit(prefix);
      prefix = pixel;
      if (nextCode < 4096) {
        hashCodes[slot] = nextCode;
        hashKeys[slot] = key;
        // A decoder widens its codes once the next code no longer fits; so does this.
        if (nextCode === 1 << codeSize && codeSize < 12) codeSize += 1;
        nextCode += 1;
      } else {
        emit(clearCode);
        hashKeys.fill(-1);
        codeSize = minCodeSize + 1;
        nextCode = clearCode + 2;
      }
    }
    emit(prefix);
    emit(endCode);
    if (bits > 0) out(accumulator & 0xff);
    if (blockLength) { writer.byte(blockLength); writer.bytes(block.subarray(0, blockLength)); }
    writer.byte(0);
  }

  /* The GIF file: a global palette with one more entry for transparency,
     the NETSCAPE2.0 block for looping, and frames that keep the one before
     (disposal 1), stored as the rectangle that changed, with the pixels that
     did not change in it made transparent so they pack into long runs. A
     frame like the one before only makes that one last longer. */
  function createGif(width, height, palette, { loop = true } = {}) {
    const writer = createWriter();
    const transparentIndex = palette.length;
    const bits = Math.max(1, Math.ceil(Math.log2(palette.length + 1)));
    const minCodeSize = Math.max(2, bits);
    writer.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    writer.word(width);
    writer.word(height);
    writer.bytes([0x80 | 0x70 | (bits - 1), 0, 0]);
    for (let index = 0; index < 1 << bits; index += 1) writer.bytes(palette[index] || [0, 0, 0]);
    if (loop) writer.bytes([0x21, 0xff, 0x0b, ...Array.from('NETSCAPE2.0', (char) => char.charCodeAt(0)), 0x03, 0x01, 0, 0, 0]);
    let previous = null;
    let pending = null;
    let frames = 0;
    const write = (frame) => {
      writer.bytes([0x21, 0xf9, 0x04, (1 << 2) | (frame.transparent ? 1 : 0)]);
      writer.word(Math.min(65535, frame.delay));
      writer.bytes([frame.transparent ? transparentIndex : 0, 0]);
      writer.byte(0x2c);
      writer.word(frame.x);
      writer.word(frame.y);
      writer.word(frame.width);
      writer.word(frame.height);
      writer.byte(0);
      writeLzw(writer, frame.data, minCodeSize);
      frames += 1;
    };
    return {
      add(indices, delay) {
        if (!previous) {
          pending = { x: 0, y: 0, width, height, data: indices, delay, transparent: false };
          previous = indices;
          return;
        }
        let left = width;
        let right = -1;
        let top = height;
        let bottom = -1;
        for (let y = 0; y < height; y += 1) {
          const row = y * width;
          for (let x = 0; x < width; x += 1) {
            if (indices[row + x] === previous[row + x]) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            bottom = y;
          }
        }
        if (right < 0) { pending.delay += delay; return; }
        write(pending);
        const rectWidth = right - left + 1;
        const rectHeight = bottom - top + 1;
        const data = new Uint8Array(rectWidth * rectHeight);
        for (let y = 0; y < rectHeight; y += 1) {
          const from = (top + y) * width + left;
          for (let x = 0; x < rectWidth; x += 1) {
            const value = indices[from + x];
            data[y * rectWidth + x] = value === previous[from + x] ? transparentIndex : value;
          }
        }
        pending = { x: left, y: top, width: rectWidth, height: rectHeight, data, delay, transparent: true };
        previous = indices;
      },
      size: () => writer.size(),
      frames: () => frames + (pending ? 1 : 0),
      finish() {
        if (pending) write(pending);
        pending = null;
        writer.byte(0x3b);
        return writer.blob('image/gif');
      }
    };
  }

  /* Timing */

  /* The video times of the frames: one every speed / fps seconds of video
     from start, until end. A thousandth of a second is added so a frame at
     a frame boundary of the video is that frame and not the one before. */
  function frameTimes(start, end, fps, speed = 1) {
    const step = speed / fps;
    const count = Math.max(1, Math.ceil((end - start) / step - 1e-9));
    return Array.from({ length: count }, (_, index) => Math.min(start + index * step + 0.001, end - 0.0005));
  }

  /* GIF delays are hundredths of a second: frame i lasts from round(i * 100
     / fps) to round((i + 1) * 100 / fps), so the whole stays in time. */
  const delays = (count, fps) => Array.from({ length: count }, (_, index) => Math.round(((index + 1) * 100) / fps) - Math.round((index * 100) / fps));

  // A width the GIF can have, and the height that keeps the video's shape.
  const outputSize = (width, videoWidth, videoHeight) => ({ width, height: Math.max(1, Math.round((width * videoHeight) / videoWidth)) });

  const outputName = (name) => `${window.ToolkitMedia.baseName(name)}.gif`;

  window.ToolkitVideoToGif = Object.freeze({ createHistogram, addToHistogram, buildPalette, createMapper, indexFrame, writeLzw, createWriter, createGif, frameTimes, delays, outputSize, outputName });

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('vgDrop');
  const fileEl = field('vgFile');
  const errorEl = field('vgError');
  const editorEl = field('vgEditor');
  const sourceEl = field('vgSource');
  const videoEl = field('vgVideo');
  const startEl = field('vgStart');
  const endEl = field('vgEnd');
  const widthEl = field('vgWidth');
  const fpsEl = field('vgFps');
  const speedEl = field('vgSpeed');
  const colorsEl = field('vgColors');
  const loopEl = field('vgLoop');
  const ditherEl = field('vgDither');
  const makeBtn = field('vgMake');
  const cancelBtn = field('vgCancel');
  const framesEl = field('vgFrames');
  const dimensionsEl = field('vgDimensions');
  const playsEl = field('vgPlays');
  const resultEl = field('vgResult');
  const imageEl = field('vgImage');
  const fileSizeEl = field('vgFileSize');
  const resultFramesEl = field('vgResultFrames');
  const downloadBtn = field('vgDownload');
  const announceEl = field('vgAnnounce');
  if (!dropEl || !editorEl || !videoEl || !makeBtn) return;

  const { parseTime, formatTime, openVideo, seek, closeVideo } = window.ToolkitMedia;
  // GIFs this long take minutes to make and grow to tens of megabytes.
  const MAX_FRAMES = 900;
  const MAX_WIDTH = 1280;

  let source = null;
  let result = null;
  let job = null;
  let opening = 0;

  const announce = (message) => { announceEl.textContent = message; };
  const formatSize = (bytes) => (typeof window.formatBytes === 'function' ? window.formatBytes(bytes, 1) : `${bytes} B`);
  const number = (value, digits = 1) => new Intl.NumberFormat(document.documentElement.lang || 'en', { maximumFractionDigits: digits }).format(value);
  const seconds = (value) => new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 }).format(value);

  function showError(message) {
    errorEl.textContent = t(message);
    errorEl.hidden = false;
  }

  function clearResult() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
    imageEl.removeAttribute('src');
    resultEl.hidden = true;
  }

  function release() {
    clearResult();
    if (source) {
      closeVideo(source.video);
      videoEl.removeAttribute('src');
      videoEl.load();
      URL.revokeObjectURL(source.url);
    }
    source = null;
  }

  // The settings as typed, or an error message for the first one that is wrong.
  function settings() {
    if (!source) return { error: 'Choose a video first.' };
    const start = parseTime(startEl.value);
    const end = parseTime(endEl.value);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'Type the start and end as seconds or minutes, such as 1:02.5.' };
    if (end <= start) return { error: 'The end must come after the start.' };
    if (start >= source.duration) return { error: 'The start is after the end of the video.' };
    const width = Number(widthEl.value);
    if (!Number.isInteger(width) || width < 16 || width > MAX_WIDTH) return { error: 'Choose a width from 16 to 1280 pixels.' };
    const fps = Number(fpsEl.value);
    const speed = Number(speedEl.value);
    const times = frameTimes(start, Math.min(end, source.duration), fps, speed);
    return { start, end: Math.min(end, source.duration), fps, speed, times, colors: Number(colorsEl.value), loop: loopEl.value === 'forever', dither: ditherEl.checked, ...outputSize(width, source.width, source.height) };
  }

  function update() {
    const current = settings();
    if (current.error) {
      framesEl.textContent = '-';
      dimensionsEl.textContent = '-';
      playsEl.textContent = '-';
    } else {
      framesEl.textContent = number(current.times.length, 0);
      dimensionsEl.textContent = `${current.width} × ${current.height}`;
      playsEl.textContent = seconds(current.times.length / current.fps);
    }
    makeBtn.disabled = Boolean(job) || !source;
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
      showError(error.message === 'no-video' ? 'This file has no picture. Choose a video file.' : 'This browser cannot play this video. Try an MP4 (H.264) or WebM file.');
      return;
    }
    videoEl.src = url;
    sourceEl.textContent = `${name} · ${source.width} × ${source.height} · ${formatTime(source.duration)}`;
    startEl.value = formatTime(0);
    endEl.value = formatTime(Math.min(source.duration, 5));
    widthEl.value = String(Math.min(480, source.width, MAX_WIDTH));
    widthEl.max = String(MAX_WIDTH);
    editorEl.hidden = false;
    update();
    announce(`${t('Loaded.')} ${formatTime(source.duration)}`);
  }

  async function make() {
    errorEl.hidden = true;
    const current = settings();
    if (current.error) { showError(current.error); return; }
    if (current.times.length > MAX_FRAMES) {
      errorEl.textContent = t('That makes {count} frames, and a GIF here holds at most {max}. Choose a shorter part, a lower frame rate or a higher speed.').replace('{count}', number(current.times.length, 0)).replace('{max}', number(MAX_FRAMES, 0));
      errorEl.hidden = false;
      return;
    }
    clearResult();
    const mine = { cancelled: false };
    job = mine;
    cancelBtn.hidden = false;
    update();
    const label = makeBtn.textContent;
    const percent = new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'percent' });
    const progress = (done) => { makeBtn.textContent = `${t('Making')} ${percent.format(done)}`; };
    const { video } = source;
    const canvas = document.createElement('canvas');
    canvas.width = current.width;
    canvas.height = current.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    const grab = async (time) => {
      await seek(video, time);
      context.drawImage(video, 0, 0, current.width, current.height);
      return context.getImageData(0, 0, current.width, current.height).data;
    };
    try {
      // The palette comes from up to 16 frames spread over the part.
      const histogram = createHistogram();
      const picks = Math.min(16, current.times.length);
      const step = Math.max(1, Math.floor((current.width * current.height) / 65536));
      for (let pick = 0; pick < picks; pick += 1) {
        if (mine.cancelled) break;
        const index = Math.floor(((pick + 0.5) * current.times.length) / picks);
        addToHistogram(histogram, await grab(current.times[index]), step);
        progress((0.1 * (pick + 1)) / picks);
      }
      const palette = buildPalette(histogram, current.colors - 1);
      const map = createMapper(palette);
      const gif = createGif(current.width, current.height, palette, { loop: current.loop });
      const frameDelays = delays(current.times.length, current.fps);
      for (let index = 0; index < current.times.length && !mine.cancelled; index += 1) {
        const pixels = await grab(current.times[index]);
        gif.add(indexFrame(pixels, current.width, current.height, palette, map, current.dither), frameDelays[index]);
        progress(0.1 + (0.9 * (index + 1)) / current.times.length);
      }
      if (mine.cancelled) { if (job === mine) announce(t('Stopped.')); return; }
      const frames = gif.frames();
      const blob = gif.finish();
      result = { blob, url: URL.createObjectURL(blob), name: outputName(source.name) };
      imageEl.src = result.url;
      // The page's language runtime leaves alt text alone, so it is set here.
      imageEl.alt = t('The GIF made from the video');
      fileSizeEl.textContent = formatSize(blob.size);
      resultFramesEl.textContent = number(frames, 0);
      resultEl.hidden = false;
      announce(`${t('GIF ready.')} ${formatSize(blob.size)}`);
    } catch {
      if (!mine.cancelled) showError('The video stopped giving frames. Try again, or choose a shorter part.');
    } finally {
      if (job === mine) {
        job = null;
        makeBtn.textContent = label;
        cancelBtn.hidden = true;
        update();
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
  field('vgSample').addEventListener('click', () => {
    window.ToolkitMedia.sampleVideo().then(load, () => showError('The sample video could not be loaded. Choose a video of your own.'));
  });
  field('vgSetStart').addEventListener('click', () => setTime(startEl));
  field('vgSetEnd').addEventListener('click', () => setTime(endEl));
  for (const element of [startEl, endEl, widthEl]) element.addEventListener('input', update);
  for (const element of [fpsEl, speedEl, colorsEl, loopEl, ditherEl]) element.addEventListener('change', update);
  makeBtn.addEventListener('click', make);
  cancelBtn.addEventListener('click', () => { if (job) job.cancelled = true; });
  downloadBtn.addEventListener('click', download);
  window.addEventListener('toolkit:languagechange', () => { update(); imageEl.alt = t('The GIF made from the video'); });
  window.addEventListener('pagehide', release);
})();
