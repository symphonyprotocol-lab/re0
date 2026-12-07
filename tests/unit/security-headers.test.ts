import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NextConfig } from 'next';
import { NextRequest } from 'next/server';
import { getScriptNonceFromHeader } from 'next/dist/server/app-render/get-script-nonce-from-header';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { middleware } from '@/middleware';
import { contentSecurityPolicy } from '@/lib/http/csp';
import { PATH_HEADER, SESSION_COOKIE } from '@/lib/http/cookies';

async function nextConfig(): Promise<NextConfig> {
  vi.resetModules();
  // @ts-expect-error -- next.config.mjs is plain JavaScript without a declaration file.
  return (await import('@/next.config.mjs')).default as NextConfig;
}

async function configHeaders(source: string): Promise<Record<string, string>> {
  const rules = await (await nextConfig()).headers!();
  const rule = rules.find((candidate) => candidate.source === source);
  return Object.fromEntries((rule?.headers ?? []).map(({ key, value }) => [key.toLowerCase(), value]));
}

/** Every config header a request for this path gets, matched the way Next matches them at runtime (router-utils/filesystem). */
async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = await (await nextConfig()).headers!();
  const found: Record<string, string> = {};
  for (const rule of rules) {
    if (getPathMatch(rule.source, { strict: true, removeUnnamedParams: true })(path) === false) continue;
    for (const { key, value } of rule.headers) found[key.toLowerCase()] = value;
  }
  return found;
}

const NO_FRAMES = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SOURCE_FILE = '/api/rees/1d2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d/knowledge/0c8f4f43-1f0a-4cf5-9f44-8a4c7bd5e222/file';

