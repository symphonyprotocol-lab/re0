/** When the cooldown-ended notice goes out (docs/design/bounties.md §10.2, O15): the rule alone, row by row of the table. */
import { describe, expect, it } from 'vitest';
import { COOLDOWN_NOTICE_WAIT_MS, cooldownNoticeDecision, type CooldownNoticeContext } from '@/lib/domain/bounty';

const NOW = new Date('2026-12-08T02:00:00.000Z');
const HOUR = 3_600_000;

/** A failed run whose 6-hour cooldown ended an hour ago, in a live bounty with places, nothing else in the way. */
function context(over: Partial<Omit<CooldownNoticeContext, 'bounty' | 'run' | 'ree'>> & { bounty?: Partial<CooldownNoticeContext['bounty']>; run?: Partial<CooldownNoticeContext['run']>; ree?: Partial<CooldownNoticeContext['ree']> } = {}): CooldownNoticeContext {
  const { bounty, run, ree, ...rest } = over;
  return {
    bounty: { status: 'live', deadlineAt: new Date(NOW.getTime() + 30 * 24 * HOUR), runCooldownMinutes: 360, maxRunsPerUser: 3, maxWinners: 5, slotsTaken: 1, ...bounty },
    run: { finishedAt: new Date(NOW.getTime() - 7 * HOUR), cooldownOverAt: null, ...run },
    entry: { status: 'entered' },
    ree: { deletedAt: null, moderatedAt: null, readySources: 4, ...ree },
    staff: false,
    banned: false,
    disabled: false,
    passedHere: false,
    runsUsed: 1,
    laterRun: false,
    ...rest,
  };
}

describe('the cooldown notice rule', () => {
  it('sends when the person may really run again', () => {
    expect(cooldownNoticeDecision(context(), NOW)).toBe('send');
  });

  it('is early while the cooldown, at today’s setting, still runs', () => {
    expect(cooldownNoticeDecision(context({ run: { finishedAt: new Date(NOW.getTime() - 5 * HOUR) } }), NOW)).toBe('early');
    /* The admin lengthened it: the run waits for the new end. */
    expect(cooldownNoticeDecision(context({ bounty: { runCooldownMinutes: 600 } }), NOW)).toBe('early');
    /* No cooldown at all is over at once. */
    expect(cooldownNoticeDecision(context({ bounty: { runCooldownMinutes: 0 }, run: { finishedAt: NOW } }), NOW)).toBe('send');
  });

  it('waits while the bounty is paused or has no free place, for 24 hours from when the cooldown was first seen over', () => {
    for (const bounty of [{ status: 'paused' as const }, { status: 'full' as const, slotsTaken: 5 }, { slotsTaken: 5 }]) {
      expect(cooldownNoticeDecision(context({ bounty }), NOW)).toBe('wait');
      expect(cooldownNoticeDecision(context({ bounty, run: { cooldownOverAt: new Date(NOW.getTime() - COOLDOWN_NOTICE_WAIT_MS + 1) } }), NOW)).toBe('wait');
      expect(cooldownNoticeDecision(context({ bounty, run: { cooldownOverAt: new Date(NOW.getTime() - COOLDOWN_NOTICE_WAIT_MS) } }), NOW)).toBe('skip');
    }
    /* Back to live with a place inside the 24 hours: it goes out. */
    expect(cooldownNoticeDecision(context({ run: { cooldownOverAt: new Date(NOW.getTime() - 23 * HOUR) } }), NOW)).toBe('send');
  });

  it('skips for good whatever else stops a run', () => {
    const skips: Parameters<typeof context>[0][] = [
      { passedHere: true },
      { runsUsed: 3 },
      { laterRun: true },
      { entry: null },
      { entry: { status: 'withdrawn' } },
      { entry: { status: 'disqualified' } },
      { entry: { status: 'pending_review' } },
      { ree: { deletedAt: NOW } },
      { ree: { moderatedAt: NOW } },
      { ree: { readySources: 0 } },
      { staff: true },
      { banned: true },
      { disabled: true },
      { bounty: { status: 'ended' } },
      { bounty: { status: 'cancelled' } },
      { bounty: { deadlineAt: new Date(NOW.getTime() - 1) } },
    ];
    for (const over of skips) expect(cooldownNoticeDecision(context(over), NOW), JSON.stringify(over)).toBe('skip');
    /* A reason to skip wins over a cooldown still running. */
    expect(cooldownNoticeDecision(context({ laterRun: true, run: { finishedAt: NOW } }), NOW)).toBe('skip');
  });
});
