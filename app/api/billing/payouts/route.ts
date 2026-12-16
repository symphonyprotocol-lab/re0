import type { NextRequest } from 'next/server';
import { body, json } from '@/lib/http/respond';
import { refusal } from '@/lib/http/payouts';
import { apiUser } from '@/lib/http/session';
import { payoutOverview, requestPayout } from '@/lib/services/payouts';

/** Where the user stands, what may be withdrawn, the payout in progress and the history. */
export async function GET(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  return json(await payoutOverview(user.id));
}

/**
 * Requests a payout of `{ credits }` (whole, ≥ the account's effective minimum, ≤ the earned
 * balance; all of it when left out) by `method`: `paypal` (the default) or `usdt`, which also
 * carries `{ taxForm, declared }`. The credits are held at once.
 */
export async function POST(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  try {
    const input = await body(request);
    const payout = await requestPayout(user.id, input.credits, new Date(), { method: input.method, taxForm: input.taxForm, declared: input.declared });
    return json({ payout }, 201);
  } catch (error) {
    return refusal(error);
  }
}
