/* Toolkit: assets/js/tools/text-cleaner.js
   Trims lines, drops blank lines, normalises line endings, collapses spaces
   and removes invisible control characters. Letters of every script, emoji
   and tabs are text and stay. */
(function initTextCleaner() {
  'use strict';

  const cleanBtn = document.getElementById('tc-clean-btn');
  const inputEl = document.getElementById('tc-input');
  const outputEl = document.getElementById('tc-output');
  if (!cleanBtn) return;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const checked = (id) => document.getElementById(id).checked;

  // Control and format characters (NUL, ESC, zero-width space, BOM, soft hyphen,
  // bidi marks, lone surrogates), except tab and line breaks, and the zero-width
  // joiners that emoji sequences and Persian or Indic text need.
  const INVISIBLE = /(?![\t\n\r‌‍])[\p{Cc}\p{Cf}\p{Cs}]/gu;

  cleanBtn.addEventListener('click', () => {
    let text = inputEl.value;
    const stats = [];
    if (checked('tc-crlf')) {
      text = text.replace(/\r\n?/g, '\n');
      stats.push(t('CRLF normalized'));
    }
    if (checked('tc-special')) {
      text = text.replace(INVISIBLE, '');
      stats.push(t('special chars removed'));
    }
    if (checked('tc-trim')) {
      text = text.split('\n').map((line) => line.trim()).join('\n');
      stats.push(t('lines trimmed'));
    }
    if (checked('tc-blank')) {
      const lines = text.split('\n');
      const kept = lines.filter((line) => line.trim() !== '');
      text = kept.join('\n');
      stats.push(t(`${lines.length - kept.length} blank line(s) removed`));
    }
    if (checked('tc-spaces')) {
      text = text.replace(/[ \t]+/g, ' ');
      stats.push(t('extra spaces collapsed'));
    }
    outputEl.value = text;
    showToast(stats.length ? stats.join(', ') : t('No options selected'));
  });

  const copyBtn = document.getElementById('tc-copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', () => copyToClipboard(outputEl.value, 'Cleaned text'));
}());
