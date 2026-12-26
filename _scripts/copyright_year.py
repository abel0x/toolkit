#!/usr/bin/env python3
"""Move the last year of the copyright notices forward.

    python3 _scripts/copyright_year.py [YEAR]

YEAR defaults to the current year in UTC. A notice is never moved back, so
running this twice changes nothing. Run `python3 build.py --all` afterwards:
it copies the year from LICENSE into every footer and the tr/ pages.
.github/workflows/copyright-year.yml does both every January.
"""
import datetime
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = ('LICENSE', 'README.md', 'license/index.html', 'assets/js/core/i18n-tr.js')
NOTICE = re.compile(r'\b(2024)-(\d{4})(?= abel0x\b)')


def main():
    if len(sys.argv) > 2 or (len(sys.argv) == 2 and not re.fullmatch(r'20\d\d', sys.argv[1])):
        raise SystemExit(__doc__)
    year = int(sys.argv[1]) if len(sys.argv) == 2 else datetime.datetime.now(datetime.timezone.utc).year
    revised = {}
    for name in FILES:
        path = os.path.join(ROOT, *name.split('/'))
        with open(path, encoding='utf-8', newline='') as fh:
            text = fh.read()
        new, count = NOTICE.subn(lambda match: f'{match[1]}-{max(year, int(match[2]))}', text)
        if not count:
            raise SystemExit(f'{name}: no "2024-YYYY abel0x" notice found.')
        if new != text:
            revised[path] = new
    # Write only after every file has been checked.
    for path, text in revised.items():
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(text)
        print(f'{os.path.relpath(path, ROOT)}: now ends in {year}.')
    if not revised:
        print('The copyright notices are up to date.')


if __name__ == '__main__':
    main()
