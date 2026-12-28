/* Toolkit: assets/js/tools/file-comparison.js
   Compares two files byte by byte: whether they are the same, where they
   differ, and, with alignment, what was inserted or removed. For texts it says
   when only the line endings or the encoding differ. The work is done by
   assets/js/core/file-compare.js. No upload. */
(function initFileComparison() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('fcBody');
  if (!bodyEl || !window.ToolkitFileCompare) return;
  const { samePosition, align, compareText } = window.ToolkitFileCompare;
  const { openSource, identify, IDENTIFY_BYTES } = window.ToolkitBinary;
  const { lang, number, size, hex, create, dropZone, readouts, save, saveName, visible } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  // Alignment and the text check hold both files in memory.
  const MEMORY_LIMIT = 32 * 1024 * 1024;
  const SHOWN = 100;
  const ROWS = 12;
  const narrow = window.matchMedia('(max-width: 640px)');

  const byteCount = (count) => (count === 1 ? t('1 byte') : t('{{count}} bytes', { count: number(count) }));
  const errorEl = field('fcError');
  const statusEl = field('fcStatus');
  const resultEl = field('fcResult');
  const verdictEl = field('fcVerdict');

  const files = [null, null];
  let sources = null;
  let types = null;
  let result = null; // samePosition's answer
  let text = null; // compareText's answer
  let aligned = null;
  let differences = [];
  let current = 0;
  let shown = SHOWN;
  let running = 0;
  let drawing = 0;

  const aligning = () => document.querySelector('input[name="fcMode"]:checked').value === 'aligned';

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  function renderNames() {
    files.forEach((file, index) => { field(index ? 'fcNameB' : 'fcNameA').textContent = file ? `${visible(file.name)} · ${size(file.size)}` : t('No file chosen'); });
  }

  /* ---------- Verdict ---------- */

  const STORED = {
    encoding: 'the text encoding', bom: 'the byte order mark (BOM) at the start', 'line-endings': 'the line endings', 'final-newline': 'the line breaks at the end', 'trailing-spaces': 'spaces at the ends of lines'
  };
  const percent = (part, whole) => {
    // Never "100%" for files that differ, however little.
    const share = Math.min(part / whole, 0.9999);
    return new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 2 }).format(share);
  };

  function renderVerdict() {
    if (!result) return;
    verdictEl.className = `an-verdict an-verdict--${result.identical ? 'same' : 'different'}`;
    verdictEl.textContent = result.identical ? t('The files are identical: every byte is the same.')
      : result.differing === 0 ? t('The files differ: the shorter one is the start of the longer one.') : t('The files differ.');
    const [a, b] = types;
    const kind = (type) => (type ? type.name : t('Not recognised'));
    const items = [[t('Size of the first file'), byteCount(result.sizeA)], [t('Size of the second file'), byteCount(result.sizeB)],
      kind(a) === kind(b) ? [t('File type'), kind(a)] : [t('File types'), `${kind(a)} / ${kind(b)}`]];
    if (!result.identical) {
      const inside = result.first < Math.min(result.sizeA, result.sizeB);
      items.push([t('First difference'), `${hex(result.first)} (${number(result.first)})`]);
      if (text && inside) items.push([t('Line and byte of the first difference'), t('line {{line}}, byte {{column}}', { line: number(result.line), column: number(result.column) })]);
      items.push([t('Differing bytes at the same positions'), number(result.differing)]);
      if (result.extra) items.push([t('Bytes only in the longer file'), number(result.extra)]);
      items.push([t('Equal bytes at the start'), number(result.first)], [t('Equal bytes at the end'), number(result.suffix)]);
      if (aligned) {
        const whole = Math.max(result.sizeA, result.sizeB);
        items.push([t('Unchanged after alignment'), `${number(aligned.equal)} (${percent(aligned.equal, whole)})`], [t('Removed bytes'), number(aligned.deleted)], [t('Added bytes'), number(aligned.inserted)]);
      }
    }
    readouts(field('fcStats'), items);

    const noteEl = field('fcTextNote');
    const words = new Intl.ListFormat(lang(), { type: 'conjunction' });
    noteEl.hidden = result.identical || !text;
    if (!noteEl.hidden) {
      const describe = ({ encoding, bom, lineEnding, lines }) => [bom && encoding === 'UTF-8' ? t('UTF-8 with BOM') : encoding, lineEnding === 'mixed' ? t('mixed line endings') : lineEnding || t('no line endings'), t('Lines: {{count}}', { count: number(lines) })].join(', ');
      noteEl.textContent = `${text.only ? t('The text is the same. The files differ only in {{things}}.', { things: words.format(text.only.map((reason) => t(STORED[reason]))) }) : t('Both files are text and their wording differs. Text Diff shows the changes line by line.')} ${t('First file: {{first}}. Second file: {{second}}.', { first: describe(text.a), second: describe(text.b) })}`;
    }
  }

  /* ---------- Differences ---------- */

  function collect() {
    if (!result || result.identical) return [];
    if (aligning() && aligned) return aligned.steps.filter((step) => step.type !== 'equal');
    const list = result.ranges.map((range) => ({ type: 'replace', a: range.offset, aLength: range.length, b: range.offset, bLength: range.length }));
    const shared = Math.min(result.sizeA, result.sizeB);
    if (result.extra && result.ranges.length === result.rangeCount) list.push({ type: result.sizeA > result.sizeB ? 'delete' : 'insert', a: shared, aLength: result.sizeA - shared, b: shared, bLength: result.sizeB - shared });
    return list;
  }

  const KINDS = { replace: 'Changed', insert: 'Only in the second file', delete: 'Only in the first file' };
  const place = (offset, length) => (length ? `${hex(offset)} · ${byteCount(length)}` : '-');

  function renderList() {
    differences = collect();
    current = Math.min(current, Math.max(0, differences.length - 1));
    const canAlign = result && Math.max(result.sizeA, result.sizeB) <= MEMORY_LIMIT;
    document.querySelector('input[name="fcMode"][value="aligned"]').disabled = !canAlign;
    field('fcModeNote').textContent = canAlign ? '' : t('Finding insertions works for files up to 32 MB.');
    field('fcDifferences').hidden = !differences.length;
    if (!differences.length) return;
    const total = aligning() && aligned ? differences.length : result.rangeCount + (result.extra ? 1 : 0);
    field('fcCount').textContent = total > differences.length ? t('{{total}} differences; the first {{kept}} are listed', { total: number(total), kept: number(differences.length) }) : t('Differences: {{total}}', { total: number(total) });
    bodyEl.replaceChildren(...differences.slice(0, shown).map((step, index) => {
      const show = create('button', { type: 'button', class: 'an-link' }, number(index + 1));
      show.setAttribute('aria-label', t('Show difference {{index}}', { index: number(index + 1) }));
      show.addEventListener('click', () => { current = index; renderPanes(); });
      return create('tr', { 'data-index': index }, create('td', {}, show), create('td', {}, t(KINDS[step.type])), create('td', { class: 'an-nowrap' }, place(step.a, step.aLength)), create('td', { class: 'an-nowrap' }, place(step.b, step.bLength)));
    }));
    field('fcMore').hidden = differences.length <= shown;
    renderPanes();
  }

  // The bytes around the current difference in both files.
  async function renderPanes() {
    const step = differences[current];
    if (!step) return;
    const ticket = (drawing += 1);
    const columns = narrow.matches ? 8 : 16;
    for (const line of bodyEl.rows) line.classList.toggle('an-row--current', Number(line.dataset.index) === current);
    field('fcWhere').textContent = t('Difference {{index}} of {{total}}', { index: number(current + 1), total: number(differences.length) });
    field('fcPrev').disabled = current === 0;
    field('fcNext').disabled = current === differences.length - 1;
    // With alignment the two sides start the same distance before the step,
    // so equal bytes before it stand side by side.
    const before = Math.min(step.a, step.b, 2 * columns + (Math.min(step.a, step.b) % columns));
    const starts = [step.a - before, step.b - before];
    let parts;
    try {
      parts = await Promise.all(sources.map((source, index) => source.read(starts[index], ROWS * columns)));
    } catch {
      if (ticket === drawing) showError(t('One of the files could not be read. It may have been moved or changed; choose it again.'));
      return;
    }
    if (ticket !== drawing) return;
    const spans = near();
    [['fcPaneA', 'a', 'aLength'], ['fcPaneB', 'b', 'bLength']].forEach(([id, side, length], index) => {
      const bytes = parts[index];
      const differs = (offset) => spans.some((item) => offset >= item[side] && offset < item[side] + item[length]);
      const lines = [];
      for (let from = 0; from < bytes.length || from === 0; from += columns) {
        const row = create('tr', {}, create('th', { scope: 'row' }, (starts[index] + from).toString(16).toUpperCase().padStart(8, '0')));
        const letters = create('td', { class: 'an-hex__text' });
        for (let at = from; at < from + columns; at += 1) {
          if (at >= bytes.length) { row.append(create('td', { class: 'an-hex__none' })); continue; }
          const mark = differs(starts[index] + at) ? ' an-hex--match' : '';
          row.append(create('td', { class: `an-hex__byte${mark}` }, bytes[at].toString(16).toUpperCase().padStart(2, '0')));
          letters.append(create('span', { class: mark.trim() || null }, bytes[at] >= 0x20 && bytes[at] < 0x7f ? String.fromCharCode(bytes[at]) : '·'));
        }
        row.append(letters);
        lines.push(row);
      }
      field(id).replaceChildren(create('tbody', {}, ...lines));
    });
  }
  // The steps that can reach the part on the screen: those around the current one.
  const near = () => differences.slice(Math.max(0, current - ROWS * 16), current + ROWS * 16);

  /* ---------- Comparing ---------- */

  async function runAlignment() {
    if (!result || result.identical || aligned || Math.max(result.sizeA, result.sizeB) > MEMORY_LIMIT) return;
    const ticket = running;
    statusEl.textContent = t('Aligning…');
    const [a, b] = await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())));
    // Lets the message show before the work begins.
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (ticket !== running) return;
    aligned = align(a, b);
    statusEl.textContent = '';
  }

  async function compare() {
    renderNames();
    showError('');
    const ticket = (running += 1);
    result = null;
    aligned = null;
    text = null;
    resultEl.hidden = true;
    if (!files[0] || !files[1]) { statusEl.textContent = files[0] || files[1] ? t('Choose the other file to compare.') : ''; return; }
    statusEl.textContent = t('Comparing…');
    try {
      const next = files.map((file) => openSource(file));
      const heads = await Promise.all(next.map((source) => source.read(0, IDENTIFY_BYTES)));
      const found = heads.map(identify);
      const answer = await samePosition(...next, {
        keepGoing: () => ticket === running,
        onProgress: (part) => { if (ticket === running) statusEl.textContent = `${t('Comparing…')} ${new Intl.NumberFormat(lang(), { style: 'percent' }).format(part)}`; }
      });
      if (!answer || ticket !== running) return;
      sources = next;
      types = found;
      if (!answer.identical && Math.max(answer.sizeA, answer.sizeB) <= MEMORY_LIMIT) {
        const [a, b] = await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())));
        if (ticket !== running) return;
        text = compareText(a, b);
      }
      result = answer;
      current = 0;
      shown = SHOWN;
      statusEl.textContent = '';
      if (Math.max(answer.sizeA, answer.sizeB) > MEMORY_LIMIT) document.querySelector('input[name="fcMode"][value="same"]').checked = true;
      if (aligning()) { await runAlignment(); if (ticket !== running) return; }
      renderVerdict();
      renderList();
      resultEl.hidden = false;
    } catch {
      if (ticket !== running) return;
      statusEl.textContent = '';
      showError(t('One of the files could not be read. It may have been moved or changed; choose it again.'));
    }
  }

  function report() {
    const limit = 5000;
    return JSON.stringify({
      first: { name: files[0].name, size: result.sizeA, type: types[0]?.name ?? null }, second: { name: files[1].name, size: result.sizeB, type: types[1]?.name ?? null }, identical: result.identical,
      firstDifference: result.first, line: text ? result.line : undefined, differingBytes: result.differing, differingRanges: result.rangeCount, equalStart: result.identical ? result.sizeA : result.first, equalEnd: result.identical ? result.sizeA : result.suffix,
      text: text ? { first: text.a, second: text.b, onlyStorageDiffers: text.only } : undefined,
      method: aligning() && aligned ? 'aligned' : 'same position', aligned: aligned ? { equal: aligned.equal, removed: aligned.deleted, added: aligned.inserted } : undefined,
      differences: differences.slice(0, limit).map((step) => ({ type: { replace: 'changed', insert: 'added', delete: 'removed' }[step.type], firstOffset: step.a, firstLength: step.aLength, secondOffset: step.b, secondLength: step.bLength })),
      differencesListed: Math.min(differences.length, limit)
    }, null, 2);
  }

  function samples() {
    const lines = Array.from({ length: 40 }, (_, index) => `setting-${String(index + 1).padStart(2, '0')} = ${(index * 37) % 101}\n`);
    const changed = [...lines];
    changed[9] = 'setting-10 = 999\n';
    changed.splice(20, 0, '# added in the second file\n');
    changed.splice(30, 1);
    return [new File([lines.join('')], 'first.conf'), new File([changed.join('')], 'second.conf')];
  }

  dropZone(field('fcDropA'), field('fcFileA'), (file) => { files[0] = file; compare(); });
  dropZone(field('fcDropB'), field('fcFileB'), (file) => { files[1] = file; compare(); });
  field('fcSample').addEventListener('click', () => { [files[0], files[1]] = samples(); compare(); });
  document.querySelectorAll('input[name="fcMode"]').forEach((input) => input.addEventListener('change', async () => {
    if (!result) return;
    current = 0;
    shown = SHOWN;
    const ticket = running;
    try {
      if (aligning()) await runAlignment();
    } catch {
      if (ticket === running) { statusEl.textContent = ''; showError(t('One of the files could not be read. It may have been moved or changed; choose it again.')); }
      return;
    }
    if (ticket !== running) return;
    renderVerdict();
    renderList();
  }));
  field('fcPrev').addEventListener('click', () => { current -= 1; renderPanes(); });
  field('fcNext').addEventListener('click', () => { current += 1; renderPanes(); });
  field('fcMore').addEventListener('click', () => { shown += SHOWN; renderList(); });
  field('fcCopy').addEventListener('click', () => { if (result) copyToClipboard(report(), 'JSON'); });
  field('fcDownload').addEventListener('click', () => {
    if (!result) return;
    save(new Blob([report()], { type: 'application/json' }), `${saveName(files[0].name)}-comparison.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  narrow.addEventListener('change', () => { if (result) renderPanes(); });
  window.addEventListener('toolkit:languagechange', () => { renderNames(); if (result) { renderVerdict(); renderList(); } });
  renderNames();
}());
