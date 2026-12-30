/* Toolkit: assets/js/core/secret-names.js
   window.ToolkitSecretNames: which names say that their value is a password or
   a key, in several languages, which texts beside such a name are only words of
   a page, and the addresses that carry a key in their path. Shared by the HAR
   Inspector and the Sensitive Data Scanner, so that both know the same names. */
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
  const PASSWORD = new RegExp(`password|passwd|passphrase|passcode|passwort|kennwort|contrasena|wachtwoord|motdepasse|losenord|parola|sifre(?!l)|sifreler(?!ken|se)|motsdepasse|${FOREIGN}|^(?:nova|atual|antiga|confirmar?|repetir)?senha(?:nova|atual)?$|^(?:nueva|actual|confirmar?|repetir)?clave(?:nueva|actual|secreta|acceso)?$|^(?:nowe|stare|powtorz)?haslo$|^(?:nove|stare)?heslo$`);
  const PASSWORD_WHOLE = new Set(['pwd', 'pw', 'passw', 'pswd', 'psw', 'pass', 'pin', 'pincode', 'passe', 'mdp', 'pgpassword', 'mysqlpwd', 'dbpass', 'dbpwd', 'userpass', 'userpwd', 'adminpass', 'sshpass', 'smtppass', 'rootpass', 'psk', 'wpapsk', 'wifipsk', 'wifisecpsk']);
  // Keys by what they are for. "userKeyboard" and "sessionKeyId" are none.
  const KEYS = '(?:api|access|private|auth)key|(?:session|master|user|encryption|decryption|signing|functions?|shared|account|security|servicerole|anon|deploy|recovery|consumer|client|customer|license|webhook)key(?!board|word|id$)|(?:gizli|ozel|api|erisim|sifreleme|imza|oturum|guvenlik|yetki|servis)anahtari?$';
  const CODES = '(?:recovery|backup|mfa|2fa|twofactor|otp|sms|security|verification|authenticator|access|onetime)codes?$|(?:dogrulama|onay|guvenlik|kurtarma|yedek|sms)kodu$';
  const SECRET = new RegExp(`secret(?!ar(?:y|ia)|ions?$|e?$(?<=secrete)|ely$)|${KEYS}|token(?!i[sz](?:e|at|er|ing))|credential|sessid|sessionid|${CODES}|securityanswer`);
  const SECRET_WHOLE = new Set(['auth', 'otp', 'totp', 'sid', 'sig', 'hmac', 'cvv', 'cvc', 'bearer', 'subscriptionkey', 'ocpapimsubscriptionkey', 'salt', 'seedphrase', 'mnemonic', 'codeverifier']);

  const kindOf = (plain) => (PASSWORD.test(plain) || PASSWORD_WHOLE.has(plain) ? 'password' : SECRET.test(plain) || SECRET_WHOLE.has(plain) ? 'secret' : null);
  const CODE = new RegExp(CODES);
  const isCode = (plain) => CODE.test(plain);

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

  window.ToolkitSecretNames = Object.freeze({ squeeze, kindOf, isCode, isLabel, inPaths, PATHS });
}());
