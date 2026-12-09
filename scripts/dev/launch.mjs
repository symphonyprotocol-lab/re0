/*
 * `npm run dev`: checks, then Next and the test sign-in page, behind the
 * network guard (guard.cjs). It never starts a container, runs a migration or
 * changes data itself. Only `npm run dev` itself (start.mjs) is online: it
 * reads a few named keys from `.env.local` (online.mjs) and lets Next reach
 * the hosts they need. Tests start it closed, with no key read.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { appEnv, checkGuard, guardedEnv, privateDir, ROOT, SCRIPTS, StopError } from './environment.mjs';
import { onlineEnv } from './online.mjs';
import { loadSecrets, NEW_KEY } from './secrets.mjs';
import { checkServer } from './server.mjs';
import { storageEnv } from './storage.mjs';
import { TOOLS } from './tools.mjs';

const STOPPED = 'Not started';

const USAGE = `npm run dev [-- options]

Starts the site at http://localhost:3000 with the local database and file
store (re0-dev: Postgres and RustFS, as on the server) and the test sign-in
page at http://localhost:3001. With keys in .env.local, real Google and
GitHub sign-in, models (paid), Firecrawl and Paddle's sandbox work too; a
missing key turns its feature off. See the README for what it reaches.

  ${NEW_KEY}           make a new key although there is none to open
                            earlier encrypted data with (see the README)
  -p, --port 3000           accepted, but the port cannot be changed
  -H, --hostname localhost  accepted, but the host cannot be changed
  --disable-source-maps     passed on to Next
  -h, --help                show this`;

/** Anything that is not known to be safe is refused. */
export function parseArgs(argv, port) {
  const options = { help: false, newKey: false, passed: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { ...options, help: true };
    if (arg === NEW_KEY) {
      options.newKey = true;
      continue;
    }
    if (arg === '--disable-source-maps') {
      options.passed.push(arg);
      continue;
    }
    const [, name, joined] = /^(-p|--port|-H|--hostname)(?:=(.*))?$/s.exec(arg) ?? [];
    if (name) {
      const value = joined ?? argv[(i += 1)];
      const fixed = name === '-p' || name === '--port' ? String(port) : 'localhost';
      if (value !== fixed) throw new StopError(`${STOPPED}: ${name} can only be ${fixed}. The site is always at http://localhost:${port}.`, 2);
      continue;
    }
    if (/^--turbo(pack)?$/.test(arg)) throw new StopError(`${STOPPED}: Turbopack makes its own connections, which the network guard does not cover. Use \`npm run dev\` without it.`, 2);
    throw new StopError(`${STOPPED}: this option is not available. See \`npm run dev -- --help\`.`, 2);
  }
  return options;
}

function checkMigrations({ missing, skipped, again, edited, moved, unknown }) {
  if (missing.length > 0 && (skipped.length > 0 || again.length > 0 || edited.length > 0 || unknown > 0)) {
    throw new StopError(`${STOPPED}: the database does not have ${missing.join(', ')}, and its list of migrations does not fit this checkout. \`npm run db:migrate\` says what needs checking, without changing anything.`);
  }
  if (missing.length > 0) {
    throw new StopError(`${STOPPED}: the database does not have ${missing.length} of this checkout's migrations (next: ${missing[0]}). Back it up and apply them with:\n\n  npm run db:migrate`);
  }
  if (unknown > 0) console.warn(`Note: the database has ${unknown} migration(s) that this checkout does not have.`);
  if (edited.length + moved.length > 0) console.warn(`Note: applied with another text or time: ${[...edited, ...moved].join(', ')}.`);
}

