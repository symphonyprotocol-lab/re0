/**
 * USDT (TRC20) payouts against the database: the address is checked in full
 * and waits seven days after it is set, the first time too; a USDT request
 * needs no identity verification but carries a tax declaration; PayPal still
 * needs verified identity; every other rule (minimum, maturity, refund
 * debt, a disabled account, a bounty ban, one payout at a time, official
 * accounts, the held credits) applies to both; an administrator approves a
 * USDT payout without KYC and records it paid with the Tron transaction
 * hash, which is checked and used once.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { withKycSubmissionsOpen } from '../fixtures/kyc-submissions';

/* Identity images "uploaded" for the PayPal side's submissions: every KYC path reads as a small PNG. */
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
const { addGrant } = await import('@/lib/services/credits');
const kyc = await import('@/lib/services/kyc');
const payouts = await import('@/lib/services/payouts');
const { tronAddressOf } = await import('@/lib/domain/tron');
const { reportingDate } = await import('@/lib/domain/statistics');
const { PAYOUTS_CSV } = await import('@/lib/http/admin-lists');
const { payoutFunding } = await import('@/lib/services/payout-funding');

const DAY = 24 * 60 * 60 * 1000;
const address = () => tronAddressOf(randomBytes(20));
const hash = () => randomBytes(32).toString('hex');
const DECLARED = { method: 'usdt', taxForm: 'W-8BEN', declared: true } as const;

async function newUser(): Promise<string> {
  const subject = uniqueName('usdt');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Creator', avatarUrl: null }, 'zh', '/');
  return userId;
}

async function newAdministrator(): Promise<string> {
  const [row] = await db()
    .insert(schema.administrator)
    .values({ name: 'Reviewer', email: `${uniqueName('admin')}@example.test`, passwordHash: 'x', totpSecretCipher: 'x' })
    .returning({ id: schema.administrator.id });
  return row!.id;
}

/** Earned credits paid for by askers; matured unless `maturesAt` is later. */
async function earn(userId: string, amount: number, maturesAt = new Date(Date.now() - DAY)): Promise<void> {
  await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: maturesAt }));
}

/** A user with no identity verification, a USDT address set eight days ago (past its hold) and `earned` credits. */
async function usdtCreator(earned = 700_000): Promise<{ userId: string; wallet: string }> {
  const userId = await newUser();
  const wallet = address();
  await payouts.setUsdtAddress(userId, wallet, new Date(Date.now() - 8 * DAY));
  if (earned) await earn(userId, earned);
  return { userId, wallet };
}

async function owe(userId: string, amount: number) {
  const [purchase] = await db()
    .insert(schema.purchase)
    .values({ userId, kind: 'pack', paddleTransactionId: `txn_${randomUUID().replace(/-/g, '')}`, amountMinor: 1_000, credits: amount, status: 'refunded', reversedCredits: amount })
    .returning({ id: schema.purchase.id });
  await db().insert(schema.creditDebt).values({ userId, amount, remaining: amount, purchaseId: purchase!.id });
}

function kycForm(userId: string) {
  return {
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
  };
}

