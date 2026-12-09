/* Toolkit: assets/js/tools/cubic-bezier.js
   A cubic-bezier() timing function edited by dragging its two control
   points, typing them, or pasting a value. The preview runs the curve with
   the Web Animations API beside a second timing function to compare with. */
(function initCubicBezier() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // CSS keywords and a few common easings (Robert Penner's curves as cubic-bezier).
  const PRESETS = {
    ease: [0.25, 0.1, 0.25, 1], linear: [0, 0, 1, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1],
    'in-out-cubic': [0.65, 0, 0.35, 1], 'out-quint': [0.22, 1, 0.36, 1], 'in-out-expo': [0.87, 0, 0.13, 1],
    'out-back': [0.34, 1.56, 0.64, 1], 'in-back': [0.36, 0, 0.66, -0.56], 'in-out-back': [0.68, -0.6, 0.32, 1.6]
  };
  const KEYWORDS = ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'];

  const round = (value) => Math.round(value * 100) / 100;
  const format = (points) => `cubic-bezier(${points.map((value) => String(round(value))).join(', ')})`;

  class ValueError extends Error {}

  // Reads cubic-bezier(a, b, c, d), a CSS keyword, or four bare numbers.
  function parse(text) {
    const value = text.trim().replace(/;$/, '').trim();
    if (Object.hasOwn(PRESETS, value) && KEYWORDS.includes(value)) return PRESETS[value].slice();
    const inner = value.match(/^cubic-bezier\(\s*(.*?)\s*\)$/i)?.[1] ?? value;
    const parts = inner.split(/\s*,\s*|\s+/).filter(Boolean);
    if (parts.length !== 4 || parts.some((part) => !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(part))) {
      throw new ValueError('Write cubic-bezier(x1, y1, x2, y2), four numbers or a CSS keyword such as ease-in-out.');
    }
    const points = parts.map(Number);
    if (points[0] < 0 || points[0] > 1 || points[2] < 0 || points[2] > 1) throw new ValueError('x1 and x2 must be between 0 and 1, or CSS ignores the value.');
    return points;
  }

  // The CSS keyword or preset with exactly these points, if any.
  function nameOf(points) {
    return Object.keys(PRESETS).find((name) => PRESETS[name].every((value, index) => Math.abs(value - points[index]) < 0.0005)) || '';
  }

  // y at a given x, the way a browser evaluates the timing function: solve x(t) = x, then y(t).
  function sample(points, x) {
    const [x1, y1, x2, y2] = points;
    const curve = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
    let low = 0;
    let high = 1;
    let s = x;
    for (let step = 0; step < 60; step += 1) {
      s = (low + high) / 2;
      if (curve(x1, x2, s) < x) low = s; else high = s;
    }
    return curve(y1, y2, s);
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const inputs = ['cbX1', 'cbY1', 'cbX2', 'cbY2'].map(field);
  const graph = field('cbGraph');
  const valueEl = field('cbValue');
  const errorEl = field('cbError');
  const nameEl = field('cbName');
  const copyBtn = field('cbCopy');
  const durationEl = field('cbDuration');
  const durationValue = field('cbDurationVal');
  const compareEl = field('cbCompare');
  const playBtn = field('cbPlay');
  const ballEl = field('cbBall');
  const compareBall = field('cbCompareBall');
  const presetsEl = field('cbPresets');

  window.ToolkitCubicBezier = Object.freeze({ parse, format, sample, nameOf, PRESETS });
  if (!graph || !valueEl) return;

  const SVG = 'http://www.w3.org/2000/svg';
  const SIZE = 200;
  const make = (name, attributes) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  const grid = make('g', { class: 'cb-grid' });
  const square = make('rect', { class: 'cb-square', x: 0, width: SIZE, height: SIZE });
  const diagonal = make('line', { class: 'cb-diagonal' });
  const arms = [make('line', { class: 'cb-arm' }), make('line', { class: 'cb-arm' })];
  const path = make('path', { class: 'cb-curve' });
  const handles = [make('circle', { class: 'cb-handle cb-handle--1', r: 9 }), make('circle', { class: 'cb-handle cb-handle--2', r: 9 })];
  graph.append(grid, square, diagonal, ...arms, path, ...handles);

  let points = PRESETS.ease.slice();
  let view = { min: -0.25, max: 1.25 };

  const px = (x) => x * SIZE;
  const py = (y) => (1 - y) * SIZE;

  function draw() {
    // Leave room for control points above 1 or below 0.
    view = { min: Math.min(-0.25, points[1] - 0.1, points[3] - 0.1), max: Math.max(1.25, points[1] + 0.1, points[3] + 0.1) };
    const top = py(view.max);
    const height = (view.max - view.min) * SIZE;
    graph.setAttribute('viewBox', `-16 ${top} ${SIZE + 32} ${height}`);
    graph.style.aspectRatio = `${SIZE + 32} / ${height}`;
    grid.replaceChildren();
    for (let step = 1; step < 4; step += 1) {
      grid.append(make('line', { x1: px(step / 4), y1: py(1), x2: px(step / 4), y2: py(0) }));
      grid.append(make('line', { x1: 0, y1: py(step / 4), x2: SIZE, y2: py(step / 4) }));
    }
    square.setAttribute('y', py(1));
    diagonal.setAttribute('x1', px(0)); diagonal.setAttribute('y1', py(0));
    diagonal.setAttribute('x2', px(1)); diagonal.setAttribute('y2', py(1));
    const [x1, y1, x2, y2] = points;
    path.setAttribute('d', `M${px(0)} ${py(0)}C${px(x1)} ${py(y1)} ${px(x2)} ${py(y2)} ${px(1)} ${py(1)}`);
    [[0, 0, x1, y1], [1, 1, x2, y2]].forEach(([ax, ay, bx, by], index) => {
      arms[index].setAttribute('x1', px(ax)); arms[index].setAttribute('y1', py(ay));
      arms[index].setAttribute('x2', px(bx)); arms[index].setAttribute('y2', py(by));
      handles[index].setAttribute('cx', px(bx)); handles[index].setAttribute('cy', py(by));
    });
  }

  function update({ from } = {}) {
    if (from !== 'inputs') inputs.forEach((input, index) => { input.value = String(round(points[index])); });
    if (from !== 'value') {
      valueEl.value = format(points);
      errorEl.hidden = true;
    }
    const name = nameOf(points.map(round));
    nameEl.textContent = name ? (KEYWORDS.includes(name) ? t(`Same as the CSS keyword ${name}`) : t(`Preset: ${name}`)) : '';
    for (const button of presetsEl.querySelectorAll('[data-cb-preset]')) button.setAttribute('aria-pressed', String(button.dataset.cbPreset === name));
    draw();
  }

  function fromInputs() {
    const values = inputs.map((input) => Number(input.value));
    if (inputs.some((input) => input.value.trim() === '') || values.some((value) => !Number.isFinite(value))) return;
    values[0] = Math.min(1, Math.max(0, values[0]));
    values[2] = Math.min(1, Math.max(0, values[2]));
    points = values;
    update({ from: 'inputs' });
  }

  function play() {
    const track = ballEl.parentElement;
    const distance = Math.max(0, track.clientWidth - ballEl.offsetWidth);
    const duration = Number(durationEl.value);
    const frames = [{ transform: 'translateX(0)' }, { transform: `translateX(${distance}px)` }];
    ballEl.animate(frames, { duration, easing: format(points), fill: 'forwards' });
    compareBall.animate(frames, { duration, easing: compareEl.value, fill: 'forwards' });
  }

  /* Dragging a control point; the four number fields do the same by keyboard. */
  let dragging = -1;
  function pointFromEvent(event) {
    const matrix = graph.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [Math.min(1, Math.max(0, point.x / SIZE)), Math.min(view.max, Math.max(view.min, 1 - point.y / SIZE))];
  }
  graph.addEventListener('pointerdown', (event) => {
    const hit = handles.indexOf(event.target);
    const at = pointFromEvent(event);
    if (!at) return;
    // A press away from both handles takes the nearer one.
    dragging = hit !== -1 ? hit : (Math.hypot(at[0] - points[0], at[1] - points[1]) <= Math.hypot(at[0] - points[2], at[1] - points[3]) ? 0 : 1);
    graph.setPointerCapture(event.pointerId);
    graph.classList.add('cb-graph--dragging');
    event.preventDefault();
    points.splice(dragging * 2, 2, round(at[0]), round(at[1]));
    update();
  });
  graph.addEventListener('pointermove', (event) => {
    if (dragging === -1) return;
    const at = pointFromEvent(event);
    if (!at) return;
    points.splice(dragging * 2, 2, round(at[0]), round(at[1]));
    update();
  });
  const stop = () => {
    if (dragging === -1) return;
    dragging = -1;
    graph.classList.remove('cb-graph--dragging');
    play();
  };
  graph.addEventListener('pointerup', stop);
  graph.addEventListener('pointercancel', stop);

  for (const input of inputs) {
    input.addEventListener('input', fromInputs);
    input.addEventListener('change', () => { update(); });
  }
  valueEl.addEventListener('input', () => {
    try {
      points = parse(valueEl.value);
      errorEl.hidden = true;
      update({ from: 'value' });
    } catch (error) {
      if (!(error instanceof ValueError)) throw error;
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  });
  valueEl.addEventListener('change', () => { if (errorEl.hidden) update(); });
  presetsEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-cb-preset]');
    if (!button) return;
    points = PRESETS[button.dataset.cbPreset].slice();
    update();
    play();
  });
  durationEl.addEventListener('input', () => { durationValue.textContent = `${durationEl.value} ms`; });
  durationEl.addEventListener('change', play);
  compareEl.addEventListener('change', play);
  playBtn.addEventListener('click', play);
  copyBtn.addEventListener('click', () => copyToClipboard(format(points), 'cubic-bezier()'));

  durationValue.textContent = `${durationEl.value} ms`;
  // A shared link or a sample fills the number fields.
  fromInputs();
  update();
}());
