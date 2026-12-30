/* Toolkit: assets/js/tools/pcap-inspector.js
   Opens a network capture: who talked to whom, names, requests, sign-ins in
   clear text, what looks wrong, and the packets themselves.
   assets/js/core/pcap.js reads the file and reports codes; the words for
   them are here. No upload. */
(function initPcapInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const bodyEl = field('piBody');
  if (!bodyEl || !window.ToolkitPcap) return;
  const { open, find, summary, packet, timeline, follow, extract, hideSecrets, PcapError, PROTOCOLS } = window.ToolkitPcap;
  const { lang, number, size, create, dropZone, readouts, findings, save, saveName, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 100;
  const VIEW_SHOWN = 25;
  const TALK_SHOWN = 65536;
  const PIECES_SHOWN = 5000;
  const HEX_SHOWN = 4096;
  const narrow = window.matchMedia('(max-width: 640px)');

  const ERRORS = { empty: 'This file holds no packets.', 'not-capture': 'This is not a network capture. pcap and pcapng files are read, also packed with gzip.', damaged: 'This capture is damaged: no packet could be read.', 'gzip-damaged': 'This gzip file is damaged: nothing in it could be unpacked.' };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const FINDINGS = {
    logins: 'Sign-ins sent without encryption: {{count}}. Everyone on the way could read the passwords, and so can everyone who gets this file.', keys: 'The file holds the keys of its encrypted connections. Whoever has it can read them.',
    'key-in-path': 'Requests with a long random part in their address: {{count}}. It may be a key for one use, such as a link that resets a password. It stays in the list of requests and in the summary; check these addresses before you share them.',
    arp: 'Addresses that more than one device answered for: {{count}}. {{address}} belongs to {{owners}}. A device may have been replaced, or one of them redirects the traffic.',
    'port-scan': '{{address}} tried {{count}} ports of {{target}} without getting through. This is what a port scan looks like.', 'host-scan': '{{address}} tried port {{port}} of {{count}} other devices without getting through. This is what a network scan looks like.',
    telnet: 'Telnet connections: {{count}}. Everything typed in them can be read.', 'old-tls': 'Connections with an outdated version of TLS: {{count}}, the first with {{version}}.', repeated: 'Data sent again: {{count}} packets, {{share}} of those with data. Packets get lost on the way.',
    refused: 'Connections that were refused: {{count}}.', unanswered: 'Connections nobody answered: {{count}}.', reset: 'Connections broken off with a reset: {{count}}.', 'zero-window': 'Packets saying that the receiver has no more room: {{count}}. A program reads its data too slowly.',
    'dns-failed': 'Names that could not be found: {{count}}, the first is {{name}} ({{answer}}).', 'clear-http': 'Requests sent without encryption (http): {{count}}.', dropped: 'Packets missed while recording: {{count}}. The capture has gaps.', short: 'Packets of which only the beginning was recorded: {{count}}.',
    fragments: 'Packets sent in pieces: {{count}}. Only the first piece names the ports.', backwards: 'Packets older than the one before: {{count}}.', 'damaged-packets': 'Packets whose headers are damaged or cut short: {{count}}.', link: 'Packets of a kind this tool does not take apart ({{link}}): {{count}}.',
    limit: 'The capture is longer: only its first {{count}} packets were read.', crowded: 'There are more conversations or addresses than can be listed. Some packets are shown without theirs.', untold: 'Names, requests and connections left out of the lists: {{count}}.', cut: 'The file ends in the middle of a packet.', damaged: 'The file is damaged from byte {{offset}} on. What came before is shown.',
    'gzip-damaged': 'The gzip data is damaged or cut short. What came before the damage is shown.', 'unpacked-limit': 'Reading stopped after 2 GB of unpacked data.'
  };
  const SEVERITIES = { danger: 'Danger', warning: 'Warning', info: 'Note' };
  const LOGINS = { 'http-basic': 'HTTP sign-in', 'http-form': 'Form with a password', 'http-bearer': 'HTTP access token', ftp: 'FTP', smtp: 'SMTP', pop3: 'POP3', imap: 'IMAP', irc: 'IRC', redis: 'Redis', ldap: 'LDAP', mqtt: 'MQTT', snmp: 'SNMP' };
  const LAYERS = { loopback: 'Loopback', ethernet: 'Ethernet', cooked: 'Linux cooked', vlan: 'VLAN', pppoe: 'PPPoE', wifi: 'Wi-Fi', arp: 'ARP', ipv4: 'IPv4', ipv6: 'IPv6', gre: 'GRE', tcp: 'TCP', udp: 'UDP', vxlan: 'VXLAN', icmp: 'ICMP', icmpv6: 'ICMPv6', dns: 'DNS' };
  const FIELDS = {
    family: 'Address family', source: 'Sent from', target: 'Sent to', type: 'Type', interface: 'Interface', id: 'Identifier', priority: 'Priority', transmitter: 'Transmitter', receiver: 'Receiver', protected: 'Encrypted', operation: 'Operation', sender: 'Sender', asked: 'Asked for', length: 'Length', ttl: 'Time to live', protocol: 'Protocol number',
    fragment: 'Piece starts at', hops: 'Hops left', sourcePort: 'From port', targetPort: 'To port', flags: 'Flags', sequence: 'Sequence number', acknowledged: 'Acknowledged up to', window: 'Window', data: 'Bytes of data', code: 'Code', answer: 'Answer', question: 'Question', record: 'Record'
  };

  const errorEl = field('piError');
  const resultEl = field('piResult');

  let file = null;
  let capture = null;
  let opening = 0;
  let talking = 0;
  let looking = 0;
  let found = null; // the numbers of the packets that pass the filter
  let flow = null; // the conversation the filter is set to
  let range = null; // the time chosen in the chart
  let shown = SHOWN;
  let viewShown = VIEW_SHOWN;
  let chart = null;
  let current = 0; // the step of the chart the pointer or the keyboard is on
  let talk = null;
  let chosen = null; // the packet on show

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  const percent = (part, whole) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits: 1 }).format(whole ? part / whole : 0);
  const date = (time) => { const value = new Date(time); return Number.isNaN(value.getTime()) ? '-' : value.toISOString().replace('T', ' ').slice(0, 23); };
  // Six decimals, or nine where the capture has them.
  const moment = (seconds, nanos, nano) => { const value = new Date(seconds * 1000); return Number.isNaN(value.getTime()) ? '-' : `${value.toISOString().slice(0, 19).replace('T', ' ')}.${String(nanos).padStart(9, '0').slice(0, nano ? 9 : 6)}`; };
  function duration(ms) {
    if (!(ms >= 0)) return '-';
    if (ms < 1000) return t('{{count}} ms', { count: number(ms, 1) });
    if (ms < 60000) return t('{{count}} s', { count: number(ms / 1000, 1) });
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return t('{{count}} min', { count: number(minutes) });
    if (minutes < 2880) return t('{{hours}} h {{minutes}} min', { hours: number(Math.floor(minutes / 60)), minutes: number(minutes % 60) });
    return t('{{count}} days', { count: number(ms / 86400000, 1) });
  }
  const end = (address, port) => (port ? (address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`) : address);
  const sides = (item) => [end(capture.hosts[item.a].address, item.aPort), end(capture.hosts[item.b].address, item.bPort)];

  function render() {
    if (!capture) return;
    field('piSource').textContent = `${visible(file.name)} · ${size(file.size)}`;
    const links = [...new Set(capture.interfaces.map((item) => item.linkName))];
    readouts(field('piStats'), [
      [t('Packets'), number(capture.count)], [t('Bytes on the wire'), size(capture.bytes)], [t('Conversations'), number(capture.flows.length)], [t('Addresses'), number(capture.hosts.length)],
      capture.first === null ? null : [t('First packet'), `${date(capture.first)} UTC`], capture.first === null ? null : [t('Duration'), duration(capture.last - capture.first)],
      [t('File format'), `${capture.format} ${capture.version}`], [t('Recorded on'), links.slice(0, 4).join(', ')], capture.program ? [t('Recorded with'), brief(capture.program, 200), true] : null, capture.system ? [t('Computer'), brief(capture.system, 200), true] : null
    ]);
    findings(field('piFindings'), capture.issues.map(({ level, code, count, values = {} }) => ({
      level, label: t(SEVERITIES[level]),
      text: t(FINDINGS[code], { ...values, count: number(count ?? 0), share: percent(values.share ?? 0, 1), offset: number(values.offset ?? 0), name: brief(values.name || '', 100) })
    })));
    renderViews();
    renderFound();
    renderTalk();
    renderPacket();
  }

  /* ---------- Lists ---------- */

  const cell = (text, kind = null) => create('td', { class: kind }, text);
  function filterButton(text, label, action) {
    const button = create('button', { type: 'button', class: 'an-link', 'aria-label': label }, text);
    button.addEventListener('click', action);
    return button;
  }
  const show = (text) => filterButton(text, t('Show only the packets with {{text}}', { text }), () => { field('piText').value = text; flow = null; apply(true); });
  const flowButton = (index, text) => filterButton(text, t('Show only the packets of this conversation: {{text}}', { text }), () => { flow = index; field('piText').value = ''; apply(true); });

  function state(item) {
    if (item.transport !== 6) return '';
    if (item.refused) return t('refused');
    if (item.opened && !item.answered) return item.packets[1] ? t('not opened') : t('no answer');
    if (item.reset) return t('broken off');
    return item.closed ? t('closed') : t('still open');
  }

  const VIEWS = {
    conversations: {
      label: 'Conversations', note: 'Choose a conversation to see its packets, or its data put back in order.', head: ['Conversation', 'Data', 'Protocol', 'Name', 'Packets', 'Bytes', 'Duration', 'State'],
      items: () => capture.flows.map((item, index) => index).sort((a, b) => sum(capture.flows[b].bytes) - sum(capture.flows[a].bytes) || a - b),
      row: (index) => {
        const item = capture.flows[index];
        const [a, b] = sides(item);
        const data = sum(item.payload) ? filterButton(t('Show'), t('Show the data between {{a}} and {{b}}', { a, b }), () => openTalk(index)) : '-';
        return [create('td', { class: 'an-address' }, flowButton(index, `${a} → ${b}`)), cell(data), cell(PROTOCOLS[item.protocol]), cell(brief(item.name, 100) || '-', 'an-address'), cell(number(sum(item.packets)), 'an-number'), cell(size(sum(item.bytes)), 'an-number'), cell(duration(item.to - item.from), 'an-nowrap'), cell(state(item) || '-', 'an-nowrap')];
      }
    },
    addresses: {
      label: 'Addresses', head: ['Address', 'Names', 'Packets sent', 'Bytes sent', 'Packets received', 'Bytes received'],
      items: () => capture.hosts.map((item, index) => index).sort((a, b) => volume(b) - volume(a) || a - b),
      row: (index) => { const item = capture.hosts[index]; return [create('td', { class: 'an-address' }, show(item.address)), cell(item.names.map((name) => brief(name, 100)).join(', ') || '-', 'an-address'), cell(number(item.sent), 'an-number'), cell(size(item.sentBytes), 'an-number'), cell(number(item.received), 'an-number'), cell(size(item.receivedBytes), 'an-number')]; }
    },
    protocols: { label: 'Protocols', head: ['Protocol', 'Packets', 'Share', 'Bytes'], items: () => capture.protocols, row: (item) => [create('td', {}, show(item.name)), cell(number(item.packets), 'an-number'), cell(percent(item.packets, capture.count), 'an-number'), cell(size(item.bytes), 'an-number')] },
    names: { label: 'Names asked for (DNS)', head: ['Name', 'Type', 'Asked', 'Result', 'Answers'], items: () => capture.lookups, row: (item) => [cell(brief(item.name, 260), 'an-address'), cell(item.type), cell(number(item.asked), 'an-number'), cell(item.code || t('no answer'), item.code && item.code !== 'NOERROR' ? 'an-warn an-nowrap' : 'an-nowrap'), cell(item.answers.map((answer) => brief(answer, 260)).join(', ') || '-', 'an-address')] },
    requests: { label: 'HTTP requests', note: 'Passwords and keys in an address are not shown here, only [PASSWORD] or [SECRET] in their place.', head: ['Packet', 'Method', 'Address', 'Status'], items: () => capture.requests, row: (item) => [cell(packetButton(item.packet), 'an-number'), cell(brief(item.method, 20)), cell(brief(hideSecrets(/^https?:/i.test(item.path) ? item.path : item.host + item.path), 1000), 'an-address'), cell(item.status ? String(item.status) : t(item.missed ? 'answer not captured' : 'no answer'), item.status >= 400 ? 'an-warn' : null)] },
    secure: { label: 'Encrypted connections (TLS)', head: ['Packet', 'Name', 'Version', 'Cipher', 'Protocols offered'], items: () => capture.handshakes, row: (item) => [cell(packetButton(item.packet), 'an-number'), cell(brief(item.name, 260) || '-', 'an-address'), cell(item.version || t('no answer'), item.number && item.number < 0x0303 ? 'an-warn an-nowrap' : 'an-nowrap'), cell(item.cipher ? CIPHERS[item.cipher] || `0x${item.cipher.toString(16).toUpperCase().padStart(4, '0')}` : '-', 'an-address'), cell(brief(item.protocols.join(', '), 200) || '-')] },
    logins: { label: 'Sign-ins without encryption', note: 'The passwords themselves are not listed here. They can be seen in the data of the conversation.', head: ['Packet', 'Kind', 'User', 'Conversation'], items: () => capture.logins, row: (item) => [cell(packetButton(item.packet), 'an-number'), cell(t(LOGINS[item.kind])), cell(brief(item.user, 200) || '-', 'an-address'), create('td', { class: 'an-address' }, flowButton(item.flow, sides(capture.flows[item.flow]).join(' → ')))] }
  };
  const CIPHERS = {
    0x1301: 'TLS_AES_128_GCM_SHA256', 0x1302: 'TLS_AES_256_GCM_SHA384', 0x1303: 'TLS_CHACHA20_POLY1305_SHA256', 0xc02b: 'ECDHE_ECDSA_AES_128_GCM_SHA256', 0xc02c: 'ECDHE_ECDSA_AES_256_GCM_SHA384', 0xc02f: 'ECDHE_RSA_AES_128_GCM_SHA256', 0xc030: 'ECDHE_RSA_AES_256_GCM_SHA384', 0xcca8: 'ECDHE_RSA_CHACHA20_POLY1305', 0xcca9: 'ECDHE_ECDSA_CHACHA20_POLY1305',
    0x002f: 'RSA_AES_128_CBC_SHA', 0x0035: 'RSA_AES_256_CBC_SHA', 0x009c: 'RSA_AES_128_GCM_SHA256', 0x009d: 'RSA_AES_256_GCM_SHA384', 0xc009: 'ECDHE_ECDSA_AES_128_CBC_SHA', 0xc00a: 'ECDHE_ECDSA_AES_256_CBC_SHA', 0xc013: 'ECDHE_RSA_AES_128_CBC_SHA', 0xc014: 'ECDHE_RSA_AES_256_CBC_SHA', 0x000a: 'RSA_3DES_EDE_CBC_SHA', 0x0005: 'RSA_RC4_128_SHA', 0x0004: 'RSA_RC4_128_MD5'
  };
  const sum = ([one, two]) => one + two;
  const volume = (index) => capture.hosts[index].sentBytes + capture.hosts[index].receivedBytes;
  const packetButton = (index) => filterButton(number(index + 1), t('Show packet {{number}}', { number: number(index + 1) }), () => choosePacket(index, true));

  function renderViews() {
    const select = field('piView');
    const wanted = select.value;
    const names = Object.keys(VIEWS).filter((name) => VIEWS[name].items().length);
    select.replaceChildren(...names.map((name) => create('option', { value: name }, `${t(VIEWS[name].label)} (${number(VIEWS[name].items().length)})`)));
    if (names.includes(wanted)) select.value = wanted;
    renderView();
  }

  function renderView() {
    const view = VIEWS[field('piView').value];
    if (!view) { field('piViewWrap').hidden = true; field('piViewMore').hidden = true; field('piViewCount').textContent = field('piViewNote').textContent = ''; return; }
    const items = view.items();
    field('piViewWrap').hidden = false;
    field('piViewNote').textContent = view.note ? t(view.note) : '';
    field('piViewHead').replaceChildren(...view.head.map((name) => create('th', { scope: 'col' }, t(name))));
    field('piViewBody').replaceChildren(...items.slice(0, viewShown).map((item) => create('tr', {}, ...view.row(item))));
    field('piViewCount').textContent = t('{{shown}} of {{total}} shown', { shown: number(Math.min(viewShown, items.length)), total: number(items.length) });
    field('piViewMore').hidden = items.length <= viewShown;
  }

  /* ---------- The data of a conversation ---------- */

  async function openTalk(index) {
    const ticket = (talking += 1);
    showError('');
    field('piTalk').hidden = false;
    field('piTalkText').replaceChildren();
    field('piTalkNote').textContent = t('Reading the packets…');
    let next;
    try { next = await follow(capture, index, { limit: 16 * 1024 * 1024, keepGoing: () => ticket === talking }); } catch {
      if (ticket === talking) { closeTalk(); showError(t(GONE)); }
      return;
    }
    if (!next || ticket !== talking) return;
    talk = { index, ...next };
    renderTalk();
    field('piTalkText').focus();
  }

  function closeTalk() {
    talking += 1;
    talk = null;
    field('piTalk').hidden = true;
  }

  const join = (pieces) => { const all = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0)); let at = 0; for (const piece of pieces) { all.set(piece, at); at += piece.length; } return all; };
  // Letters as they are, everything else as dots.
  function readable(bytes) {
    const text = new TextDecoder().decode(bytes);
    // eslint-disable-next-line no-control-regex
    return visible(text.replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\ufffd]/g, '.').replace(/\t/g, ' ')).replace(/\\u000A/g, '\n');
  }

  function renderTalk() {
    if (!talk) return;
    const [a, b] = sides(capture.flows[talk.index]);
    let left = TALK_SHOWN;
    let { cut } = talk;
    const nodes = [];
    let last = null;
    // What one side says in several packets is one text: a letter may be cut between two of them.
    let said = [];
    const speak = () => { if (said.length) { nodes.push(create('span', { class: last ? 'an-side--b' : 'an-side--a' }, readable(join(said)))); said = []; } };
    for (const part of talk.parts) {
      if (left <= 0 || nodes.length > PIECES_SHOWN) { cut = true; break; }
      if (part.from !== last) { speak(); nodes.push(create('span', { class: 'an-side' }, `${nodes.length ? '\n' : ''}${part.from ? `${b} → ${a}` : `${a} → ${b}`}\n`)); last = part.from; }
      if (part.missing) { speak(); nodes.push(create('span', { class: 'an-side an-side--gap' }, `\n${t('[missing: {{size}}]', { size: size(part.missing) })}\n`)); continue; }
      said.push(part.bytes.subarray(0, left));
      if (part.bytes.length > left) cut = true;
      left -= part.bytes.length;
    }
    speak();
    field('piTalkText').replaceChildren(...nodes);
    const total = (from) => talk.parts.reduce((all, part) => all + (part.from === from && part.bytes ? part.bytes.length : 0), 0);
    field('piTalkNote').textContent = `${a} → ${b}: ${size(total(0))} · ${b} → ${a}: ${size(total(1))}${cut ? ` · ${t('Only the beginning is shown.')}` : ''}`;
    field('piTalkA').disabled = !total(0);
    field('piTalkB').disabled = !total(1);
  }

  function saveTalk(from) {
    if (!talk) return;
    save(new Blob(talk.parts.filter((part) => part.from === from && part.bytes).map((part) => part.bytes)), `${baseName()}-${talk.index + 1}-${from ? 'b' : 'a'}.bin`);
    window.showToast?.(t('Downloaded!'), 'success');
  }

  /* ---------- Packets ---------- */

  function renderFound() {
    if (!found) return;
    const parts = [];
    if (found.length !== capture.count) parts.push(t('{{count}} of {{total}} packets match', { count: number(found.length), total: number(capture.count) }));
    if (flow !== null) parts.push(sides(capture.flows[flow]).join(' → '));
    if (range) parts.push(t('{{from}} to {{to}}', { from: date(range[0]), to: date(range[1]) }));
    field('piFiltered').textContent = parts.join(' · ');
    renderChart();
    renderRows();
  }

  function renderRows() {
    const nano = capture.interfaces.some((item) => item.nano);
    const wanted = Math.min(shown, found.length);
    bodyEl.replaceChildren(...Array.from(found.subarray(0, wanted), (index) => {
      const item = summary(capture, index);
      const tags = [[item.repeated, 'sent again'], [item.reset, 'broken off'], [item.short, 'cut short']].filter(([on]) => on).map(([, text]) => create('span', { class: 'an-tag' }, t(text)));
      return create('tr', { class: chosen === index ? 'an-row--current' : null }, cell(packetButton(index), 'an-number'), cell(item.time === null ? '-' : moment(item.seconds, item.nanos, nano), 'an-nowrap'), cell(end(item.source, item.sourcePort) || '-', 'an-address'), cell(end(item.target, item.targetPort) || '-', 'an-address'),
        create('td', {}, item.protocol === 'Unknown' ? '-' : item.protocol, tags.length ? create('span', { class: 'an-tags' }, ...tags) : null), cell(number(item.length), 'an-number'));
    }));
    field('piCount').textContent = t('{{shown}} of {{total}} packets shown', { shown: number(wanted), total: number(found.length) });
    field('piTableWrap').hidden = !found.length;
    field('piSave').disabled = !found.length;
    field('piMore').hidden = found.length <= shown;
  }

  async function choosePacket(index, move = false) {
    const ticket = (looking += 1);
    showError('');
    let next;
    try { next = await packet(capture, index); } catch { if (ticket === looking) showError(t(GONE)); return; }
    if (ticket !== looking) return;
    chosen = index;
    chosenPacket = next;
    renderRows();
    renderPacket();
    if (move) { field('piHex').focus({ preventScroll: true }); field('piPacket').scrollIntoView({ block: 'nearest' }); }
  }
  let chosenPacket = null;

  function hexDump(bytes) {
    const width = narrow.matches ? 8 : 16;
    const lines = [];
    for (let at = 0; at < Math.min(bytes.length, HEX_SHOWN); at += width) {
      const row = Array.from(bytes.subarray(at, at + width));
      lines.push(`${at.toString(16).padStart(4, '0')}  ${row.map((byte) => byte.toString(16).padStart(2, '0')).join(' ').padEnd(width * 3 - 1)}  ${row.map((byte) => (byte > 31 && byte < 127 ? String.fromCharCode(byte) : '.')).join('')}`);
    }
    if (bytes.length > HEX_SHOWN) lines.push('…');
    return lines.join('\n');
  }

  function renderPacket() {
    field('piPacket').hidden = !chosenPacket;
    if (!chosenPacket) return;
    field('piPacketTitle').textContent = t('Packet {{number}}', { number: number(chosenPacket.number) });
    const value = (item) => (item === true ? t('yes') : item === false ? t('no') : typeof item === 'number' ? String(item) : brief(item, 600));
    readouts(field('piLayers'), chosenPacket.layers.map(({ name, fields }) => [LAYERS[name], fields.map(([code, item]) => `${t(FIELDS[code])}: ${value(item)}`).join(' · ') || '-', true]));
    field('piHex').textContent = hexDump(chosenPacket.bytes);
  }

  /* ---------- The filter ---------- */

  function apply(move = false) {
    if (!capture) return;
    showError('');
    found = find(capture, { text: field('piText').value, flow, from: range ? range[0] : null, to: range ? range[1] : null, marked: field('piMarked').checked });
    shown = SHOWN;
    renderFound();
    if (move) field('piTableWrap').focus();
  }

  function reset() {
    field('piText').value = '';
    field('piMarked').checked = false;
    flow = null;
    range = null;
    apply();
  }

  /* ---------- Over time ---------- */

  const binStart = (index) => chart.from + index * chart.step;
  function renderChart() {
    chart = timeline(capture, found, narrow.matches ? 40 : 96);
    field('piChart').hidden = !chart;
    if (!chart) return;
    const highest = chart.bins.reduce((most, bin) => Math.max(most, bin.packets), 1);
    field('piBars').replaceChildren(...chart.bins.map((bin) => {
      const column = create('div', { class: 'an-bar' });
      for (const [kind, count] of [['error', bin.marked], ['other', bin.packets - bin.marked]]) {
        if (!count) continue;
        const part = create('span', { class: `an-bar__${kind}` });
        part.style.setProperty('height', `${(count / highest) * 97}%`);
        column.append(part);
      }
      return column;
    }));
    field('piScale').replaceChildren(create('span', {}, `${date(binStart(0))} UTC`), create('span', {}, `${date(binStart(chart.bins.length))} UTC`));
    current = 0;
    field('piBar').textContent = t('Each bar covers {{length}}; the highest stands for {{count}}. Choose a bar to show its packets.', { length: duration(chart.step), count: number(highest) });
  }

  function point(index) {
    current = Math.min(chart.bins.length - 1, Math.max(0, index));
    const bin = chart.bins[current];
    [...field('piBars').children].forEach((column, place) => column.classList.toggle('an-bar--current', place === current));
    field('piBar').textContent = t('{{from}} to {{to}}. Packets: {{count}}, bytes: {{bytes}}, repeated or reset: {{marked}}', { from: date(binStart(current)), to: date(binStart(current + 1)), count: number(bin.packets), bytes: number(bin.bytes), marked: number(bin.marked) });
  }

  function choose() {
    range = [binStart(current), binStart(current + 1)];
    apply();
  }

  const barAt = (event) => { const box = field('piBars').getBoundingClientRect(); const last = field('piBars').lastElementChild.getBoundingClientRect(); return Math.floor((event.clientX - box.left) / ((last.right - box.left) / chart.bins.length)); };
  field('piBars').addEventListener('pointermove', (event) => { if (chart) point(barAt(event)); });
  field('piBars').addEventListener('click', (event) => { if (chart && event.detail) { point(barAt(event)); choose(); } });
  field('piBars').addEventListener('keydown', (event) => {
    if (!chart) return;
    const moves = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: chart.bins.length - 1 };
    if (event.key in moves) { event.preventDefault(); point(moves[event.key]); } else if ((event.key === 'Enter' || event.key === ' ') && !event.ctrlKey && !event.metaKey) { event.preventDefault(); choose(); }
  });

  /* ---------- Saving ---------- */

  const baseName = () => saveName(file.name).replace(/\.gz$/i, '').replace(/\.(?:pcap|pcapng|cap|dmp)$/i, '') || 'capture';

  async function saveFound() {
    if (!capture || !found?.length) return;
    showError('');
    try {
      const { blob, extension } = extract(capture, found);
      // Reads the file now, so that a missing one is noticed here and not by the browser's download.
      await capture.blob.slice(0, 1).arrayBuffer();
      save(blob, `${baseName()}-filtered.${extension}`);
      window.showToast?.(t('Downloaded!'), 'success');
    } catch {
      showError(t(GONE));
    }
  }

  function report() {
    const iso = (time) => (time === null || Number.isNaN(time) ? undefined : date(time).replace(' ', 'T').concat('Z'));
    return JSON.stringify({
      name: file.name, size: file.size, format: capture.format, packets: capture.count, complete: capture.complete, bytes: capture.bytes, first: iso(capture.first), last: iso(capture.last), matching: found.length,
      findings: capture.issues.map(({ level, code, count, values }) => ({ level, code, count, ...values })), protocols: capture.protocols,
      conversations: VIEWS.conversations.items().slice(0, 1000).map((index) => { const item = capture.flows[index]; const [a, b] = sides(item); return { a, b, protocol: PROTOCOLS[item.protocol], name: item.name || undefined, packets: item.packets, bytes: item.bytes, start: iso(item.from), end: iso(item.to), repeated: item.repeated, refused: item.refused || undefined, reset: item.reset || undefined }; }),
      addresses: VIEWS.addresses.items().slice(0, 1000).map((index) => { const { address, names, sent, received, sentBytes, receivedBytes } = capture.hosts[index]; return { address, names, sent, received, sentBytes, receivedBytes }; }),
      names: capture.lookups.slice(0, 1000).map(({ name, type, asked, code, answers }) => ({ name, type, asked, result: code || undefined, answers })),
      requests: capture.requests.slice(0, 1000).map((item) => ({ packet: item.packet + 1, method: item.method, host: item.host, path: hideSecrets(item.path).split('?')[0], status: item.status || undefined })),
      encrypted: capture.handshakes.slice(0, 1000).map((item) => ({ packet: item.packet + 1, name: item.name, version: item.version || undefined })), signIns: capture.logins.map((item) => ({ packet: item.packet + 1, kind: item.kind }))
    }, null, 2);
  }

  /* ---------- Opening ---------- */

  async function load(next) {
    const ticket = (opening += 1);
    closeTalk();
    looking += 1;
    showError('');
    resultEl.hidden = true;
    capture = null;
    field('piStatus').textContent = t('Reading the capture…');
    let read;
    try {
      let last = 0;
      read = await open(next, {
        keepGoing: () => ticket === opening,
        onProgress: (part) => { const now = Date.now(); if (now - last > 200 && ticket === opening) { last = now; field('piStatus').textContent = `${t('Reading the capture…')} ${percent(Math.min(part, 1), 1)}`; } }
      });
    } catch (error) {
      if (ticket !== opening) return;
      field('piStatus').textContent = '';
      showError(t(error instanceof PcapError ? ERRORS[error.code] : GONE));
      return;
    }
    if (ticket !== opening || !read) return;
    file = next;
    capture = read;
    chosen = null;
    chosenPacket = null;
    flow = null;
    range = null;
    shown = SHOWN;
    viewShown = VIEW_SHOWN;
    field('piText').value = '';
    field('piMarked').checked = false;
    field('piView').replaceChildren();
    found = find(capture);
    render();
    resultEl.hidden = false;
    field('piStatus').textContent = t('Loaded.');
  }

  // A made-up visit: a name is asked for, a page fetched with a password in clear text, one connection refused.
  function sample() {
    const parts = [new Uint8Array(new Uint32Array([0xa1b2c3d4, 0x00040002, 0, 0, 262144, 1]).buffer)];
    const text = (words) => Uint8Array.from(words, (letter) => letter.charCodeAt(0));
    const start = Date.UTC(2026, 0, 15, 9, 0, 0) / 1000;
    const two = (value) => [value >> 8 & 255, value & 255];
    const four = (value) => [...two(value >>> 16), ...two(value)];
    const ME = [192, 0, 2, 10];
    const add = (time, from, to, kind, body) => {
      const packetBytes = join([[2, 0, 0, 0, 0, to[3], 2, 0, 0, 0, 0, from[3], 8, 0, 0x45, 0, ...two(20 + body.length), 0, 0, 0x40, 0, 64, kind, 0, 0, ...from, ...to], body]);
      parts.push(new Uint8Array(new Uint32Array([start + Math.floor(time), Math.round((time % 1) * 1e6), packetBytes.length, packetBytes.length]).buffer), packetBytes);
    };
    const udp = (time, from, to, a, b, body) => add(time, from, to, 17, join([[...two(a), ...two(b), ...two(8 + body.length), 0, 0], body]));
    const tcp = (time, from, to, a, b, sequence, answer, flags, words = '') => add(time, from, to, 6, join([[...two(a), ...two(b), ...four(sequence), ...four(answer), 0x50, flags, 0xff, 0xff, 0, 0, 0, 0], text(words)]));
    const SERVER = [198, 51, 100, 20];
    const NAMES = [192, 0, 2, 1];
    const name = '\x04shop\x07example\x00\x00\x01\x00\x01';
    udp(0, ME, NAMES, 53001, 53, text(`\x00\x07\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00${name}`));
    udp(0.018, NAMES, ME, 53, 53001, join([text(`\x00\x07\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00${name}\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04`), SERVER]));
    const ask = `GET /account HTTP/1.1\r\nHost: shop.example\r\nAuthorization: Basic ${btoa('mira:made-up')}\r\n\r\n`;
    const reply = 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 11\r\n\r\nHello, Mira';
    tcp(0.02, ME, SERVER, 50100, 80, 1000, 0, 2); tcp(0.05, SERVER, ME, 80, 50100, 9000, 1001, 18); tcp(0.051, ME, SERVER, 50100, 80, 1001, 9001, 16);
    tcp(0.06, ME, SERVER, 50100, 80, 1001, 9001, 24, ask); tcp(0.36, ME, SERVER, 50100, 80, 1001, 9001, 24, ask);
    tcp(0.41, SERVER, ME, 80, 50100, 9001, 1001 + ask.length, 24, reply); tcp(0.42, ME, SERVER, 50100, 80, 1001 + ask.length, 9001 + reply.length, 17); tcp(0.45, SERVER, ME, 80, 50100, 9001 + reply.length, 1002 + ask.length, 17);
    tcp(1.2, ME, SERVER, 50101, 8080, 5000, 0, 2); tcp(1.23, SERVER, ME, 8080, 50101, 0, 5001, 20);
    return new File(parts, 'sample.pcap');
  }

  dropZone(field('piDrop'), field('piFile'), load);
  field('piSample').addEventListener('click', () => load(sample()));
  field('piView').addEventListener('change', () => { viewShown = VIEW_SHOWN; renderView(); });
  field('piViewMore').addEventListener('click', () => { viewShown += 100; renderView(); });
  field('piApply').addEventListener('click', () => apply());
  field('piReset').addEventListener('click', reset);
  field('piMarked').addEventListener('change', () => apply());
  field('piText').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); apply(); } });
  field('piMore').addEventListener('click', () => { shown += SHOWN; renderRows(); });
  field('piSave').addEventListener('click', saveFound);
  field('piTalkA').addEventListener('click', () => saveTalk(0));
  field('piTalkB').addEventListener('click', () => saveTalk(1));
  field('piTalkClose').addEventListener('click', () => { closeTalk(); field('piView').focus(); });
  field('piCopy').addEventListener('click', () => { if (capture) copyToClipboard(report(), 'JSON'); });
  field('piDownload').addEventListener('click', () => {
    if (!capture) return;
    save(new Blob([report()], { type: 'application/json' }), `${baseName()}-summary.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  narrow.addEventListener('change', () => { if (capture && found) { renderChart(); renderPacket(); } });
  window.addEventListener('toolkit:languagechange', render);
}());
