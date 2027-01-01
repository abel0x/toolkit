(function initYamlToJson() {
  'use strict';

  const inputEl = document.getElementById('y2j-input');
  const outputEl = document.getElementById('y2j-output');
  const convertBtn = document.getElementById('y2j-btn');
  const copyBtn = document.getElementById('y2j-copy');
  const indentSel = document.getElementById('y2j-indent');
  if (!inputEl) return;
  const output = window.ToolkitLongOutput.attach(outputEl, 'JSON');

  const parseYaml = (text) => window.ToolkitYaml.parse(text);

  function convert() {
    output.show('');
    const raw = inputEl.value.trim();
    if (!raw) { showToast('Please enter YAML.', 'error'); return; }
    try {
      const parsed = parseYaml(inputEl.value);
      const indent = parseInt(indentSel ? indentSel.value : '2', 10);
      output.show(JSON.stringify(parsed, null, indent));
      showToast('Converted to JSON!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  convertBtn.addEventListener('click', convert);
  copyBtn.addEventListener('click', () => {
    if (output.text()) copyToClipboard(output.text(), 'JSON');
    else showToast('Nothing to copy.', 'error');
  });
}());
