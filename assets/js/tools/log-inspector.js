/* Toolkit: assets/js/tools/log-inspector.js
   Opens a log of any size: levels, times, repeated messages, errors over time,
   a filter and the entries themselves. assets/js/core/log.js reads the file
   and reports codes; the words for them are here. No upload. */
(function initLogInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('liBody');
  if (!bodyEl || !window.ToolkitLog) return;
  const { open, read, find, timeline, extract, LogError, LEVELS } = window.ToolkitLog;
  const { lang, number, size, create, dropZone, readouts, findings, save, saveName, visible } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 100;
  const GROUPS_SHOWN = 10;
  const TEXT_SHOWN = 4000;
  const narrow = window.matchMedia('(max-width: 640px)');

  const ERRORS = { empty: 'This file has no entries: it is empty or holds only blank lines.', 'not-text': 'This is not a text file, so it cannot be read as a log.', archive: 'This is an archive. Unpack the log first, or save it with Archive Inspector.', 'gzip-damaged': 'This gzip file is damaged: nothing in it could be unpacked.' };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const FINDINGS = {
    'error-burst': 'Many errors at once: {{count}} in the minute from {{time}}.', gap: 'No entries for {{length}} after {{time}}, although they usually come much closer together.', limit: 'The log is longer: only its first {{count}} entries were read.', 'unpacked-limit': 'Reading stopped after 2 GB of unpacked data.',
    'gzip-damaged': 'The gzip data is damaged or cut short. What came before the damage is shown.', 'zero-bytes': 'Lines with zero bytes: {{count}}. They often remain after a crash or a power failure.', terminal: 'Lines with terminal commands that do more than set colours: {{count}}. Shown in a terminal, they could hide or change text.',
    'mixed-zones': 'Some times have a time zone and others do not. Those without one are treated as UTC, so the order may be wrong.', 'year-assumed': 'The times name no year. The year {{year}} was taken from the date of the file.', backwards: 'Entries more than a second older than the one before: {{count}}.', 'unknown-lines': 'Lines of no known form: {{count}}. They have no level and no time.',
    'long-lines': 'Lines over 256 KB: {{count}}. Only their beginning was examined.', 'invalid-text': 'Lines with characters that are not valid UTF-8: {{count}}.', repeated: 'One message makes up more than half of the log ({{count}} entries): {{text}}'
  };
  const SEVERITIES = { danger: 'Danger', warning: 'Warning', info: 'Note' };
  const LEVEL_NAMES = { none: 'No level', trace: 'Trace', debug: 'Debug', info: 'Info', warn: 'Warning', error: 'Error', fatal: 'Fatal' };
  const FORMATS = {
    access: 'Web server access log', json: 'JSON lines', logfmt: 'logfmt', syslog: 'syslog', 'syslog-5424': 'syslog (RFC 5424)', 'nginx-error': 'Nginx error log', 'apache-error': 'Apache error log', klog: 'Kubernetes (klog)', logcat: 'Android logcat', stamped: 'Lines with a time', clock: 'Lines with a time of day', leveled: 'Lines with a level', plain: 'Plain text'
  };

  const errorEl = field('liError');
  const resultEl = field('liResult');

  let file = null;
  let log = null;
  let opening = 0;
  let filtering = 0;
  let drawing = 0;
  let found = null; // the numbers of the entries that pass the filter
  let group = null; // the message chosen in the table
  let shown = SHOWN;
  let groupsShown = GROUPS_SHOWN;
  let chart = null;
  let current = 0; // the step of the chart the pointer or the keyboard is on

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  // Times with a zone are UTC; others are shown as they were written.
  const moment = (time, digits = 19) => { const date = new Date(time); return Number.isNaN(date.getTime()) ? '-' : date.toISOString().slice(0, digits).replace('T', ' '); };
  const suffix = () => (log.zone === 'utc' ? ' UTC' : '');
  const percent = (part, whole) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 1 }).format(part / whole);
  function duration(ms) {
    const minutes = Math.round(ms / 60000);
    if (ms < 60000) return t('{{count}} s', { count: number(ms / 1000, 1) });
    if (minutes < 60) return t('{{count}} min', { count: number(minutes) });
    if (minutes < 2880) return t('{{hours}} h {{minutes}} min', { hours: number(Math.floor(minutes / 60)), minutes: number(minutes % 60) });
    return t('{{count}} days', { count: number(ms / 86400000, 1) });
  }

  function render() {
    if (!log) return;
    field('liSource').textContent = `${visible(file.name)} · ${size(file.size)}`;
    const formats = Object.entries(log.formats).sort((a, b) => b[1] - a[1]);
    const errors = log.levels[5] + log.levels[6];
    readouts(field('liStats'), [
      [t('Entries'), number(log.count)], [t('Lines'), number(log.lineCount)],
      [t('Log format'), formats.slice(0, 3).map(([name, count]) => (formats.length > 1 ? `${t(FORMATS[name])} (${percent(count, log.count)})` : t(FORMATS[name]))).join(', '), formats.length > 1],
      [t('Errors'), `${number(errors)} (${percent(errors, log.count)})`], [t('Warnings'), number(log.levels[4])],
      log.first === null ? null : [t('First time'), moment(log.first) + suffix()], log.last === null ? null : [t('Last time'), moment(log.last) + suffix()], log.first === null ? null : [t('Duration'), duration(log.last - log.first)],
      log.first === null ? null : [t('Time zone'), log.zone === 'utc' ? t('Given, shown in UTC') : log.zone === 'mixed' ? t('Given in some entries') : t('Not given')]
    ]);
    findings(field('liFindings'), log.issues.map(({ level, code, count, values = {} }) => ({
      level, label: t(SEVERITIES[level]),
      text: t(FINDINGS[code], { count: number(count ?? values.count ?? 0), time: moment(values.time ?? values.from ?? 0, 16) + suffix(), length: duration(values.length || 0), year: String(values.year ?? ''), text: visible(values.text || '') })
    })));
    renderLevels();
    renderGroups();
    renderFound();
  }

  function renderLevels() {
    const before = new Map([...field('liLevels').querySelectorAll('input')].map((input) => [input.value, input.checked]));
    field('liLevels').replaceChildren(...LEVELS.map((name, index) => {
      if (!log.levels[index]) return null;
      const box = create('input', { type: 'checkbox', value: name });
      box.checked = before.get(name) ?? true;
      return create('label', { class: 'an-check' }, box, ' ', create('span', {}, `${t(LEVEL_NAMES[name])} (${number(log.levels[index])})`));
    }).filter(Boolean));
  }

  /* ---------- Messages counted together ---------- */

  function renderGroups() {
    const order = log.groups.map((item, index) => index).sort((a, b) => (log.groups[a].text === null) - (log.groups[b].text === null) || log.groups[b].count - log.groups[a].count || a - b);
    field('liGroups').replaceChildren(...order.slice(0, groupsShown).map((index) => {
      const item = log.groups[index];
      const show = create('button', { type: 'button', class: 'an-link', 'aria-pressed': String(group === index), 'aria-label': t('Show only these entries: {{count}}', { count: number(item.count) }) }, number(item.count));
      show.addEventListener('click', () => { group = group === index ? null : index; renderGroups(); apply(); });
      return create('tr', { class: group === index ? 'an-row--current' : null }, create('td', { class: 'an-number' }, show), levelCell(LEVELS[item.level]), create('td', { class: 'an-text' }, item.text === null ? t('All other messages') : visible(item.text) || '-'),
        create('td', { class: 'an-nowrap' }, Number.isNaN(item.from) ? '-' : moment(item.from)), create('td', { class: 'an-nowrap' }, Number.isNaN(item.to) ? '-' : moment(item.to)));
    }));
    field('liMoreGroups').hidden = order.length <= groupsShown;
  }

  const levelCell = (name) => create('td', { class: `an-nowrap${name === 'error' || name === 'fatal' ? ' an-bad' : name === 'warn' ? ' an-warn' : ''}` }, name === 'none' ? '-' : t(LEVEL_NAMES[name]));

  /* ---------- Entries ---------- */

  function renderFound() {
    if (!found) return;
    field('liFiltered').textContent = found.length === log.count ? '' : t('{{count}} of {{total}} entries match', { count: number(found.length), total: number(log.count) });
    renderChart();
    renderRows();
  }

  async function renderRows() {
    const ticket = (drawing += 1);
    const wanted = Math.min(shown, found.length);
    let entries;
    try {
      entries = await Promise.all(Array.from({ length: wanted }, (_, index) => read(log, found[index])));
    } catch {
      if (ticket === drawing) showError(t(GONE));
      return;
    }
    if (ticket !== drawing) return;
    bodyEl.replaceChildren(...entries.map((entry) => {
      const text = entry.text.length > TEXT_SHOWN ? entry.text.slice(0, TEXT_SHOWN) : entry.text;
      return create('tr', {}, create('td', { class: 'an-number' }, number(entry.line)), create('td', { class: 'an-nowrap' }, entry.time === null ? '-' : moment(entry.time, 23)), levelCell(entry.level),
        create('td', { class: 'an-text' }, `${text.split('\n').map((line) => visible(line.replace(/\r$/, ''))).join('\n')}${entry.cut || text !== entry.text ? '…' : ''}`));
    }));
    field('liCount').textContent = t('{{shown}} of {{total}} log entries shown', { shown: number(wanted), total: number(found.length) });
    field('liTableWrap').hidden = !found.length;
    field('liSave').disabled = !found.length;
    field('liMore').hidden = found.length <= shown;
  }

  /* ---------- The filter ---------- */

  // The fields hold a date and time without a zone, which here means the one the log is shown in.
  const timeIn = (id) => { const { value } = field(id); const time = value ? Date.parse(`${value.length === 16 ? `${value}:00` : value}Z`) : NaN; return Number.isNaN(time) ? null : time; };

  async function apply() {
    if (!log) return;
    const ticket = (filtering += 1);
    const levels = new Set([...field('liLevels').querySelectorAll('input:checked')].map((input) => input.value));
    const all = levels.size === field('liLevels').querySelectorAll('input').length;
    const to = timeIn('liTo');
    showError('');
    const status = field('liFiltered');
    if (field('liText').value) status.textContent = t('Searching…');
    let next;
    try {
      next = await find(log, { levels: all ? null : levels, from: timeIn('liFrom'), to: to === null ? null : to + 1000, group, text: field('liText').value },
        { keepGoing: () => ticket === filtering, onProgress: (part) => { if (ticket === filtering) status.textContent = `${t('Searching…')} ${percent(part, 1)}`; } });
    } catch {
      if (ticket === filtering) { status.textContent = ''; showError(t(GONE)); }
      return;
    }
    if (!next || ticket !== filtering) return;
    found = next;
    shown = SHOWN;
    renderFound();
  }

  function reset() {
    field('liText').value = field('liFrom').value = field('liTo').value = '';
    field('liLevels').querySelectorAll('input').forEach((input) => { input.checked = true; });
    group = null;
    if (log) { renderGroups(); apply(); }
  }

  /* ---------- Over time ---------- */

  const binStart = (index) => chart.from + index * chart.step;
  function renderChart() {
    chart = timeline(log, found, narrow.matches ? 40 : 96);
    field('liChart').hidden = !chart;
    if (!chart) return;
    const highest = chart.bins.reduce((most, bin) => Math.max(most, bin.total), 1);
    field('liBars').replaceChildren(...chart.bins.map((bin) => {
      const column = create('div', { class: 'an-bar' });
      for (const [kind, count] of [['error', bin.error], ['warn', bin.warn], ['other', bin.total - bin.error - bin.warn]]) {
        if (!count) continue;
        const part = create('span', { class: `an-bar__${kind}` });
        part.style.setProperty('height', `${(count / highest) * 97}%`);
        column.append(part);
      }
      return column;
    }));
    field('liScale').replaceChildren(create('span', {}, moment(binStart(0)) + suffix()), create('span', {}, moment(binStart(chart.bins.length) - 1) + suffix()));
    current = 0;
    field('liBar').textContent = t('Each bar covers {{length}}; the highest stands for {{count}}. Choose a bar to show its entries.', { length: duration(chart.step), count: number(highest) });
  }

  function point(index) {
    current = Math.min(chart.bins.length - 1, Math.max(0, index));
    const bin = chart.bins[current];
    [...field('liBars').children].forEach((column, place) => column.classList.toggle('an-bar--current', place === current));
    field('liBar').textContent = t('{{from}} to {{to}}. Entries: {{count}}, errors: {{errors}}, warnings: {{warnings}}', { from: moment(binStart(current)), to: moment(binStart(current + 1) - 1), count: number(bin.total), errors: number(bin.error), warnings: number(bin.warn) });
  }

  // Shows the entries of one bar by setting the two times of the filter.
  function choose() {
    field('liFrom').value = new Date(binStart(current)).toISOString().slice(0, 19);
    field('liTo').value = new Date(binStart(current + 1) - 1000).toISOString().slice(0, 19);
    apply();
  }

  const barAt = (event) => { const box = field('liBars').getBoundingClientRect(); const last = field('liBars').lastElementChild.getBoundingClientRect(); return Math.floor((event.clientX - box.left) / ((last.right - box.left) / chart.bins.length)); };
  field('liBars').addEventListener('pointermove', (event) => { if (chart) point(barAt(event)); });
  field('liBars').addEventListener('click', (event) => { if (chart && event.detail) { point(barAt(event)); choose(); } });
  field('liBars').addEventListener('keydown', (event) => {
    if (!chart) return;
    const moves = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: chart.bins.length - 1 };
    if (event.key in moves) { event.preventDefault(); point(moves[event.key]); } else if ((event.key === 'Enter' || event.key === ' ') && !event.ctrlKey && !event.metaKey) { event.preventDefault(); choose(); }
  });

  /* ---------- Saving ---------- */

  async function saveFound() {
    if (!log || !found?.length) return;
    const ticket = opening;
    showError('');
    try {
      const blob = await extract(log, found, { keepGoing: () => ticket === opening });
      if (!blob) return;
      // Reads the file now, so that a missing one is noticed here and not by the browser's download.
      if (log.blob.size) await log.blob.slice(0, 1).arrayBuffer();
      save(blob, `${saveName(file.name).replace(/\.(?:gz|log|txt)$/i, '')}-filtered.log`);
      window.showToast?.(t('Downloaded!'), 'success');
    } catch {
      showError(t(GONE));
    }
  }

  function report() {
    const iso = (time) => (time === null || Number.isNaN(time) ? undefined : `${new Date(time).toISOString().slice(0, -1)}${log.zone === 'utc' ? 'Z' : ''}`);
    return JSON.stringify({
      name: file.name, size: file.size, entries: log.count, lines: log.lineCount, complete: log.complete, formats: log.formats, timeZone: log.zone ?? undefined, first: iso(log.first), last: iso(log.last),
      levels: Object.fromEntries(LEVELS.map((name, index) => [name, log.levels[index]])), matching: found.length,
      findings: log.issues.map(({ level, code, count, values = {} }) => ({ level, code, count, ...values, time: iso(values.time ?? null), from: iso(values.from ?? null) })),
      messages: [...log.groups].filter((item) => item.text !== null).sort((a, b) => b.count - a.count).slice(0, 200).map((item) => ({ count: item.count, level: LEVELS[item.level], message: item.text, first: iso(item.from), last: iso(item.to) }))
    }, null, 2);
  }

  /* ---------- Opening ---------- */

  async function load(chosen) {
    const ticket = (opening += 1);
    filtering += 1;
    drawing += 1;
    showError('');
    resultEl.hidden = true;
    field('liStatus').textContent = t('Reading the log…');
    let next;
    try {
      let last = 0;
      next = await open(chosen, {
        keepGoing: () => ticket === opening,
        onProgress: (part) => { const now = Date.now(); if (now - last > 200 && ticket === opening) { last = now; field('liStatus').textContent = `${t('Reading the log…')} ${percent(Math.min(part, 1), 1)}`; } }
      });
    } catch (error) {
      if (ticket !== opening) return;
      log = null;
      field('liStatus').textContent = '';
      showError(t(error instanceof LogError ? ERRORS[error.code] : GONE));
      return;
    }
    if (ticket !== opening || !next) return;
    file = chosen;
    log = next;
    group = null;
    shown = SHOWN;
    groupsShown = GROUPS_SHOWN;
    field('liText').value = field('liFrom').value = field('liTo').value = '';
    field('liLevels').replaceChildren();
    found = new Uint32Array(log.count);
    for (let index = 0; index < log.count; index += 1) found[index] = index;
    render();
    resultEl.hidden = false;
    field('liStatus').textContent = t('Loaded.');
  }

  // Two hours of a small made-up service, with a failing database in the middle.
  function sample() {
    const lines = [];
    const start = Date.UTC(2026, 0, 15, 9, 0, 0);
    const add = (seconds, level, words) => lines.push([seconds, `${new Date(start + seconds * 1000).toISOString()} ${level} ${words}`]);
    for (let n = 0; n < 240; n += 1) add(n * 30, 'INFO', `request ${1000 + n} finished in ${12 + ((n * 37) % 90)} ms`);
    for (let n = 0; n < 24; n += 1) add(n * 290 + 7, 'DEBUG', `cache holds ${400 + n * 3} items`);
    for (let n = 0; n < 9; n += 1) add(3300 + n * 40, 'WARN', `queue is long: ${20 + n * 15} jobs waiting`);
    for (let n = 0; n < 26; n += 1) add(3602 + n * 2, 'ERROR', `cannot reach database at 10.0.0.5:5432, attempt ${n + 1}${n === 25 ? '\n    at connect (db.js:41)\n    at retry (db.js:88)' : ''}`);
    add(3660, 'INFO', 'database is back');
    return new File([`${lines.sort((a, b) => a[0] - b[0]).map((item) => item[1]).join('\n')}\n`], 'sample.log');
  }

  dropZone(field('liDrop'), field('liFile'), load);
  field('liSample').addEventListener('click', () => load(sample()));
  field('liApply').addEventListener('click', apply);
  field('liReset').addEventListener('click', reset);
  field('liLevels').addEventListener('change', apply);
  field('liText').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); apply(); } });
  field('liMore').addEventListener('click', () => { shown += SHOWN; renderRows(); });
  field('liMoreGroups').addEventListener('click', () => { groupsShown += 50; renderGroups(); });
  field('liSave').addEventListener('click', saveFound);
  field('liCopy').addEventListener('click', () => { if (log) copyToClipboard(report(), 'JSON'); });
  field('liDownload').addEventListener('click', () => {
    if (!log) return;
    save(new Blob([report()], { type: 'application/json' }), `${saveName(file.name)}-summary.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  narrow.addEventListener('change', () => { if (log && found) renderChart(); });
  window.addEventListener('toolkit:languagechange', render);
}());
