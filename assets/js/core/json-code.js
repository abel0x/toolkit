/* Toolkit: assets/js/core/json-code.js
   Types and classes from a JSON sample, shared by the JSON to TypeScript, Go,
   Rust, Python, Java, C# and Kotlin pages. The sample is read with its own
   parser so 1.0 stays a decimal and large integers are noticed. Every value
   of an array is merged into one type: a key that some objects lack becomes
   optional, a null makes the field nullable, whole numbers and decimals
   together become decimals, and objects with the same keys share one type. */
(function initJsonCode(root) {
  'use strict';

  class JsonError extends Error {
    constructor(message, at) { super(message); this.at = at; }
  }

  /* Reading */

  // Numbers come back as { number, integer, safe, raw } so the source form survives.
  function parse(text) {
    let at = 0;
    const MAX_DEPTH = 500;
    const fail = (message) => { throw new JsonError(message, at); };
    const space = () => { while (at < text.length && ' \t\n\r'.includes(text[at])) at += 1; };
    function expect(word) {
      if (text.startsWith(word, at)) { at += word.length; return; }
      fail(`Expected “${word}”.`);
    }
    function string() {
      at += 1;
      let out = '';
      for (;;) {
        if (at >= text.length) fail('A string is not closed.');
        const char = text[at];
        if (char === '"') { at += 1; return out; }
        if (char < ' ') fail('A string contains a raw control character; escape it.');
        if (char !== '\\') { out += char; at += 1; continue; }
        const next = text[at + 1];
        const simple = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[next];
        if (simple !== undefined) { out += simple; at += 2; continue; }
        if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) {
          out += String.fromCharCode(parseInt(text.slice(at + 2, at + 6), 16));
          at += 6;
          continue;
        }
        fail('A string has an invalid escape.');
      }
    }
    function number() {
      const match = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(at, at + 400));
      if (!match) fail('Expected a value.');
      at += match[0].length;
      const value = Number(match[0]);
      const integer = !match[1] && !match[2];
      return { number: value, integer, safe: !integer || Number.isSafeInteger(value), raw: match[0] };
    }
    function value(depth) {
      if (depth > MAX_DEPTH) fail('The JSON is nested too deeply.');
      space();
      const char = text[at];
      if (char === '{') {
        at += 1;
        const object = new Map();
        space();
        if (text[at] === '}') { at += 1; return object; }
        for (;;) {
          space();
          if (text[at] !== '"') fail('Expected a key in double quotes.');
          const key = string();
          space();
          if (text[at] !== ':') fail('Expected “:” after the key.');
          at += 1;
          object.set(key, value(depth + 1));
          space();
          if (text[at] === ',') { at += 1; continue; }
          if (text[at] === '}') { at += 1; return object; }
          fail('Expected “,” or “}”.');
        }
      }
      if (char === '[') {
        at += 1;
        const list = [];
        space();
        if (text[at] === ']') { at += 1; return list; }
        for (;;) {
          list.push(value(depth + 1));
          space();
          if (text[at] === ',') { at += 1; continue; }
          if (text[at] === ']') { at += 1; return list; }
          fail('Expected “,” or “]”.');
        }
      }
      if (char === '"') return string();
      if (char === 't') { expect('true'); return true; }
      if (char === 'f') { expect('false'); return false; }
      if (char === 'n') { expect('null'); return null; }
      if (char === undefined) fail('The JSON ends too early.');
      return number();
    }
    const result = value(0);
    space();
    if (at < text.length) fail('Unexpected text after the JSON value.');
    return result;
  }

  function position(text, at) {
    const before = text.slice(0, at).split('\n');
    return { line: before.length, column: before[before.length - 1].length + 1 };
  }

  /* Inferring */

  // The narrowest common integer type that holds every sample exactly.
  function integerWidth(samples) {
    if (samples.every((sample) => sample.safe)) return 'int64';
    const values = samples.map((sample) => BigInt(sample.raw));
    const fits = (bits, signed) => values.every((value) => (signed ? value >= -(1n << BigInt(bits - 1)) && value < 1n << BigInt(bits - 1) : value >= 0n && value < 1n << BigInt(bits)));
    if (fits(64, true)) return 'int64';
    if (fits(64, false)) return 'uint64';
    if (fits(128, true)) return 'int128';
    if (fits(128, false)) return 'uint128';
    return 'big';
  }

  // A type: { kind: 'any'|'null'|'bool'|'int'|'float'|'string'|'array'|'object',
  // nullable, item (arrays), fields (objects: [{ key, type, optional }])
  // and, for whole numbers, unsafe (beyond 2^53) and width: 'int64', 'uint64', 'int128', 'uint128' or 'big'.
  function infer(samples) {
    const present = samples.filter((sample) => sample !== null);
    const nullable = present.length < samples.length;
    if (!present.length) return { kind: 'any', nullable: true };
    const kindOf = (sample) => {
      if (Array.isArray(sample)) return 'array';
      if (sample instanceof Map) return 'object';
      if (typeof sample === 'string') return 'string';
      if (typeof sample === 'boolean') return 'bool';
      return sample.integer ? 'int' : 'float';
    };
    const kinds = new Set(present.map(kindOf));
    if (kinds.size === 2 && kinds.has('int') && kinds.has('float')) { kinds.delete('int'); }
    if (kinds.size > 1) return { kind: 'any', nullable };
    const [kind] = kinds;
    if (kind === 'int') {
      const width = integerWidth(present);
      // C# decimal holds whole numbers up to 79228162514264337593543950335.
      const decimal = width === 'int64' || present.every((sample) => { const value = BigInt(sample.raw); return value <= 79228162514264337593543950335n && value >= -79228162514264337593543950335n; });
      return { kind, nullable, unsafe: present.some((sample) => !sample.safe), width, decimal };
    }
    if (kind === 'array') return { kind, nullable, item: present.flat().length ? infer(present.flat()) : { kind: 'any', nullable: false } };
    if (kind !== 'object') return { kind, nullable };
    const keys = [];
    for (const sample of present) for (const key of sample.keys()) if (!keys.includes(key)) keys.push(key);
    // Only empty objects were seen: their shape is unknown, so any value is allowed.
    if (!keys.length) return { kind: 'any', nullable };
    const fields = keys.map((key) => {
      const values = present.filter((sample) => sample.has(key)).map((sample) => sample.get(key));
      return { key, type: infer(values), optional: values.length < present.length };
    });
    return { kind, nullable, fields };
  }

  /* Naming */

  const INITIALISMS = new Set(['id', 'url', 'uri', 'api', 'http', 'https', 'json', 'xml', 'html', 'css', 'uuid', 'ip', 'sql', 'tcp', 'udp', 'dns', 'ttl', 'cpu', 'gpu', 'ram', 'sku', 'utc', 'ui', 'os']);

  // ASCII words of a key: accents are dropped (çay → cay) so every language accepts the name.
  function words(text) {
    return String(text)
      .replace(/ı/g, 'i').replace(/İ/g, 'I').replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((word) => word.toLowerCase());
  }
  const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
  function pascal(text, initialisms = false) {
    const out = words(text).map((word) => (initialisms && INITIALISMS.has(word) ? word.toUpperCase() : capital(word))).join('');
    return /^[0-9]/.test(out) ? `N${out}` : out;
  }
  function camel(text) {
    const out = pascal(text);
    return out ? out.charAt(0).toLowerCase() + out.slice(1) : '';
  }
  function snake(text) {
    const out = words(text).join('_');
    return /^[0-9]/.test(out) ? `n_${out}` : out;
  }

  function singular(word) {
    if (/ies$/i.test(word) && word.length > 4) return word.slice(0, -3) + 'y';
    if (/(ss|sh|ch|x|z)es$/i.test(word)) return word.slice(0, -2);
    if (/[^s]s$/i.test(word) && word.length > 3) return word.slice(0, -1);
    return word;
  }

  // Names every object type in the tree once; objects with the same keys and
  // field types share a name.
  function nameTypes(rootType, rootName) {
    const named = [];
    const bySignature = new Map();
    const used = new Set();
    const signature = (type) => {
      if (type.kind === 'array') return `[${signature(type.item)}]`;
      if (type.kind !== 'object') return type.kind + (type.nullable ? '?' : '');
      return `{${type.fields.map((field) => `${field.key}${field.optional ? '?' : ''}:${signature(field.type)}`).join(',')}}`;
    };
    // Names that would shadow a built-in type in one of the languages.
    const BUILT_IN = new Set(['Object', 'String', 'Number', 'Boolean', 'Array', 'List', 'Map', 'Set', 'Record', 'Option', 'Result',
      'Vec', 'Box', 'Any', 'Unit', 'Int', 'Long', 'Double', 'Float', 'Byte', 'Short', 'Char', 'Integer', 'Date', 'Error', 'Function',
      'Symbol', 'Promise', 'Optional', 'Class', 'Void', 'Type', 'Self', 'Exception', 'Enum', 'Dict', 'Tuple', 'Json', 'Value']);
    function unique(base) {
      let name = base || 'Item';
      if (BUILT_IN.has(name)) name += 'Type';
      base = name;
      for (let index = 2; used.has(name); index += 1) name = `${base}${index}`;
      used.add(name);
      return name;
    }
    function visit(type, hint) {
      if (type.kind === 'array') { visit(type.item, singular(hint) === hint ? `${hint}Item` : singular(hint)); return; }
      if (type.kind !== 'object') return;
      const key = signature(type);
      if (bySignature.has(key)) { type.name = bySignature.get(key).name; return; }
      type.name = unique(pascal(hint) || 'Item');
      bySignature.set(key, type);
      for (const field of type.fields) visit(field.type, field.key);
      named.push(type);
    }
    visit(rootType, rootName);
    return named;
  }

  /* Writing */

  const JS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const KEYWORDS = {
    go: ['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var'],
    rust: ['as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'self', 'Self', 'super', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'static', 'struct', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'typeof', 'unsized', 'virtual', 'yield', 'try'],
    python: ['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'],
    java: ['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'record', 'var', 'yield', 'true', 'false', 'null'],
    csharp: ['abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class', 'const', 'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed', 'float', 'for', 'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override', 'params', 'private', 'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'virtual', 'void', 'volatile', 'while'],
    kotlin: ['as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is', 'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when', 'while']
  };
  const reserved = (lang, name) => KEYWORDS[lang].includes(name);

  // Field names that are unique inside one type.
  function fieldNames(fields, convert, fallback) {
    const used = new Set();
    return fields.map((field, index) => {
      let name = convert(field.key) || `${fallback}${index + 1}`;
      const base = name;
      for (let n = 2; used.has(name); n += 1) name = `${base}${n}`;
      used.add(name);
      return name;
    });
  }

  const optionalOrNull = (field) => field.optional || field.type.nullable;

  const WRITERS = {
    typescript(types, root, options) {
      const exported = options.exported ? 'export ' : '';
      const ref = (type) => {
        let out;
        if (type.kind === 'array') { const item = ref(type.item); out = /[|&]/.test(item) ? `(${item})[]` : `${item}[]`; }
        else if (type.kind === 'object') out = type.name;
        else out = { any: 'unknown', null: 'null', bool: 'boolean', int: 'number', float: 'number', string: 'string' }[type.kind];
        return type.nullable && type.kind !== 'any' ? `${out} | null` : out;
      };
      const blocks = types.map((type) => {
        const lines = type.fields.map((field) => {
          const key = JS_IDENTIFIER.test(field.key) ? field.key : JSON.stringify(field.key);
          return `  ${key}${field.optional ? '?' : ''}: ${ref(field.type)};`;
        });
        return options.style === 'type'
          ? `${exported}type ${type.name} = {\n${lines.join('\n')}\n};`
          : `${exported}interface ${type.name} {\n${lines.join('\n')}\n}`;
      });
      if (root.kind !== 'object') blocks.push(`${exported}type ${options.rootName} = ${ref(root)};`);
      return blocks.join('\n\n');
    },

    go(types, root, options) {
      const ref = (type, pointer) => {
        let out;
        if (type.kind === 'array') out = `[]${ref(type.item, false)}`;
        else if (type.kind === 'object') out = type.name;
        else if (type.kind === 'int' && type.width !== 'int64') out = type.width === 'uint64' ? 'uint64' : 'json.Number';
        else out = { any: 'any', null: 'any', bool: 'bool', int: 'int64', float: 'float64', string: 'string' }[type.kind];
        return pointer && type.kind !== 'any' && type.kind !== 'array' ? `*${out}` : out;
      };
      const blocks = types.map((type) => {
        const names = fieldNames(type.fields, (key) => {
          const name = pascal(key, true);
          return name && reserved('go', name.toLowerCase()) ? name : name;
        }, 'Field');
        const width = Math.max(...names.map((name) => name.length), 0);
        const refs = type.fields.map((field) => ref(field.type, field.type.nullable || (field.optional && options.pointers)));
        const refWidth = Math.max(...refs.map((text) => text.length), 0);
        const lines = type.fields.map((field, index) => {
          const tag = `json:"${field.key.replace(/["\\`]/g, '')}${field.optional && options.omitempty ? ',omitempty' : ''}"`;
          return `\t${names[index].padEnd(width)} ${refs[index].padEnd(refWidth)} \`${tag}\``;
        });
        return lines.length ? `type ${type.name} struct {\n${lines.join('\n')}\n}` : `type ${type.name} struct{}`;
      });
      if (root.kind !== 'object') blocks.push(`type ${options.rootName} ${ref(root, false)}`);
      return blocks.join('\n\n');
    },

    rust(types, root, options) {
      const ref = (type) => {
        let out;
        if (type.kind === 'array') out = `Vec<${ref(type.item)}>`;
        else if (type.kind === 'object') out = type.name;
        else if (type.kind === 'int' && type.width !== 'int64') out = { uint64: 'u64', int128: 'i128', uint128: 'u128', big: 'serde_json::Number' }[type.width];
        else out = { any: 'serde_json::Value', null: 'serde_json::Value', bool: 'bool', int: 'i64', float: 'f64', string: 'String' }[type.kind];
        return type.nullable && type.kind !== 'any' ? `Option<${out}>` : out;
      };
      const derives = options.style === 'serde' ? '#[derive(Debug, Clone, Serialize, Deserialize)]' : '#[derive(Debug, Clone)]';
      const blocks = types.map((type) => {
        const names = fieldNames(type.fields, (key) => {
          const name = snake(key);
          return reserved('rust', name) ? (['self', 'super', 'crate', 'Self'].includes(name) ? `${name}_` : `r#${name}`) : name;
        }, 'field');
        const lines = [];
        type.fields.forEach((field, index) => {
          let typeText = ref(field.type);
          if ((field.optional || field.type.kind === 'any') && !typeText.startsWith('Option<')) typeText = `Option<${typeText}>`;
          if (options.style === 'serde') {
            const plain = names[index].replace(/^r#/, '');
            if (plain !== field.key) lines.push(`    #[serde(rename = ${JSON.stringify(field.key)})]`);
            if (field.optional && options.skipNone && typeText.startsWith('Option<')) lines.push('    #[serde(default, skip_serializing_if = "Option::is_none")]');
          }
          lines.push(`    pub ${names[index]}: ${typeText},`);
        });
        return `${derives}\npub struct ${type.name} {\n${lines.join('\n')}\n}`;
      });
      if (root.kind !== 'object') blocks.push(`pub type ${options.rootName} = ${ref(root)};`);
      const head = options.style === 'serde' ? 'use serde::{Deserialize, Serialize};\n\n' : '';
      return head + blocks.join('\n\n');
    },

    python(types, root, options) {
      const style = options.style;
      const imports = new Set();
      const ref = (type) => {
        let out;
        if (type.kind === 'array') out = `list[${ref(type.item)}]`;
        else if (type.kind === 'object') out = type.name;
        else {
          out = { any: 'Any', null: 'Any', bool: 'bool', int: 'int', float: 'float', string: 'str' }[type.kind];
          if (out === 'Any') imports.add('Any');
        }
        return type.nullable && type.kind !== 'any' ? `${out} | None` : out;
      };
      const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
      const blocks = types.map((type) => {
        if (style === 'typeddict') {
          const valid = type.fields.every((field) => identifier.test(field.key) && !reserved('python', field.key));
          const entry = (field) => {
            const text = ref(field.type);
            if (field.optional) imports.add('NotRequired');
            return field.optional ? `NotRequired[${text}]` : text;
          };
          imports.add('TypedDict');
          if (!valid) {
            const lines = type.fields.map((field) => `    ${JSON.stringify(field.key)}: ${entry(field)},`);
            return `${type.name} = TypedDict(${JSON.stringify(type.name)}, {\n${lines.join('\n')}\n})`;
          }
          const lines = type.fields.map((field) => `    ${field.key}: ${entry(field)}`);
          return `class ${type.name}(TypedDict):\n${lines.length ? lines.join('\n') : '    pass'}`;
        }
        const names = fieldNames(type.fields, (key) => {
          const name = snake(key);
          return reserved('python', name) ? `${name}_` : name;
        }, 'field');
        // Fields with a default must come after the ones without.
        const order = type.fields.map((field, index) => index)
          .sort((a, b) => Number(type.fields[a].optional) - Number(type.fields[b].optional));
        const lines = order.map((index) => {
          const field = type.fields[index];
          let text = ref(field.type);
          if (field.optional && !field.type.nullable && field.type.kind !== 'any') text += ' | None';
          const renamed = names[index] !== field.key;
          if (style === 'pydantic') {
            const args = [];
            if (field.optional) args.push('None');
            if (renamed) args.push(`alias=${JSON.stringify(field.key)}`);
            if (renamed) imports.add('Field');
            const value = renamed ? ` = Field(${args.join(', ')})` : field.optional ? ' = None' : '';
            return `    ${names[index]}: ${text}${value}`;
          }
          const comment = renamed ? `  # JSON key: ${JSON.stringify(field.key)}` : '';
          return `    ${names[index]}: ${text}${field.optional ? ' = None' : ''}${comment}`;
        });
        const body = lines.length ? lines.join('\n') : '    pass';
        if (style === 'pydantic') {
          const config = type.fields.some((field, index) => names[index] !== field.key) ? '    model_config = ConfigDict(populate_by_name=True)\n\n' : '';
          if (config) imports.add('ConfigDict');
          return `class ${type.name}(BaseModel):\n${config}${body}`;
        }
        return `@dataclass\nclass ${type.name}:\n${body}`;
      });
      if (root.kind !== 'object') blocks.push(`${options.rootName} = ${ref(root)}`);
      const head = ['from __future__ import annotations', ''];
      const typing = ['Any', 'NotRequired', 'TypedDict'].filter((name) => imports.has(name));
      if (style === 'dataclass') head.push('from dataclasses import dataclass');
      if (typing.length) head.push(`from typing import ${typing.join(', ')}`);
      if (style === 'pydantic') head.push(`from pydantic import ${['BaseModel', 'ConfigDict', 'Field'].filter((name) => name === 'BaseModel' || imports.has(name)).join(', ')}`);
      return `${head.join('\n')}\n\n\n${blocks.join('\n\n\n')}`;
    },

    java(types, root, options) {
      const imports = new Set();
      const ref = (type, boxed) => {
        if (type.kind === 'array') { imports.add('java.util.List'); return `List<${ref(type.item, true)}>`; }
        if (type.kind === 'object') return type.name;
        if (type.kind === 'int' && type.width !== 'int64') { imports.add('java.math.BigInteger'); return 'BigInteger'; }
        const primitive = { bool: 'boolean', int: 'long', float: 'double' }[type.kind];
        if (primitive) return boxed || type.nullable ? { boolean: 'Boolean', long: 'Long', double: 'Double' }[primitive] : primitive;
        return type.kind === 'string' ? 'String' : 'Object';
      };
      const jackson = options.annotations === 'jackson';
      const blocks = types.map((type, typeIndex) => {
        const names = fieldNames(type.fields, (key) => {
          const name = camel(key);
          return reserved('java', name) ? `${name}Value` : name;
        }, 'field');
        const isRoot = typeIndex === types.length - 1 && root.kind === 'object';
        const visibility = isRoot ? 'public ' : '';
        const annotate = (field, index) => {
          if (names[index] === field.key) return '';
          // Without annotations, a comment keeps the original key in view.
          if (!jackson) return `/* ${JSON.stringify(field.key).replace(/\*\//g, '*\\/')} */ `;
          imports.add('com.fasterxml.jackson.annotation.JsonProperty');
          return `@JsonProperty(${JSON.stringify(field.key)}) `;
        };
        const typeText = (field) => ref(field.type, field.optional);
        if (options.style === 'record') {
          const parts = type.fields.map((field, index) => `        ${annotate(field, index)}${typeText(field)} ${names[index]}`);
          return `${visibility}record ${type.name}(\n${parts.join(',\n')}\n) {}`;
        }
        const lines = type.fields.map((field, index) => `    ${annotate(field, index)}private ${typeText(field)} ${names[index]};`);
        if (options.style === 'lombok') {
          imports.add('lombok.Data');
          return `@Data\n${visibility}class ${type.name} {\n${lines.join('\n')}\n}`;
        }
        const accessors = type.fields.map((field, index) => {
          const name = names[index];
          const upper = name.charAt(0).toUpperCase() + name.slice(1);
          const text = typeText(field);
          const getter = text !== 'boolean' ? `get${upper}` : /^is[A-Z0-9]/.test(name) ? name : `is${upper}`;
          // Jackson names getXCoord() "xcoord"; name the accessors when that differs from the field.
          const bean = getter.replace(/^(get|is)/, '').replace(/^[A-Z]+/, (run) => run.toLowerCase());
          const tag = jackson && bean !== name ? `@JsonProperty(${JSON.stringify(field.key)}) ` : '';
          if (tag) imports.add('com.fasterxml.jackson.annotation.JsonProperty');
          return `    ${tag}public ${text} ${getter}() { return ${name}; }\n    ${tag}public void set${upper}(${text} ${name}) { this.${name} = ${name}; }`;
        });
        return `${visibility}class ${type.name} {\n${lines.join('\n')}${accessors.length ? `\n\n${accessors.join('\n\n')}` : ''}\n}`;
      });
      let note = '';
      if (root.kind !== 'object') note = `// The JSON ${root.kind === 'array' ? 'is an array' : 'has no named fields'}: read it as ${ref(root, true)}.\n`;
      const head = [...imports].sort().map((name) => `import ${name};`).join('\n');
      return (head ? `${head}\n\n` : '') + note + blocks.join('\n\n');
    },

    csharp(types, root, options) {
      const ref = (type, optional) => {
        let out;
        if (type.kind === 'array') out = `List<${ref(type.item, false)}>`;
        else if (type.kind === 'object') out = type.name;
        else if (type.kind === 'int' && type.width !== 'int64') {
          // decimal holds whole numbers up to 7.9 × 10^28 and both JSON libraries read it.
          out = type.width === 'uint64' ? 'ulong' : type.decimal ? 'decimal' : 'System.Numerics.BigInteger';
        }
        else out = { any: 'object', null: 'object', bool: 'bool', int: 'long', float: 'double', string: 'string' }[type.kind];
        return (type.nullable || optional) ? `${out}?` : out;
      };
      const newtonsoft = options.annotations === 'newtonsoft';
      const attribute = newtonsoft ? 'JsonProperty' : 'JsonPropertyName';
      const accessor = options.style === 'record' ? '{ get; init; }' : '{ get; set; }';
      const keyword = options.style === 'record' ? 'record' : 'class';
      const blocks = types.map((type) => {
        const names = fieldNames(type.fields, (key) => {
          let name = pascal(key);
          if (name === type.name) name += 'Value';
          return reserved('csharp', name.toLowerCase()) && name.toLowerCase() === name ? `@${name}` : name;
        }, 'Field');
        const lines = type.fields.map((field, index) => {
          const typeText = ref(field.type, field.optional);
          const required = !typeText.endsWith('?') && ['string', 'List', 'object'].some((start) => typeText.startsWith(start)) || (!typeText.endsWith('?') && type.kind === 'object' && field.type.kind === 'object');
          const init = required ? ' = default!;' : '';
          return `    [${attribute}(${JSON.stringify(field.key)})]\n    public ${typeText} ${names[index]} ${accessor}${init}`;
        });
        return `public ${keyword} ${type.name}\n{\n${lines.join('\n\n')}\n}`;
      });
      const head = ['using System.Collections.Generic;', newtonsoft ? 'using Newtonsoft.Json;' : 'using System.Text.Json.Serialization;'];
      let note = '';
      if (root.kind !== 'object') note = `// The JSON ${root.kind === 'array' ? 'is an array' : 'has no named fields'}: read it as ${ref(root, false)}.\n`;
      return `${head.join('\n')}\n\n#nullable enable\n\n${note}${blocks.join('\n\n')}`;
    },

    kotlin(types, root, options) {
      const library = options.annotations;
      let usesAny = false;
      let renamed = false;
      const imports = new Set();
      const ref = (type) => {
        let out;
        if (type.kind === 'array') out = `List<${ref(type.item)}>`;
        else if (type.kind === 'object') out = type.name;
        else if (type.kind === 'any' || type.kind === 'null') { usesAny = true; out = library === 'kotlinx' ? 'JsonElement' : 'Any'; }
        else if (type.kind === 'int' && type.width !== 'int64') {
          // kotlinx reads ULong but has no BigInteger serializer; a JsonElement keeps the digits.
          if (library === 'kotlinx') { out = type.width === 'uint64' ? 'ULong' : 'JsonElement'; if (out === 'JsonElement') usesAny = true; }
          else { out = 'BigInteger'; imports.add('java.math.BigInteger'); }
        }
        else out = { any: library === 'kotlinx' ? 'JsonElement' : 'Any', null: library === 'kotlinx' ? 'JsonElement' : 'Any', bool: 'Boolean', int: 'Long', float: 'Double', string: 'String' }[type.kind];
        return type.nullable || type.kind === 'any' || type.kind === 'null' ? `${out}?` : out;
      };
      const annotation = { kotlinx: 'SerialName', gson: 'SerializedName', moshi: 'Json' }[library];
      const blocks = types.map((type) => {
        const names = fieldNames(type.fields, (key) => camel(key), 'field');
        const lines = type.fields.map((field, index) => {
          let typeText = ref(field.type);
          if (field.optional && !typeText.endsWith('?')) typeText += '?';
          const name = reserved('kotlin', names[index]) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(names[index]) ? `\`${names[index]}\`` : names[index];
          let mark = '';
          if (annotation && names[index] !== field.key) {
            renamed = true;
            mark = library === 'moshi' ? `@Json(name = ${JSON.stringify(field.key)}) ` : `@${annotation}(${JSON.stringify(field.key)}) `;
          }
          const fallback = typeText.endsWith('?') ? ' = null' : '';
          return `    ${mark}val ${name}: ${typeText}${fallback}`;
        });
        const head = library === 'kotlinx' ? '@Serializable\n' : library === 'moshi' ? '@JsonClass(generateAdapter = true)\n' : '';
        return `${head}data class ${type.name}(\n${lines.join(',\n')}\n)`;
      });
      if (root.kind !== 'object') blocks.push(`typealias ${options.rootName} = ${ref(root)}`);
      if (library === 'kotlinx' && types.length) imports.add('kotlinx.serialization.Serializable');
      if (library === 'kotlinx' && renamed) imports.add('kotlinx.serialization.SerialName');
      if (library === 'kotlinx' && usesAny) imports.add('kotlinx.serialization.json.JsonElement');
      if (library === 'gson' && renamed) imports.add('com.google.gson.annotations.SerializedName');
      if (library === 'moshi') { imports.add('com.squareup.moshi.JsonClass'); if (renamed) imports.add('com.squareup.moshi.Json'); }
      const head = [...imports].sort().map((name) => `import ${name}`).join('\n');
      return (head ? `${head}\n\n` : '') + blocks.join('\n\n');
    }
  };

  // generate(text, language, options) → { code, types, unsafe, wide }; throws JsonError.
  // unsafe: a whole number beyond 2^53 (JavaScript); wide: one beyond the signed 64-bit range.
  function generate(text, language, options = {}) {
    const writer = WRITERS[language];
    if (!writer) throw new Error(`Unknown language: ${language}`);
    const rootName = pascal(options.rootName || 'Root') || 'Root';
    const value = parse(text);
    const root = infer([value]);
    const types = nameTypes(root, rootName);
    let unsafe = false;
    let wide = false;
    const scan = (type) => {
      if (type.kind === 'int' && type.unsafe) unsafe = true;
      if (type.kind === 'int' && type.width !== 'int64') wide = true;
      if (type.kind === 'array') scan(type.item);
      if (type.kind === 'object') type.fields.forEach((field) => scan(field.type));
    };
    scan(root);
    const code = writer(types, root, { ...options, rootName });
    return { code: code.replace(/[ \t]+$/gm, '').replace(/\n+$/, '') + '\n', types: types.length, unsafe, wide, rootType: root.kind === 'object' ? root.name : null };
  }

  /* Page */

  const WIDE_NOTES = {
    go: 'Some whole numbers do not fit in int64: they use uint64, or json.Number from encoding/json when they are larger still.',
    rust: 'Some whole numbers do not fit in i64: they use u64, i128 or u128; larger ones use serde_json::Number, which needs the arbitrary_precision feature to keep every digit.',
    java: 'Some whole numbers do not fit in a long: they use java.math.BigInteger, which Jackson and Gson read.',
    csharp: 'Some whole numbers do not fit in a long: they use ulong or decimal; numbers above 7.9 × 10^28 use BigInteger, which needs Newtonsoft.Json or a custom converter.',
    kotlin: 'Some whole numbers do not fit in a Long: with kotlinx they use ULong or JsonElement; otherwise java.math.BigInteger, which Gson reads and Moshi needs an adapter for.'
  };

  // mount({ language, prefix, options: { optionName: elementId } }) wires a page:
  // <prefix>Input, <prefix>Output, <prefix>Root, <prefix>Error, <prefix>Stats, <prefix>Copy.
  function mount({ language, prefix, options = {}, filename }) {
    const field = (suffix) => document.getElementById(prefix + suffix);
    const input = field('Input');
    const output = field('Output');
    if (!input || !output) return;
    const rootName = field('Root');
    const error = field('Error');
    const stats = field('Stats');
    const copy = field('Copy');
    const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);
    const controls = Object.fromEntries(Object.entries(options).map(([name, id]) => [name, document.getElementById(id)]));
    let timer = 0;

    function showError(message) {
      if (!error) return;
      error.textContent = message;
      error.hidden = !message;
    }

    function run() {
      const text = input.value;
      if (!text.trim()) { output.value = ''; showError(''); if (stats) stats.textContent = ''; return; }
      const chosen = { rootName: rootName ? rootName.value.trim() : 'Root' };
      for (const [name, control] of Object.entries(controls)) {
        if (!control) continue;
        chosen[name] = control.type === 'checkbox' ? control.checked : control.value;
      }
      try {
        const result = generate(text, language, chosen);
        output.value = result.code;
        // A public Java class must live in a file of the same name.
        if (language === 'java') output.dataset.saveAs = `${result.rootType || 'Root'}.java`;
        const notes = [];
        if (result.unsafe && language === 'typescript') notes.push(t('Some whole numbers are too large for a JavaScript number; read them as strings or BigInt.'));
        if (result.wide && WIDE_NOTES[language]) notes.push(t(WIDE_NOTES[language]));
        showError('');
        if (error && notes.length) { error.textContent = notes.join(' '); error.hidden = false; error.classList.add('error-msg--note'); }
        else if (error) error.classList.remove('error-msg--note');
        if (stats) stats.textContent = result.types === 1 ? t('1 type') : t(`${result.types} types`);
      } catch (problem) {
        if (problem instanceof JsonError) {
          const where = position(text, problem.at);
          showError(t(`Line ${where.line}, column ${where.column}: ${t(problem.message)}`));
        } else {
          showError(t(problem.message));
        }
        if (stats) stats.textContent = '';
      }
    }

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(run, input.value.length > 200000 ? 300 : 80);
    };
    input.addEventListener('input', schedule);
    if (rootName) rootName.addEventListener('input', schedule);
    for (const control of Object.values(controls)) control?.addEventListener('change', run);
    if (copy) {
      copy.addEventListener('click', () => {
        if (output.value) copyToClipboard(output.value, 'Code');
        else showToast(t('Nothing to copy.'), 'error');
      });
    }
    if (input.value.trim()) run();
    return { run, filename };
  }

  root.ToolkitJsonCode = Object.freeze({ parse, infer, generate, mount, JsonError, words, pascal, camel, snake, singular });
})(typeof window !== 'undefined' ? window : globalThis);
