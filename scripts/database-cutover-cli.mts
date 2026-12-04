/**
 * The production database step and the cutover's manual levers
 * (scripts/database-cutover.mts, docs/cutover/production-cutover.md).
 *
 *   npm run db:deploy                                   production build, after `next build` (vercel.json)
 *   npm run db:cutover -- status                        what the database holds; changes nothing
 *   npm run db:cutover -- search-indexes --confirm=<target> [--budget-minutes=120]
 *                                                       build Discover's passage indexes by hand
 *   npm run db:cutover -- chunk-bits --confirm=<target> [--batch=2000] [--pause-ms=200]
 *                                                       fill chunk_bit for passages stored before 0079 (lib/infra/chunk-bits.ts)
 *   npm run db:cutover -- drop-retired-indexes --confirm=<target>
 *                                                       drop the search indexes nothing reads any more, concurrently
 *   npm run db:cutover -- rollback --confirm=<target>   old app's schema back into public, rebuild parked
 *   npm run db:cutover -- resume --confirm=<target>     the reverse, after a rollback
 *   npm run db:cutover -- drop-legacy --confirm=<target> end of the rollback window
 *
 * Against production, with Neon's direct (not `-pooler`) connection string
 * held only in a shell variable -- `vercel env run -e production` cannot
 * pull the Sensitive DATABASE_URL, so .env.local's local database would
 * answer instead (docs/cutover/production-cutover.md §2.5):
 *
 *   read -s "PROD_DB?Neon direct URL: "; echo
 *   DATABASE_URL_UNPOOLED="$PROD_DB" npm run db:cutover -- rollback --confirm=<target>
 *   unset PROD_DB
 *
 * `<target>` is the Neon endpoint id (`ep-…`) the command prints when it is
 * missing or wrong, so nobody changes a database they did not look at. The
 * connection is DATABASE_URL_UNPOOLED, else DATABASE_URL -- the same one
 * drizzle-kit migrates through -- on the driver DB_DRIVER names
 * (lib/infra/db-driver.ts). With `pg` the string must reach Postgres itself,
 * not a pooler: the locks and settings below belong to one session.
 *
 * After its transaction commits, `deploy` builds Discover's passage indexes
 * concurrently if they are missing or invalid (lib/infra/search-indexes.ts):
 * within SEARCH_INDEX_BUDGET_MINUTES (default 20, inside Vercel's 45-minute
 * build), with maintenance_work_mem raised to SEARCH_INDEX_MEMORY (default
 * 512MB). That step never fails the deploy: whatever is not built by then is
 * left for the next deploy or `search-indexes`, and search answers without
 * them meanwhile. It never drops an index: the retired ones
 * (RETIRED_SEARCH_INDEXES) it only reports, for `drop-retired-indexes` by hand.
 */
import nextEnv from '@next/env';
import { Client, neonConfig } from '@neondatabase/serverless';
import { join } from 'node:path';
import pg from 'pg';
import { databaseDriver, directPgConnection, PG_CONNECT_TIMEOUT_MS } from '../lib/infra/db-driver.js';
import { dropRetiredSearchIndexes, ensureSearchIndexes, retiredSearchIndexes, searchIndexStates, type RetiredIndex, type SearchIndexOutcome } from '../lib/infra/search-indexes.js';
import { backfillChunkBits, chunkBitsComplete } from '../lib/infra/chunk-bits.js';
import { CutoverRefused, deployDatabase, dropLegacy, inspect, planDeploy, resumeCutover, rollbackCutover, type DatabaseState } from './database-cutover.mjs';

nextEnv.loadEnvConfig(process.cwd());

function refuse(reason: string): never {
  console.error(`refused: ${reason}`);
  process.exit(1);
}

const command = process.argv[2] ?? '';
const confirm = process.argv.find((arg) => arg.startsWith('--confirm='))?.slice('--confirm='.length);
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) refuse('DATABASE_URL_UNPOOLED / DATABASE_URL is not set');

