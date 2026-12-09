# Self-hosted browser libraries

Toolkit does not load scripts from a CDN. The files in this directory are pinned copies used by browser-only tools and are included in the service-worker cache.

| Files | Upstream version or revision | Licence | SHA-256 |
| --- | --- | --- | --- |
| `bcryptjs.umd.js` | bcryptjs 3.0.3, `umd/index.js` from the npm package (tarball SHA-1 `4b93d6a398c48bfc9f32ee65d301174a8a8ea56f`, as npm lists it) | Bundled upstream notices in `bcrypt.LICENSE.txt` | `ed01b52b436504d8bb7086d93fee4bd8edbb22d8ed88e1b456e0c604f30e79c4` |
| `qrcode-generator.js` | QR Code Generator revision `83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8` | MIT; see `qrcode-generator.LICENSE.txt` | `79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c` |
| `qrcode-generator-utf8.js` | Same revision; official UTF-8 adapter | MIT; see `qrcode-generator.LICENSE.txt` | `e522d64003b332e29271fdce4993ed3ae2934c8947f41654bd324ddcfa2de301` |
| `jsQR.min.js` | jsQR 1.4.0, locally retained jsDelivr minification | Apache-2.0; see `jsQR.LICENSE.txt` | `6f139698c4ccab1764764600cc6d1baf12fa00f00ee4b8781e36ed337e0fda07` |
| `pdf-lib.min.js` | pdf-lib 1.17.1, `dist/pdf-lib.min.js` from the npm package (tarball SHA-1 `9e7dd21261a0c1fb17992580885b39e7d08f451f`, as npm lists it) | MIT; see `pdf-lib.LICENSE.txt` (the bundle keeps the notices of the code it includes) | `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f` |
| `pdfjs.min.mjs`, `pdfjs.worker.min.mjs` | pdf.js 6.5.438, `build/pdf.min.mjs` and `build/pdf.worker.min.mjs` from the `pdfjs-dist` npm package (tarball SHA-1 `e7f8986ec4ea04057b5d9d2f0e5b63ea94d2303f`, as npm lists it) | Apache-2.0; see `pdfjs.LICENSE.txt` | `3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440`, `1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa` |
| `js-beautify.min.js` | js-beautify 2.0.3, `js/lib/beautifier.min.js` from the npm package (tarball SHA-1 `773c6a3cf51e72ce99df0458a9573e06a562fed1`, as npm lists it) | MIT; see `js-beautify.LICENSE.txt` | `921fbb92e4042e4cf07985d402c26e1f577c109f9b19ccf7e98005cc3d461212` |

Last reviewed on 2026-11-15: the GitHub Advisory Database lists no advisories for `bcryptjs`, `jsqr`, `qrcode-generator`, `pdf-lib` or `pdfjs-dist` (6.5.438). The QR Code Generator revision is the one npm publishes as 2.0.4, its latest release; jsQR 1.4.0 is still the latest release (the project has not released since 2020). pdf-lib 1.17.1 (2021) is its latest release; it is used by the PDF Merger, PDF Page Editor and Images to PDF, contains no `eval` and makes no network requests. pdf.js 6.5.438 (2026-11-01) is the latest release and is outside the ranges of the three advisories listed for `pdfjs-dist` (all for versions before 6.2.108); it draws the PDF Page Editor's page previews and the PDF to Images pages, is loaded only when someone asks for previews or opens a PDF there, and is therefore not in the install-time precache: the service worker caches it on first use. bcrypt.js moved from 2.4.3 to 3.0.3, which hashes with the `$2b$` prefix by default (it still verifies `$2a$` and `$2y$` hashes) and offers `truncates()`, which the bcrypt tool uses to warn that only the first 72 bytes of a password count.

js-beautify 2.0.3 (2026-06-30, its latest release) was added on 2026-12-09 for the Code Beautifier. The published file is the self-contained browser bundle: it exposes `beautifier.html`, `beautifier.css` and `beautifier.js`, contains no `eval` or `new Function`, and makes no network requests. The GitHub Advisory Database lists no advisories for `js-beautify` itself. npm audit does report moderate advisories for `minimatch` and `glob`, which the package reaches through `editorconfig` and `glob`; those dependencies serve only its command line and are not in the browser bundle, so `_data/vendor.json` lists them under `_notShipped`.

Upstream projects:

- bcrypt.js: <https://github.com/dcodeIO/bcrypt.js>
- QR Code Generator: <https://github.com/kazuhikoarase/qrcode-generator>
- jsQR: <https://github.com/cozmo/jsQR>
- pdf-lib: <https://github.com/Hopding/pdf-lib>
- pdf.js: <https://github.com/mozilla/pdf.js>
- js-beautify: <https://github.com/beautifier/js-beautify>

A scheduled workflow (`.github/workflows/vendor-audit.yml`) checks the versions in `_data/vendor.json` against the GitHub Advisory Database once a month and reports newer releases. It runs `_scripts/vendor_audit.mjs`, which fails on any advisory for a pinned package or for code it ships. An advisory reached only through a dependency listed under `_notShipped` for that package is reported as a notice instead. Add a dependency there only after checking that the published file does not include it.

When updating a library, replace it from the upstream project, update its version in `_data/vendor.json`, retain its licence, update the checksum here and in `tests/site-audit.mjs`, verify script load order, run `python3 build.py --all` (it recomputes `CACHE_VERSION` in `sw.js`), and run the complete test suite.

Pinned distributions remain byte-for-byte identical to the documented upstream artifact. `jsQR.min.js` therefore intentionally retains its upstream end-of-file style without an added newline; changing it would invalidate the pinned checksum without changing executable behaviour.
