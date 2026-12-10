/**
 * Which deployment this is, for robots.txt and the console's label.
 *
 * `RE0_ENV` is for servers of our own (docs/self-hosting.md). Its values are
 * exactly `production` and `test`; the container refuses to start with
 * anything else. Where it is unset -- Vercel, local development --
 * everything is as it was before it existed, from VERCEL_ENV and NODE_ENV.
 *
 * Where it is set, nothing counts as production unless every setting agrees:
 * - an empty or unknown value is never production;
 * - neither RE0_ENV nor VERCEL_ENV wins. One that says something other than
 *   production is enough to keep crawlers out, whatever the other says. An
 *   empty VERCEL_ENV says nothing, as before.
 */
type Env = Record<string, string | undefined>;

/** Whether this is a server of our own, which always sets RE0_ENV. */
export function selfHosted(env: Env = process.env): boolean {
  return env.RE0_ENV !== undefined;
}

/**
 * Whether crawlers may visit. `RE0_NOINDEX` keeps them out of a production
 * server that isn't the real site; any value but empty or `0` counts, so a
 * typo can't let them in.
 */
export function mayBeCrawled(env: Env = process.env): boolean {
  if (env.RE0_NOINDEX && env.RE0_NOINDEX !== '0') return false;
  if (env.VERCEL_ENV && env.VERCEL_ENV !== 'production') return false;
  return env.RE0_ENV === undefined || env.RE0_ENV === 'production';
}

/**
 * What the console says it runs in. A test deployment is shown as `preview`.
 * NODE_ENV is written out in full so that Next puts its value in at build
 * time, as it always did here: one set when the server starts changes nothing.
 */
export function consoleEnvironment(env: Env = process.env, nodeEnv: string | undefined = process.env.NODE_ENV): 'production' | 'preview' | 'development' {
  if (selfHosted(env)) {
    if (nodeEnv !== 'production') return 'development';
    return mayBeCrawled(env) ? 'production' : 'preview';
  }
  // Deliberately loose: the badge only names where this console runs.
  if (env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview') return env.VERCEL_ENV;
  return nodeEnv === 'production' ? 'production' : 'development';
}

/**
 * `ADMIN_CREATE_ACCOUNTS`: the console's 新建用户 and 新建 Ree (for a user).
 * On only when it is `1` or `true`; unset or anything else, both are hidden
 * and their routes answer 404 as if they did not exist. Read on every
 * request, so changing it takes a restart and nothing else.
 */
export function adminCreateAccounts(env: Env = process.env): boolean {
  const value = env.ADMIN_CREATE_ACCOUNTS?.trim().toLowerCase();
  return value === '1' || value === 'true';
}
