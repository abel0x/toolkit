/* TOOLKIT: assets/js/core/png.js
   window.ToolkitPng.cleanPng(buffer): a PNG with only the chunks that
   describe the picture. Browsers may add their own to canvas PNGs, such as
   Firefox's deBG, which holds an identifier; text, time and EXIF chunks
   never stay. Shared by the Image Redactor and the Video Frame Extractor. */
(function initPng() {
  'use strict';

  const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'IDAT', 'IEND']);
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  // Takes and returns an ArrayBuffer; anything that is not a whole PNG comes back as it was.
  function cleanPng(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 8 || SIGNATURE.some((value, index) => bytes[index] !== value)) return buffer;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parts = [bytes.subarray(0, 8)];
    for (let position = 8; position + 12 <= bytes.length;) {
      const end = position + 12 + view.getUint32(position);
      if (end > bytes.length) return buffer;
      if (KEEP.has(String.fromCharCode(...bytes.subarray(position + 4, position + 8)))) parts.push(bytes.subarray(position, end));
      position = end;
    }
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out.buffer;
  }

  window.ToolkitPng = Object.freeze({ cleanPng });
})();
