/* Toolkit: assets/js/tools/ioc-extractor.js
   Lists the indicators of compromise in a report and hands them on as text,
   CSV, JSON or STIX. assets/js/core/ioc.js finds them and reports codes; the
   words for them are here. No upload. */
(function initIocExtractor() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('icBody');
  if (!bodyEl || !window.ToolkitIoc) return;
  const { KINDS, extract, defang, readIgnored, isIgnored, toCsv, toStix } = window.ToolkitIoc;
  const { PatternError, readText } = window.ToolkitPatterns;
  const { lang, number, size, create, dropZone, readouts, findings, save, saveName, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 200;
  const ERRORS = {
    empty: 'There is nothing to read: the text is empty.', 'too-large': 'This file is larger than 128 MB. Split it and read the parts.', 'not-text': 'This is not a text file. Save its text first, then read that.',
    packed: 'This is a ZIP archive or an Office document. Save its text first, then read that.'
  };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const NAMES = {
    url: 'Web address', domain: 'Domain', ipv4: 'IPv4 address', ipv6: 'IPv6 address', cidr: 'Network', email: 'Email address', sha256: 'SHA-256', sha1: 'SHA-1', md5: 'MD5', sha512: 'SHA-512', ssdeep: 'ssdeep', file: 'File name', path: 'File path',
    registry: 'Registry key', cve: 'CVE number', attack: 'ATT&CK technique', crypto: 'Coin address', asn: 'Autonomous system', mac: 'MAC address'
  };
  const NOTES = { example: 'reserved for examples', private: 'private network', reserved: 'reserved address', empty: 'hash of an empty file', ending: 'could also be a domain' };
  const SEVERITIES = { danger: 'Danger', warning: 'Warning', info: 'Note' };
  const NOT_PUBLIC = new Set(['example', 'private', 'reserved']);

  const errorEl = field('icError');
  const resultEl = field('icResult');

  let source = null; // { name, size }; name is empty for a pasted text
  let result = null;
  let opening = 0;
  let chosen = []; // the indicators of the table and the files
  let shown = SHOWN;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }
  const percent = (part) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 0 }).format(part);
  const write = (item) => (field('icSafe').checked ? defang(item.kind, item.value) : item.value);

  function render() {
    if (!result) return;
    const { items } = result;
    field('icSource').textContent = source.name ? `${visible(source.name)} · ${size(source.size)}` : t('Pasted text');
    readouts(field('icStats'), [[t('Different indicators'), number(items.length)], [t('Places in the text'), number(result.total)], [t('Written safely'), number(items.reduce((sum, item) => sum + item.safe, 0))], [t('Lines'), number(result.lines)]]);
    const list = [];
    const add = (level, text, count) => list.push({ level, label: t(SEVERITIES[level]), text: t(text, { count: number(count || 0) }) });
    if (!result.complete) add('warning', 'There are too many indicators: the text was read only until the first {{count}}.', result.total);
    const empty = items.filter((item) => item.note === 'empty').length;
    if (empty) add('warning', 'Hashes of an empty file: {{count}}. They match countless harmless files and should not be blocked.', empty);
    const unsure = items.filter((item) => item.note === 'ending').length;
    if (unsure) add('info', 'File names that could also be domains: {{count}}. They were taken for files because the text does not write them as addresses.', unsure);
    if (!items.length) add('info', 'No indicators were found in this text.');
    findings(field('icFindings'), list);
    field('icFound').hidden = !items.length;
    renderKinds();
    renderRows();
  }

  function renderKinds() {
    const before = new Map([...field('icKinds').querySelectorAll('input')].map((input) => [input.value, input.checked]));
    field('icKinds').replaceChildren(...KINDS.map((kind) => {
      const count = result.items.filter((item) => item.kind === kind).length;
      if (!count) return null;
      const box = create('input', { type: 'checkbox', value: kind });
      box.checked = before.get(kind) ?? true;
      return create('label', { class: 'an-check' }, box, ' ', create('span', {}, `${t(NAMES[kind])} (${number(count)})`));
    }).filter(Boolean));
  }

  function note(item) {
    const parts = [];
    if (item.coin) parts.push(item.coin);
    if (item.note) parts.push(t(NOTES[item.note]));
    if (item.ports.length) parts.push(t('ports: {{ports}}', { ports: item.ports.join(', ') }));
    if (item.derived) parts.push(t('from a web address'));
    return parts.join('; ');
  }

  function renderRows() {
    const kinds = new Set([...field('icKinds').querySelectorAll('input:checked')].map((input) => input.value));
    const ignored = readIgnored(field('icIgnore').value);
    chosen = result.items.filter((item) => kinds.has(item.kind) && (field('icHosts').checked || !item.derived) && !(field('icPublic').checked && NOT_PUBLIC.has(item.note)) && !isIgnored(item, ignored));
    bodyEl.replaceChildren(...chosen.slice(0, shown).map((item) => create('tr', {}, create('td', { class: 'an-nowrap' }, t(NAMES[item.kind])), create('td', { class: 'an-address' }, brief(write(item), 1000)), create('td', { class: 'an-number' }, number(item.count)),
      create('td', { class: 'an-number' }, number(item.line)), create('td', { class: 'an-words' }, note(item) || '-'))));
    field('icTableWrap').hidden = !chosen.length;
    field('icMore').hidden = chosen.length <= shown;
    const left = result.items.length - chosen.length;
    field('icCount').textContent = left ? t('Listed: {{count}}. Left out: {{left}}.', { count: number(chosen.length), left: number(left) }) : t('Listed: {{count}}.', { count: number(chosen.length) });
    for (const id of ['icCopy', 'icCsv', 'icJson', 'icStix']) field(id).disabled = !chosen.length;
    showError(ignored.wrong.length ? t('This is not a network, so nothing is left out for it: {{text}}', { text: brief(ignored.wrong[0], 100) }) : '');
  }

  function saveAs(text, type, ending) {
    save(new Blob([text], { type }), `${saveName(source.name, 'text').replace(/\.(?:txt|log|md|eml|csv|html?)$/i, '')}-indicators.${ending}`);
    window.showToast?.(t('Downloaded!'), 'success');
  }
  function saveStix() {
    const { bundle, left } = toStix(chosen);
    if (!bundle.objects.length) { showError(t('STIX has no place for these kinds of indicators.')); return; }
    saveAs(JSON.stringify(bundle, null, 2), 'application/json', 'stix.json');
    if (left) field('icCount').textContent = t('STIX has no place for some kinds, so these are not in the file: {{count}}', { count: number(left) });
  }
  const asJson = () => JSON.stringify(chosen.map((item) => ({ kind: item.kind, value: write(item), count: item.count, firstLine: item.line, ports: item.ports.length ? item.ports.map(Number) : undefined, note: item.coin || item.note, fromUrl: item.derived || undefined })), null, 2);

  /* ---------- Reading ---------- */

  async function run(read) {
    const ticket = (opening += 1);
    const keepGoing = () => ticket === opening;
    showError('');
    resultEl.hidden = true;
    field('icStatus').textContent = t('Reading the text…');
    let next;
    let found;
    try {
      next = await read();
      if (!keepGoing()) return;
      let last = 0;
      found = await extract(next.text, { keepGoing, onProgress: (part) => { const now = Date.now(); if (now - last > 200 && keepGoing()) { last = now; field('icStatus').textContent = `${t('Reading the text…')} ${percent(part)}`; } } });
    } catch (error) {
      if (!keepGoing()) return;
      result = null;
      field('icStatus').textContent = '';
      showError(t(error instanceof PatternError ? ERRORS[error.code] : GONE));
      return;
    }
    if (!found || !keepGoing()) return;
    source = { name: next.name, size: next.size };
    result = found;
    shown = SHOWN;
    field('icKinds').replaceChildren();
    render();
    resultEl.hidden = false;
    field('icStatus').textContent = t('Done.');
  }

  const openFile = (file) => run(async () => ({ name: file.name, size: file.size, ...(await readText(file)) }));
  const openText = () => run(async () => {
    const text = field('icText').value;
    if (!text.trim()) throw new PatternError('empty');
    return { name: '', size: 0, text };
  });

  // A made-up report. Its names end in .example or belong to networks set aside for documents, but for the ones that show what is listed.
  const SAMPLE = ['Incident report (made up)', '', 'The mail came from billing[at]invoice-portal[.]example and led to', 'hxxps://invoice-portal[.]example/view.php?id=77, which served invoice.zip', '(SHA-256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08).', '',
    'The loader wrote C:\\Users\\Public\\Music\\update.exe and started itself from', 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\Updater.', 'It reached 198.51.100[.]7:8443 and 203.0.113.0/24, and used CVE-2021-44228', 'and T1059.001. An empty file (d41d8cd98f00b204e9800998ecf8427e) was left behind.', ''].join('\n');

  dropZone(field('icDrop'), field('icFile'), openFile);
  field('icRun').addEventListener('click', openText);
  field('icSample').addEventListener('click', () => { field('icText').value = SAMPLE; field('icPublic').checked = false; openText(); });
  for (const id of ['icKinds', 'icHosts', 'icPublic']) field(id).addEventListener('change', () => { if (result) { shown = SHOWN; renderRows(); } });
  field('icSafe').addEventListener('change', () => { if (result) renderRows(); });
  field('icIgnore').addEventListener('input', () => { if (result) { shown = SHOWN; renderRows(); } });
  field('icMore').addEventListener('click', () => { shown += 1000; renderRows(); });
  field('icCopy').addEventListener('click', () => { if (chosen.length) copyToClipboard(chosen.map(write).join('\n'), 'List'); });
  field('icCsv').addEventListener('click', () => { if (chosen.length) saveAs(`\ufeff${toCsv(chosen, write)}`, 'text/csv', 'csv'); });
  field('icJson').addEventListener('click', () => { if (chosen.length) saveAs(asJson(), 'application/json', 'json'); });
  field('icStix').addEventListener('click', () => { if (chosen.length) saveStix(); });
  window.addEventListener('toolkit:languagechange', render);
}());
