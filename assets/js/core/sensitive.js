/* Toolkit: assets/js/core/sensitive.js
   window.ToolkitSensitive: finds keys, passwords and personal data in a text
   and makes a copy without them. assets/js/core/patterns.js does the looking;
   the rules are here. Kinds, reasons and notes are codes; the page has the words.

   Each finding says why it is one: "checked" (a check digit or the content
   itself is right), "form" (nothing else looks like this), "context" (the
   words beside it say so) or "repeat" (a value found elsewhere in the text). */
(function initSensitive() {
  'use strict';

  const { squeeze, kindOf, isAbout, PATHS } = window.ToolkitSecretNames;
  const { free, COLON_START, unwrap, MAX_FOUND, createBreather, scan, settle, findValues, luhn, mod97, verhoeff, crc32, parseIPv4, parseIPv6, classOfIPv4, classOfIPv6, classOfDomain, isVersion } = window.ToolkitPatterns;

  // In the order the page lists them, with the word that stands for each in a cleaned copy.
  const KINDS = {
    'private-key': 'PRIVATE-KEY', token: 'TOKEN', jwt: 'JWT', password: 'PASSWORD', secret: 'SECRET', authorization: 'CREDENTIALS', cookie: 'COOKIE', hash: 'PASSWORD-HASH',
    email: 'EMAIL', phone: 'PHONE', card: 'CARD', iban: 'IBAN', 'national-id': 'ID', 'birth-date': 'BIRTH-DATE', ip: 'IP', mac: 'MAC', word: 'WORD'
  };
  const SECRETS = new Set(['private-key', 'token', 'jwt', 'password', 'secret', 'authorization', 'cookie', 'hash']);
  const NETWORK = new Set(['ip', 'mac']);
  const groupOf = (kind) => (SECRETS.has(kind) ? 'secret' : NETWORK.has(kind) ? 'network' : 'personal');

  // Hints for words in any case: the letters after the first as they stand in most texts, small or capital.
  const words = (list) => list.split(' ').flatMap((word) => { const rest = word.slice(1); return [rest, rest.toUpperCase(), rest.toLocaleUpperCase('tr'), ...(word === 'apikey' ? ['piKey', 'PIKey'] : [])]; });

  /* ---------- Keys with a form of their own ---------- */

  // "X{20}X*" stands for "X{20,}", which overflows the browser's stack on values of many megabytes.
  const many = (set, least) => `${set}{${least}}${set}*`;
  const W = '[\\w-]';
  const AN = '[A-Za-z0-9]';
  // [who made it, form, words it cannot be without]. The end of a form with a fixed length is checked for all.
  const TOKENS = [
    ['AWS', '(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}', ['AKIA', 'ASIA', 'ABIA', 'ACCA']],
    ['GitHub', `gh[oprsu]_${many(AN, 36)}|github_pat_${many('\\w', 40)}`, ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_']],
    ['GitLab', `gl(?:pat|dt|rt|rtr|cbt|ptt|ft|soat|agent|imt|ffct|oas)-${many('[\\w.-]', 20)}`, ['gl']],
    ['Slack', `xox[abeoprs]-${many(W, 10)}|xapp-\\d-${many(W, 20)}`, ['xox', 'xapp-']],
    ['Slack', `https://hooks\\.slack\\.com/(?:services|workflows|triggers)/${many('[\\w/]', 20)}`, ['hooks.slack.com']],
    ['Discord', `https://(?:ptb\\.|canary\\.)?discord(?:app)?\\.com/api/webhooks/\\d{17,20}/${many(W, 40)}`, ['/api/webhooks/']],
    ['Discord', `[MNO][\\w-]{23,27}\\.[\\w-]{6}\\.${many(W, 27)}`, ['.']],
    ['Stripe', `[rs]k_(?:live|test|prod)_${many(AN, 16)}|whsec_${many('[A-Za-z0-9+/=]', 24)}`, ['k_live_', 'k_test_', 'k_prod_', 'whsec_']],
    ['Google', `AIza[\\w-]{35}|GOCSPX-[\\w-]{28}|ya29\\.${many(W, 20)}|1//0${many(W, 30)}`, ['AIza', 'GOCSPX-', 'ya29.', '1//0']],
    ['', `sk-${many(W, 20)}`, ['sk-']],
    ['npm', 'npm_[A-Za-z0-9]{36}', ['npm_']],
    ['PyPI', `pypi-AgE${many(W, 50)}`, ['pypi-AgE']],
    ['RubyGems', 'rubygems_[a-f0-9]{48}', ['rubygems_']],
    ['crates.io', 'cio[A-Za-z0-9]{32}', ['cio']],
    ['NuGet', 'oy2[a-z0-9]{43}', ['oy2']],
    ['Docker', `dckr_(?:pat|oat)_${many(W, 20)}`, ['dckr_']],
    ['SendGrid', `SG\\.[\\w-]{16,32}\\.${many(W, 16)}`, ['SG.']],
    ['Mailgun', 'key-[0-9a-f]{32}', ['key-']],
    ['Mailchimp', '[0-9a-f]{32}-us\\d{1,2}', ['-us']],
    ['Twilio', 'SK[0-9a-f]{32}', ['SK']],
    ['Telegram', '\\d{8,10}:AA[\\w-]{33}', [':AA']],
    ['DigitalOcean', 'do[opr]_v1_[a-f0-9]{64}', ['_v1_']],
    ['Shopify', 'shp(?:at|ca|pa|ss|tka)_[A-Fa-f0-9]{32}', ['shp']],
    ['Vault', `hv[sbr]\\.${many(W, 24)}`, ['hvs.', 'hvb.', 'hvr.']],
    ['Terraform', `[A-Za-z0-9]{14}\\.atlasv1\\.${many('[\\w=-]', 60)}`, ['.atlasv1.']],
    ['Databricks', 'dapi[a-f0-9]{32}(?:-\\d)?', ['dapi']],
    ['Atlassian', `AT(?:ATT|CTT)3${many('[\\w=-]', 60)}`, ['ATATT3', 'ATCTT3']],
    ['Azure', '[\\w~.-]{3}\\dQ~[\\w~.-]{31,34}', ['Q~']],
    ['Linear', 'lin_api_[A-Za-z0-9]{40}', ['lin_api_']],
    ['Postman', 'PMAK-[a-f0-9]{24}-[a-f0-9]{34}', ['PMAK-']],
    ['Square', `sq0[a-z]{3}-${many(W, 22)}`, ['sq0']],
    ['Grafana', `gl(?:c|sa)_${many('[\\w+/=]', 32)}`, ['glc_', 'glsa_']],
    ['Sentry', `sntr(?:ys|yu)_${many('[\\w+/=]', 40)}`, ['sntrys_', 'sntryu_']],
    ['Notion', 'ntn_[A-Za-z0-9]{43,50}', ['ntn_']],
    ['Heroku', `HRKU-${many(W, 36)}`, ['HRKU-']],
    ['Figma', `fig[dor]_${many(W, 40)}`, ['figd_', 'figo_', 'figr_']],
    ['New Relic', 'NRAK-[A-Z0-9]{27}', ['NRAK-']],
    ['Airtable', 'pat[A-Za-z0-9]{14}\\.[a-f0-9]{64}', ['pat']],
    ['Meta', `EAA[A-Za-z]${many(AN, 96)}`, ['EAA']],
    ['Supabase', 'sbp_[a-f0-9]{40}', ['sbp_']],
    ['Pulumi', 'pul-[a-f0-9]{40}', ['pul-']],
    ['Doppler', `dp\\.(?:pt|st|ct|sa|scim|audit)\\.${many('[\\w.-]', 40)}`, ['dp.']],
    ['Tailscale', `tskey-[a-z]+-${many(W, 20)}`, ['tskey-']],
    ['HubSpot', 'pat-(?:na|eu)\\d-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', ['pat-']],
    ['Hugging Face', 'hf_[A-Za-z]{34}', ['hf_']],
    ['Dropbox', `sl\\.${many(W, 100)}`, ['sl.']],
    ['age', 'AGE-SECRET-KEY-1[0-9A-Z]{58}', ['AGE-SECRET-KEY-1']]
  ];

  const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  // GitHub and npm end a token with the CRC-32 of the rest, in base 62.
  function sumOfToken(value) {
    const match = /^(?:gh[opur]|npm)_([A-Za-z0-9]{30})([A-Za-z0-9]{6})$/.exec(value);
    if (!match) return null;
    let sum = 0;
    for (const letter of match[2]) sum = sum * 62 + LETTERS.indexOf(letter);
    return sum === crc32(match[1]);
  }

  function tokenRule([maker, form, hints]) {
    return {
      // After a percent-encoded character, as in Bearer%20…, a token starts too.
      pattern: free(new RegExp(`(?<![\\w-])(?:${form})(?![A-Za-z0-9])`, 'g')), hints,
      find([value], text, at) {
        // Letters only, such as sk-this-is-a-long-css-class-name, are words.
        if (maker === '' && !/\d/.test(value)) return null;
        // A Discord bot token begins with the number of the bot in base64.
        if (maker === 'Discord' && value[0] !== 'h') { try { if (!/^\d{16,21}$/.test(atob(value.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')))) return null; } catch { return null; } }
        const sum = sumOfToken(value);
        const note = sum === false ? 'sum' : maker === 'AWS' && value.endsWith('EXAMPLE') ? 'example' : /^[rs]k_test_/.test(value) ? 'test' : undefined;
        return [{ kind: 'token', maker, from: at, to: at + value.length, reason: sum ? 'checked' : 'form', note }];
      }
    };
  }

  /* ---------- Private keys, JSON Web Tokens ---------- */

  const KEY_ROOM = 64 * 1024;
  const block = (start, opening, ending) => ({
    pattern: start, hints: ['PRIVATE KEY', 'PuTTY-User-Key-File'],
    find(match, text, at) {
      const following = text.indexOf(opening, at + opening.length);
      const rest = text.slice(at, following < 0 ? at + KEY_ROOM : Math.min(following, at + KEY_ROOM));
      const end = ending(match, rest);
      // Programs name these lines too; a key has a body.
      const holds = (part) => /[A-Za-z0-9+/=]{24}/.test(part.slice(match[0].length).replace(/PRIVATE KEY/g, ''));
      if (end > 0) return holds(rest.slice(0, end)) ? [{ kind: 'private-key', from: at, to: at + end, reason: 'form' }] : null;
      // The end is missing: what looks like the rest of the key belongs to it.
      const lines = /^[^\n\\]*(?:(?:\r?\n|\\r|\\n)[ \t]{0,40}(?:[\w-]{1,40}: [^\r\n\\]{0,200}|[A-Za-z0-9+/=]{16}[A-Za-z0-9+/=]*|[A-Za-z0-9+/=]{0,16}(?=[\r\n\\"'`]|$)))*/.exec(rest.slice(match[0].length))[0];
      return holds(match[0] + lines) ? [{ kind: 'private-key', from: at, to: at + match[0].length + lines.trimEnd().length, reason: 'form', note: 'cut' }] : null;
    }
  });
  const pem = block(/-----BEGIN ([A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?)-----/g, '-----BEGIN ', ([, name], rest) => { const end = rest.indexOf(`-----END ${name}-----`); return end < 0 ? -1 : end + name.length + 14; });
  const putty = block(/PuTTY-User-Key-File-\d: /g, 'PuTTY-User-Key-File-', (match, rest) => { const end = /\nPrivate-MAC: [0-9a-f]+/.exec(rest); return end ? end.index + end[0].length : -1; });

  const fromBase64Url = (text) => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0)))); } catch { return null; } };
  const jwt = {
    pattern: free(new RegExp(`(?<![\\w-])eyJ${many(W, 8)}\\.${many(W, 8)}(?:\\.[\\w-]+|\\.(?=\\.[\\w-])){0,3}`, 'g')), hints: ['eyJ'],
    find([value], text, at) {
      const parts = value.split('.');
      const head = parts[0].length < 20000 && fromBase64Url(parts[0]);
      if (!head || typeof head !== 'object') return [{ kind: 'jwt', from: at, to: at + value.length, reason: 'form' }];
      const claims = parts.length < 4 && parts[1].length < 200000 ? fromBase64Url(parts[1]) : null;
      return [{ kind: 'jwt', from: at, to: at + value.length, reason: 'checked', expires: typeof claims?.exp === 'number' ? claims.exp * 1000 : undefined }];
    }
  };

  /* ---------- Passwords and keys by their names ---------- */

  // Words after which a name only speaks about a secret, next to those that isAbout() knows: a file of settings or a program has more.
  const ABOUT = /(?:ttl|field|name|file|path|error|message|status|reset|tokens|tokenid)$/;
  // Common names in programs: they count only beside a text that can be nothing but a key.
  const LOOSE = /^(?:.*(?:passwords|secrets|credentials|secretid)|authorization|(?:.*)signature|jwt)$/;
  const isKey = (value) => /^[\w+/=.~-]{16,}$/.test(value) && /\d/.test(value) && /[a-z]/.test(value) && (/[A-Z]/.test(value) || /^[0-9a-f-]{32,}$/.test(value));
  function nameKind(name) {
    const plain = squeeze(name);
    if (isAbout(plain) || ABOUT.test(plain)) return null;
    return kindOf(plain) || (LOOSE.test(plain) ? 'secret' : null);
  }

  // Words that stand where a value would: null, string, your-password-here, ${DB_PASSWORD}, [PASSWORD-1].
  const NOTHING = /^(?:true|false|null|nil|none|undefined|nan|string|str|text|number|int|integer|boolean|bool|bytes|object|any|optional|required|yes|no|on|off|empty|unset|unknown|n\/a|redacted|removed|hidden|masked|censored|not[ _-]?set|todo|tbd)$/i;
  const TEMPLATE = /^(?:\$\{|\$\(|\{\{|\{%|<[\w .-]*>?$|%[({]|%[sd]$|%[A-Za-z_]+%$|@@|#\{|\[[A-Z-]+(?:-\d+)?\]?$)|^(.)\1+$|^(?:your|the|insert|enter|replace)[ _-]|^my[ _-](?:api|key|pass|pwd|secret|token)|[ _-]here$/i;
  // $DB_PASSWORD, $password, $this->password; but $ecret42 is a password.
  const VARIABLE = /^\$(?:[A-Z_][A-Z0-9_]*|[A-Za-z_]+(?:(?:->|\.|\[).*)?)$/;
  // What this tool put in the place of a value, also with something after it: [PHONE]&x=1.
  const OWN = new RegExp(`^\\[(?:${Object.values(KINDS).join('|')})(?:-\\d+)?\\]`);
  const isBlank = (value) => OWN.test(value) || NOTHING.test(value) || TEMPLATE.test(value) || VARIABLE.test(value) || MASKED.test(value);
  const MASKED = /^\*{3}|[*•●]{4}|^x{4}/i;
  // Without quotes it may be code: token = getToken(), password = config.password.
  const CODE = /^![01c]?[,:?;]|^(?:process|req|request|config|settings|this|self|os|env|props|state|options|args|params|ctx|event|user|data|form|body|response|res)[.[][\w$.[\]"'()?!]*$|^\/.*[[\\]/i;
  const CALL = /^[A-Za-z_$][\w$.]*[([].*[)\]][\w$.()]*$|^[{[].*[}\])]$|[([{]$/;
  // "line": the value was read to the end of its line.
  function isValue(value, kind, name, quoted, rest, line = false) {
    if (isBlank(value)) return false;
    if (LOOSE.test(squeeze(name))) return isKey(value);
    // Signs alone are mostly a part of a program or a drawing.
    if (!/[\p{L}\p{N}]/u.test(value)) return quoted && kind === 'password' && value.length > 7 && new Set(value).size > 4;
    if (squeeze(value) === squeeze(name)) return false;
    // A page's own words, such as "password": "Show password", are not a password; a passphrase may be words.
    if (quoted) return kind === 'password' ? value.length > 2 && (!/\s/.test(value) || /passphrase|motdepasse/.test(squeeze(name)) || (/\d/.test(value) && !/\s.*\s/.test(value))) : value.length > 5 && !/\s/.test(value) && (/\d/.test(value) || value.length > 15);
    // No name or call in a program is this long.
    if (value.length > 200) return true;
    if (CODE.test(value) || (line ? !name.includes('-') && CALL.test(value) : /^[A-Za-z_$][\w$.]*[([]/.test(value) || /^\(/.test(rest) || value.endsWith(':'))) return false;
    if (/\d/.test(value)) return value.length > (kind === 'password' ? 2 : 5);
    if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) return false;
    // Letters alone are a value only when nothing follows them, as in a settings file.
    return value.length > (kind === 'password' ? 3 : 15) && (line || /^[ \t]*(?:$|[\r\n]|\\n|#|&|"|')/.test(rest));
  }

  /* The value that starts at a place: { from, to, quoted }. Quotes may be written \" in a
     text within a text. Without a closing quote it ends with the line. */
  const BARE = /(?:(?!\\[nrt])[^\s"'`,;&<>)}\]]){1,4000}/y;
  const PIECES = /^(?:"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|\\')+/;
  function readValue(text, start) {
    const inner = text[start] === '\\' && text[start + 1] === '"';
    const quote = inner ? '"' : text[start];
    if (inner || quote === '"' || quote === "'" || quote === '`') {
      const from = start + (inner ? 2 : 1);
      for (let at = from; at < text.length; at += 1) {
        const character = text[at];
        if (character === '\n' || character === '\r') return { from, to: at, quoted: true };
        if (character === '\\') {
          if (inner && text[at + 1] === '"') return { from, to: at, quoted: true };
          at += inner && text[at + 1] === '\\' ? 3 : 1;
        } else if (character === quote) {
          // 'it'"'"'s' on a command line and doubled quotes: one value in pieces.
          const more = inner || at - from > 4000 ? null : PIECES.exec(text.slice(at + 1, at + 400));
          return { from, to: at + (more ? more[0].length : 0), quoted: true };
        }
      }
      return { from, to: text.length, quoted: true };
    }
    let to = start;
    for (;;) {
      BARE.lastIndex = to;
      const part = BARE.exec(text);
      if (!part) return { from: start, to, quoted: false };
      to += part[0].length;
    }
  }
  /* Without quotes a value may hold any sign up to the next gap, when the name stands free or
     in the quotes that also hold the value, as in 'X-Api-Key: value'. { from, to, line }, with
     "line" for a value on a line of its own and "listed" for one in a connection string; null for other places. */
  const LINE = /\S{1,400}(?=([ \t]{0,20}(?:[\r\n#;]|$))|\s)/y;
  function readLine(text, name, start) {
    const before = `${name > 100 ? '' : '\n'}${text.slice(Math.max(0, name - 100), name)}`;
    // Server=x;Password=y; in a connection string ends with the next semicolon.
    const quote = /["'`]$|;(?= ?$)/.exec(before)?.[0];
    let line = false;
    let value;
    if (quote) {
      const rest = text.slice(start, start + 400);
      value = quote === ';' ? rest.split(/[;"'\s]/, 1)[0] : rest.slice(0, Math.max(0, rest.indexOf(quote)));
      if (/\s/.test(value)) return null;
      line = quote === ';' && text[start - 1] === '=' && /(?:server|host|data source|user id|uid|user|database|initial catalog|port|endpoint|accountname)=[^;\r\n]{0,200};(?:[^;\r\n]{0,200};){0,8} ?$/i.test(text.slice(Math.max(0, name - 300), name));
    } else {
      LINE.lastIndex = start;
      const match = LINE.exec(text);
      if (!match || !/(?:\s|[\r\n]\/\/[^\s=]*)$/.test(before)) return null;
      line = match[1] !== undefined && /[\r\n](?:[ \t]*(?:(?:export|set|[-+*>])[ \t]+)?|\/\/[^\s=]*)$/.test(before);
      value = match[0].replace(/[,;]+$/, '');
      if (/^[^"'`]*["'`]$/.test(value)) value = value.slice(0, -1);
      if (!line) for (const [end, begin] of [')(', '}{', '][', '><']) if (value.endsWith(end) && !value.includes(begin)) value = value.slice(0, -1);
    }
    // password=x1&user=mira, password:x1,user:mira and password: x1</b> hold more than the value.
    const next = value.search(/[&;,]["']?[\w.%-]+["']?[=:]|<\/?[a-z]+[ >]|\\[nrt]/i);
    if (next >= 0) value = value.slice(0, next);
    return value ? { from: start, to: start + value.length, line, listed: line && quote === ';' } : null;
  }
  const named = (kind, name, from, to) => [{ kind, name, from, to, reason: 'context' }];
  // name = value, "name": "value", name => 'value', **name:** value, --name=value. The value is read only when the name asks for it.
  const assigned = {
    pattern: /(?<![\p{L}\p{N}_$.-])([\p{L}\p{N}_$.-]{2,100})(\\?["'`]?)[*_]{0,3}[ \t]{0,20}(?::=|=>|={1,3}|:)(?:[*_]{1,3}(?=[ \t]))?[ \t]{0,20}(?:[@$]{1,2}(?="))?(?=[^\s,;&])/gu,
    find(match, text, at) {
      // In a text within a text, "\nPASS=x", the n belongs to the line break.
      const name = text[at - 1] === '\\' && /^[nrt]/.test(match[1]) ? match[1].slice(1) : match[1];
      const kind = nameKind(name);
      const start = at + match[0].length;
      if (!kind || /^(?:\$[{(]|\{[{%]|[%#]\{|\[["'])/.test(text.slice(start, start + 2))) return null;
      const { from, to, quoted } = readValue(text, start);
      if (!match[2] && (!quoted || (text[to] !== text[start] && /["'`]/.test(text[at - 1] || '')))) {
        const line = readLine(text, at, start);
        if (line && (line.to > to || (line.to === to && line.listed))) return isValue(text.slice(line.from, line.to), kind, name, false, text.slice(line.to, line.to + 20), line.line) ? named(kind, name, line.from, line.to) : null;
      }
      return to > from && isValue(text.slice(from, to), kind, name, quoted, text.slice(to, to + 20)) ? named(kind, name, from, to) : null;
    }
  };
  /* A type between the name and the value: const API_KEY: &str = "x", var apiKey string = "x", val key: String = "x",
     char password[] = "x"; and #define API_KEY "x". Only values in quotes, or what stands in <> and : would be too much. */
  const TYPE = '[&*?\\w][\\w&*?.:<>|\\[\\], \\t\']{0,60}?';
  const WRAPPED = '(?:[\\w.:]{1,40}\\([ \\t]{0,4})?(?:[@$bru]|raw)?(?=\\\\?["\'`])';
  const typed = {
    pattern: new RegExp(`(?<![\\p{L}\\p{N}_$.-])(?:([\\p{L}_$][\\p{L}\\p{N}_$]{1,100})(?:[?!]?[ \\t]{0,4}:[ \\t]{0,4}${TYPE}|[ \\t]{0,4}\\[\\d{0,6}\\])|(?:var|const|let|static)[ \\t]{1,4}(?!(?:val|var|let|char|const|static|mut|readonly|final|unsigned|signed|wchar_t|std)(?![\\p{L}\\p{N}_]))([\\p{L}_][\\p{L}\\p{N}_]{1,100})[ \\t]{1,4}${TYPE})[ \\t]{0,4}=(?!=)[ \\t]{0,20}${WRAPPED}`, 'gu'), hints: ['='],
    find(match, text, at) {
      const name = match[1] || match[2];
      const kind = nameKind(name);
      if (!kind) return null;
      const { from, to } = readValue(text, at + match[0].length);
      return to > from && isValue(text.slice(from, to), kind, name, true, '') ? named(kind, name, from, to) : null;
    }
  };
  const defined = {
    pattern: /#[ \t]{0,8}define[ \t]{1,20}([A-Za-z_]\w{1,100})[ \t]{1,40}\(?[ \t]{0,4}L?(?=[^\s(])/g, hints: ['define'],
    find(match, text, at) {
      const kind = nameKind(match[1]);
      if (!kind) return null;
      const { from, to, quoted } = readValue(text, at + match[0].length);
      return to > from && isValue(text.slice(from, to), kind, match[1], quoted, text.slice(to, to + 20)) ? named(kind, match[1], from, to) : null;
    }
  };
  // "Your verification code: 483920", "doğrulama kodu 483920", "483920 is your login code".
  const CODE_NAME = '(?:verification|security|login|sign-?in|confirmation|authentication|one[- ]time|access|recovery|2fa|sms|otp)[ ](?:pass)?code|one[- ]time password|otp|(?:doğrulama|onay|güvenlik|giriş|tek kullanımlık|sms)[ ](?:kodu(?:nuz)?|şifre(?:niz|si)?)|(?:bestätigungs|sicherheits|verifizierungs)code|código de (?:verificación|seguridad|confirmación|verificação|segurança)|code de (?:vérification|sécurité|confirmation)|codice di (?:verifica|sicurezza)';
  const code = {
    pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:(${CODE_NAME})["']?[*_]{0,2}[ \\t]{0,4}(?:[:=#]|(?:is|ist|es|est|è)(?=[ \\t:]))?:?[ \\t]{0,4}["'*_]{0,3}[ \\t]{0,4}|(?=\\d{4,8}[ \\t]{1,4}(?:is|ist|es|est)[ \\t]{1,4}(?:your|the|ihr|dein|tu|su|votre)[ \\t]{1,4}(?:[\\p{L}\\p{N}.]{1,30}[ \\t]{1,4})?(${CODE_NAME})))(\\d{4,8}|\\d{3}[ -]\\d{3})(?![\\p{L}\\p{N}-]|[.,:/]\\d)`, 'giu'), hints: words('code codice código otp kodu password şifre'),
    find: (match, text, at) => named('secret', match[1] || match[2], at + match[0].length - match[3].length, at + match[0].length)
  };
  const inTags = {
    pattern: /<((?:[\w-]{1,60}:)?[\w.-]{2,100})(?:\s[^<>]{0,300})?>([^<>\r\n]{1,4000})(?=<\/)/g, hints: ['</'],
    find(match, text, at) {
      const kind = nameKind(match[1].replace(/^.*:/, ''));
      const from = at + match[0].length - match[2].length;
      return kind && isValue(match[2], kind, match[1], true, '') ? [{ kind, name: match[1], from, to: from + match[2].length, reason: 'context' }] : null;
    }
  };
  // <password><![CDATA[x]]></password>
  const inData = {
    pattern: /<((?:[\w-]{1,60}:)?[\w.-]{2,100})(?:\s[^<>]{0,300})?>\s{0,40}<!\[CDATA\[([^\]\r\n]{1,4000})(?=\]\]>)/g, hints: ['CDATA'],
    find(match, text, at) {
      const kind = nameKind(match[1].replace(/^.*:/, ''));
      const from = at + match[0].length - match[2].length;
      return kind && isValue(match[2], kind, match[1], true, '') ? named(kind, match[1], from, from + match[2].length) : null;
    }
  };
  // "passwords": ["x", "y"]
  const inArray = {
    pattern: /(?<![\p{L}\p{N}_$.-])(["']?)([\p{L}\p{N}_$.-]{2,100})\1\s{0,20}(?::|=(?!=))\s{0,20}\[\s{0,40}(?=["'])/gu, hints: ['['],
    find(match, text, at) {
      // Many are as good as one: "passwords" as "password".
      const name = nameKind(match[2].replace(/s$/i, '')) ? match[2].replace(/s$/i, '') : match[2];
      const kind = nameKind(name);
      if (!kind) return null;
      const hits = [];
      // The tokens of a language model are short pieces of words.
      const least = /tokens$/i.test(match[2]) ? 16 : 1;
      const next = /["']\s{0,40},\s{0,40}(?=["'])/y;
      for (let place = at + match[0].length; hits.length < 100;) {
        const { from, to } = readValue(text, place);
        if (to - from >= least && isValue(text.slice(from, to), kind, name, true, '')) hits.push(...named(kind, name, from, to));
        next.lastIndex = to;
        if (!next.test(text)) break;
        place = next.lastIndex;
      }
      return hits.length ? hits : null;
    }
  };
  // user%5Bpassword%5D=x, as forms write a field of a field.
  const nested = {
    pattern: /(?:%5B|\[)([\p{L}\p{N}_.-]{2,100})(?:%5D|\])=(?=[^\s=&"'])([^\s&"'<>]{1,400})/giu, hints: ['%5D=', '%5d=', ']='],
    find(match, text, at) {
      const kind = nameKind(match[1]);
      const from = at + match[0].length - match[2].length;
      return kind && isValue(match[2], kind, match[1], false, '\n') ? named(kind, match[1], from, from + match[2].length) : null;
    }
  };
  // s:8:"password";s:6:"x1y2z3"; as PHP writes a list down.
  const inList = {
    pattern: /(?<![\w])s:\d{1,4}:(\\?")([\p{L}\p{N}_.$-]{2,100})\1;s:\d{1,6}:(?=\\?")/gu, hints: ['s:'],
    find(match, text, at) {
      const kind = nameKind(match[2]);
      if (!kind) return null;
      const { from, to } = readValue(text, at + match[0].length);
      return to > from && isValue(text.slice(from, to), kind, match[2], true, '') ? named(kind, match[2], from, to) : null;
    }
  };

  /* ---------- The same where the name does not stand right before the value ---------- */

  // In running text and in lists of words a value has to look like one: Enter and Show are no passwords.
  const looksMade = (value) => /[\p{L}]/u.test(value) && (/\d/.test(value) || /[^\p{L}\p{N}\s'.,:!?-]/u.test(value));
  // The name and the value of a field: <input name="password" value="x">, { "name": "TOKEN", "value": "x" }, - name: TOKEN, value: x.
  const field = {
    pattern: /(?<![\w-])(\\?["']?)(?:name|key|id|field)\1[ \t]{0,4}[:=][ \t]{0,4}(\\?["']?)([\p{L}\p{N}_.$-]{2,100})\2(?:(?!(?<![\w-])(?:name|key|id|field)\\?["']?[ \t]{0,4}[:=])[^{}<>]){0,300}?(?<![\w-])\1(?:(?:string|str|text|plain|secret|default|current|initial|new)?_?value|val|content)\1[ \t]{0,4}[:=][ \t]{0,4}(?=[^\s,;&])/giu, hints: ['val', 'VAL', 'Val', 'content'],
    find(match, text, at) {
      const kind = nameKind(match[3]);
      if (!kind) return null;
      const { from, to, quoted } = readValue(text, at + match[0].length);
      return to > from && isValue(text.slice(from, to), kind, match[3], quoted, text.slice(to, to + 20)) ? named(kind, match[3], from, to) : null;
    }
  };
  const fieldAfter = {
    pattern: /(?<![\w-])value=(["'])((?:(?!\1)[^<>\r\n]){1,400})\1[^<>]{0,300}?\s(?:name|key|id)=(["'])([\p{L}\p{N}_.$-]{2,100})\3/giu, hints: ['value='],
    find(match, text, at) {
      const kind = nameKind(match[4]);
      return kind && isValue(match[2], kind, match[4], true, '') ? named(kind, match[4], at + 7, at + 7 + match[2].length) : null;
    }
  };
  // { "value": "x", "name": "password" }
  const pairAfter = {
    pattern: /(?<![\w-])(\\?["'])value\1[ \t]{0,4}:\s{0,20}(\\?["'])((?:(?!\2)[^{}\r\n]){1,400})\2\s{0,20},(?:(?!(?<![\w-])value\\?["'])[^{}]){0,300}?(?<![\w-])\1(?:name|key|id|field)\1[ \t]{0,4}:\s{0,20}\2([\p{L}\p{N}_.$-]{2,100})\2/giu, hints: ['value', 'Value', 'VALUE'],
    find(match, text, at) {
      const kind = nameKind(match[4]);
      const from = at + match[0].indexOf(match[2], match[0].indexOf(':')) + match[2].length;
      return kind && isValue(match[3], kind, match[4], true, '') ? named(kind, match[4], from, from + match[3].length) : null;
    }
  };
  // <input type="password" value="x">, whatever its name is.
  const inInput = {
    pattern: /<input\b(?=[^<>]{0,600}\stype=["']?password\b)[^<>]{0,600}?\svalue=(["'])((?:(?!\1)[^<>\r\n]){1,400})\1/gi, hints: ['<input', '<INPUT'],
    find: (match, text, at) => (isValue(match[2], 'password', 'password', true, '') ? named('password', 'password', at + match[0].length - 1 - match[2].length, at + match[0].length - 1) : null)
  };
  const inForm = {
    pattern: /(?<![\w-])name="([^"\r\n]{2,100})"(?:;[^\r\n]{0,200})?\r?\n(?:[ \t]{0,40}[\w-]{1,60}:[^\r\n]{0,200}\r?\n){0,4}[ \t]{0,40}\r?\n[ \t]{0,40}([^\s][^\r\n]{0,3999})/gi, hints: ['form-data'],
    find(match, text, at) {
      const kind = nameKind(match[1]);
      const from = at + match[0].length - match[2].length;
      return kind && isValue(match[2], kind, match[1], true, '') ? named(kind, match[1], from, from + match[2].length) : null;
    }
  };
  // define('DB_PASSWORD', 'x'), os.environ["TOKEN"] = "x", form.append("password", "x")
  const argument = {
    // The bracket first: a name looked for at every letter would be slow.
    pattern: /[([](?<=([\w$]{0,40})[([])[ \t]{0,10}(["'])([\p{L}\p{N}_.$-]{2,100})\2[ \t]{0,10}(?:,|\][ \t]{0,4}=(?!=))[ \t]{0,10}(?=["'])/gu,
    find(match, text, at) {
      const kind = nameKind(match[3]);
      if (!kind) return null;
      const { from, to } = readValue(text, at + match[0].length);
      const value = text.slice(from, to);
      return to > from && isValue(value, kind, match[3], true, '') && (/^define$|env|config/i.test(match[1]) || looksMade(value)) ? named(kind, match[3], from, to) : null;
    }
  };
  // The password is x7y, Parola: `x7y` in a sentence or the cells of a table row.
  const told = {
    pattern: free(/(?<![\p{L}\p{N}_.-])((?:(?:api|secret|access|private)[ ])?[\p{L}\p{N}_.-]{2,60})[*_`"']{0,3}(?:[ \t]{1,4}(?:is|ist|es|est|are|was)(?:[ \t]{1,4}(?:now|jetzt|ahora))?:?|[ \t]{0,20}\||[ \t]{0,4}:?[ \t]{0,4}<\/(?:td|th|dt|b|strong|label|span)>\s{0,40}(?:<(?:td|dd|span|code)\b[^<>]{0,100}>\s{0,20}){0,2})[ \t]{0,20}([*_]{0,3}["'`]?)(?=[^\s|])/giu), hints: ['is', 'IS', 'Is', 'es', 'ES', 'Es', 'are', 'ARE', 'was', 'WAS', '|', '</'],
    find(match, text, at) {
      const kind = nameKind(match[1]);
      const start = at + match[0].length;
      const quote = match[2].slice(-1);
      const line = text.slice(start, start + 400).split(/[\r\n]/, 1)[0];
      let value = /["'`]/.test(quote) && line.includes(quote) ? line.slice(0, line.indexOf(quote)) : /^[^\s|]*/.exec(line)[0].replace(/<\/?[a-z]+[ >].*$/i, '').replace(/[.,;:!?)*_]+$/, '');
      if (/["'`]/.test(quote) && !value && line.startsWith(quote)) value = /^\S*/.exec(line)[0].slice(0, -1);
      const isPin = /^(?:pin|passcode)$/i.test(match[1]) && /^\d{4,8}$/.test(value);
      return kind && value && (isPin || (value.length > 3 && looksMade(value) && isValue(value, kind, match[1], true, ''))) ? named(kind, match[1], start, start + value.length) : null;
    }
  };

  /* A word of a command line, with the quotes in it: { from, to }. Quotes around all of it stay out. */
  const WORD = /(?:[^\s"'\\]|\\[^\r\n]|"(?:[^"\\\r\n]|\\.){0,400}"|'[^'\r\n]{0,400}'){1,400}/y;
  function readWord(text, start) {
    WORD.lastIndex = start;
    let word = WORD.exec(text)?.[0] || '';
    // A quote without its other half within a word is a sign like others.
    const rest = /^["'][\p{L}\p{N}]\S{0,400}/u.exec(text.slice(start + word.length, start + word.length + 400));
    if (rest && word && !/["']/.test(word)) word += rest[0];
    word = word.replace(/[;)|,`]+$/, '');
    const inside = /^(?:"[^"]*"|'[^']*')$/.test(word) ? 1 : 0;
    return { from: start + inside, to: start + word.length - inside };
  }
  const isWord = (value) => value.length > 2 && !isBlank(value) && /[\p{L}\p{N}]/u.test(value);
  const wordHit = (kind, name, text, start) => { const { from, to } = readWord(text, start); return isWord(text.slice(from, to)) ? named(kind, name, from, to) : null; };
  // --password hunter2 on a command line.
  const option = {
    pattern: /(?<![\w-])--([a-z][\w.-]{1,40})[ \t]{1,4}(?=[^\s-])/gi, hints: ['--'],
    find(match, text, at) {
      const kind = nameKind(match[1]);
      return kind && wordHit(kind, `--${match[1]}`, text, at + match[0].length);
    }
  };
  // mysql -phunter2, sshpass -p hunter2
  const shortOption = {
    pattern: free(/(?<![\w-])(?:(mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)[ \t](?:[^\r\n|;&]{0,300}?[ \t])?-p(?=[^\s-])|(sshpass)[ \t]{1,4}-p[ \t]{0,4}(?=[^\s-]))/g, '[ms]'), hints: ['mysql', 'mariadb', 'sshpass'],
    find: (match, text, at) => wordHit('password', `${match[1] || match[2]} -p`, text, at + match[0].length)
  };
  // ENV TOKEN x, setx TOKEN x, login mira password x, requirepass x, IDENTIFIED BY 'x'
  const command = {
    pattern: free(/(?<![\w-])(?:(?:ENV|ARG|setx|setenv)[ \t]{1,4}([\w.-]{2,100})|nmcli[ \t][^\r\n|;&]{0,300}?[ \t](password|(?:802-11-wireless-security|wifi-sec)\.(?:psk|wep-key\d))|login[ \t]{1,4}\S{1,200}\s{1,20}(password)|(requirepass|masterauth)|(?:identified[ \t]{1,4}(?:with[ \t]{1,4}\S{1,60}[ \t]{1,4})?by|(?:role|user)[ \t]{1,4}\S{1,100}[ \t]{1,4}(?:with[ \t]{1,4})?(?:login[ \t]{1,4})?(?:encrypted[ \t]{1,4})?password)(?=[ \t]{1,4}'))[ \t]{1,4}(?=[^\s=])/gi, '[easlrmiun]'), hints: words('env arg setx login nmcli requirepass masterauth password identified'),
    find(match, text, at) {
      const name = match[1] || match[2] || match[3] || match[4] || 'password';
      const kind = match[1] ? nameKind(name) : 'password';
      return kind && wordHit(kind, name, text, at + match[0].length);
    }
  };
  // curl -u mira:password
  const curlUser = {
    pattern: /(?<=[ \t])(?:-u|--user)[ \t=]{0,4}(?=[^\s-])/g, hints: ['curl'],
    find(match, text, at) {
      if (!/(?:^|[^\w-])curl[ \t][^\r\n]*$/.test(text.slice(Math.max(0, at - 500), at))) return null;
      const { from, to } = readWord(text, at + match[0].length);
      const colon = text.slice(from, to).indexOf(':');
      const value = colon > 0 ? text.slice(from + colon + 1, to) : '';
      return value && !isBlank(value) ? named('password', 'curl -u', from + colon + 1, to) : null;
    }
  };
  // host:port:database:user:password, as in .pgpass
  const passFile = {
    pattern: /(?<![^\r\n])[ \t]{0,40}(?!(?:[0-9A-Fa-f]{1,4}:){4})[\w.*-]{1,200}:(?:\d{4,5}|\*):[^\s:]{1,100}:[^\s:]{1,100}:([^\s]{1,400})(?![^\r\n])/g, hints: [':'],
    find: (match, text, at) => (isWord(match[1]) ? named('password', '.pgpass', at + match[0].length - match[1].length, at + match[0].length) : null)
  };

  /* Tables: the cells below a heading such as "password", in CSV, with tabs, or as in Markdown. */
  const HEADING = /pass|pwd|parola|şifre|sifre|contrase|kennwort|wachtwoord|senha|secret|token|api.?key|[a-z]_?key\b|anahtar|psk|\bpin\b|cvv|cvc/gi;
  function readRow(text, start, sign) {
    const cells = [];
    let at = start;
    let quotes = true;
    for (;;) {
      while (text[at] === ' ' || (text[at] === '\t' && sign !== '\t')) at += 1;
      let from = at;
      let to = -1;
      if (quotes && text[at] === '"') {
        const end = /^"(?:[^"]|"")*"(?=[ \t]*(?:[,;|\t\r\n]|$))/.exec(text.slice(at, at + 4000));
        if (end) { from += 1; at += end[0].length; to = at - 1; } else quotes = false;
      }
      while (at < text.length && text[at] !== sign && text[at] !== '\n') at += 1;
      if (to < 0) { to = at; while (to > from && /[ \r\t]/.test(text[to - 1])) to -= 1; }
      cells.push({ from, to });
      if (text[at] !== sign || cells.length > 1000) break;
      at += 1;
    }
    while (at < text.length && text[at] !== '\n') at += 1;
    return { cells, next: at + 1 };
  }
  async function findColumns(text, limit, breathe) {
    const hits = [];
    HEADING.lastIndex = 0;
    for (let match = HEADING.exec(text); match; match = HEADING.exec(text)) {
      if (!(await breathe())) return null;
      const start = text.lastIndexOf('\n', match.index) + 1;
      let end = text.indexOf('\n', match.index);
      if (end < 0) break;
      HEADING.lastIndex = end;
      const line = text.slice(start, Math.min(end, start + 2000));
      const sign = [',', ';', '\t', '|'].find((item) => line.includes(item));
      if (!sign || end - start > 2000) continue;
      const heads = readRow(text, start, sign).cells.map(({ from, to }) => text.slice(from, to));
      const kinds = heads.map((head) => nameKind(head));
      if (!kinds.some(Boolean) || !heads.every((head, index) => /^[\p{L}\p{N} _./-]{1,40}$/u.test(head) || (!head && sign === '|' && (index === 0 || index === heads.length - 1)))) continue;
      while (end + 1 < text.length) {
        const row = readRow(text, end + 1, sign);
        if (row.cells.length === 1) break;
        if (row.cells.length === heads.length) {
          row.cells.forEach(({ from, to }, index) => { if (kinds[index] && to > from && isValue(text.slice(from, to), kinds[index], heads[index], true, '')) hits.push(...named(kinds[index], heads[index], from, to)); });
        }
        end = row.next - 1;
        if (hits.length >= limit) return hits;
        if (!(await breathe())) return null;
      }
      HEADING.lastIndex = Math.min(text.length, end);
    }
    return hits;
  }
  // postgres://mira:password@host
  const inAddress = {
    pattern: /(?<![\w+.-])[a-z][a-z0-9+.-]{1,30}:\/\/[^\s:@/?#"'<>`]{0,200}:([^\s/"'<>`]{1,400})@(?=[\w[%])/gi, hints: ['://'],
    find(match, text, at) {
      const to = at + match[0].length - 1;
      return isBlank(match[1]) ? null : [{ kind: 'password', name: match[0].slice(0, match[0].indexOf(':') + 3), from: to - match[1].length, to, reason: 'form' }];
    }
  };
  // hooks.example/services/…: an address whose path is the key.
  const inPath = PATHS.map(({ hints, pattern }) => ({
    pattern, hints,
    find: (match, text, at) => [{ kind: 'token', maker: 'Webhook', from: at + match[1].length, to: at + match[0].length, reason: 'form' }]
  }));
  const authorization = {
    pattern: free(/(?<![\w-])(Bearer|Basic|Token|ApiKey|Digest|Negotiate)(?:[ \t]{1,4}|%20|\+)([\w.~+/=%-]{8}[\w.~+/=%-]*)/gi, '[BTADN]'), hints: words('bearer basic token apikey digest negotiate'),
    find(match, text, at) {
      const [, scheme, value] = match;
      const named = /authorization["']?\s{0,3}[:=]\s{0,3}["']?$/i.test(text.slice(Math.max(0, at - 30), at));
      const hit = { kind: 'authorization', name: scheme, from: at + match[0].length - value.length, to: at + match[0].length, reason: 'context' };
      if (isBlank(value)) return null;
      if (/^basic$/i.test(scheme)) {
        try { if (/^[^\0-\x1f:]*:/.test(atob(decodeURIComponent(value)))) return [{ ...hit, reason: 'checked' }]; } catch { /* no Base64 */ }
      }
      return named || (/^bearer$/i.test(scheme) && value.length > 15 && /\d/.test(value)) ? [hit] : null;
    }
  };
  const cookie = {
    pattern: free(/(?<![\w-])(Set-Cookie|Cookie)["']?[ \t]{0,4}[:=][ \t]{0,4}["']?((?:[\w!#$%&'*+.^`|~-]{1,200})=(?:[^\r\n"]|(?<==)"[^"\r\n]{1,4000}"){1,8000})/gi, '[SC]'), hints: ['ookie', 'OOKIE'],
    find(match, text, at) {
      const from = at + match[0].length - match[2].length;
      if (/^set/i.test(match[1])) {
        const equal = match[2].indexOf('=') + 1;
        const value = match[2].slice(equal).split(';')[0].replace(/['\s]+$/, '');
        return value && !OWN.test(value) && !TEMPLATE.test(value) ? [{ kind: 'cookie', name: match[2].slice(0, equal - 1), from: from + equal, to: from + equal + value.length, reason: 'context' }] : null;
      }
      const hits = [];
      let place = from;
      for (const pair of match[2].replace(/['\s]+$/, '').split(';')) {
        const equal = pair.indexOf('=') + 1;
        const value = pair.slice(equal).trimEnd();
        if (equal && value && !OWN.test(value) && !TEMPLATE.test(value)) hits.push({ kind: 'cookie', name: pair.slice(0, equal - 1).trim(), from: place + equal, to: place + equal + value.length, reason: 'context' });
        place += pair.length + 1;
      }
      return hits;
    }
  };
  const passwordHash = {
    pattern: free(/(?<![\w$])\$(?:2[abxy]?\$\d\d\$[./A-Za-z0-9]{53}|argon2(?:id|[di])\$(?:v=\d{1,4}\$)?m=\d{1,10},t=\d{1,10},p=\d{1,10}\$[\w+/]{8,200}\$[\w+/]{16,400}|(?:[156]|apr1)\$(?:rounds=\d{1,9}\$)?[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{22,86}|y\$[./A-Za-z0-9]{1,20}\$[./A-Za-z0-9]{1,90}\$[./A-Za-z0-9]{43}|scrypt\$[\w,=]{1,60}\$[\w+/]{8,200}\$[\w+/]{16,400})(?![./A-Za-z0-9$])/g), hints: ['$'],
    find: ([value], text, at) => [{ kind: 'hash', from: at, to: at + value.length, reason: 'form' }]
  };

  /* ---------- Personal data ---------- */

  const email = {
    pattern: free(/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}_%+-][\p{L}\p{N}._%+'-]{0,80}(?:@|%40)((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){1,8}[\p{L}\p{N}-]{2,24})(?![\p{L}\p{N}-])/gu), hints: ['@', '%40'],
    find(match, text, at) {
      const scope = classOfDomain(match[1]);
      // git@github.com:owner/project is an address of a repository, and in ftp://mira:pass@host the @ ends a password.
      if (!scope || (/^git@/.test(match[0]) && text[at + match[0].length] === ':') || /:\/\/[^\s/@"'<>]{0,200}$/.test(text.slice(Math.max(0, at - 210), at))) return null;
      return [{ kind: 'email', from: at, to: at + match[0].length, reason: 'form', note: scope === 'example' ? 'example' : undefined }];
    }
  };

  const CALLING = new Set(('1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98 211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 247 248 249 250 251 252 253 254 255 256 257 258 260 261 262 263 264 265 266 267 268 269 290 291 297 298 299 '
    + '350 351 352 353 354 355 356 357 358 359 370 371 372 373 374 375 376 377 378 379 380 381 382 383 385 386 387 389 420 421 423 500 501 502 503 504 505 506 507 508 509 590 591 592 593 594 595 596 597 598 599 670 672 673 674 675 676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692 800 808 850 852 853 855 856 870 878 880 881 882 883 886 888 960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 979 992 993 994 995 996 998').split(' '));
  const phoneHit = (from, to, reason, number) => [{ kind: 'phone', from, to, reason, note: /^1?[2-9]\d\d55501\d\d$/.test(number) ? 'example' : undefined }];
  const phone = {
    pattern: free(/(?<![A-Za-z0-9+])(?:\+|%2B)[1-9](?:[ .()/-]{0,3}\d){6,14}(?!\d)/gi, '[+%]'), hints: ['+', '%2B', '%2b'],
    find([value], text, at) {
      const digits = value.replace(/^%2B|\D/gi, '');
      return [1, 2, 3].some((length) => CALLING.has(digits.slice(0, length))) ? phoneHit(at, at + value.length, 'form', digits) : null;
    }
  };
  // 555-123-4567 and (555) 123-4567, by the rules of North America.
  const phoneAmerican = {
    pattern: free(/(?<![\w.+-])(?:1[ .-])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?![\w-]|\.\d)/g, '[1-9(]'),
    find: ([value], text, at) => phoneHit(at, at + value.length, 'form', value.replace(/\D/g, ''))
  };
  // 0532 123 45 67 as it is written at home in Türkiye: a mobile number in any grouping, others in the usual one.
  const phoneTurkish = {
    pattern: free(/(?<![\p{L}\p{N}_.,/+-])(?:0[ -]?\(?5[0-6]\d\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}|0[ -]?\(?[2-4]\d\d\)?([ .-])\d{3}\1\d{2}\1\d{2})(?![\p{L}\p{N}]|[-.,]\d)/gu, '0'),
    find: ([value], text, at) => phoneHit(at, at + value.length, 'form', value.replace(/\D/g, ''))
  };
  const phoneNamed = {
    pattern: free(/(?<!\p{L})(?:tel(?:ephone|efon|éfono|éphone|efone)?|phone|mobile?|cell(?:phone|ular)?|gsm|fax|faks|whatsapp|handy|cep)(?:[ _-]?(?:number|numarası|numarasi|nummer|no|nr))?["']?[ \t]{0,3}[.:=#]{1,2}[ \t]{0,3}["']?(\+?\(?\d(?:[ .()/-]{0,3}\d){6,14})(?!\d)/giu, '[tpmcgfwh]'),
    find: (match, text, at) => phoneHit(at + match[0].length - match[1].length, at + match[0].length, 'context', match[1].replace(/\D/g, ''))
  };

  // Numbers the payment companies give out for tests.
  const TEST_CARDS = new Set('4111111111111111 4242424242424242 4012888888881881 4000056655665556 4222222222222 5555555555554444 5105105105105100 2223003122003222 5200828282828210 378282246310005 371449635398431 378734493671000 6011111111111117 6011000990139424 3530111333300000 3566002020360505 30569309025904 38520000023237 6205500000000000004 4000000000000002 4000002500003155 4000000000009995'.split(' '));
  function cardMaker(digits) {
    const four = Number(digits.slice(0, 4));
    const two = Math.floor(four / 100);
    const { length } = digits;
    if (two >= 40 && two < 50) return length === 16 || length === 13 || length === 19 ? 'Visa' : null;
    if ((two >= 51 && two < 56) || (four >= 2221 && four < 2721)) return length === 16 ? 'Mastercard' : null;
    if (two === 34 || two === 37) return length === 15 ? 'American Express' : null;
    if (four >= 2200 && four < 2205) return length > 15 ? 'Mir' : null;
    if (four === 9792) return length === 16 ? 'Troy' : null;
    if (four >= 3528 && four < 3590) return length > 15 ? 'JCB' : null;
    if ((four >= 3000 && four < 3060) || two === 36 || two === 38 || two === 39) return length > 13 ? 'Diners Club' : null;
    if (two === 62) return length > 15 ? 'UnionPay' : null;
    if (four === 6011 || (four >= 6440 && four < 6500) || two === 65) return length > 15 ? 'Discover' : null;
    if (two === 50 || (two > 55 && two < 59) || two === 60 || two === 63 || two === 67 || two === 81 || two === 82) return length > 15 ? 'Maestro / RuPay' : null;
    return null;
  }
  const card = {
    pattern: free(/(?<![A-Za-z0-9.+-])[2-689]\d{3}(?:\d{9,15}|([ -])\d{4}\1\d{4}\1\d{1,4}(?:\1\d{3})?|([ -])\d{6}\2\d{4,5})(?![A-Za-z0-9-]|\.\d)/g, '\\d'),
    find([whole, gap], text, at) {
      // A row of numbers with four digits each is a table. After a card only its date may look like this.
      const inTable = gap && (new RegExp(`\\d{4}${gap}$`).test(text.slice(Math.max(0, at - 5), at)) || new RegExp(`^${gap}(?!0[1-9]|1[0-2])\\d{4}(?!\\d)`).test(text.slice(at + whole.length, at + whole.length + 6)));
      // The last three digits may be the security code behind the card.
      for (const value of inTable ? [] : gap && /\D\d{4}\D\d{3}$/.test(whole) ? [whole, whole.slice(0, -4)] : [whole]) {
        const digits = value.replace(/\D/g, '');
        const maker = luhn(digits) && !/^(\d)\1+$/.test(digits) && cardMaker(digits);
        if (maker) return [{ kind: 'card', maker, from: at, to: at + value.length, reason: 'checked', note: TEST_CARDS.has(digits) ? 'test' : undefined }];
      }
      return gap ? Object.assign([], { resume: at + 5 }) : null;
    }
  };

  // The length of an IBAN in each country (SWIFT's registry).
  const IBAN_LENGTHS = Object.fromEntries('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30'.split(' ').map((item) => [item.slice(0, 2), Number(item.slice(2))]));
  const iban = {
    pattern: free(/(?<![A-Za-z0-9])([A-Z]{2})\d{2}(?=[ -]?[A-Z0-9])/g, '[A-Z]'),
    find(match, text, at) {
      const wanted = IBAN_LENGTHS[match[1]];
      if (!wanted) return null;
      let value = '';
      let end = at;
      for (; value.length < wanted && end < text.length; end += 1) {
        const character = text[end];
        if (/[A-Z0-9]/.test(character)) value += character;
        else if (!/[ -]/.test(character) || /[ -]/.test(text[end - 1])) return null;
      }
      if (value.length < wanted || /[A-Za-z0-9]/.test(text[end] || '') || mod97(value.slice(4) + value.slice(0, 4)) !== 1) return null;
      return [{ kind: 'iban', maker: match[1], from: at, to: end, reason: 'checked' }];
    }
  };

  /* Numbers of people, for the countries whose numbers can be told from others by a
     check digit or a form of their own. "words": only with one of these just before. */
  const day = (d, m) => d > 0 && d < 32 && m > 0 && m < 13;
  const weigh = (digits, weights) => weights.reduce((sum, weight, at) => sum + weight * Number(digits[at]), 0);
  const ITALIAN = { 0: 1, 1: 0, 2: 5, 3: 7, 4: 9, 5: 13, 6: 15, 7: 17, 8: 19, 9: 21, A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23 };
  const IDS = [
    ['US', /(?<![A-Za-z0-9-])(?!000|666|9)\d{3}-(?!00)\d\d-(?!0000)\d{4}(?![A-Za-z0-9-])/g, null, (value) => (/^(?:078-05-1120|219-09-9999|123-45-6789)$/.test(value) ? 'example' : 'form')],
    ['GB', /(?<![A-Za-z0-9])(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d\d ?\d\d ?\d\d ?[A-D](?![A-Za-z0-9])/g, null, () => 'form'],
    ['ES', /(?<![A-Za-z0-9])(?:\d{8}|[XYZ]\d{7})-?[A-HJ-NP-TV-Z](?![A-Za-z0-9])/g, null, (value) => { const plain = value.replace('-', ''); return 'TRWAGMYFPDXBNJZSQVHLCKE'[Number(plain.slice(0, 8).replace(/[XYZ]/, (letter) => 'XYZ'.indexOf(letter))) % 23] === plain[8]; }],
    ['IT', /(?<![A-Za-z0-9])[A-Z]{6}[\dLMNPQRSTUV]{2}[ABCDEHLMPRST][\dLMNPQRSTUV]{2}[A-Z][\dLMNPQRSTUV]{3}[A-Z](?![A-Za-z0-9])/g, null, (value) => { let sum = 0; for (let at = 0; at < 15; at += 1) sum += at % 2 ? parseInt(value[at], 36) - (/\d/.test(value[at]) ? 0 : 10) : ITALIAN[value[at]]; return String.fromCharCode(65 + (sum % 26)) === value[15]; }],
    ['FR', /(?<![A-Za-z0-9.-])[12] ?\d\d ?(?:0[1-9]|1[0-2]|[2-9]\d) ?(?:\d\d|2[AB]) ?\d{3} ?\d{3} ?\d\d(?![A-Za-z0-9-])/g, null, (value) => { const plain = value.replace(/ /g, ''); return 97 - Number(BigInt(plain.slice(0, 13).replace('2A', '19').replace('2B', '18')) % 97n) === Number(plain.slice(13)); }],
    ['BR', /(?<![A-Za-z0-9.-])\d{3}\.\d{3}\.\d{3}-\d\d(?![A-Za-z0-9-])/g, null, (value) => { const plain = value.replace(/\D/g, ''); const digit = (sum) => ((sum * 10) % 11) % 10; return !/^(\d)\1+$/.test(plain) && digit(weigh(plain, [10, 9, 8, 7, 6, 5, 4, 3, 2])) === Number(plain[9]) && digit(weigh(plain, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])) === Number(plain[10]); }],
    ['TR', /(?<![A-Za-z0-9.+-])[1-9]\d{10}(?![A-Za-z0-9-]|\.\d)/g, null, (value) => { const odd = weigh(value, [1, 0, 1, 0, 1, 0, 1, 0, 1]); const even = weigh(value, [0, 1, 0, 1, 0, 1, 0, 1]); return (((odd * 7 - even) % 10) + 10) % 10 === Number(value[9]) && (odd + even + Number(value[9])) % 10 === Number(value[10]); }],
    ['PL', /(?<![A-Za-z0-9.+-])\d{11}(?![A-Za-z0-9-]|\.\d)/g, null, (value) => { const month = Number(value.slice(2, 4)); return day(Number(value.slice(4, 6)), month % 20) && (10 - (weigh(value, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10 === Number(value[10]); }],
    ['IN', /(?<![A-Za-z0-9.+-])[2-9]\d{3}([ -]?)\d{4}\1\d{4}(?![A-Za-z0-9-]|\.\d)/g, /aadhaar|aadhar|uidai|\buid\b|आधार/i, (value) => verhoeff(value.replace(/\D/g, ''))],
    ['DE', /(?<![A-Za-z0-9.+-])[1-9]\d ?\d{3} ?\d{3} ?\d{3}(?![A-Za-z0-9-]|\.\d)/g, /steuer-?\s?(?:id|nummer|identifikation)|\bidnr|\btin\b|tax id/i, (value) => { let product = 10; const plain = value.replace(/ /g, ''); for (let at = 0; at < 10; at += 1) { let sum = (Number(plain[at]) + product) % 10; if (!sum) sum = 10; product = (sum * 2) % 11; } return (11 - product) % 10 === Number(plain[10]); }],
    ['CA', /(?<![A-Za-z0-9.+-])[1-79]\d{2}([ -]?)\d{3}\1\d{3}(?![A-Za-z0-9-]|\.\d)/g, /\bsin\b|social insurance|assurance sociale|\bnas\b/i, (value) => luhn(value.replace(/\D/g, ''))],
    ['NL', /(?<![A-Za-z0-9.+-])\d{9}(?![A-Za-z0-9-]|\.\d)/g, /\bbsn\b|burgerservice|sofinummer/i, (value) => { const sum = weigh(value, [9, 8, 7, 6, 5, 4, 3, 2, -1]); return sum > 0 && sum % 11 === 0; }]
  ].map(([country, pattern, words, check]) => ({
    pattern: free(pattern, '[A-Z\\d]'),
    find([value], text, at) {
      if (words && !words.test(text.slice(Math.max(0, at - 60), at))) return null;
      const verdict = check(value);
      if (!verdict) return null;
      return [{ kind: 'national-id', maker: country, from: at, to: at + value.length, reason: verdict === true ? 'checked' : 'form', note: verdict === 'example' ? 'example' : undefined }];
    }
  }));

  const birthDate = {
    pattern: free(/(?<!\p{L})(?:born(?: on)?|birth[ _-]?(?:date|day)|date[ _-]of[ _-]birth|dob|d\.o\.b\.|doğum(?: tarihi)?|geboren(?: am)?|geburts(?:datum|tag)|né(?:e)? le|date de naissance|fecha de nacimiento|data di nascita)["']?[^\p{L}\p{N}\r\n]{0,8}(\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|\d{1,2}(?:st|nd|rd|th|\.)? \p{L}{3,10},? \d{4}|\p{L}{3,10} \d{1,2}(?:st|nd|rd|th)?,? \d{4})(?!\p{N})/giu, '[bdgnf]'),
    find: (match, text, at) => [{ kind: 'birth-date', from: at + match[0].length - match[1].length, to: at + match[0].length, reason: 'context' }]
  };

  /* ---------- Devices and connections ---------- */

  const ADDRESS_NOTES = { example: 'example', private: 'private', 'link-local': 'private' };
  const ipv4 = {
    pattern: free(/(?<![A-Za-z0-9.-])\d{1,3}(?:\.\d{1,3}){3}(?![A-Za-z0-9-]|\.\d)/g, '\\d'),
    find([value], text, at) {
      const number = parseIPv4(value);
      if (number === null || isVersion(text, at)) return null;
      const scope = classOfIPv4(number);
      return ['loopback', 'reserved', 'multicast'].includes(scope) ? null : [{ kind: 'ip', from: at, to: at + value.length, reason: 'form', note: ADDRESS_NOTES[scope] }];
    }
  };
  const ipv6 = {
    pattern: new RegExp(`${COLON_START}(?=[0-9A-Fa-f]{0,4}:[0-9A-Fa-f]{0,4}:)[0-9A-Fa-f:]{2,39}(?:(?<=:)\\d{1,3}(?:\\.\\d{1,3}){3})?(?<!(?<!:):)(?![A-Za-z0-9]|:[\\w:]|\\.\\d)`, 'g'), hints: [':'],
    find([value], text, at) {
      const groups = /\d/.test(value) ? parseIPv6(value) : null;
      if (!groups) return null;
      const scope = classOfIPv6(groups);
      return ['loopback', 'reserved', 'multicast'].includes(scope) ? null : [{ kind: 'ip', from: at, to: at + value.length, reason: 'form', note: ADDRESS_NOTES[scope] }];
    }
  };
  const mac = {
    pattern: new RegExp(`${COLON_START}[0-9A-Fa-f]{2}(?:(?::[0-9A-Fa-f]{2}){5}|(?:-[0-9A-Fa-f]{2}){5})(?![A-Za-z0-9-]|:\\w)`, 'g'), hints: [':', '-'],
    find: ([value], text, at) => (/^(?:00.){5}00$|^(?:ff.){5}ff$/i.test(value) ? null : [{ kind: 'mac', from: at, to: at + value.length, reason: 'form' }])
  };

  /* ---------- Words of the user's own ---------- */

  const MAX_WORDS = 1000;
  const listWords = (text) => [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))].slice(0, MAX_WORDS);
  // In any case, whole words only; İ and I both go with i and ı, as names may be typed either way.
  function wordRule(words) {
    const spell = (word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&').replace(/[iıİI]/g, '[iıİI]').replace(/\s+/g, '\\s{1,4}');
    const parts = [...words].sort((a, b) => b.length - a.length).map((word) => `${/^[\p{L}\p{N}_]/u.test(word) ? '(?<![\\p{L}\\p{N}_])' : ''}${spell(word)}${/[\p{L}\p{N}_]$/u.test(word) ? '(?![\\p{L}\\p{N}_])' : ''}`);
    return { pattern: new RegExp(parts.join('|'), 'giu'), find: ([value], text, at) => [{ kind: 'word', from: at, to: at + value.length, reason: 'form' }] };
  }

  const RULES = [pem, putty, ...TOKENS.map(tokenRule), jwt, ...inPath, inAddress, authorization, cookie, assigned, typed, defined, code, inTags, inData, inList, inArray, nested, field, fieldAfter, pairAfter, inInput, inForm, argument, told, option, shortOption, command, curlUser, passFile, passwordHash, iban, card, ...IDS, email, phone, phoneAmerican, phoneTurkish, phoneNamed, birthDate, ipv4, ipv6, mac];

  const SECRET_RULES = RULES.slice(0, RULES.indexOf(iban));

  /* A value ends where its string ends. In JSON that is a quote or an escaped line break; elsewhere
     only the \\ of an escaped quote stays outside, or the text around it would not be readable again. */
  const JSON_START = /^\s*(?:\[\s*)*(?:\{\s*)?"/;
  // Tells for places in rising order whether they are inside a string of JSON. No string goes over a line.
  function createStrings(text) {
    let at = 0;
    let inside = false;
    return (place) => {
      for (; at < place; at += 1) {
        const sign = text[at];
        if (sign === '"') inside = !inside;
        else if (sign === '\n') inside = false;
        else if (inside && sign === '\\') at += 1;
      }
      return inside;
    };
  }
  function endInString(hit, text, json) {
    let { to } = hit;
    if (json) {
      for (let at = hit.from; at < to; at += 1) {
        if (text[at] === '"' || (text[at] === '\\' && /[nrt]/.test(text[at + 1]))) { to = at; break; }
        if (text[at] === '\\') at += 1;
      }
    }
    let slashes = 0;
    while (to - slashes > hit.from && text[to - slashes - 1] === '\\') slashes += 1;
    if (slashes % 2 && /["'`]/.test(text[to] || '')) to -= 1;
    if (to === hit.to) return hit;
    return to > hit.from && !isBlank(text.slice(hit.from, to)) ? { ...hit, to } : null;
  }

  /* All that is found, before places are settled: { text, found, complete }.
     A password or key found by the words beside it is then looked for everywhere.
     With secrets only keys and passwords are looked for, no personal data. */
  async function inspect(text, { words = [], secrets = false, keepGoing = () => true, onProgress = () => {}, limit = MAX_FOUND, step, ahead } = {}) {
    const own = secrets ? SECRET_RULES : RULES;
    const rules = words.length ? [wordRule(words), ...own] : own;
    const result = await scan(text, rules, { keepGoing, onProgress: (part) => onProgress(part * 0.5), limit, step, ahead });
    if (!result) return null;
    const layers = await unwrap(text, { keepGoing });
    if (!layers) return null;
    let { complete } = result;
    for (const [index, layer] of [{ text, back: (at) => at }, ...layers].entries()) {
      const columns = await findColumns(layer.text, limit, createBreather(keepGoing));
      const inside = layer.text === text ? { found: [], complete: true } : await scan(layer.fresh.text, rules, { keepGoing, onProgress: (part) => onProgress(0.5 + (0.45 * (index - 1 + part)) / layers.length), limit, step, ahead });
      if (!columns || !inside) return null;
      if (!inside.complete) complete = false;
      for (const [hits, back] of [[inside.found, layer.fresh?.back], [columns, layer.back]]) {
        for (const hit of hits) {
          if (result.found.length >= limit) { complete = false; break; }
          result.found.push({ ...hit, from: back(hit.from), to: back(hit.to), rank: rules.length });
        }
      }
    }
    const json = JSON_START.test(text);
    if (json) {
      // A sign of JSON itself is no password: the rule went over the end of a string.
      const inString = createStrings(text);
      const crossed = new Set([...result.found].sort((a, b) => a.from - b.from).filter((hit) => !inString(hit.from) && SECRETS.has(hit.kind) && /[[{,:\]}]/.test(text[hit.from])));
      result.found = result.found.filter((hit) => !crossed.has(hit));
    }
    result.found = result.found.map((hit) => (SECRETS.has(hit.kind) && hit.kind !== 'private-key' ? endInString(hit, text, json) : hit)).filter(Boolean);
    const known = new Map();
    for (const hit of result.found) {
      if (!SECRETS.has(hit.kind) || hit.kind === 'private-key' || hit.kind === 'hash') continue;
      const value = text.slice(hit.from, hit.to);
      // Short values and plain words stand in a text for other reasons too.
      if (value.length > 7 && /\d/.test(value) && /\D/.test(value) && !/^[\d.:T /Z+-]+$/.test(value) && !known.has(value)) known.set(value, hit);
    }
    const again = await findValues(text, known.keys(), { keepGoing });
    if (!again) return null;
    const have = new Set(result.found.map((hit) => `${hit.from}-${hit.to}`));
    for (const { from, to, value } of again) {
      if (have.has(`${from}-${to}`)) continue;
      if (result.found.length >= limit) { complete = false; break; }
      const { kind, maker, name } = known.get(value);
      result.found.push({ kind, maker, name, from, to, reason: 'repeat', rank: rules.length });
    }
    onProgress(1);
    return { text, found: result.found, complete };
  }

  // The findings of the chosen kinds, one for each place.
  const choose = (result, kinds = null) => settle(kinds ? result.found.filter((hit) => kinds.has(hit.kind)) : result.found);

  function countKinds(result) {
    const counts = {};
    for (const hit of settle(result.found)) counts[hit.kind] = (counts[hit.kind] || 0) + 1;
    return Object.fromEntries(Object.keys(KINDS).filter((kind) => counts[kind]).map((kind) => [kind, counts[kind]]));
  }

  /* A value with all but its end hidden, for the page and the report. Its length is not given
     away, and of a password, which may be short or a word, nothing is shown. */
  const WHOLE = new Set(['private-key', 'password', 'authorization', 'cookie', 'hash', 'birth-date', 'word']);
  const mask = (kind, value) => (value.length < 12 || WHOLE.has(kind) ? '****' : `****${value.slice(-4).replace(/^[\udc00-\udfff]/, '')}`);

  /* The text without the findings. style: "label" ([EMAIL]), "number" ([EMAIL-1],
     the same for the same value) or "mask" (****1234). */
  function redact(text, hits, style = 'label') {
    const numbers = new Map();
    const counts = {};
    // In JSON a number may become a word only in quotes.
    const json = /^\s*[{[]/.test(text);
    const inString = createStrings(text);
    const parts = [];
    let done = 0;
    for (const hit of hits) {
      const value = text.slice(hit.from, hit.to);
      const label = KINDS[hit.kind];
      let put = `[${label}]`;
      if (style === 'mask') put = mask(hit.kind, value);
      if (style === 'number') {
        const key = `${label} ${value}`;
        if (!numbers.has(key)) numbers.set(key, counts[label] = (counts[label] || 0) + 1);
        put = `[${label}-${numbers.get(key)}]`;
      }
      if (json && /^-?\d+$/.test(value) && !inString(hit.from) && /[:,[]\s{0,20}$/.test(text.slice(Math.max(0, hit.from - 21), hit.from)) && /^\s{0,20}[,}\]]/.test(text.slice(hit.to, hit.to + 21))) put = `"${put}"`;
      parts.push(text.slice(done, hit.from), put);
      done = hit.to;
    }
    parts.push(text.slice(done));
    return parts.join('');
  }

  // Letters no one sees can stand inside a value and hide it from every rule.
  // eslint-disable-next-line no-misleading-character-class
  const hiddenLetters = (text) => (text.match(/[\u00ad\u200b\u2060-\u2064\u202a-\u202e]|[\w@.-][\u200c\u200d\ufeff][\w@.-]/g) || []).length;

  window.ToolkitSensitive = Object.freeze({ KINDS: Object.keys(KINDS), LABELS: Object.freeze({ ...KINDS }), MAX_WORDS, listWords, groupOf, inspect, choose, countKinds, mask, redact, hiddenLetters });
}());
