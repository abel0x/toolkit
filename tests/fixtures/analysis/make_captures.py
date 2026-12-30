#!/usr/bin/env python3
"""Make the network captures tests/analysis-vectors.mjs reads, and
captures.json: what tshark, a program with no part in this project, finds in
them.

    python3 tests/fixtures/analysis/make_captures.py
    python3 tests/fixtures/analysis/make_captures.py layers   (layers.json, from the captures already there)
    python3 tests/fixtures/analysis/make_captures.py only NAME...   (just these real- and made- captures, the others stay)

Needs Linux with user namespaces, tcpdump, tshark, editcap, dnsmasq, openssl,
curl, iproute2, net-snmp and Python's scapy, ldap3, redis and paho-mqtt. The traffic is real, between programs in
two network namespaces of their own that reach nothing outside, or written by
scapy. The captures stay in the repository: every run gives other ones.
"""
import base64
import ftplib
import gzip
import http.server
import imaplib
import json
import os
import poplib
import shutil
import smtplib
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'captures')
SERVER = '10.9.0.1'
CLIENT = '10.9.0.2'
# Made up, and joined here so that no scanner takes it for a real one.
SECRET = 'hunter' + '2-capture'
socket.setdefaulttimeout(8)


def sh(command, **options):
    return subprocess.run(command, shell=True, check=True, capture_output=True, text=True, **options).stdout


# ---------- The side that answers, in its own namespace ----------

