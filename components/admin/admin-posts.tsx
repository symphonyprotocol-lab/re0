'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AdminPost, AdminPostView } from '@/lib/services/posts';
import { useI18n } from '@/i18n/client';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { Badge, type Tone } from '@/components/ui/kit/parts';
import { RowTitle, TextAction } from '@/components/ui/kit/records';
import { RecordsTable } from '@/components/admin/list-kit';
import { useToast } from '@/components/ui/toast';
import '@/components/admin/cn-rees.css';

/**
 * The console's public posts (the mockup's posts, p-*): the question with
 * why it is listed, when, its status and reports (and on 被举报 its
 * answers), then what can be done: take a post down or restore one, keep
 * or hide a quoting post's answers, hide or restore an AI general answer.
 */
export function AdminPostsTable({ rows, view }: { rows: AdminPost[]; view: AdminPostView }) {
  const { t, locale } = useI18n();
  const a = t.posts.admin;
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const n = (value: number) => formatNumber(value, locale);

  async function send(row: AdminPost, url: string, body: object, done: string) {
    setBusy(row.id);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      toast(response.ok ? done : a.stale);
      router.refresh();
    } catch {
      toast(t.common.errors.generic);
    } finally {
      setBusy(null);
    }
  }
  const review = (row: AdminPost, action: 'keep' | 'hide_answers') => send(row, `/api/admin/posts/${row.id}/quote-review`, { action }, action === 'keep' ? a.quoteKept : a.quoteAnswersHidden);
  /* One AI general answer on its own (review S5): the post and its Ree answers stay. */
  const setAi = (row: AdminPost, aiId: string, show: boolean) => send(row, `/api/admin/posts/ai-answers/${aiId}`, { show }, show ? a.ai.restored : a.ai.hiddenDone);
  const set = (row: AdminPost, show: boolean) => send(row, `/api/admin/posts/${row.id}`, { show }, show ? a.restored : a.hiddenDone);

  const status = (row: AdminPost): [Tone | undefined, string] => {
    if (row.quoteReview) return ['warn', a.status.quote];
    if (row.status === 'hidden') return ['err', row.hiddenBy === 'reports' ? a.status.reports : a.status.hidden];
    if (row.ai.some((entry) => entry.hidden)) return [undefined, a.status.aiHidden];
    return ['ok', a.status.published];
  };
  const sub = (row: AdminPost): string | undefined => {
    if (row.quoteReview) return a.sub.quote;
    if (row.status === 'hidden' && row.hiddenBy === 'admin') return a.sub.admin;
    if (row.answerReports || row.followupReports) return fill(a.sub.reports, { post: n(row.reports), answers: n(row.answerReports), followups: n(row.followupReports) });
    if (row.ai.some((entry) => entry.hidden)) return a.sub.aiHidden;
    if (row.ai.length) return fill(a.sub.ai, { n: n(row.ai.length) });
    return undefined;
  };
  const answers = view === 'reported';

  return (
    <RecordsTable
      t={t}
      actions
      label={a.title}
      empty={t.console.list.emptyBody}
      widths={answers ? [2, 0.6, 0.9, 0.4, 0.4, 1.9] : view === 'quotes' ? [2, 0.7, 0.9, 0.5, 1.9] : [2.2, 0.7, 1, 0.5, 1.3]}
      head={[a.columns.question, a.columns.time, a.columns.status, a.columns.reports, ...(answers ? [a.columns.answers] : []), '']}
      rows={rows.map((row) => {
        const [tone, label] = status(row);
        const off = busy === row.id;
        return [
          <RowTitle key="q" sub={sub(row)}>
            <a href={`/p/${row.id}`} target="_blank" rel="noreferrer" className="cn-name">
              {row.question}
            </a>
          </RowTitle>,
          formatDay(row.createdAt),
          <Badge key="s" tone={tone}>
            {label}
          </Badge>,
          n(row.reports + row.answerReports + row.followupReports),
          ...(answers ? [n(row.answers)] : []),
          <span key="act" className="cn-rees-acts">
            {row.quoteReview && (
              <>
                <TextAction disabled={off} onClick={() => void review(row, 'keep')}>
                  {a.quoteKeep}
                </TextAction>
                <TextAction disabled={off} onClick={() => void review(row, 'hide_answers')}>
                  {a.quoteHideAnswers}
                </TextAction>
              </>
            )}
            {row.ai.map((entry) => (
              <TextAction key={entry.id} disabled={off} title={entry.followup ? a.ai.followup : a.ai.label} onClick={() => void setAi(row, entry.id, entry.hidden)}>
                {entry.hidden ? a.ai.restore : a.ai.hide}
              </TextAction>
            ))}
            <TextAction disabled={off} onClick={() => void set(row, row.status === 'hidden')}>
              {row.status === 'hidden' ? a.restore : a.hide}
            </TextAction>
          </span>,
        ];
      })}
    />
  );
}
