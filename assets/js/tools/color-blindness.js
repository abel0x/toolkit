/* Toolkit: assets/js/tools/color-blindness.js
   Shows an image and a list of colours the way people with colour vision
   deficiency see them: protanopia, deuteranopia and tritanopia (with
   anomalous trichromacy below full severity) and achromatopsia. Pixels are
   converted to linear sRGB, multiplied by the simulation matrix and
   converted back, all in the browser. */
(function initColorBlindness() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // Machado, Oliveira and Fernandes (2009), "A Physiologically-based Model for
  // Simulation of Color Vision Deficiency": one 3x3 matrix (row by row) for
  // each severity from 0 to 1 in steps of 0.1, applied to linear sRGB.
  const MACHADO = {
    protan: [
      [1.0, 0.0, -0.0, 0.0, 1.0, 0.0, -0.0, -0.0, 1.0],
      [0.856167, 0.182038, -0.038205, 0.029342, 0.955115, 0.015544, -0.00288, -0.001563, 1.004443],
      [0.734766, 0.334872, -0.069637, 0.05184, 0.919198, 0.028963, -0.004928, -0.004209, 1.009137],
      [0.630323, 0.465641, -0.095964, 0.069181, 0.890046, 0.040773, -0.006308, -0.007724, 1.014032],
      [0.539009, 0.579343, -0.118352, 0.082546, 0.866121, 0.051332, -0.007136, -0.011959, 1.019095],
      [0.458064, 0.679578, -0.137642, 0.092785, 0.846313, 0.060902, -0.007494, -0.016807, 1.024301],
      [0.38545, 0.769005, -0.154455, 0.100526, 0.829802, 0.069673, -0.007442, -0.02219, 1.029632],
      [0.319627, 0.849633, -0.169261, 0.106241, 0.815969, 0.07779, -0.007025, -0.028051, 1.035076],
      [0.259411, 0.923008, -0.18242, 0.110296, 0.80434, 0.085364, -0.006276, -0.034346, 1.040622],
      [0.203876, 0.990338, -0.194214, 0.112975, 0.794542, 0.092483, -0.005222, -0.041043, 1.046265],
      [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998]
    ],
    deutan: [
      [1.0, 0.0, -0.0, 0.0, 1.0, 0.0, -0.0, -0.0, 1.0],
      [0.866435, 0.177704, -0.044139, 0.049567, 0.939063, 0.01137, -0.003453, 0.007233, 0.99622],
      [0.760729, 0.319078, -0.079807, 0.090568, 0.889315, 0.020117, -0.006027, 0.013325, 0.992702],
      [0.675425, 0.43385, -0.109275, 0.125303, 0.847755, 0.026942, -0.00795, 0.018572, 0.989378],
      [0.605511, 0.52856, -0.134071, 0.155318, 0.812366, 0.032316, -0.009376, 0.023176, 0.9862],
      [0.547494, 0.607765, -0.155259, 0.181692, 0.781742, 0.036566, -0.01041, 0.027275, 0.983136],
      [0.498864, 0.674741, -0.173604, 0.205199, 0.754872, 0.039929, -0.011131, 0.030969, 0.980162],
      [0.457771, 0.731899, -0.18967, 0.226409, 0.731012, 0.042579, -0.011595, 0.034333, 0.977261],
      [0.422823, 0.781057, -0.203881, 0.245752, 0.709602, 0.044646, -0.011843, 0.037423, 0.974421],
      [0.392952, 0.82361, -0.216562, 0.263559, 0.69021, 0.046232, -0.01191, 0.040281, 0.97163],
      [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881]
    ],
    tritan: [
      [1.0, 0.0, -0.0, 0.0, 1.0, 0.0, -0.0, -0.0, 1.0],
      [0.92667, 0.092514, -0.019184, 0.021191, 0.964503, 0.014306, 0.008437, 0.054813, 0.93675],
      [0.89572, 0.13333, -0.02905, 0.029997, 0.9454, 0.024603, 0.013027, 0.104707, 0.882266],
      [0.905871, 0.127791, -0.033662, 0.026856, 0.941251, 0.031893, 0.01341, 0.148296, 0.838294],
      [0.948035, 0.08949, -0.037526, 0.014364, 0.946792, 0.038844, 0.010853, 0.193991, 0.795156],
      [1.017277, 0.027029, -0.044306, -0.006113, 0.958479, 0.047634, 0.006379, 0.248708, 0.744913],
      [1.104996, -0.046633, -0.058363, -0.032137, 0.971635, 0.060503, 0.001336, 0.317922, 0.680742],
      [1.193214, -0.109812, -0.083402, -0.058496, 0.97941, 0.079086, -0.002346, 0.403492, 0.598854],
      [1.257728, -0.139648, -0.118081, -0.078003, 0.975409, 0.102594, -0.003316, 0.501214, 0.502102],
      [1.278864, -0.125333, -0.153531, -0.084748, 0.957674, 0.127074, -0.000989, 0.601151, 0.399838],
      [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039]
    ]
  };
  const TYPES = {
    protan: { full: 'Protanopia', partial: 'Protanomaly', detail: 'Red cones missing or weak' },
    deutan: { full: 'Deuteranopia', partial: 'Deuteranomaly', detail: 'Green cones missing or weak' },
    tritan: { full: 'Tritanopia', partial: 'Tritanomaly', detail: 'Blue cones missing or weak' },
    achroma: { full: 'Achromatopsia', partial: 'Achromatopsia', detail: 'Shades of grey only' }
  };
  const ORDER = ['protan', 'deutan', 'tritan', 'achroma'];

  /* sRGB transfer functions, with tables for speed on whole images */
  const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
  const LINEAR = Float32Array.from({ length: 256 }, (_, index) => toLinear(index / 255));
  const STEPS = 4096;
  const SRGB = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, index) => Math.round(toSrgb(index / STEPS) * 255));
  const encode = (value) => SRGB[Math.round(Math.min(1, Math.max(0, value)) * STEPS)];

  // The matrix for a type at a severity from 0 to 100, between the table's steps.
  function matrix(type, severity) {
    if (type === 'achroma') return [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722];
    const table = MACHADO[type];
    const step = Math.min(100, Math.max(0, severity)) / 10;
    const low = Math.floor(step);
    const high = Math.min(10, low + 1);
    const fraction = step - low;
    return table[low].map((value, index) => value * (1 - fraction) + table[high][index] * fraction);
  }

  // One colour, exactly (no tables): [r, g, b] from 0 to 255 in and out.
  function simulateColor(rgb, type, severity = 100) {
    const m = matrix(type, severity);
    const [r, g, b] = rgb.map((value) => toLinear(value / 255));
    return [0, 3, 6].map((row) => Math.round(Math.min(1, Math.max(0, toSrgb(Math.min(1, Math.max(0, m[row] * r + m[row + 1] * g + m[row + 2] * b))))) * 255));
  }

  // A whole ImageData-like buffer, in place. Alpha is kept.
  function simulatePixels(data, type, severity = 100) {
    const m = matrix(type, severity);
    for (let index = 0; index < data.length; index += 4) {
      const r = LINEAR[data[index]];
      const g = LINEAR[data[index + 1]];
      const b = LINEAR[data[index + 2]];
      data[index] = encode(m[0] * r + m[1] * g + m[2] * b);
      data[index + 1] = encode(m[3] * r + m[4] * g + m[5] * b);
      data[index + 2] = encode(m[6] * r + m[7] * g + m[8] * b);
    }
    return data;
  }

  function label(type, severity) {
    if (type === 'achroma') return TYPES.achroma.full;
    return Number(severity) >= 100 ? TYPES[type].full : TYPES[type].partial;
  }

  // Colours from text, one per line or separated by commas or spaces: any CSS
  // colour the browser knows (#rgb, #rrggbbaa, rgb(), hsl(), oklch(), names such
  // as teal). The browser paints each one on a 1×1 canvas and reads the pixel,
  // so every format ends as sRGB; transparency is ignored.
  const TOKEN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|\b[a-z]{3,20}\b/gi;
  let probe = null;
  function toRgb(token) {
    probe = probe || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    // An invalid colour leaves fillStyle unchanged, so two different starting values tell.
    probe.fillStyle = '#010203';
    probe.fillStyle = token;
    const first = probe.fillStyle;
    probe.fillStyle = '#040506';
    probe.fillStyle = token;
    if (first !== probe.fillStyle) return null;
    // sRGB colours come back exactly as #rrggbb or rgba(r, g, b, a).
    if (/^#[0-9a-f]{6}$/i.test(first)) return [1, 3, 5].map((offset) => parseInt(first.slice(offset, offset + 2), 16));
    const exact = first.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (exact) return exact.slice(1, 4).map(Number);
    probe.clearRect(0, 0, 1, 1);
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  }
  function parseColors(text) {
    const found = [];
    for (const [token] of text.matchAll(TOKEN)) {
      const rgb = toRgb(token);
      if (rgb) found.push(rgb);
    }
    return found;
  }

  const hexOf = (rgb) => `#${rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;

  /* Page */

  const field = (id) => document.getElementById(id);
  const dropEl = field('cbsDrop');
  const fileEl = field('cbsFile');
  const sampleBtn = field('cbsSample');
  const typeEl = field('cbsType');
  const severityEl = field('cbsSeverity');
  const severityValue = field('cbsSeverityVal');
  const viewsEl = field('cbsViews');
  const errorEl = field('cbsError');
  const colorsEl = field('cbsColors');
  const swatchesEl = field('cbsSwatches');

  window.ToolkitColorBlindness = Object.freeze({ simulateColor, simulatePixels, matrix, parseColors, hexOf, MACHADO });
  if (!viewsEl || !colorsEl) return;

  // Previews are drawn at most this wide or tall; downloads use the full image.
  const PREVIEW = 900;
  let source = null;
  let sourceName = 'image';

  function severity() { return Number(severityEl.value); }

  function selectedTypes() {
    return typeEl.value === 'all' ? ORDER : [typeEl.value];
  }

  function drawScaled(image, limit) {
    const scale = Math.min(1, limit / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function simulatedCanvas(base, type) {
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const context = canvas.getContext('2d');
    const pixels = base.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, base.width, base.height);
    simulatePixels(pixels.data, type, severity());
    context.putImageData(pixels, 0, 0);
    return canvas;
  }

  function figure(canvas, caption, detail, type) {
    const item = document.createElement('figure');
    item.className = 'cbs-view';
    canvas.className = 'cbs-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', caption);
    const text = document.createElement('figcaption');
    const name = document.createElement('strong');
    name.textContent = caption;
    const note = document.createElement('span');
    note.textContent = detail;
    text.append(name, note);
    if (type) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--ghost btn--sm cbs-save';
      button.textContent = t('Download PNG');
      button.dataset.type = type;
      text.append(button);
    }
    item.append(canvas, text);
    return item;
  }

  function renderImage() {
    viewsEl.replaceChildren();
    if (!source) return;
    const base = drawScaled(source, PREVIEW);
    const views = [figure(base, t('Original'), t('Full colour vision'), null)];
    for (const type of selectedTypes()) {
      views.push(figure(simulatedCanvas(base, type), t(label(type, severity())), t(TYPES[type].detail), type));
    }
    viewsEl.append(...views);
    viewsEl.dataset.count = String(views.length);
  }

  function renderColors() {
    const colors = parseColors(colorsEl.value).slice(0, 24);
    swatchesEl.replaceChildren();
    if (!colors.length) { swatchesEl.hidden = true; return; }
    swatchesEl.hidden = false;
    const head = document.createElement('tr');
    for (const title of [t('Colour'), ...ORDER.map((type) => t(label(type, severity())))]) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = title;
      head.append(cell);
    }
    const body = colors.map((rgb) => {
      const row = document.createElement('tr');
      for (const value of [rgb, ...ORDER.map((type) => simulateColor(rgb, type, severity()))]) {
        const cell = document.createElement('td');
        const swatch = document.createElement('span');
        swatch.className = 'cbs-swatch';
        swatch.style.background = hexOf(value);
        const code = document.createElement('code');
        code.textContent = hexOf(value);
        cell.append(swatch, code);
        row.append(cell);
      }
      return row;
    });
    const thead = document.createElement('thead');
    thead.append(head);
    const tbody = document.createElement('tbody');
    tbody.append(...body);
    swatchesEl.querySelector('table')?.remove();
    const table = document.createElement('table');
    table.className = 'ctz-table cbs-table';
    table.append(thead, tbody);
    swatchesEl.append(table);
  }

  function render() {
    const value = severity();
    const partial = value < 100;
    severityValue.textContent = `${value}%`;
    severityEl.disabled = typeEl.value === 'achroma';
    severityEl.setAttribute('aria-valuetext', `${value}% (${t(partial ? 'anomalous trichromacy' : 'dichromacy')})`);
    renderImage();
    renderColors();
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
    image.onload = () => {
      source = image;
      sourceName = file.name.replace(/\.[^.]+$/, '') || 'image';
      render();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      errorEl.textContent = t('This image could not be read.');
      errorEl.hidden = false;
    };
    image.src = url;
  }

  // A chart in red, green, orange and blue: the colours these simulations most often merge.
  function sample() {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 420;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 720, 420);
    context.strokeStyle = '#d4d4d4';
    context.lineWidth = 1;
    for (let line = 0; line <= 5; line += 1) { context.beginPath(); context.moveTo(60, 60 + line * 56); context.lineTo(520, 60 + line * 56); context.stroke(); }
    const series = [['#d62728', [40, 90, 70, 150, 130, 210]], ['#2ca02c', [60, 70, 120, 110, 180, 190]], ['#ff7f0e', [20, 50, 60, 80, 120, 140]], ['#1f77b4', [100, 95, 105, 90, 100, 110]]];
    context.lineWidth = 4;
    for (const [color, values] of series) {
      context.strokeStyle = color;
      context.beginPath();
      values.forEach((value, index) => { const x = 60 + index * 92; const y = 340 - value * 1.25; if (index) context.lineTo(x, y); else context.moveTo(x, y); });
      context.stroke();
    }
    context.font = '600 18px system-ui, sans-serif';
    ['Revenue', 'Profit', 'Costs', 'Target'].forEach((name, index) => {
      context.fillStyle = series[index][0];
      context.fillRect(550, 80 + index * 40, 22, 22);
      context.fillStyle = '#262626';
      context.fillText(name, 582, 98 + index * 40);
    });
    [['#e53935', 260], ['#fdd835', 300], ['#43a047', 340]].forEach(([color, y]) => { context.fillStyle = color; context.beginPath(); context.arc(640, y, 16, 0, Math.PI * 2); context.fill(); });
    for (let x = 0; x < 720; x += 1) { context.fillStyle = `hsl(${(x / 720) * 360}, 90%, 50%)`; context.fillRect(x, 380, 1, 40); }
    const image = new Image();
    image.onload = () => { source = image; sourceName = 'sample-chart'; render(); };
    image.src = canvas.toDataURL('image/png');
  }

  function save(type) {
    if (!source) return;
    const full = drawScaled(source, 8192);
    simulatedCanvas(full, type).toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${sourceName}-${label(type, severity()).toLowerCase()}.png`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(t('Downloaded!'), 'success');
    }, 'image/png');
  }

  dropEl.addEventListener('click', () => fileEl.click());
  dropEl.addEventListener('dragover', (event) => { event.preventDefault(); dropEl.classList.add('drag-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
  dropEl.addEventListener('drop', (event) => { event.preventDefault(); dropEl.classList.remove('drag-over'); load(event.dataTransfer.files[0]); });
  fileEl.addEventListener('change', () => load(fileEl.files[0]));
  document.addEventListener('paste', (event) => {
    if (event.target instanceof Element && event.target.closest('textarea, input')) return;
    const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
    if (file) load(file);
  });
  sampleBtn.addEventListener('click', sample);
  viewsEl.addEventListener('click', (event) => {
    const button = event.target.closest('.cbs-save');
    if (button) save(button.dataset.type);
  });
  severityEl.addEventListener('input', render);
  typeEl.addEventListener('change', render);
  let timer = 0;
  colorsEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(renderColors, 150); });
  render();
}());
