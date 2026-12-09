import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAdministrator } from '@/lib/http/admin';
import { openBountyRun } from '@/lib/services/admin-bounty-runs';
import { reviewCounts } from '@/lib/services/bounty-review';
import { serverMessages } from '@/i18n/server';
import { fill, plural } from '@/i18n/format';
import { ConsolePage } from '@/components/admin/console-topbar';
import { BountyTabs, RUN_STATUS_TONES } from '@/components/admin/bounty-kit';
import { Badge, Note } from '@/components/ui/kit/parts';
import { BackLink, PageHead, Panel } from '@/components/ui/kit/records';
import { KindTag } from '@/components/ui/kit/editor';

type Props = { params: Promise<{ id: string; runId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleBounties.run.pageTitle };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/admin/bounties/[id]/runs/[runId]`: one run question by question, in the
 * order it was asked -- the wording, the answer and the passages it cited,
 * and every grading (docs/design/bounties.md §9). Not in the mock-up, which
 * has no trial run; built from the kit. Opening it is audited.
 */
export default async function BountyRunPage({ params }: Props) {
  const administrator = await requireAdministrator();
  const { id, runId } = await params;
  if (!UUID.test(id) || !UUID.test(runId)) notFound();
  const { t } = await serverMessages();
  const r = t.consoleBounties.run;
  const statuses = t.consoleBounties.trials.statuses;
  const kinds = t.consoleBounties.editor.kinds;
  const [run, counts] = await Promise.all([openBountyRun(administrator, id, runId), reviewCounts()]);
  if (!run) notFound();
  const open = run.status === 'queued' || run.status === 'running' || run.status === 'grading';
  return (
    <ConsolePage>
      <BountyTabs t={t} counts={counts} />
      <BackLink href={`/admin/bounties/${id}`}>{r.back}</BackLink>
      <PageHead
        title={
          <>
            {run.trial ? r.trialTitle : r.runTitle} · {run.ree.name}
            <Badge tone={RUN_STATUS_TONES[run.status]}>{statuses[run.status]}</Badge>
          </>
        }
        lede={
          <span className="cn-run-figures">
            {run.score !== null && <span>{fill(r.summary, { score: run.score, n: run.passedCount ?? 0, total: run.totalCount })}</span>}
            <span>{fill(plural(run.sources, r.sources), { n: run.sources })}</span>
          </span>
        }
      />
      {open && <Note tone="info">{fill(r.pending, { status: statuses[run.status] })}</Note>}
      {run.errorCode && run.status !== 'passed' && run.status !== 'failed' && <Note tone="err">{fill(r.error, { code: run.errorCode })}</Note>}
      <div className="cn-run-list">
        {run.answers.map((answer) => (
          <Panel
            key={answer.position}
            title={
              <>
                {fill(r.question, { n: answer.ordinal })} <KindTag negative={answer.kind === 'decline'}>{kinds[answer.kind]}</KindTag>
              </>
            }
            actions={
              <Badge tone={answer.passed === null ? 'mute' : answer.passed ? 'ok' : 'err'}>{answer.passed === null ? r.undecided : answer.passed ? r.passed : r.failed}</Badge>
            }
          >
            <div className="cn-run-q">
              <span className="cn-run-label">
                {r.asked} · {answer.variant === 0 ? r.original : fill(r.variant, { n: answer.variant })}
              </span>
              <p className="cn-run-text">{answer.asked}</p>
              <span className="cn-run-label">
                {r.answer} · {r.states[answer.state]}
              </span>
              <p className="cn-run-text">{answer.text ?? (answer.state === 'no_answer' ? r.noAnswer : '—')}</p>
              {answer.citations.length > 0 && (
                <>
                  <span className="cn-run-label">{r.citations}</span>
                  <ul className="cn-run-cites">
                    {answer.citations.map((citation) => (
                      <li key={citation.n}>
                        [{citation.n}] {citation.title}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {answer.grades.length > 0 && (
                <>
                  <span className="cn-run-label">{r.grades}</span>
                  <ol className="cn-run-grades">
                    {answer.grades.map((grade, at) => (
                      <li key={at}>
                        <b>
                          {fill(r.grading, { n: at + 1 })} · {fill(r.scores, { accuracy: grade.accuracy, citation: grade.citation })}
                        </b>
                        <ul className="cn-run-marks" aria-label={r.rubric}>
                          {grade.rubric.map((held, line) => (
                            <li key={line} className={held ? undefined : 'is-no'}>
                              {held ? '✓' : '✗'} {answer.kind === 'decline' ? kinds.decline : (answer.rubric[line] ?? `#${line + 1}`)}
                            </li>
                          ))}
                        </ul>
                        {grade.injection && <Badge tone="err">{r.injection}</Badge>}
                        {grade.rationale && <span>{grade.rationale}</span>}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          </Panel>
        ))}
      </div>
    </ConsolePage>
  );
}
