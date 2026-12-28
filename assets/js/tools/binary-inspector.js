/* Toolkit: assets/js/tools/binary-inspector.js
   Shows any file as bytes: a hex view that reads only the part on the screen,
   the values at the selected byte, a search for bytes or text, the printable
   strings, and how random each part of the file is. No upload. */
(function initBinaryInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const gridEl = field('biGrid');
  if (!gridEl || !window.ToolkitBinary) return;
  const { openSource, identify, IDENTIFY_BYTES, measure, findStrings, parseHexPattern, textPattern, search, valuesAt } = window.ToolkitBinary;
  const { lang, number, size, hex, create, dropZone, readouts, save, saveName, visible } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const ROWS = 24;
  const SHOWN_STRINGS = 200;
  const COPY_LIMIT = 1024 * 1024;
  const narrow = window.matchMedia('(max-width: 640px)');
  const columns = () => (narrow.matches ? 8 : 16);

  const byteCount = (count) => (count === 1 ? t('1 byte') : t('{{count}} bytes', { count: number(count) }));
  const errorEl = field('biError');
  const resultEl = field('biResult');
  const stringsBody = field('biStringsBody');

  let file = null;
  let source = null;
  let type = null;
  let stats = null;
  let opening = 0; // which file the work under way belongs to
  let top = 0; // the offset of the first row
  let anchor = 0; // the selection runs from anchor to cursor
  let cursor = 0;
  let drawing = 0;
  let matches = null;
  let matchIndex = -1;
  let matchLength = 0;
  let strings = null;
  let shownStrings = SHOWN_STRINGS;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  /* ---------- Overview ---------- */

  const KINDS = { image: 'Picture', audio: 'Sound', video: 'Video', document: 'Document', archive: 'Archive', executable: 'Program', font: 'Font', database: 'Database', network: 'Network capture', disk: 'Disk image', data: 'Data file', text: 'Plain text' };

  function renderOverview() {
    if (!file) return;
    field('biSource').textContent = `${visible(file.name)} · ${size(file.size)}`;
    const items = [
      [t('File type'), type ? `${type.name} (${t(KINDS[type.kind])})` : t('Not recognised')],
      type && [t('MIME type'), type.mime],
      [t('File size'), `${size(file.size)} (${byteCount(file.size)})`]
    ];
    if (stats) {
      const share = (count) => `${number(count)} (${new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 1 }).format(count / stats.size)})`;
      items.push([t('Entropy'), t('{{value}} of 8 bits per byte', { value: number(stats.entropy, 3) })], [t('Different byte values'), t('{{count}} of 256', { count: stats.distinct })], [t('Zero bytes'), share(stats.zeros)], [t('Text characters'), share(stats.printable)]);
    }
    readouts(field('biStats'), items);
    const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
    const noteEl = field('biNote');
    const differs = type && type.extensions?.length && extension && !type.extensions.includes(extension);
    noteEl.hidden = !differs;
    if (differs) noteEl.textContent = t('The name ends in .{{extension}}, but the content is {{type}}.', { extension: visible(extension), type: type.name });
    renderMap();
  }

  // One bar per block, as high as its entropy.
  function renderMap() {
    const mapEl = field('biMap');
    const canvas = field('biMapCanvas');
    mapEl.hidden = !stats || stats.blocks.length < 2;
    if (mapEl.hidden) return;
    const style = getComputedStyle(document.documentElement);
    const width = stats.blocks.length;
    const scale = Math.max(1, Math.floor(768 / width));
    canvas.width = width * scale;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = style.getPropertyValue('--text-secondary');
    stats.blocks.forEach((block, index) => {
      const height = Math.max(1, Math.round((block.entropy / 8) * 64));
      context.fillRect(index * scale, 64 - height, scale > 2 ? scale - 1 : scale, height);
    });
    const highest = stats.blocks.reduce((best, block) => (block.entropy > best.entropy ? block : best));
    const text = t('Highest: {{value}} bits at {{offset}}. Values near 8 mean compressed, encrypted or random data; text is usually between 4 and 5.', { value: number(highest.entropy, 2), offset: hex(highest.offset) });
    field('biMapNote').textContent = text;
    canvas.setAttribute('aria-label', `${t('Entropy along the file')}. ${text}`);
  }

  /* ---------- Hex view ---------- */

  const width = () => Math.max(8, (source.size - 1).toString(16).length);
  const lastTop = () => Math.max(0, Math.ceil(source.size / columns()) - ROWS) * columns();
  const cellAt = (offset) => gridEl.querySelector(`[data-offset="${offset}"]`);

  function markSelection() {
    const from = Math.min(anchor, cursor);
    const to = Math.max(anchor, cursor);
    const found = matches ? matches.offsets : [];
    // The matches near the page, for highlighting: offsets are in order.
    let low = 0;
    for (let high = found.length; low < high;) { const middle = (low + high) >> 1; if (found[middle] + matchLength <= top) low = middle + 1; else high = middle; }
    const hits = new Set();
    for (const end = top + ROWS * columns(); low < found.length && found[low] < end; low += 1) for (let index = 0; index < matchLength; index += 1) hits.add(found[low] + index);
    for (const cell of gridEl.querySelectorAll('[data-offset], [data-text]')) {
      const offset = Number(cell.dataset.offset ?? cell.dataset.text);
      cell.classList.toggle('an-hex--selected', offset >= from && offset <= to);
      cell.classList.toggle('an-hex--match', hits.has(offset));
      if (cell.dataset.offset) {
        cell.setAttribute('aria-selected', String(offset >= from && offset <= to));
        cell.tabIndex = offset === cursor ? 0 : -1;
      }
    }
    // Always one byte the Tab key can reach.
    if (!cellAt(cursor)) gridEl.querySelector('[data-offset]')?.setAttribute('tabindex', '0');
  }

  // The file can be moved or changed while its page is open: said once, never a silent stop.
  const guarded = (work) => async (...values) => {
    const ticket = opening;
    try {
      await work(...values);
    } catch {
      if (ticket !== opening) return;
      if (field('biMatches').textContent === t('Searching…')) field('biMatches').textContent = '';
      if (field('biStringsStatus').textContent === t('Searching…')) field('biStringsStatus').textContent = '';
      showError(t('This file could not be read. It may have been moved or changed; choose it again.'));
    }
  };

  async function drawPage({ focus = false } = {}) {
    const ticket = (drawing += 1);
    const count = columns();
    top = Math.min(Math.max(0, top - (top % count)), lastTop());
    const bytes = await source.read(top, ROWS * count);
    if (ticket !== drawing) return;
    const head = create('tr', {}, create('th', { scope: 'col' }, t('Offset')), ...Array.from({ length: count }, (_, index) => create('th', { scope: 'col' }, index.toString(16).toUpperCase())), create('th', { scope: 'col' }, t('As text')));
    const rows = [];
    for (let from = 0; from < bytes.length; from += count) {
      const row = create('tr', {}, create('th', { scope: 'row' }, (top + from).toString(16).toUpperCase().padStart(width(), '0')));
      const textCell = create('td', { class: 'an-hex__text' });
      for (let index = from; index < from + count; index += 1) {
        if (index >= bytes.length) { row.append(create('td', { class: 'an-hex__none' })); continue; }
        const byte = bytes[index];
        row.append(create('td', { 'data-offset': top + index, tabindex: '-1', class: byte ? 'an-hex__byte' : 'an-hex__byte an-hex__zero' }, byte.toString(16).toUpperCase().padStart(2, '0')));
        textCell.append(create('span', { 'data-text': top + index }, byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '·'));
      }
      row.append(textCell);
      rows.push(row);
    }
    gridEl.replaceChildren(create('thead', {}, head), create('tbody', {}, ...rows));
    field('biPosition').textContent = t('{{from}} to {{to}} of {{total}} bytes', { from: hex(top), to: hex(top + bytes.length - 1), total: number(source.size) });
    field('biPrev').disabled = top === 0;
    field('biNext').disabled = top >= lastTop();
    markSelection();
    if (focus) cellAt(cursor)?.focus();
  }

  async function renderValues() {
    const at = cursor;
    const little = document.querySelector('input[name="biOrder"]:checked').value === 'little';
    const bytes = await source.read(at, 16);
    if (at !== cursor) return;
    const values = valuesAt(bytes, little);
    const show = (value) => (value === null ? '-' : typeof value === 'bigint' ? new Intl.NumberFormat(lang()).format(value) : typeof value === 'number' ? (Object.is(value, -0) ? '-0' : new Intl.NumberFormat(lang(), { maximumSignificantDigits: 17, useGrouping: Number.isInteger(value), notation: value && (Math.abs(value) >= 1e21 || Math.abs(value) < 1e-6) && Number.isFinite(value) ? 'scientific' : 'standard' }).format(value)) : value);
    // A 32-bit float has about seven digits; more would only show rounding noise.
    const single = values.float32 === null || !Number.isFinite(values.float32) ? values.float32 : Number(values.float32.toPrecision(8));
    const leb = (item) => (item ? `${show(item.value)} (${byteCount(item.length)})` : '-');
    const time = (iso) => (iso ? `${iso.slice(0, 19).replace('T', ' ')} UTC` : '-');
    readouts(field('biValues'), [
      [t('Binary'), show(values.binary)], ['uint8 / int8', `${show(values.uint8)} / ${show(values.int8)}`], ['uint16 / int16', `${show(values.uint16)} / ${show(values.int16)}`], ['uint32 / int32', `${show(values.uint32)} / ${show(values.int32)}`],
      ['uint64', show(values.uint64)], ['int64', show(values.int64)], ['float16', show(values.float16)], ['float32', show(single)], ['float64', show(values.float64)],
      ['ULEB128', leb(values.uleb128)], ['SLEB128', leb(values.sleb128)], [t('UTF-8 character'), values.utf8 === null ? '-' : `${visible(values.utf8)} (U+${values.utf8.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`],
      [t('Unix time (32-bit)'), time(values.unixTime)], [t('Windows FILETIME'), time(values.fileTime)], [t('MS-DOS date and time'), values.dosTime || '-'], ['GUID', values.guid || '-']
    ]);
    const from = Math.min(anchor, cursor);
    const count = Math.abs(anchor - cursor) + 1;
    field('biSelection').textContent = count === 1 ? t('Selected: the byte at {{offset}} ({{decimal}})', { offset: hex(from), decimal: number(from) }) : t('Selected: {{from}} to {{to}}, {{count}} bytes', { from: hex(from), to: hex(from + count - 1), count: number(count) });
  }

  const select = guarded(async (offset, { extend = false, focus = false, reveal = false } = {}) => {
    if (!source) return;
    cursor = Math.min(Math.max(0, offset), source.size - 1);
    if (!extend) anchor = cursor;
    const count = columns();
    const inView = cursor >= top && cursor < top + ROWS * count;
    if (!inView) {
      // Moving by a row scrolls by a row; a jump leaves a few rows above.
      if (reveal) top = cursor - (cursor % count) - 4 * count;
      else if (cursor < top) top = cursor - (cursor % count);
      else top = cursor - (cursor % count) - (ROWS - 1) * count;
      await drawPage({ focus });
    } else {
      markSelection();
      if (focus) cellAt(cursor)?.focus();
    }
    await renderValues();
  });

  // "4096", "0x1000" or "1000h"; null when it is none of them.
  function parseOffset(text) {
    const value = text.trim().replace(/[\s_]/g, '');
    const match = /^0x([0-9a-f]+)$/i.exec(value) || /^([0-9a-f]+)h$/i.exec(value);
    if (match) return parseInt(match[1], 16);
    return /^\d+$/.test(value) ? Number(value) : null;
  }

  function goTo() {
    const input = field('biOffset');
    const offset = parseOffset(input.value);
    const wrong = offset === null || offset >= source.size;
    input.setAttribute('aria-invalid', String(wrong));
    if (wrong) { showError(offset === null ? t('Type an offset as a number (4096) or in hex (0x1000).') : t('The file ends at {{offset}}.', { offset: hex(source.size - 1) })); return; }
    showError('');
    select(offset, { reveal: true });
  }

  gridEl.addEventListener('keydown', (event) => {
    if (!event.target.dataset.offset || event.altKey) return;
    const count = columns();
    const jump = event.ctrlKey || event.metaKey;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -count, ArrowDown: count, PageUp: -ROWS * count, PageDown: ROWS * count, Home: jump ? -cursor : -(cursor % count), End: jump ? source.size : count - 1 - (cursor % count) };
    if (!(event.key in moves) || (jump && event.key !== 'Home' && event.key !== 'End')) return;
    event.preventDefault();
    // Up from the first row and down from the last stay where they are.
    const next = cursor + moves[event.key];
    if (['ArrowUp', 'ArrowDown'].includes(event.key) && (next < 0 || next >= source.size)) return;
    select(next, { extend: event.shiftKey, focus: true });
  });
  const offsetOf = (target) => { const cell = target.closest?.('[data-offset], [data-text]'); return cell ? Number(cell.dataset.offset ?? cell.dataset.text) : null; };
  gridEl.addEventListener('mousedown', (event) => {
    const offset = offsetOf(event.target);
    if (offset === null || event.button !== 0) return;
    event.preventDefault();
    select(offset, { extend: event.shiftKey, focus: true });
  });
  gridEl.addEventListener('mouseover', (event) => {
    const offset = offsetOf(event.target);
    if (offset !== null && event.buttons === 1) select(offset, { extend: true });
  });
  field('biPrev').addEventListener('click', guarded(() => { top -= ROWS * columns(); return drawPage(); }));
  field('biNext').addEventListener('click', guarded(() => { top += ROWS * columns(); return drawPage(); }));
  field('biGo').addEventListener('click', goTo);
  field('biOffset').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); goTo(); } });
  document.querySelectorAll('input[name="biOrder"]').forEach((input) => input.addEventListener('change', () => { if (source) renderValues(); }));
  field('biMapCanvas').addEventListener('click', (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const block = stats.blocks[Math.min(stats.blocks.length - 1, Math.floor(((event.clientX - box.left) / box.width) * stats.blocks.length))];
    if (block) select(block.offset, { reveal: true });
  });
  narrow.addEventListener('change', () => { if (source) drawPage(); });

  /* ---------- Copying the selection ---------- */

  const FORMATS = {
    hex: (bytes) => [...bytes].map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' '),
    c: (bytes) => `{ ${[...bytes].map((byte) => `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`).join(', ')} }`,
    base64: (bytes) => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); },
    text: (bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  };
  const selected = () => ({ from: Math.min(anchor, cursor), count: Math.abs(anchor - cursor) + 1 });
  field('biCopy').addEventListener('click', guarded(async () => {
    const { from, count } = selected();
    if (count > COPY_LIMIT) { showError(t('Up to 1 MB can be copied at once. Save the selection as a file instead.')); return; }
    showError('');
    copyToClipboard(FORMATS[field('biFormat').value](await source.read(from, count)), t('Selection'));
  }));
  field('biSave').addEventListener('click', () => {
    const { from, count } = selected();
    save(file.slice(from, from + count), `${saveName(file.name)}-${from.toString(16)}-${(from + count - 1).toString(16)}.bin`);
    window.showToast?.(t('Downloaded!'), 'success');
  });

  /* ---------- Search ---------- */

  function renderMatches() {
    const statusEl = field('biMatches');
    const total = matches ? matches.total : 0;
    if (!matches) statusEl.textContent = '';
    else if (!total) statusEl.textContent = t('No matches.');
    else {
      const values = { index: number(matchIndex + 1), total: number(total), shown: number(matches.offsets.length), offset: hex(matches.offsets[matchIndex]) };
      statusEl.textContent = matches.complete ? t('Match {{index}} of {{total}}, at {{offset}}', values) : t('Match {{index}} of the first {{shown}} ({{total}} in all), at {{offset}}', values);
    }
    field('biPrevMatch').disabled = field('biNextMatch').disabled = total < 2;
  }

  async function goToMatch(index) {
    matchIndex = (index + matches.offsets.length) % matches.offsets.length;
    anchor = matches.offsets[matchIndex];
    renderMatches();
    await select(anchor + matchLength - 1, { extend: true, reveal: true });
  }

  // Only the newest search counts: an older one may take longer to finish.
  let searching = 0;
  const runSearch = guarded(async () => {
    if (!source) return;
    const mine = (searching += 1);
    const kind = field('biSearchKind').value;
    const text = field('biSearch').value;
    const pattern = kind === 'hex' ? parseHexPattern(text) : textPattern(text, { encoding: kind, ignoreCase: field('biIgnoreCase').checked });
    field('biSearch').setAttribute('aria-invalid', String(!pattern));
    if (!pattern) {
      matches = null;
      renderMatches();
      showError(kind === 'hex' ? t('Type bytes as pairs of hex digits, such as DE AD ?? EF. ?? stands for any byte.') : t('Type the text to look for.'));
      return;
    }
    showError('');
    const ticket = opening;
    field('biMatches').textContent = t('Searching…');
    const found = await search(source, pattern, { keepGoing: () => ticket === opening && mine === searching });
    if (!found || mine !== searching) return;
    matches = found;
    matchLength = pattern.values.length;
    matchIndex = -1;
    if (found.total) {
      // The first match from the selected byte on, else the first of all.
      const next = found.offsets.findIndex((offset) => offset >= Math.min(anchor, cursor));
      await goToMatch(next < 0 ? 0 : next);
    } else {
      renderMatches();
      markSelection();
    }
  });
  field('biFind').addEventListener('click', runSearch);
  field('biSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); runSearch(); } });
  field('biNextMatch').addEventListener('click', () => goToMatch(matchIndex + 1));
  field('biPrevMatch').addEventListener('click', () => goToMatch(matchIndex - 1));
  field('biSearchKind').addEventListener('change', () => { field('biIgnoreCaseLabel').hidden = field('biSearchKind').value === 'hex'; });

  /* ---------- Strings ---------- */

  function filteredStrings() {
    const wanted = field('biStringsFilter').value.toLowerCase();
    return wanted ? strings.strings.filter((item) => item.text.toLowerCase().includes(wanted)) : strings.strings;
  }

  function renderStrings() {
    const statusEl = field('biStringsStatus');
    field('biStringsResult').hidden = !strings;
    if (!strings) { statusEl.textContent = ''; return; }
    const list = filteredStrings();
    const total = number(strings.total);
    statusEl.textContent = !strings.total ? t('No strings of this length.') : strings.complete ? t('{{total}} strings found, {{count}} shown', { total, count: number(Math.min(shownStrings, list.length)) })
      : t('{{total}} strings found; the first {{kept}} are kept, {{count}} shown', { total, kept: number(strings.strings.length), count: number(Math.min(shownStrings, list.length)) });
    stringsBody.replaceChildren(...list.slice(0, shownStrings).map((item) => {
      const jump = create('button', { type: 'button', class: 'an-link' }, hex(item.offset));
      jump.addEventListener('click', () => {
        anchor = item.offset;
        select(item.offset + item.length * (item.encoding === 'ASCII' ? 1 : 2) - 1, { extend: true, reveal: true });
        gridEl.scrollIntoView({ block: 'nearest' });
      });
      return create('tr', {}, create('td', {}, jump), create('td', {}, item.encoding), create('td', { class: 'an-text' }, item.text + (item.length > item.text.length ? '…' : '')));
    }));
    field('biStringsMore').hidden = list.length <= shownStrings;
    field('biStringsResult').hidden = !strings.total;
  }

  let listing = 0;
  const runStrings = guarded(async () => {
    if (!source) return;
    const mine = (listing += 1);
    const input = field('biMinLength');
    const minLength = Number(input.value);
    const wrong = !Number.isInteger(minLength) || minLength < 2 || minLength > 1000;
    input.setAttribute('aria-invalid', String(wrong));
    if (wrong) { showError(t('The shortest string must be between 2 and 1000 characters.')); return; }
    showError('');
    const kind = field('biStringsKind').value;
    const ticket = opening;
    field('biStringsStatus').textContent = t('Searching…');
    const found = await findStrings(source, { minLength, ascii: kind !== 'utf16', utf16: kind !== 'ascii', keepGoing: () => ticket === opening && mine === listing });
    if (!found || mine !== listing) return;
    strings = found;
    shownStrings = SHOWN_STRINGS;
    renderStrings();
  });
  field('biStrings').addEventListener('click', runStrings);
  field('biStringsFilter').addEventListener('input', () => { shownStrings = SHOWN_STRINGS; renderStrings(); });
  field('biStringsMore').addEventListener('click', () => { shownStrings += SHOWN_STRINGS; renderStrings(); });
  field('biStringsSave').addEventListener('click', () => {
    save(new Blob([filteredStrings().map((item) => `${hex(item.offset, 8)}\t${item.encoding}\t${item.text}\n`).join('')], { type: 'text/plain' }), `${saveName(file.name)}-strings.txt`);
    window.showToast?.(t('Downloaded!'), 'success');
  });

  /* ---------- Opening ---------- */

  async function load(chosen) {
    const ticket = (opening += 1);
    showError('');
    if (!chosen.size) { resultEl.hidden = true; file = null; source = null; showError(t('This file is empty.')); return; }
    try {
      const next = openSource(chosen);
      const head = await next.read(0, IDENTIFY_BYTES);
      if (ticket !== opening) return;
      file = chosen;
      source = next;
      type = identify(head);
      stats = null;
      matches = null;
      strings = null;
      top = anchor = cursor = 0;
      field('biStringsFilter').value = '';
      renderOverview();
      renderMatches();
      renderStrings();
      resultEl.hidden = false;
      await drawPage();
      await renderValues();
      field('biAnnounce').textContent = `${t('Loaded.')} ${visible(file.name)}`;
      const measured = await measure(openSource(chosen), { keepGoing: () => ticket === opening });
      if (!measured) return;
      stats = measured;
      renderOverview();
    } catch {
      if (ticket !== opening) return;
      resultEl.hidden = true;
      file = null;
      source = null;
      showError(t('This file could not be read. It may have been moved or changed; choose it again.'));
    }
  }

  // A small program-like file: a header, text in two encodings, a table and noise.
  function sample() {
    const bytes = new Uint8Array(4096);
    const view = new DataView(bytes.buffer);
    bytes.set([0x7f, 0x54, 0x4b, 0x49, 0x54, 1, 2, 0]);
    view.setUint32(8, 1767225600, true);
    view.setFloat64(16, Math.PI, true);
    const put = (text, at) => { for (let index = 0; index < text.length; index += 1) bytes[at + index] = text.charCodeAt(index); };
    put('Toolkit sample file, version 1.0', 32);
    put('https://example.com/update?channel=stable', 96);
    [...'Hidden in UTF-16'].forEach((character, index) => view.setUint16(192 + index * 2, character.charCodeAt(0), true));
    for (let index = 0; index < 256; index += 1) view.setUint16(1024 + index * 2, index * index, true);
    // The same noise every time, from a small generator.
    for (let at = 2048, value = 20261228; at < 4096; at += 1) { value = (Math.imul(value, 1103515245) + 12345) >>> 0; bytes[at] = value >>> 16; }
    return new File([bytes], 'sample.bin');
  }

  dropZone(field('biDrop'), field('biFile'), load);
  field('biSample').addEventListener('click', () => load(sample()));
  window.addEventListener('toolkit:languagechange', () => { if (source) { renderOverview(); renderMatches(); renderStrings(); drawPage(); renderValues(); } });
}());
