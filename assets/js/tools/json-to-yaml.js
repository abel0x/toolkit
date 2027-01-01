/* Toolkit: assets/js/tools/json-to-yaml.js
   JSON written as block YAML. Keys and strings are double-quoted (JSON
   strings are valid YAML), numbers keep their digits, and a repeated key
   keeps its last value, as JSON.parse would. */
(function initJsonToYaml() {
  'use strict';

  const inputEl = document.getElementById('j2y-input');
  const outputEl = document.getElementById('j2y-output');
  if (!inputEl) return;
  const output = window.ToolkitLongOutput.attach(outputEl, 'YAML');
  const exact = () => window.ToolkitJsonExact;

  const parts = (node) => (node.type === 'array'
    ? node.items.map((item) => ['-', item])
    : exact().lastWins(node.entries).map(([key, item]) => [`${JSON.stringify(key)}:`, item]));
  const isBlock = (node) => (node.type === 'array' || node.type === 'object') && parts(node).length > 0;
  // Empty objects and arrays and every scalar are written inline, as JSON.
  const inline = (node) => exact().stringify(node.type === 'object' ? { type: 'object', entries: exact().lastWins(node.entries) } : node);

  function toYaml(node, indent) {
    if (!isBlock(node)) return inline(node);
    const pad = ' '.repeat(indent);
    return parts(node).map(([key, item]) => (isBlock(item)
      ? `${pad}${key}\n${toYaml(item, indent + 2)}`
      : `${pad}${key} ${inline(item)}`)).join('\n');
  }

  function convert() {
    output.show('');
    const raw = inputEl.value.trim();
    if (!raw) { showToast('Please enter JSON.', 'error'); return; }
    try {
      output.show(toYaml(exact().parse(raw), 0));
      showToast('Converted to YAML!', 'success');
    } catch (error) {
      showToast('Invalid JSON: ' + error.message, 'error');
    }
  }

  document.getElementById('j2y-btn').addEventListener('click', convert);
  document.getElementById('j2y-copy').addEventListener('click', () => {
    if (output.text()) copyToClipboard(output.text(), 'YAML');
    else showToast('Nothing to copy.', 'error');
  });
}());
