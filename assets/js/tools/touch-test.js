/* Toolkit: assets/js/tools/touch-test.js
   Tests a touch screen or pen: every finger draws its own coloured line and
   ring, with the number of touch points at once, the points the device says it
   supports and the report rate. A coverage grid fills in wherever a finger
   passes, so a part of the screen that does not respond stays empty. A pen
   also shows its pressure and tilt. Nothing is sent anywhere. */
(function initTouchTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#14b8a6'];

  // Columns and rows of cells about `target` CSS pixels square.
  function gridSize(width, height, target = 48) {
    return { cols: Math.max(4, Math.round(width / target)), rows: Math.max(4, Math.round(height / target)) };
  }

  function cellIndex(x, y, width, height, cols, rows) {
    if (!(width > 0 && height > 0) || x < 0 || y < 0 || x > width || y > height) return -1;
    const col = Math.min(cols - 1, Math.floor((x / width) * cols));
    const row = Math.min(rows - 1, Math.floor((y / height) * rows));
    return row * cols + col;
  }

  // Every cell a straight stroke passes, sampled at a quarter cell so a fast swipe skips none.
  function cellsAlong(x0, y0, x1, y1, width, height, cols, rows) {
    const step = Math.min(width / cols, height / rows) / 4;
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    const cells = new Set();
    for (let index = 0; index <= steps; index += 1) {
      const cell = cellIndex(x0 + ((x1 - x0) * index) / steps, y0 + ((y1 - y0) * index) / steps, width, height, cols, rows);
      if (cell >= 0) cells.add(cell);
    }
    return [...cells];
  }

  // Reports per second from event timestamps (ms): the median interval, 0 when too few.
  function rateFromTimes(times) {
    const intervals = [];
    for (let index = 1; index < times.length; index += 1) {
      const gap = times[index] - times[index - 1];
      if (gap > 0 && gap < 50) intervals.push(gap);
    }
    if (intervals.length < 10) return 0;
    intervals.sort((a, b) => a - b);
    const middle = Math.floor(intervals.length / 2);
    return 1000 / (intervals.length % 2 ? intervals[middle] : (intervals[middle - 1] + intervals[middle]) / 2);
  }

  window.ToolkitTouchTest = Object.freeze({ gridSize, cellIndex, cellsAlong, rateFromTimes });

  /* Page */

  const field = (id) => document.getElementById(id);
  const stage = field('tsStage');
  const trail = field('tsTrail');
  const live = field('tsLive');
  const placeholder = field('tsPlaceholder');
  const fullBtn = field('tsFull');
  const exitBtn = field('tsExit');
  const clearBtn = field('tsClear');
  const nowEl = field('tsNow');
  const mostEl = field('tsMost');
  const supportedEl = field('tsSupported');
  const supportedSub = field('tsSupportedSub');
  const rateEl = field('tsRate');
  const rateSub = field('tsRateSub');
  const coverageEl = field('tsCoverage');
  const coverageSub = field('tsCoverageSub');
  const statsEl = field('tsStats');
  const announceEl = field('tsAnnounce');
  if (!stage || !trail || !live) return;

  const number = (value, digits = 0) => new Intl.NumberFormat(document.documentElement.lang || 'en', { maximumFractionDigits: digits }).format(value);
  const modeEls = [...document.querySelectorAll('input[name="tsMode"]')];
  const mode = () => modeEls.find((input) => input.checked)?.value || 'draw';

  const pointers = new Map();
  let most = 0;
  let times = [];
  let tracked = null;
  let grid = { cols: 0, rows: 0, cells: [] };
  let size = { width: 0, height: 0, dpr: 1 };
  let frame = 0;
  let lastInput = null;
  let complete = false;

  const touchCount = () => [...pointers.values()].filter((pointer) => pointer.type === 'touch').length;

  function context(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    return ctx;
  }

  function resize() {
    const box = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (!box.width || !box.height) return;
    if (Math.abs(box.width - size.width) < 0.5 && Math.abs(box.height - size.height) < 0.5 && dpr === size.dpr) return;
    size = { width: box.width, height: box.height, dpr };
    for (const canvas of [trail, live]) {
      canvas.width = Math.round(box.width * dpr);
      canvas.height = Math.round(box.height * dpr);
    }
    const next = gridSize(box.width, box.height);
    // A new shape (rotation, full screen) means new cells: start the grid again.
    if (next.cols !== grid.cols || next.rows !== grid.rows) grid = { ...next, cells: new Array(next.cols * next.rows).fill(false) };
    complete = grid.cells.every(Boolean);
    redraw();
  }

  function redraw() {
    const ctx = context(trail);
    ctx.clearRect(0, 0, size.width, size.height);
    if (mode() === 'grid') drawGrid(ctx);
    renderCoverage();
    drawLive();
  }

  function cellRect(index) {
    const col = index % grid.cols;
    const row = Math.floor(index / grid.cols);
    const width = size.width / grid.cols;
    const height = size.height / grid.rows;
    return [col * width, row * height, width, height];
  }

  function drawGrid(ctx) {
    ctx.save();
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.35)';
    ctx.lineWidth = 1;
    grid.cells.forEach((done, index) => {
      const [x, y, width, height] = cellRect(index);
      if (done) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.35)';
        ctx.fillRect(x, y, width, height);
      }
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    });
    ctx.restore();
  }

  // Cells are counted in both modes and drawn only on the coverage grid.
  function fillCells(indices) {
    const fresh = indices.filter((index) => !grid.cells[index]);
    if (!fresh.length) return;
    if (mode() !== 'grid') {
      for (const index of fresh) grid.cells[index] = true;
      renderCoverage();
      return;
    }
    const ctx = context(trail);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = 'rgba(34, 197, 94, 0.35)';
    for (const index of fresh) {
      grid.cells[index] = true;
      const [x, y, width, height] = cellRect(index);
      ctx.fillRect(x, y, width, height);
    }
    ctx.restore();
    renderCoverage();
  }

  function renderCoverage() {
    const total = grid.cells.length;
    const filled = grid.cells.filter(Boolean).length;
    coverageEl.textContent = total ? `${number(total ? (filled / total) * 100 : 0)}%` : '-';
    coverageSub.textContent = total ? `${number(filled)} / ${number(total)} ${t('cells')}` : '';
    if (total && filled === total && !complete) {
      complete = true;
      announceEl.textContent = t('Every cell was reached: the whole screen responds to touch.');
    }
  }

  function drawLive() {
    const ctx = context(live);
    ctx.clearRect(0, 0, size.width, size.height);
    for (const pointer of pointers.values()) {
      ctx.save();
      ctx.strokeStyle = pointer.color;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, pointer.y); ctx.lineTo(size.width, pointer.y);
      ctx.moveTo(pointer.x, 0); ctx.lineTo(pointer.x, size.height);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 3;
      const radius = Math.max(18, Math.min(80, Math.max(pointer.width, pointer.height) / 2 + 8));
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = pointer.color;
      ctx.font = '600 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(pointer.number), pointer.x, pointer.y - radius - 4);
      ctx.restore();
    }
  }

  function scheduleLive() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      drawLive();
    });
  }

  function point(event) {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function renderCounts() {
    nowEl.textContent = number(touchCount());
    mostEl.textContent = most ? `${t('Most at once')}: ${number(most)}` : '';
  }

  function renderInput(event) {
    lastInput = {
      type: event.pointerType || 'mouse',
      pressure: event.pointerType === 'mouse' ? null : event.pressure,
      tilt: event.pointerType === 'pen' ? [event.tiltX || 0, event.tiltY || 0] : null,
      width: event.width || 0,
      height: event.height || 0
    };
  }

  let statsAt = 0;
  function renderStats(force = false) {
    const now = performance.now();
    if (!lastInput || (!force && now - statsAt < 120)) return;
    statsAt = now;
    const names = { touch: 'Finger', pen: 'Pen', mouse: 'Mouse' };
    const rows = [
      ['Last input', t(names[lastInput.type] || lastInput.type)],
      ['Pressure', lastInput.pressure === null ? t('Not reported') : `${number(lastInput.pressure * 100)}%`],
      ['Tilt', lastInput.tilt ? `X ${number(lastInput.tilt[0])}° · Y ${number(lastInput.tilt[1])}°` : '-'],
      ['Contact size', lastInput.width > 1 || lastInput.height > 1 ? `${number(lastInput.width, 1)} × ${number(lastInput.height, 1)} px` : t('Not reported')]
    ];
    if (statsEl.children.length === rows.length) {
      rows.forEach(([, value], index) => {
        const description = statsEl.children[index].lastChild;
        if (description.textContent !== value) description.textContent = value;
      });
      return;
    }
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

  function renderRate() {
    const rate = rateFromTimes(times);
    if (!rate) return;
    rateEl.textContent = `${number(rate)} Hz`;
    rateSub.textContent = `${number(1000 / rate, 1)} ms ${t('between reports')}`;
  }

  stage.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    try { stage.setPointerCapture(event.pointerId); } catch {}
    const used = new Set([...pointers.values()].map((pointer) => pointer.number));
    let next = 1;
    while (used.has(next)) next += 1;
    const { x, y } = point(event);
    pointers.set(event.pointerId, { x, y, type: event.pointerType || 'mouse', number: next, color: COLORS[(next - 1) % COLORS.length], width: event.width || 0, height: event.height || 0 });
    if (tracked === null) { tracked = event.pointerId; times = []; }
    most = Math.max(most, touchCount());
    placeholder.hidden = true;
    renderInput(event);
    renderStats(true);
    renderCounts();
    fillCells(cellsAlong(x, y, x, y, size.width, size.height, grid.cols, grid.rows));
    const ctx = context(trail);
    ctx.fillStyle = pointers.get(event.pointerId).color;
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    scheduleLive();
  });

  stage.addEventListener('pointermove', (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    const events = event.getCoalescedEvents?.() || [];
    const box = stage.getBoundingClientRect();
    const ctx = context(trail);
    ctx.strokeStyle = pointer.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const sample of events.length ? events : [event]) {
      const x = sample.clientX - box.left;
      const y = sample.clientY - box.top;
      ctx.lineWidth = pointer.type === 'pen' && sample.pressure > 0 ? 1 + sample.pressure * 7 : 3;
      ctx.beginPath();
      ctx.moveTo(pointer.x, pointer.y);
      ctx.lineTo(x, y);
      ctx.stroke();
      fillCells(cellsAlong(pointer.x, pointer.y, x, y, size.width, size.height, grid.cols, grid.rows));
      pointer.x = x;
      pointer.y = y;
      if (event.pointerId === tracked) times.push(sample.timeStamp);
    }
    pointer.width = event.width || 0;
    pointer.height = event.height || 0;
    if (times.length > 240) times.splice(0, times.length - 240);
    renderInput(event);
    renderStats();
    renderRate();
    scheduleLive();
  });

  function end(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (event.pointerId === tracked) tracked = null;
    renderCounts();
    scheduleLive();
  }
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('lostpointercapture', end);
  stage.addEventListener('contextmenu', (event) => event.preventDefault());

  modeEls.forEach((input) => input.addEventListener('change', () => {
    clear(false);
    announceEl.textContent = mode() === 'grid'
      ? t('Coverage grid: slide a finger over every cell. A cell that stays empty may not respond.')
      : t('Free drawing.');
  }));

  function clear(resetGrid = true) {
    if (resetGrid) grid.cells.fill(false);
    complete = false;
    most = touchCount();
    times = [];
    rateEl.textContent = '-';
    rateSub.textContent = '';
    renderCounts();
    redraw();
  }
  clearBtn.addEventListener('click', () => {
    clear();
    announceEl.textContent = t('Cleared.');
  });

  const canFullscreen = Boolean(stage.requestFullscreen || stage.webkitRequestFullscreen) && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? false);
  fullBtn.hidden = !canFullscreen;
  fullBtn.addEventListener('click', () => {
    const request = stage.requestFullscreen || stage.webkitRequestFullscreen;
    try { Promise.resolve(request.call(stage)).catch(() => {}); } catch {}
  });
  exitBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try { Promise.resolve(exit.call(document)).catch(() => {}); } catch {}
  });
  exitBtn.addEventListener('pointerdown', (event) => event.stopPropagation());
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) fullBtn.focus();
  });

  const supported = navigator.maxTouchPoints || 0;
  supportedEl.textContent = number(supported);
  supportedSub.textContent = supported ? t('touch points') : t('No touch screen reported');

  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  resize();
  renderCounts();
}());
