/* Toolkit: assets/js/tools/csv-to-json.js
   CSV rows as a JSON array of objects keyed by the header row (core/csv.js
   reads them). A cell past the last header is kept under a name such as
   column_3. Columns keep their order even when a header is a number such as
   2024 (core/json-exact.js writes the objects). */
(function initCsvToJson() {
  'use strict';
  const inputEl = document.getElementById('csv2j-input');
  const outputEl = document.getElementById('csv2j-output');
  const convertBtn = document.getElementById('csv2j-btn');
  const copyBtn = document.getElementById('csv2j-copy');
  const indentSel = document.getElementById('csv2j-indent');
  const delimiterSel = document.getElementById('csv2j-delimiter');
  if (!inputEl) return;
  const output = window.ToolkitLongOutput.attach(outputEl, 'JSON');

  function convert() {
    output.show('');
    if (!inputEl.value.trim()) { showToast('Please enter CSV.', 'error'); return; }
    try {
      const chosen = delimiterSel ? delimiterSel.value : 'auto';
      const [header, ...lines] = window.ToolkitCsv.parse(inputEl.value, chosen === 'auto' ? '' : chosen === 'tab' ? '\t' : chosen);
      // Excel often ends a file with rows that hold nothing but delimiters.
      const rows = lines.filter((row) => row.some((cell) => cell !== ''));
      if (!rows.length) { showToast('CSV needs at least a header and one data row.', 'error'); return; }
      const names = window.ToolkitCsv.columnNames(header, rows.reduce((widest, row) => Math.max(widest, row.length), header.length));
      // A delimiter at the end of every line makes a column with no header and no values.
      const columns = [...names.keys()].filter((index) => (header[index] ?? '').trim() || rows.some((row) => (row[index] ?? '') !== ''));
      const result = {
        type: 'array',
        items: rows.map((row) => ({ type: 'object', entries: columns.map((index) => [names[index], { type: 'string', value: row[index] ?? '' }]) }))
      };
      const indent = parseInt(indentSel ? indentSel.value : '2', 10);
      output.show(window.ToolkitJsonExact.stringify(result, Number.isNaN(indent) ? 2 : indent));
      showToast('Converted to JSON!', 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  convertBtn.addEventListener('click', convert);
  copyBtn.addEventListener('click', () => {
    if (output.text()) copyToClipboard(output.text(), 'JSON');
    else showToast('Nothing to copy.', 'error');
  });
})();
