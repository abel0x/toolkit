/* Toolkit: assets/js/core/pcap.js
   window.ToolkitPcap: network captures (pcap, pcapng, also packed with gzip)
   read in parts: every packet with its addresses and protocol, conversations,
   names asked for and visited, clear-text passwords, and what looks wrong.
   Chosen packets can be written to a new capture and a conversation put back
   together. It gives codes; the words for them are in the page's script. */
(function initPcap() {
  'use strict';

  const { openSource } = window.ToolkitBinary;

  class PcapError extends Error {
    constructor(code) { super(code); this.name = 'PcapError'; this.code = code; }
  }

  const MAX_PACKETS = 2000000;
  const MAX_FLOWS = 200000;
  const MAX_HOSTS = 500000;
  const MAX_LIST = 20000; // names, requests and handshakes kept
  const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
  const LARGEST = 64 * 1024 * 1024; // a longer packet is a damaged length
  const NONE = 0xffffffff;
  const TURN = 40;

  /* ---------- Names ---------- */

  const PROTOCOLS = ['Unknown', 'Ethernet', 'ARP', 'IPv4', 'IPv6', 'ICMP', 'ICMPv6', 'IGMP', 'TCP', 'UDP', 'SCTP', 'GRE', 'ESP', 'AH', 'OSPF', 'PIM', 'VRRP', 'LLDP', 'EAPOL', 'STP', 'LLC', 'PPPoE', 'PPP', 'Wi-Fi', 'MPLS',
    'DNS', 'mDNS', 'LLMNR', 'NBNS', 'DHCP', 'DHCPv6', 'NTP', 'SNMP', 'Syslog', 'SSDP', 'TFTP', 'QUIC', 'WireGuard', 'SIP', 'HTTP', 'TLS', 'SSH', 'FTP', 'SMTP', 'POP3', 'IMAP', 'Telnet', 'SMB', 'RDP', 'LDAP', 'Kerberos', 'MySQL', 'PostgreSQL', 'Redis', 'MQTT', 'IPsec', 'STUN', 'IRC', 'VXLAN'];
  const P = Object.fromEntries(PROTOCOLS.map((name, index) => [name, index]));
  const IP_NUMBERS = { 1: P.ICMP, 2: P.IGMP, 6: P.TCP, 17: P.UDP, 47: P.GRE, 50: P.ESP, 51: P.AH, 58: P.ICMPv6, 89: P.OSPF, 103: P.PIM, 112: P.VRRP, 132: P.SCTP };
  const UDP_PORTS = { 53: P.DNS, 5353: P.mDNS, 5355: P.LLMNR, 137: P.NBNS, 67: P.DHCP, 68: P.DHCP, 546: P.DHCPv6, 547: P.DHCPv6, 123: P.NTP, 161: P.SNMP, 162: P.SNMP, 514: P.Syslog, 1900: P.SSDP, 69: P.TFTP, 5060: P.SIP, 88: P.Kerberos, 389: P.LDAP, 500: P.IPsec, 4500: P.IPsec, 3478: P.STUN };
  const TCP_PORTS = { 53: P.DNS, 21: P.FTP, 22: P.SSH, 23: P.Telnet, 25: P.SMTP, 587: P.SMTP, 110: P.POP3, 143: P.IMAP, 445: P.SMB, 139: P.SMB, 3389: P.RDP, 389: P.LDAP, 88: P.Kerberos, 3306: P.MySQL, 5432: P.PostgreSQL, 6379: P.Redis, 1883: P.MQTT, 5060: P.SIP, 3268: P.LDAP, 6660: P.IRC, 6661: P.IRC, 6662: P.IRC, 6663: P.IRC, 6664: P.IRC, 6665: P.IRC, 6666: P.IRC, 6667: P.IRC, 6668: P.IRC, 6669: P.IRC };
  const LINKS = { 0: 'null', 1: 'ethernet', 9: 'ppp', 12: 'raw', 14: 'raw', 50: 'ppp', 51: 'pppoe', 101: 'raw', 105: 'wifi', 108: 'null', 113: 'sll', 127: 'radiotap', 228: 'raw', 229: 'raw', 276: 'sll2' };
  const LINK_NAMES = { 0: 'Loopback (BSD)', 1: 'Ethernet', 9: 'PPP', 12: 'IP', 14: 'IP', 50: 'PPP', 51: 'PPPoE', 101: 'IP', 105: 'Wi-Fi (802.11)', 108: 'Loopback (OpenBSD)', 113: 'Linux cooked', 127: 'Wi-Fi (radiotap)', 189: 'USB', 220: 'USB', 249: 'USB', 201: 'Bluetooth', 187: 'Bluetooth', 195: 'IEEE 802.15.4', 228: 'IPv4', 229: 'IPv6', 276: 'Linux cooked v2' };
  const DNS_TYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 35: 'NAPTR', 39: 'DNAME', 41: 'OPT', 43: 'DS', 46: 'RRSIG', 47: 'NSEC', 48: 'DNSKEY', 52: 'TLSA', 64: 'SVCB', 65: 'HTTPS', 251: 'IXFR', 252: 'AXFR', 255: 'ANY', 257: 'CAA' };
  const DNS_CODES = ['NOERROR', 'FORMERR', 'SERVFAIL', 'NXDOMAIN', 'NOTIMP', 'REFUSED'];
  const TLS_VERSIONS = { 0x0300: 'SSL 3.0', 0x0301: 'TLS 1.0', 0x0302: 'TLS 1.1', 0x0303: 'TLS 1.2', 0x0304: 'TLS 1.3' };

  /* ---------- One packet taken apart ---------- */

  const hex2 = (value) => value.toString(16).padStart(2, '0');
  const mac = (bytes, at) => { let text = ''; for (let n = 0; n < 6; n += 1) text += (n ? ':' : '') + hex2(bytes[at + n]); return text; };
  const u16 = (bytes, at) => (bytes[at] << 8) | bytes[at + 1];
  const u32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  const ipv4 = (value) => `${value >>> 24}.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`;
  // The form of RFC 5952: small letters, the longest run of zeros as "::".
  function ipv6(bytes, at) {
    const groups = Array.from({ length: 8 }, (_, n) => u16(bytes, at + n * 2));
    if (groups.slice(0, 5).every((group) => !group) && groups[5] === 0xffff) return `::ffff:${ipv4(u32(bytes, at + 12))}`;
    let best = -1;
    let most = 1;
    for (let from = 0; from < 8;) {
      let to = from;
      while (to < 8 && !groups[to]) to += 1;
      if (to - from > most) { most = to - from; best = from; }
      from = Math.max(to, from) + 1;
    }
    const text = groups.map((group) => group.toString(16));
    return best < 0 ? text.join(':') : `${text.slice(0, best).join(':')}::${text.slice(best + most).join(':')}`;
  }

  /* What decode() finds, in one object used again for every packet. Offsets
     count from the start of the packet; "end" is where the data captured of
     the innermost IP packet ends, "length" how much data was on the wire. */
  const now = {
    protocol: 0, family: 0, source: 0, target: 0, transport: 0, sourcePort: 0, targetPort: 0, flags: 0, sequence: 0, acknowledged: 0, window: 0,
    data: 0, end: 0, length: 0, fragment: false, arp: 0, layers: null, whole: true, tunnels: 0
  };

  const layer = (name, from, to, fields) => { if (now.layers) now.layers.push({ name, from, to, fields }); };

  function decode(bytes, link, layers = null) {
    now.protocol = P.Unknown; now.family = 0; now.transport = 0; now.sourcePort = 0; now.targetPort = 0; now.flags = 0; now.sequence = 0; now.acknowledged = 0; now.window = 0;
    now.data = 0; now.end = bytes.length; now.length = 0; now.fragment = false; now.arp = 0; now.layers = layers; now.whole = true; now.tunnels = 0;
    const kind = LINKS[link];
    if (kind === 'ethernet') ethernet(bytes, 0);
    else if (kind === 'raw') internet(bytes, 0, 0);
    else if (kind === 'null') {
      if (bytes.length < 4) return now;
      const family = link === 108 || bytes[0] === 0 ? u32(bytes, 0) : (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
      layer('loopback', 0, 4, [['family', family]]);
      if (family === 2 || [10, 23, 24, 28, 30].includes(family)) internet(bytes, 4, 0);
    } else if (kind === 'sll') {
      if (bytes.length < 16) return now;
      layer('cooked', 0, 16, [['type', `0x${hex2(bytes[14])}${hex2(bytes[15])}`]]);
      etherType(bytes, 16, u16(bytes, 14));
    } else if (kind === 'sll2') {
      if (bytes.length < 20) return now;
      layer('cooked', 0, 20, [['interface', u32(bytes, 4)], ['type', `0x${hex2(bytes[0])}${hex2(bytes[1])}`]]);
      etherType(bytes, 20, u16(bytes, 0));
    } else if (kind === 'ppp') ppp(bytes, bytes[0] === 0xff && bytes[1] === 3 ? 2 : 0);
    else if (kind === 'pppoe') pppoe(bytes, 0);
    else if (kind === 'wifi') wifi(bytes, 0, false);
    else if (kind === 'radiotap') radiotap(bytes);
    return now;
  }

  function ethernet(bytes, at) {
    now.protocol = P.Ethernet;
    if (bytes.length < at + 14) { now.whole = false; return; }
    layer('ethernet', at, at + 14, [['source', mac(bytes, at + 6)], ['target', mac(bytes, at)], u16(bytes, at + 12) < 1536 ? ['length', u16(bytes, at + 12)] : ['type', `0x${hex2(bytes[at + 12])}${hex2(bytes[at + 13])}`]]);
    const type = u16(bytes, at + 12);
    if (type <= 1500) llc(bytes, at + 14); else etherType(bytes, at + 14, type);
  }

  function llc(bytes, at) {
    now.protocol = P.LLC;
    if (bytes.length < at + 3) return;
    if (bytes[at] === 0x42) now.protocol = P.STP;
    else if (bytes[at] === 0xaa && bytes.length >= at + 8 && !bytes[at + 3] && !bytes[at + 4] && (!bytes[at + 5] || bytes[at + 5] === 0xf8)) etherType(bytes, at + 8, u16(bytes, at + 6));
  }

  function etherType(bytes, start, first) {
    let at = start;
    let type = first;
    for (let tags = 0; tags < 8 && (type === 0x8100 || type === 0x88a8 || type === 0x9100); tags += 1) {
      if (bytes.length < at + 4) { now.whole = false; return; }
      layer('vlan', at, at + 4, [['id', u16(bytes, at) & 0xfff], ['priority', bytes[at] >> 5]]);
      type = u16(bytes, at + 2);
      at += 4;
    }
    if (type === 0x0800 || type === 0x86dd) internet(bytes, at, 0);
    else if (type === 0x0806) arp(bytes, at);
    else if (type === 0x8847 || type === 0x8848) mpls(bytes, at);
    else if (type === 0x8863 || type === 0x8864) { now.protocol = P.PPPoE; if (type === 0x8864) pppoe(bytes, at); }
    else if (type === 0x88cc) now.protocol = P.LLDP;
    else if (type === 0x888e) now.protocol = P.EAPOL;
    else if (type <= 1500) llc(bytes, at);
    else now.protocol = P.Ethernet;
  }

  function mpls(bytes, start) {
    now.protocol = P.MPLS;
    for (let at = start; at + 4 <= bytes.length; at += 4) if (bytes[at + 2] & 1) { if ([4, 6].includes(bytes[at + 4] >> 4)) internet(bytes, at + 4, 0); return; }
  }

  function pppoe(bytes, at) {
    now.protocol = P.PPPoE;
    if (bytes.length < at + 8 || bytes[at + 1]) return;
    layer('pppoe', at, at + 6, [['id', u16(bytes, at + 2)]]);
    ppp(bytes, at + 6);
  }

  function ppp(bytes, at) {
    now.protocol = P.PPP;
    if (bytes.length < at + 2) return;
    // A small protocol number may be sent as one byte.
    const short = bytes[at] & 1;
    const type = short ? bytes[at] : u16(bytes, at);
    if (type === 0x21 || type === 0x57) internet(bytes, at + (short ? 1 : 2), 0);
  }

  function radiotap(bytes) {
    now.protocol = P['Wi-Fi'];
    if (bytes.length < 8) return;
    const length = bytes[2] | (bytes[3] << 8);
    if (length < 8 || length > bytes.length) { now.whole = false; return; }
    let at = 8;
    let word = 4;
    while (bytes[word + 3] & 0x80 && at + 4 <= length) { word += 4; at += 4; }
    if (bytes[4] & 1) at = ((at + 7) & ~7) + 8;
    wifi(bytes, length, Boolean(bytes[4] & 2 && at < length && bytes[at] & 0x20));
  }

  function wifi(bytes, at, padded) {
    now.protocol = P['Wi-Fi'];
    if (bytes.length < at + 24) return;
    const control = bytes[at];
    const flags = bytes[at + 1];
    if ((control & 0x0c) !== 0x08 || control & 0x40) return; // only frames with data
    const both = (flags & 3) === 3;
    const quality = Boolean(control & 0x80);
    let size = 24 + (both ? 6 : 0) + (quality ? 2 : 0) + (quality && flags & 0x80 ? 4 : 0);
    if (padded) size = (size + 3) & ~3;
    layer('wifi', at, at + size, [['transmitter', mac(bytes, at + 10)], ['receiver', mac(bytes, at + 4)], ['protected', Boolean(flags & 0x40)]]);
    if (flags & 0x40 || bytes.length < at + size + 8) return;
    const before = now.protocol;
    llc(bytes, at + size);
    if (now.protocol === P.LLC) now.protocol = before;
  }

  function arp(bytes, at) {
    now.protocol = P.ARP;
    if (bytes.length < at + 28 || u16(bytes, at + 2) !== 0x0800 || bytes[at + 4] !== 6 || bytes[at + 5] !== 4) return;
    now.arp = at;
    now.family = 4;
    now.source = u32(bytes, at + 14);
    now.target = u32(bytes, at + 24);
    layer('arp', at, at + 28, [['operation', u16(bytes, at + 6)], ['sender', `${mac(bytes, at + 8)} ${ipv4(now.source)}`], ['asked', ipv4(now.target)]]);
  }

  function internet(bytes, at, depth) {
    const version = bytes[at] >> 4;
    if (version === 4) {
      now.protocol = P.IPv4;
      const size = (bytes[at] & 15) * 4;
      if (bytes.length < at + 20 || size < 20) { now.whole = false; return; }
      now.family = 4;
      now.source = u32(bytes, at + 12);
      now.target = u32(bytes, at + 16);
      const total = u16(bytes, at + 2);
      const offset = (u16(bytes, at + 6) & 0x1fff) * 8;
      const more = Boolean(bytes[at + 6] & 0x20);
      // Network cards that cut up packets themselves leave the length 0.
      const end = total ? at + total : now.end;
      now.end = Math.min(now.end, Math.max(end, at + size));
      layer('ipv4', at, Math.min(at + size, bytes.length), [['source', ipv4(now.source)], ['target', ipv4(now.target)], ['length', total], ['ttl', bytes[at + 8]], ['protocol', bytes[at + 9]], ['id', u16(bytes, at + 4)], ...(more || offset ? [['fragment', offset]] : [])]);
      now.fragment = more || offset > 0;
      if (offset) { now.transport = bytes[at + 9]; return; }
      transport(bytes, at + size, bytes[at + 9], end, depth);
    } else if (version === 6) {
      now.protocol = P.IPv6;
      if (bytes.length < at + 40) { now.whole = false; return; }
      now.family = 6;
      now.source = at + 8;
      now.target = at + 24;
      const length = u16(bytes, at + 4);
      const end = length ? at + 40 + length : now.end;
      now.end = Math.min(now.end, end);
      layer('ipv6', at, at + 40, [['source', ipv6(bytes, at + 8)], ['target', ipv6(bytes, at + 24)], ['length', length], ['hops', bytes[at + 7]], ['protocol', bytes[at + 6]]]);
      let next = bytes[at + 6];
      let place = at + 40;
      for (let count = 0; count < 16; count += 1) {
        if (next === 44) {
          if (place + 8 > now.end) { now.whole = false; return; }
          const offset = u16(bytes, place + 2) & 0xfff8;
          now.fragment = offset > 0 || Boolean(bytes[place + 3] & 1);
          next = bytes[place];
          place += 8;
          if (offset) { now.transport = next; return; }
        } else if ([0, 43, 60, 135, 139, 140].includes(next)) {
          if (place + 8 > now.end) { now.whole = false; return; }
          next = bytes[place];
          place += (bytes[place + 1] + 1) * 8;
        } else break;
      }
      if (next === 59) return;
      transport(bytes, place, next, end, depth);
    } else now.whole = false;
  }

  function transport(bytes, at, number, end, depth) {
    now.transport = number;
    if ((number === 4 || number === 41) && depth < 4) { internet(bytes, at, depth + 1); return; }
    if (number === 47) {
      now.protocol = P.GRE;
      if (at + 4 > now.end || bytes[at + 1] & 7) return;
      const inner = at + 4 + (bytes[at] & 0x80 ? 4 : 0) + (bytes[at] & 0x20 ? 4 : 0) + (bytes[at] & 0x10 ? 4 : 0);
      layer('gre', at, Math.min(inner, bytes.length), []);
      const type = u16(bytes, at + 2);
      if ((type === 0x0800 || type === 0x86dd) && inner < now.end && depth < 4) internet(bytes, inner, depth + 1);
      return;
    }
    now.protocol = IP_NUMBERS[number] ?? now.protocol;
    if (number === 6) {
      if (at + 20 > now.end) { now.whole = false; return; }
      const size = (bytes[at + 12] >> 4) * 4;
      now.sourcePort = u16(bytes, at);
      now.targetPort = u16(bytes, at + 2);
      now.sequence = u32(bytes, at + 4);
      now.acknowledged = u32(bytes, at + 8);
      now.flags = bytes[at + 13];
      now.window = u16(bytes, at + 14);
      now.data = Math.min(at + Math.max(size, 20), now.end);
      now.length = Math.max(0, end - at - Math.max(size, 20));
      layer('tcp', at, now.data, [['sourcePort', now.sourcePort], ['targetPort', now.targetPort], ['flags', flagNames(now.flags)], ['sequence', now.sequence], ['acknowledged', now.acknowledged], ['window', now.window], ['data', now.length]]);
    } else if (number === 17) {
      if (at + 8 > now.end) { now.whole = false; return; }
      now.sourcePort = u16(bytes, at);
      now.targetPort = u16(bytes, at + 2);
      const size = u16(bytes, at + 4);
      const stop = size >= 8 ? Math.min(at + size, end) : end;
      now.data = at + 8;
      now.end = Math.min(now.end, stop);
      now.length = Math.max(0, stop - at - 8);
      layer('udp', at, at + 8, [['sourcePort', now.sourcePort], ['targetPort', now.targetPort], ['data', now.length]]);
      now.protocol = udpProtocol(bytes);
      if (now.targetPort === 4789 || now.targetPort === 8472) vxlan(bytes, now.data);
    } else if (number === 1 || number === 58) {
      if (at + 4 > now.end) return;
      now.data = at;
      now.length = end - at;
      layer(number === 1 ? 'icmp' : 'icmpv6', at, Math.min(at + 8, now.end), [['type', bytes[at]], ['code', bytes[at + 1]]]);
    }
  }

  // A whole Ethernet packet inside a UDP packet, as virtual networks send them. The inner addresses count, as with GRE.
  function vxlan(bytes, at) {
    if (at + 8 > now.end || !(bytes[at] & 8) || now.tunnels >= 4) return;
    layer('vxlan', at, at + 8, [['id', (bytes[at + 4] << 16) | u16(bytes, at + 5)]]);
    const { family, source, target, transport: number, sourcePort, targetPort, data, end, length, fragment } = now;
    now.tunnels += 1;
    Object.assign(now, { family: 0, transport: 0, sourcePort: 0, targetPort: 0, data: 0, length: 0 });
    ethernet(bytes, at + 8);
    now.fragment ||= fragment;
    if (!now.family) Object.assign(now, { protocol: P.VXLAN, family, source, target, transport: number, sourcePort, targetPort, data, end, length });
  }

  const FLAGS = ['FIN', 'SYN', 'RST', 'PSH', 'ACK', 'URG', 'ECE', 'CWR'];
  const flagNames = (flags) => FLAGS.filter((_, bit) => flags & (1 << bit)).join(', ');

  function udpProtocol(bytes) {
    const { sourcePort: a, targetPort: b, data, end } = now;
    const known = UDP_PORTS[Math.min(a, b)] ?? UDP_PORTS[Math.max(a, b)];
    if (known !== undefined) return known;
    if (end - data >= 7 && (a === 443 || b === 443 || a === 80 || b === 80) && bytes[data] & 0x40) return P.QUIC;
    // WireGuard messages have a type from 1 to 4, three zeros and a fixed length.
    if (end - data >= 32 && bytes[data] >= 1 && bytes[data] <= 4 && !bytes[data + 1] && !bytes[data + 2] && !bytes[data + 3] && [148, 92, 64].includes(now.length) && now.length === { 1: 148, 2: 92, 3: 64 }[bytes[data]]) return P.WireGuard;
    if (end - data >= 20 && u32(bytes, data + 4) === 0x2112a442 && bytes[data] < 2) return P.STUN;
    return P.UDP;
  }

  /* ---------- DNS ---------- */

  const printable = (byte) => (byte > 32 && byte < 127 && byte !== 92 && byte !== 46 ? String.fromCharCode(byte) : `\\${String(byte).padStart(3, '0')}`);
  // { name, next }, or null when the name is damaged. Pointers may only lead back.
  function dnsName(bytes, start, from, end) {
    const parts = [];
    let at = from;
    let next = -1;
    let least = from;
    let size = 0;
    for (;;) {
      if (at >= end) return null;
      const length = bytes[at];
      if (!length) { if (next < 0) next = at + 1; return { name: parts.join('.') || '.', next }; }
      if (length >= 0xc0) {
        if (at + 1 >= end) return null;
        const target = start + (((length & 0x3f) << 8) | bytes[at + 1]);
        if (next < 0) next = at + 2;
        if (target >= least) return null;
        least = target;
        at = target;
      } else if (length > 63 || at + 1 + length > end) return null;
      else {
        size += length + 1;
        if (size > 255) return null;
        let part = '';
        for (let n = 1; n <= length; n += 1) part += printable(bytes[at + n]);
        parts.push(part);
        at += length + 1;
      }
    }
  }

  function dns(bytes, start, end) {
    if (end - start < 12) return null;
    const flags = u16(bytes, start + 2);
    if ((flags >> 11) & 15) return null; // updates and the like
    const found = { answer: Boolean(flags & 0x8000), code: flags & 15, questions: [], answers: [] };
    let at = start + 12;
    const count = u16(bytes, start + 4);
    const answers = u16(bytes, start + 6);
    for (let n = 0; n < count; n += 1) {
      const name = dnsName(bytes, start, at, end);
      if (!name || name.next + 4 > end) return n ? found : null;
      found.questions.push({ name: name.name, type: u16(bytes, name.next) });
      at = name.next + 4;
    }
    for (let n = 0; n < answers; n += 1) {
      const name = dnsName(bytes, start, at, end);
      if (!name || name.next + 10 > end) return found;
      const type = u16(bytes, name.next);
      const size = u16(bytes, name.next + 8);
      const data = name.next + 10;
      if (data + size > end) return found;
      let value = null;
      if (type === 1 && size === 4) value = ipv4(u32(bytes, data));
      else if (type === 28 && size === 16) value = ipv6(bytes, data);
      else if ([2, 5, 12, 39].includes(type)) value = dnsName(bytes, start, data, end)?.name ?? null;
      else if (type === 15 && size > 2) value = dnsName(bytes, start, data + 2, end)?.name ?? null;
      else if (type === 33 && size > 6) { const target = dnsName(bytes, start, data + 6, end); value = target && `${target.name}:${u16(bytes, data + 4)}`; }
      found.answers.push({ name: name.name, type, value });
      at = data + size;
    }
    return found;
  }

  /* ---------- TLS ---------- */

  const latin = (bytes, from, to) => { let text = ''; for (let at = from; at < to; at += 8192) text += String.fromCharCode.apply(null, bytes.subarray(at, Math.min(at + 8192, to))); return text; };

  /* The first handshake message in TLS records: null when it is none, "more"
     when more bytes are needed, else what it says. */
  function tls(bytes) {
    if (bytes.length < 5) return bytes[0] === 22 ? 'more' : null;
    if (bytes[0] !== 22 || bytes[1] !== 3 || bytes[2] > 4) return null;
    let message = new Uint8Array(0);
    for (let at = 0; ;) {
      if (at + 5 > bytes.length) return 'more';
      if (bytes[at] !== 22) return null;
      const size = u16(bytes, at + 3);
      if (!size || size > 16640) return null;
      const joined = new Uint8Array(message.length + Math.min(size, bytes.length - at - 5));
      joined.set(message);
      joined.set(bytes.subarray(at + 5, at + 5 + size), message.length);
      message = joined;
      if (message.length && message[0] !== 1 && message[0] !== 2) return null;
      const need = message.length >= 4 ? 4 + (message[1] << 16 | u16(message, 2)) : Infinity;
      if (need < Infinity && need > 65536) return null;
      if (message.length >= need) return hello(message.subarray(0, need));
      if (at + 5 + size > bytes.length) return 'more';
      at += 5 + size;
    }
  }

  function hello(bytes) {
    const client = bytes[0] === 1;
    const found = { client, name: '', protocols: [], version: u16(bytes, 4), cipher: 0, versions: [] };
    let at = 38;
    if (bytes.length < at + 1) return null;
    at += 1 + bytes[at];
    if (client) {
      if (at + 2 > bytes.length) return null;
      at += 2 + u16(bytes, at);
      if (at + 1 > bytes.length) return null;
      at += 1 + bytes[at];
    } else {
      if (at + 3 > bytes.length) return null;
      found.cipher = u16(bytes, at);
      at += 3;
    }
    if (at + 2 > bytes.length) return found;
    const end = Math.min(bytes.length, at + 2 + u16(bytes, at));
    at += 2;
    while (at + 4 <= end) {
      const type = u16(bytes, at);
      const from = at + 4;
      const to = from + u16(bytes, at + 2);
      if (to > end) break;
      if (type === 0 && client && to - from > 5 && !bytes[from + 2]) found.name = latin(bytes, from + 5, Math.min(to, from + 5 + u16(bytes, from + 3)));
      else if (type === 16 && to - from > 2) for (let place = from + 2; place < to; place += 1 + bytes[place]) found.protocols.push(latin(bytes, place + 1, Math.min(to, place + 1 + bytes[place])));
      else if (type === 43) {
        if (client) for (let place = from + 1; place + 1 < to; place += 2) found.versions.push(u16(bytes, place)); else if (to - from === 2) found.version = u16(bytes, from);
      }
      at = to;
    }
    return found;
  }

  /* ---------- What a conversation carries ---------- */

  const METHOD = /^(?:GET|POST|PUT|HEAD|DELETE|PATCH|OPTIONS|CONNECT|TRACE|PROPFIND|PROPPATCH|MKCOL|COPY|MOVE|LOCK|UNLOCK|SEARCH|REPORT|NOTIFY|SUBSCRIBE|M-SEARCH) [^\r\n]{1,16000}? HTTP\/1\.[01]\r?\n/;
  // The first letters of a request or an answer, when a packet ends there.
  const FIRST_WORDS = [...'GET POST PUT HEAD DELETE PATCH OPTIONS CONNECT TRACE PROPFIND PROPPATCH MKCOL COPY MOVE LOCK UNLOCK SEARCH REPORT NOTIFY SUBSCRIBE M-SEARCH'.split(' '), 'HTTP/1.0', 'HTTP/1.1'];
  const beginning = (text) => text.length < 220 && (FIRST_WORDS.some((word) => word.startsWith(text)) || /^HTTP\/1\.[01] (?:\d{0,2}|\d{3}[^\r\n]{0,200}\r?)$/.test(text));
  const METHOD_START = /^(?:GET|POST|PUT|HEAD|DELETE|PATCH|OPTIONS|CONNECT|TRACE|PROPFIND|PROPPATCH|MKCOL|COPY|MOVE|LOCK|UNLOCK|SEARCH|REPORT) [^\r\n]*\r?$/;
  const STATUS = /^HTTP\/1\.[01] (\d{3})(?: [^\r\n]*)?\r?\n/;
  const LINES = [P.FTP, P.SMTP, P.POP3, P.IMAP, P.IRC, P.Redis]; // a command on each line
  const answerAt = (bytes, at) => { if (bytes[at] !== 72) return false; const text = latin(bytes, at, Math.min(bytes.length, at + 2048)); return STATUS.test(text) || (text.startsWith('HTTP/') && beginning(text)); };
  // Less than "HTTP/" where a body is expected: what follows tells whether it is the next answer.
  const isCut = (bytes) => bytes.length > 0 && bytes.length < 5 && 'HTTP/'.startsWith(latin(bytes, 0, bytes.length));
  const HEAD_LIMIT = 65536;
  const headerIn = (text, name) => { const match = new RegExp(`\\n${name}:[ \\t]*([^\\r\\n]*)`, 'i').exec(text); return match ? match[1].trim() : ''; };
  // Text read byte by byte, when its bytes are UTF-8.
  const inUtf8 = (text) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (letter) => letter.charCodeAt(0))); } catch { return text; } };
  const fromBase64 = (text) => { try { return atob(text); } catch { return ''; } };

  /* ---------- Passwords and keys ---------- */

  const decoded = (value) => { try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; } };
  const unquoted = (text) => { try { return JSON.parse(`"${text}"`); } catch { return text; } };
  // 'password', 'secret' or null. A name may come with those around it: user[password], login.pin.
  function kindOfName(name) {
    const { kindOf, secretName, squeeze } = window.ToolkitSecretNames;
    for (const one of [name, name.replace(/\]+$/, '').split(/[[.]/).pop()]) if (secretName(one)) return kindOf(squeeze(one)) || 'secret';
    return null;
  }
  // ?code=, ?key= and ?state= carry keys, but also words: only a value that looks like a key is one.
  const kindInAddress = (name, value) => kindOfName(name) || (window.ToolkitSecretNames.secretName(name, true) && value.length > 5 && !/\s/.test(value) && (/\d/.test(value) || value.length > 15) ? 'secret' : null);
  const sign = (kind) => `[${kind.toUpperCase()}]`;

  /* The address of a request without the passwords and keys in it, also those in
     an address or in JSON inside it: /l?user=ali&password=[PASSWORD]. */
  function hideSecrets(address, depth = 0) {
    const { decodeName, inPaths, KEY_FORMS } = window.ToolkitSecretNames;
    const inside = (value) => {
      if (depth > 3 || value.length < 3) return value;
      const plain = decoded(value);
      let clean = plain.replace(/("((?:[^"\\]|\\.){1,200})"\s{0,20}:\s{0,20})("(?:[^"\\]|\\.)*"?|-?\d[\w.+-]*)/g, (whole, before, name, old) => { const kind = old !== '""' && kindOfName(unquoted(name)); return kind ? `${before}"${sign(kind)}"` : whole; });
      if (/[=@/%]/.test(clean)) clean = hideSecrets(clean, depth + 1);
      return clean === plain ? value : plain === value ? clean : encodeURIComponent(clean).replaceAll('%5BPASSWORD%5D', '[PASSWORD]').replaceAll('%5BSECRET%5D', '[SECRET]');
    };
    // name=value;name=value: the value of a secret goes on to the end of all that.
    const field = (text) => {
      const parts = text.split(';');
      for (const [n, part] of parts.entries()) {
        const at = part.indexOf('=');
        const kind = at > 0 && kindInAddress(decodeName(part.slice(0, at)), decoded(part.slice(at + 1)));
        if (kind) return [...parts.slice(0, n), at + 1 < part.length || n + 1 < parts.length ? `${part.slice(0, at + 1)}${sign(kind)}` : part].join(';');
        parts[n] = part.slice(0, at + 1) + inside(part.slice(at + 1));
      }
      return parts.join(';');
    };
    const split = address.search(/[?#]/);
    if (depth && split < 0 && address.includes('%') && !/[=/]/.test(address)) return inside(address); // encoded twice
    const path = split < 0 ? address : address.slice(0, split);
    const rest = split < 0 ? '' : address.slice(split);
    const start = depth && split < 0 && !path.includes('/') && path.includes('=') ? path.split('&').map(field).join('&') : path.split('/').map((part) => { const at = part.indexOf(';'); return at < 0 ? part : `${part.slice(0, at + 1)}${field(part.slice(at + 1))}`; }).join('/');
    return (inPaths(start.replace(/^((?:[a-z][\w+.-]*:)?\/\/[^/@:]*:)[^/]+@/i, `$1${sign('password')}@`), () => sign('secret')) + rest.slice(0, 1) + rest.slice(1).split('&').map(field).join('&')).replace(KEY_FORMS, sign('secret'));
  }

  // The fields of a form, however the page sends it: [name, value].
  // Scripts send JSON as text/plain when nothing else is said, and small programs name no type at all.
  const FORMS = /urlencoded|json|graphql|multipart\/form-data|xml|^text\/plain|^$/i;
  // login(email: "…", password: "…") in a GraphQL query, alone or as the "query" of a JSON body.
  const GRAPHQL = /^\s{0,200}(?:query|mutation|subscription|\{)/;
  const argumentsOf = (query) => (GRAPHQL.test(query) ? Array.from(query.matchAll(/(?<![\w$])([A-Za-z_]\w{0,100})\s{0,20}:\s{0,20}"((?:[^"\\\n]|\\.){1,1000})"/g), ([, name, text]) => [name, unquoted(text)]).slice(0, 500) : []);
  function fieldsOf(type, body) {
    if (/xml/i.test(type) || /^\s{0,20}</.test(body)) return Array.from(body.matchAll(/<(?:[\w.-]{1,60}:)?([\w.-]{1,100})(?:\s[^<>]{0,300})?>(?:([^<>]{1,1000})|\s{0,20}<!\[CDATA\[((?:[^\]]|\](?!\]>)){1,1000})\]\]>\s{0,20})<\//g), ([, name, text, data]) => [name, text ?? data]).slice(0, 500);
    if (/graphql/i.test(type) && !/^\s{0,20}\{\s{0,20}"/.test(body)) return argumentsOf(body);
    if (/json/i.test(type) || /^\s{0,20}[{[]/.test(body)) return Array.from(body.matchAll(/"((?:[^"\\]|\\.){1,200})"\s{0,20}:\s{0,20}(?:"((?:[^"\\]|\\.){0,1000})|(-?\d[\d.]{0,30}))/g), ([, name, text, digits]) => [unquoted(name), digits ?? unquoted(text)]).slice(0, 500)
      .concat(Array.from(body.matchAll(/"query"\s{0,20}:\s{0,20}"((?:[^"\\]|\\.){1,20000})"/g), ([, query]) => argumentsOf(unquoted(query))).flat());
    if (/multipart/i.test(type)) return Array.from(body.matchAll(/\bname=(?:"([^"\r\n]{1,200})"|([^\s";]{1,200}))[^\r\n]{0,200}(?:\r?\n[^\r\n]{1,200}){0,5}\r?\n\r?\n([^\r\n]{0,1000})/g), ([, quoted, bare, value]) => [quoted ?? bare, value]).slice(0, 500);
    return /^text\/plain/i.test(type) ? [] : pairsOf(body);
  }
  /* A body sent in chunks, each after its length in hexadecimal digits: what it
     says, and where it ends (or null when its end is not there). */
  function unchunked(text) {
    let data = '';
    for (let at = 0; ;) {
      const [head, digits] = /^([0-9a-f]{1,8})(?:[ \t]*;[^\r\n]{0,200})?[ \t]*\r?\n/i.exec(text.slice(at, at + 220)) || [];
      const size = parseInt(digits, 16);
      if (!head) return { data, to: null };
      at += head.length;
      // After the last one may come more headers, and then a blank line.
      if (!size) { const end = /^(?:[^\r\n]{1,1000}\r?\n){0,20}\r?\n/.exec(text.slice(at, at + 21000)); return { data, to: end ? at + end[0].length : null }; }
      data += text.slice(at, at + size);
      at += size;
      if (at >= text.length) return { data, to: null };
      at += text[at] === '\r' ? 2 : 1;
    }
  }
  const isChunked = (head) => /\bchunked\b/i.test(headerIn(head, 'transfer-encoding'));
  const pairsOf = (text) => text.split('&', 500).map((pair) => { const at = pair.indexOf('='); return at < 1 ? null : [decoded(pair.slice(0, at)), decoded(pair.slice(at + 1))]; }).filter(Boolean);

  // One value of BER, the notation of LDAP and SNMP: its tag, and from where to where it goes.
  function ber(bytes, at, end) {
    if (at + 2 > end) return null;
    let from = at + 2;
    let size = bytes[at + 1];
    if (size & 0x80) {
      const count = size & 0x7f;
      if (!count || count > 4 || from + count > end) return null;
      size = 0;
      for (let n = 0; n < count; n += 1) size = size * 256 + bytes[from + n];
      from += count;
    }
    return { tag: bytes[at], from, to: from + size };
  }
  // The values that follow each other from here on, as many as asked for, or null.
  function bers(bytes, from, end, count) {
    const found = [];
    for (let at = from; found.length < count; at = found.at(-1).to) { const item = ber(bytes, at, end); if (!item || item.to > end) return null; found.push(item); }
    return found;
  }
  // Who signs in with an LDAP message, or null.
  function ldapUser(bytes, from, end) {
    const [id, bind] = bers(bytes, from, end, 2) || [];
    if (id?.tag !== 2 || bind.tag !== 0x60) return null;
    const [, name, proof] = bers(bytes, bind.from, bind.to, 3) || [];
    if (name?.tag !== 4 || proof.to === proof.from) return null;
    if (proof.tag === 0x80) return utf8(bytes, name.from, name.to);
    const [way, words] = (proof.tag === 0xa3 && bers(bytes, proof.from, proof.to, 2)) || [];
    return way && latin(bytes, way.from, way.to) === 'PLAIN' ? utf8(bytes, words.from, words.to).split('\0')[1] ?? '' : null;
  }
  const utf8 = (bytes, from, to) => new TextDecoder().decode(bytes.subarray(from, to));
  // MQTT: a number of 7 bits a byte, { value, next }.
  function mqttNumber(bytes, at) {
    let value = 0;
    for (let n = 0; n < 4; n += 1) {
      if (at + n >= bytes.length) return null;
      value += (bytes[at + n] & 0x7f) * 128 ** n;
      if (!(bytes[at + n] & 0x80)) return { value, next: at + n + 1 };
    }
    return { value: -1, next: at + 4 };
  }
  // Who signs in with a CONNECT message of MQTT 3 or 5, or null without a password.
  function mqttUser(bytes, from) {
    let at = from;
    const text = () => { const start = at + 2; at = start + u16(bytes, at); return at <= bytes.length ? [start, at] : [0, 0]; };
    const skipList = () => { const size = mqttNumber(bytes, at); at = size ? size.next + size.value : bytes.length; };
    text();
    const [version, flags] = bytes.subarray(at, at + 2);
    if ((flags & 0xc0) !== 0xc0 && (flags & 0xc0) !== 0x40) return null;
    at += 4;
    if (version === 5) skipList();
    text();
    if (flags & 4) { if (version === 5) skipList(); text(); text(); }
    const user = flags & 0x80 ? utf8(bytes, ...text()) : '';
    const [start, stop] = text();
    return stop > start ? user : null;
  }
  const isMqtt = (bytes) => bytes[0] === 0x10 && /^\x10[^]{1,4}?\0(?:\x04MQTT[\x04\x05]|\x06MQIsdp\x03)/.test(latin(bytes, 0, Math.min(bytes.length, 16)));

  /* ---------- Reading the file ---------- */

  const grow = (array, length) => { const next = new array.constructor(length); next.set(array); return next; };

  async function unpack(file, issues, { keepGoing, onProgress }) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head[0] !== 0x1f || head[1] !== 0x8b) return file;
    const report = {};
    let blob = new Blob([]);
    let waiting = [];
    let size = 0;
    for await (const part of window.ToolkitArchive.gunzip(openSource(file), report, { keepGoing, onProgress: (done) => onProgress(Math.min(done, 1) / 2) })) {
      waiting.push(part);
      size += part.length;
      if (size > 32 * 1024 * 1024) { blob = new Blob([blob, ...waiting]); waiting = []; size = 0; }
      if (blob.size >= MAX_UNPACKED) { issues.push({ level: 'warning', code: 'unpacked-limit' }); break; }
      if (!keepGoing()) return null;
    }
    if (report.stopped) return null;
    blob = new Blob([blob, ...waiting]);
    if (!blob.size) throw new PcapError('gzip-damaged');
    if (report.problem) issues.push({ level: 'warning', code: 'gzip-damaged' });
    return blob;
  }

  const PCAP = { '161,178,195,212': [false, 1e3, 16], '212,195,178,161': [true, 1e3, 16], '161,178,60,77': [false, 1, 16], '77,60,178,161': [true, 1, 16], '161,178,205,52': [false, 1e3, 24], '52,205,178,161': [true, 1e3, 24] };

  /* Every packet of the file in order: visit(bytes, record). A record names
     the place of the data, its length on the wire, the time as whole seconds
     and nanoseconds, and the interface. */
  async function records(blob, report, visit, { keepGoing, onProgress }) {
    const source = openSource(blob);
    const { size } = source;
    const head = await source.read(0, 24);
    const classic = PCAP[head.subarray(0, 4).join()];
    const record = { offset: 0, captured: 0, length: 0, seconds: 0, nanos: 0, from: 0 };
    let turn = Date.now();
    const breathe = async (at) => {
      if (Date.now() - turn < TURN) return true;
      onProgress(at / size);
      await new Promise((resolve) => { setTimeout(resolve); });
      turn = Date.now();
      return keepGoing();
    };
    const damaged = (at) => { report.issues.push({ level: 'warning', code: 'damaged', values: { offset: at } }); return true; };
    const cut = () => { report.issues.push({ level: 'warning', code: 'cut' }); return true; };

    if (classic) {
      const [little, scale, headerSize] = classic;
      if (head.length < 24) throw new PcapError('empty');
      const view = new DataView(head.buffer, head.byteOffset, 24);
      report.format = 'pcap';
      report.version = `${view.getUint16(4, little)}.${view.getUint16(6, little)}`;
      report.interfaces.push({ link: view.getUint32(20, little) & 0xffff, snap: view.getUint32(16, little), name: '', nano: scale === 1 });
      for (let at = 24; at < size;) {
        const header = await source.read(at, headerSize);
        if (header.length < headerSize) return cut();
        const fields = new DataView(header.buffer, header.byteOffset, headerSize);
        record.seconds = fields.getUint32(0, little);
        record.nanos = fields.getUint32(4, little) * scale;
        record.captured = fields.getUint32(8, little);
        record.length = fields.getUint32(12, little);
        record.offset = at + headerSize;
        if (record.captured > LARGEST || (record.nanos >= 1e9 && record.captured > 262144)) return damaged(at);
        if (record.nanos >= 1e9) { record.seconds += Math.floor(record.nanos / 1e9); record.nanos %= 1e9; }
        const bytes = await source.read(record.offset, record.captured);
        if (bytes.length < record.captured) return cut();
        if (visit(bytes, record) === false) return true;
        at = record.offset + record.captured;
        if (!(await breathe(at))) return false;
      }
      return true;
    }

    if (head.subarray(0, 4).join() !== '10,13,13,10') throw new PcapError('not-capture');
    report.format = 'pcapng';
    let little = true;
    let base = 0; // the first interface of this section
    for (let at = 0; at < size;) {
      const header = await source.read(at, 12);
      if (header.length < 12) return cut();
      if (header.subarray(0, 4).join() === '10,13,13,10') {
        const magic = (await source.read(at + 8, 4)).join();
        if (magic === '77,60,43,26') little = true; else if (magic === '26,43,60,77') little = false; else { if (!at) throw new PcapError('not-capture'); return damaged(at); }
        base = report.interfaces.length;
      }
      const start = await source.read(at, 12);
      const lead = new DataView(start.buffer, start.byteOffset, 12);
      const type = lead.getUint32(0, little);
      const total = lead.getUint32(4, little);
      if (total < 12 || total % 4 || total > LARGEST + 65536) return damaged(at);
      if (at + total > size) return cut();
      // Blocks this reader has no use for are passed over without reading them.
      if ([0x0a0d0d0a, 1, 2, 3, 5, 6, 10].includes(type)) {
        const block = await source.read(at, total);
        const view = new DataView(block.buffer, block.byteOffset, total);
        if (view.getUint32(total - 4, little) !== total) return damaged(at);
        const text = (from, length) => new TextDecoder().decode(block.subarray(from, from + length)).replace(/\0+$/, '');
        const options = (from, use) => {
          for (let place = from; place + 4 <= total - 4;) {
            const code = view.getUint16(place, little);
            const length = view.getUint16(place + 2, little);
            if (!code || place + 4 + length > total - 4) return;
            use(code, place + 4, length);
            place += 4 + Math.ceil(length / 4) * 4;
          }
        };
        const named = (number) => { const item = report.interfaces[base + number]; return number < 0x10000 && item ? base + number : -1; };
        const stamp = (high, low, item) => {
          const units = high * 4294967296 + low;
          const { ticks, offset } = item;
          // Above 2^53 the double is not exact; the halves are divided one after the other.
          if (units < 9007199254740992) { record.seconds = Math.floor(units / ticks); record.nanos = Math.floor((units - record.seconds * ticks) * (1e9 / ticks)); }
          else { const whole = (BigInt(high) << 32n) | BigInt(low); const step = BigInt(ticks); record.seconds = Number(whole / step); record.nanos = Number(((whole % step) * 1000000000n) / step); }
          record.seconds += offset;
        };
        if (type === 0x0a0d0d0a && total >= 28) {
          if (!report.version) report.version = `${view.getUint16(12, little)}.${view.getUint16(14, little)}`;
          options(24, (code, from, length) => { if (code === 4) report.program ||= text(from, length); else if (code === 3) report.system ||= text(from, length); else if (code === 2) report.hardware ||= text(from, length); });
        } else if (type === 1 && total >= 20) {
          const item = { link: view.getUint16(8, little), snap: view.getUint32(12, little), name: '', ticks: 1e6, offset: 0, nano: false };
          options(16, (code, from, length) => {
            if (code === 2) item.name = text(from, length);
            else if (code === 9 && length === 1) { const value = block[from]; item.ticks = value & 0x80 ? 2 ** (value & 0x7f) : 10 ** value; } else if (code === 14 && length === 8) item.offset = Number(view.getBigInt64(from, little));
          });
          if (item.ticks > 2 ** 63) item.ticks = 1e6;
          item.nano = item.ticks > 1e6;
          report.interfaces.push(item);
          if (report.interfaces.length > 65536) return damaged(at);
        } else if ((type === 6 || type === 2) && total >= 32) {
          record.from = named(type === 6 ? view.getUint32(8, little) : view.getUint16(8, little));
          record.captured = view.getUint32(20, little);
          record.length = view.getUint32(24, little);
          record.offset = at + 28;
          if (record.from < 0 || record.captured > total - 32) return damaged(at);
          stamp(view.getUint32(12, little), view.getUint32(16, little), report.interfaces[record.from]);
          if (visit(block.subarray(28, 28 + record.captured), record) === false) return true;
        } else if (type === 3 && total >= 16) {
          record.from = named(0);
          if (record.from < 0) return damaged(at);
          record.length = view.getUint32(8, little);
          record.captured = Math.min(record.length, total - 16, report.interfaces[record.from].snap || Infinity);
          record.offset = at + 12;
          record.seconds = NaN;
          record.nanos = 0;
          if (visit(block.subarray(12, 12 + record.captured), record) === false) return true;
        } else if (type === 5 && total >= 24) {
          options(20, (code, from, length) => { if (code === 5 && length === 8) report.dropped += Number(view.getBigUint64(from, little)); });
        } else if (type === 10 && total >= 20 && view.getUint32(8, little) === 0x544c534b) report.keys += 1;
      }
      at += total;
      if (!(await breathe(at))) return false;
    }
    return true;
  }

  /* ---------- The whole capture ---------- */

  const REPEATED = 1;
  const SHORT = 2; // the capture holds only the beginning of the packet
  const RESET = 4;

  async function open(file, { keepGoing = () => true, onProgress = () => {}, limit = MAX_PACKETS } = {}) {
    if (!file.size) throw new PcapError('empty');
    const issues = [];
    const blob = await unpack(file, issues, { keepGoing, onProgress });
    if (!blob) return null;
    const packed = blob !== file;

    let room = 4096;
    let columns = {
      offsets: new Float64Array(room), captured: new Uint32Array(room), lengths: new Uint32Array(room), seconds: new Float64Array(room), nanos: new Uint32Array(room), interfaces: new Uint16Array(room), protocols: new Uint8Array(room),
      sources: new Uint32Array(room), targets: new Uint32Array(room), sourcePorts: new Uint16Array(room), targetPorts: new Uint16Array(room), flows: new Uint32Array(room), marks: new Uint8Array(room)
    };
    let count = 0;
    let full = false;
    const report = { format: '', version: '', program: '', system: '', hardware: '', interfaces: [], dropped: 0, keys: 0, issues };
    const hosts = [];
    const byNumber = new Map();
    const byText = new Map();
    const flows = [];
    const flowOf = new Map();
    const protocols = new Map();
    const lookups = new Map();
    const requests = [];
    const handshakes = [];
    const logins = [];
    const claims = new Map(); // IPv4 address -> the hardware addresses that answered for it
    const totals = { bytes: 0, captured: 0, first: null, last: null, repeated: 0, late: 0, segments: 0, fragments: 0, short: 0, backwards: 0, damaged: 0, zero: 0, unknown: new Map(), untold: 0 };
    let crowded = false;
    let before = -Infinity;
    let place = 0; // the packet the data being read came in

    function hostFor(bytes, place) {
      const map = now.family === 4 ? byNumber : byText;
      const key = now.family === 4 ? place : latin(bytes, place, place + 16);
      let index = map.get(key);
      if (index === undefined) {
        if (hosts.length >= MAX_HOSTS) { crowded = true; return NONE; }
        index = hosts.length;
        hosts.push({ address: now.family === 4 ? ipv4(place) : ipv6(bytes, place), sent: 0, received: 0, sentBytes: 0, receivedBytes: 0, names: null });
        map.set(key, index);
      }
      return index;
    }

    // The conversation a packet belongs to, and 0 or 1 for who sent it.
    let direction = 0;
    function flowFor(source, target, time) {
      const { transport: number, sourcePort: a, targetPort: b } = now;
      const forward = source < target || (source === target && a <= b);
      const key = forward ? `${number} ${source} ${a} ${target} ${b}` : `${number} ${target} ${b} ${source} ${a}`;
      let index = flowOf.get(key);
      const opening = number === 6 && (now.flags & 0x12) === 2;
      if (index !== undefined && opening) {
        // The same ports used for another connection: a new conversation.
        const flow = flows[index];
        const way = flow.a === source && flow.aPort === a ? 0 : 1;
        if (flow.packets[0] + flow.packets[1] && flow.start[way] !== now.sequence && (flow.opened || flow.reset || flow.closed || flow.payload[0] + flow.payload[1])) index = undefined;
      }
      if (index === undefined) {
        if (flows.length >= MAX_FLOWS) { crowded = true; return NONE; }
        index = flows.length;
        flowOf.set(key, index);
        // Who asked: the sender, unless this is plainly an answer.
        const answer = number === 6 ? (now.flags & 0x12) === 0x12 || (!(now.flags & 2) && a < b && a < 1024) : number === 17 && a < b && a < 1024;
        flows.push({
          transport: number, a: answer ? target : source, aPort: answer ? b : a, b: answer ? source : target, bPort: answer ? a : b, protocol: now.protocol, name: '', packets: [0, 0], bytes: [0, 0], payload: [0, 0], first: count, from: time, to: time,
          opened: false, answered: false, established: false, reset: false, refused: false, closed: false, repeated: 0, late: 0, start: [-1, -1], ways: number === 6 ? [null, null] : null, asked: [], answers: []
        });
      }
      const flow = flows[index];
      direction = flow.a === source && flow.aPort === a ? 0 : 1;
      return index;
    }

    /* ---------- Names and passwords ---------- */

    const nameHost = (address, name) => {
      const host = hostNamed.get(address) || [];
      if (host.length < 20 && !host.includes(name)) { host.push(name); hostNamed.set(address, host); }
    };
    const hostNamed = new Map();

    function takeDns(bytes, from, to, protocol) {
      const message = dns(bytes, from, to);
      if (!message) return;
      for (const { name, type } of message.questions.length ? message.questions : message.answer ? message.answers.slice(0, 20) : []) {
        const key = `${type} ${name.toLowerCase()}`;
        let item = lookups.get(key);
        if (!item) {
          if (lookups.size >= MAX_LIST) { totals.untold += 1; continue; }
          item = { name, type: DNS_TYPES[type] || `TYPE${type}`, protocol: PROTOCOLS[protocol], asked: 0, answered: 0, code: '', answers: [], packet: place };
          lookups.set(key, item);
        }
        if (!message.answer) { item.asked += 1; continue; }
        item.answered += 1;
        item.code = DNS_CODES[message.code] || `RCODE${message.code}`;
        for (const answer of message.answers) if (answer.value && item.answers.length < 20 && !item.answers.includes(answer.value)) item.answers.push(answer.value);
      }
      // An address belongs to the name that was asked for, also behind a CNAME.
      if (message.answer) for (const answer of message.answers) if ((answer.type === 1 || answer.type === 28) && answer.value) nameHost(answer.value, message.questions[0]?.name || answer.name);
    }

    function takeDhcp(bytes, from, to) {
      if (to - from < 244 || u32(bytes, from + 236) !== 0x63825363 || bytes[from] !== 1) return;
      let name = '';
      let address = u32(bytes, from + 12);
      for (let at = from + 240; at + 1 < to && bytes[at] !== 255;) {
        if (!bytes[at]) { at += 1; continue; }
        const size = bytes[at + 1];
        if (at + 2 + size > to) break;
        if (bytes[at] === 12) name = latin(bytes, at + 2, at + 2 + size).replace(/\0+$/, '');
        else if (bytes[at] === 50 && size === 4) address = u32(bytes, at + 2);
        at += 2 + size;
      }
      if (name && address) nameHost(ipv4(address), name);
    }

    // "among" is what one sign-in is counted in: the conversation, or the two computers.
    const known = new Map();
    const login = (kind, flow, user, among = flow) => {
      const key = `${kind} ${among} ${user}`;
      const item = known.get(key);
      if (item) { item.count += 1; return item; }
      if (logins.length >= 1000) { totals.untold += 1; return null; }
      logins.push({ kind, flow, user: user.slice(0, 200), packet: place, count: 1 });
      known.set(key, logins.at(-1));
      return logins.at(-1);
    };

    function takeRequest(text, index, way, at, reply, packet = place) {
      const flow = flows[index];
      const [method, target] = text.split(' ', 2);
      const end = /\r?\n\r?\n/.exec(text);
      // A header line that is cut off would give half a name.
      const head = end ? text.slice(0, end.index) : text.slice(0, text.lastIndexOf('\n') + 1);
      const host = headerIn(head, 'host').replace(/^.*@/, '');
      flow.protocol = P.HTTP;
      if (host && !flow.name) flow.name = host.replace(/:\d+$/, '');
      const request = { packet, flow: index, method, host, path: target, status: 0, missed: false };
      if (requests.length < MAX_LIST) requests.push(request); else totals.untold += 1;
      if (flow.asked.length < 1000) { const other = flow.ways[1 - way]; flow.asked.push({ request, way, at, reply: other ? position(other, reply) : null, number: reply }); }
      for (const header of ['authorization', 'proxy-authorization']) {
        const [, way, proof] = /^(basic|bearer|token)\s+(\S+)/i.exec(headerIn(head, header)) || [];
        if (!way) continue;
        const pair = inUtf8(fromBase64(proof));
        if (!/basic/i.test(way)) login('http-bearer', index, ''); else if (pair.includes(':')) login('http-basic', index, pair.slice(0, pair.indexOf(':')));
      }
      const type = headerIn(head, 'content-type');
      const pairs = [...pairsOf(target.split('?')[1] || ''), ...(end && FORMS.test(type) ? fieldsOf(type, isChunked(head) ? unchunked(text.slice(end.index + end[0].length)).data : text.slice(end.index + end[0].length)) : [])].map(([name, value]) => [window.ToolkitSecretNames.squeeze(name), value, kindOfName(name)]);
      // The name of the user, never the value of a field such as userPassword.
      const user = (words) => pairs.find(([name, value, kind]) => value && !kind && words.test(name) && !/pw|pass|secret|token|key/.test(name))?.[1];
      if (pairs.some(([, value, kind]) => value && kind === 'password')) login('http-form', index, user(/user|login|mail|kullanici|account/) ?? user(/name|^(?:log|uid|usr|usuario|utilisateur|identifiant|benutzer|utente|phone|telefon)$/) ?? '');
    }

    const joined = ({ parts, size }) => { const all = new Uint8Array(size); let at = 0; for (const part of parts) { all.set(part, at); at += part.length; } return all; };
    const BLANK = /\n\r?\n/;

    /* The next bytes of one side of a TCP conversation, in order: "start" is
       their place in it, "reply" the number of the other side's next byte. */
    function feed(index, way, part, start, reply) {
      // One packet may hold thousands of messages, so one after the other and not one within the other.
      for (let rest = { part, start, reply }; rest;) rest = readNext(index, way, rest.part, rest.start, rest.reply);
    }
    // Reads one message. Gives what follows it, or nothing.
    function readNext(index, way, part, start, reply) {
      const flow = flows[index];
      const state = flow.ways[way];
      if (state.held) { part = joined({ parts: [state.held.part, part], size: state.held.part.length + part.length }); start = state.held.start; state.held = null; }
      if (state.body > 0 && state.answer && isCut(part)) { state.held = { part: part.slice(), start }; return; }
      let bytes = part;
      let from = start;
      let next = reply;
      if (state.body > 0) {
        // The rest of a message. The size an answer to HEAD tells is not followed by a body.
        const rest = state.answer && answerAt(part, 0) ? 0 : state.body;
        state.body = Math.max(0, rest - part.length);
        if (rest >= part.length) return;
        bytes = part.subarray(rest);
        from = start + rest;
      }
      if (state.kept) {
        const { kept } = state;
        kept.parts.push(bytes.slice());
        kept.size += bytes.length;
        kept.packet = place;
        // Nothing new to read before the end of the line, of the headers or of the form.
        if (kept.size < HEAD_LIMIT && kept.size < kept.least) return;
        if (kept.size < HEAD_LIMIT && kept.until && !kept.until.test(kept.tail + latin(bytes, 0, bytes.length))) { kept.tail = (kept.tail + latin(bytes, Math.max(0, bytes.length - 3), bytes.length)).slice(-3); return; }
        bytes = joined(kept);
        from = kept.from;
        next = kept.reply;
        state.kept = null;
      }
      const keep = (until = null, least = 0) => { if (bytes.length < HEAD_LIMIT) state.kept = { parts: [bytes.slice()], size: bytes.length, packet: place, from, reply: next, until, least, tail: latin(bytes, Math.max(0, bytes.length - 3), bytes.length) }; };
      // What follows a message of this many bytes: more of its body, or the next message.
      const go = (length) => { if (length > bytes.length) { state.body = length - bytes.length; state.answer = bytes[0] === 72 && bytes[1] === 84; } else if (length && length < bytes.length) return { part: bytes.subarray(length), start: from + length, reply: next }; return null; };
      const first = bytes[0];
      // An empty line before a request belongs to the one before.
      if (flow.protocol === P.HTTP && way === 0 && (first === 13 || first === 10)) return go(bytes.length > 1 && bytes[1] === 10 ? 2 : 1);
      if (first === 22 && !state.told && [P.TCP, P.TLS, P.HTTP, P.LDAP, P.MQTT, ...LINES].includes(flow.protocol)) {
        const message = tls(bytes);
        if (message === 'more') { if (flow.protocol === P.TCP && bytes.length > 5 && (bytes[5] === 1 || bytes[5] === 2)) flow.protocol = P.TLS; keep(); return; }
        if (message) {
          state.told = true;
          if (flow.protocol === P.TCP) flow.protocol = P.TLS;
          let item = flow.handshake;
          if (!item) { item = { packet: place, flow: index, name: '', version: '', cipher: 0, protocols: [], offered: [] }; flow.handshake = item; if (handshakes.length < MAX_LIST) handshakes.push(item); else totals.untold += 1; }
          if (message.client) { item.name = message.name; item.protocols = message.protocols.slice(0, 20); item.offered = message.versions; if (message.name) flow.name = message.name; } else { item.version = TLS_VERSIONS[message.version] || `0x${message.version.toString(16)}`; item.number = message.version; item.cipher = message.cipher; }
          return;
        }
      }
      if (flow.protocol === P.TCP && way === 0) {
        // MQTT and Redis on a port of their own choice are known by their first words, which may come in pieces.
        if (from === 0 && bytes.length < 16 && (first === 0x10 || first === 42)) { keep(null, 16); return null; }
        if (isMqtt(bytes)) flow.protocol = P.MQTT;
      }
      if (flow.protocol === P.LDAP || flow.protocol === P.MQTT) {
        if (state.told || way !== 0 || (flow.protocol === P.LDAP ? first !== 0x30 : first < 16)) return null;
        // One message after the other, by the length each one tells.
        const size = flow.protocol === P.LDAP ? ber(bytes, 0, bytes.length) : mqttNumber(bytes, 1);
        if (!size) { if (bytes.length < 8) keep(); return null; }
        const start = size.from ?? size.next;
        const whole = size.to ?? size.next + size.value;
        if (whole < start) return null;
        if (bytes.length < whole && whole <= 16384 && (flow.protocol === P.LDAP || first === 0x10)) { keep(null, whole); return null; }
        const user = bytes.length < whole ? null : flow.protocol === P.LDAP ? ldapUser(bytes, start, whole) : first === 0x10 ? mqttUser(bytes.subarray(0, whole), start) : null;
        if (user !== null) login(flow.protocol === P.LDAP ? 'ldap' : 'mqtt', index, user);
        return go(whole);
      }
      if (state.told || (first < 32 && flow.protocol !== P.DNS && !LINES.includes(flow.protocol))) return;
      if (flow.protocol === P.DNS) {
        let at = 0;
        while (at + 2 <= bytes.length && at + 2 + u16(bytes, at) <= bytes.length) { takeDns(bytes, at + 2, at + 2 + u16(bytes, at), P.DNS); at += 2 + u16(bytes, at); }
        if (at < bytes.length) { bytes = bytes.subarray(at); keep(); }
        return;
      }
      // Mostly the headers are short. Reading all that follows for every message of a packet takes long.
      let text = latin(bytes, 0, Math.min(bytes.length, 4096));
      if (bytes.length > 4096 && (!(METHOD.test(text) || STATUS.test(text)) || !BLANK.test(text))) text = latin(bytes, 0, Math.min(bytes.length, HEAD_LIMIT));
      if (METHOD.test(text)) {
        const end = /\r?\n\r?\n/.exec(text);
        if (!end) { keep(BLANK); if (!state.kept) takeRequest(text, index, way, from, next); return; }
        // A form may come after its headers in a packet of its own.
        const size = Number(headerIn(text.slice(0, end.index), 'content-length')) || 0;
        const body = end.index + end[0].length;
        const head = text.slice(0, end.index);
        if (isChunked(head) && FORMS.test(headerIn(head, 'content-type'))) {
          // Its end has to be waited for. A long one is no form.
          if (text.length < bytes.length && !unchunked(text.slice(body)).to) text = latin(bytes, 0, Math.min(bytes.length, HEAD_LIMIT));
          if (!/(?:^|\n)0+\r?\n/.test(text.slice(body))) { keep(/\n0+\r?\n/); if (state.kept) return; }
          takeRequest(text, index, way, from, next);
          return go(body + (unchunked(text.slice(body)).to ?? bytes.length - body));
        }
        const wanted = Math.min(body + size, HEAD_LIMIT);
        if (size && text.length < wanted && FORMS.test(headerIn(text.slice(0, end.index), 'content-type'))) {
          if (bytes.length < wanted) { keep(null, wanted); if (state.kept) return; }
          text = latin(bytes, 0, Math.min(bytes.length, wanted));
        }
        takeRequest(text.slice(0, body + size), index, way, from, next);
        return go(body + size);
      }
      if ((METHOD_START.test(text) && text.length < 16384) || ((flow.protocol === P.TCP || flow.protocol === P.HTTP) && beginning(text))) { keep(); return; }
      if (STATUS.test(text)) {
        const end = /\r?\n\r?\n/.exec(text);
        if (!end) { keep(BLANK); if (state.kept) return; }
        const size = takeStatus(text, index, way, from);
        if (!end || size < 0) return;
        // After HEAD the size is told, but no body comes.
        const head = end.index + end[0].length;
        if (answerAt(bytes, head)) return go(head);
        if (head + size > bytes.length && isCut(bytes.subarray(head))) { Object.assign(state, { body: size, answer: true, held: { part: bytes.slice(head), start: from + head } }); return; }
        return go(head + size);
      }
      if (flow.protocol === P.TCP) {
        if (text.startsWith('SSH-')) flow.protocol = P.SSH;
        else if (/^220[ -][^\r\n]*(?:SMTP|ESMTP)/i.test(text)) flow.protocol = P.SMTP;
        else if (/^220[ -][^\r\n]*FTP/i.test(text)) flow.protocol = P.FTP;
        else if (/^\+OK[^\r\n]*POP3/i.test(text)) flow.protocol = P.POP3;
        else if (/^\* OK[^\r\n]*IMAP/i.test(text)) flow.protocol = P.IMAP;
        else if (way === 0 && /^\*[23]\r\n\$4\r\nAUTH\r\n|^\*\d\r\n\$5\r\nHELLO\r\n/i.test(text)) flow.protocol = P.Redis;
        // Who greets is the server, also when the capture begins with that.
        if (way === 0 && [P.SMTP, P.FTP, P.POP3, P.IMAP].includes(flow.protocol)) flow.client = 1;
      }
      if (way !== (flow.client ?? 0) || !LINES.includes(flow.protocol)) return;
      // Commands, one on each line. The last one may still be on its way.
      const whole = text.lastIndexOf('\n') + 1;
      for (const line of text.slice(0, whole).split('\n', 10000)) if (line.trim()) takeCommand(line.trim(), index);
      if (whole < bytes.length) { bytes = bytes.subarray(whole); from += whole; keep(/\n/); }
    }

    // A status line. Gives the size of the body that follows, or -1 for a connection that goes on as something else.
    function takeStatus(text, index, way, at) {
      const flow = flows[index];
      const code = Number(STATUS.exec(text)[1]);
      if (flow.protocol === P.TCP) flow.protocol = P.HTTP;
      const known = flow.ways.some((state) => state?.gaps.length) ? null : flow.asked[flow.answers.length]?.request;
      if ((code >= 200 || code === 101) && flow.answers.length < 1000) flow.answers.push({ code, way, at });
      if (code === 101) return -1;
      return known?.method === 'HEAD' || code < 200 || code === 204 || code === 304 ? 0 : Number(headerIn(text.split(/\r?\n\r?\n/, 1)[0], 'content-length')) || 0;
    }

    /* Which answer belongs to which request, once all is read. An answer begins
       at or after the place its request had seen the other side reach; where that
       place lies in a hole, the capture does not hold the answer. */
    function match(flow) {
      for (const way of [0, 1]) {
        const state = flow.ways[1 - way];
        const requests = flow.asked.filter((item) => item.way === way).sort((a, b) => a.at - b.at);
        if (!state || !requests.length) continue;
        for (const item of requests) item.reply ??= after(item.number, state.first);
        const lost = (place) => place < 0 || state.gaps.some(([from, to]) => place >= from && place < to);
        let next = 0;
        for (const { code, at } of flow.answers.filter((item) => item.way !== way).sort((a, b) => a.at - b.at)) {
          while (next < requests.length && requests[next].reply < at && lost(requests[next].reply)) next += 1;
          if (next < requests.length && requests[next].reply <= at) { requests[next].request.status = code; next += 1; }
        }
        for (const { request, reply } of requests) request.missed = !request.status && lost(reply);
      }
    }

    // What a client says to a mail or file server: only sign-ins matter.
    function takeCommand(line, index) {
      const flow = flows[index];
      if (flow.protocol === P.Redis) { takeRedis(line, index); return; }
      if (flow.protocol === P.IRC) {
        // The name comes after the password: PASS, NICK, USER.
        const [, word, value] = /^(PASS|NICK|OPER) :?(\S+)/i.exec(line) || [];
        if (/pass/i.test(word)) flow.pass = login('irc', index, flow.user || '');
        else if (/nick/i.test(word)) { flow.user = value; if (flow.pass && !flow.pass.user) flow.pass.user = value.slice(0, 200); } else if (word && / \S+ \S/.test(line)) login('irc', index, value);
        if (/^(?:PRIVMSG NickServ(?:@\S+)? :|NICKSERV :?|NS :?)IDENTIFY \S/i.test(line)) login('irc', index, flow.user || '');
      }
      if (flow.protocol === P.FTP || flow.protocol === P.POP3) {
        const user = /^USER (.*)/i.exec(line);
        if (user) flow.user = user[1];
        else if (/^PASS ./i.test(line)) login(flow.protocol === P.FTP ? 'ftp' : 'pop3', index, flow.user || '');
      }
      if (flow.protocol === P.IMAP) {
        // A name or a password may follow on the next line, after its length: a1 LOGIN {4}
        if (flow.literal) { line = `${flow.literal.before}"${line.slice(0, flow.literal.size).replace(/["\\]/g, '\\$&')}"${line.slice(flow.literal.size)}`; flow.literal = null; }
        const literal = /^(\S+ LOGIN .*)\{(\d{1,4})\+?\}$/i.exec(line);
        if (literal && line.length < 10000) { flow.literal = { before: literal[1], size: Number(literal[2]) }; return; }
        const match = /^\S+ LOGIN (?:"((?:[^"\\]|\\.)*)"|(\S+)) \S/i.exec(line);
        if (match) login('imap', index, match[1] ?? match[2]);
      }
      if (flow.protocol === P.FTP) return;
      const kind = { [P.SMTP]: 'smtp', [P.POP3]: 'pop3', [P.IRC]: 'irc' }[flow.protocol] || 'imap';
      const asked = /^(?:\S+ )?(?:AUTH|AUTHENTICATE) (PLAIN|LOGIN)(?:\s+(\S+))?$/i.exec(line);
      const { expect } = flow;
      flow.expect = '';
      if (asked?.[1].toUpperCase() === 'PLAIN') { if (asked[2]) login(kind, index, fromBase64(asked[2]).split('\0')[1] || ''); else flow.expect = 'plain'; } else if (asked) { flow.user = fromBase64(asked[2] || ''); flow.expect = flow.user ? 'password' : 'user'; } else if (expect === 'plain') { const pair = fromBase64(line.replace(/^AUTHENTICATE /i, '')).split('\0'); if (pair.length === 3) login(kind, index, pair[1]); } else if (expect === 'user') { flow.user = fromBase64(line); flow.expect = 'password'; } else if (expect === 'password' && fromBase64(line)) login(kind, index, flow.user || '');
    }

    // Redis: "AUTH secret" on a line, or its words one by one, "*2 $4 AUTH $6 secret".
    function takeRedis(line, index) {
      const flow = flows[index];
      const count = /^\*(\d{1,7})$/.exec(line);
      if (count && !flow.sized) { flow.words = []; flow.left = Number(count[1]); return; }
      let words = null;
      if (flow.left > 0) {
        if (!flow.sized && /^\$\d+$/.test(line)) { flow.sized = line !== '$0'; if (flow.sized) return; }
        if (flow.words.length < 8) flow.words.push(flow.sized ? line : '');
        flow.sized = false;
        flow.left -= 1;
        if (flow.left) return;
        ({ words } = flow);
      } else words = line.split(/\s+/, 8);
      const at = /^auth$/i.test(words[0]) ? 0 : /^hello$/i.test(words[0]) ? words.findIndex((word, n) => n && /^auth$/i.test(word)) : -1;
      if (at >= 0 && words[at + 1]) login('redis', index, words.length > at + 2 ? words[at + 1] : '');
    }

    // The community of SNMP 1 and 2 is a password that every packet carries.
    function takeSnmp(bytes, from, to, index) {
      const message = ber(bytes, from, to);
      const [version, community] = (message?.tag === 0x30 && bers(bytes, message.from, to, 2)) || [];
      if (version?.tag !== 2 || version.to - version.from !== 1 || bytes[version.from] > 1 || community.tag !== 4 || community.to === community.from) return;
      const { a, b } = flows[index];
      login('snmp', index, '', `${a} ${b}`);
    }

    // A request whose headers the capture does not hold to their end still counts.
    function settle(index, way, state) {
      if (!state?.kept) return;
      const { kept } = state;
      const text = latin(joined(kept), 0, kept.size);
      state.kept = null;
      if (METHOD.test(text)) takeRequest(text, index, way, kept.from, kept.reply, kept.packet);
      else if (STATUS.test(text)) takeStatus(text, index, way, kept.from);
      else if (way === (flows[index].client ?? 0) && text.trim() && LINES.includes(flows[index].protocol)) { place = kept.packet; takeCommand(text.trim(), index); }
    }

    /* ---------- TCP ---------- */

    const after = (one, two) => (one - two) | 0; // how far sequence number one is behind two, over the turn at 2^32
    function tcp(bytes, index) {
      const flow = flows[index];
      const { flags, length } = now;
      const way = direction;
      let mark = 0;
      if (flags & 2) {
        if (flags & 16) flow.answered = true; else flow.opened = true;
        flow.start[way] = now.sequence;
      }
      if (flags & 4) { flow.reset = true; mark = RESET; if (way === 1 && flow.opened && !flow.answered && !flow.payload[1]) flow.refused = true; }
      if (flags & 1) flow.closed = true;
      if (flow.answered && way === 0 && flags & 16 && !(flags & 2)) flow.established = true;
      if (!now.window && !(flags & 7) && flags & 16) totals.zero += 1;
      const size = length + (flags & 2 ? 1 : 0) + (flags & 1 ? 1 : 0);
      let state = flow.ways[way];
      if (!state) { state = { next: flags & 2 ? -1 : 0, holes: [], parts: [], gaps: [], body: 0, answer: false, kept: null, held: null, told: false, first: (now.sequence + (flags & 2 ? 1 : 0)) >>> 0, at: 0 }; flow.ways[way] = state; }
      if (length) totals.segments += 1;
      if (!size) return mark;
      // Places as plain numbers from the first byte on: a sequence number begins again at 2^32.
      const from = state.next + after(now.sequence, state.first + state.next);
      const to = from + size;
      if (from >= state.next) {
        if (from > state.next && state.holes.length < 64) state.holes.push([state.next, from]);
        state.next = to;
      } else if (!(length <= 1 && from === state.next - 1 && !(flags & 3))) { // not a probe that keeps a connection open
        const open = state.holes.filter(([start, end]) => from < end && to > start);
        if (open.length) { // it fills holes, or parts of them
          state.holes = state.holes.flatMap((hole) => (open.includes(hole) ? [[hole[0], from], [to, hole[1]]].filter(([start, end]) => end > start) : [hole])).slice(0, 64);
          if (length) { flow.late += 1; totals.late += 1; }
        } else if (to <= state.next) { if (length || flags & 2) { flow.repeated += 1; totals.repeated += 1; mark |= REPEATED; } }
        state.next = Math.max(state.next, to);
      }
      const data = bytes.subarray(now.data, Math.min(now.end, now.data + length));
      if (data.length) arrange(index, way, state, from + (flags & 2 ? 1 : 0), data, length);
      return mark;
    }

    /* Hands the data on in order. Places count from the first byte seen of that
       side. Up to 16 parts wait for one before them; then, or at the end of the
       file, reading goes on behind the hole. */
    const position = (state, sequence) => state.at + after(sequence, state.first + state.at);
    function arrange(index, way, state, from, data, length) {
      if (from > state.at) {
        state.parts.push({ from, data: data.slice(0, 65536), length, reply: now.acknowledged, packet: count });
        while (state.parts.length > 16) pass(index, way, state);
        return;
      }
      late(index, way, state, from, data);
      hand(index, way, state, { from, data, length, reply: now.acknowledged });
      release(index, way, state);
    }
    function hand(index, way, state, { from, data, length, reply }) {
      const known = state.at - from;
      if (length <= known) return;
      if (data.length > known) feed(index, way, data.subarray(known), state.at, reply);
      if (data.length < length) skip(index, way, state, length - Math.max(known, data.length));
      state.at = from + length;
    }
    function release(index, way, state) {
      for (let n = 0; n < state.parts.length;) {
        if (state.parts[n].from > state.at) { n += 1; continue; }
        const [part] = state.parts.splice(n, 1);
        place = part.packet;
        hand(index, way, state, part);
        n = 0;
      }
      place = count;
    }
    // So many bytes are not in the capture.
    function skip(index, way, state, missing) {
      const flow = flows[index];
      settle(index, way, state);
      state.body = Math.max(0, state.body - missing - (state.held?.part.length || 0));
      state.held = null;
      if (way !== 0 || !flow.expect) return;
      if (flow.expect === 'user') flow.user = '';
      flow.expect = flow.expect === 'user' ? 'password' : '';
    }
    function pass(index, way, state) {
      const from = Math.min(...state.parts.map((part) => part.from));
      skip(index, way, state, from - state.at);
      state.gaps.push([state.at, from]);
      if (state.gaps.length > 64) state.gaps.shift();
      state.at = from;
      release(index, way, state);
    }
    // Data for a hole that was passed over already is read by itself.
    function late(index, way, state, from, data) {
      const gap = state.gaps.find(([start, end]) => from >= start && from < end);
      if (!gap) return;
      const { kept, body, held } = state;
      const part = data.subarray(0, gap[1] - from);
      state.gaps.splice(state.gaps.indexOf(gap), 1, ...[[gap[0], from], [from + part.length, gap[1]]].filter(([start, end]) => end > start));
      state.kept = null;
      state.held = null;
      state.body = 0;
      feed(index, way, part, from, now.acknowledged);
      settle(index, way, state);
      Object.assign(state, { kept, body, held });
    }

    /* ---------- Packet by packet ---------- */

    function take(bytes, record) {
      if (count >= limit) { full = true; return false; }
      if (count === room) { room *= 2; columns = Object.fromEntries(Object.entries(columns).map(([name, array]) => [name, grow(array, room)])); }
      const from = report.interfaces[record.from];
      decode(bytes, from.link);
      place = count;
      const time = record.seconds * 1000 + record.nanos / 1e6;
      let source = NONE;
      let target = NONE;
      let index = NONE;
      let mark = record.captured < record.length ? SHORT : 0;
      if (mark) totals.short += 1;
      if (!Number.isNaN(time)) {
        if (totals.first === null || time < totals.first) totals.first = time;
        if (totals.last === null || time > totals.last) totals.last = time;
        if (time < before - 1) totals.backwards += 1;
        before = time;
      }
      if (now.fragment) totals.fragments += 1;
      if (!now.whole && !mark) totals.damaged += 1;
      if (!LINKS[from.link]) totals.unknown.set(from.link, (totals.unknown.get(from.link) || 0) + 1);
      if (now.family) {
        source = hostFor(bytes, now.source);
        target = hostFor(bytes, now.target);
        if (source !== NONE) { hosts[source].sent += 1; hosts[source].sentBytes += record.length; }
        if (target !== NONE) { hosts[target].received += 1; hosts[target].receivedBytes += record.length; }
      }
      if (now.arp && u16(bytes, now.arp + 6) === 2 && now.source) {
        const owner = mac(bytes, now.arp + 8);
        const known = claims.get(now.source);
        if (!known) { if (claims.size < MAX_LIST) claims.set(now.source, [owner]); } else if (!known.includes(owner) && known.length < 8) known.push(owner);
      }
      let { protocol } = now;
      if ((now.transport === 6 || now.transport === 17) && now.data && source !== NONE && target !== NONE) {
        index = flowFor(source, target, time);
        if (index !== NONE) {
          const flow = flows[index];
          flow.packets[direction] += 1;
          flow.bytes[direction] += record.length;
          if (!(time < flow.from)) flow.to = Math.max(flow.to, time) || time; else flow.from = time;
          if (now.transport === 6) {
            if (flow.protocol === P.TCP) flow.protocol = TCP_PORTS[flow.bPort] ?? P.TCP;
            mark |= tcp(bytes, index);
            if (now.length) protocol = flow.protocol;
          } else flow.protocol = flow.protocol === P.UDP ? protocol : flow.protocol;
          flow.payload[direction] += now.length;
        }
      }
      if (now.transport === 17 && now.data) {
        if (protocol === P.DNS || protocol === P.mDNS || protocol === P.LLMNR) takeDns(bytes, now.data, now.end, protocol);
        else if (protocol === P.DHCP) takeDhcp(bytes, now.data, now.end);
        else if (protocol === P.SNMP && index !== NONE) takeSnmp(bytes, now.data, now.end, index);
      }
      columns.offsets[count] = record.offset;
      columns.captured[count] = record.captured;
      columns.lengths[count] = record.length;
      columns.seconds[count] = record.seconds;
      columns.nanos[count] = record.nanos;
      columns.interfaces[count] = record.from;
      columns.protocols[count] = protocol;
      columns.sources[count] = source;
      columns.targets[count] = target;
      columns.sourcePorts[count] = now.sourcePort;
      columns.targetPorts[count] = now.targetPort;
      columns.flows[count] = index;
      columns.marks[count] = mark;
      totals.bytes += record.length;
      totals.captured += record.captured;
      const sum = protocols.get(protocol) || { name: PROTOCOLS[protocol], packets: 0, bytes: 0 };
      sum.packets += 1;
      sum.bytes += record.length;
      protocols.set(protocol, sum);
      count += 1;
      return true;
    }

    const finished = await records(blob, report, take, { keepGoing, onProgress: (part) => onProgress(packed ? 0.5 + part / 2 : part) });
    if (!finished) return null;
    if (!count) throw new PcapError(issues.length ? 'damaged' : 'empty');
    if (!keepGoing()) return null;
    for (const host of hosts) host.names = hostNamed.get(host.address) || [];
    for (const [index, flow] of flows.entries()) {
      if (flow.ways) {
        for (const [way, state] of flow.ways.entries()) if (state) { while (state.parts.length) pass(index, way, state); settle(index, way, state); }
        match(flow);
      }
      if (!flow.name) flow.name = hosts[flow.b].names[0] || '';
      flow.ways = null;
      flow.asked = flow.answers = null;
    }

    for (const list of [requests, handshakes, logins]) list.sort((a, b) => a.packet - b.packet);

    const capture = {
      blob, packed, count, columns, format: report.format, version: report.version, program: report.program, system: report.system, hardware: report.hardware,
      interfaces: report.interfaces.map(({ link, snap, name, nano }) => ({ link, linkName: LINK_NAMES[link] || `${link}`, snap, name, nano })), hosts, flows, protocols: [...protocols.values()].sort((a, b) => b.packets - a.packets),
      lookups: [...lookups.values()], requests, handshakes, logins, bytes: totals.bytes, captured: totals.captured, first: totals.first, last: totals.last, complete: !full, issues
    };
    review(capture, { totals, report, claims, full, limit, crowded });
    return capture;
  }

  /* ---------- What stands out ---------- */

  function review(capture, { totals, report, claims, full, limit, crowded }) {
    const { issues, flows, hosts, logins } = capture;
    const add = (level, code, count, values) => { if (count) issues.push({ level, code, count, ...(values ? { values } : {}) }); };
    if (full) add('warning', 'limit', limit);
    if (logins.length) add('danger', 'logins', logins.length);
    add('danger', 'keys', report.keys);
    // Only after a word that speaks of one: long parts elsewhere are names of files, or questions about certificates.
    const { hasKey } = window.ToolkitSecretNames;
    const pathOf = (address) => address.split(/[?#]/, 1)[0];
    add('warning', 'key-in-path', capture.requests.filter(({ path }) => hasKey(pathOf(path), false) && hasKey(pathOf(hideSecrets(path)), false)).length);
    const shared = [...claims].filter(([, owners]) => owners.length > 1);
    add('warning', 'arp', shared.length, shared.length ? { address: ipv4(shared[0][0]), owners: shared[0][1].join(', ') } : undefined);

    // One computer knocking at many ports, or at one port of many computers.
    const knocks = new Map();
    let unanswered = 0;
    let refused = 0;
    for (const flow of flows) {
      if (flow.transport !== 6 || !flow.opened || flow.answered) continue;
      if (flow.refused) refused += 1; else if (!flow.packets[1]) unanswered += 1;
      if (!knocks.has(flow.a)) knocks.set(flow.a, { ports: new Map(), targets: new Map() });
      const item = knocks.get(flow.a);
      const push = (map, key, value) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(value); };
      push(item.ports, flow.b, flow.bPort);
      push(item.targets, flow.bPort, flow.b);
    }
    for (const [host, { ports, targets }] of knocks) {
      for (const [target, set] of ports) if (set.size >= 15) add('warning', 'port-scan', set.size, { address: hosts[host].address, target: hosts[target].address });
      for (const [port, set] of targets) if (set.size >= 15) add('warning', 'host-scan', set.size, { address: hosts[host].address, port });
    }
    const scans = issues.filter((issue) => issue.code === 'port-scan' || issue.code === 'host-scan').sort((a, b) => b.count - a.count);
    // The largest first, and no more than ten of them.
    if (scans.length) issues.splice(0, issues.length, ...issues.filter((issue) => !scans.includes(issue)), ...scans.slice(0, 10));
    add('warning', 'telnet', flows.filter((flow) => flow.protocol === P.Telnet && flow.payload[0] + flow.payload[1]).length);
    const old = capture.handshakes.filter((item) => item.number && item.number < 0x0303);
    add('warning', 'old-tls', old.length, old.length ? { version: old[0].version } : undefined);
    if (totals.repeated >= 10 && totals.repeated / totals.segments > 0.02) add('warning', 'repeated', totals.repeated, { share: totals.repeated / totals.segments });
    add('warning', 'refused', refused);
    add('warning', 'unanswered', unanswered);
    add('info', 'reset', flows.filter((flow) => flow.reset && flow.answered).length);
    add('info', 'zero-window', totals.zero);
    const failed = capture.lookups.filter((item) => item.code && item.code !== 'NOERROR');
    add('info', 'dns-failed', failed.length, failed.length ? { name: failed[0].name, answer: failed[0].code } : undefined);
    add('info', 'clear-http', capture.requests.length);
    add('warning', 'dropped', report.dropped);
    add('info', 'short', totals.short);
    add('info', 'fragments', totals.fragments);
    add('info', 'backwards', totals.backwards);
    add('info', 'damaged-packets', totals.damaged);
    for (const [link, count] of totals.unknown) add('info', 'link', count, { link: LINK_NAMES[link] || String(link) });
    if (crowded) add('info', 'crowded', MAX_FLOWS);
    add('info', 'untold', totals.untold);
    const order = { danger: 0, warning: 1, info: 2 };
    issues.sort((a, b) => order[a.level] - order[b.level]);
  }

  /* ---------- Looking at the packets ---------- */

  const timeOf = ({ columns }, index) => columns.seconds[index] * 1000 + columns.nanos[index] / 1e6;

  // 2001:0db8:0:0::1 is 2001:db8::1. The browser knows the rules.
  const canonical = (address) => { try { return new URL(`http://[${address}]/`).hostname.slice(1, -1); } catch { return address; } };
  // The numbers of the packets that fit. text: words that must all fit, each an address, the start of one, a network, a port, a protocol or part of a name.
  function find(capture, { text = '', flow = null, from = null, to = null, marked = false } = {}) {
    const { columns, count, hosts, flows } = capture;
    const tests = text.trim().split(/\s+/).filter(Boolean).slice(0, 20).map((word) => {
      const plain = word.toLowerCase();
      const network = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(plain);
      const port = /^:?(\d{1,5})$/.exec(plain);
      if (port) { const number = Number(port[1]); return (n) => (columns.sourcePorts[n] === number || columns.targetPorts[n] === number) && (columns.flows[n] !== NONE || number > 0); }
      // 192.0.2.10:443 and [2001:db8::1]:443, as the lists show an address with its port.
      const place = /^(?:\[([0-9a-f:.]+)\]|(\d+\.\d+\.\d+\.\d+)):(\d{1,5})$/.exec(plain);
      if (place) {
        const wanted = place[1] ? [place[1], canonical(place[1])] : [place[2]];
        const host = hosts.findIndex(({ address }) => wanted.includes(address));
        const number = Number(place[3]);
        return (n) => host >= 0 && ((columns.sources[n] === host && columns.sourcePorts[n] === number) || (columns.targets[n] === host && columns.targetPorts[n] === number));
      }
      let fits;
      if (network) {
        const bits = Math.min(32, Number(network[5]));
        const mask = bits ? (0xffffffff << (32 - bits)) >>> 0 : 0;
        const base = (network.slice(1, 5).reduce((sum, part) => sum * 256 + Number(part), 0) & mask) >>> 0;
        fits = hosts.map(({ address }) => { const parts = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address); return Boolean(parts) && ((parts.slice(1).reduce((sum, part) => sum * 256 + Number(part), 0) & mask) >>> 0) === base; });
      } else {
        const whole = /^\d+\.\d+\.\d+\.\d+$/.test(plain) || /^[0-9a-f:]*::?[0-9a-f:.]*[0-9a-f]$/.test(plain);
        const full = whole && plain.includes(':') ? canonical(plain) : plain;
        const starts = /^[\d.]+$/.test(plain) || /^[0-9a-f]+:[0-9a-f:]*$/.test(plain);
        fits = hosts.map(({ address, names }) => (whole ? address === plain || address === full : starts && address.startsWith(plain)) || (!starts && !whole && names.some((name) => name.toLowerCase().includes(plain))));
      }
      const protocols = PROTOCOLS.map((name) => name.toLowerCase() === plain);
      const transport = { tcp: 6, udp: 17 }[plain];
      const named = flows.map((item) => (transport ? item.transport === transport : item.name !== '' && item.name.toLowerCase().includes(plain)));
      return (n) => protocols[columns.protocols[n]] || fits[columns.sources[n]] || fits[columns.targets[n]] || (columns.flows[n] !== NONE && named[columns.flows[n]]);
    });
    const found = new Uint32Array(count);
    let size = 0;
    for (let n = 0; n < count; n += 1) {
      if (flow !== null && columns.flows[n] !== flow) continue;
      if (marked && !(columns.marks[n] & (REPEATED | RESET))) continue;
      if (from !== null || to !== null) { const time = timeOf(capture, n); if (!(time >= (from ?? -Infinity) && time < (to ?? Infinity))) continue; }
      if (tests.every((test) => test(n))) { found[size] = n; size += 1; }
    }
    return found.slice(0, size);
  }

  const summary = (capture, index) => {
    const { columns, hosts } = capture;
    const host = (number) => (number === NONE ? '' : hosts[number].address);
    const time = timeOf(capture, index);
    return {
      number: index + 1, time: Number.isNaN(time) ? null : time, seconds: columns.seconds[index], nanos: columns.nanos[index], source: host(columns.sources[index]), target: host(columns.targets[index]), sourcePort: columns.sourcePorts[index], targetPort: columns.targetPorts[index],
      protocol: PROTOCOLS[columns.protocols[index]], length: columns.lengths[index], captured: columns.captured[index], flow: columns.flows[index] === NONE ? null : columns.flows[index],
      repeated: Boolean(columns.marks[index] & REPEATED), short: Boolean(columns.marks[index] & SHORT), reset: Boolean(columns.marks[index] & RESET)
    };
  };
  const bytesOf = async (capture, index) => new Uint8Array(await capture.blob.slice(capture.columns.offsets[index], capture.columns.offsets[index] + capture.columns.captured[index]).arrayBuffer());

  // One packet with its bytes and the headers in it, from the outside in.
  async function packet(capture, index) {
    const bytes = await bytesOf(capture, index);
    const layers = [];
    const found = decode(bytes, capture.interfaces[capture.columns.interfaces[index]].link, layers);
    now.layers = null;
    const { data, end } = found;
    const isDns = ['DNS', 'mDNS', 'LLMNR'].includes(PROTOCOLS[found.protocol]) && found.transport === 17 ? dns(bytes, data, end) : null;
    if (isDns) layers.push({ name: 'dns', from: data, to: end, fields: [['answer', isDns.answer], ...isDns.questions.map((item) => ['question', `${item.name} ${DNS_TYPES[item.type] || item.type}`]), ...isDns.answers.map((item) => ['record', `${item.name} ${DNS_TYPES[item.type] || item.type}${item.value ? ` ${item.value}` : ''}`])] });
    return { ...summary(capture, index), bytes, layers, dataFrom: data, dataTo: data ? Math.max(data, end) : 0 };
  }

  // Packets and bytes over time in equal steps, the last holding the last packet.
  const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 3e4, 6e4, 12e4, 3e5, 6e5, 18e5, 36e5, 72e5, 216e5, 432e5, 864e5, 6048e5, 2592e6, 31536e6, 31536e7];
  function timeline(capture, found, most = 96) {
    let first = Infinity;
    let last = -Infinity;
    for (const n of found) { const time = timeOf(capture, n); if (time < first) first = time; if (time > last) last = time; }
    if (!(last >= first)) return null;
    const step = STEPS.find((size) => Math.floor(last / size) - Math.floor(first / size) < most) || Math.ceil((last - first + 1) / (most - 1));
    const from = Math.floor(first / step) * step;
    const bins = Array.from({ length: Math.floor((last - from) / step) + 1 }, () => ({ packets: 0, bytes: 0, marked: 0 }));
    for (const n of found) {
      const time = timeOf(capture, n);
      if (Number.isNaN(time)) continue;
      const bin = bins[Math.floor((time - from) / step)];
      bin.packets += 1;
      bin.bytes += capture.columns.lengths[n];
      if (capture.columns.marks[n] & (REPEATED | RESET)) bin.marked += 1;
    }
    return { from, step, bins };
  }

  /* ---------- Putting a conversation together ---------- */

  /* Both sides in the order they spoke: parts of { from: 0 or 1, packet,
     bytes } and { from, missing } for data the capture does not hold. */
  async function follow(capture, index, { limit = 1024 * 1024, keepGoing = () => true } = {}) {
    const flow = capture.flows[index];
    const parts = [];
    let size = 0;
    let cut = false;
    const ways = [{ at: null, waiting: [] }, { at: null, waiting: [] }];
    const put = (from, packetIndex, bytes) => {
      if (!bytes.length || cut) return;
      const part = bytes.subarray(0, limit - size);
      if (part.length < bytes.length) cut = true;
      size += part.length;
      if (part.length) parts.push({ from, packet: packetIndex, bytes: part.slice() });
    };
    const drain = (from, force) => {
      const way = ways[from];
      for (;;) {
        way.waiting.sort((a, b) => ((a.at - b.at) | 0) || a.packet - b.packet);
        const next = way.waiting[0];
        if (!next) return;
        const gap = (next.at - way.at) | 0;
        if (gap > 0) { if (!force || cut) return; parts.push({ from, missing: gap }); way.at = next.at; continue; }
        way.waiting.shift();
        const rest = next.length + gap;
        if (rest <= 0) continue;
        const fresh = next.bytes.subarray(-gap);
        put(from, next.packet, fresh);
        // The packet was longer than what was captured of it.
        if (fresh.length < rest && !cut) parts.push({ from, missing: rest - fresh.length });
        way.at = (next.at + next.length) >>> 0;
      }
    };
    let waiting = 0;
    for (let n = flow.first; n < capture.count && !cut; n += 1) {
      if (capture.columns.flows[n] !== index) continue;
      const bytes = await bytesOf(capture, n);
      if (!keepGoing()) return null;
      const found = decode(bytes, capture.interfaces[capture.columns.interfaces[n]].link);
      const host = capture.hosts[flow.a].address;
      const from = capture.hosts[capture.columns.sources[n]].address === host && found.sourcePort === flow.aPort ? 0 : 1;
      const data = bytes.slice(found.data, Math.max(found.data, Math.min(found.end, found.data + found.length)));
      if (flow.transport !== 6) { put(from, n, data); if (data.length < found.length && !cut) parts.push({ from, missing: found.length - data.length }); continue; }
      const way = ways[from];
      const start = (found.sequence + (found.flags & 2 ? 1 : 0)) >>> 0;
      if (way.at === null) way.at = start;
      if (!found.length || found.flags & 4) continue;
      way.waiting.push({ at: start, packet: n, bytes: data, length: found.length });
      waiting = way.waiting.length;
      drain(from, waiting > 256);
    }
    drain(0, true);
    drain(1, true);
    return { parts, cut };
  }

  /* ---------- Writing packets ---------- */

  // The chosen packets as a capture other programs read: pcap, or pcapng when they come from links of different kinds.
  function extract(capture, found) {
    const { columns, interfaces, blob } = capture;
    const used = [...new Set(Array.from(found, (n) => columns.interfaces[n]))];
    const links = new Set(used.map((n) => interfaces[n].link));
    const nano = used.some((n) => interfaces[n].nano);
    const parts = [];
    let headers = null;
    let room = 0;
    // Headers go into large shared buffers; the packets are parts of the file.
    const header = (size) => { if (!headers || room + size > headers.length) { headers = new Uint8Array(65536); room = 0; } const from = room; room += size; return [new DataView(headers.buffer, from, size), headers.subarray(from, room)]; };
    const data = (n) => blob.slice(columns.offsets[n], columns.offsets[n] + columns.captured[n]);
    const timeless = Array.prototype.some.call(found, (n) => Number.isNaN(columns.seconds[n]) || columns.seconds[n] > 0xffffffff || columns.seconds[n] < 0);
    if (links.size <= 1 && !timeless) {
      const [view, bytes] = header(24);
      [[0, nano ? 0xa1b23c4d : 0xa1b2c3d4]].forEach(([at, value]) => view.setUint32(at, value, true));
      view.setUint16(4, 2, true);
      view.setUint16(6, 4, true);
      view.setUint32(16, Math.max(262144, ...used.map((n) => interfaces[n].snap)), true);
      view.setUint32(20, [...links][0] ?? interfaces[0]?.link ?? 1, true);
      parts.push(bytes);
      for (const n of found) {
        const [fields, record] = header(16);
        fields.setUint32(0, columns.seconds[n], true);
        fields.setUint32(4, nano ? columns.nanos[n] : Math.floor(columns.nanos[n] / 1000), true);
        fields.setUint32(8, columns.captured[n], true);
        fields.setUint32(12, columns.lengths[n], true);
        parts.push(record, data(n));
      }
      return { blob: new Blob(parts, { type: 'application/vnd.tcpdump.pcap' }), extension: 'pcap' };
    }
    const [section, sectionBytes] = header(28);
    section.setUint32(0, 0x0a0d0d0a, true); section.setUint32(4, 28, true); section.setUint32(8, 0x1a2b3c4d, true); section.setUint16(12, 1, true); section.setBigInt64(16, -1n, true); section.setUint32(24, 28, true);
    parts.push(sectionBytes);
    /* Times are 64-bit counts. Nanoseconds reach the year 2554; a damaged or odd time beyond
       it needs a coarser unit, and one before 1970 a start of its own. */
    let earliest = 0;
    let latest = 0;
    for (const n of found) { const seconds = columns.seconds[n]; if (seconds < earliest) earliest = seconds; if (seconds > latest) latest = seconds; }
    const stampOf = (n, digits) => (Number.isNaN(columns.seconds[n]) ? 0n : BigInt(columns.seconds[n] - earliest) * BigInt(10 ** digits) + BigInt(Math.floor(columns.nanos[n] / 10 ** (9 - digits))));
    const digits = latest - earliest < 1.8e10 ? 9 : [6, 3].find((count) => found.every((n) => stampOf(n, count) < 2n ** 64n)) ?? 0;
    for (const n of used) {
      const [view, bytes] = header(44);
      view.setUint32(0, 1, true); view.setUint32(4, 44, true); view.setUint16(8, interfaces[n].link, true); view.setUint32(12, interfaces[n].snap, true);
      view.setUint16(16, 9, true); view.setUint16(18, 1, true); view.setUint8(20, digits);
      view.setUint16(24, 14, true); view.setUint16(26, 8, true); view.setBigInt64(28, BigInt(earliest), true); view.setUint32(40, 44, true);
      parts.push(bytes);
    }
    for (const n of found) {
      const size = columns.captured[n];
      const padding = (4 - (size % 4)) % 4;
      const total = 32 + size + padding;
      const [view, bytes] = header(28);
      const [tail, tailBytes] = header(padding + 4);
      const stamp = BigInt.asUintN(64, stampOf(n, digits));
      view.setUint32(0, 6, true); view.setUint32(4, total, true); view.setUint32(8, used.indexOf(columns.interfaces[n]), true); view.setUint32(12, Number(stamp >> 32n), true); view.setUint32(16, Number(stamp & 0xffffffffn), true);
      view.setUint32(20, size, true); view.setUint32(24, columns.lengths[n], true); tail.setUint32(padding, total, true);
      parts.push(bytes, data(n), tailBytes);
    }
    return { blob: new Blob(parts, { type: 'application/x-pcapng' }), extension: 'pcapng' };
  }

  window.ToolkitPcap = Object.freeze({ open, find, summary, packet, timeline, follow, extract, hideSecrets, PcapError, PROTOCOLS, MAX_PACKETS });
}());
