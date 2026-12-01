/*
 * `npm run dev`: checks, then Next and the test sign-in page, all limited to
 * this computer (guard.cjs). It never starts a container, runs a migration or
 * changes data, and it never reads a `.env*` file.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import path from 'node:path';
import { appEnv, checkGuard, guardedEnv, loadSecrets, privateDir, readDatabase, ROOT, SCRIPTS, StopError } from './environment.mjs';

const USAGE = `npm run dev [-- options]

Starts the site at http://localhost:3000 with the local database (re0-dev)
and the test sign-in page at http://localhost:3001. Nothing outside this
computer is contacted, except Google Fonts for the site's fonts.

  -p, --port 3000           accepted, but the port cannot be changed
  -H, --hostname localhost  accepted, but the host cannot be changed
  --disable-source-maps     passed on to Next
  -h, --help                show this`;

/** The options to pass on to Next. Anything that is not known to be safe is refused. */
export function parseArgs(argv, port) {
  const passed = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { help: true, passed: [] };
    if (arg === '--disable-source-maps') {
      passed.push(arg);
      continue;
    }
    const [, name, joined] = /^(-p|--port|-H|--hostname)(?:=(.*))?$/s.exec(arg) ?? [];
    if (name) {
      const value = joined ?? argv[(i += 1)];
      const fixed = name === '-p' || name === '--port' ? String(port) : 'localhost';
      if (value !== fixed) throw new StopError(`Not started: ${name} can only be ${fixed}. The site is always at http://localhost:${port}.`, 2);
      continue;
    }
    if (/^--turbo(pack)?$/.test(arg)) throw new StopError('Not started: Turbopack makes its own connections, which the network guard does not cover. Use `npm run dev` without it.', 2);
    throw new StopError(`Not started: this option is not available. See \`npm run dev -- --help\`.`, 2);
  }
  return { help: false, passed };
}

/* ---- Ports ---- */

const answers = (port, host) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1_000, () => done(true));
    socket.on('connect', () => done(true));
    socket.on('error', (error) => done(!['ECONNREFUSED', 'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code)));
  });

const taken = (port, host) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.on('error', (error) => resolve(!['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)));
    server.listen({ port, host }, () => server.close(() => resolve(false)));
  });

/** Both: a server on all addresses lets another one take 127.0.0.1 on macOS. */
export async function portBusy(port) {
  for (const host of ['127.0.0.1', '::1']) {
    if ((await answers(port, host)) || (await taken(port, host))) return true;
  }
  return false;
}

/* ---- Running ---- */

const STOP_MS = 5_000;
const SIGNALS = { SIGINT: 0, SIGTERM: 143, SIGHUP: 129 };

/** Signals a child's whole process group: Next starts processes of its own. */
function signalGroup(child, signal) {
  if (!child.pid) return false;
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return false; /* macOS: only processes that have ended are left. */
    throw error;
  }
}

/**
 * Runs all of them until one ends or a signal arrives, then stops every
 * process of each. Ctrl+C is the normal way to stop, so it exits with 0.
 */
export function runTogether(commands) {
  return new Promise((resolve) => {
    const children = [];
    let stopping = false;
    const handlers = Object.entries(SIGNALS).map(([signal, code]) => [signal, () => stop(code)]);

    const stop = async (code) => {
      /* npm may send a signal the terminal sent already. */
      if (stopping) return;
      stopping = true;
      for (const child of children) signalGroup(child, 'SIGTERM');
      const end = Date.now() + STOP_MS;
      while (Date.now() < end && children.some((child) => signalGroup(child, 0))) await new Promise((next) => setTimeout(next, 50));
      for (const child of children) signalGroup(child, 'SIGKILL');
      for (const [signal, handler] of handlers) process.off(signal, handler);
      for (const child of children) if (child.connected) child.disconnect();
      resolve(code);
    };

    for (const [signal, handler] of handlers) process.on(signal, handler);
    for (const { name, args, env, cwd, ipc } of commands) {
      const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ['ignore', 'inherit', 'inherit', ...(ipc ? ['ipc'] : [])] });
      children.push(child);
      child.on('error', (error) => {
        if (!stopping) console.error(`\n${name} could not start (${error.code}).`);
        void stop(1);
      });
      child.on('exit', (code, signal) => {
        /* Next also exits with 0 when its server fails, so ending by itself is always a failure. */
        if (!stopping) console.error(`\n${name} stopped by itself (${signal ?? `exit code ${code}`}). Stopping everything.`);
        void stop(code || 1);
      });
    }
  });
}

export async function launch(target, argv) {
  const root = ROOT;
  const { help, passed } = parseArgs(argv, target.port);
  if (help) {
    console.log(USAGE);
    return 0;
  }
  if (process.platform === 'win32') throw new StopError('Not started: use macOS, Linux or WSL.');

  let next;
  try {
    next = createRequire(path.join(root, 'package.json')).resolve('next/dist/bin/next');
  } catch {
    throw new StopError('Not started: the dependencies are not installed. Run:\n\n  npm ci');
  }

  for (const [port, what] of [[target.port, 'the site'], [target.loginPort, 'the sign-in page']]) {
    if (await portBusy(port)) throw new StopError(`Not started: port ${port} (${what}) is in use, maybe by an earlier start. Stop that first. Nothing was stopped, and no other port is used.`);
  }

  const dir = privateDir(path.join(root, '.re0-dev'));
  const log = path.join(dir, 'guard.log');
  fs.rmSync(log, { force: true });
  fs.writeFileSync(log, '', { mode: 0o600, flag: 'wx' });

  await checkGuard(guardedEnv({ log, fonts: true }));
  const state = await readDatabase(target, guardedEnv({ log }));
  if (state.skipped.length > 0) {
    throw new StopError(`Not started: the database does not have ${state.skipped.join(', ')}, and has a newer migration, so \`npm run db:migrate\` would skip them. Update this checkout; if that does not help, give the migration a later \`when\`.`);
  }
  if (state.missing.length > 0) {
    throw new StopError(`Not started: the database does not have ${state.missing.length} of this checkout's migrations (next: ${state.missing[0]}). Back it up and apply them with:\n\n  npm run db:migrate`);
  }
  if (state.unknown > 0) console.warn(`Note: the database has ${state.unknown} newer or different migration(s) that this checkout does not have.`);

  const secrets = loadSecrets(dir);
  console.log(`
  Site:           http://localhost:${target.port}
  Test sign-in:   http://localhost:${target.loginPort}
  Database:       ${target.database} (re0-dev, on this computer)
  Guard log:      ${path.relative(root, log)}
  Stop:           Ctrl+C
`);
  return runTogether([
    {
      name: 'Next',
      /* The same host as APP_BASE_URL: with 127.0.0.1, middleware rewrites would go to another origin. */
      args: [next, 'dev', '-H', 'localhost', '-p', String(target.port), ...passed],
      cwd: root,
      env: guardedEnv({ log, fonts: true, ...appEnv(target, secrets) }),
    },
    {
      name: 'The sign-in page',
      args: [path.join(SCRIPTS, 'login.mjs')],
      cwd: root,
      env: guardedEnv({ log, APP_BASE_URL: `http://localhost:${target.port}`, LOGIN_PORT: String(target.loginPort), E2E_LOGIN_SECRET: secrets.E2E_LOGIN_SECRET }),
      ipc: true,
    },
  ]);
}
