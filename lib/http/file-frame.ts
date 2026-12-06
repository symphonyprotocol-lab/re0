import { policyHeaderName } from '@/lib/http/csp';

/*
 * The framing headers of a knowledge source's uploaded file (next.config.mjs
 * leaves this one route to set its own). The source preview shows an original
 * PDF in a frame, so a PDF shown inline may be framed by this site and no
 * other. Anything else, a download and every error keep what every other
 * non-document gets: no framing at all.
 */
const NO_FRAMES = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SAME_SITE_FRAMES = "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export function withFrameHeaders(response: Response, env: Record<string, string | undefined> = process.env): Response {
  const headers = new Headers(response.headers);
  const type = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const framed = response.ok && type === 'application/pdf' && (headers.get('content-disposition') ?? '').startsWith('inline');
  headers.set(policyHeaderName(env), framed ? SAME_SITE_FRAMES : NO_FRAMES);
  headers.set('x-frame-options', framed ? 'SAMEORIGIN' : 'DENY');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
