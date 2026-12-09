/* Toolkit: assets/js/tools/string-escape.js
   Escape text for a string literal in JSON, JavaScript, Python, Java or C#,
   for a quoted SQL string or for a regular expression, and turn escaped text
   back into plain text. Each format follows its language's own rules: Java
   reads \uXXXX before it reads the code, so control characters use octal
   escapes there; unescaping reports the line and column of an escape the
   language does not have. */
(function initStringEscape() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  class EscapeError extends Error {}

  const NAMES = { json: 'JSON', javascript: 'JavaScript', python: 'Python', java: 'Java', csharp: 'C#', sql: 'SQL', regex: 'regular expressions' };
  const hex = (code, width) => code.toString(16).toUpperCase().padStart(width, '0');
  const utf16 = (char) => [...Array(char.length).keys()].map((index) => `\\u${hex(char.charCodeAt(index), 4)}`).join('');

  /* Escaping: each function gets one code point and the next character. */

  const ESCAPERS = {
    json(char, next, ascii) {
      const named = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[char];
      if (named) return named;
      const code = char.codePointAt(0);
      if (code < 0x20) return `\\u${hex(code, 4)}`;
      if (char.length === 1 && code >= 0xd800 && code <= 0xdfff) return `\\u${hex(code, 4)}`;
      if (ascii && code > 0x7e) return utf16(char);
      return char;
    },
    javascript(char, next, ascii) {
      const named = { '"': '\\"', "'": "\\'", '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v' }[char];
      if (named) return named;
      const code = char.codePointAt(0);
      // \0 followed by a digit would read as an octal escape.
      if (code === 0) return /[0-9]/.test(next) ? '\\x00' : '\\0';
      if (code < 0x20 || code === 0x7f) return `\\x${hex(code, 2)}`;
      if (code === 0x2028 || code === 0x2029) return `\\u${hex(code, 4)}`;
      if (ascii && code > 0x7e) return code > 0xffff ? `\\u{${hex(code, 0)}}` : `\\u${hex(code, 4)}`;
      return char;
    },
    python(char, next, ascii) {
      const named = { '"': '\\"', "'": "\\'", '\\': '\\\\', '\x07': '\\a', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v' }[char];
      if (named) return named;
      const code = char.codePointAt(0);
      if (code < 0x20 || code === 0x7f) return `\\x${hex(code, 2).toLowerCase()}`;
      if (ascii && code > 0x7e) {
        if (code <= 0xff) return `\\x${hex(code, 2).toLowerCase()}`;
        return code <= 0xffff ? `\\u${hex(code, 4).toLowerCase()}` : `\\U${hex(code, 8).toLowerCase()}`;
      }
      return char;
    },
    java(char, next, ascii) {
      const named = { '"': '\\"', "'": "\\'", '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[char];
      if (named) return named;
      const code = char.codePointAt(0);
      // Java turns \u000A into a line break before it reads the string, so control characters use octal.
      if (code < 0x20 || code === 0x7f) return `\\${code.toString(8).padStart(3, '0')}`;
      if (ascii && code > 0x7e) return utf16(char);
      return char;
    },
    csharp(char, next, ascii) {
      const named = { '"': '\\"', "'": "\\'", '\\': '\\\\', '\0': '\\0', '\x07': '\\a', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v' }[char];
      if (named) return named;
      const code = char.codePointAt(0);
      // C# also ends a line at U+0085, U+2028 and U+2029, so they cannot stand in a string.
      if (code < 0x20 || code === 0x7f || code === 0x85 || code === 0x2028 || code === 0x2029) return `\\u${hex(code, 4)}`;
      if (ascii && code > 0x7e) return code > 0xffff ? `\\U${hex(code, 8)}` : `\\u${hex(code, 4)}`;
      return char;
    },
    sql: (char) => (char === "'" ? "''" : char),
    // The syntax characters and /: the escapes a pattern with the u or v flag also accepts.
    regex: (char) => (/[\\^$.*+?()[\]{}|/]/.test(char) ? `\\${char}` : char)
  };

  function escape(text, format, ascii = false) {
    const chars = [...text];
    let count = 0;
    const out = chars.map((char, index) => {
      const value = ESCAPERS[format](char, chars[index + 1] || '', ascii);
      if (value !== char) count += 1;
      return value;
    }).join('');
    return { text: out, count };
  }

  /* Unescaping: each reader gets the text after a backslash and returns [value, length]. */

  const HEX = /^[0-9a-fA-F]+$/;
  function codePoint(digits, sequence, name) {
    const code = parseInt(digits, 16);
    if (code > 0x10ffff) throw new EscapeError(`${sequence} is beyond the last Unicode code point.`);
    return String.fromCodePoint(code);
  }
  function fixedHex(rest, letter, count, name) {
    const digits = rest.slice(1, 1 + count);
    if (digits.length !== count || !HEX.test(digits)) throw new EscapeError(`\\${letter} needs ${count} hex digits in ${name}.`);
    return [codePoint(digits, `\\${letter}${digits}`), 1 + count];
  }
  const LINE_BREAK = /^(\r\n|[\n\r\u2028\u2029])/;

  const READERS = {
    json(rest) {
      const char = rest[0];
      const named = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[char];
      if (named !== undefined) return [named, 1];
      if (char === 'u') {
        const digits = rest.slice(1, 5);
        if (digits.length !== 4 || !HEX.test(digits)) throw new EscapeError('\\u needs 4 hex digits in JSON.');
        return [String.fromCharCode(parseInt(digits, 16)), 5];
      }
      throw new EscapeError(`\\${char} is not a valid escape in JSON.`);
    },
    javascript(rest) {
      const char = rest[0];
      const named = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }[char];
      if (named !== undefined) return [named, 1];
      const lineBreak = LINE_BREAK.exec(rest);
      if (lineBreak) return ['', lineBreak[0].length];
      if (char === '0' && !/^[0-9]/.test(rest.slice(1))) return ['\0', 1];
      const octal = /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(rest);
      if (octal) return [String.fromCharCode(parseInt(octal[0], 8)), octal[0].length];
      if (char === 'x') return fixedHex(rest, 'x', 2, 'JavaScript');
      if (char === 'u') {
        if (rest[1] === '{') {
          const close = rest.indexOf('}');
          const digits = close === -1 ? '' : rest.slice(2, close);
          if (!digits || !HEX.test(digits)) throw new EscapeError('\\u{...} needs hex digits between the braces.');
          return [codePoint(digits, `\\u{${digits}}`), close + 1];
        }
        const digits = rest.slice(1, 5);
        if (digits.length !== 4 || !HEX.test(digits)) throw new EscapeError('\\u needs 4 hex digits in JavaScript.');
        return [String.fromCharCode(parseInt(digits, 16)), 5];
      }
      return [String.fromCodePoint(rest.codePointAt(0)), String.fromCodePoint(rest.codePointAt(0)).length];
    },
    python(rest) {
      const char = rest[0];
      const named = { '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }[char];
      if (named !== undefined) return [named, 1];
      const lineBreak = LINE_BREAK.exec(rest);
      if (lineBreak && lineBreak[0] !== '\u2028' && lineBreak[0] !== '\u2029') return ['', lineBreak[0].length];
      const octal = /^[0-7]{1,3}/.exec(rest);
      if (octal) return [String.fromCharCode(parseInt(octal[0], 8)), octal[0].length];
      if (char === 'x') return fixedHex(rest, 'x', 2, 'Python');
      if (char === 'u') return fixedHex(rest, 'u', 4, 'Python');
      if (char === 'U') return fixedHex(rest, 'U', 8, 'Python');
      if (char === 'N') throw new EscapeError('\\N{...} character names are not supported.');
      // Python keeps an unknown escape as it is, backslash included.
      return [`\\${String.fromCodePoint(rest.codePointAt(0))}`, String.fromCodePoint(rest.codePointAt(0)).length];
    },
    java(rest) {
      const char = rest[0];
      const named = { '\\': '\\', "'": "'", '"': '"', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', s: ' ' }[char];
      if (named !== undefined) return [named, 1];
      const lineBreak = /^(\r\n|[\n\r])/.exec(rest);
      if (lineBreak) return ['', lineBreak[0].length];
      const octal = /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(rest);
      if (octal) return [String.fromCharCode(parseInt(octal[0], 8)), octal[0].length];
      if (char === 'u') {
        // Java allows any number of u's: \uuu0041.
        const us = /^u+/.exec(rest)[0].length;
        const digits = rest.slice(us, us + 4);
        if (digits.length !== 4 || !HEX.test(digits)) throw new EscapeError('\\u needs 4 hex digits in Java.');
        return [String.fromCharCode(parseInt(digits, 16)), us + 4];
      }
      throw new EscapeError(`\\${char} is not a valid escape in Java.`);
    },
    csharp(rest) {
      const char = rest[0];
      const named = { '\\': '\\', "'": "'", '"': '"', 0: '\0', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', e: '\x1b' }[char];
      if (named !== undefined) return [named, 1];
      if (char === 'u') return fixedHex(rest, 'u', 4, 'C#');
      if (char === 'U') return fixedHex(rest, 'U', 8, 'C#');
      if (char === 'x') {
        const digits = /^[0-9a-fA-F]{1,4}/.exec(rest.slice(1));
        if (!digits) throw new EscapeError('\\x needs 1 to 4 hex digits in C#.');
        return [String.fromCharCode(parseInt(digits[0], 16)), 1 + digits[0].length];
      }
      throw new EscapeError(`\\${char} is not a valid escape in C#.`);
    },
    regex(rest) {
      const char = rest[0];
      const named = { n: '\n', r: '\r', t: '\t', f: '\f', v: '\v' }[char];
      if (named !== undefined) return [named, 1];
      if (char === '0' && !/^[0-9]/.test(rest.slice(1))) return ['\0', 1];
      if (char === 'x') return fixedHex(rest, 'x', 2, 'regular expressions');
      if (char === 'u') {
        if (rest[1] === '{') {
          const close = rest.indexOf('}');
          const digits = close === -1 ? '' : rest.slice(2, close);
          if (!digits || !HEX.test(digits)) throw new EscapeError('\\u{...} needs hex digits between the braces.');
          return [codePoint(digits, `\\u{${digits}}`), close + 1];
        }
        return fixedHex(rest, 'u', 4, 'regular expressions');
      }
      if (/[0-9A-Za-z]/.test(char)) throw new EscapeError(`\\${char} is a pattern, not an escaped character.`);
      return [String.fromCodePoint(rest.codePointAt(0)), String.fromCodePoint(rest.codePointAt(0)).length];
    }
  };

  function position(text, index) {
    const before = text.slice(0, index).split('\n');
    return `Line ${before.length}, column ${before[before.length - 1].length + 1}`;
  }

  function unescape(text, format) {
    if (format === 'sql') {
      let count = 0;
      const out = text.replace(/''/g, () => { count += 1; return "'"; });
      return { text: out, count };
    }
    let out = '';
    let count = 0;
    let index = 0;
    while (index < text.length) {
      const slash = text.indexOf('\\', index);
      if (slash === -1) { out += text.slice(index); break; }
      out += text.slice(index, slash);
      if (slash + 1 >= text.length) throw new EscapeError(`${position(text, slash)}: The text ends with a lone backslash.`);
      try {
        const [value, length] = READERS[format](text.slice(slash + 1));
        out += value;
        index = slash + 1 + length;
        count += 1;
      } catch (error) {
        if (!(error instanceof EscapeError)) throw error;
        throw new EscapeError(`${position(text, slash)}: ${error.message}`);
      }
    }
    return { text: out, count };
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const modeEl = field('seMode');
  const formatEl = field('seFormat');
  const asciiEl = field('seAscii');
  const inputEl = field('seInput');
  const outputEl = field('seOutput');
  const errorEl = field('seError');
  const statsEl = field('seStats');
  const copyBtn = field('seCopy');

  window.ToolkitStringEscape = Object.freeze({ escape, unescape, NAMES });
  if (!inputEl || !outputEl) return;

  function render() {
    errorEl.hidden = true;
    statsEl.textContent = '';
    const escaping = modeEl.value === 'escape';
    // Only the string literal formats have escapes for characters beyond ASCII.
    asciiEl.disabled = !escaping || formatEl.value === 'sql' || formatEl.value === 'regex';
    if (!inputEl.value) { outputEl.value = ''; return; }
    try {
      const result = escaping
        ? escape(inputEl.value, formatEl.value, asciiEl.value === 'escape')
        : unescape(inputEl.value, formatEl.value);
      outputEl.value = result.text;
      const label = escaping ? (result.count === 1 ? '1 character escaped' : `${result.count} characters escaped`)
        : (result.count === 1 ? '1 escape decoded' : `${result.count} escapes decoded`);
      statsEl.textContent = t(label);
    } catch (error) {
      if (!(error instanceof EscapeError)) throw error;
      outputEl.value = '';
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  }

  let timer = 0;
  inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  for (const select of [modeEl, formatEl, asciiEl]) select.addEventListener('change', render);
  copyBtn.addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, 'Result');
    else showToast(t('Nothing to copy.'), 'error');
  });
  render();
}());
