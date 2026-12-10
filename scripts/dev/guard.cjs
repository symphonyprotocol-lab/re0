/*
 * Loaded first (NODE_OPTIONS=--require) into every Node process that
 * `npm run dev` and `npm run db:migrate` start. It keeps local development on
 * this computer:
 *
 *   - Network: only this computer can be connected to. With
 *     RE0_DEV_FONTS=1 also Next's two font hosts, on port 443. The lists are
 *     fixed here, so no variable can add a host.
 *   - RE0_DEV_ONLINE=1 also opens, on port 443, the hosts in ONLINE below,
 *     and public addresses for connections that check their own addresses
 *     first (the app's fetches of web pages and model endpoints). Addresses
 *     of private networks stay refused, and so does everything else. Only
 *     `npm run dev` itself (scripts/dev/start.mjs) sets it, for Next alone.
 *     Without it the guard is closed, and in a test or CI process
 *     (VITEST, NODE_ENV=test or CI) it is closed even with it.
 *   - Files: `.env*` files look missing, whatever they contain and whenever
 *     they are read. Next reads them again while it runs, so clearing
 *     variables before it starts would not be enough. Other tools' saved
 *     sign-ins and project links look missing too, and their commands cannot
 *     be started. None of these files can be changed.
 *   - Child processes and worker threads: this file is added again when a
 *     caller replaces NODE_OPTIONS or execArgv.
 *
 * Every TCP and TLS connection in Node (fetch, http, https, http2, database
 * drivers, WebSockets) is opened by net.Socket.prototype.connect. A refused
 * one fails with ENOOUTBOUND, and so does looking its name up. A connection
 * with its own `lookup` (the app's checks for private addresses) runs that
 * lookup first, so its refusals still happen; whatever it answers, only an
 * address of this computer is connected to. UDP and the dns.resolve family
 * are limited in the same way.
 *
 * Only Node is covered: not browsers, or other programs a process starts.
 *
 * RE0_DEV_LOG: a file that gets one line per process loaded, refused
 * connection or name, and fetch to another host (method, host and path; no
 * query, headers or body).
 *
 * If anything here throws, Node exits before it runs the program.
 */
'use strict';
const childProcess = require('node:child_process');
const dgram = require('node:dgram');
const diagnostics = require('node:diagnostics_channel');
const dns = require('node:dns');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const threads = require('node:worker_threads');
const { syncBuiltinESMExports } = require('node:module');
const { fileURLToPath } = require('node:url');
const { promisify } = require('node:util');

