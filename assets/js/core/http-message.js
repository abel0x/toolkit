/* Toolkit: assets/js/core/http-message.js
   window.ToolkitHttpMessage: reads HTTP requests and responses written as text
   and compares two of them by meaning. Every difference is kept and gets one
   of three kinds:
     real      the messages say something else
     varies    fields that change with every message, such as Date
     form      the same thing written another way (RFC 9110: names in another
               case, headers in another order, spaces, JSON formatting)
   Differences are codes; the page has the words. Needs json-exact.js. */
(function initHttpMessage() {
  'use strict';

  const exact = window.ToolkitJsonExact;
  const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  const METHOD = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  const VERSION = /^HTTP\/\d(?:\.\d)?$/i;
  // Differences and lines compared one with another, so that no input holds the page.
  const MAX_CHANGES = 2000;
  const MAX_CELLS = 25_000_000;

  const bytesOf = (text) => new TextEncoder().encode(text).length;
  // Spaces and tabs only, and by hand: a pattern for the end of a line reads long rows of spaces again and again.
  const isSpace = (character) => character === ' ' || character === '\t';
  function strip(text, test = isSpace, front = true) {
    let from = 0;
    let to = text.length;
    while (front && from < to && test(text[from])) from += 1;
    while (to > from && test(text[to - 1])) to -= 1;
    return text.slice(from, to);
  }

  /* ---------- Reading ---------- */

  /* Gives { kind: 'request' | 'response' | 'headers', method, target, version, status, reason,
     headers: [{ name, value, line }], body, notes: [{ code, line, name }] }.
     Browsers' tools copy headers without a first line, and those of HTTP/2 with ":method" and the like. */
  function parse(text) {
    const source = text.replace(/^\ufeff/, '').replace(/^(?:[ \t]*\r?\n)+/, '');
    const skipped = (text.slice(0, text.length - source.length).match(/\n/g) || []).length;
    const message = { kind: 'headers', method: null, target: null, version: null, status: null, reason: null, headers: [], body: '', notes: [] };
    const note = (code, line, name) => message.notes.push({ code, line, name });
    let at = 0;
    let line = skipped;
    let ended = false;
    const next = () => {
      if (at >= source.length) return null;
      const stop = source.indexOf('\n', at);
      const raw = stop < 0 ? source.slice(at) : source.slice(at, stop);
      at = stop < 0 ? source.length : stop + 1;
      line += 1;
      return raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    };

    const requestLine = (text_) => {
      const first = text_.match(/^(\S+)[ \t]+(?=\S)/);
      if (!first) return null;
      const rest = strip(text_.slice(first[0].length));
      const last = Math.max(rest.lastIndexOf(' '), rest.lastIndexOf('\t'));
      const version = /^HTTP\//i.test(rest.slice(last + 1)) && last > 0 ? rest.slice(last + 1) : undefined;
      return [text_, first[1], version ? strip(rest.slice(0, last)) : rest, version];
    };

    let current = next();
    if (current === null) return null;
    const response = current.match(/^(HTTP\/\d(?:\.\d)?)[ \t]+(\d{3})(?:[ \t]+(.*))?$/i);
    const request = response ? null : requestLine(current);
    if (response) {
      Object.assign(message, { kind: 'response', version: response[1].toUpperCase(), status: Number(response[2]), reason: (response[3] || '').trim() });
      current = next();
    } else if (request && METHOD.test(request[1]) && (request[3] || (/^[A-Z]+$/.test(request[1]) && /^(?:\/|\*$|https?:\/\/)/i.test(request[2])))) {
      Object.assign(message, { kind: 'request', method: request[1], target: request[2], version: request[3] ? request[3].toUpperCase() : null });
      if (request[3] && !VERSION.test(request[3])) note('version', line, request[3]);
      if (/\s/.test(request[2])) note('target-space', line);
      current = next();
    }

    for (; current !== null; current = next()) {
      if (current === '') { ended = true; break; }
      if (/^[ \t]/.test(current) && message.headers.length) {
        // A folded line goes on with the value above it.
        const last = message.headers[message.headers.length - 1];
        const more = strip(current);
        last.value += last.value && more ? ` ${more}` : more;
        note('folded', line, last.name);
        continue;
      }
      const colon = current.indexOf(':', current.startsWith(':') ? 1 : 0);
      if (colon < 0) { note('no-colon', line, current.slice(0, 80)); continue; }
      const written = current.slice(0, colon);
      const name = strip(written);
      if (name !== written) note('name-space', line, name);
      if (!TOKEN.test(name.replace(/^:/, ''))) note('bad-name', line, name.slice(0, 80));
      const value = strip(current.slice(colon + 1));
      // eslint-disable-next-line no-control-regex
      if (/[\x00-\x08\x0b-\x1f\x7f]/.test(value)) note('control', line, name);
      message.headers.push({ name, value, line });
    }
    if (ended) message.body = source.slice(at);
    if (message.kind === 'headers' && !message.headers.length) return null;
    // "100 Continue" or a proxy's "200 Connection established" comes before the response itself.
    if (message.kind === 'response' && /^HTTP\/\d(?:\.\d)?[ \t]+\d{3}/i.test(message.body)) {
      if ((message.status < 200 && message.status !== 101) || /^connection established$/i.test(message.reason)) {
        const second = parse(message.body);
        second.notes.unshift({ code: 'interim', line: 0, name: `${message.status} ${message.reason}`.trim() });
        return second;
      }
      note('more-messages', line + 1);
    }

    // HTTP/2 and HTTP/3 have no first line; its parts are fields that start with a colon.
    const pseudo = (name) => message.headers.find((header) => header.name.toLowerCase() === name)?.value;
    if (message.kind === 'headers' && message.headers.some((header) => header.name.startsWith(':'))) {
      const status = pseudo(':status');
      if (status !== undefined && /^\d{3}$/.test(status)) Object.assign(message, { kind: 'response', status: Number(status), reason: '' });
      else if (pseudo(':method') !== undefined || pseudo(':path') !== undefined) Object.assign(message, { kind: 'request', method: pseudo(':method') ?? null, target: pseudo(':path') ?? null });
      const host = pseudo(':authority');
      message.headers = message.headers.filter((header) => ![':status', ':method', ':path', ':scheme', ':authority'].includes(header.name.toLowerCase()));
      if (host !== undefined && !message.headers.some((header) => header.name.toLowerCase() === 'host')) message.headers.unshift({ name: 'Host', value: host, line: 0 });
    }
    unchunk(message, note);
    check(message, note);
    return message;
  }

  const valuesOf = (message, name) => message.headers.filter((header) => header.name.toLowerCase() === name).map((header) => header.value);

  // A body still in chunks is joined, when its sizes fit exactly.
  function unchunk(message, note) {
    if (!/(?:^|,)\s*chunked\s*$/i.test(valuesOf(message, 'transfer-encoding').join(','))) return;
    const bytes = new TextEncoder().encode(message.body);
    const decoder = new TextDecoder();
    const parts = [];
    let at = 0;
    const lineEnd = () => { const stop = bytes.indexOf(10, at); return stop < 0 ? -1 : stop; };
    for (;;) {
      const stop = lineEnd();
      if (stop < 0 || stop - at > 200) return;
      const size = decoder.decode(bytes.subarray(at, stop)).match(/^([0-9a-f]{1,8})[ \t]*(?:;[^\r\n]*)?\r?$/i);
      if (!size) return;
      const length = parseInt(size[1], 16);
      at = stop + 1;
      if (!length) break;
      if (at + length > bytes.length) return;
      parts.push(bytes.subarray(at, at + length));
      at += length;
      if (bytes[at] === 13) at += 1;
      if (at < bytes.length && bytes[at] !== 10) return;
      at += 1;
    }
    message.body = parts.map((part) => decoder.decode(part, { stream: true })).join('') + decoder.decode();
    message.chunked = true;
    note('chunked', 0);
  }

  // What is wrong with a message on its own.
  function check(message, note) {
    const lengths = [...new Set(valuesOf(message, 'content-length').flatMap((value) => value.split(',')).map((value) => value.trim()))];
    const coding = valuesOf(message, 'transfer-encoding');
    if (lengths.length > 1) note('two-lengths', 0, lengths.slice(0, 5).join(', '));
    else if (lengths.length && !/^\d+$/.test(lengths[0])) note('bad-length', 0, lengths[0].slice(0, 40));
    if (lengths.length && coding.length) note('length-and-chunked', 0);
    if (lengths.length === 1 && /^\d+$/.test(lengths[0]) && !coding.length && message.body && !valuesOf(message, 'content-encoding').length) {
      // A text box turns CRLF into LF and copying often adds a line break, so each reading that fits is accepted.
      const forms = [message.body, message.body.replace(/\r?\n$/, '')].flatMap((body) => [body, body.replace(/\r?\n/g, '\r\n')]);
      if (!forms.some((body) => bytesOf(body) === Number(lengths[0]))) note('length-mismatch', 0, `${lengths[0]} / ${bytesOf(message.body)}`);
    }
    if (message.kind === 'request' && message.version === 'HTTP/1.1' && !valuesOf(message, 'host').length) note('no-host', 0);
    if (valuesOf(message, 'host').length > 1) note('two-hosts', 0);
  }

  /* ---------- Headers ---------- */

  // Lists whose order means nothing. Via or Content-Encoding are not among them.
  const UNORDERED = new Set(['accept-encoding', 'accept-ranges', 'access-control-allow-headers', 'access-control-allow-methods', 'access-control-expose-headers', 'access-control-request-headers', 'allow', 'cache-control', 'clear-site-data', 'connection', 'pragma', 'trailer', 'vary', 'if-match', 'if-none-match']);
  // Other fields known to be lists, where spaces around commas mean nothing.
  const LISTS = new Set(['via', 'x-forwarded-for', 'forwarded', 'link', 'alt-svc', 'te', 'prefer', 'priority', 'range', 'keep-alive', 'x-robots-tag', 'content-security-policy', 'content-security-policy-report-only', 'permissions-policy']);
  // Values without regard to case.
  const CASELESS = new Set(['accept', 'accept-charset', 'accept-encoding', 'accept-language', 'accept-ranges', 'access-control-allow-headers', 'access-control-expose-headers', 'access-control-request-headers', 'cache-control', 'connection', 'content-encoding', 'content-language', 'expect', 'host', 'pragma', 'trailer', 'transfer-encoding', 'upgrade', 'vary']);
  // Fields made anew for every message.
  const VARIES = new Set(['date', 'age', 'cf-ray', 'server-timing', 'traceparent', 'tracestate', 'x-request-id', 'x-correlation-id', 'x-trace-id', 'x-amzn-trace-id', 'x-amz-request-id', 'x-amz-id-2', 'x-amz-cf-id', 'x-amzn-requestid', 'x-runtime', 'x-response-time', 'x-served-by', 'x-timer', 'x-cloud-trace-context', 'x-github-request-id', 'request-id', 'x-vercel-id', 'nel', 'report-to', 'x-b3-traceid', 'x-b3-spanid', 'x-datadog-trace-id', 'x-datadog-parent-id', 'sentry-trace', 'baggage', 'postman-token', 'sec-websocket-key', 'sec-websocket-accept', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'ratelimit-remaining', 'ratelimit-reset', 'ratelimit']);

  // The parts of a value at a separator, not inside "quoted strings".
  function split(value, separator) {
    const parts = [];
    let start = 0;
    let quoted = false;
    for (let at = 0; at < value.length; at += 1) {
      const character = value[at];
      if (quoted) { if (character === '\\') at += 1; else if (character === '"') quoted = false; } else if (character === '"') quoted = true;
      else if (character === separator) { parts.push(value.slice(start, at)); start = at + 1; }
    }
    parts.push(value.slice(start));
    return parts.map((part) => part.trim()).filter(Boolean);
  }
  const unquote = (value) => (/^"[^"\\]*(?:\\.[^"\\]*)*"$/.test(value) ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value);

  // type/subtype; name=value with only the values' case kept (charset has none).
  function parameters(value, separator = ';') {
    const [first = '', ...rest] = split(value, separator);
    const list = rest.map((part) => {
      const at = part.indexOf('=');
      const name = (at < 0 ? part : part.slice(0, at)).trim().toLowerCase();
      const own = at < 0 ? '' : unquote(part.slice(at + 1).trim());
      return [name, name === 'charset' ? own.toLowerCase() : own];
    });
    return { first, list };
  }

  // One spelling for values that mean the same. Of a field it does not know it changes nothing.
  function canonical(name, value) {
    if (name === 'content-type') {
      const { first, list } = parameters(value);
      return JSON.stringify([first.toLowerCase(), ...list.map(([key, own]) => (key === 'boundary' ? [key] : [key, own])).sort()]);
    }
    if (name === 'strict-transport-security') return JSON.stringify(split(value.toLowerCase(), ';').map((piece) => piece.replace(/[ \t]?=[ \t]?/, '=')).sort());
    if (!LISTS.has(name) && !CASELESS.has(name) && !UNORDERED.has(name)) return value;
    let parts = split(value, ',').map((part) => split(part, ';').map((piece) => (piece.startsWith('"') ? piece : piece.replace(/[ \t]?=[ \t]?/, '='))).join(';'));
    if (CASELESS.has(name)) parts = parts.map((part) => part.toLowerCase());
    if (UNORDERED.has(name)) parts = [...new Set(parts)].sort();
    return JSON.stringify(parts);
  }
  // These hold commas of their own, or may not be joined (RFC 9110, 5.3).
  const SINGLE = new Set(['date', 'expires', 'last-modified', 'if-modified-since', 'if-unmodified-since', 'user-agent', 'server', 'location', 'content-location', 'referer', 'retry-after', 'authorization', 'proxy-authorization', 'www-authenticate', 'etag', 'content-disposition']);

  function cookies(values) {
    const jar = new Map();
    for (const part of values.flatMap((value) => value.split(';'))) {
      const text = part.trim();
      if (!text) continue;
      const at = text.indexOf('=');
      const name = at < 0 ? '' : text.slice(0, at).trim();
      if (!jar.has(name)) jar.set(name, []);
      jar.get(name).push(at < 0 ? text : text.slice(at + 1).trim());
    }
    return jar;
  }

  function setCookies(values) {
    const jar = new Map();
    for (const value of values) {
      const [first = '', ...attributes] = value.split(';').map((part) => part.trim());
      const at = first.indexOf('=');
      const name = at < 0 ? first : first.slice(0, at).trim();
      const list = attributes.filter(Boolean).map((part) => { const mark = part.indexOf('='); return mark < 0 ? part.toLowerCase() : `${part.slice(0, mark).trim().toLowerCase()}=${part.slice(mark + 1).trim()}`; });
      const caseless = list.map((part) => (/^(?:samesite|domain)=/.test(part) ? part.toLowerCase().replace('domain=.', 'domain=') : part)).sort();
      if (!jar.has(name)) jar.set(name, []);
      jar.get(name).push({ raw: value, content: at < 0 ? '' : first.slice(at + 1).trim(), rules: JSON.stringify(caseless) });
    }
    return jar;
  }

  /* ---------- Comparing ---------- */

  // Collects changes: { part, kind, code, name, a, b }; a or b is null where one side has nothing.
  function createList() {
    const changes = [];
    const counts = { real: 0, varies: 0, form: 0 };
    const add = (part, kind, code, name, a, b) => {
      counts[kind] += 1;
      if (changes.length < MAX_CHANGES) changes.push({ part, kind, code, name, a, b });
    };
    return { changes, counts, add };
  }

  const orderOf = (names, other) => names.filter((name) => other.has(name));
  const sameOrder = (a, b) => a.length === b.length && a.every((name, index) => name === b[index]);

  function compareHeaders(a, b, list) {
    const group = (message) => {
      const map = new Map();
      for (const header of message.headers) { const key = header.name.toLowerCase(); if (!map.has(key)) map.set(key, []); map.get(key).push(header); }
      return map;
    };
    const left = group(a);
    const right = group(b);
    const recased = [[], []];
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const one = left.get(key);
      const two = right.get(key);
      const text = (headers) => (headers ? headers.map((header) => header.value).join('\n') : null);
      const name = (one || two)[0].name;
      if (key === 'cookie') { compareJar('cookie', cookies((one || []).map((item) => item.value)), cookies((two || []).map((item) => item.value)), list); continue; }
      if (key === 'set-cookie') { compareSetCookies(one || [], two || [], list); continue; }
      const kind = VARIES.has(key) ? 'varies' : 'real';
      if (!one || !two) {
        // Between HTTP/1.1 and HTTP/2, and with chunks, the frame differs, not the message.
        const frame = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'proxy-connection'].includes(key) && !(key === 'content-length' && !a.body && !b.body);
        list.add('headers', frame ? 'form' : kind, frame ? 'framing' : one ? 'removed' : 'added', name, text(one), text(two));
        continue;
      }
      if (one.length === two.length && one.every((header, index) => header.value === two[index].value)) {
        if (one.some((header, index) => header.name !== two[index].name)) { recased[0].push(one[0].name); recased[1].push(two[0].name); }
        continue;
      }
      // The length follows from the body, whose own differences are listed. Without a body, or with the same one, it says something of its own.
      if (key === 'content-length' && (a.body || b.body) && (a.body !== b.body || valuesOf(a, 'content-encoding').length || valuesOf(b, 'content-encoding').length)) { list.add('headers', 'form', 'length-follows', name, text(one), text(two)); continue; }
      const single = SINGLE.has(key);
      const spell = (headers) => (single ? JSON.stringify(headers.map((header) => header.value.replace(/[ \t]+/g, ' '))) : canonical(key, headers.map((header) => header.value).join(', ')));
      if (spell(one) === spell(two)) {
        const boundary = key === 'content-type' && text(one).toLowerCase().includes('boundary=') && text(two).toLowerCase().includes('boundary=');
        list.add('headers', 'form', boundary ? 'boundary' : one.length !== two.length ? 'joined' : 'spelling', name, text(one), text(two));
      } else list.add('headers', kind, 'changed', name, text(one), text(two));
    }
    if (recased[0].length) list.add('headers', 'form', 'name-case', null, recased[0].join(', '), recased[1].join(', '));
    const first = [...left.keys()];
    const second = [...right.keys()];
    if (!sameOrder(orderOf(first, right), orderOf(second, left))) list.add('headers', 'form', 'order', null, null, null);
  }

  // Cookies or parameters: a Map from names to lists of values. Values of one name keep their order.
  function compareJar(part, a, b, list, form = (value) => value) {
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const one = a.get(name) || [];
      const two = b.get(name) || [];
      for (let index = 0; index < Math.max(one.length, two.length); index += 1) {
        const [x, y] = [one[index] ?? null, two[index] ?? null];
        if (x === y) continue;
        if (x === null || y === null) list.add(part, 'real', x === null ? 'added' : 'removed', name, x, y);
        else if (form(x) === form(y)) list.add(part, 'form', 'encoding', name, x, y);
        else list.add(part, 'real', 'changed', name, x, y);
      }
    }
    if (!sameOrder(orderOf([...a.keys()], b), orderOf([...b.keys()], a))) list.add(part, 'form', 'order', null, null, null);
  }

  function compareSetCookies(a, b, list) {
    const left = setCookies(a.map((header) => header.value));
    const right = setCookies(b.map((header) => header.value));
    for (const name of new Set([...left.keys(), ...right.keys()])) {
      const one = left.get(name) || [];
      const two = right.get(name) || [];
      for (let index = 0; index < Math.max(one.length, two.length); index += 1) {
        const [x, y] = [one[index], two[index]];
        if (!x || !y) { list.add('set-cookie', 'real', x ? 'removed' : 'added', name, x ? x.raw : null, y ? y.raw : null); continue; }
        if (x.raw === y.raw) continue;
        const code = x.rules !== y.rules ? (x.content !== y.content ? 'changed' : 'attributes') : x.content !== y.content ? 'cookie-value' : 'spelling';
        list.add('set-cookie', code === 'spelling' ? 'form' : 'real', code, name, x.raw, y.raw);
      }
    }
  }

  /* ---------- Addresses ---------- */

  // %7e, %7E and ~ are one character; %2f and / are not (RFC 3986, 6.2.2).
  const percent = (text) => text.replace(/%([0-9a-f]{2})/gi, (whole, digits) => { const character = String.fromCharCode(parseInt(digits, 16)); return /[A-Za-z0-9._~-]/.test(character) ? character : whole.toUpperCase(); });

  function parsePairs(text) {
    const jar = new Map();
    for (const pair of text.split('&')) {
      if (!pair) continue;
      const at = pair.indexOf('=');
      const name = percent(at < 0 ? pair : pair.slice(0, at));
      if (!jar.has(name)) jar.set(name, []);
      jar.get(name).push(at < 0 ? '' : pair.slice(at + 1));
    }
    return jar;
  }

  function takeApart(target) {
    const full = target.match(/^(https?):\/\/([^/?#]*)(.*)$/i);
    const rest = (full ? full[3] : target).split('#')[0];
    const at = rest.indexOf('?');
    return { host: full ? full[2].toLowerCase() : null, path: (at < 0 ? rest : rest.slice(0, at)) || '/', query: at < 0 ? null : rest.slice(at + 1) };
  }

  function compareStart(a, b, list) {
    if (a.kind !== b.kind) {
      if (a.kind !== 'headers' && b.kind !== 'headers') list.add('start', 'real', 'kind', null, a.kind, b.kind);
      else list.add('start', 'form', 'no-first-line', null, null, null);
      return;
    }
    if (a.version !== b.version && a.version && b.version) list.add('start', 'form', 'version', null, a.version, b.version);
    if (a.kind === 'response') {
      if (a.status !== b.status) list.add('start', 'real', 'status', null, `${a.status} ${a.reason}`.trim(), `${b.status} ${b.reason}`.trim());
      else if (a.reason !== b.reason) list.add('start', 'form', 'reason', null, a.reason, b.reason);
    }
    if (a.kind === 'request') {
      if (a.method !== b.method) list.add('start', 'real', 'method', null, a.method, b.method);
      if (a.target === null || b.target === null) { if (a.target !== b.target) list.add('start', 'real', 'path', null, a.target, b.target); return; }
      const one = takeApart(a.target);
      const two = takeApart(b.target);
      if (one.path !== two.path) list.add('start', percent(one.path) === percent(two.path) ? 'form' : 'real', 'path', null, one.path, two.path);
      const hosts = [[one, a], [two, b]].map(([parts, message]) => parts.host ?? null);
      // A full address is what proxies get; the host is compared with the other message's Host header.
      if (hosts[0] !== hosts[1]) {
        const known = [hosts[0] ?? valuesOf(a, 'host')[0]?.toLowerCase(), hosts[1] ?? valuesOf(b, 'host')[0]?.toLowerCase()];
        list.add('start', known[0] === known[1] ? 'form' : 'real', 'target-host', null, a.target, b.target);
      }
      compareJar('query', parsePairs(one.query || ''), parsePairs(two.query || ''), list, percent);
    }
  }

  /* ---------- Bodies ---------- */

  /* Longest common subsequence of two lists of keys, as [index in a, index in b] pairs; null when the budget is spent.
     Often there are several of the same length. Always looking from the same side finds the same one when the messages are swapped. */
  function align(a, b, budget) {
    if (!budget.mirrored) return alignFrom(a, b, budget);
    const pairs = alignFrom(b, a, budget);
    return pairs && pairs.map(([i, j]) => [j, i]);
  }

  function alignFrom(a, b, budget) {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
    const rows = endA - start;
    const columns = endB - start;
    const pairs = Array.from({ length: start }, (_, index) => [index, index]);
    if (rows && columns) {
      budget.cells -= (rows + 1) * (columns + 1);
      if (budget.cells < 0) return null;
      const width = columns + 1;
      const table = Math.min(rows, columns) < 0xffff ? new Uint16Array((rows + 1) * width) : new Uint32Array((rows + 1) * width);
      for (let i = rows - 1; i >= 0; i -= 1) for (let j = columns - 1; j >= 0; j -= 1) table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      for (let i = 0, j = 0; i < rows && j < columns;) {
        if (a[start + i] === b[start + j]) { pairs.push([start + i, start + j]); i += 1; j += 1; } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1; else j += 1;
      }
    }
    for (let index = 0; endA + index < a.length; index += 1) pairs.push([endA + index, endB + index]);
    return pairs;
  }

  // The stretches between common items: [from a, to a, from b, to b].
  function gaps(pairs, lengthA, lengthB) {
    const found = [];
    let i = 0;
    let j = 0;
    for (const [x, y] of [...pairs, [lengthA, lengthB]]) {
      if (x > i || y > j) found.push([i, x, j, y]);
      i = x + 1;
      j = y + 1;
    }
    return found;
  }

  const joinPath = (path, key) => (typeof key === 'number' ? `${path}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? (path ? `${path}.${key}` : key) : `${path}[${JSON.stringify(key)}]`);

  /* One number for all JSON values that mean the same, whatever their key order
     and number spelling. Each value is written with the numbers of its parts,
     so the work grows with the text and not with how deep it is nested. */
  function createKeys() {
    const numbers = new Map();
    const known = new Map();
    let repeated = false;
    const intern = (text) => { if (!numbers.has(text)) numbers.set(text, numbers.size); return numbers.get(text); };
    function keyOf(node) {
      if (known.has(node)) return known.get(node);
      let text;
      if (node.type === 'number') text = exact.canonicalNumber(node.raw);
      else if (node.type === 'array') text = `[${node.items.map(keyOf).join(',')}]`;
      else if (node.type === 'object') {
        const entries = exact.lastWins(node.entries);
        if (entries.length !== node.entries.length) repeated = true;
        text = `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${keyOf(item)}`).sort().join(',')}}`;
      } else text = exact.stringify(node);
      const key = intern(text);
      known.set(node, key);
      return key;
    }
    return { keyOf, repeated: () => repeated };
  }

  function compareJson(a, b, list, budget) {
    const { keyOf, repeated } = createKeys();
    const container = (node) => node.type === 'object' || node.type === 'array';
    const show = (node) => exact.stringify(node);
    function walk(x, y, path) {
      if (keyOf(x) === keyOf(y)) return;
      if (x.type !== y.type || !container(x)) { list.add('body', 'real', x.type === y.type ? 'changed' : 'type', path, show(x), show(y)); return; }
      if (x.type === 'array') {
        const left = x.items.map(keyOf);
        const right = y.items.map(keyOf);
        for (const [fromA, toA, fromB, toB] of gaps(align(left, right, budget) || [], left.length, right.length)) {
          const both = Math.min(toA - fromA, toB - fromB);
          for (let index = 0; index < both; index += 1) walk(x.items[fromA + index], y.items[fromB + index], joinPath(path, fromA + index));
          for (let index = fromA + both; index < toA; index += 1) list.add('body', 'real', 'removed', joinPath(path, index), show(x.items[index]), null);
          for (let index = fromB + both; index < toB; index += 1) list.add('body', 'real', 'added', joinPath(path, index), null, show(y.items[index]));
        }
        return;
      }
      const left = new Map(exact.lastWins(x.entries));
      const right = new Map(exact.lastWins(y.entries));
      for (const key of new Set([...left.keys(), ...right.keys()])) {
        const at = joinPath(path, key);
        if (!left.has(key)) list.add('body', 'real', 'added', at, null, show(right.get(key)));
        else if (!right.has(key)) list.add('body', 'real', 'removed', at, show(left.get(key)), null);
        else walk(left.get(key), right.get(key), at);
      }
    }
    walk(a, b, '');
    // Which of two values with one name counts depends on the program.
    if (repeated()) list.add('body', 'real', 'repeated-keys', null, null, null);
  }

  const readJson = (text) => { try { return exact.parse(text.trim()); } catch { return null; } };

  function compareText(a, b, list, budget) {
    const lines = (text) => strip(text.replace(/\r\n?/g, '\n'), (character) => character === '\n', false).split('\n');
    const left = lines(a);
    const right = lines(b);
    const x = left.map((line) => line.trimEnd());
    const y = right.map((line) => line.trimEnd());
    const pairs = align(x, y, budget);
    if (!pairs) { list.add('body', 'real', 'too-long', null, null, null); return; }
    for (const [fromA, toA, fromB, toB] of gaps(pairs, x.length, y.length)) {
      for (let index = 0; index < Math.max(toA - fromA, toB - fromB); index += 1) {
        const [i, j] = [fromA + index, fromB + index];
        const [one, two] = [i < toA ? left[i] : null, j < toB ? right[j] : null];
        list.add('body', 'real', one === null ? 'added' : two === null ? 'removed' : 'changed', String((one === null ? j : i) + 1), one, two);
      }
    }
    const ends = (text) => [text.includes('\r'), /[\r\n]$/.test(text)].join();
    if (!list.counts.real || ends(a) !== ends(b) || pairs.some(([i, j]) => left[i] !== right[j])) list.add('body', 'form', 'line-ends', null, null, null);
  }

  const typeOf = (message) => { const { first, list } = parameters(valuesOf(message, 'content-type')[0] || ''); return { type: first.toLowerCase(), boundary: (list.find(([name]) => name === 'boundary') || [])[1] }; };

  // Gives how the bodies were read: 'json', 'form', 'multipart', 'text' or null when there is nothing to compare.
  function compareBodies(a, b, list, budget) {
    if (a.body === b.body) return a.body ? 'same' : null;
    const [one, two] = [typeOf(a), typeOf(b)];
    const [left, right] = [a.body.trim(), b.body.trim()];
    if (!left || !right) {
      if (left === right) list.add('body', 'form', 'line-ends', null, null, null);
      else list.add('body', 'real', left ? 'body-removed' : 'body-added', null, left || null, right || null);
      return 'text';
    }
    const json = /^[{["\-\dtfn]/;
    if (json.test(left) && json.test(right)) {
      const [x, y] = [readJson(left), readJson(right)];
      const structured = (node) => node && (node.type === 'object' || node.type === 'array');
      if (x && y && (structured(x) || structured(y) || /json/.test(one.type + two.type))) {
        const before = list.counts.real;
        compareJson(x, y, list, budget);
        if (list.counts.real === before) list.add('body', 'form', 'json-form', null, null, null);
        return 'json';
      }
    }
    if (one.type === 'application/x-www-form-urlencoded' && two.type === one.type) {
      const before = list.counts.real + list.counts.form;
      const plus = (text) => percent(text.replace(/\+/g, '%20'));
      compareJar('body', parsePairs(left), parsePairs(right), list, plus);
      if (list.counts.real + list.counts.form === before) list.add('body', 'form', 'encoding', null, null, null);
      return 'form';
    }
    if (/^multipart\//.test(one.type) && one.boundary && two.boundary && /^multipart\//.test(two.type)) {
      // Each message picks its own boundary; with one name for both, only the parts are compared.
      const plain = (text, boundary) => text.split('\n').map((line) => (line.startsWith(`--${boundary}`) ? line.replace(boundary, 'boundary') : line)).join('\n');
      const [x, y] = [plain(left, one.boundary), plain(right, two.boundary)];
      if (x === y) list.add('body', 'form', 'boundary', null, null, null); else compareText(x, y, list, budget);
      return 'multipart';
    }
    compareText(a.body, b.body, list, budget);
    return 'text';
  }

  // { changes, counts, body } for two parsed messages.
  function compare(a, b) {
    const start = createList();
    compareStart(a, b, start);
    const bodies = createList();
    const budget = { cells: MAX_CELLS, mirrored: a.body > b.body };
    let body;
    try { body = compareBodies(a, b, bodies, budget); } catch (error) {
      // Nested deeper than the browser can follow: compared as text instead.
      if (!(error instanceof RangeError)) throw error;
      bodies.changes.length = 0;
      Object.assign(bodies.counts, { real: 0, varies: 0, form: 0 });
      compareText(a.body, b.body, bodies, budget);
      body = 'text';
    }
    const headers = createList();
    compareHeaders(a, b, headers);
    const all = [start, headers, bodies];
    const counts = {};
    for (const kind of ['real', 'varies', 'form']) counts[kind] = all.reduce((total, list) => total + list.counts[kind], 0);
    return { changes: all.flatMap((list) => list.changes), counts, body };
  }

  window.ToolkitHttpMessage = Object.freeze({ parse, compare, MAX_CHANGES });
}());
