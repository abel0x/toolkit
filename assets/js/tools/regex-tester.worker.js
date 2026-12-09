/* Toolkit: assets/js/tools/regex-tester.worker.js
   Runs the Regex Tester's pattern off the page's main thread, so a pattern
   that backtracks for ever (such as (a+)+$) cannot freeze the tab: the page
   ends this worker when it takes too long. */
'use strict';

self.addEventListener('message', (event) => {
  const { id, pattern, flags, text, replacement } = event.data;
  let rx;
  try {
    rx = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
  } catch (error) {
    self.postMessage({ id, error: error.message });
    return;
  }
  const matches = [];
  let groups = null;
  for (const match of text.matchAll(rx)) {
    matches.push([match.index, match[0].length]);
    if (!groups) groups = match.slice(1);
  }
  // Replace as String.prototype.replace does: every match with g, else the first.
  const result = text.replace(new RegExp(pattern, flags), replacement);
  self.postMessage({ id, matches, groups, result });
});
