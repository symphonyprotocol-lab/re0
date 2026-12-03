/**
 * Drops and recreates the public schema of the database DATABASE_URL points
 * at, then applies db/migrations. rebuild-proposal.md 8: the Neon dev branch
 * starts over with the rebuild. (That branch is gone -- local development uses
 * the Docker database in docker-compose.yml, reset with `docker compose down
 * -v` -- so local mode is only for another non-production Neon branch.)
 *
 *   npm run db:reset-dev -- --confirm=<endpoint id>
 *
 * Local mode refuses unless every check below passes, and prints what it is
 * about to drop first:
 *
 *   - the host is a Neon endpoint (`ep-…….neon.tech`);
 *   - it is not the endpoint any of POSTGRES_* / PGHOST* name -- in
 *     .env.local those point at the production main branch;
 *   - it is not listed in PRODUCTION_DATABASE_ENDPOINTS (comma-separated
 *     endpoint ids; required in preview mode, optional locally);
 *   - DATABASE_URL_UNPOOLED, which drizzle-kit migrates through, names the
 *     same endpoint;
 *   - `--confirm` repeats the endpoint id, so nobody resets a branch they did
 *     not look at.
 *
 *   ALLOW_PREVIEW_DATABASE_RESET=1 npm run db:prepare-preview
 *
 * re0 no longer deploys Previews (AGENTS.md) and vercel.json no longer runs
 * this, so preview mode also refuses unless ALLOW_PREVIEW_DATABASE_RESET is
 * `1` in that build's environment: a Preview build re-enabled by accident
 * must not be one hand-kept endpoint list away from dropping a database.
 *
 * Preview mode runs in the Vercel build. Neon's integration gives each git
 * branch a copy of main, which still holds the old 86-table schema the new
 * baseline cannot apply on top of. When -- and only when -- VERCEL_ENV is
 * `preview`, the endpoint is not a listed production one, and the schema is the old
 * one (it has the legacy `workspace` table and no `ree` table), the copy is
 * cleared once; later builds of the same branch find `ree` and leave it alone.
 * It is also cleared when its drizzle journal no longer fits db/migrations --
 * an applied migration the branch has since rewritten, or a file the
 * migrator would skip because a newer one ran first -- which would otherwise
 * fail every later build of the branch.
 */
import nextEnv from '@next/env';
import { neon } from '@neondatabase/serverless';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { databaseDriver } from '../lib/infra/db-driver.js';
import { journalProblems, localMigrations } from './migration-journal.mjs';

nextEnv.loadEnvConfig(process.cwd());

/*
 * Only Neon's driver, which clears the database below: with any other, the
 * migration could be refused after that and leave the database empty. The
 * setting is not printed, in case it is a connection string. Once checked it
 * is set, so the migration is handed the same one: drizzle.config.ts does not
 * let an env file replace what it was given.
 *
 * Not covered: drizzle-kit's own check that it can only use this driver
 * (scripts/drizzle-kit-driver.ts) runs with the migration, after the clear.
 * Should it fail, say after a drizzle-kit upgrade, the migration stops and
 * the database stays empty until it is run again.
 */
function onlyNeon(): 'neon' {
  try {
    const driver = databaseDriver();
    if (driver === 'neon') return driver;
  } catch {
    /* Not a driver at all: refused the same way. */
  }
  return refuse('DB_DRIVER must be unset or "neon"; this script works only with Neon');
}
process.env.DB_DRIVER = onlyNeon();

