/* TOOLKIT: assets/js/tools/regex-tester.js */
(function initRegexTester() {
  'use strict';

  const patternInput = document.getElementById('regexPattern');
  const flagsInput   = document.getElementById('regexFlags');
  const testArea     = document.getElementById('regexTest');
  const highlight    = document.getElementById('regexHighlight');
  const stats        = document.getElementById('regexStats');
  const groups       = document.getElementById('regexGroups');
  const errorEl      = document.getElementById('regexError');
  const clearBtn     = document.getElementById('regexClearBtn');
  const replaceInput = document.getElementById('regexReplace');
  const resultArea   = document.getElementById('regexResult');
  const replaceCount = document.getElementById('regexReplaceCount');
  const resultCopy   = document.getElementById('regexResultCopyBtn');
  if (!patternInput) return;

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // The pattern runs in a worker, stopped after LIMIT ms, so a pattern that
  // backtracks for ever (such as (a+)+$) cannot freeze the tab.
  const LIMIT = 500;
  const workerUrl = new URL('regex-tester.worker.js', document.currentScript?.src || window.location.href);
  let worker = null;
  let job = 0;
  let busy = false;
  let timer = 0;
  let pending = { flags: '', text: '' };
  let noWorker = false;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    resultArea.value = '';
    replaceCount.textContent = '';
  }

  // What the worker does, for browsers without workers.
  function search(pattern, flags, text, replacement) {
    const rx = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
    const matches = [];
    let found = null;
    for (const m of text.matchAll(rx)) {
      matches.push([m.index, m[0].length]);
      if (!found) found = m.slice(1);
    }
    return { matches, groups: found, result: text.replace(new RegExp(pattern, flags), replacement) };
  }

  function render(flags, text, data) {
    const count = data.matches.length;

    // Build highlighted HTML
    let result = '';
    let last   = 0;
    data.matches.forEach(([index, length]) => {
      result += escapeHTML(text.slice(last, index));
      result += `<mark class="regex-match">${escapeHTML(text.slice(index, index + length))}</mark>`;
      last = index + length;
    });
    result += escapeHTML(text.slice(last));
    highlight.innerHTML = result;

    // Replace as String.prototype.replace does: every match with g, else the first.
    resultArea.value = data.result;
    const replaced = flags.includes('g') ? count : Math.min(count, 1);
    replaceCount.textContent = t(`${replaced} replacement(s) made`);

    // Stats
    stats.innerHTML = `<span class="match-count-badge">${count} match${count !== 1 ? 'es' : ''}</span>`;
    if (count === 0) stats.innerHTML += ' · <span class="ix-fa8d43">no matches found</span>';

    // Groups
    if (count > 0 && data.groups && data.groups.length) {
      let gHTML = '<div class="ix-b697f9">Capture groups (first match):</div>';
      data.groups.forEach((g, i) => {
        gHTML += `<span class="group-card"><span class="group-label">Group ${i+1}</span><span class="group-value" data-i18n-skip>${g === undefined ? '<em>undefined</em>' : escapeHTML(String(g))}</span></span>`;
      });
      groups.innerHTML = gHTML;
    }
  }

  function startWorker() {
    worker = new Worker(workerUrl);
    // A worker that cannot load (an old cached page, a file:// copy) falls back to the page.
    worker.addEventListener('error', () => {
      noWorker = true;
      stopWorker();
      runRegex();
    });
    worker.addEventListener('message', (event) => {
      const data = event.data;
      if (data.id !== job) return;
      busy = false;
      clearTimeout(timer);
      if (data.error) showError('Invalid regex: ' + data.error);
      else render(pending.flags, pending.text, data);
    });
  }

  function stopWorker() {
    worker?.terminate();
    worker = null;
    busy = false;
  }

  function runRegex() {
    clearTimeout(timer);
    errorEl.hidden = true;
    highlight.textContent = '';
    stats.innerHTML = '';
    groups.innerHTML = '';

    const pattern = patternInput.value;
    const flags   = [...new Set(flagsInput.value.replace(/[^dgimsuvy]/g, ''))].join('');
    const text    = testArea.value;
    const replacement = replaceInput.value;

    if (!pattern) {
      job += 1;
      resultArea.value = '';
      replaceCount.textContent = '';
      return;
    }

    try {
      new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
    } catch (e) {
      job += 1;
      showError('Invalid regex: ' + e.message);
      return;
    }

    if (!window.Worker || noWorker) {
      render(flags, text, search(pattern, flags, text, replacement));
      return;
    }
    // A run still going may be stuck; start afresh rather than queue behind it.
    if (busy) stopWorker();
    if (!worker) startWorker();
    const id = ++job;
    busy = true;
    // The worker's reply carries the matches; the page keeps what it needs to draw them.
    pending = { flags, text };
    worker.postMessage({ id, pattern, flags, text, replacement });
    timer = setTimeout(() => {
      if (id !== job || !busy) return;
      stopWorker();
      showError(t('The pattern took longer than half a second on this text and was stopped. It probably backtracks too much: nested repeats such as (a+)+ try every way to split the text.'));
    }, LIMIT);
  }

  if (window.Worker) startWorker();
  patternInput.addEventListener('input', runRegex);
  flagsInput.addEventListener('input', runRegex);
  testArea.addEventListener('input', runRegex);
  replaceInput.addEventListener('input', runRegex);
  resultCopy.addEventListener('click', () => copyToClipboard(resultArea.value, 'Result'));

  // Sync scroll of highlight with textarea
  testArea.addEventListener('scroll', () => {
    highlight.scrollTop = testArea.scrollTop;
    highlight.scrollLeft = testArea.scrollLeft;
  });

  clearBtn.addEventListener('click', () => {
    patternInput.value = '';
    flagsInput.value = '';
    testArea.value = '';
    replaceInput.value = '';
    runRegex();
  });
}());
