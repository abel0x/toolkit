/* Toolkit: assets/js/tools/http-message-diff.js
   Compares two HTTP requests or responses by what they mean.
   assets/js/core/http-message.js reads and compares and reports codes; the
   words for them are here. No upload. */
(function initHttpMessageDiff() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('hdBody');
  if (!bodyEl || !window.ToolkitHttpMessage) return;
  const { parse, compare } = window.ToolkitHttpMessage;
  const { number, create, readouts, findings, save, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 200;
  const VALUE_SHOWN = 2000;

  const WEIGHTS = { real: 'Real difference', varies: 'Changes every time', form: 'Same meaning' };
  const PARTS = { start: 'First line', query: 'Address parameter', headers: 'Header', cookie: 'Cookie', 'set-cookie': 'Set-Cookie', body: 'Body' };
  const CODES = {
    added: 'Only in the second message', removed: 'Only in the first message', changed: 'Different value', type: 'Another type of value', kind: 'One is a request, the other a response', status: 'Different status', method: 'Different method', path: 'Path', 'target-host': 'Server in the address', version: 'Another version of HTTP',
    reason: 'Another wording of the status', 'no-first-line': 'One message has no first line', attributes: 'Other cookie attributes', 'cookie-value': 'Another cookie value', 'name-case': 'Header names in another case', order: 'Another order', joined: 'One header instead of several', spelling: 'Written another way', boundary: 'Another boundary between the parts',
    framing: 'How the message is sent, not what it says', 'length-follows': 'Follows from the body', encoding: 'Encoded another way', 'json-form': 'JSON written another way', 'line-ends': 'Line breaks or spaces at line ends', 'repeated-keys': 'A name appears twice in one object; programs differ in which value counts', 'too-long': 'The texts differ too much to be compared line by line',
    'body-added': 'Only the second message has a body', 'body-removed': 'Only the first message has a body'
  };
  const BODIES = { same: 'The same', json: 'Compared as JSON', form: 'Compared as a form', multipart: 'Compared part by part', text: 'Compared line by line' };
  const NOTES = {
    version: ['warning', '{{name}} is not a version of HTTP.'], 'target-space': ['warning', 'The address contains a space, which has to be written %20.'], folded: ['warning', 'The header {{name}} goes on in the next line. RFC 9112 no longer allows this.'], 'no-colon': ['danger', 'A header line without a colon was skipped: {{name}}'],
    'name-space': ['danger', 'A space stands between the header name {{name}} and its colon. Servers must refuse this, since it is used for request smuggling.'], 'bad-name': ['danger', 'This header name has characters that are not allowed: {{name}}'], control: ['danger', 'The value of the header {{name}} contains control characters.'],
    'two-lengths': ['danger', 'Content-Length is given more than once with different values: {{name}}. This is a sign of request smuggling.'], 'bad-length': ['danger', 'Content-Length is not a number: {{name}}'], 'length-and-chunked': ['danger', 'Content-Length and Transfer-Encoding are both present. Programs may disagree on where the message ends, which request smuggling uses.'],
    'length-mismatch': ['warning', 'Content-Length does not match the body (stated / counted bytes): {{name}}'], 'no-host': ['warning', 'The Host header is missing. HTTP/1.1 requires it.'], 'two-hosts': ['danger', 'The Host header appears more than once. Servers must refuse this.'], chunked: ['info', 'The body was sent in chunks; they were joined.'],
    interim: ['info', 'An earlier answer was skipped: {{name}}'], 'more-messages': ['warning', 'Another response follows the first one. It is treated as the body; paste only one response.']
  };
  const LEVELS = { danger: 'Danger', warning: 'Warning', info: 'Note' };

  const errorEl = field('hdError');
  let messages = null;
  let result = null;
  let shown = SHOWN;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  const describe = (message) => (message.kind === 'request' ? visible([message.method, message.target].filter(Boolean).join(' ')) : message.kind === 'response' ? visible(`${message.status} ${message.reason}`.trim()) : t('Only headers'));
  const cut = (text) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);

  function render() {
    if (!result) return;
    const { real, varies, form } = result.counts;
    const verdict = field('hdVerdict');
    verdict.className = `an-verdict an-verdict--${real ? 'different' : 'same'}`;
    verdict.textContent = real ? t('The messages differ. Real differences: {{count}}.', { count: number(real) }) : varies || form ? t('No real differences: the messages mean the same.') : t('The messages are the same.');
    readouts(field('hdStats'), [
      [t('First message'), cut(describe(messages[0]))], [t('Second message'), cut(describe(messages[1]))], [t('Real differences'), number(real)], [t('Fields that change every time'), number(varies)], [t('Same meaning, written another way'), number(form)],
      [t('Bodies'), result.body ? t(BODIES[result.body]) : t('none')]
    ]);

    const notes = messages.flatMap((message, index) => {
      const grouped = new Map();
      for (const note of message.notes) { if (!grouped.has(note.code)) grouped.set(note.code, []); grouped.get(note.code).push(note); }
      return [...grouped].map(([code, list]) => {
        const [level, words] = NOTES[code];
        const where = list[0].line ? t('line {{line}}', { line: number(list[0].line) }) : '';
        const more = list.length > 1 ? ` ${t('The same on further lines: {{count}}.', { count: number(list.length - 1) })}` : '';
        return { level, label: t(LEVELS[level]), text: `${index ? t('Second message') : t('First message')}${where && `, ${where}`}: ${t(words, { name: brief(list[0].name || '') })}${more}` };
      });
    });
    field('hdNotes').hidden = !notes.length;
    findings(field('hdNoteList'), notes);
    field('hdDifferences').hidden = !(real + varies + form);
    renderRows();
  }

  const ORDER = { real: 0, varies: 1, form: 2 };
  const listed = () => (document.querySelector('input[name="hdShow"]:checked').value === 'real' ? result.changes.filter((change) => change.kind === 'real') : [...result.changes].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]));

  function renderRows() {
    const list = listed();
    const text = (value) => (value === null ? create('td', {}, '-') : value === '' ? create('td', { class: 'an-muted' }, t('empty')) : create('td', { class: 'an-text' }, value.length > VALUE_SHOWN ? `${visible(value.slice(0, VALUE_SHOWN))}…` : value.split('\n').map(visible).join('\n')));
    bodyEl.replaceChildren(...list.slice(0, shown).map((change) => {
      const where = create('td', {}, change.part === 'body' && /^\d+$/.test(change.name || '') && result.body !== 'json' && result.body !== 'form' ? t('Body, line {{line}}', { line: number(Number(change.name)) }) : t(PARTS[change.part]));
      const isLine = where.textContent !== t(PARTS[change.part]);
      if (change.name !== null && !isLine) where.append(create('span', { class: 'an-sub' }, visible(change.name.slice(0, 300)) || t('no name')));
      return create('tr', {}, create('td', { class: `an-nowrap${change.kind === 'real' ? ' an-warn' : ''}` }, t(WEIGHTS[change.kind])), where, create('td', { class: 'an-words' }, t(CODES[change.code])), text(change.a), text(change.b));
    }));
    const total = document.querySelector('input[name="hdShow"]:checked').value === 'real' ? result.counts.real : result.counts.real + result.counts.varies + result.counts.form;
    field('hdCount').textContent = t('{{shown}} of {{total}} differences shown', { shown: number(Math.min(shown, list.length)), total: number(total) });
    field('hdTableWrap').hidden = !list.length;
    field('hdMore').hidden = list.length <= shown;
  }

  function run() {
    showError('');
    const texts = [field('hdA').value, field('hdB').value];
    const next = texts.map(parse);
    result = null;
    field('hdResult').hidden = true;
    if (texts.some((text) => !text.trim())) { showError(t('Paste a message into both fields.')); return; }
    if (!next[0] || !next[1]) { showError(next[0] ? t('The second text is not an HTTP message: it has neither a first line such as "GET / HTTP/1.1" nor headers.') : t('The first text is not an HTTP message: it has neither a first line such as "GET / HTTP/1.1" nor headers.')); return; }
    messages = next;
    result = compare(next[0], next[1]);
    shown = SHOWN;
    render();
    field('hdResult').hidden = false;
  }

  function report() {
    const describeMessage = ({ kind, method, target, version, status, reason, notes }) => ({ kind, method: method ?? undefined, target: target ?? undefined, version: version ?? undefined, status: status ?? undefined, reason: reason || undefined, problems: notes.map(({ code, line, name }) => ({ code, line: line || undefined, detail: name })) });
    return JSON.stringify({ first: describeMessage(messages[0]), second: describeMessage(messages[1]), counts: result.counts, body: result.body, differences: result.changes.map(({ part, kind, code, name, a, b }) => ({ weight: kind, where: part, name: name ?? undefined, what: code, first: a ?? undefined, second: b ?? undefined })) }, null, 2);
  }

  const SAMPLES = [
    'HTTP/1.1 200 OK\nDate: Thu, 15 Jan 2026 09:30:00 GMT\nContent-Type: application/json; charset=UTF-8\nCache-Control: no-cache, max-age=0\nSet-Cookie: session=abc; Path=/; HttpOnly; Secure\nVary: Accept, Cookie\n\n{"user": {"id": 42, "name": "Mira", "roles": ["reader", "editor"]}, "active": true}\n',
    'HTTP/2 200\ndate: Thu, 15 Jan 2026 09:31:12 GMT\ncontent-type: application/json;charset=utf-8\nvary: cookie, accept\ncache-control: max-age=0, no-cache\nset-cookie: session=abc; path=/; httponly\n\n{"active": true, "user": {"id": "42", "name": "Mira", "roles": ["reader", "admin", "editor"]}}\n'
  ];

  field('hdCompare').addEventListener('click', run);
  field('hdSample').addEventListener('click', () => { [field('hdA').value, field('hdB').value] = SAMPLES; run(); });
  field('hdSwap').addEventListener('click', () => { [field('hdA').value, field('hdB').value] = [field('hdB').value, field('hdA').value]; if (result) run(); });
  document.querySelectorAll('input[name="hdShow"]').forEach((input) => input.addEventListener('change', () => { shown = SHOWN; if (result) renderRows(); }));
  field('hdMore').addEventListener('click', () => { shown += SHOWN; renderRows(); });
  field('hdCopy').addEventListener('click', () => { if (result) copyToClipboard(report(), 'JSON'); });
  field('hdDownload').addEventListener('click', () => {
    if (!result) return;
    save(new Blob([report()], { type: 'application/json' }), 'http-differences.json');
    window.showToast?.(t('Downloaded!'), 'success');
  });
  window.addEventListener('toolkit:languagechange', render);
}());
