import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JavaScript, run by the image as it is
import { parseSchedule, readJobs, runSchedule } from '../../deploy/docker/cron.mjs';

type Job = { path: string; schedule: string; due: (date: Date) => boolean };
const at = (iso: string) => new Date(iso);

describe('the cron container (deploy/docker/cron.mjs)', () => {
  it('reads every job in vercel.json, one for each cron route', () => {
    const jobs = readJobs('vercel.json') as Job[];
    const routes = readdirSync('app/api/cron').map((name) => `/api/cron/${name}`).sort();
    expect(jobs.map((job) => job.path).sort()).toEqual(routes);
  });

  it('matches minutes in UTC as cron does', () => {
    const daily = parseSchedule('30 3 * * *');
    expect(daily(at('2026-12-03T03:30:00Z'))).toBe(true);
    expect(daily(at('2026-12-03T03:31:00Z'))).toBe(false);
    expect(daily(at('2026-12-03T11:30:00+08:00'))).toBe(true);
    const every = parseSchedule('*/15 * * * *');
    expect([0, 15, 30, 45, 7].map((minute) => every(at(`2026-12-03T10:${String(minute).padStart(2, '0')}:00Z`)))).toEqual([true, true, true, true, false]);
    const sunday = parseSchedule('0 0 * * 7');
    expect(sunday(at('2026-12-06T00:00:00Z'))).toBe(true);
    expect(parseSchedule('0 0 1,15 * 1')(at('2026-12-07T00:00:00Z'))).toBe(true);
  });

  it('refuses a schedule it cannot read', () => {
    for (const bad of ['* * * *', '61 * * * *', 'a * * * *', '5-1 * * * *']) expect(() => parseSchedule(bad)).toThrow();
  });

  it('calls each job when due, and skips one whose last call has not answered', async () => {
    let clock = at('2026-12-03T00:00:30Z').getTime();
    const jobs = [{ path: '/api/cron/a', due: () => true }, { path: '/api/cron/b', due: parseSchedule('*/2 * * * *') }];
    const calls: string[] = [];
    const lines: string[] = [];
    let release!: () => void;
    const slow = new Promise<number>((resolve) => (release = () => resolve(200)));
    let ticks = 0;
    await runSchedule(jobs, (path: string) => {
      calls.push(path);
      return path === '/api/cron/a' ? slow : Promise.resolve(204);
    }, {
      now: () => new Date(clock),
      wait: async () => {
        clock += 60_000;
        ticks += 1;
        if (ticks === 2) release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
      log: (line: string) => lines.push(line),
      stopped: () => ticks >= 4,
    });
    /* Minute 0: both. 1: a is still running, b not due. 2: both. 3: a. */
    expect(calls).toEqual(['/api/cron/a', '/api/cron/b', '/api/cron/a', '/api/cron/b', '/api/cron/a']);
    expect(lines).toContain('cron /api/cron/a skipped: the last call has not finished');
  });
});
