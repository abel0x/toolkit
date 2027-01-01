/* Toolkit: assets/js/core/csv.js
   CSV as RFC 4180 describes it, for every tool that reads it. Nothing in a
   field is changed: spaces at either end stay, and a quote inside an unquoted
   field (5" pipe) is a character like any other. A quoted field may hold the
   delimiter, line breaks and doubled quotes; spaces between its quotes and the
   delimiter are not part of it. Input that cannot be read without guessing is
   an error that names its line. */
(function initToolkitCsv(root) {
  'use strict';

  const DELIMITERS = [',', ';', '\t', '|'];

  // The delimiter that appears most often in the first record, outside quotes.
  // Empty lines before that record do not count. Excel writes ";" wherever the
  // comma is the decimal sign.
  function detect(text) {
    const counts = new Map(DELIMITERS.map((delimiter) => [delimiter, 0]));
    let quoted = false;
    let start = true;
    let blank = true;
    let decimals = 0;
    let inCell = 0; // commas since the last other delimiter
    for (let at = 0; at < text.length; at += 1) {
      const char = text[at];
      if (char === '\n' || char === '\r') { if (quoted || blank) continue; break; }
      if (char !== ' ') blank = false;
      if (quoted) {
        if (char !== '"') continue;
        if (text[at + 1] === '"') at += 1; else quoted = false;
      } else if (counts.has(char)) {
        inCell = char === ',' ? inCell + 1 : 0;
        if (inCell === 1 && /\d/.test(text[at - 1] || '') && /\d/.test(text[at + 1] || '')) decimals += 1;
        counts.set(char, counts.get(char) + 1);
        start = true;
      }
      else if (char === '"' && start) { quoted = true; start = false; }
      else if (char !== ' ') start = false;
    }
    // 1,5;2,5: beside another delimiter, commas that stand only within numbers, one in each, are decimal signs.
    if (decimals && decimals === counts.get(',') && DELIMITERS.slice(1).some((delimiter) => counts.get(delimiter))) counts.set(',', 0);
    return DELIMITERS.reduce((best, delimiter) => (counts.get(delimiter) > counts.get(best) ? delimiter : best));
  }

  const fail = (message, line) => { throw new Error(`Line ${line}: ${message}`); };

  // An array of rows, each an array of strings. Empty lines are left out, and the
  // delimiter is worked out when none is given.
  function parse(text, delimiter) {
    let source = text.replace(/^\uFEFF/, '');
    // Excel's own first line, sep=;, names the delimiter and is no row.
    const [hint, named] = /^sep=([,;\t|])(?:\r\n|\n|\r)/i.exec(source) || [];
    if (hint) source = source.slice(hint.length);
    const separator = delimiter || named || detect(source);
    const rows = [];
    let line = hint ? 2 : 1;
    let row = [];
    let value = '';
    // 'start' of a field, 'plain' text, 'quoted' text, or 'closed' after the last quote.
    let state = 'start';
    let opened = 0;
    const endField = () => { row.push(value); value = ''; state = 'start'; };
    const endRow = () => {
      const blank = !row.length && state !== 'closed' && /^ *$/.test(value);
      endField();
      if (!blank) rows.push(row);
      row = [];
    };
    for (let at = 0; at < source.length; at += 1) {
      const char = source[at];
      const lineBreak = char === '\n' || char === '\r';
      const pair = char === '\r' && source[at + 1] === '\n';
      if (lineBreak) line += 1;
      if (state === 'quoted') {
        if (char === '"' && source[at + 1] === '"') { value += '"'; at += 1; }
        else if (char === '"') state = 'closed';
        else if (pair) { value += '\r\n'; at += 1; }
        else value += char;
      } else if (char === separator) endField();
      else if (lineBreak) { endRow(); if (pair) at += 1; }
      else if (state === 'closed') {
        if (char !== ' ') fail('There is text after a closing quote.', line);
      } else if (char === '"' && state === 'start') { value = ''; state = 'quoted'; opened = line; }
      else { value += char; if (char !== ' ') state = 'plain'; }
    }
    if (state === 'quoted') fail('A quoted field is not closed.', opened);
    if (row.length || value !== '' || state === 'closed') endRow();
    return rows;
  }

  // One name per column: a column without a header becomes column_3, and a header
  // that was already used becomes name_2, so that no column hides another.
  // same() says when two names are one (SQL does not tell ID from id).
  function columnNames(header, width, same = (name) => name) {
    const written = new Set(header.map(same));
    const used = new Set();
    const next = new Map(); // the number to try next for each name
    return Array.from({ length: width }, (_, index) => {
      const base = (header[index] ?? '').trim() ? header[index] : `column_${index + 1}`;
      const isWritten = base === header[index];
      let name = base;
      let count = next.get(same(base)) || 2;
      for (; used.has(same(name)) || (written.has(same(name)) && !(isWritten && name === base)); count += 1) name = `${base}_${count}`;
      next.set(same(base), count);
      used.add(same(name));
      return name;
    });
  }

  root.ToolkitCsv = Object.freeze({ detect, parse, columnNames });
}(globalThis));
