#!/usr/bin/env node
/* Dependency-free regression tests against the actual tool event handlers. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function tool(slug, prefix, unchecked = []) {
  const elements = new Map();
  const notices = [];
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { value: '', checked: !unchecked.includes(id), style: {}, after() {}, addEventListener(event, callback) { this[event] = callback; } });
    return elements.get(id);
  }, createElement: () => ({ setAttribute() {} }), documentElement: { lang: 'en' } };
  const context = { document, TextEncoder, showToast: (...args) => notices.push(args), copyToClipboard() {}, formatBytes: String };
  context.window = context;
  // A tool page loads its shared engines first, as the page's script tags do.
  const scripts = { 'yaml-to-json': ['core/yaml.js', 'core/long-output.js'], 'json-to-yaml': ['core/json-exact.js', 'core/long-output.js'], 'json-to-csv': ['core/json-exact.js'], 'sql-formatter': ['core/long-output.js'] }[slug] || [];
  for (const script of [...scripts, `tools/${slug}.js`]) {
    runInNewContext(readFileSync(new URL('../assets/js/' + script, import.meta.url), 'utf8'), context);
  }
  return (input) => {
    notices.length = 0;
    document.getElementById(prefix + '-input').value = input;
    document.getElementById(prefix + '-indent').value = '2';
    document.getElementById(prefix + '-btn').click();
    return { output: document.getElementById(prefix + '-output').value, notices };
  };
}

for (let repetition = 0; repetition < 3; repetition += 1) {
  const js = tool('js-minifier', 'jsmin');
  for (const input of [
    'const answer = 1 + +2; answer;',
    'let n = 4; n - --n;',
    'function f() { return\n  { answer: 42 }; } f();',
    'const text = "a : b  c // note"; text;',
    'const regex = /https?:\\/\\/[^/]+/; regex.test("https://example.com");',
    'const text = `raw  text\n${`nested ${1 + +2}`}`; text;',
    'let number = 8; number / 2 / 2;',
    'function f() { return /*\n comment */ 2; } f();',
    'const text = "\\\" // literal"; // comment\ntext;'
  ]) {
    assert.deepEqual(runInNewContext(js(input).output), runInNewContext(input), input);
  }
  const css = tool('css-minifier', 'cssmin');
  const literal = '"a : b  c /* note */"';
  assert(css('p::before { content: ' + literal + '; }').output.includes(literal));
  assert(css('a  :hover { width: calc(100% - 2px); }').output.includes('a :hover'));
  // A custom property keeps its value; only the space after the colon goes.
  assert(css('.a { --message: " a  b "; content: var(--message); }').output.includes('--message:" a  b "'));
  assert(css('.a { --gap:  4px  8px ; }').output.includes('--gap:4px 8px'));
  assert.equal(css('@media (min-width: 600px) and (max-width : 900px) { .a > .b , .c { margin : 0 auto ; } }').output,
    '@media (min-width:600px) and (max-width :900px){.a>.b,.c{margin:0 auto}}');
  assert.equal(css('.g { background: url( a.png ) , url("b c.png") ; color: red !important ; }').output,
    '.g{background:url(a.png),url("b c.png");color:red!important}');
  assert(css('.a { background: url("data:image/svg+xml;a  b"); }').output.includes('url("data:image/svg+xml;a  b")'));
  assert(css('.\\31 0 { color: red; }').output.includes('\\31 0'));
  assert(css('a/**/b { color: red; }').output.includes('a/**/b'));
  // Whitespace in text is kept as written unless that option is on.
  const html = tool('html-minifier', 'hmin', ['hmin-whitespace']);
  const pre = '<pre>one  two\n\nthree</pre><span>Hello</span> <span>world</span>';
  assert.equal(html(pre).output, pre);
  const raw = '<script>const s = "<!-- keep -->";</script><textarea>a  b\n c</textarea>';
  assert.equal(html(raw).output, raw);
  const cdata = '<svg><![CDATA[<!-- literal -->  text]]></svg>';
  assert.equal(html(cdata).output, cdata);
  assert.equal(html('<div   title=" a  b "> x </div><!-- remove -->').output, '<div title=" a  b "> x </div>');
  const htmlText = tool('html-minifier', 'hmin');
  assert.equal(htmlText('<!DOCTYPE html>\n<html>\n  <body>\n    <p>a   <b>b</b>\n  c </p>\n    <pre> x  y </pre>\n  </body>\n</html>').output,
    '<!DOCTYPE html><html><body><p>a <b>b</b> c</p><pre> x  y </pre></body></html>');
  assert.equal(htmlText(pre).output, pre);
  assert.equal(htmlText(raw).output, raw);
  // December 2026 audit: a #! line ends its line; inline boxes keep the space beside them; SQL comments and operators.
  assert.equal(js('#!/usr/bin/env node\nconsole.log(1);').output, '#!/usr/bin/env node\nconsole.log(1);');
  assert.equal(htmlText('<label>Name <select><option>a</option> <option>b</option></select> <textarea>x</textarea></label>').output,
    '<label>Name <select><option>a</option><option>b</option></select> <textarea>x</textarea></label>');
  const sql = tool('sql-formatter', 'sql');
  const pg = sql("select data #> '{a}', tags @> x from t where y = 1 # note\n; create function f() returns int as $$ select  1 from   t $$ language sql").output;
  assert(pg.includes("data #> '{a}'") && pg.includes('tags @> x') && pg.includes('# note\n') && pg.includes('$$ select  1 from   t $$'), pg);
  const yaml = tool('yaml-to-json', 'y2j');
  assert.deepEqual(JSON.parse(yaml('name: it\'s simple # comment').output), { name: "it's simple" });
  assert.deepEqual(JSON.parse(yaml('{"a": 1}').output), { a: 1 });
  assert.deepEqual(JSON.parse(yaml('- {"a": 1}').output), [{ a: 1 }]);
  assert.deepEqual(JSON.parse(yaml('people:\n  - name: Ada\n    age: 30\n  - name: Grace\n    age: 40').output), { people: [{ name: 'Ada', age: 30 }, { name: 'Grace', age: 40 }] });
  assert.deepEqual(JSON.parse(yaml('items:\n- one\n- two\nactive: true').output), { items: ['one', 'two'], active: true });
  assert.deepEqual(JSON.parse(yaml("text: 'it''s # safe' # comment\nurl: https://example.com/#part").output), { text: "it's # safe", url: 'https://example.com/#part' });
  assert.deepEqual(JSON.parse(yaml('a: &value 2\nb: *value').output), { a: 2, b: 2 });
  assert.deepEqual(JSON.parse(yaml('a: |\n  prose\n  two').output), { a: 'prose\ntwo\n' });
  assert.deepEqual(JSON.parse(yaml('a: 1\n---\nb: 2').output), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(JSON.parse(yaml('a: [one, two]').output), { a: ['one', 'two'] });
  // December 2026 audit: empty "-" entries, empty flow values, tabs and blank lines in block scalars, quoted folding.
  assert.deepEqual(JSON.parse(yaml('a:\n  -\n  - x\n  - # note\n  -').output), { a: [null, 'x', null, null] });
  assert.deepEqual(JSON.parse(yaml('m: {b: , c: 1}').output), { m: { b: null, c: 1 } });
  assert.deepEqual(JSON.parse(yaml('build: |\n  all:\n  \tgcc x.c\n').output), { build: 'all:\n\tgcc x.c\n' });
  assert.deepEqual(JSON.parse(yaml('f: >\n  a\n  b\n\n    code\n  c\n').output), { f: 'a b\n\n  code\nc\n' });
  assert.deepEqual(JSON.parse(yaml('l: |\n  a\n     \n  b\n').output), { l: 'a\n   \nb\n' });
  assert.deepEqual(JSON.parse(yaml("a: '\n  '\nb: \"\n\n  \"\nc: \"one\\\n   two\"\nd: \"tab \t\"").output), { a: ' ', b: '\n', c: 'onetwo', d: 'tab \t' });
  // Keys with anchors, tags and aliases, "? key" entries, "\<tab>" at a quoted line end, "!" tags (yaml-test-suite cases).
  assert.deepEqual(JSON.parse(yaml('&a: key: &a value\nfoo:\n  *a:').output), { key: 'value', foo: 'key' });
  assert.deepEqual(JSON.parse(yaml('&a a: &b b\n*b : *a').output), { a: 'b', b: 'a' });
  assert.deepEqual(JSON.parse(yaml('!!str &k 1: one\n!<tag:yaml.org,2002:str> 2: two').output), { 1: 'one', 2: 'two' });
  assert.deepEqual(JSON.parse(yaml('? a\n: 1\n? b\nc: 2\n? |\n  block\n: 3').output), { a: 1, b: null, c: 2, 'block\n': 3 });
  assert.deepEqual(JSON.parse(yaml('- ? x\n  : y').output), [{ x: 'y' }]);
  assert.equal(JSON.parse(yaml('"3 trailing\\\t\n    tab"').output), '3 trailing\t tab');
  assert.deepEqual(JSON.parse(yaml('- "12"\n- 12\n- ! 12').output), ['12', 12, '12']);
  for (const input of ['? - a\n: b', 'top: &a\n  &b v', '--- a: b', 'k: &x v\n&y *x : z', '?\t- a']) {
    const result = yaml(input);
    assert.equal(result.output, '', input);
    assert.equal(result.notices.at(-1)[1], 'error', input);
  }
  for (const input of ['a: 1\na: 2', 'a: 9007199254740993', 'a: 1\n  b: 2', 'a: *missing', 'a: [1, 2', 'a:\n\tb: 1']) {
    const result = yaml(input);
    assert.equal(result.output, '', input);
    assert.equal(result.notices.at(-1)[1], 'error', input);
  }
  const toYaml = tool('json-to-yaml', 'j2y');
  for (const value of [null, [], {}, [1, [2, 3]], { 'a: b': [{ child: { empty: [], text: 'two\nlines\t\"' } }] }, { '__proto__': null, '#key': '001', special: '~' }]) {
    const encoded = toYaml(JSON.stringify(value)).output;
    assert.deepEqual(JSON.parse(yaml(encoded).output), JSON.parse(JSON.stringify(value)), encoded);
  }
  const csv = tool('json-to-csv', 'j2csv');
  assert.equal(csv('[{"a":1,"b":"x,y"}]').output, 'a,b\n1,"x,y"');
  for (const input of ['[null]', '[{"a":1},null]', '[1]', '[[]]', '{}', 'not JSON']) {
    const result = csv(input);
    assert.equal(result.output, '', input);
    assert.equal(result.notices.at(-1)[1], 'error', input);
  }
}

