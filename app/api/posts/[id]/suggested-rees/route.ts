import type { NextRequest } from 'next/server';
import { fail, json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { suggestedRees } from '@/lib/services/post-help';

type Context = { params: Promise<{ id: string }> };

/**
 * "这些 Ree 可能知道": for the author of a public post no Ree has answered,
 * up to three Rees that may know → `{rees}`, each with what asking it costs
 * them. 404 when it is not such a post of theirs; 503 `search_failed` when
 * the search cannot run (the page still offers its other ways).
 */
export async function GET(request: NextRequest, { params }: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('postAction', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  try {
    const rees = await suggestedRees(user.id, (await params).id);
    return rees ? json({ rees }) : fail('not_found', 404);
  } catch (error) {
    console.warn(`suggested rees failed: ${error instanceof Error ? error.message : 'unknown'}`);
    return fail('search_failed', 503);
  }
}
