import type { NextRequest } from 'next/server';
import { clearAdminCookie } from '@/lib/http/admin';
import { recoveryFailure } from '@/lib/http/admin-recovery';
import { clientIp } from '@/lib/http/client-ip';
import { body, fail, json } from '@/lib/http/respond';
import { sameOrigin } from '@/lib/http/session';
import { completeRecovery } from '@/lib/services/admin-recovery';

/** Completes a recovery. It signs nobody in, and clears this browser's console session. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request.headers)) return fail('cross_origin', 403);
  const input = await body(request);
  try {
    await completeRecovery({
      token: String(input.token ?? ''),
      password: String(input.password ?? ''),
      sealedSecret: String(input.sealedSecret ?? ''),
      code: String(input.code ?? ''),
      ip: clientIp(request.headers),
    });
    const response = json({ ok: true });
    clearAdminCookie(response);
    return response;
  } catch (error) {
    return recoveryFailure(error);
  }
}