class Web(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def answer(self, status, body=b'', kind='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith('/missing'):
            self.answer(404, b'no such page')
        elif self.path == '/big':
            self.answer(200, bytes(n * 7 % 251 for n in range(24000)), 'application/octet-stream')
        else:
            self.answer(200, b'hello from ' + self.path.encode())

    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.answer(201, b'made')


def talk(script):
    """A server that sends a greeting and answers each line by script(line)."""
    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            greeting, reply = script()
            self.wfile.write(greeting)
            for line in self.rfile:
                answer = reply(line.decode().strip())
                self.wfile.write(answer)
                if line.upper().startswith((b'QUIT', b'A3 LOGOUT')) or b'LOGOUT' in line.upper():
                    return
    return Handler


def ftp():
    def reply(line):
        word = line.split(' ')[0].upper()
        return {'USER': b'331 Password please\r\n', 'PASS': b'230 Welcome\r\n', 'QUIT': b'221 Bye\r\n', 'PWD': b'257 "/"\r\n'}.get(word, b'502 No\r\n')
    return b'220 Test FTP server ready\r\n', reply


def smtp():
    def reply(line):
        word = line.split(' ')[0].upper()
        if word == 'EHLO':
            return b'250-mail.example\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 1000000\r\n'
        if line.upper().startswith('AUTH LOGIN'):
            return b'334 UGFzc3dvcmQ6\r\n'
        if word == 'AUTH' or len(line) > 8 and ' ' not in line:
            return b'235 Yes\r\n'
        return b'221 Bye\r\n' if word == 'QUIT' else b'250 OK\r\n'
    return b'220 mail.example ESMTP Test\r\n', reply


def pop3():
    def reply(line):
        return b'+OK\r\n'
    return b'+OK POP3 server ready\r\n', reply


def imap():
    def reply(line):
        tag, word = (line.split(' ') + [''])[:2]
        extra = b'* CAPABILITY IMAP4rev1\r\n' if word.upper() == 'CAPABILITY' else b'* BYE\r\n' if word.upper() == 'LOGOUT' else b''
        return extra + tag.encode() + b' OK done\r\n'
    return b'* OK IMAP4rev1 server ready\r\n', reply


def irc():
    def reply(line):
        return b':irc.example 001 mira :Welcome\r\n' if line.upper().startswith('USER ') else b'AUTHENTICATE +\r\n' if line.upper() == 'AUTHENTICATE PLAIN' else b''
    return b':irc.example NOTICE * :Looking up your name\r\n', reply


def packets(answer):
    """A server that gives answer(data) to whatever arrives at once."""
    class Handler(socketserver.BaseRequestHandler):
        def handle(self):
            while data := self.request.recv(65536):
                self.request.sendall(answer(data))
    return Handler


def ldap(data):
    # BindResponse: success, for the number of the message; nothing for "unbind".
    data = data[2 + (data[1] & 0x7f if data[1] & 0x80 else 0):]
    return b'\x30\x0c\x02\x01' + data[2:3] + b'\x61\x07\x0a\x01\x00\x04\x00\x04\x00' if data[3] == 0x60 else b''


def redis(data):
    return b'%1\r\n$5\r\nproto\r\n:3\r\n' if b'HELLO' in data else b'+OK\r\n' * max(1, data.count(b'*'))


def mqtt(data):
    return (b'\x20\x03\0\0\0' if data[8] == 5 else b'\x20\x02\0\0') if data[0] == 0x10 else b''


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def serve(work):
    for port, handler in [(80, Web), (21, talk(ftp)), (25, talk(smtp)), (110, talk(pop3)), (143, talk(imap)), (3128, Web), (389, packets(ldap)), (6379, packets(redis)), (1883, packets(mqtt)), (6667, talk(irc))]:
        threading.Thread(target=Server((SERVER, port), handler).serve_forever, daemon=True).start()
    six = type('Six', (Server,), {'address_family': socket.AF_INET6})
    threading.Thread(target=six(('fd09::1', 80), Web).serve_forever, daemon=True).start()
    subprocess.Popen(['dnsmasq', '--no-daemon', '--no-resolv', '--no-hosts', '--conf-file=/dev/null', '--user=root', '--group=root', f'--listen-address={SERVER}', '--bind-interfaces', f'--address=/shop.example/{SERVER}', '--address=/shop.example/fd09::1',
                      '--cname=www.shop.example,shop.example', '--host-record=shop.example,10.9.0.1', '--mx-host=shop.example,mail.shop.example,10', '--txt-record=shop.example,v=spf1 -all', '--local=/example/', '--pid-file='], stdout=subprocess.DEVNULL, stderr=open(f'{work}/dnsmasq.txt', 'w'))
    sh(f'openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout {work}/key.pem -out {work}/cert.pem -days 2 -subj /CN=shop.example')
    for port, extra in ((443, []), (8443, ['-tls1_2']), (9443, ['-tls1', '-cipher', 'ALL:@SECLEVEL=0'])):
        subprocess.Popen(['openssl', 's_server', '-accept', f'{SERVER}:{port}', '-key', f'{work}/key.pem', '-cert', f'{work}/cert.pem', '-quiet', '-www', '-alpn', 'http/1.1', *extra], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
    open(f'{work}/ready', 'w').close()
    time.sleep(600)


# ---------- The side that asks ----------

def ask(name, qtype, port=5300):
    from scapy.layers.dns import DNS, DNSQR
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(1)
        sock.sendto(bytes(DNS(id=port, rd=1, qd=DNSQR(qname=name, qtype=qtype))), (SERVER, 53))
        try:
            sock.recv(4096)
        except OSError:
            pass


def traffic_dns(work):
    for name, qtype in [('shop.example', 'A'), ('www.shop.example', 'A'), ('shop.example', 'AAAA'), ('shop.example', 'MX'), ('shop.example', 'TXT'), ('nobody.example', 'A'), ('SHOP.example', 'A')]:
        ask(name, qtype)
    # The same over TCP.
    from scapy.layers.dns import DNS, DNSQR
    question = bytes(DNS(id=9, rd=1, qd=DNSQR(qname='shop.example')))
    with socket.create_connection((SERVER, 53)) as sock:
        sock.sendall(len(question).to_bytes(2, 'big'))
        time.sleep(0.05)
        sock.sendall(question)
        sock.recv(4096)


def get(url, **options):
    request = urllib.request.Request(url, **options)
    try:
        return urllib.request.urlopen(request, timeout=20).read()
    except urllib.error.HTTPError as error:
        return error.read()


def traffic_web(work):
    get(f'http://{SERVER}/start?lang=tr', headers={'Host': 'shop.example'})
    get(f'http://{SERVER}/missing/page')
    get(f'http://{SERVER}/admin', headers={'Host': 'shop.example', 'Authorization': 'Basic ' + base64.b64encode(f'mira:{SECRET}'.encode()).decode()})
    get(f'http://{SERVER}/login', data=f'user=mira&password={SECRET}'.encode(), headers={'Host': 'shop.example'})
    get('http://[fd09::1]/six')
    # Several requests in one connection, and one whose headers fill many packets.
    sh(f'curl -s http://{SERVER}/one http://{SERVER}/two http://{SERVER}/missing/three -H "Host: shop.example" -o /dev/null -o /dev/null -o /dev/null')
    sh(f'curl -s http://{SERVER}/long -H "Host: long.example" -H "X-Long: {"a" * 5000}" -H "Authorization: Basic {base64.b64encode(("late:" + SECRET).encode()).decode()}" -o /dev/null')
    sh(f'curl -s http://{SERVER}/big -o /dev/null')


def traffic_tls(work):
    for args in ('--tls13-ciphers TLS_AES_128_GCM_SHA256 https://shop.example/', 'https://shop.example:8443/', '--http1.1 https://other.example/', f'https://{SERVER}/'):
        sh(f'curl -sk -m 8 --resolve shop.example:443:{SERVER} --resolve shop.example:8443:{SERVER} --resolve other.example:443:{SERVER} {args} -o /dev/null', env={**os.environ, 'SSLKEYLOGFILE': f'{work}/keys.txt'})
    subprocess.run(['openssl', 's_client', '-connect', f'{SERVER}:9443', '-tls1', '-cipher', 'ALL:@SECLEVEL=0', '-servername', 'old.example'], input=b'', capture_output=True)


def traffic_mail(work):
    with ftplib.FTP(SERVER) as client:
        client.login('mira', SECRET)
        client.pwd()
    with smtplib.SMTP(SERVER) as client:
        client.ehlo('here')
        client.login('mira@example', SECRET)
    client = poplib.POP3(SERVER)
    client.user('mira')
    client.pass_(SECRET)
    client.quit()
    client = imaplib.IMAP4(SERVER)
    client.login('mira', SECRET)
    client.logout()


def traffic_signins(work):
    import ldap3
    import paho.mqtt.client as paho
    import redis as store
    login = json.dumps({'email': 'mira@json.example', 'password': SECRET}).encode()
    get(f'http://{SERVER}/api/login', data=login, headers={'Content-Type': 'application/json'})
    get(f'http://{SERVER}/api/login', data=json.dumps({'user': 'nobody', 'password': ''}).encode(), headers={'Content-Type': 'application/json'})
    get(f'http://{SERVER}/api', headers={'Authorization': 'Bearer ' + 'made-up-' * 4})
    sh(f'curl -s -F user=mira-parts -F "password={SECRET}" -F "file=@{work}/ready" http://{SERVER}/upload -o /dev/null')
    sh(f'curl -s -x http://{SERVER}:3128 -U mira-proxy:{SECRET} http://shop.example/through -o /dev/null')
    server = ldap3.Server(SERVER, get_info=ldap3.NONE)
    for options in ({'user': 'cn=mira,dc=example', 'password': SECRET}, {'user': 'cn=long,dc=' + 'x' * 300, 'password': SECRET}, {}, {'authentication': ldap3.SASL, 'sasl_mechanism': 'PLAIN', 'sasl_credentials': (None, 'mira-sasl', SECRET)}):
        client = ldap3.Connection(server, **options)
        client.bind()
        client.unbind()
    for options in ({'password': SECRET}, {'username': 'mira', 'password': SECRET}, {'username': 'mira-three', 'password': SECRET, 'protocol': 3}, {}):
        client = store.Redis(SERVER, **options)
        try:
            client.set('AUTH', 'x')
        except store.RedisError:
            pass
        client.close()
    for version, user, will in ((paho.MQTTv311, 'mira', False), (paho.MQTTv31, 'mira-old', True), (paho.MQTTv5, 'mira-five', True), (paho.MQTTv311, None, False)):
        client = paho.Client(paho.CallbackAPIVersion.VERSION2, client_id='sensor', protocol=version)
        if user:
            client.username_pw_set(user, SECRET)
        if will:
            client.will_set('state', 'gone')
        client.connect(SERVER)
        for _ in range(3):
            client.loop(0.1)
        client.disconnect()
    for options in ('-v 1 -c ' + SECRET, '-v 2c -c ' + SECRET, f'-v 3 -l authNoPriv -u mira -a SHA -A {SECRET}'):
        subprocess.run(f'snmpget -r 0 -t 0.3 {options} {SERVER} 1.3.6.1.2.1.1.1.0', shell=True, capture_output=True)
    for lines in ([f'PASS {SECRET}', 'NICK mira', 'USER mira 0 * :Mira'], ['NICK mira-late', 'USER mira 0 * :Mira', f'PRIVMSG NickServ :IDENTIFY {SECRET}', 'PRIVMSG #a :PASS the salt'], ['NICK nobody', 'USER nobody 0 * :x', 'PRIVMSG #a :my PASS word']):
        with socket.create_connection((SERVER, 6667)) as sock:
            for line in lines:
                sock.sendall(line.encode() + b'\r\n')
                time.sleep(0.03)


def traffic_lossy(work):
    sh('tc qdisc add dev c0 root netem loss 4% delay 2ms 1ms reorder 20% 50%')
    sh('nsenter -t $(cat %s/server.pid) -n tc qdisc add dev s0 root netem loss 4%% delay 2ms 1ms reorder 20%% 50%%' % work)
    for _ in range(2):
        get(f'http://{SERVER}/big', headers={'Host': 'shop.example'})
    get(f'http://{SERVER}/login', data=b'user=mira&password=' + SECRET.encode() + b'&more=' + b'x' * 3000)


def traffic_scan(work):
    for port in list(range(1000, 1030)):
        with socket.socket() as sock:
            sock.settimeout(0.2)
            sock.connect_ex((SERVER, port))
    # Nobody has this address: the calls go unanswered.
    sh('ip neigh add 10.9.0.77 lladdr 02:00:00:00:00:77 dev c0')
    for port in (80, 443):
        with socket.socket() as sock:
            sock.settimeout(1.3)
            sock.connect_ex(('10.9.0.77', port))


def record(name, work, action, interface='c0', extra=()):
    if os.environ.get('ONLY') and f'{name}.pcap' not in os.environ['ONLY'].split():
        return None
    target = f'{work}/{name}.pcap'
    dump = subprocess.Popen(['tcpdump', '-i', interface, '-U', '-B', '8192', '-w', target, *extra], stderr=subprocess.PIPE)
    dump.stderr.readline()
    time.sleep(0.5)
    action(work)
    time.sleep(0.7)
    dump.terminate()
    dump.wait()
    return target


def inside(work):
    sh('ip link set lo up')
    server = subprocess.Popen(['unshare', '-n', '--fork', '--kill-child', '--pid', sys.executable, __file__, 'server', work])
    with open(f'{work}/server.pid', 'w') as handle:
        handle.write(str(server.pid))
    time.sleep(0.5)
    sh(f'ip link add c0 address 02:00:00:00:00:02 type veth peer name s0 address 02:00:00:00:00:01 && ip link set s0 netns {server.pid}')
    sh(f'ip addr add {CLIENT}/24 dev c0 && ip -6 addr add fd09::2/64 dev c0 nodad && ip link set c0 up && ip route add default via {SERVER}; true')
    sh(f'nsenter -t {server.pid} -n sh -c "ip link set lo up; ip addr add {SERVER}/24 dev s0; ip -6 addr add fd09::1/64 dev s0 nodad; ip link set s0 up"')
    # Whole segments, as they travel on a cable.
    sh(f'ethtool -K c0 tso off gso off gro off 2>/dev/null; nsenter -t {server.pid} -n ethtool -K s0 tso off gso off gro off 2>/dev/null; true')
    open(f'{work}/up', 'w').close()
    while not os.path.exists(f'{work}/ready'):
        time.sleep(0.1)
    time.sleep(1)
    try:
        record('real-dns', work, traffic_dns)
        record('real-web', work, traffic_web)
        record('real-tls', work, traffic_tls)
        record('real-mail', work, traffic_mail)
        record('real-scan', work, traffic_scan)
        record('real-any', work, traffic_dns, 'any')
        record('real-short', work, traffic_web, extra=('-s', '96'))
        record('real-signins', work, traffic_signins)
        record('real-lossy', work, traffic_lossy)
    finally:
        server.terminate()


# ---------- Packets written by scapy ----------

def crafted(work):
    from scapy.all import (ARP, BOOTP, DHCP, DNS, DNSQR, DNSRR, GRE, ICMP, IP, IPv6, IPv6ExtHdrDestOpt, IPv6ExtHdrFragment, IPv6ExtHdrHopByHop, LLC, SNAP, STP, TCP, UDP, Dot1AD, Dot1Q, Dot3, Ether, PPP, PPPoE,
                           ICMPv6EchoRequest, ICMPv6ND_NS, RadioTap, Dot11, Dot11QoS, Dot11Beacon, Dot11Elt, Raw, fragment, fragment6, wrpcap)
    from scapy.contrib.mpls import MPLS
    from scapy.layers.vxlan import VXLAN
    start = 1767225600.123456
    a, b = '192.0.2.10', '198.51.100.20'
    ether = Ether(src='02:00:00:00:00:0a', dst='02:00:00:00:00:0b')
    udp = UDP(sport=40000, dport=53) / DNS(id=1, rd=1, qd=DNSQR(qname='deep.example'))
    tcp = TCP(sport=40001, dport=80, seq=1000, ack=1, flags='PA') / b'GET /inside HTTP/1.1\r\nHost: inner.example\r\n\r\n'

    def save(name, packets, linktype=None):
        if linktype is None:
            for number, packet in enumerate(packets):
                packet.time = start + number * 0.25
            wrpcap(f'{work}/{name}.pcap', packets)
            return
        with open(f'{work}/{name}.pcap', 'wb') as handle:
            handle.write(struct.pack('<IHHiIII', 0xa1b2c3d4, 2, 4, 0, 0, 262144, linktype))
            for number, packet in enumerate(packets):
                data = bytes(packet)
                handle.write(struct.pack('<IIII', int(start), number * 1000, len(data), len(data)) + data)

    # One flow for each kind of wrapping, told apart by its last number.
    def ip(n):
        return IP(src=f'192.0.2.{n}', dst=b)

    save('made-layers', [
        ether / ip(1) / udp, ether / Dot1Q(vlan=7, prio=3) / ip(2) / udp, ether / Dot1AD(vlan=100) / Dot1Q(vlan=200) / ip(3) / tcp, ether / MPLS(label=16, s=0) / MPLS(label=17, s=1) / ip(4) / tcp,
        ether / PPPoE(sessionid=5) / PPP(proto=0x21) / ip(5) / udp, ether / PPPoE(sessionid=5) / PPP(proto=0x57) / IPv6(src='2001:db8::6', dst='2001:db8::1') / udp,
        ether / IP(src=a, dst=b) / GRE() / ip(7) / tcp, ether / IP(src=a, dst=b) / GRE(chksum_present=1, key_present=1, seqnum_present=1, key=5, seqence_number=2) / ip(8) / udp, ether / IP(src=a, dst=b) / ip(9) / tcp, ether / IP(src=a, dst=b, proto=41) / IPv6(src='2001:db8::10', dst='2001:db8::1') / tcp,
        ether / IPv6(src='2001:db8::11', dst='2001:db8::1') / IPv6ExtHdrHopByHop() / IPv6ExtHdrDestOpt() / udp, ether / IP(src='192.0.2.12', dst=b, options=[b'\x01\x01\x01\x00']) / tcp,
        ether / ip(13) / ICMP(id=5, seq=1) / b'ping', ether / IPv6(src='fe80::1', dst='ff02::1:ff00:2') / ICMPv6ND_NS(tgt='fe80::2'), ether / IPv6(src='2001:0:0:1::1', dst='1:0:0:2:0:0:0:3') / ICMPv6EchoRequest(),
        ether / ARP(op=1, hwsrc='02:00:00:00:00:0a', psrc=a, pdst='192.0.2.1'), ether / ARP(op=2, hwsrc='02:00:00:00:00:0b', psrc='192.0.2.1', hwdst='02:00:00:00:00:0a', pdst=a), ether / ARP(op=2, hwsrc='02:00:00:00:00:66', psrc='192.0.2.1', hwdst='02:00:00:00:00:0a', pdst=a),
        Dot3(src='02:00:00:00:00:0a', dst='01:80:c2:00:00:00') / LLC() / STP(), Dot3(src='02:00:00:00:00:0a', dst='02:00:00:00:00:0b') / LLC(dsap=0xaa, ssap=0xaa, ctrl=3) / SNAP(code=0x800) / ip(14) / udp,
        ether / ip(15) / UDP(sport=123, dport=123) / (b'\x23' + b'\0' * 47), ether / IP(src=a, dst=b, proto=132) / (b'\0' * 12), ether / IP(src=a, dst=b, proto=50) / (b'\0' * 20), ether / IP(src=a, dst=b, proto=89) / (b'\2\1' + b'\0' * 22),
        ether / IP(src='192.0.2.16', dst=b) / TCP(sport=1, dport=2, flags='S', options=[('MSS', 1460), ('WScale', 7)])
    ])
    save('made-fragments', [ether / part for part in fragment(ip(20) / UDP(sport=5000, dport=53) / DNS(qd=DNSQR(qname='x.example'), ar=DNSRR(rrname='x', rdata='1.2.3.4')) / Raw(b'z' * 3000), 1000)]
         + [ether / part for part in fragment6(IPv6(src='2001:db8::21', dst='2001:db8::1') / IPv6ExtHdrFragment() / UDP(sport=5001, dport=5002) / Raw(b'y' * 3000), 1280)])
    dhcp = (BOOTP(chaddr=b'\x02\0\0\0\0\x0a', xid=9), [('message-type', 'request'), ('requested_addr', '192.0.2.30'), ('hostname', b'miras-laptop'), 'end'])
    names = DNS(id=3, qr=1, aa=1, qd=DNSQR(qname='alias.example'), an=[DNSRR(rrname='alias.example', type='CNAME', rdata='real.example'), DNSRR(rrname='real.example', type='A', rdata='192.0.2.31'), DNSRR(rrname='real.example', type='A', rdata='192.0.2.32')])
    save('made-names', [
        ether / IP(src='0.0.0.0', dst='255.255.255.255') / UDP(sport=68, dport=67) / dhcp[0] / DHCP(options=dhcp[1]), ether / IP(src=b, dst='192.0.2.30') / UDP(sport=53, dport=4000) / names,
        ether / IP(src='192.0.2.30', dst='224.0.0.251') / UDP(sport=5353, dport=5353) / DNS(id=0, qr=1, qd=[], an=[DNSRR(rrname='printer.local', type='A', rdata='192.0.2.33')]), ether / IP(src='192.0.2.30', dst='224.0.0.252') / UDP(sport=4001, dport=5355) / DNS(qd=DNSQR(qname='nas')),
        ether / IP(src=b, dst='192.0.2.30') / UDP(sport=53, dport=4002) / DNS(id=4, qr=1, rcode=2, qd=DNSQR(qname='broken.example', qtype='AAAA')), ether / IP(src='192.0.2.30', dst='192.0.2.31') / TCP(sport=4003, dport=8080, flags='S'),
        ether / IP(src='192.0.2.30', dst=b) / UDP(sport=4004, dport=443) / (b'\xc3\0\0\0\1\x08' + b'q' * 1200), ether / IP(src='192.0.2.30', dst=b) / UDP(sport=51820, dport=51820) / (b'\1\0\0\0' + b'w' * 144)
    ])
    wifi = Dot11(type=2, subtype=0, FCfield=1, addr1='02:00:00:00:00:01', addr2='02:00:00:00:00:02', addr3='02:00:00:00:00:03')
    snap = LLC(dsap=0xaa, ssap=0xaa, ctrl=3) / SNAP(code=0x800)
    quality = Dot11(type=2, subtype=8, FCfield=2, addr1='02:00:00:00:00:01', addr2='02:00:00:00:00:02', addr3='02:00:00:00:00:03') / Dot11QoS()
    bridge = Dot11(type=2, subtype=0, FCfield=3, addr1='02:00:00:00:00:01', addr2='02:00:00:00:00:02', addr3='02:00:00:00:00:03', addr4='02:00:00:00:00:04')
    beacon = Dot11(type=0, subtype=8, addr1='ff:ff:ff:ff:ff:ff', addr2='02:00:00:00:00:02', addr3='02:00:00:00:00:02') / Dot11Beacon() / Dot11Elt(ID=0, info=b'net')
    locked = Dot11(type=2, subtype=0, FCfield=0x41, addr1='02:00:00:00:00:01', addr2='02:00:00:00:00:02', addr3='02:00:00:00:00:03') / Raw(b'\0' * 60)
    frames = [wifi / snap / ip(40) / udp, quality / snap / ip(41) / tcp, bridge / snap / ip(42) / udp, beacon, locked]
    save('made-wifi', frames)
    save('made-radiotap', [RadioTap() / frame for frame in frames] + [RadioTap(present='TSFT+Flags+Rate', mac_timestamp=5, Flags=0, Rate=2) / frames[0]])
    inner = [ip(50) / udp, IPv6(src='2001:db8::51', dst='2001:db8::1') / tcp]
    save('made-raw', inner, linktype=101)
    save('made-null', [Raw(b'\2\0\0\0') / inner[0], Raw(b'\x1e\0\0\0') / inner[1]], linktype=0)
    save('made-loop', [Raw(b'\0\0\0\2') / inner[0], Raw(b'\0\0\0\x18') / inner[1]], linktype=108)
    save('made-ppp', [PPP(proto=0x21) / inner[0], Raw(b'\xff\3') / PPP(proto=0x57) / inner[1]], linktype=9)
    save('made-usb', [Raw(bytes(range(80)))], linktype=220)
    # Whole Ethernet packets inside UDP, as virtual networks send them: also one inside the other, and what only looks like it.
    def tunnel(n, inner, port=4789, **options):
        return ether / IP(src=a, dst=b) / UDP(sport=50000 + n % 100, dport=port) / VXLAN(vni=n, flags=8, **options) / inner
    save('made-vxlan', [
        tunnel(42, ether / ip(70) / udp), tunnel(16777215, ether / ip(71) / tcp), tunnel(3, ether / Dot1Q(vlan=7) / IPv6(src='2001:db8::72', dst='2001:db8::1') / udp), tunnel(4, ether / ARP(op=1, hwsrc='02:00:00:00:00:0a', psrc='192.0.2.73', pdst='192.0.2.1')),
        tunnel(5, ether / IP(src='192.0.2.74', dst=b) / UDP(sport=50001, dport=4789) / VXLAN(vni=6, flags=8) / ether / ip(75) / udp), tunnel(7, ether / ip(76) / ICMP(id=5, seq=1) / b'ping'),
        ether / IP(src=a, dst=b) / UDP(sport=50010, dport=4789) / Raw(b'\x08\0\0'), ether / IP(src=a, dst=b) / UDP(sport=4789, dport=50011) / Raw(b'plain words'),
        # A group of Linux and Cisco (0x88), and every reserved bit set, which a reader has to pass over.
        *[ether / IP(src=a, dst=b) / UDP(sport=50012 + n, dport=4789) / Raw(bytes.fromhex(head)) / ether / ip(77 + n) / udp for n, head in enumerate(['8800000a00000900', '88480fff00000a00', 'ffffffff00000bff'])]
    ])
    # A connection over the end of the sequence numbers, ports used twice, and data that comes twice, late and overlapping.
    def part(way, seq, flags, data=b'', ports=(41000, 9000)):
        end = [('192.0.2.60', ports[0]), ('192.0.2.61', ports[1])]
        return ether / IP(src=end[way][0], dst=end[1 - way][0]) / TCP(sport=end[way][1], dport=end[1 - way][1], seq=seq % 2 ** 32, ack=1, flags=flags) / Raw(data)
    top = 2 ** 32 - 10
    save('made-tcp', [
        part(0, top - 1, 'S'), part(1, 500, 'SA'), part(0, top, 'A'), part(0, top, 'PA', b'0123456789'), part(0, top + 10, 'PA', b'abcdefghij'), part(0, top, 'PA', b'0123456789'), part(0, top + 30, 'PA', b'uvwxyz'), part(0, top + 20, 'PA', b'klmnopqrst'),
        part(0, top + 31, 'PA', b'vwxyz!!'), part(1, 501, 'PA', b'answer'), part(1, 517, 'PA', b'after a hole'), part(0, top + 38, 'FA'), part(1, 529, 'FA'),
        part(0, 7000, 'S'), part(1, 9000, 'SA'), part(0, 7001, 'PA', b'second'), part(1, 9001, 'R'),
        part(0, 100, 'S', ports=(41001, 9001)), part(1, 0, 'RA', ports=(41001, 9001)), part(0, 100, 'S', ports=(41002, 9001)), part(0, 100, 'S', ports=(41002, 9001))
    ])


# ---------- The other forms a capture comes in ----------

def forms(work):
    from scapy.all import rdpcap, wrpcap
    names = f'{work}/made-names.pcap'
    sh(f'editcap -F pcapng {work}/real-web.pcap {work}/form-ng.pcapng')
    sh(f'editcap -F nsecpcap {names} {work}/form-nano.pcap')
    sh(f'editcap -F modpcap {names} {work}/form-modified.pcap')
    wrpcap(f'{work}/form-big.pcap', rdpcap(names), endianness='>')
    sh(f'editcap -F pcapng --inject-secrets tls,{work}/keys.txt {work}/real-tls.pcap {work}/form-keys.pcapng')
    sh(f'mergecap -F pcapng -w {work}/form-mixed.pcapng {names} {work}/made-raw.pcap {work}/made-wifi.pcap')
    # mergecap notes the system it runs on, which is nobody's business.
    own = f'Linux {os.uname().release}'.encode()
    with open(f'{work}/form-mixed.pcapng', 'r+b') as handle:
        data = handle.read().replace(own, b'Linux sample'.ljust(len(own), b'-')[:len(own)])
        handle.seek(0)
        handle.write(data)
    with open(names, 'rb') as source, open(f'{work}/form-packed.pcap.gz', 'wb') as target:
        target.write(gzip.compress(source.read(), mtime=0))


# ---------- What tshark says ----------

FIELDS = ['frame.time_epoch', 'frame.len', 'frame.cap_len', '_ws.col.def_src', '_ws.col.def_dst', 'tcp.srcport', 'tcp.dstport', 'udp.srcport', 'udp.dstport', 'tcp.stream', 'udp.stream', 'tcp.flags', 'tcp.len', '_ws.col.protocol', 'vlan.id']


def rows(path, fields, only=None, extra=()):
    command = ['tshark', '-n', '-r', path, '-T', 'fields', '-E', 'separator=/t', '-E', 'occurrence=l', '-o', 'ip.defragment:FALSE', '-o', 'ipv6.defragment:FALSE', '-o', 'tcp.analyze_sequence_numbers:TRUE', *extra]
    for name in fields:
        command += ['-e', name]
    if only:
        command += ['-Y', only]
    return [line.split('\t') for line in subprocess.run(command, check=True, capture_output=True, text=True).stdout.split('\n') if line]


def describe(path):
    found = {'packets': rows(path, FIELDS)}
    whole = ('-o', 'ip.defragment:TRUE', '-o', 'tcp.reassemble_out_of_order:TRUE')
    found['dns'] = rows(path, ['frame.number', 'dns.qry.name', 'dns.qry.type', 'dns.flags.response', 'dns.flags.rcode'], 'dns or mdns or llmnr')
    found['requests'] = rows(path, ['frame.number', 'http.request.method', 'http.host', 'http.request.uri'], 'http.request', whole)
    found['answers'] = rows(path, ['tcp.stream', 'http.response.code'], 'http.response', whole)
    found['client'] = rows(path, ['tcp.stream', 'tls.handshake.extensions_server_name', 'tls.handshake.extensions_alpn_str'], 'tls.handshake.type==1', whole + ('-E', 'occurrence=a'))
    found['server'] = rows(path, ['tcp.stream', 'tls.handshake.version', 'tls.handshake.extensions.supported_version', 'tls.handshake.ciphersuite'], 'tls.handshake.type==2', whole)
    found['again'] = [int(row[0]) for row in rows(path, ['frame.number'], 'tcp.analysis.retransmission or tcp.analysis.out_of_order')]
    # Who signed in without encryption, by what tshark knows of each protocol.
    found['signins'] = []
    for kind, user, only in (('http-basic', 'http.authbasic', 'http.authbasic'), ('ldap', 'ldap.name', 'ldap.simple != ""'), ('mqtt', 'mqtt.username', 'mqtt.passwd'), ('snmp', 'snmp.community', 'snmp.community')):
        found['signins'] += [[kind, int(row[0]), '' if kind == 'snmp' else row[1].split(':')[0]] for row in rows(path, ['frame.number', user], only)]
    streams = {row[9] for row in found['packets'] if row[9]}
    found['streams'] = {}
    for number in sorted(streams, key=int)[:60]:
        text = subprocess.run(['tshark', '-n', '-r', path, '-q', '-z', f'follow,tcp,raw,{number}'], check=True, capture_output=True, text=True).stdout.split('\n')
        lines = text[6:]
        lines = lines[:next(i for i, line in enumerate(lines) if line.startswith('='))]
        found['streams'][number] = [''.join(line for line in lines if not line.startswith('\t')), ''.join(line[1:] for line in lines if line.startswith('\t'))]
    return found


# The headers of every packet, from the outside in: names as tshark gives them.
LAYERS = ['eth.src', 'eth.dst', 'eth.type', 'eth.len', 'ieee8021ad.id', 'vlan.id', 'vlan.priority', 'pppoe.session_id', 'wlan.ta', 'wlan.ra', 'wlan.fc.protected', 'arp.opcode', 'arp.src.hw_mac', 'arp.src.proto_ipv4', 'arp.dst.proto_ipv4',
          'ip.src', 'ip.dst', 'ip.len', 'ip.ttl', 'ip.proto', 'ip.id', 'ip.flags.mf', 'ip.frag_offset', 'ipv6.src', 'ipv6.dst', 'ipv6.plen', 'ipv6.hlim', 'ipv6.nxt',
          'tcp.srcport', 'tcp.dstport', 'tcp.flags', 'tcp.seq_raw', 'tcp.ack_raw', 'tcp.window_size_value', 'tcp.len', 'udp.srcport', 'udp.dstport', 'udp.length', 'icmp.type', 'icmp.code', 'icmpv6.type', 'icmpv6.code', 'sll.etype', 'sll.ifindex', 'vxlan.vni']


def layers():
    found = {}
    for name in sorted(os.listdir(OUT)):
        if name.startswith('made-') or name in ('real-any.pcap', 'real-dns.pcap', 'form-mixed.pcapng'):
            command = ['tshark', '-n', '-r', f'{OUT}/{name}', '-T', 'fields', '-E', 'separator=/t', '-E', 'occurrence=a', '-E', 'aggregator=|', '-o', 'ip.defragment:FALSE', '-o', 'ipv6.defragment:FALSE']
            for field in LAYERS:
                command += ['-e', field]
            text = subprocess.run(command, check=True, capture_output=True, text=True).stdout
            found[name] = [{field: value.split('|') for field, value in zip(LAYERS, line.split('\t')) if value} for line in text.split('\n')[:-1]]
    with open(os.path.join(HERE, 'layers.json'), 'w', encoding='utf-8') as handle:
        json.dump(found, handle, separators=(',', ':'))


def main():
    if sys.argv[1:] == ['layers']:
        layers()
        return
    if len(sys.argv) > 2 and sys.argv[1] == 'server':
        while not os.path.exists(f'{sys.argv[2]}/up'):
            time.sleep(0.05)
        time.sleep(0.3)
        serve(sys.argv[2])
        return
    if len(sys.argv) > 2 and sys.argv[1] == 'inside':
        inside(sys.argv[2])
        return
    if len(sys.argv) > 2 and sys.argv[1] == 'describe':
        print(json.dumps(describe(sys.argv[2])))
        return
    only = sys.argv[2:] if sys.argv[1:2] == ['only'] else None
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(['unshare', '-rn', '--fork', '--kill-child', '--pid', '--mount-proc', sys.executable, os.path.abspath(__file__), 'inside', work], check=True, env={**os.environ, 'ONLY': ' '.join(only or [])})
        crafted(work)
        if not only:
            forms(work)
        os.makedirs(OUT, exist_ok=True)
        answers = {}
        if only:
            with open(os.path.join(HERE, 'captures.json'), encoding='utf-8') as handle:
                answers = json.load(handle)
        for name in sorted(os.listdir(work)):
            if name.startswith(('real-', 'made-', 'form-')) and (not only or name in only):
                shutil.copyfile(f'{work}/{name}', f'{OUT}/{name}')
                answers[name] = describe(f'{work}/{name}')
                print(name, os.path.getsize(f'{work}/{name}'), len(answers[name]['packets']))
        with open(os.path.join(HERE, 'captures.json'), 'w', encoding='utf-8') as handle:
            json.dump(dict(sorted(answers.items())), handle, ensure_ascii=False, separators=(',', ':'))
    layers()


if __name__ == '__main__':
    main()
