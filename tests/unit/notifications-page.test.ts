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
  listNoticesIn.mockImplementation(async (_user: string, _group: string, page: number, size: number) => ({
    items: [{ id: 'n1', userId: 'reader', kind: 'chats_removal', text: '', params: {}, refId: null, readAt: new Date('2026-11-25T00:00:00Z'), createdAt: new Date('2026-11-24T00:00:00Z') }],
    total: 45,
    page,
    size,
    unread: 0,
  }));
});

describe('the notifications page', () => {
  it('asks for the type and page in its address, and shows them', async () => {
    const html = await open({ type: 'money', page: '2' });
    expect(listNoticesIn.mock.calls).toEqual([['reader', 'money', 2, 20]]);
    expect(html.match(/<h1[^>]*>[^<]*<\/h1>/g)).toEqual([`<h1 class="ui-h1">${t.common.nav.notifications}</h1>`]);
    const chosen = [...html.matchAll(/<a aria-current="page"[^>]*href="([^"]*)"[^>]*>([^<]*)/g)].map((match) => [match[1], match[2]]);
    expect(chosen).toEqual([['/notifications?type=money', t.account.notices.groups.money]]);
    expect(html).toContain('第 21–40 项，共 45 项');
    /* The pages are links that keep the type; 每页 offers 20 and 50. */
    expect(html).toContain('href="/notifications?type=money&amp;page=3"');
    expect([...html.matchAll(/<option value="(\d+)"/g)].map((match) => match[1])).toEqual(['20', '50']);
  });

  it('asks for 50 a page when the address says so, and 20 for any other size', async () => {
    const html = await open({ page: '1', size: '50' });
    expect(html).toContain('第 1–45 项，共 45 项');
    for (const size of ['10', '100', '50.5', 'x']) await open({ size });
    expect(listNoticesIn.mock.calls.map((call) => call[3])).toEqual([50, 20, 20, 20, 20]);
  });

  it.each(['1.5', '1.01', '0', '-2', 'x', '', 'Infinity'])('opens the first page for ?page=%s', async (page) => {
    await open({ page });
    expect(listNoticesIn.mock.calls).toEqual([['reader', 'all', 1, 20]]);
  });
});
