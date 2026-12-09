/**
 * The publish dialog's 来源 block (publish-dialog.tsx `Sources`) on the
 * kit's source rows (components/ui/kit/source-list.tsx): the uploads, a
 * denied domain with its trash button, a credited and an uncredited
 * attribution domain, an unverified one long enough for 「还有 n 个」, and
 * a tick for the uploads and each unverified domain. It keeps the boxes'
 * markup: 来源策略's table and definition list are that page's alone.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import type { CheckSource, PublishCheck } from '@/lib/services/publish-check';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh/rees', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { Sources } = await import('@/components/ree-create/publish-dialog');

const source = (id: string, overrides: Partial<CheckSource> = {}): CheckSource => ({ id, kind: 'page', title: `Page ${id}`, url: `https://${id}.example/a`, fileSize: null, chars: 1200, status: 'ready', enabled: true, ...overrides });

const CHECK = {
  ree: { id: 'r1', name: 'Ree', queryFee: 0, isPublic: true, isPublished: false, description: 'Laws from Singapore Statutes Online, explained.' },
  uploads: [
    { by: { kind: 'you' }, items: [source('notes', { kind: 'document', title: 'notes.pdf', url: null, fileSize: 2048 })] },
    { by: { kind: 'key', id: 'k1', name: 'Claude Code', revoked: true }, items: [source('pasted', { kind: 'text', title: 'Pasted', url: null })] },
  ],
  web: {
    deny: [{ domain: 'closed.example', reason: 'No.', items: [source('closed')] }],
    attribution: [
      { domain: 'sso.agc.gov.sg', reason: 'Credit.', creditNames: ['Singapore Statutes Online'], credited: true, items: [source('sso')] },
      { domain: 'credit.example', reason: 'Credit.', creditNames: ['Credit Org', 'credit.example'], credited: false, items: [source('credit')] },
    ],
    unverified: [{ domain: 'many.example', reason: '', items: Array.from({ length: 10 }, (_, index) => source(`many${index}`)) }],
    allowed: 0,
  },
  readiness: { total: 15, ready: 15, processing: 0, failed: 0, paused: 0, sampleQuestions: 3, hasIntro: true },
} as unknown as PublishCheck;

function render(): string {
  const t = messages('zh');
  const tree = createElement(Sources, {
    check: CHECK,
    c: t.reeCreate.check,
    n: (value: number) => String(value),
    uploadsTicked: false,
    onUploads: () => {},
    domainsTicked: new Set<string>(),
    onDomain: () => {},
    trashing: null,
    onTrash: () => {},
    locked: false,
  });
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children: tree }));
}

const count = (markup: string, pattern: RegExp) => markup.match(pattern)?.length ?? 0;

describe('the publish dialog’s sources', () => {
  const c = messages('zh').reeCreate.check;
  const markup = render();

  it('lists the uploads in the coral box, one group per uploader, with the file line', () => {
    expect(markup).toContain('<div class="ui-srcs is-upl">');
    expect(count(markup, /<div class="ui-sg is-upl">/g)).toBe(2);
    expect(markup).toContain(fill(c.uploadedByYou, { count: '1' }));
    expect(markup).toContain(fill(c.uploadedByKey, { name: 'Claude Code', count: '1' }));
    expect(markup).toContain(c.revoked);
    expect(count(markup, /<span class="ui-pol is-upl">/g)).toBe(2);
    expect(markup).toContain('<span class="ui-srow-u is-file">');
  });

  it('marks a denied domain red, every source with its trash button', () => {
    expect(markup).toContain('<div class="ui-sg is-deny">');
    expect(markup).toContain(fill(c.denyNote, { domain: 'closed.example' }));
    expect(markup).toMatch(/<div class="ui-srow"><span class="ui-srow-t">Page closed<\/span><span class="ui-srow-a"><button[^>]*class="ui-btn is-danger is-sm"[^>]*>[\s\S]*?<\/button><span class="ui-pol is-deny">/);
  });

  it('says whether each attribution domain is credited', () => {
    expect(markup).toMatch(/<span class="ui-pol is-ok"><svg[\s\S]*?<\/svg>已署名<\/span>/);
    expect(markup).toContain(`<span class="ui-pol is-attr">${c.uncreditedPol}</span>`);
    expect(markup).toContain(fill(c.uncredited, { domain: 'credit.example', names: ['Credit Org', 'credit.example'].join(c.nameJoin) }));
    expect(count(markup, new RegExp(`<span class="ui-pol is-attr">${c.attribution}</span>`, 'g'))).toBe(2);
  });

  it('shows the first eight of a long group, then how many more, as a button', () => {
    const group = markup.slice(markup.indexOf(fill(c.unverifiedNote, { domain: 'many.example' })));
    expect(count(group, /<span class="ui-pol is-unk">/g)).toBe(8);
    expect(group).toContain(`<button type="button" class="ui-srow is-more">${fill(c.more, { count: '2' })}</button>`);
  });

  it('asks for a tick for the uploads and for each unverified domain', () => {
    expect(count(markup, /class="pubck-rights is-miss"/g)).toBe(2);
    expect(markup).toContain(fill(c.domainRights, { domain: 'many.example' }));
  });

  it('keeps the boxes: no table, no definition list, and each web source’s address on the line under its title', () => {
    expect(markup).not.toMatch(/<(table|dl|tr|td|dt|dd)\b/);
    expect(markup).toContain('<span class="ui-srow-u">closed.example/a</span>');
    expect(markup).not.toContain('is-mono');
  });
});
