/** The figures on `/rees` (lib/services/my-rees.ts) count as the statistics pages do: the same weeks, months, sources and income. */
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { myReeFigures } from '@/lib/services/my-rees';
import { reeStatistics, statisticsQuery } from '@/lib/services/statistics';

const suite = TEST_DATABASE_URL ? describe : describe.skip;

/* A Thursday. In UTC+8 the week began on Monday 30 November and the month on Tuesday 1 December. */
const now = new Date('2026-12-03T04:00:00Z');
const beforeWeek = new Date('2026-11-29T15:59:59Z');
const weekStart = new Date('2026-11-29T16:00:00Z');
const beforeMonth = new Date('2026-11-30T15:59:59Z');
const monthStart = new Date('2026-11-30T16:00:00Z');

suite('the figures on 我的 Ree', () => {
  it('match each Ree’s own statistics, and leave out deleted Rees and other people’s', async () => {
    const conn = db();
    const [owner, other] = await conn.insert(schema.user).values(['owner', 'other'].map((name) => ({
      name,
      email: `${name}@example.test`,
      provider: 'github' as const,
      providerSubject: uniqueName(name),
    }))).returning({ id: schema.user.id });
    const [first, second, deleted, foreign] = await conn.insert(schema.ree).values([
      { ownerId: owner!.id, name: 'First' },
      { ownerId: owner!.id, name: 'Second' },
      { ownerId: owner!.id, name: 'Deleted', deletedAt: now },
      { ownerId: other!.id, name: 'Someone else’s' },
    ].map((ree) => ({ ...ree, slug: uniqueName('my-rees') }))).returning({ id: schema.ree.id });
    const ids = [first!.id, second!.id, deleted!.id, foreign!.id];
    const users = [owner!.id, other!.id];
    try {
      const source = (status: 'pending' | 'processing' | 'ready' | 'failed', more = {}) => ({ reeId: first!.id, kind: 'text' as const, title: status, originalTitle: status, status, ...more });
      await conn.insert(schema.knowledge).values([
        source('ready'),
        source('pending'),
        source('processing'),
        source('failed'),
        /* Paused and trashed ones are neither failed nor processing. */
        source('failed', { enabled: false }),
        source('failed', { deletedAt: now }),
      ]);
      const answered = crypto.randomUUID();
      const entry = (reeId: string, reason: 'query_base' | 'query_fee_earned', createdAt: Date, delta: number, refId: string = crypto.randomUUID()) => ({ userId: owner!.id, reeId, reason, createdAt, delta, refId });
      await conn.insert(schema.creditEntry).values([
        entry(first!.id, 'query_base', beforeWeek, -20),
        entry(first!.id, 'query_base', weekStart, -20),
        /* Two entries of one answer count once. */
        entry(first!.id, 'query_base', monthStart, -15, answered),
        entry(first!.id, 'query_base', monthStart, -5, answered),
        entry(first!.id, 'query_fee_earned', beforeMonth, 100),
        entry(first!.id, 'query_fee_earned', monthStart, 7),
        entry(second!.id, 'query_fee_earned', monthStart, 5),
        entry(deleted!.id, 'query_base', monthStart, -20),
        entry(deleted!.id, 'query_fee_earned', monthStart, 1_000),
        entry(foreign!.id, 'query_base', monthStart, -20),
      ]);
      await conn.insert(schema.anonymousAnswer).values([
        { reeId: second!.id, createdAt: weekStart },
        { reeId: second!.id, createdAt: beforeWeek },
      ]);

      const figures = await myReeFigures(owner!.id, { withIncome: true }, now);
      expect(figures).toEqual({
        weekAnswers: 3,
        monthIncome: 12,
        rees: {
          [first!.id]: { processing: 2, failed: 1, weekAnswers: 2, monthIncome: 7 },
          [second!.id]: { processing: 0, failed: 0, weekAnswers: 1, monthIncome: 5 },
        },
      });

      /* The same numbers a Ree's statistics give for this week and this month. */
      for (const id of [first!.id, second!.id]) {
        const week = await reeStatistics(id, statisticsQuery({ period: 'week' }, now), { withIncome: true });
        const month = await reeStatistics(id, statisticsQuery({ period: 'month' }, now), { withIncome: true });
        const ree = figures.rees[id]!;
        expect({ answers: ree.weekAnswers, income: ree.monthIncome }).toEqual({ answers: week.answers, income: month.income });
        expect({ processing: ree.processing, failed: ree.failed }).toEqual({ processing: week.sources.processing, failed: week.sources.failed });
      }

      /* An official owner's income is only in the console. */
      const official = await myReeFigures(owner!.id, { withIncome: false }, now);
      expect(official.monthIncome).toBeNull();
      expect(Object.values(official.rees).map((ree) => ree.monthIncome)).toEqual([null, null]);
      expect(official.weekAnswers).toBe(3);
    } finally {
      await conn.delete(schema.anonymousAnswer).where(inArray(schema.anonymousAnswer.reeId, ids));
      await conn.delete(schema.creditEntry).where(inArray(schema.creditEntry.userId, users));
      await conn.delete(schema.knowledge).where(inArray(schema.knowledge.reeId, ids));
      await conn.delete(schema.ree).where(inArray(schema.ree.id, ids));
      await conn.delete(schema.user).where(inArray(schema.user.id, users));
    }
  });

  it('are empty for an account with no Rees', async () => {
    expect(await myReeFigures(crypto.randomUUID(), { withIncome: true }, now)).toEqual({ weekAnswers: 0, monthIncome: 0, rees: {} });
    expect(await myReeFigures(crypto.randomUUID(), { withIncome: false }, now)).toEqual({ weekAnswers: 0, monthIncome: null, rees: {} });
  });
});
