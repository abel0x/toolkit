"""
build.py: Toolkit build helper
=====================================
Every task is idempotent: running it twice leaves the tree unchanged.

Usage:
  python3 build.py --all             Regenerate every maintained file (run before committing)
  python3 build.py --check           Fail if any maintained file is out of date (used by CI)
  python3 build.py --site            Assemble the publishable site in _site/

  python3 build.py --registry        Generate the browser tool registries from _data/tools.json
  python3 build.py --sync-expansion  Create or refresh generated expansion-tool shells
  python3 build.py --nav             Inject nav HTML from _includes/_nav.html into published pages
  python3 build.py --tool-headers    Generate the tool page headers (breadcrumb, icon, sample button)
  python3 build.py --related         End each tool page with its related tools
  python3 build.py --tool-count      Synchronize published static tool-count copy
  python3 build.py --metadata        Add social preview images and JSON-LD to the English pages
  python3 build.py --license         Publish LICENSE on the licence page, one line per span
  python3 build.py --turkish         Generate the tr/ pages from _data/seo-tr.json
  python3 build.py --words           Generate the word-list precache manifest
  python3 build.py --offline         Generate the tool precache manifest
  python3 build.py --sitemap         Generate sitemap.xml with content-based lastmod dates

_data/tools.json is the single source for the tool list: the two browser
registries, the expansion-tool shells and the sitemap are all generated from
it.

Any task also refreshes the service-worker CACHE_VERSION, a content hash of
every published file, so returning visitors never mix new HTML with stale
cached CSS or JavaScript.
"""

import argparse
import contextlib
import datetime
import hashlib
import html as html_lib
import io
import json
import os
import re
import shutil
import subprocess
import sys

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
ROOT        = os.path.dirname(os.path.abspath(__file__))
TOOLS_DIR   = os.path.join(ROOT, 'tools')
WORDS_DIR   = os.path.join(ROOT, 'words')
NAV_FILE    = os.path.join(ROOT, '_includes', '_nav.html')
SITE_BASE   = 'https://abel0x.github.io/toolkit/'

SITE_DIR    = os.path.join(ROOT, '_site')
TOOLS_JSON  = os.path.join(ROOT, '_data', 'tools.json')
LASTMOD_JSON = os.path.join(ROOT, '_data', 'lastmod.json')
SEO_TR_JSON = os.path.join(ROOT, '_data', 'seo-tr.json')
TR_DIR      = os.path.join(ROOT, 'tr')
TR_PREFIX   = 'tr/'
CORE_JS_DIR = os.path.join(ROOT, 'assets', 'js', 'core')

# Shared by every published page; tests/site-audit.mjs enforces it.
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self'; "
    "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; "
    "worker-src 'self'; manifest-src 'self'; object-src 'none'; "
    "base-uri 'self'; form-action 'none'"
)

# Everything GitHub Pages serves. Repository-only files (tests, build tooling,
# source data, documentation and local editor settings) are deliberately
# excluded.
PUBLISHED_FILES = (
    '.nojekyll', '404.html', 'LICENSE', 'index.html', 'manifest.json',
    'sitemap.xml', 'style.css', 'sw.js',
)
PUBLISHED_DIRS = ('assets', 'license', 'privacy', 'tools', 'tr', 'words')
UNPUBLISHED_SUFFIXES = ('.md',)


# ---------------------------------------------------------------------------
# Tool registry: _data/tools.json is the single source of the tool list
# ---------------------------------------------------------------------------

_RELATED_COUNT = 4
_IO_FILE_NAME = re.compile(r'[a-z0-9][a-z0-9.-]*\.[a-z0-9]+')


def _io_problems(io):
    """Explain what is wrong with a tool's "io" entry (see tool-io.js)."""
    if not isinstance(io, dict) or not io or set(io) - {'inputs', 'outputs'}:
        return ['io holds "inputs" and/or "outputs"']
    problems = []
    for selector, accept in io.get('inputs', {}).items():
        if not _ID_SELECTOR.fullmatch(selector) or not isinstance(accept, str) or not accept:
            problems.append(f'io input {selector} needs an #id and a list of accepted file types')
    for selector, options in io.get('outputs', {}).items():
        if not _ID_SELECTOR.fullmatch(selector) or not isinstance(options, dict) or set(options) - {'copy', 'save', 'beside'}:
            problems.append(f'io output {selector} needs an #id and copy, save or beside')
            continue
        if not options.get('copy') and not options.get('save'):
            problems.append(f'io output {selector} adds neither a Copy nor a Download button')
        if 'save' in options and not _IO_FILE_NAME.fullmatch(str(options['save'])):
            problems.append(f'io output {selector} saves to an unusable file name')
        if 'beside' in options and not _ID_SELECTOR.fullmatch(str(options['beside'])):
            problems.append(f'io output {selector} sits beside something that is not an #id')
    return problems
_ID_SELECTOR = re.compile(r'#[A-Za-z][\w-]*')
_TOOL_KEYS = {'slug', 'name', 'cat', 'desc', 'meta', 'tags', 'related', 'share', 'io', 'icon', 'shell', 'exampleStarter', 'coreScripts', 'added'}
_REGISTRY = None


def _registry():
    """Load and validate _data/tools.json once per run.

    Returns a list of tool dicts in catalogue order, each with its catLabel
    resolved from the category table.
    """
    global _REGISTRY
    if _REGISTRY is not None:
        return _REGISTRY
    with open(TOOLS_JSON, 'r', encoding='utf-8') as fh:
        data = json.load(fh)
    categories = data['categories']
    tools, seen, errors = [], set(), []
    for index, entry in enumerate(data['tools']):
        label = entry.get('slug', f'#{index}')
        unknown = set(entry) - _TOOL_KEYS
        if unknown:
            errors.append(f'{label}: unknown keys {sorted(unknown)}')
        for key in ('slug', 'name', 'cat', 'desc', 'tags'):
            if not entry.get(key):
                errors.append(f'{label}: missing {key}')
        if 'meta' in entry and (not isinstance(entry['meta'], str) or not entry['meta'].strip()
                                or entry['meta'] == entry.get('desc')):
            errors.append(f'{label}: meta must be a description that differs from desc (leave it out to reuse desc)')
        slug = entry.get('slug', '')
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', slug):
            errors.append(f'{label}: slug must be lowercase words joined by hyphens')
        if slug in seen:
            errors.append(f'{label}: duplicate slug')
        seen.add(slug)
        if entry.get('cat') not in categories:
            errors.append(f'{label}: unknown category {entry.get("cat")!r}')
        expansion = entry.get('shell') == 'expansion'
        if 'shell' in entry and not expansion:
            errors.append(f'{label}: shell must be "expansion" when present')
        if not entry.get('icon'):
            errors.append(f'{label}: missing icon')
        if 'added' in entry and not re.fullmatch(r'\d+\.\d+\.\d+', str(entry['added'])):
            errors.append(f'{label}: added must be the release that brought the tool, such as "1.11.0"')
        share = entry.get('share')
        if share is not None:
            fields = share.get('fields') if isinstance(share, dict) else None
            if (not isinstance(fields, list) or not fields or set(share) - {'fields', 'action'}
                    or not all(isinstance(field, str) and _ID_SELECTOR.fullmatch(field) for field in fields + [share.get('action', '#x')])):
                errors.append(f'{label}: share needs "fields" (a list of #id selectors) and optionally an "action" #id')
        io = entry.get('io')
        if io is not None:
            errors.extend(f'{label}: {problem}' for problem in _io_problems(io))
        if entry.get('exampleStarter') and not expansion:
            errors.append(f'{label}: exampleStarter applies only to expansion tools')
        for name in entry.get('coreScripts', ()):
            if not expansion or not os.path.isfile(os.path.join(ROOT, 'assets', 'js', 'core', f'{name}.js')):
                errors.append(f'{label}: coreScripts names files of assets/js/core/ (without .js) for an expansion tool')
        tools.append(dict(entry, catLabel=categories.get(entry.get('cat'), '')))
    known = {tool.get('slug') for tool in tools}
    for tool in tools:
        related = tool.get('related')
        if related is None:
            continue
        label = tool.get('slug')
        if (not isinstance(related, list) or len(related) != _RELATED_COUNT
                or len(set(related)) != len(related)):
            errors.append(f'{label}: related must list {_RELATED_COUNT} different tools')
        elif label in related:
            errors.append(f'{label}: related must not list the tool itself')
        elif not set(related) <= known:
            errors.append(f'{label}: related lists unknown tools {sorted(set(related) - known)}')
    if errors:
        raise SystemExit('_data/tools.json is invalid:\n  ' + '\n  '.join(errors))
    _REGISTRY = tools
    return tools


def _expansion_tools():
    return [tool for tool in _registry() if tool.get('shell') == 'expansion']


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _tool_files():
    """Yield absolute paths for every *.html file inside tools/."""
    for name in sorted(os.listdir(TOOLS_DIR)):
        if name.endswith('.html'):
            yield os.path.join(TOOLS_DIR, name)


def _page_prefix(path):
    """Return the relative asset prefix for one published HTML page."""
    relative = os.path.relpath(path, ROOT)
    return '../' * (len(relative.split(os.sep)) - 1)


# In --check mode writes land here instead of on disk, and later reads see
# them, so the full pipeline runs exactly as it would for real.
_PENDING = None


def _read(path):
    if _PENDING is not None and path in _PENDING:
        return _PENDING[path]
    with open(path, 'r', encoding='utf-8') as fh:
        return fh.read()


def _read_bytes(path):
    if _PENDING is not None and path in _PENDING:
        return _PENDING[path].encode('utf-8')
    with open(path, 'rb') as fh:
        return fh.read()


def _registered_tool_count():
    """Return the number of tools in the catalogue."""
    return len(_registry())


def _write(path, content):
    if _PENDING is not None:
        _PENDING[path] = content
        return
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(content)


def _remove(path):
    if _PENDING is not None:
        _PENDING[path] = None
        return
    os.remove(path)


# ---------------------------------------------------------------------------
# Expansion pages: static shell, local shared implementation
# ---------------------------------------------------------------------------

def _expansion_page(tool):
    slug = tool['slug']
    safe_title = html_lib.escape(tool['name'])
    safe_desc = html_lib.escape(tool['desc'])
    safe_meta = html_lib.escape(tool.get('meta', tool['desc']))
    url = f'{SITE_BASE}tools/{slug}.html'
    tool_count = _registered_tool_count()
    example_script = ''
    if tool.get('exampleStarter'):
        example_script = '  <script src="../assets/js/core/example-starters.js" defer></script>\n'
    core_scripts = ''.join(f'  <script src="../assets/js/core/{name}.js" defer></script>\n' for name in tool.get('coreScripts', ()))
    header = _tool_header(tool, f'<h1 class="section-title">{safe_title}</h1>',
                          f'<p class="section-desc">{safe_desc}</p>',
                          slug if tool.get('exampleStarter') else None, '        ')
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="{CONTENT_SECURITY_POLICY}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="{safe_meta}" />
  <link rel="canonical" href="{url}" />
  <meta property="og:title" content="{safe_title} | Toolkit" />
  <meta property="og:description" content="{safe_meta}" />
  <meta property="og:url" content="{url}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Toolkit" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="{safe_title} | Toolkit" />
  <meta name="twitter:description" content="{safe_meta}" />
  <title>{safe_title} | Toolkit</title>
  <link rel="stylesheet" href="../assets/css/core.css" />
  <link rel="stylesheet" href="../assets/css/components.css" />
  <link rel="stylesheet" href="../assets/css/compatibility.css" />
  <link rel="stylesheet" href="../assets/css/pages/tool.css" />
  <link rel="stylesheet" href="../assets/css/features/expansion-tools.css" />
  <link rel="stylesheet" href="../assets/css/inline-styles.css" />
  <link rel="icon" type="image/png" sizes="32x32" href="../assets/images/favicon-32.png" />
  <link rel="apple-touch-icon" href="../assets/images/favicon-256.png" />
  <meta name="theme-color" content="#0a0a0a" />
