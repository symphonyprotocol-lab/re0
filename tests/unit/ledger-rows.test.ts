/** 收支明细's rows (components/billing/entries.tsx), as v47 draws them: the Ree in the title, the kinds of credit as badges. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import type { EntryRow } from '@/lib/services/billing';

vi.mock('next/navigation', () => ({ usePathname: () => '/settings', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { Entries } = await import('@/components/billing/entries');
const t = messages('zh');

const row = (over: Partial<EntryRow>): EntryRow => ({ id: 'e1', reason: 'query_base', delta: 20, note: null, reeId: null, refId: null, sources: [], createdAt: '2026-11-28T04:00:00.000Z', reeName: null, bountyTitle: null, settled: null, ...over });

function render(items: EntryRow[], { locale = 'zh', official = false, bounty = 0 }: { locale?: 'zh' | 'en'; official?: boolean; bounty?: number } = {}) {
  const children = createElement(Entries, { items, total: items.length, page: 1, size: 20, activity: 'all', official, filter: { period: 'all', date: '2026-11-30', q: '' }, summary: { spend: 20, income: 10, purchases: 0, bounty } });
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children }));
}

describe('the ledger rows', () => {
  it('names the Ree after what the row was, once, and keeps a post answer marked as one', () => {
    const html = render([
      row({ id: 'a', reeId: 'r1', reeName: '新加坡雇佣法问答', note: 'post answer · charged 20 of 40', sources: [{ source: 'plan', amount: 20 }] }),
      row({ id: 'b', reason: 'query_fee_earned', delta: 10, reeId: 'r2', reeName: '新加坡个人所得税', note: '新加坡个人所得税', sources: [{ source: 'earned', amount: 10 }] }),
      row({ id: 'c', reason: 'purchase', delta: 100000, sources: [{ source: 'pack', amount: 100000 }] }),
    ]);
    expect(html).toContain(`<b>${t.billing.reasons.query_base} · 新加坡雇佣法问答</b>`);
    /* One line under the title, as on every row: what it was for, then what it charged and gave back. */
    expect(html).toContain(`<small>${t.billing.notes.postAnswer} · 实收 20 · 退回 20</small>`);
    expect(html).toContain(`<b>${t.billing.reasons.query_fee_earned} · 新加坡个人所得税</b>`);
    expect(html.match(/新加坡个人所得税/g)).toHaveLength(1);
    expect(html).toContain(`<b>${t.billing.reasons.purchase}</b>`);
  });

  it('names the bounty on its rows, in the reader’s language, as v47 does', () => {
    const title = { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' };
    const items = [
      row({ id: 'r', reason: 'bounty_reward', delta: 20000, bountyTitle: title, sources: [{ source: 'earned', amount: 20000 }] }),
      row({ id: 'f', reason: 'bounty_run_fee', delta: 0, note: 'charged 200 of 200', bountyTitle: title }),
      row({ id: 'h', reason: 'bounty_run_hold', delta: -200, bountyTitle: title }),
      row({ id: 'c', reason: 'bounty_reward_clawback', delta: -500, bountyTitle: title }),
    ];
    const zh = render(items, { bounty: 20000 });
    expect(zh).toContain('<b>悬赏奖励 · 白垩纪海洋爬行动物</b>');
    expect(zh).toContain('<b>悬赏盲测 · 白垩纪海洋爬行动物</b>');
    expect(zh).toContain('<b>悬赏盲测 · 预扣 · 白垩纪海洋爬行动物</b>');
    expect(zh).toContain('<b>悬赏奖励 · 扣回 · 白垩纪海洋爬行动物</b>');
    expect(zh).toContain(t.billing.reporting.bounty);
    expect(zh).toContain('20,000');
    const en = render(items, { locale: 'en' });
    expect(en).toContain('<b>Bounty reward · Cretaceous marine reptiles</b>');
    expect(en).toContain('<b>Bounty test · Cretaceous marine reptiles</b>');
  });

  it('keeps the reason alone when a bounty row has lost its bounty, and shows no 悬赏奖励 tile to an official account', () => {
    const html = render([row({ reason: 'bounty_run_refund', delta: 200 })], { official: true });
    expect(html).toContain(`<b>${t.billing.reasons.bounty_run_refund}</b>`);
    expect(html).not.toContain(t.billing.reporting.bounty);
    expect(html).not.toContain(t.billing.reporting.income);
  });

  it('shows each kind of credit as a badge, and how much of each only in the tooltip', () => {
    const html = render([row({ delta: -40, reason: 'query_hold', sources: [{ source: 'plan', amount: 30 }, { source: 'welcome', amount: 10 }] })]);
    expect(html).toContain('title="Plan 30 · 赠送 10"');
    expect([...html.matchAll(/<span class="ui-badge is-mute">([^<]*)<\/span>/g)].map((match) => match[1])).toEqual(['Plan', '赠送']);
    expect(html).toContain('−40');
  });

  it('shows a hold whose settlement gave nothing back as the charge it became, on one line', () => {
    const items = [
      row({ id: 'q', reason: 'query_hold', delta: -20, reeId: 'r1', reeName: 'Hakone Travel Guide Assistant', note: 'post answer', sources: [{ source: 'welcome', amount: 20 }], settled: { reason: 'query_base', charged: 20 } }),
      row({ id: 'o', reason: 'query_hold', delta: -20, reeId: 'r2', reeName: 'Kyoto Travel Guide Assistant', note: 'post answer', sources: [{ source: 'welcome', amount: 20 }] }),
      row({ id: 'k', reason: 'knowledge_hold', delta: -5, note: 'Handbook.pdf', settled: { reason: 'knowledge_settle', charged: null } }),
      row({ id: 'p', reason: 'payout_hold', delta: -5000, settled: { reason: 'payout_paid', charged: null } }),
    ];
    const en = render(items, { locale: 'en' });
    expect(en).toContain('<b>Question · Hakone Travel Guide Assistant</b><small>Post answer · Charged 20</small>');
    expect(en).toContain('<b>Question · reserved · Kyoto Travel Guide Assistant</b><small>Post answer</small>');
    /* A topped-up hold spans rows, so none of them claims the whole charge. */
    expect(en).toContain('<b>Knowledge processing</b><small>Handbook.pdf</small>');
    expect(en).toContain('<b>Payout paid</b>');
    expect(en).not.toContain('unused returned');
    expect(render(items)).toContain('<b>提问 · Hakone Travel Guide Assistant</b><small>帖子回答 · 实收 20</small>');
  });

  it('names every folded charge the same way, by what was paid for, in both languages', () => {
    const folded = (reason: EntryRow['reason'], settled: EntryRow['reason']) => row({ id: reason, reason, delta: -5, reeId: 'r', reeName: 'Kyoto', settled: { reason: settled, charged: 5 } });
    const items = [
      folded('synthesis_hold', 'synthesis_settle'),
      folded('post_hold', 'post_settle'),
      folded('verify_hold', 'verify_settle'),
      folded('ai_answer_hold', 'ai_answer_settle'),
      folded('knowledge_hold', 'knowledge_settle'),
      folded('self_test_hold', 'self_test_fee'),
      folded('query_fee_paid', 'query_fee_paid'),
      folded('video_export', 'video_export'),
    ];
    const titles = (html: string) => [...html.matchAll(/<b>([^<]*) · Kyoto<\/b><small>([^<]*)<\/small>/g)].map((match) => `${match[1]} | ${match[2]}`);
    expect(titles(render(items, { locale: 'en' }))).toEqual([
      'Round-table synthesis | Charged 5',
      'Public post | Charged 5',
      'Citation check | Charged 5',
      'AI general answer | Charged 5',
      'Knowledge processing | Charged 5',
      'Pre-publish self-test | Charged 5',
      'Query fee | Charged 5',
      'Video export | Charged 5',
    ]);
    expect(titles(render(items))).toEqual(['圆桌综合', '公开帖子', '核对引用', 'AI 通用回答', '知识处理', '发布自测', '查询费', '视频导出'].map((title) => `${title} | 实收 5`));
  });
});

