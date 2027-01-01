/* Toolkit: assets/js/tools/json-sorter.js
   Object keys sorted A to Z or Z to A at every level. core/json-exact.js keeps
   numbers as written and lets keys such as "10" and "2" sort like any other
   key (a JavaScript object would always put them first, ascending). */
(function initJsonSorter() {
  'use strict';

  const inputEl = document.getElementById('jsort-input');
  const outputEl = document.getElementById('jsort-output');
  if (!inputEl) return;
  const output = window.ToolkitLongOutput.attach(outputEl, 'Sorted JSON');

  function sortKeys(node, desc) {
    if (node.type === 'array') return { type: 'array', items: node.items.map((item) => sortKeys(item, desc)) };
    if (node.type !== 'object') return node;
    const entries = node.entries.map(([key, item]) => [key, sortKeys(item, desc)]);
    entries.sort(([a], [b]) => (desc ? b.localeCompare(a) : a.localeCompare(b)));
    return { type: 'object', entries };
  }

  function sort() {
    const raw = inputEl.value.trim();
    output.show('');
    if (!raw) { showToast('Please enter JSON.', 'error'); return; }
    try {
      const desc = document.querySelector('input[name="jsort-dir"]:checked')?.value === 'desc';
      output.show(window.ToolkitJsonExact.stringify(sortKeys(window.ToolkitJsonExact.parse(raw), desc), 2));
      showToast('Keys sorted!', 'success');
    } catch (e) {
      showToast('Invalid JSON: ' + e.message, 'error');
    }
  }

  document.getElementById('jsort-btn').addEventListener('click', sort);
  document.getElementById('jsort-copy').addEventListener('click', () => {
    if (output.text()) copyToClipboard(output.text(), 'Sorted JSON');
    else showToast('Nothing to copy.', 'error');
  });
}());
