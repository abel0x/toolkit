/* Toolkit: assets/js/tools/regex-tester.worker.js
   Runs the Regex Tester's pattern off the page's main thread, so a pattern
   that backtracks for ever (such as (a+)+$) cannot freeze the tab: the page
   ends this worker when it takes too long. Every error, including one thrown
   by the engine itself (a replacement too long for a string), is sent back as
   a message; the page treats only a worker that never loads as missing, and
   starts its clock when this one says it is ready. */
'use strict';

// Matches past this many are counted but not sent: the page could not draw them all.
const SEND_AT_MOST = 5000;

self.addEventListener('message', (event) => {
  const { id, pattern, flags, text, replacement } = event.data;
  try {
    const rx = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
    const matches = [];
    let count = 0;
    let groups = null;
    for (const match of text.matchAll(rx)) {
      count += 1;
      if (matches.length < SEND_AT_MOST) matches.push([match.index, match[0].length]);
      if (!groups) groups = match.slice(1);
    }
    // Replace as String.prototype.replace does: every match with g, else the first.
    const result = text.replace(new RegExp(pattern, flags), replacement);
    self.postMessage({ id, matches, count, groups, result });
  } catch (error) {
    self.postMessage({ id, error: error.message, invalid: error instanceof SyntaxError });
  }
});

self.postMessage({ ready: true });
