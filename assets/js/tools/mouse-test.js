/* Toolkit: assets/js/tools/mouse-test.js
   Tests a mouse: every button on a diagram with press counts, presses of one
   button that come too close together (a worn switch that double-clicks), the
   wheel with steps that jump the wrong way, the polling rate measured from
   movement timestamps, clicks per second and an event log. */
(function initMouseTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const BUTTONS = ['Left button', 'Middle button (wheel)', 'Right button', 'Back button', 'Forward button'];
  const POLLING_RATES = [125, 250, 500, 1000, 2000, 4000, 8000];
  const REVERSED_WITHIN = 100;

  const buttonName = (index) => BUTTONS[index] || `Button ${index}`;

  // Reports per second from event timestamps in milliseconds: the median
  // interval, so pauses and bunched events do not move it. 0 when too few.
  function rateFromTimes(times) {
    const intervals = [];
    for (let index = 1; index < times.length; index += 1) {
      const gap = times[index] - times[index - 1];
      if (gap > 0 && gap < 50) intervals.push(gap);
    }
    if (intervals.length < 10) return 0;
    intervals.sort((a, b) => a - b);
    const middle = Math.floor(intervals.length / 2);
    const median = intervals.length % 2 ? intervals[middle] : (intervals[middle - 1] + intervals[middle]) / 2;
    return 1000 / median;
  }

  // The usual polling rate a measurement is closest to, within 20%; otherwise rounded.
  function nearestPollingRate(hz) {
    if (!(hz > 0)) return 0;
    const closest = POLLING_RATES.reduce((best, rate) => (Math.abs(rate - hz) < Math.abs(best - hz) ? rate : best), POLLING_RATES[0]);
    return Math.abs(closest - hz) / closest <= 0.2 ? closest : Math.round(hz);
  }

  // Presses in the second before now.
  const clicksPerSecond = (times, now) => times.filter((time) => now - time < 1000 && time <= now).length;

  function wheelDirection(deltaX, deltaY) {
    if (!deltaX && !deltaY) return null;
    if (Math.abs(deltaY) >= Math.abs(deltaX)) return deltaY < 0 ? 'up' : 'down';
    return deltaX < 0 ? 'left' : 'right';
  }

  const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const isReversed = (previous, direction, gap) => Boolean(previous) && OPPOSITE[previous] === direction && gap < REVERSED_WITHIN;

  window.ToolkitMouseTest = Object.freeze({ buttonName, rateFromTimes, nearestPollingRate, clicksPerSecond, wheelDirection, isReversed });

  /* Page */

  const field = (id) => document.getElementById(id);
  const pad = field('moPad');
  const svg = field('moSvg');
  const rateEl = field('moRate');
  const rateMaxEl = field('moRateMax');
  const cpsEl = field('moCps');
  const cpsBestEl = field('moCpsBest');
  const wheelEl = field('moWheel');
  const wheelInfoEl = field('moWheelInfo');
  const rowsEl = field('moButtons');
  const thresholdEl = field('moThreshold');
  const resetBtn = field('moReset');
  const alertEl = field('moAlert');
  const logWrap = field('moLogWrap');
  const logBody = field('moLog');
  const clearBtn = field('moClear');
  if (!pad || !svg) return;

  const number = (value, digits = 0) => new Intl.NumberFormat(document.documentElement.lang || 'en', { maximumFractionDigits: digits }).format(value);
  const ms = (value) => `${number(value, value < 10 ? 1 : 0)} ms`;

  let state;
  function freshState() {
    return {
      buttons: new Map(),
      down: new Map(),
      presses: [],
      bestCps: 0,
      moves: [],
      lastMove: 0,
      bestRate: 0,
      wheel: { up: 0, down: 0, left: 0, right: 0, reversed: 0, last: null, at: -Infinity }
    };
  }
  state = freshState();

  function timeNow() {
    const now = new Date();
    const two = (value) => String(value).padStart(2, '0');
    return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}.${String(now.getMilliseconds()).padStart(3, '0')}`;
  }

  function log(event, interval = '') {
    const row = document.createElement('tr');
    for (const text of [timeNow(), event, interval]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    logBody.prepend(row);
    while (logBody.rows.length > 60) logBody.deleteRow(-1);
    clearBtn.disabled = false;
    logWrap.hidden = false;
  }

  function stats(button) {
    if (!state.buttons.has(button)) state.buttons.set(button, { presses: 0, fast: 0, gaps: [], shortest: Infinity, last: -Infinity });
    return state.buttons.get(button);
  }

  function renderRow(button) {
    let row = rowsEl.querySelector(`tr[data-row="${button}"]`);
    if (!row) {
      row = document.createElement('tr');
      row.dataset.row = String(button);
      const head = document.createElement('th');
      head.scope = 'row';
      head.textContent = t(buttonName(button));
      row.append(head);
      for (let cell = 0; cell < 3; cell += 1) row.append(document.createElement('td'));
      rowsEl.append(row);
    }
    const info = stats(button);
    const cells = row.querySelectorAll('td');
    cells[0].textContent = number(info.presses);
    cells[1].textContent = number(info.fast);
    cells[2].textContent = Number.isFinite(info.shortest) ? ms(info.shortest) : '-';
    row.classList.toggle('mo-row--done', info.presses > 0);
    row.classList.toggle('mo-row--fault', info.fast > 0);
  }

  function mark(button, pressed) {
    const part = svg.querySelector(`[data-button="${button}"]`);
    if (!part) return;
    part.classList.toggle('gp-on', pressed);
    part.classList.add('gp-done');
  }

  function renderCps(now = performance.now()) {
    const cps = clicksPerSecond(state.presses, now);
    state.bestCps = Math.max(state.bestCps, cps);
    cpsEl.textContent = number(cps);
    cpsBestEl.textContent = state.bestCps ? `${t('Best')}: ${number(state.bestCps)}` : '';
  }

  let cpsTimer = 0;
  function press(event) {
    const now = event.timeStamp || performance.now();
    const button = event.button;
    const info = stats(button);
    const gap = now - info.last;
    info.presses += 1;
    info.last = now;
    state.down.set(button, now);
    let interval = '';
    if (Number.isFinite(gap)) {
      interval = ms(gap);
      info.shortest = Math.min(info.shortest, gap);
      info.gaps.push(gap);
      if (info.gaps.length > 1000) info.gaps.shift();
      if (gap < Number(thresholdEl.value)) {
        info.fast += 1;
        alertEl.textContent = `${t('Possible double-click fault')}: ${t(buttonName(button))}, ${ms(gap)}`;
        alertEl.hidden = false;
        log(`${t('Too fast')}: ${t(buttonName(button))}`, ms(gap));
      }
    }
    mark(button, true);
    renderRow(button);
    log(`${t('Pressed')}: ${t(buttonName(button))}`, interval);
    state.presses.push(now);
    if (state.presses.length > 200) state.presses.splice(0, state.presses.length - 200);
    renderCps(now);
    clearInterval(cpsTimer);
    cpsTimer = setInterval(() => {
      renderCps();
      if (performance.now() - now > 1100) clearInterval(cpsTimer);
    }, 100);
  }

  function release(event) {
    const button = event.button;
    if (!state.down.has(button)) return;
    const held = (event.timeStamp || performance.now()) - state.down.get(button);
    state.down.delete(button);
    mark(button, false);
    log(`${t('Released')}: ${t(buttonName(button))}`, `${ms(held)} ${t('held')}`);
  }

  function renderWheel() {
    const wheel = state.wheel;
    const sideways = wheel.left || wheel.right ? ` · ← ${number(wheel.left)} · → ${number(wheel.right)}` : '';
    wheelEl.textContent = `↑ ${number(wheel.up)} · ↓ ${number(wheel.down)}${sideways}`;
    wheelInfoEl.textContent = `${t('Wrong-way steps')}: ${number(wheel.reversed)}`;
    wheelInfoEl.classList.toggle('mo-sub--fault', wheel.reversed > 0);
  }

  const flashes = new Map();
  function flash(direction) {
    const arrow = svg.querySelector(`[data-wheel="${direction}"]`);
    if (!arrow) return;
    arrow.classList.add('gp-on', 'gp-done');
    clearTimeout(flashes.get(direction));
    flashes.set(direction, setTimeout(() => arrow.classList.remove('gp-on'), 140));
  }

  const MODES = ['pixels', 'lines', 'pages'];
  function wheel(event) {
    event.preventDefault();
    const direction = wheelDirection(event.deltaX, event.deltaY);
    if (!direction) return;
    const now = event.timeStamp || performance.now();
    const info = state.wheel;
    const gap = now - info.at;
    if (isReversed(info.last, direction, gap)) {
      info.reversed += 1;
      alertEl.textContent = `${t('The wheel jumped the wrong way')}: ${ms(gap)}`;
      alertEl.hidden = false;
    }
    info[direction] += 1;
    info.last = direction;
    info.at = now;
    flash(direction);
    renderWheel();
    const delta = direction === 'up' || direction === 'down' ? event.deltaY : event.deltaX;
    log(`${t('Wheel')} ${direction === 'up' ? '↑' : direction === 'down' ? '↓' : direction === 'left' ? '←' : '→'} ${number(Math.abs(delta), 2)} ${t(MODES[event.deltaMode] || 'pixels')}`, Number.isFinite(gap) && gap < 5000 ? ms(gap) : '');
  }

  let lastRateText = 0;
  function move(event) {
    const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    const times = events.length ? events.map((item) => item.timeStamp) : [event.timeStamp];
    for (const time of times) {
      if (time - state.lastMove > 60) state.moves = [];
      if (time > state.lastMove || !state.moves.length) state.moves.push(time);
      state.lastMove = time;
    }
    if (state.moves.length > 400) state.moves.splice(0, state.moves.length - 400);
    const now = performance.now();
    if (now - lastRateText < 250 || state.moves.length < 30) return;
    lastRateText = now;
    const hz = rateFromTimes(state.moves.slice(-200));
    if (!hz) return;
    state.bestRate = Math.max(state.bestRate, hz);
    rateEl.textContent = `≈ ${number(nearestPollingRate(hz))} Hz`;
    rateMaxEl.textContent = `${t('Highest')}: ${number(nearestPollingRate(state.bestRate))} Hz`;
  }

  function reset() {
    state = freshState();
    for (const button of [...rowsEl.querySelectorAll('tr')].map((row) => Number(row.dataset.row))) renderRow(button);
    svg.querySelectorAll('.gp-on, .gp-done').forEach((part) => part.classList.remove('gp-on', 'gp-done'));
    rateEl.textContent = '-';
    rateMaxEl.textContent = '';
    renderCps();
    renderWheel();
    alertEl.hidden = true;
    alertEl.textContent = '';
  }

  pad.addEventListener('mousedown', (event) => {
    event.preventDefault();
    pad.focus({ preventScroll: true });
    press(event);
  });
  // A release can happen outside the area after a press inside it.
  window.addEventListener('mouseup', (event) => {
    if (pad.contains(event.target)) event.preventDefault();
    release(event);
  });
  for (const type of ['contextmenu', 'auxclick']) pad.addEventListener(type, (event) => event.preventDefault());
  pad.addEventListener('dblclick', (event) => log(`${t('Double-click')}: ${t(buttonName(event.button))}`));
  pad.addEventListener('wheel', wheel, { passive: false });
  pad.addEventListener('pointermove', move);
  window.addEventListener('blur', () => {
    for (const button of [...state.down.keys()]) mark(button, false);
    state.down.clear();
  });
  thresholdEl.addEventListener('change', () => {
    const limit = Number(thresholdEl.value);
    for (const info of state.buttons.values()) info.fast = info.gaps.filter((gap) => gap < limit).length;
    for (const button of state.buttons.keys()) renderRow(button);
  });
  resetBtn.addEventListener('click', reset);
  clearBtn.addEventListener('click', () => {
    logBody.replaceChildren();
    clearBtn.disabled = true;
    logWrap.hidden = true;
  });

  renderWheel();
}());
