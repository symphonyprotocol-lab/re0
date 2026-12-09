import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { resetRewardSettings, TEST_DATABASE_URL, uniqueName } from './setup';
import { withKycSubmissionsOpen } from '../fixtures/kyc-submissions';
import { db, schema } from '@/lib/infra/db';
import { INVITE_DEFAULTS } from '@/lib/constants';
import { beginOAuth, completeOAuth, createSession, type IdentityAdapter } from '@/lib/services/auth';
import { addGrant, balanceOf, creditQueryFee, placeHold, settleHold } from '@/lib/services/credits';
import { publicCopyValues } from '@/lib/services/public-copy';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { payoutFunding } from '@/lib/services/payout-funding';
import { convertEarned } from '@/lib/services/earned';
import * as callback from '@/app/api/auth/[provider]/callback/route';
import { HANDSHAKE_COOKIE } from '@/lib/http/cookies';
import { NextRequest } from 'next/server';
import { ensureInviteCode, inviteLanding, inviteOverview, invitePanel, rewardSettings, saveRewardSettings, userInvites } from '@/lib/services/invites';
import { activities, activitiesIndicator } from '@/lib/services/task-rewards';
import { setReePublished } from '@/lib/services/rees';
import { addReeComment } from '@/lib/services/ree-comments';
import { publishPrivatePost } from '@/lib/services/private-posts';
import { setPostHelpful } from '@/lib/services/posts';
import type { Administrator } from '@/lib/services/admin';
import { checkIn, checkInStatus } from '@/lib/services/check-in';
import { checkInDay, invitePanelCopy } from '@/lib/domain/invites';
import { payoutStanding, requestPayout, setPaypalEmail, withdrawable } from '@/lib/services/payouts';
import * as kyc from '@/lib/services/kyc';
import { PAYOUT_MIN_CREDITS } from '@/lib/constants';
import { reportingDate } from '@/lib/domain/statistics';
import { publishForTest } from '../fixtures/publish';

vi.mock('@/lib/infra/blob-access', () => ({
  blobInfo: async () => ({ size: 200_000, contentType: 'image/png' }),
  signedReadUrl: async (pathname: string) => ({ url: `https://blob.test/${pathname}`, expiresAt: new Date(Date.now() + 60_000) }),
  listByPrefix: async () => ({ blobs: [], cursor: null }),
}));

function kycForm(userId: string) {
  return {
    legalName: 'Mei Lin',
    country: 'Malaysia',
    documentKind: 'passport',
    documentLast4: '2048',
    documentExpires: reportingDate(Date.now() + 365 * 86_400_000),
    taxForm: 'W-8BEN',
    declared: true,
    consent: true,
    documentBlob: `kyc/${userId}/${randomUUID()}.png`,
    selfieBlob: `kyc/${userId}/${randomUUID()}.png`,
  };
}

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

withKycSubmissionsOpen();
const profile = (subject: string) => ({
  provider: 'github' as const,
  subject,
  handle: subject,
  email: `${subject}@example.test`,
  displayName: subject.slice(0, 20),
  avatarUrl: null,
});
const signUp = (name: string, invite?: unknown) => createSession(profile(uniqueName(name)), 'en', '/rees', new Date(), { invite });

const ON = {
  invitesEnabled: true,
  withdrawableInvites: 1_000,
  withdrawableInvitesPerInviter: 1_000,
  inviteCredits: 5_000,
  firstReeCredits: 2_500,
  firstPostCredits: 1_000,
  firstHelpfulCredits: 1_000,
  checkInCredits: 1_500,
  checkInMaxDays: 30,
  checkInWindowMonths: 3,
};

