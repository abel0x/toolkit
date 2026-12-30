#!/usr/bin/env python3
"""Make formats.json: a password in some fifty kinds of files, each written by
Python's own writer of that format, for tests/analysis-vectors.mjs.

    python3 tests/fixtures/analysis/make_formats.py

Each entry is [format, kind, text, value]. In the text ¤ stands for the value as
the format writes it, so that no file holds what looks like a real password; the
test puts it back. All values are made up at random.
"""
import base64
import csv
import io
import json
import os
import random
import shlex
import urllib.parse as quoting
from xml.sax.saxutils import escape, quoteattr

R = random.Random(20261230)
A = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def value_of(kind):
    n = R.randint(10, 20)
    if kind == 'plain':
        return ''.join(R.choice(A) for _ in range(n)) + '7'
    if kind == 'signs':
        return ''.join(R.choice(A + '!#%*+-./:?@^_~=') for _ in range(n)) + '7a'
    return 'ğüşöç'[R.randrange(5)].join(''.join(R.choice(A) for _ in range(5)) for _ in range(3)) + '7'


NAMES = ['password','DB_PASSWORD','dbPassword','client_secret','apiKey','api-key','secret_key','access_token','ACCESS_TOKEN','user.password','smtpPassword','Password']


def forms(n,s):
    j=json.dumps(s,ensure_ascii=False)
    yield 'json',json.dumps({'u':1,n:s,'z':'end'},ensure_ascii=False),j[1:-1]
    yield 'json indent',json.dumps({'u':1,n:s,'z':'end'},indent=2,ensure_ascii=False),j[1:-1]
    yield 'json ascii',json.dumps({n:s}),json.dumps(s)[1:-1]
    jj=json.dumps(j,ensure_ascii=False)[3:-3]
    yield 'json in json',json.dumps({'body':json.dumps({n:s,'z':1},ensure_ascii=False)},ensure_ascii=False),jj
    yield 'python dict',repr({'a':1,n:s,'z':2}),repr(s)[1:-1]
    if '\n' not in s: yield 'ini',f'[db]\nhost = h\n{n} = {s}\nport = 1\n',s
    yield 'env quoted',f'A=1\nexport {n}={shlex.quote(s)}\nB=2\n',s.replace("'","'\"'\"'")
    yield 'toml',f'a = 1\n{n} = {j}\nb = 2\n',j[1:-1]
    yield 'xml element',f'<c><a>1</a><{n}>{escape(s)}</{n}></c>',escape(s)
    yield 'xml attribute',f'<c a="1" {n}={quoteattr(s)} z="2"/>',quoteattr(s)[1:-1]
    yield 'xml key value',f'<add key="{n}" value={quoteattr(s)} />',quoteattr(s)[1:-1]
    yield 'query','GET /x?a=1&'+quoting.urlencode({n:s})+'&z=2 HTTP/1.1',quoting.quote_plus(s)
    yield 'form','a=1&'+quoting.urlencode({n:s})+'&z=2',quoting.quote_plus(s)
    yield 'php define',f"define('{n}', '{s.replace(chr(92),chr(92)*2).replace(chr(39),chr(92)+chr(39))}');",s.replace('\\','\\\\').replace("'","\\'")
    yield 'php array',f"'{n}' => '{s.replace(chr(92),chr(92)*2).replace(chr(39),chr(92)+chr(39))}',",s.replace('\\','\\\\').replace("'","\\'")
    yield 'js const',f'const {n.replace("-","_").replace(".","_")} = {j};',j[1:-1]
    yield 'js object',f'x({{ {n.replace("-","_").replace(".","_")}: {j}, b: 1 }})',j[1:-1]
    yield 'go struct',f'{n} := {j}',j[1:-1]
    if not set(s)&set(';\'"'): yield 'connection string',f'"Server=h;User Id=sa;{n}={s};Encrypt=true"',s
    yield 'k8s env',f'  - name: {n}\n    value: {j}\n  - name: X\n',j[1:-1]
    if ' ' not in s: yield 'docker env',f'ENV {n} {s}\nRUN x',s
    yield 'docker run',f'docker run -e {n}={shlex.quote(s)} img',s.replace("'","'\"'\"'")
    yield 'cli eq',f'run --{n}={shlex.quote(s)} --v',s.replace("'","'\"'\"'")
    yield 'cli space',f'run --{n} {shlex.quote(s)} --v',s.replace("'","'\"'\"'")
    yield 'log kv',f'2026-01-01 INFO login user=a {n}={j} ok',j[1:-1]
    f=io.StringIO(); csv.writer(f).writerows([['user',n,'z'],['mira',s,'1'],['lin','x'+s,'2']]); yield 'csv column',f.getvalue(),s.replace('"','""')
    yield 'html input',f'<input type="hidden" name="{n}" value={quoteattr(s)}>',quoteattr(s)[1:-1]
    yield 'multipart',f'--b\r\nContent-Disposition: form-data; name="{n}"\r\n\r\n{s}\r\n--b--',s
    yield 'markdown table',f'| {n} | {s} |',s
    yield 'markdown code',f'The {n} is `{s}` now',s
    yield 'sentence',f'My {n}: {s}\nThanks',s


