import { selfHosted } from '@/lib/environment';
import { fail, json } from '@/lib/http/respond';
import { createReadiness, databaseAnswers } from './readiness';

export const dynamic = 'force-dynamic';

const ready = createReadiness(databaseAnswers);

/**
 * Whether the app can reach its database: a connection and one query
 * (docs/self-hosting.md). Not whether migrations have run. Storage joins once
 * the app can use something other than Vercel Blob. The body never says what
 * failed. Only on a server of our own.
 */
export async function GET() {
  if (!selfHosted()) return fail('not_found', 404);
  return (await ready()) ? json({ status: 'ok' }) : json({ status: 'unavailable' }, 503);
}
