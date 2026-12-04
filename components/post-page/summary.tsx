'use client';

import type { ReactNode } from 'react';
import type { CitationSnapshot } from '@/lib/domain/answer';
import { POST_SUMMARY_FEE, type PostAnswerView, type PostView } from '@/lib/domain/post';
import { AnswerText } from '@/components/content/answer-text';
import { Tag } from '@/components/content/answer';
import { Icon } from '@/components/ui/icons';
import { Button, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * 圆桌总结: the answers in one, with the Rees it drew on. Each `[A2]` in it
 * names the Ree, and opens the source where there is one. `canWrite` (its
 * author, once enough Rees have answered) shows the way to have it written,
 * or written again after an answer it drew on was taken away, with what
 * that costs; `error` says why the last try came to nothing.
 */
export function Summary({ post, answers, canWrite, busy, error, onWrite, onSource }: {
  post: PostView;
  answers: number;
  canWrite: boolean;
  busy: boolean;
  error: string | null;
  onWrite: () => void;
  onSource: (citation: CitationSnapshot, answer: PostAnswerView) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.posts.page;
  const { summary } = post;
  const box = (running: boolean, hint: string, action?: ReactNode) => (
    <section className="postpg-sum" aria-label={p.summaryTitle} aria-busy={running || undefined}>
      <Icon name={running ? 'loader' : 'users'} className={running ? 'is-spin' : ''} />
      <span>
        <b>{p.summaryTitle}</b>
        <small role={running ? 'status' : undefined}>{hint}</small>
      </span>
      {action}
    </section>
  );
  if (summary?.state === 'running') return box(true, p.summaryRunning);
  if (summary?.state === 'done') {
    const rees = [...new Set(summary.sources.map((entry) => entry.reeId))].flatMap((reeId) => post.answers.find((entry) => entry.reeId === reeId) ?? []);
    return (
      <article className="ans-guide" aria-labelledby="summary">
        <h3 id="summary">
          <Icon name="users" className="" />
          {p.summaryTitle}
        </h3>
        <AnswerText
          text={summary.content}
          plain
          bare
          marker={(marker, key) => {
            const kept = summary.sources.find((entry) => entry.marker === marker);
            const answer = kept && post.answers.find((entry) => entry.reeId === kept.reeId);
            const label = answer ? `${answer.reeName}${kept.index ? ` ${kept.index}` : ''}` : marker;
            const { citation } = kept ?? {};
            return citation && answer ? (
              <button key={key} type="button" className="postpg-source" onClick={() => onSource(citation, answer)}>
                {label}
              </button>
            ) : (
              <span key={key} className="postpg-source">
                {label}
              </span>
            );
          }}
        />
        {rees.length > 0 && (
          <div className="postpg-tags">
            {rees.map((entry) => (
              <Tag key={entry.reeId}>{entry.reeName}</Tag>
            ))}
          </div>
        )}
      </article>
    );
  }
  if (!canWrite) return null;
  const free = post.summaryStale && post.summaryRewriteFree;
  return (
    <>
      {error && (
        <Note tone="err" icon="alert" role="alert">
          {error}
        </Note>
      )}
      {box(
        false,
        post.summaryStale ? (free ? p.summaryStale : p.summaryStalePaid) : fill(post.visibility === 'private' ? p.summaryHintPrivate : p.summaryHint, { n: formatNumber(answers, locale) }),
        <Button look="secondary" small busy={busy} onClick={onWrite}>
          {free ? p.summaryAgain : fill(p.summaryGo, { fee: POST_SUMMARY_FEE })}
        </Button>,
      )}
    </>
  );
}
