/* Toolkit: assets/js/tools/slug.js
   A URL slug from any title. Accents go (é to e), letters with no accent
   to strip are spelled out (ß to ss, ø to o, æ to ae), Cyrillic and Greek
   are transliterated, and other scripts (Arabic, Hebrew, Chinese, Japanese,
   Korean, Devanagari...) keep their letters, which URLs allow. */
(function initSlug() {
  'use strict';

  const inputEl = document.getElementById('slug-input');
  const outputEl = document.getElementById('slug-output');
  if (!inputEl) return;

  const LATIN = { ß: 'ss', ẞ: 'ss', ł: 'l', ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ð: 'd', þ: 'th', ħ: 'h', ı: 'i', ŀ: 'l', ŧ: 't', ŋ: 'ng', ĸ: 'k', ſ: 's' };
  // Common scientific / passport-style romanisation.
  const CYRILLIC = { а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', ђ: 'dj', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z', ѕ: 'dz', и: 'i', і: 'i', ї: 'yi', й: 'y', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ў: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', џ: 'dz', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const GREEK = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
  const TABLE = { ...LATIN, ...CYRILLIC, ...GREEK };

  function generateSlug(text) {
    const sep = (document.querySelector('input[name="slug-sep"]:checked') || {}).value || '-';
    const keepNumbers = document.getElementById('slug-numbers').checked;
    // Turkish İ lower-cases to "i" plus a dot above, which the accent step removes.
    const lower = text.normalize('NFC').toLocaleLowerCase('en-US');
    // Spelled out before accents go (й is y, not i) and again after (έ is ε, then e).
    const spell = (value) => [...value].map((character) => (Object.hasOwn(TABLE, character) ? TABLE[character] : character)).join('');
    const spelled = spell(lower);
    // Accents on Latin, Greek and Cyrillic letters go; marks that are part of a
    // letter in scripts such as Devanagari or Thai stay.
    let base = '';
    let bare = '';
    for (const character of spelled.normalize('NFD')) {
      if (/\p{M}/u.test(character)) {
        if (!/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(base)) bare += character;
      } else {
        base = character;
        bare += character;
      }
    }
    bare = spell(bare.normalize('NFC'));
    const words = bare.match(keepNumbers ? /[\p{L}\p{M}\p{Nd}]+/gu : /[\p{L}\p{M}]+/gu) || [];
    return words.join(sep);
  }

  inputEl.addEventListener('input', () => { outputEl.value = generateSlug(inputEl.value); });
  const copyBtn = document.getElementById('slug-copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', () => copyToClipboard(outputEl.value, 'Slug'));
}());
