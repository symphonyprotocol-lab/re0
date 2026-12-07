/**
 * A Ree statistics page's top lists (components/statistics/owner/
 * ree-statistics.tsx, mock-up v47 `rs-tops`): two cards side by side under
 * the trend and above 明细, numbered with their counts; each says so when it
 * has nothing to list; neither shows for a period without answers.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages, type Locale } from '@/i18n';
import type { ReeStatistics } from '@/lib/services/statistics';

/* The period and the list's bar read the address; they are not what this tests. */
vi.mock('@/components/statistics/owner/period', () => ({ OwnerPeriod: () => null }));
vi.mock('@/components/statistics/owner/filters', () => ({ OwnerDetailBar: () => null, OwnerListPager: () => null }));

const { OwnerReeStatistics } = await import('@/components/statistics/owner/ree-statistics');
const { statisticsQuery } = await import('@/lib/services/statistics');

const query = statisticsQuery({}, new Date('2027-01-10T00:00:00Z'));

function data(answers: number, tops: ReeStatistics['tops']): ReeStatistics {
  return {
    filter: query,
    query,
    answers,
    saved: tops.questions.reduce((sum, top) => sum + top.count, 0),
    sources: { total: 3, ready: 3, processing: 0, failed: 0, paused: 0 },
    income: 0,
    trend: null,
    answerList: { items: [], total: 0, page: 1, size: 20 },
    incomeList: null,
    share: { visits: 0, visitors: 0, conversations: 0, rate: null, anonymousAnswers: 0 } as ReeStatistics['share'],
    checks: { answers: 0, cited: 0, unsupported: 0, partial: 0, uncited: 0 },
    tops,
  };
}

const page = (locale: Locale, value: ReeStatistics) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      locale,
      t: messages(locale),
      children: createElement(OwnerReeStatistics, { t: messages(locale), locale, data: value, basePath: '/rees/r/statistics', sourcesHref: '/rees/r/knowledge', showIncome: true }),
    }),
  );

const tops: ReeStatistics['tops'] = {
  questions: [
    { question: 'Did ichthyosaurs give live birth?', count: 1214 },
    { question: 'Could mosasaurs crush shells?', count: 3 },
  ],
  sources: [{ knowledgeId: 'k1', title: 'Russell 1967.pdf', count: 212 }],
};

describe('the statistics page’s top lists', () => {
  it('lists the questions and sources, numbered, with their counts', () => {
    const html = page('en', data(1300, tops));
    expect(html).toContain('<div class="ostat-grid2 ostat-tops">');
    expect(html).toContain('Most-asked questions');
    expect(html).toContain('Most-cited sources');
    expect(html).toContain('<ol class="ostat-top"><li><span>Did ichthyosaurs give live birth?</span><b>1,214</b></li><li><span>Could mosasaurs crush shells?</span><b>3</b></li></ol>');
    expect(html).toContain('<li><span>Russell 1967.pdf</span><b>212</b></li>');
  });

  it('sits under the trend and above 明细', () => {
    const html = page('zh', data(1300, tops));
    expect(html.indexOf('问得最多的问题')).toBeLessThan(html.indexOf('id="ostat-detail"'));
    expect(html.indexOf('被引用最多的来源')).toBeLessThan(html.indexOf('id="ostat-detail"'));
  });

  it('says so when a list is empty', () => {
    const zh = page('zh', data(5, { questions: [], sources: [] }));
    expect(zh).toContain('这段时间没有公开帖子里的提问。试问和私密提问不列在这里。');
    expect(zh).toContain('这段时间留存的回答没有引用来源。');
    expect(zh).not.toContain('ostat-top"');
    const en = page('en', data(5, { questions: tops.questions, sources: [] }));
    expect(en).toContain('Did ichthyosaurs give live birth?');
    expect(en).toContain('No saved answer in this period cited a source.');
  });

  it('is not shown for a period without answers', () => {
    for (const locale of ['zh', 'en'] as const) {
      const html = page(locale, data(0, { questions: [], sources: [] }));
      expect(html).not.toContain('ostat-tops');
    }
  });
});
