/* Toolkit: assets/js/tools/line-numbers.js
   Adds line numbers from any start (0 included) or removes them again. */
(function initLineNumbers() {
  'use strict';

  const applyBtn = document.getElementById('ln-apply-btn');
  const inputEl = document.getElementById('ln-input');
  const outputEl = document.getElementById('ln-output');
  const startEl = document.getElementById('ln-start');
  const sepEl = document.getElementById('ln-sep');
  if (!applyBtn) return;

  const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  applyBtn.addEventListener('click', () => {
    const lines = inputEl.value.split('\n');
    const mode = (document.querySelector('input[name="ln-mode"]:checked') || {}).value || 'add';
    const sep = sepEl.value;
    if (mode === 'add') {
      const parsed = Number.parseInt(startEl.value, 10);
      const start = Number.isSafeInteger(parsed) ? parsed : 1;
      outputEl.value = lines.map((line, index) => `${start + index}${sep}${line}`).join('\n');
      showToast('Line numbers added');
      return;
    }
    // The number with the chosen separator, else a number followed by ". ", ") ",
    // ": ", "| " or spaces; "2024-01-05" and "3.14" are left alone.
    const withSep = sep ? new RegExp(`^[ \\t]*\\d+${escapeRegex(sep)}`) : null;
    const generic = /^[ \t]*\d+(?:[.):|\]]?[ \t]+|[.):|\]]$)/;
    outputEl.value = lines.map((line) => (withSep && withSep.test(line) ? line.replace(withSep, '') : line.replace(generic, ''))).join('\n');
    showToast('Line numbers removed');
  });

  const copyBtn = document.getElementById('ln-copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', () => copyToClipboard(outputEl.value, 'Text'));
}());
