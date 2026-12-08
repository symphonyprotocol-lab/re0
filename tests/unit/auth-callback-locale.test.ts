import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/* The provider exchange and the session store are the integration suite's (tests/integration/account.test.ts); here only what the callback sends back. */
vi.mock('@/lib/services/auth', () => ({
  completeOAuth: vi.fn(async () => ({ sessionToken: 'token', expiresAt: new Date(Date.now() + 3_600_000), returnTo: '/en/r/x', userId: 'u', created: false, lang: 'en' })),
  handshakeInvite: vi.fn(async () => 'INVITE42'),
  handshakeReturnTo: vi.fn(async () => '/r/tides?tab=intro'),
}));

const { GET } = await import('@/app/api/auth/[provider]/callback/route');
const { loginRetryPath } = await import('@/lib/domain/auth');

describe('sign-in callback', () => {
  it("makes the account's language this browser's cookie, whatever the browser asked for", async () => {
    const request = new NextRequest('https://re0.test/api/auth/github/callback?code=c&state=s', { headers: { cookie: 're0_lang=zh', 'accept-language': 'zh-CN' } });
    const response = await GET(request, { params: Promise.resolve({ provider: 'github' }) });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(/\/en\/r\/x$/);
    const cookie = response.cookies.get('re0_lang');
    expect(cookie).toMatchObject({ value: 'en', path: '/', sameSite: 'lax' });
    expect(cookie?.httpOnly).toBeFalsy();
  });

  it('sends a failure back to the login page with the invite and the page it started from', async () => {
    const request = new NextRequest('https://re0.test/api/auth/github/callback?error=access_denied', { headers: { cookie: 're0_oauth=sealed' } });
    const response = await GET(request, { params: Promise.resolve({ provider: 'github' }) });
    const back = new URL(response.headers.get('location')!);
    expect(back.pathname).toBe('/login');
    expect(Object.fromEntries(back.searchParams)).toEqual({ error: 'oauth_canceled', invite: 'INVITE42', returnTo: '/r/tides?tab=intro' });
  });
});

describe('the way back after a failed sign-in', () => {
  it('keeps a same-site page to return to, and the invite', () => {
    expect(loginRetryPath('oauth_failed', 'INVITE42', '/p/abc#answers')).toBe('/login?error=oauth_failed&invite=INVITE42&returnTo=%2Fp%2Fabc%23answers');
    expect(loginRetryPath('oauth_failed', null, '/en/r/x')).toBe('/login?error=oauth_failed&returnTo=%2Fen%2Fr%2Fx');
  });

  it('drops anything that is not a safe same-site path, and the default', () => {
    for (const returnTo of ['https://elsewhere.example/', '//elsewhere.example', '/\\elsewhere.example', 'javascript:alert(1)', '/r/x\u0000', null, undefined, 42, '/rees']) {
      expect(loginRetryPath('oauth_failed', null, returnTo)).toBe('/login?error=oauth_failed');
    }
  });
});
