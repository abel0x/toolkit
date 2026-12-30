#!/usr/bin/env node
/* axe-core accessibility audit of every published page, in Firefox.
   Needs axe-core: `npm install --no-save --no-package-lock axe-core@4.14.0`
   (or AXE_CORE_PATH pointing at axe.min.js). */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFirefox } from './browser-session.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tools = readdirSync(join(root, 'tools')).filter((name) => name.endsWith('.html')).sort();
const onlyPages = process.env.AXE_PAGES ? process.env.AXE_PAGES.split(',') : null;
const englishPagesAll = ['index.html', '404.html', 'license/index.html', 'privacy/index.html', ...tools.map((name) => `tools/${name}`)];
const turkishPagesAll = ['index.html', 'license/index.html', 'privacy/index.html', ...tools.map((name) => `tools/${name}`)].map((page) => `tr/${page}`);
// AXE_PAGES=tools/a.html,tr/tools/a.html narrows a local run.
const englishPages = onlyPages ? englishPagesAll.filter((page) => onlyPages.includes(page)) : englishPagesAll;
const turkishPages = onlyPages ? turkishPagesAll.filter((page) => onlyPages.includes(page)) : turkishPagesAll;
const sleep = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));

// WCAG 2.2 A and AA plus axe's best practices.
const runOptions = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'] },
  resultTypes: ['violations']
};

const violations = [];
let audits = 0;
// One process may not ask the browser for this much (see browser-session.mjs), so each part runs in its own.
const PARTS = ['graphite', 'mobile', 'midnight', 'states'];
const part = process.env.AXE_PART;
if (part) {
  assert(PARTS.includes(part), `AXE_PART is one of ${PARTS.join(', ')}.`);
  await withFirefox(inspect);
  console.log(JSON.stringify({ audits, violations }));
} else {
  for (const name of PARTS) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, AXE_PART: name }, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(run.status, 0, `The ${name} part of the audit did not finish.`);
    const result = JSON.parse(run.stdout);
    assert(result.audits > 0 || onlyPages, `The ${name} part of the audit looked at no page.`);
    audits += result.audits;
    violations.push(...result.violations);
  }
  report();
}

