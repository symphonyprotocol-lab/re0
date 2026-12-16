import type { NextRequest } from 'next/server';
import { body, json } from '@/lib/http/respond';
import { refusal } from '@/lib/http/payouts';
import { apiUser } from '@/lib/http/session';
import { setUsdtAddress } from '@/lib/services/payouts';

/**
 * Sets the USDT payout address on Tron (TRC20): `{ address }`, a base58check
 * address with a correct checksum. No identity verification is needed;
 * setting or changing it starts seven days without USDT payouts, and the
 * answer carries `holdUntil`.
 */
export async function PUT(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  try {
    return json(await setUsdtAddress(user.id, (await body(request)).address));
  } catch (error) {
    return refusal(error);
  }
}
