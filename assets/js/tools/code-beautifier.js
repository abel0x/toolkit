/* Toolkit: assets/js/tools/code-beautifier.js
   HTML, CSS and JavaScript formatting with the vendored js-beautify bundle
   (vendor/js-beautify.min.js, window.beautifier). js-beautify changes only
   whitespace and line breaks. When the language is left on automatic, the
   first meaningful characters decide: a tag means HTML, a CSS rule or
   at-rule means CSS, anything else is formatted as JavaScript. */
(function initCodeBeautifier() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const NAMES = { html: 'HTML', css: 'CSS', js: 'JavaScript' };
  const CSS_AT_RULES = /^@(?:charset|import|namespace|media|supports|layer|container|font-face|font-feature-values|keyframes|-webkit-keyframes|page|property|counter-style|scope|starting-scope|starting-style|view-transition|position-try|tailwind|apply|use|forward|mixin|include)\b/i;
  // Words that open a JavaScript block, so "else {" or "class A {" is not read as a CSS selector.
  const JS_BLOCK_WORDS = /^(?:try|else|do|finally|class|switch|export|import|const|let|var|return|function|async|static|get|set|enum|interface|namespace|module|declare|type)\b/;

  // The text after any leading /* comments */, which CSS and JavaScript share.
  function stripLeading(text) {
    let rest = (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text).trimStart();
    while (rest.startsWith('/*')) {
      const end = rest.indexOf('*/', 2);
      if (end === -1) return '';
      rest = rest.slice(end + 2).trimStart();
    }
    return rest;
  }

  function detect(text) {
    const start = stripLeading(text);
    if (!start) return 'js';
    if (start.startsWith('<')) return 'html';
    if (CSS_AT_RULES.test(start)) return 'css';
    // A rule: a selector without JavaScript punctuation, then { and a declaration, a nested rule or }.
    const rule = /^([^{};=()'"`]+)\{\s*([^]*)$/.exec(start);
    if (rule) {
      const selector = rule[1].trim();
      const inside = rule[2];
      if (selector && !JS_BLOCK_WORDS.test(selector)
        && (/^(?:--)?[-a-z][-\w]*\s*:[^;{}]*(?:;|\}|$)/i.test(inside) || inside.startsWith('}')
          || /^[&.#:[*>~+a-z][^;{}]*\{/i.test(inside))) return 'css';
    }
    return 'js';
  }

  // blank is how many blank lines in a row to keep. The HTML formatter counts
  // blank lines; the CSS and JavaScript formatters count line breaks.
  function options(language, indent, wrap, blank) {
    const keep = Number(blank);
    return {
      indent_size: indent === 'tab' ? 1 : Number(indent),
      indent_char: indent === 'tab' ? '\t' : ' ',
      indent_with_tabs: indent === 'tab',
      wrap_line_length: Number(wrap),
      preserve_newlines: keep > 0,
      max_preserve_newlines: language === 'html' ? keep : keep + 1,
      end_with_newline: false,
      eol: '\n'
    };
  }

  class FormatError extends Error {}

  function format(text, language, indent = '2', wrap = '0', blank = '2') {
    if (!window.beautifier) throw new FormatError('The formatter did not load. Reload the page to try again.');
    const used = language === 'auto' ? detect(text) : language;
    let result;
    try {
      result = window.beautifier[used](text, options(used, indent, wrap, blank));
    } catch {
      throw new FormatError(`This code could not be formatted as ${NAMES[used]}.`);
    }
    return { text: result, language: used };
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const languageEl = field('cbLanguage');
  const indentEl = field('cbIndent');
  const wrapEl = field('cbWrap');
  const blankEl = field('cbBlank');
  const inputEl = field('cbInput');
  const outputEl = field('cbOutput');
  const errorEl = field('cbError');
  const statsEl = field('cbStats');
  const copyBtn = field('cbCopy');

  window.ToolkitCodeBeautifier = Object.freeze({ detect, options, format });
  if (!inputEl || !outputEl) return;
  const output = window.ToolkitLongOutput.attach(outputEl, 'Formatted code');

  const countLines = (text) => (text ? text.split('\n').length : 0);

  function render() {
    errorEl.hidden = true;
    statsEl.textContent = '';
    if (!inputEl.value.trim()) {
      output.show('');
      outputEl.dataset.saveAs = 'formatted.html';
      return;
    }
    try {
      const input = inputEl.value.replace(/\r\n?/g, '\n');
      const result = format(input, languageEl.value, indentEl.value, wrapEl.value, blankEl.value);
      output.show(`${result.text}\n`);
      // tool-io.js names the download after this.
      outputEl.dataset.saveAs = `formatted.${result.language}`;
      const name = t(NAMES[result.language]);
      const lines = countLines(result.text);
      const summary = lines === 1 ? t('1 line') : t(`${lines} lines`);
      statsEl.textContent = languageEl.value === 'auto' ? `${name} (${t('detected')}), ${summary}` : `${name}, ${summary}`;
    } catch (error) {
      if (!(error instanceof FormatError)) throw error;
      output.show('');
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  }

  let timer = 0;
  inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  for (const select of [languageEl, indentEl, wrapEl, blankEl]) select.addEventListener('change', render);
  copyBtn.addEventListener('click', () => {
    if (output.text()) copyToClipboard(output.text(), 'Formatted code');
    else showToast(t('Nothing to copy.'), 'error');
  });
  render();
}());
