/* Toolkit: assets/js/core/log.js
   window.ToolkitLog: reads log files of any size in parts. It recognises web
   server, JSON, logfmt, syslog and time-stamped logs line by line, keeps for
   each entry only its place, time, level and group, and reads the text again
   from the file when it is shown. Findings are codes; the page has the words.

   Times with a zone are kept in UTC. Times without one are kept as they are
   written, as if they were UTC, and marked so. */
(function initLog() {
  'use strict';

  const CHUNK = 4 * 1024 * 1024;
  const LINE = 256 * 1024; // what is read of one line
  const SHOWN = 64 * 1024; // and what is shown
  const MAX_ENTRIES = 5_000_000;
  const MAX_GROUPS = 20_000;
  const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
  const TURN = 50;
  const LEVELS = ['none', 'trace', 'debug', 'info', 'warn', 'error', 'fatal'];
  const [NONE, TRACE, DEBUG, INFO, WARN, ERROR, FATAL] = LEVELS.keys();
  // Kept beside the level in one byte.
  const LEVEL_MASK = 7;
  const YEARLESS = 8;
  const NAIVE = 16;

  class LogError extends Error {
    constructor(code) { super(code); this.name = 'LogError'; this.code = code; }
  }
  // Gives the browser a turn. A timer would run once a second in a tab in the background; a message does not wait.
  const pause = () => new Promise((resume) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resume(); }; port2.postMessage(null); });

  /* ---------- Levels ---------- */

  const WORDS = {
    trace: TRACE, verbose: TRACE, finest: TRACE, finer: TRACE, debug: DEBUG, dbg: DEBUG, fine: DEBUG, config: DEBUG, info: INFO, information: INFO, informational: INFO, notice: INFO,
    warn: WARN, warning: WARN, wrn: WARN, err: ERROR, error: ERROR, severe: ERROR, eror: ERROR, fatal: FATAL, critical: FATAL, crit: FATAL, alert: FATAL, emerg: FATAL, emergency: FATAL, panic: FATAL, ftl: FATAL, inf: INFO, dpanic: FATAL
  };
  const NAMES = Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|');
  // In capitals anywhere near the start; in any case in brackets or right at the start.
  const CAPITAL = new RegExp(`(?<![\\w.-])(?:${NAMES.toUpperCase()})(?![\\w-])`);
  const BRACKET = new RegExp(`[\\[<(](?:[\\w.-]{1,30}:)?(${NAMES})[\\]>)]`, 'i');
  const LEADING = new RegExp(`^[\\s\\-|:]{0,8}(${NAMES})(?=[\\s:|\\]]|$)`, 'i');
  const PHP = /\bPHP (Fatal error|Parse error|Recoverable fatal error|Warning|Notice|Deprecated)\b/;
  const levelOfWord = (word) => (Object.hasOwn(WORDS, word.toLowerCase()) ? WORDS[word.toLowerCase()] : NONE);
  function levelIn(text) {
    const head = text.length > 100 ? text.slice(0, 100) : text;
    const leading = LEADING.exec(head);
    if (leading) return levelOfWord(leading[1]);
    const bracket = BRACKET.exec(head);
    const capital = CAPITAL.exec(head);
    if (bracket && (!capital || bracket.index < capital.index)) return levelOfWord(bracket[1]);
    if (capital) return levelOfWord(capital[0]);
    const php = PHP.exec(head);
    if (php) return /error/i.test(php[1]) ? ERROR : php[1] === 'Warning' ? WARN : INFO;
    const pair = /(?:^|\s)(?:level|lvl|severity)=["']?([a-z]{2,13})/i.exec(head);
    return pair ? levelOfWord(pair[1]) : NONE;
  }
  // Syslog severities 0 to 7.
  const SEVERITY = [FATAL, FATAL, FATAL, ERROR, WARN, INFO, INFO, DEBUG];
  const levelOfStatus = (status) => (status >= 500 ? ERROR : status >= 400 ? WARN : INFO);

  /* ---------- Times ---------- */

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const month = (name) => MONTHS[name.toLowerCase()] || 0;
  const thousandths = (digits) => (digits ? Number(digits.slice(0, 3).padEnd(3, '0')) : 0);

  // Milliseconds, or null for a date that does not exist. Leap seconds (60) are allowed.
  function timeOf(year, mon, day, hour, minute, second, fraction) {
    if (mon < 1 || mon > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
    const start = Date.UTC(year, mon - 1, day, hour, minute, second);
    if (day > 28 && new Date(Date.UTC(year, mon - 1, day)).getUTCDate() !== day) return null;
    return start + thousandths(fraction);
  }
  // +0300, -07:30, +03 or Z, in minutes; undefined for no zone.
  function zoneOf(text) {
    if (!text) return undefined;
    if (/^(?:z|utc|gmt)$/i.test(text)) return 0;
    const match = /^([+-])(\d\d):?(\d\d)?$/.exec(text);
    return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] || 0)) : undefined;
  }
  // A number of seconds, or of thousandths, millionths or billionths of one, since 1970.
  function epoch(value) {
    const size = Math.abs(value);
    if (!(size >= 1e8)) return null;
    // Through millionths, so that 1798538400.123 does not lose a thousandth to rounding.
    return Math.floor(size < 1e11 ? Math.round(value * 1e6) / 1e3 : size < 1e14 ? value : size < 1e17 ? value / 1000 : value / 1e6);
  }

  const ISO = /^\[?(\d{4})([-/.])(\d\d)\2(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d{1,9}))?)?(?: ?(Z\b|UTC\b|GMT\b|[+-]\d\d:?\d\d\b|[+-]\d\d\b(?!:)))?\]?/i;
  const DAY_FIRST = /^\[?(\d\d)([-/ ])([A-Za-z]{3})\2(\d{4})[ :](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?: ?(Z\b|UTC\b|GMT\b|[+-]\d\d:?\d\d\b))?(?: [A-Z][a-z]+\/[A-Z]\w+)?\]?/;
  const CTIME = /^\[?(?:[A-Z][a-z]{2} )?([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))? (?:([A-Z]{3,4}) )?(\d{4})\]?(?!\d)/;
  const SYSLOG = /^([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))? (\S+) (?=\S)/;
  const RUBY = /^([DIWEFA]), \[/;
  const KLOG = /^([IWEF])(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{1,9}) +\d+ [^\]\s]{1,200}\] /;
  const LOGCAT = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{1,9}) +\d+ +\d+ ([VDIWEFA]) /;
  const SECONDS = /^\[?(\d{10})(?:\.(\d{1,9})|(\d{3}))?\]?(?=\s)/;
  const CLOCK = /^\[?(\d\d):(\d\d):(\d\d)(?:[.,]\d{1,9})?\]?(?=\s)/;
  const ACCESS_DATE = /^(\d\d)\/([A-Za-z]{3})\/(\d{4}):(\d\d):(\d\d):(\d\d) ([+-]\d{4})\] /;
  const ACCESS_REST = /^"([^"\\]*(?:\\.[^"\\]*)*)" (\d{3}) (\d+|-)(?= |$)/;
  const LETTER = { V: TRACE, D: DEBUG, I: INFO, W: WARN, E: ERROR, F: FATAL, A: NONE };

  /* ---------- One line ---------- */

  // What parsing gives; one object is used again for every line.
  const line = { format: '', time: NaN, naive: false, yearless: false, level: NONE, message: '', status: '' };
  function found(format, time, zone, level, message, yearless = false, status = '') {
    line.format = format;
    line.naive = time !== null && zone === undefined;
    line.time = time === null ? NaN : time - (zone || 0) * 60000;
    line.yearless = yearless;
    line.level = level;
    line.message = message;
    line.status = status; // of a web request; it tells groups apart
    return true;
  }

  function parseAccess(text) {
    const at = text.indexOf('[');
    if (at < 6 || at > 400 || text[at - 1] !== ' ') return false;
    const date = ACCESS_DATE.exec(text.slice(at + 1, at + 40));
    if (!date) return false;
    const rest = text.slice(at + 1 + date[0].length);
    const request = ACCESS_REST.exec(rest);
    if (!request) return false;
    const time = timeOf(Number(date[3]), month(date[2]), Number(date[1]), Number(date[4]), Number(date[5]), Number(date[6]));
    if (time === null) return false;
    const [method = '', target = ''] = request[1].split(' ');
    const status = Number(request[2]);
    const query = target.search(/[?#]/);
    return found('access', time, zoneOf(date[7]), levelOfStatus(status), `${method} ${query < 0 ? target : target.slice(0, query)}`.trimEnd(), false, request[2]);
  }

  const TIME_KEYS = ['time', 'timestamp', '@timestamp', 'ts', 't', 'datetime', 'date', 'asctime', 'eventTime', '_time', '__REALTIME_TIMESTAMP', '@t'];
  const LEVEL_KEYS = ['level', 'severity', 'lvl', 'levelname', 'log.level', 'loglevel', 'logLevel', 'level_name', '@level', '@l', 'PRIORITY', 'priority'];
  const MESSAGE_KEYS = ['msg', 'message', 'MESSAGE', 'event', 'log', '@message', '@m', '@mt', 'short_message', 'error', 'err'];
  const pick = (object, keys) => { for (const key of keys) if (Object.hasOwn(object, key) && object[key] !== null && object[key] !== '') return object[key]; return undefined; };

  // A time in a field: { time, zone } or null.
  function fieldTime(value) {
    if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,19}(?:\.\d{1,9})?$/.test(value))) { const time = epoch(Number(value)); return time === null ? null : { time, zone: 0 }; }
    if (typeof value !== 'string') return null;
    const iso = ISO.exec(value);
    if (iso) { const time = timeOf(Number(iso[1]), Number(iso[3]), Number(iso[4]), Number(iso[5]), Number(iso[6]), Number(iso[7] || 0), iso[8]); return time === null ? null : { time, zone: zoneOf(iso[9]) }; }
    const access = ACCESS_DATE.exec(`${value}] `);
    if (access) { const time = timeOf(Number(access[3]), month(access[2]), Number(access[1]), Number(access[4]), Number(access[5]), Number(access[6])); return time === null ? null : { time, zone: zoneOf(access[7]) }; }
    return null;
  }
  function fieldLevel(value) {
    if (typeof value === 'string' && /^\d$/.test(value)) return SEVERITY[Number(value)] ?? NONE;
    if (typeof value === 'string') return levelOfWord(value.trim());
    if (typeof value !== 'number') return NONE;
    // pino and bunyan count 10, 20, … 60; GELF and syslog 0 to 7.
    return value >= 60 ? FATAL : value >= 50 ? ERROR : value >= 40 ? WARN : value >= 30 ? INFO : value >= 20 ? DEBUG : value >= 10 ? TRACE : SEVERITY[value] ?? NONE;
  }

  function parseJson(text) {
    let object;
    try { object = JSON.parse(text); } catch { return false; }
    if (object === null || typeof object !== 'object' || Array.isArray(object)) return false;
    const nested = object.log !== null && typeof object.log === 'object' ? object.log : {};
    const at = fieldTime(pick(object, TIME_KEYS));
    let message = pick(object, MESSAGE_KEYS);
    if (message !== null && typeof message === 'object') message = pick(message, ['message', 'msg']) ?? JSON.stringify(message);
    const words = message === undefined ? '' : String(message).trimEnd();
    let level = fieldLevel(pick(object, LEVEL_KEYS) ?? nested.level);
    // Containers wrap the program's own line: {"log": "… ERROR …"}.
    if (level === NONE && typeof object.log === 'string') level = levelIn(object.log.replace(ISO, ''));
    return found('json', at && at.time, at ? at.zone : undefined, level, words || Object.keys(object).join(' '));
  }

  function parseLogfmt(text) {
    if (!/^[\w.@-]{1,60}=/.test(text)) return false;
    const pairs = {};
    let count = 0;
    const PAIR = /([\w.@-]{1,60})=(?:"([^"\\]*(?:\\.[^"\\]*)*)"|(\S*))(?:\s+|$)/y;
    for (let match = PAIR.exec(text); match && count < 60; match = PAIR.exec(text)) { if (!Object.hasOwn(pairs, match[1])) pairs[match[1]] = match[2] ?? match[3]; count += 1; }
    if (count < 2) return false;
    const at = fieldTime(pick(pairs, TIME_KEYS));
    const level = pick(pairs, LEVEL_KEYS);
    if (!at && level === undefined) return false;
    return found('logfmt', at && at.time, at ? at.zone : undefined, level === undefined ? NONE : fieldLevel(level), pick(pairs, MESSAGE_KEYS) ?? text);
  }

  function parseSyslog(text) {
    let rest = text;
    let level = NONE;
    const priority = /^<(\d{1,3})>/.exec(text);
    if (priority) {
      if (Number(priority[1]) > 191) return false;
      level = SEVERITY[Number(priority[1]) % 8];
      rest = text.slice(priority[0].length);
      if (/^1 /.test(rest)) {
        // RFC 5424: 1 time host program process message-id [data] text
        const fields = /^1 (\S+) (\S+) (\S+) (\S+) (\S+) /.exec(rest);
        if (!fields) return false;
        const at = fields[1] === '-' ? null : fieldTime(fields[1]);
        let message = rest.slice(fields[0].length);
        if (message.startsWith('[')) {
          let quoted = false;
          let end = 0;
          for (; end < message.length; end += 1) {
            const character = message[end];
            if (quoted) { if (character === '\\') end += 1; else if (character === '"') quoted = false; } else if (character === '"') quoted = true;
            else if (character === ']' && message[end + 1] !== '[') { end += 1; break; }
          }
          message = message.slice(end);
        } else if (message.startsWith('-')) message = message.slice(1);
        return found('syslog-5424', at && at.time, at ? at.zone : undefined, level, `${fields[3]}: ${message.replace(/^\s*\ufeff?/, '')}`);
      }
    }
    const match = SYSLOG.exec(rest);
    if (match && month(match[1])) {
      const time = timeOf(2000, month(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), match[6]);
      if (time === null) return false;
      const message = rest.slice(match[0].length);
      if (level === NONE) level = levelIn(message.replace(/^[^\s:[]{1,100}(?:\[\d+\])?: ?/, ''));
      return found('syslog', time, undefined, level, message, true);
    }
    return priority ? found('syslog', null, undefined, level, rest) : false;
  }

  // What follows a time: the level, and which program writes so.
  function stamped(time, zone, rest) {
    const message = rest.replace(/^\s?(?:stdout|stderr) [FP] |^ ?#\d+\]\s+/, '').replace(/^[\s\-|:,]{1,8}/, '');
    const format = /^\[\w{3,6}\] \d+#\d+: /.test(message) ? 'nginx-error' : /^\[[\w-]*:\w+\] \[pid \d+/.test(message) ? 'apache-error' : 'stamped';
    return found(format, time, zone, levelIn(message), message);
  }

  function parseStamped(text) {
    let match = ISO.exec(text);
    if (match) {
      const time = timeOf(Number(match[1]), Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]), Number(match[7] || 0), match[8]);
      return time === null ? false : stamped(time, zoneOf(match[9]), text.slice(match[0].length));
    }
    match = CTIME.exec(text);
    if (match && month(match[1])) {
      const time = timeOf(Number(match[8]), month(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), match[6]);
      return time === null ? false : stamped(time, zoneOf(match[7]), text.slice(match[0].length));
    }
    match = DAY_FIRST.exec(text);
    if (match && month(match[3])) {
      const time = timeOf(Number(match[4]), month(match[3]), Number(match[1]), Number(match[5]), Number(match[6]), Number(match[7]), match[8]);
      return time === null ? false : stamped(time, zoneOf(match[9]), text.slice(match[0].length));
    }
    match = RUBY.exec(text);
    if (match && parseStamped(text.slice(match[0].length - 1))) { line.level = LETTER[match[1]]; return true; }
    match = KLOG.exec(text);
    if (match) {
      const time = timeOf(2000, Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]), match[7]);
      return time === null ? false : found('klog', time, undefined, LETTER[match[1]], text.slice(match[0].length), true);
    }
    match = LOGCAT.exec(text);
    if (match) {
      const time = timeOf(2000, Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), match[6]);
      return time === null ? false : found('logcat', time, undefined, LETTER[match[7]], text.slice(match[0].length), true);
    }
    match = SECONDS.exec(text);
    if (match) return stamped(Number(match[1]) * 1000 + thousandths(match[3] || match[2]), 0, text.slice(match[0].length));
    match = CLOCK.exec(text);
    if (match && Number(match[1]) < 24) { const message = text.slice(match[0].length).trimStart(); return found('clock', null, undefined, levelIn(message), message); }
    return false;
  }

  // "ERROR: …", "[error] …" and "WARNING:root:…", with no time.
  const LEVEL_FIRST = new RegExp(`^(?:\\[(${NAMES})\\]|(${NAMES.toUpperCase()})(?=[:\\s|]|$)|(${NAMES}):)`, 'i');
  function parseLevel(text) {
    const match = LEVEL_FIRST.exec(text);
    if (!match) return false;
    // Without brackets or a colon only capitals count: "error handling was added" is a sentence.
    if (match[2] && match[2] !== match[2].toUpperCase() && text[match[0].length] !== ':') return false;
    return found('leveled', null, undefined, levelOfWord(match[1] || match[2] || match[3]), text);
  }

  // Fills "line" and gives true, or false for a line of no known form.
  function parseLine(text) {
    const first = text.charCodeAt(0);
    if (first === 0x7b) return parseJson(text);
    if (first === 0x3c && parseSyslog(text)) return true;
    if (parseAccess(text) || parseStamped(text)) return true;
    return parseSyslog(text) || parseLogfmt(text) || parseLevel(text);
  }

  /* ---------- Groups ---------- */

  // The parts of a message that change from one time to the next.
  const CHANGING = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b0x[0-9a-f]+\b|\b(?=[a-f]{0,40}\d)[0-9a-f]{8,}\b|\d+(?:[.,:]\d+)*/gi;
  const template = (message) => (message.length > 300 ? message.slice(0, 300) : message).replace(CHANGING, '<*>').replace(/\s+/g, ' ').trim();

  // Colours and other terminal sequences.
  // eslint-disable-next-line no-control-regex
  const COLOUR = /\x1b\[[0-9;:]*m/g;
  // eslint-disable-next-line no-control-regex
  const TERMINAL = /\x1b(?:\[[0-?]{0,40}[ -/]{0,8}[@-~]|[\]P^_X]|[@-Z\\-~])/;

  /* ---------- Reading ---------- */

  function grow(array, length) {
    const next = new array.constructor(length);
    next.set(array);
    return next;
  }

  // Control characters and bytes that are no UTF-8 are rare in a log, even in a damaged one.
  const isText = (bytes) => {
    let odd = new TextDecoder().decode(bytes).split('\ufffd').length - 1;
    for (const byte of bytes) if (byte < 9 || (byte > 13 && byte < 32 && byte !== 27)) odd += 1;
    return odd <= bytes.length * 0.1;
  };

  // The file as UTF-8 in a Blob, unpacked from gzip or recoded from UTF-16 where needed.
  async function prepare(file, issues, { keepGoing, onProgress }) {
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const collect = async (parts, limit) => {
      let blob = new Blob([]);
      let waiting = [];
      let size = 0;
      let total = 0;
      for await (const part of parts) {
        waiting.push(part);
        size += part.length;
        total += part.length;
        if (size > 32 * 1024 * 1024) { blob = new Blob([blob, ...waiting]); waiting = []; size = 0; }
        if (total >= limit) { issues.push({ level: 'warning', code: 'unpacked-limit' }); break; }
        if (!keepGoing()) return null;
      }
      return new Blob([blob, ...waiting]);
    };
    if (head[0] === 0x1f && head[1] === 0x8b) {
      const { gunzip, isTarHeader } = window.ToolkitArchive;
      const source = window.ToolkitBinary.openSource(file);
      const report = {};
      const blob = await collect(gunzip(source, report, { keepGoing, onProgress: (part) => onProgress(Math.min(part, 1) / 2) }), MAX_UNPACKED);
      if (!blob || report.stopped) return null;
      if (!blob.size) throw new LogError(report.problem || !report.members ? 'gzip-damaged' : 'empty');
      if (isTarHeader(new Uint8Array(await blob.slice(0, 512).arrayBuffer()))) throw new LogError('archive');
      if (report.problem) issues.push({ level: 'warning', code: 'gzip-damaged' });
      const inner = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
      if (!isText(inner)) throw new LogError('not-text');
      return { blob, packed: true };
    }
    if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) {
      const decoder = new TextDecoder(head[0] === 0xff ? 'utf-16le' : 'utf-16be');
      const encoder = new TextEncoder();
      const recode = async function* recode() {
        for (let at = 0; at < file.size; at += CHUNK) yield encoder.encode(decoder.decode(await file.slice(at, at + CHUNK).arrayBuffer(), { stream: at + CHUNK < file.size }));
      };
      const blob = await collect(recode(), MAX_UNPACKED);
      return blob && { blob, encoding: 'UTF-16' };
    }
    const type = window.ToolkitBinary.identify(head);
    if (type && (type.kind === 'archive' || type.kind === 'disk')) throw new LogError('archive');
    if (!isText(head)) throw new LogError('not-text');
    return { blob: file };
  }

  /* Reads the whole file. Resolves to the log, or to null when keepGoing()
     says to stop. limit is the number of entries kept. */
  async function open(file, { keepGoing = () => true, onProgress = () => {}, limit = MAX_ENTRIES, chunk = CHUNK } = {}) {
    if (!file.size) throw new LogError('empty');
    const issues = [];
    const ready = await prepare(file, issues, { keepGoing, onProgress });
    if (!ready) return null;
    const { blob } = ready;

    let room = 4096;
    let offsets = new Float64Array(room);
    let lengths = new Uint32Array(room);
    let lines = new Uint32Array(room);
    let times = new Float64Array(room);
    let marks = new Uint8Array(room);
    let groupOf = new Uint32Array(room);
    let count = 0;
    let lineNumber = 0;
    let full = false;
    const formats = {};
    const groups = [];
    const known = new Map();
    const odd = { unknown: 0, long: 0, zero: 0, invalid: 0, terminal: 0 };
    // Logs without a year: each step from December back to January starts another.
    let turns = 0;
    let lastMonth = 0;
    let attached = false; // lines of no known form belong to the entry before them

    function groupFor(message, level, status) {
      const text = `${status}${status && ' '}${template(message)}`;
      const key = `${level} ${text}`;
      let index = known.get(key);
      if (index === undefined) {
        if (groups.length >= MAX_GROUPS) { index = known.get(''); if (index === undefined) { index = groups.length; known.set('', index); groups.push({ text: null, level: NONE, count: 0, first: -1, last: -1, from: NaN, to: NaN }); } } else {
          index = groups.length;
          known.set(key, index);
          groups.push({ text, level, count: 0, first: count, last: count, from: NaN, to: NaN });
        }
      }
      return index;
    }

    // One line of the file at a byte offset.
    function take(text, offset, length) {
      lineNumber += 1;
      if (text === '' || /^\s*$/.test(text.slice(0, 200)) && text.trim() === '') return;
      if (length > LINE) odd.long += 1;
      if (text.includes('\0')) odd.zero += 1;
      if (text.includes('\ufffd')) odd.invalid += 1;
      let plain = text;
      if (text.includes('\x1b')) { plain = text.replace(COLOUR, ''); if (TERMINAL.test(plain)) odd.terminal += 1; }
      if (plain.charCodeAt(0) === 0) { let from = 0; while (plain.charCodeAt(from) === 0) from += 1; plain = plain.slice(from); }
      const matched = plain !== '' && parseLine(plain);
      if (!matched && count && (attached || /^\s/.test(plain))) { lengths[count - 1] = Math.min(offset + length - offsets[count - 1], 0xffffffff); return; }
      if (count >= limit) { full = true; return; }
      if (!matched) { odd.unknown += 1; found('plain', null, undefined, NONE, plain); }
      if (count === room) {
        room *= 2;
        [offsets, lengths, lines, times, marks, groupOf] = [offsets, lengths, lines, times, marks, groupOf].map((array) => grow(array, room));
      }
      attached = matched && !['access', 'json', 'logfmt', 'syslog', 'syslog-5424'].includes(line.format);
      formats[line.format] = (formats[line.format] || 0) + 1;
      let { time } = line;
      if (line.yearless) {
        const now = new Date(time).getUTCMonth() + 1;
        let turn = turns;
        if (lastMonth && lastMonth - now > 6) { turns += 1; turn = turns; lastMonth = now; } else if (lastMonth && now - lastMonth > 6) turn = turns - 1; else lastMonth = now;
        // Leap years only, so that 29 February survives until the year is known.
        const date = new Date(time);
        date.setUTCFullYear(2000 + 4 * (turn + 1));
        time = date.getTime();
      }
      const group = groupFor(line.message, line.level, line.status);
      offsets[count] = offset;
      lengths[count] = length;
      lines[count] = lineNumber;
      times[count] = time;
      marks[count] = line.level | (line.yearless ? YEARLESS : 0) | (line.naive ? NAIVE : 0);
      groupOf[count] = group;
      groups[group].count += 1;
      count += 1;
    }

    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const cut = (text) => { const end = text.endsWith('\r') ? text.length - 1 : text.length; return end > LINE ? text.slice(0, LINE) : text.slice(0, end); };
    // Bytes of an unfinished line from the chunk before; of a very long one only the start is kept.
    let rest = new Uint8Array(0);
    let restStart = 0;
    let restLength = 0;
    let turn = Date.now();
    const breathe = async () => {
      if (Date.now() - turn <= TURN) return true;
      await pause();
      turn = Date.now();
      return keepGoing();
    };
    const mark = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
    let position = mark[0] === 0xef && mark[1] === 0xbb && mark[2] === 0xbf ? 3 : 0;
    restStart = position;
    while (position < blob.size && !full) {
      const bytes = new Uint8Array(await blob.slice(position, position + chunk).arrayBuffer());
      if (!keepGoing()) return null;
      let from = 0;
      // The line begun in the chunk before.
      if (restLength) {
        const stop = bytes.indexOf(10);
        const part = stop < 0 ? bytes : bytes.subarray(0, stop);
        const room_ = Math.max(0, LINE + 4 - rest.length);
        const joined = new Uint8Array(rest.length + Math.min(part.length, room_));
        joined.set(rest);
        joined.set(part.subarray(0, room_), rest.length);
        rest = joined;
        restLength += part.length;
        if (stop < 0) { position += bytes.length; continue; }
        take(cut(decoder.decode(rest)), restStart, restLength);
        rest = new Uint8Array(0);
        restLength = 0;
        from = stop + 1;
      }
      const end = bytes.lastIndexOf(10) + 1;
      if (end > from) {
        const segment = bytes.subarray(from, end);
        const text = decoder.decode(segment);
        const start = position + from;
        // With one character for every byte, places in the text are places in the file.
        const direct = text.length === segment.length;
        for (let at = 0; at < segment.length && !full;) {
          const stop = direct ? text.indexOf('\n', at) : segment.indexOf(10, at);
          take(cut(direct ? text.slice(at, Math.min(stop, at + LINE + 1)) : decoder.decode(segment.subarray(at, Math.min(stop, at + LINE + 4)))), start + at, stop - at);
          at = stop + 1;
          if (lineNumber % 256 === 0 && !(await breathe())) return null;
        }
      }
      const tail = Math.max(end, from);
      if (tail < bytes.length) {
        rest = bytes.slice(tail, tail + LINE + 4);
        restStart = position + tail;
        restLength = bytes.length - tail;
      }
      position += bytes.length;
      onProgress(ready.packed ? 0.5 + position / blob.size / 2 : position / blob.size);
    }
    if (restLength && !full) take(cut(decoder.decode(rest)), restStart, restLength);
    if (!count) throw new LogError('empty');
    if (full) issues.push({ level: 'warning', code: 'limit', values: { count } });

    const log = { blob, count, offsets, lengths, lines, times, marks, groupOf, groups, formats, issues, lineCount: lineNumber, encoding: ready.encoding || '', complete: !full };
    settleYears(log, turns, file.lastModified);
    if (!(await summarise(log, odd, keepGoing))) return null;
    return log;
  }

  // The last entry of a log without years is from the year the file was last changed, or the one before.
  function settleYears(log, turns, changed) {
    const { times, marks, count } = log;
    let last = -1;
    for (let index = count - 1; index >= 0 && last < 0; index -= 1) if (marks[index] & YEARLESS) last = index;
    if (last < 0) return;
    const end = Number.isFinite(changed) && changed > 0 ? changed : Date.now();
    let year = new Date(end).getUTCFullYear();
    const place = new Date(times[last]);
    const lastTurn = (place.getUTCFullYear() - 2000) / 4 - 1;
    place.setUTCFullYear(year);
    // A day of grace: the log may keep the time of a zone ahead of UTC.
    if (place.getTime() > end + 86400000) year -= 1;
    for (let index = 0; index < count; index += 1) {
      if (!(marks[index] & YEARLESS)) continue;
      const date = new Date(times[index]);
      date.setUTCFullYear(year + (date.getUTCFullYear() - 2000) / 4 - 1 - lastTurn);
      times[index] = date.getTime();
    }
    log.year = year;
    log.issues.push({ level: 'info', code: 'year-assumed', values: { year } });
  }

  /* ---------- Summary ---------- */

  async function summarise(log, odd, keepGoing) {
    const { times, marks, groupOf, groups, count, issues } = log;
    const levels = new Array(LEVELS.length).fill(0);
    let first = Infinity;
    let last = -Infinity;
    let timed = 0;
    let naive = 0;
    let backwards = 0;
    let before = -Infinity;
    const minutes = new Map(); // errors in each minute
    for (let index = 0; index < count; index += 1) {
      const level = marks[index] & LEVEL_MASK;
      const time = times[index];
      const group = groups[groupOf[index]];
      levels[level] += 1;
      group.last = index;
      if (group.first < 0) group.first = index;
      if (Number.isNaN(time)) continue;
      timed += 1;
      if (marks[index] & NAIVE) naive += 1;
      if (time < first) first = time;
      if (time > last) last = time;
      if (time < before - 1000) backwards += 1;
      before = time;
      if (!(time >= group.from)) group.from = time;
      if (!(time <= group.to)) group.to = time;
      if (level >= ERROR) { const minute = Math.floor(time / 60000); minutes.set(minute, (minutes.get(minute) || 0) + 1); }
      if (index % 200000 === 199999) { await pause(); if (!keepGoing()) return false; }
    }
    Object.assign(log, { levels, timed, zone: !timed ? null : naive === timed ? 'none' : naive ? 'mixed' : 'utc', first: timed ? first : null, last: timed ? last : null });

    let peak = null;
    for (const [minute, errors] of minutes) if (!peak || errors > peak.count) peak = { time: minute * 60000, count: errors };
    log.peak = peak;
    const errors = levels[ERROR] + levels[FATAL];
    const span = timed ? Math.max(1, Math.floor(last / 60000) - Math.floor(first / 60000) + 1) : 0;
    if (peak && peak.count >= 10 && span >= 5 && peak.count >= 5 * (errors / span)) issues.push({ level: 'danger', code: 'error-burst', values: { count: peak.count, time: peak.time } });

    // The longest time with no entry, when entries usually come much closer together.
    if (timed > 20) {
      const sorted = Float64Array.from({ length: timed });
      let at = 0;
      for (let index = 0; index < count; index += 1) if (!Number.isNaN(times[index])) { sorted[at] = times[index]; at += 1; }
      if (backwards || naive !== timed) sorted.sort();
      let gap = 0;
      let from = 0;
      for (let index = 1; index < timed; index += 1) if (sorted[index] - sorted[index - 1] > gap) { gap = sorted[index] - sorted[index - 1]; from = sorted[index - 1]; }
      if (gap >= 600000 && gap > 20 * ((last - first) / (timed - 1))) issues.push({ level: 'warning', code: 'gap', values: { from, length: gap } });
    }
    const top = groups.reduce((most, group) => (group.text !== null && group.count > most.count ? group : most), { count: 0 });
    if (count >= 100 && top.count > count / 2) issues.push({ level: 'info', code: 'repeated', count: top.count, values: { text: top.text } });
    const add = (level, code, number) => { if (number) issues.push({ level, code, count: number }); };
    add('warning', 'zero-bytes', odd.zero);
    add('warning', 'terminal', odd.terminal);
    if (log.zone === 'mixed') issues.push({ level: 'warning', code: 'mixed-zones' });
    add('info', 'backwards', backwards);
    if (odd.unknown < count) add('info', 'unknown-lines', odd.unknown);
    add('info', 'long-lines', odd.long);
    add('info', 'invalid-text', odd.invalid);
    const rank = { danger: 0, warning: 1, info: 2 };
    issues.sort((a, b) => rank[a.level] - rank[b.level]);
    return true;
  }

  /* ---------- Looking things up ---------- */

  const levelAt = (log, index) => log.marks[index] & LEVEL_MASK;

  // One entry with its text, or the start of a very long one.
  async function read(log, index) {
    const start = log.offsets[index];
    const length = log.lengths[index];
    const bytes = new Uint8Array(await log.blob.slice(start, start + Math.min(length, SHOWN)).arrayBuffer());
    return { index, line: log.lines[index], time: Number.isNaN(log.times[index]) ? null : log.times[index], level: LEVELS[levelAt(log, index)], text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).replace(/\r$/, ''), cut: length > SHOWN };
  }

  /* The numbers of the entries that match every condition given: levels (a Set
     of level names), from and to (milliseconds, to is not included), group
     (its number) and text (without regard to case; the file is read again). */
  async function find(log, { levels = null, from = null, to = null, group = null, text = '' } = {}, { keepGoing = () => true, onProgress = () => {} } = {}) {
    const allowed = LEVELS.map((name) => !levels || levels.has(name));
    const passes = (index) => allowed[levelAt(log, index)] && (group === null || log.groupOf[index] === group)
      && ((from === null && to === null) || (!Number.isNaN(log.times[index]) && (from === null || log.times[index] >= from) && (to === null || log.times[index] < to)));
    let result = new Uint32Array(1024);
    let size = 0;
    const keep = (index) => { if (size === result.length) result = grow(result, size * 2); result[size] = index; size += 1; };
    let turn = Date.now();
    const wanted = text.toLowerCase();
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let bytes = new Uint8Array(0);
    let start = 0;
    for (let index = 0; index < log.count; index += 1) {
      if (index % 512 === 0 && Date.now() - turn > TURN) { onProgress(index / log.count); await pause(); if (!keepGoing()) return null; turn = Date.now(); }
      if (!passes(index)) continue;
      if (!wanted) { keep(index); continue; }
      const at = log.offsets[index];
      const length = Math.min(log.lengths[index], 1024 * 1024);
      if (at < start || at + length > start + bytes.length) {
        start = at;
        bytes = new Uint8Array(await log.blob.slice(at, at + CHUNK).arrayBuffer());
        if (!keepGoing()) return null;
      }
      if (decoder.decode(bytes.subarray(at - start, at - start + length)).toLowerCase().includes(wanted)) keep(index);
    }
    return result.subarray(0, size);
  }

  const STEPS = [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 10800, 21600, 43200, 86400, 604800].map((seconds) => seconds * 1000);

  // Entries over time in at most "most" equal steps: { from, step, bins: [{ total, warn, error }] }, or null without times.
  function timeline(log, indices = null, most = 96) {
    let first = Infinity;
    let last = -Infinity;
    const total = indices ? indices.length : log.count;
    const each = (visit) => { for (let n = 0; n < total; n += 1) { const index = indices ? indices[n] : n; const time = log.times[index]; if (!Number.isNaN(time)) visit(time, index); } };
    each((time) => { if (time < first) first = time; if (time > last) last = time; });
    if (first === Infinity) return null;
    const fits = (width) => Math.floor(last / width) - Math.floor(first / width) + 1 <= most;
    let step = STEPS.find(fits);
    if (!step) { step = STEPS[STEPS.length - 1]; while (!fits(step)) step *= 2; }
    const from = Math.floor(first / step) * step;
    const bins = Array.from({ length: Math.floor((last - from) / step) + 1 }, () => ({ total: 0, warn: 0, error: 0 }));
    each((time, index) => {
      const bin = bins[Math.floor((time - from) / step)];
      const level = levelAt(log, index);
      bin.total += 1;
      if (level === WARN) bin.warn += 1; else if (level >= ERROR) bin.error += 1;
    });
    return { from, step, bins };
  }

  // The lines of the given entries as they are in the file, for saving; null when stopped.
  async function extract(log, indices, { keepGoing = () => true } = {}) {
    const parts = [];
    let from = -1;
    let to = -1;
    let turn = Date.now();
    // Neighbours are one part; every part ends with its line break.
    const close = () => { if (from >= 0) parts.push(log.blob.slice(from, to), '\n'); };
    for (let n = 0; n < indices.length; n += 1) {
      const start = log.offsets[indices[n]];
      const end = start + log.lengths[indices[n]];
      if (from >= 0 && n && indices[n] === indices[n - 1] + 1) to = end; else { close(); from = start; to = end; }
      if (n % 1024 === 0 && Date.now() - turn > TURN) { await pause(); if (!keepGoing()) return null; turn = Date.now(); }
    }
    close();
    return new Blob(parts, { type: 'text/plain' });
  }

  window.ToolkitLog = Object.freeze({ open, read, find, timeline, extract, parseLine: (text) => (parseLine(text) ? { ...line } : null), template, LogError, LEVELS });
}());
