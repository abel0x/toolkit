/* Toolkit: assets/js/tools/query-string.js
   Reads a query string (or the query of a pasted URL) into a table and JSON,
   and builds one from key and value rows. */
(function initQueryString() {
  'use strict';

  const tabs = document.querySelectorAll('[data-qs-tab]');
  const panels = document.querySelectorAll('[data-qs-panel]');
  const parseInput = document.getElementById('qsParseInput');
  const parseTable = document.getElementById('qsParseTable');
  const parseJsonBtn = document.getElementById('qsParseJson');
  const buildRows = document.getElementById('qsBuildRows');
  const buildOutput = document.getElementById('qsBuildOutput');
  const addRowBtn = document.getElementById('qsAddRow');
  if (!parseInput) return;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function switchTab(name) {
    tabs.forEach((tab) => tab.classList.toggle('btn-primary', tab.dataset.qsTab === name));
    panels.forEach((panel) => { panel.hidden = panel.dataset.qsPanel !== name; });
  }
  tabs.forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.qsTab)));
  switchTab('parse');

  // "https://x.com/p?a=1#top", "/p?a=1", "?a=1" and "a=1" all give a=1.
  function queryOf(raw) {
    let text = raw.trim();
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
      try { return new URL(text).search; } catch { /* read as text below */ }
    }
    const hash = text.indexOf('#');
    if (hash !== -1) text = text.slice(0, hash);
    const question = text.indexOf('?');
    if (question !== -1) return text.slice(question);
    return text.includes('=') || !/[/\s]/.test(text) ? `?${text}` : '';
  }

  let params = [];
  function parseQs() {
    const raw = parseInput.value.trim();
    params = raw ? [...new URLSearchParams(queryOf(raw)).entries()] : [];
    if (!raw) { parseTable.replaceChildren(); return; }
    if (!params.length) { parseTable.replaceChildren(element('p', 'ix-45f28c', t('No parameters found.'))); return; }
    const table = element('table', 'ix-c2b3a0');
    const head = element('tr');
    head.append(element('th', 'ix-adfc2e', '#'), element('th', 'ix-45805d', t('Key')), element('th', 'ix-45805d', t('Value')));
    const thead = element('thead');
    thead.append(head);
    const tbody = element('tbody');
    params.forEach(([key, value], index) => {
      const row = element('tr');
      const keyCell = element('td', 'font-mono ix-983f3e', key);
      const valueCell = element('td', 'font-mono ix-8102c2', value);
      keyCell.dataset.i18nSkip = '';
      valueCell.dataset.i18nSkip = '';
      row.append(element('td', 'ix-7a19e8', String(index + 1)), keyCell, valueCell);
      tbody.append(row);
    });
    table.append(thead, tbody);
    parseTable.replaceChildren(table);
  }
  parseInput.addEventListener('input', parseQs);

  // A key that appears more than once (tag=a&tag=b) becomes a list in the JSON.
  if (parseJsonBtn) {
    parseJsonBtn.addEventListener('click', () => {
      if (!params.length) { showToast('Nothing to copy.', 'error'); return; }
      const out = Object.create(null);
      for (const [key, value] of params) {
        if (!Object.hasOwn(out, key)) out[key] = value;
        else if (Array.isArray(out[key])) out[key].push(value);
        else out[key] = [out[key], value];
      }
      copyToClipboard(JSON.stringify(out, null, 2), 'JSON');
    });
  }

  function buildQs() {
    const query = new URLSearchParams();
    buildRows.querySelectorAll('.qs-row').forEach((row) => {
      const [keyInput, valueInput] = row.querySelectorAll('input');
      if (keyInput.value.trim()) query.append(keyInput.value.trim(), valueInput.value);
    });
    const text = query.toString();
    buildOutput.value = text ? `?${text}` : '';
  }

  function addRow(key = '', value = '') {
    const row = element('div', 'qs-row');
    const keyInput = element('input', 'form-control font-mono ix-ee3d55');
    keyInput.type = 'text';
    keyInput.placeholder = 'key';
    keyInput.value = key;
    keyInput.setAttribute('aria-label', t('Key'));
    const valueInput = element('input', 'form-control font-mono ix-c2d2e2');
    valueInput.type = 'text';
    valueInput.placeholder = 'value';
    valueInput.value = value;
    valueInput.setAttribute('aria-label', t('Value'));
    const remove = element('button', 'btn btn-secondary ix-7f36cc', '✕');
    remove.type = 'button';
    remove.title = t('Remove');
    remove.setAttribute('aria-label', t('Remove'));
    remove.addEventListener('click', () => { row.remove(); buildQs(); });
    [keyInput, valueInput].forEach((input) => input.addEventListener('input', buildQs));
    row.append(keyInput, valueInput, remove);
    buildRows.append(row);
    buildQs();
  }

  addRowBtn.addEventListener('click', () => addRow());
  document.getElementById('copyBuildBtn').addEventListener('click', () => copyToClipboard(buildOutput.value, 'Query string'));
  addRow('key', 'value');
}());
