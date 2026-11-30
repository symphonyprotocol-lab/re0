import type { NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { totpProvisioningUri } from '@/lib/domain/totp';
import { recoveryFailure } from '@/lib/http/admin-recovery';
import { clientIp } from '@/lib/http/client-ip';
import { body, fail, json } from '@/lib/http/respond';
import { sameOrigin } from '@/lib/http/session';
import { recoveryChallenge } from '@/lib/services/admin-recovery';

/** Opens a recovery link, without using it up: whose account it is, and a new authenticator secret to scan. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request.headers)) return fail('cross_origin', 403);
  const input = await body(request);
  try {
    const challenge = await recoveryChallenge({ token: String(input.token ?? ''), ip: clientIp(request.headers) });
    const qr = await QRCode.toDataURL(totpProvisioningUri({ secret: challenge.secret, account: challenge.email, issuer: 'RE0 Console' }), { margin: 1, width: 168 });
    return json({ ...challenge, qr });
  } catch (error) {
    return recoveryFailure(error);
  }
}
