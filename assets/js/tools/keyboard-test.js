/* Toolkit: assets/js/tools/keyboard-test.js
   Tests a keyboard: every key on an ANSI or ISO diagram lights up while held
   and stays marked once tested, the most keys held at once (rollover and
   ghosting), presses of one key that come too close together (chatter from a
   worn switch), the key repeat delay and rate, and an event log. Keys are
   matched by their physical position (KeyboardEvent.code), so any language
   layout works; a key's label is learned from what it types. */
(function initKeyboardTest() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Layout: positions and sizes in key units (u), as on a real keyboard. */

  const US = {
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', IntlBackslash: '\\'
  };
  const NAMES = {
    Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps', Enter: 'Enter',
    ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
    AltLeft: 'Alt', AltRight: 'AltGr', Space: 'Space', ContextMenu: 'Menu',
    PrintScreen: 'PrtSc', ScrollLock: 'ScrLk', Pause: 'Pause', Insert: 'Ins', Home: 'Home',
    PageUp: 'PgUp', Delete: 'Del', End: 'End', PageDown: 'PgDn',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    NumLock: 'Num', NumpadDivide: '/', NumpadMultiply: '*', NumpadSubtract: '-', NumpadAdd: '+',
    NumpadEnter: 'Enter', NumpadDecimal: '.'
  };
  const META = { mac: '⌘', windows: 'Win', other: 'Super' };

  // Every key of a full-size (or, without the number pad, tenkeyless) board.
  function layout(form = 'ansi', size = 'full', system = 'other') {
    const keys = [];
    const add = (code, x, y, w = 1, h = 1) => {
      let label = NAMES[code] || US[code] || code.replace(/^(Key|Digit|Numpad)/, '');
      if (code.startsWith('Meta')) label = META[system] || META.other;
      if (system === 'mac' && code.startsWith('Alt')) label = '⌥';
      if (form === 'iso' && code === 'Backslash') label = '#';
      keys.push({ code, label, x, y, w, h });
    };
    add('Escape', 0, 0);
    for (let n = 1; n <= 12; n += 1) add(`F${n}`, n + 1 + Math.floor((n - 1) / 4) * 0.5, 0);
    add('Backquote', 0, 1.5);
    '1234567890'.split('').forEach((digit, index) => add(`Digit${digit}`, index + 1, 1.5));
    add('Minus', 11, 1.5); add('Equal', 12, 1.5); add('Backspace', 13, 1.5, 2);
    add('Tab', 0, 2.5, 1.5);
    'QWERTYUIOP'.split('').forEach((letter, index) => add(`Key${letter}`, 1.5 + index, 2.5));
    add('BracketLeft', 11.5, 2.5); add('BracketRight', 12.5, 2.5);
    if (form === 'iso') add('Enter', 13.75, 2.5, 1.25, 2);
    else add('Backslash', 13.5, 2.5, 1.5);
    add('CapsLock', 0, 3.5, 1.75);
    'ASDFGHJKL'.split('').forEach((letter, index) => add(`Key${letter}`, 1.75 + index, 3.5));
    add('Semicolon', 10.75, 3.5); add('Quote', 11.75, 3.5);
    if (form === 'iso') add('Backslash', 12.75, 3.5);
    else add('Enter', 12.75, 3.5, 2.25);
    if (form === 'iso') { add('ShiftLeft', 0, 4.5, 1.25); add('IntlBackslash', 1.25, 4.5); }
    else add('ShiftLeft', 0, 4.5, 2.25);
    'ZXCVBNM'.split('').forEach((letter, index) => add(`Key${letter}`, 2.25 + index, 4.5));
    add('Comma', 9.25, 4.5); add('Period', 10.25, 4.5); add('Slash', 11.25, 4.5); add('ShiftRight', 12.25, 4.5, 2.75);
    add('ControlLeft', 0, 5.5, 1.25); add('MetaLeft', 1.25, 5.5, 1.25); add('AltLeft', 2.5, 5.5, 1.25);
    add('Space', 3.75, 5.5, 6.25);
    add('AltRight', 10, 5.5, 1.25); add('MetaRight', 11.25, 5.5, 1.25); add('ContextMenu', 12.5, 5.5, 1.25); add('ControlRight', 13.75, 5.5, 1.25);
    // Navigation cluster and arrows.
    [['PrintScreen', 'ScrollLock', 'Pause'], ['Insert', 'Home', 'PageUp'], ['Delete', 'End', 'PageDown']]
      .forEach((row, line) => row.forEach((code, index) => add(code, 15.25 + index, [0, 1.5, 2.5][line])));
    add('ArrowUp', 16.25, 4.5);
    add('ArrowLeft', 15.25, 5.5); add('ArrowDown', 16.25, 5.5); add('ArrowRight', 17.25, 5.5);
    if (size === 'full') {
      ['NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract'].forEach((code, index) => add(code, 18.5 + index, 1.5));
      ['Numpad7', 'Numpad8', 'Numpad9'].forEach((code, index) => add(code, 18.5 + index, 2.5));
      add('NumpadAdd', 21.5, 2.5, 1, 2);
      ['Numpad4', 'Numpad5', 'Numpad6'].forEach((code, index) => add(code, 18.5 + index, 3.5));
      ['Numpad1', 'Numpad2', 'Numpad3'].forEach((code, index) => add(code, 18.5 + index, 4.5));
      add('NumpadEnter', 21.5, 4.5, 1, 2);
      add('Numpad0', 18.5, 5.5, 2); add('NumpadDecimal', 20.5, 5.5);
    }
    return { keys, width: size === 'full' ? 22.5 : 18.25, height: 6.5 };
  }

  // Most of Europe (and Türkiye) uses ISO boards, with an extra key beside the left Shift.
  const ISO_LANGUAGES = ['tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'sv', 'nb', 'nn', 'no', 'da', 'fi', 'is', 'pl', 'cs', 'sk', 'hu', 'ro',
    'el', 'ru', 'uk', 'be', 'bg', 'hr', 'sl', 'sr', 'bs', 'mk', 'sq', 'et', 'lv', 'lt', 'ca', 'eu', 'gl', 'en-GB', 'en-IE'];
  function defaultForm(language = '') {
    const tag = String(language);
    return ISO_LANGUAGES.some((prefix) => tag === prefix || tag.startsWith(`${prefix}-`) || (prefix.includes('-') && tag.toLowerCase() === prefix.toLowerCase())) ? 'iso' : 'ansi';
  }

  // The label a key gets from what it typed: one visible character, shown upper case.
  function keyLabel(key, locale) {
    if (typeof key !== 'string' || [...key].length !== 1 || !key.trim()) return '';
    let upper;
    try { upper = key.toLocaleUpperCase(locale || undefined); } catch { upper = key.toUpperCase(); }
    // ß would become SS: a key cap shows one character.
    return [...upper].length === 1 ? upper : key;
  }

  const median = (values) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  // Key repeat from the delays before the first repeat and the gaps between repeats.
  function repeatStats(delays, intervals) {
    const gap = median(intervals.filter((value) => value > 0 && value < 1000));
    return { delay: median(delays.filter((value) => value > 0 && value < 3000)), rate: gap ? 1000 / gap : 0 };
  }

  window.ToolkitKeyboardTest = Object.freeze({ layout, defaultForm, keyLabel, repeatStats });

  /* Page */

  const field = (id) => document.getElementById(id);
  const area = field('kbArea');
  const board = field('kbBoard');
  const hintEl = field('kbHint');
  const formEl = field('kbForm');
  const sizeEl = field('kbSize');
  const thresholdEl = field('kbThreshold');
  const resetBtn = field('kbReset');
  const testedEl = field('kbTested');
  const testedSub = field('kbTestedSub');
  const heldEl = field('kbHeld');
  const heldSub = field('kbHeldSub');
  const repeatEl = field('kbRepeat');
  const repeatSub = field('kbRepeatSub');
  const otherWrap = field('kbOtherWrap');
  const otherList = field('kbOther');
  const alertEl = field('kbAlert');
  const announceEl = field('kbAnnounce');
  const logWrap = field('kbLogWrap');
  const logBody = field('kbLog');
  const clearBtn = field('kbClear');
  if (!area || !board) return;

  const lang = () => document.documentElement.lang || 'en';
  const number = (value, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(value);
  const ms = (value) => `${number(value, value < 10 ? 1 : 0)} ms`;
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const system = /mac|iphone|ipad/i.test(platform) ? 'mac' : /win/i.test(platform) ? 'windows' : 'other';

  let state;
  let learned = new Map();
  let current = null;
  let lastEscape = -Infinity;

  function freshState() {
    return { keys: new Map(), down: new Map(), tested: new Set(), most: 0, delays: [], intervals: [], lastRepeat: new Map() };
  }

  function labelOf(code) {
    return learned.get(code) || current?.keys.find((key) => key.code === code)?.label || code || '?';
  }

  function build() {
    current = layout(formEl.value, sizeEl.value, system);
    board.style.setProperty('--kb-cols', String(current.width * 4));
    board.style.setProperty('--kb-rows', String(current.height * 4));
    board.style.setProperty('--kb-ratio', `${current.width} / ${current.height}`);
    board.replaceChildren(...current.keys.map((key) => {
      const element = document.createElement('div');
      element.className = 'kb-key';
      element.dataset.code = key.code;
      element.style.gridColumn = `${Math.round(key.x * 4) + 1} / span ${Math.round(key.w * 4)}`;
      element.style.gridRow = `${Math.round(key.y * 4) + 1} / span ${Math.round(key.h * 4)}`;
      const label = document.createElement('span');
      label.textContent = labelOf(key.code);
      // Names longer than a letter use a smaller type so they fit a one-unit key.
      if (label.textContent.length > 3 && key.w < 1.5) element.classList.add('kb-key--small');
      element.append(label);
      if (state.tested.has(key.code)) element.classList.add('kb-key--done');
      if (state.down.has(key.code)) element.classList.add('kb-key--on');
      if (state.keys.get(key.code)?.fast) element.classList.add('kb-key--fault');
      return element;
    }));
    renderOther();
    renderTested();
  }

  function keyElement(code) {
    return board.querySelector(`[data-code="${CSS.escape(code)}"]`);
  }

  function renderTested() {
    const codes = new Set(current.keys.map((key) => key.code));
    const done = [...state.tested].filter((code) => codes.has(code)).length;
    testedEl.textContent = `${number(done)} / ${number(codes.size)}`;
    testedSub.textContent = done === codes.size ? t('Every key tested') : '';
  }

  function renderHeld() {
    heldEl.textContent = number(state.most);
    heldSub.textContent = `${t('Held now')}: ${number(state.down.size)}`;
  }

  function renderRepeat() {
    const { delay, rate } = repeatStats(state.delays, state.intervals);
    if (!delay && !rate) return;
    repeatEl.textContent = rate ? `${number(rate, 1)} ${t('per second')}` : '-';
    repeatSub.textContent = delay ? `${t('Delay')}: ${ms(delay)}` : '';
  }

  function renderOther() {
    const codes = new Set(current.keys.map((key) => key.code));
    const others = [...state.tested].filter((code) => !codes.has(code));
    otherWrap.hidden = others.length === 0;
    otherList.replaceChildren(...others.map((code) => {
      const item = document.createElement('li');
      item.className = 'kb-chip';
      item.textContent = labelOf(code) === code ? code : `${labelOf(code)} (${code})`;
      if (state.down.has(code)) item.classList.add('kb-chip--on');
      return item;
    }));
  }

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

  const describe = (code) => (labelOf(code) === code ? code : `${labelOf(code)} (${code})`);

  function stats(code) {
    if (!state.keys.has(code)) state.keys.set(code, { presses: 0, fast: 0, lastUp: -Infinity, downAt: 0 });
    return state.keys.get(code);
  }

  function setOn(code, on) {
    const element = keyElement(code);
    if (element) {
      element.classList.toggle('kb-key--on', on);
      element.classList.add('kb-key--done');
    } else {
      renderOther();
    }
  }

  function learn(event, code) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || code.startsWith('Numpad')) return;
    const label = keyLabel(event.key, navigator.language);
    if (!label || learned.get(code) === label) return;
    learned.set(code, label);
    const element = keyElement(code);
    if (element) element.firstChild.textContent = label;
  }

  function press(event) {
    const now = event.timeStamp || performance.now();
    const code = event.code || `Key ${event.key}`;
    if (event.repeat) {
      const previous = state.lastRepeat.get(code);
      const info = state.keys.get(code);
      if (previous === undefined && info) state.delays.push(now - info.downAt);
      else if (previous !== undefined) state.intervals.push(now - previous);
      if (state.intervals.length > 200) state.intervals.shift();
      state.lastRepeat.set(code, now);
      renderRepeat();
      return;
    }
    // An ISO-only key on the ANSI diagram: the keyboard is ISO.
    if (code === 'IntlBackslash' && formEl.value === 'ansi') {
      formEl.value = 'iso';
      state.tested.add(code);
      build();
      announceEl.textContent = t('Switched to the ISO layout: this keyboard has a key beside the left Shift.');
    }
    learn(event, code);
    const info = stats(code);
    const gap = now - info.lastUp;
    info.presses += 1;
    info.downAt = now;
    state.lastRepeat.delete(code);
    state.down.set(code, now);
    state.most = Math.max(state.most, state.down.size);
    const firstTime = !state.tested.has(code);
    state.tested.add(code);
    let interval = '';
    if (Number.isFinite(gap)) {
      interval = ms(gap);
      if (gap < Number(thresholdEl.value)) {
        info.fast += 1;
        keyElement(code)?.classList.add('kb-key--fault');
        alertEl.textContent = `${t('Possible key chatter')}: ${describe(code)}, ${ms(gap)}`;
        alertEl.hidden = false;
        log(`${t('Too fast')}: ${describe(code)}`, ms(gap));
      }
    }
    setOn(code, true);
    log(`${t('Pressed')}: ${describe(code)}`, interval);
    renderHeld();
    renderTested();
    if (firstTime) announceEl.textContent = `${describe(code)} · ${testedEl.textContent}`;
  }

  function release(event) {
    const now = event.timeStamp || performance.now();
    const code = event.code || `Key ${event.key}`;
    const info = stats(code);
    if (!state.down.has(code)) {
      // Some keys (Print Screen on Windows) send only a release.
      state.tested.add(code);
      info.presses += 1;
      info.lastUp = now;
      setOn(code, false);
      log(`${t('Released')}: ${describe(code)}`, t('no press seen'));
      renderTested();
      return;
    }
    const held = now - state.down.get(code);
    state.down.delete(code);
    info.lastUp = now;
    state.lastRepeat.delete(code);
    setOn(code, false);
    log(`${t('Released')}: ${describe(code)}`, `${ms(held)} ${t('held')}`);
    // On a Mac other keys send no release while ⌘ is held: let them all go.
    if (code.startsWith('Meta')) releaseAll(now);
    renderHeld();
  }

  function releaseAll(now = performance.now()) {
    for (const code of state.down.keys()) {
      stats(code).lastUp = now;
      keyElement(code)?.classList.remove('kb-key--on');
    }
    state.down.clear();
    state.lastRepeat.clear();
    renderOther();
    renderHeld();
  }

  area.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    // Esc twice in a row leaves the test area; one Esc is tested like any key.
    if (event.code === 'Escape' && !event.repeat) {
      const now = event.timeStamp || performance.now();
      if (now - lastEscape < 600) {
        lastEscape = -Infinity;
        releaseAll();
        formEl.focus();
        announceEl.textContent = t('Left the test area.');
        return;
      }
      lastEscape = now;
    }
    event.preventDefault();
    press(event);
  });
  area.addEventListener('keyup', (event) => {
    if (event.isComposing) return;
    event.preventDefault();
    release(event);
  });
  area.addEventListener('focus', () => {
    area.classList.add('kb-area--active');
    hintEl.classList.add('kb-hint--active');
    hintEl.textContent = t('Listening. Press every key, and hold several at once to test rollover. Press Esc twice to leave.');
  });
  area.addEventListener('blur', () => {
    area.classList.remove('kb-area--active');
    hintEl.classList.remove('kb-hint--active');
    hintEl.textContent = t('Click here or move to this area with Tab, then press every key.');
    // Releases are not seen while the area is not focused.
    releaseAll();
  });
  area.addEventListener('mousedown', () => area.focus());

  formEl.addEventListener('change', build);
  sizeEl.addEventListener('change', build);
  thresholdEl.addEventListener('change', () => {
    announceEl.textContent = `${t('Too fast')}: < ${thresholdEl.value} ms`;
  });

  resetBtn.addEventListener('click', () => {
    state = freshState();
    alertEl.hidden = true;
    logBody.replaceChildren();
    logWrap.hidden = true;
    clearBtn.disabled = true;
    heldEl.textContent = '0';
    heldSub.textContent = '';
    repeatEl.textContent = '-';
    repeatSub.textContent = '';
    build();
    announceEl.textContent = t('Test reset.');
  });
  clearBtn.addEventListener('click', () => {
    logBody.replaceChildren();
    logWrap.hidden = true;
    clearBtn.disabled = true;
    area.focus();
  });

  state = freshState();
  formEl.value = defaultForm(navigator.language);
  build();
  // Chromium can tell what each key types before it is pressed.
  navigator.keyboard?.getLayoutMap?.().then((map) => {
    map.forEach((key, code) => {
      if (code.startsWith('Numpad') || learned.has(code)) return;
      const label = keyLabel(key, navigator.language);
      if (label) learned.set(code, label);
    });
    build();
  }).catch(() => {});
}());