</head>
<body>
  <div id="toast-container" aria-live="polite" aria-atomic="true"></div>
  <header>
<!-- NAV:START -->
<!-- NAV:END -->
  </header>
  <main class="tool-page-main">
    <div class="container">
      {_tool_breadcrumb(tool, safe_title)}
    </div>
    <section class="section" id="{slug}">
      <div class="container">
{header}        <div class="card glass reveal expansion-card">
          <div id="toolApp" class="expansion-tool" data-tool="{slug}" aria-live="polite"></div>
        </div>
      </div>
    </section>
  </main>
  <footer class="footer" role="contentinfo">
    <div class="container">
      <div class="footer-inner">
        <div class="footer-brand">
          <span class="brand-name">Toolkit</span>
          <p class="footer-tagline">Privacy-first developer utilities. Everything runs in your browser.</p>
        </div>
        <div class="footer-social">
          <a href="https://github.com/abel0x" target="_blank" rel="noopener" class="social-link" aria-label="GitHub profile of abel0x">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57.0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"/></svg>
            <span>abel0x</span>
          </a>
          <a href="https://buymeacoffee.com/abel0x" target="_blank" rel="noopener" class="social-link social-link--coffee" aria-label="Buy me a coffee">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>
            <span>Buy me a coffee</span>
          </a>
        </div>
      </div>
      <div class="footer-bottom">
        <p>© {_footer_years()} Toolkit. No data leaves your device. <a class="footer-privacy" href="../privacy/index.html">Privacy</a></p>
        <p class="footer-tech">{tool_count} tools · HTML · CSS · Vanilla JS · Web Crypto API</p>
      </div>
    </div>
  </footer>
  <script src="../assets/js/core/utils.js" defer></script>
  <script src="../assets/js/core/nav.js" defer></script>
  <script src="../assets/js/core/i18n.js" defer></script>
  <script src="../assets/js/core/command-palette.js" defer></script>
{core_scripts}  <script src="../assets/js/tools/expansion-tools.js" defer></script>
{example_script}</body>
</html>
'''


def run_sync_expansion():
    """Create missing expansion-tool shells and refresh existing ones."""
    print('\n[--sync-expansion] Synchronizing browser-only expansion tools...')
    created = updated = unchanged = 0
    for tool in _expansion_tools():
        slug = tool['slug']
        path = os.path.join(TOOLS_DIR, f'{slug}.html')
        shell = _expansion_page(tool)
        if not os.path.exists(path):
            _write(path, shell)
            print(f'  NEW   {slug}.html')
            created += 1
            continue
        # The stored page carries the injected nav; compare the shell with the
        # nav block emptied so an unchanged page is not rewritten.
        stored = re.sub(r'(<!-- NAV:START -->).*?(<!-- NAV:END -->)', r'\1\n\2', _read(path), flags=re.DOTALL)
        if stored == shell:
            unchanged += 1
            continue
        _write(path, shell)
        print(f'  SYNC  {slug}.html')
        updated += 1

    if created or updated:
        # Generated pages carry empty NAV markers; materialize the shared
        # header here so a synchronized shell is immediately publishable.
        run_nav()

    print(f'\n[--sync-expansion] Done. {created} created, {updated} synchronized, {unchanged} unchanged.')


def replace_marker(content, marker, entries):
    """Replace one generated marker block with sorted source entries."""
    pattern = rf'({re.escape(marker + ":START")}\n).*?(\s*{re.escape(marker + ":END")})'
    replacement = r'\1' + '\n'.join(entries) + r'\2'
    updated, count = re.subn(pattern, replacement, content, count=1, flags=re.DOTALL)
    if count != 1:
        raise RuntimeError(f'Could not update generated marker: {marker}')
    return updated


def _js_string(value):
    """Return a single-quoted JavaScript string literal."""
    return "'" + value.replace('\\', '\\\\').replace("'", "\\'") + "'"


def _js_tags(tags):
    return '[' + ', '.join(_js_string(tag) for tag in tags) + ']'


def run_registry():
    """Generate the two browser registries from _data/tools.json."""
    print('\n[--registry] Generating browser tool registries...')
    base, expansion = [], []
    for tool in _registry():
        if tool.get('shell') == 'expansion':
            expansion.append(
                f"  {{ name: {_js_string(tool['name'])}, slug: {_js_string(tool['slug'])}, "
                f"cat: {_js_string(tool['cat'])}, catLabel: {_js_string(tool['catLabel'])}, "
                f"desc: {_js_string(tool['desc'])}, tags: {_js_tags(tool['tags'])}, "
                f"icon: {_js_string(tool['icon'])} }},")
        else:
            base.append('\n'.join((
                '  {',
                f"    name: {_js_string(tool['name'])},",
                f"    slug: {_js_string(tool['slug'])},",
                f"    cat: {_js_string(tool['cat'])},",
                f"    catLabel: {_js_string(tool['catLabel'])},",
                f"    desc: {_js_string(tool['desc'])},",
                f"    tags: {_js_tags(tool['tags'])},",
                f"    icon: {_js_string(tool['icon'])},",
                '  },',
            )))
    for name, marker, entries in (
        ('tools-data.js', '// TOOLS', base),
        ('extra-tools-data.js', '// EXPANSION-TOOLS', expansion),
    ):
        path = os.path.join(CORE_JS_DIR, name)
        content = _read(path)
        revised = replace_marker(content, marker, entries)
        if revised != content:
            _write(path, revised)
    print(f'  OK    {len(base)} page tools and {len(expansion)} expansion tools.')
    run_home_cards()


# The home page lists every tool as a static card. Most cards are written by
# hand (their descriptions are shorter than the catalogue's); the build gives
# them their catalogue icons and adds a card for every other tool between the
# HUB-CARDS markers, in catalogue order, so the page needs no script for them.
_HOME_CARD_ICON = re.compile(r'(<a href="tools/([a-z0-9-]+)\.html" class="hub-card"[^>]*>\s*'
                             r'<div class="hub-card-header"><div class="hub-card-icon" aria-hidden="true">)'
                             r'(<svg\b.*?</svg>)', re.DOTALL)
_HOME_CARD_TEXT = re.compile(r'(<a href="tools/([a-z0-9-]+)\.html" class="hub-card"[^>]*>.*?<h3 class="hub-card-title">)'
                             r'[^<]*(</h3></div>\s*<p class="hub-card-desc">)[^<]*(</p>)', re.DOTALL)
_HOME_CARDS_BLOCK = re.compile(r'[ \t]*<!-- HUB-CARDS:START -->.*?<!-- HUB-CARDS:END -->\n', re.DOTALL)
_HOME_NO_RESULTS = '          <!-- No-results message -->\n'
_HOME_CARD_CAT = re.compile(r'(<a href="tools/([a-z0-9-]+)\.html" class="hub-card" data-cat=")[a-z]+(")')
# The category tabs follow the catalogue's category table; a few use a shorter name.
_HOME_FILTERS = re.compile(r'(<div class="hub-filter-track">\n).*?(\n[ \t]*</div>)', re.DOTALL)
_FILTER_LABELS = {'text': 'Text', 'web': 'Web'}


def _home_card(tool):
    """Return one generated home page card."""
    escape = html_lib.escape
    return (f'          <a href="tools/{tool["slug"]}.html" class="hub-card" data-cat="{tool["cat"]}" '
            f'data-tags="{escape(" ".join(tool["tags"]))}">\n'
            f'            <div class="hub-card-header"><div class="hub-card-icon" aria-hidden="true">{tool["icon"]}</div>'
            f'<h3 class="hub-card-title">{escape(tool["name"], quote=False)}</h3></div>\n'
            f'            <p class="hub-card-desc">{escape(tool["desc"], quote=False)}</p>\n'
            f'          </a>\n')


def run_home_cards():
    """Give the home page a card for every tool, each with its catalogue icon."""
    tools = _registry()
    by_slug = {tool['slug']: tool for tool in tools}
    path = os.path.join(ROOT, 'index.html')
    html = _HOME_CARDS_BLOCK.sub('', _read(path))
    original = _read(path)

    def icon(match):
        if match.group(2) not in by_slug:
            raise SystemExit(f'index.html has a card for unknown tool {match.group(2)}.')
        return match.group(1) + by_slug[match.group(2)]['icon']

    html, written = _HOME_CARD_ICON.subn(icon, html)
    # Every card, written by hand or generated, shows the catalogue name and description.
    def card_text(match):
        tool = by_slug[match.group(2)]
        return (match.group(1) + html_lib.escape(tool["name"], quote=False) + match.group(3)
                + html_lib.escape(tool["desc"], quote=False) + match.group(4))
    html = _HOME_CARD_TEXT.sub(card_text, html)
    # Hand-written cards take their category from the catalogue too.
    html = _HOME_CARD_CAT.sub(lambda match: match.group(1) + by_slug[match.group(2)]['cat'] + match.group(3), html)
    categories = json.loads(_read(os.path.join(ROOT, '_data', 'tools.json')))['categories']
    indent = ' ' * 12
    buttons = [f'{indent}<button class="hub-filter-btn active" data-filter="all" aria-pressed="true">All</button>']
    buttons += [f'{indent}<button class="hub-filter-btn" data-filter="{key}" aria-pressed="false">'
                f'{html_lib.escape(_FILTER_LABELS.get(key, label), quote=False)}</button>' for key, label in categories.items()]
    html, found = _HOME_FILTERS.subn(lambda match: match.group(1) + '\n'.join(buttons) + match.group(2), html, count=1)
    if not found:
        raise SystemExit('index.html lost its category tabs (.hub-filter-track).')
    present = set(re.findall(r'<a href="tools/([a-z0-9-]+)\.html" class="hub-card"', html))
    # The same order home.js used: page tools, then expansion tools.
    ordered = ([tool for tool in tools if tool.get('shell') != 'expansion']
               + [tool for tool in tools if tool.get('shell') == 'expansion'])
    missing = [tool for tool in ordered if tool['slug'] not in present]
    if _HOME_NO_RESULTS not in html:
        raise SystemExit('index.html lost its no-results message, the anchor for generated cards.')
    if missing:
        block = ('          <!-- HUB-CARDS:START -->\n' + ''.join(_home_card(tool) for tool in missing)
                 + '          <!-- HUB-CARDS:END -->\n')
        html = html.replace(_HOME_NO_RESULTS, block + _HOME_NO_RESULTS, 1)
    html = _with_new_tools(html, tools)
    if html != original:
        _write(path, html)
    print(f'  OK    {written} written and {len(missing)} generated home page cards.')


# The home page names the newest tools (by the release in their "added" field)
# between the NEW-TOOLS markers, so new pages are one link away from the start.
_NEW_TOOLS_BLOCK = re.compile(r'(<!-- NEW-TOOLS:START -->\n).*?([ \t]*<!-- NEW-TOOLS:END -->)', re.DOTALL)
_NEW_TOOLS_SHOWN = 8


def _with_new_tools(html, tools):
    if not _NEW_TOOLS_BLOCK.search(html):
        raise SystemExit('index.html lost its NEW-TOOLS markers.')
    release = lambda tool: tuple(int(part) for part in tool['added'].split('.'))
    # Newest release first; within a release, catalogue order (sorted() is stable).
    newest = sorted((tool for tool in tools if tool.get('added')), key=release, reverse=True)[:_NEW_TOOLS_SHOWN]
    escape = html_lib.escape
    items = ''.join(f'            <li><a class="new-tools__link" href="tools/{tool["slug"]}.html">'
                    f'<span class="new-tools__icon" aria-hidden="true">{tool["icon"]}</span>{escape(tool["name"], quote=False)}</a></li>\n'
                    for tool in newest)
    return _NEW_TOOLS_BLOCK.sub(lambda match: match.group(1) + items + match.group(2), html, count=1)


def _sitemap_pages():
    """Yield (URL path, repository path, hreflang alternates) for every sitemap page."""
    for relative in _localized_pages():
        location = _page_location(relative)
        alternates = (('en', location), ('tr', TR_PREFIX + location), ('x-default', location))
        yield location, relative, alternates
        yield TR_PREFIX + location, TR_PREFIX + relative, alternates


_FOOTER_LAST_YEAR = re.compile(r'(<p>© \d{4})-\d{4}(?= Toolkit\.)')


def run_sitemap():
    """Generate sitemap.xml; a page's lastmod moves only when its bytes change.

    _data/lastmod.json records the content hash and date of each page, so the
    output is stable across runs and machines and needs no git history.
    """
    print('\n[--sitemap] Generating sitemap.xml...')
    try:
        stored_ledger = _read(LASTMOD_JSON)
    except FileNotFoundError:
        stored_ledger = '{}'
    ledger = json.loads(stored_ledger)
    today = datetime.date.today().isoformat()
    revised, entries, changed = {}, [], 0
    for location, relative, alternates in _sitemap_pages():
        try:
            page = _read_bytes(os.path.join(ROOT, *relative.split('/')))
        except FileNotFoundError:
            raise SystemExit(f'{relative} is listed in _data/tools.json but does not exist; '
                             'create the page (expansion shells are created automatically).')
        # Asset versions change on every release and the footer's last year every
        # January; only real content moves lastmod.
        content = _FOOTER_LAST_YEAR.sub(r'\1', _without_asset_versions(page.decode('utf-8')))
        digest = hashlib.sha256(content.encode('utf-8')).hexdigest()
        record = ledger.get(relative)
        if not record or record['sha256'] != digest:
            record = {'date': today, 'sha256': digest}
            changed += 1
        revised[relative] = record
        links = ''.join(f'<xhtml:link rel="alternate" hreflang="{language}" '
                        f'href="{html_lib.escape(SITE_BASE + target)}"/>'
                        for language, target in alternates)
        entries.append(f'  <url><loc>{html_lib.escape(SITE_BASE + location)}</loc>'
                       f'<lastmod>{record["date"]}</lastmod>{links}</url>')
    ledger_text = json.dumps(revised, indent=2, sort_keys=True) + '\n'
    if stored_ledger != ledger_text:
        _write(LASTMOD_JSON, ledger_text)
    sitemap = ('<?xml version="1.0" encoding="UTF-8"?>\n'
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
               'xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
               + '\n'.join(entries) + '\n</urlset>\n')
    sitemap_path = os.path.join(ROOT, 'sitemap.xml')
    if _read(sitemap_path) != sitemap:
        _write(sitemap_path, sitemap)
    print(f'  OK    {len(entries)} URLs, {changed} with a new lastmod.')


def run_offline_manifest():
    """Precache every published tool shell and its local implementation."""
    print('\n[--offline] Building complete offline precache manifest...')
    sw_path = os.path.join(ROOT, 'sw.js')
    service_worker = _read(sw_path)
    pages = [f"  'tools/{os.path.basename(path)}'," for path in _tool_files()]
    scripts = [f"  'assets/js/tools/{name}'," for name in sorted(os.listdir(os.path.join(ROOT, 'assets', 'js', 'tools'))) if name.endswith('.js')]
    # Data that tools load beside their module (such as country time zones).
    data_dir = os.path.join(ROOT, 'assets', 'js', 'data')
    if os.path.isdir(data_dir):
        scripts += [f"  'assets/js/data/{name}'," for name in sorted(os.listdir(data_dir)) if name.endswith('.js')]

    service_worker = replace_marker(service_worker, '// TOOL-PRECACHE:PAGES', pages)
    service_worker = replace_marker(service_worker, '// TOOL-PRECACHE:SCRIPTS', scripts)
    _write(sw_path, service_worker)
    print(f'  OK    {len(pages)} tool pages and {len(scripts)} tool modules precached.')


def run_words_manifest():
    """Precache reusable local word data and enforce its size budget."""
    print('\n[--words] Building word-list precache manifest...')
    sw_path = os.path.join(ROOT, 'sw.js')
    service_worker = _read(sw_path)
    word_paths = []
    total_bytes = 0
    for directory, _, names in os.walk(WORDS_DIR):
        for name in names:
            if not name.endswith('.json'):
                continue
            path = os.path.join(directory, name)
            total_bytes += os.path.getsize(path)
            word_paths.append(os.path.relpath(path, ROOT).replace(os.sep, '/'))
    word_paths.sort()
    entries = [f"  '{path}'," for path in word_paths]
    service_worker = replace_marker(service_worker, '// WORDS-PRECACHE', entries)
    _write(sw_path, service_worker)
    if total_bytes > 500 * 1024:
        print(f'  WARN  word payload is {total_bytes} bytes; budget is 512000 bytes.')
    else:
        print(f'  OK    {len(entries)} word data files precached ({total_bytes} bytes).')


# Every page's footer links the privacy page right after "No data leaves
# your device.", so the promise and its details sit side by side.
_FOOTER_FIRST_YEAR = 2026
_FOOTER_NOTE = re.compile(r'<p>© \d{4}(?:-\d{4})? Toolkit\. No data leaves your device\.(?: <a class="footer-privacy" href="[^"]*">Privacy</a>)?</p>')


def _footer_years():
    """The footer's years: from its first year to the last one LICENSE names."""
    match = re.search(r'^ +Copyright \d{4}-(\d{4}) abel0x$', _read(os.path.join(ROOT, 'LICENSE')), re.MULTILINE)
    if not match:
        raise SystemExit('LICENSE has no "Copyright YYYY-YYYY abel0x" line.')
    last = int(match.group(1))
    return f'{_FOOTER_FIRST_YEAR}-{last}' if last > _FOOTER_FIRST_YEAR else str(_FOOTER_FIRST_YEAR)


def run_footer_links():
    """Write the copyright years and the privacy link into every page's footer."""
    print('\n[--nav] Linking the privacy page from every footer...')
    years = _footer_years()
    updated = 0
    for path in _published_pages():
        relative = os.path.relpath(path, ROOT).replace(os.sep, '/')
        # 404.html resolves links against <base href="/toolkit/">.
        prefix = '' if relative in ('index.html', '404.html') else '../'
        html = _read(path)
        revised, count = _FOOTER_NOTE.subn(
            lambda match: f'<p>© {years} Toolkit. No data leaves your device. '
                          f'<a class="footer-privacy" href="{prefix}privacy/index.html">Privacy</a></p>', html)
        if count != 1:
            raise SystemExit(f'{relative}: expected one footer note, found {count}.')
        if revised != html:
            _write(path, revised)
            updated += 1
    print(f'  OK    {updated} footers updated.')


def run_tool_count():
    """Keep the static first-paint count aligned with the tool registry."""
    print('\n[--tool-count] Synchronizing published tool counts...')
    count = _registered_tool_count()
    updated = 0
    for path in _published_pages():
        content = _read(path)
        revised = re.sub(r'\b\d+ tools · HTML · CSS · Vanilla JS · Web Crypto API',
                         f'{count} tools · HTML · CSS · Vanilla JS · Web Crypto API', content)
        revised = re.sub(r'Search \d+ tools…', f'Search {count} tools…', revised)
        revised = re.sub(r'Browse \d+ Tools', f'Browse {count} Tools', revised)
        revised = re.sub(r'\b\d+ free developer utilities', f'{count} free developer utilities', revised)
        revised = re.sub(r'\b\d+ Free Developer Tools in Your Browser',
                         f'{count} Free Developer Tools in Your Browser', revised)
        revised = re.sub(r'\b\d+ tools for encoding, security', f'{count} tools for encoding, security', revised)
        revised = re.sub(r'(All <span class="gradient-text">)\d+( Tools</span>)', rf'\g<1>{count}\2', revised)
        revised = re.sub(r'(<span class="stat-num" id="toolCountStat">)\d+(</span>)', rf'\g<1>{count}\2', revised)
        if revised != content:
            _write(path, revised)
            updated += 1
    # The web app manifest carries the count too.
    manifest_path = os.path.join(ROOT, 'manifest.json')
    manifest = _read(manifest_path)
    revised = re.sub(r'\b\d+ free developer utilities', f'{count} free developer utilities', manifest)
    if revised != manifest:
        _write(manifest_path, revised)
        updated += 1
    print(f'  OK    {updated} published pages synchronized to {count} tools.')


# ---------------------------------------------------------------------------
# Nav injection
# ---------------------------------------------------------------------------

_NAV_START = '<!-- NAV:START -->'
_NAV_END   = '<!-- NAV:END -->'


# The chosen colour theme is applied before the first stylesheet, so a page
# never paints in the wrong theme. The nav button switches it (nav.js).
_THEME_SCRIPT = re.compile(r'[ \t]*<script src="[./]*assets/js/core/theme\.js(?:\?v=[^"]*)?"></script>\n')
_FIRST_STYLESHEET = re.compile(r'([ \t]*)(<link rel="stylesheet" href="[./]*assets/css/core\.css)')


def _with_theme_script(html, prefix, filename):
    """Load theme.js synchronously right before core.css."""
    html = _THEME_SCRIPT.sub('', html)
    html, count = _FIRST_STYLESHEET.subn(
        lambda match: f'{match.group(1)}<script src="{prefix}assets/js/core/theme.js"></script>\n{match.group(1)}{match.group(2)}',
        html, count=1)
    if count != 1:
        raise SystemExit(f'{filename} needs a core.css link for the theme script.')
    return html


def run_nav():
    """Inject the compact shared header into every published page."""
    print('\n[--nav] Injecting nav HTML...')

    if not os.path.isfile(NAV_FILE):
        print(f'  ERROR  Nav template not found: {NAV_FILE}')
        sys.exit(1)

    nav_template = _read(NAV_FILE).rstrip('\n')
    injected = skipped_no_markers = 0

    for path in _published_pages():
        filename = os.path.relpath(path, ROOT)
        html = _read(path)
        prefix = _page_prefix(path)
        nav_html = nav_template.replace('{{ROOT}}', prefix)

        if _NAV_START in html and _NAV_END in html:
            pattern = r'(<!-- NAV:START -->).*?(<!-- NAV:END -->)'
            replacement = f'{_NAV_START}\n{nav_html}\n{_NAV_END}'
            new_html, n = re.subn(pattern, replacement, html, count=1,
                                   flags=re.DOTALL)
        else:
            # Legacy root pages pre-date nav markers. Their header only
            # contains navigation, so it is safe to normalize in place.
            pattern = r'<header>\s*<nav\b.*?</nav>\s*</header>'
            replacement = f'<header>\n{nav_html}\n</header>'
            new_html, n = re.subn(pattern, replacement, html, count=1,
                                   flags=re.DOTALL)

        if n == 0:
            print(f'  WARN  {filename}  (replacement failed, skipping)')
            skipped_no_markers += 1
            continue

        new_html = _with_theme_script(new_html, prefix, filename)
        _write(path, new_html)
        print(f'  OK    {filename}')
        injected += 1

    print(f'\n[--nav] Done. {injected} updated, {skipped_no_markers} skipped.')


# ---------------------------------------------------------------------------
# Tool page headers
# ---------------------------------------------------------------------------
#
# Every tool page opens with the same header: a breadcrumb through its home
# page category, the tool's catalogue icon beside the title, the description,
# and a "Try a sample" button when example-starters.js has examples for it.
# The title and description stay as each page words them; the icon and the
# category come from _data/tools.json, so this step keeps them in step.

_TOOL_HEADER_START = '<!-- TOOL-HEADER:START -->'
_TOOL_HEADER_END = '<!-- TOOL-HEADER:END -->'
_SHARE_ICON = ('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
               'stroke-width="1.8" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/>'
               '<path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>')
_SHARE_SCRIPT = '<script src="../assets/js/core/share-link.js" defer></script>'
_SHARE_SCRIPT_TAG = re.compile(r'[ \t]*<script src="\.\./assets/js/core/share-link\.js(?:\?v=[0-9a-f]+)?" defer></script>\n')
_IO_SCRIPT_TAG = re.compile(r'[ \t]*<script src="\.\./assets/js/core/tool-io\.js(?:\?v=[0-9a-f]+)?" data-io="[^"]*" defer></script>\n')
_SAMPLE_ICON = ('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
                'stroke-width="1.8" aria-hidden="true"><path d="m12 3-1.3 5.7L5 10l5.7 1.3L12 17l1.3-5.7L19 '
                '10l-5.7-1.3L12 3Z"/></svg>')
_GENERATED_HEADER = re.compile(r'([ \t]*)<!-- TOOL-HEADER:START -->.*?<!-- TOOL-HEADER:END -->\n', re.DOTALL)
_HANDWRITTEN_HEADER = re.compile(r'([ \t]*)<div class="section-header reveal">.*?</div>\n', re.DOTALL)
_EXAMPLE_STARTER = re.compile(r'[ \t]*<div class="example-starter reveal">.*?</div>\n', re.DOTALL)
_SAMPLE_GROUP = re.compile(r'data-example-group="([^"]+)"')
_BREADCRUMB = re.compile(r'<nav class="tool-breadcrumb" aria-label="Breadcrumb">(.*?)</nav>', re.DOTALL)
_BREADCRUMB_PAGE = re.compile(r'<span(?: aria-current="page")?>([^<]*)</span>\s*$')
_CONTAINER = re.compile(r'<div class="(container(?: [^"]*)?)">')
_BREADCRUMB_CONTAINER = re.compile(r'<div class="(container(?: [^"]*)?)">\s*<nav class="tool-breadcrumb"')


def _tool_breadcrumb(tool, page_name):
    """Return the breadcrumb: all tools, the home page category, this page."""
    category = html_lib.escape(tool['catLabel'])
    separator = '<span class="tool-breadcrumb-sep">/</span>'
    return ('<nav class="tool-breadcrumb" aria-label="Breadcrumb">'
            f'<a href="../index.html">← All Tools</a>{separator}'
            f'<a href="../index.html#category-{tool["cat"]}">{category}</a>{separator}'
            f'<span aria-current="page">{page_name}</span></nav>')


def _tool_header(tool, title_html, description_html, sample_group, indent):
    """Return the marked header block of one tool page."""
    icon = tool['icon']
    buttons = []
    share = tool.get('share')
    if share:
        action = f' data-share-action="{share["action"]}"' if share.get('action') else ''
        buttons.append(f'<button type="button" class="btn btn--ghost btn--sm tool-header__share" '
                       f'data-share-fields="{",".join(share["fields"])}"{action}>{_SHARE_ICON}Copy link</button>')
    if sample_group:
        buttons.append(f'<button type="button" class="btn btn--ghost btn--sm tool-header__sample" '
                       f'data-example-group="{sample_group}">{_SAMPLE_ICON}Try a sample</button>')
    button = ''
    if buttons:
        button = (f'\n{indent}  <div class="tool-header__actions">'
                  + ''.join(f'\n{indent}    {item}' for item in buttons)
                  + f'\n{indent}  </div>')
    return (f'{indent}{_TOOL_HEADER_START}\n'
            f'{indent}<div class="tool-header reveal">\n'
            f'{indent}  <div class="tool-header__text">\n'
            f'{indent}    <div class="tool-header__title"><span class="tool-header__icon" aria-hidden="true">'
            f'{icon}</span>{title_html}</div>\n'
            f'{indent}    {description_html}\n'
            f'{indent}  </div>{button}\n'
            f'{indent}</div>\n'
            f'{indent}{_TOOL_HEADER_END}\n')


def _with_tool_header(html, tool, filename):
    """Rewrite one tool page's breadcrumb and header from its catalogue entry."""
    def fail(problem):
        raise SystemExit(f'{filename}: {problem}')

    starter = _EXAMPLE_STARTER.search(html)
    starter_group = None
    if starter:
        starter_group = _SAMPLE_GROUP.search(starter.group(0)).group(1)
        html = html[:starter.start()] + html[starter.end():]
    header = _GENERATED_HEADER.search(html) or _HANDWRITTEN_HEADER.search(html)
    if not header:
        fail('has no tool header (section-header or TOOL-HEADER markers).')
    block = header.group(0)
    title = re.search(r'<h1\b.*?</h1>', block, re.DOTALL)
    description = re.search(r'<p class="section-desc">.*?</p>', block, re.DOTALL)
    if not title or not description:
        fail('its header needs an <h1> and a <p class="section-desc">.')
    group = _SAMPLE_GROUP.search(block)
    sample_group = starter_group or (group.group(1) if group else None)
    # The catalogue is the one source of the name and the short description.
    heading = re.sub(r'(<h1\b[^>]*>).*?(</h1>)', lambda m: m.group(1) + html_lib.escape(tool['name'], quote=False) + m.group(2),
                     title.group(0), flags=re.DOTALL)
    summary = f'<p class="section-desc">{html_lib.escape(tool["desc"], quote=False)}</p>'
    html = (html[:header.start()] +
            _tool_header(tool, heading, summary, sample_group, header.group(1)) +
            html[header.end():])

    breadcrumb = _BREADCRUMB.search(html)
    page = _BREADCRUMB_PAGE.search(breadcrumb.group(1)) if breadcrumb else None
    if not page:
        fail('has no breadcrumb ending in the page name.')
    html = html[:breadcrumb.start()] + _tool_breadcrumb(tool, html_lib.escape(tool['name'], quote=False)) + html[breadcrumb.end():]
    html = _with_catalogue_metadata(html, tool, filename)

    # The breadcrumb sits in its own container; give it the header's classes
    # so the two can never start at different edges.
    header_at = html.index(_TOOL_HEADER_START)
    containers = _CONTAINER.findall(html, 0, header_at)
    wrapper = _BREADCRUMB_CONTAINER.search(html)
    if not containers or not wrapper:
        fail('needs its breadcrumb and header inside .container elements.')
    return html[:wrapper.start(1)] + containers[-1] + html[wrapper.end(1):]


def _with_catalogue_metadata(html, tool, relative):
    """Title and description tags from the catalogue: the name, and meta (or desc)."""
    name = html_lib.escape(tool['name'], quote=True)
    meta = html_lib.escape(tool.get('meta', tool['desc']), quote=True)
    for pattern, replacement in (
        (r'<title>[^<]*</title>', f'<title>{name} | Toolkit</title>'),
        (r'<meta property="og:title" content="[^"]*" />', f'<meta property="og:title" content="{name} | Toolkit" />'),
        (r'<meta name="twitter:title" content="[^"]*" />', f'<meta name="twitter:title" content="{name} | Toolkit" />'),
        (r'<meta name="description" content="[^"]*" />', f'<meta name="description" content="{meta}" />'),
        (r'<meta property="og:description" content="[^"]*" />', f'<meta property="og:description" content="{meta}" />'),
        (r'<meta name="twitter:description" content="[^"]*" />', f'<meta name="twitter:description" content="{meta}" />'),
    ):
        html, count = re.subn(pattern, lambda _: replacement, html, count=1)
        if count != 1:
            raise SystemExit(f'{relative} is missing {pattern!r}.')
    return html


def _with_share_script(html, tool):
    """Load share-link.js where the header has "Copy link", and tool-io.js with
    the tool's "io" entry where fields open files or outputs copy and save."""
    html = _IO_SCRIPT_TAG.sub('', _SHARE_SCRIPT_TAG.sub('', html))
    scripts = []
    if tool.get('share'):
        scripts.append(_SHARE_SCRIPT)
    if tool.get('io'):
        config = html_lib.escape(json.dumps(tool['io'], ensure_ascii=False, separators=(',', ':')), quote=True)
        scripts.append(f'<script src="../assets/js/core/tool-io.js" data-io="{config}" defer></script>')
    if not scripts:
        return html
    body_end = html.rindex('</body>')
    return html[:body_end] + ''.join(f'  {script}\n' for script in scripts) + html[body_end:]


def run_tool_headers():
    """Give every tool page the shared header with its catalogue icon and category."""
    print('\n[--tool-headers] Generating tool page headers...')
    tools = {tool['slug']: tool for tool in _registry()}
    updated = 0
    for path in _tool_files():
        slug = os.path.splitext(os.path.basename(path))[0]
        if slug not in tools:
            raise SystemExit(f'tools/{slug}.html is not in _data/tools.json.')
        html = _read(path)
        revised = _with_share_script(_with_tool_header(html, tools[slug], f'tools/{slug}.html'), tools[slug])
        if revised != html:
            _write(path, revised)
            updated += 1
    print(f'  OK    {updated} tool pages updated.')


# ---------------------------------------------------------------------------
# Social previews and structured data
# ---------------------------------------------------------------------------
#
# Every indexable page gets the shared 1200×630 preview image of its
# language and a JSON-LD block describing the page (WebSite, WebPage, or a
# WebApplication with a breadcrumb). JSON-LD is a data block, not a script,
# so the same-origin Content-Security-Policy does not apply to it.

_SOCIAL = {
    'en': {
        'locale': 'en_US', 'alternate': 'tr_TR', 'image': 'assets/images/og-en.png',
        'alt': 'Toolkit: everyday developer utilities, without the backend.',
        'browser': 'Requires a modern browser with JavaScript enabled.',
    },
    'tr': {
        'locale': 'tr_TR', 'alternate': 'en_US', 'image': 'assets/images/og-tr.png',
        'alt': 'Toolkit: günlük geliştirici araçları, sunucu olmadan.',
        'browser': 'JavaScript etkin, güncel bir tarayıcı gerektirir.',
    },
}
_GENERATED_SOCIAL = re.compile(
    r'\n[ \t]*<meta (?:property="og:(?:locale|locale:alternate|image|image:width|image:height|image:alt)"'
    r'|name="twitter:image(?::alt)?") content="[^"]*" />')
_JSON_LD = re.compile(r'\n[ \t]*<script type="application/ld\+json">.*?</script>', re.DOTALL)


def _structured_data(relative, language, title, description):
    """Describe one page in schema.org terms for its language."""
    prefix = TR_PREFIX if language == 'tr' else ''
    home = SITE_BASE + prefix
    url = SITE_BASE + prefix + _page_location(relative)
    name = re.sub(r' \| Toolkit$', '', title)
    website = {'@type': 'WebSite', 'name': 'Toolkit', 'url': home}
    if relative == 'index.html':
        data = {'@context': 'https://schema.org', **website,
                'inLanguage': language, 'description': description}
    elif relative.startswith('tools/'):
        data = {'@context': 'https://schema.org', '@graph': [
            {'@type': 'WebApplication', 'name': name, 'url': url, 'description': description,
             'applicationCategory': 'DeveloperApplication', 'operatingSystem': 'Any',
             'browserRequirements': _SOCIAL[language]['browser'], 'isAccessibleForFree': True,
             'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'USD'},
             'inLanguage': language, 'isPartOf': website},
            {'@type': 'BreadcrumbList', 'itemListElement': [
                {'@type': 'ListItem', 'position': 1, 'name': 'Toolkit', 'item': home},
                {'@type': 'ListItem', 'position': 2, 'name': name, 'item': url}]},
        ]}
    else:
        data = {'@context': 'https://schema.org', '@type': 'WebPage', 'name': name, 'url': url,
                'description': description, 'inLanguage': language, 'isPartOf': website}
    return json.dumps(data, ensure_ascii=False).replace('</', '<\\/')


def _with_page_metadata(html, relative, language, title, description):
    """Insert the preview image tags and JSON-LD for one page, replacing any earlier copy."""
    social = _SOCIAL[language]
    image = html_lib.escape(SITE_BASE + social['image'])
    alt = html_lib.escape(social['alt'], quote=True)
    html = _JSON_LD.sub('', _GENERATED_SOCIAL.sub('', html))
    html = _replace_once(html, r'<meta property="og:site_name" content="Toolkit" />',
                         '<meta property="og:site_name" content="Toolkit" />\n'
                         f'  <meta property="og:locale" content="{social["locale"]}" />\n'
                         f'  <meta property="og:locale:alternate" content="{social["alternate"]}" />\n'
                         f'  <meta property="og:image" content="{image}" />\n'
                         '  <meta property="og:image:width" content="1200" />\n'
                         '  <meta property="og:image:height" content="630" />\n'
                         f'  <meta property="og:image:alt" content="{alt}" />', relative)
    html = re.sub(r'<meta name="twitter:card" content="[^"]*" />',
                  '<meta name="twitter:card" content="summary_large_image" />', html, count=1)
    html = re.sub(r'(<meta name="twitter:description" content="[^"]*" />)',
                  lambda match: f'{match.group(1)}\n  <meta name="twitter:image" content="{image}" />\n'
                                f'  <meta name="twitter:image:alt" content="{alt}" />', html, count=1)
    block = _structured_data(relative, language, title, description)
    return _replace_once(html, r'\n</head>',
                         f'\n  <script type="application/ld+json">{block}</script>\n</head>', relative)


def run_page_metadata():
    """Add preview images and structured data to every English page with a Turkish twin."""
    print('\n[--metadata] Adding social previews and structured data...')
    for relative in _localized_pages():
        path = os.path.join(ROOT, *relative.split('/'))
        html = _read(path)
        title = html_lib.unescape(re.search(r'<title>(.*?)</title>', html).group(1))
        description = html_lib.unescape(re.search(r'<meta name="description" content="([^"]*)"', html).group(1))
        revised = _with_page_metadata(html, relative, 'en', title, description)
        if revised != html:
            _write(path, revised)
    print(f'  OK    {len(_localized_pages())} pages.')


# ---------------------------------------------------------------------------
# Turkish pages: /tr/ copies with Turkish metadata for search engines
# ---------------------------------------------------------------------------
#
# Every English page gets a generated twin under tr/. The twin ships a
# Turkish body (see _walk_body below), Turkish <title>, description, Open
# Graph and canonical tags, plus reciprocal hreflang links; data-page-language
# keeps the i18n runtime in Turkish for text that scripts add later. Only the
# twin loads Turkish strings, and only the ones its scripts can ask for at run
# time: generated packs under assets/js/i18n/tr/ (see _turkish_packs). The
# English page loads language-redirect.js instead. Asset references gain one
# '../' so they still point at the shared files, while links between pages
# stay inside the Turkish tree.

_ALTERNATE_LINKS = re.compile(r'\n[ \t]*<link rel="alternate" hreflang="[^"]*" href="[^"]*" />')
# English pages send a visitor who chose Turkish to the twin before painting.
_REDIRECT_SCRIPT = re.compile(r'\n[ \t]*<script src="[./]*assets/js/core/language-redirect\.js(?:\?v=[^"]*)?"></script>')
# The Turkish packs load on tr/ pages only, right before the runtime.
_I18N_RUNTIME = re.compile(r'([ \t]*)<script src="([./]*)assets/js/core/i18n\.js(?:\?v=[^"]*)?" defer></script>')
_PAGE_SCRIPT = re.compile(r'<script src="[./]*(assets/js/[^"?]+\.js)(?:\?[^"]*)?"')
_PACK_DIR = os.path.join(ROOT, 'assets', 'js', 'i18n', 'tr')
_PACK_URL = 'assets/js/i18n/tr/'
# The pack 404.html loads in place of the whole dictionaries.
_NOT_FOUND_PACK = 'not-found'
# Scripts that never ask for Turkish strings themselves. The file format
# readers are among them: their comments would otherwise put words such as
# "video" into the shared pack.
_NOT_TRANSLATED_SCRIPTS = ('assets/js/core/i18n-', 'assets/js/core/language-redirect.js', 'assets/js/core/theme.js', 'assets/js/vendor/',
                           'assets/js/core/ebml.js', 'assets/js/core/mp4.js', 'assets/js/core/png.js', 'assets/js/core/media.js', 'assets/js/core/video-file.js',
                           'assets/js/core/json-exact.js', 'assets/js/core/binary.js', 'assets/js/core/inflate.js', 'assets/js/core/archive.js',
                           'assets/js/core/file-compare.js', 'assets/js/core/analysis-ui.js', 'assets/js/core/secret-names.js', 'assets/js/core/har.js', 'assets/js/core/http-message.js',
                           'assets/js/core/log.js', 'assets/js/core/patterns.js', 'assets/js/core/sensitive.js', 'assets/js/core/ioc.js', 'assets/js/core/pcap.js', 'assets/js/core/executable.js', 'assets/js/data/tlds.js')
# The tool catalogue is one pack of its own: the home page loads it with the
# data, and command-palette.js fetches both on other pages when the finder opens.
_CATALOGUE_SCRIPTS = ('assets/js/core/tools-data.js', 'assets/js/core/extra-tools-data.js')
_CATALOGUE_PACK = 'catalogue'
# Data a module turns into interface text at run time.
_MODULE_DATA = {'typing-test': ('words/manifest.json',)}
_PATTERN_SOURCE = re.compile(r'\n  // TRANSLATE-PATTERN:START\n(.*?\n)  // TRANSLATE-PATTERN:END\n', re.DOTALL)
_HTML_REFERENCE = re.compile(r'(\b(?:href|src)=)(["\'])([^"\']*)\2')


def _localized_pages():
    """Return the repository paths that get a Turkish twin under tr/."""
    return (['index.html', 'license/index.html', 'privacy/index.html']
            + [f'tools/{os.path.basename(path)}' for path in _tool_files()])


def _page_location(relative):
    """Map a repository path to its public URL path ('license/index.html' → 'license/')."""
    return relative[:-len('index.html')] if relative.endswith('index.html') else relative


def _alternate_links(relative):
    english = html_lib.escape(SITE_BASE + _page_location(relative))
    turkish = html_lib.escape(SITE_BASE + TR_PREFIX + _page_location(relative))
    prefix = '../' * relative.count('/')
    return (f'<link rel="alternate" hreflang="en" href="{english}" />\n'
            f'  <link rel="alternate" hreflang="tr" href="{turkish}" />\n'
            f'  <link rel="alternate" hreflang="x-default" href="{english}" />\n'
            f'  <script src="{prefix}assets/js/core/language-redirect.js"></script>')


def _with_alternates(html, relative):
    """Place the hreflang block and the redirect script right after the canonical link."""
    html = _REDIRECT_SCRIPT.sub('', _ALTERNATE_LINKS.sub('', html))
    html, count = re.subn(r'(<link rel="canonical" href="[^"]*" />)',
                          lambda match: f'{match.group(1)}\n  {_alternate_links(relative)}',
                          html, count=1)
    if count != 1:
        raise SystemExit(f'{relative} needs exactly one canonical link for its hreflang alternates.')
    return html


def _turkish_reference(reference, relative, localized):
    """Keep page links inside tr/ and point everything else one level up."""
    if not reference or re.match(r'^(?:[a-z][a-z0-9+.-]*:|//|/|#)', reference, re.IGNORECASE):
        return reference
    path = re.sub(r'[?#].*$', '', reference)
    if not path:
        return reference
    resolved = os.path.normpath(os.path.join(os.path.dirname(relative), path)).replace(os.sep, '/')
    if path.endswith('/') or os.path.isdir(os.path.join(ROOT, resolved)):
        resolved = f'{resolved}/index.html'
    return reference if resolved in localized else f'../{reference}'


def _replace_once(html, pattern, replacement, relative, required=True):
    revised, count = re.subn(pattern, lambda _: replacement, html, count=1)
    if count == 0 and required:
        raise SystemExit(f'{relative} is missing {pattern!r}, which its Turkish copy needs.')
    return revised


def _seo_entry(entries, relative, english_html, count):
    """Return the Turkish copy for one page and fail if its English source moved."""
    entry = entries.get(relative)
    if not entry:
        raise SystemExit(f'{relative} has no Turkish title and description; add them to _data/seo-tr.json.')

    def english(pattern):
        match = re.search(pattern, english_html)
        return html_lib.unescape(match.group(1)) if match else None

    current = {
        'title': english(r'<title>(.*?)</title>'),
        'description': english(r'<meta name="description" content="([^"]*)"'),
    }
    og_description = english(r'<meta property="og:description" content="([^"]*)"')
    if og_description is not None and og_description != current['description']:
        current['ogDescription'] = og_description
    source = {key: value.replace('{{count}}', str(count)) for key, value in entry['source'].items()}
    if source != current:
        raise SystemExit(f'The English metadata of {relative} changed; update its Turkish copy and '
                         f'"source" in _data/seo-tr.json.\n  recorded: {source}\n  current:  {current}')
    title = entry['title'].replace('{{count}}', str(count))
    description = entry['description'].replace('{{count}}', str(count))
    og = entry.get('ogDescription', entry['description']).replace('{{count}}', str(count))
    return title, description, og


# Static Turkish body. The tr/ pages ship their visible copy already in
# Turkish so crawlers, link previews and the first paint never show English.
# The walk mirrors apply() in assets/js/core/i18n.js: the same text nodes,
# whitespace handling, skipped containers and attributes. The strings
# themselves come from _scripts/translate.mjs, which runs that same i18n.js,
# so there is one dictionary and one set of pattern rules.

_TRANSLATOR = os.path.join(ROOT, '_scripts', 'translate.mjs')
_BODY_TOKEN = re.compile(
    r'<!--.*?-->'
    r'|<(/?)([a-zA-Z][a-zA-Z0-9:-]*)'
    r'((?:\s+[^\s"\'>/=]+(?:\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s"\'=<>`]+))?)*)'
    r'\s*(/?)>',
    re.DOTALL)
_TAG_ATTRIBUTE = re.compile(
    r'(\s+)([^\s"\'>/=]+)(?:(\s*=\s*)(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+)))?')
_VOID_ELEMENTS = frozenset('area base br col embed hr img input link meta source track wbr'.split())
# Their content is text to the HTML parser, never elements.
_RAW_TEXT_ELEMENTS = frozenset(('script', 'style', 'textarea', 'noscript'))
# canTranslateText() leaves text inside these alone.
_UNTRANSLATED_TEXT = frozenset(('script', 'style', 'noscript', 'pre', 'code', 'textarea', 'input'))
_TRANSLATED_ATTRIBUTES = ('aria-label', 'title', 'placeholder', 'alt')
_BUTTON_INPUT_TYPES = frozenset(('button', 'reset', 'submit'))


def _attribute_text(value):
    """Escape a double-quoted attribute value, leaving apostrophes readable.

    Line breaks and angle brackets are written as the English pages write
    them (&#10;, &lt;, &gt;), so a multi-line example stays on one line."""
    return (value.replace('&', '&amp;').replace('"', '&quot;').replace('<', '&lt;')
            .replace('>', '&gt;').replace('\n', '&#10;'))


def _text_parts(text):
    """Split a decoded text node the way translateTextNode() does: lead, key, trail."""
    match = re.match(r'^(\s*)(.*?)(\s*)$', text, re.DOTALL)
    return match.group(1), re.sub(r'\s+', ' ', match.group(2)).strip(), match.group(3)


def _walk_body(html, relative, translate):
    """Rewrite translatable text and attributes inside <body>.

    `translate(key)` returns the Turkish string or None to keep the source.
    Untouched bytes are copied verbatim, so only translated strings change.
    """
    out = []
    stack = []          # (tag, hides_text, hides_everything)
    in_body = False
    position = 0

    def hidden(index):
        return any(entry[index] for entry in stack)

    def emit_text(raw):
        if not in_body or not raw.strip() or hidden(1):
            out.append(raw)
            return
        lead, key, trail = _text_parts(html_lib.unescape(raw))
        turkish = translate(key) if key else None
        if turkish is None:
            out.append(raw)
        else:
            out.append(html_lib.escape(lead + turkish + trail, quote=False).replace('\xa0', '&nbsp;'))

    def rewrite_tag(tag, attributes_source):
        attributes = {}
        for match in _TAG_ATTRIBUTE.finditer(attributes_source):
            value = next((group for group in match.group(4, 5, 6) if group is not None), None)
            attributes[match.group(2).lower()] = value
        if tag == 'option' and 'value' not in attributes:
            raise SystemExit(f'{relative} has an <option> without a value; the Turkish page needs one '
                             'so the selected value stays English.')
        names = set(_TRANSLATED_ATTRIBUTES)
        if tag == 'input' and (attributes.get('type') or '').lower() in _BUTTON_INPUT_TYPES:
            names.add('value')

        def attribute(match):
            name = match.group(2).lower()
            value = next((group for group in match.group(4, 5, 6) if group is not None), None)
            if name not in names or value is None:
                return match.group(0)
            turkish = translate(html_lib.unescape(value))
            if turkish is None:
                return match.group(0)
            return f'{match.group(1)}{match.group(2)}{match.group(3)}"{_attribute_text(turkish)}"'

        return _TAG_ATTRIBUTE.sub(attribute, attributes_source), attributes

    for token in _BODY_TOKEN.finditer(html):
        if token.start() < position:
            continue
        emit_text(html[position:token.start()])
        position = token.end()
        closing, tag, attributes_source, self_closing = token.group(1, 2, 3, 4)
        if tag is None:                      # comment
            out.append(token.group(0))
            continue
        tag = tag.lower()
        if closing:
            out.append(token.group(0))
            if tag == 'body':
                in_body = False
            names = [entry[0] for entry in stack]
            if tag in names:
                del stack[len(names) - 1 - names[::-1].index(tag):]
            continue
        if tag == 'body':
            in_body = True
        source = token.group(0)
        if in_body and not hidden(2):
            revised, attributes = rewrite_tag(tag, attributes_source)
            source = source.replace(attributes_source, revised, 1) if revised != attributes_source else source
        else:
            attributes = {match.group(2).lower(): match.group(4) or match.group(5) or match.group(6)
                          for match in _TAG_ATTRIBUTE.finditer(attributes_source)}
        out.append(source)
        if tag in _RAW_TEXT_ELEMENTS and not self_closing:
            end = re.compile(rf'</{tag}\s*>', re.IGNORECASE).search(html, position)
            if not end:
                raise SystemExit(f'{relative} never closes <{tag}>.')
            out.append(html[position:end.start()])
            position = end.start()
            stack.append((tag, True, True))
            continue
        if self_closing or tag in _VOID_ELEMENTS or tag == 'body':
            continue
        hides_text = (tag in _UNTRANSLATED_TEXT or 'data-i18n-skip' in attributes
                      or (attributes.get('contenteditable') or '').lower() == 'true')
        # Template content is inert: i18n.js only reaches it once a script clones it.
        stack.append((tag, hides_text, tag == 'template'))
    emit_text(html[position:])
    return ''.join(out)


def _run_translator(payload, *arguments):
    try:
        result = subprocess.run(['node', _TRANSLATOR, *arguments], input=json.dumps(payload),
                                capture_output=True, text=True, check=False)
    except FileNotFoundError:
        raise SystemExit('Node.js is required to build the Turkish pages (node was not found).')
    if result.returncode != 0:
        raise SystemExit(f'_scripts/translate.mjs failed:\n{result.stderr}')
    return json.loads(result.stdout)


def _turkish_strings(pages):
    """Translate every key found in the pages' bodies with the browser runtime."""
    keys = set()

    def collect(key):
        keys.add(key)

    for relative, html in pages.items():
        _walk_body(html, relative, collect)
    return _run_translator(sorted(keys))


def _page_scripts(html):
    """Return the translatable scripts one page loads, split into core and page modules."""
    core, modules = [], []
    for path in _PAGE_SCRIPT.findall(html):
        if path.startswith(_NOT_TRANSLATED_SCRIPTS):
            continue
        is_core = path.startswith('assets/js/core/') and path not in _CATALOGUE_SCRIPTS
        (core if is_core else modules).append(path)
    return core, modules


def _pack_name(path):
    """Name the Turkish pack that serves one page module."""
    if path in _CATALOGUE_SCRIPTS:
        return _CATALOGUE_PACK
    return os.path.splitext(os.path.basename(path))[0]


def _pack_literal(entries, indent):
    lines = [f'{indent}{json.dumps(key, ensure_ascii=False)}: {json.dumps(value, ensure_ascii=False)}'
             for key, value in entries.items()]
    return ',\n'.join(lines)


def _turkish_packs(english_pages):
    """Write the per-module Turkish packs and return {page: [pack URLs]}.

    The /tr/ body is already Turkish, so a page only needs the strings its
    scripts can produce later. _scripts/translate.mjs picks the dictionary
    entries whose English key appears as a string in those scripts: one
    shared pack for the core scripts every page loads, plus one small pack
    per page module (tools/*.js, pages/*.js) and one for the tool catalogue
    (see _CATALOGUE_SCRIPTS) for the rest. The pack replaces
    i18n-tr.js and i18n-expansion.js, which no page loads whole: 404.html,
    which has no Turkish twin, loads the shared pack and one of its own.
    """
    core_scripts, module_scripts = set(), set()
    page_modules = {}
    for relative, html in english_pages.items():
        core, modules = _page_scripts(html)
        core_scripts.update(core)
        module_scripts.update(modules)
        page_modules[relative] = modules
    # command-palette.js fetches the catalogue on any page, so its pack is
    # always built, even though no page loads the catalogue up front.
    module_scripts.update(_CATALOGUE_SCRIPTS)
    shared_source = '\n'.join(_read(os.path.join(ROOT, *path.split('/'))) for path in sorted(core_scripts))
    module_sources = {}
    for path in sorted(module_scripts):
        source = _read(os.path.join(ROOT, *path.split('/')))
        for data in _MODULE_DATA.get(_pack_name(path), ()):
            source += '\n' + _read(os.path.join(ROOT, *data.split('/')))
        name = _pack_name(path)
        module_sources[name] = module_sources[name] + '\n' + source if name in module_sources else source
    # 404.html has no Turkish twin and translates its own body in place, so
    # its pack holds the strings of its markup as well.
    # Text as the browser sees it: one space for each line break, entities decoded.
    module_sources[_NOT_FOUND_PACK] = html_lib.unescape(re.sub(r'\s+', ' ', _read(os.path.join(ROOT, '404.html'))))
    packs = _run_translator({'shared': shared_source, 'modules': module_sources}, '--packs')

    pattern = _PATTERN_SOURCE.search(_read(os.path.join(CORE_JS_DIR, 'i18n-tr.js')))
    if not pattern:
        raise SystemExit('assets/js/core/i18n-tr.js lost its TRANSLATE-PATTERN markers.')
    header = ('/* Generated by build.py --turkish from assets/js/core/i18n-tr.js and\n'
              '   i18n-expansion.js: the Turkish strings {what} can ask\n'
              '   for at run time on /tr/ pages. Edit those files instead. */\n')
    files = {'shared.js': (
        header.format(what='the shared scripts') +
        "\n(function registerTurkishPack() {\n  'use strict';\n\n"
        f"  const strings = Object.freeze({{\n{_pack_literal(packs['shared'], '    ')}\n  }});\n\n"
        f"{pattern.group(1)}\n"
        '  window.TOOLKIT_I18N_TR = Object.freeze({ strings, translatePattern });\n'
        '}());\n')}
    for module, entries in sorted(packs['modules'].items()):
        if entries:
            files[f'{module}.js'] = (
                header.format(what=f'{module}.js') +
                '\nwindow.TOOLKIT_I18N_EXTRA = Object.freeze({\n'
                '  tr: Object.freeze(Object.assign({}, window.TOOLKIT_I18N_EXTRA && window.TOOLKIT_I18N_EXTRA.tr, {\n'
                f"{_pack_literal(entries, '    ')}\n"
                '  }))\n});\n')
    if f'{_CATALOGUE_PACK}.js' not in files:
        raise SystemExit('No page loads the tool catalogue, so assets/js/i18n/tr/catalogue.js, '
                         'which command-palette.js fetches, would be missing.')
    if _PENDING is None:
        os.makedirs(_PACK_DIR, exist_ok=True)
    for filename, source in files.items():
        path = os.path.join(_PACK_DIR, filename)
        if not os.path.exists(path) or _read(path) != source:
            _write(path, source)
    if os.path.isdir(_PACK_DIR):
        for filename in os.listdir(_PACK_DIR):
            if filename not in files:
                _remove(os.path.join(_PACK_DIR, filename))
    page_packs = {}
    for relative, modules in page_modules.items():
        names = dict.fromkeys(_pack_name(path) for path in modules)
        page_packs[relative] = [_PACK_URL + 'shared.js'] + [_PACK_URL + f'{name}.js' for name in names
                                                            if f'{name}.js' in files]
    return page_packs


def _turkish_page(relative, english_html, entry, localized, packs):
    title, description, og_description = entry
    url = html_lib.escape(SITE_BASE + TR_PREFIX + _page_location(relative))
    attr = lambda value: html_lib.escape(value, quote=True)
    page = english_html
    page = _replace_once(page, r'<html lang="en">', '<html lang="tr" data-page-language="tr">', relative)
    page = _replace_once(page, r'<title>.*?</title>', f'<title>{html_lib.escape(title, quote=False)}</title>', relative)
    page = _replace_once(page, r'<meta name="description" content="[^"]*" />',
                         f'<meta name="description" content="{attr(description)}" />', relative)
    page = _replace_once(page, r'<link rel="canonical" href="[^"]*" />',
                         f'<link rel="canonical" href="{url}" />', relative)
    for pattern, value in (
        (r'<meta property="og:title" content="[^"]*" />', f'<meta property="og:title" content="{attr(title)}" />'),
        (r'<meta property="og:description" content="[^"]*" />', f'<meta property="og:description" content="{attr(og_description)}" />'),
        (r'<meta property="og:url" content="[^"]*" />', f'<meta property="og:url" content="{url}" />'),
        (r'<meta name="twitter:title" content="[^"]*" />', f'<meta name="twitter:title" content="{attr(title)}" />'),
        (r'<meta name="twitter:description" content="[^"]*" />', f'<meta name="twitter:description" content="{attr(og_description)}" />'),
    ):
        page = _replace_once(page, pattern, value, relative, required=False)
    page = _with_page_metadata(page, relative, 'tr', title, description)
    page = _REDIRECT_SCRIPT.sub('', page)
    page, count = _I18N_RUNTIME.subn(
        lambda match: ''.join(f'{match.group(1)}<script src="{match.group(2)}{pack}" defer></script>\n'
                              for pack in packs) + match.group(0),
        page)
    if count != 1:
        raise SystemExit(f'{relative} must load assets/js/core/i18n.js exactly once.')
    page = _HTML_REFERENCE.sub(
        lambda match: f'{match.group(1)}{match.group(2)}'
                      f'{_turkish_reference(match.group(3), relative, localized)}{match.group(2)}',
        page)
    page = _replace_once(page, r'<!DOCTYPE html>\n',
                         f'<!DOCTYPE html>\n<!-- Generated by build.py from {relative}; edit that page '
                         'and _data/seo-tr.json instead. -->\n', relative)
    return page


def run_turkish_pages():
    """Generate tr/ twins of every indexable page and link both with hreflang."""
    print('\n[--turkish] Generating Turkish pages...')
    entries = json.loads(_read(SEO_TR_JSON))
    localized = _localized_pages()
    localized_set = set(localized)
    unknown = sorted(set(entries) - localized_set)
    if unknown:
        raise SystemExit(f'_data/seo-tr.json lists pages that do not exist: {", ".join(unknown)}')
    count = _registered_tool_count()
    english_pages = {}
    for relative in localized:
        english_path = os.path.join(ROOT, *relative.split('/'))
        english_html = _with_alternates(_read(english_path), relative)
        if english_html != _read(english_path):
            _write(english_path, english_html)
        english_pages[relative] = english_html
    packs = _turkish_packs(english_pages)
    pages = {}
    for relative, english_html in english_pages.items():
        entry = _seo_entry(entries, relative, english_html, count)
        pages[relative] = _turkish_page(relative, english_html, entry, localized_set, packs[relative])
    strings = _turkish_strings(pages)
    for relative, turkish_html in pages.items():
        turkish_html = _walk_body(turkish_html, relative, strings.get)
        turkish_path = os.path.join(TR_DIR, *relative.split('/'))
        if not os.path.exists(turkish_path) or _read(turkish_path) != turkish_html:
            if _PENDING is None:
                os.makedirs(os.path.dirname(turkish_path), exist_ok=True)
            _write(turkish_path, turkish_html)

    removed = 0
    for current, _, names in os.walk(TR_DIR):
        for name in names:
            path = os.path.join(current, name)
            if os.path.relpath(path, TR_DIR).replace(os.sep, '/') not in localized_set:
                _remove(path)
                removed += 1
    print(f'  OK    {len(localized)} Turkish pages, {removed} stale removed.')

# ---------------------------------------------------------------------------
# Related tools: a row of links under every tool
# ---------------------------------------------------------------------------
#
# Each tool page ends with a row of four related tools and a link to its
# category on the home page. The four come from "related" in
# _data/tools.json; a tool without that list gets the tools sharing most of
# its tags (then its category), in catalogue order. The tr/ twins copy the
# row and translate its text.

_RELATED_START = '<!-- RELATED:START -->'
_RELATED_END = '<!-- RELATED:END -->'
_RELATED_BLOCK = re.compile(r'[ \t]*<!-- RELATED:START -->.*?<!-- RELATED:END -->\n', re.DOTALL)
# The related row goes inside the page's last container, just before it closes.
_RELATED_SLOT = re.compile(r'\n([ \t]*)</div>(\s*)</section>(\s*)</main>')
_RELATED_ICON = re.compile(r'width="20" height="20"')
# "All … →" names each home-page category the way a sentence would.
_CATEGORY_LINK_TEXT = {
    'security': 'All security tools', 'encoding': 'All encoding tools', 'devtools': 'All dev tools',
    'data': 'All data tools', 'css': 'All CSS and color tools',
    'text': 'All text tools', 'generators': 'All generators', 'converters': 'All converters',
    'web': 'All web utilities', 'media': 'All media tools', 'analysis': 'All analysis tools',
}


def _related_slugs(tool, tools):
    """Return the four related tools: the curated list, or the closest by tags."""
    if tool.get('related'):
        return tool['related']
    tags = set(tool['tags'])
    ranked = sorted((index for index, other in enumerate(tools) if other['slug'] != tool['slug']),
                    key=lambda index: (-(3 * len(tags & set(tools[index]['tags']))
                                         + 2 * (tools[index]['cat'] == tool['cat'])), index))
    return [tools[index]['slug'] for index in ranked[:_RELATED_COUNT]]


def _related_row(tool, tools, indent):
    """Return the marked related-tools row of one tool page."""
    by_slug = {other['slug']: other for other in tools}
    links = []
    for slug in _related_slugs(tool, tools):
        other = by_slug[slug]
        icon = _RELATED_ICON.sub('width="16" height="16"', other['icon'])
        links.append(f'{indent}  <a class="related-tools__link" href="{slug}.html">'
                     f'<span class="related-tools__icon" aria-hidden="true">{icon}</span>'
                     f'{html_lib.escape(other["name"])}</a>\n')
    if tool['cat'] not in _CATEGORY_LINK_TEXT:
        raise SystemExit(f'{tool["slug"]}: add category {tool["cat"]!r} to _CATEGORY_LINK_TEXT in build.py.')
    return (f'{indent}{_RELATED_START}\n'
            f'{indent}<nav class="related-tools" aria-label="Related tools">\n'
            f'{indent}  <span class="related-tools__label">Related</span>\n'
            + ''.join(links) +
            f'{indent}  <a class="related-tools__more" href="../index.html#category-{tool["cat"]}">'
            f'{_CATEGORY_LINK_TEXT[tool["cat"]]}<span aria-hidden="true"> →</span></a>\n'
            f'{indent}</nav>\n'
            f'{indent}{_RELATED_END}\n')


def run_related_tools():
    """End every tool page with its related tools and a link to its category."""
    print('\n[--related] Generating related-tool rows...')
    tools = _registry()
    by_slug = {tool['slug']: tool for tool in tools}
    updated = 0
    for path in _tool_files():
        slug = os.path.splitext(os.path.basename(path))[0]
        if slug not in by_slug:
            raise SystemExit(f'tools/{slug}.html is not in _data/tools.json.')
        html = _read(path)
        bare = _RELATED_BLOCK.sub('', html)
        slots = list(_RELATED_SLOT.finditer(bare))
        if not slots:
            raise SystemExit(f'tools/{slug}.html: no container closing before </section></main> for the related row.')
        slot = slots[-1]
        indent = slot.group(1) + '  '
        position = slot.start() + 1
        revised = bare[:position] + _related_row(by_slug[slug], tools, indent) + bare[position:]
        if revised != html:
            _write(path, revised)
            updated += 1
    print(f'  OK    {updated} tool pages updated.')


# ---------------------------------------------------------------------------
# Licence page: LICENSE, one line per block
# ---------------------------------------------------------------------------
#
# The licence page shows LICENSE exactly, but each line is its own block with
# a hanging indent as wide as its leading spaces (license-line--<n> in
# tool.css), so on a narrow screen a long line wraps under its own text rather
# than at the left edge. The centred title lines get license-text__title,
# which drops their spaces on phones. The tr/ twin copies this block.

_LICENSE_BLOCK = re.compile(r'(<pre class="license-text" id="license-text" tabindex="0" data-i18n-skip lang="en">)'
                            r'.*?(</pre>)', re.DOTALL)
_LICENSE_TITLE_INDENT = 20


def _license_markup(text, css):
    """Return LICENSE as one span per line, each with its indent class."""
    spans = []
    for line in text.splitlines(keepends=True):
        content = line.rstrip('\n')
        indent = len(content) - len(content.lstrip(' '))
        classes = 'license-line'
        if content.strip() and indent >= _LICENSE_TITLE_INDENT:
            classes += ' license-text__title'
        elif content.strip() and indent:
            if not re.search(rf'\.license-line--{indent}\b', css):
                raise SystemExit(f'LICENSE has a line indented by {indent} spaces; '
                                 f'add .license-line--{indent} to assets/css/pages/tool.css.')
            classes += f' license-line--{indent}'
        spans.append(f'<span class="{classes}">{html_lib.escape(line, quote=False)}</span>')
    return ''.join(spans)


def run_license_text():
    """Publish LICENSE on the licence page, line by line."""
    print('\n[--license] Publishing LICENSE on the licence page...')
    path = os.path.join(ROOT, 'license', 'index.html')
    html = _read(path)
    if not _LICENSE_BLOCK.search(html):
        raise SystemExit('license/index.html has no license-text block.')
    markup = _license_markup(_read(os.path.join(ROOT, 'LICENSE')),
                             _read(os.path.join(ROOT, 'assets', 'css', 'pages', 'tool.css')))
    revised = _LICENSE_BLOCK.sub(lambda match: match.group(1) + markup + match.group(2), html, count=1)
    if revised != html:
        _write(path, revised)
    print(f'  OK    {"updated" if revised != html else "up to date"}.')


# ---------------------------------------------------------------------------
# Published files and the content-hashed cache version
# ---------------------------------------------------------------------------

def _published_pages():
    """Yield root pages and every tool page that users can open directly."""
    for name in ('index.html', '404.html'):
        yield os.path.join(ROOT, name)
    yield os.path.join(ROOT, 'license', 'index.html')
    yield os.path.join(ROOT, 'privacy', 'index.html')
    yield from _tool_files()


def _published_files():
    """Return the sorted repository-relative paths that GitHub Pages serves."""
    paths = [name for name in PUBLISHED_FILES if os.path.isfile(os.path.join(ROOT, name))]
    for directory in PUBLISHED_DIRS:
        for current, dirs, names in os.walk(os.path.join(ROOT, directory)):
            dirs[:] = [d for d in dirs if d != '__pycache__']
            for name in names:
                if name.endswith(UNPUBLISHED_SUFFIXES):
                    continue
                paths.append(os.path.relpath(os.path.join(current, name), ROOT).replace(os.sep, '/'))
    return sorted(paths)


_CACHE_VERSION_PATTERN = r"const CACHE_VERSION = '[^']*';"
# Local stylesheets and scripts a page links to, with their ?v= version.
_ASSET_REFERENCE = re.compile(r'(\b(?:href|src)=")((?:\.\./)*assets/[^"?#]+\.(?:css|js))(?:\?v=[^"]*)?(")')


def _without_asset_versions(html):
    return _ASSET_REFERENCE.sub(r'\1\2\3', html)


def _precache_hashes(service_worker):
    """A short content hash of every precached file, for sw.js's FILE_HASHES.

    A new release copies a file whose hash is unchanged from the previous
    cache instead of downloading it again. Pages are hashed without their
    ?v= asset versions, which change with every release.
    """
    lines, seen = [], set()
    for entry in _PRECACHE_ENTRY.findall(service_worker):
        if entry in seen:
            continue
        seen.add(entry)
        relative = entry + 'index.html' if entry.endswith('/') else entry
        path = os.path.join(ROOT, *relative.split('/'))
        if relative.endswith('.html'):
            data = _without_asset_versions(_read(path)).encode('utf-8')
        else:
            data = _read_bytes(path)
        lines.append(f"  {_js_string(entry)}: '{hashlib.sha256(data).hexdigest()[:10]}',")
    return lines


def run_cache_version():
    """Derive CACHE_VERSION from the bytes of every published file.

    Static assets are served cache-first, so any change to a published file
    must produce a new cache name or returning visitors keep stale assets.
    The version line itself is excluded from the digest so the result is
    stable when the task runs again.

    Every page also links its stylesheets and scripts as `file.css?v=<version>`.
    After a release the previous service worker still controls the page for
    one load: it fetches the new HTML from the network, but would answer the
    old asset URLs from its cache. A new version is a URL it has never
    cached, so it goes to the network and the new HTML always gets the new
    CSS and JavaScript. sw.js answers a matching version from its precache.
    The versions are left out of the digest, which keeps it stable.
    """
    sw_path = os.path.join(ROOT, 'sw.js')
    service_worker = _read(sw_path)
    if len(re.findall(_CACHE_VERSION_PATTERN, service_worker)) != 1:
        raise RuntimeError('sw.js must declare exactly one CACHE_VERSION.')
    hashed = replace_marker(service_worker, '// FILE-HASHES', _precache_hashes(service_worker))
    if hashed != service_worker:
        _write(sw_path, hashed)
        service_worker = hashed
    digest = hashlib.sha256()
    for relative in _published_files():
        path = os.path.join(ROOT, *relative.split('/'))
        if relative == 'sw.js':
            data = re.sub(_CACHE_VERSION_PATTERN, "const CACHE_VERSION = '';", service_worker).encode('utf-8')
        elif relative.endswith('.html'):
            data = _without_asset_versions(_read(path)).encode('utf-8')
        else:
            data = _read_bytes(path)
        digest.update(relative.encode('utf-8') + b'\0' + data + b'\0')
    version = digest.hexdigest()[:12]
    revised = re.sub(_CACHE_VERSION_PATTERN, f"const CACHE_VERSION = '{version}';", service_worker)
    if revised != service_worker:
        _write(sw_path, revised)
    for relative in _published_files():
        if relative.endswith('.html'):
            path = os.path.join(ROOT, *relative.split('/'))
            html = _read(path)
            versioned = _ASSET_REFERENCE.sub(rf'\g<1>\g<2>?v={version}\g<3>', html)
            if versioned != html:
                _write(path, versioned)
    print(f'\n[cache] CACHE_VERSION = {version}')


# ---------------------------------------------------------------------------
# Drift check and site assembly
# ---------------------------------------------------------------------------

def run_check():
    """Run every task in memory and report files that would change."""
    global _PENDING
    _PENDING = {}
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            run_all()
        stale = []
        for path, content in sorted(_PENDING.items()):
            if content is None or not os.path.exists(path):
                if content is not None or os.path.exists(path):
                    stale.append(path)
                continue
            with open(path, 'r', encoding='utf-8') as fh:
                if fh.read() != content:
                    stale.append(path)
    finally:
        _PENDING = None
    if stale:
        print('Generated files are out of date. Run `python3 build.py --all` and commit the result:')
        for path in stale:
            print(f'  {os.path.relpath(path, ROOT)}')
        sys.exit(1)
    print('Generated files are up to date.')


_LOCAL_REFERENCE = re.compile(r'\b(?:href|src)=["\']([^"\']+)["\']')
# A list's last entry shares its line with the generated block's END marker.
_PRECACHE_ENTRY = re.compile(r"^\s*'([^']+)',\s*(?://.*)?$", re.MULTILINE)


def run_site():
    """Copy the published allowlist into _site/ and verify it is complete."""
    print('\n[--site] Assembling _site/...')
    if os.path.isdir(SITE_DIR):
        shutil.rmtree(SITE_DIR)
    files = _published_files()
    for relative in files:
        target = os.path.join(SITE_DIR, *relative.split('/'))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, *relative.split('/')), target)

    missing = []
    published = set(files)
    service_worker = _read(os.path.join(ROOT, 'sw.js'))
    for entry in _PRECACHE_ENTRY.findall(service_worker):
        path = entry.split('?', 1)[0]
        if path.endswith('/'):
            path += 'index.html'
        if path not in published:
            missing.append(f'sw.js precaches {entry}')
    for relative in files:
        if not relative.endswith('.html'):
            continue
        html = re.sub(r'<base\b[^>]*>', '', _read(os.path.join(ROOT, *relative.split('/'))))
        for reference in _LOCAL_REFERENCE.findall(html):
            if not reference or re.match(r'^(?:[a-z]+:|//|#)', reference, re.IGNORECASE):
                continue
            path = re.sub(r'[?#].*$', '', reference)
            if not path:
                continue
            resolved = os.path.normpath(os.path.join(os.path.dirname(relative), path)).replace(os.sep, '/')
            if os.path.isdir(os.path.join(ROOT, resolved)):
                resolved += '/index.html'
            if resolved not in published:
                missing.append(f'{relative} references {reference}')
    if missing:
        print('  ERROR  _site/ is missing referenced files:')
        for item in missing:
            print(f'    {item}')
        sys.exit(1)
    print(f'  OK    {len(files)} files published.')


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def run_all():
    """Regenerate every maintained file; the cache version always comes last."""
    run_registry()
    run_sync_expansion()
    run_nav()
    run_footer_links()
    run_tool_headers()
    run_related_tools()
    run_tool_count()
    run_page_metadata()
    run_license_text()
    run_turkish_pages()
    run_words_manifest()
    run_offline_manifest()
    run_sitemap()
    run_cache_version()


def main():
    parser = argparse.ArgumentParser(
        description='Toolkit build helper',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__
    )
    parser.add_argument('--all', action='store_true',
                        help='Regenerate every maintained file')
    parser.add_argument('--check', action='store_true',
                        help='Fail if any maintained file is out of date')
    parser.add_argument('--site', action='store_true',
                        help='Assemble the publishable site in _site/')
    parser.add_argument('--registry', action='store_true',
                        help='Generate the browser tool registries from _data/tools.json')
    parser.add_argument('--nav', action='store_true',
                        help='Inject nav HTML from _includes/_nav.html into published pages')
    parser.add_argument('--tool-headers', action='store_true',
                        help='Generate the tool page headers from _data/tools.json')
    parser.add_argument('--related', action='store_true',
                        help='End each tool page with its related tools')
    parser.add_argument('--tool-count', action='store_true',
                        help='Synchronize published static tool-count copy')
    parser.add_argument('--sync-expansion', action='store_true',
                        help='Create or refresh generated expansion-tool shells')
    parser.add_argument('--metadata', action='store_true',
                        help='Add social preview images and JSON-LD to the English pages')
    parser.add_argument('--license', action='store_true',
                        help='Publish LICENSE on the licence page, one line per span')
    parser.add_argument('--turkish', action='store_true',
                        help='Generate the tr/ pages from _data/seo-tr.json')
    parser.add_argument('--words', action='store_true',
                        help='Generate the word-list precache manifest')
    parser.add_argument('--offline', action='store_true',
                        help='Generate the tool precache manifest')
    parser.add_argument('--sitemap', action='store_true',
                        help='Generate sitemap.xml with content-based lastmod dates')

    args = parser.parse_args()

    if not any(vars(args).values()):
        parser.print_help()
        sys.exit(0)

    if args.check:
        run_check()
        return

    if args.all:
        run_all()
    else:
        tasks = (
            (args.registry, run_registry),
            (args.sync_expansion, run_sync_expansion),
            (args.nav, run_nav),
            (args.nav, run_footer_links),
            (args.tool_headers, run_tool_headers),
            (args.related, run_related_tools),
            (args.tool_count, run_tool_count),
            (args.metadata, run_page_metadata),
            (args.license, run_license_text),
            (args.turkish, run_turkish_pages),
            (args.words, run_words_manifest),
            (args.offline, run_offline_manifest),
            (args.sitemap, run_sitemap),
        )
        ran = False
        for selected, task in tasks:
            if selected:
                task()
                ran = True
        if ran:
            run_cache_version()

    if args.site:
        run_site()

    print('\nBuild complete.')


if __name__ == '__main__':
    main()