describeWithDb('invitations and starter tasks', () => {
  let admin: Administrator;
  async function configure(changes: Partial<typeof ON>) {
    const current = await rewardSettings();
    return saveRewardSettings(admin.id, { ...ON, ...changes, revision: current.revision });
  }
  const attributed = async () => (await db().select({ n: count() }).from(schema.invitation))[0]!.n;
  const entriesOf = (userId: string, reason: (typeof schema.creditEntry.$inferSelect)['reason']) =>
    db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, reason)));

  beforeAll(async () => {
    /* No sign-up gift here, so balances are the rewards alone. */
    await db().insert(schema.signupReward).values({ id: 1, credits: 0 }).onConflictDoUpdate({ target: schema.signupReward.id, set: { credits: 0 } });
    const [row] = await db()
      .insert(schema.administrator)
      .values({ email: `${uniqueName('invite-admin')}@example.test`, name: 'Invite admin', role: 'owner', passwordHash: 'test', totpSecretCipher: 'test' })
      .returning();
    admin = row!;
    await configure({});
  });
  afterAll(async () => {
    await db().delete(schema.signupReward);
    await resetRewardSettings();
  });

  it('defaults before the first save, and validates and serialises saves with an audit entry', async () => {
    await db().delete(schema.rewardSettings);
    expect(await rewardSettings()).toEqual({ ...INVITE_DEFAULTS, revision: 'default' });
    for (const bad of [{ withdrawableInvites: -1 }, { withdrawableInvitesPerInviter: -1 }, { withdrawableInvitesPerInviter: 1_000_001 }, { withdrawableInvitesPerInviter: 1.5 }, { checkInWindowMonths: 0 }, { checkInMaxDays: 3_651 }, { inviteCredits: 0.5 }, { firstReeCredits: 100_000_001 }, { invitesEnabled: 'yes' }, { firstHelpfulCredits: '10' }]) {
      await expect(saveRewardSettings(admin.id, { ...ON, ...bad, revision: 'default' })).rejects.toMatchObject({ code: 'invalid_reward_settings' });
    }
    const results = await Promise.allSettled([
      saveRewardSettings(admin.id, { ...ON, revision: 'default' }),
      saveRewardSettings(admin.id, { ...ON, inviteCredits: 1, revision: 'default' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'pricing_conflict' } });
    const saved = await configure({});
    expect(await rewardSettings()).toEqual(saved);
    const entries = await db()
      .select()
      .from(schema.adminAudit)
      .where(and(eq(schema.adminAudit.action, 'rewards.update'), eq(schema.adminAudit.administratorId, admin.id)));
    const entry = entries.find((row) => (row.before as { revision?: string }).revision === 'default');
    expect(entry).toMatchObject({ target: 'rewards', before: { ...INVITE_DEFAULTS, revision: 'default' } });
  });

  it('gives every account one invite code, created with the account or on first read, safely under a race', async () => {
    const fresh = await signUp('coded');
    const [own] = await db().select().from(schema.inviteCode).where(eq(schema.inviteCode.userId, fresh.userId));
    expect(own!.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    /* An account older than invitations: no code until it is read, then one, the same for every concurrent reader. */
    const [old] = await db().insert(schema.user).values({ name: 'Old', email: 'old@example.test', provider: 'github', providerSubject: uniqueName('old') }).returning();
    const codes = await Promise.all(Array.from({ length: 5 }, () => ensureInviteCode(db(), old!.id)));
    expect(new Set(codes).size).toBe(1);
    expect(await db().select().from(schema.inviteCode).where(eq(schema.inviteCode.userId, old!.id))).toHaveLength(1);
  });

  it('attributes a new account to its inviter in the registration and pays the inviter withdrawable credits', async () => {
    const inviter = await signUp('inviter');
    const code = await ensureInviteCode(db(), inviter.userId);
    const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`;
    expect(await inviteLanding(typed)).toMatchObject({ state: 'open', code, inviterName: expect.any(String) });
    const invitee = await signUp('invitee', typed);
    expect(invitee).toMatchObject({ created: true, invitation: 'withdrawable' });
    const [row] = await db().select().from(schema.invitation).where(eq(schema.invitation.inviteeId, invitee.userId));
    expect(row).toMatchObject({ inviterId: inviter.userId, code, rewardCredits: 5_000, withdrawable: true });

    const [entry] = await entriesOf(inviter.userId, 'invite_reward');
    expect(entry).toMatchObject({ delta: 5_000, refId: invitee.userId, reeId: null });
    const [grant] = await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, entry!.allocations[0]!.grantId));
    expect(grant).toMatchObject({ source: 'earned', amount: 5_000, fundingPurchaseId: null, purchaseId: null });
    expect(grant!.withdrawableAt).not.toBeNull();
    expect(await withdrawable(db(), inviter.userId)).toBe(5_000);

    /* Signing in again, with this or another code, is not a second invitation. */
    const [inviteeProfile] = await db().select().from(schema.user).where(eq(schema.user.id, invitee.userId));
    const back = await createSession({ ...profile(inviteeProfile!.providerSubject), subject: inviteeProfile!.providerSubject }, 'en', '/rees', new Date(), { invite: code });
    expect(back).toMatchObject({ created: false, invitation: 'none' });
    expect(await db().select().from(schema.invitation).where(eq(schema.invitation.inviterId, inviter.userId))).toHaveLength(1);

    /* An unknown or malformed code never blocks signing up. */
    for (const bad of ['ZZZZZZZZ', 'not a code', 42]) {
      const user = await signUp('unknown-code', bad);
      expect(user).toMatchObject({ created: true, invitation: 'unknown' });
    }
    /* A disabled inviter's code no longer counts. */
    await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, inviter.userId));
    expect(await signUp('after-disable', code)).toMatchObject({ invitation: 'unknown' });
    await db().update(schema.user).set({ disabledAt: null }).where(eq(schema.user.id, inviter.userId));

    const panel = await invitePanel(inviter.userId);
    expect(panel).toMatchObject({ code, state: 'open', total: 1, earnedWithdrawable: 5_000, earnedGift: 0, inviteCredits: 5_000, withdrawableOpen: true });
    expect(panel.invitees).toHaveLength(1);
    expect(await userInvites(admin, invitee.userId)).toMatchObject({ invitedBy: { id: inviter.userId, code }, invited: 0 });
    expect(await userInvites(admin, inviter.userId)).toMatchObject({ invitedBy: null, invited: 1, credits: 5_000, code });
  });

  it('carries the invite through the OAuth round trip', async () => {
    const inviter = await signUp('oauth-inviter');
    const code = await ensureInviteCode(db(), inviter.userId);
    const subject = uniqueName('oauth-invitee');
    let state = '';
    const adapter: IdentityAdapter = {
      authorizeUrl: (input) => {
        state = input.state;
        return 'https://provider.example.test/authorize';
      },
      exchange: async () => profile(subject),
    };
    const started = await beginOAuth({ provider: 'github', returnTo: '/rees', redirectUri: 'http://localhost/cb', invite: code.toLowerCase(), adapter });
    const result = await completeOAuth({ provider: 'github', code: 'code', state, sealedHandshake: started.handshake, redirectUri: 'http://localhost/cb', lang: 'en', adapter });
    expect(result).toMatchObject({ created: true, invitation: 'withdrawable' });
    expect(await db().select().from(schema.invitation).where(eq(schema.invitation.inviteeId, result.userId))).toHaveLength(1);
  });

  it('pays exactly the quota of withdrawable invite rewards under concurrent sign-ups, and gift credits after it', async () => {
    const inviter = await signUp('quota-inviter');
    const code = await ensureInviteCode(db(), inviter.userId);
    const counts = async () => {
      const [row] = await db().select({ all: count(), withdrawable: sql<number>`count(*) filter (where withdrawable)::int` }).from(schema.invitation);
      return { all: row!.all, withdrawable: row!.withdrawable };
    };
    const before = await counts();
    await configure({ withdrawableInvites: before.withdrawable + 3 });
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => signUp(`quota-${index}`, code)));
    /* Every one is attributed and paid; exactly three withdrawable. */
    expect(results.every((result) => result.created)).toBe(true);
    expect(results.filter((result) => result.invitation === 'withdrawable')).toHaveLength(3);
    expect(results.filter((result) => result.invitation === 'gift')).toHaveLength(5);
    expect(await counts()).toEqual({ all: before.all + 8, withdrawable: before.withdrawable + 3 });
    expect(await entriesOf(inviter.userId, 'invite_reward')).toHaveLength(3);
    expect(await entriesOf(inviter.userId, 'invite_reward_gift')).toHaveLength(5);
    /* The five gift rewards are spendable; the three withdrawable ones are earned credits, never spent on their own. */
    expect(await balanceOf(db(), inviter.userId)).toBe(5 * 5_000);
    /* A payout can draw only on the three withdrawable ones. */
    expect(await withdrawable(db(), inviter.userId)).toBe(3 * 5_000);
    await expect(
      db().transaction((tx) => placeHold(tx, { userId: inviter.userId, kind: 'payout', amount: 3 * 5_000 + 1, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true })),
    ).rejects.toThrow();
    const panel = await invitePanel(inviter.userId);
    expect(panel).toMatchObject({ total: 8, earnedWithdrawable: 15_000, earnedGift: 25_000, withdrawableOpen: false, state: 'open' });
    expect(panel.invitees.filter((invitee) => invitee.withdrawable)).toHaveLength(3);
    expect(await inviteLanding(code)).toMatchObject({ state: 'open' });

    /* Lowering the quota changes nothing already paid; raising it converts nothing, and pays the next ones withdrawable again. */
    await configure({ withdrawableInvites: 1 });
    expect(await signUp('below-quota', code)).toMatchObject({ created: true, invitation: 'gift' });
    expect(await withdrawable(db(), inviter.userId)).toBe(3 * 5_000);
    await configure({ withdrawableInvites: before.withdrawable + 4 });
    expect(await withdrawable(db(), inviter.userId)).toBe(3 * 5_000);
    expect(await signUp('raised-quota', code)).toMatchObject({ invitation: 'withdrawable' });
    expect(await withdrawable(db(), inviter.userId)).toBe(4 * 5_000);

    /* Switched off: sign-ups go on, unattributed and unpaid. */
    await configure({ invitesEnabled: false });
    expect(await inviteLanding(code)).toMatchObject({ state: 'closed' });
    expect(await signUp('closed', code)).toMatchObject({ created: true, invitation: 'closed' });
    expect((await counts()).all).toBe(before.all + 10);

    /* An invite reward of 0 still attributes, pays nothing, and uses no withdrawable place. */
    await configure({ inviteCredits: 0, withdrawableInvites: 1_000_000 });
    const unpaid = await signUp('unpaid', code);
    expect(unpaid.invitation).toBe('unpaid');
    const [row] = await db().select().from(schema.invitation).where(eq(schema.invitation.inviteeId, unpaid.userId));
    expect(row).toMatchObject({ rewardCredits: 0, withdrawable: false });

    const overview = await inviteOverview(admin);
    expect(overview).toMatchObject({ attributed: before.all + 11, withdrawableUsed: before.withdrawable + 4, state: 'open' });
    expect(overview.inviters.find((entry) => entry.id === inviter.userId)).toMatchObject({ invited: 11, credits: 50_000 });
    await configure({});
  });

  it('caps withdrawable rewards per inviter, under concurrent sign-ups, without using site-wide places', async () => {
    const siteUsed = async () => (await db().select({ n: sql<number>`count(*) filter (where withdrawable)::int` }).from(schema.invitation))[0]!.n;
    const rowOf = async (userId: string) => (await db().select().from(schema.invitation).where(eq(schema.invitation.inviteeId, userId)))[0]!;
    const inviterWith = async (name: string) => {
      const user = await signUp(name);
      return { user, code: await ensureInviteCode(db(), user.userId) };
    };

    /* Six sign-ups at once through one link, cap 3: three withdrawable, three gift, and only three site places used. */
    const before = await siteUsed();
    await configure({ withdrawableInvites: before + 100, withdrawableInvitesPerInviter: 3 });
    const a = await inviterWith('cap-a');
    const results = await Promise.all(Array.from({ length: 6 }, (_, index) => signUp(`cap-a-${index}`, a.code)));
    expect(results.filter((result) => result.invitation === 'withdrawable')).toHaveLength(3);
    expect(results.filter((result) => result.invitation === 'gift')).toHaveLength(3);
    for (const result of results.filter((entry) => entry.invitation === 'gift')) expect((await rowOf(result.userId)).giftReason).toBe('inviter_cap');
    expect(await siteUsed()).toBe(before + 3);
    expect(await withdrawable(db(), a.user.userId)).toBe(3 * 5_000);
    expect(await entriesOf(a.user.userId, 'invite_reward_gift')).toHaveLength(3);
    expect(await invitePanel(a.user.userId)).toMatchObject({ ownWithdrawable: 3, ownCap: 3, withdrawableOpen: true, earnedWithdrawable: 15_000, earnedGift: 15_000 });
    expect(invitePanelCopy(await invitePanel(a.user.userId)).status).toBe('own_cap_reached');

    /* Another inviter still gets withdrawable rewards: the capped ones used no place. */
    const b = await inviterWith('cap-b');
    expect(await signUp('cap-b-1', b.code)).toMatchObject({ invitation: 'withdrawable' });
    expect(invitePanelCopy(await invitePanel(b.user.userId))).toEqual({ withdrawableNote: true, progress: true, status: null });

    /* The site quota running out first is named as such, even under the inviter's own cap. */
    await configure({ withdrawableInvites: (await siteUsed()) + 1, withdrawableInvitesPerInviter: 3 });
    expect(await signUp('cap-b-2', b.code)).toMatchObject({ invitation: 'withdrawable' });
    const siteFull = await signUp('cap-b-3', b.code);
    expect(siteFull.invitation).toBe('gift');
    expect((await rowOf(siteFull.userId)).giftReason).toBe('site_quota');
    expect(await invitePanel(b.user.userId)).toMatchObject({ ownWithdrawable: 2, withdrawableOpen: false });

    /* Lowering the cap revokes nothing; raising it converts nothing and pays the next one withdrawable again. */
    await configure({ withdrawableInvites: (await siteUsed()) + 100, withdrawableInvitesPerInviter: 1 });
    const lowered = await signUp('cap-b-4', b.code);
    expect(lowered.invitation).toBe('gift');
    expect((await rowOf(lowered.userId)).giftReason).toBe('inviter_cap');
    expect(await withdrawable(db(), b.user.userId)).toBe(2 * 5_000);
    await configure({ withdrawableInvites: (await siteUsed()) + 100, withdrawableInvitesPerInviter: 5 });
    expect(await signUp('cap-b-5', b.code)).toMatchObject({ invitation: 'withdrawable' });
    expect((await rowOf(lowered.userId)).withdrawable).toBe(false);
    expect(await withdrawable(db(), b.user.userId)).toBe(3 * 5_000);

    /* Cap 0: every invitation reward is gift credits, still attributed and paid. */
    await configure({ withdrawableInvites: (await siteUsed()) + 100, withdrawableInvitesPerInviter: 0 });
    const c = await inviterWith('cap-c');
    const none = await signUp('cap-c-1', c.code);
    expect(none.invitation).toBe('gift');
    expect((await rowOf(none.userId)).giftReason).toBe('inviter_cap');
    expect(await withdrawable(db(), c.user.userId)).toBe(0);

    /* The console's capped inviters: under a cap of 0 every inviter is at it, those with no withdrawable reward included. */
    const inviterCount = async (cap: number) =>
      (
        await db().execute<{ n: number }>(
          sql`select count(*)::int as n from (select inviter_id from invitation group by inviter_id having count(*) filter (where withdrawable) >= ${cap}) capped`,
        )
      ).rows[0]!.n;
    const allInviters = (await db().select({ n: sql<number>`count(distinct ${schema.invitation.inviterId})::int` }).from(schema.invitation))[0]!.n;
    expect((await inviteOverview(admin)).invitersCapped).toBe(allInviters);

    await configure({ withdrawableInvitesPerInviter: 3 });
    const overview = await inviteOverview(admin);
    expect(overview.invitersCapped).toBeGreaterThanOrEqual(2);
    expect(overview.invitersCapped).toBe(await inviterCount(3));
    expect(overview.inviters.find((row) => row.id === a.user.userId)).toMatchObject({ invited: 6, withdrawable: 3, gift: 3 });
    await configure({});
  });

  it('states the configured quota and per-inviter limit in the terms and FAQ, and plain gift wording at 0', async () => {
    const termsBody = (locale: 'zh' | 'en', values: Record<string, string>) => fill(messages(locale).legal.terms.s7.body, values);
    const faq = (locale: 'zh' | 'en', values: Record<string, string>) => fill(messages(locale).site.faq.q5.a, values);

    await configure({ withdrawableInvites: 1_234, withdrawableInvitesPerInviter: 7 });
    const zh = await publicCopyValues(messages('zh'), 'zh');
    const en = await publicCopyValues(messages('en'), 'en');
    expect(termsBody('zh', zh)).toContain('前 1,234 位受邀注册');
    expect(termsBody('zh', zh)).toContain('最多对应 7 位受邀注册');
    expect(termsBody('en', en)).toContain('For the first 1,234 invited sign-ups site-wide');
    expect(termsBody('en', en)).toContain('for at most 7 invited sign-ups');
    expect(faq('zh', zh)).toContain('全站前 1,234 位受邀注册、且每个账号最多 7 位');
    expect(faq('en', en)).toContain('the first 1,234 invited sign-ups site-wide, and at most 7 per account');
    for (const text of [termsBody('zh', zh), termsBody('en', en), faq('zh', zh), faq('en', en)]) expect(text).not.toMatch(/\{\w+\}|1,000|currently 20|目前为 20/);

    /* A limit of 0: no "first 0" sentence, plainly gift credits; the invite tab says the same. */
    await configure({ withdrawableInvitesPerInviter: 0 });
    const zero = await publicCopyValues(messages('zh'), 'zh');
    const zeroEn = await publicCopyValues(messages('en'), 'en');
    expect(termsBody('zh', zero)).toContain('邀请奖励全部以赠送 credits 发放，不能提现');
    expect(termsBody('zh', zero)).not.toContain('最多对应 0 位');
    expect(termsBody('en', zeroEn)).toContain('all invitation rewards are paid as gift credits and cannot be withdrawn');
    expect(faq('en', zeroEn)).toContain('invitation rewards and gift credits from starter tasks and check-ins cannot be withdrawn');
    const inviter = await signUp('cap-zero-panel');
    await signUp('cap-zero-invitee', await ensureInviteCode(db(), inviter.userId));
    const panel = await invitePanel(inviter.userId);
    expect(panel).toMatchObject({ ownCap: 0, ownWithdrawable: 0, earnedGift: 5_000 });
    expect(invitePanelCopy(panel)).toEqual({ withdrawableNote: false, progress: false, status: 'gift_only' });
    await configure({ withdrawableInvites: 0 });
    expect(termsBody('zh', await publicCopyValues(messages('zh'), 'zh'))).toContain('邀请奖励全部以赠送 credits 发放');
    await configure({});
  });

  it('marks invite-funded earnings across two hops of query fees, and never the gift part', async () => {
    await configure({});
    /* Hop 1: A pays B 6,000 -- 1,000 from welcome credits, 2,000 from a bought Pack, 3,000 from an invitation reward converted into Pack credits (spend order). */
    const a = (await signUp('hop-a')).userId;
    const b = (await signUp('hop-b')).userId;
    const c = (await signUp('hop-c')).userId;
    const [purchase] = await db()
      .insert(schema.purchase)
      .values({ userId: a, kind: 'pack', paddleTransactionId: `txn_${randomUUID().replace(/-/g, '')}`, amountMinor: 1000, credits: 2_000 })
      .returning();
    await db().transaction(async (tx) => {
      await addGrant(tx, { userId: a, source: 'welcome', amount: 1_000, reason: 'welcome', refId: a });
      await addGrant(tx, { userId: a, source: 'pack', amount: 2_000, reason: 'purchase', refId: purchase!.id, purchaseId: purchase!.id });
      await addGrant(tx, { userId: a, source: 'earned', amount: 3_000, reason: 'invite_reward', refId: randomUUID(), withdrawableAt: new Date(), inviteFunded: true });
    });
    /* Earned credits are never spent on their own: converted, they keep their invitation mark. */
    expect(await convertEarned(a, { credits: 3_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 3_000 });
    const hop = async (payer: string, owner: string, fee: number) => {
      const [ree] = await db().insert(schema.ree).values({ ownerId: owner, name: 'Hop', slug: uniqueName('hop2'), queryFee: fee, isPublic: true, isPublished: true }).returning();
      const holdId = await db().transaction((tx) => placeHold(tx, { userId: payer, kind: 'post', ledger: 'chat_fee', amount: fee, refId: randomUUID(), reeId: ree!.id }));
      await db().transaction(async (tx) => {
        const paid = await settleHold(tx, holdId, fee, { reeId: ree!.id, note: 'hop', ledger: 'chat_fee' });
        await creditQueryFee(tx, { ownerId: owner, reeId: ree!.id, reeName: 'Hop', replyId: randomUUID(), allocations: paid!.chargedAllocations });
      });
      return db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, owner), eq(schema.creditGrant.source, 'earned')));
    };
    const split = (grants: (typeof schema.creditGrant.$inferSelect)[]) => ({
      gift: grants.filter((grant) => grant.withdrawableAt === null).reduce((sum, grant) => sum + grant.amount, 0),
      purchase: grants.filter((grant) => grant.withdrawableAt !== null && !grant.inviteFunded).reduce((sum, grant) => sum + grant.amount, 0),
      invite: grants.filter((grant) => grant.inviteFunded).reduce((sum, grant) => sum + grant.amount, 0),
    });
    const first = await hop(a, b, 6_000);
    expect(split(first)).toEqual({ gift: 1_000, purchase: 2_000, invite: 3_000 });
    expect(first.find((grant) => grant.withdrawableAt !== null && !grant.inviteFunded)!.fundingPurchaseId).toBe(purchase!.id);
    for (const grant of first.filter((row) => row.withdrawableAt === null)) expect(grant.inviteFunded).toBe(false);

    /* Hop 2: B converts those earnings and pays C the same 6,000: the parts carry over, the purchase traced, the gift never marked or withdrawable. */
    expect(await convertEarned(b, { credits: 6_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 6_000 });
    const second = await hop(b, c, 6_000);
    const parts = split(second);
    expect(parts).toEqual({ gift: 1_000, purchase: 2_000, invite: 3_000 });
    expect(parts.gift + parts.purchase + parts.invite).toBe(6_000);
    expect(second.find((grant) => grant.withdrawableAt !== null && !grant.inviteFunded)!.fundingPurchaseId).toBe(purchase!.id);
    for (const grant of second.filter((row) => row.withdrawableAt === null)) expect(grant.inviteFunded).toBe(false);
    /* Matured, C may withdraw the purchase and invite parts only. */
    expect(await withdrawable(db(), c, false, new Date(Date.now() + 31 * 86_400_000))).toBe(5_000);
  });

  it('puts withdrawable invite rewards through every payout gate, with no maturity wait', async () => {
    const reviewer = admin.id;
    const inviter = await signUp('payout-inviter');
    const code = await ensureInviteCode(db(), inviter.userId);
    const record = await kyc.submitKyc(inviter.userId, kycForm(inviter.userId));
    await kyc.decideKyc(reviewer, record.id, 'verified', { matched: true });
    await setPaypalEmail(inviter.userId, 'inviter@example.com');
    /* A paypal address set on the first try is not on hold. */
    const quota = (await db().select({ n: sql<number>`count(*) filter (where withdrawable)::int` }).from(schema.invitation))[0]!.n;
    await configure({ withdrawableInvites: quota + 10, inviteCredits: PAYOUT_MIN_CREDITS / 2 });
    await signUp('payout-invitee-1', code);
    expect(await withdrawable(db(), inviter.userId)).toBe(PAYOUT_MIN_CREDITS / 2);
    /* Below the minimum: refused like any other earnings. */
    expect((await payoutStanding(inviter.userId)).stage).toBe('threshold');
    await expect(requestPayout(inviter.userId, PAYOUT_MIN_CREDITS / 2)).rejects.toMatchObject({ code: 'below_minimum' });
    /* At the minimum, at once: no maturity period. */
    await signUp('payout-invitee-2', code);
    expect((await payoutStanding(inviter.userId)).stage).toBe('eligible');
    const payout = await requestPayout(inviter.userId, PAYOUT_MIN_CREDITS);
    expect(payout).toMatchObject({ credits: PAYOUT_MIN_CREDITS, status: 'pending' });
    expect(await withdrawable(db(), inviter.userId)).toBe(0);
    await configure({});
  });

  it('keeps the invite on every failed or cancelled OAuth callback, so a retry still counts it', async () => {
    const inviter = await signUp('callback-inviter');
    const code = await ensureInviteCode(db(), inviter.userId);
    const adapter: IdentityAdapter = { authorizeUrl: () => 'https://provider.example.test/authorize', exchange: async () => profile(uniqueName('never')) };
    const started = await beginOAuth({ provider: 'github', returnTo: '/rees', redirectUri: 'http://localhost/cb', invite: code, adapter });
    const call = (query: string, sealed: string | null = started.handshake) =>
      callback.GET(
        new NextRequest(`http://localhost:3000/api/auth/github/callback?${query}`, { headers: sealed ? { cookie: `${HANDSHAKE_COOKIE}=${sealed}` } : {} }),
        { params: Promise.resolve({ provider: 'github' }) },
      );
    for (const [query, error] of [
      ['error=access_denied', 'oauth_canceled'],
      ['error=server_error', 'oauth_failed'],
      ['code=x&state=not-the-state', 'oauth_failed'],
    ] as const) {
      const location = new URL((await call(query)).headers.get('location')!);
      expect(location.pathname).toBe('/login');
      expect(Object.fromEntries(location.searchParams)).toEqual({ error, invite: code });
    }
    /* No handshake (or one without an invite): the plain error, nothing invented. */
    expect(new URL((await call('error=access_denied', null)).headers.get('location')!).search).toBe('?error=oauth_canceled');
    /* Back on the login page with the code, the retry attributes as usual. */
    expect(await signUp('callback-retry', code)).toMatchObject({ invitation: 'withdrawable' });
  });

  it('shows invite-funded money in the payout review: drawn directly, and after a query fee', async () => {
    const quota = (await db().select({ n: sql<number>`count(*) filter (where withdrawable)::int` }).from(schema.invitation))[0]!.n;
    await configure({ withdrawableInvites: quota + 10, inviteCredits: 600_000 });
    const verified = async (name: string) => {
      const user = await signUp(name);
      const record = await kyc.submitKyc(user.userId, kycForm(user.userId));
      await kyc.decideKyc(admin.id, record.id, 'verified', { matched: true });
      await setPaypalEmail(user.userId, `${uniqueName(name)}@example.com`);
      return user;
    };

    /* Directly: the inviter's payout draws only on the invitation reward. */
    const inviter = await verified('funding-inviter');
    await signUp('funding-invitee', await ensureInviteCode(db(), inviter.userId));
    const direct = await requestPayout(inviter.userId, PAYOUT_MIN_CREDITS);
    const seen = (await payoutFunding(admin, direct.id, inviter.userId)).summary;
    expect(seen).toMatchObject({ drawn: PAYOUT_MIN_CREDITS, drawnInvite: PAYOUT_MIN_CREDITS, traced: 0, ownerInvited: 1 });
    expect(seen.flags).toContain('invite_funded');

    /* One hop: an invited account's withdrawable reward pays another owner's query fee; that owner's payout is invite-funded, not purchased. */
    const spender = await signUp('funding-spender');
    await signUp('funding-spender-invitee', await ensureInviteCode(db(), spender.userId));
    const owner = await verified('funding-owner');
    const [ree] = await db().insert(schema.ree).values({ ownerId: owner.userId, name: 'Hop', slug: uniqueName('hop'), queryFee: 10_000, isPublic: true, isPublished: true }).returning();
    /* A conversation answer from before migration 0070: settled as the conversations did, traced as 0070 kept it. */
    const questionId = randomUUID();
    expect(await convertEarned(spender.userId, { credits: 600_000, rateBp: 10_000 })).toMatchObject({ ok: true });
    const holdId = await db().transaction((tx) => placeHold(tx, { userId: spender.userId, kind: 'post', ledger: 'chat_fee', amount: 600_000, refId: questionId, reeId: ree!.id }));
    const replyId = randomUUID();
    await db().transaction(async (tx) => {
      const paid = await settleHold(tx, holdId, 600_000, { reeId: ree!.id, note: ree!.name, ledger: 'chat_fee' });
      await creditQueryFee(tx, { ownerId: owner.userId, reeId: ree!.id, reeName: ree!.name, replyId, allocations: paid!.chargedAllocations });
      await tx.insert(schema.payoutTraceLegacy).values({ replyId, requestId: questionId, reeId: ree!.id, askerId: spender.userId, askedAt: new Date() });
    });
    const [earned] = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, owner.userId), eq(schema.creditGrant.source, 'earned')));
    expect(earned).toMatchObject({ amount: 600_000, inviteFunded: true });
    /* Withdrawable on the usual terms: after the maturity period. */
    expect(await withdrawable(db(), owner.userId)).toBe(0);
    await db().update(schema.creditGrant).set({ withdrawableAt: new Date(Date.now() - 1_000) }).where(eq(schema.creditGrant.id, earned!.id));
    const hop = await requestPayout(owner.userId, 600_000);
    const review = (await payoutFunding(admin, hop.id, owner.userId)).summary;
    expect(review).toMatchObject({ drawn: 600_000, traced: 600_000, drawnInvite: 600_000, payers: 1 });
    expect(review.sources).toMatchObject({ invite: 600_000, paid: 0 });
    expect(review.flags).toContain('invite_funded');
    await configure({});
  });

  it('opens the check-in window for three calendar months from a month-end sign-up', async () => {
    await configure({});
    for (const [created, lastIn, firstOut] of [
      ['2026-11-30T04:00:00Z', '2027-02-28T03:59:59Z', '2027-02-28T04:00:00Z'],
      ['2027-01-31T04:00:00Z', '2027-04-30T03:59:59Z', '2027-04-30T04:00:00Z'],
    ] as const) {
      const user = await createSession(profile(uniqueName('month-end')), 'en', '/rees', new Date(created));
      expect((await checkInStatus(user.userId, new Date(created))).windowEndsAt.toISOString()).toBe(new Date(firstOut).toISOString());
      expect(await checkIn(user.userId, new Date(lastIn))).toMatchObject({ ok: true });
      expect(await checkIn(user.userId, new Date(new Date(firstOut).getTime() + 86_400_000))).toMatchObject({ ok: false, reason: 'expired' });
    }
  });

  it('pays one check-in per UTC+8 day, up to the maximum, within the window, as gift credits', async () => {
    await configure({ checkInCredits: 1_500, checkInMaxDays: 3, checkInWindowMonths: 3 });
    /* 2026-03-01 15:59:59Z is 23:59:59 that day in UTC+8; one second later is the next day there. */
    const created = new Date('2026-03-01T10:00:00Z');
    const user = await createSession(profile(uniqueName('checker')), 'en', '/rees', created);
    const late = new Date('2026-03-01T15:59:59Z');
    const next = new Date('2026-03-01T16:00:00Z');
    expect(checkInDay(late)).toBe('2026-03-01');
    expect(checkInDay(next)).toBe('2026-03-02');

    const first = await Promise.all([checkIn(user.userId, late), checkIn(user.userId, late), checkIn(user.userId, new Date('2026-03-01T01:00:00Z'))]);
    expect(first.filter((result) => result.ok)).toHaveLength(1);
    expect(first.filter((result) => !result.ok).map((result) => (result.ok ? null : result.reason))).toEqual(['done_today', 'done_today']);
    expect((await checkIn(user.userId, next)).ok).toBe(true);
    expect((await checkInStatus(user.userId, next)).state).toBe('done_today');
    /* Days need not be in a row. */
    const third = await checkIn(user.userId, new Date('2026-03-10T03:00:00Z'));
    expect(third).toMatchObject({ ok: true, status: { used: 3, state: 'finished' } });
    expect(await checkIn(user.userId, new Date('2026-03-11T03:00:00Z'))).toMatchObject({ ok: false, reason: 'finished' });
    expect(await entriesOf(user.userId, 'check_in')).toHaveLength(3);
    expect(await balanceOf(db(), user.userId)).toBe(4_500);
    expect(await withdrawable(db(), user.userId)).toBe(0);

    /* Raising the maximum lets them go on; the window still ends three months after sign-up. */
    await configure({ checkInCredits: 1_500, checkInMaxDays: 30, checkInWindowMonths: 3 });
    expect(await checkIn(user.userId, new Date('2026-05-31T15:59:00Z'))).toMatchObject({ ok: true });
    expect(await checkIn(user.userId, new Date('2026-06-01T10:00:00Z'))).toMatchObject({ ok: false, reason: 'expired' });

    /* An amount of 0 turns it off. */
    const fresh = await signUp('checker-off');
    await configure({ checkInCredits: 0 });
    expect(await checkIn(fresh.userId)).toMatchObject({ ok: false, reason: 'off' });
    expect(await db().select().from(schema.checkIn).where(eq(schema.checkIn.userId, fresh.userId))).toHaveLength(0);
    /* Off: the page still shows the check-in, says it is off, and the navigation dot stays down for it. */
    expect((await activities(fresh.userId)).checkIn).toMatchObject({ state: 'off', used: 0 });
    await configure({});
    const page = await activities(fresh.userId);
    expect(page.checkIn).toMatchObject({ state: 'available', credits: 1_500, maxDays: 30 });
    expect((await inviteOverview(admin)).checkIns.count).toBeGreaterThanOrEqual(4);
  });

  it('shows 活动 while an activity is available; raises its dot for a check-in until made that UTC+8 day, and for open tasks only within the check-in window', async () => {
    await configure({});
    const created = new Date('2026-03-01T10:00:00Z');
    const user = await createSession(profile(uniqueName('dotter')), 'en', '/rees', created);
    for (const task of ['first_ree', 'first_post', 'first_helpful'] as const) {
      await db().insert(schema.taskReward).values({ userId: user.userId, task, credits: 1, refId: randomUUID(), createdAt: created });
    }
    const late = new Date('2026-03-01T15:59:59Z');
    const midnight = new Date('2026-03-01T16:00:00Z');
    const shown = { visible: true, dot: true };
    const quiet = { visible: true, dot: false };
    const gone = { visible: false, dot: false };
    /* Every task done: only the check-in counts. After today's check-in the item stays (there is tomorrow) without a dot; the dot is back at midnight UTC+8. */
    expect(await activitiesIndicator(user.userId, late)).toEqual(shown);
    expect(await checkIn(user.userId, late)).toMatchObject({ ok: true });
    expect(await activitiesIndicator(user.userId, late)).toEqual(quiet);
    expect(await activitiesIndicator(user.userId, midnight)).toEqual(shown);
    /* Check-in days used up: nothing left, so no item at all -- invitations, still open, do not keep it. */
    await configure({ checkInMaxDays: 1 });
    expect((await rewardSettings()).invitesEnabled).toBe(true);
    expect(await activitiesIndicator(user.userId, midnight)).toEqual(gone);
    expect((await activities(user.userId, midnight)).state.visible).toBe(false);
    await configure({});
    /* The window ends three months after sign-up: no check-in left and every task paid, so the item goes. */
    const end = new Date('2026-06-01T10:00:00Z');
    expect(await activitiesIndicator(user.userId, new Date(end.getTime() - 1))).toEqual(shown);
    expect(await activitiesIndicator(user.userId, end)).toEqual(gone);

    /* An open task raises it within the window, and stops at the same end, with the configured length. */
    const tasker = await createSession(profile(uniqueName('dot-tasker')), 'en', '/rees', created);
    await checkIn(tasker.userId, new Date('2026-05-31T15:00:00Z'));
    expect(await activitiesIndicator(tasker.userId, new Date('2026-05-31T15:30:00Z'))).toEqual(shown);
    expect(await activitiesIndicator(tasker.userId, end)).toEqual(quiet);
    /* Check-ins off, so only the tasks count: a four-month window keeps them raising it. */
    await configure({ checkInWindowMonths: 4, checkInCredits: 0 });
    expect(await activitiesIndicator(tasker.userId, end)).toEqual(shown);
    expect(await activitiesIndicator(tasker.userId, new Date('2026-07-01T10:00:00Z'))).toEqual(quiet);
    await configure({});

    /* Past the window, the old account still has the page and its unpaid tasks, claimable, without a dot. */
    const old = await activities(tasker.userId, end);
    expect(old).toMatchObject({ state: { visible: true, claimable: true, dot: false }, checkIn: { state: 'expired' } });
    expect(old.tasks.filter((item) => !item.done).map((item) => item.key)).toEqual(['first_ree', 'first_post', 'first_helpful']);
    expect(await activitiesIndicator(tasker.userId, end)).toEqual(quiet);
  });

  it('pays each starter task once, as gift credits that cannot be withdrawn, even under a race', async () => {
    const owner = await signUp('tasker');
    const [ree, second] = await db()
      .insert(schema.ree)
      .values([1, 2].map((index) => ({ ownerId: owner.userId, name: `Task Ree ${index}`, slug: uniqueName('task-ree'), isPublic: true })))
      .returning();

    /* First Ree: publishing two at once pays one reward; unpublishing and publishing again pays nothing more. */
    await Promise.all([publishForTest(owner.userId, ree!.id), publishForTest(owner.userId, second!.id)]);
    await setReePublished(owner.userId, ree!.id, false);
    await publishForTest(owner.userId, ree!.id);
    expect(await entriesOf(owner.userId, 'task_first_ree')).toHaveLength(1);

    /* First post: two private questions at once, one reward; a Ree owner's 试问 is not a post. */
    const asks = await Promise.all([1, 2].map((index) => publishPrivatePost(owner.userId, { question: `Question ${index}?`, reeIds: [ree!.id], fees: { [ree!.id]: 20 }, lang: 'en' })));
    expect(asks.every((ask) => ask.ok)).toBe(true);
    expect(await entriesOf(owner.userId, 'task_first_post')).toHaveLength(1);
    const tester = await signUp('tester');
    expect(await publishPrivatePost(tester.userId, { question: 'Trying my Ree?', reeIds: [ree!.id], fees: { [ree!.id]: 20 }, lang: 'en' }, { source: 'test' })).toMatchObject({ ok: true });
    expect(await entriesOf(tester.userId, 'task_first_post')).toHaveLength(0);

    /* First 有帮助: someone else's post pays once; taking it back and voting again, or voting on another, pays nothing more. */
    const poster = await signUp('poster');
    const [theirs, another, own] = await db()
      .insert(schema.post)
      .values([poster.userId, poster.userId, owner.userId].map((userId, index) => ({ userId, source: 'post' as const, question: `Public ${index}?`, lang: 'en' as const, status: 'published' as const, publishedAt: new Date() })))
      .returning();
    /* Not for marking one's own post. */
    expect(await setPostHelpful(owner.userId, own!.id, true)).toMatchObject({ voted: true, taskReward: 0 });
    expect(await entriesOf(owner.userId, 'task_first_helpful')).toHaveLength(0);
    const votes = await Promise.all([setPostHelpful(owner.userId, theirs!.id, true), setPostHelpful(owner.userId, another!.id, true)]);
    expect(votes.map((vote) => vote!.taskReward).sort()).toEqual([0, 1_000]);
    expect(await setPostHelpful(owner.userId, theirs!.id, false)).toMatchObject({ voted: false, taskReward: 0 });
    expect(await setPostHelpful(owner.userId, theirs!.id, true)).toMatchObject({ voted: true, taskReward: 0 });
    expect(await entriesOf(owner.userId, 'task_first_helpful')).toHaveLength(1);

    /* Comments no longer pay: their task is retired. */
    const author = { id: owner.userId, name: 'Tasker', avatarBlob: null };
    await addReeComment(ree!.id, author, { id: randomUUID(), content: 'First!' });
    expect(await entriesOf(owner.userId, 'task_first_comment')).toHaveLength(0);

    const rewards = await db().select().from(schema.taskReward).where(eq(schema.taskReward.userId, owner.userId));
    expect(rewards.map((row) => [row.task, row.credits]).sort()).toEqual([
      ['first_helpful', 1_000],
      ['first_post', 1_000],
      ['first_ree', 2_500],
    ]);
    const grantIds = (
      await db()
        .select()
        .from(schema.creditEntry)
        .where(and(eq(schema.creditEntry.userId, owner.userId), inArray(schema.creditEntry.reason, ['task_first_ree', 'task_first_post', 'task_first_helpful'])))
    ).map((entry) => entry.allocations[0]!.grantId);
    const grants = await db().select().from(schema.creditGrant).where(inArray(schema.creditGrant.id, grantIds));
    expect(grants.every((grant) => grant.source === 'welcome' && grant.withdrawableAt === null)).toBe(true);
    /* Gift credits pay for questions, but a payout can never draw on them. */
    expect(await balanceOf(db(), owner.userId)).toBe(4_500);
    expect(await withdrawable(db(), owner.userId)).toBe(0);
    await expect(
      db().transaction((tx) => placeHold(tx, { userId: owner.userId, kind: 'payout', amount: 1, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true })),
    ).rejects.toThrow();

    /* A deleted post keeps its reward and does not pay again. */
    await db().delete(schema.post).where(eq(schema.post.userId, owner.userId));
    expect(await publishPrivatePost(owner.userId, { question: 'Once more?', reeIds: [ree!.id], fees: { [ree!.id]: 20 }, lang: 'en' })).toMatchObject({ ok: true });
    expect(await entriesOf(owner.userId, 'task_first_post')).toHaveLength(1);

    /* Every task done, but a check-in is still to be had: the page and the navigation dot say so. */
    const page = await activities(owner.userId);
    expect(page.tasks.every((item) => item.done)).toBe(true);
    expect(page).toMatchObject({ state: { visible: true, claimable: true, dot: true }, checkIn: { state: 'available' } });
    expect(await activitiesIndicator(owner.userId)).toEqual({ visible: true, dot: true });
    /* With check-ins off nothing is left: the page and its item go. */
    await configure({ checkInCredits: 0 });
    expect(await activities(owner.userId)).toMatchObject({ state: { visible: false, claimable: false, dot: false }, checkIn: { state: 'off' } });
    expect(await activitiesIndicator(owner.userId)).toEqual({ visible: false, dot: false });
    /* Turned back on, they come back by themselves. */
    await configure({});
    expect(await activitiesIndicator(owner.userId)).toEqual({ visible: true, dot: true });
  });

  it('reads amounts at the time of the action: 0 pays nothing and leaves the task open for later', async () => {
    await configure({ firstHelpfulCredits: 0, firstPostCredits: 3_333 });
    const user = await signUp('later');
    const [owner] = await db().insert(schema.user).values({ name: 'Owner', email: 'owner@example.test', provider: 'github', providerSubject: uniqueName('owner') }).returning();
    const [ree] = await db().insert(schema.ree).values({ ownerId: owner!.id, name: 'Public Ree', slug: uniqueName('public-ree'), isPublic: true, isPublished: true }).returning();
    const [theirs] = await db().insert(schema.post).values({ userId: owner!.id, source: 'post', question: 'Helpful?', lang: 'en', status: 'published', publishedAt: new Date() }).returning();

    const before = await activities(user.userId);
    expect(before.state).toEqual({ visible: true, claimable: true, dot: true });
    expect(before.tasks.map((item) => item.key)).toEqual(['signup', 'first_ree', 'first_post']);
    expect(before.tasks.find((item) => item.key === 'first_post')).toMatchObject({ done: false, credits: 3_333 });
    expect(invitePanelCopy(await invitePanel(user.userId))).toEqual({ withdrawableNote: true, progress: true, status: null });

    expect(await setPostHelpful(user.userId, theirs!.id, true)).toMatchObject({ taskReward: 0 });
    expect(await entriesOf(user.userId, 'task_first_helpful')).toHaveLength(0);
    await configure({ firstHelpfulCredits: 700, firstPostCredits: 3_333 });
    /* Off then on again: the vote that counts is the next one cast. */
    await setPostHelpful(user.userId, theirs!.id, false);
    expect(await setPostHelpful(user.userId, theirs!.id, true)).toMatchObject({ taskReward: 700 });
    const [paid] = await entriesOf(user.userId, 'task_first_helpful');
    expect(paid).toMatchObject({ delta: 700 });

    expect(await publishPrivatePost(user.userId, { question: 'Does it pay?', reeIds: [ree!.id], fees: { [ree!.id]: 20 }, lang: 'en' })).toMatchObject({ ok: true });
    expect((await entriesOf(user.userId, 'task_first_post'))[0]).toMatchObject({ delta: 3_333 });
    expect(await balanceOf(db(), user.userId)).toBe(700 + 3_333);

    const after = await activities(user.userId);
    expect(after.tasks.filter((item) => item.done).map((item) => item.key)).toEqual(['signup', 'first_post', 'first_helpful']);
    expect(after.state.claimable).toBe(true);
    /* Only the first Ree is left; with its reward and check-ins off, nothing is available: no page, no item. */
    await configure({ firstReeCredits: 0, checkInCredits: 0 });
    expect((await activities(user.userId)).state.visible).toBe(false);
    expect(await activitiesIndicator(user.userId)).toEqual({ visible: false, dot: false });
    /* The first Ree's reward back on: the task is available again, and claimable at once. */
    await configure({ checkInCredits: 0 });
    expect(await activitiesIndicator(user.userId)).toEqual({ visible: true, dot: true });

    const overview = await inviteOverview(admin);
    expect(overview.tasks.find((row) => row.task === 'first_helpful')!.accounts).toBeGreaterThanOrEqual(2);
    await configure({});
  });

  it('keeps the retired tasks as history: a paid first question is the first post done, a paid first comment is not the first 有帮助', async () => {
    await configure({});
    const veteran = await signUp('veteran');
    const [owner] = await db().insert(schema.user).values({ name: 'Owner', email: 'veteran-owner@example.test', provider: 'github', providerSubject: uniqueName('owner') }).returning();
    const [ree] = await db().insert(schema.ree).values({ ownerId: owner!.id, name: 'Old Ree', slug: uniqueName('old-ree'), isPublic: true, isPublished: true }).returning();
    const [theirs] = await db().insert(schema.post).values({ userId: owner!.id, source: 'post', question: 'Still helpful?', lang: 'en', status: 'published', publishedAt: new Date() }).returning();
    /* Paid before v5, as production has them: the row and its ledger entry. */
    for (const [task, credits] of [['first_question', 1_000], ['first_comment', 900]] as const) {
      const refId = randomUUID();
      await db().insert(schema.taskReward).values({ userId: veteran.userId, task, credits, refId });
      await db().transaction((tx) => addGrant(tx, { userId: veteran.userId, source: 'welcome', amount: credits, reason: `task_${task}`, refId }));
    }

    /* The page lists only the current tasks; the first post shows done with what the first question paid. */
    const page = await activities(veteran.userId);
    expect(page.tasks.map((item) => [item.key, item.done, item.credits])).toEqual([
      ['signup', true, null],
      ['first_ree', false, 2_500],
      ['first_post', true, 1_000],
      ['first_helpful', false, 1_000],
    ]);

    /* A new post pays nothing more; a first 有帮助 still pays. */
    expect(await publishPrivatePost(veteran.userId, { question: 'Paid again?', reeIds: [ree!.id], fees: { [ree!.id]: 20 }, lang: 'en' })).toMatchObject({ ok: true });
    expect(await entriesOf(veteran.userId, 'task_first_post')).toHaveLength(0);
    expect(await setPostHelpful(veteran.userId, theirs!.id, true)).toMatchObject({ taskReward: 1_000 });
    expect((await activities(veteran.userId)).tasks.filter((item) => !item.done).map((item) => item.key)).toEqual(['first_ree']);

    /* The old ledger entries keep their labels, and the console still counts them. */
    expect(await entriesOf(veteran.userId, 'task_first_question')).toHaveLength(1);
    expect(messages('zh').billing.reasons.task_first_question).toBe('新手任务 · 第一次提问');
    expect(messages('en').billing.reasons.task_first_comment).toBe('Starter task · first comment');
    const overview = await inviteOverview(admin);
    expect(overview.tasks.find((row) => row.task === 'first_question')!.accounts).toBeGreaterThanOrEqual(1);
    expect(overview.tasks.find((row) => row.task === 'first_comment')!.accounts).toBeGreaterThanOrEqual(1);
  });
});
