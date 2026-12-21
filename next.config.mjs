/*
 * Response headers for every route (rebuild review M14): HSTS, no MIME
 * sniffing, a same-origin referrer, no framing by anyone (the console approves
 * payouts and KYC; nothing here is meant to be embedded; the one exception, a
 * knowledge source's PDF framed by this site's own preview, is below) and no
 * camera / microphone / location.
 *
 * Content-Security-Policy: pages get theirs from middleware.ts, built per
 * request around a nonce (lib/http/csp.ts). Everything middleware skips --
 * API routes, `/media` blobs, `/og` preview images, Next's static files,
 * public/ -- is never a document, so it gets a policy that allows nothing.
 * `CSP_REPORT_ONLY=1` sends both as Report-Only instead (the kill switch;
 * README "Security headers").
 */
const POLICY_HEADER = process.env.CSP_REPORT_ONLY === '1' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
const NON_DOCUMENT_POLICY = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
/*
 * A knowledge source's uploaded file (app/api/rees/[id]/knowledge/[kid]/file)
 * sends its own policy and X-Frame-Options, because the source preview shows
 * an original PDF in a frame on this site. Next keeps a header set here over
 * the one a route sets, so the two rules that would set them skip that path.
 */
const OWN_FRAME_HEADERS = 'rees/[^/]+/knowledge/[^/]+/file$';
/* Middleware's matcher, inverted: the paths it does not run on. */
const NON_DOCUMENT_PATHS = [`/api/:path((?!${OWN_FRAME_HEADERS}).*)`, '/media/:path*', '/og/:path*', '/_next/static/:path*', '/_next/image', '/video/:path*', '/favicon.ico'];

const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()' },
];

/*
 * Metadata in <head> for every user agent (2026-12-15). Next streams
 * generateMetadata's tags into <body> for any agent not on its HTML-limited
 * list once a page's shell has gone out ahead of it, which a loading.tsx
 * does: the public (site) pages and the share page sent their description
 * and canonical after </head> to browsers, Lighthouse ("meta description
 * missing") and any crawler not on the list. Plain `Googlebot` was not on it
 * either (2026-11-23, GSC: "User-declared canonical: None"). Those pages'
 * metadata awaits only the messages (the share page also the Ree, which its
 * page reads too), so waiting for it costs nothing worth streaming for;
 * pages without a loading.tsx already waited.
 */
const HTML_LIMITED_BOTS = /.*/;

/*
 * Routes from before the rebuild (2026-11-23, GSC review A13): Google still
 * asks for them and they were 404s. 301 to the page that took each one's
 * place, with or without a language prefix (`/zh/legal` → `/zh/legal/terms`
 * in one hop; a plain one lands on the plain page, which picks the
 * language). The playground's asking is the home page's composer now; the
 * public libraries are Rees on Explore; contact has no page of its own
 * now (the addresses are in the terms), so it goes to About.
 * Redirects run before middleware.ts, so the language and sign-in
 * redirects there never see these paths.
 */
const LEGACY_ROUTES = [
  ['/legal', '/legal/terms'],
  ['/contact', '/about'],
  ['/playground', ''],
  ['/libraries', '/explore'],
];
const LEGACY_REDIRECTS = LEGACY_ROUTES.flatMap(([from, to]) => [
  { source: from, destination: to || '/', statusCode: 301 },
  { source: `/:lang(zh|en)${from}`, destination: `/:lang${to}`, statusCode: 301 },
]);

/*
 * `/rees` without a session cookie (either name; lib/http/cookies.ts):
 * Explore, not the sign-in page. It was the old public list of Rees, and it
 * had 2 of the site's first 3 clicks from search. Temporary, because a
 * signed-in visitor still gets their own Rees there and a browser keeps a
 * permanent redirect whatever cookie it later sends. A cookie whose session
 * has ended still reaches the page, whose layout sends it to sign in.
 */
const SIGNED_OUT = [{ type: 'cookie', key: '__Host-re0_session' }, { type: 'cookie', key: 're0_session' }];

/*
 * The server the container image runs (Dockerfile), and only its build asks
 * for it: exactly `RE0_STANDALONE=1`, or nothing here changes. The image's
 * files are read-only, so refreshed pages are kept in memory, not on disk.
 * No page uses next/image, so there `/_next/image` is a 404.
 */
const STANDALONE = process.env.RE0_STANDALONE === '1';

/** @type {import('next').NextConfig} */
const config = {
  ...(STANDALONE ? { output: 'standalone', experimental: { isrFlushToDisk: false } } : {}),
  htmlLimitedBots: HTML_LIMITED_BOTS,
  async redirects() {
    return [
      ...LEGACY_REDIRECTS,
      /* A Ree's link preview before it had one address (app/og/r/[slug]): `opengraph-image` files beside the Ree page and the share page. Shared links and crawlers still ask for them. */
      { source: '/:page(r|s)/:slug/:file(opengraph-image[^/]*)', destination: '/og/r/:slug', statusCode: 301 },
      { source: '/rees', missing: SIGNED_OUT, destination: '/explore', permanent: false },
    ];
  },
  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: `/:path((?!api/${OWN_FRAME_HEADERS}).*)`, headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
      /* The recovery page sends no address to other sites; middleware and the page itself do the rest. */
      { source: '/admin/recover', headers: [{ key: 'Referrer-Policy', value: 'same-origin' }, { key: 'Cache-Control', value: 'no-store' }] },
      ...NON_DOCUMENT_PATHS.map((source) => ({ source, headers: [{ key: POLICY_HEADER, value: NON_DOCUMENT_POLICY }] })),
    ];
  },
  reactStrictMode: true,
  serverExternalPackages: ['@neondatabase/serverless'],
  /*
   * pdf.js reads its predefined CMaps (non-embedded CJK fonts) and standard
   * font data from disk at runtime (lib/infra/connectors/pdf.ts), so the
   * routes that process documents ship those folders with them.
   */
  outputFileTracingIncludes: {
    '/api/rees/*/knowledge{,/**}': ['./node_modules/pdfjs-dist/cmaps/**/*', './node_modules/pdfjs-dist/standard_fonts/**/*'],
  },
  images: {
    ...(STANDALONE ? { unoptimized: true } : {}),
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
    ],
  },
};

export default config;
