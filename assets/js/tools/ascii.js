/* Toolkit: assets/js/tools/ascii.js
   Text to code points (decimal, hex, octal, binary), one row per character,
   and a code point back to its character. */
(function initAscii() {
  'use strict';

  const inputEl = document.getElementById('asciiInput');
  const tableWrap = document.getElementById('asciiTableWrap');
  const tableBody = document.getElementById('asciiTableBody');
  const codeInputEl = document.getElementById('asciiCodeInput');
  const baseSelect = document.getElementById('asciiBaseSelect');
  const reverseBtn = document.getElementById('asciiReverseBtn');
  const reverseResult = document.getElementById('asciiReverseResult');
  const reverseChar = document.getElementById('asciiReverseChar');
  if (!inputEl) return;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const ROW_LIMIT = 500;
  // Control characters have no glyph of their own; they are shown as U+0000.
  const INVISIBLE = /^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]$/u;

  function cell(text, className) {
    const td = document.createElement('td');
    td.className = `font-mono ascii-cell${className ? ` ${className}` : ''}`;
    td.textContent = text;
    return td;
  }

  function renderTable(str) {
    const chars = Array.from(str);
    const rows = chars.slice(0, ROW_LIMIT).map((ch) => {
      const code = ch.codePointAt(0);
      const row = document.createElement('tr');
      row.className = 'ascii-row';
      const shown = INVISIBLE.test(ch) ? `U+${code.toString(16).toUpperCase().padStart(4, '0')}` : ch;
      const first = cell(shown, INVISIBLE.test(ch) ? 'ascii-control' : '');
      first.dataset.i18nSkip = '';
      row.append(first, cell(String(code)), cell(`0x${code.toString(16).toUpperCase()}`), cell(`0o${code.toString(8)}`), cell(code.toString(2).padStart(8, '0')));
      return row;
    });
    // Rows are characters (code points), so the note counts them the same way.
    if (chars.length > ROW_LIMIT) {
      const more = document.createElement('td');
      more.className = 'ascii-more';
      more.colSpan = 5;
      more.textContent = t(`… ${chars.length - ROW_LIMIT} more characters not shown`);
      const row = document.createElement('tr');
      row.append(more);
      rows.push(row);
    }
    tableBody.replaceChildren(...rows);
    tableWrap.hidden = false;
  }

  document.getElementById('asciiConvertBtn').addEventListener('click', () => {
    if (!inputEl.value) { tableWrap.hidden = true; showToast('Enter some text first.', 'error'); return; }
    renderTable(inputEl.value);
  });
  inputEl.addEventListener('input', () => {
    if (!tableWrap.hidden) renderTable(inputEl.value);
  });

  // "0x41", "U+0041", "0o101" and "0b1000001" say their own base. In hex, "0b12"
  // is a hex number (b is a hex digit), so 0b only marks binary in other bases.
  const DIGITS = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[\da-f]+$/i };
  function readCode(raw, chosen) {
    let base = chosen;
    let digits = raw.replace(/[\s_]/g, '');
    const prefix = digits.match(/^(0x|u\+|0o|0b)/i);
    if (prefix) {
      const named = { '0x': 16, 'u+': 16, '0o': 8, '0b': 2 }[prefix[1].toLowerCase()];
      if (!(named === 2 && chosen === 16)) {
        base = named;
        digits = digits.slice(prefix[1].length);
      }
    }
    return DIGITS[base].test(digits) ? Number.parseInt(digits, base) : NaN;
  }

  reverseBtn.addEventListener('click', () => {
    reverseResult.hidden = true;
    const raw = codeInputEl.value.trim();
    if (!raw) { showToast('Enter a code point value.', 'error'); return; }
    const code = readCode(raw, Number.parseInt(baseSelect.value, 10));
    if (Number.isNaN(code)) { showToast('Invalid code point value.', 'error'); return; }
    if (code > 0x10ffff) { showToast('Code point out of range.', 'error'); return; }
    reverseChar.textContent = String.fromCodePoint(code);
    reverseResult.hidden = false;
  });
  codeInputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); reverseBtn.click(); }
  });
}());
