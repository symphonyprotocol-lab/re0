/**
 * The scheduled jobs, off Vercel: the `cron` container (compose.yaml) calls
 * each path in vercel.json's `crons` on its schedule, in UTC, the way Vercel
 * did: `GET` with `Authorization: Bearer $CRON_SECRET`.
 *
 * - vercel.json stays the one list of jobs; the image carries a copy.
 * - A job whose last call has not answered yet is not called again: it is
 *   skipped for that minute, and the skip is logged.
 * - Only the path and the status are logged; nothing of the answer.
 * - Minutes that pass while this is not running are not made up for.
 * - A call that reaches no app (refused, no address) is made again each
 *   second for up to 30 seconds: while deploy/rollout.sh replaces the app,
 *   `app` is two containers, and the old one refuses every new connection.
 */
import { readFileSync } from 'node:fs';

/** Longer than any job's maxDuration (800 s), so a slow job is not cut off from this side. */
const CALL_TIMEOUT_MS = 900_000;

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  /* Sunday is 0 or 7, as Vercel allows. */
  { name: 'day of week', min: 0, max: 7 },
];

/** One field: `*`, `*\/n`, `a`, `a-b`, `a-b/n`, or a list of those. The set of values it allows. */
function parseField(text, { name, min, max }) {
  const values = new Set();
  for (const part of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!match) throw new Error(`cron: cannot read the ${name} field "${text}"`);
    const [, , from, to, step] = match;
    const first = from === undefined ? min : Number(from);
    const last = from === undefined ? max : to === undefined ? (step ? max : first) : Number(to);
    const by = step === undefined ? 1 : Number(step);
    if (first < min || last > max || first > last || by < 1) throw new Error(`cron: the ${name} field "${text}" is out of range`);
    for (let value = first; value <= last; value += by) values.add(name === 'day of week' && value === 7 ? 0 : value);
  }
  return values;
}

/** A five-field schedule, as a test of one UTC minute. */
export function parseSchedule(schedule) {
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron: "${schedule}" does not have five fields`);
  const [minute, hour, day, month, weekday] = parts.map((part, index) => parseField(part, FIELDS[index]));
  /* As in cron: when both day fields are restricted, either may match. */
  const dayRestricted = parts[2] !== '*';
  const weekdayRestricted = parts[4] !== '*';
  return (date) => {
    if (!minute.has(date.getUTCMinutes()) || !hour.has(date.getUTCHours()) || !month.has(date.getUTCMonth() + 1)) return false;
    const byDay = day.has(date.getUTCDate());
    const byWeekday = weekday.has(date.getUTCDay());
    if (dayRestricted && weekdayRestricted) return byDay || byWeekday;
    return byDay && byWeekday;
  };
}

/** The jobs in vercel.json, each checked. */
export function readJobs(file) {
  const { crons } = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(crons) || !crons.length) throw new Error('cron: vercel.json has no crons');
  return crons.map(({ path, schedule }) => {
    if (typeof path !== 'string' || !/^\/api\/cron\/[a-z0-9-]+$/.test(path)) throw new Error('cron: a job has a path that is not /api/cron/<name>');
    return { path, schedule, due: parseSchedule(String(schedule)) };
  });
}

/**
 * Runs until stopped. `call(path)` resolves to a status; `now` and `wait`
 * are there for tests.
 */
export async function runSchedule(jobs, call, { now = () => new Date(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = console.log, stopped = () => false } = {}) {
  const running = new Set();
  let last = -1;
  while (!stopped()) {
    const at = now();
    const minute = Math.floor(at.getTime() / 60_000);
    if (minute !== last) {
      last = minute;
      const tick = new Date(minute * 60_000);
      for (const job of jobs) {
        if (!job.due(tick)) continue;
        if (running.has(job.path)) {
          log(`cron ${job.path} skipped: the last call has not finished`);
          continue;
        }
        running.add(job.path);
        const started = Date.now();
        call(job.path)
          .then((status) => log(`cron ${job.path} ${status} ${Date.now() - started}ms`))
          .catch((error) => log(`cron ${job.path} failed: ${error?.name === 'TimeoutError' ? 'timed out' : 'no answer'}`))
          .finally(() => running.delete(job.path));
      }
    }
    await wait(Math.max(1_000, 60_000 - (now().getTime() % 60_000)));
  }
}

/** Errors that mean the call reached no app, so nothing of it was sent. */
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

/** Runs `attempt` until it reaches an app, `tries` times at most, one second apart. Any other error ends it. */
export async function untilConnected(attempt, { tries = 30, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  for (let left = tries; ; left -= 1) {
    try {
      return await attempt();
    } catch (error) {
      if (left <= 1 || !NOT_CONNECTED.has(error?.cause?.code ?? error?.code)) throw error;
      await wait(1_000);
    }
  }
}

/** The container's own start: entrypoint.mjs cron. */
export async function startCron(env, jobsFile) {
  const base = new URL(env.RE0_CRON_TARGET || 'http://app:3000');
  const secret = env.CRON_SECRET;
  if (!secret) throw new Error('cron: CRON_SECRET is not set');
  const jobs = readJobs(jobsFile);
  console.log(`cron: ${jobs.length} jobs, UTC, calling ${base.origin}`);
  /* A call in flight is not waited for: the app finishes it, and the job is idempotent. */
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
  await runSchedule(jobs, async (path) => {
    /* One time limit for every try. */
    const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
    const response = await untilConnected(() => fetch(new URL(path, base), { headers: { authorization: `Bearer ${secret}`, 'user-agent': 're0-cron' }, signal }));
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  });
}
