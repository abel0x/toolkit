/* Toolkit: assets/js/tools/hash.js
   MD5, SHA-1, SHA-256, SHA-384 and SHA-512 of the text as UTF-8. */
(function initHashGenerator() {
  'use strict';
  const hashInput  = document.getElementById('hashInput');
  const hashGenBtn = document.getElementById('hashGenBtn');
  const hashResults = document.getElementById('hashResults');

  if (!hashGenBtn) return;

  // MD5 is not in Web Crypto; md5.js computes it. MD5 and SHA-1 are broken
  // for security and are offered only to match existing checksums.
  const ALGORITHMS = [
    { label: 'MD5', copy: 'Copy MD5 hash',     algo: 'MD5',     legacy: true, warning: 'MD5 is broken for security. Use it only to compare checksums.' },
    { label: 'SHA-1', copy: 'Copy SHA-1 hash',   algo: 'SHA-1',   legacy: true, warning: 'SHA-1 is cryptographically broken. Use for legacy compatibility only.' },
    { label: 'SHA-256', copy: 'Copy SHA-256 hash', algo: 'SHA-256',  legacy: false },
    { label: 'SHA-384', copy: 'Copy SHA-384 hash', algo: 'SHA-384',  legacy: false },
    { label: 'SHA-512', copy: 'Copy SHA-512 hash', algo: 'SHA-512',  legacy: false },
  ];

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function copyIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [name, value] of Object.entries({ width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' })) svg.setAttribute(name, value);
    const rect = document.createElementNS(ns, 'rect');
    for (const [name, value] of Object.entries({ x: 9, y: 9, width: 13, height: 13, rx: 2 })) rect.setAttribute(name, value);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
    svg.append(rect, path);
    return svg;
  }

  // Empty text is valid input: it has a hash of its own (SHA-256 e3b0c442...).
  async function generateHashes() {
    const text = hashInput.value;
    hashResults.replaceChildren(element('p', 'hash-status', t('Generating…')));
    const data = new TextEncoder().encode(text);

    const results = await Promise.all(ALGORITHMS.map(async ({ label, copy, algo, legacy, warning }) => {
      try {
        const hash = algo === 'MD5' ? window.ToolkitMD5.hex(data) : bufferToHex(await crypto.subtle.digest(algo, data));
        return { label, copy, hash, legacy, warning, error: null };
      } catch (err) {
        return { label, copy, hash: null, legacy, warning, error: err.message };
      }
    }));

    const cards = results.map(({ label, copy, hash, legacy, warning, error }) => {
      const card = element('div', 'hash-card');
      const header = element('div', 'hash-card-header');
      const algoEl = element('span', 'hash-algo');
      algoEl.append(element('span', 'hash-algo-badge', label));
      if (legacy) {
        const note = element('span', 'hash-legacy-note', t('⚠ Legacy'));
        note.title = t(warning);
        algoEl.append(note);
      }
      const copyBtn = element('button', 'icon-btn hash-copy-btn');
      copyBtn.type = 'button';
      copyBtn.setAttribute('aria-label', t(copy));
      copyBtn.title = t('Copy hash');
      copyBtn.append(copyIcon());
      header.append(algoEl, copyBtn);
      card.append(header, error ? element('span', 'error-msg', error) : element('code', 'hash-value', hash));
      if (!error) copyBtn.addEventListener('click', () => copyToClipboard(hash, label + ' hash'));
      else copyBtn.disabled = true;
      return card;
    });
    const status = text ? [] : [element('p', 'hash-status', t('The input is empty: these are the hashes of empty text.'))];
    hashResults.replaceChildren(...status, ...cards);
  }

  hashGenBtn.addEventListener('click', generateHashes);

  // Also trigger on Ctrl+Enter inside textarea
  hashInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); generateHashes(); }
  });
})();
