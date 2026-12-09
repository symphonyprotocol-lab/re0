/**
 * A bot check answered in place of a page is a failure, `bot_challenge`,
 * never content (lib/infra/connectors/http.ts `botChallenge`):
 * - the headers: AWS WAF's `x-amzn-waf-action` (a 202 challenge or a 405
 *   CAPTCHA), Cloudflare's `cf-mitigated`, Vercel's `x-vercel-mitigated`;
 * - the challenge pages themselves when the headers were dropped, on a 200
 *   or on a 403 / 503 refusal: tokens count only inside `<script>`, and
 *   Cloudflare's title only together with its script;
 * - Imperva and PerimeterX markers, which also ride on ordinary pages,
 *   only on a refusal.
 * A page that only mentions a token, or is titled like a challenge, is
 * still a page; a plain refusal or a throttle keeps its own code.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { botChallenge, fetchDocument } from '@/lib/infra/connectors/http';

function answer(status: number, headers: Record<string, string>, body: string): void {
  vi.stubGlobal('fetch', async () => new Response(body, { status, headers }));
}

const HTML = { 'content-type': 'text/html; charset=utf-8' };
const URL_ = 'https://docs.example.com/page';
const CLOUDFLARE_PAGE = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:"3"};</script></body></html>';
const CLOUDFLARE_TITLED = '<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>';
const AWS_PAGE = '<!DOCTYPE html><html><head><script>window.gokuProps = {"key":"x"};</script><script src="https://x.token.awswaf.com/challenge.js"></script></head><body></body></html>';
const DATADOME_PAGE = '<html><head><title>example.com</title></head><body><script>var dd={"rt":"c","cid":"x","hsh":"y","host":"geo.captcha-delivery.com"}</script><script src="https://ct.captcha-delivery.com/c.js"></script></body></html>';
const IMPERVA_PAGE = '<html><head><meta name="robots" content="noindex,nofollow"></head><body><iframe id="main-iframe" src="/_Incapsula_Resource?CWUDNSAI=9&incident_id=1"></iframe></body></html>';
const PX_PAGE = '<html><body><div id="px-captcha"></div><script>window._pxAppId = "PXabc";</script><script src="/abc/captcha/captcha.js"></script></body></html>';
const ORDINARY = '<html><head><title>Docs</title></head><body><p>Real text.</p><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a bot check', () => {
  it('from AWS WAF, a 202 challenge or a 405 CAPTCHA, fails as bot_challenge', async () => {
    answer(202, { ...HTML, 'x-amzn-waf-action': 'challenge' }, AWS_PAGE);
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 202 });
    answer(405, { ...HTML, 'x-amzn-waf-action': 'captcha' }, '');
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 405 });
  });

  it('from Cloudflare or Vercel by header fails as bot_challenge, not as a refusal', async () => {
    answer(403, { ...HTML, 'cf-mitigated': 'challenge' }, CLOUDFLARE_PAGE);
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 403 });
    answer(429, { ...HTML, 'x-vercel-mitigated': 'challenge' }, '<html></html>');
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 429 });
  });

  it('is caught by its page when a proxy dropped the headers, on a 200 or a 403 / 503', async () => {
    for (const status of [200, 403, 503]) {
      for (const body of [CLOUDFLARE_PAGE, CLOUDFLARE_TITLED, AWS_PAGE, DATADOME_PAGE]) {
        answer(status, HTML, body);
        await expect(fetchDocument(URL_), `${status} ${body.slice(0, 60)}`).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: status });
      }
    }
  });

  it('from Imperva or PerimeterX counts on a refusal only: their scripts ride on ordinary pages too', async () => {
    for (const body of [IMPERVA_PAGE, PX_PAGE]) {
      answer(403, HTML, body);
      await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 403 });
      answer(503, HTML, body);
      await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'bot_challenge', httpStatus: 503 });
    }
    const withSensors = '<html><head><title>Shop</title><script src="/_Incapsula_Resource?SWJIYLWA=x"></script><script>window._pxAppId = "PXabc";</script></head><body><p>Products.</p></body></html>';
    answer(200, HTML, withSensors);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200 });
  });

  it('is not a page that mentions a token outside a script, nor one only titled like a challenge', async () => {
    const mentions = '<html><head><title>WAF notes</title></head><body><pre>window._cf_chl_opt = {}; window.gokuProps = {}; geo.captcha-delivery.com</pre></body></html>';
    answer(200, HTML, mentions);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200, body: mentions });
    const titled = '<html><head><title>Just a moment...</title></head><body><p>A short story.</p></body></html>';
    answer(200, HTML, titled);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200, body: titled });
  });

  it('is not a page whose data scripts quote a token, nor one with plenty of text', async () => {
    const post = 'How Cloudflare challenges work: window._cf_chl_opt, gokuProps and geo.captcha-delivery.com explained.';
    /* A Next.js page rendered in the browser: little text, the post in its data. */
    const nextData = `<html><head><title>Blog</title><script type="application/ld+json">{"headline":"${post}"}</script></head><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"body":"${post}"}}}</script><script>self.__next_f.push([1,"${post}"])</script></body></html>`;
    answer(200, HTML, nextData);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200, body: nextData });
    /* A long article with an inline example script is an article. */
    const article = `<html><head><title>Just a moment...</title></head><body><article>${'<p>Plenty of readable words here. </p>'.repeat(40)}</article><script>window._cf_chl_opt = {};</script><script src="/cdn-cgi/challenge-platform/h/b/x.js"></script></body></html>`;
    answer(200, HTML, article);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200 });
  });

  it('reads a malformed page in one pass', () => {
    const started = performance.now();
    expect(botChallenge(new Headers(), '<script'.repeat(9000), 403)).toBeNull();
    expect(botChallenge(new Headers(), '<'.repeat(60_000), 403)).toBeNull();
    expect(botChallenge(new Headers(), '<script>'.repeat(8000), 403)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('is not an ordinary page with Cloudflare’s script, nor a text file that mentions one', async () => {
    answer(200, HTML, ORDINARY);
    await expect(fetchDocument(URL_)).resolves.toMatchObject({ status: 200, body: ORDINARY });
    answer(200, { 'content-type': 'text/markdown' }, '# Notes\n\n<script>window._cf_chl_opt</script>');
    await expect(fetchDocument('https://docs.example.com/notes.md')).resolves.toMatchObject({ status: 200 });
  });

  it('leaves a plain refusal and a throttle their own codes', async () => {
    answer(403, HTML, '<html><body>Forbidden</body></html>');
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'source_forbidden' });
    answer(403, { 'content-type': 'application/json' }, '{"message":"You have exceeded a secondary rate limit."}');
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'rate_limited' });
    answer(503, HTML, '<html><body>Down for maintenance</body></html>');
    await expect(fetchDocument(URL_)).rejects.toMatchObject({ code: 'source_unreachable', httpStatus: 503 });
  });

  it('is named for the log', () => {
    expect(botChallenge(new Headers({ 'x-amzn-waf-action': 'challenge' }))).toBe('x-amzn-waf-action: challenge');
    expect(botChallenge(new Headers({ 'cf-mitigated': 'challenge' }))).toBe('cf-mitigated: challenge');
    expect(botChallenge(new Headers({ 'x-vercel-mitigated': 'challenge' }))).toBe('x-vercel-mitigated: challenge');
    expect(botChallenge(new Headers(), CLOUDFLARE_TITLED)).toBe('a Cloudflare challenge page');
    expect(botChallenge(new Headers(), IMPERVA_PAGE, 403)).toBe('an Imperva challenge page');
    expect(botChallenge(new Headers(), IMPERVA_PAGE, 200)).toBeNull();
    expect(botChallenge(new Headers(), ORDINARY)).toBeNull();
  });
});
