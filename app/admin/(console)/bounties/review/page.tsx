import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { openReview, reviewCounts, reviewQueue } from '@/lib/services/bounty-review';
import type { RunAnswerView } from '@/lib/services/admin-bounty-runs';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatTodayOrDate, formatShortDate } from '@/i18n/format';
import { EmptyRecords, PageHead, personColor, personInitials } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { CI } from '@/components/admin/console-icon';
import { BountyTabs, bountyTitle } from '@/components/admin/bounty-kit';
import { ReviewDecision } from '@/components/admin/bounty-review-actions';
import { OverlapList, overlapAdded } from '@/components/admin/bounty-overlap';
import { Badge, Note } from '@/components/ui/kit/parts';
import { Panel, textActionClass } from '@/components/ui/kit/records';
import { QaRows, QueueItem, QueueLayout, type QaRow } from '@/components/ui/kit/review-queue';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const DAY = 86_400_000;
/** How many questions show before the rest fold away, as the mockup draws it. */
const SHOWN = 3;

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBountyReview.review.title };
}

/**
 * `/admin/bounties/review` (the mockup's admin-review; docs/design/bounties.md
 * §2.2, §9): the passes waiting for a person on the left, the open one on the
 * right with its run question by question, and 确认过关 / 驳回 / 要求补充.
 * `?entry=` opens one; otherwise the first. Opening one is audited.
 */
export default async function BountyReviewPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const r = t.consoleBountyReview.review;
  const query = await searchParams;
  const wanted = typeof query.entry === 'string' ? query.entry : undefined;
  const [queue, counts] = await Promise.all([reviewQueue(administrator), reviewCounts()]);
  const chosen = queue.find((item) => item.entryId === wanted) ?? queue[0];
  const open = chosen ? await openReview(administrator, chosen.entryId) : null;
  const now = Date.now();
  const figures = (item: { score: number | null; passedCount: number | null; totalCount: number }) => fill(r.figures, { score: item.score ?? '—', passed: item.passedCount ?? 0, total: item.totalCount });

  let detail = null;
  if (open) {
    const head = [fill(r.head, { n: open.runNo, when: open.passedAt ? formatTodayOrDate(open.passedAt, now, locale) : '—', sources: open.run.sources, score: open.score ?? '—', passed: open.passedCount ?? 0, total: open.totalCount })];
    if (open.publicSince && open.reviewDueAt) {
      head.push(fill(r.publicSince, { when: formatTodayOrDate(open.publicSince, now, locale) }));
      head.push(open.overdue ? r.overdue : fill(r.due, { n: Math.max(0, Math.ceil((open.reviewDueAt.getTime() - now) / DAY)) }));
    } else if (open.slotHeldUntil) {
      head.push(fill(open.reviewNote ? r.waitingMore : r.waitingPublic, { date: formatShortDate(open.slotHeldUntil, now, locale) }));
    }
    const rows = open.run.answers.map((answer) => qaRow(answer));
    const rest = rows.slice(SHOWN);
    const overlapping = overlapAdded(open.overlap, t);
    detail = (
      <Panel
        title={`${open.user.name} · ${open.ree.name}`}
        actions={
          <Link className={textActionClass()} href={`/admin/bounties/${open.bountyId}/runs/${open.runId}`}>
            <CI name="eye" />
            {r.fullRun}
          </Link>
        }
      >
        <p className="cn-rv-sub">{head.join(' · ')}</p>
        {!open.reePublic && <Note tone="warn">{r.notPublic}</Note>}
        {open.reviewNote && <Note tone="info">{fill(r.askedFor, { note: open.reviewNote })}</Note>}
        {open.addedSinceFailure && open.addedSinceFailure.added > 0 && (
          <Note tone="warn">
            {fill(r.added, { n: open.runNo - 1, passed: open.addedSinceFailure.passedCount ?? 0, total: open.addedSinceFailure.totalCount, added: open.addedSinceFailure.added })}
            {overlapping && ` ${overlapping}`}
            {!open.overlapThresholdSet && ` ${t.consoleBountyReview.overlap.unset}`}
          </Note>
        )}
        {open.changedSince > 0 && <Note tone="info">{fill(r.changed, { n: open.changedSince })}</Note>}
        <OverlapList flags={open.overlap} t={t} />
        <QaRows
          rows={rows.slice(0, SHOWN)}
          more={
            rest.length > 0 && (
              <details className="cn-rv-more">
                <summary>{fill(r.more, { n: rest.length })}</summary>
                <QaRows rows={rest} />
              </details>
            )
          }
        />
        <ReviewDecision entryId={open.entryId} canConfirm={open.reePublic} />
      </Panel>
    );
  }

  function qaRow(answer: RunAnswerView): QaRow {
    const grade = answer.grades[0];
    const held = grade ? grade.rubric.filter(Boolean).length : 0;
    const lines = grade?.rubric.length ?? 0;
    const injected = answer.grades.some((g) => g.injection);
    const text = answer.text ?? (answer.state === 'no_answer' ? r.noAnswer : '—');
    return {
      label: r.question,
      title: answer.asked,
      sub: `${answer.kind === 'decline' && answer.passed ? `${r.declined}: ` : ''}${clip(text)}${answer.citations.length ? ` ${answer.citations.map((c) => `[${c.n}]`).join('')}` : ''}`,
      asideLabel: r.rubric,
      aside: (
        <>
          {injected && <Badge tone="err">{r.injection}</Badge>}
          <Badge tone={answer.passed === false ? 'err' : answer.passed ? 'ok' : undefined}>
            {answer.passed === false ? <CI name="x" /> : <CI name="check" />} {lines > 0 ? `${held}/${lines}` : answer.passed ? '1/1' : '0/1'}
          </Badge>
        </>
      ),
    };
  }

  return (
    <I18nScope t={t} locale={locale} names={['consoleBountyReview', 'consoleBounties']}>
      <ConsolePage>
        <BountyTabs t={t} active="review" counts={counts} />
        <PageHead title={r.title} lede={r.lede} />
        {queue.length === 0 ? (
          <EmptyRecords t={t} body={r.empty} />
        ) : (
          <QueueLayout
            label={r.queue}
            queue={queue.map((item) => (
              <QueueItem
                key={item.entryId}
                href={`/admin/bounties/review?entry=${item.entryId}`}
                current={item.entryId === chosen?.entryId}
                initials={personInitials(item.user.name)}
                color={personColor(item.user.id)}
                name={item.user.name}
                lines={[item.ree.name, fill(r.runOf, { bounty: bountyTitle(item.title, locale), n: item.runNo })]}
                badge={<Badge tone={item.overdue ? 'warn' : 'ok'}>{figures(item)}</Badge>}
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

/** An answer as one line under its question: the first 160 characters. */
function clip(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > 160 ? `${chars.slice(0, 160).join('')}…` : chars.join('');
}