/** Endpoints that serve production. Never reset, whatever else is true. */
const PRODUCTION_ENDPOINTS = new Set(
  (process.env.PRODUCTION_DATABASE_ENDPOINTS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);

const PRODUCTION_VARIABLES = [
  'POSTGRES_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_URL_NO_SSL',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_HOST',
  'PGHOST',
  'PGHOST_UNPOOLED',
];

function refuse(reason: string): never {
  console.error(`refused: ${reason}`);
  process.exit(1);
}

/** The `ep-…` endpoint id from a URL or a bare host, pooler or not. */
function endpointOf(value: string | undefined): string | null {
  if (!value) return null;
  let host = value;
  try {
    host = new URL(value).hostname;
  } catch {
    /* a bare host */
  }
  const first = host.split('.')[0] ?? '';
  const endpoint = first.replace(/-pooler$/, '');
  return endpoint.startsWith('ep-') ? endpoint : null;
}

const url = process.env.DATABASE_URL;
if (!url) refuse('DATABASE_URL is not set');
const host = new URL(url).hostname;
const endpoint = endpointOf(url);
const preview = process.argv.includes('--preview');

console.log(`DATABASE_URL host: ${host}`);
console.log(`endpoint:          ${endpoint ?? '(not a Neon endpoint)'}`);

if (!endpoint || !host.endsWith('.neon.tech')) refuse('DATABASE_URL is not a Neon endpoint');
if (PRODUCTION_ENDPOINTS.has(endpoint)) refuse(`${endpoint} is a production endpoint`);

const sql = neon(url);

if (preview) {
  if (process.env.VERCEL_ENV !== 'preview') refuse('--preview runs only in a Vercel preview build');
  if (process.env.ALLOW_PREVIEW_DATABASE_RESET !== '1') refuse('Preview deployments are retired; set ALLOW_PREVIEW_DATABASE_RESET=1 in the Preview environment to clear a preview database');
  /* Without the deny list a preview that fell back to the production database would look like a legacy preview copy. */
  if (PRODUCTION_ENDPOINTS.size === 0) refuse('set PRODUCTION_DATABASE_ENDPOINTS in the Preview environment before clearing anything');
  const [state] = (await sql`
    select to_regclass('public.workspace') is not null as legacy,
           to_regclass('public.ree') is not null as rebuilt
  `) as { legacy: boolean; rebuilt: boolean }[];
  if (state?.legacy && !state.rebuilt) {
    console.log('preview database holds the legacy schema; clearing it once');
  } else {
    /* A copy that ran a migration this branch has since rewritten can never catch up (scripts/migration-journal.mts). */
    const [journal] = (await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`) as { present: boolean }[];
    const applied = journal?.present
      ? ((await sql`select hash, created_at from drizzle.__drizzle_migrations`) as { hash: string; created_at: string | number }[]).map((row) => ({
          hash: row.hash,
          createdAt: Number(row.created_at),
        }))
      : [];
    const problems = journalProblems(applied, localMigrations(join(process.cwd(), 'db', 'migrations')));
    if (!problems.length) {
      console.log('preview database already on the rebuild schema (or empty) and its journal fits db/migrations; nothing to clear');
      process.exit(0);
    }
    for (const problem of problems) console.log(`journal mismatch: ${problem}`);
    console.log('preview database journal does not fit db/migrations; clearing it');
  }
} else {
  for (const name of PRODUCTION_VARIABLES) {
    const other = endpointOf(process.env[name]);
    if (other && other === endpoint) refuse(`DATABASE_URL names the same endpoint as ${name} (production)`);
  }
  const unpooled = endpointOf(process.env.DATABASE_URL_UNPOOLED);
  if (unpooled && unpooled !== endpoint) {
    refuse(`DATABASE_URL_UNPOOLED names ${unpooled}, not ${endpoint}; migrations would go elsewhere`);
  }
  const confirm = process.argv.find((arg) => arg.startsWith('--confirm='))?.slice('--confirm='.length);
  if (confirm !== endpoint) refuse(`pass --confirm=${endpoint} to reset this endpoint`);
}

console.log(`dropping schema public (and drizzle's migration journal) on ${endpoint} ...`);
await sql`drop schema if exists drizzle cascade`;
await sql`drop schema public cascade`;
await sql`create schema public`;
await sql`grant all on schema public to public`;
console.log('schema recreated; applying migrations');

if (!preview) {
  /* The build runs `db:migrate` itself right after this. */
  const run = spawnSync('npx', ['drizzle-kit', 'migrate'], { stdio: 'inherit' });
  if (run.status !== 0) refuse('drizzle-kit migrate failed');
  /* drizzle-kit has been seen to exit 0 without applying anything; trust the schema, not the exit code. */
  const [applied] = (await sql`select to_regclass('public.ree') is not null as ok`) as { ok: boolean }[];
  if (!applied?.ok) refuse('schema cleared but migrations did not apply; run `npm run db:migrate`');
}
console.log('done');