/** `online`: only `npm run dev` itself (start.mjs) passes true. */
export async function launch(target, argv, tools = TOOLS, { online: wantsOnline = false } = {}) {
  const { help, newKey, passed } = parseArgs(argv, target.port);
  if (help) {
    console.log(USAGE);
    return 0;
  }
  if (process.platform === 'win32') throw new StopError(`${STOPPED}: use macOS, Linux or WSL.`);

  let next;
  try {
    next = createRequire(path.join(ROOT, 'package.json')).resolve('next/dist/bin/next');
  } catch {
    throw new StopError(`${STOPPED}: the dependencies are not installed. Run:\n\n  npm ci`);
  }

  /* Before anything else, so a missing or unsafe setting stops at once. */
  const online = wantsOnline ? onlineEnv(tools.envLocal(), target, STOPPED) : null;

  for (const [port, what] of [[target.port, 'the site'], [target.loginPort, 'the sign-in page']]) {
    if (await tools.portBusy(port)) throw new StopError(`${STOPPED}: port ${port} (${what}) is in use, maybe by an earlier start. Stop that first. Nothing was stopped, and no other port is used.`);
  }

  const log = path.join(privateDir(target.checkout), 'guard.log');
  fs.rmSync(log, { force: true });
  fs.writeFileSync(log, '', { mode: 0o600, flag: 'wx' });
  const checks = guardedEnv({ log });
  await checkGuard(guardedEnv({ log, fonts: true, online: Boolean(online) }));

  const state = await tools.query(target, checks, 'state', STOPPED);
  await checkServer(target, state, tools, STOPPED);
  checkMigrations(state.plan);
  /** A count from the database and server that were just checked. */
  const count = async (what) => {
    const answer = await tools.query(target, checks, what, STOPPED);
    if (answer.identity !== state.identity) throw Object.assign(new StopError(`${STOPPED}: another database answered on 127.0.0.1:5432. Check what uses that port.`), { always: true });
    if (!Number.isSafeInteger(answer[what]) || answer[what] < 0) throw new StopError(`${STOPPED}: the check did not answer with a number.`);
    return answer[what];
  };

  /*
   * Opening a knowledge list can start a waiting source again. Without models
   * it fails, which deletes its saved progress and settles its credits, so the
   * start stops for one. With models on it is processed; only a scanned PDF
   * also needs Firecrawl, which can be set in .env.local or in the console,
   * so that is a note, not a stop.
   */
  let unfinished = null;
  try {
    unfinished = await count('unfinished');
  } catch (error) {
    if (error.always) throw error;
  }
  if (unfinished !== 0) {
    const found = unfinished === null ? 'The check for unfinished sources did not finish' : `The database has ${unfinished} unfinished source(s)`;
    if (!online?.env.AI_GATEWAY_API_KEY) {
      throw new StopError(`${STOPPED}. ${found}, and models are off. Opening their knowledge list can start them again; without models they fail, which deletes their saved progress and settles their credits.\nNothing was changed. Put AI_GATEWAY_API_KEY in .env.local and run \`npm run dev\` again.`);
    }
    if (!online.env.FIRECRAWL_API_KEY) console.warn(`Note: ${found}. Opening their knowledge list starts them again. A scanned PDF among them also needs Firecrawl: without FIRECRAWL_API_KEY in .env.local or a Firecrawl key in the console it fails and loses its saved progress.`);
  }

  const storage = storageEnv(target, STOPPED);
  /* Last, so a start that stops for another reason has not made a key. */
  const secrets = await loadSecrets(target, { newKey, countSealed: () => count('sealed') });
  await checkServer(target, await tools.query(target, checks, 'state', STOPPED), tools, STOPPED);

  console.log(`
  Site:           http://localhost:${target.port}
  Test sign-in:   http://localhost:${target.loginPort}
  Database:       ${target.database} (re0-dev, on this computer)
  Files:          ${target.storage.bucket} (re0-dev-storage, on this computer)
  Guard log:      ${path.relative(ROOT, log)}
  Stop:           Ctrl+C
`);
  if (online) {
    console.log(`  From .env.local (missing keys turn a feature off; see the README):\n${online.features.map(([name, on]) => `    ${on ? 'on ' : 'off'}  ${name}`).join('\n')}\n`);
  } else {
    console.log('  Closed: no key is read, and nothing outside this computer is reached except Google Fonts.\n');
  }
  return tools.runTogether([
    {
      name: 'Next',
      /* The same host as APP_BASE_URL: with 127.0.0.1, middleware rewrites would go to another origin. */
      args: [next, 'dev', '-H', 'localhost', '-p', String(target.port), ...passed],
      cwd: ROOT,
      env: guardedEnv({ log, fonts: true, online: Boolean(online), ...appEnv(target, secrets, storage, online?.env) }),
    },
    {
      name: 'The sign-in page',
      args: [path.join(SCRIPTS, 'login.mjs')],
      cwd: ROOT,
      env: guardedEnv({ log, APP_BASE_URL: `http://localhost:${target.port}`, LOGIN_PORT: String(target.loginPort), E2E_LOGIN_SECRET: secrets.E2E_LOGIN_SECRET }),
      ipc: true,
    },
  ]);
}
