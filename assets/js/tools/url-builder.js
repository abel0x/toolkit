/* Toolkit: assets/js/tools/url-builder.js
   A URL from a base, path segments, query parameters and a fragment. A base
   that already has ?query or #fragment keeps them in their place: the path
   goes before the query, new parameters after the old ones. */
(function initUrlBuilder() {
  'use strict';

  const baseUrlEl = document.getElementById('ubBase');
  const pathRows = document.getElementById('ubPathRows');
  const paramRows = document.getElementById('ubParamRows');
  const hashEl = document.getElementById('ubHash');
  const outputEl = document.getElementById('ubOutput');
  if (!baseUrlEl) return;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  function input(className, placeholder, label, value) {
    const node = document.createElement('input');
    node.type = 'text';
    node.className = `form-control font-mono ${className}`;
    node.placeholder = placeholder;
    node.value = value;
    node.setAttribute('aria-label', t(label));
    node.addEventListener('input', assemble);
    return node;
  }

  function addRow(container, fields) {
    const row = document.createElement('div');
    row.className = 'qs-row';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-secondary ix-7f36cc';
    remove.textContent = '✕';
    remove.title = t('Remove');
    remove.setAttribute('aria-label', t('Remove'));
    remove.addEventListener('click', () => { row.remove(); assemble(); });
    row.append(...fields, remove);
    container.append(row);
    assemble();
  }
  const addPathRow = (value = '') => addRow(pathRows, [input('ix-ee3d55', 'segment', 'Path segment', value)]);
  const addParamRow = (key = '', value = '') => addRow(paramRows, [input('ix-ee3d55', 'key', 'URL parameter name', key), input('ix-c2d2e2', 'value', 'URL parameter value', value)]);

  // Percent-encode each path part (spaces, ?, # …) without double-encoding existing %XX escapes.
  function encodeSegment(segment) {
    return segment.split('/').map((part) => {
      let decoded = part;
      try { decoded = decodeURIComponent(part); } catch { /* a lone % is encoded as is */ }
      return encodeURIComponent(decoded);
    }).join('/');
  }

  // The fragment keeps what URLs allow there (/ ? : @ and %XX) and encodes the rest.
  const encodeFragment = (text) => text.replace(/[^\x21-\x7e]|["<>`#]/gu, (char) => encodeURIComponent(char));

  function assemble() {
    const [, rawPath, rawQuery = '', rawHash = ''] = baseUrlEl.value.trim().match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
    let url = rawPath.replace(/\/+$/, '');
    const segments = [...pathRows.querySelectorAll('input')]
      .map((field) => field.value.trim().replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .map(encodeSegment);
    if (segments.length) url += `/${segments.join('/')}`;
    else if (rawPath.endsWith('/')) url = rawPath;
    const params = new URLSearchParams();
    paramRows.querySelectorAll('.qs-row').forEach((row) => {
      const [keyInput, valueInput] = row.querySelectorAll('input');
      if (keyInput.value.trim()) params.append(keyInput.value.trim(), valueInput.value);
    });
    const query = [rawQuery.slice(1), params.toString()].filter(Boolean).join('&');
    if (query) url += `?${query}`;
    const hash = hashEl.value.trim().replace(/^#/, '');
    if (hash) url += `#${encodeFragment(hash)}`;
    else if (rawHash) url += rawHash;
    outputEl.value = url;
  }

  document.getElementById('ubAddPath').addEventListener('click', () => addPathRow());
  document.getElementById('ubAddParam').addEventListener('click', () => addParamRow());
  baseUrlEl.addEventListener('input', assemble);
  hashEl.addEventListener('input', assemble);
  document.getElementById('copyUbBtn').addEventListener('click', () => copyToClipboard(outputEl.value, 'URL'));
  addParamRow('utm_source', 'google');
}());
