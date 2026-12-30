/* Toolkit: assets/js/tools/sensitive-data-scanner.js
   Finds keys, passwords and personal data in a text and saves a copy without
   them. assets/js/core/sensitive.js does the finding and reports codes; the
   words for them are here. No upload. */
(function initSensitiveDataScanner() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('sdBody');
  if (!bodyEl || !window.ToolkitSensitive) return;
  const { KINDS, MAX_WORDS, listWords, groupOf, inspect, choose, countKinds, mask, redact, hiddenLetters } = window.ToolkitSensitive;
  const { PatternError, readText, writeText, createLines } = window.ToolkitPatterns;
  const { lang, number, size, create, dropZone, readouts, findings, save, saveName, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 100;
  const PREVIEW = 20000;
  const ERRORS = {
    empty: 'There is nothing to scan: the text is empty.', 'too-large': 'This file is larger than 128 MB. Split it and scan the parts.', 'not-text': 'This is not a text file. Save its text first, then scan that.',
    packed: 'This is a ZIP archive or an Office document. Save its text first, then scan that.'
  };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const NAMES = {
    'private-key': 'Private key', token: 'Access key', jwt: 'JSON Web Token', password: 'Password', secret: 'Secret value', authorization: 'Sign-in header', cookie: 'Cookie', hash: 'Password hash', email: 'Email address', phone: 'Phone number',
    card: 'Payment card', iban: 'IBAN', 'national-id': 'National number', 'birth-date': 'Date of birth', ip: 'IP address', mac: 'MAC address', word: 'Your own word'
  };
  const REASONS = { checked: 'Its check digits or content are right', form: 'Nothing else has this form', context: 'The words beside it say so', repeat: 'The same value was found elsewhere' };
  const NOTES = { example: 'reserved for examples', test: 'made for tests', sum: 'its check characters are wrong, so it may be made up', cut: 'its end is missing', private: 'private network' };
  const SEVERITIES = { danger: 'Danger', warning: 'Warning', info: 'Note' };

  const errorEl = field('sdError');
  const resultEl = field('sdResult');

  let source = null; // { name, size, text, encoding, mark }; name is empty for a pasted text
  let result = null;
  let lines = null;
  let opening = 0;
  let hits = []; // the findings of the chosen kinds
  let kept = new Set(); // values that stay in the copy
  let shown = SHOWN;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }
  const percent = (part) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 0 }).format(part);
  const valueOf = (hit) => source.text.slice(hit.from, hit.to);
  const keyOf = (hit) => `${hit.kind} ${valueOf(hit)}`;
  const taken = () => (kept.size ? hits.filter((hit) => !kept.has(keyOf(hit))) : hits);

  function render() {
    if (!result) return;
    const all = choose(result);
    const inGroup = (group) => all.filter((hit) => groupOf(hit.kind) === group);
    field('sdSource').textContent = source.name ? `${visible(source.name)} · ${size(source.size)}` : t('Pasted text');
    readouts(field('sdStats'), [
      [t('Found values'), number(all.length)], [t('Different values'), number(new Set(all.map(keyOf)).size)], [t('Keys and passwords'), number(inGroup('secret').length)],
      [t('Personal data'), number(inGroup('personal').length)], [t('Network addresses'), number(inGroup('network').length)], [t('Lines'), number(lines.count)]
    ]);
    const list = [];
    const add = (level, text, count) => list.push({ level, label: t(SEVERITIES[level]), text: t(text, { count: number(count || 0) }) });
    const real = (group) => inGroup(group).filter((hit) => hit.note !== 'example' && hit.note !== 'test').length;
    if (!result.complete) add('danger', 'There are too many findings: only the first {{count}} are listed, so no copy can be made. Scan the text in parts.', result.found.length);
    if (real('secret')) add('danger', 'Keys and passwords: {{count}}. Taking them out of a copy is not enough if someone has already seen them: replace those with new ones.', real('secret'));
    if (real('personal')) add('warning', 'Personal data: {{count}}. Sharing them may need the consent of the people they belong to.', real('personal'));
    if (all.some((hit) => hit.note === 'cut')) add('warning', 'A private key has no end line. Look at the copy to see that nothing of the key is left.');
    const hidden = hiddenLetters(source.text);
    if (hidden) add('warning', 'Characters that cannot be seen: {{count}}. A value with one inside it is not recognised.', hidden);
    if (source.encoding === 'windows-1252') add('info', 'The text is not UTF-8 and was read one byte at a time, so some letters may look wrong here. The copy keeps every byte that stays.');
    if (!all.length) add('info', 'Nothing was found. That does not prove that nothing is there: names, postal addresses and keys of unknown forms are not recognised.');
    findings(field('sdFindings'), list);
    field('sdFound').hidden = !all.length;
    renderKinds();
    renderRows();
  }

  function renderKinds() {
    const before = new Map([...field('sdKinds').querySelectorAll('input')].map((input) => [input.value, input.checked]));
    field('sdKinds').replaceChildren(...Object.entries(countKinds(result)).map(([kind, count]) => {
      const box = create('input', { type: 'checkbox', value: kind });
      box.checked = before.get(kind) ?? true;
      return create('label', { class: 'an-check' }, box, ' ', create('span', {}, `${t(NAMES[kind])} (${number(count)})`));
    }));
  }

  function reason(hit) {
    const parts = [t(REASONS[hit.reason])];
    if (hit.note) parts.push(t(NOTES[hit.note]));
    if (hit.expires !== undefined) {
      const date = new Date(hit.expires);
      if (!Number.isNaN(date.getTime())) parts.push(t(hit.expires < Date.now() ? 'expired on {{date}}' : 'valid until {{date}}', { date: date.toISOString().slice(0, 10) }));
    }
    return parts.join('; ');
  }
  const kindOf = (hit) => `${t(NAMES[hit.kind])}${hit.maker || hit.name ? ` · ${brief(hit.maker || hit.name, 200)}` : ''}`;

  function renderRows() {
    const kinds = new Set([...field('sdKinds').querySelectorAll('input:checked')].map((input) => input.value));
    hits = choose(result, kinds);
    bodyEl.replaceChildren(...hits.slice(0, shown).map((hit) => {
      const stays = kept.has(keyOf(hit));
      const { line, column } = lines.place(hit.from);
      const button = create('button', { type: 'button', class: 'an-link', 'aria-label': t(stays ? 'Stays: the value of line {{line}}. Press to take it out.' : 'Taken out: the value of line {{line}}. Press to keep it.', { line: number(line) }) }, stays ? t('Stays') : t('Taken out'));
      button.addEventListener('click', () => {
        const place = [...bodyEl.querySelectorAll('button')].indexOf(button);
        if (stays) kept.delete(keyOf(hit)); else kept.add(keyOf(hit));
        renderRows();
        bodyEl.querySelectorAll('button')[place]?.focus();
      });
      return create('tr', {}, create('td', { class: 'an-number', title: `${line}:${column}` }, number(line)), create('td', {}, kindOf(hit)), create('td', { class: 'an-address' }, field('sdShow').checked ? brief(valueOf(hit)) : visible(mask(hit.kind, valueOf(hit)))),
        create('td', { class: 'an-words' }, reason(hit)), create('td', { class: 'an-nowrap' }, button));
    }));
    field('sdTableWrap').hidden = !hits.length;
    field('sdMore').hidden = hits.length <= shown;
    field('sdCount').textContent = t('{{shown}} of {{total}} found values shown', { shown: number(Math.min(shown, hits.length)), total: number(hits.length) });
    renderPreview();
  }

  function renderPreview() {
    const { text } = source;
    let end = Math.min(text.length, PREVIEW);
    // Ends before a finding rather than within one.
    const out = taken();
    const across = out.find((hit) => hit.from < end && hit.to > end);
    if (across) end = across.from;
    field('sdPreview').textContent = redact(text.slice(0, end), out.filter((hit) => hit.to <= end), field('sdStyle').value);
    field('sdPart').textContent = end < text.length ? t('Only the beginning is shown here; the copy holds the whole text.') : '';
    for (const id of ['sdSave', 'sdCopy']) field(id).disabled = !result.complete;
  }

  const clean = () => redact(source.text, taken(), field('sdStyle').value);
  function saveCopy() {
    if (!result?.complete) return;
    const name = saveName(source.name, 'text.txt');
    const at = name.lastIndexOf('.');
    save(new Blob(writeText(clean(), source), { type: 'text/plain' }), at > 0 ? `${name.slice(0, at)}-cleaned${name.slice(at)}` : `${name}-cleaned`);
    window.showToast?.(t('Downloaded!'), 'success');
  }

  // For others to read, so no value stands in it in full.
  function saveReport() {
    if (!result) return;
    const report = {
      name: source.name || undefined, characters: source.text.length, lines: lines.count, complete: result.complete, kinds: countKinds(result),
      findings: hits.map((hit) => ({ ...lines.place(hit.from), kind: hit.kind, detail: hit.maker || hit.name || undefined, value: mask(hit.kind, valueOf(hit)), reason: hit.reason, note: hit.note, takenOut: !kept.has(keyOf(hit)) }))
    };
    save(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `${saveName(source.name, 'text')}-report.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  }

  /* ---------- Scanning ---------- */

  async function run(read) {
    const ticket = (opening += 1);
    const keepGoing = () => ticket === opening;
    showError('');
    resultEl.hidden = true;
    field('sdStatus').textContent = t('Scanning…');
    let next;
    let found;
    try {
      next = await read();
      if (!keepGoing()) return;
      let last = 0;
      found = await inspect(next.text, { words: listWords(field('sdWords').value), keepGoing, onProgress: (part) => { const now = Date.now(); if (now - last > 200 && keepGoing()) { last = now; field('sdStatus').textContent = `${t('Scanning…')} ${percent(part)}`; } } });
    } catch (error) {
      if (!keepGoing()) return;
      result = null;
      field('sdStatus').textContent = '';
      showError(t(error instanceof PatternError ? ERRORS[error.code] : GONE));
      return;
    }
    if (!found || !keepGoing()) return;
    source = next;
    result = found;
    lines = createLines(source.text);
    kept = new Set();
    shown = SHOWN;
    field('sdKinds').replaceChildren();
    field('sdShow').checked = false;
    render();
    resultEl.hidden = false;
    field('sdStatus').textContent = listWords(field('sdWords').value).length >= MAX_WORDS ? t('Done. Only the first {{count}} words of your own were looked for.', { count: number(MAX_WORDS) }) : t('Done.');
  }

  const scanFile = (file) => run(async () => ({ name: file.name, size: file.size, ...(await readText(file)) }));
  const scanText = () => run(async () => {
    const text = field('sdText').value;
    if (!text.trim()) throw new PatternError('empty');
    return { name: '', size: 0, text };
  });

  // A made-up support request. The key is put together here so that no other scanner takes this file for a leak.
  function sample() {
    const key = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('');
    return ['Hello, the export fails since this morning. Our settings:', '', 'DB_HOST=db.internal', 'DB_PASSWORD=violet-Kettle-42', `AWS_ACCESS_KEY_ID=${key}`, 'DATABASE_URL=postgres://shop:violet-Kettle-42@db.internal:5432/shop', '',
      '2026-01-15 09:14:02 GET /api/orders 203.0.113.24 Authorization: Bearer demo.7f3a9c1e5b2d4860', '2026-01-15 09:14:03 connect failed for user shop (violet-Kettle-42)', '',
      'Customer: Lin Example, lin@example.com, +1 415 555 0132', 'Card 4111 1111 1111 1111, IBAN GB82 WEST 1234 5698 7654 32, born on 1990-04-12', ''].join('\n');
  }

  dropZone(field('sdDrop'), field('sdFile'), scanFile);
  field('sdRun').addEventListener('click', scanText);
  field('sdSample').addEventListener('click', () => { field('sdText').value = sample(); scanText(); });
  field('sdKinds').addEventListener('change', () => { shown = SHOWN; renderRows(); });
  field('sdShow').addEventListener('change', renderRows);
  field('sdStyle').addEventListener('change', renderPreview);
  field('sdMore').addEventListener('click', () => { shown += 500; renderRows(); });
  field('sdSave').addEventListener('click', saveCopy);
  field('sdCopy').addEventListener('click', () => { if (result?.complete) copyToClipboard(clean(), 'Text'); });
  field('sdReport').addEventListener('click', saveReport);
  window.addEventListener('toolkit:languagechange', render);
}());
