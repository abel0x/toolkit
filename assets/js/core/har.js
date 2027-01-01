/* Toolkit: assets/js/core/har.js
   window.ToolkitHar: reads HAR files (the network recordings browsers export),
   describes their requests, finds the cookies, keys and passwords in them and
   makes a copy without those. Findings are codes; the page has the words.

   Cleaning works on every part of the document, not only on the fields the HAR
   format names: browsers repeat addresses in page titles, in ":path" headers
   and in fields of their own. A value removed in one place is then looked for
   in the whole file, bodies included, and removed there too. */
(function initHar() {
  'use strict';

  const MAX_BYTES = 256 * 1024 * 1024;
  const REMOVED = 'REMOVED';
  const SLOW = 1000;
  const LARGE = 1024 * 1024;
  const TURN = 50;

  class HarError extends Error {
    constructor(code) { super(code); this.name = 'HarError'; this.code = code; }
  }

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const list = (value) => (Array.isArray(value) ? value : []);
  const string = (value) => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
  // Gives the browser a turn. A timer would run once a second in a tab in the background; a message does not wait.
  const pause = () => new Promise((resume) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resume(); }; port2.postMessage(null); });

  /* ---------- Which names and values are secret ---------- */

  const { squeeze, kindOf, isCode, isLabel, isAbout, inPaths, secretName, decodeName, hasKey, KEY_FORMS } = window.ToolkitSecretNames;

  // Headers say it in more ways: X-Auth, X-Session, and every X-…-Key that is not the name of a stored thing.
  const PLAIN_KEY = /(?:^|-)(?:cache|idempotency|surrogate|sort|partition|primary|public|routing|dedupe?|object)-key$/;
  function secretHeader(name) {
    const plain = name.toLowerCase();
    if (/^(?:access-control-|sec-|content-security-policy)/.test(plain)) return false;
    return secretName(name) || secretName(plain.replace(/^x-/, '')) || /^(?:x-)?authentication$/.test(plain) || (/^x-(?:.*-)?key$/.test(plain) && !PLAIN_KEY.test(plain));
  }

  const SCHEME = /^(Basic|Bearer|Digest|Negotiate|NTLM|Token|ApiKey|Key|DPoP|HOBA|Mutual|OAuth|AWS4-HMAC-SHA256|SCRAM-SHA-256|Hawk|GoogleLogin)(\s+)(?=\S)/i;

  /* ---------- Taking secrets out of text ---------- */

  // A lone surrogate, which JSON may hold, has no percent-encoding.
  const encode = (text) => encodeURIComponent(text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD'));
  const decode = (text) => { try { return decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return text; } };

  // The remover: note(kind, value) records a value and gives what stands in its place.
  function createRemover(options) {
    const places = { cookies: 0, headers: 0, urls: 0, fields: 0, bodies: 0, elsewhere: 0 };
    const values = new Map(); // value -> kind
    const distinct = { cookies: new Set(), headers: new Set(), urls: new Set(), fields: new Set() };
    const drop = () => { places.bodies += 1; return REMOVED; };
    const note = (kind, value) => {
      if (value === '' || value === REMOVED) return value;
      places[kind] += 1;
      if (!values.has(value)) values.set(value, kind);
      distinct[kind].add(value);
      return REMOVED;
    };

    const keyForms = (text, kind) => (text.length < 16 ? text : inPaths(text.replace(KEY_FORMS, (value) => note(kind, value)), (value) => note(kind, value)));

    // name=value&name=value, of an address or a form. In JSON and HTML the separator may be written \u0026 or &amp;.
    function pairs(text, kind, inAddress, depth) {
      return text.split(/(&amp;|\\u0026|&)/).map((pair, index) => {
        if (index % 2) return pair;
        const at = pair.indexOf('=');
        if (at < 0) return keyForms(pair, kind);
        const name = pair.slice(0, at);
        const value = pair.slice(at + 1);
        if ((inAddress && options.allParams) || secretName(decodeName(name), inAddress)) return `${name}=${note(kind, value)}`;
        // A key may follow a percent-encoded character, as in Bearer%20eyJ….
        const plain = decode(value);
        const cleaned = keyForms(plain, kind);
        if (cleaned !== plain) return `${name}=${encode(cleaned)}`;
        // An address inside an address, such as ?next=https%3A%2F%2F…%3Ftoken%3D…, or JSON inside a form.
        if (depth < 3) {
          const inner = /[?#]/.test(plain) ? address(plain, kind, depth + 1) : /^\s*[{[]/.test(plain) ? bodyText(plain, 'application/json') : plain;
          if (inner !== plain) return `${name}=${encode(inner)}`;
        }
        return pair;
      }).join('');
    }

    function address(text, kind = 'urls', depth = 0) {
      const hashAt = text.indexOf('#');
      let rest = hashAt < 0 ? text : text.slice(0, hashAt);
      let fragment = hashAt < 0 ? null : text.slice(hashAt + 1);
      const queryAt = rest.indexOf('?');
      let query = queryAt < 0 ? null : rest.slice(queryAt + 1);
      if (queryAt >= 0) rest = rest.slice(0, queryAt);
      // user:password@host
      rest = rest.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/]*)@/i, (_, start, user) => `${start}${note(kind, user)}@`);
      rest = rest.replace(/;([^=;/]*)=([^;/]*)/g, (whole, name, value) => (secretName(decodeName(name)) ? `;${name}=${note(kind, value)}` : whole));
      rest = keyForms(rest, kind);
      if (query !== null) query = pairs(query, kind, true, depth);
      if (fragment !== null) {
        // #access_token=… and #/route?token=…
        const inner = fragment.indexOf('?');
        fragment = inner < 0 ? pairs(fragment, kind, true, depth) : `${keyForms(fragment.slice(0, inner), kind)}?${pairs(fragment.slice(inner + 1), kind, true, depth)}`;
      }
      return `${rest}${query === null ? '' : `?${query}`}${fragment === null ? '' : `#${fragment}`}`;
    }

    // Fields and headers whose whole value is an address, which may be relative: callback?code=….
    const ADDRESS_NAMES = new Set(['url', 'uri', 'path', 'location', 'contentlocation', 'referer', 'referrer', 'redirecturl', 'xoriginalurl', 'xoriginaluri', 'xforwardeduri', 'xrewriteurl', 'title']);

    // Text that may be or hold addresses, such as a header value or a page title.
    function addresses(text, name = '') {
      if (!/[?#@;=.]/.test(text)) return text;
      if (!/\s/.test(text) && (ADDRESS_NAMES.has(squeeze(name)) || /^\/(?!\*)/.test(text))) return address(text);
      let out = text.replace(/\b(?:https?|wss?|ftp):\/\/[^\s"'<>]+/gi, (found) => address(found));
      // Those without a computer's name, as in Link: </next?token=…>; rel=next and report-uri /r?key=….
      out = out.replace(/(?<![^\s<"'(=,])\/[^\s"'<>?=(,;]{0,2000}\?[^\s"'<>]+?(?=[;,]?(?:[\s"'<>]|$))/g, (found) => address(found));
      if (/^refresh$/i.test(name)) out = out.replace(/(\burl=["']?)([^\s"']+)/i, (_, start, target) => `${start}${address(target)}`);
      return keyForms(out, 'urls');
    }

    const cookiePair = (pair) => {
      const at = pair.indexOf('=');
      const name = at < 0 ? '' : pair.slice(0, at + 1);
      const value = at < 0 ? pair : pair.slice(at + 1);
      const lead = value.match(/^\s*/)[0];
      return `${name}${lead}${note('cookies', value.slice(lead.length).trimEnd())}`;
    };

    function header(name, value) {
      const plain = name.toLowerCase();
      if (plain === 'cookie' || plain === 'cookie2') return options.cookies ? value.split(';').map((pair) => (pair.trim() ? cookiePair(pair) : pair)).join(';') : value;
      // Browsers join repeated Set-Cookie headers with line breaks.
      if (plain === 'set-cookie' || plain === 'set-cookie2') return options.cookies ? value.split('\n').map((line) => { const [first, ...attributes] = line.split(';'); return [first.trim() ? cookiePair(first) : first, ...attributes].join(';'); }).join('\n') : value;
      let text = value;
      if (options.headers) {
        if (secretHeader(name)) {
          const scheme = text.match(SCHEME);
          return scheme ? `${scheme[0]}${note('headers', text.slice(scheme[0].length))}` : note('headers', text);
        }
        // Browsers can set no other header for a WebSocket, so keys are passed as a "protocol".
        if (plain === 'sec-websocket-protocol') {
          let speaks = false;
          text = text.split(',').map((item) => {
            const [, start, value] = /^(\s*(?:base64url\.bearer\.authorization\.k8s\.io\.)?)(.*)$/s.exec(item);
            const taken = speaks || start.trim() || (value.length >= 20 && /\d/.test(value) && /[a-z]/i.test(value) && !/^[a-z\d]+(?:[.-][a-z\d]+)+$/.test(value));
            speaks = /(?:^|[^a-z])(?:auth\w*|bearer|jwt)$|token$|api-?key$/i.test(value);
            return taken && value ? start + note('headers', value) : item;
          }).join(',');
        }
        text = keyForms(text, 'headers');
      }
      return options.urls ? addresses(text, name) : text;
    }

    /* Bodies: the values of fields with secret names, and keys known by their form. */

    const isNumber = (name) => { const plain = squeeze(name); return /^(?:otp|totp|cvv|cvc|cardnumber)$/.test(plain) || isCode(plain) || (kindOf(plain) === 'password' && !isAbout(plain)); };
    // A name in JSON may be written with \\u015f for ş, and in JSON within JSON with \\\\u015f.
    const fieldName = (name) => (name.includes('\\') ? name.replace(/\\+u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))) : name);
    // csrfToken: '…' and token = "…" in scripts.
    const SCRIPT_FIELD = /((?<![\p{L}\p{N}_$])([\p{L}\p{N}_$]{2,60})\s*[:=]\s*(["']))([^"'\\\s]{12}[^"'\\\s]*)(?=\3)/gu;
    /* What an answer says beside such a name without giving it away: "password": "Your password" of a page's
       own words, "credentials": "include" and "token": "token" in settings and scripts, and the texts of a
       translation, where the name is a sentence: "Enter a password first": "…". */
    const label = (name, value, side) => side === 'response' && (/^(?:true|false|null|none|undefined|include|omit|same-origin)$/i.test(value) || (!/\d/.test(value) && squeeze(value) === squeeze(name)) || (/\S\s+\S+\s+\S/.test(name) && /\s/.test(value) && !/\d/.test(value)) || (kindOf(squeeze(name)) === 'password' && isLabel(value)));
    const XML_FIELD = /(<(?:[\w.-]{1,60}:)?([\p{L}\p{N}_.-]{1,100})(?:\s[^<>]*)?>)([^<>]+)(?=<\/)/gu;
    const XML_DATA = /(<(?:[\w.-]{1,60}:)?([\p{L}\p{N}_.-]{1,100})(?:\s[^<>]*)?>\s*<!\[CDATA\[)([^\]]+)(?=\]\]>)/gu;
    const HTML_TAG = /<(?:input|meta)\b[^<>]*>/gi;
    const attribute = (tag, wanted) => tag.match(new RegExp(`\\s${wanted}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));

    // The fields of an object called "password" or "session" that hold the thing itself.
    const DEEP_INSIDE = /^(?:value|raw|plain|plaintext)$/;
    const INSIDE = /^(?:value|raw|plain|plaintext|current|new|old|hash)$/;
    const isInside = (name, value) => { const plain = squeeze(name); return INSIDE.test(plain) || (/^(?:id|text|data|content)$/.test(plain) && value.length > 7 && /\d/.test(value)); };
    // The tokens of a language model are short pieces of words.
    const leastOf = (name) => (/tokens$/.test(squeeze(name)) ? 16 : 1);
    const digits = /-?\d[\d.eE+-]*/y;
    const space = (text, from) => { let at = from; while (at < text.length && /\s/.test(text[at])) at += 1; return at; };

    /* "password": "…" in JSON, by hand: a pattern would overflow on long values.
       With inner, the same inside a JSON text that is itself a string, where quotes
       are written \" and a quote within a value \\\". */
    function jsonFields(text, inner, side, mark = inner ? '\\"' : '"') {
      // Where the string that starts at "from" ends, or -1.
      const closing = (from, limit) => {
        if (mark.length > 2) { const at = text.indexOf(mark, from); return at <= limit ? at : -1; }
        for (let at = text.indexOf('"', from); at >= 0 && at <= limit; at = text.indexOf('"', at + 1)) {
          let slashes = 0;
          while (at - slashes - 1 >= from && text[at - slashes - 1] === '\\') slashes += 1;
          if (inner ? slashes % 4 === 1 : slashes % 2 === 0) return inner ? at - 1 : at;
          if (inner && slashes % 2 === 0) return -1;
        }
        return -1;
      };
      /* "token": { "value": "…" }, "accessTokens": [{ "value": "…" }]: the objects and lists with secret names
         around the place reached so far, the innermost last. "depth" counts the brackets since the outermost. */
      const around = [];
      let depth = 0;
      let seen = 0;
      const reach = (place) => {
        while (around.length && seen < place) {
          const letter = text[seen];
          if (text.startsWith(mark, seen)) { const last = closing(seen + mark.length, Infinity); seen = last < 0 ? text.length : last + mark.length; continue; }
          // In JSON within JSON a bare quote is where the inner text ends, cut off or not.
          if (letter === '"' && mark === '\\"') around.length = 0;
          else if (letter === '{' || letter === '[') depth += 1;
          else if (letter === '}' || letter === ']') { depth -= 1; if (depth < around.at(-1).depth) around.pop(); }
          seen += 1;
        }
      };
      const enter = (place, name, isList) => {
        reach(place);
        if (!around.length) { depth = 0; seen = place; }
        if (seen > place) return;
        depth += 1;
        seen = place + 1;
        around.push({ depth, fields: depth + (isList ? 1 : 0), isList, least: leastOf(name), isNumber: isNumber(name) });
      };
      // Whether a field of such an object is the thing itself. Further in, only names such as "value" say so: session.user.id is kept.
      const holds = (at, name, value, asNumber = false) => {
        reach(at);
        const nearest = around.at(-1);
        if (!nearest || value.length < nearest.least) return false;
        const isNear = depth === nearest.fields;
        if (asNumber) return isNear && nearest.isNumber && INSIDE.test(squeeze(name));
        return DEEP_INSIDE.test(squeeze(name)) || (isNear && (nearest.isList ? INSIDE.test(squeeze(name)) : isInside(name, value)));
      };
      const parts = [];
      let done = 0;
      const change = (from, to, value) => { parts.push(text.slice(done, from), value); done = to; };
      for (let at = text.indexOf(mark); at >= 0;) {
        const start = at + mark.length;
        const end = closing(start, start + 101);
        let next = start;
        const colon = end > start ? space(text, end + mark.length) : -1;
        if (colon >= 0 && text[colon] === ':') {
          const name = fieldName(text.slice(start, end));
          const place = space(text, colon + 1);
          if (text.startsWith(mark, place)) {
            const from = place + mark.length;
            const last = closing(from, Infinity);
            const to = last < 0 ? text.length : last;
            const value = text.slice(from, to);
            if (value && (secretName(name) || holds(at, name, value)) && !label(name, value, side)) change(from, to, note('fields', value));
            next = to + mark.length;
          } else if (text[place] === '{') {
            if (secretName(name)) enter(place, name, false);
          } else if (text[place] === '[' && (secretName(name) || holds(at, name, 'x'.repeat(16)))) {
            // A list of them: "recoveryCodes": ["…", "…"].
            const least = secretName(name) ? leastOf(name) : around.at(-1).least;
            if (secretName(name)) enter(place, name, true);
            next = place + 1;
            for (let item = space(text, next); text.startsWith(mark, item);) {
              const from = item + mark.length;
              const stop = closing(from, Infinity);
              const to = stop < 0 ? text.length : stop;
              const value = text.slice(from, to);
              if (value.length >= least && !label(name, value, side)) change(from, to, note('fields', value));
              next = to + mark.length;
              item = space(text, next);
              if (text[item] !== ',') break;
              item = space(text, item + 1);
            }
          } else if (!inner && (isNumber(name) || holds(at, name, '0'.repeat(16), true))) {
            digits.lastIndex = place;
            const number = digits.exec(text);
            if (number) { change(place, place + number[0].length, `"${note('fields', number[0])}"`); next = place + number[0].length; }
          }
        }
        at = next > text.length ? -1 : text.indexOf(mark, next);
      }
      return done ? parts.join('') + text.slice(done) : text;
    }

    function multipart(text) {
      return text.split(/(?=^--)/m).map((part) => {
        const end = part.search(/\r?\n\r?\n/);
        if (end < 0) return part;
        const name = part.slice(0, end).match(/^content-disposition:[^\n]*?\bname=(?:"([^"\n]*)"|([^\s;"]+))/im);
        if (!name || !secretName(decodeName(name[1] ?? name[2]))) return part;
        const start = end + part.slice(end).match(/^\r?\n\r?\n/)[0].length;
        const stop = part.trimEnd().length;
        return stop > start ? `${part.slice(0, start)}${note('fields', part.slice(start, stop))}${part.slice(stop)}` : part;
      }).join('');
    }

    // A body that cannot be looked through is taken out whole.
    function bodyText(text, mime, side) {
      try { return searchBody(text, mime, side); } catch { return note('fields', text); }
    }

    function searchBody(text, mime, side = 'request') {
      // An address alone is no form, though it may read like one: https://…?wait=true.
      const alone = /^\s*[a-z][a-z\d+.-]{0,30}:\\?\/\\?\//i.test(text);
      if (!alone && (/form-urlencoded/i.test(mime) || (!/[\s"<{]/.test(text) && /^[^=&]+=/.test(text)))) return pairs(text, 'fields', false, 0);
      let out = text;
      if (/multipart\//i.test(mime)) out = multipart(out);
      if (out.includes('"')) {
        out = jsonFields(out, false, side);
        if (out.includes('\\"')) out = jsonFields(out, true, side);
      }
      // The same in the text of a script, where quotes are written \x22 or \u0022.
      for (const mark of ['\\x22', '\\u0022']) if (out.includes(mark)) out = jsonFields(out, true, side, mark);
      if (out.includes('<')) {
        for (const pattern of [XML_FIELD, XML_DATA]) out = out.replace(pattern, (whole, start, name, value) => (value.trim() && secretName(name) && !label(name, value, side) ? `${start}${note('fields', value)}` : whole));
        out = out.replace(HTML_TAG, (tag) => {
          const name = attribute(tag, 'name');
          const value = attribute(tag, /^<i/i.test(tag) ? 'value' : 'content');
          const content = value && (value[1] ?? value[2] ?? value[3]);
          if (!name || !content || !secretName(name[1] ?? name[2] ?? name[3])) return tag;
          const at = value.index + value[0].lastIndexOf(content);
          return `${tag.slice(0, at)}${note('fields', content)}${tag.slice(at + content.length)}`;
        });
      }
      out = out.replace(SCRIPT_FIELD, (whole, start, name, quote, value) => (/\d/.test(value) && /[a-z]/i.test(value) && secretName(name) ? `${start}${note('fields', value)}` : whole));
      out = out.replace(/\b(?:https?|wss?):(?:\/\/|\\\/\\\/)[^\s"'<>]+/gi, (found) => (found.includes('=') || found.includes('@') ? address(found, 'fields') : found));
      return keyForms(out, 'fields');
    }

    return { places, values, distinct, note, drop, header, address, addresses, bodyText, label };
  }

  /* ---------- Base64 bodies ---------- */

  const TEXT_TYPE = /^(?:text\/|application\/(?:[\w.+-]*(?:json|xml|javascript|ecmascript|graphql|x-www-form-urlencoded|yaml)))|\+(?:json|xml)\b/i;
  function fromBase64(text) {
    try {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let at = 0; at < bytes.length; at += 1) bytes[at] = binary.charCodeAt(at);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch { return null; }
  }
  function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
    return btoa(binary);
  }

  /* ---------- Walking the document ---------- */

  const BODY_OF = { request: 'requestBodies', response: 'responseBodies' };

  const ROWS = [[/headers$/i, 'headers'], [/cookies$/i, 'cookies'], [/^querystring$/i, 'query'], [/^params$/i, 'params'], [/websocketmessages$/i, 'messages']];

  // What was found in the long bodies of a recording when it was opened, for its copy.
  const seen = new WeakMap(); // document -> Map(text -> places)

  // Visits every string of the document once. With write, the document is changed in place.
  async function sweep(root, options, remover, { write, keepGoing, memory = new Map() }) {
    // [node, inside a request or a response, a field already dealt with, the same for the items of a list]
    const waiting = [[root, 'request', null, null]];
    let turn = Date.now();
    let steps = 0;
    let stopped = false;
    // Only what was cleaned is written, so a value of an unexpected type stays as it was.
    const put = (holder, key, before, after) => { if (write && before !== after) holder[key] = after; };
    while (waiting.length) {
      const [node, side, done, itemDone] = waiting.pop();
      if ((steps += 1) % 64 === 0 && Date.now() - turn > TURN) {
        await pause();
        if (!keepGoing()) return false;
        turn = Date.now();
      }
      for (const key of Object.keys(node)) {
        if (stopped) return false;
        if (key === done) continue;
        const value = node[key];
        const here = key === 'request' || key === 'response' ? key : side;
        if (Array.isArray(value)) {
          const kind = (ROWS.find(([name]) => name.test(key)) || [])[1];
          if (kind) for (const item of value) if (isObject(item)) await row(kind, item, here);
          waiting.push([value, here, null, kind ? (kind === 'messages' ? 'data' : 'value') : null]);
        } else if (isObject(value)) {
          const holdsBody = key === 'postData' || key === 'content';
          if (holdsBody) await body(value, key === 'postData' ? 'request' : 'response');
          waiting.push([value, here, holdsBody ? 'text' : itemDone, null]);
        } else if (typeof value === 'string') {
          // Notes, and what browsers and programs add of their own.
          const own = options.fields && value.length > 5 && (key === 'comment' || (key[0] === '_' && /[\s:=]/.test(value)));
          const plain = plainField(key, value);
          put(node, key, value, own ? await text(plain, 'text/plain', here) : plain);
        }
      }
    }
    return !stopped;

    /* The rules above know fields by the way their format writes them. What is left is looked through once
       more by the rules of the Sensitive Data Scanner, which also know YAML, GraphQL in JSON, plain text,
       { "name": "password", "value": "…" } and keys by their own form. */
    async function text(source, mime, side) {
      const first = remover.bodyText(source, mime, side);
      if (first.length < 6 || /^(?:image|font|audio|video)\//i.test(mime)) return first;
      const { inspect, groupOf } = window.ToolkitSensitive;
      let hits = memory.get(first);
      if (!hits) {
        const found = await inspect(first, { secrets: true, keepGoing });
        if (!found) { stopped = true; return source; }
        hits = window.ToolkitPatterns.settle(found.found).filter((hit) => groupOf(hit.kind) === 'secret');
        if (first.length > 10000) memory.set(first, hits);
      }
      const parts = [];
      let at = 0;
      for (const hit of hits) {
        const value = first.slice(hit.from, hit.to);
        if (value.includes(REMOVED) || (hit.name && remover.label(hit.name, value, side))) continue;
        parts.push(first.slice(at, hit.from), remover.note('fields', value));
        at = hit.to;
      }
      return at ? parts.join('') + first.slice(at) : first;
    }

    async function row(kind, item, side) {
      if (kind === 'messages') { await message(item); return; }
      if (!('value' in item)) return;
      const before = string(item.value);
      const name = string(item.name);
      let after = before;
      if (kind === 'headers') after = remover.header(name, before);
      else if (kind === 'cookies') after = options.cookies ? remover.note('cookies', before) : before;
      else if (kind === 'query') after = options.urls ? queryValue(name, before) : before;
      else if (options.requestBodies) after = before && remover.drop();
      else if (options.fields) after = secretName(name) ? remover.note('fields', before) : await text(before, 'text/plain', side);
      put(item, 'value', before, after);
    }

    function queryValue(name, text) {
      const encoded = encode(text);
      const cleaned = remover.address(`?${encode(name)}=${encoded}`);
      const value = cleaned.slice(cleaned.indexOf('=') + 1);
      if (value === encoded) return text;
      return decode(value);
    }

    function plainField(key, value) {
      if (/^(?:set-)?cookie$/i.test(key) || secretHeader(key)) return remover.header(key, value);
      return options.urls ? remover.addresses(value, key) : value;
    }

    async function message(item) {
      if (typeof item.data !== 'string' || !item.data) return;
      const side = item.type === 'receive' ? 'response' : 'request';
      if (options[BODY_OF[side]]) { put(item, 'data', item.data, remover.drop()); return; }
      if (!options.fields) return;
      // A binary message is written in Base64, and often is a text all the same.
      const plain = item.opcode === 2 ? fromBase64(item.data) : null;
      if (plain === null) { put(item, 'data', item.data, await text(item.data, 'text/plain', side)); return; }
      const cleaned = await text(plain, 'text/plain', side);
      if (cleaned !== plain) put(item, 'data', item.data, toBase64(cleaned));
    }

    async function body(holder, side) {
      if (typeof holder.text !== 'string' || holder.text === '') return;
      if (options[BODY_OF[side]]) {
        remover.drop();
        if (!write) return;
        if (side === 'response') { delete holder.text; delete holder.encoding; holder.comment = 'Body removed'; } else holder.text = REMOVED;
        return;
      }
      if (!options.fields) return;
      const mime = string(holder.mimeType);
      if (holder.encoding === 'base64') {
        const plain = TEXT_TYPE.test(mime) ? fromBase64(holder.text) : null;
        if (plain === null) return;
        const cleaned = await text(plain, mime, side);
        if (cleaned !== plain) put(holder, 'text', holder.text, toBase64(cleaned));
      } else put(holder, 'text', holder.text, await text(holder.text, mime, side));
    }
  }

  /* ---------- The same value elsewhere ---------- */

  // Only values long and mixed enough that finding them again is no accident.
  const COMMON = /^(?:undefined|password|required|optional|disabled|passwords|anonymous|localhost|function)$/i;
  function worthFinding(value, kind) {
    if (COMMON.test(value) || /^\d{4}-\d\d-\d\d|^\w{3}, \d\d/.test(value)) return false;
    const mixed = /\d/.test(value) && /\p{L}/u.test(value);
    return kind === 'fields' ? value.length >= 8 : kind === 'headers' ? value.length >= 8 && (mixed || value.length >= 20) : value.length >= 12 && mixed;
  }

  /* Finds any of many values in a text in one pass, the longest where several
     fit. A rolling hash of eight characters picks the places to look at; there
     the values with that start, in order, are searched by halves. Values that
     begin with one another know the longest one inside them, so that thousands
     of similar values cost little more than one. */
  function createFinder(values) {
    const WIDTH = 8;
    const FACTOR = 31;
    const flags = new Uint8Array(1 << 16);
    const starts = new Map(); // first eight characters -> { list, inner, longest }
    let power = 1;
    for (let n = 1; n < WIDTH; n += 1) power = Math.imul(power, FACTOR);
    const slot = (hash) => (hash ^ (hash >>> 16)) & 0xffff;
    for (const value of [...new Set(values)].filter((item) => item.length >= WIDTH).sort((a, b) => (a < b ? -1 : 1))) {
      let hash = 0;
      for (let at = 0; at < WIDTH; at += 1) hash = (Math.imul(hash, FACTOR) + value.charCodeAt(at)) | 0;
      flags[slot(hash)] = 1;
      const start = value.slice(0, WIDTH);
      if (!starts.has(start)) starts.set(start, { list: [], inner: [], longest: 0 });
      const group = starts.get(start);
      // In order, a value comes right after those it begins with and their other followers.
      let inner = group.list.length - 1;
      while (inner >= 0 && !value.startsWith(group.list[inner])) inner = group.inner[inner];
      group.list.push(value);
      group.inner.push(inner);
      group.longest = Math.max(group.longest, value.length);
    }

    function valueAt(text, from) {
      const group = starts.get(text.slice(from, from + WIDTH));
      if (!group) return null;
      const here = text.slice(from, from + group.longest);
      let low = 0;
      let high = group.list.length;
      while (low < high) { const middle = (low + high) >> 1; if (group.list[middle] <= here) low = middle + 1; else high = middle; }
      if (!low) return null;
      const near = group.list[low - 1];
      let same = 0;
      while (same < near.length && near.charCodeAt(same) === here.charCodeAt(same)) same += 1;
      let index = low - 1;
      while (index >= 0 && group.list[index].length > same) index = group.inner[index];
      return index < 0 ? null : group.list[index];
    }

    // breathe() is awaited now and then, and stops the work when it gives false.
    return async function replace(text, stand, breathe = null) {
      if (text.length < WIDTH || !starts.size) return text;
      const parts = [];
      let done = 0;
      let hash = 0;
      let looked = 0;
      for (let at = 0; at < WIDTH - 1; at += 1) hash = (Math.imul(hash, FACTOR) + text.charCodeAt(at)) | 0;
      for (let end = WIDTH - 1; end < text.length; end += 1) {
        hash = (Math.imul(hash, FACTOR) + text.charCodeAt(end)) | 0;
        const from = end - WIDTH + 1;
        if (flags[slot(hash)] && from >= done) {
          const found = valueAt(text, from);
          if (found) { parts.push(text.slice(done, from), stand(found)); done = from + found.length; }
          looked += 1;
          if (looked > 2000) { looked = 0; if (breathe && !(await breathe())) return null; }
        }
        hash = (hash - Math.imul(text.charCodeAt(from), power)) | 0;
      }
      return done ? parts.join('') + text.slice(done) : text;
    };
  }

  // The ways a value may be written elsewhere: as it is, percent-encoded or decoded, or inside JSON.
  function spellings(values) {
    const all = new Set();
    for (const [value, kind] of values) {
      if (!worthFinding(value, kind)) continue;
      const plain = decode(value);
      const unescaped = value.replace(/\\(["\\/])/g, '$1');
      for (const form of [value, plain, unescaped, encode(plain), encode(unescaped), JSON.stringify(plain).slice(1, -1), unescaped.replace(/\//g, '\\/')]) if (form.length >= 8 && form !== REMOVED) all.add(form);
    }
    return [...all];
  }

  // Fields that programs read by their exact words are left alone.
  const STRUCTURE = new Set(['startedDateTime', 'mimeType', 'httpVersion', 'method', 'encoding', 'expires', 'version', 'name', 'id', 'pageref']);

  async function removeElsewhere(root, remover, { keepGoing }) {
    const replace = createFinder(spellings(remover.values));
    const stand = () => { remover.places.elsewhere += 1; return REMOVED; };
    let turn = Date.now();
    const breathe = async () => {
      if (Date.now() - turn <= TURN) return true;
      await pause();
      turn = Date.now();
      return keepGoing();
    };
    const waiting = [root];
    while (waiting.length) {
      const node = waiting.pop();
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (value !== null && typeof value === 'object') { waiting.push(value); continue; }
        if (typeof value !== 'string' || value.length < 8 || STRUCTURE.has(key)) continue;
        const packed = key === 'text' && node.encoding === 'base64';
        const text = packed ? fromBase64(value) : value;
        if (text === null) continue;
        const cleaned = await replace(text, stand, breathe);
        if (cleaned === null || !(await breathe())) return false;
        if (cleaned !== text) node[key] = packed ? toBase64(cleaned) : cleaned;
      }
    }
    return true;
  }

  /* ---------- Reading ---------- */

  function parse(text) {
    let document;
    try { document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch (error) {
      const failure = new HarError(/^\s*[{[]/.test(text) ? 'damaged' : 'not-json');
      failure.cause = error;
      throw failure;
    }
    if (!isObject(document) || !isObject(document.log) || !Array.isArray(document.log.entries)) throw new HarError('not-har');
    return document;
  }

  const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const positive = (value) => (finite(value) !== null && value >= 0 ? value : null);
  const PHASES = ['blocked', 'dns', 'connect', 'ssl', 'send', 'wait', 'receive'];

  const headerValue = (headers, name) => { const found = list(headers).find((item) => isObject(item) && string(item.name).toLowerCase() === name); return found ? string(found.value) : null; };

  function typeOf(mime, path, resource) {
    const plain = mime.toLowerCase().split(';')[0].trim();
    if (/websocket/i.test(resource)) return 'socket';
    if (/html/.test(plain)) return 'document';
    if (/css/.test(plain)) return 'style';
    if (/javascript|ecmascript/.test(plain)) return 'script';
    if (/^image\//.test(plain)) return 'image';
    if (/^font\/|font-|opentype|truetype/.test(plain)) return 'font';
    if (/^(?:audio|video)\//.test(plain)) return 'media';
    if (/json|xml|graphql|protobuf|grpc/.test(plain)) return 'data';
    if (!plain && /\.(?:woff2?|ttf|otf)$/i.test(path)) return 'font';
    return 'other';
  }

  function describeEntry(entry, index) {
    const request = isObject(entry.request) ? entry.request : {};
    const response = isObject(entry.response) ? entry.response : {};
    const content = isObject(response.content) ? response.content : {};
    const url = string(request.url);
    const parts = url.match(/^([a-z][a-z0-9+.-]*):\/\/(?:[^/?#]*@)?([^/?#]*)([^?#]*)/i);
    const timings = {};
    const given = isObject(entry.timings) ? entry.timings : {};
    for (const phase of PHASES) timings[phase] = positive(given[phase]);
    // The TLS handshake is part of "connect", so it is not added again.
    const sum = PHASES.reduce((total, phase) => total + (phase === 'ssl' ? 0 : timings[phase] || 0), 0);
    const time = positive(entry.time) ?? (sum || null);
    const start = Date.parse(string(entry.startedDateTime));
    const status = positive(response.status) ?? 0;
    const cached = Boolean(entry._fromCache);
    const headersSize = positive(response.headersSize);
    const bodySize = positive(response.bodySize);
    const transferred = cached ? 0 : positive(response._transferSize) ?? (bodySize === null ? null : bodySize + (headersSize || 0));
    const mime = string(content.mimeType) || headerValue(response.headers, 'content-type') || '';
    const path = parts ? parts[3] || '/' : url;
    const error = string(response._error) || string(entry._error) || string(response._failureText);
    return {
      index, method: string(request.method) || '?', url, scheme: parts ? parts[1].toLowerCase() : '', host: parts ? parts[2] : '', path, status, statusText: string(response.statusText), version: string(response.httpVersion) || string(request.httpVersion),
      mime, type: typeOf(mime, path, string(entry._resourceType)), start: Number.isNaN(start) ? null : start, time, timings, transferred, size: positive(content.size), encoding: headerValue(response.headers, 'content-encoding') || '',
      cached, error, address: string(entry.serverIPAddress), redirect: string(response.redirectURL) || (status >= 300 && status < 400 ? headerValue(response.headers, 'location') || '' : ''), issues: []
    };
  }

  const DEFAULTS = Object.freeze({ cookies: true, headers: true, urls: true, fields: true, allParams: false, requestBodies: false, responseBodies: false });

  // One address without its keys, for reports.
  const cleanAddress = (url) => createRemover(DEFAULTS).address(url);

  const LOCAL = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\]|.*\.localhost)(?::\d+)?$/i;
  const COMPRESSIBLE = new Set(['document', 'style', 'script', 'data']);

  function review(entries, document) {
    const issues = [];
    const add = (level, code, found, values) => {
      if (!found.length) return;
      for (const entry of found) entry.issues.push(code);
      issues.push({ level, code, count: found.length, values });
    };
    const only = (test) => entries.filter(test);
    add('danger', 'server-error', only((entry) => entry.status >= 500));
    add('warning', 'failed', only((entry) => entry.status === 0 && !entry.cached));
    add('warning', 'client-error', only((entry) => entry.status >= 400 && entry.status < 500));
    add('warning', 'insecure', only((entry) => ['http', 'ws'].includes(entry.scheme) && !LOCAL.test(entry.host)));
    add('warning', 'slow', only((entry) => entry.time !== null && entry.time >= SLOW && entry.type !== 'socket'));
    add('warning', 'large', only((entry) => (entry.transferred ?? entry.size ?? 0) >= LARGE));
    add('warning', 'key-in-path', only((entry) => ['document', 'data', 'other'].includes(entry.type) && hasKey(cleanAddress(entry.path))));
    add('info', 'uncompressed', only((entry) => COMPRESSIBLE.has(entry.type) && !entry.encoding && !entry.cached && entry.status === 200 && (entry.size || 0) >= 10240 && (entry.transferred === null || entry.transferred >= entry.size)));
    add('info', 'redirect', only((entry) => entry.status >= 300 && entry.status < 400 && entry.status !== 304));
    const seen = new Map();
    add('info', 'repeated', only((entry) => {
      if (entry.method !== 'GET' || entry.status !== 200 || entry.cached || entry.type === 'socket' || !entry.url) return false;
      const before = seen.has(entry.url);
      seen.set(entry.url, true);
      return before;
    }));
    const damaged = list(document.log.entries).length - entries.length;
    if (damaged) issues.push({ level: 'warning', code: 'unreadable', count: damaged });
    return issues;
  }

  // What the recording holds that should not be passed on, counted without changing anything.
  async function findSecrets(document, keepGoing) {
    const remover = createRemover(DEFAULTS);
    const memory = new Map();
    if (!(await sweep(document, DEFAULTS, remover, { write: false, keepGoing, memory }))) return null;
    seen.set(document, memory);
    const bodies = { request: 0, response: 0, messages: 0 };
    for (const entry of document.log.entries) {
      if (!isObject(entry)) continue;
      const post = isObject(entry.request) && isObject(entry.request.postData) ? entry.request.postData : {};
      if (string(post.text) || list(post.params).length) bodies.request += 1;
      if (isObject(entry.response) && isObject(entry.response.content) && string(entry.response.content.text)) bodies.response += 1;
      bodies.messages += list(entry._webSocketMessages).length;
    }
    const distinct = Object.fromEntries(Object.entries(remover.distinct).map(([kind, found]) => [kind, found.size]));
    return { places: remover.places, distinct, bodies };
  }

  // Resolves to the described recording, or to null when keepGoing() says to stop.
  async function open(file, { keepGoing = () => true } = {}) {
    if (!file.size) throw new HarError('empty');
    if (file.size > MAX_BYTES) throw new HarError('too-large');
    const text = await file.text();
    if (!keepGoing()) return null;
    const document = parse(text);
    const { log } = document;
    const entries = [];
    log.entries.forEach((entry, index) => { if (isObject(entry) && isObject(entry.request)) entries.push(describeEntry(entry, index)); });
    const secrets = await findSecrets(document, keepGoing);
    if (!secrets) return null;
    const starts = entries.filter((entry) => entry.start !== null);
    const first = starts.reduce((least, entry) => Math.min(least, entry.start), Infinity);
    const last = starts.reduce((most, entry) => Math.max(most, entry.start + (entry.time || 0)), -Infinity);
    const known = entries.filter((entry) => entry.transferred !== null);
    const program = (value) => (isObject(value) ? [string(value.name), string(value.version)].filter(Boolean).join(' ') : '');
    return {
      document, entries, issues: review(entries, document), secrets, version: string(log.version), creator: program(log.creator), browser: program(log.browser), pages: list(log.pages).length,
      start: starts.length ? first : null, duration: starts.length ? last - first : null, hosts: new Set(entries.map((entry) => entry.host).filter(Boolean)).size,
      transferred: known.reduce((total, entry) => total + entry.transferred, 0), transferKnown: known.length === entries.length
    };
  }

  // A cleaned copy as text, with how much was taken out of where. The recording itself stays as it is.
  async function clean(har, options = {}, { keepGoing = () => true } = {}) {
    const chosen = { ...DEFAULTS, ...options };
    const remover = createRemover(chosen);
    let copy;
    try { copy = JSON.parse(JSON.stringify(har.document)); } catch { throw new HarError('too-deep'); }
    if (!(await sweep(copy, chosen, remover, { write: true, keepGoing, memory: seen.get(har.document) }))) return null;
    if (!(await removeElsewhere(copy, remover, { keepGoing }))) return null;
    let text;
    try { text = JSON.stringify(copy, null, 2); } catch { throw new HarError('too-deep'); }
    return { text, places: remover.places };
  }

  // The text of a body: { text, binary }; null when the recording holds none.
  function bodyOf(holder) {
    if (!isObject(holder) || !string(holder.text)) return null;
    if (holder.encoding !== 'base64') return { text: string(holder.text), binary: false };
    const text = fromBase64(string(holder.text));
    return text === null ? { text: '', binary: true } : { text, binary: false };
  }

  window.ToolkitHar = Object.freeze({ open, clean, cleanAddress, bodyOf, secretName, createFinder, HarError, DEFAULTS, REMOVED, PHASES, SLOW, LARGE });
}());
