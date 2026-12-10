import { fail, json } from '@/lib/http/respond';
import { currentUser } from '@/lib/http/session';
import { publicBounty, viewerState } from '@/lib/services/bounties';

type Context = { params: Promise<{ slug: string }> };

/**
 * One bounty (docs/design/bounties.md §8.1): its brief, knowledge points,
 * the numbers its rules quote, its places and its winners. A signed-in
 * person also gets `viewer`: their entry, its runs and appeals, and which of
 * their Rees may enter. No question, ever.
 */
export async function GET(_request: Request, context: Context) {
  const { slug } = await context.params;
  const item = await publicBounty(slug);
  if (!item) return fail('not_found', 404);
  const user = await currentUser();
  return json({ bounty: item, viewer: user ? await viewerState(user.id, item) : null });
}
