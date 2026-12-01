/**
 * 免登录提问 on the new share page: what each situation shows and allows
 * (visitor-ask-flow.ts), in the box itself (visitor-ask-box.tsx), step by
 * step as a visitor meets them. The rules are the server's
 * (tests/integration/visitor-asks.test.ts); nothing here calls it.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { isWaiting, refusedBecause, visitorAskBody, visitorAskUrl, visitorAskView, type VisitorAskSituation } from '@/components/posts/visitor-ask-flow';
import { VisitorAskForm } from '@/components/share/visitor-ask-box';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import type { VisitorAskRefusal, VisitorAskState, VisitorAskStatus } from '@/lib/domain/visitor-ask';

vi.mock('next/navigation', () => ({ usePathname: () => '/s/tax', useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));

const t = messages('zh');
const v = t.posts.visitorAsk;
const start: VisitorAskSituation = { status: null, error: null, unloaded: false, sending: false };
const entry = (state: VisitorAskState, answer: string | null = null) => ({ id: `post-${state}`, question: `问题 ${state}`, state, answer }) as VisitorAskStatus['asked'][number];
const status = (over: Partial<VisitorAskStatus> = {}) => ({ remaining: 3, blocked: null, asked: [], ...over }) as VisitorAskStatus;

function box(situation: Partial<VisitorAskSituation>): string {
  const at = { ...start, ...situation };
  const ask = { status: at.status, sending: at.sending, send: async () => undefined, ...visitorAskView(at) };
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children: createElement(VisitorAskForm, { id: 'q', name: '个税顾问', loginHref: '/login?returnTo=%2Fs%2Ftax%23ask', text: '', ask, onText: () => undefined }) }));
}
const disabled = (html: string, tag: string) => new RegExp(`<${tag}\\b[^>]*\\bdisabled=""`).test(html);

describe('what a visitor’s question sends', () => {
  it('is the question, the browser and the language, to this Ree', () => {
    expect(visitorAskUrl('a b')).toBe('/api/share/a%20b/ask');
    expect(visitorAskBody('怎么申报？', 'f'.repeat(64), 'zh')).toEqual({ question: '怎么申报？', fingerprint: 'f'.repeat(64), lang: 'zh' });
    expect(visitorAskBody('How?', 'f'.repeat(64), 'en').lang).toBe('en');
  });

  it('says why it was refused, or just that it failed', () => {
    expect(refusedBecause(t, 'visitor_limit')).toBe('visitor_limit');
    for (const error of [undefined, 'something_new', 'toString']) expect(refusedBecause(t, error)).toBe('generic');
  });
});

describe('the box, as a visitor meets it', () => {
  it('always says the question is public and who pays, and waits for the first look before sending', () => {
    const html = box({});
    expect(html).toContain(v.notice.replace('{name}', '个税顾问'));
    expect(html).toContain(v.badge);
    expect(disabled(html, 'button')).toBe(true);
    expect(disabled(html, 'textarea')).toBe(false);
  });

  it('then says what is left today, sends once at a time, and still offers signing in', () => {
    const ready = box({ status: status() });
    expect(ready).toContain(v.remaining.replace('{n}', '3'));
    expect(disabled(ready, 'button')).toBe(false);
    expect(ready).toContain(v.signInInstead);
    expect(ready).toContain('href="/login?returnTo=%2Fs%2Ftax%23ask"');
    const sending = box({ status: status(), sending: true });
    expect(sending).toContain(v.sending);
    expect(disabled(sending, 'button')).toBe(true);
  });

  it('when the first look fails, says so without claiming a send failed, and lets them send', () => {
    const html = box({ unloaded: true });
    expect(html).toContain(t.publicPages.share.unknown);
    expect(html).not.toContain(v.errors.generic);
    expect(disabled(html, 'button')).toBe(false);
    /* The send itself then failed. */
    expect(box({ unloaded: true, error: 'generic' })).toContain(v.errors.generic);
    /* A later look that fails keeps what was known. */
    expect(box({ status: status(), unloaded: true })).not.toContain(t.publicPages.share.unknown);
  });

  it('stops at each limit before anyone types, and offers signing in unless that would not help', () => {
    for (const blocked of ['closed', 'visitor_limit', 'network_limit', 'capacity', 'owner_credits', 'not_ready'] as VisitorAskRefusal[]) {
      const html = box({ status: status({ blocked, remaining: 0 }) });
      expect(html, blocked).toContain(v.errors[blocked]);
      expect(disabled(html, 'textarea'), blocked).toBe(true);
      expect(html, blocked).not.toContain('<button');
      expect(html.includes('/login?'), blocked).toBe(blocked !== 'not_ready');
    }
  });

  it('keeps the box open after a mistake the visitor can fix', () => {
    for (const error of ['empty', 'too_long'] as const) {
      const html = box({ status: status(), error });
      expect(html).toContain(v.errors[error]);
      expect(disabled(html, 'textarea')).toBe(false);
      expect(disabled(html, 'button')).toBe(false);
    }
  });

  it('follows a question to its end, looking again only while it may change', () => {
    for (const state of ['reviewing', 'answering'] as const) expect(isWaiting(status({ asked: [entry(state), entry('answered', '可以。')] }))).toBe(true);
    for (const asked of [[], [entry('answered', '可以。')], [entry('no_answer')], [entry('rejected')]]) expect(isWaiting(status({ asked }))).toBe(false);
    expect(isWaiting(null)).toBe(false);

    const html = box({ status: status({ asked: [entry('reviewing'), entry('answered', '可以，每年 3 月起。'), entry('no_answer'), entry('rejected')] }) });
    for (const state of ['reviewing', 'answered', 'no_answer', 'rejected'] as const) expect(html).toContain(v.states[state]);
    expect(html).toContain('可以，每年 3 月起。');
    /* Only an answered question has a page to read. */
    expect(html.match(/\/p\/post-[a-z_]+/g)).toEqual(['/p/post-answered']);
    expect(html).toContain(v.rejected);
  });
});
