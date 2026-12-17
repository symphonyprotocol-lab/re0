/**
 * The credit ledger's arithmetic (rebuild-proposal.md 2.3, 4), free of the
 * database: which grants a charge comes out of, and which ones a release
 * goes back to.
 *
 * Balance is the sum of grants' `remaining`. A hold takes credits out of
 * grants at once (recording which, in `allocations`), so whatever is held is
 * already gone from the balance; settling returns the unused part and
 * releasing returns all of it.
 */
import { GRANT_SOURCES, SPENDABLE_SOURCES, type GrantSource } from '@/lib/constants';

export interface Allocation {
  grantId: string;
  source: GrantSource;
  amount: number;
}

export interface SpendableGrant {
  id: string;
  source: GrantSource;
  remaining: number;
  expiresAt: Date | null;
  createdAt: Date;
  /** Earned grants only: when a payout may draw on it; null, never (review H2). */
  withdrawableAt?: Date | null;
}

export class InsufficientCredits extends Error {
  constructor(
    readonly needed: number,
    readonly available: number,
  ) {
    super(`needs ${needed} credits, ${available} available`);
    this.name = 'InsufficientCredits';
  }
}

function usable(grant: SpendableGrant, now: Date): boolean {
  return grant.remaining > 0 && (grant.expiresAt === null || grant.expiresAt.getTime() > now.getTime());
}

/**
 * Spend order over `sources`: current Plan → welcome → Pack (→ earned, only
 * when a caller names it: a payout, a conversion, a deduction, a refund's
 * take-back); within a source, soonest to expire, then oldest. Earned
 * credits are never in the default: using the product does not spend them.
 * Grants equal on all of that (two bought in the same instant) go by id, so
 * the order never depends on how the database happened to return them.
 */
