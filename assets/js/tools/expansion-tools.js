/*
   Toolkit | 22 browser-only expansion tools
   No network calls, analytics, storage of tool input, or CDN dependency.
 */

(function initExpansionTools() {
  'use strict';

  const app = document.getElementById('toolApp');
  if (!app) return;

  const tool = app.dataset.tool;
  const $ = (selector, root = app) => root.querySelector(selector);
  const $$ = (selector, root = app) => [...root.querySelectorAll(selector)];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const t = (key, values) => window.ToolkitI18n?.t(key, values) || key;
  const locale = () => window.ToolkitI18n?.getLanguage() || 'en';

  function toast(message, type = 'success') {
    if (typeof showToast === 'function') showToast(t(message), type);
  }

  function applyI18n() {
    window.ToolkitI18n?.apply(app);
  }

  function render(markup, setup) {
    app.innerHTML = markup;
    applyI18n();
    setup?.();
  }

  function base64(bytes) {
    let binary = '';
    new Uint8Array(bytes).forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  }

  function fromBase64(value) {
    const binary = atob(value.replace(/\s/g, ''));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }

  function toPem(buffer, label) {
    const body = base64(buffer).match(/.{1,64}/g)?.join('\n') || '';
    return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;
  }

  function pemBytes(value) {
    return fromBase64(value.replace(/-----[^-]+-----/g, ''));
  }

  function download(name, content, type = 'text/plain;charset=utf-8') {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
  }

  function outputArea(id = 'toolOutput', rows = 12) {
    return `<div class="form-group"><label class="form-label" for="${id}">${t('Output')}</label><textarea id="${id}" class="form-control font-mono" rows="${rows}" readonly spellcheck="false"></textarea></div>`;
  }

  async function deriveAesKey(passphrase, salt) {
    const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  function initAesGcm() {
    render(`
      <div class="tool-split"><div class="tool-col">
        <label class="form-label" for="aesText">Text or encrypted payload</label><textarea id="aesText" class="form-control font-mono" rows="9" placeholder="Type text to encrypt, or paste a Toolkit AES payload to decrypt."></textarea>
        <label class="form-label ix-dab43f" for="aesPass">Passphrase</label><input id="aesPass" type="password" class="form-control" autocomplete="new-password" placeholder="A strong passphrase" />
        <div class="btn-row ix-dab43f"><button class="btn btn-primary" id="aesEncrypt">Encrypt</button><button class="btn btn-secondary" id="aesDecrypt">Decrypt</button></div>
      </div><div class="tool-col">${outputArea('aesOutput', 14)}<p class="form-hint">Uses PBKDF2-SHA-256 (150,000 iterations) and AES-256-GCM. Nothing leaves this browser.</p></div></div>`, () => {
      let latest = 0;
      async function start(mode) {
        const value = $('#aesText').value;
        const passphrase = $('#aesPass').value;
        const output = $('#aesOutput');
        // Deriving the key takes a moment: only the last run may write its result.
        const run = latest += 1;
        output.value = '';
        if (!value || !passphrase) return toast('Enter text and a passphrase.', 'error');
        if (!crypto?.subtle) return toast('Web Crypto is unavailable in this browser.', 'error');
        try {
          if (mode === 'encrypt') {
            const salt = crypto.getRandomValues(new Uint8Array(16));
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const key = await deriveAesKey(passphrase, salt);
            const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value));
            if (run === latest) output.value = JSON.stringify({ v: 1, alg: 'AES-256-GCM', salt: base64(salt), iv: base64(iv), data: base64(encrypted) }, null, 2);
          } else {
            const payload = JSON.parse(value);
            if (!payload?.salt || !payload?.iv || !payload?.data) throw new Error('This is not a valid Toolkit AES payload.');
            const key = await deriveAesKey(passphrase, fromBase64(payload.salt));
            const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv) }, key, fromBase64(payload.data));
            if (run === latest) output.value = decoder.decode(decrypted);
          }
        } catch (error) { if (run === latest) toast(error.message || 'Encryption operation failed.', 'error'); }
      }
      $('#aesEncrypt').addEventListener('click', () => start('encrypt'));
      $('#aesDecrypt').addEventListener('click', () => start('decrypt'));
    });
  }

  function initRsaKeypair() {
    render(`
      <div class="form-group"><label class="form-label" for="rsaSize">Key size</label><select id="rsaSize" class="form-control form-select"><option value="2048">2048 bits (recommended)</option><option value="3072">3072 bits</option></select></div>
      <button class="btn btn-primary" id="rsaGenerate">Generate RSA key pair</button>
      <div class="tool-split ix-dab43f"><div class="tool-col">${outputArea('rsaPublic', 12)}</div><div class="tool-col">${outputArea('rsaPrivate', 12)}</div></div>
      <div class="btn-row"><button class="btn btn-secondary" id="rsaPublicJwk">Copy public JWK</button><button class="btn btn-secondary" id="rsaPrivateJwk">Copy private JWK</button></div>`, () => {
      let pair;
      let publicJwk;
      let privateJwk;
      $('#rsaGenerate').addEventListener('click', async () => {
        if (!crypto?.subtle) return toast('Web Crypto is unavailable in this browser.', 'error');
        const button = $('#rsaGenerate');
        button.disabled = true; button.textContent = 'Generating…';
        try {
          pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: Number($('#rsaSize').value), publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
          const publicPem = toPem(await crypto.subtle.exportKey('spki', pair.publicKey), 'PUBLIC KEY');
          const privatePem = toPem(await crypto.subtle.exportKey('pkcs8', pair.privateKey), 'PRIVATE KEY');
          publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
          privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
          $('#rsaPublic').value = publicPem;
          $('#rsaPrivate').value = privatePem;
          toast('RSA key pair generated locally.');
        } catch (error) { toast(error.message || 'Key generation failed.', 'error'); }
        finally { button.disabled = false; button.textContent = 'Generate RSA key pair'; }
      });
      $('#rsaPublicJwk').addEventListener('click', () => publicJwk ? copyToClipboard(JSON.stringify(publicJwk, null, 2), 'Public JWK') : toast('Generate a key pair first.', 'error'));
      $('#rsaPrivateJwk').addEventListener('click', () => privateJwk ? copyToClipboard(JSON.stringify(privateJwk, null, 2), 'Private JWK') : toast('Generate a key pair first.', 'error'));
    });
  }

  // PEM / JWK: the key type comes from the algorithm OID inside the DER, never from a guess.
  // PKCS #1 (BEGIN RSA ...) and SEC 1 (BEGIN EC PRIVATE KEY) are wrapped into SPKI or PKCS #8,
  // the only PEM forms Web Crypto reads.
  const KEY_CURVES = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' };
  const RSA_ALGORITHM_ID = Uint8Array.of(0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00);
  const EC_PUBLIC_KEY_OID = Uint8Array.of(0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01);
  const JWK_ORDER = ['kty', 'crv', 'x', 'y', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'];

  function derAt(bytes, offset, limit = bytes.length) {
    if (offset + 2 > limit) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    const [length, start] = readDerLength(bytes, offset + 1);
    const end = start + length;
    if (length < 0 || end > limit) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    return { tag: bytes[offset], start, end, bytes: bytes.subarray(offset, end), value: bytes.subarray(start, end) };
  }

  function derChildren(bytes, node) {
    const children = [];
    for (let offset = node.start; offset < node.end;) {
      const child = derAt(bytes, offset, node.end);
      children.push(child);
      offset = child.end;
    }
    return children;
  }

  function derEncode(tag, ...parts) {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const length = [];
    if (size < 128) length.push(size);
    else { for (let rest = size; rest; rest = Math.floor(rest / 256)) length.unshift(rest % 256); length.unshift(0x80 | length.length); }
    const out = new Uint8Array(1 + length.length + size);
    out[0] = tag;
    out.set(length, 1);
    let offset = 1 + length.length;
    parts.forEach((part) => { out.set(part, offset); offset += part.length; });
    return out;
  }

  function keyAlgorithm(oidText, curve) {
    if (oidText === '1.2.840.113549.1.1.1') return { name: 'RSA-OAEP', hash: 'SHA-256' };
    if (oidText === '1.2.840.10045.2.1') {
      if (!curve) throw new Error('Only the P-256, P-384 and P-521 curves are supported.');
      return { name: 'ECDSA', namedCurve: curve };
    }
    if (oidText === '1.3.101.112') return { name: 'Ed25519' };
    if (oidText === '1.3.101.110') return { name: 'X25519' };
    throw new Error('This key type is not supported. Use RSA, EC (P-256, P-384, P-521), Ed25519 or X25519.');
  }

  function keyUsages(algorithm, isPrivate) {
    if (algorithm.name === 'RSA-OAEP') return isPrivate ? ['decrypt'] : ['encrypt'];
    if (algorithm.name === 'X25519') return isPrivate ? ['deriveBits'] : [];
    return isPrivate ? ['sign'] : ['verify'];
  }

  function pemBlock(input) {
    const blocks = [...input.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g)];
    const block = blocks.find((match) => match[1] !== 'EC PARAMETERS');
    if (!block) {
      if (/^(?:ssh-(?:rsa|ed25519|dss)|ecdsa-sha2-)/.test(input) || /BEGIN OPENSSH PRIVATE KEY/.test(input)) {
        throw new Error('OpenSSH keys are not PEM. Export the key first, for example with ssh-keygen -e -m PKCS8 (public) or ssh-keygen -p -m PKCS8 (private).');
      }
      throw new Error('Paste a whole PEM block, from the BEGIN line to the END line, or a JWK.');
    }
    let bytes;
    try { bytes = fromBase64(block[2]); } catch { throw new Error('The PEM data is damaged: it is not valid Base64 DER.'); }
    return { label: block[1], bytes };
  }

  // Returns { format: 'spki' | 'pkcs8', bytes, algorithm } for any PEM this tool reads.
  function readPemKey(input) {
    if (/BEGIN ENCRYPTED PRIVATE KEY|Proc-Type:\s*4,ENCRYPTED/.test(input)) throw new Error('This private key is encrypted with a passphrase. Decrypt it first, for example with openssl pkey -in key.pem -out plain.pem.');
    const { label, bytes } = pemBlock(input);
    if (label === 'CERTIFICATE') throw new Error('This is a certificate, not a key. Read it with the Certificate Inspector.');
    const top = derAt(bytes, 0);
    if (top.tag !== 0x30 || top.end !== bytes.length) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    if (label === 'RSA PUBLIC KEY') {
      const spki = derEncode(0x30, RSA_ALGORITHM_ID, derEncode(0x03, Uint8Array.of(0), bytes));
      return { format: 'spki', bytes: spki, algorithm: keyAlgorithm('1.2.840.113549.1.1.1') };
    }
    if (label === 'RSA PRIVATE KEY') {
      const pkcs8 = derEncode(0x30, Uint8Array.of(0x02, 0x01, 0x00), RSA_ALGORITHM_ID, derEncode(0x04, bytes));
      return { format: 'pkcs8', bytes: pkcs8, algorithm: keyAlgorithm('1.2.840.113549.1.1.1') };
    }
    if (label === 'EC PRIVATE KEY') {
      // SEC 1: SEQUENCE { version, privateKey, [0] curve OID, [1] public key }
      const params = derChildren(bytes, top).find((node) => node.tag === 0xa0);
      const curveOid = params && derChildren(bytes, params)[0];
      if (!curveOid || curveOid.tag !== 0x06) throw new Error('This EC key does not name its curve. Export it again with openssl ec -param_enc named_curve.');
      const algorithm = keyAlgorithm('1.2.840.10045.2.1', KEY_CURVES[oid(curveOid.value)]);
      const pkcs8 = derEncode(0x30, Uint8Array.of(0x02, 0x01, 0x00), derEncode(0x30, EC_PUBLIC_KEY_OID, curveOid.bytes), derEncode(0x04, bytes));
      return { format: 'pkcs8', bytes: pkcs8, algorithm };
    }
    if (label !== 'PUBLIC KEY' && label !== 'PRIVATE KEY') throw new Error('Unknown PEM type. Use BEGIN PUBLIC KEY, PRIVATE KEY, RSA PUBLIC KEY, RSA PRIVATE KEY or EC PRIVATE KEY.');
    // SPKI: SEQUENCE { AlgorithmIdentifier, BIT STRING }. PKCS #8: SEQUENCE { INTEGER, AlgorithmIdentifier, OCTET STRING }.
    const children = derChildren(bytes, top);
    const isPrivate = children[0]?.tag === 0x02;
    if (isPrivate !== (label === 'PRIVATE KEY')) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    const algorithmId = children[isPrivate ? 1 : 0];
    if (!algorithmId || algorithmId.tag !== 0x30) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    const [algorithmOid, params] = derChildren(bytes, algorithmId);
    if (!algorithmOid || algorithmOid.tag !== 0x06) throw new Error('The PEM data is damaged: it is not valid Base64 DER.');
    const curve = params?.tag === 0x06 ? KEY_CURVES[oid(params.value)] : undefined;
    return { format: isPrivate ? 'pkcs8' : 'spki', bytes, algorithm: keyAlgorithm(oid(algorithmOid.value), curve) };
  }

  function jwkAlgorithm(jwk) {
    if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) throw new Error('The JWK must be a JSON object.');
    if (jwk.kty === 'RSA') return keyAlgorithm('1.2.840.113549.1.1.1');
    if (jwk.kty === 'EC') {
      if (!Object.values(KEY_CURVES).includes(jwk.crv)) throw new Error('Only the P-256, P-384 and P-521 curves are supported.');
      return keyAlgorithm('1.2.840.10045.2.1', jwk.crv);
    }
    if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') return keyAlgorithm('1.3.101.112');
    if (jwk.kty === 'OKP' && jwk.crv === 'X25519') return keyAlgorithm('1.3.101.110');
    if (jwk.kty === 'oct') throw new Error('A symmetric (oct) key has no PEM form.');
    throw new Error('This key type is not supported. Use RSA, EC (P-256, P-384, P-521), Ed25519 or X25519.');
  }

  async function importKeyFriendly(format, data, algorithm, isPrivate) {
    try {
      return await crypto.subtle.importKey(format, data, algorithm, true, keyUsages(algorithm, isPrivate));
    } catch (error) {
      if (error?.name === 'NotSupportedError') throw new Error('This browser cannot read this key type. Ed25519 and X25519 need a recent browser.');
      throw new Error('The browser rejected this key. Check that it is complete and that all of its values belong to the same key.');
    }
  }

  async function jwkToPem(jwk) {
    const algorithm = jwkAlgorithm(jwk);
    const isPrivate = 'd' in jwk;
    // alg, use, key_ops and ext describe how the key is used; Web Crypto rejects them when they differ from the
    // algorithm picked here, and a PEM file has no place for them anyway.
    const material = { ...jwk };
    ['alg', 'use', 'key_ops', 'ext'].forEach((name) => delete material[name]);
    const key = await importKeyFriendly('jwk', material, algorithm, isPrivate);
    return toPem(await crypto.subtle.exportKey(isPrivate ? 'pkcs8' : 'spki', key), isPrivate ? 'PRIVATE KEY' : 'PUBLIC KEY');
  }

  async function pemToJwk(input) {
    const { format, bytes, algorithm } = readPemKey(input);
    const key = await importKeyFriendly(format, bytes, algorithm, format === 'pkcs8');
    const exported = await crypto.subtle.exportKey('jwk', key);
    const jwk = {};
    JWK_ORDER.forEach((name) => { if (exported[name] !== undefined) jwk[name] = exported[name]; });
    return JSON.stringify(jwk, null, 2);
  }

  async function convertKey(input) {
    if (!input.startsWith('{')) return pemToJwk(input);
    let parsed;
    try { parsed = JSON.parse(input); } catch { throw new Error('The JWK is not valid JSON.'); }
    if (!Array.isArray(parsed?.keys)) return jwkToPem(parsed);
    if (!parsed.keys.length) throw new Error('The JWKS has no keys.');
    const blocks = [];
    for (const jwk of parsed.keys) blocks.push(`${jwk?.kid ? `kid: ${jwk.kid}\n` : ''}${await jwkToPem(jwk)}`);
    return blocks.join('\n\n');
  }

  function initPemJwk() {
    render(`
      <label class="form-label" for="pemInput">PEM or JWK</label><textarea id="pemInput" class="form-control font-mono" rows="13" placeholder="Paste a PEM key (BEGIN PUBLIC KEY, PRIVATE KEY, RSA PRIVATE KEY or EC PRIVATE KEY), a JWK or a JWKS."></textarea>
      <div class="btn-row ix-dab43f"><button class="btn btn-primary" id="pemConvert">Convert</button><button class="btn btn-secondary" id="pemCopy">Copy output</button></div>
      ${outputArea('pemOutput', 13)}<p class="form-hint">Reads RSA, EC (P-256, P-384, P-521), Ed25519 and X25519 keys. PEM input can be SPKI, PKCS #8, PKCS #1 (BEGIN RSA PUBLIC KEY, RSA PRIVATE KEY) or SEC 1 (BEGIN EC PRIVATE KEY); PEM output is always SPKI or PKCS #8. A JWKS gives one PEM per key. The JWK output holds only the key itself, without alg, use or key_ops.</p>`, () => {
      $('#pemConvert').addEventListener('click', async () => {
        const input = $('#pemInput').value.trim();
        $('#pemOutput').value = '';
        if (!input) return toast('Paste a PEM or JWK key first.', 'error');
        try {
          $('#pemOutput').value = await convertKey(input);
        } catch (error) { toast(error.message || 'Key conversion failed.', 'error'); }
      });
      $('#pemCopy').addEventListener('click', () => $('#pemOutput').value ? copyToClipboard($('#pemOutput').value, 'Converted key') : toast('Nothing to copy.', 'error'));
    });
  }

  function decodeBase32(value) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const clean = value.toUpperCase().replace(/[\s=-]/g, '');
    if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error('Use a valid Base32 secret.');
    let bits = 0; let count = 0; const bytes = [];
    for (const character of clean) {
      bits = (bits << 5) | alphabet.indexOf(character); count += 5;
      if (count >= 8) { bytes.push((bits >>> (count - 8)) & 255); count -= 8; }
    }
    return new Uint8Array(bytes);
  }

  async function totp(secret, digits, period) {
    const counter = Math.floor(Date.now() / 1000 / period);
    const data = new Uint8Array(8);
    new DataView(data.buffer).setUint32(4, counter);
    const key = await crypto.subtle.importKey('raw', decodeBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
    const offset = hash[hash.length - 1] & 15;
    const code = ((hash[offset] & 127) << 24 | hash[offset + 1] << 16 | hash[offset + 2] << 8 | hash[offset + 3]) % (10 ** digits);
    return String(code).padStart(digits, '0');
  }

  function initTotp() {
    render(`
      <div class="tool-split"><div class="tool-col"><label class="form-label" for="totpSecret">Base32 secret</label><input id="totpSecret" class="form-control font-mono" autocomplete="off" placeholder="JBSWY3DPEHPK3PXP" />
      <div class="tool-split ix-dab43f"><div><label class="form-label" for="totpDigits">Digits</label><select id="totpDigits" class="form-control form-select"><option>6</option><option>8</option></select></div><div><label class="form-label" for="totpPeriod">Period</label><select id="totpPeriod" class="form-control form-select"><option value="30">30 seconds</option><option value="60">60 seconds</option></select></div></div><button class="btn btn-primary ix-dab43f" id="totpGenerate">Generate code</button></div>
      <div class="tool-col"><p class="form-label">Current code</p><output id="totpCode" class="pwd-output ix-3ce6f5">------</output><p id="totpCountdown" class="form-hint ix-72a68a"></p><p class="form-hint">The secret stays only in this page’s memory.</p></div></div>`, () => {
      let timer;
      async function update() {
        const secret = $('#totpSecret').value.trim();
        const period = Number($('#totpPeriod').value);
        if (!secret) return;
        try {
          $('#totpCode').textContent = await totp(secret, Number($('#totpDigits').value), period);
          $('#totpCountdown').textContent = t('Refreshes in {{seconds}}s', { seconds: period - (Math.floor(Date.now() / 1000) % period) });
        } catch (error) { $('#totpCode').textContent = '------'; $('#totpCountdown').textContent = error.message; }
      }
      $('#totpGenerate').addEventListener('click', () => { clearInterval(timer); update(); timer = setInterval(update, 1000); });
      ['totpSecret', 'totpDigits', 'totpPeriod'].forEach((id) => $("#" + id).addEventListener('input', update));
    });
  }

  function readDerLength(bytes, offset) {
    const first = bytes[offset++];
    if (first < 128) return [first, offset];
    const count = first & 127;
    if (!count || count > 4) throw new Error('Unsupported DER length.');
    let length = 0;
    for (let i = 0; i < count; i++) length = (length << 8) | bytes[offset++];
    return [length, offset];
  }

  function oid(value) {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    if (!bytes.length) return '';
    const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
    let number = 0;
    for (let i = 1; i < bytes.length; i++) { number = (number << 7) | (bytes[i] & 127); if (!(bytes[i] & 128)) { parts.push(number); number = 0; } }
    return parts.join('.');
  }

  function derTree(bytes, start = 0, end = bytes.length, depth = 0) {
    const lines = [];
    const names = { 2: 'INTEGER', 3: 'BIT STRING', 4: 'OCTET STRING', 5: 'NULL', 6: 'OBJECT IDENTIFIER', 12: 'UTF8 STRING', 16: 'SEQUENCE', 17: 'SET', 19: 'PRINTABLE STRING', 22: 'IA5 STRING', 23: 'UTC TIME', 24: 'GENERALIZED TIME' };
    let offset = start;
    while (offset < end && lines.length < 600) {
      const tag = bytes[offset++];
      const [length, valueOffset] = readDerLength(bytes, offset);
      const valueEnd = valueOffset + length;
      if (valueEnd > end) throw new Error('Malformed DER data.');
      const type = tag & 31;
      const label = names[type] || `TAG 0x${tag.toString(16).padStart(2, '0')}`;
      let suffix = '';
      const value = bytes.slice(valueOffset, valueEnd);
      if (type === 6) suffix = ` (${oid(value)})`;
      if ([12, 19, 22, 23, 24].includes(type)) suffix = ` (${decoder.decode(value)})`;
      lines.push(`${'  '.repeat(depth)}${label}${suffix} [${length} bytes]`);
      if (tag & 32) lines.push(...derTree(bytes, valueOffset, valueEnd, depth + 1));
      offset = valueEnd;
    }
    return lines;
  }

  function initCertificateInspector() {
    render(`<label class="form-label" for="certInput">X.509 PEM certificate</label><textarea id="certInput" class="form-control font-mono" rows="12" placeholder="-----BEGIN CERTIFICATE-----"></textarea><div class="btn-row ix-dab43f"><button class="btn btn-primary" id="certInspect">Inspect certificate</button><button class="btn btn-secondary" id="certDownload">Download report</button></div>${outputArea('certOutput', 18)}<p class="form-hint">Reads the certificate locally as DER/ASN.1. It does not validate trust or revocation.</p>`, () => {
      $('#certInspect').addEventListener('click', () => {
        $('#certOutput').value = '';
        try {
          const input = $('#certInput').value;
          if (!/BEGIN CERTIFICATE/.test(input)) throw new Error('Paste a PEM certificate.');
          const bytes = pemBytes(input);
          const report = [t('Certificate size: {{bytes}} bytes', { bytes: bytes.length }), '', ...derTree(bytes)].join('\n');
          $('#certOutput').value = report;
        } catch (error) { toast(error.message || 'Certificate inspection failed.', 'error'); }
      });
      $('#certDownload').addEventListener('click', () => $('#certOutput').value ? download('certificate-report.txt', $('#certOutput').value) : toast('Inspect a certificate first.', 'error'));
    });
  }

  function initCspGenerator() {
    render(`<label class="form-label" for="cspDirectives">One directive per line</label><textarea id="cspDirectives" class="form-control font-mono" rows="10">default-src 'self'\nbase-uri 'self'\nobject-src 'none'\nframe-ancestors 'none'\nimg-src 'self' data:\nstyle-src 'self' 'unsafe-inline'\nscript-src 'self'</textarea><div class="btn-row ix-dab43f"><button class="btn btn-primary" id="cspBuild">Build CSP header</button><button class="btn btn-secondary" id="cspCopy">Copy header</button></div>${outputArea('cspOutput', 6)}<p class="form-hint">Review each source before deploying. This tool does not make security policy decisions for you.</p>`, () => {
      $('#cspBuild').addEventListener('click', () => {
        $('#cspOutput').value = '';
        const directives = $('#cspDirectives').value.split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
        const invalid = directives.find((line) => !/^[a-z-]+(?:\s+.+)?$/i.test(line));
        if (invalid) return toast(`Invalid directive: ${invalid}`, 'error');
        $('#cspOutput').value = `Content-Security-Policy: ${directives.join('; ')}`;
      });
      $('#cspCopy').addEventListener('click', () => $('#cspOutput').value ? copyToClipboard($('#cspOutput').value, 'CSP header') : toast('Build a header first.', 'error'));
      $('#cspBuild').click();
    });
  }

  // POSIX single quotes: nothing inside is special, and a ' is written as '\'' (close, escaped quote, reopen).
  function shellQuote(value) { return `'${String(value).replace(/'/g, "'\\''")}'`; }

  function initCurlBuilder() {
    render(`<div class="tool-split"><div class="tool-col"><label class="form-label" for="curlMethod">Method</label><select id="curlMethod" class="form-control form-select"><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select><label class="form-label ix-dab43f" for="curlUrl">URL</label><input id="curlUrl" type="url" class="form-control font-mono" placeholder="https://api.example.com/v1/items" /><label class="form-label ix-dab43f" for="curlHeaders">Headers (one per line)</label><textarea id="curlHeaders" class="form-control font-mono" rows="5" placeholder="Authorization: Bearer token\nContent-Type: application/json"></textarea><label class="form-label ix-dab43f" for="curlBody">Request body</label><textarea id="curlBody" class="form-control font-mono" rows="5" placeholder='{"name":"Toolkit"}'></textarea><button class="btn btn-primary ix-dab43f" id="curlBuild">Build cURL command</button></div><div class="tool-col">${outputArea('curlOutput', 18)}<button class="btn btn-secondary" id="curlCopy">Copy command</button></div></div>`, () => {
      $('#curlBuild').addEventListener('click', () => {
        $('#curlOutput').value = '';
        const url = $('#curlUrl').value.trim();
        if (!url) return toast('Enter a URL.', 'error');
        try { new URL(url); } catch { return toast('Enter a valid URL.', 'error'); }
        const method = $('#curlMethod').value;
        const headers = $('#curlHeaders').value.split('\n').map((line) => line.trim()).filter(Boolean);
        // curl reads "--header @file" as a file of headers, so every line must be "Name: value".
        const badHeader = headers.find((header) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+:/.test(header));
        if (badHeader) return toast('Each header must look like Name: value.', 'error');
        const body = $('#curlBody').value;
        const parts = [
          `curl --request ${method}`,
          shellQuote(url),
          ...headers.map((header) => `--header ${shellQuote(header)}`)
        ];
        if (body && !['GET', 'DELETE'].includes(method)) parts.push(`--data-raw ${shellQuote(body)}`);
        $('#curlOutput').value = parts.map((part, index) => `${index ? '  ' : ''}${part}${index < parts.length - 1 ? ' \\' : ''}`).join('\n');
      });
      $('#curlCopy').addEventListener('click', () => $('#curlOutput').value ? copyToClipboard($('#curlOutput').value, 'cURL command') : toast('Build a command first.', 'error'));
    });
  }

  function initHeaderAnalyzer() {
    render(`<label class="form-label" for="headerInput">HTTP response headers</label><textarea id="headerInput" class="form-control font-mono" rows="12" placeholder="HTTP/2 200 OK\nContent-Security-Policy: default-src 'self'\nStrict-Transport-Security: max-age=31536000\nX-Content-Type-Options: nosniff"></textarea><button class="btn btn-primary ix-dab43f" id="headerAnalyze">Analyze headers</button><div id="headerResults" class="expansion-results ix-dab43f"></div>`, () => {
      $('#headerAnalyze').addEventListener('click', () => {
        const headers = new Map();
        $('#headerInput').value.split(/\r?\n/).forEach((line) => {
          const index = line.indexOf(':');
          if (index > 0) headers.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim());
        });
        const checks = [
          ['content-security-policy', 'Content-Security-Policy', 'Limits which sources a page may load.'],
          ['strict-transport-security', 'Strict-Transport-Security', 'Tells browsers to prefer HTTPS.'],
          ['x-content-type-options', 'X-Content-Type-Options', 'Prevents MIME type sniffing.'],
          ['referrer-policy', 'Referrer-Policy', 'Controls referrer information.'],
          ['permissions-policy', 'Permissions-Policy', 'Restricts powerful browser features.'],
          ['cross-origin-opener-policy', 'Cross-Origin-Opener-Policy', 'Helps isolate browsing contexts.']
        ];
        const result = $('#headerResults'); result.textContent = '';
        const list = document.createElement('div'); list.className = 'expansion-checklist';
        checks.forEach(([key, label, note]) => {
          const item = document.createElement('p');
          item.textContent = `${headers.has(key) ? '✓' : '○'} ${label}: ${headers.has(key) ? headers.get(key) : `${t('Not present.')} ${t(note)}`}`;
          item.className = headers.has(key) ? 'is-good' : 'is-note'; list.appendChild(item);
        });
        const parsed = document.createElement('pre'); parsed.className = 'expansion-pre'; parsed.textContent = [...headers].map(([key, value]) => `${key}: ${value}`).join('\n') || t('No parsable header lines found.');
        result.append(list, parsed);
      });
    });
  }

  function parseCronField(expression, min, max) {
    const ranges = expression.split(',').map((part) => {
      const segments = part.split('/');
      if (segments.length > 2 || !segments[0]) throw new Error('Use valid cron field values.');
      const [rangePart, stepPart] = segments;
      const step = stepPart === undefined ? 1 : Number(stepPart);
      if (!Number.isInteger(step) || step < 1) throw new Error('Cron step values must be positive integers.');

      let from = min; let to = max;
      if (rangePart !== '*') {
        const range = rangePart.split('-').map(Number);
        if (range.length > 2 || range.some((number) => !Number.isInteger(number))) throw new Error('Use valid cron field values.');
        [from, to] = range.length === 2 ? range : [range[0], range[0]];
      }
      if (from < min || to > max || from > to) throw new Error('Cron field value is outside its allowed range.');
      return { from, to, step };
    });
    // Vixie cron treats a day field that starts with * (*, */2) as unrestricted
    // when it decides whether day of month and day of week combine with OR.
    ranges.star = expression.startsWith('*');
    return ranges;
  }

  function cronFieldMatches(value, ranges) {
    return ranges.some(({ from, to, step }) => value >= from && value <= to && (value - from) % step === 0);
  }

  function cronMatches(date, fields) {
    const values = [date.getMinutes(), date.getHours(), date.getDate(), date.getMonth() + 1, date.getDay()];
    const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
    const baseMatch = cronFieldMatches(values[0], minute)
      && cronFieldMatches(values[1], hour)
      && cronFieldMatches(values[3], month);
    const dayOfMonthMatch = cronFieldMatches(values[2], dayOfMonth);
    // In five-field cron, both 0 and 7 conventionally mean Sunday.
    const dayOfWeekMatch = cronFieldMatches(values[4], dayOfWeek)
      || (values[4] === 0 && cronFieldMatches(7, dayOfWeek));
    const dayOfMonthRestricted = !dayOfMonth.star;
    const dayOfWeekRestricted = !dayOfWeek.star;
    const dayMatches = dayOfMonthRestricted && dayOfWeekRestricted
      ? dayOfMonthMatch || dayOfWeekMatch
      : dayOfMonthMatch && dayOfWeekMatch;
    return baseMatch && dayMatches;
  }

  function initCronAssistant() {
    render(`<label class="form-label" for="cronInput">Five-field cron expression</label><input id="cronInput" class="form-control font-mono" value="*/15 9-17 * * 1-5" placeholder="minute hour day-of-month month day-of-week" /><p class="form-hint">Supports numbers, *, lists, ranges and steps. Uses your browser’s local time zone.</p><button class="btn btn-primary" id="cronRun">Explain and find next runs</button><div id="cronResult" class="expansion-results ix-dab43f"></div>`, () => {
      $('#cronRun').addEventListener('click', () => {
        const result = $('#cronResult'); result.textContent = '';
        const expressions = $('#cronInput').value.trim().split(/\s+/);
        if (expressions.length !== 5 || expressions.some((field) => !/^[\d,*/-]+$/.test(field))) return toast('Use a valid five-field numeric cron expression.', 'error');
        try {
          const fields = [
            parseCronField(expressions[0], 0, 59), parseCronField(expressions[1], 0, 23),
            parseCronField(expressions[2], 1, 31), parseCronField(expressions[3], 1, 12), parseCronField(expressions[4], 0, 7)
          ];
          const start = new Date(); start.setSeconds(0, 0); start.setMinutes(start.getMinutes() + 1);
          const runs = [];
          for (let i = 0, date = new Date(start); i < 527040 && runs.length < 5; i++, date.setMinutes(date.getMinutes() + 1)) if (cronMatches(date, fields)) runs.push(new Date(date));
          const summary = document.createElement('p');
          summary.textContent = t('Fields: minute={{minute}}, hour={{hour}}, day={{day}}, month={{month}}, weekday={{weekday}}.', {
            minute: expressions[0], hour: expressions[1], day: expressions[2], month: expressions[3], weekday: expressions[4]
          });
          const list = document.createElement('ol'); runs.forEach((date) => { const item = document.createElement('li'); item.textContent = date.toLocaleString(locale()); list.appendChild(item); });
          result.append(summary, runs.length ? list : document.createTextNode(t('No matching time was found in the next year.')));
        } catch (error) { toast(error.message || 'Use a valid five-field numeric cron expression.', 'error'); }
      });
      $('#cronRun').click();
    });
  }

  function initUnixPermissions() {
    render(`<div class="tool-split"><div class="tool-col"><label class="form-label" for="permOctal">Octal permissions</label><input id="permOctal" class="form-control font-mono" inputmode="numeric" maxlength="4" value="644" /><div id="permChecks" class="expansion-permissions ix-dab43f"></div></div><div class="tool-col"><p class="form-label">Symbolic mode</p><output id="permSymbolic" class="pwd-output ix-5fbb09">rw-r--r--</output><p class="form-hint">Toggle a permission or enter a three- or four-digit octal mode (4755, 1777).</p></div></div>`, () => {
      const labels = ['Owner read', 'Owner write', 'Owner execute', 'Group read', 'Group write', 'Group execute', 'Other read', 'Other write', 'Other execute',
        'Set user ID (setuid)', 'Set group ID (setgid)', 'Sticky bit'];
      // Boxes 0-8 are rwx for owner, group and other (bits 8 to 0); 9-11 are the special bits (11 to 9).
      const boxes = labels.map((label, index) => {
        const card = document.createElement('label');
        card.className = 'checkbox-card';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.bit = String(index < 9 ? 8 - index : 20 - index);
        const text = document.createElement('span');
        text.textContent = t(label);
        card.append(box, text);
        $('#permChecks').append(card);
        return box;
      });
      function sync(source) {
        let mode = 0;
        if (source === 'octal') {
          const digits = $('#permOctal').value.replace(/[^0-7]/g, '').slice(-4);
          $('#permOctal').value = digits;
          mode = Number.parseInt(digits || '0', 8);
          boxes.forEach((box) => { box.checked = Boolean((mode >> Number(box.dataset.bit)) & 1); });
        } else {
          mode = boxes.reduce((sum, box) => sum + (box.checked ? 2 ** Number(box.dataset.bit) : 0), 0);
          $('#permOctal').value = mode.toString(8).padStart(mode > 0o777 ? 4 : 3, '0');
        }
        // ls -l letters: s or t when execute is also set, S or T when it is not.
        const letters = [];
        for (let group = 2; group >= 0; group -= 1) {
          const bits = (mode >> (group * 3)) & 7;
          const special = (mode >> (9 + group)) & 1;
          const exec = bits & 1;
          const mark = group === 0 ? 't' : 's';
          letters.push(bits & 4 ? 'r' : '-', bits & 2 ? 'w' : '-', special ? (exec ? mark : mark.toUpperCase()) : (exec ? 'x' : '-'));
        }
        $('#permSymbolic').textContent = letters.join('');
      }
      $('#permOctal').addEventListener('input', () => sync('octal')); boxes.forEach((box) => box.addEventListener('change', () => sync('boxes'))); sync('octal');
    });
  }

  // Selectors Level 4 specificity: [ids, classes, elements] for each selector of a list.
  const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);
  function splitTopLevel(text, separator) {
    const parts = [];
    let depth = 0;
    let quote = '';
    let start = 0;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (char === '\\') { index += 1; continue; }
      if (quote) { if (char === quote) quote = ''; continue; }
      if (char === '"' || char === "'") quote = char;
      else if (char === '(' || char === '[') depth += 1;
      else if (char === ')' || char === ']') depth -= 1;
      else if (char === separator && depth === 0) { parts.push(text.slice(start, index)); start = index + 1; }
    }
    parts.push(text.slice(start));
    return parts.map((part) => part.trim());
  }
  const maxSpecificity = (list) => list.reduce((best, item) => (item[0] - best[0] || item[1] - best[1] || item[2] - best[2]) > 0 ? item : best, [0, 0, 0]);
  function selectorSpecificity(selector) {
    const total = [0, 0, 0];
    const add = (value) => { total[0] += value[0]; total[1] += value[1]; total[2] += value[2]; };
    const ident = /^(?:\\.|[\w -￿-])+/;
    let index = 0;
    // The text inside a ( ... ) that starts at index, quotes and nesting included.
    const argument = () => {
      let depth = 0;
      let quote = '';
      const start = index;
      for (; index < selector.length; index += 1) {
        const char = selector[index];
        if (char === '\\') { index += 1; continue; }
        if (quote) { if (char === quote) quote = ''; continue; }
        if (char === '"' || char === "'") quote = char;
        else if (char === '(') depth += 1;
        else if (char === ')') { depth -= 1; if (depth === 0) { index += 1; return selector.slice(start + 1, index - 1); } }
      }
      throw new Error('A ( is not closed.');
    };
    while (index < selector.length) {
      const char = selector[index];
      const rest = selector.slice(index);
      if (/[\s>+~,]/.test(char) || rest.startsWith('||')) { index += rest.startsWith('||') ? 2 : 1; continue; }
      if (char === '*' || char === '&') { index += 1; continue; }
      if (char === '#') { index += 1 + (rest.slice(1).match(ident) || [''])[0].length; total[0] += 1; continue; }
      if (char === '.') { index += 1 + (rest.slice(1).match(ident) || [''])[0].length; total[1] += 1; continue; }
      if (char === '[') {
        let quote = '';
        for (index += 1; index < selector.length; index += 1) {
          const inner = selector[index];
          if (inner === '\\') { index += 1; continue; }
          if (quote) { if (inner === quote) quote = ''; } else if (inner === '"' || inner === "'") quote = inner; else if (inner === ']') break;
        }
        if (index >= selector.length) throw new Error('A [ is not closed.');
        index += 1;
        total[1] += 1;
        continue;
      }
      if (char === ':') {
        const element = rest.startsWith('::');
        index += element ? 2 : 1;
        const name = (selector.slice(index).match(ident) || [''])[0];
        index += name.length;
        const lower = name.toLowerCase();
        const args = selector[index] === '(' ? argument() : null;
        if (element || LEGACY_PSEUDO_ELEMENTS.has(lower)) {
          total[2] += 1;
          if (lower === 'slotted' && args !== null) add(maxSpecificity(splitTopLevel(args, ',').map(selectorSpecificity)));
        } else if (lower === 'where') {
          // :where() counts for nothing.
        } else if (['is', 'not', 'has', 'matches', '-webkit-any', '-moz-any'].includes(lower) && args !== null) {
          add(maxSpecificity(splitTopLevel(args, ',').map((part) => selectorSpecificity(part.replace(/^[>+~]\s*/, '')))));
        } else {
          total[1] += 1;
          const of = args !== null && /^nth-(last-)?child$/.test(lower) ? args.match(/\sof\s+([\s\S]+)$/i) : null;
          if (of) add(maxSpecificity(splitTopLevel(of[1], ',').map(selectorSpecificity)));
          if (args !== null && /^host(-context)?$/.test(lower)) add(maxSpecificity(splitTopLevel(args, ',').map(selectorSpecificity)));
        }
        continue;
      }
      const type = rest.match(/^(?:(?:\\.|[\w -￿-])+|\*)?\|?(?:\\.|[\w -￿-])+/);
      if (type) {
        index += type[0].length;
        if (!type[0].endsWith('*')) total[2] += 1;
        continue;
      }
      throw new Error(`Unexpected "${char}" in the selector.`);
    }
    return total;
  }

  function initCssSpecificity() {
    render(`<label class="form-label" for="specificityInput">CSS selector</label><textarea id="specificityInput" class="form-control font-mono" rows="5" placeholder="#app .card:hover > h2::before"></textarea><button class="btn btn-primary ix-dab43f" id="specificityRun">Calculate specificity</button><div id="specificityResult" class="expansion-results ix-dab43f"></div>`, () => {
      $('#specificityRun').addEventListener('click', () => {
        $('#specificityResult').replaceChildren();
        const selector = $('#specificityInput').value.trim(); if (!selector) return toast('Enter a selector.', 'error');
        const legend = t('IDs - classes/attributes/pseudo-classes - elements/pseudo-elements');
        let results;
        try {
          results = splitTopLevel(selector, ',').filter(Boolean).map((part) => [part, selectorSpecificity(part)]);
        } catch (error) {
          return toast(t('The selector is not valid.'), 'error');
        }
        const line = (text) => { const p = document.createElement('p'); p.textContent = text; return p; };
        if (results.length === 1) {
          $('#specificityResult').replaceChildren(line(`${t('Specificity')}: ${results[0][1].join('-')} (${legend})`));
          return;
        }
        // Each selector of a list matches on its own, so each has its own specificity.
        const rows = results.map(([part, value]) => {
          const row = line(`${part}: ${value.join('-')}`);
          row.className = 'font-mono';
          row.dataset.i18nSkip = '';
          return row;
        });
        $('#specificityResult').replaceChildren(line(`${t('Specificity of each selector in the list')} (${legend})`), ...rows);
      });
    });
  }

  function initCssClamp() {
    render(`<div class="tool-split"><div class="tool-col"><label class="form-label" for="clampMin">Minimum size (px)</label><input id="clampMin" type="number" class="form-control" value="16" /><label class="form-label ix-dab43f" for="clampMax">Maximum size (px)</label><input id="clampMax" type="number" class="form-control" value="24" /></div><div class="tool-col"><label class="form-label" for="clampVmin">Minimum viewport (px)</label><input id="clampVmin" type="number" class="form-control" value="320" /><label class="form-label ix-dab43f" for="clampVmax">Maximum viewport (px)</label><input id="clampVmax" type="number" class="form-control" value="1280" /></div></div><button class="btn btn-primary ix-dab43f" id="clampRun">Generate clamp()</button>${outputArea('clampOutput', 4)}`, () => {
      $('#clampRun').addEventListener('click', () => {
        $('#clampOutput').value = '';
        const min = Number($('#clampMin').value), max = Number($('#clampMax').value), vmin = Number($('#clampVmin').value), vmax = Number($('#clampVmax').value);
        if (![min, max, vmin, vmax].every(Number.isFinite) || min > max || vmin >= vmax) return toast('Use valid ascending size and viewport ranges.', 'error');
        const slope = ((max - min) / (vmax - vmin)) * 100; const intercept = min - (slope / 100) * vmin;
        $('#clampOutput').value = `font-size: clamp(${min}px, calc(${slope.toFixed(4)}vw + ${intercept.toFixed(4)}px), ${max}px);`;
      });
      $('#clampRun').click();
    });
  }

  function initJsonMarkdown() {
    render(`<label class="form-label" for="markdownJsonInput">JSON array of objects</label><textarea id="markdownJsonInput" class="form-control font-mono" rows="12" placeholder='[{"name":"Ada","role":"Engineer"}]'></textarea><button class="btn btn-primary ix-dab43f" id="markdownJsonRun">Convert to Markdown table</button>${outputArea('markdownJsonOutput', 14)}`, () => {
      $('#markdownJsonRun').addEventListener('click', () => {
        $('#markdownJsonOutput').value = '';
        try {
          let rows;
          try { rows = JSON.parse($('#markdownJsonInput').value); } catch { throw new Error('The JSON is not valid.'); }
          if (!Array.isArray(rows) || !rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) throw new Error('Use an array of objects.');
          const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
          const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
          // Header names are cells too: a | in a key would start a new column.
          $('#markdownJsonOutput').value = [`| ${keys.map(cell).join(' | ')} |`, `| ${keys.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${keys.map((key) => cell(typeof row[key] === 'object' ? JSON.stringify(row[key]) : row[key])).join(' | ')} |`)].join('\n');
        } catch (error) { toast(error.message || 'Conversion failed.', 'error'); }
      });
    });
  }

  function xmlNodeToObject(node) {
    const object = Object.create(null); // an element may be named constructor or __proto__
    if (node.attributes?.length) for (const attribute of node.attributes) object[`@${attribute.name}`] = attribute.value;
    const children = [...node.children];
    // Text and CDATA sections (<![CDATA[x<y]]>) are both text; CDATA keeps its spaces.
    const text = [...node.childNodes]
      .filter((child) => child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE)
      .map((child) => (child.nodeType === Node.TEXT_NODE ? child.nodeValue.trim() : child.nodeValue)).filter(Boolean).join(' ');
    children.forEach((child) => { const value = xmlNodeToObject(child); const there = object[child.nodeName]; if (there === undefined) object[child.nodeName] = value; else if (Array.isArray(there)) there.push(value); else object[child.nodeName] = [there, value]; });
    if (text) object['#text'] = text;
    return Object.keys(object).length ? object : '';
  }

  function initXmlJson() {
    render(`<label class="form-label" for="xmlJsonInput">XML input</label><textarea id="xmlJsonInput" class="form-control font-mono" rows="12" placeholder="<person id=\"1\"><name>Ada</name></person>"></textarea><button class="btn btn-primary ix-dab43f" id="xmlJsonRun">Convert XML to JSON</button>${outputArea('xmlJsonOutput', 14)}`, () => {
      const output = window.ToolkitLongOutput.attach($('#xmlJsonOutput'), 'JSON');
      $('#xmlJsonRun').addEventListener('click', () => {
        output.show('');
        const parsed = new DOMParser().parseFromString($('#xmlJsonInput').value, 'application/xml');
        const error = parsed.querySelector('parsererror'); if (error) return toast('Invalid XML input.', 'error');
        output.show(JSON.stringify({ [parsed.documentElement.nodeName]: xmlNodeToObject(parsed.documentElement) }, null, 2));
      });
    });
  }

  function initCsvViewer() {
    render(`<label class="form-label" for="csvViewerInput">CSV input</label><textarea id="csvViewerInput" class="form-control font-mono" rows="9" placeholder="name,role\nAda,Engineer"></textarea><button class="btn btn-primary ix-dab43f" id="csvViewerRun">Preview CSV</button><div id="csvViewerResult" class="expansion-table-wrap ix-dab43f"></div>`, () => {
      $('#csvViewerRun').addEventListener('click', () => {
        $('#csvViewerResult').replaceChildren();
        let rows;
        try { rows = window.ToolkitCsv.parse($('#csvViewerInput').value).filter((row) => row.some((cell) => cell !== '')); } catch (error) { return toast(error.message, 'error'); }
        if (!rows.length) return toast('Enter CSV data.', 'error');
        const table = document.createElement('table'); table.className = 'expansion-table';
        rows.forEach((row, index) => { const tr = document.createElement('tr'); row.forEach((cell) => { const cellEl = document.createElement(index ? 'td' : 'th'); cellEl.textContent = cell; tr.appendChild(cellEl); }); table.appendChild(tr); });
        table.dataset.i18nSkip = ''; // the cells are data, not words of the page
        $('#csvViewerResult').replaceChildren(table);
      });
    });
  }

  function initUnicodeInspector() {
    render(`<label class="form-label" for="unicodeInput">Text</label><textarea id="unicodeInput" class="form-control" rows="6" placeholder="Hello 👋"></textarea><label class="form-label ix-dab43f" for="unicodeForm">Normalization form</label><select id="unicodeForm" class="form-control form-select"><option>NFC</option><option>NFD</option><option>NFKC</option><option>NFKD</option></select><button class="btn btn-primary ix-dab43f" id="unicodeRun">Inspect and normalize</button>${outputArea('unicodeOutput', 14)}`, () => {
      $('#unicodeRun').addEventListener('click', () => {
        const text = $('#unicodeInput').value; const form = $('#unicodeForm').value; const normalized = text.normalize(form);
        const points = [...text].map((character, index) => `${String(index + 1).padStart(3, ' ')}  U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}  ${character}`).join('\n');
        $('#unicodeOutput').value = `${t('Normalized ({{form}}):', { form })} ${normalized}\n\n${t('Code points:')}\n${points || t('(empty input)')}`;
      });
    });
  }

  function initTimeZone() {
    render(`<label class="form-label" for="zoneDate">Date and time</label><input id="zoneDate" type="datetime-local" class="form-control" /><label class="form-label ix-dab43f" for="zoneList">Time zones (one per line)</label><textarea id="zoneList" class="form-control font-mono" rows="7">UTC\nEurope/Istanbul\nEurope/London\nAmerica/New_York\nAmerica/Los_Angeles\nAsia/Tokyo\nAustralia/Sydney</textarea><button class="btn btn-primary ix-dab43f" id="zoneRun">Convert time zones</button><div id="zoneResult" class="expansion-results ix-dab43f" data-i18n-skip></div>`, () => {
      const local = new Date(); local.setMinutes(local.getMinutes() - local.getTimezoneOffset()); $('#zoneDate').value = local.toISOString().slice(0, 16);
      $('#zoneRun').addEventListener('click', () => {
        const result = $('#zoneResult'); result.textContent = '';
        const date = new Date($('#zoneDate').value); if (Number.isNaN(date.getTime())) return toast('Choose a date and time.', 'error');
        const zones = $('#zoneList').value.split('\n').map((zone) => zone.trim()).filter(Boolean);
        zones.forEach((zone) => { const row = document.createElement('p'); try { row.textContent = `${zone}: ${new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeStyle: 'long', timeZone: zone }).format(date)}`; } catch { row.textContent = `${zone}: ${t('unsupported time zone')}`; } result.appendChild(row); });
      });
      $('#zoneRun').click();
    });
  }

  function initDateDuration() {
    render(`<div class="tool-split"><div><label class="form-label" for="durationStart">Start date</label><input id="durationStart" type="date" class="form-control" /></div><div><label class="form-label" for="durationEnd">End date</label><input id="durationEnd" type="date" class="form-control" /></div></div><button class="btn btn-primary ix-dab43f" id="durationRun">Calculate duration</button><div id="durationResult" class="expansion-results ix-dab43f"></div>`, () => {
      // Today in the visitor's time zone; toISOString() alone gives the UTC date.
      const now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
      const today = now.toISOString().slice(0, 10); $('#durationStart').value = today; $('#durationEnd').value = today;
      $('#durationRun').addEventListener('click', () => {
        $('#durationResult').textContent = '';
        const start = new Date(`${$('#durationStart').value}T00:00:00Z`), end = new Date(`${$('#durationEnd').value}T00:00:00Z`); if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return toast('Choose both dates.', 'error');
        const days = Math.abs(Math.round((end - start) / 86400000));
        $('#durationResult').textContent = t('{{days}} day{{daySuffix}} • {{weeks}} weeks • {{months}} whole average months', {
          days, daySuffix: days === 1 ? '' : 's', weeks: (days / 7).toFixed(2), months: Math.floor(days / 30.4375)
        });
      });
      $('#durationRun').click();
    });
  }

  function initImageCompressor() {
    render(`<label class="form-label" for="imageCompressInput">Image files</label><div class="file-picker-row"><div class="file-picker"><input id="imageCompressInput" type="file" class="sr-only file-picker__input" accept="image/*" multiple aria-describedby="imageCompressFileName" /><label class="btn btn-secondary file-picker__trigger" for="imageCompressInput"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 16V3m0 0L7 8m5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg><span>Choose image files</span></label><span class="file-picker__name" id="imageCompressFileName" data-i18n-skip aria-live="polite">No file selected</span></div></div><p class="ic-hint">Drop images here too. Each is read and re-encoded on this device; the copies carry no EXIF metadata or location.</p><div class="ic-options"><div><label class="form-label" for="imageMaxWidth">Maximum width</label><input id="imageMaxWidth" type="number" class="form-control" value="1920" min="1" /></div><div><label class="form-label" for="imageMaxHeight">Maximum height</label><input id="imageMaxHeight" type="number" class="form-control" min="1" placeholder="No limit" /></div><div><label class="form-label" for="imageQuality">Quality (1-100)</label><input id="imageQuality" type="number" class="form-control" value="82" min="1" max="100" /></div><div><label class="form-label" for="imageFormat">Output format</label><select id="imageFormat" class="form-control form-select"><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option><option value="image/png">PNG</option></select></div><div><label class="form-label" for="imageTargetKb">Target size (KB, optional)</label><input id="imageTargetKb" type="number" class="form-control" min="5" placeholder="e.g. 200" /></div></div><button class="btn btn-primary ix-dab43f" id="imageCompressRun">Compress images</button><div id="imageCompressResult" class="expansion-results ix-dab43f" hidden></div><div id="imageCompare" class="ic-compare" hidden><div class="ic-compare__stage" id="imageCompareStage"><img id="imageCompareAfter" alt="" /><img id="imageCompareBefore" alt="" class="ic-compare__before" /></div><label class="form-label" for="imageCompareSlider">Original ← → Compressed</label><input id="imageCompareSlider" type="range" min="0" max="100" value="50" class="ic-compare__slider" /></div>`, () => {
      const input = $('#imageCompressInput');
      const fileName = $('#imageCompressFileName');
      const result = $('#imageCompressResult');
      const compare = $('#imageCompare');
      const before = $('#imageCompareBefore');
      const after = $('#imageCompareAfter');
      const slider = $('#imageCompareSlider');
      let files = [];
      // Object URLs of the current results; the previous run's are revoked.
      let live = [];

      function updateFileName() {
        fileName.textContent = !files.length ? t('No file selected')
          : files.length === 1 ? files[0].name : t('{{count}} files selected', { count: files.length });
        fileName.title = files.map((file) => file.name).join(', ');
      }
      function take(list) {
        files = [...list].filter((file) => file.type.startsWith('image/'));
        updateFileName();
      }
      updateFileName();
      input.addEventListener('change', () => take(input.files));
      window.addEventListener('toolkit:languagechange', updateFileName);
      app.addEventListener('dragover', (event) => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); });
      app.addEventListener('drop', (event) => {
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        take(event.dataTransfer.files);
      });

      // AVIF only where this browser can encode it.
      const probe = document.createElement('canvas');
      probe.width = probe.height = 1;
      probe.toBlob((blob) => {
        if (blob && blob.type === 'image/avif') {
          const option = document.createElement('option');
          option.value = 'image/avif';
          option.textContent = 'AVIF';
          $('#imageFormat').append(option);
        }
      }, 'image/avif');

      const encode = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
      const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

      // JPEG has no transparency: transparent pixels would turn black, so they
      // are drawn on white, as the other image tools do.
      function draw(bitmap, scale, opaque) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        if (opaque) {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return canvas;
      }

      /* One image: scale to the limits, encode; with a target size, find the
         highest quality that fits (binary search), and shrink the image when
         even the lowest quality does not. */
      async function compress(file, options) {
        const bitmap = await createImageBitmap(file);
        let scale = Math.min(1, options.maxWidth / bitmap.width, options.maxHeight / bitmap.height);
        const opaque = options.type === 'image/jpeg';
        let canvas = draw(bitmap, scale, opaque);
        const lossy = options.type !== 'image/png';
        let blob = await encode(canvas, options.type, options.quality);
        if (!blob || blob.type !== options.type) throw new Error('This format is not supported by your browser.');
        let reached = null;
        if (options.target && lossy) {
          for (let attempt = 0; attempt < 6 && blob.size > options.target; attempt += 1) {
            let low = 0.05;
            let high = options.quality;
            let best = await encode(canvas, options.type, low);
            if (best.size <= options.target) {
              for (let step = 0; step < 7; step += 1) {
                const middle = (low + high) / 2;
                const candidate = await encode(canvas, options.type, middle);
                if (candidate.size <= options.target) { best = candidate; low = middle; } else high = middle;
              }
              blob = best;
              break;
            }
            scale *= 0.85;
            canvas = draw(bitmap, scale, opaque);
            blob = await encode(canvas, options.type, options.quality);
          }
          reached = blob.size <= options.target;
        }
        const out = { width: bitmap.width, height: bitmap.height, newWidth: canvas.width, newHeight: canvas.height, blob, reached };
        bitmap.close();
        return out;
      }

      $('#imageCompressRun').addEventListener('click', async () => {
        if (!files.length) return toast('Choose an image file.', 'error');
        const type = $('#imageFormat').value;
        const options = {
          type,
          maxWidth: Math.max(1, Number($('#imageMaxWidth').value) || Infinity),
          maxHeight: Math.max(1, Number($('#imageMaxHeight').value) || Infinity),
          quality: Math.min(1, Math.max(0.01, Number($('#imageQuality').value) / 100)),
          target: Number($('#imageTargetKb').value) > 0 ? Number($('#imageTargetKb').value) * 1024 : 0
        };
        live.forEach((url) => URL.revokeObjectURL(url));
        live = [];
        result.textContent = '';
        result.hidden = false;
        compare.hidden = true;
        const extension = type.split('/')[1];
        const outputs = [];
        let total = 0;
        let saved = 0;
        for (const file of files) {
          const row = document.createElement('div');
          row.className = 'ic-row';
          const name = document.createElement('p');
          name.className = 'ic-row__name';
          name.dataset.i18nSkip = '';
          name.textContent = file.name;
          row.append(name);
          try {
            const done = await compress(file, options);
            const info = document.createElement('p');
            const change = Math.round((1 - done.blob.size / file.size) * 100);
            info.textContent = `${done.width}×${done.height} → ${done.newWidth}×${done.newHeight}; ${kb(file.size)} → ${kb(done.blob.size)} (${change >= 0 ? '−' : '+'}${Math.abs(change)}%)`;
            if (done.reached === false) info.textContent += ` ${t('Target size not reached.')}`;
            if (done.blob.size >= file.size) info.textContent += ` ${t('This is not smaller than the original; keep the original file.')}`;
            const href = URL.createObjectURL(done.blob);
            live.push(href);
            const base = file.name.replace(/\.[^.]+$/, '');
            const download = files.length === 1 ? `compressed.${extension}` : `${base}-compressed.${extension}`;
            const link = document.createElement('a');
            link.className = 'btn btn-secondary btn--sm';
            link.href = href;
            link.download = download;
            link.textContent = t('Download');
            const look = document.createElement('button');
            look.type = 'button';
            look.className = 'btn btn--ghost btn--sm';
            look.textContent = t('Compare');
            look.addEventListener('click', () => {
              const original = URL.createObjectURL(file);
              live.push(original);
              before.src = original;
              after.src = href;
              compare.hidden = false;
              slider.value = '50';
              slider.dispatchEvent(new Event('input'));
              compare.scrollIntoView({ block: 'nearest' });
            });
            const actions = document.createElement('div');
            actions.className = 'ic-row__actions';
            actions.append(link, look);
            row.append(info, actions);
            outputs.push({ name: download, blob: done.blob });
            total += file.size;
            saved += file.size - done.blob.size;
          } catch (error) {
            const info = document.createElement('p');
            info.className = 'ic-row__error';
            info.textContent = t(error.message === 'This format is not supported by your browser.' ? error.message : 'The selected file could not be read as an image.');
            row.append(info);
          }
          result.append(row);
        }
        if (outputs.length > 1) {
          const summary = document.createElement('p');
          summary.className = 'ic-summary';
          summary.textContent = t('{{count}} images: {{before}} → {{after}}', { count: outputs.length, before: kb(total), after: kb(total - saved) });
          const all = document.createElement('button');
          all.type = 'button';
          all.className = 'btn btn-primary btn--sm';
          all.textContent = t('Download all (ZIP)');
          all.addEventListener('click', async () => {
            if (!window.ToolkitZip) {
              await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                // Beside utils.js, with the same release version, on English and Turkish pages.
                script.src = document.querySelector('script[src*="assets/js/core/utils.js"]').src.replace('utils.js', 'zip.js');
                script.onload = resolve;
                script.onerror = reject;
                document.head.append(script);
              });
            }
            const entries = await Promise.all(outputs.map(async (item) => ({ name: item.name, data: new Uint8Array(await item.blob.arrayBuffer()) })));
            const url = URL.createObjectURL(window.ToolkitZip.zip(entries));
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'compressed-images.zip';
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          });
          result.prepend(summary, all);
        }
      });

      slider.addEventListener('input', () => {
        before.style.setProperty('clip-path', `inset(0 ${100 - Number(slider.value)}% 0 0)`);
      });
    });
  }

  function initSitemapGenerator() {
    render(`<label class="form-label" for="sitemapUrls">URLs (one per line)</label><textarea id="sitemapUrls" class="form-control font-mono" rows="11" placeholder="https://example.com/\nhttps://example.com/about"></textarea><div class="tool-split ix-dab43f"><div><label class="form-label" for="sitemapFreq">Change frequency</label><select id="sitemapFreq" class="form-control form-select"><option value="weekly">weekly</option><option value="monthly">monthly</option><option value="daily">daily</option></select></div><div><label class="form-label" for="sitemapPriority">Priority</label><select id="sitemapPriority" class="form-control form-select"><option>0.8</option><option>1.0</option><option>0.5</option></select></div></div><div class="btn-row ix-dab43f"><button class="btn btn-primary" id="sitemapRun">Generate sitemap.xml</button><button class="btn btn-secondary" id="sitemapDownload">Download</button></div>${outputArea('sitemapOutput', 14)}`, () => {
      const output = window.ToolkitLongOutput.attach($('#sitemapOutput'), 'XML');
      $('#sitemapRun').addEventListener('click', () => {
        output.show('');
        try {
          const urls = [...new Set($('#sitemapUrls').value.split('\n').map((line) => line.trim()).filter(Boolean).map((value) => {
            let url;
            try { url = new URL(value); } catch { throw new Error('Each line must be a full URL such as https://example.com/page.'); }
            if (!/^https?:$/.test(url.protocol)) throw new Error('Each line must be a full URL such as https://example.com/page.');
            return url.href;
          }))];
          if (!urls.length) throw new Error('Enter at least one absolute URL.');
          const escapeXml = (value) => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&apos;', '"': '&quot;' }[character]));
          output.show(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url>\n    <loc>${escapeXml(url)}</loc>\n    <changefreq>${$('#sitemapFreq').value}</changefreq>\n    <priority>${$('#sitemapPriority').value}</priority>\n  </url>`).join('\n')}\n</urlset>`);
        } catch (error) { toast(error.message || 'Sitemap generation failed.', 'error'); }
      });
      $('#sitemapDownload').addEventListener('click', () => output.text() ? download('sitemap.xml', output.text(), 'application/xml;charset=utf-8') : toast('Generate a sitemap first.', 'error'));
    });
  }

  function hexToRgb(hex) {
    const value = hex.replace('#', ''); if (!/^[\da-f]{6}$/i.test(value)) throw new Error('Use a six-digit hex color.');
    return [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255);
  }

  function luminance(hex) {
    return hexToRgb(hex).map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  }

  function initColorContrast() {
    render(`<div class="tool-split"><div><label class="form-label" for="contrastForeground">Foreground</label><input id="contrastForeground" type="color" class="form-control" value="#ffffff" /></div><div><label class="form-label" for="contrastBackground">Background</label><input id="contrastBackground" type="color" class="form-control" value="#111827" /></div></div><button class="btn btn-primary ix-dab43f" id="contrastRun">Check contrast</button><div id="contrastResult" class="expansion-results ix-dab43f"></div>`, () => {
      $('#contrastRun').addEventListener('click', () => {
        try {
          const ratio = (Math.max(luminance($('#contrastForeground').value), luminance($('#contrastBackground').value)) + 0.05) / (Math.min(luminance($('#contrastForeground').value), luminance($('#contrastBackground').value)) + 0.05);
          $('#contrastResult').textContent = t('Contrast ratio: {{ratio}}:1\nNormal text AA: {{normalAa}} • AAA: {{normalAaa}}\nLarge text AA: {{largeAa}} • AAA: {{largeAaa}}', {
            // Rounded down, as WCAG compares the exact ratio: 4.497 shows 4.49, not a passing-looking 4.50.
            ratio: (Math.floor(ratio * 100) / 100).toFixed(2), normalAa: t(ratio >= 4.5 ? 'Pass' : 'Fail'), normalAaa: t(ratio >= 7 ? 'Pass' : 'Fail'),
            largeAa: t(ratio >= 3 ? 'Pass' : 'Fail'), largeAaa: t(ratio >= 4.5 ? 'Pass' : 'Fail')
          });
        } catch (error) { toast(error.message, 'error'); }
      });
      $('#contrastRun').click();
    });
  }

  const initializers = {
    'aes-gcm': initAesGcm, 'rsa-keypair': initRsaKeypair, 'pem-jwk': initPemJwk, 'certificate-inspector': initCertificateInspector, 'totp': initTotp,
    'csp-generator': initCspGenerator, 'curl-builder': initCurlBuilder, 'http-header-analyzer': initHeaderAnalyzer, 'cron-assistant': initCronAssistant,
    'unix-permissions': initUnixPermissions, 'css-specificity': initCssSpecificity, 'css-clamp': initCssClamp,
    'json-to-markdown': initJsonMarkdown, 'xml-to-json': initXmlJson, 'csv-viewer': initCsvViewer, 'unicode-inspector': initUnicodeInspector,
    'time-zone-converter': initTimeZone, 'date-duration': initDateDuration, 'image-compressor': initImageCompressor, 'sitemap-generator': initSitemapGenerator,
    'color-contrast': initColorContrast
  };

  initializers[tool]?.();
  window.addEventListener('toolkit:languagechange', () => {
    app.querySelector('#cronRun, #zoneRun, #durationRun, #contrastRun')?.click();
  });
}());