const driver = databaseDriverOrRefuse();
const parsed = addressOrRefuse(url);
const local = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
/* The Neon endpoint id (`ep-…`, pooler or not); a local database is named by host and database. */
const first = parsed.hostname.split('.')[0]!.replace(/-pooler$/, '');
const target = first.startsWith('ep-') ? first : `${parsed.hostname}${parsed.pathname}`;

/* The local Docker database sits behind tests/fixtures/wsproxy.mjs; never route a remote host through it. */
const wsProxy = driver === 'neon' && local && !process.env.VERCEL ? process.env.DATABASE_WS_PROXY : undefined;
if (wsProxy) {
  neonConfig.wsProxy = () => wsProxy;
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineTLS = false;
  neonConfig.pipelineConnect = false;
}

function databaseDriverOrRefuse() {
  try {
    return databaseDriver();
  } catch (error) {
    return refuse((error as Error).message);
  }
}

/** The error from `new URL` holds the whole address, password included, so it is never shown. */
function addressOrRefuse(address: string): URL {
  try {
    return new URL(address);
  } catch {
    return refuse('DATABASE_URL_UNPOOLED / DATABASE_URL is not a valid address; percent-encode special characters in the password');
  }
}

function pgClient(connectionString: string) {
  let connection;
  try {
    connection = directPgConnection(connectionString);
  } catch (error) {
    return refuse((error as Error).message);
  }
  const created = new pg.Client({ ...connection, connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS, keepAlive: true });
  /* A dropped connection fails the query that was using it; without a listener it would also end the process. */
  created.on('error', (error) => console.error(`database connection lost: ${error.message}`));
  return created;
}

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const budgetArg = option('budget-minutes');

function positive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function describeIndexes(outcomes: SearchIndexOutcome[]): string {
  return outcomes.map((outcome) => `${outcome.name}=${outcome.action}${outcome.ms ? ` (${Math.round(outcome.ms / 1000)} s)` : ''}${outcome.detail ? ` [${outcome.detail}]` : ''}`).join(' ');
}

function describeRetired(indexes: RetiredIndex[]): string {
  return indexes.map((index) => `${index.name} (${(index.bytes / 2 ** 30).toFixed(2)} GiB${index.valid ? '' : ', invalid'})`).join(', ');
}

async function buildSearchIndexes(budgetMinutes: number): Promise<SearchIndexOutcome[]> {
  return ensureSearchIndexes(client, {
    budgetMs: budgetMinutes * 60_000,
    memory: process.env.SEARCH_INDEX_MEMORY || '512MB',
    log: (line) => console.log(line),
  });
}

function describe(state: DatabaseState): string {
  return [
    `public=${state.public}`,
    `journal_last=${state.journalLast ?? 'none'}`,
    `legacy_main=${state.legacyArchived}`,
    `rebuild_parked=${state.rebuildParked}`,
    `vector_in=${state.vectorSchema ?? 'none'}`,
  ].join(' ');
}

if (command === 'deploy' && process.env.VERCEL && process.env.VERCEL_ENV !== 'production') {
  refuse('db:deploy runs only in a production build (Preview builds do not touch a database)');
}
console.log(`database: ${target}`);