describeWithDb('the USDT address', () => {
  it('takes only a checksummed TRC20 address, without identity verification', async () => {
    const userId = await newUser();
    const wallet = address();
    for (const bad of ['', 'not an address', wallet.slice(0, 33), `${wallet.slice(0, 33)}${wallet[33] === 'a' ? 'b' : 'a'}`, '0x' + 'ab'.repeat(20), 42]) {
      await expect(payouts.setUsdtAddress(userId, bad)).rejects.toMatchObject({ code: 'invalid_address' });
    }
    const now = new Date();
    expect(await payouts.setUsdtAddress(userId, ` ${wallet} `, now)).toEqual({ address: wallet, holdUntil: new Date(now.getTime() + 7 * DAY) });
    const [row] = await db().select().from(schema.user).where(eq(schema.user.id, userId));
    expect(row).toMatchObject({ usdtAddress: wallet, usdtAddressChangedAt: now });
  });

  it('waits seven days after it is set, the first time too; saving it again changes nothing; a change starts over', async () => {
    const userId = await newUser();
    await earn(userId, 700_000);
    const wallet = address();
    const setAt = new Date(Date.now() - 2 * DAY);
    await payouts.setUsdtAddress(userId, wallet, setAt);
    await expect(payouts.requestPayout(userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'wallet_hold' });
    expect((await payouts.payoutOverview(userId)).stages.usdt).toBe('wallet_hold');
    /* The same address again: the hold keeps its first date. */
    expect((await payouts.setUsdtAddress(userId, wallet, new Date())).holdUntil).toEqual(new Date(setAt.getTime() + 7 * DAY));
    await expect(payouts.requestPayout(userId, 600_000, new Date(setAt.getTime() + 7 * DAY - 1000), DECLARED)).rejects.toMatchObject({ code: 'wallet_hold' });
    const changedAt = new Date(setAt.getTime() + 7 * DAY + 1000);
    await payouts.setUsdtAddress(userId, address(), changedAt);
    await expect(payouts.requestPayout(userId, 600_000, new Date(changedAt.getTime() + DAY), DECLARED)).rejects.toMatchObject({ code: 'wallet_hold' });
    const payout = await payouts.requestPayout(userId, 600_000, new Date(changedAt.getTime() + 7 * DAY + 1000), DECLARED);
    expect(payout.status).toBe('pending');
  });

  it('without one, a USDT request is refused', async () => {
    const userId = await newUser();
    await earn(userId, 700_000);
    await expect(payouts.requestPayout(userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'wallet_required' });
    expect((await payouts.payoutOverview(userId)).stage).toBe('wallet');
  });

  it('is not offered to official accounts', async () => {
    const userId = await newUser();
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, userId));
    await expect(payouts.setUsdtAddress(userId, address())).rejects.toMatchObject({ code: 'official' });
  });
});

describeWithDb('a USDT request', () => {
  it('needs no identity verification, holds the credits and records the address, network and tax declaration', async () => {
    const { userId, wallet } = await usdtCreator();
    expect((await payouts.payoutOverview(userId)).stages).toEqual({ paypal: 'identity_required', usdt: 'eligible' });
    const now = new Date();
    const payout = await payouts.requestPayout(userId, 600_000, now, DECLARED);
    expect(payout).toMatchObject({ method: 'usdt', network: 'trc20', walletAddress: wallet, paypalEmail: null, kycRecordId: null, taxForm: 'W-8BEN', taxDeclaredAt: now, credits: 600_000, status: 'pending' });
    expect(await payouts.withdrawable(db(), userId)).toBe(100_000);
    const [hold] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, payout.holdId!));
    expect(hold).toMatchObject({ kind: 'payout', amount: 600_000 });
    /* A later change of address does not move a request already made. */
    await payouts.setUsdtAddress(userId, address());
    const [after] = await db().select().from(schema.payout).where(eq(schema.payout.id, payout.id));
    expect(after!.walletAddress).toBe(wallet);
  });

  it('carries the tax declaration and names a known method', async () => {
    const { userId } = await usdtCreator();
    await expect(payouts.requestPayout(userId, 600_000, new Date(), { method: 'usdt', declared: true })).rejects.toMatchObject({ code: 'tax_form' });
    await expect(payouts.requestPayout(userId, 600_000, new Date(), { method: 'usdt', taxForm: 'W-9' })).rejects.toMatchObject({ code: 'declared' });
    await expect(payouts.requestPayout(userId, 600_000, new Date(), { method: 'btc', taxForm: 'W-9', declared: true })).rejects.toMatchObject({ code: 'method' });
    /* Nothing was held by the refusals. */
    expect(await payouts.withdrawable(db(), userId)).toBe(700_000);
  });

  it('PayPal still needs verified identity, for the same account', async () => {
    const { userId } = await usdtCreator();
    await expect(payouts.requestPayout(userId, 600_000)).rejects.toMatchObject({ code: 'kyc_required' });
    await expect(payouts.requestPayout(userId, 600_000, new Date(), { method: 'paypal' })).rejects.toMatchObject({ code: 'kyc_required' });
    await expect(payouts.setPaypalEmail(userId, 'me@example.com')).rejects.toMatchObject({ code: 'kyc_required' });
    const record = await kyc.submitKyc(userId, kycForm(userId));
    await expect(payouts.requestPayout(userId, 600_000, new Date(), { method: 'paypal' })).rejects.toMatchObject({ code: 'kyc_pending' });
    expect((await payouts.payoutOverview(userId)).stages.paypal).toBe('identity_pending');
    expect(record.status).toBe('pending');
  });

  it('keeps the minimum and the 30-day maturity', async () => {
    const { userId } = await usdtCreator(400_000);
    await earn(userId, 300_000, new Date(Date.now() + 10 * DAY));
    expect(await payouts.withdrawable(db(), userId)).toBe(400_000);
    expect((await payouts.payoutOverview(userId)).stages.usdt).toBe('threshold');
    await expect(payouts.requestPayout(userId, 400_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'below_minimum' });
    /* The 300,000 still maturing do not count. */
    await expect(payouts.requestPayout(userId, 500_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'over_balance' });
    await earn(userId, 150_000);
    await expect(payouts.requestPayout(userId, 499_999, new Date(), DECLARED)).rejects.toMatchObject({ code: 'below_minimum' });
    await expect(payouts.requestPayout(userId, 550_001, new Date(), DECLARED)).rejects.toMatchObject({ code: 'over_balance' });
    expect((await payouts.requestPayout(userId, undefined, new Date(), DECLARED)).credits).toBe(550_000);
  });

  it('is refused for a refund debt, a disabled account, a bounty ban, an official account, or while another payout is open', async () => {
    const debtor = await usdtCreator();
    await owe(debtor.userId, 100_000);
    await expect(payouts.requestPayout(debtor.userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'debt_open' });

    const disabled = await usdtCreator();
    await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, disabled.userId));
    await expect(payouts.requestPayout(disabled.userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'disabled' });

    const barred = await usdtCreator();
    await db().insert(schema.bountyBan).values({ userId: barred.userId, reason: 'violation' });
    await expect(payouts.requestPayout(barred.userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'bounty_banned' });

    const official = await usdtCreator();
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, official.userId));
    await expect(payouts.requestPayout(official.userId, 600_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'official' });

    const busy = await usdtCreator(1_200_000);
    await payouts.requestPayout(busy.userId, 600_000, new Date(), DECLARED);
    await expect(payouts.requestPayout(busy.userId, 500_000, new Date(), DECLARED)).rejects.toMatchObject({ code: 'payout_open' });
  });
});

