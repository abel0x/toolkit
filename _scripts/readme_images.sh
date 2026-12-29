#!/bin/bash
# Retake the README screenshots that show the tool count: Main, Category,
# Finder, Theme and Mobile in assets/images (_scripts/release.sh refuses a
# release whose tool count changed while one of them did not). Each is a
# 1280 × 720 WebP made in headless Firefox from the built site:
#   Main      the home page, at the top
#   Category  the home page filtered to Security, scrolled to the tabs
#   Finder    the tool finder open on the home page, searching "json"
#   Theme     the home page, Graphite on the left half, Midnight on the right
#   Mobile    three 390 × 844 phone captures (home, Hash Generator, Turkish
#             home) in rounded frames on a dark background
# Needs Python with Pillow. Run from anywhere:
#   _scripts/readme_images.sh
# then look at every image before committing it.
set -euo pipefail
cd "$(dirname "$0")/.."
WORK=$(mktemp -d)
cleanup() {
  [ -n "${SERVER:-}" ] && kill "$SERVER" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

python3 build.py --site > /dev/null
python3 _scripts/serve.py _site > /dev/null 2>&1 &
SERVER=$!
sleep 1
BASE=http://127.0.0.1:8000/toolkit

# The page settles (fonts, the reveal animation) before every capture.
SETTLE="await document.fonts.ready; await new Promise((resolve) => setTimeout(resolve, 900));"
# The site's own theme button switches to Midnight, icon and all.
MIDNIGHT="document.getElementById('themeToggle').click();"
shot() { SCREENSHOT_VIEWPORT=1 node _scripts/screenshot.mjs "$BASE/$1" "$WORK/$2.png" "$3" "$4" "$5" > /dev/null; }

shot index.html main 1280 720 "$SETTLE"
shot index.html category 1280 720 "$SETTLE
  const tab = document.querySelector('[data-filter=\"security\"]');
  tab.click();
  await new Promise((resolve) => setTimeout(resolve, 600));
  window.scrollTo(0, tab.getBoundingClientRect().top + scrollY - 75);
  await new Promise((resolve) => setTimeout(resolve, 900));"
shot index.html finder 1280 720 "$SETTLE
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 500));
  const input = document.getElementById('commandPaletteInput');
  input.value = 'json';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  // Firefox's overlay scrollbar shows for a moment after the list fills.
  await new Promise((resolve) => setTimeout(resolve, 2500));"
shot index.html graphite 1280 720 "$SETTLE"
shot index.html midnight 1280 720 "$MIDNIGHT $SETTLE"
shot index.html phone-home 390 844 "$SETTLE"
shot tools/hash.html phone-hash 390 844 "$SETTLE
  const input = document.getElementById('hashInput');
  input.value = 'Toolkit';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('hashGenBtn').click();
  await new Promise((resolve) => setTimeout(resolve, 600));"
shot tr/index.html phone-turkish 390 844 "$SETTLE"

python3 - "$WORK" <<'PYTHON'
import sys
from PIL import Image, ImageDraw
work = sys.argv[1]
out = 'assets/images/'
save = lambda image, name: image.save(out + name + '.webp', 'WEBP', quality=88, method=6)
for name in ('main', 'category', 'finder'):
    save(Image.open(f'{work}/{name}.png').convert('RGB'), name.capitalize())
theme = Image.open(f'{work}/graphite.png').convert('RGB')
theme.paste(Image.open(f'{work}/midnight.png').convert('RGB').crop((640, 0, 1280, 720)), (640, 0))
save(theme, 'Theme')
# Phones: each capture scaled to 306 × 660 in a frame with rounded corners.
canvas = Image.new('RGB', (1280, 720), (10, 10, 10))
for x, name in zip((134, 487, 840), ('phone-home', 'phone-hash', 'phone-turkish')):
    phone = Image.open(f'{work}/{name}.png').convert('RGB').resize((306, 662), Image.LANCZOS).crop((0, 0, 306, 660))
    mask = Image.new('L', (306, 660), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 305, 659), 22, fill=255)
    canvas.paste(phone, (x, 30), mask)
    ImageDraw.Draw(canvas).rounded_rectangle((x, 30, x + 305, 689), 22, outline=(58, 58, 62), width=1)
save(canvas, 'Mobile')
PYTHON
echo "Retook Main, Category, Finder, Theme and Mobile in assets/images: look at each, then run python3 build.py --all."
