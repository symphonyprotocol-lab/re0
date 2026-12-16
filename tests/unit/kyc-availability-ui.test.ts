/** What users and the console see while identity submissions are closed: no form or file picker, the notice, and who may open. */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { submissionClosed, type KycState } from '@/lib/domain/kyc';

vi.mock('next/navigation', () => ({ usePathname: () => '/settings/identity', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/shell/navigation-provider', async (original) => ({
  ...(await original<typeof import('@/components/shell/navigation-provider')>()),
  useNavigationRouter: () => ({ refresh: () => {} }),
}));
const account = vi.hoisted(() => ({ open: false, state: 'none' as string, usdt: null as string | null }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all('en'), locale: 'en' }) };
});
vi.mock('@/lib/services/kyc', () => ({
  kycOverview: async () => ({ ...account, official: false, record: account.state === 'none' ? null : { ...record, createdAt: new Date(record.createdAt) } }),
}));
vi.mock('@/lib/services/payouts', () => ({
  payoutOverview: async () => ({
    stage: account.state === 'verified' || account.usdt ? 'eligible' : account.state === 'pending' ? 'identity_pending' : 'wallet',
    stages: { paypal: account.state === 'verified' ? 'eligible' : account.state === 'pending' ? 'identity_pending' : 'identity_required', usdt: account.usdt ? 'eligible' : 'wallet' },
    kyc: account.state,
    official: false,
    paypalEmail: account.state === 'verified' ? 'payee@example.test' : null,
    paypalHoldUntil: null,
    usdtAddress: account.usdt,
    usdtHoldUntil: null,
    withdrawable: 600_000,
    minimum: 500_000,
    minimumOverride: false,
    maturing: 0,
    nextMaturesAt: null,
    nextMaturing: 0,
    locked: 0,
    open: null,
    history: [],
  }),
}));
vi.mock('@/components/ui/toast', () => ({ useToast: () => () => {} }));

const { IdentityForm } = await import('@/components/payouts/identity-form');
const { PayoutCard, payoutTone } = await import('@/components/payouts/payout-card');
const { maskEmail } = await import('@/lib/domain/payout-destination');
const { NoticesTab } = await import('@/components/settings/notices-tab');
const { KycAvailabilityCard } = await import('@/components/admin/kyc-availability-card');

const STATES: KycState[] = ['none', 'pending', 'verified', 'rejected', 'reset'];
const record = {
  legalName: 'Test Person',
  country: 'Testland',
  documentKind: 'passport' as const,
  documentLast4: '0000',
  documentExpires: '2030-01-01',
  taxForm: 'W-8BEN' as const,
  declared: true,
  reason: 'Photo is unclear',
  expired: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  decidedAt: null,
  hasDocument: false,
  hasSelfie: false,
  filesDeleted: true,
};

function render(locale: 'zh' | 'en', children: ReactNode): string {
  /* Quotes and apostrophes as typed, so copy can be compared as written. */
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children })).replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
}

describe('the identity page', () => {
  const page = (locale: 'zh' | 'en', open: boolean, state: KycState) => render(locale, createElement(IdentityForm, { open, state, record: state === 'none' ? null : record, today: '2026-11-30' }));

  it('closed: the notice and one’s own status, with no form, field or file picker, in every state and language', () => {
    expect(messages('zh').payouts.identity.closed.title).toBe('身份验证暂未开放');
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale).payouts;
      for (const state of STATES) {
        const html = page(locale, false, state);
        expect(html).toContain(t.identity.closed.title);
        expect(html).toContain(state === 'verified' ? t.identity.closed.verified : state === 'pending' ? t.identity.closed.pending : state === 'none' ? t.identity.closed.none : t.identity.closed.resubmit);
        expect(html).not.toMatch(/<(form|input|select|textarea|fieldset)\b/);
        expect(html).not.toContain(t.identity.submit);
        if (state !== 'none') expect(html).toContain(t.kyc.status[state]);
        expect(html.includes('Photo is unclear')).toBe(state === 'rejected' || state === 'reset');
      }
    }
  });

  it('open: the form as before', () => {
    for (const state of ['none', 'rejected', 'reset'] as const) expect(page('en', true, state).match(/type="file"/g)).toHaveLength(2);
    expect(page('en', true, 'none')).not.toContain(messages('en').payouts.identity.closed.title);
  });

  it('says why a submission no one reviewed in 30 days was rejected, with no review time', () => {
    const expired = { ...record, reason: null, expired: true, decidedAt: '2026-12-01T00:00:00.000Z' };
    for (const locale of ['zh', 'en'] as const) {
      const f = messages(locale).payouts.identity;
      for (const open of [true, false]) {
        const html = render(locale, createElement(IdentityForm, { open, state: 'rejected', record: expired, today: '2026-12-02' }));
        expect(html).toContain(f.expiredTitle);
        expect(html).toContain(f.expiredReason);
        expect(html).not.toContain(f.feedback);
        expect(html).not.toContain(f.reviewedAt.split('{')[0]!);
      }
    }
  });

  it('holds up only those who would have to submit', () => {
    const held = (open: boolean, official = false) => STATES.filter((state) => submissionClosed({ open, official, state }));
    expect(held(false)).toEqual(['none', 'rejected', 'reset']);
    expect(held(true)).toEqual([]);
    expect(held(false, true)).toEqual([]);
  });
});

