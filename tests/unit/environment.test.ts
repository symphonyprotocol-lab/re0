import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import robots from '@/app/robots';
import { consoleEnvironment, mayBeCrawled, selfHosted } from '@/lib/environment';

const RE0 = [undefined, '', 'production', 'test', 'Production', 'production ', 'prod', 'rehearsal'];
const VERCEL = [undefined, '', 'production', 'preview', 'development', 'unknown'];
const NODE = [undefined, 'production', 'development', 'test'];
const EVERY = RE0.flatMap((RE0_ENV) => VERCEL.flatMap((VERCEL_ENV) => NODE.map((NODE_ENV) => ({ RE0_ENV, VERCEL_ENV, NODE_ENV }))));

describe('deployment environment', () => {
  it('is what it was before RE0_ENV wherever that is unset', () => {
    const unset = EVERY.filter((env) => env.RE0_ENV === undefined);
    expect(unset).toHaveLength(VERCEL.length * NODE.length);
    for (const env of unset) {
      /* Word for word what robots.ts and the console's layout used to say. */
      const closed = env.VERCEL_ENV && env.VERCEL_ENV !== 'production';
      const label = env.VERCEL_ENV === 'production' ? 'production' : env.VERCEL_ENV === 'preview' ? 'preview' : env.NODE_ENV === 'production' ? 'production' : 'development';
      expect([env, mayBeCrawled(env), consoleEnvironment(env, env.NODE_ENV)]).toEqual([env, !closed, label]);
    }
  });

  it('lets crawlers in, where RE0_ENV is set, only if it and VERCEL_ENV agree on production', () => {
    for (const env of EVERY.filter((each) => each.RE0_ENV !== undefined)) {
      const agreed = env.RE0_ENV === 'production' && (!env.VERCEL_ENV || env.VERCEL_ENV === 'production');
      expect([env, mayBeCrawled(env)]).toEqual([env, agreed]);
      const label = env.NODE_ENV !== 'production' ? 'development' : agreed ? 'production' : 'preview';
      expect([env, consoleEnvironment(env, env.NODE_ENV)]).toEqual([env, label]);
    }
  });

  it('takes NODE_ENV from where Next puts its value in, not from the environment it is given', () => {
    /* What a built server has: the value from the build. `NODE_ENV=development next start` does not change it. */
    for (const started of NODE) {
      expect(consoleEnvironment({ NODE_ENV: started }, 'production')).toBe('production');
      expect(consoleEnvironment({ NODE_ENV: started }, 'development')).toBe('development');
      expect(consoleEnvironment({ RE0_ENV: 'production', NODE_ENV: started }, 'production')).toBe('production');
    }
    expect(readFileSync('lib/environment.ts', 'utf8')).toContain('= process.env.NODE_ENV)');
  });

  it('is a server of our own wherever RE0_ENV is set, even to nothing', () => {
    expect(selfHosted({})).toBe(false);
    for (const RE0_ENV of ['', 'test', 'production', 'other']) expect(selfHosted({ RE0_ENV })).toBe(true);
  });

  it('keeps crawlers out wherever RE0_NOINDEX is set to anything but 0, and changes nothing otherwise', () => {
    for (const env of EVERY) {
      for (const RE0_NOINDEX of [undefined, '', '0']) {
        expect([env, RE0_NOINDEX, mayBeCrawled({ ...env, RE0_NOINDEX })]).toEqual([env, RE0_NOINDEX, mayBeCrawled(env)]);
      }
      for (const RE0_NOINDEX of ['1', 'true', 'yes', ' 1', '01']) {
        expect([env, RE0_NOINDEX, mayBeCrawled({ ...env, RE0_NOINDEX })]).toEqual([env, RE0_NOINDEX, false]);
        if (env.RE0_ENV !== undefined) expect(consoleEnvironment({ ...env, RE0_NOINDEX }, env.NODE_ENV)).not.toBe('production');
      }
    }
  });

  it('never labels anything production that crawlers are kept out of, where RE0_ENV is set', () => {
    for (const env of EVERY.filter((each) => each.RE0_ENV !== undefined)) {
      if (!mayBeCrawled(env)) expect([env, consoleEnvironment(env, env.NODE_ENV)]).not.toEqual([env, 'production']);
    }
  });
});

describe('robots.txt', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('follows every combination, as it is asked for', () => {
    for (const env of EVERY) {
      vi.stubEnv('RE0_ENV', env.RE0_ENV);
      vi.stubEnv('VERCEL_ENV', env.VERCEL_ENV);
      const result = robots();
      if (mayBeCrawled(env)) {
        expect([env, result.rules]).toMatchObject([env, { allow: '/' }]);
        expect(result.sitemap).toBeDefined();
      } else {
        expect([env, result]).toEqual([env, { rules: { userAgent: '*', disallow: '/' } }]);
      }
    }
  });

  it('disallows everything on production with RE0_NOINDEX=1, and only then', () => {
    vi.stubEnv('RE0_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', undefined);
    for (const value of [undefined, '', '0']) {
      vi.stubEnv('RE0_NOINDEX', value);
      expect([value, robots().rules]).toMatchObject([value, { allow: '/' }]);
    }
    vi.stubEnv('RE0_NOINDEX', '1');
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });
});

describe('next.config.mjs', () => {
  /* As a build loads it, in a process of its own. */
  function config(standalone: string | undefined): Record<string, unknown> {
    const env = { ...process.env, RE0_STANDALONE: standalone } as NodeJS.ProcessEnv;
    if (standalone === undefined) delete env.RE0_STANDALONE;
    const script = "import('./next.config.mjs').then((m) => console.log(JSON.stringify({ keys: Object.keys(m.default), ...m.default })))";
    const result = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8' });
    expect(result.stderr).toBe('');
    return JSON.parse(result.stdout) as Record<string, unknown>;
  }

  it('makes the standalone server only for exactly RE0_STANDALONE=1', () => {
    const plain = config(undefined);
    expect(plain.keys).not.toContain('output');
    expect(plain.keys).not.toContain('experimental');
    for (const value of ['', '0', 'true', ' 1']) expect(config(value)).toEqual(plain);
    expect(plain.images).not.toHaveProperty('unoptimized');
    const { output, experimental, keys, images, ...rest } = config('1') as { images: Record<string, unknown> } & Record<string, unknown>;
    expect({ output, experimental }).toEqual({ output: 'standalone', experimental: { isrFlushToDisk: false } });
    expect(keys).toEqual(['output', 'experimental', ...(plain.keys as string[])]);
    const { unoptimized, ...otherImages } = images;
    expect(unoptimized).toBe(true);
    expect({ keys: plain.keys, images: otherImages, ...rest }).toEqual(plain);
  });
});
