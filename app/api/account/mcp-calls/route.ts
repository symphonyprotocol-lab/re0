import type { NextRequest } from 'next/server';
import { json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { listCalls } from '@/lib/services/mcp-calls';

/** The signed-in user's own MCP call records, newest first; `?before=` is `next` from the page before. */
export async function GET(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  return json(await listCalls(user.id, request.nextUrl.searchParams.get('before')));
}
