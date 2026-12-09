/* Toolkit: assets/js/tools/keyboard-event.js
   Shows what a browser reports for each key press: key, code, the legacy
   keyCode and which, location, modifiers, repeat and IME composition, plus a
   condition to paste into a keydown handler. Events are read on a capture
   field and kept from the page's own shortcuts while it has focus. */
(function initKeyboardEvent() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  const LOCATIONS = ['Standard', 'Left', 'Right', 'Numpad'];
  const MODIFIERS = [['ctrlKey', 'Ctrl'], ['shiftKey', 'Shift'], ['altKey', 'Alt'], ['metaKey', 'Meta']];
  const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS']);

  const quote = (value) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

  // A condition for a keydown handler. By key it follows the layout (what the
  // key types); by code it names the physical key, whatever the layout.
  function condition(event, by = 'key') {
    const parts = [];
    const own = MODIFIER_KEYS.has(event.key);
    for (const [property, name] of MODIFIERS) {
      // Shift is left out when matching a printed character by key: it is already in the character.
      if (!event[property] || (own && event.key === name.replace('Ctrl', 'Control'))) continue;
      if (by === 'key' && property === 'shiftKey' && event.key.length === 1) continue;
      parts.push(`event.${property}`);
    }
    parts.push(by === 'code' ? `event.code === ${quote(event.code)}` : `event.key === ${quote(event.key)}`);
    return parts.join(' && ');
  }

  // The key as a reader sees it: named keys stay, a space is shown as Space.
  const shown = (key) => (key === ' ' ? 'Space' : key === '' ? '(none)' : key);

  /* Page */

  const field = (id) => document.getElementById(id);
  const captureEl = field('keCapture');
  const preventEl = field('kePrevent');
  const keyupEl = field('keKeyup');
  const matchEl = field('keMatch');
  const bigKey = field('keKey');
  const bigCode = field('keCode');
  const detailsEl = field('keDetails');
  const modsEl = field('keMods');
  const checkEl = field('keCheck');
  const copyBtn = field('keCopy');
  const logBody = field('keLog');
  const clearBtn = field('keClear');
  const announceEl = field('keAnnounce');

  window.ToolkitKeyboardEvent = Object.freeze({ condition, shown, LOCATIONS });
  if (!captureEl || !logBody) return;

  let last = null;

  function snapshot(event) {
    return {
      type: event.type, key: event.key, code: event.code, keyCode: event.keyCode, which: event.which, location: event.location,
      ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey, repeat: event.repeat,
      isComposing: event.isComposing, capsLock: event.getModifierState?.('CapsLock') ?? false, numLock: event.getModifierState?.('NumLock') ?? false
    };
  }

  function showDetails(record) {
    bigKey.textContent = shown(record.key);
    bigCode.textContent = record.code || t('(none)');
    const rows = [
      ['event.key', JSON.stringify(record.key)], ['event.code', JSON.stringify(record.code)],
      ['event.keyCode', String(record.keyCode)], ['event.which', String(record.which)],
      ['event.location', `${record.location} (${t(LOCATIONS[record.location] || 'Standard')})`],
      ['event.repeat', String(record.repeat)], ['event.isComposing', String(record.isComposing)],
      ['Caps Lock', t(record.capsLock ? 'On' : 'Off')], ['Num Lock', t(record.numLock ? 'On' : 'Off')]
    ];
    detailsEl.replaceChildren(...rows.flatMap(([name, value]) => {
      const term = document.createElement('dt');
      term.textContent = name;
      const description = document.createElement('dd');
      description.textContent = value;
      return [term, description];
    }));
    for (const item of modsEl.querySelectorAll('[data-mod]')) item.classList.toggle('ke-mod--on', Boolean(record[item.dataset.mod]));
    checkEl.value = condition(record, matchEl.value);
    copyBtn.disabled = false;
    announceEl.textContent = `${shown(record.key)}, ${record.code}`;
  }

  function log(record) {
    const row = document.createElement('tr');
    const mods = MODIFIERS.filter(([property]) => record[property]).map(([, name]) => name).join('+');
    for (const value of [record.type, shown(record.key), record.code, String(record.keyCode), mods, record.repeat ? t('yes') : '']) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    logBody.prepend(row);
    while (logBody.rows.length > 30) logBody.deleteRow(-1);
    clearBtn.disabled = false;
  }

  function handle(event) {
    // Keep the page's shortcuts (Ctrl+K, ?, Ctrl+Enter) out while keys are being inspected.
    event.stopPropagation();
    if (event.type === 'keyup' && !keyupEl.checked) return;
    const record = snapshot(event);
    if (event.type === 'keydown') {
      last = record;
      showDetails(record);
    }
    log(record);
    // Tab always moves focus on, so the field cannot trap the keyboard.
    if (preventEl.checked && event.key !== 'Tab' && !event.isComposing) event.preventDefault();
  }

  captureEl.addEventListener('keydown', handle);
  captureEl.addEventListener('keyup', handle);
  // The field only collects keys: what they type is cleared once any composition ends.
  captureEl.addEventListener('input', (event) => { if (!event.isComposing) captureEl.value = ''; });
  captureEl.addEventListener('compositionend', () => { captureEl.value = ''; });
  matchEl.addEventListener('change', () => { if (last) checkEl.value = condition(last, matchEl.value); });
  copyBtn.addEventListener('click', () => { if (checkEl.value) copyToClipboard(checkEl.value, 'Condition'); });
  clearBtn.addEventListener('click', () => {
    logBody.replaceChildren();
    clearBtn.disabled = true;
    captureEl.focus();
  });
}());
