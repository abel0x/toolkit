#!/usr/bin/env node
/* Record recorded-chromium.har and recorded-firefox.har: what two browser
   engines write when they visit a small site that hands out cookies, tokens
   and passwords (all made up).

     node tests/fixtures/analysis/record-har.mjs /path/to/node_modules/playwright-core [browser...]

   The recordings stay in the repository; this is only needed to renew them. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const [modulePath, ...wanted] = process.argv.slice(2);
const playwright = createRequire(import.meta.url)(modulePath);
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
const PAGE = `<!doctype html><meta name="csrf-token" content="csrf-99aa88bb77cc"><title>Sample</title><link rel="stylesheet" href="/a.css"><img src="/p.png"><script>
window.go = async () => {
  const answer = await (await fetch('/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Csrf-Token': document.querySelector('meta').content }, body: JSON.stringify({ user: 'mira', password: 'hunter2-long-pass' }) })).json();
  await fetch('/api/me?access_token=' + answer.access_token, { headers: { Authorization: 'Bearer ' + answer.access_token } });
  await fetch('/form', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=Mira&passwd=other-Secret-1' });
  await fetch('/missing');
  await fetch('/boom');
};
</script>`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ANSWERS = {
  '/start': [302, '', 'text/html', { Location: '/page?code=oauthcode-7f3a9b2c&state=st-5512aa99&lang=tr', 'Set-Cookie': ['sid=SESSION-abc123def456; Path=/; HttpOnly', 'theme=dark; Path=/'] }],
  '/page': [200, PAGE, 'text/html; charset=utf-8', {}],
  '/a.css': [200, gzipSync('body{color:#123}'.repeat(200)), 'text/css', { 'Content-Encoding': 'gzip' }],
  '/p.png': [200, PNG, 'image/png', {}],
  '/login': [200, JSON.stringify({ access_token: TOKEN, token_type: 'Bearer', refresh_token: 'rt-0011223344556677', expires_in: 3600 }), 'application/json', { 'Set-Cookie': 'auth=AUTHCOOKIE-998877665544; Path=/; Secure; SameSite=None' }],
  '/api/me': [200, JSON.stringify({ name: 'Mira', email: 'mira@example.com', echo: TOKEN }), 'application/json', {}],
  '/form': [200, 'ok', 'text/plain', {}],
  '/boom': [500, '{"error":"boom"}', 'application/json', {}]
};
const server = createServer((request, response) => {
  const [status, body, type, headers] = ANSWERS[request.url.split('?')[0]] || [404, 'no', 'text/plain', {}];
  request.resume().on('end', () => { response.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers }); response.end(body); });
});
await new Promise((resolve) => { server.listen(8931, '127.0.0.1', resolve); });
for (const name of wanted.length ? wanted : ['chromium', 'firefox']) {
  const browser = await playwright[name].launch();
  const context = await browser.newContext({ recordHar: { path: fileURLToPath(new URL(`recorded-${name}.har`, import.meta.url)), content: 'embed' } });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:8931/start');
  await page.evaluate(() => window.go());
  await page.waitForTimeout(300);
  await context.close();
  await browser.close();
  console.log(`recorded-${name}.har`);
}
server.close();