describe('the payout card', () => {
  const card = async (open: boolean, state: KycState) => {
    Object.assign(account, { open, state });
    return render('en', await PayoutCard({ userId: 'user' }));
  };
  const t = messages('en').payouts;

  it('closed: no way to the form for whoever would have to submit, and the earnings are said to be kept', async () => {
    for (const state of ['none', 'rejected', 'reset'] as const) {
      const html = await card(false, state);
      expect(html).toContain(t.identity.closed.title);
      expect(html).toContain(state === 'none' ? t.identity.closed.none : t.identity.closed.resubmit);
      expect(html).toContain('$60.00');
      for (const label of [t.card.submit, t.card.verify, t.card.identityNone, t.card.identityRejected, t.card.identityReset, t.card.historyEmptyBody]) expect(html).not.toContain(label);
      expect(html).not.toMatch(new RegExp(`>${t.card.resubmit}<`));
    }
  });

  it('is unchanged when open, and for those verified or under review', async () => {
    for (const state of ['none', 'rejected', 'reset'] as const) {
      const html = await card(true, state);
      /* v47: the way to the form is the identity step's own button. */
      expect(html).toContain('href="/settings/identity"');
      expect(html).toMatch(new RegExp(`>${state === 'none' ? t.card.submit : t.card.resubmit}<`));
      expect(html).not.toContain(t.identity.closed.title);
    }
    for (const state of ['pending', 'verified'] as const) expect(await card(false, state)).toBe(await card(true, state));
    expect(await card(false, 'verified')).toContain(t.card.request);
  });

  it('shows where identity stands and a masked PayPal address, not the record (v47)', async () => {
    const html = await card(true, 'verified');
    expect(html).toContain(`>${t.card.identityStep}<`);
    expect(html).toContain(`>${t.kyc.status.verified}<`);
    expect(html).toContain('pay•••@example.test');
    expect(html).not.toContain('payee@example.test');
    for (const value of [record.legalName, record.documentLast4]) expect(html).not.toContain(value);
  });

  it('USDT: offered without identity, masked, and a request is possible while identity is closed', async () => {
    account.usdt = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
    try {
      const html = await card(false, 'none');
      expect(html).toContain(t.card.usdt);
      expect(html).toContain('TRC20 · TR7NHq•••gjLj6t');
      expect(html).not.toContain('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
      expect(html).toContain(t.identity.closed.none);
      /* The request button is there and enabled: nothing disables it. */
      const button = html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${t.card.request}`))?.[0] ?? '';
      expect(button).not.toBe('');
      expect(button).not.toContain('disabled');
    } finally {
      account.usdt = null;
    }
    expect(await card(false, 'none')).toContain(t.card.usdtHint);
  });

  it('colours the history as v47 does: paid ok, rejected err, failed and open ones warn', () => {
    expect(payoutTone('paid')).toBe('ok');
    expect(payoutTone('rejected')).toBe('err');
    for (const status of ['failed', 'pending', 'approved'] as const) expect(payoutTone(status)).toBe('warn');
  });

  it('masks an address down to its first letters and its domain', () => {
    expect(maskEmail('lin.wei@example.com')).toBe('lin•••@example.com');
    expect(maskEmail('ab@example.com')).toBe('a•••@example.com');
    expect(maskEmail('a@example.com')).toBe('a•••@example.com');
    expect(maskEmail('nobody')).toBe('•••');
  });
});

describe('identity notices', () => {
  it('do not ask for a submission that cannot be made', () => {
    for (const locale of ['zh', 'en'] as const) {
      const n = messages(locale).payouts.notices;
      for (const decision of ['rejected', 'reset'] as const) {
        const item = { id: decision, kind: 'kyc', text: '', params: { decision }, refId: null, readAt: null, createdAt: '2026-11-24T08:00:00.000Z' };
        const html = (identityClosed: boolean) => render(locale, createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 0, identityClosed, now: Date.parse('2026-11-25T00:00:00.000Z') }));
        expect(html(true)).toContain(decision === 'reset' ? n.resetClosed : n.rejectedClosed);
        expect(html(true)).not.toContain(n[decision]);
        expect(html(false)).toContain(n[decision]);
      }
    }
  });

  it('say when a submission was rejected for not being reviewed within 30 days', () => {
    for (const locale of ['zh', 'en'] as const) {
      const n = messages(locale).payouts.notices;
      const item = { id: 'expired', kind: 'kyc', text: '', params: { decision: 'rejected', expired: 1 }, refId: null, readAt: null, createdAt: '2026-11-24T08:00:00.000Z' };
      const html = (identityClosed: boolean) => render(locale, createElement(NoticesTab, { items: [item], total: 1, page: 1, size: 20, unread: 0, identityClosed, now: Date.parse('2026-11-25T00:00:00.000Z') }));
      expect(html(false)).toContain(n.expired);
      expect(html(true)).toContain(n.expiredClosed);
      expect(html(false)).not.toContain(n.rejected);
      expect(html(true)).not.toContain(n.rejectedClosed);
    }
  });
});

describe('the console switch', () => {
  it('offers opening to the owner only, closing to either role, and nothing when it cannot be read', () => {
    for (const locale of ['zh', 'en'] as const) {
      const a = messages(locale).consolePayouts.availability;
      const card = (open: boolean, owner: boolean, revision: string | null = 'r1') => render(locale, createElement(KycAvailabilityCard, { initial: { open, revision }, owner }));
      const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]);
      expect(buttons(card(false, true))).toEqual([a.openAction]);
      expect(buttons(card(false, false))).toEqual([]);
      expect(card(false, false)).toContain(a.ownerOnly);
      for (const owner of [true, false]) {
        expect(buttons(card(true, owner))).toEqual([a.closeAction]);
        expect(buttons(card(false, owner, null))).toEqual([]);
        expect(card(false, owner, null)).toContain(a.unreadable);
      }
    }
  });
});
