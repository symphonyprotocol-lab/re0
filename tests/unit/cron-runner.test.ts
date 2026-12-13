import { readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JavaScript, run by the image as it is
import { parseSchedule, readJobs, runSchedule, untilConnected } from '../../deploy/docker/cron.mjs';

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

  describe('a call that reaches no app', () => {
    /* A port nothing listens on: what a draining app, which has closed its own, answers. */
    async function closedPort() {
      const server = createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      await new Promise((resolve) => server.close(resolve));
      return port;
    }

    it('is made again until an app answers, one second apart', async () => {
      const port = await closedPort();
      const waits: number[] = [];
      let server: Server | undefined;
      const status = await untilConnected(() => fetch(`http://127.0.0.1:${port}/api/cron/a`).then((response) => response.status), {
        wait: async (ms: number) => {
          waits.push(ms);
          /* The new app is up from the third try on. */
          if (waits.length === 2) {
            server = createServer((_, response) => response.writeHead(204).end());
            await new Promise<void>((resolve) => server!.listen(port, '127.0.0.1', resolve));
          }
        },
      });
      server?.close();
      expect([status, waits]).toEqual([204, [1_000, 1_000]]);
    });

    it('gives up after its tries, and never repeats a call that had an answer or failed otherwise', async () => {
      const port = await closedPort();
      let tries = 0;
      const refused = untilConnected(() => (tries++, fetch(`http://127.0.0.1:${port}/`)), { tries: 3, wait: async () => undefined });
      await expect(refused).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });
      expect(tries).toBe(3);
      let other = 0;
      await expect(untilConnected(() => (other++, Promise.reject(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))), { wait: async () => undefined })).rejects.toThrow('reset');
      await expect(untilConnected(() => (other++, Promise.reject(new DOMException('slow', 'TimeoutError'))), { wait: async () => undefined })).rejects.toThrow('slow');
      expect(other).toBe(2);
    });
  });
});
