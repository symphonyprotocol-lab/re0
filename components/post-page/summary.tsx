'use client';

import type { CitationSnapshot } from '@/lib/domain/answer';
import { POST_SUMMARY_FEE, type PostAnswerView, type PostView } from '@/lib/domain/post';
import { AnswerText } from '@/components/content/answer-text';
import { Pending } from '@/components/content/bits';
import { Icon } from '@/components/ui/icons';
import { Button } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * 圆桌总结: the answers in one. Each `[A2]` in it names the Ree, and opens
 * the source where there is one. `canWrite` (its author, once enough Rees
 * have answered) shows the way to have it written, or written again after
 * an answer it drew on was taken away, with what that costs.
 */
export function Summary({ post, answers, canWrite, busy, onWrite, onSource }: {
  post: PostView;
  answers: number;
  canWrite: boolean;
  busy: boolean;
  onWrite: () => void;
  onSource: (citation: CitationSnapshot, answer: PostAnswerView) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.posts.page;
  const { summary } = post;
  if (summary?.state === 'running') return <Pending>{p.summaryRunning}</Pending>;
  if (summary?.state === 'done') {
    return (
      <article className="postpg-summary" aria-labelledby="summary">
        <h2 id="summary" className="ui-h3">
          <Icon name="sparkle" className="" />
          {p.summaryTitle}
        </h2>
        <AnswerText
          text={summary.content}
          plain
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
      </article>
    );
  }
  if (!canWrite) return null;
  const free = post.summaryStale && post.summaryRewriteFree;
  return (
    <section className="ui-card postpg-write" aria-label={p.summaryTitle}>
      <Icon name="sparkle" className="" />
      <div>
        <h2 className="ui-h3">{p.summaryTitle}</h2>
        <p className="ui-small">
          {post.summaryStale ? (free ? p.summaryStale : p.summaryStalePaid) : fill(post.visibility === 'private' ? p.summaryHintPrivate : p.summaryHint, { n: formatNumber(answers, locale) })}
        </p>
      </div>
      <Button look="secondary" small busy={busy} onClick={onWrite}>
        {free ? p.summaryAgain : fill(p.summaryGo, { fee: POST_SUMMARY_FEE })}
      </Button>
    </section>
  );
}