const MARK = Symbol.for('re0.dev-guard');
if (!net.Socket.prototype[MARK]) {
  const FONTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
  /* Sign-in with Google (token and keys) and GitHub, AI Gateway, Paddle's sandbox, Firecrawl. */
  const ONLINE = ['oauth2.googleapis.com', 'www.googleapis.com', 'github.com', 'api.github.com', 'raw.githubusercontent.com', 'ai-gateway.vercel.sh', 'sandbox-api.paddle.com', 'api.firecrawl.dev'];
  const testing = ['VITEST', 'CI'].some((name) => process.env[name] !== undefined) || process.env.NODE_ENV === 'test';
  const online = process.env.RE0_DEV_ONLINE === '1' && !testing;
  const allowed = new Set([...(process.env.RE0_DEV_FONTS === '1' ? FONTS : []), ...(online ? ONLINE : [])]);
  const logFile = process.env.RE0_DEV_LOG;
  const append = fs.appendFileSync;
  const log = (line) => {
    if (!logFile) return;
    try {
      append(logFile, `${process.pid} ${line}\n`, { mode: 0o600 });
    } catch {
      /* The log is only for checking; refusing does not depend on it. */
    }
  };
  const refusal = (what) => Object.assign(new Error(`local development: refused ${what}`), { code: 'ENOOUTBOUND' });

  const clean = (host) => String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const isLocal = (host) => {
    const name = clean(host);
    if (name === 'localhost' || name === '::1' || name === '::ffff:127.0.0.1') return true;
    return net.isIPv4(name) && name.startsWith('127.');
  };

  /* Not reachable on the internet: this computer, private networks, and addresses reserved for other uses. */
  const NOT_PUBLIC = new net.BlockList();
  for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) NOT_PUBLIC.addSubnet(address, prefix, 'ipv4');
  for (const [address, prefix] of [['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) NOT_PUBLIC.addSubnet(address, prefix, 'ipv6');
  /* An IPv4 address written as IPv6 (::ffff:…) is judged as IPv4; BlockList would match its IPv6 rules against every IPv4 address. */
  const isPublic = (address) => {
    const name = clean(address);
    if (/^::ffff:/i.test(name)) {
      const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(name)?.[1];
      return mapped !== undefined && isPublic(mapped);
    }
    const family = net.isIP(name);
    return family !== 0 && !NOT_PUBLIC.check(name, family === 4 ? 'ipv4' : 'ipv6');
  };

  /* ---- Names ---- */

  /* Online, a connection that checks its own addresses looks names up first; the connection is what is checked. */
  const mayLookUp = (host) => online || host == null || host === '' || net.isIP(clean(host)) !== 0 || isLocal(host) || allowed.has(clean(host));
  const lookup = dns.lookup;
  const guardedLookup = function lookupGuarded(hostname, options, callback) {
    const done = typeof options === 'function' ? options : callback;
    if (mayLookUp(hostname) || typeof done !== 'function') return lookup.apply(this, arguments);
    log(`lookup ${hostname}`);
    process.nextTick(done, refusal(`to look up ${hostname}`));
    return {};
  };
  /* Keeps util.promisify(dns.lookup) answering { address, family }, guarded too. */
  const promised = dns.promises.lookup;
  const guardedPromise = async function lookupGuarded(hostname, ...rest) {
    if (mayLookUp(hostname)) return promised.call(dns.promises, hostname, ...rest);
    log(`lookup ${hostname}`);
    throw refusal(`to look up ${hostname}`);
  };
  Object.defineProperty(guardedLookup, promisify.custom, { value: guardedPromise });
  dns.lookup = guardedLookup;
  dns.promises.lookup = guardedPromise;

  /* These ask a name server directly, over UDP or TCP that is not Node's own. */
  const asksServer = (name) => /^(resolve|reverse$|lookupService$)/.test(name);
  const guardResolver = (target, withCallback) => {
    for (const name of Object.getOwnPropertyNames(target)) {
      if (!asksServer(name) || typeof target[name] !== 'function') continue;
      target[name] = function resolveGuarded(...args) {
        log(`resolve ${args[0]}`);
        const error = refusal(`to resolve ${args[0]}`);
        if (!withCallback) return Promise.reject(error);
        const done = args.at(-1);
        if (typeof done !== 'function') throw error;
        process.nextTick(done, error);
        return {};
      };
    }
  };
  guardResolver(dns, true);
  guardResolver(dns.promises, false);
  for (const [Resolver, withCallback] of [[dns.Resolver, true], [dns.promises.Resolver, false]]) {
    /* The methods may be on a shared parent class. */
    for (let proto = Resolver.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) guardResolver(proto, withCallback);
  }

  /* ---- Connections ---- */

  /*
   * Node's own reading of connect()'s arguments, so the two never differ: what
   * is a port and what is a local socket's path. Without it, nothing starts.
   */
  const normalizeArgs = net._normalizeArgs;
  const [NORMALIZED] = Object.getOwnPropertySymbols(normalizeArgs([]));
  if (NORMALIZED === undefined) throw new Error('local development: this version of Node is not supported by the guard');
  const normalize = (args) => (Array.isArray(args[0]) && args[0][NORMALIZED] ? args[0] : normalizeArgs(args));

  /**
   * The caller's own lookup, then only addresses of this computer; online,
   * public addresses too, on port 443. Its errors are passed on as they are.
   */
  const localOnly = (own, target) =>
    function lookupThenGuard(hostname, options, callback) {
      return own.call(this, hostname, options, (error, address, family) => {
        if (error) return callback(error, address, family);
        const answers = Array.isArray(address) ? address.map((answer) => answer?.address) : [address];
        const fits = (test) => answers.length > 0 && answers.every((answer) => typeof answer === 'string' && test(answer));
        if (fits(isLocal) || (online && Number(target.port) === 443 && fits(isPublic))) return callback(null, address, family);
        log(`refused ${target.host}:${target.port} (after its own lookup)`);
        return callback(refusal(`a connection to ${target.host}:${target.port}`));
      });
    };

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const normalized = normalize(args);
    /* One copy, read by the checks here and then by Node. */
    const options = { ...normalized[0] };
    normalized[0] = options;
    /* As in Node: an empty path is not a path. */
    if (options.path) return connect.call(this, normalized);
    const target = { host: options.host || 'localhost', port: options.port };
    const name = clean(target.host);
    const isAllowed = Number(target.port) === 443 && allowed.has(name);
    const own = options.lookup;
    if (typeof own === 'function' && own !== lookup && own !== guardedLookup && net.isIP(name) === 0 && !isAllowed) {
      options.lookup = localOnly(own, target);
      return connect.call(this, normalized);
    }
    if (isLocal(target.host) || isAllowed) return connect.call(this, normalized);
    log(`refused ${target.host}:${target.port}`);
    const error = Object.assign(refusal(`a connection to ${target.host}:${target.port}`), { syscall: 'connect' });
    this.connecting = true;
    process.nextTick(() => this.destroy(error));
    return this;
  };

  /* UDP: the address is the only text after the first argument; without one it is this computer. */
  for (const method of ['send', 'connect']) {
    const original = dgram.Socket.prototype[method];
    dgram.Socket.prototype[method] = function guardedDatagram(...args) {
      const address = args.slice(1).find((arg) => typeof arg === 'string' && !/^\d+$/.test(arg));
      if (address === undefined || isLocal(address)) return original.apply(this, args);
      log(`refused udp ${address}`);
      const error = refusal(`a datagram to ${address}`);
      const done = args.at(-1);
      if (typeof done === 'function') process.nextTick(done, error);
      else process.nextTick(() => this.emit('error', error));
      return undefined;
    };
  }

  /* ---- Files ---- */

  /* Where other tools keep their sign-ins by default: a folder that cannot exist (under a file). Child processes get it too. */
  const NO_SIGN_IN = { XDG_DATA_HOME: '/dev/null/re0-no-data', XDG_CONFIG_HOME: '/dev/null/re0-no-config' };
  Object.assign(process.env, NO_SIGN_IN);

  /* And by name, on every platform. `now` is only theirs inside a folder for application data. */
  const DATA = String.raw`Library[\\/](?:Application Support|Preferences|Caches)|\.local[\\/](?:share|state)|\.config|\.cache|AppData[\\/](?:Local|Roaming)(?:[\\/]xdg\.(?:data|config|cache))?`;
  const HIDDEN = new RegExp(String.raw`(?:^|[\\/])(?:\.env[^\\/]*[\\/]*$|(?:\.vercel|\.now|com\.vercel\.[\w-]+|(?:${DATA})[\\/]now)(?:[\\/]|$))`, 'i');
  /* Moving, copying or removing a folder above these would take them along. */
  const PROTECTED = [
    ...['Library/Application Support', 'Library/Preferences', '.local/share', '.config', 'AppData/Local', 'AppData/Roaming'].map((base) => path.join(os.homedir(), base, 'com.vercel.cli')),
    path.join(os.homedir(), '.now'),
    path.join(process.cwd(), '.vercel'),
  ];
  const TAKES_FOLDERS = new Set(['rename', 'cp', 'rm', 'rmdir']);

  const realpath = fs.realpathSync.native;
  const readlink = fs.readlinkSync;
  const real = (file) => {
    try {
      return realpath(file);
    } catch {
      /* Not there yet, or a link to nothing: where its folder is, and what a link names. */
      try {
        const at = path.join(realpath(path.dirname(file)), path.basename(file));
        try {
          return path.resolve(path.dirname(at), readlink(at));
        } catch {
          return at;
        }
      } catch {
        return file;
      }
    }
  };
  const textOf = (file) => {
    if (typeof file === 'string') return file;
    if (file instanceof URL) return file.protocol === 'file:' ? fileURLToPath(file) : null;
    return file instanceof Uint8Array ? Buffer.from(file).toString() : null;
  };
  /* The name as given, the full path and, through links, the real one. */
  const isHidden = (file, name) => {
    const text = textOf(file);
    if (text === null || text === '') return false;
    if (HIDDEN.test(text)) return true;
    const full = path.resolve(text);
    const actual = real(full);
    if (HIDDEN.test(full) || HIDDEN.test(actual)) return true;
    return TAKES_FOLDERS.has(name) && PROTECTED.some((kept) => [full, actual].some((from) => `${kept}${path.sep}`.startsWith(from.endsWith(path.sep) ? from : `${from}${path.sep}`)));
  };
  const missing = (call) => Object.assign(new Error(`ENOENT: no such file or directory, ${call} (hidden in local development)`), { code: 'ENOENT', errno: -2, syscall: call });

  /* How many of a call's first arguments are paths: one for all but these. The others are contents or options, and are never looked at. */
  const TWO_PATHS = new Set(['rename', 'copyFile', 'cp', 'link', 'symlink']);
  const PATH_CALLS = new Set([
    'access', 'appendFile', 'chmod', 'chown', 'copyFile', 'cp', 'lchmod', 'lchown', 'link', 'lstat', 'lutimes', 'mkdir', 'mkdtemp', 'open', 'opendir', 'readFile',
    'readdir', 'readlink', 'realpath', 'rename', 'rm', 'rmdir', 'stat', 'statfs', 'symlink', 'truncate', 'unlink', 'utimes', 'watch', 'writeFile',
  ]);
  const touchesHidden = (name, args) => {
    const paths = args.slice(0, TWO_PATHS.has(name) ? 2 : 1);
    /* A link's target is relative to the link. */
    if (name === 'symlink' && typeof args[0] === 'string' && typeof args[1] === 'string') paths[0] = path.resolve(path.dirname(args[1]), args[0]);
    return paths.some((file) => isHidden(file, name));
  };
  const guardCall = (target, key, name, kind) => {
    const original = target[key];
    if (typeof original !== 'function') return;
    const guarded = function fileGuarded(...args) {
      if (!touchesHidden(name, args)) return original.apply(this, args);
      const error = missing(name);
      if (kind === 'promise') return Promise.reject(error);
      if (kind === 'sync') {
        /* As for a file that is not there: callers that ask not to throw get nothing. */
        if (args[1]?.throwIfNoEntry === false) return undefined;
        throw error;
      }
      const done = args.at(-1);
      if (typeof done !== 'function') throw error;
      process.nextTick(done, error);
      return undefined;
    };
    const custom = original[promisify.custom];
    if (custom) Object.defineProperty(guarded, promisify.custom, { value: async (...args) => (touchesHidden(name, args) ? Promise.reject(missing(name)) : custom(...args)) });
    if (typeof original.native === 'function') {
      guarded.native = original.native;
      guardCall(guarded, 'native', name, kind);
    }
    target[key] = guarded;
  };
  for (const name of PATH_CALLS) {
    guardCall(fs, name, name, name === 'watch' ? 'sync' : 'callback');
    guardCall(fs, `${name}Sync`, name, 'sync');
    if (name !== 'watch') guardCall(fs.promises, name, name, 'promise');
  }
  guardCall(fs, 'openAsBlob', 'open', 'promise');
  const { exists, existsSync } = fs;
  fs.existsSync = (file) => !isHidden(file) && existsSync(file);
  fs.exists = (file, done) => (isHidden(file) ? process.nextTick(done, false) : exists(file, done));
  Object.defineProperty(fs.exists, promisify.custom, { value: async (file) => !isHidden(file) && exists[promisify.custom](file) });
  /* Reads the file without node:fs. */
  process.loadEnvFile = () => {
    throw missing('open');
  };

  /* ---- Child processes and worker threads ---- */

  const OPTION = `--require ${JSON.stringify(__filename)}`;
  const guardedOptions = (value) => (value && value.includes(__filename) ? value : `${OPTION}${value ? ` ${value}` : ''}`);
  const guardedEnv = (env) => ({ ...env, ...NO_SIGN_IN, NODE_OPTIONS: guardedOptions(env.NODE_OPTIONS), ...(logFile ? { RE0_DEV_LOG: logFile } : {}) });

  /* The command by itself, as a path or script, in a shell line, or given to another program such as npx, with or without a version. */
  const COMMAND = /(?:^|[\s"'`;&|()<>=\\/])(?:vercel|vc)(?:\.(?:[cm]?js|cmd|exe|ps1|bat))?(?:@[^\s"'`;&|()]+)?(?=$|[\s"'`;&|()<>])|[\\/]node_modules[\\/]vercel[\\/]/i;
  const refuseCommand = (file, args = []) => {
    const command = String(file ?? '');
    /* A link with another name, in a folder or on the PATH. */
    const found = command === '' ? [] : /[\\/]/.test(command) ? [command] : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, command));
    const refused = /(?:^|[\\/])now(?:\.(?:cmd|exe|ps1))?$/i.test(command) || [command, ...args.map(String), ...found.map(real)].some((part) => COMMAND.test(part));
    if (!refused) return;
    log('refused a command that uses a saved sign-in');
    throw refusal('to start a command that uses a saved sign-in');
  };

  /* spawn, fork, exec and execFile all end here. */
  const spawn = childProcess.ChildProcess.prototype.spawn;
  childProcess.ChildProcess.prototype.spawn = function guardedSpawn(options) {
    if (options && Array.isArray(options.envPairs)) {
      refuseCommand(options.file, options.args?.slice(1));
      const value = options.envPairs.find((pair) => pair.startsWith('NODE_OPTIONS='))?.slice('NODE_OPTIONS='.length);
      const added = guardedEnv({ NODE_OPTIONS: value });
      options.envPairs = [...options.envPairs.filter((pair) => !Object.hasOwn(added, pair.slice(0, pair.indexOf('=')))), ...Object.entries(added).map(([name, text]) => `${name}=${text}`)];
    }
    return spawn.call(this, options);
  };
  for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
    const original = childProcess[name];
    childProcess[name] = function guardedSync(command, ...rest) {
      const args = Array.isArray(rest[0]) ? rest[0] : [];
      const at = name !== 'execSync' && (Array.isArray(rest[0]) || rest[0] == null) ? 1 : 0;
      refuseCommand(name === 'execSync' ? '' : command, name === 'execSync' ? [command] : args);
      const options = rest[at] ?? {};
      rest[at] = { ...options, env: guardedEnv(options.env ?? process.env) };
      if (at === 1) rest[0] = args;
      return original.call(this, command, ...rest);
    };
  }

  /* Without options of its own, a worker takes this process's, with the guard. */
  threads.Worker = class Worker extends threads.Worker {
    constructor(file, options = {}) {
      super(file, {
        ...options,
        ...(options.env && typeof options.env === 'object' ? { env: guardedEnv(options.env) } : {}),
        ...(options.execArgv ? { execArgv: ['--require', __filename, ...options.execArgv] } : {}),
      });
    }
  };

  Object.defineProperty(net.Socket.prototype, MARK, { value: true });
  syncBuiltinESMExports();

  /* ---- What a fetch was for ---- */

  if (logFile) {
    diagnostics.subscribe('undici:request:create', ({ request }) => {
      try {
        const url = new URL(String(request.path), String(request.origin));
        if (!isLocal(url.hostname)) log(`fetch ${request.method} ${url.host}${url.pathname}`);
      } catch {
        /* Only for the log. */
      }
    });
  }

  log(`loaded ${threads.isMainThread ? 'main' : 'worker'} ${process.argv[1] ? path.basename(process.argv[1]) : '-'}`);
}
