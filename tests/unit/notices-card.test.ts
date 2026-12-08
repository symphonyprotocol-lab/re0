/** /notifications: one heading, 全部标为已读, the filter that stays in the address, and every kind's own words and links. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

vi.mock('next/navigation', () => ({ usePathname: () => '/notifications', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { NoticesTab } = await import('@/components/settings/notices-tab');
const { AccountPage } = await import('@/components/account/parts');
const t = messages('zh');
const NOW = Date.parse('2026-11-25T00:00:00.000Z');

const render = (props: Parameters<typeof NoticesTab>[0], locale: 'zh' | 'en' = 'zh') =>
  renderToStaticMarkup(
    createElement(I18nProvider, { locale, t: messages(locale), children: createElement(AccountPage, { title: messages(locale).common.nav.notifications, children: createElement(NoticesTab, props) }) }),
  );
const notice = (id: string, kind: string, readAt: string | null = null, params = {}) => ({ id, kind, text: '', params, refId: null, readAt, createdAt: '2026-11-24T08:00:00.000Z' });

describe('the notices card', () => {
  it('says 通知 once, as the page’s heading, and has nothing to mark when everything is read', () => {
    const html = render({ items: [], total: 0, page: 1, size: 20, unread: 0, now: NOW });
    expect(html.match(/<h1[^>]*>[^<]*<\/h1>/g)).toEqual(['<h1 class="ui-h1">通知</h1>']);
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>(?:<svg.*?</svg>)?${t.notices.markAll}</button>`));
    expect(html).toContain(t.notices.empty);
    expect(html).toContain(t.notices.emptyBody);
  });

  it('marks the unread ones in words too, and can mark them all', () => {
    const html = render({ items: [notice('a', 'chats_removal'), notice('b', 'chats_removal', '2026-11-25T00:00:00.000Z')], total: 2, page: 1, size: 20, unread: 1, now: NOW });
    expect(html.match(/<li class="is-new">/g)).toHaveLength(1);
    expect(html.match(new RegExp(`>${t.notices.unread} <`, 'g'))).toHaveLength(1);
    expect(html).not.toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>(?:<svg.*?</svg>)?${t.notices.markAll}</button>`));
  });

  it('keeps the filter on every page of it; an empty one says so, as v48 draws it, with the chips to switch', () => {
    const html = render({ items: [notice('a', 'payout')], total: 45, page: 2, size: 20, unread: 0, group: 'money', now: NOW });
    expect(html).toMatch(/<a aria-current="page"[^>]*href="\/notifications\?type=money"/);
    /* ListPager's steps: links that keep the type. */
    const steps = Object.fromEntries([...html.matchAll(/<a [^>]*>/g)].map(([tag]) => [/aria-label="([^"]*)"/.exec(tag)?.[1], /href="([^"]*)"/.exec(tag)?.[1]]));
    expect([steps[t.common.pager.previous], steps[t.common.pager.next]]).toEqual(['/notifications?type=money', '/notifications?type=money&amp;page=3']);
    expect(html).toContain('第 21–40 项，共 45 项');
    const none = render({ items: [], total: 0, page: 1, size: 20, unread: 0, group: 'posts', now: NOW });
    expect(none).toContain(t.account.notices.emptyGroup);
    expect(none).not.toContain(t.notices.empty);
    expect(none).toContain(t.account.notices.emptyGroupBody);
    expect(none).toMatch(/href="\/notifications"[^>]*>/);
  });

  it('tells an owner visitors could not ask, with links to top up and to the Ree\'s visitor-ask settings', () => {
    const reeId = '00000000-0000-4000-8000-0000000000b1';
    const item = { id: '00000000-0000-4000-8000-0000000000f1', kind: 'visitor_ask_paused', text: '', params: { ree: '退款顾问', reeId, fee: 20 }, refId: reeId, readAt: null, createdAt: '2026-11-24T08:00:00.000Z' };
    for (const locale of ['zh', 'en'] as const) {
      const m = messages(locale);
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t: m, children: createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 1, now: NOW }) }));
      expect(html).toContain(locale === 'zh' ? '今天有访客没能在分享页向你的 Ree「退款顾问」免登录提问：你的余额不够支付一个回答 20 credits 的基本使用费。' : 'Visitors could not ask your Ree “退款顾问” on its share page today: your balance cannot cover the 20-credit base fee of one answer.');
      expect(html).toMatch(new RegExp(`href="[^"]*/settings\\?tab=balance"[^>]*>${m.notices.open.topUp}`));
      expect(html).toMatch(new RegExp(`href="[^"]*/rees/${reeId}/settings#visitor-asks"[^>]*>${m.notices.open.visitorAsks}`));
    }
  });

  it('says a bounty reward arrived, and why a pass was not approved, in each reason, with a link to the bounty', () => {
    const bounty = '00000000-0000-4000-8000-0000000000c1';
    const head = { bounty, titleZh: '白垩纪海洋爬行动物', titleEn: 'Cretaceous marine reptiles', ree: '海洋笔记' };
    const at = '2026-11-24T08:00:00.000Z';
    const awarded = { id: '00000000-0000-4000-8000-0000000000f2', kind: 'bounty_awarded', text: '', params: { ...head, reward: 20000, minimum: 5000 }, refId: null, readAt: null, createdAt: at };
    const rejected = (reason: string, text = '') => ({ id: crypto.randomUUID(), kind: 'bounty_rejected', text, params: { ...head, reason }, refId: null, readAt: null, createdAt: at });
    const reasons = ['more_lapsed', 'not_public', 'ree_deleted', 'account_disabled', 'banned'] as const;
    for (const locale of ['zh', 'en'] as const) {
      const m = messages(locale);
      const items = [awarded, rejected('review', '来源是一份答题卡。'), ...reasons.map((reason) => rejected(reason))];
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t: m, children: createElement(NoticesTab, { items, total: items.length, page: 1, size: 20, unread: 0, now: NOW }) }));
      expect(html).toContain(locale === 'zh' ? '悬赏「白垩纪海洋爬行动物」的奖励 20,000 credits 已到账，可以提现。累计达到 5,000 credits' : 'The 20,000 credits for “Cretaceous marine reptiles” are in your balance and withdrawable. You can request a payout once you have 5,000 credits');
      expect(html).toContain(locale === 'zh' ? '「海洋笔记」没有通过悬赏「白垩纪海洋爬行动物」的审核：来源是一份答题卡。你可以' : '“海洋笔记” was not approved for “Cretaceous marine reptiles”: 来源是一份答题卡. You can');
      for (const reason of reasons) expect(html).toContain(m.notices.lines.bountyRejectedWhy[reason]);
      expect(html.match(new RegExp(`href="[^"]*/bounties/${bounty}"[^>]*>${m.notices.open.bounty}`, 'g'))).toHaveLength(items.length);
      expect(html).not.toContain(m.notices.lines.other);
    }
  });
});