export function spendOrder(grants: readonly SpendableGrant[], now: Date, sources: readonly GrantSource[] = SPENDABLE_SOURCES): SpendableGrant[] {
  return grants
    .filter((grant) => usable(grant, now) && sources.includes(grant.source))
    .sort((a, b) => {
      const bySource = GRANT_SOURCES.indexOf(a.source) - GRANT_SOURCES.indexOf(b.source);
      if (bySource !== 0) return bySource;
      /* Earned: what can never be withdrawn goes first, then what matures last, so withdrawable credits stay. */
      if (a.source === 'earned') {
        const aOut = a.withdrawableAt?.getTime() ?? Number.POSITIVE_INFINITY;
        const bOut = b.withdrawableAt?.getTime() ?? Number.POSITIVE_INFINITY;
        if (aOut !== bOut) return bOut - aOut;
      }
      const aEnd = a.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY;
      const bEnd = b.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY;
      if (aEnd !== bEnd) return aEnd - bEnd;
      const byAge = a.createdAt.getTime() - b.createdAt.getTime();
      if (byAge !== 0) return byAge;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/** What `sources` hold that can be spent now; by default the spendable balance, earned credits left out. */
export function availableOf(grants: readonly SpendableGrant[], now: Date, sources: readonly GrantSource[] = SPENDABLE_SOURCES): number {
  return grants.filter((grant) => usable(grant, now) && sources.includes(grant.source)).reduce((sum, grant) => sum + grant.remaining, 0);
}

/**
 * Whether earned credits may pay for a Plan or Pack: exactly what a payout
 * could draw on -- paid for by askers and past the maturity period. Earnings
 * still maturing could yet be voided by a refund of what paid for them, so a
 * purchase made with them would launder that risk (review B1); earnings paid
 * from free credits are never withdrawable. Both only convert.
 */
export function isDeductible(grant: Pick<SpendableGrant, 'source' | 'remaining' | 'withdrawableAt'>, now: Date): boolean {
  return isWithdrawable(grant, now);
}

/** Whether a payout may draw on this grant now: earned, paid for, and past its maturity. */
export function isWithdrawable(grant: Pick<SpendableGrant, 'source' | 'remaining' | 'withdrawableAt'>, now: Date): boolean {
  return grant.source === 'earned' && grant.remaining > 0 && grant.withdrawableAt != null && grant.withdrawableAt.getTime() <= now.getTime();
}

/** Which grants of `sources` (by default the spendable ones) `amount` comes out of. Throws when they cannot cover it. */
export function allocate(grants: readonly SpendableGrant[], amount: number, now: Date, sources: readonly GrantSource[] = SPENDABLE_SOURCES): Allocation[] {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`invalid amount ${amount}`);
  const available = availableOf(grants, now, sources);
  if (available < amount) throw new InsufficientCredits(amount, available);
  const allocations: Allocation[] = [];
  let left = amount;
  for (const grant of spendOrder(grants, now, sources)) {
    if (left === 0) break;
    const take = Math.min(grant.remaining, left);
    allocations.push({ grantId: grant.id, source: grant.source, amount: take });
    left -= take;
  }
  return allocations;
}

/**
 * The part of a hold handed back: refunds walk the spend order backwards, so
 * what stays charged is what was taken first (Plan before welcome before
 * Pack).
 */
export function releaseFrom(allocations: readonly Allocation[], amount: number): Allocation[] {
  const total = allocations.reduce((sum, entry) => sum + entry.amount, 0);
  if (!Number.isInteger(amount) || amount < 0 || amount > total) throw new Error(`cannot release ${amount} of ${total}`);
  const released: Allocation[] = [];
  let left = amount;
  for (const entry of [...allocations].reverse()) {
    if (left === 0) break;
    const give = Math.min(entry.amount, left);
    released.push({ ...entry, amount: give });
    left -= give;
  }
  return released;
}

/** What stays charged of a hold once `released` of it goes back: the allocations `releaseFrom` leaves. */
export function chargedFrom(allocations: readonly Allocation[], released: number): Allocation[] {
  const back = new Map<string, number>();
  for (const entry of releaseFrom(allocations, released)) back.set(entry.grantId, (back.get(entry.grantId) ?? 0) + entry.amount);
  const kept: Allocation[] = [];
  for (const entry of allocations) {
    const give = Math.min(entry.amount, back.get(entry.grantId) ?? 0);
    back.set(entry.grantId, (back.get(entry.grantId) ?? 0) - give);
    if (entry.amount - give > 0) kept.push({ ...entry, amount: entry.amount - give });
  }
  return kept;
}

/** A hold settled at `actual`: more than was held is never charged (2.3, "多退少不补"). */
export function settlement(held: number, actual: number): { charged: number; released: number } {
  const charged = Math.max(0, Math.min(held, Math.round(actual)));
  return { charged, released: held - charged };
}

/**
 * A settlement entry's note: the caller's label (a knowledge title, a Ree's
 * name), then `charged X of Y`. The ledger reads the charge back with
 * `chargedFromNote`, so the two stay in step here.
 */
export function settlementNote(label: string | null | undefined, charged: number, held: number): string {
  const tail = `charged ${charged} of ${held}`;
  return label ? `${label} · ${tail}` : tail;
}

export function chargedFromNote(note: string | null | undefined): number | null {
  return settlementFromNote(note)?.charged ?? null;
}

export function settlementFromNote(note: string | null | undefined): { charged: number; held: number } | null {
  const match = /(?:^| · )charged (\d+) of (\d+)$/.exec(note ?? '');
  return match ? { charged: Number(match[1]), held: Number(match[2]) } : null;
}

/**
 * The settlements whose charge a ledger row shows (lib/services/credits.ts
 * `REASONS`, the `settle` column; payouts and earned-credit purchases move
 * earnings, not a charge, so they show none).
 */
const CHARGE_SETTLEMENTS: ReadonlySet<string> = new Set(['query_base', 'query_fee_paid', 'verify_settle', 'synthesis_settle', 'post_settle', 'ai_answer_settle', 'knowledge_settle', 'bounty_run_fee', 'self_test_fee', 'video_script', 'video_export']);

/** Whether a settlement's reason is a charge for something used (not a payout or a deduction paid). */
export const isChargeSettlement = (reason: string): boolean => CHARGE_SETTLEMENTS.has(reason);

/**
 * The one charge line a ledger row shows: what a settlement charged, and what
 * went back when it charged less than it held. Only a settlement's own row
 * counts -- one of the reasons above whose amount is exactly what went back
 * (`settleHold` writes `released`) -- so a hold whose note quotes a title
 * that happens to end in 'charged X of Y' shows nothing.
 */
export function ledgerCharge(reason: string, note: string | null | undefined, delta: number): { charged: number; back: number } | null {
  if (!CHARGE_SETTLEMENTS.has(reason)) return null;
  const settled = settlementFromNote(note);
  if (!settled || settled.charged > settled.held || delta !== settled.held - settled.charged) return null;
  return { charged: settled.charged, back: delta };
}
