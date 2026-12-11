/* Toolkit: assets/js/tools/random-color.js
   Random colours inside chosen hue, saturation and lightness ranges, shown
   as swatches in HEX, RGB or HSL. Ranges are held to 0-360 and 0-100, and
   a minimum above its maximum is swapped. */
(function initRandomColor() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const generateBtn = field('rc-generate-btn');
  const gridEl = field('rc-grid');
  if (!generateBtn || !gridEl) return;

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const FORMATS = ['rc-fmt-hex', 'rc-fmt-rgb', 'rc-fmt-hsl'];
  let currentFormat = 'hex';
  let lastColors = [];

  function hslToRgb(h, s, l) {
    const sat = s / 100;
    const light = l / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = sat * Math.min(light, 1 - light);
    const f = (n) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)].map((value) => Math.round(value * 255));
  }

  const rgbToHex = (rgb) => `#${rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;

  function formatColor({ h, s, l }) {
    if (currentFormat === 'hsl') return `hsl(${h}, ${s}%, ${l}%)`;
    const rgb = hslToRgb(h, s, l);
    if (currentFormat === 'rgb') return `rgb(${rgb.join(', ')})`;
    return rgbToHex(rgb).toUpperCase();
  }

  // [low, high] from two fields, each a whole number within [floor, ceiling].
  function range(minId, maxId, floor, ceiling, fallback) {
    const read = (id, value) => {
      const number = Number.parseInt(field(id).value, 10);
      const clamped = Number.isNaN(number) ? value : Math.min(ceiling, Math.max(floor, number));
      field(id).value = String(clamped);
      return clamped;
    };
    const low = read(minId, fallback[0]);
    const high = read(maxId, fallback[1]);
    return low <= high ? [low, high] : [high, low];
  }

  const pickIn = ([low, high]) => low + secureRandInt(high - low + 1);

  function generate() {
    const typed = Number.parseInt(field('rc-count').value, 10);
    const count = Number.isNaN(typed) ? 5 : Math.min(100, Math.max(1, typed));
    // Hue 360 is the same colour as 0, so the top of the hue range stops at 359.
    const hue = range('rc-hmin', 'rc-hmax', 0, 360, [0, 360]).map((value) => Math.min(value, 359));
    const saturation = range('rc-smin', 'rc-smax', 0, 100, [50, 100]);
    const lightness = range('rc-lmin', 'rc-lmax', 0, 100, [30, 70]);
    lastColors = Array.from({ length: count }, () => ({ h: pickIn(hue), s: pickIn(saturation), l: pickIn(lightness) }));
    renderGrid();
  }

  // Black or white, whichever reads better on the swatch (WCAG contrast).
  function darkText(rgb) {
    const [r, g, b] = rgb.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05);
  }

  function renderGrid() {
    gridEl.replaceChildren(...lastColors.map((color) => {
      const code = formatColor(color);
      const rgb = hslToRgb(color.h, color.s, color.l);
      const swatch = document.createElement('div');
      swatch.className = 'rc-swatch';
      swatch.style.backgroundColor = rgbToHex(rgb);
      const label = document.createElement('span');
      label.className = `rc-swatch__code ${darkText(rgb) ? 'rc-swatch__code--dark' : 'rc-swatch__code--light'}`;
      label.dataset.i18nSkip = '';
      label.textContent = code;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = t('Copy');
      button.addEventListener('click', () => copyToClipboard(code, 'Color'));
      swatch.append(label, button);
      return swatch;
    }));
  }

  FORMATS.forEach((id) => {
    const button = field(id);
    button?.addEventListener('click', () => {
      currentFormat = button.dataset.fmt;
      FORMATS.forEach((other) => {
        field(other)?.classList.toggle('btn-primary', other === id);
        field(other)?.classList.toggle('btn-secondary', other !== id);
      });
      renderGrid();
    });
  });

  generateBtn.addEventListener('click', generate);
  field('rc-copy-all-btn')?.addEventListener('click', () => copyToClipboard(lastColors.map(formatColor).join('\n'), 'Colors'));
  window.addEventListener('toolkit:languagechange', renderGrid);

  generate();
}());
