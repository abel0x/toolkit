/* Toolkit: assets/js/tools/image-color-picker.js
   Picks colours from an image: point at a pixel (with a magnifier) or move a
   crosshair with the arrow keys, read it as HEX, RGB, HSL and OKLCH, keep a
   list of picks and pull the image's main colours out by median cut. Uses the
   browser's EyeDropper to pick from anywhere on screen where it is offered. */
(function initImageColorPicker() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Colour formats (the same formulas as the Colour Converter) */

  const hexByte = (value) => Math.round(value).toString(16).padStart(2, '0');
  const trim = (value, digits) => String(Number(value.toFixed(digits)));

  function rgbToHsl(r, g, b) {
    const [red, green, blue] = [r / 255, g / 255, b / 255];
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const light = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: Math.round(light * 100) };
    const delta = max - min;
    const saturation = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue;
    if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0);
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    return { h: Math.round(hue * 60) % 360, s: Math.round(saturation * 100), l: Math.round(light * 100) };
  }

  function rgbToOklch(r, g, b) {
    const [lr, lg, lb] = [r, g, b].map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    const C = Math.hypot(A, B);
    let H = C < 0.0005 ? 0 : (Math.atan2(B, A) * 180) / Math.PI;
    if (H < 0) H += 360;
    return { l: L, c: C < 0.0005 ? 0 : C, h: H };
  }

  // Every format for one colour; a is 0 to 255.
  function formats([r, g, b, a = 255]) {
    const opaque = a >= 255;
    const alpha = trim(a / 255, 3);
    const hsl = rgbToHsl(r, g, b);
    const oklch = rgbToOklch(r, g, b);
    return {
      hex: `#${hexByte(r)}${hexByte(g)}${hexByte(b)}${opaque ? '' : hexByte(a)}`,
      rgb: opaque ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`,
      hsl: opaque ? `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)` : `hsla(${hsl.h}, ${hsl.s}%, ${hsl.l}%, ${alpha})`,
      oklch: `oklch(${trim(oklch.l * 100, 1)}% ${trim(oklch.c, 3)} ${trim(oklch.h, 1)}${opaque ? '' : ` / ${alpha}`})`
    };
  }

  // The average of a size × size square around (x, y), kept inside the image.
  function average(data, width, height, x, y, size = 1) {
    const half = Math.floor(size / 2);
    const sum = [0, 0, 0, 0];
    let count = 0;
    for (let row = Math.max(0, y - half); row <= Math.min(height - 1, y + half); row += 1) {
      for (let column = Math.max(0, x - half); column <= Math.min(width - 1, x + half); column += 1) {
        const index = (row * width + column) * 4;
        for (let channel = 0; channel < 4; channel += 1) sum[channel] += data[index + channel];
        count += 1;
      }
    }
    return sum.map((value) => Math.round(value / count));
  }

  // Median cut: split the box with the widest channel range at its median
  // until there are enough boxes; each box gives its average colour and share.
  // Pixels under half opacity are left out.
  function palette(data, count = 6) {
    const pixels = [];
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] >= 128) pixels.push([data[index], data[index + 1], data[index + 2]]);
    }
    if (!pixels.length) return [];
    const range = (box) => [0, 1, 2].map((channel) => {
      let low = 255;
      let high = 0;
      for (const pixel of box) { if (pixel[channel] < low) low = pixel[channel]; if (pixel[channel] > high) high = pixel[channel]; }
      return high - low;
    });
    let boxes = [pixels];
    while (boxes.length < count) {
      let best = -1;
      let bestScore = 0;
      let bestChannel = 0;
      boxes.forEach((box, index) => {
        const ranges = range(box);
        const channel = ranges.indexOf(Math.max(...ranges));
        const score = ranges[channel] * Math.sqrt(box.length);
        if (box.length > 1 && score > bestScore) { best = index; bestScore = score; bestChannel = channel; }
      });
      if (best < 0) break;
      const box = boxes[best].sort((left, right) => left[bestChannel] - right[bestChannel]);
      // Split between different values, so equal colours stay in one box.
      let middle = box.length >> 1;
      const value = box[middle][bestChannel];
      let low = middle;
      while (low > 0 && box[low - 1][bestChannel] === value) low -= 1;
      let high = middle;
      while (high < box.length && box[high][bestChannel] === value) high += 1;
      middle = low > 0 ? low : high;
      if (middle <= 0 || middle >= box.length) break;
      boxes = [...boxes.slice(0, best), box.slice(0, middle), box.slice(middle), ...boxes.slice(best + 1)];
    }
    return boxes
      .map((box) => {
        const sum = box.reduce((total, pixel) => [total[0] + pixel[0], total[1] + pixel[1], total[2] + pixel[2]], [0, 0, 0]);
        return { rgb: sum.map((value) => Math.round(value / box.length)), share: box.length / pixels.length };
      })
      .sort((left, right) => right.share - left.share);
  }

  window.ToolkitImageColorPicker = Object.freeze({ formats, average, palette, rgbToHsl, rgbToOklch });

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('icpDrop');
  const fileEl = field('icpFile');
  const errorEl = field('icpError');
  const stageEl = field('icpStage');
  const canvas = field('icpCanvas');
  const loupe = field('icpLoupe');
  const sizeEl = field('icpSize');
  const swatchEl = field('icpSwatch');
  const positionEl = field('icpPosition');
  const valuesEl = field('icpValues');
  const announceEl = field('icpAnnounce');
  const screenBtn = field('icpScreen');
  const pickedEl = field('icpPicked');
  const clearBtn = field('icpClear');
  const countEl = field('icpCount');
  const paletteEl = field('icpPalette');
  const copyPaletteBtn = field('icpCopyPalette');
  if (!canvas || !valuesEl) return;

  const context = canvas.getContext('2d', { willReadFrequently: true });
  const loupeContext = loupe.getContext('2d');
  const LOUPE_PIXELS = 11;
  const MAX_SIDE = 4096;
  let pixels = null;
  let cursor = { x: 0, y: 0 };
  let current = null;
  const picked = [];

  function show(color, where) {
    current = color;
    const values = formats(color);
    swatchEl.style.background = values.rgb;
    swatchEl.hidden = false;
    positionEl.textContent = where || '';
    for (const key of ['hex', 'rgb', 'hsl', 'oklch']) {
      const output = valuesEl.querySelector(`[data-format="${key}"]`);
      output.value = values[key];
    }
    valuesEl.hidden = false;
  }

  function renderPicked() {
    pickedEl.replaceChildren(...picked.map((color, index) => {
      const hex = formats(color).hex;
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icp-chip';
      button.dataset.index = String(index);
      button.setAttribute('aria-label', t(`Copy ${hex}`));
      const dot = document.createElement('span');
      dot.className = 'icp-chip__dot';
      dot.style.background = formats(color).rgb;
      const code = document.createElement('code');
      code.textContent = hex;
      button.append(dot, code);
      item.append(button);
      return item;
    }));
    pickedEl.closest('.icp-picked').hidden = !picked.length;
  }

  function pick(color, where) {
    show(color, where);
    const hex = formats(color).hex;
    const existing = picked.findIndex((item) => formats(item).hex === hex);
    if (existing >= 0) picked.splice(existing, 1);
    picked.unshift(color);
    picked.length = Math.min(picked.length, 16);
    renderPicked();
    announceEl.textContent = t(`Picked ${hex}`);
  }

  function colorAt(x, y) {
    return average(pixels.data, pixels.width, pixels.height, x, y, Number(sizeEl.value));
  }

  function drawLoupe(x, y) {
    const size = loupe.width;
    const cell = size / LOUPE_PIXELS;
    const half = Math.floor(LOUPE_PIXELS / 2);
    loupeContext.imageSmoothingEnabled = false;
    loupeContext.clearRect(0, 0, size, size);
    loupeContext.drawImage(canvas, x - half, y - half, LOUPE_PIXELS, LOUPE_PIXELS, 0, 0, size, size);
    const box = Number(sizeEl.value);
    loupeContext.strokeStyle = '#ffffff';
    loupeContext.lineWidth = 2;
    loupeContext.strokeRect((half - Math.floor(box / 2)) * cell, (half - Math.floor(box / 2)) * cell, box * cell, box * cell);
    loupeContext.strokeStyle = '#000000';
    loupeContext.lineWidth = 1;
    loupeContext.strokeRect((half - Math.floor(box / 2)) * cell - 1.5, (half - Math.floor(box / 2)) * cell - 1.5, box * cell + 3, box * cell + 3);
  }

  // Page coordinates into image pixels, whatever size the canvas is shown at.
  function pixelFrom(event) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * canvas.width);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * canvas.height);
    return { x: Math.min(canvas.width - 1, Math.max(0, x)), y: Math.min(canvas.height - 1, Math.max(0, y)) };
  }

  function placeLoupe(x, y) {
    const rect = canvas.getBoundingClientRect();
    const stage = stageEl.getBoundingClientRect();
    const left = rect.left - stage.left + ((x + 0.5) / canvas.width) * rect.width;
    const top = rect.top - stage.top + ((y + 0.5) / canvas.height) * rect.height;
    // Measured from the canvas size: a hidden loupe has no layout size yet.
    const size = loupe.width + 4;
    const flip = left + size + 24 > stage.width;
    loupe.style.left = `${flip ? left - size - 16 : left + 16}px`;
    loupe.style.top = `${Math.max(0, top - size - 16)}px`;
    loupe.hidden = false;
    drawLoupe(x, y);
  }

  function move(x, y) {
    cursor = { x, y };
    placeLoupe(x, y);
    show(colorAt(x, y), `x ${x}, y ${y}`);
  }

  function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    if (!/^image\//.test(file.type)) {
      errorEl.textContent = t('Choose an image file (PNG, JPEG, WebP, GIF or SVG).');
      errorEl.hidden = false;
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { use(image); URL.revokeObjectURL(url); };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      errorEl.textContent = t('This image could not be read.');
      errorEl.hidden = false;
    };
    image.src = url;
  }

  // Very large images are scaled down to 4096 pixels on the longest side.
  function use(image) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    stageEl.hidden = false;
    canvas.setAttribute('aria-label', `${t(`Image, ${canvas.width} × ${canvas.height} pixels.`)} ${t('Arrow keys move the crosshair; Enter picks the colour.')}`);
    cursor = { x: Math.floor(canvas.width / 2), y: Math.floor(canvas.height / 2) };
    show(colorAt(cursor.x, cursor.y), `x ${cursor.x}, y ${cursor.y}`);
    renderPalette();
  }

  function renderPalette() {
    if (!pixels) return;
    // A copy at most 200 pixels across is plenty for the main colours.
    const scale = Math.min(1, 200 / Math.max(canvas.width, canvas.height));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    const smallContext = small.getContext('2d', { willReadFrequently: true });
    smallContext.imageSmoothingEnabled = scale < 1;
    smallContext.drawImage(canvas, 0, 0, small.width, small.height);
    const colors = palette(smallContext.getImageData(0, 0, small.width, small.height).data, Number(countEl.value));
    // A share as the page's language writes it: 50% in English, %50 in Turkish.
    const percentText = (value) => new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'percent', maximumFractionDigits: 0 }).format(value);
        paletteEl.replaceChildren(...colors.map(({ rgb, share }) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icp-tile';
      button.dataset.rgb = rgb.join(',');
      const hex = formats(rgb).hex;
      button.setAttribute('aria-label', `${hex}, ${percentText(share)}`);
      const fill = document.createElement('span');
      fill.className = 'icp-tile__fill';
      fill.style.background = hex;
      const code = document.createElement('code');
      code.textContent = hex;
      const shareEl = document.createElement('span');
      shareEl.className = 'icp-tile__share';
      shareEl.textContent = share < 0.01 ? `<${percentText(0.01)}` : percentText(share);
      button.append(fill, code, shareEl);
      item.append(button);
      return item;
    }));
    paletteEl.closest('.icp-palette').hidden = !colors.length;
  }

  // A sample with flat areas and a gradient, so both picking and the palette have something to find.
  function sample() {
    const work = document.createElement('canvas');
    work.width = 640;
    work.height = 400;
    const draw = work.getContext('2d');
    const sky = draw.createLinearGradient(0, 0, 0, 260);
    sky.addColorStop(0, '#1d3557');
    sky.addColorStop(1, '#f4a261');
    draw.fillStyle = sky;
    draw.fillRect(0, 0, 640, 340);
    draw.fillStyle = '#e9c46a';
    draw.beginPath();
    draw.arc(470, 200, 60, 0, Math.PI * 2);
    draw.fill();
    draw.fillStyle = '#264653';
    draw.beginPath();
    draw.moveTo(0, 300); draw.lineTo(150, 170); draw.lineTo(300, 290); draw.lineTo(420, 210); draw.lineTo(640, 320); draw.lineTo(640, 400); draw.lineTo(0, 400);
    draw.fill();
    draw.fillStyle = '#2a9d8f';
    draw.fillRect(0, 340, 640, 60);
    const image = new Image();
    image.onload = () => use(image);
    image.src = work.toDataURL('image/png');
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => load(fileEl.files[0]));
  document.addEventListener('paste', (event) => {
    if (event.target instanceof Element && event.target.closest('textarea, input')) return;
    const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
    if (file) load(file);
  });
  field('icpSample').addEventListener('click', sample);

  canvas.addEventListener('pointermove', (event) => { if (pixels) { const { x, y } = pixelFrom(event); move(x, y); } });
  canvas.addEventListener('pointerleave', () => { loupe.hidden = true; });
  canvas.addEventListener('click', (event) => {
    if (!pixels) return;
    const { x, y } = pixelFrom(event);
    cursor = { x, y };
    pick(colorAt(x, y), `x ${x}, y ${y}`);
  });
  canvas.addEventListener('keydown', (event) => {
    if (!pixels) return;
    const step = event.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      event.preventDefault();
      move(Math.min(canvas.width - 1, Math.max(0, cursor.x + moves[event.key][0])), Math.min(canvas.height - 1, Math.max(0, cursor.y + moves[event.key][1])));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(colorAt(cursor.x, cursor.y), `x ${cursor.x}, y ${cursor.y}`);
    }
  });
  canvas.addEventListener('focus', () => { if (pixels) placeLoupe(cursor.x, cursor.y); });
  canvas.addEventListener('blur', () => { loupe.hidden = true; });
  sizeEl.addEventListener('change', () => { if (pixels) show(colorAt(cursor.x, cursor.y), `x ${cursor.x}, y ${cursor.y}`); });
  countEl.addEventListener('change', renderPalette);

  valuesEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    const output = valuesEl.querySelector(`[data-format="${button.dataset.copy}"]`);
    copyToClipboard(output.value, button.dataset.copy.toUpperCase());
  });
  pickedEl.addEventListener('click', (event) => {
    const button = event.target.closest('.icp-chip');
    if (!button) return;
    const color = picked[Number(button.dataset.index)];
    show(color, '');
    copyToClipboard(formats(color).hex, 'HEX');
  });
  paletteEl.addEventListener('click', (event) => {
    const button = event.target.closest('.icp-tile');
    if (!button) return;
    const color = button.dataset.rgb.split(',').map(Number);
    show(color, '');
    copyToClipboard(formats(color).hex, 'HEX');
  });
  copyPaletteBtn.addEventListener('click', () => {
    const lines = [...paletteEl.querySelectorAll('.icp-tile code')].map((code, index) => `  --color-${index + 1}: ${code.textContent};`);
    copyToClipboard(`:root {\n${lines.join('\n')}\n}`, 'CSS');
  });
  clearBtn.addEventListener('click', () => { picked.length = 0; renderPicked(); });

  // EyeDropper picks from anywhere on the screen, in Chromium browsers.
  if ('EyeDropper' in window) {
    screenBtn.hidden = false;
    screenBtn.addEventListener('click', async () => {
      try {
        const { sRGBHex } = await new window.EyeDropper().open();
        const value = sRGBHex.startsWith('#') ? sRGBHex.slice(1) : '';
        if (value.length === 6) pick([0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16)), t('From the screen'));
      } catch { /* closed with Escape */ }
    });
  }
  renderPicked();
}());
