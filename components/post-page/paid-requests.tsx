'use client';

import type { PaidRequestView } from '@/lib/domain/post';
import { answerRee } from '@/components/content/answer';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Button, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * Rees that wait for whoever asked to agree to their price; nobody else is
 * sent any. One that failed once and was refunded can be agreed to again;
 * one that found nothing, or failed on its last try, cannot.
 * `lacking`: the one the balance did not cover. `changed`: the ones whose
 * price went up when they were agreed to.
 */
export function PaidRequests({ entries, lacking, changed, busy, onAgree, onDecline }: {
  entries: readonly PaidRequestView[];
  lacking: string | null;
  changed: ReadonlySet<string>;
  busy: (id: string) => boolean;
  onAgree: (entry: PaidRequestView) => void;
  onDecline: (entry: PaidRequestView) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.posts.page;
  const w = t.postPage;
  const ended = { refunded: p.paidRefunded, no_answer: p.paidNoAnswer, exhausted: p.paidExhausted };
  if (entries.length === 0) return null;
  return (
    <section className="postpg-paid" aria-label={w.paidTitle}>
      <div className="postpg-sug">
        <span className="postpg-sug-ic is-warn" aria-hidden="true">
          <Icon name="coins" className="" />
        </span>
        <div>
          <b>{w.paidTitle}</b>
          <p>{w.paidHint}</p>
        </div>
      </div>
      {entries.map((entry) => {
        const price = formatNumber(entry.price, locale);
        const message =
          entry.state === 'awaiting'
            ? changed.has(entry.id)
              ? fill(p.paidChanged, { n: price })
              : null
            : entry.state === 'answering'
              ? null
              : ended[entry.state];
        const decline = (
          <Button look="secondary" small disabled={busy(entry.id)} onClick={() => onDecline(entry)}>
            {p.paidDecline}
          </Button>
        );
        return (
          <article key={entry.id} className="postpg-row" aria-label={entry.reeName}>
            <ReeMarkAvatar ree={answerRee(entry)} size={36} />
            <span className="postpg-row-n">
              <Link href={`/r/${entry.reeSlug}`}>
                <b>{entry.reeName}</b>
              </Link>
              <small>
                {[entry.ownerName && fill(w.paidBy, { name: entry.ownerName }), fill(w.price, { n: price })].filter(Boolean).join(' · ')}
                {/* Where it stands, on the same line, as the design has it. */}
                {message && <span role="status">{` · ${message}`}</span>}
              </small>
            </span>
            {entry.state === 'answering' ? (
              <Badge tone="info" icon="loader">
                {p.paidAnswering}
              </Badge>
            ) : entry.state === 'no_answer' ? null : entry.state === 'exhausted' ? (
              decline
            ) : lacking === entry.id ? (
              <>
                <Link href="/settings?tab=balance" className={buttonClass('primary', { small: true })}>
                  {p.paidTopUp}
                </Link>
                {decline}
              </>
            ) : (
              <>
                <Button look="primary" small busy={busy(entry.id)} onClick={() => onAgree(entry)}>
                  {fill(entry.state === 'refunded' ? p.paidAgain : p.paidAgree, { n: price })}
                </Button>
                {decline}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
