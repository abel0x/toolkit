#!/usr/bin/env node
/* The colour theme switch: Graphite by default, Midnight from the nav button,
   kept across reloads, pages, languages and open tabs, and applied before the
   page paints. Static checks over every page, then Firefox over WebDriver BiDi. */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFirefox } from './browser-session.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tools = readdirSync(join(root, 'tools')).filter((name) => name.endsWith('.html')).sort();
const english = ['index.html', '404.html', 'license/index.html', 'privacy/index.html', ...tools.map((name) => `tools/${name}`)];
const turkish = english.filter((page) => page !== '404.html').map((page) => `tr/${page}`);
const sleep = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));

// No flash: theme.js runs synchronously in <head>, before the first stylesheet.
for (const page of [...english, ...turkish]) {
  const html = readFileSync(join(root, page), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  const scripts = [...head.matchAll(/<script src="[^"]*assets\/js\/core\/theme\.js(?:\?v=[^"]*)?"([^>]*)><\/script>/g)];
  assert.equal(scripts.length, 1, `${page}: theme.js must be loaded once in <head>.`);
  assert.equal(scripts[0][1], '', `${page}: theme.js must not be deferred or async.`);
  const stylesheet = head.search(/<link rel="stylesheet"/);
  assert(stylesheet === -1 || scripts[0].index < stylesheet, `${page}: theme.js must come before the stylesheets.`);
  assert.equal((html.match(/id="themeToggle"/g) || []).length, 1, `${page}: the nav needs exactly one theme button.`);
}

const colours = { graphite: { bar: '#0a0a0a', base: 'rgb(10, 10, 10)' }, midnight: { bar: '#0b1120', base: 'rgb(11, 17, 32)' } };

await withFirefox(async (page) => {
  async function open(path) {
    await page.navigate(path);
    for (let attempt = 0; attempt < 250; attempt += 1) {
      try {
        const state = await page.evaluate(() => ({ path: location.pathname, ready: document.readyState }));
        if (state.path === path && state.ready === 'complete') return;
      } catch {}
      await sleep(20);
    }
    throw new Error(`${path} did not finish loading.`);
  }

  const inspect = () => page.evaluate(() => {
    const button = document.getElementById('themeToggle');
    const visible = (selector) => getComputedStyle(button.querySelector(selector)).display !== 'none';
    return {
      theme: document.documentElement.dataset.theme || 'graphite',
      stored: localStorage.getItem('toolkit-theme'),
      label: button.getAttribute('aria-label'),
      title: button.title,
      bars: [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => meta.content),
      base: getComputedStyle(document.body).backgroundColor,
      stone: visible('.nav-theme-icon--graphite'),
      moon: visible('.nav-theme-icon--midnight')
    };
  });

  function expectTheme(state, theme, label, where) {
    assert.equal(state.theme, theme, `${where}: wrong theme.`);
    assert.equal(state.stored, theme === 'midnight' ? 'midnight' : null, `${where}: wrong stored choice.`);
    assert.equal(state.label, label, `${where}: the button must name the theme in use.`);
    assert.equal(state.title, label, `${where}: the tooltip must match the button's name.`);
    assert.deepEqual(state.bars, [colours[theme].bar], `${where}: the browser bar colour must follow the theme.`);
    assert.equal(state.base, colours[theme].base, `${where}: the page background must follow the theme.`);
    assert.equal(state.stone, theme === 'graphite', `${where}: the stone icon shows Graphite only.`);
    assert.equal(state.moon, theme === 'midnight', `${where}: the moon icon shows Midnight only.`);
  }

  const toggle = () => page.evaluate(() => { document.getElementById('themeToggle').click(); return true; });

  await open('/index.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return true; });
  await open('/index.html');
  expectTheme(await inspect(), 'graphite', 'Theme: Graphite', 'first visit');

  await toggle();
  expectTheme(await inspect(), 'midnight', 'Theme: Midnight', 'after switching');

  await open('/index.html');
  expectTheme(await inspect(), 'midnight', 'Theme: Midnight', 'after a reload');

  await open('/tools/json-diff.html');
  expectTheme(await inspect(), 'midnight', 'Theme: Midnight', 'on a tool page');

  await open('/tr/tools/json-diff.html');
  expectTheme(await inspect(), 'midnight', 'Tema: Gece mavisi', 'on a Turkish page');

  // This server answers a miss with plain text, so open the 404 page itself.
  await open('/404.html');
  const missing = await inspect();
  assert.equal(missing.theme, 'midnight', 'the 404 page must use the stored theme.');
  assert.equal(missing.base, colours.midnight.base, 'the 404 page background must follow the theme.');

  await open('/tr/index.html');
  await toggle();
  expectTheme(await inspect(), 'graphite', 'Tema: Grafit', 'after switching back on a Turkish page');

  // Another tab changes the choice: this one follows without a reload.
  await page.evaluate(() => {
    localStorage.setItem('toolkit-theme', 'midnight');
    window.dispatchEvent(new StorageEvent('storage', { key: 'toolkit-theme', newValue: 'midnight' }));
    return true;
  });
  expectTheme(await inspect(), 'midnight', 'Tema: Gece mavisi', 'after another tab switched');
  await page.evaluate(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    return true;
  });
  expectTheme(await inspect(), 'graphite', 'Tema: Grafit', 'after another tab cleared the site data');

  // The button is keyboard operable and stays inside the header on a small phone.
  await page.viewport(320, 640);
  await open('/index.html');
  const layout = await page.evaluate(() => {
    const button = document.getElementById('themeToggle');
    button.focus();
    const box = button.getBoundingClientRect();
    const brand = document.querySelector('.nav-brand').getBoundingClientRect();
    const actions = document.querySelector('.nav-actions').getBoundingClientRect();
    return {
      focused: document.activeElement === button,
      type: button.type,
      width: box.width,
      height: box.height,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      gap: actions.left - brand.right
    };
  });
  assert(layout.focused && layout.type === 'button', 'the theme switch must be a focusable button.');
  assert(layout.width >= 24 && layout.height >= 24, 'the theme switch is below the 24px target size.');
  assert(!layout.overflow, 'the header overflows a 320px screen.');
  assert(layout.gap >= 8, `the logo and the header controls touch on a 320px screen (${layout.gap}px apart).`);

  const errors = page.errors();
  assert.deepEqual(errors.map((event) => event.params?.text), [], 'the pages logged errors.');
});

console.log(`Theme e2e passed: ${english.length + turkish.length} pages load the theme before painting; the switch persists across reloads, tool, Turkish and 404 pages, follows other tabs, names the theme in use in both languages and fits a 320px header.`);
