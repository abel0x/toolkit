/* Toolkit: assets/js/tools/gamepad-tester.js
   Tests game controllers with the Gamepad API: a diagram in the W3C standard
   layout, every button and axis with its analog value, which buttons have
   been tested, stick plots with drift, range and a dead zone, vibration and
   an event log. Controllers are read every animation frame while connected. */
(function initGamepadTester() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  // https://w3c.github.io/gamepad/#remapping
  const STANDARD_BUTTONS = [
    'Bottom face button (A / ✕)', 'Right face button (B / ○)', 'Left face button (X / □)', 'Top face button (Y / △)',
    'Left bumper (LB / L1)', 'Right bumper (RB / R1)', 'Left trigger (LT / L2)', 'Right trigger (RT / R2)',
    'Back / Select', 'Start / Options', 'Left stick press (L3)', 'Right stick press (R3)',
    'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home button', 'Extra button (touchpad or capture)'
  ];
  const STANDARD_AXES = ['Left stick X', 'Left stick Y', 'Right stick X', 'Right stick Y'];
  const BUCKETS = 72;

  const buttonName = (index, standard = true) => (standard && STANDARD_BUTTONS[index] ? STANDARD_BUTTONS[index] : `Button ${index}`);
  const axisName = (index, standard = true) => (standard && STANDARD_AXES[index] ? STANDARD_AXES[index] : `Axis ${index}`);

  // The name, vendor and product in an id, as Chrome ("Name (STANDARD GAMEPAD
  // Vendor: 054c Product: 09cc)") and Firefox ("054c-09cc-Name") write it.
  function parseId(id = '') {
    const chrome = /^(.*?)\s*\((?:.*?)Vendor:\s*([0-9a-f]{4})\s+Product:\s*([0-9a-f]{4})\)\s*$/i.exec(id);
    if (chrome) return { name: chrome[1].trim() || id, vendor: chrome[2].toLowerCase(), product: chrome[3].toLowerCase() };
    const firefox = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-(.+)$/i.exec(id);
    if (firefox) return { name: firefox[3].trim(), vendor: firefox[1].toLowerCase().padStart(4, '0'), product: firefox[2].toLowerCase().padStart(4, '0') };
    const bare = /^(.*?)\s*\((?:[^()]*)\)\s*$/.exec(id);
    return { name: (bare ? bare[1] : id).trim() || id, vendor: '', product: '' };
  }

  const distance = (x, y) => Math.hypot(x, y);

  // A scaled radial dead zone: inside it the stick reads 0; outside it the
  // rest of the travel is stretched back to the full 0..1 range.
  function applyDeadzone(x, y, zone) {
    const size = Math.hypot(x, y);
    if (!(size > zone) || size === 0) return [0, 0];
    const scale = ((Math.min(size, 1) - zone) / (1 - zone)) / size;
    return [x * scale, y * scale];
  }

  // The bucket of a stick direction, for drawing its range.
  const bucketOf = (x, y) => ((Math.round((Math.atan2(y, x) / (2 * Math.PI)) * BUCKETS) % BUCKETS) + BUCKETS) % BUCKETS;

  // How much of the edge has been drawn, and its average distance from the centre.
  function rangeStats(buckets) {
    const filled = buckets.filter((value) => value > 0.5);
    return { covered: filled.length / buckets.length, average: filled.length ? filled.reduce((sum, value) => sum + value, 0) / filled.length : 0 };
  }

  window.ToolkitGamepadTester = Object.freeze({ STANDARD_BUTTONS, STANDARD_AXES, buttonName, axisName, parseId, distance, applyDeadzone, bucketOf, rangeStats });

  /* Page */

  const field = (id) => document.getElementById(id);
  const statusEl = field('gpStatus');
  const topEl = field('gpTop');
  const padEl = field('gpPad');
  const rumbleBtn = field('gpRumble');
  const resetBtn = field('gpReset');
  const mainEl = field('gpMain');
  const svg = field('gpSvg');
  const testedEl = field('gpTested');
  const deadzoneEl = field('gpDeadzone');
  const tablesEl = field('gpTables');
  const buttonsEl = field('gpButtons');
  const axesEl = field('gpAxes');
  const detailsEl = field('gpDetails');
  const logWrap = field('gpLogWrap');
  const logBody = field('gpLog');
  const clearBtn = field('gpClear');
  const plots = [field('gpPlot0'), field('gpPlot1')];
  const plotTexts = [field('gpPlotText0'), field('gpPlotText1')];
  if (!statusEl || !svg) return;

  const supported = typeof navigator.getGamepads === 'function';
  const states = new Map();
  let selected = null;
  let frame = 0;
  let layoutKey = '';
  let colours = null;
  let lastText = 0;

  const format = (value, digits, sign) => new Intl.NumberFormat(document.documentElement.lang || 'en', { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign ? 'exceptZero' : 'auto' }).format(value);
  // Axes are signed; button values run from 0 to 1.
  const number = (value, digits) => format(value, digits, true);
  const amount = (value, digits) => format(value, digits, false);
  const percent = (value) => new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'percent', maximumFractionDigits: 1 }).format(value);

  function readColours() {
    const style = getComputedStyle(document.documentElement);
    const pick = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    colours = { line: pick('--accent', '#888'), grid: pick('--border', '#444'), text: pick('--text-muted', '#888'), warn: pick('--yellow', '#e3b341') };
  }

  const pads = () => [...(navigator.getGamepads?.() || [])].filter((pad) => pad && pad.connected !== false);

  function stateFor(pad) {
    let state = states.get(pad.index);
    if (!state) {
      state = { pressed: [], analog: [], tested: new Set(), ranges: [new Array(BUCKETS).fill(0), new Array(BUCKETS).fill(0)], stamp: pad.timestamp, updates: 0, rate: null, since: performance.now() };
      states.set(pad.index, state);
    }
    return state;
  }

  function timeNow() {
    const now = new Date();
    const two = (value) => String(value).padStart(2, '0');
    return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}.${String(now.getMilliseconds()).padStart(3, '0')}`;
  }

  function log(pad, event, value = '') {
    const row = document.createElement('tr');
    for (const text of [timeNow(), `${pad.index + 1}`, event, value]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    logBody.prepend(row);
    while (logBody.rows.length > 40) logBody.deleteRow(-1);
    clearBtn.disabled = false;
    logWrap.hidden = false;
  }

  function fillPads() {
    const list = pads();
    const options = list.map((pad) => new Option(`${pad.index + 1}: ${parseId(pad.id).name}`, String(pad.index)));
    padEl.replaceChildren(...options);
    if (!list.some((pad) => pad.index === selected)) selected = list.length ? list[0].index : null;
    if (selected !== null) padEl.value = String(selected);
    const any = list.length > 0;
    topEl.hidden = !any;
    mainEl.hidden = !any;
    tablesEl.hidden = !any;
    if (!any) {
      statusEl.textContent = t(supported
        ? 'Connect a controller by USB or Bluetooth and press any button on it. Browsers only show a controller to a page after one of its buttons is pressed.'
        : 'This browser cannot read game controllers here (the Gamepad API needs a secure https page).');
      layoutKey = '';
    }
    return list;
  }

  function buildLists(pad) {
    const standard = pad.mapping === 'standard';
    buttonsEl.replaceChildren(...pad.buttons.map((_, index) => {
      const item = document.createElement('li');
      item.className = 'gp-btn';
      item.dataset.index = String(index);
      const label = document.createElement('span');
      label.className = 'gp-btn__name';
      const badge = document.createElement('b');
      badge.textContent = String(index);
      badge.setAttribute('data-i18n-skip', '');
      label.append(badge, ` ${t(buttonName(index, standard))}`);
      const bar = document.createElement('span');
      bar.className = 'gp-bar';
      const fill = document.createElement('span');
      fill.className = 'gp-bar__fill';
      bar.append(fill);
      const value = document.createElement('span');
      value.className = 'gp-btn__value';
      value.setAttribute('data-i18n-skip', '');
      item.append(label, bar, value);
      return item;
    }));
    axesEl.replaceChildren(...pad.axes.map((_, index) => {
      const item = document.createElement('li');
      item.className = 'gp-axis';
      const label = document.createElement('span');
      label.className = 'gp-btn__name';
      label.textContent = t(axisName(index, standard));
      const bar = document.createElement('span');
      bar.className = 'gp-bar gp-bar--axis';
      const fill = document.createElement('span');
      fill.className = 'gp-bar__fill';
      bar.append(fill);
      const value = document.createElement('span');
      value.className = 'gp-btn__value';
      value.setAttribute('data-i18n-skip', '');
      item.append(label, bar, value);
      return item;
    }));
    svg.classList.toggle('gp-svg--raw', !standard);
    rumbleBtn.hidden = !pad.vibrationActuator;
  }

  function drawPlot(canvas, x, y, range, zone) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const middle = size / 2;
    const radius = middle - 10;
    ctx.clearRect(0, 0, size, size);
    ctx.lineWidth = 1;
    ctx.strokeStyle = colours.grid;
    ctx.beginPath();
    ctx.arc(middle, middle, radius, 0, Math.PI * 2);
    ctx.moveTo(middle - radius, middle);
    ctx.lineTo(middle + radius, middle);
    ctx.moveTo(middle, middle - radius);
    ctx.lineTo(middle, middle + radius);
    ctx.stroke();
    if (zone > 0) {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = colours.warn;
      ctx.beginPath();
      ctx.arc(middle, middle, radius * zone, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // The edge drawn so far: a line through neighbouring directions reached.
    ctx.strokeStyle = colours.text;
    ctx.beginPath();
    range.forEach((value, index) => {
      if (!(value > 0.5)) return;
      const point = (bucket) => {
        const angle = (bucket / BUCKETS) * Math.PI * 2;
        // Square gates reach about 1.41 in the corners; draw up to the canvas edge.
        const reach = Math.min(range[bucket % BUCKETS], (middle - 2) / radius) * radius;
        return [middle + Math.cos(angle) * reach, middle + Math.sin(angle) * reach];
      };
      const [px, py] = point(index);
      ctx.moveTo(px, py);
      if (range[(index + 1) % BUCKETS] > 0.5) ctx.lineTo(...point(index + 1));
      else ctx.lineTo(px + 0.5, py);
    });
    ctx.stroke();
    ctx.fillStyle = colours.line;
    ctx.beginPath();
    ctx.arc(middle + Math.max(-1, Math.min(1, x)) * radius, middle + Math.max(-1, Math.min(1, y)) * radius, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderDetails(pad, state) {
    const info = parseId(pad.id);
    const rows = [
      ['Name', info.name],
      ['Vendor ID', info.vendor || '-'],
      ['Product ID', info.product || '-'],
      ['Index', String(pad.index)],
      ['Mapping', pad.mapping === 'standard' ? t('standard') : t('none (raw layout)')],
      ['Buttons', String(pad.buttons.length)],
      ['Axes', String(pad.axes.length)],
      ['Vibration', t(pad.vibrationActuator ? 'Supported' : 'Not supported')],
      ['Updates per second', state.rate === null ? t('Move a stick to measure') : String(Math.round(state.rate))],
      ['Full id', pad.id]
    ];
    // Built once per controller and then updated in place, so the values can be selected and copied.
    const key = rows.map(([name]) => name).join('|') + pad.index;
    if (detailsEl.dataset.key === key) {
      rows.forEach(([, value], index) => {
        const description = detailsEl.children[index]?.lastChild;
        if (description && description.textContent !== value) description.textContent = value;
      });
      return;
    }
    detailsEl.dataset.key = key;
    detailsEl.replaceChildren(...rows.map(([name, value]) => {
      const group = document.createElement('div');
      group.className = name === 'Full id' ? 'dt-stat dt-stat--wide' : 'dt-stat';
      const term = document.createElement('dt');
      term.textContent = t(name);
      const description = document.createElement('dd');
      description.textContent = value;
      group.append(term, description);
      return group;
    }));
  }

  function update(now) {
    frame = 0;
    const list = pads();
    if (!list.length) {
      // The disconnect handler has already said so; this covers a controller gone without one.
      if (!topEl.hidden) fillPads();
      return;
    }
    if (padEl.options.length !== list.length) fillPads();
    // Every controller's presses go to the log and its tested set.
    for (const pad of list) {
      const state = stateFor(pad);
      if (pad.timestamp !== state.stamp) {
        state.stamp = pad.timestamp;
        state.updates += 1;
      }
      if (now - state.since >= 1000) {
        if (state.updates > 1) state.rate = (state.updates * 1000) / (now - state.since);
        state.updates = 0;
        state.since = now;
      }
      pad.buttons.forEach((button, index) => {
        // Analog triggers press past 55% and release below 45%, so a trigger
        // held near the middle does not fill the log.
        if (button.value > 0 && button.value < 1) state.analog[index] = true;
        const was = Boolean(state.pressed[index]);
        const pressed = state.analog[index] ? button.value > (was ? 0.45 : 0.55) : button.pressed || button.value > 0.5;
        if (pressed === was) return;
        state.pressed[index] = pressed;
        if (pressed) state.tested.add(index);
        log(pad, `${t(pressed ? 'Pressed' : 'Released')}: ${t(buttonName(index, pad.mapping === 'standard'))}`, button.value % 1 ? amount(button.value, 2) : String(button.value));
      });
      for (let stick = 0; stick < 2 && pad.axes.length >= stick * 2 + 2; stick += 1) {
        const x = pad.axes[stick * 2];
        const y = pad.axes[stick * 2 + 1];
        const size = distance(x, y);
        if (size > 0.5) {
          const bucket = bucketOf(x, y);
          state.ranges[stick][bucket] = Math.max(state.ranges[stick][bucket], Math.min(size, 1.5));
        }
      }
    }
    const pad = list.find((item) => item.index === selected) || list[0];
    selected = pad.index;
    const state = stateFor(pad);
    const key = `${pad.index}|${pad.id}|${pad.buttons.length}|${pad.axes.length}|${pad.mapping}`;
    if (key !== layoutKey) {
      layoutKey = key;
      buildLists(pad);
      readColours();
      statusEl.textContent = `${t('Controller connected')}: ${parseId(pad.id).name}. ${t('Press every button and move both sticks around their edges.')}`;
    }
    const standard = pad.mapping === 'standard';
    svg.querySelectorAll('[data-button]').forEach((element) => {
      const button = pad.buttons[Number(element.dataset.button)];
      element.classList.toggle('gp-on', Boolean(button && (button.pressed || button.value > 0.5)));
      element.classList.toggle('gp-done', state.tested.has(Number(element.dataset.button)));
      element.classList.toggle('gp-missing', !button);
    });
    svg.querySelectorAll('[data-fill]').forEach((element) => {
      const value = pad.buttons[Number(element.dataset.fill)]?.value || 0;
      element.setAttribute('width', String(Math.round(value * 64)));
    });
    svg.querySelectorAll('[data-stick]').forEach((element) => {
      const stick = Number(element.dataset.stick);
      const x = pad.axes[stick * 2] || 0;
      const y = pad.axes[stick * 2 + 1] || 0;
      element.setAttribute('cx', String((stick ? 280 : 160) + Math.max(-1, Math.min(1, x)) * 13));
      element.setAttribute('cy', String(180 + Math.max(-1, Math.min(1, y)) * 13));
    });
    [...buttonsEl.children].forEach((item, index) => {
      const button = pad.buttons[index];
      if (!button) return;
      item.classList.toggle('gp-btn--on', button.pressed || button.value > 0.5);
      item.classList.toggle('gp-btn--done', state.tested.has(index));
      item.querySelector('.gp-bar__fill').style.width = `${Math.round(button.value * 100)}%`;
      item.querySelector('.gp-btn__value').textContent = amount(button.value, 2);
    });
    [...axesEl.children].forEach((item, index) => {
      const value = pad.axes[index] || 0;
      const fill = item.querySelector('.gp-bar__fill');
      fill.style.left = `${50 + Math.min(0, value) * 50}%`;
      fill.style.width = `${Math.abs(value) * 50}%`;
      item.querySelector('.gp-btn__value').textContent = number(value, 4);
    });
    const zone = Number(deadzoneEl.value);
    for (let stick = 0; stick < 2; stick += 1) {
      const has = pad.axes.length >= stick * 2 + 2;
      plots[stick].parentElement.hidden = !has;
      if (!has) continue;
      const x = pad.axes[stick * 2];
      const y = pad.axes[stick * 2 + 1];
      drawPlot(plots[stick], x, y, state.ranges[stick], zone);
      if (now - lastText > 150) {
        const [zx, zy] = applyDeadzone(x, y, zone);
        const range = rangeStats(state.ranges[stick]);
        let text = `X ${number(x, 3)} · Y ${number(y, 3)} · ${t('distance')} ${percent(distance(x, y))}`;
        if (zone > 0) text += ` · ${t('after dead zone')} ${number(zx, 2)}, ${number(zy, 2)}`;
        if (range.covered >= 0.75) text += ` · ${t('edge average')} ${percent(range.average)}`;
        plotTexts[stick].textContent = text;
      }
    }
    const testable = standard ? Math.min(pad.buttons.length, 17) : pad.buttons.length;
    const done = [...state.tested].filter((index) => index < testable).length;
    if (now - lastText > 150) {
      lastText = now;
      testedEl.textContent = `${t('Buttons tested')}: ${done} / ${testable}`;
      renderDetails(pad, state);
    }
    frame = requestAnimationFrame(update);
  }

  function run() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  if (!supported) {
    statusEl.textContent = t('This browser cannot read game controllers here (the Gamepad API needs a secure https page).');
    return;
  }

  window.addEventListener('gamepadconnected', (event) => {
    const pad = event.gamepad;
    if (pad) {
      log(pad, t('Connected'), parseId(pad.id).name);
      if (selected === null) selected = pad.index;
    }
    fillPads();
    run();
  });
  window.addEventListener('gamepaddisconnected', (event) => {
    const pad = event.gamepad;
    if (pad) {
      log(pad, t('Disconnected'), parseId(pad.id).name);
      states.delete(pad.index);
    }
    layoutKey = '';
    fillPads();
    statusEl.textContent = pads().length ? statusEl.textContent : `${t('Controller disconnected.')} ${t('Connect a controller by USB or Bluetooth and press any button on it. Browsers only show a controller to a page after one of its buttons is pressed.')}`;
  });
  padEl.addEventListener('change', () => {
    selected = Number(padEl.value);
    layoutKey = '';
  });
  deadzoneEl.addEventListener('change', run);
  resetBtn.addEventListener('click', () => {
    const state = states.get(selected);
    if (!state) return;
    state.tested.clear();
    state.ranges = [new Array(BUCKETS).fill(0), new Array(BUCKETS).fill(0)];
    lastText = 0;
  });
  rumbleBtn.addEventListener('click', async () => {
    const pad = pads().find((item) => item.index === selected);
    try {
      await pad.vibrationActuator.playEffect('dual-rumble', { startDelay: 0, duration: 800, strongMagnitude: 1, weakMagnitude: 0.6 });
    } catch {
      showToast(t('This controller did not accept a vibration.'), 'error');
    }
  });
  clearBtn.addEventListener('click', () => {
    logBody.replaceChildren();
    clearBtn.disabled = true;
  });
  new MutationObserver(readColours).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // A controller that was already in use shows up without an event in some browsers.
  if (pads().length) {
    fillPads();
    run();
  }
  setInterval(() => { if (!frame && pads().length) run(); }, 1000);
}());
