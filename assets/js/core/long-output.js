/*
   Toolkit: show only the beginning of a long result
   Browsers take seconds to lay out a text of 100,000 lines in a field, so of a
   long result the field gets the first lines and a note under it says so.
     const output = ToolkitLongOutput.attach(field, 'JSON');
     output.show(text)   puts a result in the field ('' clears it)
     output.text()       all of it, for the tool's own Copy and Download
   While a result is cut, field.wholeText has all of it (otherwise null);
   tool-io.js takes that, and so does copying everything in the field.
   Pages without a Download button pass { download: false }.
 */

window.ToolkitLongOutput = (function initLongOutput() {
  'use strict';

  const LINES = 2000;
  const LENGTH = 200000;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));
  const number = (value) => value.toLocaleString(document.documentElement.lang || 'en');

  /* { shown, lines, total }: the part to show, how many lines it has (0 when it ends inside a line)
     and how many there are. null when all of the text can be shown. */
  function cut(text) {
    let breaks = 0;
    let fits = 0;
    let end = 0; // where the last line that fits ends
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
      breaks += 1;
      if (breaks <= LINES && at <= LENGTH) { end = at; fits = breaks; }
    }
    if (breaks < LINES && text.length <= LENGTH) return null;
    // Ending at a line is nicer, unless a very long line would leave little to see.
    if (fits === LINES || end >= LENGTH / 2) return { shown: text.slice(0, end), lines: fits, total: breaks + 1 };
    const half = /[\uD800-\uDBFF]/.test(text[LENGTH - 1]); // never half of an emoji
    return { shown: text.slice(0, half ? LENGTH - 1 : LENGTH), lines: 0, total: breaks + 1 };
  }

  function attach(field, label, { download = true } = {}) {
    let whole = null;
    let shown = '';
    const note = document.createElement('p');
    note.className = 'error-msg error-msg--note long-output-note';
    note.setAttribute('role', 'status');
    note.hidden = true;
    field.after(note);
    // Anything else that writes to the field ends the cut result.
    Object.defineProperty(field, 'wholeText', { get: () => (whole !== null && field.value === shown ? whole : null) });

    function show(result) {
      const text = result.replace(/\r\n?/g, '\n'); // as a field keeps it
      const part = cut(text);
      whole = part ? text : null;
      shown = part ? part.shown : text;
      field.value = shown;
      note.hidden = !part;
      note.textContent = !part ? '' : [
        part.lines
          ? t('Only the first {{count}} of {{total}} lines are shown.', { count: number(part.lines), total: number(part.total) })
          : t('Only the first {{count}} characters are shown.', { count: number(LENGTH) }),
        download ? t('Copy and Download give the whole result.') : t('Copy gives the whole result.')
      ].join(' ');
    }

    // Select all and copy means all of it, also what is not shown.
    field.addEventListener('copy', (event) => {
      const text = field.wholeText;
      if (text === null || field.selectionStart > 0 || field.selectionEnd < field.value.length) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text);
      showToast(`${label} copied!`, 'success');
    });

    return Object.freeze({ show, text: () => field.wholeText ?? field.value });
  }

  return Object.freeze({ attach });
}());
