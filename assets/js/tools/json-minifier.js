/* Toolkit: assets/js/tools/json-minifier.js
   JSON without its spaces and line breaks. Numbers keep their digits and keys
   their order (core/json-exact.js); with "allow comments", JSONC comments and
   trailing commas are removed first, never inside a string. */
(function initJsonMinifier() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const inputEl = field('jmin-input');
  const outputEl = field('jmin-output');
  const savingsEl = field('jmin-savings');
  const commentsEl = field('jmin-comments');
  const asciiEl = field('jmin-ascii');
  if (!inputEl) return;

  /* JSONC, as tsconfig.json and VS Code settings are written: // and
     /* *\/ comments go, and so does a comma whose next character (after
     spaces and comments) is ] or }. Strings are copied as they are. */
  function stripJsonc(text) {
    let out = '';
    let index = 0;
    let comma = -1; // where in `out` the last comma outside a string went
    while (index < text.length) {
      const character = text[index];
      if (character === '"') {
        const start = index++;
        while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1;
        index += 1;
        out += text.slice(start, index);
        comma = -1;
      } else if (text.startsWith('//', index)) {
        while (index < text.length && text[index] !== '\n') index += 1;
      } else if (text.startsWith('/*', index)) {
        const end = text.indexOf('*/', index + 2);
        index = end === -1 ? text.length : end + 2;
        out += ' ';
      } else {
        if ((character === ']' || character === '}') && comma !== -1) out = out.slice(0, comma) + out.slice(comma + 1);
        if (character === ',') comma = out.length;
        else if (!/\s/.test(character)) comma = -1;
        out += character;
        index += 1;
      }
    }
    return out;
  }

  const escapeNonAscii = (json) => json.replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

  function minify() {
    const raw = inputEl.value.trim();
    if (!raw) { showToast('Please enter JSON to minify.', 'error'); return; }
    try {
      const parsed = window.ToolkitJsonExact.parse(commentsEl && commentsEl.checked ? stripJsonc(raw) : raw);
      let minified = window.ToolkitJsonExact.stringify(parsed);
      if (asciiEl && asciiEl.checked) minified = escapeNonAscii(minified);
      outputEl.value = minified;
      const origBytes = new TextEncoder().encode(raw).length;
      const minBytes = new TextEncoder().encode(minified).length;
      const saved = origBytes - minBytes;
      const pct = origBytes > 0 ? ((saved / origBytes) * 100).toFixed(1) : 0;
      savingsEl.textContent = `${formatBytes(origBytes)} → ${formatBytes(minBytes)} · saved ${formatBytes(saved)} (${pct}%)`;
      savingsEl.hidden = false;
      showToast('JSON minified!', 'success');
    } catch (e) {
      outputEl.value = '';
      savingsEl.hidden = true;
      showToast('Invalid JSON: ' + e.message, 'error');
    }
  }

  field('jmin-btn').addEventListener('click', minify);
  field('jmin-copy').addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, 'Minified JSON');
    else showToast('Nothing to copy.', 'error');
  });
  inputEl.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); minify(); } });
}());
