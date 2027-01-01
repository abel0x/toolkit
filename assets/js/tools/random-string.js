/* Toolkit: assets/js/tools/random-string.js
   Random strings from chosen character groups or a custom set, drawn with
   the browser's cryptographic generator. A custom set is split into whole
   characters (emoji and accented letters stay in one piece), each counted once. */
(function initRandomString() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const generateBtn = field('rs-generate-btn');
  const lengthEl = field('rs-length');
  const lengthDisp = field('rs-length-display');
  const countEl = field('rs-count');
  const outputEl = field('rs-output');
  if (!generateBtn) return;

  const GROUPS = {
    'rs-upper': 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    'rs-lower': 'abcdefghijklmnopqrstuvwxyz',
    'rs-numbers': '0123456789',
    'rs-symbols': '!@#$%^&*()-_=+[]{}|;:,.<>?/~`'
  };
  const MAX_COUNT = 100;

  // Whole user-perceived characters, without repeats.
  function characters(text) {
    const pieces = typeof Intl !== 'undefined' && Intl.Segmenter
      ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
      : Array.from(text);
    return [...new Set(pieces)];
  }

  function showLength() {
    lengthDisp.textContent = lengthEl.value;
  }
  if (lengthEl && lengthDisp) {
    lengthEl.addEventListener('input', showLength);
    showLength();
  }

  generateBtn.addEventListener('click', () => {
    outputEl.value = '';
    const length = Number.parseInt(lengthEl ? lengthEl.value : '16', 10) || 16;
    // The field allows 1-100; typed values outside it are brought back in.
    const typed = Number.parseInt(countEl ? countEl.value : '1', 10);
    const count = Math.min(MAX_COUNT, Math.max(1, Number.isNaN(typed) ? 1 : typed));
    if (countEl && String(count) !== countEl.value.trim()) countEl.value = String(count);

    const custom = field('rs-custom');
    const pool = custom && custom.value.trim()
      ? characters(custom.value)
      : characters(Object.keys(GROUPS).filter((id) => field(id).checked).map((id) => GROUPS[id]).join(''));

    if (!pool.length) {
      showToast('Select at least one charset', 'error');
      return;
    }

    const lines = [];
    for (let line = 0; line < count; line += 1) {
      let text = '';
      for (let index = 0; index < length; index += 1) text += pool[secureRandInt(pool.length)];
      lines.push(text);
    }
    outputEl.value = lines.join('\n');
    showToast(`Generated ${count} string(s)`);
  });

  field('rs-copy-btn')?.addEventListener('click', () => copyToClipboard(outputEl.value, 'Strings'));
}());
