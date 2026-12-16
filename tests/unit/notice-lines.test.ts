/** One notice in words, for the user's notices and the console's user page alike. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { describeNotice, type NoticeItem } from '@/components/settings/notice-lines';
import { UserNotices } from '@/components/admin/user-notices';
import type { NoticeRow } from '@/lib/services/notices';

const AT = '2026-12-01T02:00:00.000Z';
const NOW = Date.parse(AT) + 3_600_000;
const role = (from: string, to: string): NoticeItem => ({ id: 'n1', kind: 'role', text: '', params: { from, to }, refId: null, readAt: null, createdAt: AT });

describe('a role change notice', () => {
  it('names both roles when the site has them', () => {
    expect(describeNotice(messages('zh'), 'zh', role('normal', 'verified'), false, NOW).line).toBe('你的账号角色已由「普通」变更为「认证」。');
  });

  it('says only that something changed when a role is one the site no longer has', () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      const line = describeNotice(t, locale, role('normal', 'creator'), false, NOW).line;
      expect(line).toBe(t.notices.lines.other);
      expect(line).not.toContain('creator');
    }
  });

  it('reads the same on the console’s user page', () => {
    const row = { id: 'n1', userId: 'u1', kind: 'role', text: '', params: { from: 'normal', to: 'creator' }, refId: null, readAt: null, createdAt: new Date(AT) } as unknown as NoticeRow;
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t, children: createElement(UserNotices, { t, locale, items: [row], total: 1 }) }));
      expect(html).toContain(t.notices.lines.other);
      expect(html).not.toContain('creator');
    }
  });
});

describe('an identity notice for a submission no one reviewed in 30 days', () => {
  const expired: NoticeItem = { id: 'n2', kind: 'kyc', text: '', params: { decision: 'rejected', expired: 1 }, refId: 'k1', readAt: null, createdAt: AT };

  it('says so to the user, not that their details need fixing', () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      expect(describeNotice(t, locale, expired, false, NOW).line).toBe(t.payouts.notices.expired);
    }
  });

  it('reads the same on the console’s user page', () => {
    const row = { ...expired, userId: 'u1', createdAt: new Date(AT) } as unknown as NoticeRow;
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, t, children: createElement(UserNotices, { t, locale, items: [row], total: 1 }) }));
      expect(html).toContain(t.payouts.notices.expired);
      expect(html).not.toContain(t.payouts.notices.rejected);
    }
  });
});
