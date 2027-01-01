#!/usr/bin/env node
/* Real-browser coverage for defects found in the October and December 2026 audits. */
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import assert from 'node:assert/strict';
import { withFirefox } from './browser-session.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

await withFirefox(async (page) => {
  await page.viewport(1280, 900);

  async function open(path, language = 'en') {
    await page.navigate(path);
    await page.evaluate((language) => localStorage.setItem('toolkit-language', language), language);
    await page.navigate(path);
    await wait(150);
  }

  // Turkish dotted capital İ must match a typed lower-case i, on the home page and in the palette.
  await open('/index.html', 'tr');
  const homeMatches = await page.evaluate(async () => {
    const results = {};
    for (const query of ['iyileştirici', 'İKİLİ']) {
      const search = document.getElementById('hubSearch');
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      results[query] = [...document.querySelectorAll('.hub-card[data-cat]')]
        .filter((card) => card.style.display !== 'none')
        .map((card) => card.querySelector('.hub-card-title').textContent.trim());
    }
    return results;
  });
  assert(homeMatches['iyileştirici'].includes('SVG İyileştirici'), 'Turkish home search missed "SVG İyileştirici".');
  assert(homeMatches['İKİLİ'].includes('İkili Metin Dönüştürücü'), 'Turkish upper-case home search missed "İkili Metin Dönüştürücü".');

  // The home page writes every card into its HTML and, like the tool pages,
  // loads the catalogue only when the finder opens.
  assert.equal(await page.evaluate(() => typeof TOOLS_DATA), 'undefined', 'The home page should not load the tool catalogue up front.');
  const paletteMatches = await page.evaluate(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    for (let tries = 0; tries < 50 && !document.querySelector('.command-palette [role="option"]'); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const input = document.querySelector('.command-palette input');
    input.value = 'iyileştirici';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    return [...document.querySelectorAll('.command-palette [role="option"]')].map((option) => option.textContent);
  });
  assert(paletteMatches.some((text) => text.includes('SVG İyileştirici')), 'Turkish palette search missed "SVG İyileştirici".');
  // Every catalogue description has Turkish copy for the command palette.
  const untranslated = await page.evaluate(() => TOOLS_DATA
    .filter((tool) => window.ToolkitI18n.t(tool.desc) === tool.desc)
    .map((tool) => tool.slug));
  assert.deepEqual(untranslated, [], `Tool descriptions without Turkish copy: ${untranslated.join(', ')}`);

  // Tool pages leave the catalogue out until the finder opens, then list every tool.
  await open('/tools/hash.html');
  assert.equal(await page.evaluate(() => typeof TOOLS_DATA), 'undefined', 'Tool pages should not load the tool catalogue up front.');
  const lazyPalette = await page.evaluate(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    const input = document.querySelector('.command-palette input');
    for (let tries = 0; tries < 50 && !document.querySelector('.command-palette [role="option"]'); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const recent = [...document.querySelectorAll('.command-palette [role="option"] strong')].map((name) => name.textContent);
    input.value = 'yaml';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      count: TOOLS_DATA.length,
      recent,
      subtitle: document.querySelector('.command-palette__header p').textContent,
      matches: [...document.querySelectorAll('.command-palette [role="option"] strong')].map((name) => name.textContent)
    };
  });
  assert.equal(lazyPalette.subtitle, `Search all ${lazyPalette.count} utilities`);
  assert.equal(lazyPalette.recent[0], 'Hash Generator', 'The current tool was not remembered as the most recent one.');
  assert(lazyPalette.matches.includes('YAML to JSON Converter'), `Lazy palette search missed "YAML to JSON Converter": ${lazyPalette.matches}`);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

  // The category link in a tool page breadcrumb opens the home page on that tab.
  await open('/tools/hash.html');
  const categoryLink = await page.evaluate(() => document.querySelector('.tool-breadcrumb a[href*="#category-"]').getAttribute('href'));
  assert.equal(categoryLink, '../index.html#category-security');
  await open('/index.html#category-media');
  const categoryTab = await page.evaluate(() => ({
    active: document.querySelector('.hub-filter-btn.active')?.dataset.filter,
    shown: [...new Set([...document.querySelectorAll('.hub-card[data-cat]')]
      .filter((card) => card.style.display !== 'none').map((card) => card.dataset.cat))]
  }));
  assert.deepEqual(categoryTab, { active: 'media', shown: ['media'] }, 'The #category-media link did not open the Media tab.');

  // Case-insensitive de-duplication folds İ and i together.
  await open('/tools/deduplicate-lines.html', 'tr');
  const deduplicated = await page.evaluate(() => {
    document.getElementById('dd-case-insensitive').checked = true;
    document.getElementById('dd-input').value = 'İstanbul\nistanbul\nISTANBUL\nApple\napple';
    document.getElementById('dd-dedup-btn').click();
    return document.getElementById('dd-output').value.split('\n');
  });
  assert.deepEqual(deduplicated, ['İstanbul', 'Apple']);

  // Markdown: tables, ordered lists and code/URL contents survive inline formatting, and stay inert.
  await open('/tools/markdown.html');
  const markdown = await page.evaluate(async () => {
    const editor = document.getElementById('mdInput');
    const render = async (value) => {
      editor.value = value;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      return document.getElementById('mdPreview');
    };
    const preview = await render([
      '| a | b |', '|---|---|', '| 1 | 2 |', '',
      '1. one', '2. two', '',
      '```py', 'my_var = 2 * 3 * 4', '- not a list', '```', '',
      'Use `snake_case_name`.', '',
      '[docs](https://example.com/my_page_name)', '',
      '[bad](javascript:window.__markdownXss=1) <img src=x onerror="window.__markdownXss=2">'
    ].join('\n'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      cells: preview.querySelectorAll('table td').length,
      ordered: preview.querySelectorAll('ol > li').length,
      fence: preview.querySelector('pre code')?.textContent,
      inline: preview.querySelector('p code')?.textContent,
      href: preview.querySelector('a')?.getAttribute('href'),
      hrefs: [...preview.querySelectorAll('a')].map((link) => link.getAttribute('href')),
      images: preview.querySelectorAll('img').length,
      xss: window.__markdownXss || 0
    };
  });
  assert.equal(markdown.cells, 2, 'A two-column Markdown table did not render.');
  assert.equal(markdown.ordered, 2, 'Numbered Markdown items were not wrapped in <ol>.');
  assert.equal(markdown.fence, 'my_var = 2 * 3 * 4\n- not a list', 'Fenced code was rewritten by inline rules.');
  assert.equal(markdown.inline, 'snake_case_name', 'Inline code was rewritten by inline rules.');
  assert.equal(markdown.href, 'https://example.com/my_page_name', 'A link URL with underscores was rewritten.');
  assert(!markdown.hrefs.some((href) => /^javascript:/i.test(href)), 'A javascript: link was rendered.');
  assert.equal(markdown.images, 0, 'Raw HTML in Markdown produced an element.');
  assert.equal(markdown.xss, 0, 'Markdown input executed script.');

  // Base64 image: Download becomes available only after a successful preview.
  await open('/tools/base64-to-image.html');
  const base64Image = await page.evaluate(async () => {
    const input = document.getElementById('b2iInput');
    const preview = document.getElementById('b2iPreviewBtn');
    const download = document.getElementById('b2iDownloadBtn');
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
    input.value = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    preview.click();
    await settle();
    const afterValid = download.disabled;
    input.value = 'not-base64!!';
    preview.click();
    await settle();
    return { afterValid, afterInvalid: download.disabled, info: document.getElementById('b2iInfo').textContent };
  });
  assert.equal(base64Image.afterValid, false, 'Download stayed disabled after a valid preview.');
  assert.equal(base64Image.afterInvalid, true, 'Download stayed enabled after invalid input.');
  assert.equal(base64Image.info, '', 'Stale image details remained after invalid input.');

  // File checksum: the most recent selection wins even when an earlier, larger file finishes later.
  await open('/tools/file-checksum.html');
  const checksum = await page.evaluate(async () => {
    const input = document.getElementById('checksumFileInput');
    const choose = (file) => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    choose(new File([new Uint8Array(96 * 1024 * 1024)], 'large.bin'));
    choose(new File(['abc'], 'small.txt', { type: 'text/plain' }));
    for (let attempt = 0; attempt < 300; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (document.getElementById('checksumResults').style.display === 'block') break;
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const result = document.getElementById('checksumResultInner');
    return { name: result.querySelector('p')?.textContent, hashes: [...result.querySelectorAll('code')].map((code) => code.textContent) };
  });
  assert.equal(checksum.name, 'small.txt', 'An older file overwrote the latest checksum result.');
  assert(checksum.hashes.includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'), 'The SHA-256 of "abc" was not shown.');

  // Image compressor: repeated runs keep only the current result's blob URL alive.
  await open('/tools/image-compressor.html');
  const liveUrls = await page.evaluate(async () => {
    const live = new Set();
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const url = create(blob); live.add(url); return url; };
    URL.revokeObjectURL = (url) => { live.delete(url); revoke(url); };
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    canvas.getContext('2d').fillRect(0, 0, 64, 48);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'square.png', { type: 'image/png' }));
    const input = document.querySelector('#toolApp input[type="file"]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let run = 0; run < 4; run += 1) {
      document.getElementById('imageCompressRun').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return live.size;
  });
  assert.equal(liveUrls, 1, `Image compressor kept ${liveUrls} blob URLs alive after four runs.`);

  // Text reverser: the status message names the mode in the interface language.
  await open('/tools/text-reverser.html', 'tr');
  const reverserToast = await page.evaluate(async () => {
    document.getElementById('tr-input').value = 'merhaba dünya';
    document.querySelector('input[name="tr-mode"][value="lines"]').checked = true;
    document.getElementById('tr-reverse-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    return [...document.querySelectorAll('.toast-msg')].at(-1)?.textContent;
  });
  assert.equal(reverserToast, 'Metin satır satır ters çevrildi');

  // Copy buttons rendered without inline handlers still copy the row value.
  await open('/tools/bytes.html');
  const copied = await page.evaluate(async () => {
    let value = null;
    window.copyToClipboard = (text) => { value = text; };
    document.getElementById('bytesInput').value = '2048';
    document.getElementById('bytesInput').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#bytesTable [data-copy-value]').click();
    return { value, inline: document.querySelectorAll('#bytesTable [onclick]').length };
  });
  assert.equal(copied.inline, 0, 'Bytes table still renders inline click handlers.');
  assert.equal(copied.value, '2048', 'A delegated Copy button did not copy its row value.');

  // Typing test: lenient Turkish forgives only diacritics, never case; skipped characters lower accuracy.
  async function typingRun(settings, transform) {
    // Write settings from another page: an open typing test saves its own settings once words load.
    await page.navigate('/index.html');
    await page.evaluate((settings) => {
      localStorage.setItem('toolkit-language', 'en');
      localStorage.setItem('toolkit-typing-test-settings', JSON.stringify({ categoryTouched: true, mode: 'zen', ...settings }));
    }, settings);
    await page.navigate('/tools/typing-test.html');
    return page.evaluate(async (transformSource) => {
      const transform = new Function('word', `return (${transformSource})(word);`);
      const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
      for (let attempt = 0; attempt < 250 && document.getElementById('tt-start-selected').disabled; attempt += 1) await pause(20);
      document.getElementById('tt-start-selected').click();
      await pause(100);
      const input = document.getElementById('tt-input');
      const words = [];
      for (let index = 0; index < 3; index += 1) {
        const active = document.querySelector('.tt-word--active');
        const word = [...active.querySelectorAll('.tt-char:not(.tt-char--reserved):not(.tt-char--extra)')].map((node) => node.textContent).join('');
        words.push(word);
        input.value = transform(word) + ' ';
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        // Read the next word only after the stream has moved on.
        for (let attempt = 0; attempt < 100 && document.querySelector('.tt-word--active') === active; attempt += 1) await pause(10);
      }
      await pause(320);
      document.getElementById('tt-end-zen').click();
      return {
        accuracy: document.getElementById('tt-result-accuracy').textContent,
        incorrect: document.getElementById('tt-incorrect').textContent,
        missed: document.getElementById('tt-missed').textContent,
        words
      };
    }, transform.toString());
  }
  const swapCase = (word) => (word[0] === word[0].toLocaleUpperCase('tr') ? word[0].toLocaleLowerCase('tr') : word[0].toLocaleUpperCase('tr')) + word.slice(1);
  const lenientCase = await typingRun({ contentLanguage: 'tr', categoryId: 'cities', strict: false }, swapCase);
  assert.equal(lenientCase.incorrect, '3', `Lenient Turkish mode must count one case mistake per word: ${JSON.stringify(lenientCase)}`);
  const plainLetters = (word) => word.replace(/[çğıöşüÇĞİÖŞÜ]/g, (character) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' })[character]);
  async function turkishLettersRun(strict) {
    let result;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      result = await typingRun({ contentLanguage: 'tr', categoryId: 'districts', strict }, plainLetters);
      if (result.words.some((word) => /[çğıöşüÇĞİÖŞÜ]/.test(word))) break;
    }
    return result;
  }
  const lenientPlain = await turkishLettersRun(false);
  assert(lenientPlain.words.some((word) => /[çğıöşüÇĞİÖŞÜ]/.test(word)), `No Turkish letters to test: ${lenientPlain.words}`);
  assert.equal(lenientPlain.accuracy, '100.0%', `Lenient Turkish mode rejected an unaccented letter: ${JSON.stringify(lenientPlain)}`);
  const strictPlain = await turkishLettersRun(true);
  assert.notEqual(strictPlain.accuracy, '100.0%', `Strict Turkish mode accepted an unaccented letter: ${JSON.stringify(strictPlain)}`);
  const skipped = await typingRun({ contentLanguage: 'en', categoryId: 'common-1000', strict: true }, (word) => word.slice(0, 1));
  assert.notEqual(skipped.missed, '0', 'Skipped characters were not counted.');
  assert.equal(skipped.incorrect, '0', `Skipped-character run typed a wrong letter: ${JSON.stringify(skipped)}`);
  assert.notEqual(skipped.accuracy, '100.0%', `Skipping most of each word kept 100% accuracy: ${JSON.stringify(skipped)}`);

  // The QR Reader's drop zone is a button: click, Enter and Space open the
  // file picker; other keys do not.
  await page.navigate('/tools/qr-reader.html');
  const dropZone = await page.evaluate(() => {
    const zone = document.getElementById('qrDropZone');
    const input = document.getElementById('qrFileInput');
    let opened = 0;
    input.click = () => { opened += 1; };
    const press = (key) => zone.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    zone.click();
    press('Enter');
    press(' ');
    press('a');
    return { opened, role: zone.getAttribute('role'), tabIndex: zone.tabIndex, nestedFocusable: zone.querySelectorAll('input, button, a, [tabindex]').length };
  });
  assert.deepEqual(dropZone, { opened: 3, role: 'button', tabIndex: 0, nestedFocusable: 0 }, `QR drop zone keyboard access: ${JSON.stringify(dropZone)}`);

  // December 2026 audit.

  // cURL Builder: a value with a single quote stays one argument; the shell
  // runs nothing else. A body starting with @ is sent as text (--data-raw),
  // and a header line curl would read as a file (@file) is refused.
  await page.navigate('/tools/curl-builder.html');
  const curl = await page.evaluate(async () => {
    const set = (id, value) => { const element = document.getElementById(id); element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
    set('curlMethod', 'POST');
    set('curlUrl', "https://example.com/a?b=c&d='e'");
    set('curlHeaders', "X-Note: it's; touch PWNED #\nAccept: */*");
    set('curlBody', "@/etc/passwd' $(id) `id`");
    document.getElementById('curlBuild').click();
    const built = document.getElementById('curlOutput').value;
    set('curlHeaders', '@/etc/passwd');
    document.getElementById('curlBuild').click();
    return { built, after: document.getElementById('curlOutput').value };
  });
  assert(curl.built.startsWith('curl --request POST'), 'The cURL Builder made no command.');
  assert.equal(curl.after, '', 'An @file header line should be refused, leaving no command to copy.');
  const shell = spawnSync('bash', ['-c', curl.built.replace(/^curl /, "printf '%s\\0' ")], { encoding: 'utf8' });
  assert.equal(shell.status, 0, `The cURL command does not parse: ${shell.stderr}`);
  assert.deepEqual(shell.stdout.split('\0').slice(0, -1), ['--request', 'POST', "https://example.com/a?b=c&d='e'", '--header', "X-Note: it's; touch PWNED #", '--header', 'Accept: */*', '--data-raw', "@/etc/passwd' $(id) `id`"],
    `The cURL command splits into the wrong arguments:\n${curl.built}`);

  // Random Number: ranges wider than 2^32 finish, max 0 and 0 decimal places
  // are read as typed, and a negative count gives one number.
  await page.navigate('/tools/random-number.html');
  const numbers = await page.evaluate(() => {
    const run = (values) => {
      for (const [id, value] of Object.entries(values)) {
        const element = document.getElementById(id);
        if (element.type === 'radio') element.checked = value; else element.value = value;
      }
      document.getElementById('rn-generate-btn').click();
      return document.getElementById('rn-output').value.split('\n').filter(Boolean);
    };
    const integer = { 'rn-unique': false };
    return {
      wide: run({ 'rn-min': '0', 'rn-max': '10000000000', 'rn-count': '50', ...integer }),
      negative: run({ 'rn-min': '-10', 'rn-max': '0', 'rn-count': '200' }),
      decimalsZero: (() => { document.querySelector('input[name="rn-type"][value="decimal"]').checked = true; return run({ 'rn-min': '1', 'rn-max': '3', 'rn-count': '30', 'rn-decimals': '0' }); })(),
      twoPlaces: run({ 'rn-min': '0.1', 'rn-max': '0.2', 'rn-count': '30', 'rn-decimals': '2' }),
      countNegative: (() => { document.querySelector('input[name="rn-type"][value="integer"]').checked = true; return run({ 'rn-min': '1', 'rn-max': '5', 'rn-count': '-5' }); })()
    };
  });
  assert.equal(numbers.wide.length, 50, `Wide range: ${numbers.wide.length} numbers`);
  assert(numbers.wide.every((value) => /^\d+$/.test(value) && Number(value) <= 1e10), `Wide range out of bounds: ${numbers.wide}`);
  assert(numbers.wide.some((value) => Number(value) > 2 ** 32), `Wide range never went above 2^32: ${numbers.wide}`);
  assert(numbers.negative.every((value) => Number(value) >= -10 && Number(value) <= 0), `Max 0 was not kept: ${numbers.negative}`);
  assert(numbers.negative.includes('0') && numbers.negative.includes('-10'), `Ends of -10..0 never drawn in 200 tries: ${[...new Set(numbers.negative)]}`);
  assert(numbers.decimalsZero.every((value) => /^[123]$/.test(value)), `Zero decimal places: ${numbers.decimalsZero}`);
  assert(numbers.twoPlaces.every((value) => /^0\.(1\d|20)$/.test(value)), `Two places in 0.1-0.2: ${numbers.twoPlaces}`);
  assert.equal(numbers.countNegative.length, 1, `Negative count: ${numbers.countNegative}`);

  // Random String: the count is held to 1-100, and a custom set keeps emoji
  // and combining accents whole.
  await page.navigate('/tools/random-string.html');
  const strings = await page.evaluate(() => {
    document.getElementById('rs-count').value = '99999999999';
    document.getElementById('rs-custom').value = '👍🏽é';
    document.getElementById('rs-generate-btn').click();
    return { lines: document.getElementById('rs-output').value.split('\n'), count: document.getElementById('rs-count').value };
  });
  assert.equal(strings.lines.length, 100, `Huge count gave ${strings.lines.length} lines`);
  assert.equal(strings.count, '100', 'The count field was not brought back to 100.');
  const pieces = strings.lines.flatMap((line) => Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(line), (part) => part.segment));
  assert(pieces.every((piece) => piece === '👍🏽' || piece === 'é'), `Custom characters were split: ${JSON.stringify([...new Set(pieces)])}`);

  // Random Color: ranges are held to 0-360 / 0-100 (a huge hue used to freeze the tab).
  await page.navigate('/tools/random-color.html');
  const colors = await page.evaluate(() => {
    const set = (id, value) => { document.getElementById(id).value = value; };
    set('rc-hmin', '-50'); set('rc-hmax', '4294967297'); set('rc-smin', '100'); set('rc-smax', '0'); set('rc-lmin', '50'); set('rc-lmax', '50');
    document.getElementById('rc-fmt-hsl').click();
    document.getElementById('rc-generate-btn').click();
    return {
      codes: [...document.querySelectorAll('#rc-grid .rc-swatch__code')].map((element) => element.textContent),
      fields: ['rc-hmin', 'rc-hmax', 'rc-smin', 'rc-smax'].map((id) => document.getElementById(id).value)
    };
  });
  assert(colors.codes.length > 0, 'Random Color produced no swatches.');
  assert(colors.codes.every((code) => {
    const match = code.match(/^hsl\((\d+), (\d+)%, 50%\)$/);
    return match && Number(match[1]) <= 359 && Number(match[2]) <= 100;
  }), `Random Color codes out of range: ${colors.codes}`);
  assert.deepEqual(colors.fields, ['0', '360', '100', '0'], `Random Color fields were not brought into range: ${colors.fields}`);

  // JSON tools keep numbers as written and keys in their order.
  const bigJson = '{"b":1,"2":2.0,"1":12345678901234567890,"a":[1E5,-0,0.10]}';
  async function jsonRun(path, setup) {
    await page.navigate(path);
    return page.evaluate(setup, bigJson);
  }
  const formatted = await jsonRun('/tools/json-formatter.html', (json) => {
    document.getElementById('jsonInput').value = json;
    document.getElementById('jsonMinifyBtn').click();
    const minified = document.getElementById('jsonOutput').value;
    document.getElementById('jsonInput').value = '{"x":1}';
    document.getElementById('jsonValidateBtn').click();
    return { minified, validated: document.getElementById('jsonOutput').value };
  });
  assert.equal(formatted.minified, bigJson, 'JSON Formatter changed numbers or key order.');
  assert.equal(formatted.validated, '{"x":1}', `Validate kept the old output: ${formatted.validated}`);
  const minifiedJsonc = await jsonRun('/tools/json-minifier.html', () => {
    document.getElementById('jmin-comments').checked = true;
    document.getElementById('jmin-input').value = '{"s": "x,]", "t": "a,}", /* c */ "n": [1, 12345678901234567890, ], }';
    document.getElementById('jmin-btn').click();
    return { output: document.getElementById('jmin-output').value, savings: !document.getElementById('jmin-savings').hidden };
  });
  assert.deepEqual(minifiedJsonc, { output: '{"s":"x,]","t":"a,}","n":[1,12345678901234567890]}', savings: true }, `JSON Minifier: ${JSON.stringify(minifiedJsonc)}`);
  const sortedDesc = await jsonRun('/tools/json-sorter.html', (json) => {
    document.querySelector('input[name="jsort-dir"][value="desc"]').checked = true;
    document.getElementById('jsort-input').value = json.replace('{', '{"__proto__":0,');
    document.getElementById('jsort-btn').click();
    return document.getElementById('jsort-output').value.replace(/\s+/g, '');
  });
  assert.equal(sortedDesc, '{"b":1,"a":[1E5,-0,0.10],"2":2.0,"1":12345678901234567890,"__proto__":0}', `JSON Sorter (Z to A): ${sortedDesc}`);
  const jsonDiff = await jsonRun('/tools/json-diff.html', () => {
    const run = (a, b) => {
      document.getElementById('jdiff-a').value = a;
      document.getElementById('jdiff-b').value = b;
      document.getElementById('jdiff-btn').click();
      return document.getElementById('jdiff-results').textContent;
    };
    return { big: run('{"id":12345678901234567890}', '{"id":12345678901234567891}'), spelling: run('{"n":1.0,"m":[1e2]}', '{"m":[100],"n":1}'), dotted: run('{"a.b":1}', '{"a.b":2}') };
  });
  assert(jsonDiff.big.includes('1 difference') && jsonDiff.big.includes('12345678901234567891'), `JSON Diff missed a big-number change: ${jsonDiff.big}`);
  assert(jsonDiff.spelling.includes('identical'), `JSON Diff called 1.0 and 1 different: ${jsonDiff.spelling}`);
  assert(jsonDiff.dotted.includes('["a.b"]'), `JSON Diff path for a dotted key: ${jsonDiff.dotted}`);
  const yaml = await jsonRun('/tools/json-to-yaml.html', (json) => {
    document.getElementById('j2y-input').value = json;
    document.getElementById('j2y-btn').click();
    return document.getElementById('j2y-output').value;
  });
  assert.equal(yaml, '"b": 1\n"2": 2.0\n"1": 12345678901234567890\n"a":\n  - 1E5\n  - -0\n  - 0.10', `JSON to YAML: ${yaml}`);
  const csvOut = await jsonRun('/tools/json-to-csv.html', () => {
    document.getElementById('j2csv-input').value = '[{"id":12345678901234567890,"2024":1.50,"x":{"y":1}}]';
    document.getElementById('j2csv-btn').click();
    return document.getElementById('j2csv-output').value;
  });
  assert.equal(csvOut, 'id,2024,x\n12345678901234567890,1.50,"{""y"":1}"', `JSON to CSV: ${csvOut}`);
  const csvJson = await jsonRun('/tools/csv-to-json.html', () => {
    document.getElementById('csv2j-input').value = 'name,2024,2023\nAda,1,2\n\n\nLin,3,4';
    document.getElementById('csv2j-btn').click();
    return document.getElementById('csv2j-output').value.replace(/\s+/g, '');
  });
  assert.equal(csvJson, '[{"name":"Ada","2024":"1","2023":"2"},{"name":"Lin","2024":"3","2023":"4"}]', `CSV to JSON: ${csvJson}`);

  // Text tools: other scripts survive cleaning, literal replacements, start 0, slugs, counts and prefixes.
  await page.navigate('/tools/text-cleaner.html');
  const cleaned = await page.evaluate(() => {
    for (const id of ['tc-trim', 'tc-blank', 'tc-crlf', 'tc-spaces']) document.getElementById(id).checked = false;
    document.getElementById('tc-special').checked = true;
    document.getElementById('tc-input').value = 'çay\tşeker 😀 東京​\u0007﻿ 👩‍💻';
    document.getElementById('tc-clean-btn').click();
    return document.getElementById('tc-output').value;
  });
  assert.equal(cleaned, 'çay\tşeker 😀 東京 👩‍💻', `Text Cleaner removed text: ${JSON.stringify(cleaned)}`);
  await page.navigate('/tools/find-replace.html');
  const literal = await page.evaluate(() => {
    document.getElementById('fr-regex').checked = false;
    document.getElementById('fr-global').checked = true;
    document.getElementById('fr-input').value = 'a-a';
    document.getElementById('fr-find').value = 'a';
    document.getElementById('fr-replace').value = '$$ $& $1';
    document.getElementById('fr-replace-btn').click();
    return document.getElementById('fr-output').value;
  });
  assert.equal(literal, '$$ $& $1-$$ $& $1', `Find and Replace expanded $ patterns in plain-text mode: ${literal}`);
  await page.navigate('/tools/line-numbers.html');
  const numbered = await page.evaluate(() => {
    document.getElementById('ln-input').value = 'a\nb';
    document.getElementById('ln-start').value = '0';
    document.getElementById('ln-apply-btn').click();
    const added = document.getElementById('ln-output').value;
    document.querySelector('input[name="ln-mode"][value="remove"]').checked = true;
    document.getElementById('ln-input').value = '1. a\n2024-01-05\n3) c';
    document.getElementById('ln-apply-btn').click();
    return [added, document.getElementById('ln-output').value];
  });
  assert.deepEqual(numbered, ['0. a\n1. b', 'a\n2024-01-05\nc'], `Line Numbers: ${JSON.stringify(numbered)}`);
  await page.navigate('/tools/slug.html');
  const slugs = await page.evaluate(() => ['Straße Łódź Ørsted Æsir', 'Привет, мир', 'Καλημέρα κόσμε', '東京 タワー', 'Tiếng Việt'].map((value) => {
    const input = document.getElementById('slug-input');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('slug-output').value;
  }));
  assert.deepEqual(slugs, ['strasse-lodz-orsted-aesir', 'privet-mir', 'kalimera-kosme', '東京-タワー', 'tieng-viet'], `Slug Generator: ${slugs}`);
  await page.navigate('/tools/ascii.html');
  const ascii = await page.evaluate(() => {
    document.getElementById('asciiInput').value = '😀'.repeat(502);
    document.getElementById('asciiConvertBtn').click();
    const note = document.querySelector('#asciiTableBody .ascii-more').textContent;
    const lookup = (raw, base) => {
      document.getElementById('asciiCodeInput').value = raw;
      document.getElementById('asciiBaseSelect').value = base;
      document.getElementById('asciiReverseBtn').click();
      return document.getElementById('asciiReverseChar').textContent;
    };
    return [note, lookup('0b12', '16'), lookup('0x41', '10'), lookup('U+1F600', '10'), lookup('0b1000010', '10')];
  });
  assert.deepEqual(ascii, ['… 2 more characters not shown', '଒', 'A', '😀', 'B'], `ASCII Table: ${JSON.stringify(ascii)}`);
  await page.navigate('/tools/binary-text.html');
  const binary = await page.evaluate(() => {
    document.getElementById('binInput').value = '01000001';
    document.getElementById('binDecodeBtn').click();
    document.getElementById('binInput').value = '0100';
    document.getElementById('binDecodeBtn').click();
    return document.getElementById('binOutput').value;
  });
  assert.equal(binary, '', 'Binary to Text kept the previous output after an error.');
  await page.navigate('/tools/hash.html');
  const emptyHash = await page.evaluate(async () => {
    document.getElementById('hashInput').value = '';
    document.getElementById('hashGenBtn').click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return document.getElementById('hashResults').textContent;
  });
  assert(emptyHash.includes('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855') && emptyHash.includes('d41d8cd98f00b204e9800998ecf8427e'), 'Hash Generator refused empty text.');
  await page.navigate('/tools/hmac.html');
  const emptyMessage = await page.evaluate(async () => {
    document.getElementById('hmacKey').value = 'key';
    document.getElementById('hmacMessage').value = '';
    document.getElementById('hmacBtn').click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return document.getElementById('hmacOutput').value;
  });
  assert.equal(emptyMessage, '5d5d139563c95b5967b9bd9a8c9b233a9dedb45072794cd232dc1b74832607d0', 'HMAC refused an empty message.');
  await page.navigate('/tools/markdown.html');
  const markdownView = await page.evaluate(() => {
    const input = document.getElementById('mdInput');
    input.value = 'my_var_name, 2 * 3 * 4 and _real_\n\n| a | b | c |\n|---|---|---|\n| 1 |  | 3 |';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const preview = document.getElementById('mdPreview');
    return [preview.querySelector('p').innerHTML.trim(), [...preview.querySelectorAll('td')].map((cell) => cell.textContent)];
  });
  assert.deepEqual(markdownView, ['my_var_name, 2 * 3 * 4 and <em>real</em>', ['1', '', '3']], `Markdown Preview: ${JSON.stringify(markdownView)}`);

  // Docker Run to Compose: literal $ as $$, $(pwd) as ./, and back.
  await page.navigate('/tools/docker-run-to-compose.html');
  const docker = await page.evaluate(() => {
    const D = window.ToolkitDockerCompose;
    const compose = D.toCompose("docker run -e 'PASSWORD=p@ss$word' -e HOME_DIR=$HOME -v $(pwd)/html:/srv:ro img sh -c 'echo $HOME'");
    const run = D.toRun('services:\n  app:\n    image: img\n    environment:\n      PASSWORD: p@ss$$word\n      HOME_DIR: $HOME\n');
    return { compose: compose.text, notes: compose.notes, run: run.text };
  });
  for (const line of ['PASSWORD: p@ss$$word', 'HOME_DIR: $HOME', '- ./html:/srv:ro', '- echo $$HOME']) assert(docker.compose.includes(line), `Docker Run to Compose lacks ${line}:\n${docker.compose}`);
  assert(docker.notes.some((note) => note.includes('$(pwd)')), 'Docker Run to Compose: no note about $(pwd).');
  assert(docker.run.includes("-e 'PASSWORD=p@ss$word'") && docker.run.includes('-e HOME_DIR="$HOME"'), `Compose to docker run: ${docker.run}`);
  // cURL Converter: --url-query and --data-urlencode encode as curl does; -d @file is a form; big JSON numbers stay.
  await page.navigate('/tools/curl-converter.html');
  const converted = await page.evaluate(() => {
    const C = window.ToolkitCurlConverter;
    return {
      query: C.convert("curl https://x.test/q --url-query 'a=b c' --url-query 'd=&' --url-query '+e=%20'", 'fetch').text,
      encoded: C.convert("curl https://x.test --data-urlencode '=a b' --data-urlencode 'q=1+1'", 'fetch').text,
      file: C.convert('curl -d @f.txt https://x.test', 'python'),
      big: C.convert("curl -H 'Content-Type: application/json' -d '{\"id\":12345678901234567890}' https://x.test", 'python').text,
      get: C.convert('curl -X GET -d a=1 https://x.test', 'fetch').notes
    };
  });
  assert(converted.query.includes("'https://x.test/q?a=b+c&d=%26&e=%20'"), `--url-query: ${converted.query}`);
  assert(converted.encoded.includes("body: 'a+b&q=1%2B1'"), `--data-urlencode: ${converted.encoded}`);
  assert(converted.file.text.includes("'Content-Type': 'application/x-www-form-urlencoded'") && converted.file.notes.some((note) => note.includes('--data-binary')), `-d @file: ${JSON.stringify(converted.file)}`);
  assert(converted.big.includes(`data = '{"id":12345678901234567890}'`), `JSON body rewritten: ${converted.big}`);
  assert(converted.get.some((note) => note.includes('GET or HEAD')), 'fetch GET body note missing.');

  // Developer tools: specificity per selector, special permission bits, the cron * rule, escaped Markdown headers, URLs.
  await page.navigate('/tools/css-specificity.html');
  const specificity = await page.evaluate(() => {
    const run = (value) => {
      document.getElementById('specificityInput').value = value;
      document.getElementById('specificityRun').click();
      return [...document.querySelectorAll('#specificityResult p')].map((line) => line.textContent);
    };
    return [run('a:not(#b)')[0], run('a[href="#top"]')[0], run('a:before')[0], run(':is(#a, .b) p, :has(> img), :where(#x) li').slice(1)];
  });
  assert(specificity[0].includes('1-0-1') && specificity[1].includes('0-1-1') && specificity[2].includes('0-0-2'), `CSS Specificity: ${specificity}`);
  assert.deepEqual(specificity[3], [':is(#a, .b) p: 1-0-1', ':has(> img): 0-0-1', ':where(#x) li: 0-0-1'], `CSS Specificity list: ${specificity[3]}`);
  await page.navigate('/tools/unix-permissions.html');
  const modes = await page.evaluate(() => ['4755', '1777', '2750', '644'].map((mode) => {
    const field = document.getElementById('permOctal');
    field.value = mode;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return `${field.value} ${document.getElementById('permSymbolic').textContent}`;
  }));
  assert.deepEqual(modes, ['4755 rwsr-xr-x', '1777 rwxrwxrwt', '2750 rwxr-s---', '644 rw-r--r--'], `Unix Permissions: ${modes}`);
  await page.navigate('/tools/cron-assistant.html');
  const cronDays = await page.evaluate(() => {
    Date.prototype.toLocaleString = function day() { return `${this.getDay()}|${this.getDate()}`; };
    document.getElementById('cronInput').value = '0 12 */2 * 1';
    document.getElementById('cronRun').click();
    return [...document.querySelectorAll('#cronResult li')].map((item) => item.textContent);
  });
  assert(cronDays.length && cronDays.every((value) => value.startsWith('1|') && Number(value.split('|')[1]) % 2 === 1), `Cron */2 day of month with a weekday: ${cronDays}`);
  await page.navigate('/tools/json-to-markdown.html');
  const markdownTable = await page.evaluate(() => {
    document.getElementById('markdownJsonInput').value = '[{"a|b":1}]';
    document.getElementById('markdownJsonRun').click();
    return document.getElementById('markdownJsonOutput').value.split('\n')[0];
  });
  assert.equal(markdownTable, '| a\\|b |', 'JSON to Markdown did not escape | in a header.');
  await page.navigate('/tools/query-string.html');
  const queryJson = await page.evaluate(async () => {
    let copied = '';
    window.copyToClipboard = (text) => { copied = text; };
    const field = document.getElementById('qsParseInput');
    field.value = 'https://x.test/p?tag=a&tag=b&q=1#top';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('qsParseJson').click();
    return [[...document.querySelectorAll('#qsParseTable tbody td[data-i18n-skip]')].map((cell) => cell.textContent).join('|'), copied];
  });
  assert.equal(queryJson[0], 'tag|a|tag|b|q|1', `Query String Parser read a full URL as: ${queryJson[0]}`);
  assert.deepEqual(JSON.parse(queryJson[1]), { tag: ['a', 'b'], q: '1' }, `Query String Parser JSON: ${queryJson[1]}`);
  await page.navigate('/tools/url-builder.html');
  const builtUrl = await page.evaluate(() => {
    const base = document.getElementById('ubBase');
    base.value = 'https://x.test/api?v=2#old';
    base.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('ubAddPath').click();
    const path = document.querySelector('#ubPathRows input');
    path.value = 'items';
    path.dispatchEvent(new Event('input', { bubbles: true }));
    const hash = document.getElementById('ubHash');
    hash.value = 'a b';
    hash.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('ubOutput').value;
  });
  assert.equal(builtUrl, 'https://x.test/api/items?v=2&utm_source=google#a%20b', `URL Builder: ${builtUrl}`);
  await page.navigate('/tools/robots-generator.html');
  const robots = await page.evaluate(() => {
    document.getElementById('rgAllowAll').click();
    const allowAll = document.getElementById('rgOutput').value;
    const agent = document.getElementById('rgAgent');
    agent.value = 'custom';
    agent.dispatchEvent(new Event('change'));
    return [allowAll, document.getElementById('rgCustomAgentWrap').hidden];
  });
  assert.deepEqual(robots, ['User-agent: *\nDisallow:', false], `Robots.txt Generator: ${JSON.stringify(robots)}`);

  // CSS generators: a button from before a removal does nothing instead of throwing; area names that break grid-area are refused.
  await page.navigate('/tools/box-shadow-generator.html');
  await page.evaluate(() => {
    document.querySelector('[data-bs-preset="layered"]').click();
    const stale = [...document.querySelectorAll('#bsLayers button')].pop();
    document.getElementById('bsRemove').click();
    stale.click();
    document.getElementById('bsX').value = '5';
    document.getElementById('bsX').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.navigate('/tools/flexbox-playground.html');
  await page.evaluate(() => {
    const stale = [...document.querySelectorAll('#fxBox button')].pop();
    const count = document.getElementById('fxCount');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    stale.click();
    document.getElementById('fxGrow').value = '2';
    document.getElementById('fxGrow').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.navigate('/tools/css-grid-generator.html');
  const areaErrors = await page.evaluate(() => ['"-1 a"', '"auto a"', '"NaN a"'].map((value) => {
    const areas = document.getElementById('grAreas');
    areas.value = value;
    areas.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('grError').hidden;
  }));
  assert.deepEqual(areaErrors, [false, false, true], `CSS Grid area names: ${areaErrors}`);

  // Data and media tools: CDATA, local "today", JPEG on white, contrast rounding, any CSS colour in the palette.
  await page.navigate('/tools/xml-to-json.html');
  const cdata = await page.evaluate(() => {
    document.getElementById('xmlJsonInput').value = '<a><b><![CDATA[x<y & z]]></b></a>';
    document.getElementById('xmlJsonRun').click();
    return JSON.parse(document.getElementById('xmlJsonOutput').value);
  });
  assert.deepEqual(cdata, { a: { b: { '#text': 'x<y & z' } } }, `XML to JSON CDATA: ${JSON.stringify(cdata)}`);
  await page.navigate('/tools/date-duration.html');
  const today = await page.evaluate(() => {
    const now = new Date();
    const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return [document.getElementById('durationStart').value, local];
  });
  assert.equal(today[0], today[1], 'Date Duration does not start from the local date.');
  await page.navigate('/tools/color-contrast.html');
  const contrast = await page.evaluate(() => {
    document.getElementById('contrastForeground').value = '#777777';
    document.getElementById('contrastBackground').value = '#ffffff';
    document.getElementById('contrastRun').click();
    return document.getElementById('contrastResult').textContent;
  });
  assert(contrast.includes('4.47:1') && /AA: Fail/.test(contrast), `Colour Contrast: ${contrast}`);
  await page.navigate('/tools/color-blindness.html');
  const palette = await page.evaluate(() => window.ToolkitColorBlindness.parseColors('teal, hsl(0 100% 50%), #00ff0080 oklch(0.6 0 0) nope'));
  assert.equal(palette.length, 4, `Colour Blindness palette: ${JSON.stringify(palette)}`);
  assert.deepEqual(palette.slice(0, 3), [[0, 128, 128], [255, 0, 0], [0, 255, 0]], `Colour Blindness palette: ${JSON.stringify(palette)}`);
  await page.navigate('/tools/image-compressor.html');
  const corner = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer();
    files.items.add(new File([blob], 'clear.png', { type: 'image/png' }));
    const input = document.getElementById('imageCompressInput');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    document.getElementById('imageFormat').value = 'image/jpeg';
    document.getElementById('imageCompressRun').click();
    for (let tries = 0; tries < 50 && !document.querySelector('#imageCompressResult a[download]'); tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    const link = document.querySelector('#imageCompressResult a[download]');
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = link.href; });
    const check = document.createElement('canvas').getContext('2d');
    check.drawImage(image, 0, 0);
    return [...check.getImageData(0, 0, 1, 1).data.slice(0, 3), document.getElementById('imageCompressResult').textContent.includes('not smaller')];
  });
  assert(corner[0] > 240 && corner[1] > 240 && corner[2] > 240 && corner[3] === true, `Image Compressor JPEG of a transparent PNG: ${corner}`);

  // PEM / JWK Converter: the key type comes from the DER, PKCS #1 and SEC 1 are read, JWKS signing keys import.
  // Reference values come from Node's OpenSSL.
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  const ed = generateKeyPairSync('ed25519');
  const x25519 = generateKeyPairSync('x25519');
  const jwkOf = (key) => key.export({ format: 'jwk' });
  const ordered = (jwk) => Object.fromEntries(['kty', 'crv', 'x', 'y', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'].filter((name) => name in jwk).map((name) => [name, jwk[name]]));
  const pemCases = [
    ['PKCS #1 RSA private', rsa.privateKey.export({ type: 'pkcs1', format: 'pem' }), ordered(jwkOf(rsa.privateKey))],
    ['PKCS #1 RSA public', rsa.publicKey.export({ type: 'pkcs1', format: 'pem' }), ordered(jwkOf(rsa.publicKey))],
    ['SEC 1 EC private after EC PARAMETERS', `-----BEGIN EC PARAMETERS-----\nBgUrgQQAIg==\n-----END EC PARAMETERS-----\n${ec.privateKey.export({ type: 'sec1', format: 'pem' })}`, ordered(jwkOf(ec.privateKey))],
    ['SPKI EC public', ec.publicKey.export({ type: 'spki', format: 'pem' }), ordered(jwkOf(ec.publicKey))],
    ['PKCS #8 Ed25519 private', ed.privateKey.export({ type: 'pkcs8', format: 'pem' }), ordered(jwkOf(ed.privateKey))],
    ['SPKI Ed25519 public', ed.publicKey.export({ type: 'spki', format: 'pem' }), ordered(jwkOf(ed.publicKey))],
    ['SPKI X25519 public', x25519.publicKey.export({ type: 'spki', format: 'pem' }), ordered(jwkOf(x25519.publicKey))]
  ];
  const jwks = JSON.stringify({ keys: [
    { ...jwkOf(rsa.publicKey), alg: 'RS256', use: 'sig', kid: 'rsa-1' },
    { ...jwkOf(ec.publicKey), alg: 'ES384', use: 'sig', key_ops: ['verify'], kid: 'ec-1' }
  ] });
  const jwksPem = `kid: rsa-1\n${rsa.publicKey.export({ type: 'spki', format: 'pem' }).trim()}\n\nkid: ec-1\n${ec.publicKey.export({ type: 'spki', format: 'pem' }).trim()}`;
  await page.navigate('/tools/pem-jwk.html');
  const pemResults = await page.evaluate(async (inputs) => {
    const results = [];
    const toasts = () => [...document.querySelectorAll('.toast')].map((node) => node.textContent).join(' | ');
    for (const input of inputs) {
      document.querySelectorAll('.toast').forEach((node) => node.remove());
      document.getElementById('pemOutput').value = '';
      document.getElementById('pemInput').value = input;
      document.getElementById('pemConvert').click();
      for (let tries = 0; tries < 100 && !document.getElementById('pemOutput').value && !toasts(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
      results.push(document.getElementById('pemOutput').value || `ERROR ${toasts()}`);
    }
    return results;
  }, [...pemCases.map(([, input]) => input), jwks, '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----', ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).replaceAll('PRIVATE KEY', 'ENCRYPTED PRIVATE KEY')]);
  pemCases.forEach(([name, , expected], index) => {
    assert(!pemResults[index].startsWith('ERROR'), `PEM / JWK ${name}: ${pemResults[index]}`);
    const actual = JSON.parse(pemResults[index]);
    assert.deepEqual(Object.keys(actual), Object.keys(expected), `PEM / JWK ${name} member order: ${Object.keys(actual)}`);
    assert.deepEqual(actual, expected, `PEM / JWK ${name}`);
  });
  assert.equal(pemResults[pemCases.length], jwksPem, `PEM / JWK JWKS: ${pemResults[pemCases.length]}`);
  assert.match(pemResults[pemCases.length + 1], /^ERROR .*damaged/, `PEM / JWK damaged PEM: ${pemResults[pemCases.length + 1]}`);
  assert.match(pemResults[pemCases.length + 2], /^ERROR .*encrypted/, `PEM / JWK encrypted key: ${pemResults[pemCases.length + 2]}`);

  // File Checksum: files above the size limit are read in parts; the streaming hashes match the one-shot ones.
  const pattern = Uint8Array.from({ length: 5003 }, (_, index) => (index * 31 + 7) & 255);
  const expectedSums = Object.fromEntries([['MD5', 'md5'], ['SHA-1', 'sha1'], ['SHA-256', 'sha256'], ['SHA-512', 'sha512']]
    .map(([algo, name]) => [algo, createHash(name).update(pattern).digest('hex')]));
  await page.navigate('/tools/file-checksum.html');
  const streamed = await page.evaluate(async () => {
    const file = new File([Uint8Array.from({ length: 5003 }, (_, index) => (index * 31 + 7) & 255)], 'pattern.bin');
    const algos = ['MD5', 'SHA-1', 'SHA-256', 'SHA-512'];
    const steps = [];
    const parts = await window.ToolkitFileChecksum.hashFile(file, algos, { streamAbove: 0, chunkSize: 1000, onProgress: (fraction) => steps.push(fraction) });
    const whole = await window.ToolkitFileChecksum.hashFile(file, algos);
    return { parts, whole, steps: steps.length, last: steps.pop() };
  });
  assert.deepEqual(streamed.parts, expectedSums, `File Checksum in parts: ${JSON.stringify(streamed.parts)}`);
  assert.deepEqual(streamed.whole, expectedSums, `File Checksum at once: ${JSON.stringify(streamed.whole)}`);
  assert.equal(streamed.steps, 6, `File Checksum progress steps: ${streamed.steps}`);
  assert.equal(streamed.last, 1, 'File Checksum progress did not reach the end.');

  // User Agent Parser: browsers built on Chrome, iOS browsers, ChromeOS, Android tablets, bots and scripts.
  await page.navigate('/tools/user-agent.html');
  const agents = await page.evaluate((list) => list.map((ua) => {
    const input = document.getElementById('uaInput');
    input.value = ua;
    document.getElementById('uaParseBtn').click();
    return [...document.querySelectorAll('#uaResult .ix-0efe87')].map((node) => node.textContent.trim()).join(' | ');
  }), [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0',
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15',
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'curl/8.11.0'
  ]);
  assert.deepEqual(agents, [
    'Opera 116.0.0.0 | Windows 10 or 11 | Desktop | Blink',
    'Samsung Internet 26.0 | Android 14 | Mobile | Blink',
    'Chrome 131.0.6778.73 | iOS 17.5 | Mobile | WebKit',
    'Firefox 132.0 | iOS 17.5 | Mobile | WebKit',
    'Chrome 131.0.0.0 | ChromeOS | Desktop | Blink',
    'Chrome 131.0.0.0 | Android 13 | Tablet | Blink',
    'Googlebot 2.1 | Unknown | Bot or script | Unknown',
    'curl 8.11.0 | Unknown | Bot or script | Unknown'
  ], `User Agent Parser: ${JSON.stringify(agents)}`);
  await open('/tools/user-agent.html', 'tr');
  const turkishAgent = await page.evaluate(() => {
    document.getElementById('uaInput').value = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';
    document.getElementById('uaParseBtn').click();
    return document.getElementById('uaResult').textContent;
  });
  assert(turkishAgent.includes('Windows 10 ya da 11') && turkishAgent.includes('Masaüstü') && turkishAgent.includes('İşletim Sistemi'), `User Agent Parser in Turkish: ${turkishAgent}`);
  await open('/tools/user-agent.html');

  // Fake Data Generator: reserved example domains and fictional 555-01xx numbers only.
  await page.navigate('/tools/fake-data.html');
  const fake = await page.evaluate(() => {
    document.getElementById('fd-count').value = '100';
    document.getElementById('fd-generate-btn').click();
    return JSON.parse(document.getElementById('fd-output').value);
  });
  assert.equal(fake.length, 100);
  const realContact = fake.filter((record) => !/@(?:example\.(?:com|net|org)|mail\.example|inbox\.test)$/.test(record.email) || !/^\+1-[2-9]\d\d-555-01\d\d$/.test(record.phone));
  assert.deepEqual(realContact, [], `Fake Data with real-looking contacts: ${JSON.stringify(realContact.slice(0, 3))}`);

  // Turkish pages: browser JSON errors, Base64, Unicode Inspector, TOTP, certificate and "Result copied!" texts.
  const turkishTexts = {};
  await page.navigate('/tr/tools/json-validator.html');
  await wait(300);
  turkishTexts.json = await page.evaluate(async () => {
    document.getElementById('jval-input').value = 'zz!!';
    document.getElementById('jval-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return document.getElementById('jval-msg').textContent;
  });
  await page.navigate('/tr/tools/base64.html');
  await wait(300);
  turkishTexts.base64 = await page.evaluate(async () => {
    document.getElementById('b64Input').value = 'a$b';
    document.getElementById('b64DecodeBtn').click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return document.getElementById('b64Error').textContent;
  });
  await page.navigate('/tr/tools/unicode-inspector.html');
  await wait(300);
  turkishTexts.unicode = await page.evaluate(() => {
    document.getElementById('unicodeRun').click();
    return document.getElementById('unicodeOutput').value;
  });
  await page.navigate('/tr/tools/totp.html');
  await wait(300);
  turkishTexts.totp = await page.evaluate(async () => {
    document.getElementById('totpSecret').value = 'JBSWY3DPEHPK3PXP';
    document.getElementById('totpGenerate').click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    return document.getElementById('totpCountdown').textContent;
  });
  await page.navigate('/tr/tools/string-escape.html');
  await wait(300);
  turkishTexts.copied = await page.evaluate(async () => {
    try { navigator.clipboard.writeText = async () => {}; } catch { /* read-only in some engines */ }
    document.getElementById('seInput').value = 'a"b';
    document.getElementById('seInput').dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    document.getElementById('seCopy').click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return document.getElementById('toast-container').textContent;
  });
  // Chromium gives no line for this one. The words must stand there once, whichever browser it is.
  assert.match(turkishTexts.json, /^Geçersiz JSON(?:, satır 1, sütun 1)? \((?!.*Geçersiz)/, `Turkish JSON error: ${turkishTexts.json}`);
  // What each browser says, translated the same everywhere, and unchanged when it is translated again.
  const jsonErrors = {
    'JSON.parse: unexpected character at line 1 column 1 of the JSON data': 'Geçersiz JSON, satır 1, sütun 1 (unexpected character)',
    'Unexpected token \'z\', "zz!!" is not valid JSON': 'Geçersiz JSON (Unexpected token \'z\', "zz!!" is not valid JSON)',
    'Unexpected token \'}\', "{\n  "a": }" is not valid JSON': 'Geçersiz JSON (Unexpected token \'}\', "{\n  "a": }" is not valid JSON)',
    'Expected double-quoted property name in JSON at position 7 (line 1 column 8)': 'Geçersiz JSON, satır 1, sütun 8 (Expected double-quoted property name)',
    'Unexpected non-whitespace character after JSON at position 2 (line 1 column 3)': 'Geçersiz JSON, satır 1, sütun 3 (Unexpected non-whitespace character after JSON)',
    'Unexpected end of JSON input': 'Geçersiz JSON (Unexpected end of JSON input)',
    'JSON Parse error: Unexpected identifier "zz"': 'Geçersiz JSON (Unexpected identifier "zz")'
  };
  const jsonTranslated = await page.evaluate((messages) => messages.map((message) => {
    const { t } = window.ToolkitI18n;
    return [t(message), t(t(message)), t(`Invalid JSON: ${message}`), t(t(`Invalid JSON: ${message}`)), t(t(`Schema: ${message}`))];
  }), Object.keys(jsonErrors));
  assert.deepEqual(jsonTranslated, Object.values(jsonErrors).map((text) => [text, text, text, text, `Schema: ${text}`]));
  assert.equal(turkishTexts.base64, 'Geçersiz Base64 dizesi: beklenmeyen karakterler var.');
  assert.match(turkishTexts.unicode, /^Normalleştirilmiş \(NFC\): \n\nKod noktaları:\n\(boş girdi\)$/, `Turkish Unicode Inspector: ${turkishTexts.unicode}`);
  assert.match(turkishTexts.totp, /^\d+ sn sonra yenilenir$/, `Turkish TOTP: ${turkishTexts.totp}`);
  assert(turkishTexts.copied.includes('Sonuç kopyalandı!'), `Turkish copy toast: ${turkishTexts.copied}`);

  // Dates follow the page's language, not the browser's: Turkish pages write 15.11.2023 style dates.
  await page.navigate('/tr/tools/timestamp.html');
  await wait(300);
  const turkishDates = await page.evaluate(() => {
    document.getElementById('tsUnixInput').value = '1700000000';
    document.getElementById('tsSecBtn').click();
    document.getElementById('tsToDateBtn').click();
    return { timestamp: document.getElementById('tsUnixResult').textContent, expected: new Date(1700000000000).toLocaleString('tr') };
  });
  assert(turkishDates.timestamp.includes(turkishDates.expected), `Turkish timestamp date: ${JSON.stringify(turkishDates)}`);
  await page.navigate('/tr/tools/jwt-decoder.html');
  await wait(300);
  const turkishJwt = await page.evaluate(async () => {
    const part = (value) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    document.getElementById('jwtInput').value = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iat: 1700000000, exp: 4102444800 })}.c2ln`;
    document.getElementById('jwtDecodeBtn').click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { text: document.getElementById('jwtResults').textContent, issued: new Date(1700000000000).toLocaleString('tr') };
  });
  assert(turkishJwt.text.includes(turkishJwt.issued), `Turkish JWT dates: ${turkishJwt.text.slice(0, 300)}`);
  // Video Trimmer's texts made at run time, on its Turkish page.
  await page.navigate('/tr/tools/video-trimmer.html');
  await wait(300);
  const turkishTrimmer = await page.evaluate(async () => {
    const $ = (selector) => document.querySelector(selector);
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const set = (selector, value, type = 'input') => { $(selector).value = value; $(selector).dispatchEvent(new Event(type)); };
    $('#vtSample').click();
    for (let n = 0; n < 100 && $('#vtEditor').hidden; n += 1) await pause(50);
    set('#vtStart', '1.5');
    const snapped = $('#vtNote').textContent;
    set('#vtStart', '3.5'); set('#vtSnap', 'after', 'change');
    const none = $('#vtNote').textContent;
    set('#vtSnap', 'before', 'change'); set('#vtStart', '1.5');
    $('#vtCut').click();
    for (let n = 0; n < 100 && $('#vtResult').hidden; n += 1) await pause(50);
    return { source: $('#vtSource').textContent.split(' · ').pop(), snapped, none, announce: $('#vtAnnounce').textContent.split(' ').slice(0, 2).join(' ') };
  });
  assert.deepEqual(turkishTrimmer, {
    source: '4 anahtar kare',
    snapped: '0:01.500 anında anahtar kare yok, bu yüzden bölüm 0:01.000 anındaki anahtar karede başlar.',
    none: 'Başlangıç ile bitiş arasında anahtar kare yok. Bitişi ileri alın ya da başlangıcı önceki anahtar kareye alın.',
    announce: 'Kesim hazır.'
  });
  // Sound only on the Turkish page, with a MOV that has sound (the sample clip has none).
  const turkishSoundOnly = await page.evaluate(async () => {
    const $ = (selector) => document.querySelector(selector);
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const set = (selector, value, type = 'input') => { $(selector).value = value; $(selector).dispatchEvent(new Event(type)); };
    const noSound = $('#vtKeep option[value="sound"]').disabled;
    const files = new DataTransfer();
    files.items.add(new File([await (await fetch('/tests/fixtures/video/h264-aac.mov')).arrayBuffer()], 'clip.mov'));
    $('#vtFile').files = files.files; $('#vtFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && !$('#vtSource').textContent.startsWith('clip.mov'); n += 1) await pause(50);
    set('#vtKeep', 'sound', 'change'); set('#vtStart', '0.55'); set('#vtEnd', '1.2');
    const label = $('#vtKeep option[value="sound"]').textContent;
    const note = $('#vtNote').textContent;
    $('#vtResult').hidden = true;
    $('#vtCut').click();
    for (let n = 0; n < 100 && $('#vtResult').hidden; n += 1) await pause(50);
    return { noSound, label, note, snapOff: $('#vtSnap').disabled, announce: $('#vtAnnounce').textContent.split(' ').slice(0, 2).join(' ') };
  });
  assert.deepEqual(turkishSoundOnly, {
    noSound: true,
    label: 'Yalnızca ses (M4A, WebM)',
    note: 'Yalnızca ses korunuyor, bu yüzden bölüm seçtiğiniz yerde ya da saniyenin birkaç yüzde biri önce başlar.',
    snapOff: true,
    announce: 'Kesim hazır.'
  });
  // Video Inspector's sections, made at run time, on its Turkish page: Turkish labels, numbers and dates.
  await page.navigate('/tr/tools/video-inspector.html');
  await wait(300);
  const turkishInspector = await page.evaluate(async () => {
    const $ = (selector) => document.querySelector(selector);
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    $('#viSample').click();
    for (let n = 0; n < 100 && $('#viResult').hidden; n += 1) await pause(50);
    return [...document.querySelectorAll('#viSections section')].map((section) => [section.querySelector('h2').textContent, ...[...section.querySelectorAll('.dt-stat')].map((group) => `${group.querySelector('dt').textContent}=${group.querySelector('dd').textContent}`)]);
  });
  assert.deepEqual(turkishInspector, [
    ['Dosya', 'Kapsayıcı=MP4 (isom)', 'Boyut=19,8 KB', 'Uzunluk=0:04.000', 'Toplam bit hızı=41 kbit/s', 'Hızlı başlangıç=Evet', 'Bu tarayıcıda oynar=Evet', 'Kodekleriyle MIME türü=video/mp4; codecs="avc1.4D4015"'],
    ['Video izi 1', 'Kodek=H.264 (AVC)', 'Kodek dizesi=avc1.4D4015', 'Profil=Main', 'Seviye=2,1', 'Görüntü boyutu=480 × 270', 'Döndürme (saat yönünde)=0°', 'Kare hızı=25 fps', 'Kareler=100', 'Anahtar kareler=4', 'Anahtar kare sıklığı=1 sn', 'Anahtar kareler arasındaki en uzun aralık=1 sn', 'Sırası değişen kareler (B-kareler)=Evet', 'Bit hızı=37 kbit/s', 'Veri=18 KB', 'Dil=Belirtilmemiş']
  ]);
  // Video to MP4 on its Turkish page: the source line, the result and a refusal.
  await page.navigate('/tr/tools/video-to-mp4.html');
  await wait(300);
  const turkishToMp4 = await page.evaluate(async () => {
    const $ = (selector) => document.querySelector(selector);
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    $('#vmSample').click();
    for (let n = 0; n < 100 && $('#vmEditor').hidden; n += 1) await pause(50);
    $('#vmConvert').click();
    for (let n = 0; n < 100 && $('#vmResult').hidden; n += 1) await pause(50);
    const done = { source: $('#vmSource').textContent.split(' · ').slice(1).join(' · '), size: $('#vmSize').textContent, announce: $('#vmAnnounce').textContent.split(' ').slice(0, 2).join(' ') };
    const files = new DataTransfer(); files.items.add(new File(['not a video at all'], 'notes.txt'));
    $('#vmFile').files = files.files; $('#vmFile').dispatchEvent(new Event('change'));
    for (let n = 0; n < 100 && $('#vmError').hidden; n += 1) await pause(50);
    return { ...done, error: $('#vmError').textContent };
  });
  assert.deepEqual(turkishToMp4, {
    source: '19,8 KB · 0:04.000 · MP4 · H.264 (AVC)',
    size: '19,8 KB',
    announce: 'Dönüştürme hazır.',
    error: 'Bu dosya bir MP4, MOV, WebM ya da Matroska videosu değil.'
  });
  // The Analysis tools on their Turkish pages: every label, number and sentence made at run time.
  const turkishAnalysis = async (slug, body) => {
    await page.navigate(`/tr/tools/${slug}.html`);
    await wait(300);
    const shown = await page.evaluate(async (source) => {
      const $ = (selector) => document.querySelector(selector);
      const until = async (test) => { for (let n = 0; n < 150 && !test(); n += 1) await new Promise((resolve) => setTimeout(resolve, 20)); };
      const choose = (selector, bytes, name) => { const files = new DataTransfer(); files.items.add(new File([bytes], name)); $(selector).files = files.files; $(selector).dispatchEvent(new Event('change')); };
      const stats = (selector) => [...document.querySelectorAll(`${selector} .dt-stat`)].map((item) => `${item.querySelector('dt').textContent}=${item.querySelector('dd').textContent}`);
      return new Function('$', 'until', 'choose', 'stats', `return (async () => { ${source} })();`)($, until, choose, stats);
    }, body);
    // With its results on show, the page still fits the narrowest phone: only the byte and entry tables scroll.
    await page.viewport(320, 800);
    await wait(150);
    const outside = await page.evaluate(() => {
      const card = document.querySelector('.tool-card, .card') || document.querySelector('main');
      const edge = Math.min(innerWidth, card.getBoundingClientRect().right) + 0.5;
      return [...card.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > edge && !node.parentElement.closest('.an-hex-wrap, .an-table-wrap')).map((node) => `${node.tagName} ${node.id || node.className}`);
    });
    assert.deepEqual(outside, [], `${slug} is wider than a phone`);
    await page.viewport(1280, 900);
    return shown;
  };
  assert.deepEqual(await turkishAnalysis('binary-inspector', `
    $('#biSample').click(); await until(() => stats('#biStats').length > 3);
    $('#biSearch').value = '00'; $('#biFind').click(); await until(() => $('#biMatches').textContent.includes('konum'));
    $('#biStrings').click(); await until(() => !$('#biStringsResult').hidden);
    return [stats('#biStats'), stats('#biValues').slice(1, 3), stats('#biValues').slice(9, 14), $('#biPosition').textContent, $('#biSelection').textContent, $('#biMatches').textContent, $('#biStringsStatus').textContent, $('#biGrid th').textContent];`), [
    ['Dosya türü=Tanınmadı', 'Dosya boyutu=4 KB (4.096 bayt)', 'Entropi=bayt başına 8 bit üzerinden 5,996', 'Farklı bayt değeri=256 üzerinden 256', 'Sıfır baytlar=1.468 (%35,8)', 'Metin karakterleri=1.089 (%26,6)'],
    ['uint8 / int8=0 / 0', 'uint16 / int16=0 / 0'],
    ['ULEB128=0 (1 bayt)', 'SLEB128=0 (1 bayt)', 'UTF-8 karakteri=\\u0000 (U+0000)', 'Unix zamanı (32 bit)=2015-07-29 16:32:00 UTC', 'Windows FILETIME=1601-01-01 12:34:00 UTC'],
    '0x0 - 0x17F, toplam 4.096 bayt', 'Seçili: 0x7 (7) konumundaki bayt', '1.468 eşleşmeden 1., konum 0x7', '37 dizi bulundu, 37 tanesi gösteriliyor', 'Konum'
  ]);
  assert.deepEqual(await turkishAnalysis('file-comparison', `
    choose('#fcFileA', 'bir\\niki\\n', 'a.txt'); choose('#fcFileB', 'bir\\r\\niki\\r\\n', 'b.txt'); await until(() => !$('#fcResult').hidden);
    const storage = $('#fcTextNote').textContent;
    $('#fcSample').click(); await until(() => stats('#fcStats')[0].includes('637'));
    $('input[name="fcMode"][value="aligned"]').click(); await until(() => stats('#fcStats').length > 10);
    return [storage, $('#fcVerdict').textContent, stats('#fcStats'), $('#fcCount').textContent, $('#fcWhere').textContent, [...document.querySelectorAll('#fcBody tr')].map((row) => row.innerText.replace(/\\s+/g, ' ').trim())];`), [
    'Metin aynı. Dosyalar yalnızca şunlarda ayrılıyor: satır sonları. Birinci dosya: UTF-8, LF, satır sayısı: 2. İkinci dosya: UTF-8, CRLF, satır sayısı: 2.', 'Dosyalar farklı.',
    ['Birinci dosyanın boyutu=637 bayt', 'İkinci dosyanın boyutu=649 bayt', 'Dosya türü=ASCII', 'İlk fark=0x9C (156)', 'İlk farkın satırı ve baytı=10. satır, 14. bayt', 'Aynı konumda farklı olan bayt=465', 'Yalnızca uzun dosyadaki bayt=12', 'Baştaki eşit bayt=156', 'Sondaki eşit bayt=161',
      'Hizalama sonrası değişmeyen=619 (%95,38)', 'Silinen bayt=18', 'Eklenen bayt=30'], 'Fark sayısı: 3', '3 farktan 1.', ['1 Değişti 0x9C · 2 bayt 0x9C · 3 bayt', '2 Yalnızca ikinci dosyada - 0x13F · 27 bayt', '3 Yalnızca birinci dosyada 0x1CC · 16 bayt -']
  ]);
  assert.deepEqual(await turkishAnalysis('archive-inspector', `
    $('#aiSample').click(); await until(() => !$('#aiResult').hidden);
    $('#aiCheck').click(); await until(() => $('#aiProgress').textContent.includes('uyan'));
    const shown = [stats('#aiStats'), [...document.querySelectorAll('#aiFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), $('#aiProgress').textContent, $('#aiCount').textContent, [...document.querySelectorAll('#aiBody tr')].at(-1).innerText.replace(/\\s+/g, ' ').replace(/\\d{4}-\\S+ \\S+/, 'TARİH').trim()];
    choose('#aiFile', 'düz metin', 'not.txt'); await until(() => !$('#aiError').hidden);
    return [...shown, $('#aiError').textContent];`), [
    ['Arşiv biçimi=ZIP', 'Dosyalar=5', 'Klasörler=0', 'Açılmış boyut=159 bayt'],
    ['Tehlike Adı zararsız bir belge veya resim gibi görünen programlar ya da makrolu Office dosyaları (örneğin fatura.pdf.exe): 1.', 'Tehlike Yolu, açıldığı klasörün dışına çıkan girdiler ("../"): 1. Dikkatsiz bir program başka yerdeki dosyaların üzerine yazar (Zip Slip).', 'Uyarı Bir başkasından yalnızca büyük/küçük harfle ayrılan adlar: 1. Windows ve macOS\'ta biri diğerinin yerini alır.'],
    'Sağlama toplamı uyan girdi: 5 / 5.', '5 girdiden 5 tanesi gösteriliyor', '../../startup/run.sh klasörden çıkıyor Dosya 15 bayt 15 bayt (%100) Sıkıştırılmamış TARİH - 62E72A2B Uyuyor Kaydet',
    'Bu, aracın okuyabildiği bir arşiv değil. ZIP, TAR, gzip ve TAR.GZ dosyalarını, ayrıca JAR, APK, DOCX ve EPUB gibi ZIP tabanlı dosyaları açar.'
  ]);
  // Cells of a CSV file are data: a Turkish page must not translate the ones that happen to be words it knows.
  assert.deepEqual(await turkishAnalysis('csv-viewer', `
    $('#csvViewerInput').value = 'Name,Status,none\\nError,Size,Other'; $('#csvViewerRun').click(); await until(() => $('#csvViewerResult table'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    return [$('#csvViewerRun').textContent, ...[...document.querySelectorAll('#csvViewerResult th, #csvViewerResult td')].map((cell) => cell.textContent)];`), ['CSV’yi önizle', 'Name', 'Status', 'none', 'Error', 'Size', 'Other']);
  assert.deepEqual(await turkishAnalysis('har-inspector', `
    $('#hiSample').click(); await until(() => !$('#hiResult').hidden);
    document.querySelectorAll('#hiBody button')[4].click(); URL.createObjectURL = () => 'blob:none'; HTMLAnchorElement.prototype.click = () => {};
    $('#hiSave').click(); await until(() => $('#hiRemoved li'));
    const lines = (selector) => [...document.querySelectorAll(selector + ' li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim());
    const shown = [stats('#hiStats'), lines('#hiFindings'), lines('#hiSecrets'), lines('#hiRemoved'), $('#hiCount').textContent, document.querySelectorAll('#hiBody tr')[3].innerText.replace(/\\s+/g, ' ').trim(), $('#hiDetailsTitle').textContent, stats('#hiDetailStats'), [...document.querySelectorAll('#hiDetailParts h3')].map((node) => node.textContent)];
    choose('#hiFile', '{"a":1}', 'not.har'); await until(() => !$('#hiError').hidden);
    return [...shown, $('#hiError').textContent];`), [
    ['İstekler=8', 'Sunucu=1', 'Süre=2.830 ms', 'Aktarılan=2,2 MB', 'Kayıt zamanı=2026-01-15 09:30:00 UTC', 'Oluşturan=Toolkit sample 1'],
    ['Hata Sunucunun hata verdiği istekler (durum 500 ve üstü): 1.', 'Uyarı Sunucunun geri çevirdiği istekler (durum 400-499): 1.', 'Uyarı Bir saniye ya da daha uzun süren istekler: 2.', 'Uyarı 1 MB ve üstündeki yanıtlar: 1.', 'Not Sıkıştırılmadan gönderilen metin yanıtları: 1. gzip ya da Brotli ile çok daha küçük olurlardı.'],
    ['Özel Bulunan çerez değerleri: 16, farklı olanlar: 1. Oturum çerezini ele geçiren başka biri hesabı kullanabilir.', 'Özel Başlıklarda bulunan oturum bilgileri ve anahtarlar: 1, farklı olanlar: 1.', 'Özel Adreslerde bulunan anahtarlar: 1, farklı olanlar: 1.', 'Özel Gövdelerde bulunan parolalar ve anahtarlar: 2, farklı olanlar: 2.', 'Uyarı Gövdeler: isteklerde 1, yanıtlarda 1. Hiçbir denetimin tanıyamayacağı adlar, mesajlar ve başka kişisel veriler içerebilirler.'],
    ['Çıkarıldı Çıkarılan değerler: 20. Çıkarılan gövdeler: 0.', 'Uyarı Kopyada hâlâ kişisel veri içerebilecek gövdeler var. Onları da çıkarmak için yukarıdan gövdelerin tamamını seçin.'],
    '8 istekten 8 tanesi gösteriliyor', '4 GET 200 /hero.jpg shop.example yavaş büyük Görsel 1,8 MB 1.250 ms +160 ms', '5. istek',
    ['Adres=https://shop.example/api/login', 'Yöntem=POST', 'Durum=200', 'Protokol=h2', 'İçerik türü=application/json', 'İçeriğin boyutu=480 bayt', 'Sıkıştırma=br', 'Süre=210 ms', 'Sırada bekleme=1 ms', 'Gönderme=1 ms', 'Yanıtı bekleme=168 ms', 'Alma=40 ms'],
    ['İstek başlıkları', 'İstek gövdesi', 'Yanıt başlıkları', 'Yanıt gövdesi'], 'Bu JSON, ama HAR kaydı değil: içinde istek listesi yok.'
  ]);
  assert.deepEqual(await turkishAnalysis('http-message-diff', `
    $('#hdSample').click(); await until(() => !$('#hdResult').hidden);
    const rows = () => [...document.querySelectorAll('#hdBody tr')].map((row) => [...row.cells].slice(0, 3).map((cell) => cell.innerText.replace(/\\s+/g, ' ').trim()).join(' | '));
    const shown = [$('#hdVerdict').textContent, stats('#hdStats'), $('#hdCount').textContent, rows()];
    $('#hdA').value = 'X-A: 1\\nno colon'; $('#hdB').value = 'X-A: 1'; $('#hdCompare').click();
    const note = $('#hdNoteList li').innerText.replace(/\\s+/g, ' ').trim();
    $('#hdB').value = 'yok'; $('#hdCompare').click();
    const error = $('#hdError').textContent; $('#hdSample').click();
    return [...shown, note, error];`), [
    'Mesajlar farklı. Gerçek farklar: 3.', ['Birinci mesaj=200 OK', 'İkinci mesaj=200', 'Gerçek farklar=3', 'Her seferinde değişen alanlar=1', 'Aynı anlam, başka yazım=6', 'Gövdeler=JSON olarak karşılaştırıldı'], '10 farktan 10 tanesi gösteriliyor',
    ['Gerçek fark | Set-Cookie session | Farklı çerez özellikleri', 'Gerçek fark | Gövde user.id | Başka türde değer', 'Gerçek fark | Gövde user.roles[1] | Yalnızca ikinci mesajda', 'Her seferinde değişir | Başlık Date | Farklı değer', 'Aynı anlam | İlk satır | Başka HTTP sürümü', 'Aynı anlam | İlk satır | Durumun başka sözle anlatımı', 'Aynı anlam | Başlık Content-Type | Başka biçimde yazılmış', 'Aynı anlam | Başlık Cache-Control | Başka biçimde yazılmış', 'Aynı anlam | Başlık Vary | Başka biçimde yazılmış', 'Aynı anlam | Başlık | Başka sıra'],
    'Tehlike Birinci mesaj, 2. satır: İki nokta içermeyen bir başlık satırı atlandı: no colon', 'İkinci metin bir HTTP mesajı değil: ne "GET / HTTP/1.1" gibi bir ilk satırı ne de başlıkları var.'
  ]);
  assert.deepEqual(await turkishAnalysis('log-inspector', `
    $('#liSample').click(); await until(() => $('#liBody tr'));
    const bars = $('#liBar').textContent; $('#liBars').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    const shown = [stats('#liStats'), [...document.querySelectorAll('#liFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), $('#liLevels').innerText.replace(/\\s+/g, ' ').trim(), bars, $('#liBar').textContent, $('#liCount').textContent, document.querySelector('#liGroups tr:nth-child(2)').cells[1].textContent];
    $('#liLevels input[value="info"]').click(); await until(() => $('#liFiltered').textContent.includes('eşleşiyor'));
    shown.push($('#liFiltered').textContent);
    choose('#liFile', '', 'bos.log'); await until(() => !$('#liError').hidden); const error = $('#liError').textContent;
    $('#liSample').click(); await until(() => !$('#liResult').hidden);
    return [...shown, error];`), [
    ['Kayıtlar=300', 'Satırlar=302', 'Log biçimi=Zamanlı satırlar', 'Hatalar=26 (%8,7)', 'Uyarılar=9', 'İlk zaman=2026-01-15 09:00:00 UTC', 'Son zaman=2026-01-15 10:59:30 UTC', 'Süre=2 sa 0 dk', 'Saat dilimi=Belirtilmiş, UTC olarak gösteriliyor'],
    ['Tehlike Hata yığılması: 2026-01-15 10:00 UTC ile başlayan dakikada 26 hata.', 'Not Logun yarısından fazlası tek bir mesaj (240 kayıt): INFO request <*> finished in <*> ms'],
    'Hata ayıklama (24) Bilgi (241) Uyarı (9) Hata (26)', 'Her çubuk 5 dk kapsar; en yüksek çubuğun kayıt sayısı: 39. Kayıtlarını görmek için bir çubuk seçin.', '2026-01-15 10:55:00 - 2026-01-15 10:59:59. Kayıt: 10, hata: 0, uyarı: 0', '300 kayıttan 100 tanesi gösteriliyor', 'Hata', '300 kayıttan 59 tanesi eşleşiyor',
    'Bu dosyada kayıt yok: dosya boş ya da yalnızca boş satırlardan oluşuyor.'
  ]);
  assert.deepEqual(await turkishAnalysis('sensitive-data-scanner', `
    $('#sdSample').click(); await until(() => $('#sdBody tr'));
    const rows = () => [...document.querySelectorAll('#sdBody tr')].map((row) => [...row.cells].map((cell) => cell.textContent));
    const shown = [$('#sdSource').textContent, $('#sdStatus').textContent, stats('#sdStats'), [...document.querySelectorAll('#sdFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), $('#sdKinds').innerText.replace(/\\s+/g, ' ').trim(), $('#sdCount').textContent, [0, 1, 8, 9].map((at) => rows()[at].join('|')), rows()[5][3]];
    const button = $('#sdBody button'); shown.push(button.getAttribute('aria-label')); button.click(); shown.push($('#sdBody button').textContent);
    choose('#sdFile', '', 'bos.txt'); await until(() => !$('#sdError').hidden); const error = $('#sdError').textContent;
    $('#sdSample').click(); await until(() => !$('#sdResult').hidden); $('#sdShow').click();
    return [...shown, error];`), [
    'Yapıştırılan metin', 'Tamamlandı.', ['Bulunan değerler=11', 'Farklı değerler=9', 'Anahtarlar ve parolalar=5', 'Kişisel veriler=5', 'Ağ adresleri=1', 'Satırlar=13'],
    ['Tehlike Anahtarlar ve parolalar: 4. Başka biri bunları gördüyse kopyadan çıkarmak yetmez: yenileriyle değiştirin.', 'Uyarı Kişisel veriler: 2. Paylaşmak için ait oldukları kişilerin rızası gerekebilir.'],
    'Erişim anahtarı (1) Parola (3) Oturum başlığı (1) E-posta adresi (1) Telefon numarası (1) Ödeme kartı (1) IBAN (1) Doğum tarihi (1) IP adresi (1)', 'Bulunan 11 değerden 11 tanesi gösteriliyor',
    ['4|Parola · DB_PASSWORD|****|Yanındaki sözcükler bunu gösteriyor|Çıkarılıyor', '5|Erişim anahtarı · AWS|****MPLE|Başka hiçbir şey bu biçimde olmaz; örnekler için ayrılmış|Çıkarılıyor', '12|Ödeme kartı · Visa|****1111|Denetim basamakları ya da içeriği doğru; testler için üretilmiş|Çıkarılıyor', '12|IBAN · GB|****4 32|Denetim basamakları ya da içeriği doğru|Çıkarılıyor'],
    'Aynı değer başka bir yerde bulundu', 'Çıkarılıyor: 4. satırdaki değer. Bırakmak için basın.', 'Kalıyor', 'Taranacak bir şey yok: metin boş.'
  ]);
  assert.deepEqual(await turkishAnalysis('ioc-extractor', `
    $('#icSample').click(); await until(() => $('#icBody tr'));
    const rows = () => [...document.querySelectorAll('#icBody tr')].map((row) => [...row.cells].map((cell) => cell.textContent));
    const shown = [stats('#icStats'), [...document.querySelectorAll('#icFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), rows().map((cells) => cells[0]).join(', '), [1, 2, 6, 7].map((at) => rows()[at][4]), $('#icCount').textContent];
    $('#icPublic').click(); shown.push($('#icCount').textContent); $('#icPublic').click();
    $('#icIgnore').value = '1.2.3.4/99'; $('#icIgnore').dispatchEvent(new Event('input')); shown.push($('#icError').textContent); $('#icIgnore').value = ''; $('#icIgnore').dispatchEvent(new Event('input'));
    choose('#icFile', 'yalnızca sözcükler', 'a.txt'); await until(() => $('#icFound').hidden && !$('#icResult').hidden); shown.push($('#icFindings').innerText.replace(/\\s+/g, ' ').trim());
    choose('#icFile', '', 'bos.txt'); await until(() => !$('#icError').hidden); shown.push($('#icError').textContent);
    $('#icSample').click(); await until(() => !$('#icResult').hidden);
    return shown;`), [
    ['Farklı göstergeler=12', 'Metindeki yerler=11', 'Zararsızlaştırılmış yazılan=3', 'Satırlar=11'],
    ['Uyarı Boş dosya özetleri: 1. Sayısız zararsız dosyayla eşleşirler, engellenmemeliler.', 'Not Alan adı da olabilecek dosya adları: 1. Metin bunları adres gibi yazmadığı için dosya sayıldılar.'],
    'Web adresi, Alan adı, IPv4 adresi, Ağ, E-posta adresi, SHA-256, MD5, Dosya adı, Dosya yolu, Kayıt defteri anahtarı, CVE numarası, ATT&CK tekniği',
    ['örnekler için ayrılmış; bir web adresinden', 'örnekler için ayrılmış; portlar: 8443', 'boş dosyanın özeti', 'alan adı da olabilir'], 'Listelenen: 12.', 'Listelenen: 7. Dışarıda bırakılan: 5.',
    'Bu bir ağ değil, bu yüzden onun için hiçbir şey dışarıda bırakılmadı: 1.2.3.4/99', 'Not Bu metinde gösterge bulunmadı.', 'Okunacak bir şey yok: metin boş.'
  ]);
  assert.deepEqual(await turkishAnalysis('pcap-inspector', `
    $('#piSample').click(); await until(() => $('#piBody tr'));
    const rows = (body) => [...document.querySelectorAll(body + ' tr')].map((row) => [...row.cells].map((cell) => cell.textContent).join('|'));
    const shown = [stats('#piStats'), [...document.querySelectorAll('#piFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), [...$('#piView').options].map((item) => item.textContent), $('#piViewHead').innerText.replace(/\\s+/g, ' ').trim(), rows('#piViewBody')[2], $('#piViewCount').textContent, rows('#piBody')[6], $('#piCount').textContent];
    $('#piViewBody button[aria-label*="arasındaki"]').click(); await until(() => $('#piTalkText').children.length); shown.push($('#piTalkNote').textContent);
    $('#piBody tr:nth-child(6) button').click(); await until(() => !$('#piPacket').hidden); shown.push($('#piPacketTitle').textContent, stats('#piLayers')[2]);
    $('#piBars').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' })); shown.push($('#piBar').textContent); $('#piText').value = 'dns'; $('#piApply').click(); shown.push($('#piFiltered').textContent);
    choose('#piFile', '', 'bos.pcap'); await until(() => !$('#piError').hidden); shown.push($('#piError').textContent);
    $('#piSample').click(); await until(() => !$('#piResult').hidden);
    return shown;`), [
    ['Paketler=12', 'Hattaki boyut=944 bayt', 'Konuşmalar=3', 'Adresler=3', 'İlk paket=2026-01-15 09:00:00.000 UTC', 'Süre=1,2 sn', 'Dosya biçimi=pcap 2.4', 'Kaydedildiği bağlantı=Ethernet'],
    ['Tehlike Şifrelenmeden gönderilen girişler: 1. Parolaları yol üstündeki herkes okuyabilirdi; bu dosyayı alan herkes de okuyabilir.', 'Uyarı Geri çevrilen bağlantılar: 1.', 'Not Şifrelenmeden gönderilen istekler (http): 1.'],
    ['Konuşmalar (3)', 'Adresler (3)', 'Protokoller (3)', 'Sorulan adlar (DNS) (1)', 'HTTP istekleri (1)', 'Şifresiz girişler (1)'], 'Konuşma Veri Protokol Ad Paketler Baytlar Süre Durumu', '192.0.2.10:50101 → 198.51.100.20:8080|-|TCP|shop.example|2|108 bayt|30 ms|geri çevrildi', '3 satırdan 3 tanesi gösteriliyor',
    '7|2026-01-15 09:00:00.360000|192.0.2.10:50100|198.51.100.20:80|HTTPyeniden gönderildi|138', '12 paketten 12 tanesi gösteriliyor', '192.0.2.10:50100 → 198.51.100.20:80: 84 bayt · 198.51.100.20:80 → 192.0.2.10:50100: 76 bayt',
    'Paket 6', 'TCP=Kaynak port: 50100 · Hedef port: 80 · Bayraklar: PSH, ACK · Sıra numarası: 1001 · Onaylanan yer: 9001 · Pencere: 65535 · Veri baytı: 84', '2026-01-15 09:00:01.220 ile 2026-01-15 09:00:01.240 arası. Paket: 1, bayt: 54, yinelenen ya da koparan: 1', '12 paketten 2 tanesi uyuyor', 'Bu dosyada paket yok.'
  ]);
  assert.deepEqual(await turkishAnalysis('executable-inspector', `
    $('#eiSample').click(); await until(() => $('#eiHashes tr'));
    const rows = (body) => [...document.querySelectorAll(body + ' tr')].map((row) => [...row.cells].map((cell) => cell.textContent).join('|'));
    const shown = [stats('#eiStats').slice(0, 9), [...document.querySelectorAll('#eiFindings li')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()), rows('#eiGuardBody').slice(0, 4), $('#eiSignature').textContent, rows('#eiAbleBody'), [...$('#eiView').options].map((item) => item.textContent), $('#eiViewHead').innerText.replace(/\\s+/g, ' ').trim(), rows('#eiViewBody')[1], $('#eiHashes button').getAttribute('aria-label')];
    $('#eiView').value = 'libraries'; $('#eiView').dispatchEvent(new Event('change')); shown.push(rows('#eiViewBody')[0]);
    choose('#eiFile', 'yalnızca sözcükler', 'a.txt'); await until(() => !$('#eiError').hidden); shown.push($('#eiError').textContent);
    $('#eiSample').click(); await until(() => !$('#eiResult').hidden);
    return shown;`), [
    ['Tür=Program', 'Dosya biçimi=PE, 64 bit', 'İşlemci=x86-64', 'Sistem=Windows, terminalde', 'Bayt sırası=küçük uçlu (little-endian)', 'Başladığı adres=0x140001000', 'Derleme tarihi=2026-01-15 09:00 UTC', 'En eski Windows sürümü=6.0', 'Bağlayıcı sürümü=14.40'],
    ['Uyarı Hem yazılabilen hem çalıştırılabilen bellek: .text. Bir saldırganın oraya koyduğu kod çalışabilir.', 'Not Programın bitiminden sonra 24 bayt başka veri var (ZIP). Kurulum programları böyledir; gizlenmiş veri de.', 'Not Program imzalı değil; içinde onu kimin yaptığını kanıtlayan bir şey yok.', 'Not Hata ayıklama sembollerinin yolu, derlendiği bilgisayardaki bir kullanıcının adını veriyor: mira.'],
    ['Rastgele adresler (ASLR)|kapalı|Program her seferinde başka bir adrese yüklenir.', 'Geniş rastgele adresler|kapalı|64 bitlik aralığın tümünü kullanır; adresleri tahmin etmek zorlaşır.', 'Veri çalışmaz (DEP)|açık|Bellekteki veri kod olarak çalışamaz.', 'Yığın koruması (GS)|anlaşılamıyor|Gizli bir değer, verinin yığının üstüne yazdığını fark eder.'],
    'Bu dosyada imza yok.', ['Ağı kullanmak|WSAStartup, connect', 'Başka programları başlatmak|CreateProcessW', 'İncelendiğini fark etmek|IsDebuggerPresent'], ['Bölümler (2)', 'Gerekli kitaplıklar (2)', 'Gerekli işlevler (5)'], 'Ad Adres Bellekteki boyut Dosyadaki boyut Haklar Entropi', '.rdata|0x140002000|512 bayt|512 bayt|r--|2,32', 'SHA-256 kopyala',
    'KERNEL32.dll|3|başlangıçta', 'Bu bir program değil. Windows (EXE, DLL), Linux (ELF) ve macOS (Mach-O) dosyaları okunur.'
  ]);

  // A run that fails takes the result of the run before it off the page, so it cannot be copied for the new input.
  const JSON_BAD = '{"a":';
  const STALE = [
    // tool, button, where the result is, fields to spoil (false unticks a box), and fields to fill first when there is no sample
    ['csv-to-json', '#csv2j-btn', '#csv2j-output', { '#csv2j-input': 'a,b\n"x' }], ['hmac', '#hmacBtn', '#hmacOutput', { '#hmacKey': '' }],
    ['base32', '#base32EncodeBtn', '#base32Output', { '#base32Input': '' }], ['base32', '#base32DecodeBtn', '#base32Output', { '#base32Input': '1' }, { '#base32Input': 'JBSWY3DP' }],
    ['hex-codec', '#hexEncodeBtn', '#hexOutput', { '#hexInput': '' }], ['hex-codec', '#hexDecodeBtn', '#hexOutput', { '#hexInput': 'x' }, { '#hexInput': '4142' }],
    ['html-codec', '#htmlEncodeBtn', '#htmlOutput', { '#htmlInput': '' }], ['html-codec', '#htmlDecodeBtn', '#htmlOutput', { '#htmlInput': '' }, { '#htmlInput': '&lt;' }],
    ['binary-text', '#binEncodeBtn', '#binOutput', { '#binInput': '' }], ['binary-text', '#binDecodeBtn', '#binOutput', { '#binInput': '2' }, { '#binInput': '01000001' }],
    ['random-number', '#rn-generate-btn', '#rn-output', { '#rn-min': '9', '#rn-max': '1' }, {}], ['random-string', '#rs-generate-btn', '#rs-output', { '#rs-upper': false, '#rs-lower': false, '#rs-numbers': false, '#rs-symbols': false }, {}],
    ['password', '#pwdGenBtn', '#pwdOutput', { '#optUpper': false, '#optLower': false, '#optNumbers': false, '#optSymbols': false }, {}],
    ['fake-data', '#fd-generate-btn', '#fd-output', Object.fromEntries(['name', 'email', 'phone', 'address', 'company', 'job', 'age', 'gender'].map((name) => [`#fd-${name}`, false])), {}],
    ['json-formatter', '#jsonBeautifyBtn', '#jsonOutput, #jsonStatus', { '#jsonInput': '' }], ['json-minifier', '#jmin-btn', '#jmin-output', { '#jmin-input': '' }],
    ['json-validator', '#jval-btn', '#jval-result', { '#jval-input': '' }], ['json-diff', '#jdiff-btn', '#jdiff-results', { '#jdiff-a': JSON_BAD }], ['json-sorter', '#jsort-btn', '#jsort-output', { '#jsort-input': JSON_BAD }],
    ['sql-formatter', '#sql-btn', '#sql-output', { '#sql-input': '' }], ['xml-formatter', '#xml-format-btn', '#xml-output', { '#xml-input': '<a>' }], ['xml-formatter', '#xml-minify-btn', '#xml-output', { '#xml-input': '<a>' }],
    ['html-minifier', '#hmin-btn', '#hmin-output', { '#hmin-input': '' }], ['css-minifier', '#cssmin-btn', '#cssmin-output', { '#cssmin-input': '' }], ['js-minifier', '#jsmin-btn', '#jsmin-output', { '#jsmin-input': "'x" }],
    ['svg-optimizer', '#svgOptimizeBtn', '#svgOutput, #svgStats', { '#svgInput': '<svg' }, { '#svgInput': '<svg xmlns="http://www.w3.org/2000/svg"><!-- x --></svg>' }],
    ['text-sorter', '#ts-sort-btn', '#ts-output', { '#ts-input': '' }], ['text-diff', '#diffCompareBtn', '#diffSummary, #diffOutput', { '#diffA': '', '#diffB': '' }], ['find-replace', '#fr-replace-btn', '#fr-output', { '#fr-find': '' }],
    ['timestamp', '#tsToDateBtn', '#tsUnixResult', { '#tsUnixInput': 'x' }, { '#tsUnixInput': '1767225600' }], ['timestamp', '#tsToUnixBtn', '#tsDateResult', { '#tsDateInput': '' }, { '#tsDateInput': '2026-01-15T09:00' }],
    ['uuid-validator', '#validateBtn', '#uuidResults', { '#uuidInput': '' }, { '#uuidInput': '00000000-0000-0000-0000-000000000000' }], ['ascii', '#asciiConvertBtn', '#asciiTableWrap', { '#asciiInput': '' }, { '#asciiInput': 'A' }], ['ascii', '#asciiReverseBtn', '#asciiReverseResult', { '#asciiCodeInput': 'zz' }, { '#asciiCodeInput': '65' }],
    ['mime-lookup', '#mime-btn', '#mime-result', { '#mime-input': '' }, { '#mime-input': 'pdf' }], ['jwt-decoder', '#jwtDecodeBtn', '#jwtResults', { '#jwtInput': '' }], ['qr-batch', '#qrbGenerate', '#qrbGrid', { '#qrbValues': '' }, { '#qrbValues': 'one' }],
    ['aes-gcm', '#aesEncrypt', '#aesOutput', { '#aesPass': '' }, { '#aesText': 'x', '#aesPass': 'y' }], ['aes-gcm', '#aesDecrypt', '#aesOutput', { '#aesText': '{}' }, { '#aesText': 'x', '#aesPass': 'y' }, '#aesEncrypt'],
    ['certificate-inspector', '#certInspect', '#certOutput', { '#certInput': '' }, { '#certInput': '-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----' }],
    ['pem-jwk', '#pemConvert', '#pemOutput', { '#pemInput': 'x' }, { '#pemInput': '{"kty":"OKP","crv":"Ed25519","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}' }],
    ['csp-generator', '#cspBuild', '#cspOutput', { '#cspDirectives': '{' }, {}], ['curl-builder', '#curlBuild', '#curlOutput', { '#curlUrl': 'x' }, { '#curlUrl': 'https://example.com/' }],
    ['cron-assistant', '#cronRun', '#cronResult', { '#cronInput': 'x' }, {}], ['css-specificity', '#specificityRun', '#specificityResult', { '#specificityInput': '' }, { '#specificityInput': '#a' }], ['css-clamp', '#clampRun', '#clampOutput', { '#clampMin': '99' }, {}],
    ['json-to-markdown', '#markdownJsonRun', '#markdownJsonOutput', { '#markdownJsonInput': JSON_BAD }, { '#markdownJsonInput': '[{"a":1}]' }], ['xml-to-json', '#xmlJsonRun', '#xmlJsonOutput', { '#xmlJsonInput': '<a>' }, { '#xmlJsonInput': '<a>1</a>' }],
    ['csv-viewer', '#csvViewerRun', '#csvViewerResult', { '#csvViewerInput': '' }, { '#csvViewerInput': 'a,b' }], ['time-zone-converter', '#zoneRun', '#zoneResult', { '#zoneDate': '' }, {}], ['date-duration', '#durationRun', '#durationResult', { '#durationEnd': '' }, {}],
    ['sitemap-generator', '#sitemapRun', '#sitemapOutput', { '#sitemapUrls': 'x' }, { '#sitemapUrls': 'https://example.com/' }]
  ];
  for (const [slug, button, result, spoil, fill, first] of STALE) {
    await open(`/tools/${slug}.html`);
    const seen = await page.evaluate(async ([button, result, spoil, fill, first]) => {
      const soon = async (test) => { for (let tries = 0; tries < 200 && !test(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20)); };
      const put = (fields) => Object.entries(fields).forEach(([selector, value]) => {
        const field = document.querySelector(selector);
        if (typeof value === 'boolean') field.checked = value; else field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const shown = () => [...document.querySelectorAll(result)].filter((node) => node.getClientRects().length).map((node) => (node.value ?? node.innerText).trim()).join('');
      const press = (selector) => document.querySelector(selector).click();
      if (fill) put(fill); else press('[data-example-group]');
      press(first || button);
      await soon(shown);
      const before = shown();
      document.querySelectorAll('.toast').forEach((toast) => toast.remove());
      put(spoil);
      press(button);
      await soon(() => document.querySelector('.toast--error'));
      return { before, error: document.querySelector('.toast--error .toast-msg')?.textContent, after: shown() };
    }, [button, result, spoil, fill ?? null, first ?? null]);
    assert(seen.before, `${slug} ${button}: the first run made no result.`);
    assert(seen.error, `${slug} ${button}: the failed run showed no error.`);
    assert.equal(seen.after, '', `${slug} ${button}: an old result stayed after "${seen.error}".`);
  }

  // Regex Tester: the time a pattern gets starts when the worker is ready, and no pattern runs without the worker,
  // where nothing could stop it. The page's script is started again with a worker that is late, missing or refused.
  for (const [path, language, lost] of [['/tools/regex-tester.html', 'en', 'The part that runs patterns could not be loaded.'], ['/tr/tools/regex-tester.html', 'tr', 'Desenleri çalıştıran bölüm yüklenemedi.']]) {
    await open(path, language);
    const regex = await page.evaluate(async () => {
      const Real = window.Worker;
      const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
      let mode = '';
      let started = 0;
      window.Worker = class extends EventTarget {
        constructor(url) {
          super();
          started += 1;
          if (mode === 'refused') throw new DOMException('refused', 'SecurityError');
          this.queue = [];
          const start = () => {
            if (this.ended) return;
            this.real = new Real(mode === 'missing' ? new URL('no-such.worker.js', url) : url);
            this.real.addEventListener('message', (event) => this.dispatchEvent(new MessageEvent('message', { data: event.data })));
            this.real.addEventListener('error', (event) => { event.preventDefault(); this.dispatchEvent(new Event('error', { cancelable: true })); });
            this.queue.forEach((message) => this.real.postMessage(message));
          };
          if (mode === 'late') setTimeout(start, 900); else start();
        }
        postMessage(message) { if (this.real) this.real.postMessage(message); else this.queue.push(message); }
        terminate() { this.ended = true; this.real?.terminate(); }
      };
      const source = document.querySelector('script[src*="tools/regex-tester.js"]').src;
      const load = async (next) => {
        mode = next;
        const main = document.querySelector('main');
        main.replaceWith(main.cloneNode(true)); // without the listeners of the script before
        document.getElementById('regexError').hidden = true;
        document.getElementById('regexPattern').value = '';
        const script = document.createElement('script');
        script.src = source;
        await new Promise((resolve) => { script.onload = resolve; document.body.append(script); });
      };
      const $ = (id) => document.getElementById(id);
      const type = (pattern, text) => {
        $('regexTest').value = text; $('regexFlags').value = 'g'; $('regexPattern').value = pattern;
        const start = performance.now();
        $('regexPattern').dispatchEvent(new Event('input', { bubbles: true }));
        return performance.now() - start < 200;
      };
      const settle = async () => { for (let turn = 0; turn < 300 && !$('regexStats').textContent && $('regexError').hidden; turn += 1) await pause(20); await pause(150); return [$('regexStats').textContent, $('regexError').hidden ? '' : $('regexError').textContent]; };
      const seen = {};
      await load('late');
      started = 0;
      type('a+', 'xaay'); await pause(600); type('a', 'xaay');
      seen.late = [...await settle(), started];
      type('(a+)+$', `${'a'.repeat(40)}!`);
      seen.stopped = (await settle())[1];
      for (const next of ['missing', 'refused']) {
        await load(next);
        await pause(150);
        const quiet = $('regexError').hidden;
        const quick = type('(a+)+$', `${'a'.repeat(26)}!`); // seconds on the page, not for ever
        const error = (await settle())[1];
        mode = '';
        type('a+', 'xaay');
        seen[next] = { quiet, quick, error, again: await settle() };
      }
      return seen;
    });
    const [one, two, slow] = language === 'tr' ? ['1 eşleşme', '2 eşleşme', 'Desen bu metinde yarım saniyeden uzun sürdü'] : ['1 match', '2 matches', 'The pattern took longer than half a second'];
    assert.deepEqual(regex.late, [two, '', 0], `${path}: a late worker: ${regex.late}`);
    assert(regex.stopped.startsWith(slow), `${path}: a pattern without end was not stopped: ${regex.stopped}`);
    for (const state of ['missing', 'refused']) {
      const { quiet, quick, error, again } = regex[state];
      assert(quiet && quick && error.startsWith(lost), `${path}: a ${state} worker: ${JSON.stringify(regex[state])}`);
      assert.deepEqual(again, [one, ''], `${path}: after a ${state} worker came back: ${again}`);
    }
  }

  // A copy the browser refuses is not reported as done: execCommand says so by returning false.
  await open('/tools/json-formatter.html');
  const refusedCopy = await page.evaluate(async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } });
    const results = [];
    for (const outcome of [() => false, () => { throw new Error('blocked'); }, () => true]) {
      document.querySelectorAll('.toast').forEach((toast) => toast.remove());
      document.execCommand = outcome;
      await copyToClipboard('text', 'JSON');
      results.push([...document.querySelectorAll('.toast')].map((toast) => [toast.classList.contains('toast--error'), toast.querySelector('.toast-msg').textContent]));
    }
    return [results, document.querySelectorAll('body > textarea').length];
  });
  assert.deepEqual(refusedCopy, [[[[true, 'Copy failed, please copy manually']], [[true, 'Copy failed, please copy manually']], [[false, 'JSON copied!']]], 0]);

  // The home page says so when a search finds nothing, and takes the message back.
  for (const [path, message] of [['/index.html', 'No tools match'], ['/tr/index.html', 'araç']]) {
    await open(path, path.startsWith('/tr/') ? 'tr' : 'en');
    const empty = await page.evaluate(async () => {
      const search = document.getElementById('hubSearch');
      const note = document.getElementById('hubNoResults');
      const states = [note.getClientRects().length > 0];
      for (const query of ['nonexistentzzzz', '']) {
        search.value = query;
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 300));
        states.push(note.getClientRects().length > 0);
      }
      return [states, note.textContent];
    });
    assert.deepEqual(empty[0], [false, true, false], `${path}: the message for a search without results: ${empty[0]}`);
    assert(empty[1].toLocaleLowerCase('tr').includes(message.toLocaleLowerCase('tr')), `${path}: ${empty[1]}`);
  }
  await open('/tools/hash.html');

  // Firefox logs the broken XML given to the XML tools above and the worker that is missing on purpose; neither is a fault.
  const errors = page.errors().filter((event) => !event.params.text?.startsWith('XML Parsing Error') && !event.params.text?.includes('/no-such.worker.js'));
  assert.deepEqual(errors, [], `Browser errors: ${JSON.stringify(errors).slice(0, 500)}`);
});

console.log('Audit regressions passed: Turkish search and folding, palette copy, Markdown, Base64 image, checksum ordering, blob cleanup, reverser copy, delegated copy buttons, typing case/skip accuracy, keyboard access to the QR Reader drop zone, cURL Builder quoting, Random Number ranges, Random String counts, Random Color ranges and exact numbers and key order in the JSON tools, and the text tools (cleaner, literal replace, line numbers, slugs, ASCII, binary, empty hashes, Markdown emphasis), Docker Run to Compose dollars and paths, cURL Converter encoding, and the developer tools (specificity, permissions, cron, URLs, robots.txt), the CSS generators, the data and media tools, the PEM / JWK Converter, File Checksum in parts, the User Agent Parser, Fake Data contacts, the Turkish leftovers, dates in the page language, the Video Trimmer, Video Inspector, Video to MP4 and the Analysis tools in Turkish, old results cleared by a failed run, the Regex Tester without its worker, refused copies and the empty home page search.');
