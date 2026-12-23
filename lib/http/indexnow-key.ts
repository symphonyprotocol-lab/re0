/**
 * The site's IndexNow key (https://www.indexnow.org/documentation): what
 * proves to the search engines that take IndexNow that a submission of
 * this site's addresses comes from the site. It is public by design --
 * anyone may read it at `/<key>.txt`, which middleware.ts serves -- but it
 * is configuration, not code: `INDEXNOW_KEY`. Unset, empty or not a key
 * the protocol allows (8 to 128 letters, digits and dashes) means there
 * is none: no key file, and nothing is ever submitted
 * (lib/infra/indexnow.ts). That is the state of local development, tests
 * and any server that is not the real site.
 *
 * Nothing here but the environment: middleware imports it.
 */
const KEY = /^[A-Za-z0-9-]{8,128}$/;

export function indexNowKey(env: Record<string, string | undefined> = process.env): string | null {
  const key = env.INDEXNOW_KEY?.trim();
  return key && KEY.test(key) ? key : null;
}

/** Where the key file is: the site's root, so the key covers every address of the host. */
export function indexNowKeyPath(key: string): string {
  return `/${key}.txt`;
}

/** The key file for `pathname`, when that is its address: the key and nothing else, as UTF-8 text. Null for any other path, and for every path without a key. */
export function indexNowKeyFile(pathname: string, env: Record<string, string | undefined> = process.env): Response | null {
  const key = indexNowKey(env);
  if (!key || pathname !== indexNowKeyPath(key)) return null;
  return new Response(key, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex' } });
}
