/** The bounty notices phase 6 words (docs/design/bounties.md §10.1): runs passed, failed and errored, appeals decided, cooldowns over, and a winner's takedown. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

vi.mock('next/navigation', () => ({ usePathname: () => '/notifications', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { NoticesTab } = await import('@/components/settings/notices-tab');

/* 2026-12-08 10:00 in UTC+8. */
const NOW = Date.parse('2026-12-08T02:00:00.000Z');
const bounty = '00000000-0000-4000-8000-0000000000c1';
const reeId = '00000000-0000-4000-8000-0000000000b1';
const head = { bounty, titleZh: '白垩纪海洋爬行动物', titleEn: 'Cretaceous marine reptiles' };

const item = (kind: string, params: Record<string, string | number | null>, text = '') => ({ id: crypto.randomUUID(), kind, text, params, refId: null, readAt: null, createdAt: '2026-12-08T01:00:00.000Z' });

function render(items: ReturnType<typeof item>[], locale: 'zh' | 'en') {
  const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(NoticesTab, { items, total: items.length, page: 1, size: 20, unread: 0, now: NOW }) }));
  /* Quotes as text, so the lines can be compared as written. */
  return html.replaceAll('&quot;', '"').replaceAll('&#x27;', "'");
}

describe('the bounty notices', () => {
  it('says a run passed: review within 7 days, or make it public by the date first', () => {
    const items = [item('bounty_run_passed', { ...head, ree: '海洋笔记', score: 100, passed: 8, total: 8, public: 1, until: null }), item('bounty_run_passed', { ...head, ree: '海洋笔记', score: 100, passed: 8, total: 8, public: 0, until: '2026-12-15T02:00:00.000Z' })];
    const zh = render(items, 'zh');
    expect(zh).toContain('「海洋笔记」通过了悬赏「白垩纪海洋爬行动物」的盲测，我们会在 7 天内审核。');
    expect(zh).toContain('「海洋笔记」通过了悬赏「白垩纪海洋爬行动物」的盲测。请在 12 月 15 日 前公开并发布它，之后我们会在 7 天内审核；到期没有公开并发布，会自动驳回并放回名额。');
    const en = render(items, 'en');
    expect(en).toContain('“海洋笔记” passed the blind test for “Cretaceous marine reptiles”. We will review it within 7 days.');
    expect(en).toContain('Make it public and publish it by 15 Dec, and we will then review it within 7 days. Otherwise it is rejected automatically and its slot is released.');
    expect(zh.match(new RegExp(`href="[^"]*/bounties/${bounty}"`, 'g'))).toHaveLength(2);
  });

  it('says a run failed: with runs left and when the next can start, or with none left', () => {
    const left = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 81, passed: 6, total: 8, left: 2, after: '2026-12-08T13:11:00.000Z' });
    const later = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 81, passed: 6, total: 8, left: 1, after: '2026-12-09T00:30:00.000Z' });
    const none = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 64, passed: 7, total: 10, left: 0, after: null });
    const zh = render([left, later, none], 'zh');
    expect(zh).toContain('「海洋笔记」没有通过悬赏「白垩纪海洋爬行动物」的盲测：81 分，通过 6 / 8 题。还能再跑 2 次，21:11 之后可以再跑。');
    expect(zh).toContain('还能再跑 1 次，12 月 9 日 08:30 之后可以再跑。');
    expect(zh).toContain('「海洋笔记」没有通过悬赏「白垩纪海洋爬行动物」的盲测：64 分，通过 7 / 10 题。你在这个悬赏里的次数已经用完。');
    const en = render([left, none], 'en');
    expect(en).toContain('“海洋笔记” did not pass the blind test for “Cretaceous marine reptiles”: 81 points, 6 of 8 questions passed. You have 2 runs left; you can run again after 21:11.');
    expect(en).toContain('64 points, 7 of 10 questions passed. You have no runs left for this bounty.');
  });

  it('says a run that broke on re0 was refunded and does not count', () => {
    const items = [item('bounty_run_error', { ...head, fee: 200 })];
    expect(render(items, 'zh')).toContain('盲测因为 re0 的故障没能跑完，200 credits 已退回，不计次数。');
    expect(render(items, 'en')).toContain('The run could not finish because of a problem on re0. Your 200 credits have been refunded and the run does not count.');
  });

  it('says how an appeal was decided, each outcome, with the admin’s note after it', () => {
    const outcomes = ['upheld', 'passed', 'partial', 'overturned'] as const;
    const items = outcomes.map((outcome) => item('bounty_appeal_decided', { ...head, ree: '海洋笔记', outcome }, '核对后，那 9 条笔记都标了论文出处。'));
    for (const locale of ['zh', 'en'] as const) {
      const m = messages(locale).notices.lines;
      const html = render(items, locale);
      for (const outcome of outcomes) expect(html).toContain(m.bountyAppealDecided.replace('{bounty}', locale === 'zh' ? '白垩纪海洋爬行动物' : 'Cretaceous marine reptiles').replace('{outcome}', m.bountyAppealOutcome[outcome]));
      expect(html.match(/核对后，那 9 条笔记都标了论文出处。/g)).toHaveLength(4);
    }
    /* v47: the note reads on in the line itself. */
    expect(render(items.slice(3), 'zh')).toContain('你对「白垩纪海洋爬行动物」的申诉已处理：撤销驳回。核对后，那 9 条笔记都标了论文出处。');
    expect(render(items.slice(3), 'en')).toContain('has been decided: The rejection was overturned. 核对后');
  });

  it('says “1 run left” in English for one, as in Chinese', () => {
    const later = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 81, passed: 6, total: 8, left: 1, after: '2026-12-08T13:11:00.000Z' });
    const now = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 81, passed: 6, total: 8, left: 1, after: null });
    const en = render([later, now], 'en');
    expect(en).toContain('6 of 8 questions passed. You have 1 run left; you can run again after 21:11.');
    expect(en).toContain('6 of 8 questions passed. You have 1 run left.');
    expect(en).not.toContain('1 runs');
    expect(render([later], 'zh')).toContain('还能再跑 1 次，21:11 之后可以再跑。');
  });

  it('links as v47: 看悬赏, 再试一次 while runs are left, 去悬赏 after a cooldown; tinted amber like the 悬赏 group', () => {
    const passed = item('bounty_run_passed', { ...head, ree: '海洋笔记', public: 1, until: null });
    const failed = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 81, passed: 6, total: 8, left: 2, after: null });
    const last = item('bounty_run_failed', { ...head, ree: '海洋笔记', score: 64, passed: 7, total: 10, left: 0, after: null });
    const cooldown = item('bounty_cooldown_over', { ...head, ree: '海洋笔记', left: 2, fee: 200 });
    const zh = render([passed, failed, last, cooldown], 'zh');
    const links = [...zh.matchAll(/<a [^>]*class="[^"]*\bui-link"[^>]*>([^<]+)</g)].map((match) => match[1]);
    expect(links).toEqual(['看悬赏', '再试一次', '看悬赏', '去悬赏']);
    expect(zh.match(/acct-row-icon is-warn/g)).toHaveLength(4);
    expect(render([passed, failed, last, cooldown], 'en')).toContain('>Try again<');
  });

  it('sends a winner’s takedown to the balance and the bounty terms, under 悬赏; another takedown keeps its Ree link and stays grey', () => {
    const taken = item('takedown', { ree: '海洋笔记', reeId, ...head, bountyClawback: 15000, paidOut: 5000, payoutRejected: 0 }, '知识是抄来的。');
    const other = item('takedown', { ree: '海洋笔记', reeId, ...head, bountyClawback: null }, '内容过时。');
    const zh = render([taken], 'zh');
    expect(zh).toMatch(/href="[^"]*\/settings\?tab=balance"[^>]*>查看余额</);
    expect(zh).toMatch(/href="[^"]*\/legal\/bounties"[^>]*>悬赏条款</);
    expect(zh).toContain('acct-row-icon is-warn');
    const plain = render([other], 'zh');
    expect(plain).toMatch(new RegExp(`href="[^"]*/rees/${reeId}/settings"`));
    expect(plain).not.toContain('is-warn');
  });

  it('says the cooldown is over, with the runs left and the fee', () => {
    const items = [item('bounty_cooldown_over', { ...head, ree: '海洋笔记', left: 2, fee: 200 })];
    expect(render(items, 'zh')).toContain('悬赏「白垩纪海洋爬行动物」的冷却时间到了，「海洋笔记」可以再跑一次盲测。还剩 2 次，每次 200 credits。开始时要有空余名额。');
    expect(render(items, 'en')).toContain('The cooldown for “Cretaceous marine reptiles” is over, so “海洋笔记” can take the blind test again. Runs left: 2. Each run costs 200 credits. A slot must be free when you start.');
  });

  it('says what a violation takedown took back from a reward, a payout it rejected, or that nothing was left; another takedown stays as it was', () => {
    const takedown = (extra: Record<string, string | number | null>) => item('takedown', { ree: '海洋笔记', reeId, ...head, ...extra }, '知识是抄来的。');
    const taken = takedown({ bountyClawback: 15000, paidOut: 5000, payoutRejected: 1 });
    const nothing = takedown({ bountyClawback: 0, paidOut: 20000, payoutRejected: 0 });
    const other = item('takedown', { ree: '海洋笔记', reeId, ...head, bountyClawback: null }, '内容过时。');
    const zh = render([taken, nothing, other], 'zh');
    expect(zh).toContain('你的 Ree「海洋笔记」因违规被管理员下架：知识是抄来的。悬赏「白垩纪海洋爬行动物」的奖励中，还没提现的 15,000 credits 已扣回。你的账号以后不能再参加悬赏，解除前也不能申请提现。你的提现申请中，还在等审核的已被拒绝，用到这笔奖励的已批准申请不再打款；冻结的 credits 先退回余额，再扣回这笔奖励还没提现的部分。');
    expect(zh).toContain('你的 Ree「海洋笔记」因违规被管理员下架：知识是抄来的。悬赏「白垩纪海洋爬行动物」的奖励没有可扣回的部分。你的账号以后不能再参加悬赏，解除前也不能申请提现。');
    expect(zh).toContain(messages('zh').notices.lines.takedown.replace('{ree}', '海洋笔记'));
    expect(zh).toContain('内容过时。');
    const en = render([taken], 'en');
    expect(en).toContain('“海洋笔记” was taken down for a violation: 知识是抄来的. 15,000 credits of your “Cretaceous marine reptiles” reward that had not been withdrawn were taken back. Your account can no longer enter bounties, and can’t request a payout until that is lifted. Of your payout requests, those still waiting for review were rejected, and an approved one drawing on this reward won’t be paid.');
  });

  it('says a pending payout was rejected by a bounty ban, and an approved one drawing on the reward taken back was not paid', () => {
    const banned = (status: string) => item('payout', { status, credits: 50_000, bountyBanned: 1 }, '知识是抄来的。');
    const zh = render([banned('rejected'), banned('failed')], 'zh');
    expect(zh).toContain('你的 $5.00 提现申请已被拒绝：账号被禁止参加悬赏，解除前不能提现。冻结的 credits 已退回余额。');
    expect(zh).toContain('你的 $5.00 提现没有打款：它用到了被收回的悬赏奖励。冻结的 credits 先退回余额，再扣回这笔奖励还没提现的部分；账号解除封禁前不能提现。');
    expect(render([item('payout', { status: 'failed', credits: 50_000 }, '账户受限。')], 'zh')).toContain('你的 $5.00 提现打款失败，冻结的 credits 已退回。');
    expect(render([banned('rejected')], 'en')).toContain('Your $5.00 payout was rejected: your account is barred from bounties and can’t withdraw until that is lifted.');
    expect(render([item('payout', { status: 'rejected', credits: 50_000 }, '资料不符。')], 'zh')).toContain('你的 $5.00 提现申请已驳回，冻结的 credits 已退回。');
  });

  it('says a payout failed by hand that drew on a reward taken back had that part taken back again', () => {
    const failed = item('payout', { status: 'failed', credits: 50_000, rewardClawedBack: 1 }, '奖励已收回。');
    const zh = render([failed], 'zh');
    expect(zh).toContain('你的 $5.00 提现打款失败：它用到了已被收回的悬赏奖励。冻结的 credits 已退回余额，其中这笔奖励的部分已再次扣回。');
    expect(zh).not.toContain('你的 $5.00 提现打款失败，冻结的 credits 已退回。');
    expect(render([failed], 'en')).toContain('Your $5.00 payout could not be paid: it drew on a bounty reward that had been taken back. The held credits went back to your balance, and that reward’s part of them was taken back again.');
  });
});