async function inspect(page) {
  async function settle(path) {
    for (let attempt = 0; attempt < 250; attempt += 1) {
      try {
        const state = await page.evaluate(() => ({ path: location.pathname, ready: document.readyState }));
        if (state.path === path && state.ready === 'complete') return;
      } catch {}
      await sleep(20);
    }
    throw new Error(`${path} did not finish loading.`);
  }

  // Reveal animations start at opacity 0; axe would measure contrast mid-fade.
  const audit = (label) => page.evaluate(async ({ options, label: name }) => {
    document.querySelectorAll('.reveal').forEach((element) => element.classList.add('visible'));
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
    document.head.append(style);
    if (!window.axe) {
      await new Promise((resolvePromise, reject) => {
        const script = document.createElement('script');
        script.src = '/__test/axe.min.js';
        script.onload = resolvePromise;
        script.onerror = () => reject(new Error('axe-core could not load; install it (see tests/axe-audit.mjs).'));
        document.head.append(script);
      });
    }
    const result = await window.axe.run(document, options);
    return result.violations.map((violation) => ({
      page: name,
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.slice(0, 4).map((node) => node.target.join(' ')),
      detail: violation.nodes.slice(0, 2).map((node) => `${node.html.slice(0, 200)}\n      ${node.failureSummary.replace(/\s+/g, ' ').slice(0, 300)}`),
      count: violation.nodes.length
    }));
  }, { options: runOptions, label });

  // Midnight is stored the way the theme button stores it; theme.js applies it.
  const setTheme = (theme) => page.evaluate((midnight) => {
    if (midnight) localStorage.setItem('toolkit-theme', 'midnight');
    else localStorage.removeItem('toolkit-theme');
    return true;
  }, theme === 'midnight').catch(() => {});
  const visit = async (path, layout, theme) => {
    await page.evaluate(() => { localStorage.removeItem('toolkit-language'); sessionStorage.clear(); return true; }).catch(() => {});
    await setTheme(theme);
    await page.navigate(`/${path}`);
    await settle(`/${path}`);
    if (theme === 'midnight') {
      assert(await page.evaluate(() => document.documentElement.dataset.theme === 'midnight'), `${path}: the Midnight theme was not applied.`);
    }
    violations.push(...await audit(`${path} (${layout})`));
    audits += 1;
  };

  await page.navigate('/index.html');
  for (const [width, height, layout, list, theme] of [
    [1280, 900, 'desktop', [...englishPages, ...turkishPages], 'graphite'],
    [390, 844, 'mobile', englishPages, 'graphite'],
    [1280, 900, 'desktop, Midnight', englishPages, 'midnight']
  ].filter((layout) => part === (layout[2] === 'mobile' ? 'mobile' : layout[4]))) {
    await page.viewport(width, height);
    for (const path of list) await visit(path, layout, theme);
  }
  if (part !== 'states') return;
  await setTheme('graphite');

  // Dialogs and notices that only exist after an action. Toasts are fixed
  // over the page, so they are checked on a phone above the tool's buttons.
  // Each state is checked in both themes.
  const states = [
    ['index.html', 1280, 900, () => { document.querySelector('.nav-command-trigger').click(); return true; }, 'dialog[open], [role="dialog"]:not([hidden])', 'tool finder open'],
    ...['index.html', 'tr/index.html'].map((path) => [path, 1280, 900, () => {
      localStorage.setItem('toolkit-recent-tools-v1', JSON.stringify(['regex-tester', 'hash', 'uuid']));
      window.dispatchEvent(new StorageEvent('storage', { key: 'toolkit-recent-tools-v1' }));
      return true;
    }, '#newToolsPanel-recent:not([hidden])', 'recently used tools tab']),
    ['tools/hash.html', 1280, 900, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); return true; }, 'dialog[open], [role="dialog"]:not([hidden])', 'shortcut help open'],
    ['tools/json-validator.html', 1280, 900, () => {
      document.querySelector('#jval-input').value = '{"a":"x"}';
      document.querySelector('#jval-schema').value = '{"properties":{"a":{"type":"number"}},"required":["b"]}';
      document.querySelector('#jval-btn').click();
      return true;
    }, '#jval-errors li', 'schema problems listed'],
    ['tools/find-replace.html', 390, 844, () => { document.querySelector('#fr-add-rule').click(); return true; }, '.fr-rule--extra', 'a second replace rule'],
    ['tools/image-metadata.html', 1280, 900, () => {
      const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 30;
      canvas.toBlob((blob) => {
        const files = new DataTransfer(); files.items.add(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
        const input = document.querySelector('#imFile'); input.files = files.files; input.dispatchEvent(new Event('change'));
      }, 'image/jpeg');
      return true;
    }, '#imEdit:not([hidden])', 'an image loaded with the metadata editor'],
    ['tools/video-trimmer.html', 1280, 900, () => {
      // The editor, its readouts and a cut, all of which stay hidden until a video is open.
      document.querySelector('#vtSample').click();
      const cut = setInterval(() => { if (!document.querySelector('#vtEditor').hidden) { clearInterval(cut); document.querySelector('#vtStart').value = '1.5'; document.querySelector('#vtStart').dispatchEvent(new Event('input')); document.querySelector('#vtCut').click(); } }, 50);
      return true;
    }, '#vtResult:not([hidden])', 'a video cut'],
    ['tools/video-inspector.html', 1280, 900, () => {
      // The sections of a described video stay hidden until a file is open.
      document.querySelector('#viSample').click();
      return true;
    }, '#viResult:not([hidden]) .di-section', 'a video described'],
    ['tools/video-to-mp4.html', 1280, 900, () => {
      // The converted video, its readouts and the download button stay hidden until a video is converted.
      document.querySelector('#vmSample').click();
      const convert = setInterval(() => { if (!document.querySelector('#vmEditor').hidden) { clearInterval(convert); document.querySelector('#vmConvert').click(); } }, 50);
      return true;
    }, '#vmResult:not([hidden])', 'a video converted'],
    // The Analysis tools show their results only once a file is open.
    ['tools/binary-inspector.html', 1280, 900, () => {
      document.querySelector('#biSample').click();
      whenShown('#biResult:not([hidden])', () => { document.querySelector('#biSearch').value = '6B 69 74'; document.querySelector('#biFind').click(); document.querySelector('#biStrings').click(); });
      return true;
    }, '#biResult:not([hidden]) #biStringsResult:not([hidden])', 'a file shown as bytes'],
    ['tools/file-comparison.html', 1280, 900, () => { document.querySelector('#fcSample').click(); return true; }, '#fcResult:not([hidden]) .an-hex--match', 'two files compared'],
    ['tools/archive-inspector.html', 1280, 900, () => { document.querySelector('#aiSample').click(); return true; }, '#aiResult:not([hidden]) .an-finding', 'an archive with findings'],
    ['tools/har-inspector.html', 1280, 900, () => {
      // The message about the saved copy is wanted, not a file in the downloads folder.
      document.addEventListener('click', (event) => { if (event.target.closest?.('a[download]')) event.preventDefault(); }, true);
      document.querySelector('#hiSample').click();
      whenShown('#hiResult:not([hidden]) #hiBody tr:nth-child(5)', () => { document.querySelectorAll('#hiBody button')[4].click(); document.querySelector('#hiSave').click(); });
      return true;
    }, '#hiDetails:not([hidden]) .an-body', 'a recording with one request open'],
    ['tools/http-message-diff.html', 1280, 900, () => { document.querySelector('#hdSample').click(); return true; }, '#hdBody tr', 'two messages compared'],
    ['tools/log-inspector.html', 1280, 900, () => { document.querySelector('#liSample').click(); return true; }, '#liBody tr', 'a log with its chart'],
    ['tools/sensitive-data-scanner.html', 1280, 900, () => { document.querySelector('#sdSample').click(); return true; }, '#sdBody tr', 'a text with secrets'],
    ['tools/ioc-extractor.html', 1280, 900, () => { document.querySelector('#icSample').click(); return true; }, '#icBody tr', 'a report with its indicators'],
    ['tools/pcap-inspector.html', 1280, 900, () => {
      document.querySelector('#piSample').click();
      whenShown('#piResult:not([hidden]) #piBody tr:nth-child(6) button', () => { document.querySelector('#piViewBody button[aria-label^="Show the data"]').click(); document.querySelector('#piBody tr:nth-child(6) button').click(); });
      return true;
    }, '#piPacket:not([hidden]) #piLayers div', 'a capture with a conversation and a packet open'],
    ['tools/executable-inspector.html', 1280, 900, () => { document.querySelector('#eiSample').click(); return true; }, '#eiHashes tr', 'a program taken apart'],
    ...['success', 'error'].map((type) => ['tools/random-token.html', 390, 844, new Function(`
      // On a long page a toast can float over a light button; put it there.
      const button = document.querySelector('main .btn--primary, main .btn-primary');
      showToast('Copied to clipboard', '${type}');
      const container = document.getElementById('toast-container');
      container.style.setProperty('bottom', (window.innerHeight - button.getBoundingClientRect().bottom - 4) + 'px');
      return true;`), `.toast--${type}`, `${type} toast over a button`])
  ];
  for (const [path, width, height, action, shown, stateLabel, theme] of ['graphite', 'midnight'].flatMap((theme) => states.map((state) => [...state, theme]))) {
    const label = theme === 'midnight' ? `${stateLabel}, Midnight` : stateLabel;
    await page.viewport(width, height);
    await setTheme(theme);
    // A Turkish page stores the language; English pages after it would redirect.
    await page.evaluate(() => { localStorage.removeItem('toolkit-language'); localStorage.removeItem('toolkit-recent-tools-v1'); sessionStorage.clear(); return true; }).catch(() => {});
    await page.navigate(`/${path}`);
    await settle(`/${path}`);
    // A sample opens in its own time, and a busy computer needs more of it.
    await page.evaluate(() => {
      window.whenShown = (selector, then) => { const timer = setInterval(() => { if (document.querySelector(selector)) { clearInterval(timer); then(); } }, 20); };
      return true;
    });
    await page.evaluate(action);
    await sleep(300);
    const isOpen = () => page.evaluate((selector) => Boolean(document.querySelector(selector)), shown);
    let open = await isOpen();
    for (let attempt = 0; !open && attempt < 100; attempt += 1) {
      await sleep(100);
      open = await isOpen();
      if (open) await sleep(300);
    }
    assert(open, `${path}: the ${label} state did not appear.`);
    violations.push(...await audit(`${path} (${label})`));
    audits += 1;
  }
}

function report() {
  if (violations.length) {
    const lines = violations.map((violation) =>
      `${violation.page}: [${violation.impact}] ${violation.id}: ${violation.help} (${violation.count}×: ${violation.targets.join(' | ')})`
      + (process.env.AXE_DETAIL ? `\n    ${violation.detail.join('\n    ')}` : ''));
    throw new Error(`axe-core found ${violations.length} violations:\n${lines.join('\n')}`);
  }
  console.log(`axe audit passed: ${audits} page states (${englishPages.length} English and ${turkishPages.length} Turkish pages on desktop, the English pages on a phone and in the Midnight theme, the tool finder, the recently used tabs in both languages, the shortcut help, both kinds of toast and sixteen tool results, in both themes) with no WCAG 2.2 A/AA or best-practice violations.`);
}
