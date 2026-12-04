import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as billing } from '@/app/billing/route';
import { GET as redeem } from '@/app/redeem/route';

/* Where the server listens, which is what Next gives a route when it listens on every address. */
const INTERNAL = 'https://0.0.0.0:3000';
const SITE = 'https://re0.example';

describe('/redeem and /billing', () => {
  afterEach(() => vi.unstubAllEnvs());

  function location(route: typeof redeem, path: string, re0Env: string | undefined) {
    vi.stubEnv('RE0_ENV', re0Env);
    vi.stubEnv('APP_BASE_URL', SITE);
    const response = route(new NextRequest(`${INTERNAL}${path}`));
    expect(response.status).toBe(302);
    return response.headers.get('location');
  }

  it.each(['production', 'test'])('lead to the site itself when RE0_ENV is %s', (re0Env) => {
    expect(location(billing, '/billing', re0Env)).toBe(`${SITE}/settings?tab=balance`);
    expect(location(redeem, '/redeem?code=AB-12', re0Env)).toBe(`${SITE}/settings?tab=balance&code=AB-12#redeem`);
  });

  it('follow the request, as before, when it is unset', () => {
    expect(location(billing, '/billing', undefined)).toBe(`${INTERNAL}/settings?tab=balance`);
    expect(location(redeem, '/redeem?code=AB-12', undefined)).toBe(`${INTERNAL}/settings?tab=balance&code=AB-12#redeem`);
  });

  it('check the code the same way either way', () => {
    for (const [re0Env, base] of [['production', SITE], [undefined, INTERNAL]] as const) {
      const plain = `${base}/settings?tab=balance#redeem`;
      for (const query of ['', '?code=', '?code=%20%20', '?code=%3Cscript%3E', '?code=a%2Fb', '?other=1']) {
        expect([query, location(redeem, `/redeem${query}`, re0Env)]).toEqual([query, plain]);
      }
      expect(location(redeem, `/redeem?code=${'A'.repeat(80)}`, re0Env)).toBe(`${base}/settings?tab=balance&code=${'A'.repeat(60)}#redeem`);
    }
  });
});
