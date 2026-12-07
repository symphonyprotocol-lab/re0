/**
 * `/workspace/answers` and `/workspace/sources` (mock-up v47 `ws`): what each
 * state shows, from made-up data.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { workspaceQuery } from '@/lib/services/statistics';

vi.mock('next/navigation', () => ({ usePathname: () => '/workspace/answers', useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { WorkspaceAnswersView } = await import('@/components/workspace/answers-view');
const { WorkspaceSourcesView } = await import('@/components/workspace/sources-view');

const zh = messages('zh');
const w = zh.statistics.workspace;
const now = new Date('2026-12-01T04:00:00Z');
const rees = [
  { id: 'r1', name: '海洋爬行动物笔记', moderated: false },
  { id: 'r2', name: '公司员工手册 2023', moderated: true },
];
const ids = rees.map((ree) => ree.id);
const wrap = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: zh, children: node }));
const answers = (params: Record<string, string>, data: { totals: { answers: number; saved: number }; summary?: unknown; records?: unknown }) =>
  wrap(
    createElement(WorkspaceAnswersView, {
      t: zh,
      locale: 'zh',
      data: { query: workspaceQuery(params, ids, true, now), rees, totals: data.totals, summary: (data.summary ?? null) as never, records: (data.records ?? null) as never },
    }),
  );
const sources = (params: Record<string, string>, list: { items: unknown[]; total: number; all: number }) =>
  wrap(createElement(WorkspaceSourcesView, { t: zh, locale: 'zh', now: now.getTime(), data: { query: workspaceQuery(params, ids, false, now), rees, list: { ...list, page: 1, size: 20 } as never } }));

describe('the answers list', () => {
  const summary = { items: [{ reeId: 'r1', name: '海洋爬行动物笔记', answers: 1214, saved: 388 }, { reeId: 'r2', name: '公司员工手册 2023', answers: 14, saved: 0 }], total: 2, page: 1, size: 20 };

  it('shows the figures, what they count, and each Ree with its records', () => {
    const html = answers({}, { totals: { answers: 1228, saved: 388 }, summary });
    expect(html).toContain('1,228');
    expect(html).toContain(w.answers.explanation);
    expect(html).toContain(fill(w.answers.fixed, { period: zh.statistics.period.names.all }));
    expect(html).toContain('href="/workspace/answers?ree=r1&amp;view=records"');
    /* No saved records: nothing to open. */
    expect(html).toContain(w.answers.noRecords);
    expect(html).toContain(w.takenDown);
  });

  it('counts the period’s answers under the period’s name', () => {
    const html = answers({ period: 'week', date: '2026-11-29' }, { totals: { answers: 23, saved: 7 }, summary });
    expect(html).toContain(w.answers.answersPeriod);
    expect(html).toContain(fill(w.answers.fixed, { period: zh.statistics.period.names.week }));
  });

  it('lists records with their answer behind 查看回答正文, and says when no source was kept', () => {
    const records = { items: [{ id: 'a1', reeId: 'r1', reeName: '海洋爬行动物笔记', question: '鱼龙是胎生的吗？', answer: '是。', citation: null, createdAt: new Date('2026-11-30T02:00:00Z') }], total: 1, page: 1, size: 20 };
    const html = answers({ view: 'records' }, { totals: { answers: 1, saved: 1 }, records });
    expect(html).toContain('鱼龙是胎生的吗？');
    expect(html).toContain(zh.statistics.detail.readAnswer);
    expect(html).toContain(zh.statistics.detail.noSource);
    expect(html).toContain('2026-11-30');
  });

  it('says 尚无成功回答 before anything was answered, and 没有符合 for a search that finds nothing', () => {
    const none = { items: [], total: 0, page: 1, size: 20 };
    expect(answers({ view: 'records' }, { totals: { answers: 0, saved: 0 }, records: none })).toContain(w.answers.none);
    const html = answers({ view: 'records', q: '水母' }, { totals: { answers: 9, saved: 3 }, records: none });
    expect(html).toContain(w.answers.empty);
    expect(html).not.toContain(w.answers.none);
  });
});

describe('the sources list', () => {
  const source = (id: string, state: 'ready' | 'failed' | 'processing' | 'paused', reeId = 'r1') => ({ id, title: `来源 ${id}`, kind: 'page', state, reeId, reeName: reeId === 'r1' ? '海洋爬行动物笔记' : '公司员工手册 2023', updatedAt: new Date('2026-11-30T02:00:00Z') });

  it('shows each source with its Ree, state and the way to preview or manage it', () => {
    const html = sources({}, { items: [source('s1', 'ready'), source('s2', 'paused', 'r2')], total: 2, all: 96 });
    expect(html).toContain('96');
    expect(html).toContain(w.sources.statuses.paused);
    expect(html).toContain('href="/rees/r1/knowledge/s1"');
    expect(html).toContain(w.takenDown);
    expect(html).toContain(zh.statistics.detail.apply);
  });

  it('dates a source as the mock-up does: 今天 and the time today, the day before that', () => {
    const html = sources({}, { items: [{ ...source('s1', 'ready'), updatedAt: new Date('2026-12-01T02:05:00Z') }, source('s2', 'ready')], total: 2, all: 2 });
    expect(html).toContain('今天 10:05');
    expect(html).toContain('11 月 30 日');
  });

  it('keeps the state filter on the way to the Ree’s sources', () => {
    expect(sources({ status: 'failed' }, { items: [source('s3', 'failed')], total: 1, all: 96 })).toContain('href="/rees/r1/knowledge?status=failed"');
  });

  it('tells nothing matching from nothing added yet', () => {
    expect(sources({ q: '水母' }, { items: [], total: 0, all: 96 })).toContain(w.sources.empty);
    const html = sources({}, { items: [], total: 0, all: 0 });
    expect(html).toContain(w.sources.none);
    expect(html).toContain('href="/rees"');
  });
});
