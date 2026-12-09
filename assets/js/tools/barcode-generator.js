/* Toolkit: assets/js/tools/barcode-generator.js
   One-dimensional barcodes drawn as SVG and PNG: EAN-13, UPC-A, EAN-8,
   Code 128 and Code 39. Every symbol is laid out in modules (the narrowest
   bar) and only then scaled, so the SVG, the PNG and the preview have the
   same bars. Code 128 picks the shortest mix of its A, B and C code sets. */
(function initBarcodeGenerator() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  class BarcodeError extends Error {}

  /* EAN and UPC */

  const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const EAN_R = EAN_L.map((code) => [...code].map((bit) => (bit === '0' ? '1' : '0')).join(''));
  const EAN_G = EAN_R.map((code) => [...code].reverse().join(''));
  // The first digit of an EAN-13 is not drawn: it picks L or G for each of the next six.
  const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

  // Weights 3 and 1 from the right, the rule EAN-13, UPC-A and EAN-8 share.
  function eanCheck(digits) {
    let sum = 0;
    [...digits].reverse().forEach((digit, index) => { sum += Number(digit) * (index % 2 === 0 ? 3 : 1); });
    return String((10 - (sum % 10)) % 10);
  }

  function eanDigits(text, name, length) {
    const digits = text.replace(/[\s-]/g, '');
    if (!/^\d*$/.test(digits)) throw new BarcodeError(`${name} holds digits only.`);
    if (digits.length !== length - 1 && digits.length !== length) throw new BarcodeError(`${name} needs ${length - 1} digits, or ${length} with the check digit.`);
    const check = eanCheck(digits.slice(0, length - 1));
    if (digits.length === length && digits[length - 1] !== check) throw new BarcodeError(`The check digit should be ${check}, not ${digits[length - 1]}.`);
    return { digits: digits.slice(0, length - 1) + check, added: digits.length === length - 1 ? check : null };
  }

  // Bars from a string of 0 and 1, as [start, width] runs in modules.
  function runs(bits, offset, guard, into) {
    let index = 0;
    while (index < bits.length) {
      if (bits[index] === '1') {
        let end = index;
        while (bits[end] === '1') end += 1;
        into.push({ x: offset + index, w: end - index, guard });
        index = end;
      } else index += 1;
    }
  }

  function ean13(text, upc) {
    const name = upc ? 'UPC-A' : 'EAN-13';
    const { digits: full, added } = upc ? eanDigits(text, name, 12) : eanDigits(text, name, 13);
    const digits = upc ? `0${full}` : full;
    const left = upc ? 9 : 11;
    const bars = [];
    runs('101', left, true, bars);
    for (let index = 0; index < 6; index += 1) {
      const digit = Number(digits[index + 1]);
      const code = EAN_PARITY[Number(digits[0])][index] === 'L' ? EAN_L[digit] : EAN_G[digit];
      // UPC-A draws its first and last digits as tall as the guards.
      runs(code, left + 3 + index * 7, upc && index === 0, bars);
    }
    runs('01010', left + 45, true, bars);
    for (let index = 0; index < 6; index += 1) runs(EAN_R[Number(digits[index + 7])], left + 50 + index * 7, upc && index === 5, bars);
    runs('101', left + 92, true, bars);
    const texts = upc
      ? [{ x: left - 1, text: full[0], anchor: 'end', small: true }, { x: left + 3 + 7 + 17.5, text: full.slice(1, 6) },
        { x: left + 50 + 17.5, text: full.slice(6, 11) }, { x: left + 96, text: full[11], anchor: 'start', small: true }]
      : [{ x: left - 1, text: digits[0], anchor: 'end' }, { x: left + 3 + 21, text: digits.slice(1, 7) }, { x: left + 50 + 21, text: digits.slice(7) }];
    return { bars, width: left + 95 + (upc ? 9 : 7), texts, guards: true, value: full, added, symbols: 95 };
  }

  function ean8(text) {
    const { digits, added } = eanDigits(text, 'EAN-8', 8);
    const left = 7;
    const bars = [];
    runs('101', left, true, bars);
    for (let index = 0; index < 4; index += 1) runs(EAN_L[Number(digits[index])], left + 3 + index * 7, false, bars);
    runs('01010', left + 31, true, bars);
    for (let index = 0; index < 4; index += 1) runs(EAN_R[Number(digits[index + 4])], left + 36 + index * 7, false, bars);
    runs('101', left + 64, true, bars);
    return { bars, width: left + 67 + 7, texts: [{ x: left + 3 + 14, text: digits.slice(0, 4) }, { x: left + 36 + 14, text: digits.slice(4) }],
      guards: true, value: digits, added, symbols: 67 };
  }

  /* Code 128 */

  // Bar and space widths of values 0 to 105, then the stop pattern.
  const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
    + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 '
    + '132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 '
    + '312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 '
    + '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 '
    + '411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
  const START = { A: 103, B: 104, C: 105 };
  const SWITCH = { A: { B: 100, C: 99 }, B: { A: 101, C: 99 }, C: { A: 101, B: 100 } };
  const inA = (code) => code < 96;
  const inB = (code) => code >= 32 && code < 128;
  const isDigit = (code) => code >= 48 && code <= 57;

  // The fewest symbols for the text: a small dynamic programme over the
  // position and the code set in use, where changing set costs one symbol.
  function code128Values(text) {
    const codes = [...text].map((char) => char.codePointAt(0));
    const bad = codes.findIndex((code) => code > 127);
    if (bad !== -1) throw new BarcodeError(`Code 128 holds ASCII characters only; ${String.fromCodePoint(codes[bad])} is not one.`);
    const sets = ['A', 'B', 'C'];
    const size = codes.length;
    const cost = Array.from({ length: size + 1 }, () => ({ A: Infinity, B: Infinity, C: Infinity }));
    const step = Array.from({ length: size + 1 }, () => ({}));
    cost[size] = { A: 0, B: 0, C: 0 };
    for (let index = size - 1; index >= 0; index -= 1) {
      const direct = {
        A: inA(codes[index]) ? 1 + cost[index + 1].A : Infinity,
        B: inB(codes[index]) ? 1 + cost[index + 1].B : Infinity,
        C: index + 1 < size && isDigit(codes[index]) && isDigit(codes[index + 1]) ? 1 + cost[index + 2].C : Infinity
      };
      for (const set of sets) {
        let best = direct[set];
        let move = { set, encode: true };
        for (const other of sets) {
          if (other !== set && 1 + direct[other] < best) { best = 1 + direct[other]; move = { set: other, encode: true, switched: true }; }
        }
        cost[index][set] = best;
        step[index][set] = move;
      }
    }
    // On a tie the barcode starts in B, the set most scanners and readers expect.
    let set = ['B', 'C', 'A'].reduce((best, candidate) => {
      const direct = { A: inA(codes[0]), B: inB(codes[0]), C: size > 1 && isDigit(codes[0]) && isDigit(codes[1]) };
      const total = direct[candidate] ? cost[0][candidate] : Infinity;
      return total < best.total ? { set: candidate, total } : best;
    }, { set: 'B', total: Infinity }).set;
    if (!size) set = 'B';
    const values = [START[set]];
    let index = 0;
    while (index < size) {
      const move = step[index][set];
      if (move.switched) { values.push(SWITCH[set][move.set]); set = move.set; }
      if (set === 'C') { values.push(Number(text.slice(index, index + 2))); index += 2; } else {
        const code = codes[index];
        values.push(set === 'A' ? (code < 32 ? code + 64 : code - 32) : code - 32);
        index += 1;
      }
    }
    const check = values.reduce((sum, value, position) => sum + value * Math.max(position, 1), 0) % 103;
    return [...values, check, 106];
  }

  function code128(text) {
    if (!text) throw new BarcodeError('Type the text for the barcode.');
    const values = code128Values(text);
    const bars = [];
    let x = 10;
    for (const value of values) {
      [...C128[value]].forEach((width, index) => {
        if (index % 2 === 0) bars.push({ x, w: Number(width) });
        x += Number(width);
      });
    }
    const shown = [...text].map((char) => (char.codePointAt(0) < 32 || char.codePointAt(0) === 127 ? ' ' : char)).join('');
    return { bars, width: x + 10, texts: [{ x: (x + 10) / 2, text: shown }], value: text, symbols: values.length, sets: values };
  }

  /* Code 39 */

  const C39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
  const C39 = ('nnnwwnwnn wnnwnnnnw nnwwnnnnw wnwwnnnnn nnnwwnnnw wnnwwnnnn nnwwwnnnn nnnwnnwnw wnnwnnwnn nnwwnnwnn wnnnnwnnw nnwnnwnnw '
    + 'wnwnnwnnn nnnnwwnnw wnnnwwnnn nnwnwwnnn nnnnnwwnw wnnnnwwnn nnwnnwwnn nnnnwwwnn wnnnnnnww nnwnnnnww wnwnnnnwn nnnnwnnww '
    + 'wnnnwnnwn nnwnwnnwn nnnnnnwww wnnnnnwwn nnwnnnwwn nnnnwnwwn wwnnnnnnw nwwnnnnnw wwwnnnnnn nwnnwnnnw wwnnwnnnn nwwnwnnnn '
    + 'nwnnnnwnw wwnnnnwnn nwwnnnwnn nwnwnwnnn nwnwnnnwn nwnnnwnwn nnnwnwnwn').split(' ');
  const C39_STAR = 'nwnnwnwnn';

  function code39(text, withCheck) {
    if (!text) throw new BarcodeError('Type the text for the barcode.');
    const upper = text.toUpperCase();
    const bad = [...upper].find((char) => !C39_CHARS.includes(char));
    if (bad !== undefined) throw new BarcodeError(`Code 39 cannot hold “${bad}”; it has 0 to 9, A to Z, space and - . $ / + %.`);
    const check = withCheck ? C39_CHARS[[...upper].reduce((sum, char) => sum + C39_CHARS.indexOf(char), 0) % 43] : '';
    const patterns = [C39_STAR, ...[...upper + check].map((char) => C39[C39_CHARS.indexOf(char)]), C39_STAR];
    const bars = [];
    let x = 10;
    patterns.forEach((pattern, number) => {
      [...pattern].forEach((element, index) => {
        const width = element === 'w' ? 3 : 1;
        if (index % 2 === 0) bars.push({ x, w: width });
        x += width;
      });
      if (number < patterns.length - 1) x += 1;
    });
    return { bars, width: x + 10, texts: [{ x: (x + 10) / 2, text: upper }], value: upper, added: check || null,
      uppercased: upper !== text, symbols: patterns.length };
  }

  const TYPES = {
    code128: { name: 'Code 128', make: (text) => code128(text) },
    ean13: { name: 'EAN-13', make: (text) => ean13(text, false) },
    upca: { name: 'UPC-A', make: (text) => ean13(text, true) },
    ean8: { name: 'EAN-8', make: (text) => ean8(text) },
    code39: { name: 'Code 39', make: (text, options) => code39(text, options.check) }
  };

  function encode(type, text, options = {}) {
    if (!TYPES[type]) throw new BarcodeError('Unknown barcode type.');
    return TYPES[type].make(text, options);
  }

  /* Drawing */

  const FONT = "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'DejaVu Sans Mono', monospace";

  // Pixel geometry shared by the SVG and the PNG.
  function geometry(symbol, { module = 2, height = 80, text = true } = {}) {
    const longest = Math.max(...symbol.texts.map((item) => item.text.length), 1);
    // Digits under an EAN half sit in 42 modules; other text spans the symbol.
    const room = symbol.guards ? (symbol.texts.length === 2 ? 28 : 42) : symbol.width - 20;
    const font = Math.max(8, Math.min(module * 9, Math.floor((room * module) / (longest * 0.62))));
    const top = module * 4;
    const textBand = text ? Math.round(font * 1.25) : 0;
    return { module, top, height, font, text, textBand, total: top + height + textBand + module * 3, width: symbol.width * module };
  }

  function barHeight(symbol, geo, bar) {
    return geo.height + (symbol.guards && geo.text && bar.guard ? Math.round(geo.font * 0.55) : 0);
  }

  function toSvg(symbol, options = {}) {
    const geo = geometry(symbol, options);
    const path = symbol.bars.map((bar) => `M${bar.x * geo.module} ${geo.top}h${bar.w * geo.module}v${barHeight(symbol, geo, bar)}h-${bar.w * geo.module}z`).join('');
    const escapeXml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const texts = geo.text ? symbol.texts.map((item) => {
      const size = item.small ? Math.round(geo.font * 0.8) : geo.font;
      return `<text x="${+(item.x * geo.module).toFixed(2)}" y="${geo.top + geo.height + Math.round(geo.font * 1.05)}" font-size="${size}" text-anchor="${item.anchor || 'middle'}" xml:space="preserve">${escapeXml(item.text)}</text>`;
    }).join('') : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${geo.width}" height="${geo.total}" viewBox="0 0 ${geo.width} ${geo.total}">`
      + `<rect width="100%" height="100%" fill="#ffffff"/><path d="${path}" fill="#000000" shape-rendering="crispEdges"/>`
      + (texts ? `<g font-family="${FONT.replace(/"/g, "'")}" fill="#000000">${texts}</g>` : '') + '</svg>';
  }

  function toCanvas(symbol, options = {}, canvas = document.createElement('canvas')) {
    const geo = geometry(symbol, options);
    canvas.width = geo.width;
    canvas.height = geo.total;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000000';
    for (const bar of symbol.bars) context.fillRect(bar.x * geo.module, geo.top, bar.w * geo.module, barHeight(symbol, geo, bar));
    if (geo.text) {
      context.textBaseline = 'alphabetic';
      for (const item of symbol.texts) {
        context.font = `${item.small ? Math.round(geo.font * 0.8) : geo.font}px ${FONT}`;
        context.textAlign = item.anchor === 'end' ? 'right' : item.anchor === 'start' ? 'left' : 'center';
        context.fillText(item.text, item.x * geo.module, geo.top + geo.height + Math.round(geo.font * 1.05));
      }
    }
    return canvas;
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const typeEl = field('bcType');
  const dataEl = field('bcData');
  const moduleEl = field('bcModule');
  const moduleValue = field('bcModuleVal');
  const heightEl = field('bcHeight');
  const heightValue = field('bcHeightVal');
  const textEl = field('bcText');
  const checkEl = field('bcCheck');
  const checkRow = field('bcCheckRow');
  const previewEl = field('bcPreview');
  const errorEl = field('bcError');
  const notesEl = field('bcNotes');
  const statsEl = field('bcStats');
  const pngBtn = field('bcPng');
  const svgBtn = field('bcSvg');

  window.ToolkitBarcode = Object.freeze({ encode, toSvg, eanCheck, code128Values, TYPES });
  if (!dataEl || !previewEl) return;

  const HINTS = {
    code128: 'Letters, digits and symbols (ASCII)', ean13: '12 digits, the check digit is added',
    upca: '11 digits, the check digit is added', ean8: '7 digits, the check digit is added', code39: 'A to Z, 0 to 9, space and - . $ / + %'
  };
  let current = null;

  function options() {
    return { module: Number(moduleEl.value), height: Number(heightEl.value), text: textEl.checked, check: checkEl.checked };
  }

  function render() {
    const type = typeEl.value;
    moduleValue.textContent = `${moduleEl.value} px`;
    heightValue.textContent = `${heightEl.value} px`;
    checkRow.hidden = type !== 'code39';
    dataEl.placeholder = t(HINTS[type]);
    errorEl.hidden = true;
    notesEl.replaceChildren();
    notesEl.hidden = true;
    statsEl.textContent = '';
    current = null;
    pngBtn.disabled = true;
    svgBtn.disabled = true;
    previewEl.replaceChildren();
    if (!dataEl.value) { previewEl.dataset.state = 'empty'; return; }
    try {
      const symbol = encode(type, dataEl.value, options());
      const svg = toSvg(symbol, options());
      const holder = document.createElement('div');
      holder.className = 'bc-image';
      holder.setAttribute('role', 'img');
      holder.setAttribute('aria-label', `${TYPES[type].name}: ${symbol.value}`);
      holder.innerHTML = svg;
      previewEl.append(holder);
      previewEl.dataset.state = 'ready';
      current = { type, symbol, svg };
      pngBtn.disabled = false;
      svgBtn.disabled = false;
      const geo = geometry(symbol, options());
      statsEl.textContent = t(`${symbol.width} modules, ${geo.width} × ${geo.total} px`);
      const notes = [];
      if (symbol.added && type !== 'code39') notes.push(`The check digit ${symbol.added} was added.`);
      if (symbol.added && type === 'code39') notes.push(`The check character ${symbol.added} was added.`);
      if (symbol.uppercased) notes.push('Code 39 has no lowercase letters, so the text is in capitals.');
      if (type === 'code128' && /[\x00-\x1f\x7f]/.test(dataEl.value)) notes.push('Control characters are encoded but shown as spaces under the bars.');
      for (const note of notes) {
        const item = document.createElement('li');
        item.textContent = t(note);
        notesEl.append(item);
      }
      notesEl.hidden = !notes.length;
    } catch (error) {
      if (!(error instanceof BarcodeError)) throw error;
      previewEl.dataset.state = 'error';
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  }

  function fileName(extension) {
    const value = current.symbol.value.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'barcode';
    return `${current.type === 'code128' ? 'code128' : current.type}-${value}.${extension}`;
  }

  function save(blob, extension) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName(extension);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t('Downloaded!'), 'success');
  }

  pngBtn.addEventListener('click', () => {
    if (!current) return;
    toCanvas(current.symbol, options()).toBlob((blob) => blob && save(blob, 'png'), 'image/png');
  });
  svgBtn.addEventListener('click', () => {
    if (current) save(new Blob([current.svg], { type: 'image/svg+xml' }), 'svg');
  });
  let timer = 0;
  dataEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  for (const element of [typeEl, moduleEl, heightEl, textEl, checkEl]) {
    element.addEventListener('input', render);
    element.addEventListener('change', render);
  }
  render();
}());
