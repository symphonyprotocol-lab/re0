/**
 * A bot check answered in place of a page is a failure, `bot_challenge`,
 * never content (lib/infra/connectors/http.ts `botChallenge`): AWS WAF's
 * `x-amzn-waf-action` (a 202 challenge or a 405 CAPTCHA), Cloudflare's
 * `cf-mitigated`, and the challenge pages themselves when the headers were
 * dropped. An ordinary Cloudflare page, with its challenge-platform script,
 * is still a page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { botChallenge, fetchDocument } from '@/lib/infra/connectors/http';

function answer(status: number, headers: Record<string, string>, body: string): void {
  vi.stubGlobal('fetch', async () => new Response(body, { status, headers }));
}

const HTML = { 'content-type': 'text/html; charset=utf-8' };
const CLOUDFLARE_PAGE = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:"3"};</script></body></html>';
const AWS_PAGE = '<!DOCTYPE html><html><head><script>window.gokuProps = {"key":"x"};</script><script src="https://x.token.awswaf.com/challenge.js"></script></head><body></body></html>';
const ORDINARY = '<html><head><title>Docs</title></head><body><p>Real text.</p><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a bot check', () => {
  it('from AWS WAF, a 202 challenge or a 405 CAPTCHA, fails as bot_challenge', async () => {
    answer(202, { ...HTML, 'x-amzn-waf-action': 'challenge' }, AWS_PAGE);
    await expect(fetchDocument('https://www.example.gov/page')).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 202 });
    answer(405, { ...HTML, 'x-amzn-waf-action': 'captcha' }, '');
    await expect(fetchDocument('https://www.example.gov/page')).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 405 });
  });

  it('from Cloudflare fails as bot_challenge, not as a refusal', async () => {
    answer(403, { ...HTML, 'cf-mitigated': 'challenge' }, CLOUDFLARE_PAGE);
    await expect(fetchDocument('https://docs.example.com/page')).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 403 });
  });

  it('is caught by its page when a proxy dropped the headers', async () => {
    answer(200, HTML, CLOUDFLARE_PAGE);
    await expect(fetchDocument('https://docs.example.com/page')).rejects.toMatchObject({ code: 'bot_challenge' });
    answer(200, HTML, AWS_PAGE);
    await expect(fetchDocument('https://docs.example.com/page')).rejects.toMatchObject({ code: 'bot_challenge' });
  });

  it('is not an ordinary page with Cloudflare’s script, nor a text file that mentions one', async () => {
    answer(200, HTML, ORDINARY);
    await expect(fetchDocument('https://docs.example.com/page')).resolves.toMatchObject({ status: 200, body: ORDINARY });
    answer(200, { 'content-type': 'text/markdown' }, '# Notes\n\nCloudflare shows window._cf_chl_opt on a challenge.');
    await expect(fetchDocument('https://docs.example.com/notes.md')).resolves.toMatchObject({ status: 200 });
  });

  it('is named for the log', () => {
    expect(botChallenge(new Headers({ 'x-amzn-waf-action': 'challenge' }))).toBe('x-amzn-waf-action: challenge');
    expect(botChallenge(new Headers({ 'cf-mitigated': 'challenge' }))).toBe('cf-mitigated: challenge');
    expect(botChallenge(new Headers(), '<title>Just a moment…</title>')).toBe('a Cloudflare challenge page');
    expect(botChallenge(new Headers(), ORDINARY)).toBeNull();
  });
});
