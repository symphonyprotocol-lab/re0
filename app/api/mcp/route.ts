import type { NextRequest } from 'next/server';
import { apiKeyCaller, bearerToken } from '@/lib/http/api-key';
import { authInfoFor, mcpHandler, recordMalformedCalls } from '@/lib/http/mcp';
import { fail } from '@/lib/http/respond';
import { sameOrigin } from '@/lib/http/session';
import { errorSummary } from '@/lib/infra/error-summary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/*
 * An `ask_ree` waits for the whole answer, as a web question streams it; and
 * `add_knowledge` processes its source after the call, as the web's
 * knowledge routes do, so it gets their time (`KNOWLEDGE_RUN_MAX_MS`): a run
 * cut short is resumed by the cron, but uses up one of its resumes.
 */
export const maxDuration = 800;

/**
 * The MCP server (Streamable HTTP; `lib/http/mcp.ts`), for clients that send
 * `Authorization: Bearer re0_sk_…`. No session cookie is read here and no
 * CORS header is sent; a browser page on another origin is refused outright
 * (the MCP transport's Origin rule), so a key never works from someone
 * else's site. A failure outside the tools is answered and logged here.
 */
async function serve(request: NextRequest): Promise<Response> {
  if (request.headers.get('origin') && !sameOrigin(request.headers)) return fail('cross_origin', 403);
  try {
    const caller = await apiKeyCaller(request);
    if (caller instanceof Response) return caller;
    await recordMalformedCalls(request, caller);
    request.auth = authInfoFor(caller, bearerToken(request.headers)!);
    return await mcpHandler(request);
  } catch (error) {
    console.error(`mcp request failed: ${errorSummary(error)}`);
    return fail('internal_error', 500);
  }
}

export { serve as GET, serve as POST, serve as DELETE };
