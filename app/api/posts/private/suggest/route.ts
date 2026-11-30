import type { NextRequest } from 'next/server';
import { json } from '@/lib/http/respond';
import { rateLimited } from '@/lib/http/rate-limit';
import { apiUser } from '@/lib/http/session';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
import { suggestPrivateRees } from '@/lib/services/private-posts';

/**
 * `POST {q}` → `{items}`: up to three public Rees for a private question,
 * with what each answer costs the viewer (the ask box, debounced). The
 * question is in the body, not the address. `GET ?q=` is the same, for
 * pages that were open before.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { q?: unknown } | null;
  return suggest(request, typeof body?.q === 'string' ? body.q : '');
}

export async function GET(request: NextRequest) {
  return suggest(request, request.nextUrl.searchParams.get('q') ?? '');
}

async function suggest(request: NextRequest, q: string) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('browse', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  return json({ items: await suggestPrivateRees(user.id, q.slice(0, POST_QUESTION_MAX)) });
}
