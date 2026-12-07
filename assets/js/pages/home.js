/*
   TOOLKIT: assets/js/pages/home.js
   Homepage search + filter orchestration
   Every tool already has a card in index.html (build.py writes the
   ones that are not hand-written), so this script only filters them.
 */

(function initHubSearch() {
  'use strict';

  /* Element refs */
  const searchInput  = document.getElementById('hubSearch');
  const filterBtns   = document.querySelectorAll('.hub-filter-btn');
  const hubGrid      = document.getElementById('hubGrid');
  const noResults    = document.getElementById('hubNoResults');

  if (!hubGrid) return; // not on the homepage

  /* Tool count on every category tab */
  filterBtns.forEach((btn) => {
    const filter = btn.dataset.filter || 'all';
    const count = filter === 'all'
      ? hubGrid.querySelectorAll('.hub-card[data-cat]').length
      : hubGrid.querySelectorAll(`.hub-card[data-cat="${filter}"]`).length;
    const badge = document.createElement('span');
    badge.className = 'hub-filter-count';
    badge.textContent = String(count);
    btn.append(' ', badge);
  });

  /* State */
  let activeFilter = 'all';
  let searchQuery  = '';

  /* Helpers */
  function getCards() {
    return hubGrid.querySelectorAll('.hub-card[data-cat]');
  }

  function matchesFilter(card) {
    if (activeFilter === 'all') return true;
    return card.dataset.cat === activeFilter;
  }

  function matchesSearch(card) {
    if (!searchQuery) return true;
    const q = foldCase(searchQuery);
    const title = foldCase(card.querySelector('.hub-card-title')?.textContent || '');
    const desc  = foldCase(card.querySelector('.hub-card-desc')?.textContent  || '');
    const tags  = foldCase(card.dataset.tags || '');
    return title.includes(q) || desc.includes(q) || tags.includes(q);
  }

  function applyFilters() {
    const cards = getCards();
    let visible = 0;

    cards.forEach(card => {
      const show = matchesFilter(card) && matchesSearch(card);
      card.style.display = show ? '' : 'none';
      if (show) visible++;
    });

    if (noResults) {
      noResults.style.display = visible === 0 ? 'block' : 'none';
    }
  }

  /* Filter buttons */
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      activeFilter = btn.dataset.filter || 'all';
      applyFilters();
    });
  });

  /* Search input */
  if (searchInput) {
    let debounceTimer;
    searchInput.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        searchQuery = searchInput.value.trim();
        applyFilters();
      }, 150);
    });

    // Clear on Escape
    searchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        searchInput.value = '';
        searchQuery = '';
        applyFilters();
        searchInput.blur();
      }
    });
  }

  /* Category links (#category-security from tool breadcrumbs) */
  function selectCategoryFromHash() {
    const match = location.hash.match(/^#category-([a-z]+)$/);
    const button = match && [...filterBtns].find((btn) => btn.dataset.filter === match[1]);
    if (!button) return;
    button.click();
    // On phones the tabs scroll sideways: bring the chosen one into view.
    const row = button.closest('.hub-filter');
    if (row && row.scrollWidth > row.clientWidth) {
      row.scrollLeft += button.getBoundingClientRect().left - row.getBoundingClientRect().left - 16;
    }
  }

  window.addEventListener('hashchange', selectCategoryFromHash);

  /* Initial run */
  applyFilters();
  selectCategoryFromHash();
})();


/*
   Keyboard shortcut: press "/" to focus search
 */
