import type { NextRequest } from 'next/server';
import { BOUNTY_SUBJECTS, type BountySubject } from '@/lib/domain/bounty';
import { json } from '@/lib/http/respond';
import { listPublicBounties, parseBountySort } from '@/lib/services/bounties';

/**
 * `?subject=&sort=deadline|reward|fee` -- the public list of bounties
 * (docs/design/bounties.md §8.1): live, full and ended ones, as their cards
 * show them. No question, ever.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const subject = params.get('subject');
  const list = await listPublicBounties({
    subject: subject && (BOUNTY_SUBJECTS as readonly string[]).includes(subject) ? (subject as BountySubject) : null,
    sort: parseBountySort(params.get('sort')),
  });
  return json(list);
}
