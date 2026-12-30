<div align="center">

<img src="assets/images/favicon-128.png" width="72" height="72" alt="Toolkit logo" />

# Toolkit

### 166 developer utilities that run entirely in your browser.

[![Live site](https://img.shields.io/badge/Live%20site-abel0x.github.io%2Ftoolkit-262626?style=flat-square&logo=github)](https://abel0x.github.io/toolkit/)
[![Tools](https://img.shields.io/badge/Tools-166-262626?style=flat-square)](https://abel0x.github.io/toolkit/#tools-hub)
[![License](https://img.shields.io/badge/License-Apache--2.0-262626?style=flat-square)](LICENSE)
[![Runtime](https://img.shields.io/badge/Runtime-Static%20%2B%20offline-262626?style=flat-square)](#privacy-and-offline)

**[Open Toolkit](https://abel0x.github.io/toolkit/)** · [Türkçe](https://abel0x.github.io/toolkit/tr/) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<img src="assets/images/og-en.png" alt="Toolkit: everyday developer utilities, without the backend." width="100%" />

</div>

---

## What it is

Toolkit is a static collection of developer utilities for the everyday work that should not require uploading data to a third party: encoding, cryptography and JWTs, JSON and data conversion, text work, web and network inspection, CSS layout, images, PDFs, and more.

- Tool input stays on your device. It is processed with browser APIs such as Web Crypto, FileReader, Canvas, and `Intl`.
- After the first successful load the service worker has cached the site, so the tools keep working without a network connection.
- <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>K</kbd> searches the whole catalogue from any page, and <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Enter</kbd> in a tool's field runs the tool. <kbd>?</kbd> lists the shortcuts a page answers to.
- The interface is in English and Turkish. Every page also has a Turkish address under `/tr/` (for example `/toolkit/tr/tools/base64.html`) with Turkish titles and descriptions for search engines. The language menu switches between the two, and the choice is remembered in that browser: a visitor who chose Turkish and opens an English address is sent to its Turkish page. English pages do not download the Turkish dictionaries.
- Two dark themes: Graphite (the default) and Midnight, a deep blue. The moon or stone button in the header switches them, and the choice is remembered in that browser.
- There are no accounts, no backend, no analytics, and no stored tool input.

> A small amount of interface state is stored locally: the selected language, the colour theme (only when Midnight is chosen), the recently opened tools, and Typing Speed Test preferences (personal bests only if you opt in). The [privacy page](https://abel0x.github.io/toolkit/privacy/) lists every item by name; tool input, typed text, generated results, and opened files are never persisted.

## Tool catalogue

The [live site](https://abel0x.github.io/toolkit/) is the complete, searchable catalogue of all 166 tools. The current distribution is:

| Area | Tools | Examples |
| --- | ---: | --- |
| Security | 16 | Passwords, SHA/HMAC, AES-GCM, RSA, JWT signing, TOTP, certificates, card numbers |
| Encoding | 10 | Base64, Base32, URL, HTML, Hex, Binary, string escaping for JSON, Java, C#, SQL and more |
| Dev Tools | 22 | Regex, Markdown, Markdown tables, text diff, minifiers, code beautifier, .gitignore, keyboards and key events, mice, game controllers, .env, cron, docker run to Compose, semver, subnets, chmod |
| Data | 25 | JSON format/validate/diff, JSON to TypeScript, Go, Rust, Python, Java, C# and Kotlin, JSONPath, YAML, CSV, CSV to SQL |
| CSS & Color | 14 | Box shadows, border radius, cubic-bezier easing, flexbox, grid, gradients, palettes, contrast, colour blindness, clamp, units |
| Text Tools | 11 | Word count, typing speed, sorting, Unicode, slug, find and replace |
| Generators | 8 | UUID, QR, barcodes, lorem ipsum, random numbers, names and colours, fake data |
| Converters | 9 | Timestamp, time zones by country, date duration, bytes, number bases |
| Web Utilities | 13 | Browser and device info, URL, meta tags, CSP, cURL builder and converter, HTTP headers, sitemap |
| Media | 28 | Image conversion, redaction, colour picking, metadata, compression, images to PDF and back, PDF merge and page editing, SVG, favicon, screen recording, audio trimming, lossless video trimming, video inspection, video to MP4 without re-encoding, video to GIF, video frames, webcam, microphone, screen, touch screen and speaker tests |
| Analysis | 10 | Any file as bytes, two files compared byte by byte, what is inside a ZIP, TAR or gzip file and what is wrong with it, HAR recordings read and cleaned of cookies and keys, HTTP messages compared by meaning, large logs, texts cleaned of passwords and personal data, indicators of compromise, network captures, how programs are built |

### Latest release: 1.28.0

Two new tools in the **Analysis** category. **PCAP Inspector** opens network captures from Wireshark, tcpdump and routers: conversations, names, HTTP requests, TLS versions, the data of a connection put back in order, and every packet. It points out passwords sent in clear text, scans and lost packets, and saves the packets you filter. **Executable Inspector** shows how a Windows, Linux or macOS program is built without running it: its protections, libraries, functions, sections, version data, signature and checksums, and what stands out, such as packed code or hidden data. The **HAR Inspector** left passwords in bodies written as YAML, GraphQL, CDATA, plain text or lists of names and values; it now removes them (166 tools).

### 1.27.0

Two new tools in the **Analysis** category. **Sensitive Data Scanner** finds passwords, keys of over 40 services, email addresses, phone numbers, payment cards, IBANs and national numbers in a text or file, says why each one was found, and saves a copy without them. **IOC Extractor** lists the web addresses, domains, IP addresses, hashes, files and CVE numbers in a threat report, reads and writes addresses such as `hxxps://evil[.]com`, and exports CSV, JSON and STIX 2.1. The **HAR Inspector** left some keys and passwords in its cleaned copies, among them passwords under names in other languages and keys in webhook addresses; it now removes them (164 tools).

### 1.26.0

Three new tools in the **Analysis** category. **HAR Inspector** opens the network recordings browsers export, points out failed, slow and repeated requests, shows which cookies, keys and passwords the recording holds and saves a copy without them. **HTTP Message Diff** compares two requests or responses by meaning and tells real differences from another order, case or format. **Log Inspector** reads Apache, Nginx, syslog, JSON and application logs of up to five million entries, counts repeated messages together and shows errors over time. The **Archive Inspector** again finds disguised programs whose ending is hidden by an invisible character, and small files made to freeze the page no longer do (162 tools).

Earlier releases are described in the [changelog](CHANGELOG.md).

## Screenshots

<div align="center">

<img src="assets/images/Main.webp" alt="Toolkit home page: headline, tool search and the first tool cards" width="100%" />

<p><strong>Home</strong>: search first, then every tool by category.</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/images/Category.webp" alt="Toolkit home page filtered to the Security category" />
      <p align="center"><strong>Categories</strong><br />Tabs with tool counts filter the catalogue.</p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/images/Finder.webp" alt="Toolkit tool finder listing JSON tools" />
      <p align="center"><strong>Finder</strong><br />Find any utility with <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>K</kbd>.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/images/Password.webp" alt="Toolkit password generator" />
      <p align="center"><strong>Tool page</strong><br />Passwords are generated locally.</p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/images/Turkish.webp" alt="The Turkish JSON formatter page" />
      <p align="center"><strong>Türkçe</strong><br />Every page has a Turkish address under <code>/tr/</code>.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="assets/images/Theme.webp" alt="The Toolkit home page split in two: Graphite on the left, Midnight on the right" width="100%" />
      <p align="center"><strong>Themes</strong><br />Graphite (left) and Midnight (right). The button in the header switches them.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="assets/images/Mobile.webp" alt="Toolkit on a phone: home page, hash generator and Turkish home page" width="100%" />
      <p align="center"><strong>Mobile</strong><br />The same pages on a phone.</p>
    </td>
  </tr>
</table>

</div>

## Privacy and offline

Toolkit is hosted as static files on GitHub Pages. It has no application server, database, authentication, or API used to process tool input. The app uses local browser capabilities where possible:

| Need | Browser capability |
| --- | --- |
| Hashes, HMAC, AES-GCM, RSA | Web Crypto API |
| Files and image metadata | FileReader and browser file APIs |
| Image resize, compression and conversion | Canvas API |
| PDF merging, editing and rendering | Self-hosted pdf-lib and pdf.js, Canvas API |
| HTML, CSS and JavaScript formatting | Self-hosted js-beautify |
| Time-zone rendering | `Intl` and browser locale data |
| Offline availability | Service Worker and Cache Storage |

The site's [privacy page](https://abel0x.github.io/toolkit/privacy/) lists each item kept in the browser's storage; `tests/site-audit.mjs` fails if a script uses a storage key the page does not name. After a release, the service worker takes over open pages and they offer a Reload instead of reloading on their own.

Some tools use pinned, self-hosted vendor scripts for QR-code, bcrypt, PDF and code formatting support; they are part of the published offline cache and do not call a third-party service. Their upstream licence texts are retained beside the distributions in `assets/js/vendor/`. QR generation uses the MIT-licensed QR Code Generator with its UTF-8 adapter, QR reading uses Apache-2.0-licensed jsQR, bcrypt support retains its bundled upstream notices, and the PDF tools use MIT-licensed pdf-lib, plus Apache-2.0-licensed pdf.js for page previews and PDF to Images, which is downloaded only when first needed. The Code Beautifier uses MIT-licensed js-beautify. The .gitignore Generator's templates are a copy of GitHub's CC0-licensed github/gitignore collection, stored in `assets/js/data/` and refreshed with `_scripts/gitignore_templates.py`.

## Word lists

`words/` is a reusable bilingual data layer for local, themed typing practice. Consumers read `words/manifest.json` first and lazily load the selected list. To contribute a list, add its JSON file, register it in the manifest with an English source label, add the Turkish label to `assets/js/core/i18n-expansion.js`, and run `node tests/words-audit.mjs`. Lists must be neutral, appropriately licensed, NFC-normalised, and remain within the documented size budget.

The 2026-09-26 quality review removed synthetic expressions and unsupported quote attributions instead of retaining them to inflate list sizes. There are now 4,203 Turkish and 5,043 English entries. English medical terms retain exact NLM MeSH descriptor IDs; the 146 excerpts per language derive from 66 edition-matched base passages and explicitly labelled combinations. Turkish translations are editorial, not certified. See [word sources and verification](words/README.md) for the counts, licences, commands and limits of these checks.

## Run locally

There is no runtime build, package manager, bundler, or framework. A local HTTP server is enough:

```bash
git clone https://github.com/abel0x/toolkit.git
cd toolkit
python3 -m http.server 8080
```

Open [http://localhost:8080](http://localhost:8080). Serving over HTTP (instead of opening files directly) gives the browser access to the service worker and avoids file-origin restrictions.

To preview exactly what GitHub Pages serves, including the 404 page for missing addresses, assemble the published files and serve them under `/toolkit/`:

```bash
python3 build.py --site
python3 _scripts/serve.py _site
```

Then open [http://127.0.0.1:8000/toolkit/](http://127.0.0.1:8000/toolkit/); any missing address, such as `/toolkit/missing`, shows the 404 page.

## Deployment

The repository includes a GitHub Actions deployment workflow at `.github/workflows/deploy-pages.yml`. Pull requests run the same build and tests without deploying. Every push to `main` and every manual workflow dispatch will:

1. fail if any generated file (registries, navigation, tool counts, Turkish pages, precache lists, sitemap, cache version) is out of date;
2. run the static, localisation and accessibility audits, axe-core on every page, the browser-function suites, and the installed-offline test; and
3. assemble only the published files in `_site/`, then upload and deploy that verified artifact to GitHub Pages.

To enable it once in GitHub, open **Settings → Pages**, choose **GitHub Actions** as the publishing source, then push or run **Deploy Toolkit to GitHub Pages** from the Actions tab. The deployment environment reports the resulting site URL; for this repository it is `https://abel0x.github.io/toolkit/`.

Search engines read `robots.txt` only at the root of a host, so a project site under `/toolkit/` cannot advertise its sitemap that way. Submit `https://abel0x.github.io/toolkit/sitemap.xml` once in Google Search Console (and Bing Webmaster Tools, if you use it) instead.

## Quality checks

The repository includes a small, dependency-free maintenance helper and static/browser checks. `_scripts/test_all.sh` runs every suite CI runs, in order, and prints a one-line verdict (logs go to `${TMPDIR:-/tmp}/toolkit-tests`). To run them one by one, from the project root:

```bash
# Regenerate tool registries, expansion pages, navigation, tool counts, the
# Turkish /tr/ pages, precache lists, the sitemap, and the content-hashed cache version.
python3 build.py --all
# Fail if any generated file is out of date (CI and the pre-commit hook run this).
python3 build.py --check
# Optional, once per clone: run that check before every commit.
git config core.hooksPath .githooks

# Check published pages, references, assets, and tool metadata.
node tests/site-audit.mjs

# Check word-list schemas, references, normalisation, and payload budgets.
node tests/words-audit.mjs

# Check the engines of the Analysis tools (DEFLATE, archives, strings, file types, comparisons, HAR recordings, HTTP messages, logs, network captures, programs) against zlib, zipfile, tarfile, strings, cmp, diff, grep, tshark, readelf, pefile, Node's HTTP parser and recordings and logs other programs made, on sound, damaged and misleading files.
node tests/analysis-vectors.mjs

# Repeat literal-preservation, nested conversion and invalid-input regressions.
node tests/conversion-regressions.mjs

# Test typing edits, composition, charts, records, every category and i18n in Firefox.
node tests/typing-regressions.mjs
# Optional: also run three real 60-second tests at a steady 60 WPM.
TYPING_TIMING=1 node tests/typing-regressions.mjs
# Optional: use a locally installed Chromium/headless-shell binary instead.
CHROMIUM_BINARY=/absolute/path/to/chrome node tests/typing-regressions.mjs

# Guard audit fixes: Turkish İ search and folding, palette copy, Markdown parsing, Base64 image, checksum ordering, blob cleanup, CSP-safe copy buttons, and keyboard access to the QR Reader drop zone.
node tests/audit-regressions.mjs

# Check the output of 117 tools against independently computed known answers (hashes and MD5, bcrypt under every prefix, JWT signatures Node signed with HS/RS/PS/ES/EdDSA keys, UUID v7, OKLCH, passphrases, a QR code shown to the camera, text diffs, JSON trees, regex replacement, Markdown as HTML, encodings, conversions, XML, SQL, videos converted and cut, compared packet by packet with ffprobe …).
node tests/tool-vectors.mjs

# Optional: smoke-test every page in WebKit (Safari's engine). Needs Playwright, which is test-only and never a site dependency; CI runs it in .github/workflows/webkit.yml.
npm install --no-save playwright && npx playwright install --with-deps webkit
node tests/webkit-smoke.mjs

# Check Turkish dictionary integrity, dynamic patterns, title coverage, and form-control safety.
node tests/i18n-audit.mjs

# Check the generated /tr/ pages: Turkish metadata, canonical URLs, reciprocal hreflang links, references, and sitemap alternates.
node tests/turkish-seo-audit.mjs

# Open /tr/ pages in Firefox: static Turkish copy matching the runtime, forced Turkish, the Turkish-preference redirect, URL-based language switching, every tool's script with no English left that its Turkish pack should cover, and word lists.
node tests/turkish-pages-e2e.mjs

# Check semantic landmarks, label references, focus-order hazards, live regions, and token contrast in both themes.
node tests/accessibility-audit.mjs

# Run axe-core (WCAG 2.2 A/AA and best practices) on every English and Turkish page in Firefox, on desktop and a phone, in the Midnight theme, and with the tool finder and shortcut help open. axe-core is test-only; CI pins the same version.
npm install --no-save --no-package-lock axe-core@4.14.0
node tests/axe-audit.mjs

# Smoke-test all 166 tool pages and the licence and privacy pages in Firefox across desktop and mobile layouts, in English and Turkish, including aligned headers, breadcrumbs and related-tools rows, file and copy buttons that stay out of side-by-side layouts, the language menu, English pages free of Turkish dictionaries, accessible control names, example starters that each produce a result, and the Ctrl+Enter run shortcut.
node tests/tool-pages-e2e.mjs

# Check that every page applies the stored theme before it paints, and that the header button switches, remembers and names it across reloads, tool, Turkish and 404 pages and other tabs.
node tests/theme-e2e.mjs

# Press "?" with real keys on every kind of page, share twelve tools as links and reopen them, refuse broken or hostile links, and check that no shared input reaches the server.
node tests/shortcuts-share-e2e.mjs

# Drop and open files into every tool that takes them (with the 5 MB limit), and check that every Copy and Download button hands over the exact output.
node tests/tool-io-e2e.mjs

# Exercise expansion tools, cryptographic vectors, UTF-8 conversions, QR round trips, safe rendering, homepage layout, and typing-test practice flows in Firefox.
node tests/expansion-e2e.mjs

# Check the QR generator several independent ways: its capacity table and alignment patterns against the QR library, every content type's payload format, and PNG/SVG exports of every style, colour, logo and size, decoded by jsQR, ZBar and (when installed) ZXing-C++, plus its phone and desktop layout.
node tests/qr-generator-e2e.mjs

# Install the real service worker under the GitHub Pages path, publish a pretend next release to check the "new version" notice, stop the server, and verify the cached site and the English and Turkish 404 page in Firefox.
node tests/offline-e2e.mjs
```

The browser checks start and stop their own local server and require a current Firefox installation and an audio server such as PipeWire or PulseAudio (Firefox runs Web Audio only with an audio device; CI starts PulseAudio, whose null sink stands in for one); the axe audit also needs the pinned `axe-core` package installed as shown above. The QR suite also needs `zbarimg` and `rsvg-convert` (Debian/Ubuntu: `zbar-tools` and `librsvg2-bin`), and the analysis suite `strings`, `cmp`, `diff`, `grep` and GNU `tar` (`binutils`, `diffutils`, `grep` and `tar`); for the QR suite, set `TOOLKIT_SKIP_EXTERNAL_DECODERS=1` to run it without them. The offline suite installs the real service worker under `/toolkit/`, serves a pretend next release to check the "new version is ready" notice, takes its server down, then verifies cached tools, Turkish pages (an unvisited one falls back to its English twin), word lists, vendor assets, the licence page, cache isolation, and the 404 fallback. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full contributor workflow.

## Project layout

```text
toolkit/
  index.html                    # Hub, filters, and tool catalogue
  404.html                      # Page-not-found page (English and Turkish)
  tools/                        # 166 individual static tool pages
  license/ · privacy/           # Licence and privacy pages
  tr/                           # Turkish copies of every page (generated)
  words/                        # Reusable bilingual word-list data
  _includes/_nav.html           # Shared navigation source
  _includes/og-card.html        # Source of the social preview images
  _data/tools.json              # Single source of the tool catalogue
  _data/lastmod.json            # Page hashes behind sitemap lastmod dates
  _data/seo-tr.json             # Turkish titles and descriptions for tr/
  _data/vendor.json             # Pinned vendor library versions (monthly audit)
  _scripts/translate.mjs        # Build helper that translates the tr/ pages
  _scripts/serve.py             # Local preview of _site/ as GitHub Pages serves it
  _scripts/test_all.sh          # Every CI test suite in one run
  _scripts/*.py, *.sh, *.mjs    # Maintainer helpers (new tool, translations, release)
  .github/social-preview.png    # Repository social preview (upload in Settings)
  .githooks/pre-commit          # Optional generated-file check
  .github/workflows/            # Build, test and deploy; WebKit smoke test; vendor audit; copyright year
  assets/
      css/
          core.css              # Tokens, reset, base rules
          components.css        # Shared controls and components
          compatibility.css     # Legacy tool compatibility rules
          inline-styles.css     # Former inline styles, as classes (CSP)
          pages/                # Home and tool page layouts
          features/             # Expansion tools and typing test styles
          tools/                # Rules for a single tool page
      js/
          core/                 # Navigation, theme, i18n, finder, file I/O, share links, JSON and YAML engines, the video file reader and writer, the archive, byte and comparison engines
          i18n/tr/              # Turkish string packs for tr/ (generated)
          pages/                # Page-specific controllers
          tools/                # Tool implementations
          vendor/               # Self-hosted browser libraries
      fonts/                    # JetBrains Mono, subset, for code areas
      images/                   # Logo, icons, link previews and screenshots
  tests/                        # Static audit and browser E2E checks
  build.py                      # Repeatable maintenance tasks
  sw.js                         # Offline cache worker
  sitemap.xml                   # Published URL index (generated)
```

### Localisation model

English source text lives in the HTML and JavaScript source. `assets/js/core/i18n.js` is the runtime; `assets/js/core/i18n-tr.js` holds the shared Turkish translations and the rules for strings with numbers, and `assets/js/core/i18n-expansion.js` the larger Turkish catalogue for tool pages and expansion controls. These two are the source of every Turkish string, but no page loads them whole. `404.html`, which has no Turkish twin and translates in place, loads the shared pack and a small pack of its own (`not-found.js`). A `/tr/` page loads small generated packs from `assets/js/i18n/tr/` instead: the strings its scripts can produce after the page has loaded, because everything static is already translated. English pages load `language-redirect.js` in `<head>` instead, which sends a visitor who chose Turkish to the `/tr/` page before anything is drawn. New visible copy must have a Turkish translation before it is merged. The selected language is read from and written to `localStorage` when a user changes it or opens a `/tr/` page. The redirect keeps one path in `sessionStorage` for that tab, so that offline, when the service worker can only offer the English twin of an unvisited `/tr/` page, it does not bounce back and forth.

`build.py --turkish` (part of `--all`) generates `tr/` from the English pages. Each copy ships its body already in Turkish: the build translates the visible text and the `aria-label`, `title`, `placeholder` and `alt` attributes with the same dictionaries and rules the browser uses (through `_scripts/translate.mjs`, so Node.js is needed to build), and the page declares `data-page-language="tr"` so text that scripts add later is translated too. The build also writes the packs (one shared by every page and one per page script, holding the dictionary entries whose English text appears as a string in those scripts), adds them to the copy, and adds the redirect script to the English page. A pack only holds strings written out in full: a label built from a template, such as `` `Copy ${label}` ``, needs each finished string in the script or a pattern in `i18n-tr.js`. File sizes from `formatBytes()` follow the page language (`1,5 KB`, `690 bayt`). Text that a script sets on an existing element, such as a `title` attribute, is not seen by the runtime; call `ToolkitI18n.t()` there. It gets its Turkish `<title>`, description, Open Graph and canonical tags from `_data/seo-tr.json`. Both copies carry reciprocal `hreflang` links (`x-default` is English), and `sitemap.xml` lists both with their alternates. Never edit `tr/` by hand.

## Contributing

Contributions are welcome if they keep tool input local, the site usable offline and accessible, and the runtime free of external dependencies. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request and [SECURITY.md](SECURITY.md) for responsible disclosure guidance.

## License

Copyright © 2024-2026 abel0x. Toolkit is licensed under the [Apache License 2.0](LICENSE). The published copy is available at [/license/](https://abel0x.github.io/toolkit/license/).

<div align="center">

Built with HTML · CSS · Vanilla JavaScript · Web Crypto API

[GitHub](https://github.com/abel0x/toolkit) · [Buy me a coffee](https://buymeacoffee.com/abel0x)

</div>
