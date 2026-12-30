/* Toolkit: assets/js/tools/executable-inspector.js
   Takes a program or library apart without running it: what it is for, how
   it is protected, what it needs and what stands out.
   assets/js/core/executable.js reads the file and reports codes; the words
   for them are here. No upload. */
(function initExecutableInspector() {
  'use strict';

  const field = (id) => document.getElementById(id);
  const statsEl = field('eiStats');
  if (!statsEl || !window.ToolkitExecutable) return;
  const { open, ExecutableError } = window.ToolkitExecutable;
  const { number, size, hex, create, dropZone, readouts, findings, save, saveName, visible, brief } = window.ToolkitAnalysisUi;
  const t = (key, values) => (window.ToolkitI18n ? window.ToolkitI18n.t(key, values) : key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]));

  const SHOWN = 100;

  const ERRORS = {
    empty: 'This file is empty.', 'too-large': 'This file is larger than 512 MB.', damaged: 'This program is damaged: its headers could not be read.', java: 'This is a compiled Java class, not a program for a processor.', dos: 'This is a program for MS-DOS, which this tool does not take apart.',
    'old-windows': 'This is a program for 16-bit Windows or OS/2, which this tool does not take apart.', script: 'This is a script: a text you can read in any editor.', 'not-executable': 'This is not a program. Windows (EXE, DLL), Linux (ELF) and macOS (Mach-O) files are read.'
  };
  const GONE = 'This file could not be read. It may have been moved or changed; choose it again.';
  const KINDS = { program: 'Program', library: 'Library', object: 'Object file, not yet linked', 'kernel-module': 'Linux kernel module', core: 'Memory of a crashed program', driver: 'Driver', bundle: 'Plug-in', loader: 'Program loader', symbols: 'Debugging symbols', unknown: 'Unknown' };
  const SYSTEMS = { native: 'Windows, without its usual parts', window: 'Windows', console: 'Windows, in a terminal', os2: 'OS/2', posix: 'Windows, POSIX', 'window-ce': 'Windows CE', efi: 'Computer firmware (UEFI)', xbox: 'Xbox', boot: 'Windows start-up' };
  const FACTS = {
    'needs-windows': 'Oldest Windows version', linker: 'Linker version', rights: 'Rights asked for', 'symbols-path': 'Path of the debugging symbols', dotnet: '.NET runtime', 'any-cpu': 'Processor choice', go: 'Written in Go', 'go-build-id': 'Go build number', 'build-id': 'Build number', 'oldest-linux': 'Oldest Linux kernel', static: 'Libraries', loader: 'Loader', 'own-name': 'Name it gives itself',
    'search-path': 'Folders searched for libraries', glibc: 'Oldest C library (glibc)', compiler: 'Compiler', 'module-description': 'Description', 'module-license': 'License', 'module-author': 'Author', 'module-vermagic': 'Kernel it was built for', 'symbol-table': 'Symbols', uuid: 'Build number', 'needs-system': 'Oldest system version', 'made-with': 'Built with system version', identifier: 'Identifier', team: 'Developer team', entitlement: 'Entitlements', reproducible: 'Build date'
  };
  const SYMBOLS = { debug: 'with debugging data', full: 'present', stripped: 'taken out' };
  const RIGHTS = { asInvoker: 'those of the user', highestAvailable: 'the highest the user has', requireAdministrator: 'administrator' };
  const FINDINGS = {
    packer: 'Packed with {{name}}. The real program is unpacked only when it runs, so little of it can be seen here.', packed: 'Code that looks packed or encrypted: {{names}}. What it does cannot be seen here.', 'writable-code': 'Memory that may be both written and run: {{names}}. Code put there by an attacker could run.',
    'exec-stack': 'Data on the stack may run as code.', 'text-relocations': 'The loader changes the code itself while starting it, so the code must be writable for a while.', 'search-path': 'Libraries are looked for in {{path}}, where other users may be able to put their own.', 'entry-outside': 'The program starts at an address outside its code. Packed and damaged files do this.',
    cut: 'The file is shorter than its headers say. A part is missing.', overlay: 'After the end of the program follow {{size}} of other data ({{type}}). Installers do this, and so does hidden data.', 'overlay-unknown': 'After the end of the program follow {{size}} of other data. Installers do this, and so does hidden data.',
    unsigned: 'The program is not signed, so nothing in it says who made it.', 'signature-unreadable': 'There is a signature, but it is damaged and cannot be read.', checksum: 'The checksum in the header does not fit the file. It was changed after it was built, for example by signing it.', 'future-time': 'The build date lies in the future.',
    'tls-callbacks': 'Functions that run before the program itself starts: {{count}}.', encrypted: 'The code is encrypted, as in programs from the App Store.', 'user-name': 'The path of the debugging symbols names a user of the computer it was built on: {{name}}.', limited: 'There are more functions than can be listed. Only the first ones are shown.'
  };
  const SEVERITIES = { danger: 'Danger', warning: 'Warning', info: 'Note' };
  const STATES = { yes: 'switched on', no: 'switched off', partial: 'partly on', unknown: 'cannot be told' };
  const PROTECTIONS = {
    pie: ['Position independent (PIE)', 'The program can be loaded at a different address each time.'], aslr: ['Random addresses (ASLR)', 'The program is loaded at a different address each time.'], 'high-entropy': ['Wide random addresses', 'Uses the whole 64-bit range, which makes addresses harder to guess.'],
    nx: ['Data does not run (NX)', 'Data on the stack cannot run as code.'], dep: ['Data does not run (DEP)', 'Data in memory cannot run as code.'], relro: ['Read-only link tables (RELRO)', 'The table of library functions cannot be changed once the program runs.'],
    canary: ['Stack guard', 'A secret value notices when data overwrites the stack.'], cookie: ['Stack guard (GS)', 'A secret value notices when data overwrites the stack.'], fortify: ['Checked functions (FORTIFY)', 'Copying functions check the size of their target.'],
    cfg: ['Control Flow Guard', 'Calls through pointers may only reach real functions.'], 'safe-seh': ['Listed error handlers (SafeSEH)', 'Only error handlers in a fixed list may run.'], cet: ['Shadow stack (CET)', 'The processor keeps a second copy of return addresses.'], shstk: ['Shadow stack (SHSTK)', 'The processor keeps a second copy of return addresses.'],
    ibt: ['Marked jump targets (IBT)', 'Jumps through pointers may only reach marked places.'], bti: ['Marked jump targets (BTI)', 'Jumps through pointers may only reach marked places.'], pac: ['Signed return addresses (PAC)', 'The processor notices changed return addresses.'], integrity: ['Signature required', 'Windows loads the file only with a valid signature.'], hardened: ['Hardened runtime', 'macOS forbids others to change or debug the running program.']
  };
  const ABILITIES = {
    'other-processes': 'Reach into other programs', keyboard: 'Read the keyboard while other programs are in use', screen: 'Take pictures of the screen', downloads: 'Download files', network: 'Use the network', 'starts-programs': 'Start other programs', registry: 'Change the Windows registry', services: 'Install or change Windows services',
    'detects-debuggers': 'Notice that it is being examined', 'loads-code': 'Load or make code while running', encrypts: 'Encrypt data', rights: 'Change its own rights'
  };
  const VERSION = { 'fixed-file': 'File version (number)', 'fixed-product': 'Product version (number)', CompanyName: 'Company', FileDescription: 'Description', FileVersion: 'File version', InternalName: 'Internal name', LegalCopyright: 'Copyright', LegalTrademarks: 'Trademarks', OriginalFilename: 'Original file name', ProductName: 'Product', ProductVersion: 'Product version', Comments: 'Comments' };

  const errorEl = field('eiError');
  const resultEl = field('eiResult');

  let file = null;
  let program = null;
  let opening = 0;
  let shown = SHOWN;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  const day = (time) => { const value = new Date(time); return Number.isNaN(value.getTime()) ? '-' : value.toISOString().replace('T', ' ').slice(0, 16); };
  const system = () => (program.format === 'PE' ? (SYSTEMS[program.system] ? t(SYSTEMS[program.system]) : `Windows (${program.system})`) : program.system);

  function factValue({ code, value }) {
    if (code === 'static') return t('built in, none needed');
    if (code === 'any-cpu') return t('64 bits where the system has them');
    if (code === 'reproducible') return t('left out, so that every build is the same');
    if (code === 'symbol-table') return t(SYMBOLS[value]);
    if (code === 'rights') return RIGHTS[value] ? t(RIGHTS[value]) : brief(value, 60);
    if (code === 'go' && value === '?') return t('version unknown');
    if (code === 'dotnet' && value === '?') return t('version unknown');
    return brief(value, 400);
  }

  function render() {
    if (!program) return;
    field('eiSource').textContent = `${visible(file.name)} · ${size(file.size)}`;
    field('eiParts').hidden = program.parts.length < 2;
    field('eiPart').replaceChildren(...program.parts.map((part, index) => create('option', { value: index }, `${part.machine} (${size(part.size)})`)));
    field('eiPart').value = String(program.part);
    // Values of one kind, such as compilers and entitlements, share a readout.
    const facts = new Map();
    for (const fact of program.facts) facts.set(fact.code, [...(facts.get(fact.code) || []), factValue(fact)]);
    readouts(statsEl, [
      [t('Kind'), t(KINDS[program.kind])], [t('File format'), `${program.format}, ${t('{{count}} bits', { count: program.bits })}`], [t('Processor'), program.machine], program.system ? [t('System'), system()] : null, [t('Byte order'), program.little ? t('little-endian') : t('big-endian')],
      program.entry === null ? null : [t('Starts at'), hex(program.entry)], program.time === null ? null : [t('Build date'), `${day(program.time * 1000)} UTC`],
      ...[...facts].map(([code, values]) => [t(FACTS[code]), values.slice(0, 40).join(', '), values.join('').length > 24]),
      ...program.version.map(([name, value]) => [VERSION[name] ? t(VERSION[name]) : brief(name, 60), brief(value, 300) || '-', value.length > 24])
    ]);
    findings(field('eiFindings'), program.issues.map(({ level, code, values }) => ({
      level, label: t(SEVERITIES[level]),
      text: t(FINDINGS[code === 'overlay' && !values.type ? 'overlay-unknown' : code], { ...values, size: size(values.size ?? 0), count: number(values.count ?? 0), name: brief(String(values.name ?? ''), 60), names: brief(String(values.names ?? ''), 200), path: brief(String(values.path ?? ''), 200) })
    })));
    field('eiVerdict').textContent = program.issues.some((item) => item.level !== 'info') ? '' : t('Nothing else stands out in how the file is built. That does not say that the program is harmless.');
    field('eiVerdict').hidden = !field('eiVerdict').textContent;
    field('eiGuards').hidden = !program.protections.length;
    field('eiGuardBody').replaceChildren(...program.protections.map(({ code, state }) => create('tr', {}, create('td', { class: 'an-nowrap' }, t(PROTECTIONS[code][0])), create('td', { class: `an-nowrap ${{ yes: 'an-good', no: 'an-warn', partial: 'an-warn', unknown: 'an-muted' }[state]}` }, t(STATES[state])), create('td', { class: 'an-words' }, t(PROTECTIONS[code][1])))));
    field('eiSignature').textContent = signatureText();
    field('eiAble').hidden = !program.abilities.length;
    field('eiAbleBody').replaceChildren(...program.abilities.map(({ code, functions }) => create('tr', {}, create('td', { class: 'an-words' }, t(ABILITIES[code])), create('td', { class: 'an-address' }, functions.join(', ')))));
    field('eiHashes').replaceChildren(...Object.entries(program.hashes).map(([name, value]) => {
      const copy = create('button', { type: 'button', class: 'an-link', 'aria-label': t('Copy {{name}}', { name }) }, t('Copy'));
      copy.addEventListener('click', () => copyToClipboard(value, name));
      return create('tr', {}, create('th', { scope: 'row' }, name), create('td', { class: 'an-address' }, value), create('td', {}, copy));
    }));
    renderViews();
  }

  function signatureText() {
    const { signature } = program;
    if (!signature) return t('There is no signature in this file.');
    if (signature.kind === 'unreadable') return t('There is a signature, but it is damaged and cannot be read.');
    if (signature.kind === 'adhoc') return t('Signed without a name (ad hoc): it shows whether the file was changed, but not who made it.');
    const who = brief(signature.name, 200);
    const parts = [who ? t('The signature names {{name}}.', { name: signature.company && signature.company !== signature.name ? `${who} (${brief(signature.company, 200)})` : who }) : t('There is a signature, but no name could be read from it.')];
    if (signature.issuer) parts.push(t('The certificate was issued by {{name}}.', { name: brief(signature.issuer, 200) }));
    if (signature.from !== null && signature.to !== null) parts.push(t('It is valid from {{from}} to {{to}} (UTC).', { from: day(signature.from), to: day(signature.to) }));
    parts.push(t('Whether the signature is genuine was not checked.'));
    return parts.join(' ');
  }

  /* ---------- Contents ---------- */

  const cell = (text, kind = null) => create('td', { class: kind }, text);
  const rights = (item) => `${item.read ? 'r' : '-'}${item.write ? 'w' : '-'}${item.run ? 'x' : '-'}`;
  const placed = (item) => [cell(brief(item.name, 200) || '-', 'an-address'), cell(hex(item.address), 'an-nowrap'), cell(size(item.size), 'an-number'), cell(size(item.stored), 'an-number'), cell(rights(item), item.write && item.run ? 'an-warn an-nowrap' : 'an-nowrap')];
  const VIEWS = {
    sections: { label: 'Sections', head: ['Name', 'Address', 'Size in memory', 'Size in the file', 'Rights', 'Entropy'], items: () => program.sections, name: (item) => item.name, row: (item) => [...placed(item), cell(item.entropy === null ? '-' : number(item.entropy, 2), item.entropy > 7.2 ? 'an-warn an-number' : 'an-number')] },
    segments: { label: 'Segments', head: ['Name', 'Address', 'Size in memory', 'Size in the file', 'Rights'], items: () => program.segments, name: (item) => item.name, row: placed },
    libraries: { label: 'Libraries needed', head: ['Library', 'Functions', 'Loaded'], items: () => program.libraries.filter((item) => item.name), name: (item) => item.name, row: (item) => [cell(brief(item.name, 300), 'an-address'), cell(number(item.functions.length), 'an-number'), cell(item.delayed ? t('when needed') : t('at the start'))] },
    imports: { label: 'Functions needed', head: ['Function', 'Library'], items: () => needs, name: (item) => `${item[0]} ${item[1]}`, row: (item) => [cell(brief(item[0], 300), 'an-address'), cell(brief(item[1], 300) || t('not said'), 'an-address')] },
    exports: { label: 'Functions offered', head: ['Function'], items: () => program.exports, name: (item) => item, row: (item) => [cell(brief(item, 300), 'an-address')] }
  };
  let needs = [];

  function renderViews() {
    const select = field('eiView');
    const wanted = select.value;
    const names = Object.keys(VIEWS).filter((name) => VIEWS[name].items().length);
    select.replaceChildren(...names.map((name) => create('option', { value: name }, `${t(VIEWS[name].label)} (${number(VIEWS[name].items().length)})`)));
    if (names.includes(wanted)) select.value = wanted;
    select.disabled = !names.length;
    renderView();
  }

  function renderView() {
    const view = VIEWS[field('eiView').value];
    field('eiViewWrap').hidden = !view;
    if (!view) { field('eiMore').hidden = true; field('eiViewCount').textContent = t('This file lists no sections, libraries or functions.'); return; }
    const text = field('eiText').value.trim().toLowerCase();
    const items = view.items().filter((item) => !text || view.name(item).toLowerCase().includes(text));
    field('eiViewHead').replaceChildren(...view.head.map((name) => create('th', { scope: 'col' }, t(name))));
    field('eiViewBody').replaceChildren(...items.slice(0, shown).map((item) => create('tr', {}, ...view.row(item))));
    field('eiViewCount').textContent = t('{{shown}} of {{total}} shown', { shown: number(Math.min(shown, items.length)), total: number(items.length) });
    field('eiViewWrap').hidden = !items.length;
    field('eiMore').hidden = items.length <= shown;
  }

  /* ---------- Saving ---------- */

  function report() {
    const placedAs = ({ name, address, size: length, stored, entropy, ...item }) => ({ name, address: hex(address), size: length, stored, rights: rights(item), entropy: entropy === null || entropy === undefined ? undefined : Number(entropy.toFixed(3)) });
    const time = (value) => (value === null ? undefined : `${day(value).replace(' ', 'T')}Z`);
    return JSON.stringify({
      name: file.name, size: file.size, format: program.format, kind: program.kind, bits: program.bits, machine: program.machine, littleEndian: program.little, system: program.system || undefined, entry: program.entry === null ? undefined : hex(program.entry), built: program.time === null ? undefined : time(program.time * 1000),
      hashes: program.hashes, findings: program.issues.map(({ level, code, values }) => ({ level, code, ...values })), protections: Object.fromEntries(program.protections.map(({ code, state }) => [code, state])),
      signature: program.signature ? { ...program.signature, from: time(program.signature.from), to: time(program.signature.to), checked: false } : null, facts: program.facts.map(({ code, value }) => ({ code, value })), version: Object.fromEntries(program.version), abilities: program.abilities,
      sections: program.sections.slice(0, 5000).map(placedAs), segments: program.segments.slice(0, 5000).map(placedAs), libraries: program.libraries.map(({ name, functions, delayed }) => ({ name: name || undefined, delayed: delayed || undefined, functions })), exports: program.exports
    }, null, 2);
  }

  /* ---------- Opening ---------- */

  // The checksums are made in a worker, so that a large program does not hold the page up.
  const workerUrl = new URL('executable-inspector.worker.js', document.currentScript?.src || window.location.href);
  let stopHash = () => {};
  const hash = (buffer) => new Promise((resolve) => {
    let worker;
    const done = (sums) => { worker?.terminate(); resolve(sums); };
    stopHash = () => done(null);
    try {
      worker = new Worker(workerUrl);
      worker.addEventListener('message', ({ data }) => done(data));
      worker.addEventListener('error', (event) => { event.preventDefault(); done(null); });
      worker.postMessage(buffer, [buffer]);
    } catch { done(null); }
  });

  async function load(next, part = 0) {
    const ticket = (opening += 1);
    stopHash();
    showError('');
    if (!part) resultEl.hidden = true;
    program = null;
    field('eiStatus').textContent = t('Reading the program…');
    let read;
    try { read = await open(next, { part, keepGoing: () => ticket === opening, hash }); } catch (error) {
      if (ticket !== opening) return;
      resultEl.hidden = true;
      field('eiStatus').textContent = '';
      showError(t(error instanceof ExecutableError ? ERRORS[error.code] : GONE));
      return;
    }
    if (ticket !== opening || !read) return;
    file = next;
    program = read;
    needs = program.libraries.flatMap((library) => library.functions.map((name) => [name, library.name]));
    shown = SHOWN;
    field('eiText').value = '';
    render();
    resultEl.hidden = false;
    field('eiStatus').textContent = t('Loaded.');
  }

  // A made-up Windows program: two libraries, code that may be written, a build path, data after its end.
  function sample() {
    const bytes = new Uint8Array(0x800 + 24);
    const view = new DataView(bytes.buffer);
    const u16 = (at, value) => view.setUint16(at, value, true);
    const u32 = (at, value) => view.setUint32(at, value, true);
    const text = (at, words) => { for (let n = 0; n < words.length; n += 1) bytes[at + n] = words.charCodeAt(n); };
    const RVA = 0x2000 - 0x600; // from a place in the second section to its address
    text(0, 'MZ'); u32(60, 0x80); text(0x80, 'PE'); u16(0x84, 0x8664); u16(0x86, 2); u32(0x88, Date.UTC(2026, 0, 15, 9) / 1000); u16(0x94, 240); u16(0x96, 0x22);
    u16(0x98, 0x20b); bytes[0x9a] = 14; bytes[0x9b] = 40; u32(0xa8, 0x1000); u32(0xb0, 0x40000000); u32(0xb4, 1); u32(0xb8, 0x1000); u32(0xbc, 0x200); u16(0xc0, 6); u16(0xc8, 6); u32(0xd0, 0x3000); u32(0xd4, 0x200); u16(0xdc, 3); u16(0xde, 0x8100); u32(0x104, 16);
    text(0x188, '.text'); u32(0x190, 0x400); u32(0x194, 0x1000); u32(0x198, 0x400); u32(0x19c, 0x200); u32(0x1ac, 0xe0000020);
    text(0x1b0, '.rdata'); u32(0x1b8, 0x200); u32(0x1bc, 0x2000); u32(0x1c0, 0x200); u32(0x1c4, 0x600); u32(0x1d4, 0x40000040);
    for (let at = 0x200; at < 0x600; at += 1) bytes[at] = [0x48, 0x83, 0xec, 0x28, 0xc3, 0x90, 0x33, 0xc0][at % 8];
    u32(0x110, 0x600 + RVA); u32(0x114, 60);
    let names = 0x6c0;
    let list = 0x640;
    [['KERNEL32.dll', ['CreateProcessW', 'IsDebuggerPresent', 'ExitProcess']], ['WS2_32.dll', ['WSAStartup', 'connect']]].forEach(([library, functions], index) => {
      text(names, library); u32(0x600 + index * 20 + 12, names + RVA); names += library.length + 1;
      u32(0x600 + index * 20, list + RVA); u32(0x600 + index * 20 + 16, list + RVA);
      for (const name of functions) { u32(list, names + RVA); list += 8; text(names + 2, name); names += name.length + 3; }
      list += 8;
    });
    u32(0x138, 0x770 + RVA); u32(0x13c, 28); u32(0x77c, 2); u32(0x780, 60); u32(0x784, 0x790 + RVA); u32(0x788, 0x790); text(0x790, 'RSDS'); text(0x7a8, 'C:\\Users\\mira\\sample\\sample.pdb');
    text(0x800, 'PK\x03\x04');
    return new File([bytes], 'sample.exe');
  }

  dropZone(field('eiDrop'), field('eiFile'), load);
  field('eiSample').addEventListener('click', () => load(sample()));
  field('eiPart').addEventListener('change', () => { if (file) load(file, Number(field('eiPart').value)); });
  field('eiView').addEventListener('change', () => { shown = SHOWN; field('eiText').value = ''; renderView(); });
  field('eiText').addEventListener('input', () => { shown = SHOWN; if (program) renderView(); });
  field('eiMore').addEventListener('click', () => { shown += 400; renderView(); });
  field('eiCopy').addEventListener('click', () => { if (program) copyToClipboard(report(), 'JSON'); });
  field('eiDownload').addEventListener('click', () => {
    if (!program) return;
    save(new Blob([report()], { type: 'application/json' }), `${saveName(file.name)}-summary.json`);
    window.showToast?.(t('Downloaded!'), 'success');
  });
  window.addEventListener('toolkit:languagechange', render);
}());