describeWithDb('the console', () => {
  it('approves a USDT payout without KYC, shows the full address, and records it paid with the hash', async () => {
    const reviewer = await newAdministrator();
    const { userId, wallet } = await usdtCreator();
    const payout = await payouts.requestPayout(userId, 600_000, new Date(), { method: 'usdt', taxForm: 'W-9', declared: true });
    const detail = await payouts.payoutDetail(payout.id);
    expect(detail).toMatchObject({ payable: true, approvable: true, payout: { method: 'usdt', network: 'trc20', walletAddress: wallet, destination: `USDT (TRC20) ${wallet}`, kyc: 'none', taxForm: 'W-9' } });
    await payouts.decidePayout(reviewer, payout.id, 'approved', '');

    /* PayPal's transfer id is no hash; a short or non-hex one is refused, and nothing moves. */
    for (const bad of ['5TY12345AB678901C', hash().slice(1), 'z'.repeat(64), '']) {
      await expect(payouts.recordPayment(reviewer, payout.id, { txHash: bad, paid: '59.00' })).rejects.toMatchObject({ code: 'tx_hash' });
    }
    const tx = hash();
    await expect(payouts.recordPayment(reviewer, payout.id, { txHash: tx, paid: '60.01' })).rejects.toMatchObject({ code: 'paid_amount' });
    const paid = await payouts.recordPayment(reviewer, payout.id, { txHash: ` ${tx.toUpperCase()} `, paid: '59.00' });
    /* The network fee is the user's, as PayPal's is: requested − received. */
    expect(paid).toMatchObject({ status: 'paid', txHash: tx, transferId: null, paidCents: 5_900, feeCredits: 10_000 });
    const [item] = await payouts.payoutsOf(userId);
    expect(item).toMatchObject({ txHash: tx, method: 'usdt' });
    const csv = PAYOUTS_CSV.row(item!);
    expect(csv[PAYOUTS_CSV.headers.indexOf('USDT address')]).toBe(wallet);
    expect(csv[PAYOUTS_CSV.headers.indexOf('Tx hash')]).toBe(tx);

    /* One transaction pays one request. */
    const other = await usdtCreator();
    const second = await payouts.requestPayout(other.userId, 600_000, new Date(), DECLARED);
    await payouts.decidePayout(reviewer, second.id, 'approved', '');
    await expect(payouts.recordPayment(reviewer, second.id, { txHash: tx, paid: '59.00' })).rejects.toMatchObject({ code: 'transfer_used' });
  });

  it('still needs verified identity to approve PayPal, not USDT, for the same account', async () => {
    const reviewer = await newAdministrator();
    const userId = await newUser();
    const record = await kyc.submitKyc(userId, kycForm(userId));
    await kyc.decideKyc(reviewer, record.id, 'verified', { matched: true });
    await payouts.setPaypalEmail(userId, 'payee@example.com');
    await payouts.setUsdtAddress(userId, address(), new Date(Date.now() - 8 * DAY));
    await earn(userId, 1_200_000);
    const viaPaypal = await payouts.requestPayout(userId, 600_000);
    expect(viaPaypal).toMatchObject({ method: 'paypal', paypalEmail: 'payee@example.com', walletAddress: null, kycRecordId: record.id });
    await kyc.requestReverification(reviewer, record.id, 'Document photo unreadable');
    await expect(payouts.decidePayout(reviewer, viaPaypal.id, 'approved', '')).rejects.toMatchObject({ code: 'kyc_required' });
    expect(await payouts.payoutDetail(viaPaypal.id)).toMatchObject({ payable: false });
    await payouts.decidePayout(reviewer, viaPaypal.id, 'rejected', 'Identity check needed again');

    const viaUsdt = await payouts.requestPayout(userId, 600_000, new Date(), DECLARED);
    expect(await payouts.payoutDetail(viaUsdt.id)).toMatchObject({ payable: true, approvable: true });
    await payouts.decidePayout(reviewer, viaUsdt.id, 'approved', '');
    const failed = await payouts.failPayout(reviewer, viaUsdt.id, 'Address rejected the transfer');
    expect(failed.status).toBe('failed');
    expect(await payouts.withdrawable(db(), userId)).toBe(1_200_000);
  });

  it('stops paying a USDT payout on a new debt or a disabled account, and takes the hash as a transfer id too', async () => {
    const reviewer = await newAdministrator();
    const { userId } = await usdtCreator(1_200_000);
    const payout = await payouts.requestPayout(userId, 600_000, new Date(), DECLARED);
    await payouts.decidePayout(reviewer, payout.id, 'approved', '');
    await owe(userId, 50_000);
    await expect(payouts.recordPayment(reviewer, payout.id, { txHash: hash(), paid: '59.00' })).rejects.toMatchObject({ code: 'debt_open' });
    await db().delete(schema.creditDebt).where(eq(schema.creditDebt.userId, userId));
    await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, userId));
    await expect(payouts.recordPayment(reviewer, payout.id, { txHash: hash(), paid: '59.00' })).rejects.toMatchObject({ code: 'disabled' });
    await db().update(schema.user).set({ disabledAt: null }).where(eq(schema.user.id, userId));
    /* An older client that sends the hash as transferId still records it as the hash. */
    const tx = hash();
    expect(await payouts.recordPayment(reviewer, payout.id, { transferId: tx, paid: '59.00' })).toMatchObject({ status: 'paid', txHash: tx, transferId: null });
  });

  it('leaves USDT open after an identity reset or rejection', async () => {
    const reviewer = await newAdministrator();
    const reset = await newUser();
    const record = await kyc.submitKyc(reset, kycForm(reset));
    await kyc.decideKyc(reviewer, record.id, 'verified', { matched: true });
    await kyc.requestReverification(reviewer, record.id, 'Document photo unreadable');
    await payouts.setUsdtAddress(reset, address(), new Date(Date.now() - 8 * DAY));
    await earn(reset, 700_000);
    expect((await payouts.payoutOverview(reset)).stages).toMatchObject({ paypal: 'identity_required', usdt: 'eligible' });
    await expect(payouts.requestPayout(reset, 600_000, new Date(), DECLARED)).resolves.toMatchObject({ method: 'usdt' });

    const rejected = await newUser();
    const other = await kyc.submitKyc(rejected, kycForm(rejected));
    await kyc.decideKyc(reviewer, other.id, 'rejected', { reason: 'Unclear image' });
    await payouts.setUsdtAddress(rejected, address(), new Date(Date.now() - 8 * DAY));
    await earn(rejected, 700_000);
    await expect(payouts.requestPayout(rejected, 600_000, new Date(), DECLARED)).resolves.toMatchObject({ method: 'usdt' });
  });

  it('flags a USDT address that other accounts hold or were paid to', async () => {
    const reviewerId = await newAdministrator();
    const [reviewer] = await db().select().from(schema.administrator).where(eq(schema.administrator.id, reviewerId));
    const first = await usdtCreator();
    const alone = await payouts.requestPayout(first.userId, 600_000, new Date(), DECLARED);
    const clear = (await payoutFunding(reviewer!, alone.id, first.userId)).summary;
    expect(clear).toMatchObject({ walletShared: 0 });
    expect(clear.flags).not.toContain('shared_wallet');

    /* A second account sets the same wallet: both payouts now carry the flag. */
    const second = await newUser();
    await payouts.setUsdtAddress(second, first.wallet, new Date(Date.now() - 8 * DAY));
    await earn(second, 700_000);
    const twin = await payouts.requestPayout(second, 600_000, new Date(), DECLARED);
    for (const [id, owner] of [[alone.id, first.userId], [twin.id, second]] as const) {
      const summary = (await payoutFunding(reviewer!, id, owner)).summary;
      expect(summary).toMatchObject({ walletShared: 1 });
      expect(summary.flags).toContain('shared_wallet');
    }

    /* Moving the first account elsewhere does not clear it: its payout went to that wallet. */
    await payouts.setUsdtAddress(first.userId, address());
    expect((await payoutFunding(reviewer!, twin.id, second)).summary.walletShared).toBe(1);
  });

  it('a PayPal payout still takes a PayPal transfer id', async () => {
    const reviewer = await newAdministrator();
    const userId = await newUser();
    const record = await kyc.submitKyc(userId, kycForm(userId));
    await kyc.decideKyc(reviewer, record.id, 'verified', { matched: true });
    await payouts.setPaypalEmail(userId, 'payee2@example.com');
    await earn(userId, 700_000);
    const payout = await payouts.requestPayout(userId, 600_000);
    await payouts.decidePayout(reviewer, payout.id, 'approved', '');
    await expect(payouts.recordPayment(reviewer, payout.id, { transferId: '', paid: '59.00' })).rejects.toMatchObject({ code: 'transfer_id' });
    const id = uniqueName('PP');
    expect(await payouts.recordPayment(reviewer, payout.id, { transferId: id, paid: '59.00' })).toMatchObject({ status: 'paid', transferId: id, txHash: null });
  });
});

