(function initUserAgent() {
  'use strict';

  const t = (key) => window.ToolkitI18n?.t(key) || key;

  // Order matters: browsers built on Chrome also send "Chrome/", and every iOS browser sends "Safari/".
  const BROWSERS = [
    { name: 'Edge', rx: /Edg(?:e|A|iOS)?\/([\d.]+)/ },
    { name: 'Opera', rx: /(?:OPR|OPiOS|Opera)\/([\d.]+)/ },
    { name: 'Samsung Internet', rx: /SamsungBrowser\/([\d.]+)/ },
    { name: 'Yandex Browser', rx: /YaBrowser\/([\d.]+)/ },
    { name: 'Vivaldi', rx: /Vivaldi\/([\d.]+)/ },
    { name: 'Chrome', rx: /CriOS\/([\d.]+)/ },
    { name: 'Firefox', rx: /FxiOS\/([\d.]+)/ },
    { name: 'Firefox', rx: /Firefox\/([\d.]+)/ },
    { name: 'Chrome', rx: /Chrome\/([\d.]+)/ },
    { name: 'Safari', rx: /Version\/([\d.]+).*Safari\// },
    { name: 'Internet Explorer', rx: /MSIE ([\d.]+)|Trident\/.*rv:([\d.]+)/ }
  ];

  // Crawlers and command-line clients: the first group is the name, the second the version.
  const CLIENTS = [
    /(curl|Wget|python-requests|python-urllib3|Go-http-client|okhttp|PostmanRuntime|axios|node-fetch|HTTPie|libwww-perl|Java)\/([\d.]+)/i,
    /([A-Za-z-]*(?:bot|crawler|spider)[A-Za-z-]*)\/([\d.]+)/i
  ];

  const WINDOWS = { '10.0': 'Windows 10 or 11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7', '6.0': 'Windows Vista', '5.1': 'Windows XP' };

  function detectOs(ua) {
    const windows = ua.match(/Windows NT ([\d.]+)/);
    if (windows) return { os: WINDOWS[windows[1]] || 'Windows', osVersion: WINDOWS[windows[1]] ? '' : `NT ${windows[1]}` };
    const ios = ua.match(/(?:iPhone|iPad|iPod)(?:.*? OS ([\d_]+))?/);
    if (ios) return { os: /iPad/.test(ua) ? 'iPadOS' : 'iOS', osVersion: (ios[1] || '').replace(/_/g, '.') };
    const android = ua.match(/Android(?: ([\d.]+))?/);
    if (android) return { os: 'Android', osVersion: android[1] || '' };
    if (/CrOS/.test(ua)) return { os: 'ChromeOS', osVersion: '' };
    const mac = ua.match(/Mac OS X(?: ([\d_.]+))?/);
    if (mac) return { os: 'macOS', osVersion: (mac[1] || '').replace(/_/g, '.') };
    if (/Linux|X11/.test(ua)) return { os: 'Linux', osVersion: '' };
    return { os: 'Unknown', osVersion: '' };
  }

  function detect(ua) {
    let browser = 'Unknown';
    let browserVersion = '';
    for (const { name, rx } of BROWSERS) {
      const match = ua.match(rx);
      if (match) { browser = name; browserVersion = match[1] || match[2] || ''; break; }
    }
    let client = null;
    for (const rx of CLIENTS) {
      const match = ua.match(rx);
      if (match) { client = match; break; }
    }
    if (client && (browser === 'Unknown' || /bot|crawler|spider/i.test(client[1]))) {
      browser = client[1];
      browserVersion = client[2];
    }

    const { os, osVersion } = detectOs(ua);
    const ios = os === 'iOS' || os === 'iPadOS';

    let engine = 'Unknown';
    if (/Trident\//.test(ua)) engine = 'Trident';
    else if (ios && /AppleWebKit/.test(ua)) engine = 'WebKit'; // Apple requires WebKit for every iOS browser.
    else if (/Chrome\//.test(ua)) engine = 'Blink';
    else if (/Gecko\/\d/.test(ua)) engine = 'Gecko';
    else if (/AppleWebKit/.test(ua)) engine = 'WebKit';

    let device = 'Desktop';
    if (client) device = 'Bot or script';
    else if (/SmartTV|SMART-TV|Web0S|AppleTV|CrKey|BRAVIA|\bTV\b/.test(ua)) device = 'TV';
    else if (/iPad|Tablet/.test(ua) || (os === 'Android' && !/Mobile/.test(ua))) device = 'Tablet';
    else if (/Mobi|iPhone|iPod|Android/.test(ua)) device = 'Mobile';
    else if (browser === 'Unknown' && os === 'Unknown') device = 'Unknown';

    return { browser, browserVersion, os, osVersion, engine, device };
  }

  window.ToolkitUserAgent = Object.freeze({ detect });

  const uaInput = document.getElementById('uaInput');
  const parseBtn = document.getElementById('uaParseBtn');
  const resultEl = document.getElementById('uaResult');

  if (!uaInput) return;

  // Pre-fill with the current browser's UA.
  uaInput.value = navigator.userAgent;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderResult(data, ua) {
    // Names such as Chrome or Gecko are not translated; the generic words are.
    const rows = [
      ['Browser', data.browser === 'Unknown' ? t('Unknown') : `${data.browser} ${data.browserVersion}`],
      ['OS', `${t(data.os)} ${data.osVersion}`],
      ['Device Type', t(data.device)],
      ['Rendering Engine', t(data.engine)]
    ];
    const grid = element('div', 'ix-5ff90c');
    rows.forEach(([label, value]) => {
      const row = element('div', 'ix-083b22');
      const valueNode = element('div', 'font-mono ix-0efe87', value.trim() || '-');
      valueNode.setAttribute('data-i18n-skip', '');
      row.append(element('div', 'ix-0efce3', t(label)), valueNode);
      grid.append(row);
    });
    const full = element('div', 'ix-9a2a14');
    const fullValue = element('div', 'font-mono ix-fc85fa', ua);
    fullValue.setAttribute('data-i18n-skip', '');
    full.append(element('div', 'ix-0efce3', t('Full UA String')), fullValue);
    resultEl.replaceChildren(grid, full);
  }

  function parse() {
    const ua = uaInput.value.trim() || navigator.userAgent;
    renderResult(detect(ua), ua);
  }

  parseBtn.addEventListener('click', parse);
  parse();
})();
