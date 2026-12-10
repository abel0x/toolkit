/* Toolkit: assets/js/tools/image-redactor.js
   Hides parts of an image, such as names, addresses or card numbers in a
   screenshot, under a solid box, pixels or a blur. The image is re-encoded
   from the covered pixels, so the download carries no trace of what was under
   a box and no EXIF data. Nothing is uploaded. */
(function initImageRedactor() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const MAX_SIDE = 8192;
  const MIN_SIZE = 4;

  /* Effects on RGBA pixels: data is the whole image, width its width */

  // A rectangle inside the image, in whole pixels, or null when nothing is left.
  function clampRect(rect, width, height) {
    const x = Math.max(0, Math.floor(Math.min(rect.x, rect.x + rect.w)));
    const y = Math.max(0, Math.floor(Math.min(rect.y, rect.y + rect.h)));
    const right = Math.min(width, Math.ceil(Math.max(rect.x, rect.x + rect.w)));
    const bottom = Math.min(height, Math.ceil(Math.max(rect.y, rect.y + rect.h)));
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
  }

  function fill(data, width, rect, rgb) {
    for (let row = rect.y; row < rect.y + rect.h; row += 1) {
      for (let column = rect.x; column < rect.x + rect.w; column += 1) {
        const at = (row * width + column) * 4;
        data[at] = rgb[0];
        data[at + 1] = rgb[1];
        data[at + 2] = rgb[2];
        data[at + 3] = 255;
      }
    }
  }

  // Every block becomes the average colour of its pixels.
  function pixelate(data, width, rect, block) {
    const size = Math.max(1, Math.round(block));
    for (let top = rect.y; top < rect.y + rect.h; top += size) {
      for (let left = rect.x; left < rect.x + rect.w; left += size) {
        const bottom = Math.min(top + size, rect.y + rect.h);
        const right = Math.min(left + size, rect.x + rect.w);
        const sum = [0, 0, 0, 0];
        for (let row = top; row < bottom; row += 1) {
          for (let column = left; column < right; column += 1) {
            const at = (row * width + column) * 4;
            for (let part = 0; part < 4; part += 1) sum[part] += data[at + part];
          }
        }
        const count = (bottom - top) * (right - left);
        const average = sum.map((value) => Math.round(value / count));
        for (let row = top; row < bottom; row += 1) {
          for (let column = left; column < right; column += 1) {
            const at = (row * width + column) * 4;
            for (let part = 0; part < 4; part += 1) data[at + part] = average[part];
          }
        }
      }
    }
  }

  // One box blur along a line of the rectangle; the edges repeat the last pixel inside it.
  function blurLine(data, start, step, count, radius, line) {
    for (let index = 0; index < count; index += 1) for (let part = 0; part < 4; part += 1) line[index * 4 + part] = data[start + index * step + part];
    const span = radius * 2 + 1;
    for (let part = 0; part < 4; part += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) sum += line[Math.min(count - 1, Math.max(0, offset)) * 4 + part];
      for (let index = 0; index < count; index += 1) {
        data[start + index * step + part] = Math.round(sum / span);
        sum += line[Math.min(count - 1, index + radius + 1) * 4 + part] - line[Math.max(0, index - radius) * 4 + part];
      }
    }
  }

  // Three box blurs across and down are close to a Gaussian blur.
  function blur(data, width, rect, radius) {
    const size = Math.max(1, Math.round(radius));
    const line = new Float64Array(Math.max(rect.w, rect.h) * 4);
    for (let pass = 0; pass < 3; pass += 1) {
      for (let row = rect.y; row < rect.y + rect.h; row += 1) blurLine(data, (row * width + rect.x) * 4, 4, rect.w, size, line);
      for (let column = rect.x; column < rect.x + rect.w; column += 1) blurLine(data, (rect.y * width + column) * 4, width * 4, rect.h, size, line);
    }
  }

  // Strength 1 to 10 → a block size or blur radius that suits the image's size.
  const effectSize = (strength, width, height) => Math.round((2 + strength * 2) * Math.max(1, Math.max(width, height) / 1200));

  const hexToRgb = (hex) => {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const value = match ? parseInt(match[1], 16) : 0;
    return [value >> 16, (value >> 8) & 255, value & 255];
  };

  // Covers every area in order, so a later area works on what an earlier one left.
  function applyAreas(image, areas) {
    const { data, width, height } = image;
    for (const area of areas) {
      const rect = clampRect(area, width, height);
      if (!rect) continue;
      if (area.style === 'pixelate') pixelate(data, width, rect, effectSize(area.strength, width, height));
      else if (area.style === 'blur') blur(data, width, rect, effectSize(area.strength, width, height));
      else fill(data, width, rect, hexToRgb(area.color));
    }
    return image;
  }

  // The topmost area under a point, and whether the point is on its bottom-right corner.
  function hitTest(areas, x, y, grip) {
    for (let index = areas.length - 1; index >= 0; index -= 1) {
      const area = areas[index];
      const right = area.x + area.w;
      const bottom = area.y + area.h;
      if (Math.abs(x - right) <= grip && Math.abs(y - bottom) <= grip) return { index, corner: true };
      if (x >= area.x && x <= right && y >= area.y && y <= bottom) return { index, corner: false };
    }
    return null;
  }

  /* A PNG with only the chunks that describe the picture. Browsers may add
     their own, such as Firefox's deBG; text, time and EXIF chunks never stay. */
  const PNG_KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'IDAT', 'IEND']);
  function cleanPng(buffer) {
    const bytes = new Uint8Array(buffer);
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 8 || signature.some((value, index) => bytes[index] !== value)) return buffer;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parts = [bytes.subarray(0, 8)];
    for (let position = 8; position + 12 <= bytes.length;) {
      const end = position + 12 + view.getUint32(position);
      if (end > bytes.length) return buffer;
      if (PNG_KEEP.has(String.fromCharCode(...bytes.subarray(position + 4, position + 8)))) parts.push(bytes.subarray(position, end));
      position = end;
    }
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out.buffer;
  }

  // "Screenshot 2026.png" → "Screenshot 2026-redacted.png".
  const outputName = (name, ext) => `${(String(name || 'image').replace(/\.[^./\\]+$/, '') || 'image').replace(/[\\/:*?"<>|]+/g, '-')}-redacted.${ext}`;

  window.ToolkitImageRedactor = Object.freeze({ clampRect, fill, pixelate, blur, effectSize, applyAreas, hitTest, cleanPng, outputName });

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('irDrop');
  const fileEl = field('irFile');
  const errorEl = field('irError');
  const editorEl = field('irEditor');
  const stage = field('irStage');
  const canvas = field('irCanvas');
  const colorEl = field('irColor');
  const colorGroup = field('irColorGroup');
  const strengthEl = field('irStrength');
  const strengthGroup = field('irStrengthGroup');
  const warningEl = field('irWarning');
  const undoBtn = field('irUndo');
  const deleteBtn = field('irDelete');
  const clearBtn = field('irClear');
  const formatEl = field('irFormat');
  const downloadBtn = field('irDownload');
  const copyBtn = field('irCopy');
  const infoEl = field('irInfo');
  const announceEl = field('irAnnounce');
  if (!dropEl || !canvas || !editorEl) return;

  const view = canvas.getContext('2d');
  const source = document.createElement('canvas');
  const result = document.createElement('canvas');
  const sourceContext = source.getContext('2d', { willReadFrequently: true });
  const resultContext = result.getContext('2d', { willReadFrequently: true });
  let original = null;
  let name = 'image.png';
  let type = 'image/png';
  let areas = [];
  let selected = -1;
  let history = [];
  let drag = null;
  let scale = 1;
  let frame = 0;
  let scaled = false;

  const announce = (message) => { announceEl.textContent = message; };
  const style = () => document.querySelector('input[name="irStyle"]:checked')?.value || 'box';

  function showError(message) {
    errorEl.textContent = t(message);
    errorEl.hidden = false;
  }

  function remember() {
    history.push(JSON.stringify(areas));
    if (history.length > 50) history.shift();
    undoBtn.disabled = false;
  }

  function load(file) {
    if (!file) return;
    errorEl.hidden = true;
    if (!/^image\//.test(file.type)) {
      showError('Choose an image file (PNG, JPEG, WebP, GIF or AVIF).');
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      use(image, file.name, file.type);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      showError('This image could not be read.');
    };
    image.src = url;
  }

  function use(image, fileName, fileType) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const factor = Math.min(1, MAX_SIDE / Math.max(width, height));
    scaled = factor < 1;
    source.width = result.width = Math.max(1, Math.round(width * factor));
    source.height = result.height = Math.max(1, Math.round(height * factor));
    sourceContext.clearRect(0, 0, source.width, source.height);
    sourceContext.drawImage(image, 0, 0, source.width, source.height);
    original = sourceContext.getImageData(0, 0, source.width, source.height);
    name = fileName;
    type = fileType;
    formatEl.value = /jpe?g/.test(fileType) ? 'image/jpeg' : /webp/.test(fileType) ? 'image/webp' : 'image/png';
    areas = [];
    selected = -1;
    history = [];
    undoBtn.disabled = true;
    editorEl.hidden = false;
    compose();
    announce(t('Image loaded. Drag over it to cover an area.'));
  }

  /* Drawing */

  function compose() {
    if (!original) return;
    const copy = new ImageData(new Uint8ClampedArray(original.data), original.width, original.height);
    resultContext.putImageData(applyAreas(copy, areas), 0, 0);
    render();
  }

  function layout() {
    const box = stage.getBoundingClientRect();
    const maxHeight = Math.max(240, window.innerHeight * 0.7);
    const cssWidth = Math.min(box.width, (maxHeight * result.width) / result.height, result.width);
    const cssHeight = (cssWidth * result.height) / result.width;
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(cssWidth * ratio));
    canvas.height = Math.max(1, Math.round(cssHeight * ratio));
    scale = canvas.width / result.width;
  }

  function render() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      layout();
      view.imageSmoothingQuality = 'high';
      view.drawImage(result, 0, 0, canvas.width, canvas.height);
      const ratio = window.devicePixelRatio || 1;
      areas.forEach((area, index) => {
        const x = area.x * scale;
        const y = area.y * scale;
        const w = area.w * scale;
        const h = area.h * scale;
        view.lineWidth = ratio * (index === selected ? 2 : 1);
        view.setLineDash(index === selected ? [] : [4 * ratio, 3 * ratio]);
        view.strokeStyle = 'rgba(0, 0, 0, 0.8)';
        view.strokeRect(x - ratio, y - ratio, w + 2 * ratio, h + 2 * ratio);
        view.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        view.strokeRect(x, y, w, h);
        if (index === selected) {
          const grip = 6 * ratio;
          view.setLineDash([]);
          view.fillStyle = '#fff';
          view.strokeStyle = '#000';
          view.fillRect(x + w - grip, y + h - grip, grip * 2, grip * 2);
          view.strokeRect(x + w - grip, y + h - grip, grip * 2, grip * 2);
        }
      });
      updateInfo();
    });
  }

  function updateInfo() {
    const count = areas.length;
    const parts = [`${result.width} × ${result.height}`, count === 1 ? t('1 area covered') : `${count} ${t('areas covered')}`];
    if (scaled) parts.push(t('scaled down to 8192 px'));
    infoEl.textContent = parts.join(' · ');
    deleteBtn.disabled = selected < 0;
    clearBtn.disabled = !count;
    const current = areas[selected];
    const shown = current ? current.style : style();
    colorGroup.hidden = shown !== 'box';
    strengthGroup.hidden = shown === 'box';
    // Pixels and blur can be undone for text; say so where they are chosen.
    if (warningEl) warningEl.hidden = shown === 'box';
  }

  function select(index) {
    selected = index;
    const area = areas[index];
    if (area) {
      const radio = document.querySelector(`input[name="irStyle"][value="${area.style}"]`);
      if (radio) radio.checked = true;
      colorEl.value = area.color;
      strengthEl.value = String(area.strength);
    }
    render();
  }

  /* Pointer */

  const pointAt = (event) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * result.width,
      y: ((event.clientY - box.top) / box.height) * result.height
    };
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (!original || event.button !== 0) return;
    const point = pointAt(event);
    const grip = (10 / canvas.getBoundingClientRect().width) * result.width;
    const hit = hitTest(areas, point.x, point.y, grip);
    const before = JSON.stringify(areas);
    if (hit) {
      select(hit.index);
      const area = areas[hit.index];
      drag = hit.corner ? { kind: 'resize', index: hit.index, before } : { kind: 'move', index: hit.index, dx: point.x - area.x, dy: point.y - area.y, before };
    } else {
      areas.push({ x: point.x, y: point.y, w: 0, h: 0, style: style(), color: colorEl.value, strength: Number(strengthEl.value) });
      drag = { kind: 'new', index: areas.length - 1, x: point.x, y: point.y, before };
      selected = -1;
    }
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({ preventScroll: true });
    event.preventDefault();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!drag) {
      if (!original) return;
      const point = pointAt(event);
      const grip = (10 / canvas.getBoundingClientRect().width) * result.width;
      const hit = hitTest(areas, point.x, point.y, grip);
      canvas.dataset.cursor = hit ? (hit.corner && hit.index === selected ? 'resize' : 'move') : 'draw';
      return;
    }
    const point = pointAt(event);
    const area = areas[drag.index];
    const limitX = (value) => Math.max(0, Math.min(result.width, value));
    const limitY = (value) => Math.max(0, Math.min(result.height, value));
    if (drag.kind === 'new') {
      const x = limitX(point.x);
      const y = limitY(point.y);
      area.x = Math.min(drag.x, x);
      area.y = Math.min(drag.y, y);
      area.w = Math.abs(x - drag.x);
      area.h = Math.abs(y - drag.y);
    } else if (drag.kind === 'move') {
      area.x = Math.max(0, Math.min(result.width - area.w, point.x - drag.dx));
      area.y = Math.max(0, Math.min(result.height - area.h, point.y - drag.dy));
    } else {
      area.w = Math.max(MIN_SIZE, limitX(point.x) - area.x);
      area.h = Math.max(MIN_SIZE, limitY(point.y) - area.y);
    }
    compose();
  });

  function endDrag() {
    if (!drag) return;
    const area = areas[drag.index];
    if (drag.kind === 'new') {
      // A new area is not chosen, so the settings go on to apply to the next one.
      if (area.w < MIN_SIZE || area.h < MIN_SIZE) areas.splice(drag.index, 1);
      else announce(t('Area covered.'));
      selected = -1;
    }
    for (const item of areas) Object.assign(item, clampRect(item, result.width, result.height) || {});
    // Undo returns to how the areas were before this drag, when it changed them.
    if (JSON.stringify(areas) !== drag.before) {
      history.push(drag.before);
      if (history.length > 50) history.shift();
      undoBtn.disabled = false;
    }
    drag = null;
    compose();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  /* Keyboard */

  canvas.addEventListener('keydown', (event) => {
    if (!original) return;
    const area = areas[selected];
    const step = event.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key === 'Enter') {
      // A new area in the middle, for people who do not use a pointer.
      remember();
      const w = Math.round(result.width / 5);
      const h = Math.round(result.height / 8);
      areas.push({ x: Math.round((result.width - w) / 2), y: Math.round((result.height - h) / 2), w, h, style: style(), color: colorEl.value, strength: Number(strengthEl.value) });
      selected = areas.length - 1;
      compose();
      announce(t('Area added in the middle. Move it with the arrow keys and resize it with Alt and the arrow keys.'));
    } else if (area && event.key in moves) {
      remember();
      const [dx, dy] = moves[event.key];
      if (event.altKey) {
        area.w = Math.max(MIN_SIZE, Math.min(result.width - area.x, area.w + dx));
        area.h = Math.max(MIN_SIZE, Math.min(result.height - area.y, area.h + dy));
      } else {
        area.x = Math.max(0, Math.min(result.width - area.w, area.x + dx));
        area.y = Math.max(0, Math.min(result.height - area.h, area.y + dy));
      }
      compose();
    } else if (area && (event.key === 'Delete' || event.key === 'Backspace')) {
      removeSelected();
    } else if (event.key === 'Escape') {
      select(-1);
    } else if (event.key === 'Tab' && areas.length && !event.shiftKey && selected < areas.length - 1) {
      select(selected + 1);
    } else if (event.key === 'Tab' && areas.length && event.shiftKey && selected > 0) {
      select(selected - 1);
    } else return;
    event.preventDefault();
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && original && history.length) {
      if (event.target instanceof Element && event.target.closest('input[type="text"], textarea')) return;
      event.preventDefault();
      undo();
    }
  });

  function undo() {
    if (!history.length) return;
    areas = JSON.parse(history.pop());
    selected = Math.min(selected, areas.length - 1);
    undoBtn.disabled = !history.length;
    compose();
    announce(t('Undone.'));
  }

  function removeSelected() {
    if (selected < 0) return;
    remember();
    areas.splice(selected, 1);
    selected = -1;
    compose();
    announce(t('Area removed.'));
  }

  /* Settings change the selected area and the next one */

  function restyle() {
    const area = areas[selected];
    if (area) {
      remember();
      area.style = style();
      area.color = colorEl.value;
      area.strength = Number(strengthEl.value);
      compose();
    } else updateInfo();
  }
  for (const radio of document.querySelectorAll('input[name="irStyle"]')) radio.addEventListener('change', restyle);
  colorEl.addEventListener('change', restyle);
  strengthEl.addEventListener('change', restyle);

  undoBtn.addEventListener('click', undo);
  deleteBtn.addEventListener('click', removeSelected);
  clearBtn.addEventListener('click', () => {
    if (!areas.length) return;
    remember();
    areas = [];
    selected = -1;
    compose();
    announce(t('All areas removed.'));
  });

  /* Output: drawn from the covered pixels only, so no metadata is carried over */

  function encode(format) {
    return new Promise((resolve) => {
      let canvasOut = result;
      if (format === 'image/jpeg') {
        canvasOut = document.createElement('canvas');
        canvasOut.width = result.width;
        canvasOut.height = result.height;
        const draw = canvasOut.getContext('2d');
        draw.fillStyle = '#fff';
        draw.fillRect(0, 0, result.width, result.height);
        draw.drawImage(result, 0, 0);
      }
      canvasOut.toBlob(async (blob) => {
        if (!blob || blob.type !== 'image/png') { resolve(blob); return; }
        resolve(new Blob([cleanPng(await blob.arrayBuffer())], { type: 'image/png' }));
      }, format, 0.92);
    });
  }

  downloadBtn.addEventListener('click', async () => {
    if (!original) return;
    const format = formatEl.value;
    const blob = await encode(format);
    if (!blob) { showError('The image could not be saved.'); return; }
    const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png';
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = outputName(name, ext);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (typeof window.showToast === 'function') window.showToast(t('Downloaded!'), 'success');
  });

  copyBtn.hidden = !(navigator.clipboard?.write && typeof window.ClipboardItem === 'function');
  copyBtn.addEventListener('click', async () => {
    if (!original) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': encode('image/png') })]);
      if (typeof window.showToast === 'function') window.showToast(t('Image copied!'), 'success');
    } catch {
      if (typeof window.showToast === 'function') window.showToast(t('The image could not be copied. Download it instead.'), 'error');
    }
  });

  /* A sample screenshot with made-up personal details */
  function sample() {
    const work = document.createElement('canvas');
    work.width = 960;
    work.height = 540;
    const draw = work.getContext('2d');
    draw.fillStyle = '#f4f5f7';
    draw.fillRect(0, 0, 960, 540);
    draw.fillStyle = '#1f2937';
    draw.fillRect(0, 0, 960, 56);
    draw.fillStyle = '#fff';
    draw.font = '600 22px sans-serif';
    draw.fillText('Order confirmation', 32, 36);
    draw.fillStyle = '#ffffff';
    draw.fillRect(32, 88, 896, 410);
    draw.strokeStyle = '#d1d5db';
    draw.strokeRect(32.5, 88.5, 896, 410);
    const rows = [['Name', 'Alex Example'], ['Email', 'alex.example@example.com'], ['Phone', '+1 555 0100 2233'], ['Card', '4111 1111 1111 1111'], ['Address', '12 Sample Street, Springfield'], ['Order', '#A-20491  ·  2 items  ·  $48.90']];
    rows.forEach(([label, value], index) => {
      const y = 140 + index * 58;
      draw.fillStyle = '#6b7280';
      draw.font = '18px sans-serif';
      draw.fillText(label, 64, y);
      draw.fillStyle = '#111827';
      draw.font = '600 20px sans-serif';
      draw.fillText(value, 220, y);
    });
    const image = new Image();
    image.onload = () => use(image, 'sample-screenshot.png', 'image/png');
    image.src = work.toDataURL('image/png');
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileEl.click(); } });
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => { load(fileEl.files[0]); fileEl.value = ''; });
  document.addEventListener('paste', (event) => {
    if (event.target instanceof Element && event.target.closest('textarea, input')) return;
    const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
    if (file) load(file);
  });
  field('irSample').addEventListener('click', sample);
  new ResizeObserver(() => { if (original) render(); }).observe(stage);
})();
