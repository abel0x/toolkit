/* Toolkit: assets/js/tools/curl-converter.js
   A curl command to JavaScript fetch, Python requests, Go net/http or PHP's
   cURL extension. The command is split the way bash splits it (quotes,
   $'...' strings, backslash escapes and line continuations), as browsers
   copy it with "Copy as cURL (bash)". Every option is read by name; the ones
   a target cannot express are listed under the result instead of dropped
   silently. */
(function initCurlConverter() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  class InputError extends Error {}

  /* Splitting the command */

  const ANSI_ESCAPES = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

  // $'...' strings: the escapes bash itself understands.
  function readAnsiC(text, start) {
    let value = '';
    let index = start;
    while (index < text.length && text[index] !== "'") {
      if (text[index] !== '\\') { value += text[index]; index += 1; continue; }
      const next = text[index + 1];
      let match;
      if (next in ANSI_ESCAPES) { value += ANSI_ESCAPES[next]; index += 2; }
      else if ((match = /^x([0-9a-fA-F]{1,2})/.exec(text.slice(index + 1)))) { value += String.fromCharCode(parseInt(match[1], 16)); index += 1 + match[0].length; }
      else if ((match = /^u([0-9a-fA-F]{1,4})/.exec(text.slice(index + 1))) || (match = /^U([0-9a-fA-F]{1,8})/.exec(text.slice(index + 1)))) {
        value += String.fromCodePoint(Math.min(parseInt(match[1], 16), 0x10ffff)); index += 1 + match[0].length;
      } else if ((match = /^[0-7]{1,3}/.exec(text.slice(index + 1)))) { value += String.fromCharCode(parseInt(match[0], 8) & 0xff); index += 1 + match[0].length; }
      else { value += `\\${next ?? ''}`; index += 2; }
    }
    if (index >= text.length) throw new InputError('A single quote is not closed.');
    return [value, index + 1];
  }

  // Returns the words of the first command and whether anything followed it.
  function tokenize(text) {
    const words = [];
    let word = null;
    let index = 0;
    let rest = false;
    const end = () => { if (word !== null) { words.push(word); word = null; } };
    while (index < text.length) {
      const char = text[index];
      if (char === '\\' && (text[index + 1] === '\n' || (text[index + 1] === '\r' && text[index + 2] === '\n'))) {
        index += text[index + 1] === '\r' ? 3 : 2;
        continue;
      }
      if (/\s/.test(char)) { end(); index += 1; continue; }
      if (char === '#' && word === null) {
        while (index < text.length && text[index] !== '\n') index += 1;
        continue;
      }
      if ('|;&<>'.includes(char)) { end(); rest = text.slice(index).trim() !== ''; break; }
      word ??= '';
      if (char === "'") {
        const close = text.indexOf("'", index + 1);
        if (close === -1) throw new InputError('A single quote is not closed.');
        word += text.slice(index + 1, close);
        index = close + 1;
      } else if (char === '$' && text[index + 1] === "'") {
        const [value, next] = readAnsiC(text, index + 2);
        word += value;
        index = next;
      } else if (char === '"') {
        index += 1;
        while (index < text.length && text[index] !== '"') {
          if (text[index] === '\\' && '"\\$`\n'.includes(text[index + 1])) {
            if (text[index + 1] !== '\n') word += text[index + 1];
            index += 2;
          } else {
            word += text[index];
            index += 1;
          }
        }
        if (index >= text.length) throw new InputError('A double quote is not closed.');
        index += 1;
      } else if (char === '\\') {
        if (index + 1 < text.length) word += text[index + 1];
        index += 2;
      } else {
        word += char;
        index += 1;
      }
    }
    end();
    return { words, rest };
  }

  /* Reading curl's options */

  const SHORT = {
    X: 'request', H: 'header', d: 'data', F: 'form', u: 'user', b: 'cookie', A: 'user-agent', e: 'referer', G: 'get', I: 'head',
    L: 'location', k: 'insecure', s: 'silent', S: 'show-error', v: 'verbose', i: 'include', o: 'output', O: 'remote-name', m: 'max-time',
    x: 'proxy', f: 'fail', w: 'write-out', g: 'globoff', '#': 'progress-bar', E: 'cert', T: 'upload-file', r: 'range', c: 'cookie-jar',
    D: 'dump-header', U: 'proxy-user', N: 'no-buffer', n: 'netrc', K: 'config', 0: 'http1.0', 4: 'ipv4', 6: 'ipv6', j: 'junk-session-cookies',
    J: 'remote-header-name', R: 'remote-time', Y: 'speed-limit', y: 'speed-time', z: 'time-cond', C: 'continue-at', l: 'list-only', q: 'disable'
  };
  const WITH_VALUE = new Set(['request', 'header', 'data', 'data-raw', 'data-binary', 'data-ascii', 'data-urlencode', 'json', 'form', 'form-string',
    'user', 'cookie', 'user-agent', 'referer', 'output', 'max-time', 'connect-timeout', 'proxy', 'write-out', 'cert', 'key', 'cacert', 'capath',
    'upload-file', 'url', 'oauth2-bearer', 'cookie-jar', 'dump-header', 'range', 'retry', 'retry-delay', 'retry-max-time', 'resolve', 'connect-to',
    'proxy-user', 'time-cond', 'speed-time', 'speed-limit', 'continue-at', 'limit-rate', 'max-redirs', 'interface', 'unix-socket', 'trace',
    'trace-ascii', 'config', 'ciphers', 'tls-max', 'cert-type', 'key-type', 'pass', 'request-target', 'url-query', 'expect100-timeout',
    'keepalive-time', 'local-port', 'max-filesize', 'netrc-file', 'output-dir', 'aws-sigv4', 'variable', 'stderr', 'dns-servers', 'preproxy',
    'proxy-header', 'header-file', 'happy-eyeballs-timeout-ms', 'sasl-authzid', 'login-options', 'mail-from', 'mail-rcpt', 'ftp-port', 'quote']);
  // Options that change nothing the converted code needs.
  const QUIET = new Set(['silent', 'show-error', 'verbose', 'include', 'progress-bar', 'globoff', 'no-buffer', 'http1.0', 'http1.1', 'http2',
    'http2-prior-knowledge', 'http3', 'http3-only', 'ipv4', 'ipv6', 'fail', 'fail-with-body', 'no-progress-meter', 'max-redirs', 'location-trusted',
    'no-keepalive', 'tcp-nodelay', 'tcp-fastopen', 'path-as-is', 'raw', 'styled-output', 'no-styled-output', 'keepalive-time', 'expect100-timeout',
    'compressed', 'tr-encoding', 'trace', 'trace-ascii', 'stderr', 'remote-time', 'disable', 'junk-session-cookies', 'happy-eyeballs-timeout-ms']);

  const findHeader = (headers, name) => headers.find(([key]) => key.toLowerCase() === name.toLowerCase());

  function parseCurl(text) {
    const { words, rest } = tokenize(text);
    if (!words.length) throw new InputError('Paste a curl command.');
    if (!/(^|\/)curl(\.exe)?$/.test(words[0])) throw new InputError('The command does not start with curl.');
    const request = { urls: [], method: null, headers: [], data: [], form: [], get: false, head: false, follow: false, insecure: false,
      timeout: null, connectTimeout: null, compressed: false, proxy: null, auth: null, upload: null, query: [], notes: [] };
    if (rest) request.notes.push('Only the curl command was converted; what followed it on the line was left out.');
    const note = (message) => { if (!request.notes.includes(message)) request.notes.push(message); };

    const options = [];
    for (let index = 1; index < words.length; index += 1) {
      const word = words[index];
      if (word === '--') { request.urls.push(...words.slice(index + 1)); break; }
      if (word.startsWith('--') && word.length > 2) {
        let name = word.slice(2);
        if (name.startsWith('no-') && !WITH_VALUE.has(name) && !QUIET.has(name)) name = name.slice(3);
        if (WITH_VALUE.has(name)) {
          if (index + 1 >= words.length) throw new InputError(`${word} needs a value.`);
          options.push([name, words[index + 1], word]);
          index += 1;
        } else options.push([name, null, word]);
      } else if (word.startsWith('-') && word.length > 1) {
        // Short options can be bundled (-sSL) and take their value attached (-XPOST) or as the next word.
        for (let position = 1; position < word.length; position += 1) {
          const letter = word[position];
          const name = SHORT[letter];
          if (!name) { note(`Option -${letter} is not known and was left out.`); continue; }
          if (WITH_VALUE.has(name)) {
            let value = word.slice(position + 1);
            if (!value) {
              if (index + 1 >= words.length) throw new InputError(`-${letter} needs a value.`);
              value = words[index + 1];
              index += 1;
            }
            options.push([name, value, `-${letter}`]);
            break;
          }
          options.push([name, null, `-${letter}`]);
        }
      } else request.urls.push(word);
    }

    for (const [name, value, spelled] of options) {
      switch (name) {
        case 'request': request.method = value.toUpperCase(); break;
        case 'header': {
          const colon = value.indexOf(':');
          if (colon > 0) {
            const key = value.slice(0, colon).trim();
            const item = value.slice(colon + 1).trim();
            // "Name:" with nothing after it removes a header curl would add.
            if (item) request.headers.push([key, item]);
          } else if (value.endsWith(';')) request.headers.push([value.slice(0, -1).trim(), '']);
          else if (value.startsWith('@')) note('Headers read from a file (-H @file) were left out.');
          break;
        }
        case 'user-agent': request.headers.push(['User-Agent', value]); break;
        case 'referer': request.headers.push(['Referer', value.replace(/;auto$/, '')]); break;
        case 'cookie':
          if (value.includes('=')) request.headers.push(['Cookie', value]);
          else note(`Cookies read from the file ${value} were left out.`);
          break;
        case 'oauth2-bearer': request.headers.push(['Authorization', `Bearer ${value}`]); break;
        case 'range': request.headers.push(['Range', `bytes=${value}`]); break;
        case 'user': {
          const colon = value.indexOf(':');
          request.auth = colon === -1 ? [value, ''] : [value.slice(0, colon), value.slice(colon + 1)];
          if (colon === -1) note('-u gives no password; curl would ask for one, the code uses an empty password.');
          break;
        }
        case 'data': case 'data-ascii': case 'data-binary': case 'data-raw': case 'data-urlencode': case 'json':
          request.data.push({ kind: name, value });
          break;
        case 'form': case 'form-string': {
          const equals = value.indexOf('=');
          if (equals < 1) throw new InputError(`${spelled} ${value}: a form field needs name=value.`);
          const field = { name: value.slice(0, equals), value: value.slice(equals + 1), file: null, filename: null, type: null };
          if (name === 'form' && /^[@<]/.test(field.value)) {
            const parts = field.value.slice(1).split(';');
            field.file = parts[0];
            field.filename = parts[0].split(/[\\/]/).pop();
            for (const part of parts.slice(1)) {
              const [key, ...item] = part.split('=');
              if (key.trim() === 'type') field.type = item.join('=');
              if (key.trim() === 'filename') field.filename = item.join('=').replace(/^"|"$/g, '');
            }
            if (field.value.startsWith('<')) { field.filename = null; note(`The form field ${field.name} takes the contents of ${field.file}; the code sends it as a file.`); }
            field.value = null;
          }
          request.form.push(field);
          break;
        }
        case 'get': request.get = true; break;
        case 'head': request.head = true; break;
        case 'url': request.urls.push(value); break;
        case 'url-query': request.query.push(value); break;
        case 'location': request.follow = true; break;
        case 'insecure': request.insecure = true; break;
        case 'max-time': request.timeout = Number(value); break;
        case 'connect-timeout': request.connectTimeout = Number(value); break;
        case 'compressed': request.compressed = true; break;
        case 'proxy': request.proxy = value; break;
        case 'upload-file': request.upload = value; break;
        case 'output': case 'remote-name': case 'remote-header-name': case 'output-dir': note('Saving the response to a file (-o, -O) was left out.'); break;
        case 'write-out': note('-w (write-out) was left out.'); break;
        case 'retry': case 'retry-delay': case 'retry-max-time': note('Retries (--retry) were left out.'); break;
        case 'cert': case 'key': case 'cacert': case 'capath': case 'cert-type': case 'key-type': case 'pass': note('Client certificates and CA files were left out.'); break;
        case 'cookie-jar': note('Saving cookies (-c) was left out.'); break;
        case 'dump-header': note('Saving the response headers (-D) was left out.'); break;
        default:
          if (!QUIET.has(name)) note(`Option ${spelled} was left out.`);
      }
    }

    if (!request.urls.length) throw new InputError('The command has no URL.');
    if (request.urls.length > 1) note('The command has several URLs; only the first was converted.');
    let url = request.urls[0];
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
    if (request.form.length && request.data.length) throw new InputError('-F and -d cannot be used together.');

    // --data-urlencode and --url-query read "name=text", "=text" or "text" and
    // encode the text as curl does: a space as +, everything else but A-Z a-z 0-9
    // - . _ ~ as %XX ("+text" in --url-query is sent as written).
    const curlEscape = (text) => encodeURIComponent(text)
      .replace(/[!'()*]/g, (char) => `%${hex(char.charCodeAt(0), 2).toUpperCase()}`).replace(/%20/g, '+');
    const encodePair = (value) => {
      const equals = value.indexOf('=');
      if (equals === -1) return curlEscape(value);
      return `${equals ? value.slice(0, equals + 1) : ''}${curlEscape(value.slice(equals + 1))}`;
    };
    const queries = [];
    for (const value of request.query) {
      const equals = value.indexOf('=');
      const at = value.indexOf('@');
      if (value.startsWith('+')) queries.push(value.slice(1));
      else if (at !== -1 && (equals === -1 || at < equals)) note('--url-query with a file (@file) was left out.');
      else queries.push(encodePair(value));
    }

    // The body: -d values are joined with &, as curl does; --data-urlencode encodes its value.
    let body = null;
    const texts = [];
    let file = null;
    for (const { kind, value } of request.data) {
      if (kind === 'data-urlencode') {
        const equals = value.indexOf('=');
        const at = value.indexOf('@');
        if (at !== -1 && (equals === -1 || at < equals)) { note('--data-urlencode with a file (@file) was left out.'); continue; }
        texts.push(encodePair(value));
      } else if (kind !== 'data-raw' && value.startsWith('@')) {
        if (file || texts.length) note('Several -d values with a file (@file) are sent as text.');
        else if (kind === 'data' || kind === 'data-ascii') note('curl removes line breaks from a file sent with -d @file; the code sends the file as it is. --data-binary @file matches it.');
        if (!file && !texts.length) file = value.slice(1);
        else texts.push(value);
      } else texts.push(value);
    }
    if (file && texts.length) { texts.unshift(`@${file}`); file = null; }
    if (file) body = { type: 'file', path: file };
    else if (texts.length) body = { type: 'text', text: texts.join('&') };
    if (request.upload) {
      if (body) note('-T and -d cannot both send a body; -T was left out.');
      else body = { type: 'file', path: request.upload };
    }
    if (request.data.some(({ kind }) => kind === 'json')) {
      if (!findHeader(request.headers, 'Content-Type')) request.headers.push(['Content-Type', 'application/json']);
      if (!findHeader(request.headers, 'Accept')) request.headers.push(['Accept', 'application/json']);
    }

    if (request.get && body?.type === 'text') {
      url += (url.includes('?') ? '&' : '?') + body.text;
      body = null;
    }
    if (queries.length) url += (url.includes('?') ? '&' : '?') + queries.join('&');

    let method = request.method || (request.head ? 'HEAD' : (body || request.form.length) ? (request.upload && body?.type === 'file' && !request.data.length ? 'PUT' : 'POST') : 'GET');
    if (request.get && !request.method) method = request.head ? 'HEAD' : 'GET';
    // curl sends -d data, from text or a file, as a form unless told otherwise.
    if (body && request.data.length && !request.data.every(({ kind }) => kind === 'json') && !findHeader(request.headers, 'Content-Type')) {
      request.headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
    }
    if (request.form.length) request.headers = request.headers.filter(([key]) => key.toLowerCase() !== 'content-type');

    let json;
    const type = findHeader(request.headers, 'Content-Type');
    if (body?.type === 'text' && type && /json/i.test(type[1])) {
      // Written back as code only when nothing changes: 12345678901234567890 or
      // 1.0 would be rewritten by JSON.parse, so such a body is sent as typed.
      try {
        const parsed = JSON.parse(body.text);
        const compact = body.text.replace(/("(?:[^"\\]|\\.)*")|\s+/g, (match, string) => string || '');
        if (parsed && typeof parsed === 'object' && JSON.stringify(parsed) === compact) json = parsed;
      } catch { /* sent as written */ }
    }

    return { url, method, headers: request.headers, body, form: request.form, json, auth: request.auth, follow: request.follow,
      insecure: request.insecure, timeout: request.timeout, connectTimeout: request.connectTimeout, compressed: request.compressed,
      proxy: request.proxy, notes: request.notes };
  }

  /* Writing code */

  const hex = (code, width) => code.toString(16).padStart(width, '0');

  function jsString(text) {
    return `'${text.replace(/[\\'\u0000-\u001f\u007f\u2028\u2029]/g, (char) => {
      const named = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t' }[char];
      return named || `\\u${hex(char.charCodeAt(0), 4)}`;
    })}'`;
  }

  function pyString(text) {
    return `'${text.replace(/[\\'\u0000-\u001f\u007f]/g, (char) => {
      const named = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t' }[char];
      return named || `\\x${hex(char.charCodeAt(0), 2)}`;
    })}'`;
  }

  const phpString = (text) => `'${text.replace(/[\\']/g, '\\$&')}'`;
  const goString = (text) => JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const goBody = (text) => (!text.includes('`') && !text.includes('\r') ? `\`${text}\`` : goString(text));

  function pyValue(value, indent) {
    if (value === null) return 'None';
    if (value === true) return 'True';
    if (value === false) return 'False';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return pyString(value);
    const inner = `${indent}    `;
    if (Array.isArray(value)) {
      if (!value.length) return '[]';
      return `[\n${value.map((item) => `${inner}${pyValue(item, inner)},`).join('\n')}\n${indent}]`;
    }
    const keys = Object.keys(value);
    if (!keys.length) return '{}';
    return `{\n${keys.map((key) => `${inner}${pyString(key)}: ${pyValue(value[key], inner)},`).join('\n')}\n${indent}}`;
  }

  const jsValue = (value, indent) => JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
  const seconds = (value) => Number.isFinite(value) && value > 0;

  function toFetch(request) {
    const lines = [];
    const notes = [];
    const files = request.body?.type === 'file' || request.form.some((field) => field.file);
    if (files) lines.push("import { readFile } from 'node:fs/promises';", '');
    if (request.form.length) {
      lines.push('const form = new FormData();');
      for (const field of request.form) {
        if (field.file) {
          const options = field.type ? `, { type: ${jsString(field.type)} }` : '';
          const name = field.filename ? `, ${jsString(field.filename)}` : '';
          lines.push(`form.append(${jsString(field.name)}, new Blob([await readFile(${jsString(field.file)})]${options})${name});`);
        } else lines.push(`form.append(${jsString(field.name)}, ${jsString(field.value)});`);
      }
      lines.push('');
    }
    const init = [];
    if (request.method !== 'GET') init.push(`method: ${jsString(request.method)}`);
    const headers = request.headers.map(([key, value]) => `    ${jsString(key)}: ${jsString(value)}`);
    if (request.auth) headers.push(`    'Authorization': 'Basic ' + btoa(${jsString(`${request.auth[0]}:${request.auth[1]}`)})`);
    if (headers.length) init.push(`headers: {\n${headers.join(',\n')}\n  }`);
    if (request.form.length) init.push('body: form');
    else if (request.json !== undefined) init.push(`body: JSON.stringify(${jsValue(request.json, '  ')})`);
    else if (request.body?.type === 'text') init.push(`body: ${jsString(request.body.text)}`);
    else if (request.body?.type === 'file') init.push(`body: await readFile(${jsString(request.body.path)})`);
    if (seconds(request.timeout)) init.push(`signal: AbortSignal.timeout(${Math.round(request.timeout * 1000)})`);
    if ((request.method === 'GET' || request.method === 'HEAD') && (request.body || request.form.length)) {
      notes.push('fetch refuses a body with GET or HEAD and throws; use another method or move the data into the URL (-G).');
    }
    if (request.insecure) notes.push('fetch cannot turn off certificate checks (-k).');
    if (request.proxy) notes.push('fetch has no proxy option (-x).');
    if (seconds(request.connectTimeout)) notes.push('fetch has no separate connection timeout (--connect-timeout).');
    if (request.headers.some(([key]) => key.toLowerCase() === 'cookie')) notes.push('Browsers do not let fetch set a Cookie header; it works in Node.js.');
    lines.push(init.length
      ? `const response = await fetch(${jsString(request.url)}, {\n  ${init.join(',\n  ')}\n});`
      : `const response = await fetch(${jsString(request.url)});`);
    return { text: lines.join('\n'), notes };
  }

  function toPython(request) {
    const lines = ['import requests', ''];
    const args = [];
    const notes = [];
    if (request.headers.length) {
      lines.push('headers = {', ...request.headers.map(([key, value]) => `    ${pyString(key)}: ${pyString(value)},`), '}', '');
      args.push('headers=headers');
    }
    if (request.form.length) {
      lines.push('files = {');
      for (const field of request.form) {
        if (field.file) {
          const parts = [field.filename === null ? 'None' : pyString(field.filename), `open(${pyString(field.file)}, 'rb')`];
          if (field.type) parts.push(pyString(field.type));
          lines.push(`    ${pyString(field.name)}: (${parts.join(', ')}),`);
        } else lines.push(`    ${pyString(field.name)}: (None, ${pyString(field.value)}),`);
      }
      lines.push('}', '');
      args.push('files=files');
    } else if (request.json !== undefined) {
      lines.push(`json_data = ${pyValue(request.json, '')}`, '');
      args.push('json=json_data');
    } else if (request.body?.type === 'text') {
      lines.push(`data = ${pyString(request.body.text)}`, '');
      args.push('data=data');
    } else if (request.body?.type === 'file') {
      lines.push(`with open(${pyString(request.body.path)}, 'rb') as file:`, '    data = file.read()', '');
      args.push('data=data');
    }
    if (request.auth) args.push(`auth=(${pyString(request.auth[0])}, ${pyString(request.auth[1])})`);
    if (request.proxy) args.push(`proxies={'http': ${pyString(request.proxy)}, 'https': ${pyString(request.proxy)}}`);
    if (request.insecure) args.push('verify=False');
    if (request.follow && request.method === 'HEAD') args.push('allow_redirects=True');
    if (seconds(request.timeout) && seconds(request.connectTimeout)) args.push(`timeout=(${request.connectTimeout}, ${request.timeout})`);
    else if (seconds(request.timeout)) args.push(`timeout=${request.timeout}`);
    else if (seconds(request.connectTimeout)) args.push(`timeout=(${request.connectTimeout}, None)`);
    const method = request.method.toLowerCase();
    const shorthand = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method);
    const opener = shorthand ? `requests.${method}(` : 'requests.request(';
    const all = [...(shorthand ? [] : [pyString(request.method)]), pyString(request.url), ...args];
    const oneLine = `response = ${opener}${all.join(', ')})`;
    lines.push(oneLine.length <= 100 ? oneLine : `response = ${opener}\n${all.map((arg) => `    ${arg},`).join('\n')}\n)`);
    return { text: lines.join('\n'), notes };
  }

  function toGo(request) {
    const imports = new Set(['fmt', 'io', 'log', 'net/http']);
    const body = [];
    const notes = [];
    let reader = 'nil';
    if (request.form.length) {
      imports.add('bytes').add('mime/multipart');
      body.push('\tbody := &bytes.Buffer{}', '\twriter := multipart.NewWriter(body)');
      let count = 0;
      for (const field of request.form) {
        if (field.file) {
          imports.add('os');
          count += 1;
          const file = `file${count}`;
          const part = `part${count}`;
          body.push(`\t${file}, err := os.Open(${goString(field.file)})`, '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', `\tdefer ${file}.Close()`,
            `\t${part}, err := writer.CreateFormFile(${goString(field.name)}, ${goString(field.filename ?? field.file)})`, '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}',
            `\tif _, err := io.Copy(${part}, ${file}); err != nil {`, '\t\tlog.Fatal(err)', '\t}');
          if (field.type) notes.push(`Go's CreateFormFile sends ${field.name} as application/octet-stream, not ${field.type}.`);
        } else body.push(`\tif err := writer.WriteField(${goString(field.name)}, ${goString(field.value)}); err != nil {`, '\t\tlog.Fatal(err)', '\t}');
      }
      body.push('\tif err := writer.Close(); err != nil {', '\t\tlog.Fatal(err)', '\t}', '');
      reader = 'body';
    } else if (request.body?.type === 'text') {
      imports.add('strings');
      body.push(`\tbody := strings.NewReader(${goBody(request.body.text)})`, '');
      reader = 'body';
    } else if (request.body?.type === 'file') {
      imports.add('os');
      body.push(`\tbody, err := os.Open(${goString(request.body.path)})`, '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', '\tdefer body.Close()', '');
      reader = 'body';
    }
    body.push(`\treq, err := http.NewRequest(${goString(request.method)}, ${goString(request.url)}, ${reader})`, '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}');
    for (const [key, value] of request.headers) body.push(`\treq.Header.Set(${goString(key)}, ${goString(value)})`);
    if (request.form.length) body.push('\treq.Header.Set("Content-Type", writer.FormDataContentType())');
    if (request.auth) body.push(`\treq.SetBasicAuth(${goString(request.auth[0])}, ${goString(request.auth[1])})`);
    body.push('');
    const client = [];
    if (seconds(request.timeout)) {
      imports.add('time');
      const value = Number.isInteger(request.timeout) ? `${request.timeout} * time.Second` : `${Math.round(request.timeout * 1000)} * time.Millisecond`;
      client.push(`\t\tTimeout: ${value},`);
    }
    if (request.insecure) {
      imports.add('crypto/tls');
      client.push('\t\tTransport: &http.Transport{', '\t\t\tTLSClientConfig: &tls.Config{InsecureSkipVerify: true},', '\t\t},');
    }
    if (request.proxy) notes.push('Set the proxy with the HTTPS_PROXY environment variable; Go reads it.');
    if (seconds(request.connectTimeout)) notes.push('The connection timeout (--connect-timeout) was left out; Timeout covers the whole request.');
    if (client.length) body.push('\tclient := &http.Client{', ...client, '\t}', '\tresp, err := client.Do(req)');
    else body.push('\tresp, err := http.DefaultClient.Do(req)');
    body.push('\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', '\tdefer resp.Body.Close()', '\tdata, err := io.ReadAll(resp.Body)', '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}',
      '\tfmt.Printf("%s\\n", data)');
    const sorted = [...imports].sort();
    return { text: ['package main', '', 'import (', ...sorted.map((name) => `\t"${name}"`), ')', '', 'func main() {', ...body, '}'].join('\n'), notes };
  }

  function toPhp(request) {
    const lines = ['<?php', '', '$ch = curl_init();', `curl_setopt($ch, CURLOPT_URL, ${phpString(request.url)});`, 'curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);'];
    if (request.method === 'HEAD') lines.push('curl_setopt($ch, CURLOPT_NOBODY, true);');
    else if (request.method !== 'GET') lines.push(`curl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${phpString(request.method)});`);
    if (request.headers.length) {
      // libcurl sends a header with an empty value when it is written "Name;".
      lines.push('curl_setopt($ch, CURLOPT_HTTPHEADER, [', ...request.headers.map(([key, value]) => `    ${phpString(value ? `${key}: ${value}` : `${key};`)},`), ']);');
    }
    if (request.form.length) {
      const fields = request.form.map((field) => {
        if (!field.file) return `    ${phpString(field.name)} => ${phpString(field.value)},`;
        const args = [phpString(field.file)];
        if (field.type || field.filename) args.push(field.type ? phpString(field.type) : "''");
        if (field.filename) args.push(phpString(field.filename));
        return `    ${phpString(field.name)} => new CURLFile(${args.join(', ')}),`;
      });
      lines.push('curl_setopt($ch, CURLOPT_POSTFIELDS, [', ...fields, ']);');
    } else if (request.body?.type === 'text') lines.push(`curl_setopt($ch, CURLOPT_POSTFIELDS, ${phpString(request.body.text)});`);
    else if (request.body?.type === 'file') lines.push(`curl_setopt($ch, CURLOPT_POSTFIELDS, file_get_contents(${phpString(request.body.path)}));`);
    if (request.auth) lines.push(`curl_setopt($ch, CURLOPT_USERPWD, ${phpString(`${request.auth[0]}:${request.auth[1]}`)});`);
    if (request.follow) lines.push('curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);');
    if (request.insecure) lines.push('curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);', 'curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 0);');
    if (seconds(request.timeout)) {
      lines.push(Number.isInteger(request.timeout) ? `curl_setopt($ch, CURLOPT_TIMEOUT, ${request.timeout});` : `curl_setopt($ch, CURLOPT_TIMEOUT_MS, ${Math.round(request.timeout * 1000)});`);
    }
    if (seconds(request.connectTimeout)) {
      lines.push(Number.isInteger(request.connectTimeout) ? `curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, ${request.connectTimeout});` : `curl_setopt($ch, CURLOPT_CONNECTTIMEOUT_MS, ${Math.round(request.connectTimeout * 1000)});`);
    }
    if (request.compressed) lines.push("curl_setopt($ch, CURLOPT_ENCODING, '');");
    if (request.proxy) lines.push(`curl_setopt($ch, CURLOPT_PROXY, ${phpString(request.proxy)});`);
    lines.push('', '$response = curl_exec($ch);', 'if ($response === false) {', '    echo curl_error($ch);', '}', 'echo $response;');
    return { text: lines.join('\n'), notes: [] };
  }

  const TARGETS = {
    fetch: { write: toFetch, file: 'request.js' },
    python: { write: toPython, file: 'request.py' },
    go: { write: toGo, file: 'main.go' },
    php: { write: toPhp, file: 'request.php' }
  };

  function convert(text, target) {
    const request = parseCurl(text);
    const result = TARGETS[target].write(request);
    return { text: result.text, notes: [...request.notes, ...result.notes], method: request.method, url: request.url };
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const languageEl = field('ccLanguage');
  const inputEl = field('ccInput');
  const outputEl = field('ccOutput');
  const errorEl = field('ccError');
  const notesEl = field('ccNotes');
  const statsEl = field('ccStats');
  const copyBtn = field('ccCopy');

  window.ToolkitCurlConverter = Object.freeze({ tokenize, parseCurl, convert });
  if (!inputEl || !outputEl) return;

  function render() {
    notesEl.replaceChildren();
    notesEl.hidden = true;
    errorEl.hidden = true;
    statsEl.textContent = '';
    // tool-io.js names the download after this.
    outputEl.dataset.saveAs = TARGETS[languageEl.value].file;
    if (!inputEl.value.trim()) { outputEl.value = ''; return; }
    try {
      const result = convert(inputEl.value, languageEl.value);
      outputEl.value = `${result.text}\n`;
      let host = '';
      try { host = new URL(result.url).host; } catch { host = ''; }
      statsEl.textContent = host ? `${result.method} ${host}` : result.method;
      for (const note of result.notes) {
        const item = document.createElement('li');
        item.textContent = t(note);
        notesEl.append(item);
      }
      notesEl.hidden = !result.notes.length;
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      outputEl.value = '';
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  }

  let timer = 0;
  inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  languageEl.addEventListener('change', render);
  copyBtn.addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, 'Code');
    else showToast(t('Nothing to copy.'), 'error');
  });
  render();
}());
