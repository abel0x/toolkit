/* Toolkit: assets/js/tools/docker-run-to-compose.js
   docker run commands to a Compose file and back. The command is split the
   way a POSIX shell splits it (quotes, backslash escapes and line
   continuations), every docker run option is known by name so a flag never
   swallows the image, and each option goes to its Compose key. Options with
   no Compose equivalent are listed under the result instead of dropped
   silently. The other way, compose.yaml is read with core/yaml.js. */
(function initDockerRunToCompose() {
  'use strict';

  const t = (key) => (window.ToolkitI18n ? window.ToolkitI18n.t(key) : key);

  class InputError extends Error {}

  // A "$" the shell keeps as text ('$x', \$x, "\$x") is held as this private
  // character, so it can be written as Compose's literal "$$". A bare "$x" is
  // expanded from the environment by both the shell and Compose, so it stays.
  const LITERAL_DOLLAR = '\uE000';

  /* Shell words */

  // Returns commands: arrays of words. Newlines, ; && and || end a command
  // unless escaped; a trailing \ (or ` / ^ from PowerShell and cmd) joins lines.
  function splitCommands(text) {
    const commands = [];
    let words = [];
    let word = '';
    let inWord = false;
    let at = 0;
    const end = () => { if (inWord) { words.push(word); word = ''; inWord = false; } };
    const finish = () => { end(); if (words.length) commands.push(words); words = []; };
    while (at < text.length) {
      const char = text[at];
      if (char === '\\' || ((char === '`' || char === '^') && /^[ \t]*\r?\n/.test(text.slice(at + 1)))) {
        const rest = text.slice(at + 1);
        const newline = /^[ \t]*\r?\n/.exec(rest);
        if (newline) { at += 1 + newline[0].length; continue; }
        if (char === '\\') {
          if (at + 1 < text.length) { word += text[at + 1] === '$' ? LITERAL_DOLLAR : text[at + 1]; inWord = true; }
          at += 2;
          continue;
        }
      }
      if (char === "'") {
        const close = text.indexOf("'", at + 1);
        if (close < 0) throw new InputError('A single quote is not closed.');
        word += text.slice(at + 1, close).replace(/\$/g, LITERAL_DOLLAR);
        inWord = true;
        at = close + 1;
        continue;
      }
      if (char === '"') {
        at += 1;
        inWord = true;
        for (;;) {
          if (at >= text.length) throw new InputError('A double quote is not closed.');
          const inner = text[at];
          if (inner === '"') { at += 1; break; }
          if (inner === '\\' && '"\\$`\n'.includes(text[at + 1])) {
            if (text[at + 1] !== '\n') word += text[at + 1] === '$' ? LITERAL_DOLLAR : text[at + 1];
            at += 2;
            continue;
          }
          word += inner;
          at += 1;
        }
        continue;
      }
      if (char === '#' && !inWord) {
        while (at < text.length && text[at] !== '\n') at += 1;
        continue;
      }
      if (char === '\n' || char === ';') { finish(); at += 1; continue; }
      if ((char === '&' || char === '|') && text[at + 1] === char) { finish(); at += 2; continue; }
      if (char === ' ' || char === '\t' || char === '\r') { end(); at += 1; continue; }
      word += char;
      inWord = true;
      at += 1;
    }
    finish();
    return commands;
  }

  /* docker run options */

  // Options that take a value; everything else in OPTION_FLAGS is a switch.
  const VALUE_OPTIONS = new Set(['add-host', 'annotation', 'attach', 'blkio-weight', 'blkio-weight-device', 'cap-add', 'cap-drop',
    'cgroup-parent', 'cgroupns', 'cidfile', 'cpu-period', 'cpu-quota', 'cpu-rt-period', 'cpu-rt-runtime', 'cpu-shares', 'cpus',
    'cpuset-cpus', 'cpuset-mems', 'detach-keys', 'device', 'device-cgroup-rule', 'device-read-bps', 'device-read-iops',
    'device-write-bps', 'device-write-iops', 'dns', 'dns-option', 'dns-opt', 'dns-search', 'domainname', 'entrypoint', 'env', 'env-file',
    'expose', 'gpus', 'group-add', 'health-cmd', 'health-interval', 'health-retries', 'health-start-interval', 'health-start-period',
    'health-timeout', 'hostname', 'ip', 'ip6', 'ipc', 'isolation', 'kernel-memory', 'label', 'label-file', 'link', 'link-local-ip',
    'log-driver', 'log-opt', 'mac-address', 'memory', 'memory-reservation', 'memory-swap', 'memory-swappiness', 'mount', 'name',
    'network', 'net', 'network-alias', 'net-alias', 'oom-score-adj', 'pid', 'pids-limit', 'platform', 'publish', 'pull', 'restart',
    'runtime', 'security-opt', 'shm-size', 'stop-signal', 'stop-timeout', 'storage-opt', 'sysctl', 'tmpfs', 'ulimit', 'user',
    'userns', 'uts', 'volume', 'volume-driver', 'volumes-from', 'workdir']);
  const SWITCHES = new Set(['detach', 'interactive', 'tty', 'rm', 'init', 'privileged', 'publish-all', 'read-only', 'no-healthcheck',
    'oom-kill-disable', 'sig-proxy', 'quiet', 'disable-content-trust', 'help', 'use-api-socket']);
  const SHORT = { a: 'attach', c: 'cpu-shares', d: 'detach', e: 'env', h: 'hostname', i: 'interactive', l: 'label', m: 'memory',
    p: 'publish', P: 'publish-all', q: 'quiet', t: 'tty', u: 'user', v: 'volume', w: 'workdir' };

  // Words after "docker run" → [{ name, value }] options, the image and its arguments.
  function readRun(words) {
    const options = [];
    let at = 0;
    while (at < words.length) {
      const word = words[at];
      if (word === '--') { at += 1; break; }
      if (!word.startsWith('-') || word === '-') break;
      if (word.startsWith('--')) {
        const eq = word.indexOf('=');
        const name = word.slice(2, eq < 0 ? undefined : eq);
        if (VALUE_OPTIONS.has(name)) {
          if (eq >= 0) options.push({ name, value: word.slice(eq + 1) });
          else {
            if (at + 1 >= words.length) throw new InputError(`--${name} needs a value.`);
            options.push({ name, value: words[at + 1] });
            at += 1;
          }
        } else if (SWITCHES.has(name)) {
          const value = eq < 0 ? 'true' : word.slice(eq + 1);
          options.push({ name, value });
        } else {
          throw new InputError(`Unknown option --${name}.`);
        }
        at += 1;
        continue;
      }
      // -it, -dit, -p8080:80, -e FOO=bar
      const letters = word.slice(1);
      for (let index = 0; index < letters.length; index += 1) {
        const name = SHORT[letters[index]];
        if (!name) throw new InputError(`Unknown option -${letters[index]}.`);
        if (VALUE_OPTIONS.has(name)) {
          const rest = letters.slice(index + 1);
          if (rest) options.push({ name, value: rest.replace(/^=/, '') });
          else {
            if (at + 1 >= words.length) throw new InputError(`-${letters[index]} needs a value.`);
            options.push({ name, value: words[at + 1] });
            at += 1;
          }
          break;
        }
        options.push({ name, value: 'true' });
      }
      at += 1;
    }
    if (at >= words.length) throw new InputError('The command names no image.');
    return { options, image: words[at], args: words.slice(at + 1) };
  }

  // The docker run words of one command, or null if it is not docker run.
  function runWords(command) {
    let words = command.slice();
    while (words.length && (words[0] === 'sudo' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))) words = words.slice(1);
    if (!words.length || !/(^|\/)(docker|podman)(\.exe)?$/.test(words[0])) return null;
    if (words[1] === 'run') return words.slice(2);
    if (words[1] === 'container' && words[2] === 'run') return words.slice(3);
    return null;
  }

  /* To Compose */

  const SPECIAL_NETWORKS = new Set(['host', 'bridge', 'none', 'default']);
  const splitPair = (text, sep = '=') => {
    const at = text.indexOf(sep);
    return at < 0 ? [text, null] : [text.slice(0, at), text.slice(at + 1)];
  };
  // $(pwd)/data, "$PWD"/data and ${PWD}/data mean the folder the command runs in;
  // Compose reads ./data from the folder of compose.yaml.
  function hereRelative(source, notes) {
    const match = source.match(/^(?:\$\(pwd\)|`pwd`|\$\{PWD\}|\$PWD(?![A-Za-z0-9_]))(?=\/|$)/);
    if (!match) return source;
    notes.push('$(pwd) and $PWD paths are written as ./, which Compose reads from the folder of compose.yaml.');
    return `.${source.slice(match[0].length)}` || '.';
  }
  const isNamedVolume = (source) => source && !/^[/.~$]|^[A-Za-z]:[\\/]|^\\\\/.test(source);

  function serviceName(image, name, used) {
    let base = name || image.replace(/@.*$/, '').replace(/:[^/]*$/, '').split('/').pop();
    base = base.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+/, '') || 'app';
    let out = base;
    for (let n = 2; used.has(out); n += 1) out = `${base}-${n}`;
    used.add(out);
    return out;
  }

  function parseUlimit(text) {
    const [name, value] = splitPair(text);
    if (value === null) throw new InputError(`--ulimit ${text} needs name=soft[:hard].`);
    const [soft, hard] = value.split(':');
    const number = (part) => (/^-?\d+$/.test(part) ? Number(part) : part);
    return [name, hard === undefined ? number(soft) : { soft: number(soft), hard: number(hard) }];
  }

  function parseMount(text) {
    const mount = {};
    for (const part of text.split(',')) {
      const [key, value] = splitPair(part);
      const name = key.trim().toLowerCase();
      if (['source', 'src'].includes(name)) mount.source = value;
      else if (['target', 'destination', 'dst'].includes(name)) mount.target = value;
      else if (name === 'type') mount.type = value;
      else if (name === 'readonly' || name === 'ro') mount.read_only = value === null || value === 'true' || value === '1';
      else if (name === 'bind-propagation') mount.bind = { ...(mount.bind || {}), propagation: value };
      else if (name === 'volume-nocopy') mount.volume = { ...(mount.volume || {}), nocopy: value === null || value === 'true' };
      else if (name === 'tmpfs-size') mount.tmpfs = { ...(mount.tmpfs || {}), size: /^\d+$/.test(value) ? Number(value) : value };
      else if (name === 'tmpfs-mode') mount.tmpfs = { ...(mount.tmpfs || {}), mode: value };
      else if (name === 'consistency') mount.consistency = value;
    }
    if (!mount.type) mount.type = 'volume';
    if (!mount.target) throw new InputError(`--mount ${text} has no target.`);
    const order = ['type', 'source', 'target', 'read_only', 'bind', 'volume', 'tmpfs', 'consistency'];
    return Object.fromEntries(order.filter((key) => key in mount).map((key) => [key, mount[key]]));
  }

  function parseGpus(text) {
    const device = { driver: 'nvidia' };
    const value = text.replace(/^"|"$/g, '');
    if (value === 'all') device.count = 'all';
    else if (/^\d+$/.test(value)) device.count = Number(value);
    else {
      for (const part of value.match(/(?:[^,"]|"[^"]*")+/g) || []) {
        const [key, raw] = splitPair(part);
        const item = (raw || '').replace(/"/g, '');
        if (key === 'device') device.device_ids = item.split(',');
        else if (key === 'count') device.count = item === 'all' ? 'all' : Number(item);
        else if (key === 'driver') device.driver = item;
        else if (key === 'capabilities') device.capabilities = item.split(',');
      }
    }
    device.capabilities = device.capabilities || ['gpu'];
    return device;
  }

  // One docker run → { name, service, volumes: [names], networks: [names] }.
  function toService(run, used, notes) {
    const service = {};
    const extra = { volumes: [], networks: [] };
    const push = (key, value) => { (service[key] = service[key] || []).push(value); };
    const set = (path, value) => {
      let node = service;
      path.slice(0, -1).forEach((key) => { node = node[key] = node[key] || {}; });
      node[path[path.length - 1]] = value;
    };
    const environment = [];
    const networkAliases = [];
    let ipv4 = null;
    let ipv6 = null;
    let name = null;
    for (let { name: option, value } of run.options) {
      switch (option) {
        case 'name': name = value; service.container_name = value; break;
        case 'publish': push('ports', value); break;
        case 'publish-all': notes.push('--publish-all (-P) has no Compose key; list the ports under ports.'); break;
        case 'volume': {
          const source = hereRelative(value.split(':')[0], notes);
          if (value.includes(':')) value = source + value.slice(value.indexOf(':'));
          else value = source;
          push('volumes', value);
          if (value.includes(':') && isNamedVolume(source)) extra.volumes.push(source);
          if (!value.includes(':')) notes.push(`-v ${value} makes an anonymous volume; Compose keeps it as is.`);
          break;
        }
        case 'mount': {
          const mount = parseMount(value);
          if (mount.source) mount.source = hereRelative(mount.source, notes);
          push('volumes', mount);
          if (mount.type === 'volume' && isNamedVolume(mount.source)) extra.volumes.push(mount.source);
          break;
        }
        case 'tmpfs': push('tmpfs', value); break;
        case 'volumes-from': push('volumes_from', value); break;
        case 'env': environment.push(value); break;
        case 'env-file': push('env_file', value); break;
        case 'restart': service.restart = value; break;
        case 'network': case 'net':
          if (SPECIAL_NETWORKS.has(value) || /^(container|service):/.test(value)) service.network_mode = value;
          else { extra.networks.push(value); push('networks', value); }
          break;
        case 'network-alias': case 'net-alias': networkAliases.push(value); break;
        case 'ip': ipv4 = value; break;
        case 'ip6': ipv6 = value; break;
        case 'workdir': service.working_dir = value; break;
        case 'user': service.user = value; break;
        case 'hostname': service.hostname = value; break;
        case 'domainname': service.domainname = value; break;
        case 'entrypoint': service.entrypoint = value === '' ? [''] : splitCommands(value)[0] || [value]; break;
        case 'label': { const [key, item] = splitPair(value); set(['labels', key], item === null ? '' : item); break; }
        case 'label-file': push('label_file', value); break;
        case 'annotation': { const [key, item] = splitPair(value); set(['annotations', key], item === null ? '' : item); break; }
        case 'add-host': push('extra_hosts', value); break;
        case 'dns': push('dns', value); break;
        case 'dns-search': push('dns_search', value); break;
        case 'dns-option': case 'dns-opt': push('dns_opt', value); break;
        case 'cap-add': push('cap_add', value); break;
        case 'cap-drop': push('cap_drop', value); break;
        case 'privileged': if (value !== 'false') service.privileged = true; break;
        case 'security-opt': push('security_opt', value); break;
        case 'device': push('devices', value); break;
        case 'device-cgroup-rule': push('device_cgroup_rules', value); break;
        case 'group-add': push('group_add', value); break;
        case 'interactive': if (value !== 'false') service.stdin_open = true; break;
        case 'tty': if (value !== 'false') service.tty = true; break;
        case 'init': if (value !== 'false') service.init = true; break;
        case 'read-only': if (value !== 'false') service.read_only = true; break;
        case 'memory': service.mem_limit = value; break;
        case 'memory-reservation': service.mem_reservation = value; break;
        case 'memory-swap': service.memswap_limit = value; break;
        case 'memory-swappiness': service.mem_swappiness = Number(value); break;
        case 'cpus': service.cpus = Number(value); break;
        case 'cpu-shares': service.cpu_shares = Number(value); break;
        case 'cpuset-cpus': service.cpuset = value; break;
        case 'cpu-period': service.cpu_period = Number(value); break;
        case 'cpu-quota': service.cpu_quota = Number(value); break;
        case 'cpu-rt-period': service.cpu_rt_period = value; break;
        case 'cpu-rt-runtime': service.cpu_rt_runtime = value; break;
        case 'pids-limit': service.pids_limit = Number(value); break;
        case 'oom-kill-disable': if (value !== 'false') service.oom_kill_disable = true; break;
        case 'oom-score-adj': service.oom_score_adj = Number(value); break;
        case 'shm-size': service.shm_size = value; break;
        case 'ulimit': { const [key, limit] = parseUlimit(value); set(['ulimits', key], limit); break; }
        case 'sysctl': { const [key, item] = splitPair(value); set(['sysctls', key], item); break; }
        case 'storage-opt': { const [key, item] = splitPair(value); set(['storage_opt', key], item); break; }
        case 'gpus': {
          const devices = ((service.deploy ||= {}).resources ||= {}).reservations ||= {};
          (devices.devices ||= []).push(parseGpus(value));
          break;
        }
        case 'blkio-weight': set(['blkio_config', 'weight'], Number(value)); break;
        case 'blkio-weight-device': case 'device-read-bps': case 'device-read-iops': case 'device-write-bps': case 'device-write-iops': {
          const [path, amount] = splitPair(value, ':');
          const key = { 'blkio-weight-device': 'weight_device', 'device-read-bps': 'device_read_bps', 'device-read-iops': 'device_read_iops', 'device-write-bps': 'device_write_bps', 'device-write-iops': 'device_write_iops' }[option];
          ((service.blkio_config ||= {})[key] ||= []).push(option === 'blkio-weight-device' ? { path, weight: Number(amount) } : { path, rate: /^\d+$/.test(amount) ? Number(amount) : amount });
          break;
        }
        case 'health-cmd': set(['healthcheck', 'test'], ['CMD-SHELL', value]); break;
        case 'health-interval': set(['healthcheck', 'interval'], value); break;
        case 'health-timeout': set(['healthcheck', 'timeout'], value); break;
        case 'health-retries': set(['healthcheck', 'retries'], Number(value)); break;
        case 'health-start-period': set(['healthcheck', 'start_period'], value); break;
        case 'health-start-interval': set(['healthcheck', 'start_interval'], value); break;
        case 'no-healthcheck': if (value !== 'false') set(['healthcheck', 'disable'], true); break;
        case 'log-driver': set(['logging', 'driver'], value); break;
        case 'log-opt': { const [key, item] = splitPair(value); set(['logging', 'options', key], item); break; }
        case 'platform': service.platform = value; break;
        case 'pull': service.pull_policy = value; break;
        case 'stop-signal': service.stop_signal = value; break;
        case 'stop-timeout': service.stop_grace_period = /^\d+$/.test(value) ? `${value}s` : value; break;
        case 'ipc': service.ipc = value; break;
        case 'pid': service.pid = value; break;
        case 'uts': service.uts = value; break;
        case 'userns': service.userns_mode = value; break;
        case 'cgroupns': service.cgroup = value; break;
        case 'cgroup-parent': service.cgroup_parent = value; break;
        case 'isolation': service.isolation = value; break;
        case 'runtime': service.runtime = value; break;
        case 'mac-address': service.mac_address = value; break;
        case 'expose': push('expose', value); break;
        case 'link': push('links', value); break;
        case 'detach': break;
        case 'rm': notes.push('--rm has no Compose key: docker compose down removes the containers.'); break;
        default: notes.push(`--${option} has no Compose key and was left out.`);
      }
    }
    if (environment.length) {
      service.environment = environment.every((item) => item.includes('='))
        ? Object.fromEntries(environment.map((item) => splitPair(item)))
        : environment;
    }
    if (networkAliases.length || ipv4 || ipv6) {
      const networkName = extra.networks[0];
      if (!networkName) notes.push('--network-alias, --ip and --ip6 need a user-defined --network; they were left out.');
      else {
        const settings = {};
        if (networkAliases.length) settings.aliases = networkAliases;
        if (ipv4) settings.ipv4_address = ipv4;
        if (ipv6) settings.ipv6_address = ipv6;
        service.networks = Object.fromEntries(service.networks.map((net) => [net, net === networkName ? settings : null]));
      }
    }
    const key = serviceName(run.image, name, used);
    const ordered = { image: run.image };
    if (run.args.length) ordered.command = run.args;
    // Keys in the order people expect to read them.
    const order = ['container_name', 'entrypoint', 'command', 'restart', 'ports', 'environment', 'env_file', 'volumes', 'networks', 'network_mode'];
    for (const name of order) if (name in service) ordered[name] = service[name];
    for (const [name, value] of Object.entries(service)) if (!(name in ordered)) ordered[name] = value;
    return { key, service: ordered, ...extra };
  }

  function toCompose(text) {
    const commands = splitCommands(text);
    const used = new Set();
    const services = {};
    const volumes = new Set();
    const networks = new Set();
    const notes = [];
    let skipped = 0;
    for (const command of commands) {
      const words = runWords(command);
      if (!words) { skipped += 1; continue; }
      const result = toService(readRun(words), used, notes);
      services[result.key] = result.service;
      result.volumes.forEach((name) => volumes.add(name));
      result.networks.forEach((name) => networks.add(name));
    }
    if (!Object.keys(services).length) throw new InputError('No docker run command found.');
    if (skipped) notes.push(skipped === 1 ? 'One line that is not docker run was skipped.' : `${skipped} lines that are not docker run were skipped.`);
    const compose = { services };
    if (networks.size) {
      compose.networks = Object.fromEntries([...networks].map((name) => [name, { external: true }]));
      notes.push('docker run joins networks that already exist, so they are marked external: true. Remove that line to let Compose create them.');
    }
    if (volumes.size) compose.volumes = Object.fromEntries([...volumes].map((name) => [name, null]));
    const yaml = toYaml(compose);
    if (yaml.includes('$(')) notes.push('$(...) runs a command in the shell; Compose cannot, so put its value in its place.');
    return {
      text: yaml.replace(/\uE000/g, '$$$$'),
      notes: [...new Set(notes)].map((note) => note.replace(/\uE000/g, '$')),
      services: Object.keys(services).length
    };
  }

  /* YAML writing */

  const RESERVED = /^(?:true|false|yes|no|on|off|y|n|null|~)$/i;
  // Plain YAML unless the text would read as something else: a number, a
  // boolean, a port pair such as 8080:80 (YAML 1.1 base 60), or syntax.
  function needsQuotes(text) {
    return !text || RESERVED.test(text) || text !== text.trim()
      || /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)
      || /^0[xo]/i.test(text) || /^[\d.:]+$/.test(text) || /^[\d.:]+\/(?:tcp|udp|sctp)$/.test(text)
      || /^[-?:,[\]{}#&*!|>'"%@`]/.test(text) || /: |:$| #|\n/.test(text);
  }
  function scalar(value) {
    if (value === null) return '';
    if (typeof value === 'boolean' || typeof value === 'number') return String(value);
    const text = String(value);
    return needsQuotes(text) ? JSON.stringify(text) : text;
  }
  function key(text) {
    return /^[A-Za-z0-9_./-]+$/.test(text) && !RESERVED.test(text) ? text : JSON.stringify(text);
  }
  function toYaml(value, indent = '') {
    const lines = [];
    for (const [name, item] of Object.entries(value)) {
      if (Array.isArray(item)) {
        lines.push(`${indent}${key(name)}:`);
        for (const entry of item) {
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            const inner = toYaml(entry, `${indent}    `).split('\n');
            lines.push(`${indent}  - ${inner[0].trimStart()}`, ...inner.slice(1));
          } else lines.push(`${indent}  - ${scalar(entry)}`);
        }
      } else if (item && typeof item === 'object') {
        if (!Object.keys(item).length) { lines.push(`${indent}${key(name)}: {}`); continue; }
        lines.push(`${indent}${key(name)}:`, toYaml(item, `${indent}  `));
      } else {
        const text = scalar(item);
        lines.push(text === '' ? `${indent}${key(name)}:` : `${indent}${key(name)}: ${text}`);
      }
    }
    return lines.join('\n');
  }

  /* From Compose */

  function shellQuote(text) {
    const value = String(text);
    if (value && /^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
    return `'${value.replace(/'/g, `'\\''`)}'`;
  }

  // A value from compose.yaml as one shell word: "$$" is a literal "$", and
  // "$VAR" or "${VAR:-x}" is read from the environment, as Compose would.
  function composeWord(text) {
    const value = String(text);
    const parts = [];
    let literal = '';
    const pattern = /\$\$|\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g;
    let last = 0;
    for (const match of value.matchAll(pattern)) {
      literal += value.slice(last, match.index);
      last = match.index + match[0].length;
      if (match[0] === '$$') { literal += '$'; continue; }
      if (literal) parts.push(shellQuote(literal));
      literal = '';
      parts.push(`"${match[0]}"`);
    }
    literal += value.slice(last);
    if (literal || !parts.length) parts.push(shellQuote(literal));
    return parts.join('');
  }

  const listOf = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
  const mapEntries = (value) => {
    if (Array.isArray(value)) return value.map((item) => splitPair(String(item)));
    if (value && typeof value === 'object') return Object.entries(value).map(([name, item]) => [name, item === null ? null : String(item)]);
    return [];
  };

  function toRun(text) {
    if (!window.ToolkitYaml) throw new InputError('The YAML reader did not load.');
    let compose;
    try { compose = window.ToolkitYaml.parse(text); } catch (error) { throw new InputError(error.message); }
    if (Array.isArray(compose)) compose = compose[0];
    const services = compose && typeof compose === 'object' ? compose.services : null;
    if (!services || typeof services !== 'object' || Array.isArray(services)) throw new InputError('The file has no services.');
    const notes = [];
    const blocks = [];
    const project = 'app';
    const externalNetworks = new Set();
    for (const [netName, net] of Object.entries(compose.networks || {})) {
      if (!net || !net.external) externalNetworks.add(net && net.name ? net.name : netName);
    }
    // Compose puts services without networks on <project>_default, where each is
    // reachable by its service name; plain docker run needs that network made.
    const defaultNetwork = `${project}_default`;
    const useDefault = Object.keys(services).length > 1
      && Object.values(services).some((raw) => !(raw && (raw.networks || raw.network_mode)));
    if (useDefault) externalNetworks.add(defaultNetwork);
    if (externalNetworks.size) blocks.push([...externalNetworks].map((name) => `docker network create ${shellQuote(name)}`).join('\n'));
    // Start order: a service runs after the ones in its depends_on, as Compose starts them.
    const ordered = [];
    const visit = (name, seen = new Set()) => {
      if (ordered.includes(name) || seen.has(name) || !(name in services)) return;
      seen.add(name);
      const needs = services[name] && services[name].depends_on;
      for (const dep of Array.isArray(needs) ? needs : Object.keys(needs || {})) visit(String(dep), seen);
      ordered.push(name);
    };
    Object.keys(services).forEach((name) => visit(name));
    for (const name of ordered) {
      const raw = services[name];
      const service = raw || {};
      const args = ['docker run -d'];
      const add = (flag, value) => args.push(value === undefined ? flag : `${flag} ${composeWord(value)}`);
      add('--name', service.container_name || `${project}-${name}-1`);
      if (service.hostname) add('--hostname', service.hostname);
      if (service.restart) add('--restart', service.restart === 'no' ? 'no' : service.restart);
      for (const port of listOf(service.ports)) {
        if (port && typeof port === 'object') {
          const published = port.published ? `${port.host_ip ? `${port.host_ip}:` : ''}${port.published}:` : '';
          add('-p', `${published}${port.target}${port.protocol && port.protocol !== 'tcp' ? `/${port.protocol}` : ''}`);
        } else add('-p', String(port));
      }
      for (const [envName, value] of mapEntries(service.environment)) add('-e', value === null ? envName : `${envName}=${value}`);
      for (const file of listOf(service.env_file)) add('--env-file', typeof file === 'object' ? file.path : file);
      for (const volume of listOf(service.volumes)) {
        if (volume && typeof volume === 'object') {
          const parts = [`type=${volume.type || 'volume'}`];
          if (volume.source) parts.push(`source=${volume.source}`);
          parts.push(`target=${volume.target}`);
          if (volume.read_only) parts.push('readonly');
          add('--mount', parts.join(','));
        } else add('-v', String(volume));
      }
      for (const tmpfs of listOf(service.tmpfs)) add('--tmpfs', tmpfs);
      if (service.network_mode) add('--network', service.network_mode);
      const networks = Array.isArray(service.networks) ? service.networks.map((net) => [net, null]) : Object.entries(service.networks || {});
      if (useDefault && !networks.length && !service.network_mode) networks.push([defaultNetwork, null]);
      networks.forEach(([net, settings], index) => {
        const real = compose.networks?.[net]?.name || net;
        add('--network', real);
        if (index === 0) {
          // The service name is an alias on every Compose network.
          const aliases = listOf(settings && settings.aliases);
          for (const alias of aliases.includes(name) ? aliases : [name, ...aliases]) add('--network-alias', alias);
        }
        if (index === 0 && settings) {
          if (settings.ipv4_address) add('--ip', settings.ipv4_address);
          if (settings.ipv6_address) add('--ip6', settings.ipv6_address);
        } else if (settings && index > 0) notes.push(`${name}: docker run can set aliases and addresses on the first network only.`);
      });
      if (networks.length > 1) notes.push(`${name}: docker run joins one network at a time before Docker 25; with an older engine, run docker network connect for the others.`);
      if (service.working_dir) add('-w', service.working_dir);
      if (service.user !== undefined) add('-u', String(service.user));
      for (const [labelName, value] of mapEntries(service.labels)) add('-l', value === null || value === '' ? labelName : `${labelName}=${value}`);
      for (const host of Array.isArray(service.extra_hosts) ? service.extra_hosts : Object.entries(service.extra_hosts || {}).map(([h, ip]) => `${h}:${ip}`)) add('--add-host', host);
      for (const dns of listOf(service.dns)) add('--dns', dns);
      for (const search of listOf(service.dns_search)) add('--dns-search', search);
      for (const cap of listOf(service.cap_add)) add('--cap-add', cap);
      for (const cap of listOf(service.cap_drop)) add('--cap-drop', cap);
      for (const opt of listOf(service.security_opt)) add('--security-opt', opt);
      for (const device of listOf(service.devices)) add('--device', typeof device === 'object' ? `${device.source}:${device.target}` : device);
      if (service.privileged) add('--privileged');
      if (service.init) add('--init');
      if (service.read_only) add('--read-only');
      if (service.stdin_open) add('-i');
      if (service.tty) add('-t');
      if (service.mem_limit) add('--memory', service.mem_limit);
      if (service.mem_reservation) add('--memory-reservation', service.mem_reservation);
      if (service.memswap_limit) add('--memory-swap', service.memswap_limit);
      if (service.cpus) add('--cpus', service.cpus);
      if (service.cpu_shares) add('--cpu-shares', service.cpu_shares);
      if (service.cpuset) add('--cpuset-cpus', service.cpuset);
      if (service.pids_limit) add('--pids-limit', service.pids_limit);
      if (service.shm_size) add('--shm-size', service.shm_size);
      for (const [limitName, limit] of Object.entries(service.ulimits || {})) {
        add('--ulimit', `${limitName}=${limit && typeof limit === 'object' ? `${limit.soft}:${limit.hard}` : limit}`);
      }
      for (const [sysctl, value] of mapEntries(service.sysctls)) add('--sysctl', `${sysctl}=${value}`);
      const limits = service.deploy?.resources?.limits;
      if (limits?.memory && !service.mem_limit) add('--memory', limits.memory);
      if (limits?.cpus && !service.cpus) add('--cpus', limits.cpus);
      for (const device of listOf(service.deploy?.resources?.reservations?.devices)) {
        if (!listOf(device.capabilities).includes('gpu')) continue;
        if (device.device_ids) add('--gpus', `"device=${listOf(device.device_ids).join(',')}"`);
        else add('--gpus', device.count === undefined ? 'all' : String(device.count));
      }
      const health = service.healthcheck;
      if (health) {
        if (health.disable) add('--no-healthcheck');
        const test = listOf(health.test);
        if (test.length) {
          const command = test[0] === 'CMD-SHELL' ? test.slice(1).join(' ') : test[0] === 'CMD' ? test.slice(1).map(composeWord).join(' ') : test.join(' ');
          if (test[0] !== 'NONE') add('--health-cmd', command);
        }
        if (health.interval) add('--health-interval', health.interval);
        if (health.timeout) add('--health-timeout', health.timeout);
        if (health.retries !== undefined) add('--health-retries', health.retries);
        if (health.start_period) add('--health-start-period', health.start_period);
        if (health.start_interval) add('--health-start-interval', health.start_interval);
      }
      if (service.logging?.driver) add('--log-driver', service.logging.driver);
      for (const [opt, value] of mapEntries(service.logging?.options)) add('--log-opt', `${opt}=${value}`);
      if (service.platform) add('--platform', service.platform);
      if (service.pull_policy) add('--pull', service.pull_policy === 'if_not_present' ? 'missing' : service.pull_policy);
      if (service.stop_signal) add('--stop-signal', service.stop_signal);
      if (service.stop_grace_period) {
        const seconds = /^(\d+)s$/.exec(String(service.stop_grace_period));
        if (seconds) add('--stop-timeout', seconds[1]);
        else notes.push(`${name}: stop_grace_period ${service.stop_grace_period} needs whole seconds for --stop-timeout.`);
      }
      for (const key of ['ipc', 'pid', 'uts', 'runtime', 'isolation']) if (service[key]) add(`--${key}`, service[key]);
      for (const link of listOf(service.links)) add('--link', link);
      for (const port of listOf(service.expose)) add('--expose', port);
      if (service.entrypoint !== undefined) {
        const entry = listOf(service.entrypoint);
        add('--entrypoint', entry[0] === undefined ? '' : String(entry[0]));
        if (entry.length > 1) notes.push(`${name}: --entrypoint takes one program; its arguments were moved before the command.`);
      }
      if (!service.image) {
        notes.push(service.build ? `${name}: build the image first (docker build -t ${name} ${typeof service.build === 'string' ? service.build : service.build.context || '.'}).` : `${name}: has no image.`);
      }
      const image = service.image || name;
      const entryArgs = listOf(service.entrypoint).slice(1);
      const command = service.command === undefined ? [] : Array.isArray(service.command) ? service.command.map(String) : (splitCommands(String(service.command))[0] || []);
      const tail = [image, ...entryArgs, ...command].map(composeWord).join(' ');
      // depends_on sets the order above; a health or completion condition needs waiting by hand.
      const needs = service.depends_on && !Array.isArray(service.depends_on) ? Object.entries(service.depends_on) : [];
      for (const [dep, rule] of needs) {
        if (rule && rule.condition && rule.condition !== 'service_started') notes.push(`${name}: docker run does not wait for ${dep} (${rule.condition}); start it when ${dep} is ready.`);
      }
      for (const unsupported of ['profiles', 'secrets', 'configs', 'extends', 'scale', 'develop', 'post_start', 'pre_stop']) {
        if (service[unsupported] !== undefined) notes.push(`${name}: ${unsupported} has no docker run option and was left out.`);
      }
      if (service.deploy && (service.deploy.replicas || service.deploy.placement || service.deploy.update_config)) notes.push(`${name}: deploy settings other than resources were left out.`);
      blocks.push(`${args.join(' \\\n  ')} \\\n  ${tail}`);
    }
    if (compose.volumes && Object.keys(compose.volumes).length) notes.push('docker run creates named volumes on first use; Compose would have prefixed their names with the project name.');
    return { text: blocks.join('\n\n'), notes: [...new Set(notes)], services: Object.keys(services).length };
  }

  /* Page */

  const field = (id) => document.getElementById(id);
  const directionEl = field('dcDirection');
  const inputEl = field('dcInput');
  const outputEl = field('dcOutput');
  const errorEl = field('dcError');
  const notesEl = field('dcNotes');
  const statsEl = field('dcStats');
  const copyBtn = field('dcCopy');
  const inputLabel = field('dcInputLabel');
  const outputLabel = field('dcOutputLabel');

  window.ToolkitDockerCompose = Object.freeze({ splitCommands, readRun, toCompose, toRun, toYaml });
  if (!inputEl || !outputEl) return;

  function labels() {
    const toComposeMode = directionEl.value === 'compose';
    inputLabel.textContent = t(toComposeMode ? 'docker run commands' : 'compose.yaml');
    outputLabel.textContent = t(toComposeMode ? 'compose.yaml' : 'docker run commands');
    inputEl.placeholder = toComposeMode
      ? 'docker run -d --name web -p 8080:80 -v ./site:/usr/share/nginx/html:ro nginx:1.27'
      : 'services:\n  web:\n    image: nginx:1.27\n    ports:\n      - "8080:80"';
    // tool-io.js names the download after this.
    outputEl.dataset.saveAs = toComposeMode ? 'compose.yaml' : 'docker-run.sh';
  }

  function render() {
    notesEl.replaceChildren();
    notesEl.hidden = true;
    errorEl.hidden = true;
    statsEl.textContent = '';
    if (!inputEl.value.trim()) { outputEl.value = ''; return; }
    try {
      const result = directionEl.value === 'compose' ? toCompose(inputEl.value) : toRun(inputEl.value);
      outputEl.value = `${result.text}\n`;
      statsEl.textContent = result.services === 1 ? t('1 service') : t(`${result.services} services`);
      if (result.notes.length) {
        for (const note of result.notes) {
          const item = document.createElement('li');
          item.textContent = t(note);
          notesEl.append(item);
        }
        notesEl.hidden = false;
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      outputEl.value = '';
      errorEl.textContent = t(error.message);
      errorEl.hidden = false;
    }
  }

  let timer = 0;
  inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  directionEl.addEventListener('change', () => { labels(); render(); });
  copyBtn.addEventListener('click', () => {
    if (outputEl.value) copyToClipboard(outputEl.value, directionEl.value === 'compose' ? 'Compose file' : 'Commands');
    else showToast(t('Nothing to copy.'), 'error');
  });
  labels();
  render();
}());