// JSON to code: whole numbers past the signed 64-bit range get a type that holds them (checked with go, serde_json).
{
  const context = {};
  context.window = context;
  runInNewContext(readFileSync(new URL('../assets/js/core/json-code.js', import.meta.url), 'utf8'), context);
  const sample = '{"safe": 3000000000, "past53": 9007199254740993, "u64": 18446744073709551615, "below": -9223372036854775809, "u128": 170141183460469231731687303715884105728, "huge": 1000000000000000000000000000000000000000000}';
  const code = (language, options = {}) => context.ToolkitJsonCode.generate(sample, language, options);
  const field = (text, name) => text.split('\n').find((line) => new RegExp(`\\b${name}\\b`, 'i').test(line))?.trim();
  const go = code('go').code;
  assert.deepEqual(['Safe', 'Past53', 'U64', 'Below', 'U128', 'Huge'].map((name) => field(go, name).split(/\s+/)[1]), ['int64', 'int64', 'uint64', 'json.Number', 'json.Number', 'json.Number'], go);
  const rust = code('rust').code;
  assert.deepEqual(['safe', 'past53', 'u64', 'below', 'u128', 'huge'].map((name) => field(rust, `pub ${name}`).split(': ')[1]), ['i64,', 'i64,', 'u64,', 'i128,', 'u128,', 'serde_json::Number,'], rust);
  const java = code('java').code;
  assert(java.startsWith('import java.math.BigInteger;') && java.includes('private BigInteger u64;') && java.includes('private long past53;'), java);
  const csharp = code('csharp').code;
  assert(csharp.includes('public ulong U64') && csharp.includes('public decimal Below') && csharp.includes('public System.Numerics.BigInteger U128'), csharp);
  const kotlinx = code('kotlin', { annotations: 'kotlinx' }).code;
  assert(kotlinx.includes('val u64: ULong') && kotlinx.includes('val huge: JsonElement') && kotlinx.includes('import kotlinx.serialization.json.JsonElement'), kotlinx);
  const gson = code('kotlin', { annotations: 'gson' }).code;
  assert(gson.includes('import java.math.BigInteger') && gson.includes('val below: BigInteger'), gson);
  assert.equal(code('go').wide, true);
  // 3000000000 fits a JavaScript number, so TypeScript adds no note for it.
  assert.equal(context.ToolkitJsonCode.generate('{"n": 3000000000}', 'typescript').unsafe, false);
  assert.equal(context.ToolkitJsonCode.generate('{"n": 9223372036854775807}', 'go').wide, false);
}
console.log('Conversion regressions passed: three repetitions of literal, operator, nested YAML and invalid-row cases, and wide integers in JSON to code.');
