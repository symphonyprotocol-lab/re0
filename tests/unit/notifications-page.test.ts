/** /notifications, the page itself: what its address asks the database for, and what it then shows. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

const listNoticesIn = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => '/notifications', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => ({ id: 'reader' }) }));
vi.mock('@/lib/services/kyc', () => ({ kycOverview: async () => ({ open: false, state: 'none', official: false, record: null }) }));
vi.mock('@/lib/services/notices', () => ({ listNoticesIn }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all('zh'), locale: 'zh' }) };
});

const { default: NotificationsPage } = await import('@/app/(product)/(workspace)/notifications/page');
const t = messages('zh');

async function open(query: Record<string, string>) {
  const children = await NotificationsPage({ searchParams: Promise.resolve(query) });
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children }));
}

beforeEach(() => {
  listNoticesIn.mockReset();
  listNoticesIn.mockImplementation(async (_user: string, _group: string, page: number) => ({
    items: [{ id: 'n1', userId: 'reader', kind: 'chats_removal', text: '', params: {}, refId: null, readAt: new Date('2026-11-25T00:00:00Z'), createdAt: new Date('2026-11-24T00:00:00Z') }],
    total: 45,
    page,
    size: 20,
    unread: 0,
  }));
});

describe('the notifications page', () => {
  it('asks for the type and page in its address, and shows them', async () => {
    const html = await open({ type: 'money', page: '2' });
    expect(listNoticesIn.mock.calls).toEqual([['reader', 'money', 2]]);
    expect(html.match(/<h1[^>]*>[^<]*<\/h1>/g)).toEqual([`<h1 class="ui-h1">${t.common.nav.notifications}</h1>`]);
    const chosen = [...html.matchAll(/<a aria-current="page"[^>]*href="([^"]*)"[^>]*>([^<]*)/g)].map((match) => [match[1], match[2]]);
    expect(chosen).toEqual([['/notifications?type=money', t.account.notices.groups.money]]);
    expect(html).toContain('第 21–40 项，共 45 项');
  });

  it.each(['1.5', '1.01', '0', '-2', 'x', '', 'Infinity'])('opens the first page for ?page=%s', async (page) => {
    await open({ page });
    expect(listNoticesIn.mock.calls).toEqual([['reader', 'all', 1]]);
  });
});