(function initSearchShortcut() {
  'use strict';

  const searchInput = document.getElementById('hubSearch');
  if (!searchInput) return;

  document.addEventListener('keydown', e => {
    // Ignore if user is typing in another input / textarea
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;

    if (e.key === '/') {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
})();


/*
   Recently used tools: the tool finder keeps the last tools opened
   (toolkit-recent-tools-v1, see command-palette.js). For a visitor who has
   opened any, the "New in Toolkit" heading becomes two tabs, with
   "Recently used" shown first. The chips come from the home page's own
   cards, so their names are already in the page language.
 */
(function initRecentTools() {
  'use strict';

  const section = document.querySelector('.new-tools');
  const newList = section && section.querySelector('.new-tools__list');
  const heading = section && section.querySelector('.new-tools__title');
  if (!newList || !heading) return;

  const storageKey = 'toolkit-recent-tools-v1';
  const maxTools = 8;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
  const newTitle = heading.textContent;
  let tabs = null;

  function readSlugs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(parsed) ? parsed.filter((slug) => typeof slug === 'string' && /^[a-z0-9-]+$/.test(slug)) : [];
    } catch {
      return [];
    }
  }

  function chipFor(slug) {
    const card = document.querySelector(`#hubGrid a.hub-card[href="tools/${slug}.html"]`);
    if (!card) return null;
    const link = document.createElement('a');
    link.className = 'new-tools__link';
    link.href = card.getAttribute('href');
    const icon = document.createElement('span');
    icon.className = 'new-tools__icon';
    icon.setAttribute('aria-hidden', 'true');
    const svg = card.querySelector('.hub-card-icon svg');
    if (svg) icon.append(svg.cloneNode(true));
    link.append(icon, card.querySelector('.hub-card-title').textContent.trim());
    const item = document.createElement('li');
    item.append(link);
    return item;
  }

  function select(which, focus) {
    if (!tabs) return;
    for (const [name, tab] of Object.entries(tabs.buttons)) {
      const on = name === which;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      tabs.panels[name].hidden = !on;
    }
    tabs.clear.hidden = which !== 'recent';
    if (focus) tabs.buttons[which].focus();
  }

  function removeTabs() {
    if (!tabs) return;
    tabs.bar.remove();
    tabs.panels.recent.remove();
    // Unwrap the new-tools list from its panel.
    tabs.panels.new.replaceWith(newList);
    heading.classList.remove('sr-only');
    heading.textContent = newTitle;
    tabs = null;
  }

  function render() {
    const items = readSlugs().map(chipFor).filter(Boolean).slice(0, maxTools);
    if (!items.length) { removeTabs(); return; }
    if (tabs) { tabs.recentList.replaceChildren(...items); return; }

    // The heading stays for screen readers and names the section.
    heading.textContent = t('Recently used and new tools');
    heading.classList.add('sr-only');

    const bar = document.createElement('div');
    bar.className = 'new-tools__tabs';
    const list = document.createElement('div');
    list.className = 'new-tools__tablist';
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', t('Recently used and new tools'));
    const makeTab = (name, label) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'new-tools__tab';
      tab.id = `newToolsTab-${name}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `newToolsPanel-${name}`);
      tab.textContent = label;
      tab.addEventListener('click', () => select(name));
      return tab;
    };
    const buttons = { recent: makeTab('recent', t('Recently used')), new: makeTab('new', newTitle) };
    list.append(buttons.recent, buttons.new);
    list.addEventListener('keydown', (event) => {
      const order = ['recent', 'new'];
      const current = order.indexOf(event.target.id.replace('newToolsTab-', ''));
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = order[(current + 1) % 2];
      else if (event.key === 'Home') next = order[0];
      else if (event.key === 'End') next = order[1];
      if (next === null) return;
      event.preventDefault();
      select(next, true);
    });

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'new-tools__clear';
    clear.textContent = t('Clear');
    clear.setAttribute('aria-label', t('Clear recently used tools'));
    clear.addEventListener('click', () => {
      try { localStorage.removeItem(storageKey); } catch {}
      removeTabs();
      heading.tabIndex = -1;
      heading.focus();
    });
    bar.append(list, clear);

    // Each list sits in its own panel, so the lists keep their list semantics.
    const panel = (name) => {
      const box = document.createElement('div');
      box.className = 'new-tools__panel';
      box.id = `newToolsPanel-${name}`;
      box.setAttribute('role', 'tabpanel');
      box.setAttribute('aria-labelledby', buttons[name].id);
      return box;
    };
    const recentList = document.createElement('ul');
    recentList.className = 'new-tools__list';
    recentList.append(...items);
    const recent = panel('recent');
    recent.append(recentList);
    const fresh = panel('new');
    newList.replaceWith(fresh);
    fresh.append(newList);

    heading.after(bar);
    fresh.before(recent);
    tabs = { bar, clear, buttons, recentList, panels: { recent, new: fresh } };
    select('recent');
  }

  render();
  // Back from a tool page: a page restored from the back/forward cache still
  // shows the list it was left with.
  window.addEventListener('pageshow', (event) => { if (event.persisted) render(); });
  window.addEventListener('storage', (event) => { if (event.key === storageKey || event.key === null) render(); });
})();
