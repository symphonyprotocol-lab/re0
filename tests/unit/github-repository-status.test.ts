/** What the GitHub repository list says (components/knowledge/github-repository-picker.tsx). */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RepositoryStatus } from '@/components/knowledge/github-repository-picker';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';

describe('the GitHub repository list', () => {
  for (const locale of ['zh', 'en'] as const) {
    const t = messages(locale);
    const m = t.knowledge.addModal;
    const says = (props: { loading: boolean; error: string | null; count: number }) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale, t, children: createElement(RepositoryStatus, props) })).replaceAll('&#x27;', "'");

    it(`says why before the link to reauthorize, once (${locale})`, () => {
      const html = says({ loading: false, error: 'github_not_connected', count: 0 });
      expect(html.startsWith(`${m.githubStale} <a `)).toBe(true);
      expect(html.split(m.githubStale)).toHaveLength(2);
      expect(html).toContain('href="/settings?tab=connections"');
      expect(html).toContain(t.settings.connections.githubReconnect);
    });

    it(`says everything else as before (${locale})`, () => {
      expect(says({ loading: true, error: null, count: 0 })).toBe(m.githubLoadingRepositories);
      expect(says({ loading: false, error: 'github_repositories_unavailable', count: 3 })).toBe(m.githubRepositoriesUnavailable);
      expect(says({ loading: false, error: null, count: 3 })).toBe(m.githubMissingRepository);
      expect(says({ loading: false, error: null, count: 0 })).toBe(m.githubNoRepositories);
    });
  }
});
