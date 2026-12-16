/**
 * The payout destination change notice against the database: setting or
 * changing the PayPal email or the USDT (TRC20) address tells the user in
 * the app, with the destination masked and, while a hold applies, from when
 * it can be used; saving the same destination again, or one refused, tells
 * nothing; and a notice that cannot be written never stops the save.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { and, asc, eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { withKycSubmissionsOpen } from '../fixtures/kyc-submissions';

vi.mock('@/lib/infra/blob-access', () => ({
  blobInfo: async (pathname: string) => (pathname.startsWith('kyc/') ? { size: 200_000, contentType: 'image/png' } : null),
  signedReadUrl: async () => ({ url: 'https://store.private.blob.vercel-storage.com/x?signed=1', expiresAt: new Date() }),
  listByPrefix: async () => ({ blobs: [], cursor: null }),
  deleteBlobs: async () => {},
}));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

withKycSubmissionsOpen();

const { createSession } = await import('@/lib/services/auth');
const { db, schema } = await import('@/lib/infra/db');
const kyc = await import('@/lib/services/kyc');
const payouts = await import('@/lib/services/payouts');
const { tronAddressOf } = await import('@/lib/domain/tron');
const { reportingDate } = await import('@/lib/domain/statistics');
const { maskWalletAddress } = await import('@/lib/domain/payouts');

const DAY = 24 * 60 * 60 * 1000;
const address = () => tronAddressOf(randomBytes(20));

async function newUser(): Promise<string> {
  const subject = uniqueName('dest');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Creator', avatarUrl: null }, 'zh', '/');
  return userId;
}

async function verifiedUser(): Promise<string> {
  const userId = await newUser();
  const [admin] = await db()
    .insert(schema.administrator)
    .values({ name: 'Reviewer', email: `${uniqueName('admin')}@example.test`, passwordHash: 'x', totpSecretCipher: 'x' })
    .returning({ id: schema.administrator.id });
  const record = await kyc.submitKyc(userId, {
    legalName: 'Mei Lin',
    country: 'Malaysia',
    documentKind: 'passport',
    documentLast4: '2048',
    documentExpires: reportingDate(Date.now() + 365 * DAY),
    taxForm: 'W-9',
    declared: true,
    consent: true,
    documentBlob: `kyc/${userId}/${randomUUID()}.png`,
    selfieBlob: `kyc/${userId}/${randomUUID()}.png`,
  });
  await kyc.decideKyc(admin!.id, record.id, 'verified', { matched: true });
  return userId;
}

const destinationNotices = (userId: string) =>
  db()
    .select()
    .from(schema.notice)
    .where(and(eq(schema.notice.userId, userId), eq(schema.notice.kind, 'payout_destination')))
    .orderBy(asc(schema.notice.createdAt));

describeWithDb('the payout destination change notice', () => {
  it('tells the user when a USDT address is set or changed, masked, with the end of the hold', async () => {
    const userId = await newUser();
    const first = address();
    const setAt = new Date(Date.now() - DAY);
    await payouts.setUsdtAddress(userId, first, setAt);
    /* The same address again changes nothing and tells nothing. */
    await payouts.setUsdtAddress(userId, first, new Date());
    await expect(payouts.setUsdtAddress(userId, 'not an address')).rejects.toMatchObject({ code: 'invalid_address' });
    const second = address();
    const changedAt = new Date();
    await payouts.setUsdtAddress(userId, second, changedAt);

    const rows = await destinationNotices(userId);
    expect(rows.map((row) => row.params)).toEqual([
      { method: 'usdt', destination: `TRC20 · ${maskWalletAddress(first)}`, first: 1, changedAt: setAt.toISOString(), usableFrom: new Date(setAt.getTime() + 7 * DAY).toISOString() },
      { method: 'usdt', destination: `TRC20 · ${maskWalletAddress(second)}`, first: 0, changedAt: changedAt.toISOString(), usableFrom: new Date(changedAt.getTime() + 7 * DAY).toISOString() },
    ]);
    for (const row of rows) expect(JSON.stringify(row)).not.toMatch(new RegExp(`${first}|${second}`));
  });

  it('tells the user when the PayPal email is set (no hold) or changed (seven days)', async () => {
    const userId = await verifiedUser();
    const setAt = new Date(Date.now() - DAY);
    await payouts.setPaypalEmail(userId, 'lin.wei@example.com', setAt);
    await payouts.setPaypalEmail(userId, 'lin.wei@example.com', new Date());
    const changedAt = new Date();
    await payouts.setPaypalEmail(userId, 'mei.lin@example.org', changedAt);

    const rows = await destinationNotices(userId);
    expect(rows.map((row) => row.params)).toEqual([
      { method: 'paypal', destination: 'lin•••i@example.com', first: 1, changedAt: setAt.toISOString(), usableFrom: null },
      { method: 'paypal', destination: 'mei•••n@example.org', first: 0, changedAt: changedAt.toISOString(), usableFrom: new Date(changedAt.getTime() + 7 * DAY).toISOString() },
    ]);
  });

  it('tells nothing when the save is refused', async () => {
    const userId = await newUser();
    await expect(payouts.setPaypalEmail(userId, 'lin.wei@example.com')).rejects.toMatchObject({ code: 'kyc_required' });
    expect(await destinationNotices(userId)).toEqual([]);
  });

  it('still saves the destination when the notice cannot be written', async () => {
    const userId = await newUser();
    const fn = `refuse_notice_${randomBytes(6).toString('hex')}`;
    await db().execute(sql.raw(`create function ${fn}() returns trigger language plpgsql as $$ begin if new.user_id = '${userId}' then raise exception 'notice refused'; end if; return new; end $$`));
    await db().execute(sql.raw(`create trigger ${fn} before insert on notice for each row execute function ${fn}()`));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const wallet = address();
      const now = new Date();
      expect(await payouts.setUsdtAddress(userId, wallet, now)).toEqual({ address: wallet, holdUntil: new Date(now.getTime() + 7 * DAY) });
      const [row] = await db().select().from(schema.user).where(eq(schema.user.id, userId));
      expect(row).toMatchObject({ usdtAddress: wallet, usdtAddressChangedAt: now });
      expect(await destinationNotices(userId)).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('payout destination notice'));
    } finally {
      warn.mockRestore();
      await db().execute(sql.raw(`drop trigger if exists ${fn} on notice`));
      await db().execute(sql.raw(`drop function if exists ${fn}()`));
    }
  });
});
