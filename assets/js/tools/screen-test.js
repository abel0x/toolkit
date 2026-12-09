/* Toolkit: assets/js/tools/screen-test.js
   Tests a display: what the browser reports about the screen, a refresh rate
   measured from animation frames, and full-screen test patterns for dead and
   stuck pixels, backlight bleed, uniformity, banding, black and white levels,
   geometry, sharpness and motion. Nothing is sent anywhere. */
(function initScreenTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const COMMON_RATES = [24, 25, 30, 48, 50, 60, 72, 75, 85, 90, 100, 120, 144, 165, 170, 175, 180, 200, 240, 280, 300, 360, 390, 480, 500, 540];

  // The refresh rate from frame intervals in milliseconds: the median, so a
  // few dropped or doubled frames do not move it. 0 when there are too few.
  function refreshRate(intervals) {
    const usable = intervals.filter((value) => value > 1 && value < 250).sort((a, b) => a - b);
    if (usable.length < 10) return 0;
    const middle = Math.floor(usable.length / 2);
    const median = usable.length % 2 ? usable[middle] : (usable[middle - 1] + usable[middle]) / 2;
    return 1000 / median;
  }

  // The usual rate a measurement is closest to, within 3%; otherwise rounded.
  function nearestRate(hz) {
    if (!(hz > 0)) return 0;
    const closest = COMMON_RATES.reduce((best, rate) => (Math.abs(rate - hz) < Math.abs(best - hz) ? rate : best), COMMON_RATES[0]);
    return Math.abs(closest - hz) / closest <= 0.03 ? closest : Math.round(hz);
  }

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  // 1920×1080 → 16:9, 1440×900 → 16:10, 1366×768 → 1.78:1.
  function aspectRatio(width, height) {
    if (!(width > 0 && height > 0)) return '';
    const divisor = gcd(Math.round(width), Math.round(height));
    let a = Math.round(width) / divisor;
    let b = Math.round(height) / divisor;
    if (a === 8 && b === 5) [a, b] = [16, 10];
    else if (a === 5 && b === 8) [a, b] = [10, 16];
    if (a <= 32 && b <= 32) return `${a}:${b}`;
    return width >= height ? `${(width / height).toFixed(2)}:1` : `1:${(height / width).toFixed(2)}`;
  }

  function gamutName(matches) {
    if (matches.rec2020) return 'Rec. 2020';
    if (matches.p3) return 'Display P3';
    if (matches.srgb) return 'sRGB';
    return 'Not reported';
  }

  // Grey levels for the black and white level squares.
  const LEVELS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24];

  const PATTERNS = [
    { id: 'black', name: 'Black', hint: 'Look for lit or coloured dots (stuck pixels) and light leaking in at the edges or corners (backlight bleed). A dark room helps.' },
    { id: 'white', name: 'White', hint: 'Look for dark dots (dead pixels), dust under the screen and uneven brightness.' },
    { id: 'red', name: 'Red', hint: 'Look for dots that stay dark or show another colour: a stuck sub-pixel shows up on one of red, green and blue.' },
    { id: 'green', name: 'Green', hint: 'Look for dots that stay dark or show another colour: a stuck sub-pixel shows up on one of red, green and blue.' },
    { id: 'blue', name: 'Blue', hint: 'Look for dots that stay dark or show another colour: a stuck sub-pixel shows up on one of red, green and blue.' },
    { id: 'grey', name: 'Mid grey', hint: 'Look for clouds, darker corners, a colour tint or vertical bands (uniformity).' },
    { id: 'ramp', name: 'Grey gradient', hint: 'The smooth ramp at the top should show no stripes; stripes like the 32 steps below it mean banding.' },
    { id: 'colours', name: 'Colour gradients', hint: 'Each band should change smoothly from dark to bright, without stripes or sudden colour shifts.' },
    { id: 'levels', name: 'Black and white levels', hint: 'You should tell most squares apart from the background. Squares you cannot see mean the display crushes blacks or whites.' },
    { id: 'grid', name: 'Geometry grid', hint: 'Circles should be round and the white frame along the edges fully visible. Oval circles mean a stretched picture; a missing edge means overscan.' },
    { id: 'sharpness', name: 'Sharpness', hint: 'Lines and checks one device pixel wide should look like even grey from afar and crisp up close. Shimmer, moiré or blur mean the picture is being scaled.' },
    { id: 'motion', name: 'Moving block', hint: 'The block crosses the screen at 960 pixels a second. A trail behind it is ghosting; uneven movement means dropped frames.', animated: true }
  ];

  window.ToolkitScreenTest = Object.freeze({ refreshRate, nearestRate, aspectRatio, gamutName, patterns: PATTERNS.map((pattern) => pattern.id) });

  /* Page */

  const field = (id) => document.getElementById(id);
  const statsEl = field('scrStats');
  const listEl = field('scrPatterns');
  const startBtn = field('scrStart');
  const measureBtn = field('scrMeasure');
  const announceEl = field('scrAnnounce');
  const stage = field('scrStage');
  const canvas = field('scrCanvas');
  const hintEl = field('scrHint');
  const hintName = field('scrHintName');
  const hintText = field('scrHintText');
  const closeBtn = field('scrClose');
  if (!startBtn || !stage || !canvas) return;
  // The card's backdrop filter would make the fixed stage cover only the card.
  document.body.append(stage);

  const lang = () => document.documentElement.lang || 'en';
  const number = (value, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(value);
  const size = (width, height) => `${Math.round(width)} × ${Math.round(height)}`;

  let measured = { hz: 0, interval: 0, state: 'measuring' };
  let measuring = 0;
  let current = 0;
  let opener = null;
  let animation = 0;
  let hintTimer = 0;
  let idleTimer = 0;
  let hintOff = false;
  let wasFullscreen = false;

  const media = (query) => Boolean(window.matchMedia && window.matchMedia(query).matches);

  function renderStats() {
    const dpr = window.devicePixelRatio || 1;
    const width = screen.width;
    const height = screen.height;
    const orientation = screen.orientation?.type || (width >= height ? 'landscape' : 'portrait');
    let rate = t('Measuring…');
    let interval = t('Measuring…');
    if (measured.state === 'done') {
      rate = `${number(nearestRate(measured.hz))} Hz`;
      interval = `${number(measured.interval, 2)} ms (${number(measured.hz, 2)} Hz)`;
    } else if (measured.state === 'failed') {
      rate = t('Could not measure');
      interval = t('Could not measure');
    }
    const rows = [
      ['Screen', size(width, height)],
      ['Pixel ratio', number(dpr, 3)],
      ['Screen in device pixels', size(Math.round(width * dpr), Math.round(height * dpr))],
      ['Browser window', size(window.innerWidth, window.innerHeight)],
      ['Aspect ratio', aspectRatio(width, height) || t('Not reported')],
      ['Refresh rate', rate],
      ['Measured frame interval', interval],
      ['Colour depth', screen.colorDepth ? `${screen.colorDepth}-bit` : t('Not reported')],
      ['Colour gamut', t(gamutName({ rec2020: media('(color-gamut: rec2020)'), p3: media('(color-gamut: p3)'), srgb: media('(color-gamut: srgb)') }))],
      ['HDR', t(media('(dynamic-range: high)') ? 'Yes' : 'No')],
      ['Orientation', t(orientation.startsWith('portrait') ? 'Portrait' : 'Landscape')],
      ['Touch points', navigator.maxTouchPoints ? number(navigator.maxTouchPoints) : t('None')]
    ];
    statsEl.replaceChildren(...rows.map(([name, value]) => {
      const group = document.createElement('div');
      group.className = 'dt-stat';
      const term = document.createElement('dt');
      term.textContent = t(name);
      const description = document.createElement('dd');
      description.textContent = value;
      group.append(term, description);
      return group;
    }));
  }

  // About two seconds of animation frames; started again if the tab is hidden meanwhile.
  function measure() {
    cancelAnimationFrame(measuring);
    measured = { hz: 0, interval: 0, state: 'measuring' };
    measureBtn.disabled = true;
    renderStats();
    const stamps = [];
    const step = (now) => {
      if (document.hidden) {
        measuring = 0;
        return;
      }
      stamps.push(now);
      if (stamps.length < 130) {
        measuring = requestAnimationFrame(step);
        return;
      }
      measuring = 0;
      const intervals = stamps.slice(11).map((stamp, index) => stamp - stamps[index + 10]);
      const hz = refreshRate(intervals);
      measured = hz ? { hz, interval: 1000 / hz, state: 'done' } : { hz: 0, interval: 0, state: 'failed' };
      measureBtn.disabled = false;
      renderStats();
      if (hz) announceEl.textContent = `${t('Refresh rate')}: ${number(nearestRate(hz))} Hz`;
    };
    measuring = requestAnimationFrame(step);
  }

  /* Patterns */

  function fill(ctx, colour, x, y, width, height) {
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, width, height);
  }

  function tile(ctx, cells) {
    const pattern = document.createElement('canvas');
    pattern.width = cells[0].length;
    pattern.height = cells.length;
    const pctx = pattern.getContext('2d');
    cells.forEach((row, y) => [...row].forEach((cell, x) => fill(pctx, cell === '1' ? '#fff' : '#000', x, y, 1, 1)));
    return ctx.createPattern(pattern, 'repeat');
  }

  function drawLevels(ctx, width, height, dpr) {
    const half = Math.round(height / 2);
    fill(ctx, '#000', 0, 0, width, half);
    fill(ctx, '#fff', 0, half, width, height - half);
    const gap = Math.round(8 * dpr);
    const box = Math.max(4, Math.min(Math.floor((width - gap * (LEVELS.length + 1)) / LEVELS.length), Math.round(half * 0.45)));
    const left = Math.round((width - (box * LEVELS.length + gap * (LEVELS.length - 1))) / 2);
    ctx.font = `${Math.round(12 * dpr)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    LEVELS.forEach((level, index) => {
      const x = left + index * (box + gap);
      const top = Math.round((half - box) / 2);
      fill(ctx, `rgb(${level}, ${level}, ${level})`, x, top, box, box);
      fill(ctx, `rgb(${255 - level}, ${255 - level}, ${255 - level})`, x, half + top, box, box);
      ctx.fillStyle = '#777';
      ctx.fillText(String(level), x + box / 2, top + box + Math.round(18 * dpr));
      ctx.fillText(String(255 - level), x + box / 2, half + top + box + Math.round(18 * dpr));
    });
  }

  function drawGrid(ctx, width, height, dpr) {
    fill(ctx, '#000', 0, 0, width, height);
    const step = Math.max(8, Math.round(50 * dpr));
    const line = Math.max(1, Math.round(dpr));
    const centreX = Math.floor(width / 2);
    const centreY = Math.floor(height / 2);
    ctx.fillStyle = '#555';
    for (let x = centreX % step; x < width; x += step) ctx.fillRect(x, 0, line, height);
    for (let y = centreY % step; y < height; y += step) ctx.fillRect(0, y, width, line);
    ctx.fillStyle = '#fff';
    ctx.fillRect(centreX, 0, line, height);
    ctx.fillRect(0, centreY, width, line);
    ctx.fillRect(0, 0, width, line);
    ctx.fillRect(0, height - line, width, line);
    ctx.fillRect(0, 0, line, height);
    ctx.fillRect(width - line, 0, line, height);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = line * 2;
    const small = Math.min(width, height);
    const circle = (x, y, radius) => {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.stroke();
    };
    circle(centreX, centreY, small * 0.45);
    const corner = small * 0.14;
    const inset = corner + step * 0.5;
    for (const [x, y] of [[inset, inset], [width - inset, inset], [inset, height - inset], [width - inset, height - inset]]) circle(x, y, corner);
  }

  function drawSharpness(ctx, width, height) {
    const halfX = Math.floor(width / 2);
    const halfY = Math.floor(height / 2);
    const quarters = [
      [tile(ctx, ['10']), 0, 0, halfX, halfY],
      [tile(ctx, ['1', '0']), halfX, 0, width - halfX, halfY],
      [tile(ctx, ['10', '01']), 0, halfY, halfX, height - halfY],
      [tile(ctx, ['1100', '1100', '0011', '0011']), halfX, halfY, width - halfX, height - halfY]
    ];
    for (const [pattern, x, y, w, h] of quarters) fill(ctx, pattern, x, y, w, h);
  }

  function drawMotion(ctx, width, height, dpr, time) {
    fill(ctx, '#202020', 0, 0, width, height);
    const block = Math.round(Math.min(width, height) / 5);
    const speed = 960 * dpr;
    const x = ((time / 1000) * speed) % (width + block) - block;
    fill(ctx, '#fff', Math.round(x), Math.round((height - block) / 2), block, block);
    ctx.fillStyle = '#444';
    const mark = Math.max(1, Math.round(dpr));
    for (let line = Math.round(width / 8); line < width; line += Math.round(width / 8)) ctx.fillRect(line, 0, mark, height);
  }

  function render(time = performance.now()) {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const dpr = window.devicePixelRatio || 1;
    ctx.imageSmoothingEnabled = false;
    const pattern = PATTERNS[current];
    switch (pattern.id) {
      case 'black': fill(ctx, '#000', 0, 0, width, height); break;
      case 'white': fill(ctx, '#fff', 0, 0, width, height); break;
      case 'red': fill(ctx, '#f00', 0, 0, width, height); break;
      case 'green': fill(ctx, '#0f0', 0, 0, width, height); break;
      case 'blue': fill(ctx, '#00f', 0, 0, width, height); break;
      case 'grey': fill(ctx, '#808080', 0, 0, width, height); break;
      case 'ramp': {
        const half = Math.round(height / 2);
        const gradient = ctx.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, '#000');
        gradient.addColorStop(1, '#fff');
        fill(ctx, gradient, 0, 0, width, half);
        for (let step = 0; step < 32; step += 1) {
          const level = Math.round((step * 255) / 31);
          const x = Math.round((step * width) / 32);
          fill(ctx, `rgb(${level}, ${level}, ${level})`, x, half, Math.round(((step + 1) * width) / 32) - x, height - half);
        }
        break;
      }
      case 'colours': {
        const band = height / 4;
        ['#f00', '#0f0', '#00f'].forEach((colour, index) => {
          const gradient = ctx.createLinearGradient(0, 0, width, 0);
          gradient.addColorStop(0, '#000');
          gradient.addColorStop(1, colour);
          fill(ctx, gradient, 0, Math.round(index * band), width, Math.round((index + 1) * band) - Math.round(index * band));
        });
        const hues = ctx.createLinearGradient(0, 0, width, 0);
        for (let hue = 0; hue <= 360; hue += 30) hues.addColorStop(hue / 360, `hsl(${hue}, 100%, 50%)`);
        fill(ctx, hues, 0, Math.round(3 * band), width, height - Math.round(3 * band));
        break;
      }
      case 'levels': drawLevels(ctx, width, height, dpr); break;
      case 'grid': drawGrid(ctx, width, height, dpr); break;
      case 'sharpness': drawSharpness(ctx, width, height); break;
      case 'motion': drawMotion(ctx, width, height, dpr, time); break;
      default: break;
    }
  }

  function animate(time) {
    if (stage.hidden || !PATTERNS[current].animated) {
      animation = 0;
      return;
    }
    render(time);
    animation = requestAnimationFrame(animate);
  }

  // The canvas must have exactly as many pixels as the screen area it covers,
  // or the browser scales it and draws moiré into the one-pixel patterns. At
  // 150% scaling a 2560-pixel screen is 1706.67 CSS pixels wide; clientWidth
  // rounds that to 1707, or 2561 device pixels. ResizeObserver reports the
  // exact device-pixel size where the browser supports it (Chrome, Firefox);
  // elsewhere the fractional CSS size times the ratio is the best estimate.
  let devicePixels = null;
  function resize() {
    if (stage.hidden) return;
    const dpr = window.devicePixelRatio || 1;
    const box = canvas.getBoundingClientRect();
    const [width, height] = devicePixels || [Math.round(box.width * dpr), Math.round(box.height * dpr)];
    if (canvas.width !== Math.max(1, width)) canvas.width = Math.max(1, width);
    if (canvas.height !== Math.max(1, height)) canvas.height = Math.max(1, height);
    render();
  }
  if (window.ResizeObserver) {
    const observer = new ResizeObserver((entries) => {
      const size = entries[entries.length - 1].devicePixelContentBoxSize?.[0];
      devicePixels = size && size.inlineSize > 0 ? [size.inlineSize, size.blockSize] : null;
      resize();
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(canvas);
    }
  }

  function showHint() {
    clearTimeout(hintTimer);
    hintEl.classList.toggle('st-hint--hidden', hintOff);
    if (!hintOff) hintTimer = setTimeout(() => hintEl.classList.add('st-hint--hidden'), 3500);
  }

  function show(index) {
    current = (index + PATTERNS.length) % PATTERNS.length;
    const pattern = PATTERNS[current];
    hintName.textContent = `${current + 1} / ${PATTERNS.length} · ${t(pattern.name)}`;
    hintText.textContent = t(pattern.hint);
    stage.setAttribute('aria-label', t(pattern.name));
    announceEl.textContent = `${t(pattern.name)}. ${t(pattern.hint)}`;
    cancelAnimationFrame(animation);
    animation = 0;
    render();
    if (pattern.animated) animation = requestAnimationFrame(animate);
    showHint();
  }

  function wakeCursor() {
    stage.classList.remove('st-stage--idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stage.classList.add('st-stage--idle'), 2000);
  }

  function open(index = 0) {
    if (!stage.hidden) {
      show(index);
      return;
    }
    opener = document.activeElement;
    stage.hidden = false;
    document.documentElement.classList.add('st-open');
    const request = stage.requestFullscreen || stage.webkitRequestFullscreen;
    if (request) {
      try {
        const result = request.call(stage);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Full screen is optional: the pattern still covers the window.
      }
    }
    stage.focus({ preventScroll: true });
    resize();
    show(index);
    wakeCursor();
  }

  function close() {
    if (stage.hidden) return;
    stage.hidden = true;
    cancelAnimationFrame(animation);
    animation = 0;
    clearTimeout(hintTimer);
    clearTimeout(idleTimer);
    document.documentElement.classList.remove('st-open');
    const fullscreen = document.fullscreenElement || document.webkitFullscreenElement;
    if (fullscreen === stage) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        const result = exit?.call(document);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Already left.
      }
    }
    announceEl.textContent = t('Screen test closed.');
    // Safari does not focus a clicked button, so the opener may be the body.
    (opener && opener !== document.body && document.contains(opener) ? opener : startBtn).focus({ preventScroll: true });
  }

  function onKey(event) {
    if (stage.hidden || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (event.target === closeBtn && (key === 'Enter' || key === ' ')) return;
    if (key === 'Escape') close();
    else if (key === 'ArrowRight' || key === 'ArrowDown' || key === ' ' || key === 'Enter' || key === 'PageDown') show(current + 1);
    else if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'Backspace' || key === 'PageUp') show(current - 1);
    else if (key === 'Home') show(0);
    else if (key === 'End') show(PATTERNS.length - 1);
    else if (key === 'h' || key === 'H') {
      hintOff = !hintOff;
      showHint();
    } else if (key === 'Tab') {
      // The dialog holds focus: only its close button can take it.
      event.preventDefault();
      (document.activeElement === closeBtn ? stage : closeBtn).focus();
      return;
    } else return;
    event.preventDefault();
  }

  function onFullscreenChange() {
    const fullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (wasFullscreen && !fullscreen) close();
    wasFullscreen = fullscreen;
    requestAnimationFrame(resize);
  }

  listEl.replaceChildren(...PATTERNS.map((pattern, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'st-pattern';
    const swatch = document.createElement('span');
    swatch.className = `st-swatch st-swatch--${pattern.id}`;
    swatch.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = t(pattern.name);
    button.append(swatch, label);
    button.addEventListener('click', () => open(index));
    item.append(button);
    return item;
  }));

  startBtn.addEventListener('click', () => open(0));
  measureBtn.addEventListener('click', measure);
  closeBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    close();
  });
  stage.addEventListener('click', (event) => {
    if (event.target === closeBtn) return;
    show(current + 1);
  });
  stage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    show(current - 1);
  });
  stage.addEventListener('pointermove', wakeCursor);
  document.addEventListener('keydown', onKey);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  window.addEventListener('resize', () => {
    resize();
    renderStats();
  });
  screen.orientation?.addEventListener?.('change', renderStats);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && measured.state === 'measuring' && !measuring) measure();
  });

  renderStats();
  measure();
}());
