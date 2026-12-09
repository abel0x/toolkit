/* Toolkit: assets/js/tools/device-info.js
   Shows what this browser and device tell a web page: browser, system,
   display, graphics, storage, network, the video, audio and image formats it
   can play or show, the formats it can record, and the web features it has.
   It asks for no permission and sends nothing anywhere; the report can be
   copied or saved to give to a support team. */
(function initDeviceInfo() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  /* Parsing */

  const BROWSERS = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ['Opera', /(?:OPR|OPiOS)\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Vivaldi', /Vivaldi\/([\d.]+)/],
    ['Yandex Browser', /YaBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari\//]
  ];

  // Browser, version, engine and system from a User-Agent string.
  function parseUserAgent(ua = '') {
    let browser = '';
    let version = '';
    for (const [name, pattern] of BROWSERS) {
      const match = ua.match(pattern);
      if (match) { browser = name; version = match[1]; break; }
    }
    const apple = /iPhone|iPad|iPod/.test(ua);
    let engine = '';
    if (apple || (browser === 'Safari')) engine = 'WebKit';
    else if (/Gecko\/\d/.test(ua) && /Firefox\//.test(ua)) engine = 'Gecko';
    else if (/Chrome\/|Chromium\//.test(ua)) engine = 'Blink';
    let os = '';
    const windows = ua.match(/Windows NT ([\d.]+)/);
    const android = ua.match(/Android ([\d.]+)/);
    const ios = ua.match(/(?:iPhone|CPU) OS (\d+)[._](\d+)/);
    if (windows) os = { '10.0': 'Windows 10 or 11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7' }[windows[1]] || `Windows NT ${windows[1]}`;
    else if (android) os = `Android ${android[1]}`;
    else if (/iPad/.test(ua)) os = ios ? `iPadOS ${ios[1]}.${ios[2]}` : 'iPadOS';
    else if (ios) os = `iOS ${ios[1]}.${ios[2]}`;
    else if (/CrOS/.test(ua)) os = 'ChromeOS';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    return { browser, version, engine, os };
  }

  // Windows reports 13 and up for Windows 11 in the User-Agent Client Hints.
  function windowsName(platformVersion) {
    const major = parseInt(platformVersion, 10);
    if (!Number.isFinite(major)) return 'Windows';
    return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows 7, 8 or 8.1';
  }

  function formatBytes(bytes) {
    if (!(bytes >= 0)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
    const digits = unit === 0 || value >= 100 ? 0 : 1;
    return `${new Intl.NumberFormat(document.documentElement.lang || 'en', { maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
  }

  // Plain-text report: one heading per section and one line per item.
  function reportText(sections, title = 'Device report') {
    const lines = [title, ''];
    for (const section of sections) {
      lines.push(section.name);
      for (const [label, value] of section.items) lines.push(`  ${label}: ${value}`);
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  window.ToolkitDeviceInfo = Object.freeze({ parseUserAgent, windowsName, formatBytes, reportText });

  /* Page */

  const field = (id) => document.getElementById(id);
  const sectionsEl = field('diSections');
  const copyBtn = field('diCopy');
  const downloadBtn = field('diDownload');
  const summaryEl = field('diSummary');
  if (!sectionsEl) return;

  const lang = () => document.documentElement.lang || 'en';
  const number = (value, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(value);
  const yes = (value) => t(value ? 'Yes' : 'No');
  // Pixel sizes read as plain numbers, as on the Screen Test: 1920 × 1080.
  const pixels = (value) => String(Math.round(value));
  const media = (query) => Boolean(window.matchMedia && window.matchMedia(query).matches);
  const NOT_REPORTED = 'Not reported';

  const IMAGES = {
    WebP: 'data:image/webp;base64,UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoCAAIAAsBMJaACdLoAA5gA/u5DH+5sc4twV/9tD/9aH/60P+lAAA==',
    AVIF: 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJgAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAgAAAAIAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEAAgAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALm1kYXQSAAoHOAA2kBAgaTIZGUJjBMPPPPNAAACQQMkcYUuNGtYQVLH7IA==',
    'JPEG XL': 'data:image/jxl;base64,/woIkAEAE4gCAGgAtZ/gJYzN9sIgIeEMNi56+OYsjUxnQEIqSQA=',
    'HEIC (iPhone photos)': 'data:image/heic;base64,AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAXxtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoAABAAAAAAAAADQAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/GlwcnAAAADcaXBjbwAAAHVodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQApQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqrprm4CGgwIAAAAyAAAADAIRiAAEABkQBwXPBiQAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAAChjbGFwAAAAAgAAAAEAAAACAAAAAf///8IAAAAC////wgAAAAIAAAAQcGl4aQAAAAADCAgIAAAAGGlwbWEAAAAAAAAAAQABBYECAwWEAAAAPG1kYXQAAAAwKAGvEyFmY0D4EPdn/+u8Ff+Vaz/zN7HpzshHQMDSIICbQEiTXVALFhCAh3alVtz4'
  };

  const VIDEO = [
    ['H.264 (AVC)', 'video/mp4; codecs="avc1.42E01E"'],
    ['H.265 (HEVC)', 'video/mp4; codecs="hvc1.1.6.L93.B0"'],
    ['VP8', 'video/webm; codecs="vp8"'],
    ['VP9', 'video/webm; codecs="vp09.00.10.08"'],
    ['AV1', 'video/mp4; codecs="av01.0.05M.08"']
  ];
  const AUDIO = [
    ['AAC', 'audio/mp4; codecs="mp4a.40.2"'],
    ['MP3', 'audio/mpeg'],
    ['Opus', 'audio/webm; codecs="opus"'],
    ['Vorbis', 'audio/ogg; codecs="vorbis"'],
    ['FLAC', 'audio/flac'],
    ['WAV', 'audio/wav; codecs="1"']
  ];
  const RECORDING = [
    ['WebM video, VP9', 'video/webm;codecs=vp9'],
    ['WebM video, VP8', 'video/webm;codecs=vp8'],
    ['WebM video, AV1', 'video/webm;codecs=av01'],
    ['MP4 video, H.264', 'video/mp4;codecs=avc1'],
    ['WebM audio, Opus', 'audio/webm;codecs=opus'],
    ['Ogg audio, Opus', 'audio/ogg;codecs=opus'],
    ['MP4 audio, AAC', 'audio/mp4;codecs=mp4a.40.2']
  ];

  const css = (rule) => Boolean(window.CSS?.supports?.(rule));
  const FEATURES = [
    ['Service workers (offline use)', () => 'serviceWorker' in navigator],
    ['WebAssembly', () => typeof WebAssembly === 'object'],
    ['Web Workers', () => typeof Worker === 'function'],
    ['WebGL 2', () => {
      const gl = document.createElement('canvas').getContext('webgl2');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return Boolean(gl);
    }],
    ['WebRTC (video calls)', () => typeof RTCPeerConnection === 'function'],
    ['WebCodecs', () => typeof VideoEncoder === 'function'],
    ['Web Audio', () => typeof (window.AudioContext || window.webkitAudioContext) === 'function'],
    ['Web MIDI', () => typeof navigator.requestMIDIAccess === 'function'],
    ['Web Bluetooth', () => 'bluetooth' in navigator],
    ['WebUSB', () => 'usb' in navigator],
    ['Web Serial', () => 'serial' in navigator],
    ['WebHID', () => 'hid' in navigator],
    ['WebXR (VR and AR)', () => 'xr' in navigator],
    ['Gamepad', () => typeof navigator.getGamepads === 'function'],
    ['Vibration', () => typeof navigator.vibrate === 'function'],
    ['Screen capture', () => typeof navigator.mediaDevices?.getDisplayMedia === 'function'],
    ['Picture-in-picture', () => Boolean(document.pictureInPictureEnabled)],
    ['Screen wake lock', () => 'wakeLock' in navigator],
    ['Clipboard', () => typeof navigator.clipboard?.writeText === 'function'],
    ['Web Share', () => typeof navigator.share === 'function'],
    ['File System Access', () => typeof window.showOpenFilePicker === 'function'],
    ['Notifications', () => 'Notification' in window],
    ['Push messages', () => 'PushManager' in window],
    ['Geolocation', () => 'geolocation' in navigator],
    ['Passkeys (WebAuthn)', () => typeof window.PublicKeyCredential === 'function'],
    ['Payment Request', () => typeof window.PaymentRequest === 'function'],
    ['Speech synthesis', () => 'speechSynthesis' in window],
    ['Speech recognition', () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)],
    ['Compression streams', () => typeof window.CompressionStream === 'function'],
    ['View transitions', () => typeof document.startViewTransition === 'function'],
    ['Popover', () => typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype],
    ['CSS container queries', () => css('container-type: inline-size')],
    ['CSS :has()', () => css('selector(:has(a))')],
    ['CSS nesting', () => css('selector(&)')]
  ];

  // [label, value or promise of a value] per section.
  async function highEntropy() {
    const data = navigator.userAgentData;
    if (!data?.getHighEntropyValues) return null;
    try {
      return await data.getHighEntropyValues(['platformVersion', 'architecture', 'bitness', 'model', 'fullVersionList']);
    } catch {
      return null;
    }
  }

  function browserItems(parsed, hints) {
    let name = parsed.browser ? `${parsed.browser} ${parsed.version}`.trim() : t(NOT_REPORTED);
    const brand = hints?.fullVersionList?.find((item) => !/Not.?A.?Brand|Chromium/i.test(item.brand))
      || hints?.fullVersionList?.find((item) => /Chromium/i.test(item.brand));
    if (brand) name = `${brand.brand} ${brand.version}`;
    let zone = '';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
    return [
      ['Browser', name],
      ['Engine', parsed.engine || t(NOT_REPORTED)],
      ['Languages', (navigator.languages || [navigator.language]).filter(Boolean).join(', ') || t(NOT_REPORTED)],
      ['Time zone', zone || t(NOT_REPORTED)],
      ['Cookies', t(navigator.cookieEnabled ? 'Enabled' : 'Blocked')],
      ['Global Privacy Control', navigator.globalPrivacyControl === undefined ? t(NOT_REPORTED) : yes(navigator.globalPrivacyControl)],
      ['Built-in PDF viewer', navigator.pdfViewerEnabled === undefined ? t(NOT_REPORTED) : yes(navigator.pdfViewerEnabled)],
      ['User agent', navigator.userAgent, true]
    ];
  }

  function systemItems(parsed, hints) {
    let os = parsed.os || t(NOT_REPORTED);
    const platform = navigator.userAgentData?.platform;
    if (hints?.platformVersion) {
      if (platform === 'Windows') os = windowsName(hints.platformVersion);
      else if (platform === 'macOS') os = `macOS ${hints.platformVersion.replace(/(\.0)+$/, '')}`;
      else if (platform === 'Android') os = `Android ${hints.platformVersion.replace(/(\.0)+$/, '')}`;
      else if (platform) os = `${platform} ${hints.platformVersion}`;
    }
    const architecture = hints?.architecture ? `${hints.architecture}${hints.bitness ? ` ${hints.bitness}-bit` : ''}` : t(NOT_REPORTED);
    const memory = navigator.deviceMemory ? `${t('at least')} ${number(navigator.deviceMemory)} GB` : t(NOT_REPORTED);
    const pointer = media('(pointer: fine)') ? t('Precise (mouse or trackpad)') : media('(pointer: coarse)') ? t('Touch') : t('None');
    const battery = typeof navigator.getBattery === 'function'
      ? navigator.getBattery().then((state) => `${number(state.level * 100)}%, ${t(state.charging ? 'charging' : 'not charging')}`).catch(() => t(NOT_REPORTED))
      : t(NOT_REPORTED);
    return [
      ['Operating system', os],
      ['Device model', hints?.model || t(NOT_REPORTED)],
      ['Processor architecture', architecture],
      ['Logical processors', navigator.hardwareConcurrency ? number(navigator.hardwareConcurrency) : t(NOT_REPORTED)],
      ['Memory', memory],
      ['Main pointer', pointer],
      ['Touch points', number(navigator.maxTouchPoints || 0)],
      ['Battery', battery]
    ];
  }

  function displayItems() {
    const dpr = window.devicePixelRatio || 1;
    const gamut = media('(color-gamut: rec2020)') ? 'Rec. 2020' : media('(color-gamut: p3)') ? 'Display P3' : media('(color-gamut: srgb)') ? 'sRGB' : t(NOT_REPORTED);
    const scheme = media('(prefers-color-scheme: dark)') ? t('Dark') : t('Light');
    const contrast = media('(prefers-contrast: more)') ? t('More') : media('(prefers-contrast: less)') ? t('Less') : t('No preference');
    return [
      ['Screen', `${pixels(screen.width)} × ${pixels(screen.height)}`],
      ['Pixel ratio', number(dpr, 2)],
      ['Screen in device pixels', `${Math.round(screen.width * dpr)} × ${Math.round(screen.height * dpr)}`],
      ['Browser window', `${pixels(window.innerWidth)} × ${pixels(window.innerHeight)}`],
      ['Colour depth', `${screen.colorDepth}-bit`],
      ['Colour gamut', gamut],
      ['HDR', yes(media('(dynamic-range: high)'))],
      ['Colour scheme', scheme],
      ['Reduced motion', yes(media('(prefers-reduced-motion: reduce)'))],
      ['Contrast', contrast]
    ];
  }

  function graphicsItems() {
    const canvas = document.createElement('canvas');
    let gl = null;
    let version = '';
    try {
      gl = canvas.getContext('webgl2');
      version = gl ? 'WebGL 2' : '';
      if (!gl) { gl = canvas.getContext('webgl'); version = gl ? 'WebGL 1' : ''; }
    } catch {}
    const items = [['WebGL', version || t('Not supported')]];
    if (gl) {
      let vendor = gl.getParameter(gl.VENDOR);
      let renderer = gl.getParameter(gl.RENDERER);
      // Firefox already reports the real names and warns that the extension is deprecated.
      if (!/firefox/i.test(navigator.userAgent)) {
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        if (debug) {
          vendor = gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) || vendor;
          renderer = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) || renderer;
        }
      }
      items.push(['Graphics vendor', vendor || t(NOT_REPORTED)], ['Graphics card', renderer || t(NOT_REPORTED)],
        ['Largest texture', `${pixels(gl.getParameter(gl.MAX_TEXTURE_SIZE))} px`]);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    let gpu = t('Not supported');
    if (navigator.gpu?.requestAdapter) {
      gpu = navigator.gpu.requestAdapter().then(async (adapter) => {
        if (!adapter) return t('Supported, but no adapter is available');
        const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
        const detail = [info?.vendor, info?.architecture].filter(Boolean).join(' ');
        return detail ? `${t('Supported')} (${detail})` : t('Supported');
      }).catch(() => t('Not supported'));
    }
    items.push(['WebGPU', gpu]);
    return items;
  }

  function storageItems() {
    const estimate = navigator.storage?.estimate ? navigator.storage.estimate().catch(() => null) : Promise.resolve(null);
    let local = false;
    try { local = Boolean(window.localStorage); } catch {}
    return [
      ['Storage this site may use', estimate.then((value) => (value?.quota ? formatBytes(value.quota) : t(NOT_REPORTED)))],
      ['Used by this site', estimate.then((value) => (value && value.usage >= 0 ? formatBytes(value.usage) : t(NOT_REPORTED)))],
      ['Kept when space runs low', navigator.storage?.persisted ? navigator.storage.persisted().then(yes).catch(() => t(NOT_REPORTED)) : t(NOT_REPORTED)],
      ['Local storage', yes(local)],
      ['IndexedDB', yes(typeof indexedDB === 'object' && indexedDB !== null)]
    ];
  }

  function networkItems() {
    const connection = navigator.connection;
    const items = [['Online', yes(navigator.onLine)]];
    if (!connection) return [...items, ['Connection', t(NOT_REPORTED)]];
    return [...items,
      ['Connection quality', connection.effectiveType ? connection.effectiveType.toUpperCase() : t(NOT_REPORTED)],
      ['Estimated speed', connection.downlink ? `${number(connection.downlink, 1)} Mbit/s` : t(NOT_REPORTED)],
      ['Round-trip time', connection.rtt ? `${number(connection.rtt)} ms` : t(NOT_REPORTED)],
      ['Data saver', yes(connection.saveData)]];
  }

  const PLAY = { probably: 'Yes', maybe: 'Maybe', '': 'No' };
  function playItems(list, kind) {
    const element = document.createElement(kind);
    return list.map(([name, type]) => {
      const fallback = t(PLAY[element.canPlayType(type)] || 'No');
      if (!navigator.mediaCapabilities?.decodingInfo) return [name, fallback];
      const configuration = kind === 'video'
        ? { type: 'file', video: { contentType: type, width: 1920, height: 1080, bitrate: 5000000, framerate: 30 } }
        : { type: 'file', audio: { contentType: type, channels: '2', bitrate: 128000, samplerate: 48000 } };
      return [name, navigator.mediaCapabilities.decodingInfo(configuration).then((info) => {
        // Media Capabilities is stricter about the type than playback is: trust a playback yes.
        if (!info.supported) return fallback;
        if (kind === 'audio') return t('Yes');
        const notes = [info.smooth ? t('smooth') : '', info.powerEfficient ? t('power efficient') : ''].filter(Boolean);
        return notes.length ? `${t('Yes')}, ${notes.join(', ')}` : t('Yes');
      }).catch(() => fallback)];
    });
  }

  function imageItems() {
    return Object.entries(IMAGES).map(([name, source]) => [name, new Promise((resolve) => {
      const image = new Image();
      const timer = setTimeout(() => resolve(t('No')), 3000);
      image.onload = () => { clearTimeout(timer); resolve(yes(image.naturalWidth === 2)); };
      image.onerror = () => { clearTimeout(timer); resolve(t('No')); };
      image.src = source;
    })]);
  }

  function recordingItems() {
    if (typeof MediaRecorder !== 'function' || !MediaRecorder.isTypeSupported) return [['MediaRecorder', t('Not supported')]];
    return RECORDING.map(([name, type]) => [name, yes(MediaRecorder.isTypeSupported(type))]);
  }

  function featureItems() {
    return FEATURES.map(([name, test]) => {
      let value = false;
      try { value = Boolean(test()); } catch {}
      return [name, yes(value)];
    });
  }

  let sections = [];

  function render() {
    sectionsEl.replaceChildren(...sections.map((section) => {
      const wrap = document.createElement('section');
      wrap.className = 'di-section';
      const heading = document.createElement('h2');
      heading.className = 'control-label di-heading';
      heading.textContent = t(section.name);
      const list = document.createElement('dl');
      list.className = 'dt-stats';
      list.setAttribute('data-i18n-skip', '');
      for (const item of section.items) {
        const group = document.createElement('div');
        group.className = 'dt-stat';
        if (item.wide) group.classList.add('dt-stat--wide');
        const term = document.createElement('dt');
        term.textContent = t(item.label);
        const description = document.createElement('dd');
        description.textContent = item.value;
        if (item.raw) group.classList.add(item.raw === 'Yes' ? 'di-yes' : 'di-no');
        item.element = description;
        item.group = group;
        group.append(term, description);
        list.append(group);
      }
      wrap.append(heading, list);
      return wrap;
    }));
  }

  // Marks a yes/no answer by its English source, whatever the language shown.
  function settle(item, value) {
    item.value = value;
    const text = String(value);
    item.raw = text === t('Yes') || text.startsWith(`${t('Yes')},`) ? 'Yes' : text === t('No') ? 'No' : '';
    if (!item.element) return;
    item.element.textContent = value;
    item.group.classList.toggle('di-yes', item.raw === 'Yes');
    item.group.classList.toggle('di-no', item.raw === 'No');
  }

  async function collect() {
    const parsed = parseUserAgent(navigator.userAgent);
    const hints = await highEntropy();
    const groups = [
      ['Browser', browserItems(parsed, hints)],
      ['System', systemItems(parsed, hints)],
      ['Display', displayItems()],
      ['Graphics', graphicsItems()],
      ['Storage', storageItems()],
      ['Network', networkItems()],
      ['Video formats it can play', playItems(VIDEO, 'video')],
      ['Audio formats it can play', playItems(AUDIO, 'audio')],
      ['Image formats it can show', imageItems()],
      ['Formats it can record', recordingItems()],
      ['Web features', featureItems()]
    ];
    const pending = [];
    sections = groups.map(([name, items]) => ({
      name,
      items: items.map(([label, value, wide]) => {
        const item = { label, wide: Boolean(wide), value: '', raw: '' };
        if (value && typeof value.then === 'function') {
          item.value = t('Checking…');
          pending.push(value.then((result) => settle(item, result), () => settle(item, t(NOT_REPORTED))));
        } else {
          settle(item, String(value));
        }
        return item;
      })
    }));
    render();
    await Promise.all(pending);
    const browser = sections[0].items[0].value;
    const system = sections[1].items[0].value;
    summaryEl.textContent = `${browser} · ${system}`;
    copyBtn.disabled = false;
    downloadBtn.disabled = false;
  }

  function report() {
    const date = new Date();
    return reportText(sections.map((section) => ({
      name: t(section.name),
      items: section.items.map((item) => [t(item.label), item.value])
    })), `${t('Device report')} · ${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  }

  copyBtn.addEventListener('click', () => {
    if (typeof copyToClipboard === 'function') copyToClipboard(report(), 'Report');
  });
  downloadBtn.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([report()], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `device-report-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  // The window size and the online state change while the page is open.
  window.addEventListener('resize', () => {
    const item = sections.find((section) => section.name === 'Display')?.items.find((entry) => entry.label === 'Browser window');
    if (item) settle(item, `${pixels(window.innerWidth)} × ${pixels(window.innerHeight)}`);
  });
  for (const type of ['online', 'offline']) {
    window.addEventListener(type, () => {
      const item = sections.find((section) => section.name === 'Network')?.items.find((entry) => entry.label === 'Online');
      if (item) settle(item, yes(navigator.onLine));
    });
  }

  collect();
}());
