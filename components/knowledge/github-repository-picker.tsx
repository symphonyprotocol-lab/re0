'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/client/upload';
import type { GithubRepositoryPage } from '@/lib/infra/connectors/github';
import { parseGithubRepo, repositoryUrl } from '@/lib/domain/sources';
import { useI18n } from '@/i18n/client';
import { Icon } from '@/components/ui/icons';
import { WorkspaceLink } from '@/components/shell/workspace-link';

/** How the GitHub connection stands, as the add card last found it. */
export type GithubStatus = 'checking' | 'connected' | 'stale' | 'disconnected' | 'unavailable';

/** What the list says. The add window takes the picker away when it finds the connection stale itself, so this is not said twice. */
export function RepositoryStatus({ loading, error, count }: { loading: boolean; error: string | null; count: number }) {
  const { t } = useI18n();
  const m = t.knowledge.addModal;
  if (loading) return m.githubLoadingRepositories;
  if (error === 'github_not_connected') {
    return (
      <>
        {m.githubStale} <WorkspaceLink className="ui-link" href="/settings?tab=connections">{t.settings.connections.githubReconnect}</WorkspaceLink>
      </>
    );
  }
  return error ? m.githubRepositoriesUnavailable : count ? m.githubMissingRepository : m.githubNoRepositories;
}

/**
 * 已授权仓库 (mock-up v47 `ghPicker`): the repositories the owner allowed on
 * GitHub, by owner. Shown whatever the connection is: without one the list
 * is off and the line under it says why, with the link that fixes it.
 */
export function GithubRepositoryPicker({ url, accessUrl, status, onSelect, onRecheck }: { url: string; accessUrl: string; status: GithubStatus; onSelect: (url: string) => void; onRecheck: () => void }) {
  const { t } = useI18n();
  const m = t.knowledge.addModal;
  const connected = status === 'connected';
  const [request, setRequest] = useState({ page: 1 });
  const [list, setList] = useState<GithubRepositoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    void api<GithubRepositoryPage & { error?: string }>(`/api/auth/github/repositories?page=${request.page}`, { signal: controller.signal })
      .then(({ ok, data }) => {
        if (controller.signal.aborted) return;
        if (!ok || !Array.isArray(data.repositories)) {
          setError(data.error ?? 'github_repositories_unavailable');
          return;
        }
        setList((previous) => ({
          repositories: request.page === 1 ? data.repositories : [...new Set([...(previous?.repositories ?? []), ...data.repositories])],
          nextPage: data.nextPage,
        }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('github_repositories_unavailable');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [request, connected]);

  const loadPage = (page: number) => {
    setError(null);
    setLoading(true);
    setRequest({ page });
  };

  const groups = new Map<string, string[]>();
  for (const fullName of list?.repositories ?? []) {
    const owner = fullName.split('/')[0]!;
    const group = groups.get(owner) ?? [];
    group.push(fullName);
    groups.set(owner, group);
  }
  const ref = parseGithubRepo(url);
  const selected = ref ? `${ref.owner}/${ref.name}` : '';
  const checking = status === 'checking' || (connected && loading);

  return (
    <div className="ui-field">
      <label className="ui-field-label" htmlFor="github-repository">
        {m.githubRepositories}
      </label>
      <select
        className="ui-input"
        id="github-repository"
        value={list?.repositories.includes(selected) ? selected : ''}
        disabled={!connected || !list?.repositories.length}
        onChange={(event) => {
          const repository = parseGithubRepo(event.target.value);
          onSelect(repository ? repositoryUrl(repository) : '');
        }}
      >
        <option value="">{m.githubChooseRepository}</option>
        {connected &&
          [...groups].map(([owner, repositories]) => (
            <optgroup key={owner} label={owner}>
              {repositories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
      <div className="rkn-form-row">
        {status === 'disconnected' || status === 'stale' ? (
          <WorkspaceLink className="ui-link" href="/settings?tab=connections">
            {status === 'disconnected' ? t.knowledge.panel.githubConnect : t.settings.connections.githubReconnect}
            <Icon name="arrow" className="" />
          </WorkspaceLink>
        ) : (
          <>
            <a className="ui-link" href={accessUrl || '/settings?tab=connections'} target="_blank" rel="noreferrer">
              {t.settings.connections.githubManage}
            </a>
            <button type="button" className="ui-link" disabled={checking} onClick={() => (connected ? loadPage(1) : onRecheck())}>
              {m.githubRefreshRepositories}
            </button>
            {connected && list?.nextPage && (
              <button type="button" className="ui-link" disabled={loading} onClick={() => loadPage(list.nextPage!)}>
                {m.githubMoreRepositories}
              </button>
            )}
          </>
        )}
      </div>
      <span className="ui-field-hint" role="status">
        {status === 'checking'
          ? m.githubLoadingRepositories
          : status === 'disconnected'
            ? m.githubPrivate
            : status === 'stale'
              ? m.githubStale
              : status === 'unavailable'
                ? m.githubUnavailable
                : <RepositoryStatus loading={loading} error={error} count={list?.repositories.length ?? 0} />}
      </span>
    </div>
  );
}
