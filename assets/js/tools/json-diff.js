/* Toolkit: assets/js/tools/json-diff.js
   What changed between two JSON values: added, removed and changed paths.
   core/json-exact.js reads both sides, so 12345678901234567890 and
   12345678901234567891 differ, while 1.0 and 1 are the same number. */
(function initJsonDiff() {
  'use strict';

  const aEl = document.getElementById('jdiff-a');
  const bEl = document.getElementById('jdiff-b');
  const resultsEl = document.getElementById('jdiff-results');
  if (!aEl) return;
  const exact = () => window.ToolkitJsonExact;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // a.b for plain names, a["x.y"] for others, a[0] for array items.
  const join = (path, key) => (typeof key === 'number' ? `${path}[${key}]`
    : /^[A-Za-z_$][\w$]*$/.test(key) ? (path ? `${path}.${key}` : key) : `${path}[${JSON.stringify(key)}]`);

  function deepDiff(a, b, path, diffs) {
    if (exact().same(a, b)) return;
    const container = (node) => node.type === 'object' || node.type === 'array';
    if (a.type !== b.type || !container(a)) {
      diffs.push({ path, old: a, new: b, type: 'changed' });
      return;
    }
    if (a.type === 'array') {
      for (let index = 0; index < Math.max(a.items.length, b.items.length); index += 1) {
        const at = join(path, index);
        if (index >= a.items.length) diffs.push({ path: at, new: b.items[index], type: 'added' });
        else if (index >= b.items.length) diffs.push({ path: at, old: a.items[index], type: 'removed' });
        else deepDiff(a.items[index], b.items[index], at, diffs);
      }
      return;
    }
    const left = new Map(exact().lastWins(a.entries));
    const right = new Map(exact().lastWins(b.entries));
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const at = join(path, key);
      if (!left.has(key)) diffs.push({ path: at, new: right.get(key), type: 'added' });
      else if (!right.has(key)) diffs.push({ path: at, old: left.get(key), type: 'removed' });
      else deepDiff(left.get(key), right.get(key), at, diffs);
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function item(diff) {
    const kind = { added: ['jdiff-added', '+'], removed: ['jdiff-removed', '−'], changed: ['jdiff-changed', '~'] }[diff.type];
    const row = element('div', `jdiff-item ${kind[0]}`);
    const path = element('code', 'jdiff-path', diff.path || '(root)');
    path.dataset.i18nSkip = '';
    const detail = element('span', 'jdiff-detail');
    detail.dataset.i18nSkip = '';
    if (diff.type !== 'added') detail.append(element('span', 'jdiff-old', exact().stringify(diff.old)));
    if (diff.type === 'changed') detail.append(' → ');
    if (diff.type !== 'removed') detail.append(element('span', 'jdiff-new', exact().stringify(diff.new)));
    row.append(element('span', 'jdiff-label', kind[1]), path, detail);
    return row;
  }

  function compare() {
    const rawA = aEl.value.trim();
    const rawB = bEl.value.trim();
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
    if (!rawA || !rawB) { showToast('Please fill both JSON inputs.', 'error'); return; }
    let parsedA;
    let parsedB;
    try { parsedA = exact().parse(rawA); } catch (e) { showToast('JSON A is invalid: ' + e.message, 'error'); return; }
    try { parsedB = exact().parse(rawB); } catch (e) { showToast('JSON B is invalid: ' + e.message, 'error'); return; }

    const diffs = [];
    deepDiff(parsedA, parsedB, '', diffs);
    resultsEl.replaceChildren(...(diffs.length
      ? [element('p', 'jdiff-summary', t(`${diffs.length} difference${diffs.length !== 1 ? 's' : ''} found`)), ...diffs.map(item)]
      : [element('p', 'jdiff-equal', t('✓ Objects are identical.'))]));
    resultsEl.hidden = false;
  }

  document.getElementById('jdiff-btn').addEventListener('click', compare);
}());
