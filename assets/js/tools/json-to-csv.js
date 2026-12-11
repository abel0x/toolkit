/* Toolkit: assets/js/tools/json-to-csv.js
   An array of JSON objects as CSV: one column per key, in the order the keys
   first appear. Numbers keep their digits; nested values are written as JSON. */
(function initJsonToCsv() {
  'use strict';

  const inputEl = document.getElementById('j2csv-input');
  const outputEl = document.getElementById('j2csv-output');
  if (!inputEl) return;

  function cellText(node) {
    if (!node || node.type === 'null') return '';
    if (node.type === 'string') return node.value;
    if (node.type === 'number') return node.raw;
    if (node.type === 'boolean') return String(node.value);
    return window.ToolkitJsonExact.stringify(node);
  }

  function escCsv(text) {
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function convert() {
    outputEl.value = '';
    const raw = inputEl.value.trim();
    if (!raw) { showToast('Please enter JSON.', 'error'); return; }
    let parsed;
    try { parsed = window.ToolkitJsonExact.parse(raw); } catch (e) { showToast('Invalid JSON: ' + e.message, 'error'); return; }
    if (parsed.type !== 'array' || parsed.items.some((row) => row.type !== 'object')) {
      showToast('JSON must be an array of objects.', 'error');
      return;
    }
    if (parsed.items.length === 0) { showToast('Array is empty.', 'error'); return; }

    const rows = parsed.items.map((row) => new Map(window.ToolkitJsonExact.lastWins(row.entries)));
    const headers = [...new Set(rows.flatMap((row) => [...row.keys()]))];
    outputEl.value = [headers.map(escCsv).join(','), ...rows.map((row) => headers.map((key) => escCsv(cellText(row.get(key)))).join(','))].join('\n');
    showToast('Converted to CSV!', 'success');
  }

  document.getElementById('j2csv-btn').addEventListener('click', convert);
  document.getElementById('j2csv-copy').addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, 'CSV');
    else showToast('Nothing to copy.', 'error');
  });
  document.getElementById('j2csv-download').addEventListener('click', () => {
    if (!outputEl.value) { showToast('Nothing to download.', 'error'); return; }
    const url = URL.createObjectURL(new Blob([outputEl.value], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'data.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  });
}());
