/* Toolkit: assets/js/tools/archive-inspector.js
   Lists what is inside a ZIP, TAR or gzip archive without unpacking it to
   disk, warns about entries that could harm whoever unpacks it, and checks
   each entry against its checksum. assets/js/core/archive.js reads the
   formats and reports codes; the words for them are here. No upload. */
(function initArchiveInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('aiBody');
  if (!bodyEl || !window.ToolkitArchive) return;
  const { open, unpack, modeText, ArchiveError } = window.ToolkitArchive;
  const { lang, number, size, hex, create, dropZone, readouts, findings, save, saveName, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 200;
  const SAVE_LIMIT = 512 * 1024 * 1024;

  const ERRORS = {
    empty: 'This file is empty.',
    'not-archive': 'This is not an archive this tool can read. It opens ZIP, TAR, gzip and TAR.GZ files, and files built on ZIP such as JAR, APK, DOCX and EPUB.',
    unsupported: 'This is a {{name}} file. This tool does not open that format; it reads ZIP, TAR, gzip and TAR.GZ.',
    'zip-incomplete': 'This ZIP file has no end record, so its list of files is missing. The download was probably cut short.',
    'zip-split': 'This is one part of a ZIP archive split over several files. Join the parts first.',
    'gzip-damaged': 'This gzip file is damaged: nothing in it could be unpacked.',
    'gzip-truncated': 'This gzip file ends before any of its data. It is incomplete.',
    'tar-damaged': 'The first header of this TAR file is damaged, so it cannot be read.'
  };

  // What each finding means. {{count}} is the number of entries it concerns.
  const FINDINGS = {
    'path-traversal': 'Entries whose path leads out of the folder they are unpacked in ("../"): {{count}}. A careless program would overwrite files elsewhere (Zip Slip).',
    'absolute-path': 'Entries with an absolute path, such as /etc/passwd: {{count}}. A careless program would write to that exact place.',
    'link-outside': 'Links that point outside the folder they are unpacked in: {{count}}.',
    'through-link': 'Entries stored behind a link in the same archive: {{count}}. Unpacking them writes to wherever the link points.',
    overlap: 'Entries that share the same data in the file: {{count}}. Normal archives never do this; ZIP bombs do.',
    'header-mismatch': 'Entries whose own header disagrees with the archive\'s list about the name, size or method: {{count}}. Programs may show one thing and unpack another.',
    'ambiguous-end': 'The file holds more than one valid list of files. Different programs will show different contents.',
    'hidden-entry': 'A file that the archive\'s list leaves out: {{name}}, at {{offset}}. Most programs will not show it.',
    'disguised-program': 'Programs, or Office files with macros, whose name pretends to be a harmless document or picture, such as invoice.pdf.exe: {{count}}.',
    'hidden-character': 'Names with invisible characters or ones that reverse the text: {{count}}. They are shown here as codes such as \\u202E.',
    duplicate: 'Entries that repeat the path of an earlier one: {{count}}. Which one you get depends on the program.',
    'control-character': 'Names with control characters: {{count}}.',
    'case-collision': 'Names that differ from another only in upper and lower case: {{count}}. On Windows and macOS one replaces the other.',
    'deep-path': 'Paths more than 100 folders deep: {{count}}. Ordinary archives have none, and many programs fail or hang on them.',
    'long-name': 'Names longer than 255 characters or bytes: {{count}}. Linux counts bytes, and letters outside English take two to four. Most systems cannot store such names. They are shown shortened here and whole in the JSON report.',
    'high-ratio': 'The contents are {{ratio}} times larger than the archive. Make sure there is room before unpacking: ZIP bombs look like this.',
    device: 'Device files: {{count}}. An ordinary archive has no reason to hold them.',
    'special-mode': 'Files with the setuid or setgid bit: {{count}}. Unpacked as root, they run with their owner\'s rights.',
    'outside-file': 'Entries whose data would run into the archive\'s list or past the end of the file: {{count}}.',
    'prefix-data': '{{size}} of other data comes before the first entry, as in self-extracting archives.',
    'trailing-data': '{{size}} of other data follows the end of the archive, from {{offset}}.',
    'gap-data': '{{size}} of data between the entries belongs to none of them, at {{offset}}.',
    'count-mismatch': 'The archive says it holds {{declared}} entries, but {{found}} were found.',
    'directory-size': 'The archive states a wrong size for its list of files ({{declared}} bytes instead of {{found}}). Some programs will miss entries.',
    'header-damaged': 'A damaged header was found, so entries may be missing or unreadable.',
    'no-end': 'The closing blocks of the TAR are missing. The file may be incomplete.',
    truncated: 'The file ends too early: it is incomplete, and the last entries may be missing.',
    'gzip-checksum': 'The gzip checksum does not match: the contents are damaged.',
    'gzip-size': 'The size recorded at the end of the gzip data does not match what was unpacked.',
    'gzip-corrupt': 'The gzip data is damaged partway through. What came before the damage is listed.',
    limit: 'Only the first {{count}} entries are listed.',
    'unpacked-limit': 'Reading stopped after 8 GB of unpacked data. The list is incomplete.',
    encrypted: 'Encrypted entries: {{count}}. Their names and sizes are visible, but their contents cannot be checked here.',
    'script-suffix': 'Scripts with a second ending, such as index.html.js or data.csv.js: {{count}}. Web projects name files like this, but Windows runs a .js file when it is opened.',
    joiner: 'Names with joining characters (U+200C, U+200D): {{count}}. Persian and Indic words and emoji need them. They are shown here as codes such as \\u200D.',
    'windows-name': 'Names Windows does not allow, such as CON or names with a colon: {{count}}.',
    backslash: 'Names with a backslash: {{count}}. Windows treats it as a folder separator, other systems as part of the name.',
    'nested-archive': 'Archives inside this archive: {{count}}. Save one and open it here to look inside.',
    'unsupported-method': 'Entries packed with a method this tool cannot unpack: {{count}}. They are listed but not checked.',
    'signing-block': 'An Android signing block of {{size}} comes before the list of files, as in every signed APK.',
    updated: 'Entries that replace an earlier one with the same path, as an updated TAR has: {{count}}. The last one counts.',
    members: 'The file is made of {{count}} gzip parts, joined and checked in order.'
  };
  const LEVELS = { danger: 'Danger', warning: 'Warning', info: 'Note' };

  // Short words for the column that shows an entry's own findings.
  const TAGS = {
    'path-traversal': 'leaves the folder', 'absolute-path': 'absolute path', 'link-outside': 'link to outside', 'through-link': 'behind a link', overlap: 'shared data', 'header-mismatch': 'headers disagree',
    'disguised-program': 'disguised program', 'hidden-character': 'hidden characters', duplicate: 'repeated path', 'control-character': 'control characters', 'case-collision': 'same name, other case', 'deep-path': 'very deep path', 'long-name': 'very long name', 'script-suffix': 'script file', joiner: 'joining characters', device: 'device file',
    'special-mode': 'setuid or setgid', 'outside-file': 'data out of place', 'header-damaged': 'damaged header', truncated: 'cut short', encrypted: 'encrypted', 'windows-name': 'not allowed on Windows', backslash: 'backslash',
    'nested-archive': 'archive', 'unsupported-method': 'cannot be unpacked here', updated: 'replaces an earlier one'
  };
  const TYPES = { file: 'File', directory: 'Folder', symlink: 'Link', hardlink: 'Hard link', device: 'Device', other: 'Special file' };
  const CHECKS = {
    ok: 'Matches', 'no-checksum': 'Complete', checksum: 'Wrong checksum', size: 'Wrong size', corrupt: 'Damaged', truncated: 'Cut short', encrypted: 'Encrypted', unsupported: 'Not checked'
  };

  const errorEl = field('aiError');
  const resultEl = field('aiResult');
  const progressEl = field('aiProgress');

  let file = null;
  let archive = null;
  let opening = 0;
  let shown = SHOWN;
  let checking = false;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  const percent = (part, whole) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 1 }).format(part / whole);

  function issueText({ code, values = {}, count }) {
    const shownValues = {};
    for (const [name, value] of Object.entries(values)) shownValues[name] = name === 'offset' ? hex(value) : name === 'name' ? brief(value) : number(value);
    if (values.bytes !== undefined) shownValues.size = size(values.bytes);
    if (count !== undefined) shownValues.count = number(count);
    return t(FINDINGS[code], shownValues);
  }

  function render() {
    if (!archive) return;
    const count = (type) => archive.entries.filter((entry) => entry.type === type).length;
    const files = count('file');
    const folders = count('directory');
    const others = archive.entries.length - files - folders;
    field('aiSource').textContent = `${brief(file.name)} · ${size(file.size)}`;
    const uncompressed = archive.format === 'tar' ? null : archive.unpacked;
    readouts(field('aiStats'), [
      [t('Archive format'), archive.name], [t('Files'), number(files)], [t('Folders'), number(folders)], others ? [t('Links and other entries'), number(others)] : null,
      [t('Unpacked size'), size(archive.unpacked)],
      uncompressed > file.size ? [t('Size after compression'), percent(file.size, uncompressed)] : null,
      archive.verified !== undefined ? [t('gzip checksum'), t(archive.verified ? 'Matches' : 'Does not match')] : null,
      archive.comment ? [t('Comment'), brief(archive.comment, 2000), true] : null
    ]);
    findings(field('aiFindings'), archive.issues.map((issue) => ({ level: issue.level, label: t(LEVELS[issue.level]), text: issueText(issue) })));
    field('aiClean').hidden = archive.issues.some((issue) => issue.level !== 'info');
    // In a TAR no entry has a checksum: there is nothing to check one by one.
    field('aiCheck').hidden = archive.format !== 'zip';
    field('aiTableWrap').hidden = field('aiTools').hidden = !archive.entries.length;
    field('aiEmpty').hidden = archive.entries.length > 0;
    renderRows();
  }

  function filtered() {
    const wanted = field('aiFilter').value.toLowerCase();
    const flagged = field('aiFlagged').checked;
    return archive.entries.filter((entry) => (!wanted || entry.path.toLowerCase().includes(wanted)) && (!flagged || entry.issues.length || (entry.check && !['ok', 'no-checksum', 'unsupported', 'encrypted'].includes(entry.check))));
  }

  function row(entry) {
    const name = create('td', { class: 'an-text' }, brief(entry.path));
    if (entry.link !== undefined) name.append(create('span', { class: 'an-sub' }, `→ ${brief(entry.link)}`));
    if (entry.localPath !== undefined) name.append(create('span', { class: 'an-sub' }, t('its own header says: {{name}}', { name: brief(entry.localPath) })));
    if (entry.comment) name.append(create('span', { class: 'an-sub' }, brief(entry.comment)));
    if (entry.issues.length) name.append(create('span', { class: 'an-tags' }, ...entry.issues.map((code) => create('span', { class: 'an-tag' }, t(TAGS[code])))));
    const isFile = entry.type === 'file';
    const packing = entry.method === 'Stored' ? t('Stored') : entry.method;
    const method = entry.aes ? `${packing} + AES-${entry.aes}` : packing;
    const check = entry.check || (archive.format !== 'zip' ? null : undefined);
    const action = create('td');
    if (isFile && !entry.sparse && !entry.encrypted && (archive.format !== 'zip' || [0, 8].includes(entry.methodId))) {
      const button = create('button', { type: 'button', class: 'an-link', 'aria-label': `${t('Save')}: ${brief(entry.path)}` }, t('Save'));
      button.addEventListener('click', () => saveEntry(entry));
      action.append(button);
    }
    return create('tr', {}, name, create('td', {}, t(TYPES[entry.type])), create('td', { class: 'an-number', title: entry.size === 1 ? t('1 byte') : t('{{count}} bytes', { count: number(entry.size) }) }, isFile ? size(entry.size) : ''),
      create('td', { class: 'an-number' }, isFile && method && entry.size ? `${size(entry.packed)} (${percent(entry.packed, entry.size)})` : ''), create('td', {}, isFile ? method || '-' : ''),
      create('td', { class: 'an-nowrap' }, entry.modified ? `${entry.modified}${entry.utc ? ' UTC' : ''}` : '-'),
      create('td', { class: 'an-nowrap' }, [entry.mode === undefined ? '' : modeText(entry.mode), entry.owner && brief(entry.owner, 160)].filter(Boolean).join(' ') || '-'),
      create('td', { class: 'an-nowrap' }, entry.crc === undefined ? '-' : entry.crc.toString(16).toUpperCase().padStart(8, '0')),
      create('td', { class: `an-nowrap${check && !['ok', 'no-checksum', 'encrypted', 'unsupported'].includes(check) ? ' an-bad' : check === 'ok' ? ' an-good' : ''}` }, check ? t(CHECKS[check]) : '-'), action);
  }

  function renderRows() {
    const list = filtered();
    bodyEl.replaceChildren(...list.slice(0, shown).map(row));
    field('aiCount').textContent = t('{{shown}} of {{total}} entries shown', { shown: number(Math.min(shown, list.length)), total: number(archive.entries.length) });
    field('aiMore').hidden = list.length <= shown;
  }

  /* ---------- Checking and saving ---------- */

  async function checkAll() {
    if (checking || !archive) return;
    const ticket = opening;
    checking = true;
    field('aiCheck').disabled = true;
    const list = archive.entries.filter((entry) => entry.type !== 'directory');
    const totals = { sound: 0, bad: 0, skipped: 0 };
    try {
      for (const [index, entry] of list.entries()) {
        if (index % 20 === 0) progressEl.textContent = t('Checking {{index}} of {{total}}…', { index: number(index + 1), total: number(list.length) });
        const { status } = await unpack(archive, entry, { keep: false, keepGoing: () => ticket === opening });
        if (ticket !== opening) return;
        entry.check = status;
        totals[status === 'ok' ? 'sound' : ['encrypted', 'unsupported'].includes(status) ? 'skipped' : 'bad'] += 1;
      }
      const parts = [t('Entries that match their checksum: {{count}} of {{total}}.', { count: number(totals.sound), total: number(list.length) })];
      if (totals.bad) parts.push(t('Damaged: {{count}}.', { count: number(totals.bad) }));
      if (totals.skipped) parts.push(t('Not checked, because they are encrypted or packed with another method: {{count}}.', { count: number(totals.skipped) }));
      progressEl.textContent = parts.join(' ');
      progressEl.classList.toggle('an-bad', totals.bad > 0);
      renderRows();
    } catch {
      if (ticket === opening) { progressEl.textContent = ''; showError(t('This file could not be read. It may have been moved or changed; choose it again.')); }
    } finally {
      checking = false;
      field('aiCheck').disabled = false;
    }
  }

  async function saveEntry(entry) {
    showError('');
    if (entry.size > SAVE_LIMIT) { showError(t('Entries over 512 MB cannot be saved here. Unpack them with an archive program.')); return; }
    const ticket = opening;
    let result;
    try {
      result = await unpack(archive, entry, { keepGoing: () => ticket === opening });
    } catch {
      showError(t('This file could not be read. It may have been moved or changed; choose it again.'));
      return;
    }
    if (ticket !== opening || result.status === null) return;
    if (result.status !== 'ok' && result.status !== 'no-checksum') {
      entry.check = result.status;
      renderRows();
      showError(t('{{name}} was not saved: its contents are damaged ({{reason}}).', { name: brief(entry.path), reason: t(CHECKS[result.status]).toLocaleLowerCase(lang()) }));
      return;
    }
    // Always as plain data, so the browser never opens it.
    save(new Blob(result.parts, { type: 'application/octet-stream' }), saveName(entry.path));
    window.showToast?.(t('Downloaded!'), 'success');
  }

  function report() {
    return JSON.stringify({
      name: file.name, format: archive.format, size: file.size, unpackedSize: archive.unpacked, comment: archive.comment || undefined,
      findings: archive.issues.map(({ level, code, count, values }) => ({ level, code, count, ...values })),
      entries: archive.entries.map((entry) => ({
        path: entry.path, type: entry.type, size: entry.size, packedSize: entry.packed, method: entry.method || undefined, crc32: entry.crc === undefined ? undefined : entry.crc.toString(16).padStart(8, '0'),
        modified: entry.modified ? `${entry.modified}${entry.utc ? ' UTC' : ''}` : undefined, mode: entry.mode === undefined ? undefined : entry.mode.toString(8).padStart(4, '0'), owner: entry.owner, link: entry.link, encrypted: entry.encrypted || undefined,
        offset: entry.offset, findings: entry.issues.length ? entry.issues : undefined, check: entry.check
      }))
    }, null, 2);
  }

  /* ---------- Opening ---------- */

  async function load(chosen) {
    const ticket = (opening += 1);
    showError('');
    resultEl.hidden = true;
    progressEl.classList.remove('an-bad');
    field('aiStatus').textContent = t('Reading the archive…');
    let next;
    try {
      let last = 0;
      next = await open(chosen, {
        keepGoing: () => ticket === opening,
        onProgress: (part) => { const now = Date.now(); if (now - last > 200 && ticket === opening) { last = now; field('aiStatus').textContent = `${t('Reading the archive…')} ${percent(Math.min(part, 1), 1)}`; } }
      });
    } catch (error) {
      if (ticket !== opening) return;
      archive = null;
      field('aiStatus').textContent = '';
      showError(error instanceof ArchiveError ? t(ERRORS[error.code], { name: error.values.name }) : t('This file could not be read. It may have been moved or changed; choose it again.'));
      return;
    }
    if (ticket !== opening || !next) return;
    file = chosen;
    archive = next;
    shown = SHOWN;
    field('aiFilter').value = '';
    field('aiFlagged').checked = false;
    progressEl.textContent = '';
    field('aiStatus').textContent = '';
    render();
    resultEl.hidden = false;
    field('aiAnnounce').textContent = `${t('Loaded.')} ${brief(file.name)}`;
  }

  // An archive with a little of what this tool looks for. The programs in it are only text.
  function sample() {
    const text = (value) => new TextEncoder().encode(value);
    const blob = window.ToolkitZip.zip([
      { name: 'report/readme.txt', data: text('A sample archive. Nothing in it is harmful.\n') },
      { name: 'report/notes.txt', data: text('The entries below show what the inspector warns about.\n') },
      { name: 'report/Notes.txt', data: text('The same name in another case.\n') },
      { name: 'invoice.pdf.exe', data: text('not a program\n') },
      { name: '../../startup/run.sh', data: text('echo only text\n') }
    ]);
    return new File([blob], 'sample.zip');
  }

  dropZone(field('aiDrop'), field('aiFile'), load);
  field('aiSample').addEventListener('click', () => load(sample()));
  field('aiCheck').addEventListener('click', checkAll);
  field('aiFilter').addEventListener('input', () => { shown = SHOWN; if (archive) renderRows(); });
  field('aiFlagged').addEventListener('change', () => { shown = SHOWN; if (archive) renderRows(); });
  field('aiMore').addEventListener('click', () => { shown += SHOWN; renderRows(); });
  field('aiCopy').addEventListener('click', () => { if (archive) copyToClipboard(report(), 'JSON'); });
  field('aiDownload').addEventListener('click', () => {
    if (!archive) return;
    save(new Blob([report()], { type: 'application/json' }), `${saveName(file.name)}-contents.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  window.addEventListener('toolkit:languagechange', render);
}());
