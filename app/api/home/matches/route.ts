import type { NextRequest } from 'next/server';
import { EXPLORE_BATCH_SIZES } from '@/lib/constants';
import { parseExploreQuery } from '@/lib/domain/explore';
import { HOME_MATCHES, type HomeMatches } from '@/lib/domain/home';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
import { clientIp } from '@/lib/http/client-ip';
import { fail, json } from '@/lib/http/respond';
import { currentUser, sameOrigin } from '@/lib/http/session';
import { explore } from '@/lib/services/explore';
import { allowPreview } from '@/lib/services/home';

/**
 * `POST {q}` → `{total, items}`: 首页's preview of the Rees that can answer
 * what is being typed -- how many Explore's search finds, and the first
 * three. The same search, open to visitors and free, under the search limit
 * and a smaller one of its own first (`allowPreview`): 429
 * `preview_limited` past that one, when 发送 still searches, and 429
 * `rate_limited` past the search limit. The question is in the body and the
 * reply is not stored: it may turn into a private one, and an address is
 * kept in logs and histories.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request.headers)) return fail('cross_origin', 403);
  const body = (await request.json().catch(() => null)) as { q?: unknown } | null;
  const q = typeof body?.q === 'string' ? body.q.trim().slice(0, POST_QUESTION_MAX) : '';
  if (!q) return fail('empty');
  const user = await currentUser();
  const allowed = await allowPreview({ ip: clientIp(request.headers), userId: user?.id ?? null });
  if (allowed !== 'ok') return fail(allowed, 429);
  const result = await explore(parseExploreQuery({ q }), { cursor: null, size: EXPLORE_BATCH_SIZES[0] }, { includeIntros: false });
  const matches: HomeMatches = {
    total: result.total,
    items: result.items.slice(0, HOME_MATCHES).map((ree) => ({
      id: ree.id,
      slug: ree.slug,
      name: ree.name,
      avatar: ree.avatarBlob,
      color: ree.color,
      ownerName: ree.ownerName,
      official: ree.role === 'official',
      mine: ree.ownerId === user?.id,
      answers: ree.answers,
      positiveRate: ree.positiveRate,
    })),
  };
  return json(matches);
}
