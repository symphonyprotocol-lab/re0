import { selfHosted } from '@/lib/environment';
import { fail, json } from '@/lib/http/respond';

export const dynamic = 'force-dynamic';

/** Whether the process answers; nothing else is looked at (docs/self-hosting.md). Only on a server of our own. */
export function GET() {
  if (!selfHosted()) return fail('not_found', 404);
  return json({ status: 'ok' });
}