const client = driver === 'pg' ? pgClient(url) : new Client({ connectionString: url });
try {
  await client.connect();
} catch (error) {
  /* The driver rejects with a bare WebSocket ErrorEvent; say what failed instead of dumping it. */
  refuse(`could not connect to ${target}: ${(error as { message?: string })?.message || 'connection error'}`);
}
try {
  switch (command) {
    case 'deploy': {
      const started = Date.now();
      const result = await deployDatabase(client, join(process.cwd(), 'db', 'migrations'));
      console.log(`before:  ${describe(result.before)}`);
      console.log(`plan:    ${result.reason}`);
      if (result.archived) console.log('archived the old app: its tables and types moved from public to legacy_main, drizzle renamed to legacy_drizzle');
      console.log(result.applied.length ? `applied: ${result.applied.map((m) => m.tag).join(', ')}` : 'applied: nothing pending');
      console.log(`after:   ${describe(await inspect(client))} (${Date.now() - started} ms, one transaction)`);
      /* Committed above; from here nothing fails the deploy. */
      try {
        const outcomes = await buildSearchIndexes(positive(process.env.SEARCH_INDEX_BUDGET_MINUTES, 20));
        console.log(`search indexes: ${describeIndexes(outcomes)}`);
        const retired = await retiredSearchIndexes(client);
        if (retired.length) console.log(`retired indexes still here: ${describeRetired(retired)}; drop them by hand (db:cutover -- drop-retired-indexes)`);
      } catch (error) {
        console.warn(`search indexes: not built this time (${error instanceof Error ? error.message : String(error)}); search answers without them until a later deploy or \`db:cutover -- search-indexes\` builds them`);
      }
      break;
    }
    case 'search-indexes': {
      if (confirm !== target) refuse(`pass --confirm=${target} to build the search indexes on this database`);
      const outcomes = await buildSearchIndexes(positive(budgetArg, 120));
      console.log(`search indexes: ${describeIndexes(outcomes)}`);
      break;
    }
    case 'drop-retired-indexes': {
      if (confirm !== target) refuse(`pass --confirm=${target} to drop the retired search indexes on this database`);
      const outcomes = await dropRetiredSearchIndexes(client, { log: (line) => console.log(line) });
      console.log(`retired indexes: ${outcomes.map((outcome) => `${outcome.name}=${outcome.action}${outcome.detail ? ` [${outcome.detail}]` : ''}`).join(' ')}`);
      if (outcomes.some((outcome) => outcome.action === 'failed' || outcome.action === 'skipped')) process.exitCode = 2;
      break;
    }
    case 'chunk-bits': {
      if (confirm !== target) refuse(`pass --confirm=${target} to fill chunk_bit on this database`);
      const batch = positive(option('batch'), 2000);
      if (batch > 5000) refuse('--batch is at most 5000');
      const pause = Number(option('pause-ms') ?? 200);
      const outcome = await backfillChunkBits(client, { batch, pauseMs: Number.isFinite(pause) && pause >= 0 ? pause : 200, log: (line) => console.log(line) });
      if (!outcome.completed) process.exitCode = 2;
      break;
    }
    case 'status': {
      const state = await inspect(client);
      console.log(describe(state));
      if (state.public === 'rebuild') {
        const indexes = await searchIndexStates(client).catch(() => null);
        if (indexes) console.log(`search indexes: ${[...indexes].map(([name, value]) => `${name}=${value}`).join(' ')}`);
        const retired = await retiredSearchIndexes(client).catch(() => null);
        if (retired) console.log(`retired indexes: ${retired.length ? `${describeRetired(retired)} (db:cutover -- drop-retired-indexes)` : 'none left'}`);
        const bits = await chunkBitsComplete(client).catch(() => null);
        if (bits !== null) console.log(`chunk bits: ${bits ? 'complete' : 'not filled yet (db:cutover -- chunk-bits)'}`);
      }
      const plan = planDeploy(state);
      console.log('refuse' in plan ? `a production build would refuse: ${plan.refuse}` : `a production build would: ${plan.reason}`);
      break;
    }
    case 'rollback':
    case 'resume':
    case 'drop-legacy': {
      if (confirm !== target) refuse(`pass --confirm=${target} to ${command} this database`);
      const action = command === 'rollback' ? rollbackCutover : command === 'resume' ? resumeCutover : dropLegacy;
      const after = await action(client);
      console.log(`${command} done: ${describe(after)}`);
      if (command === 'rollback') console.log('next: Instant Rollback to the old production deployment (Vercel dashboard, or `vercel rollback <deployment>`)');
      if (command === 'resume') console.log('next: promote the rebuild deployment again (Vercel dashboard, or `vercel promote <deployment>`)');
      break;
    }
    default:
      refuse('usage: database-cutover-cli.mts deploy | status | search-indexes | chunk-bits | drop-retired-indexes | rollback | resume | drop-legacy [--confirm=<target>] [--budget-minutes=<n>] [--batch=<n>] [--pause-ms=<n>]');
  }
} catch (error) {
  if (error instanceof CutoverRefused) refuse(error.message);
  console.error(error);
  process.exit(1);
} finally {
  await client.end();
}
