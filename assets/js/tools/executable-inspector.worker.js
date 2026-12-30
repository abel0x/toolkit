/* Toolkit: assets/js/tools/executable-inspector.worker.js
   The checksums of a whole program, away from the page: reading 300 MB takes
   seconds, and Web Crypto first copies all of it. The page hands its bytes over
   and gets them back as { 'SHA-256', 'SHA-1', MD5 } in hexadecimal digits. */
'use strict';

self.window = self; // md5.js puts its functions there
importScripts('../core/md5.js');

const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

self.addEventListener('message', async ({ data }) => {
  try {
    self.postMessage({ 'SHA-256': hex(await crypto.subtle.digest('SHA-256', data)), 'SHA-1': hex(await crypto.subtle.digest('SHA-1', data)), MD5: self.ToolkitMD5.hex(new Uint8Array(data)) });
  } catch {
    self.postMessage(null);
  }
});
