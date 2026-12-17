'use client';

import { maskedCode, redeemedPlanProgress, type RedeemedPlanProgress } from '@/lib/domain/redeem';
import type { RedemptionHistory, RedemptionHistoryRow } from '@/lib/services/redeem';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatDateTime, formatDay, formatNumber } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { DataTable } from '@/components/ui/kit/data-table';
import { ListPager } from '@/components/ui/kit/list-pager';
import { Badge, StateCard } from '@/components/ui/kit/parts';

type Tone = 'ok' | 'info' | 'mute' | 'err';

const TONES: Record<RedeemedPlanProgress['state'], Tone> = { queued: 'info', running: 'ok', finished: 'mute', ended: 'err' };

/**
 * The Redeem tab's 兑换记录, under the code field: the user's own
 * redemptions, newest first, as the Activity ledger's table (a table on
 * desktop, labelled cards on a phone). The code shows only its last four
 * (it is stored as a digest). A Plan says how many of its months have been
 * credited and when the next one comes. Pages are links (`page`), so the
 * server renders each and a redemption's `router.refresh()` updates it.
 */
export function RedeemHistory({ history, now }: { history: RedemptionHistory; now: number }) {
  const { t, locale } = useI18n();
  const h = t.billing.redeem.history;
  const n = (value: number) => formatNumber(value, locale);
  const date = (value: Date | string) => formatDate(value, locale);

  const gave = (row: RedemptionHistoryRow) =>
    row.plan
      ? row.plan.months === 1
        ? h.planOne
        : fill(h.plan, { n: n(row.plan.months) })
      : (row.packQuantity ?? 1) === 1
        ? h.packOne
        : fill(h.pack, { n: n(row.packQuantity!) });

  const status = (row: RedemptionHistoryRow) => {
    if (!row.plan) return { tone: 'ok' as Tone, label: h.state.credited, lines: [] as string[] };
    const progress = redeemedPlanProgress(
      { startsAt: new Date(row.plan.startsAt), endsAt: new Date(row.plan.endsAt), months: row.plan.months, revokedAt: row.plan.revokedAt ? new Date(row.plan.revokedAt) : null },
      row.plan.credited,
      new Date(now),
    );
    const credited = fill(progress.months === 1 ? h.progressOne : h.progress, { credited: n(progress.credited), months: n(progress.months) });
    const lines =
      progress.state === 'queued'
        ? [fill(h.starts, { date: date(progress.startsAt) })]
        : progress.state === 'running'
          ? [credited, progress.nextAt ? fill(h.next, { date: date(progress.nextAt) }) : fill(h.lastMonth, { date: date(progress.endsAt) })]
          : progress.state === 'finished'
            ? [credited]
            : [credited, fill(h.endedOn, { date: date(progress.endedAt) })];
    return { tone: TONES[progress.state], label: h.state[progress.state], lines };
  };

  return (
    <Section id="redeem-history" headingId="redeem-history-title" title={h.title}>
      {history.total === 0 ? (
        <StateCard icon="gift" title={h.empty} body={h.emptyBody} />
      ) : (
        <>
          <DataTable
            label={h.title}
            className="acct-ledger-table bill-redeem-history"
            stack="phone"
            columns="minmax(0, 0.9fr) minmax(0, 0.8fr) minmax(0, 1.2fr) minmax(0, 1.6fr) minmax(0, 0.9fr)"
            head={[h.date, h.code, h.gave, h.status, h.credits]}
            rows={history.items.map((row) => {
              const state = status(row);
              return {
                key: row.id,
                cells: [
                  {
                    label: h.date,
                    content: (
                      <time dateTime={row.createdAt} title={formatDateTime(row.createdAt, locale)}>
                        {formatDay(row.createdAt)}
                      </time>
                    ),
                  },
                  { label: h.code, content: <code className="acct-mono">{maskedCode(row.last4)}</code> },
                  {
                    label: h.gave,
                    className: 'acct-ledger-item',
                    content: (
                      <>
                        <b>{gave(row)}</b>
                        {row.plan && <small>{fill(h.perMonth, { credits: n(row.credits) })}</small>}
                      </>
                    ),
                  },
                  {
                    label: h.status,
                    className: 'acct-ledger-item',
                    content: (
                      <>
                        <Badge tone={state.tone}>{state.label}</Badge>
                        {state.lines.map((line) => (
                          <small key={line}>{line}</small>
                        ))}
                      </>
                    ),
                  },
                  {
                    label: h.credits,
                    className: row.creditsAdded > 0 ? 'is-in' : undefined,
                    content: <b>{row.creditsAdded > 0 ? `+${n(row.creditsAdded)}` : n(0)}</b>,
                  },
                ],
              };
            })}
          />
          <ListPager page={history.page} size={history.size} total={history.total} pageHref={(page) => (page === 1 ? '/settings?tab=redeem#redeem-history' : `/settings?tab=redeem&page=${page}#redeem-history`)} />
        </>
      )}
    </Section>
  );
}
