/* Toolkit: assets/js/core/secret-names.js
   window.ToolkitSecretNames: which names say that their value is a password or
   a key, in several languages, which texts beside such a name are only words of
   a page, and the addresses that carry a key in their path. Shared by the HAR
   Inspector, the PCAP Inspector and the Sensitive Data Scanner, so that all know the same names. */
(function initSecretNames() {
  'use strict';

  /* Compared without case, accents, punctuation and a number at the end: client_secret, Client-Secret and
     clientSecret2 are one name, and so are şifre, ŞİFRE and sifre. */
  const squeeze = (name) => {
    // eslint-disable-next-line no-control-regex
    const plain = /^[\x00-\x7f]*$/.test(name) ? name : name.normalize('NFKD').replace(/ı/g, 'i').replace(/[łŁ]/g, 'l');
    return plain.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/\d+$/, '');
  };

  // Words that no other word contains. Those that some do, as "hasLocation" does "haslo", have to be the whole name.
  const FOREIGN = ['пароль', 'парол', '密码', '密碼', 'パスワード', '비밀번호'].map(squeeze).join('|');
  const PASSWORD = new RegExp(`password|passwd|passphrase|passcode|passwort|kennwort|contrasena|wachtwoord|motdepasse|losenord|passwo(?:e)?rter|adgangskode|salasana|kodeord|pwdhash|parola|sifre(?!l)|sifreler(?!ken|se)|motsdepasse|${FOREIGN}|^(?:nova|atual|antiga|confirmar?|repetir)?senhas?(?:nova|atual)?$|^(?:nueva|actual|confirmar?|repetir)?clave(?:nueva|actual|secreta|acceso)?$|^(?:nowe|stare|powtorz)?hasl[oa]$|^(?:nove|stare)?heslo$`);
  const PASSWORD_WHOLE = new Set(['pwd', 'pw', 'passw', 'pswd', 'psw', 'pass', 'pin', 'pincode', 'passe', 'mdp', 'pgpassword', 'mysqlpwd', 'dbpass', 'dbpwd', 'userpass', 'userpwd', 'adminpass', 'sshpass', 'smtppass', 'rootpass', 'psk', 'wpapsk', 'wifipsk', 'wifisecpsk']);
  // Keys by what they are for. "userKeyboard" and "sessionKeyId" are none.
  const KEYS = '(?:api|access|private|auth|priv|ssh|hmac)key|(?:session|master|user|encryption|decryption|signing|functions?|shared|account|security|servicerole|anon|deploy|recovery|consumer|client|customer|license|webhook)key(?!board|word|id$)|(?:gizli|ozel|api|erisim|sifreleme|imza|oturum|guvenlik|yetki|servis)anahtari?$';
  const CODES = '(?:recovery|reset|activation|invite|invitation|backup|mfa|2fa|twofactor|otp|sms|security|verification|authenticator|access|onetime)codes?$|(?:dogrulama|onay|guvenlik|kurtarma|yedek|sms)kodu$';
  const SECRET = new RegExp(`secret(?!ar(?:y|ia)|ions?$|e?$(?<=secrete)|ely$)|${KEYS}|token(?!i[sz](?:e|at|er|ing))|credential|sessid|sessionid|${CODES}|securityanswer`);
  const SECRET_WHOLE = new Set(['auth', 'otp', 'totp', 'sid', 'sig', 'hmac', 'cvv', 'cvc', 'bearer', 'subscriptionkey', 'ocpapimsubscriptionkey', 'salt', 'seedphrase', 'mnemonic', 'codeverifier']);

  const kindOf = (plain) => (PASSWORD.test(plain) || PASSWORD_WHOLE.has(plain) ? 'password' : SECRET.test(plain) || SECRET_WHOLE.has(plain) ? 'secret' : null);
  const CODE = new RegExp(CODES);
  const isCode = (plain) => CODE.test(plain);

  /* ---------- Which names hold a secret ---------- */

  const PART = /jwt|csrf|xsrf|signature|authorization/;
  // Names that only speak about a secret: token_type, tokenUrl, passwordResetEnabled, max_tokens.
  const ABOUT = /(?:type|count|limit|url|uri|endpoint|enabled|disabled|length|size|expiry|expires|expiresin|expiresat|required|policy|hint|label|placeholder|strength|algorithm|format|version|(?:max|min|total|prompt|completion|input|output|remaining|limit|reset|used|cached)tokens)$/;
  const isAbout = (plain) => ABOUT.test(plain);
  const WHOLE = new Set(['session', 'sess', 'pass', 'samlresponse', 'samlrequest', 'assertion', 'clientassertion', 'cardnumber', 'dpop', 'authenticationinfo', 'proxyauthenticationinfo', 'cookie', 'setcookie', 'idtokenhint']);
  // In an address these short names carry keys: ?code= and ?state= of a sign-in, ?key= of an API, ?ticket= of CAS.
  const IN_ADDRESS = new Set(['code', 'state', 'key', 'ticket', 'nonce', 'policy', 'keypairid', 'relaystate', 'authcode', 'loginhint', 'idtokenhint']);

  function secretName(name, inAddress = false) {
    if (name.length > 200) return false;
    const plain = squeeze(name);
    if (WHOLE.has(plain) || (inAddress && IN_ADDRESS.has(plain))) return true;
    return !isAbout(plain) && (kindOf(plain) !== null || PART.test(plain));
  }
  // A name in a form may also be written in an older encoding: contrase%F1a, and %FEifre in Turkish.
  const decodeName = (text) => { try { return decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return text.replace(/%([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))).replace(/[þÞ]/g, 's').replace(/[ýÝ]/g, 'i'); } };

  /* Values that are keys whatever they are called. A JSON Web Token starts only where a word starts
     or after a percent-encoded character, so that a long row of its first letters is read once. "{8}x*" stands for "{8,}", which
     overflows the browser's stack on values of many megabytes. */
  const KEY_FORMS = /(?:(?<![\w-])|(?<=%[0-9A-Fa-f]{2}))(?:eyJ[\w-]{8}[\w-]*\.[\w-]{8}[\w-]*(?:\.[\w-]*){0,3}|gh[oprsu]_[A-Za-z0-9]{30}\w*|github_pat_\w{30}\w*|glpat-[\w-]{18}[\w-]*|[rs]k_(?:live|test)_[A-Za-z0-9]{16}\w*|sk-[\w-]{20}[\w-]*|xox[abeoprs]-[\w-]{10}[\w-]*|(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])|AIza[\w-]{35}|ya29\.[\w-]{20}[\w-]*|npm_[A-Za-z0-9]{36}|SG\.[\w-]{16}[\w-]*\.[\w-]{16}[\w-]*)/g;

  /* ---------- Words of a page beside such a name ---------- */

  const LABEL = /^(?:password|passwort|passcode|passphrase|passe|parola|sifre|contrasena|wachtwoord|kennwort|senha|clave|haslo|heslo|losenord|pin|парол[ья]|密码|密碼)(?:s|n|m|im|niz|nizi|n[iu]n|yi|si|ler|lar)?$/u;
  const STATE = new Set('required invalid incorrect wrong missing blank empty gerekli zorunlu hatali yanlis gecersiz bos erforderlich ungultig falsch requerida incorrecta obligatoire incorrect'.split(' '));
  const WORDS = new Set(('your my the a an enter type new old current confirm confirmation repeat retype again forgot forgotten show hide reset change choose create set and or is are was must be please field optional temporary account user login do does not dont didnt match too short long weak strong cannot can this for to '
    + 'yeni eski mevcut tekrar tekrari girin giriniz girildi onayla onaylayin dogrula dogrulayin sifirla degistir unuttum unuttunuz mu goster gizle lutfen alani cok kisa zayif veya ve '
    + 'ihr ihre dein altes neues aktuelles wiederholen eingeben bestatigen vergessen zurucksetzen andern bitte ist das su tu la el nueva actual confirmar introduzca introduce escriba repetir olvidada olvidado de cambiar es '
    + 'votre mot nouveau ancien confirmer saisissez entrez oublie changer le un est sua nova atual digite esqueceu voer in uw nieuw введите новыи ваш').split(' '));
  // "Password", "Your password", "Yeni şifre", "is required": what a page says, not what someone chose.
  function isLabel(text) {
    if (text.length > 60 || /\p{N}/u.test(text)) return false;
    const words = text.normalize('NFKD').replace(/ı/g, 'i').toLowerCase().replace(/[\p{M}'’]/gu, '').split(/[^\p{L}]+/u).filter(Boolean);
    return words.some((word) => LABEL.test(word) || STATE.has(word)) && words.every((word) => LABEL.test(word) || STATE.has(word) || WORDS.has(word));
  }

  /* ---------- Keys in the path of an address ---------- */

  // A slash as it is, in JSON (\/) or percent-encoded.
  const S = '(?:\\\\?/|%2F)';
  // [words it cannot be without, what stands before the key, the key]
  const PATHS = [
    [['bot'], `${S}bot\\d{5,15}(?::|%3A)`, '[\\w-]{20}[\\w-]*'], // api.telegram.org
    [['webhooks'], `webhooks${S}\\d{15,22}${S}`, '[\\w-]{20}[\\w-]*'], // discord.com
    [['services'], `${S}services${S}T[A-Z0-9]{5,20}${S}B[A-Z0-9]{5,20}${S}`, '[A-Za-z0-9]{12}[A-Za-z0-9]*'], // hooks.slack.com
    [['workflows', 'triggers'], `${S}(?:workflows|triggers)${S}[TE][A-Z0-9]{5,20}(?:${S}[A-Z0-9]{3,30}){1,3}${S}`, '[A-Za-z0-9]{12}[A-Za-z0-9]*'],
    [['IncomingWebhook'], `${S}IncomingWebhook${S}`, `[\\w-]{16}[\\w-]*(?:${S}[\\w-]{8}[\\w-]*){0,3}`], // Microsoft Teams
    [['hooks'], `${S}hooks${S}(?:catch|standard)${S}\\d{3,15}${S}`, '\\w{5}\\w*'], // hooks.zapier.com
    [['with'], `${S}with${S}key${S}`, '[\\w-]{10}[\\w-]*'], // maker.ifttt.com
    [['make.com', 'integromat.com'], `(?:make|integromat)\\.com${S}`, '[a-z0-9]{24}[a-z0-9]*(?![\\w-])']
  ].map(([hints, before, key]) => ({ hints, pattern: new RegExp(`(${before})(${key})`, 'g') }));
  // take(key) gives what stands in its place.
  function inPaths(text, take) {
    let out = text;
    for (const { hints, pattern } of PATHS) if (hints.some((hint) => out.includes(hint))) out = out.replace(pattern, (whole, before, key) => before + take(key));
    return out;
  }

  /* A key for one use may stand in the path of an address: /reset-password/3kT9…. What it is cannot be known,
     so it is pointed out and stays. After a word that speaks of one, 16 letters and digits are enough. */
  const ONCE = /reset|verif|confirm|activat|invit|magic|unsubscribe|token|passw|parola|sifre|signin|login|auth|session|share|recover|dogrula|onay|davet/i;
  const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  // "everywhere": long ones also after any other word.
  function hasKey(path, everywhere = true) {
    const parts = path.split('/').map(decodeName);
    return parts.some((part, index) => {
      if (!/^[\w~+=-]{16}[\w~+=-]*$/.test(part) || !/\d/.test(part) || !/[a-z]/i.test(part)) return false;
      if (index && ONCE.test(parts[index - 1])) return part.length >= 16;
      // Elsewhere numbers of things look alike: only long ones with small and capital letters.
      return everywhere && part.length >= 32 && !UUID.test(part) && /[a-z]/.test(part) && /[A-Z]/.test(part);
    });
  }

  window.ToolkitSecretNames = Object.freeze({ squeeze, kindOf, isCode, isLabel, isAbout, inPaths, secretName, decodeName, hasKey, KEY_FORMS, PATHS });
}());
