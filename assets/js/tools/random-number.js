/* Toolkit: assets/js/tools/random-number.js
   Random whole or decimal numbers between a minimum and a maximum, from the
   browser's cryptographic generator. A decimal with d places is a whole
   number of 10^-d steps, so every value in the range is equally likely. */
(function initRandomNumber() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const generateBtn = field('rn-generate-btn');
  const copyBtn = field('rn-copy-btn');
  const outputEl = field('rn-output');
  if (!generateBtn) return;

  const MAX_COUNT = 1000;

  // An empty field means its default; anything else must be a finite number.
  function numberOf(id, fallback) {
    const text = field(id).value.trim();
    if (!text) return fallback;
    const value = Number(text);
    return Number.isFinite(value) ? value : NaN;
  }

  /* The whole numbers from low to high (inclusive) that the draw can return,
     in units of 10^-places. Returns null when none fit, or a reason string. */
  function steps(min, max, places) {
    const scale = 10 ** places;
    // Round away floating point noise (0.1 * 10 = 1.0000000000000002) before ceil/floor.
    const low = Math.ceil(Number((min * scale).toPrecision(15)));
    const high = Math.floor(Number((max * scale).toPrecision(15)));
    if (low > high) return { error: places ? 'No number with these decimal places lies between the minimum and maximum.' : 'No whole number lies between the minimum and maximum.' };
    const size = high - low + 1;
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || !Number.isSafeInteger(size)) return { error: 'The range is too large: keep it under 9,007,199,254,740,991 steps.' };
    return { low, high, size, scale };
  }

  generateBtn.addEventListener('click', () => {
    outputEl.value = '';
    const min = numberOf('rn-min', 1);
    const max = numberOf('rn-max', 100);
    if (Number.isNaN(min) || Number.isNaN(max)) { showToast('Enter numbers for the minimum and maximum.', 'error'); return; }
    if (min > max) { showToast('Min must be ≤ Max', 'error'); return; }

    const typed = Number.parseInt(field('rn-count').value, 10);
    const count = Math.min(MAX_COUNT, Math.max(1, Number.isNaN(typed) ? 10 : typed));
    if (String(count) !== field('rn-count').value.trim()) field('rn-count').value = String(count);

    const decimal = document.querySelector('input[name="rn-type"]:checked')?.value === 'decimal';
    const chosenPlaces = Number.parseInt(field('rn-decimals').value, 10);
    const places = decimal ? (Number.isNaN(chosenPlaces) ? 2 : chosenPlaces) : 0;
    const unique = field('rn-unique').checked;

    const range = steps(min, max, places);
    if (range.error) { showToast(range.error, 'error'); return; }
    if (unique && range.size < count) {
      showToast('The range holds fewer values than the count, so they cannot all be different.', 'error');
      return;
    }

    const results = [];
    const seen = new Set();
    while (results.length < count) {
      const whole = range.low + secureRandInt(range.size);
      if (unique) {
        if (seen.has(whole)) continue;
        seen.add(whole);
      }
      results.push(places ? (whole / range.scale).toFixed(places) : String(whole));
    }

    outputEl.value = results.join('\n');
    showToast(`Generated ${results.length} number(s)`);
  });

  copyBtn?.addEventListener('click', () => copyToClipboard(outputEl.value, 'Numbers'));
}());
