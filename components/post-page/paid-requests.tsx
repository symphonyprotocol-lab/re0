'use client';

import type { PaidRequestView } from '@/lib/domain/post';
import { AnswerHead, answerRee } from '@/components/content/answer';
import { Pending } from '@/components/content/bits';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Badge, Button } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * Rees that wait for whoever asked to agree to their price; nobody else is
 * sent any. One that failed once and was refunded can be agreed to again;
 * one that found nothing, or failed on its last try, cannot.
 * `lacking`: the one the balance did not cover.
 */
export function PaidRequests({ entries, followup = false, lacking, busy, onAgree, onDecline }: {
  entries: readonly PaidRequestView[];
  followup?: boolean;
  lacking: string | null;
  busy: (id: string) => boolean;
  onAgree: (entry: PaidRequestView) => void;
  onDecline: (entry: PaidRequestView) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.posts.page;
  const words = followup ? t.posts.followups : p;
  const Heading = followup ? 'h3' : 'h2';
  const ended = { refunded: p.paidRefunded, no_answer: p.paidNoAnswer, exhausted: p.paidExhausted };
  return (
    <section className="ui-card postpg-paid" aria-label={words.paidTitle}>
      <div>
        <Heading className="ui-h3">{words.paidTitle}</Heading>
        <p className="ui-small">{words.paidHint}</p>
      </div>
      {entries.map((entry) => {
        const price = formatNumber(entry.price, locale);
        const note = [entry.ownerName && fill(p.paidBy, { owner: entry.ownerName }), entry.similarity !== null && fill(p.match, { score: entry.similarity.toFixed(2) })].filter(Boolean).join(' · ');
        return (
          <article key={entry.id} className="postpg-request" aria-label={entry.reeName}>
            <AnswerHead ree={answerRee(entry)} slug={entry.reeSlug} note={note || undefined}>
              <Badge tone="warn">{fill(p.paidPrice, { n: price })}</Badge>
            </AnswerHead>
            {entry.state === 'answering' ? (
              <Pending>{p.paidAnswering}</Pending>
            ) : (
              <>
                {entry.state !== 'awaiting' && <p className="ui-small">{ended[entry.state]}</p>}
                <div className="postpg-request-acts">
                  {(entry.state === 'awaiting' || entry.state === 'refunded') && (
                    <Button look="primary" small busy={busy(entry.id)} onClick={() => onAgree(entry)}>
                      {fill(entry.state === 'refunded' ? p.paidAgain : p.paidAgree, { n: price })}
                    </Button>
                  )}
                  <Button look="white" small disabled={busy(entry.id)} onClick={() => onDecline(entry)}>
                    {p.paidDecline}
                  </Button>
                  {lacking === entry.id && (
                    <Link href="/settings?tab=balance" className="ui-link">
                      {p.paidTopUp}
                    </Link>
                  )}
                </div>
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
