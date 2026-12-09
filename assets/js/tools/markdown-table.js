/* Toolkit: assets/js/tools/markdown-table.js
   Builds a Markdown or HTML table from an editable grid. Data can be pasted as
   CSV, as tab-separated cells copied from a spreadsheet, as a Markdown table or
   as an HTML table; each column can be aligned, and the Markdown can be padded
   so the pipes line up in plain text. */
(function initMarkdownTable() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const MAX_ROWS = 500;
  const MAX_COLUMNS = 30;
  const ALIGNMENTS = ['', 'left', 'center', 'right'];

  /* Parsing */

  // CSV or TSV as RFC 4180: quoted fields may hold the delimiter, quotes ("") and line breaks.
  function parseDelimited(text, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let index = 0;
    while (index < text.length) {
      const char = text[index];
      if (quoted) {
        if (char === '"' && text[index + 1] === '"') { field += '"'; index += 2; continue; }
        if (char === '"') { quoted = false; index += 1; continue; }
        field += char;
        index += 1;
        continue;
      }
      if (char === '"' && field === '') { quoted = true; index += 1; continue; }
      if (char === delimiter) { row.push(field); field = ''; index += 1; continue; }
      if (char === '\r' || char === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
        continue;
      }
      field += char;
      index += 1;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  // The delimiter that occurs most often, outside quotes, in the first line.
  function guessDelimiter(text) {
    if (text.includes('\t')) return '\t';
    const counts = { ',': 0, ';': 0, '|': 0 };
    let quoted = false;
    for (const char of text) {
      if (char === '"') quoted = !quoted;
      else if (!quoted && (char === '\n' || char === '\r')) break;
      else if (!quoted && char in counts) counts[char] += 1;
    }
    return Object.keys(counts).reduce((best, key) => (counts[key] > counts[best] ? key : best), ',');
  }

  const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

  // A Markdown row into cells: pipes inside code spans or escaped as \| stay in the cell.
  function splitMarkdownRow(line) {
    let text = line.trim();
    if (text.startsWith('|')) text = text.slice(1);
    if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
    const cells = [];
    let cell = '';
    let code = 0;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (char === '\\' && text[index + 1] === '|') { cell += '|'; index += 1; continue; }
      if (char === '`') {
        let run = 1;
        while (text[index + run] === '`') run += 1;
        if (!code) code = run;
        else if (code === run) code = 0;
        cell += '`'.repeat(run);
        index += run - 1;
        continue;
      }
      if (char === '|' && !code) { cells.push(cell); cell = ''; continue; }
      cell += char;
    }
    cells.push(cell);
    return cells.map((value) => value.trim().replace(/<br\s*\/?>/gi, '\n'));
  }

  function parseMarkdown(text) {
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    const at = lines.findIndex((line, index) => index > 0 && DELIMITER_ROW.test(line) && line.includes('-'));
    if (at < 1) return null;
    const align = splitMarkdownRow(lines[at]).map((cell) => {
      const left = cell.startsWith(':');
      const right = cell.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      return left ? 'left' : '';
    });
    const rows = [splitMarkdownRow(lines[at - 1]), ...lines.slice(at + 1).filter((line) => line.includes('|')).map(splitMarkdownRow)];
    return { rows, align };
  }

  function parseHtml(text) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const table = doc.querySelector('table');
    if (!table) return null;
    table.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
    const rows = [];
    const align = [];
    [...table.rows].forEach((tableRow, rowIndex) => {
      const cells = [];
      for (const cell of tableRow.cells) {
        const value = cell.textContent.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ').trim();
        const span = Math.max(1, Math.min(MAX_COLUMNS, Number(cell.colSpan) || 1));
        const side = (cell.getAttribute('align') || cell.style.textAlign || '').toLowerCase();
        if (rowIndex === 0 && ALIGNMENTS.includes(side)) align[cells.length] = side;
        cells.push(value, ...Array(span - 1).fill(''));
      }
      rows.push(cells);
    });
    return { rows, align: Array.from({ length: align.length }, (_, index) => align[index] || '') };
  }

  const FORMAT_NAMES = { html: 'an HTML table', markdown: 'a Markdown table', '\t': 'tab-separated cells', ',': 'CSV (comma separated)', ';': 'CSV (semicolon separated)', '|': 'pipe-separated text' };

  // Any supported text into { rows, align, format }, rows padded to the same width.
  function parse(text) {
    const source = text.replace(/^﻿/, '');
    let result = null;
    let format = '';
    if (/<table[\s>]/i.test(source)) { result = parseHtml(source); format = 'html'; }
    if (!result && source.includes('|')) { result = parseMarkdown(source); format = 'markdown'; }
    if (!result) { format = guessDelimiter(source); result = { rows: parseDelimited(source, format), align: [] }; }
    const rows = result.rows.filter((row) => row.some((cell) => cell.trim() !== ''));
    const width = Math.min(MAX_COLUMNS, Math.max(1, ...rows.map((row) => row.length)));
    return {
      rows: rows.slice(0, MAX_ROWS).map((row) => Array.from({ length: width }, (_, index) => (row[index] ?? '').trim())),
      align: Array.from({ length: width }, (_, index) => result.align[index] || ''),
      format,
      cut: rows.length > MAX_ROWS || result.rows.some((row) => row.length > MAX_COLUMNS)
    };
  }

  /* Output */

  // Width in a monospaced font: East Asian wide characters and emoji take two cells.
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
  const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}|[\u{20000}-\u{3FFFD}]/u;
  function displayWidth(text) {
    const parts = segmenter ? [...segmenter.segment(text)].map((part) => part.segment) : [...text];
    return parts.reduce((sum, part) => sum + (WIDE.test(part) ? 2 : /^\p{M}+$/u.test(part) ? 0 : 1), 0);
  }

  const markdownCell = (value) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

  function pad(text, width, align) {
    const gap = Math.max(0, width - displayWidth(text));
    if (align === 'right') return ' '.repeat(gap) + text;
    if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + text + ' '.repeat(Math.ceil(gap / 2));
    return text + ' '.repeat(gap);
  }

  function delimiter(width, align) {
    const dashes = Math.max(1, width - (align === 'center' ? 2 : align === 'left' || align === 'right' ? 1 : 0));
    if (align === 'center') return `:${'-'.repeat(dashes)}:`;
    if (align === 'left') return `:${'-'.repeat(dashes)}`;
    if (align === 'right') return `${'-'.repeat(dashes)}:`;
    return '-'.repeat(dashes);
  }

  function toMarkdown(rows, align, { aligned = true } = {}) {
    if (!rows.length) return '';
    const cells = rows.map((row) => row.map(markdownCell));
    const widths = cells[0].map((_, column) => (aligned ? Math.max(3, ...cells.map((row) => displayWidth(row[column]))) : 3));
    const line = (row) => `| ${row.map((cell, column) => (aligned ? pad(cell, widths[column], align[column]) : cell)).join(' | ')} |`;
    return [line(cells[0]), `| ${widths.map((width, column) => delimiter(width, align[column])).join(' | ')} |`, ...cells.slice(1).map(line)].join('\n');
  }

  const escapeHtml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function toHtml(rows, align) {
    if (!rows.length) return '';
    const cell = (tag, value, column) => {
      const style = align[column] ? ` style="text-align: ${align[column]}"` : '';
      return `<${tag}${style}>${escapeHtml(value).replace(/\r?\n/g, '<br>')}</${tag}>`;
    };
    const row = (values, tag) => `    <tr>\n${values.map((value, column) => `      ${cell(tag, value, column)}`).join('\n')}\n    </tr>`;
    const body = rows.slice(1);
    return ['<table>', '  <thead>', row(rows[0], 'th'), '  </thead>', ...(body.length ? ['  <tbody>', ...body.map((values) => row(values, 'td')), '  </tbody>'] : []), '</table>'].join('\n');
  }

  function transpose(rows, align) {
    const width = rows[0]?.length || 0;
    const result = Array.from({ length: width }, (_, column) => rows.map((row) => row[column] ?? ''));
    return { rows: result.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLUMNS)), align: Array.from({ length: Math.min(MAX_COLUMNS, rows.length) }, (_, index) => (index === 0 ? align[0] || '' : '')) };
  }

  window.ToolkitMarkdownTable = Object.freeze({ parse, parseDelimited, parseMarkdown, splitMarkdownRow, toMarkdown, toHtml, displayWidth, transpose });

  /* Page */

  const field = (id) => document.getElementById(id);
  const inputEl = field('mtInput');
  const importBtn = field('mtImport');
  const noteEl = field('mtNote');
  const gridEl = field('mtGrid');
  const formatEl = field('mtFormat');
  const alignedEl = field('mtAligned');
  const outputEl = field('mtOutput');
  const previewEl = field('mtPreview');
  const copyBtn = field('mtCopy');
  if (!gridEl || !outputEl) return;

  let rows = [['', '', ''], ['', '', ''], ['', '', '']];
  let align = ['', '', ''];

  function note(text, kind = '') {
    noteEl.textContent = text;
    noteEl.dataset.kind = kind;
    noteEl.hidden = !text;
  }

  function button(label, className, data) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.setAttribute('aria-label', label);
    element.title = label;
    element.textContent = '×';
    Object.assign(element.dataset, data);
    return element;
  }

  function renderGrid(focus) {
    const width = rows[0].length;
    const head = document.createElement('tr');
    head.append(document.createElement('td'));
    for (let column = 0; column < width; column += 1) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      const select = document.createElement('select');
      select.className = 'form-control form-select mt-align';
      select.dataset.column = String(column);
      select.setAttribute('aria-label', t(`Column ${column + 1} alignment`));
      [['', 'Default'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].forEach(([value, text]) => {
        const option = new Option(t(text), value, false, align[column] === value);
        select.append(option);
      });
      const remove = button(t(`Remove column ${column + 1}`), 'mt-remove', { removeColumn: String(column) });
      remove.disabled = width === 1;
      cell.append(select, remove);
      head.append(cell);
    }
    const body = rows.map((values, rowIndex) => {
      const row = document.createElement('tr');
      if (rowIndex === 0) row.className = 'mt-header-row';
      const lead = document.createElement('th');
      lead.scope = 'row';
      const remove = button(t(`Remove row ${rowIndex + 1}`), 'mt-remove', { removeRow: String(rowIndex) });
      remove.disabled = rows.length === 1;
      lead.append(remove);
      row.append(lead);
      values.forEach((value, column) => {
        const cell = document.createElement('td');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'mt-cell';
        input.value = value.replace(/\n/g, ' ↵ ');
        input.dataset.row = String(rowIndex);
        input.dataset.column = String(column);
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', t(rowIndex === 0 ? `Header, column ${column + 1}` : `Row ${rowIndex}, column ${column + 1}`));
        cell.append(input);
        row.append(cell);
      });
      return row;
    });
    const thead = document.createElement('thead');
    thead.append(head);
    const tbody = document.createElement('tbody');
    tbody.append(...body);
    gridEl.replaceChildren(thead, tbody);
    if (focus) gridEl.querySelector(`.mt-cell[data-row="${focus[0]}"][data-column="${focus[1]}"]`)?.focus();
  }

  function renderOutput() {
    const html = formatEl.value === 'html';
    const empty = rows.every((row) => row.every((cell) => !cell.trim()));
    outputEl.value = empty ? '' : html ? toHtml(rows, align) : toMarkdown(rows, align, { aligned: alignedEl.checked });
    alignedEl.disabled = html;
    copyBtn.disabled = empty;
    outputEl.dataset.saveAs = html ? 'table.html' : 'table.md';
    renderPreview(empty);
  }

  // Built from elements: the site's content security policy blocks style attributes in markup.
  function renderPreview(empty) {
    previewEl.hidden = empty;
    if (empty) { previewEl.replaceChildren(); return; }
    const table = document.createElement('table');
    const section = (tag, list, cellTag) => {
      const group = document.createElement(tag);
      for (const values of list) {
        const row = document.createElement('tr');
        values.forEach((value, column) => {
          const cell = document.createElement(cellTag);
          value.split('\n').forEach((line, index) => { if (index) cell.append(document.createElement('br')); cell.append(line); });
          if (align[column]) cell.style.textAlign = align[column];
          row.append(cell);
        });
        group.append(row);
      }
      return group;
    };
    table.append(section('thead', rows.slice(0, 1), 'th'));
    if (rows.length > 1) table.append(section('tbody', rows.slice(1), 'td'));
    previewEl.replaceChildren(table);
  }

  function update(focus) {
    renderGrid(focus);
    renderOutput();
  }

  function load(text) {
    if (!text.trim()) { note(t('Paste or type some data to import.'), 'error'); return; }
    const result = parse(text);
    if (!result.rows.length) { note(t('No rows were found in this text.'), 'error'); return; }
    rows = result.rows;
    align = result.align;
    const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
    note(`${t(`Read ${plural(rows.length, 'row')} and ${plural(rows[0].length, 'column')} from ${FORMAT_NAMES[result.format]}.`)}${result.cut ? ` ${t('Only the first 500 rows and 30 columns are kept.')}` : ''}`, result.cut ? 'warn' : 'ok');
    update();
  }

  gridEl.addEventListener('input', (event) => {
    const input = event.target.closest('.mt-cell');
    if (!input) return;
    rows[input.dataset.row][input.dataset.column] = input.value.replace(/ ↵ /g, '\n');
    renderOutput();
  });
  gridEl.addEventListener('change', (event) => {
    const select = event.target.closest('.mt-align');
    if (!select) return;
    align[select.dataset.column] = select.value;
    renderOutput();
  });
  gridEl.addEventListener('click', (event) => {
    const remove = event.target.closest('.mt-remove');
    if (!remove || remove.disabled) return;
    if (remove.dataset.removeRow) rows.splice(Number(remove.dataset.removeRow), 1);
    else {
      const column = Number(remove.dataset.removeColumn);
      rows.forEach((row) => row.splice(column, 1));
      align.splice(column, 1);
    }
    update();
  });
  // Enter moves down a row, adding one at the end; arrow keys move up and down.
  gridEl.addEventListener('keydown', (event) => {
    const input = event.target.closest('.mt-cell');
    if (!input || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = Number(input.dataset.row);
    const column = Number(input.dataset.column);
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (row === rows.length - 1) {
        if (event.key === 'ArrowDown' || rows.length >= MAX_ROWS) return;
        rows.push(Array(rows[0].length).fill(''));
        update([row + 1, column]);
      } else gridEl.querySelector(`.mt-cell[data-row="${row + 1}"][data-column="${column}"]`).focus();
    } else if (event.key === 'ArrowUp' && row > 0) {
      event.preventDefault();
      gridEl.querySelector(`.mt-cell[data-row="${row - 1}"][data-column="${column}"]`).focus();
    }
  });

  field('mtAddRow').addEventListener('click', () => {
    if (rows.length >= MAX_ROWS) return;
    rows.push(Array(rows[0].length).fill(''));
    update([rows.length - 1, 0]);
  });
  field('mtAddColumn').addEventListener('click', () => {
    if (rows[0].length >= MAX_COLUMNS) return;
    rows.forEach((row) => row.push(''));
    align.push('');
    update([0, rows[0].length - 1]);
  });
  field('mtTranspose').addEventListener('click', () => {
    ({ rows, align } = transpose(rows, align));
    update();
  });
  field('mtClear').addEventListener('click', () => {
    rows = [['', '', ''], ['', '', ''], ['', '', '']];
    align = ['', '', ''];
    inputEl.value = '';
    note('');
    update();
  });
  importBtn.addEventListener('click', () => load(inputEl.value));
  // Ctrl+Enter imports from the paste field only. The import button is not the page's primary
  // button, so the same keys in the grid never replace edited cells with the pasted text.
  inputEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
    event.preventDefault();
    load(inputEl.value);
  });
  formatEl.addEventListener('change', renderOutput);
  alignedEl.addEventListener('change', renderOutput);
  copyBtn.addEventListener('click', () => copyToClipboard(outputEl.value, formatEl.value === 'html' ? 'HTML' : 'Markdown'));
  // A file opened into the paste field (see tool-io.js) fires change and is imported at once,
  // as is pasted text when the field loses focus.
  inputEl.addEventListener('change', () => { if (inputEl.value.trim()) load(inputEl.value); });
  update();
}());
