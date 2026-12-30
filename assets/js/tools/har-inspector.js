/* Toolkit: assets/js/tools/har-inspector.js
   Opens a HAR network recording: its requests with their times and sizes, what
   went wrong, and which cookies, keys and passwords it holds, with a copy that
   leaves them out. assets/js/core/har.js reads and cleans; the words are here.
   No upload. */
(function initHarInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('hiBody');
  if (!bodyEl || !window.ToolkitHar) return;
  const { open, clean, cleanAddress, bodyOf, HarError, PHASES } = window.ToolkitHar;
  const { lang, number, size, create, dropZone, readouts, findings, save, saveName, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 200;
  const BODY_SHOWN = 20000;

  const ERRORS = {
    empty: 'This file is empty.', 'too-large': 'This recording is over 256 MB, more than this tool reads.', damaged: 'This file is damaged or incomplete: its JSON ends early or has a mistake.', 'not-json': 'This is not a HAR file. A HAR file is JSON text.',
    'not-har': 'This is JSON, but not a HAR recording: it has no list of requests.', 'too-deep': 'This recording is nested too deeply to be written again.'
  };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const FINDINGS = {
    'server-error': 'Requests the server failed on (status 500 and above): {{count}}.', failed: 'Requests without an answer: {{count}}. They were blocked, cancelled or the connection failed.', 'client-error': 'Requests the server refused (status 400 to 499): {{count}}.',
    insecure: 'Requests sent without encryption (http): {{count}}. Anyone on the way can read and change them.', slow: 'Requests that took a second or longer: {{count}}.', large: 'Answers of 1 MB or more: {{count}}.', uncompressed: 'Text answers sent without compression: {{count}}. With gzip or Brotli they would be much smaller.',
    redirect: 'Redirects: {{count}}. Each one costs another round trip.', repeated: 'Requests that load an address again: {{count}}.',
    'key-in-path': 'Addresses with a long random part in their path: {{count}}. It may be a key for one use, such as a link that resets a password. It stays in the cleaned copy; check these addresses before you share it.', unreadable: 'Entries that are not requests and were left out: {{count}}.'
  };
  const TAGS = { 'server-error': 'server error', failed: 'no answer', 'client-error': 'refused', insecure: 'not encrypted', slow: 'slow', large: 'large', uncompressed: 'not compressed', redirect: 'redirect', repeated: 'repeated', 'key-in-path': 'key in the path?' };
  const LEVELS = { danger: 'Error', warning: 'Warning', info: 'Note' };
  const TYPES = { document: 'Page', style: 'Style', script: 'Script', image: 'Image', font: 'Font', media: 'Audio or video', data: 'Data', socket: 'WebSocket', other: 'Other' };
  const SECRETS = {
    cookies: 'Cookie values found: {{places}}, different ones: {{count}}. With a session cookie someone else can use the account.', headers: 'Sign-in data and keys found in headers: {{places}}, different ones: {{count}}.',
    urls: 'Keys found in addresses: {{places}}, different ones: {{count}}.', fields: 'Passwords and keys found in bodies: {{places}}, different ones: {{count}}.'
  };
  const PHASE_NAMES = { blocked: 'Waiting in line', dns: 'DNS lookup', connect: 'Connecting', ssl: 'TLS handshake', send: 'Sending', wait: 'Waiting for the answer', receive: 'Receiving' };
  const OPTIONS = { cookies: 'hiCookies', headers: 'hiHeaders', urls: 'hiUrls', fields: 'hiFields', allParams: 'hiAllParams', requestBodies: 'hiRequestBodies', responseBodies: 'hiResponseBodies' };

  const errorEl = field('hiError');
  const resultEl = field('hiResult');

  let file = null;
  let har = null;
  let opening = 0;
  let shown = SHOWN;
  let cleaning = false;
  let removed = null; // what the last copy left out: { places, options }
  let chosen = null; // the entry whose details are open

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  const duration = (ms) => (ms === null ? '-' : ms >= 10000 ? t('{{count}} s', { count: number(ms / 1000, 1) }) : t('{{count}} ms', { count: number(ms, ms < 10 ? 1 : 0) }));
  const moment = (ms) => { const date = new Date(ms); return Number.isNaN(date.getTime()) ? '-' : `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`; };
  const options = () => Object.fromEntries(Object.entries(OPTIONS).map(([name, id]) => [name, field(id).checked]));

  function render() {
    if (!har) return;
    field('hiSource').textContent = `${visible(file.name)} · ${size(file.size)}`;
    readouts(field('hiStats'), [
      [t('Requests'), number(har.entries.length)], [t('Servers'), number(har.hosts)], har.duration === null ? null : [t('Duration'), duration(har.duration)],
      [t('Transferred'), har.transferKnown ? size(har.transferred) : t('at least {{size}}', { size: size(har.transferred) })], har.start === null ? null : [t('Recorded'), moment(har.start)],
      har.browser || har.creator ? [t('Made by'), brief(har.browser || har.creator)] : null
    ]);
    findings(field('hiFindings'), har.issues.map(({ level, code, count }) => ({ level, label: t(LEVELS[level]), text: t(FINDINGS[code], { count: number(count) }) })));
    field('hiClean').hidden = har.issues.some(({ level }) => level !== 'info');

    const { places, distinct, bodies } = har.secrets;
    const items = Object.keys(SECRETS).filter((kind) => places[kind]).map((kind) => ({ level: 'danger', label: t('Private'), text: t(SECRETS[kind], { count: number(distinct[kind]), places: number(places[kind]) }) }));
    field('hiNoSecrets').hidden = items.length > 0;
    if (bodies.request || bodies.response) items.push({ level: 'warning', label: t('Warning'), text: t('Bodies: {{requests}} of requests and {{responses}} of responses. They may hold names, messages and other personal data that no check can recognise.', { requests: number(bodies.request), responses: number(bodies.response) }) });
    if (bodies.messages) items.push({ level: 'warning', label: t('Warning'), text: t('WebSocket messages: {{count}}. They count as bodies.', { count: number(bodies.messages) }) });
    findings(field('hiSecrets'), items);
    renderRemoved();
    field('hiEmpty').hidden = har.entries.length > 0;
    field('hiTools').hidden = field('hiTableWrap').hidden = !har.entries.length;
    renderRows();
    renderDetails();
  }

  /* ---------- Requests ---------- */

  function filtered() {
    const wanted = field('hiFilter').value.toLowerCase();
    const type = field('hiType').value;
    const flagged = field('hiFlagged').checked;
    const list = har.entries.filter((entry) => (!wanted || entry.url.toLowerCase().includes(wanted)) && (!type || entry.type === type) && (!flagged || entry.issues.length));
    const sort = field('hiSort').value;
    const weight = sort === 'time' ? (entry) => entry.time ?? -1 : (entry) => entry.transferred ?? entry.size ?? -1;
    return sort === 'order' ? list : list.sort((a, b) => weight(b) - weight(a));
  }

  function row(entry) {
    const show = create('button', { type: 'button', class: 'an-link', 'aria-label': t('Show request {{index}}', { index: number(entry.index + 1) }) }, number(entry.index + 1));
    show.addEventListener('click', () => { chosen = entry; renderDetails(); renderRows(); field('hiDetailsTitle').focus(); });
    const address = create('td', { class: 'an-address' }, brief(entry.path));
    if (entry.host) address.append(create('span', { class: 'an-sub' }, brief(entry.host)));
    if (entry.issues.length) address.append(create('span', { class: 'an-tags' }, ...entry.issues.map((code) => create('span', { class: 'an-tag' }, t(TAGS[code])))));
    const when = create('td', { class: 'an-when' });
    if (entry.start !== null) {
      const share = (ms) => `${Math.min(100, Math.max(0, har.duration ? (ms / har.duration) * 100 : 0))}%`;
      const bar = create('div', { class: 'an-when__bar' });
      bar.style.setProperty('left', `min(calc(100% - 2px), ${share(entry.start - har.start)})`);
      bar.style.setProperty('width', share(entry.time || 0));
      when.append(`+${duration(entry.start - har.start)}`, create('div', { class: 'an-when__track', 'aria-hidden': 'true' }, bar));
    } else when.append('-');
    const bad = entry.status >= 500 || entry.issues.includes('failed');
    return create('tr', { class: chosen === entry ? 'an-row--current' : null }, create('td', {}, show), create('td', { class: 'an-nowrap' }, visible(entry.method.slice(0, 20))),
      create('td', { class: `an-number${bad ? ' an-bad' : entry.status >= 400 ? ' an-warn' : ''}`, title: brief(entry.error || entry.statusText) || null }, entry.status ? String(entry.status) : t('none')), address, create('td', { class: 'an-nowrap' }, t(TYPES[entry.type])),
      create('td', { class: 'an-number' }, entry.cached ? t('from cache') : entry.transferred === null ? '-' : size(entry.transferred)), create('td', { class: 'an-number' }, duration(entry.time)), when);
  }

  function renderRows() {
    const list = filtered();
    bodyEl.replaceChildren(...list.slice(0, shown).map(row));
    field('hiCount').textContent = t('{{shown}} of {{total}} requests shown', { shown: number(Math.min(shown, list.length)), total: number(har.entries.length) });
    field('hiMore').hidden = list.length <= shown;
  }

  /* ---------- One request ---------- */

  const rowsOf = (list) => (Array.isArray(list) ? list.filter((item) => item && typeof item === 'object') : []);
  const plain = (value) => (value === undefined || value === null ? '' : String(value));

  function table(title, list) {
    if (!list.length) return [];
    return [create('h3', { class: 'an-subhead' }, title), create('div', { class: 'an-table-wrap', role: 'region', tabindex: '0', 'aria-label': title },
      create('table', { class: 'an-table' }, create('thead', {}, create('tr', {}, create('th', { scope: 'col' }, t('Name')), create('th', { scope: 'col' }, t('Value')))),
        create('tbody', {}, ...list.slice(0, 500).map((item) => create('tr', {}, create('td', { class: 'an-nowrap' }, visible(plain(item.name).slice(0, 200))), create('td', { class: 'an-text' }, visible(plain(item.value).slice(0, 5000))))))))];
  }

  function bodyPart(title, holder) {
    const body = bodyOf(holder);
    if (!body) return [];
    const heading = create('h3', { class: 'an-subhead' }, title);
    if (body.binary) return [heading, create('p', { class: 'an-note' }, t('This body is not text.'))];
    const text = body.text.slice(0, BODY_SHOWN);
    const parts = [heading, create('pre', { class: 'an-body', tabindex: '0', role: 'region', 'aria-label': title }, text.split('\n').map(visible).join('\n'))];
    if (body.text.length > BODY_SHOWN) parts.push(create('p', { class: 'an-note' }, t('Only the first {{count}} characters are shown.', { count: number(BODY_SHOWN) })));
    return parts;
  }

  function renderDetails() {
    field('hiDetails').hidden = !chosen;
    if (!chosen) return;
    const entry = har.document.log.entries[chosen.index];
    const response = entry.response && typeof entry.response === 'object' ? entry.response : {};
    field('hiDetailsTitle').textContent = t('Request {{index}}', { index: number(chosen.index + 1) });
    readouts(field('hiDetailStats'), [
      [t('Address'), brief(chosen.url, 4000), true], [t('Method'), brief(chosen.method)], [t('Status'), chosen.status ? brief(`${chosen.status} ${chosen.statusText}`.trim()) : t('none')], chosen.error ? [t('Error'), brief(chosen.error)] : null,
      chosen.version ? [t('Protocol'), brief(chosen.version)] : null, chosen.mime ? [t('Content type'), brief(chosen.mime)] : null, chosen.size === null ? null : [t('Size of the content'), size(chosen.size)], chosen.encoding ? [t('Compression'), brief(chosen.encoding)] : null,
      chosen.address ? [t('Server address'), brief(chosen.address)] : null, chosen.redirect ? [t('Leads to'), brief(chosen.redirect, 4000), true] : null, [t('Duration'), duration(chosen.time)],
      ...PHASES.filter((phase) => chosen.timings[phase] !== null).map((phase) => [t(PHASE_NAMES[phase]), duration(chosen.timings[phase])])
    ]);
    field('hiDetailParts').replaceChildren(...table(t('Request headers'), rowsOf(entry.request.headers)), ...bodyPart(t('Request body'), entry.request.postData), ...table(t('Form fields'), rowsOf(entry.request.postData?.params)),
      ...table(t('Response headers'), rowsOf(response.headers)), ...bodyPart(t('Response body'), response.content));
  }

  /* ---------- The cleaned copy ---------- */

  function renderRemoved() {
    const list = field('hiRemoved');
    if (!removed) { list.replaceChildren(); return; }
    const { places, options: used } = removed;
    const { bodies } = har.secrets;
    const total = places.cookies + places.headers + places.urls + places.fields + places.elsewhere;
    const items = [{ level: 'info', label: t('Removed'), text: t('Values removed: {{count}}. Bodies removed: {{bodies}}.', { count: number(total), bodies: number(places.bodies) }) }];
    const left = (used.requestBodies ? 0 : bodies.request) + (used.responseBodies ? 0 : bodies.response) + (used.requestBodies && used.responseBodies ? 0 : bodies.messages);
    if (left) items.push({ level: 'warning', label: t('Warning'), text: t('The copy still holds bodies, which may contain personal data. Choose whole bodies above to leave them out.') });
    if (!(used.cookies && used.headers && used.urls && used.fields)) items.push({ level: 'danger', label: t('Private'), text: t('Some kinds of keys were not chosen, so the copy may still hold them.') });
    findings(list, items);
  }

  async function saveClean() {
    if (cleaning || !har) return;
    const ticket = opening;
    const used = options();
    cleaning = true;
    showError('');
    field('hiSave').disabled = true;
    field('hiCleaning').textContent = t('Making the copy…');
    try {
      // Lets the message show before the work begins.
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const result = await clean(har, used, { keepGoing: () => ticket === opening });
      if (!result || ticket !== opening) return;
      save(new Blob([result.text], { type: 'application/json' }), `${saveName(file.name).replace(/\.(?:har|json)$/i, '')}-cleaned.har`);
      removed = { places: result.places, options: used };
      renderRemoved();
      window.showToast?.(t('Downloaded!'), 'success');
    } catch (error) {
      if (ticket === opening) showError(t(error instanceof HarError ? ERRORS[error.code] : 'The copy could not be made. The browser may be out of memory.'));
    } finally {
      cleaning = false;
      field('hiSave').disabled = false;
      field('hiCleaning').textContent = '';
    }
  }

  // Addresses without their keys: a report is made to be passed on.
  function report() {
    return JSON.stringify({
      name: file.name, creator: har.creator || undefined, browser: har.browser || undefined, started: har.start === null ? undefined : new Date(har.start).toISOString(), durationMs: har.duration ?? undefined, transferredBytes: har.transferred,
      findings: har.issues.map(({ level, code, count }) => ({ level, code, count })), secrets: har.secrets.distinct,
      requests: har.entries.map((entry) => ({ number: entry.index + 1, method: entry.method, url: cleanAddress(entry.url), status: entry.status, type: entry.type, contentType: entry.mime || undefined, transferredBytes: entry.transferred ?? undefined, contentBytes: entry.size ?? undefined, timeMs: entry.time ?? undefined, startMs: entry.start === null ? undefined : entry.start - har.start, findings: entry.issues.length ? entry.issues : undefined }))
    }, null, 2);
  }

  /* ---------- Opening ---------- */

  async function load(chosenFile) {
    const ticket = (opening += 1);
    showError('');
    resultEl.hidden = true;
    field('hiStatus').textContent = t('Reading the recording…');
    let next;
    try {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      next = await open(chosenFile, { keepGoing: () => ticket === opening });
    } catch (error) {
      if (ticket !== opening) return;
      har = null;
      field('hiStatus').textContent = '';
      showError(t(error instanceof HarError ? ERRORS[error.code] : GONE));
      return;
    }
    if (ticket !== opening || !next) return;
    file = chosenFile;
    har = next;
    shown = SHOWN;
    removed = null;
    chosen = null;
    field('hiFilter').value = '';
    field('hiType').value = '';
    field('hiSort').value = 'order';
    field('hiFlagged').checked = false;
    render();
    resultEl.hidden = false;
    field('hiStatus').textContent = t('Loaded.');
  }

  // A short visit to a shop. Every name, key and password in it is made up.
  function sample() {
    const token = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJzYW1wbGUifQ.c2FtcGxlLXNpZ25hdHVyZQ';
    const request = (at, method, path, status, type, bytes, time, more = {}) => ({
      startedDateTime: new Date(Date.UTC(2026, 0, 15, 9, 30, 0, at)).toISOString(), time,
      request: { method, url: `https://shop.example${path}`, httpVersion: 'h2', cookies: [{ name: 'session', value: 'a1b2c3d4e5f6a7b8' }], headers: [{ name: 'Accept', value: '*/*' }, { name: 'Cookie', value: 'session=a1b2c3d4e5f6a7b8' }, ...(more.headers || [])], queryString: [], headersSize: -1, bodySize: -1, ...(more.post ? { postData: { mimeType: 'application/json', text: more.post } } : {}) },
      response: { status, statusText: '', httpVersion: 'h2', cookies: [], headers: [{ name: 'Content-Type', value: type }, ...(more.plain ? [] : [{ name: 'Content-Encoding', value: 'br' }])], content: { size: more.plain ? bytes : bytes * 3, mimeType: type, ...(more.answer ? { text: more.answer } : {}) }, redirectURL: '', headersSize: 180, bodySize: bytes },
      cache: {}, timings: { blocked: 1, dns: -1, connect: -1, ssl: -1, send: 1, wait: Math.round(time * 0.8), receive: Math.round(time * 0.2) - 2 }
    });
    const recording = { log: { version: '1.2', creator: { name: 'Toolkit sample', version: '1' }, pages: [], entries: [
      request(0, 'GET', '/', 200, 'text/html', 8200, 140), request(150, 'GET', '/style.css', 200, 'text/css', 12100, 60), request(155, 'GET', '/app.js', 200, 'text/javascript', 412000, 380, { plain: true }), request(160, 'GET', '/hero.jpg', 200, 'image/jpeg', 1840000, 1250, { plain: true }),
      request(600, 'POST', '/api/login', 200, 'application/json', 160, 210, { post: '{"user":"sample","password":"not-a-real-password-1"}', answer: `{"access_token":"${token}"}` }), request(830, 'GET', `/api/cart?token=${token}`, 200, 'application/json', 640, 90, { headers: [{ name: 'Authorization', value: `Bearer ${token}` }] }),
      request(930, 'GET', '/api/prices', 503, 'application/json', 60, 1900, { plain: true }), request(1500, 'GET', '/missing.png', 404, 'text/html', 300, 45)
    ] } };
    return new File([JSON.stringify(recording)], 'sample.har');
  }

  dropZone(field('hiDrop'), field('hiFile'), load);
  field('hiSample').addEventListener('click', () => load(sample()));
  field('hiSave').addEventListener('click', saveClean);
  for (const [id, type] of [['hiFilter', 'input'], ['hiType', 'change'], ['hiSort', 'change'], ['hiFlagged', 'change']]) field(id).addEventListener(type, () => { shown = SHOWN; if (har) renderRows(); });
  // What the last copy left out says nothing about the next one.
  for (const id of Object.values(OPTIONS)) field(id).addEventListener('change', () => { removed = null; if (har) renderRemoved(); });
  field('hiMore').addEventListener('click', () => { shown += SHOWN; renderRows(); });
  field('hiCopy').addEventListener('click', () => { if (har) copyToClipboard(report(), 'JSON'); });
  field('hiDownload').addEventListener('click', () => {
    if (!har) return;
    save(new Blob([report()], { type: 'application/json' }), `${saveName(file.name)}-requests.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  window.addEventListener('toolkit:languagechange', render);
}());
