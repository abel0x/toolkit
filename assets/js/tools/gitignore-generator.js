/* Toolkit: assets/js/tools/gitignore-generator.js
   A .gitignore built from the github/gitignore templates in
   data/gitignore-templates.js. Templates are added in the order they are
   picked; a pattern repeated by a later template is left out unless a
   negation (!pattern) came between the two, since that repeat changes what
   Git ignores. The picked templates live in a hidden field so a shared link
   can bring them back. */
(function initGitignoreGenerator() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const GROUPS = [['languages', 'Languages'], ['frameworks', 'Frameworks and platforms'], ['tools', 'Tools and infrastructure'],
    ['editors', 'Editors and IDEs'], ['systems', 'Operating systems']];
  const data = window.TOOLKIT_GITIGNORE || { templates: [] };
  const byId = new Map(data.templates.map((template) => [template.id, template]));

  function build(ids, { comments = true, custom = '' } = {}) {
    const picked = ids.map((id) => byId.get(id)).filter(Boolean);
    const lines = [];
    // pattern -> index of the negation count when it was last written
    const seen = new Map();
    let negations = 0;
    let duplicates = 0;
    const add = (line) => {
      const pattern = line.trim();
      if (!pattern || pattern.startsWith('#')) {
        if (comments) lines.push(line);
        return;
      }
      if (pattern.startsWith('!')) negations += 1;
      else if (seen.get(pattern) === negations) { duplicates += 1; return; }
      seen.set(pattern, negations);
      lines.push(line);
    };
    if (picked.length) lines.push(`# ${picked.map((template) => template.name).join(', ')}`, '# Templates from https://github.com/github/gitignore');
    for (const template of picked) {
      lines.push('', `### ${template.name} ###`);
      template.text.split('\n').forEach(add);
    }
    const own = custom.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
    if (own) {
      lines.push('', '### Custom ###');
      own.split('\n').forEach(add);
    }
    // No run of blank lines, and none at the ends.
    const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    const patterns = text.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#')).length;
    return { text, templates: picked.length, patterns, duplicates };
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const searchEl = field('giSearch');
  const selectedEl = field('giSelected');
  const groupsEl = field('giGroups');
  const emptyEl = field('giEmpty');
  const clearBtn = field('giClear');
  const commentsEl = field('giComments');
  const customEl = field('giCustom');
  const outputEl = field('giOutput');
  const statsEl = field('giStats');
  const copyBtn = field('giCopy');

  window.ToolkitGitignore = Object.freeze({ build, templates: data.templates });
  if (!groupsEl || !outputEl) return;

  const chips = new Map();
  for (const [group, title] of GROUPS) {
    const section = document.createElement('div');
    section.className = 'gi-group';
    section.dataset.group = group;
    const heading = document.createElement('p');
    heading.className = 'gi-group-title';
    heading.id = `gi-group-${group}`;
    heading.textContent = t(title);
    const list = document.createElement('div');
    list.className = 'gi-chips';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-labelledby', heading.id);
    for (const template of data.templates.filter((item) => item.group === group)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'gi-chip';
      chip.textContent = template.name;
      chip.dataset.id = template.id;
      chip.setAttribute('aria-pressed', 'false');
      chips.set(template.id, chip);
      list.append(chip);
    }
    section.append(heading, list);
    groupsEl.append(section);
  }

  const selected = () => selectedEl.value.split(',').filter((id) => byId.has(id));

  function render() {
    const ids = selected();
    for (const [id, chip] of chips) chip.setAttribute('aria-pressed', String(ids.includes(id)));
    clearBtn.disabled = !ids.length;
    const result = build(ids, { comments: commentsEl.value === 'keep', custom: customEl.value });
    outputEl.value = result.text ? `${result.text}\n` : '';
    const parts = [];
    if (result.templates) parts.push(t(result.templates === 1 ? '1 template' : `${result.templates} templates`));
    if (result.text) parts.push(t(result.patterns === 1 ? '1 pattern' : `${result.patterns} patterns`));
    if (result.duplicates) parts.push(t(result.duplicates === 1 ? '1 repeated pattern left out' : `${result.duplicates} repeated patterns left out`));
    statsEl.textContent = parts.join(', ');
  }

  function toggle(id) {
    const ids = selected();
    selectedEl.value = (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]).join(',');
    render();
  }

  function filter() {
    const query = searchEl.value.trim().toLocaleLowerCase();
    let shown = 0;
    for (const section of groupsEl.children) {
      let visible = 0;
      for (const chip of section.querySelectorAll('.gi-chip')) {
        const match = !query || chip.textContent.toLocaleLowerCase().includes(query) || chip.dataset.id.toLocaleLowerCase().includes(query);
        chip.hidden = !match;
        if (match) visible += 1;
      }
      section.hidden = !visible;
      shown += visible;
    }
    emptyEl.hidden = shown > 0;
  }

  groupsEl.addEventListener('click', (event) => {
    const chip = event.target.closest('.gi-chip');
    if (chip) toggle(chip.dataset.id);
  });
  searchEl.addEventListener('input', filter);
  // Enter adds the first template the search shows, then clears the search.
  searchEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
    const first = [...chips.values()].find((chip) => !chip.hidden);
    if (!first || !searchEl.value.trim()) return;
    event.preventDefault();
    if (first.getAttribute('aria-pressed') !== 'true') toggle(first.dataset.id);
    searchEl.value = '';
    filter();
  });
  selectedEl.addEventListener('input', render);
  commentsEl.addEventListener('change', render);
  let timer = 0;
  customEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  clearBtn.addEventListener('click', () => { selectedEl.value = ''; render(); searchEl.focus(); });
  copyBtn.addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, '.gitignore');
    else showToast(t('Nothing to copy.'), 'error');
  });
  render();
}());