function page(path: string, cookies: Record<string, string> = {}) {
  const request = new NextRequest(`https://re0.test${path}`, { headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') } });
  return middleware(request);
}

/** The value the page's request carries on to rendering (NextResponse.next({ request: { headers } })). */
function forwarded(response: Response, name: string): string | null {
  return response.headers.get(`x-middleware-request-${name}`);
}

function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).filter((words) => words[0]).map(([name, ...values]) => [name!, values]));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('security response headers', () => {
  it('sends the hardening headers on every route', async () => {
    const headers = await configHeaders('/:path*');
    expect(headers['strict-transport-security']).toMatch(/max-age=\d{8,}/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('camera=()');
    for (const path of ['/', '/zh', '/zh/rees/x/knowledge', '/admin/users', '/api/rees/x/knowledge/y/text', '/api/rees/x/knowledge', '/media/a.png', '/api/rees/x/knowledge/y/file/more', '/api/storage/file']) {
      expect((await headersFor(path))['x-frame-options'], path).toBe('DENY');
    }
    /* Pages get their policy from middleware; a second, nonce-less one here would block every script. */
    expect(headers).not.toHaveProperty('content-security-policy');
    expect(headers).not.toHaveProperty('content-security-policy-report-only');
  });

  it('enforces the full policy on every page with a fresh nonce, no inline scripts', async () => {
    const first = page('/zh');
    const second = page('/en/pricing');
    const policy = first.headers.get('content-security-policy')!;
    expect(policy).toBeTruthy();
    expect(first.headers.get('content-security-policy-report-only')).toBeNull();
    const nonce = getScriptNonceFromHeader(policy)!;
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(getScriptNonceFromHeader(second.headers.get('content-security-policy')!)).not.toBe(nonce);
    /* Next stamps its script tags with the nonce it finds in the request's header: the same policy, same nonce. */
    expect(forwarded(first, 'content-security-policy')).toBe(policy);

    const parsed = directives(policy);
    expect(parsed.get('script-src')).toEqual(["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'", 'https://cdn.paddle.com']);
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(parsed.get('default-src')).toEqual(["'self'"]);
    /* This origin: a knowledge source's original PDF in its preview (the file route allows only that to be framed). */
    expect(parsed.get('frame-src')).toEqual(["'self'", 'https://*.paddle.com']);
    expect(parsed.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(parsed.get('connect-src')).toEqual(["'self'", 'blob:', 'https://vercel.com', 'https://*.blob.vercel-storage.com', 'https://*.paddle.com']);
    expect(parsed.get('frame-ancestors')).toEqual(["'none'"]);
    expect(parsed.get('object-src')).toEqual(["'none'"]);
    expect(parsed.get('base-uri')).toEqual(["'self'"]);
    expect(parsed.has('upgrade-insecure-requests')).toBe(true);
    /* No wildcard scheme sources anywhere ("https:" alone would allow any host). */
    for (const values of parsed.values()) expect(values).not.toContain('https:');
  });

  it('ignores a policy the client sent, and still gates the workspace and console by cookie', async () => {
    const request = new NextRequest('https://re0.test/zh', { headers: { 'content-security-policy-report-only': "script-src 'nonce-attacker'" } });
    const response = middleware(request);
    expect(forwarded(response, 'content-security-policy-report-only')).toBeNull();
    expect(getScriptNonceFromHeader(forwarded(response, 'content-security-policy')!)).not.toBe('attacker');

    expect(page('/dashboard').headers.get('location')).toBe('https://re0.test/login?returnTo=%2Fdashboard');
    expect(page('/admin/users').headers.get('location')).toMatch(/^https:\/\/re0\.test\/admin\/login/);
    const signedIn = page('/dashboard', { [SESSION_COOKIE]: 'x' });
    expect(signedIn.headers.get('location')).toBeNull();
    expect(signedIn.headers.get('content-security-policy')).toContain("'strict-dynamic'");
    expect(forwarded(signedIn, PATH_HEADER.toLowerCase())).toBe('/dashboard');
  });

  it('gives what is never a document a policy that allows nothing', async () => {
    for (const source of ['/media/:path*', '/_next/static/:path*']) {
      expect((await configHeaders(source))['content-security-policy']).toBe(NO_FRAMES);
    }
    for (const path of ['/api/rees/x/knowledge/y/text', '/api/rees', '/api/storage/file', '/api/rees/x/knowledge/y/file/more', '/media/a.png', '/og/x', '/_next/static/chunks/a.js']) {
      expect((await headersFor(path))['content-security-policy'], path).toBe(NO_FRAMES);
    }
  });

  it('leaves only the knowledge file route to set its own framing headers', async () => {
    const own = await headersFor(SOURCE_FILE);
    expect(own).not.toHaveProperty('x-frame-options');
    expect(own).not.toHaveProperty('content-security-policy');
    /* The rest of the hardening still comes from the config. */
    expect(own['x-content-type-options']).toBe('nosniff');
    expect(own['strict-transport-security']).toMatch(/max-age=\d{8,}/);
  });

  it('has a kill switch: CSP_REPORT_ONLY=1 sends the same policy as Report-Only', async () => {
    vi.stubEnv('CSP_REPORT_ONLY', '1');
    const response = page('/zh');
    expect(response.headers.get('content-security-policy')).toBeNull();
    const reported = response.headers.get('content-security-policy-report-only')!;
    const nonce = getScriptNonceFromHeader(reported)!;
    expect(reported).toBe(contentSecurityPolicy({ nonce }));
    /* Next still finds the nonce, so pages render the same either way. */
    expect(forwarded(response, 'content-security-policy-report-only')).toBe(reported);
    const api = await headersFor('/api/rees');
    expect(api['content-security-policy-report-only']).toContain("default-src 'none'");
    expect(api).not.toHaveProperty('content-security-policy');
  });

  it('takes the Paddle stylesheet from the CDN of the configured environment only', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'sandbox');
    expect(directives(page('/checkout').headers.get('content-security-policy')!).get('style-src')).toEqual(["'self'", "'unsafe-inline'", 'https://sandbox-cdn.paddle.com']);
    vi.stubEnv('PADDLE_ENVIRONMENT', 'production');
    expect(directives(page('/checkout').headers.get('content-security-policy')!).get('style-src')).toEqual(["'self'", "'unsafe-inline'", 'https://cdn.paddle.com']);
  });

  it('allows eval and the dev server socket in development only', () => {
    expect(contentSecurityPolicy({ nonce: 'n', dev: true })).toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(contentSecurityPolicy({ nonce: 'n', dev: true })).toMatch(/connect-src[^;]* ws:/);
    expect(contentSecurityPolicy({ nonce: 'n', dev: true })).not.toContain('upgrade-insecure-requests');
  });
});

describe('zod under the enforced policy', () => {
  it('skips its eval probe in the browser, so pages log no refused eval', async () => {
    const { config } = await import('zod');
    const before = config().jitless;
    vi.resetModules();
    vi.stubGlobal('window', {});
    try {
      await import('@/lib/client/zod-jitless');
      expect(config().jitless).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      config({ jitless: before });
    }
  });
});
