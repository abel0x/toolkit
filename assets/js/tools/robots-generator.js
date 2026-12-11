/* Toolkit: assets/js/tools/robots-generator.js
   robots.txt for one user agent: Disallow and Allow paths, crawl delay and
   sitemap. A group with no path gets an empty "Disallow:", which allows
   everything and keeps the group valid (RFC 9309). */
(function initRobotsGenerator() {
  'use strict';

  const agentEl = document.getElementById('rgAgent');
  const customWrap = document.getElementById('rgCustomAgentWrap');
  const customAgent = document.getElementById('rgCustomAgent');
  const allowRows = document.getElementById('rgAllowRows');
  const disallowRows = document.getElementById('rgDisallowRows');
  const crawlDelay = document.getElementById('rgCrawlDelay');
  const sitemapEl = document.getElementById('rgSitemap');
  const outputEl = document.getElementById('rgOutput');
  if (!agentEl) return;
  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  function addRow(container, value = '') {
    const row = document.createElement('div');
    row.className = 'qs-row';
    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'form-control font-mono ix-ee3d55';
    field.placeholder = '/path/';
    field.value = value;
    field.setAttribute('aria-label', t(container === allowRows ? 'Allow rule' : 'Disallow rule'));
    field.addEventListener('input', build);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-secondary ix-7f36cc';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', t('Remove rule'));
    remove.addEventListener('click', () => { row.remove(); build(); });
    row.append(field, remove);
    container.append(row);
    build();
  }

  const paths = (container) => [...container.querySelectorAll('input')].map((field) => field.value.trim()).filter(Boolean);

  function build() {
    const agent = agentEl.value === 'custom' ? (customAgent.value.trim() || '*') : agentEl.value;
    const lines = [`User-agent: ${agent}`];
    const disallow = paths(disallowRows);
    const allow = paths(allowRows);
    disallow.forEach((path) => lines.push(`Disallow: ${path}`));
    allow.forEach((path) => lines.push(`Allow: ${path}`));
    if (!disallow.length && !allow.length) lines.push('Disallow:');
    const delay = crawlDelay.value.trim();
    if (delay) lines.push(`Crawl-delay: ${delay}`);
    const sitemap = sitemapEl.value.trim();
    if (sitemap) lines.push('', `Sitemap: ${sitemap}`);
    outputEl.value = lines.join('\n');
  }

  agentEl.addEventListener('change', () => {
    customWrap.hidden = agentEl.value !== 'custom';
    build();
  });
  [customAgent, crawlDelay, sitemapEl].forEach((field) => field.addEventListener('input', build));
  document.getElementById('rgAddAllow').addEventListener('click', () => addRow(allowRows));
  document.getElementById('rgAddDisallow').addEventListener('click', () => addRow(disallowRows));
  document.getElementById('rgAllowAll').addEventListener('click', () => {
    disallowRows.replaceChildren();
    allowRows.replaceChildren();
    build();
  });
  document.getElementById('rgBlockAll').addEventListener('click', () => {
    disallowRows.replaceChildren();
    allowRows.replaceChildren();
    addRow(disallowRows, '/');
  });

  document.getElementById('copyRgBtn').addEventListener('click', () => copyToClipboard(outputEl.value, 'robots.txt'));
  document.getElementById('downloadRgBtn').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([outputEl.value], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'robots.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  });

  addRow(disallowRows, '/admin/');
  agentEl.value = '*';
  build();
}());
