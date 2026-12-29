/* Toolkit: assets/js/core/analysis-ui.js
   window.ToolkitAnalysisUi: page parts the Analysis tools share: a drop zone,
   readouts, a list of findings, saving a file, and numbers in the page's
   language. It shows no text of its own; callers pass translated words. */
(function initAnalysisUi() {
  'use strict';

  const lang = () => document.documentElement.lang || 'en';
  const number = (value, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(value);
  const size = (bytes) => window.formatBytes(bytes, 1);
  const hex = (value, width = 0) => `0x${value.toString(16).toUpperCase().padStart(width, '0')}`;

  // create('td', { class: 'x', title: '…' }, 'text', node, …)
  function create(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') element.className = value;
      else element.setAttribute(name, value === true ? '' : value);
    }
    element.append(...children.filter((child) => child !== null && child !== undefined));
    return element;
  }

  // A drop zone with its hidden file input; use(file) gets the first file.
  function dropZone(zone, input, use) {
    const take = (files) => { if (files && files[0]) use(files[0]); };
    zone.addEventListener('click', () => input.click());
    // The input sits inside the zone: its own click must not open it again.
    input.addEventListener('click', (event) => event.stopPropagation());
    zone.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); input.click(); } });
    zone.addEventListener('dragover', (event) => { event.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (event) => { event.preventDefault(); zone.classList.remove('drag-over'); take(event.dataTransfer.files); });
    input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; take(files); });
  }

  // Readouts in a <dl class="dt-stats">: [label, value, wide?] each, already in the page's language.
  function readouts(list, items) {
    list.replaceChildren(...items.filter(Boolean).map(([label, value, wide]) => create('div', { class: wide ? 'dt-stat dt-stat--wide' : 'dt-stat' }, create('dt', {}, label), create('dd', {}, String(value)))));
  }

  // Findings as a list: { level: "danger" | "warning" | "info", label, text }.
  function findings(list, items) {
    list.replaceChildren(...items.map(({ level, label, text }) => create('li', { class: `an-finding an-finding--${level}` }, create('span', { class: 'an-finding__level' }, label), create('span', { class: 'an-finding__text' }, text))));
  }

  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = create('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // A file's name without its folders, safe to save as; never empty.
  function saveName(path, fallback = 'file') {
    // eslint-disable-next-line no-control-regex
    const name = path.split(/[\\/]/).filter(Boolean).pop()?.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
    // The ending says what the file is, so a very long name is cut before it.
    return (name?.length > 200 ? `${name.slice(0, 150)}${name.slice(-50)}` : name) || fallback;
  }

  // Text with control and direction characters shown as \u202E and the like,
  // so that a name on the page cannot pretend to be another.
  // eslint-disable-next-line no-control-regex
  const visible = (text) => text.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (character) => `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);

  /* The same, short enough to show: a file can hold a name of millions of characters, and drawing
     it would hold the page. Both ends stay, as the end of a name says what kind of file it is. */
  const brief = (text, most = 300) => (text.length <= most ? visible(text) : `${visible(text.slice(0, most - 100).replace(/[\ud800-\udbff]$/, ''))}…${visible(text.slice(-100).replace(/^[\udc00-\udfff]/, ''))}`);

  window.ToolkitAnalysisUi = Object.freeze({ lang, number, size, hex, create, dropZone, readouts, findings, save, saveName, visible, brief });
}());
