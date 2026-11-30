/**
 * Whether users may submit identity verification: one site-wide switch on
 * the console's KYC page (`kyc_settings`), closed by default. Only a stored
 * row that says open opens it; no row, or a read that fails, is closed.
 * Read from the database every time, never cached. It decides new upload
 * tickets and submissions only: viewing one's own status, the console's
 * review, the image purge and payouts never read it.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { db, schema, type Executor, type Tx } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';

export interface KycAvailability {
  open: boolean;
  /** `default` until the first save; null when the setting could not be read (shown closed, not editable). */
  revision: string | null;
}

/** Held shared by a submission and exclusively by a save, so the two never overlap. */
const LOCK = sql`hashtext('settings:kyc_availability')`;

async function stored(executor: Executor): Promise<{ open: boolean; revision: string }> {
  const [row] = await executor
    .select({ open: schema.kycSettings.open, revision: schema.kycSettings.revision })
    .from(schema.kycSettings)
    .where(eq(schema.kycSettings.id, 1))
    .limit(1);
  return row ?? { open: false, revision: 'default' };
}

/** The switch as stored, read now; closed when it cannot be read. */
export async function kycAvailability(executor: Executor = db()): Promise<KycAvailability> {
  try {
    return await stored(executor);
  } catch (error) {
    console.error('kyc availability: could not be read, treated as closed', error instanceof Error ? error.message : '');
    return { open: false, revision: null };
  }
}

export async function kycSubmissionsOpen(executor: Executor = db()): Promise<boolean> {
  return (await kycAvailability(executor)).open === true;
}

/**
 * The same answer inside a submission's transaction, holding the switch
 * still until that transaction ends: a save waits for submissions already
 * past this point, and one that gets here after a save reads what it saved.
 * The read is a statement of its own, after the lock, so it sees that save.
 * When it answers false the caller must refuse, which rolls back (after a
 * failed read nothing else in the transaction could run anyway).
 */
export async function holdKycSubmissionsOpen(tx: Tx): Promise<boolean> {
  try {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${LOCK})`);
  } catch (error) {
    console.error('kyc availability: could not be locked, treated as closed', error instanceof Error ? error.message : '');
    return false;
  }
  return kycSubmissionsOpen(tx);
}

/**
 * The console's change, against the revision the page was loaded with, with
 * its audit entry in the same transaction. Only the owner opens it; either
 * role closes it. The role is the administrator's row as it is now, not the
 * session's copy.
 */
export async function saveKycAvailability(administratorId: string, input: Record<string, unknown>): Promise<KycAvailability> {
  const { open, revision } = input;
  if (typeof open !== 'boolean' || typeof revision !== 'string') throw new AdminInputError('invalid_kyc_availability');
  return db().transaction(async (tx) => {
    /* Shared lock: the actor cannot be disabled or change role under this transaction. */
    const [actor] = await tx.select().from(schema.administrator).where(eq(schema.administrator.id, administratorId)).for('share');
    if (!actor || actor.disabledAt || actor.passwordHash === '') throw new AdminInputError('unauthorized');
    if (open && actor.role !== 'owner') throw new AdminInputError('owner_only');
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK})`);
    const before = await stored(tx);
    if (revision !== before.revision) throw new AdminInputError('pricing_conflict');
    /* Nothing to change, nothing to audit. */
    if (open === before.open) return before;
    const next = { open, revision: randomUUID() };
    await tx
      .insert(schema.kycSettings)
      .values({ id: 1, ...next, updatedBy: administratorId })
      .onConflictDoUpdate({ target: schema.kycSettings.id, set: { ...next, updatedBy: administratorId, updatedAt: new Date() } });
    await audit(tx, { administratorId, action: 'kyc.availability.update', target: 'kyc_availability', before, after: next });
    return next;
  });
}