def fixed(s):
    q=quoting.quote(s,safe='')
    yield 'db url',f'postgres://shop:{q}@h:5432/x',q
    yield 'git credentials',f'https://mira:{q}@github.com',q
    yield 'basic','Authorization: Basic '+base64.b64encode(('mira:'+s).encode()).decode(),base64.b64encode(('mira:'+s).encode()).decode()
    yield 'basic json',json.dumps({'authorization':'Basic '+base64.b64encode(('mira:'+s).encode()).decode()}),base64.b64encode(('mira:'+s).encode()).decode()
    yield 'curl -u','curl -s -u '+shlex.quote('mira:'+s)+' https://a.io',s.replace("'","'\"'\"'")
    yield 'curl header',"curl -H 'X-Api-Key: "+s.replace("'","")+"' https://a.io",s.replace("'","")
    yield 'header','X-Api-Key: '+s+'\r\nHost: a',s
    yield 'header auth token','X-Auth-Token: '+s+'\r\nHost: a',s
    yield 'proxy auth','Proxy-Authorization: Basic '+base64.b64encode(('mira:'+s).encode()).decode(),base64.b64encode(('mira:'+s).encode()).decode()
    yield 'cookie','Cookie: a=1; sid='+quoting.quote(s,safe='')+'; z=2',q
    yield 'set-cookie','set-cookie: sid='+q+'; Path=/',q
    yield 'npmrc','//registry.npmjs.org/:_authToken='+s,s
    if not set(s)&set(' \\"'): yield 'netrc',f'machine a.io login mira password {s}\n',s
    yield 'pgpass',f'h:5432:shop:mira:{s}\n',s
    yield 'htpasswd','mira:$apr1$'+''.join(R.choice(A) for _ in range(8))+'$'+''.join(R.choice(A) for _ in range(22)),'$apr1$'
    yield 'mysql -p',f'mysql -u root -p{shlex.quote(s)} shop',s.replace("'","'\"'\"'")
    yield 'sshpass',f'sshpass -p {shlex.quote(s)} ssh a@b',s.replace("'","'\"'\"'")


out = []
for kind in ('plain', 'signs', 'letters'):
    for _ in range(3):
        secret = value_of(kind)
        for form, text, written in [*forms(R.choice(NAMES), secret), *fixed(secret)]:
            if form != 'htpasswd':
                assert written in text and '\u00a4' not in text, form
                out.append([form, kind, text.replace(written, '\u00a4'), [written[:4], written[4:]]])
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'formats.json'), 'w', encoding='utf-8') as file:
    file.write('[\n' + ',\n'.join(json.dumps(row, ensure_ascii=False) for row in out) + '\n]\n')
print(len(out), 'texts')
