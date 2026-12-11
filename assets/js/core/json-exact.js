/* Toolkit: assets/js/core/json-exact.js
   JSON read and written back without changes the reader did not ask for.
   JSON.parse turns 12345678901234567890 into 12345678901234567000 and 1.0
   into 1, and a JavaScript object moves keys such as "2" in front of the
   others. Here numbers keep the digits they were written with and objects
   keep their keys in order (repeated keys too). JSON.parse still checks the
   text first, so an error reads the same as before.

   A parsed value is a node:
     { type: 'object', entries: [[key, node], ...] }
     { type: 'array', items: [node, ...] }
     { type: 'number', raw: '1.0' }
     { type: 'string', value }   { type: 'boolean', value }   { type: 'null' } */
(function initJsonExact(root) {
  'use strict';

  const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

  function parse(text) {
    JSON.parse(text);
    let at = 0;
    const space = () => { while (at < text.length && (text[at] === ' ' || text[at] === '\t' || text[at] === '\n' || text[at] === '\r')) at += 1; };
    const string = () => {
      const start = at;
      at += 1;
      while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1;
      at += 1;
      return JSON.parse(text.slice(start, at));
    };
    function value() {
      space();
      const character = text[at];
      if (character === '{') {
        at += 1;
        const entries = [];
        space();
        if (text[at] === '}') { at += 1; return { type: 'object', entries }; }
        for (;;) {
          space();
          const key = string();
          space();
          at += 1; // :
          entries.push([key, value()]);
          space();
          if (text[at++] === '}') return { type: 'object', entries };
        }
      }
      if (character === '[') {
        at += 1;
        const items = [];
        space();
        if (text[at] === ']') { at += 1; return { type: 'array', items }; }
        for (;;) {
          items.push(value());
          space();
          if (text[at++] === ']') return { type: 'array', items };
        }
      }
      if (character === '"') return { type: 'string', value: string() };
      if (character === 't') { at += 4; return { type: 'boolean', value: true }; }
      if (character === 'f') { at += 5; return { type: 'boolean', value: false }; }
      if (character === 'n') { at += 4; return { type: 'null' }; }
      NUMBER.lastIndex = at;
      const raw = NUMBER.exec(text)[0];
      at += raw.length;
      return { type: 'number', raw };
    }
    return value();
  }

  // Like JSON.stringify(value, null, space): a number up to 10 or a string.
  function stringify(node, space = '') {
    const gap = typeof space === 'number' ? ' '.repeat(Math.max(0, Math.min(10, Math.floor(space)))) : String(space).slice(0, 10);
    function write(item, indent) {
      switch (item.type) {
        case 'string': return JSON.stringify(item.value);
        case 'number': return item.raw;
        case 'boolean': return String(item.value);
        case 'null': return 'null';
        default: {
          const array = item.type === 'array';
          const parts = array ? item.items : item.entries;
          if (!parts.length) return array ? '[]' : '{}';
          const inner = indent + gap;
          const written = parts.map((part) => (array ? write(part, inner) : `${JSON.stringify(part[0])}:${gap ? ' ' : ''}${write(part[1], inner)}`));
          const [open, close] = array ? ['[', ']'] : ['{', '}'];
          return gap ? `${open}\n${inner}${written.join(`,\n${inner}`)}\n${indent}${close}` : `${open}${written.join(',')}${close}`;
        }
      }
    }
    return write(node, '');
  }

  // An object's entries with repeated keys reduced to the last value, in the
  // place the key first appeared: what JSON.parse would keep.
  function lastWins(entries) {
    const positions = new Map();
    const out = [];
    for (const [key, item] of entries) {
      if (positions.has(key)) out[positions.get(key)] = [key, item];
      else { positions.set(key, out.length); out.push([key, item]); }
    }
    return out;
  }

  // A number's value as sign, digits and exponent, so 1.0, 1 and 10e-1 compare equal.
  function canonicalNumber(raw) {
    const match = raw.match(/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
    let digits = match[2] + (match[3] || '');
    let exponent = BigInt(match[4] || '0') - BigInt((match[3] || '').length);
    digits = digits.replace(/^0+/, '');
    if (!digits) return '0';
    const trailing = digits.length - digits.replace(/0+$/, '').length;
    digits = digits.slice(0, digits.length - trailing);
    exponent += BigInt(trailing);
    return `${match[1]}${digits}e${exponent}`;
  }

  // Same JSON value: object key order does not matter, number spelling does not either.
  function same(a, b) {
    if (a.type !== b.type) return false;
    switch (a.type) {
      case 'number': return canonicalNumber(a.raw) === canonicalNumber(b.raw);
      case 'string': case 'boolean': return a.value === b.value;
      case 'null': return true;
      case 'array': return a.items.length === b.items.length && a.items.every((item, index) => same(item, b.items[index]));
      default: {
        const left = lastWins(a.entries);
        const right = new Map(lastWins(b.entries));
        return left.length === right.size && left.every(([key, item]) => right.has(key) && same(item, right.get(key)));
      }
    }
  }

  root.ToolkitJsonExact = Object.freeze({ parse, stringify, lastWins, canonicalNumber, same });
}(typeof window !== 'undefined' ? window : globalThis));
