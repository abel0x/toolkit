#!/usr/bin/env python3
"""Write assets/js/data/tlds.js: the domain endings that exist, from IANA's list.

    python3 _scripts/tlds.py                 fetch the list
    python3 _scripts/tlds.py tlds.txt        read a saved copy

The Sensitive Data Scanner and the IOC Extractor use it to tell example.com
from main.cpp. Endings are added a few times a year; run python3 build.py --all
afterwards.
"""
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = 'https://data.iana.org/TLD/tlds-alpha-by-domain.txt'


def main():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding='ascii') as handle:
            text = handle.read()
    else:
        with urllib.request.urlopen(SOURCE, timeout=30) as response:
            text = response.read().decode('ascii')
    version = re.match(r'# Version (\d+)', text)
    names = [line.strip().lower() for line in text.splitlines() if line.strip() and not line.startswith('#')]
    if not version or len(names) < 1000 or 'com' not in names or any(not re.fullmatch(r'[a-z0-9-]+', name) for name in names):
        raise SystemExit('This is not the list of domain endings.')
    lines, line = [], ''
    for name in names:
        if len(line) + len(name) > 150:
            lines.append(line)
            line = ''
        line += f'{name} '
    lines.append(line)
    body = "' +\n  '".join(lines)
    with open(os.path.join(ROOT, 'assets', 'js', 'data', 'tlds.js'), 'w', encoding='utf-8') as handle:
        handle.write(f'/* Toolkit: assets/js/data/tlds.js\n   The domain endings that exist: IANA list, version {version.group(1)}. Written by _scripts/tlds.py. */\n'
                     f"window.ToolkitTlds = new Set((\n  '{body}'\n).trim().split(' '));\n")
    print(f'{len(names)} endings, version {version.group(1)}.')


if __name__ == '__main__':
    main()
