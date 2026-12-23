/**
 * IndexNow for the pages that were there before it, run by hand on the
 * server (docs/self-hosting.md, "INDEXNOW_KEY"):
 *
 *   deploy/compose.sh production SETTINGS exec cron node /app/deploy/indexnow-backfill.mjs
 *   deploy/compose.sh production SETTINGS exec cron node /app/deploy/indexnow-backfill.mjs --send
 *
 * Without `--send` it only counts: how many addresses of each kind the
 * sitemap lists, and the first few. With it, they are submitted.
 *
 * It runs in the scheduler's container because that one already has what
 * this needs and nothing more: the way to the app, and `CRON_SECRET`. The
 * work is the app's (app/api/indexnow/backfill/route.ts); this asks for
 * it the way the scheduler asks for a job, and prints the answer. The
 * secret is read from its file and never printed.
 */
import { pathToFileURL } from 'node:url';
import { readSecret, Refused } from './settings.mjs';

/** Longer than the longest run: every request retried to its limit. */
const CALL_TIMEOUT_MS = 900_000;
const KINDS = ['pages', 'rees', 'posts'];

/** The report as lines for a person. */
export function reportLines(status, report) {
  if (status === 401) return ['indexnow: the app refused the secret (401)'];
  if (status === 409 && report?.error === 'already_running') return ['indexnow: a send is already running; wait for it'];
  if (!report?.counts) return [`indexnow: the app answered ${status} with nothing to read`];
  const lines = [`indexnow ${report.mode}: ${report.counts.total} addresses`];
  for (const kind of KINDS) {
    lines.push(`  ${kind}: ${report.counts[kind]}`);
    for (const url of report.first?.[kind] ?? []) lines.push(`    ${url}`);
  }
  if (report.mode === 'dry-run') {
    lines.push(report.enabled ? 'nothing was sent; add --send to submit them' : 'nothing was sent, and --send would send nothing: INDEXNOW_KEY is not set (or not a valid key), or this server keeps crawlers out');
    return lines;
  }
  (report.requests ?? []).forEach((request, index) => lines.push(`  request ${index + 1}: ${request.urls} addresses, ${request.status ?? 'no answer'}${request.tries > 1 ? ` after ${request.tries} tries` : ''}`));
  lines.push(report.stopped ? `${report.stopped}; ${report.submitted} of ${report.counts.total} submitted` : `submitted ${report.submitted} of ${report.counts.total}`);
  return lines;
}

export async function main(args, env, log = console.log) {
  if (args.some((arg) => arg !== '--send')) {
    log('Usage: node /app/deploy/indexnow-backfill.mjs [--send]');
    return 64;
  }
  const send = args.includes('--send');
  let secret;
  try {
    secret = readSecret(env.RE0_SECRETS_PATH || '/run/secrets/re0', 'CRON_SECRET', env.RE0_ENV).value;
  } catch (error) {
    log(`indexnow: ${error instanceof Refused ? error.message : 'CRON_SECRET could not be read'}`);
    return 78;
  }
  const url = new URL(`/api/indexnow/backfill${send ? '?send=1' : ''}`, env.RE0_CRON_TARGET || 'http://app:3000');
  let response;
  try {
    response = await fetch(url, { method: send ? 'POST' : 'GET', headers: { authorization: `Bearer ${secret}`, 'user-agent': 're0-cron' }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  } catch (error) {
    log(`indexnow: ${error?.name === 'TimeoutError' ? 'the app did not answer in time' : 'the app could not be reached'}`);
    return 1;
  }
  const report = await response.json().catch(() => null);
  for (const line of reportLines(response.status, report)) log(line);
  return response.ok && report?.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2), process.env));