describeWithDb('the table', () => {
  it('keeps each method to its own fields', async () => {
    const userId = await newUser();
    const insert = (values: Partial<typeof schema.payout.$inferInsert>) => db().insert(schema.payout).values({ userId, credits: 500_000, status: 'rejected', ...values });
    const fails = async (values: Partial<typeof schema.payout.$inferInsert>) => {
      const error = await insert(values).then(
        () => null,
        (caught: { cause?: { code?: string } }) => caught,
      );
      expect(error?.cause?.code).toBe('23514');
    };
    await fails({ method: 'usdt', network: 'trc20', walletAddress: 'Tnotanaddress', taxForm: 'W-9', taxDeclaredAt: new Date() });
    await fails({ method: 'usdt', network: 'trc20', walletAddress: address(), taxForm: null, taxDeclaredAt: new Date() });
    await fails({ method: 'usdt', network: 'trc20', walletAddress: address(), paypalEmail: 'a@b.co', taxForm: 'W-9', taxDeclaredAt: new Date() });
    await fails({ method: 'usdt', network: 'erc20' as 'trc20', walletAddress: address(), taxForm: 'W-9', taxDeclaredAt: new Date() });
    await fails({ method: 'paypal' });
    await fails({ method: 'paypal', paypalEmail: 'a@b.co', walletAddress: address() });
    await fails({ method: 'usdt', network: 'trc20', walletAddress: address(), taxForm: 'W-9', taxDeclaredAt: new Date(), txHash: 'ABC' });
    await insert({ method: 'usdt', network: 'trc20', walletAddress: address(), taxForm: 'W-9', taxDeclaredAt: new Date() });
    const error = await db()
      .update(schema.user)
      .set({ usdtAddress: '0xnot' })
      .where(eq(schema.user.id, userId))
      .then(
        () => null,
        (caught: { cause?: { code?: string } }) => caught,
      );
    expect(error?.cause?.code).toBe('23514');
  });
});
