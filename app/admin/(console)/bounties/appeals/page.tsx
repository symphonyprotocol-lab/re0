import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { appealQueue, openAppeal } from '@/lib/services/bounty-appeals';
import { reviewCounts } from '@/lib/services/bounty-review';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber, formatShortDate, plural } from '@/i18n/format';
import { EmptyRecords, PageHead, personColor, personInitials } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { BountyTabs, bountyTitle } from '@/components/admin/bounty-kit';
import { AppealDecision } from '@/components/admin/bounty-review-actions';
import { OverlapList, overlapPercent } from '@/components/admin/bounty-overlap';
import { Badge, Note } from '@/components/ui/kit/parts';
import { Panel } from '@/components/ui/kit/records';
import { QueueItem, QueueLayout } from '@/components/ui/kit/review-queue';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBountyReview.appeals.title };
}

/**
 * `/admin/bounties/appeals` (the mockup's admin-appeals, appeal-full and
 * appeal-full-ok; docs/design/bounties.md §4): the open appeals on the left,
 * the open one on the right -- a failed run's failed questions with their
 * gradings, or a rejection's reason and snapshot -- then the user's reason
 * and the decision. `?appeal=` opens one; otherwise the oldest. Opening a
 * run's appeal is audited.
 */
export default async function BountyAppealsPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const a = t.consoleBountyReview.appeals;
  const query = await searchParams;
  const wanted = typeof query.appeal === 'string' ? query.appeal : undefined;
  const [queue, counts] = await Promise.all([appealQueue(administrator), reviewCounts()]);
  const chosen = queue.find((item) => item.id === wanted) ?? queue[0];
  const open = chosen ? await openAppeal(administrator, chosen.id) : null;
  const now = Date.now();
  const n = (value: number) => formatNumber(value, locale);
  const day = (value: Date | null) => (value ? formatShortDate(value, now, locale) : '—');

  let detail = null;
  if (open) {
    const title = bountyTitle(open.title, locale);
    const passed = open.run?.passedCount ?? 0;
    const total = open.run?.totalCount ?? 0;
    const sub =
      open.kind === 'run'
        ? fill(a.runHead, { bounty: title, n: open.runNo ?? 1, passed, total, date: day(open.runFinishedAt) })
        : fill(a.rejectionHead, { n: open.runNo ?? 1, passed, total, by: open.rejection?.by ?? '—', date: day(open.rejection?.at ?? null) });
    const rule = open.bounty.passRule;
    const snapshot = open.rejection?.snapshot;
    /* The snapshot row names the source closest to a reference answer, as the mockup does; the rest of the 查重 flags follow it. */
    const top = snapshot ? open.overlap.find((flag) => flag.reference) : undefined;
    const o = t.consoleBountyReview.overlap;
    detail = (
      <Panel title={`${open.user.name} · ${open.ree.name}`} actions={open.needsPlace ? <Badge tone="warn">{fill(a.full, { taken: open.bounty.slotsTaken, places: open.bounty.maxWinners })}</Badge> : undefined}>
        <p className="cn-rv-sub">{sub}</p>
        {open.needsPlace && (
          <Note tone="warn">
            <b>{a.fullNote}</b> {fill(a.fullBody, { places: open.bounty.maxWinners })}
          </Note>
        )}
        {open.kind === 'run' ? (
          <div className="cn-rv-field">
            <span className="cn-rv-label">{plural(open.failed.length, a.failedQuestion)}</span>
            {open.failed.map((answer) => {
              const first = answer.grades[0];
              const line = first ? fill(a.grading, { n: answer.ordinal, accuracy: first.accuracy, citation: first.citation, needAccuracy: rule.accuracy, needCitation: rule.citation }) : `#${answer.ordinal}`;
              const all = answer.grades.length > 1 ? ` · ${fill(a.gradings, { n: answer.grades.length, list: answer.grades.map((g) => fill(a.gradingPair, { accuracy: g.accuracy, citation: g.citation })).join(locale === 'zh' ? '、' : ', ') })}` : '';
              return (
                <p key={answer.questionId} className="cn-rv-quote">
                  {line}
                  {all}
                  {answer.grades.some((g) => g.injection) && (
                    <>
                      {' '}
                      <Badge tone="err">{t.consoleBountyReview.review.injection}</Badge>
                    </>
                  )}
                </p>
              );
            })}
          </div>
        ) : (
          <div className="cn-rv-field">
            <span className="cn-rv-label">{a.rejection}</span>
            <p className="cn-rv-quote">{open.rejection?.reason ?? '—'}</p>
          </div>
        )}
        <div className="cn-rv-field">
          <span className="cn-rv-label">{a.userReason}</span>
          <p className="cn-rv-quote">{open.note}</p>
        </div>
        {!open.overlapThresholdSet && <Note tone="info">{o.unset}</Note>}
        <OverlapList
          t={t}
          flags={open.overlap.filter((flag) => flag !== top || flag.entrants > 0 || flag.rees > 0)}
          lead={
            snapshot
              ? [
                  {
                    label: a.snapshot,
                    title: fill(a.snapshotLine, { sources: n(snapshot.sources), chars: n(snapshot.chars) }),
                    sub: top
                      ? fill(o.snapshotLine, { pct: overlapPercent(top.reference!.share), title: top.title })
                      : Object.entries(snapshot.kinds)
                          .map(([kind, count]) => `${a.kinds[kind] ?? kind} ${n(count)}`)
                          .join(' · '),
                    asideLabel: '',
                    aside: <Badge tone="info">{top ? o.badge : a.snapshot}</Badge>,
                  },
                ]
              : []
          }
        />
        <AppealDecision
          key={open.id}
          appeal={{
            id: open.id,
            kind: open.kind,
            failed: open.failed.map((answer) => ({ questionId: answer.questionId, ordinal: answer.ordinal })),
            passedCount: passed,
            totalCount: total,
            needsPlace: open.needsPlace,
            bounty: { title, places: open.bounty.maxWinners, pool: open.bounty.budgetCredits, reward: open.bounty.rewardCredits, fee: open.bounty.runFeeCredits },
          }}
        />
      </Panel>
    );
  }

  return (
    <I18nScope t={t} locale={locale} names={['consoleBountyReview', 'consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} active="appeals" counts={counts} />
        <PageHead title={a.title} lede={a.lede} />
        {queue.length === 0 ? (
          <EmptyRecords t={t} body={a.empty} />
        ) : (
          <QueueLayout
            label={a.queue}
            queue={queue.map((item) => (
              <QueueItem
                key={item.id}
                href={`/admin/bounties/appeals?appeal=${item.id}`}
                current={item.id === chosen?.id}
                initials={personInitials(item.user.name)}
                color={personColor(item.user.id)}
                name={item.user.name}
                lines={[
                  item.kind === 'rejection' ? fill(a.rejected, { ree: item.ree.name }) : fill(a.failed, { ree: item.ree.name, passed: item.run?.passedCount ?? 0, total: item.run?.totalCount ?? 0 }),
                  fill(a.filed, { date: day(item.createdAt), n: item.daysLeft }),
                ]}
                badge={<Badge tone="warn">{a.open}</Badge>}
              />
            ))}
          >
            {detail}
          </QueueLayout>
        )}
      </ConsolePage>
    </I18nScope>
  );
}
