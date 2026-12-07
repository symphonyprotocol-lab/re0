'use client';

import { useId, useState } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Button, Checkbox, Field, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { Fine, KeyValues } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { ReasonAction } from '@/components/admin/list-client';
import { sendBountyAction } from '@/components/admin/bounty-actions';

/** The text for an error code of the review, appeal and payout actions. */
function useReviewError() {
  const { t } = useI18n();
  const own = t.consoleBountyReview.errors as Record<string, string>;
  const shared = t.console.errors as Record<string, string>;
  return (code: string) => own[code] ?? shared[code] ?? (code === 'network' ? t.console.errors.network : t.console.errors.generic);
}

/**
 * 确认过关, 驳回… and 要求补充… on one pass (admin-review). A decided pass
 * leaves the queue, so the page opens the next one.
 */
export function ReviewDecision({ entryId, canConfirm }: { entryId: string; canConfirm: boolean }) {
  const { t } = useI18n();
  const r = t.consoleBountyReview.review;
  const router = useRouter();
  const toast = useToast();
  const errorText = useReviewError();
  const [busy, setBusy] = useState(false);
  const endpoint = `/api/admin/bounties/entries/${entryId}/review`;
  const next = () => router.push('/admin/bounties/review');

  async function confirm() {
    setBusy(true);
    const result = await sendBountyAction(endpoint, 'POST', { action: 'approve' });
    setBusy(false);
    toast(result.ok ? r.approved : errorText(result.code));
    if (result.ok) next();
    router.refresh();
  }

  return (
    <div className="cn-rv-acts">
      <Button look="primary" small busy={busy} disabled={!canConfirm} onClick={confirm}>
        <CI name="check" />
        {r.approve}
      </Button>
      <ReasonAction
        endpoint={endpoint}
        payload={{ action: 'reject' }}
        look="danger"
        icon="x"
        label={r.reject.label}
        title={r.reject.title}
        subtitle={r.reject.body}
        danger
        footStart
        reason={{ min: 3, max: 300, required: true, label: r.reject.reason, note: r.reject.reasonNote }}
        confirmLabel={r.reject.confirm}
        errors={t.consoleBountyReview.errors}
        onDone={next}
      />
      <ReasonAction
        endpoint={endpoint}
        payload={{ action: 'more' }}
        look="text"
        icon="pen"
        label={r.ask.label}
        title={r.ask.title}
        subtitle={r.ask.body}
        footStart
        reason={{ min: 3, max: 300, required: true, label: r.ask.reason, note: r.ask.reasonNote }}
        confirmLabel={r.ask.confirm}
        errors={t.consoleBountyReview.errors}
      />
      <Fine>{r.fine}</Fine>
    </div>
  );
}

export interface AppealForm {
  id: string;
  kind: 'run' | 'rejection';
  /** A run's failed questions. */
  failed: { questionId: string; ordinal: number }[];
  passedCount: number;
  totalCount: number;
  /** Whether overturning to a pass needs one more place first. */
  needsPlace: boolean;
  bounty: { title: string; places: number; pool: number; reward: number; fee: number };
}

/**
 * The decision on one appeal (admin-appeals, appeal-full, appeal-full-ok):
 * for a failed run the questions to mark passed, then the note to the user,
 * then 改判 / 申诉成立 (or 加一个名额并改判… when every place is taken) and
 * 维持原结果.
 */
export function AppealDecision({ appeal }: { appeal: AppealForm }) {
  const { t, locale } = useI18n();
  const a = t.consoleBountyReview.appeals;
  const router = useRouter();
  const toast = useToast();
  const errorText = useReviewError();
  const noteId = `appeal-note-${useId().replace(/\W+/g, '')}`;
  const [ticked, setTicked] = useState<string[]>(appeal.failed.map((question) => question.questionId));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'overturn' | 'uphold' | null>(null);
  const [asking, setAsking] = useState(false);
  const n = (value: number) => formatNumber(value, locale);
  const run = appeal.kind === 'run';
  const allPass = run ? ticked.length === appeal.failed.length : true;
  const needsPlace = appeal.needsPlace && allPass;

  async function decide(decision: 'overturn' | 'uphold', addPlace = false) {
    const length = Array.from(note.trim()).length;
    if (length < 3 || length > 1000) {
      setError(t.consoleBountyReview.errors.note);
      setAsking(false);
      return;
    }
    if (decision === 'overturn' && run && ticked.length === 0) {
      setError(a.pickOne);
      return;
    }
    setBusy(decision);
    setError('');
    const payload = decision === 'overturn' ? { decision, note: note.trim(), questions: run ? ticked : undefined, addPlace } : { decision, note: note.trim() };
    const result = await sendBountyAction(`/api/admin/bounties/appeals/${appeal.id}`, 'POST', payload);
    setBusy(null);
    if (!result.ok) {
      if (result.code === 'places_full' && !addPlace) {
        setAsking(true);
        return;
      }
      setAsking(false);
      setError(errorText(result.code));
      return;
    }
    setAsking(false);
    const outcome = String(result.data.outcome ?? 'upheld') as keyof typeof a.outcomes;
    toast(a.outcomes[outcome] ?? a.outcomes.upheld);
    router.push('/admin/bounties/appeals');
    router.refresh();
  }

  return (
    <>
      {run &&
        appeal.failed.map((question) => (
          <Checkbox
            key={question.questionId}
            name="questions"
            checked={ticked.includes(question.questionId)}
            onChange={(event) => setTicked((list) => (event.target.checked ? [...list, question.questionId] : list.filter((id) => id !== question.questionId)))}
          >
            {fill(a.markPassed, { n: question.ordinal })}
            {appeal.failed.length === 1 && fill(a.markPassedAll, { passed: appeal.totalCount, total: appeal.totalCount })}
          </Checkbox>
        ))}
      <Field id={noteId} label={a.note} note={a.noteHint} error={error || undefined}>
        <Textarea id={noteId} rows={3} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={fieldNote(noteId)} />
      </Field>
      <div className="cn-rv-acts">
        {needsPlace ? (
          <Button look="primary" small onClick={() => setAsking(true)}>
            <CI name="plus" />
            {a.addAndOverturn}
          </Button>
        ) : (
          <Button look="primary" small busy={busy === 'overturn'} onClick={() => decide('overturn')}>
            <CI name="check" />
            {run ? a.overturnRun : a.overturnRejection}
          </Button>
        )}
        <Button small busy={busy === 'uphold'} onClick={() => decide('uphold')}>
          {a.uphold}
        </Button>
        {!appeal.needsPlace && <Fine>{a.fine}</Fine>}
      </div>
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        icon="plus"
        title={a.addPlace.title}
        subtitle={fill(a.addPlace.body, { bounty: appeal.bounty.title })}
        footer={
          <>
            <Button data-autofocus="" onClick={() => setAsking(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button look="primary" busy={busy === 'overturn'} onClick={() => decide('overturn', true)}>
              <CI name="check" />
              {a.addPlace.confirm}
            </Button>
          </>
        }
      >
        <KeyValues
          items={[
            [a.addPlace.places, <>{n(appeal.bounty.places)} → <b>{n(appeal.bounty.places + 1)}</b></>],
            [a.addPlace.pool, <>{n(appeal.bounty.pool)} → <b>{n(appeal.bounty.pool + appeal.bounty.reward)}</b> credits</>],
            [a.addPlace.run, fill(a.addPlace.runValue, { reward: n(appeal.bounty.reward) })],
            [a.addPlace.fee, fill(a.addPlace.feeValue, { fee: n(appeal.bounty.fee) })],
          ]}
        />
        <Fine>{a.addPlace.fine}</Fine>
      </Modal>
    </>
  );
}

/** 批准发放 and 暂缓 on a confirmed pass (admin-payout); a held one can also be rejected. */
export function PayoutActions({ entryId, held }: { entryId: string; held: boolean }) {
  const { t } = useI18n();
  const p = t.consoleBountyReview.payouts;
  const r = t.consoleBountyReview.review;
  const router = useRouter();
  const toast = useToast();
  const errorText = useReviewError();
  const [busy, setBusy] = useState(false);

  async function approve() {
    setBusy(true);
    const result = await sendBountyAction(`/api/admin/bounties/entries/${entryId}/award`, 'POST', { action: 'award' });
    setBusy(false);
    toast(result.ok ? p.awarded : errorText(result.code));
    router.refresh();
  }

  return (
    <>
      <Button look="primary" small busy={busy} onClick={approve}>
        {p.approve}
      </Button>
      {!held && (
        <ReasonAction
          endpoint={`/api/admin/bounties/entries/${entryId}/award`}
          payload={{ action: 'hold' }}
          look="text"
          triggerDanger={false}
          label={p.hold.label}
          title={p.hold.title}
          subtitle={p.hold.body}
          dialogIcon="pause"
          footStart
          reason={{ min: 3, max: 300, required: true, label: p.hold.reason, note: p.hold.reasonNote }}
          confirmLabel={p.hold.confirm}
          errors={t.consoleBountyReview.errors}
        />
      )}
      {held && (
        <ReasonAction
          endpoint={`/api/admin/bounties/entries/${entryId}/review`}
          payload={{ action: 'reject' }}
          look="text"
          label={p.reject}
          title={r.reject.title}
          subtitle={r.reject.body}
          dialogIcon="x"
          danger
          footStart
          reason={{ min: 3, max: 300, required: true, label: r.reject.reason, note: r.reject.reasonNote }}
          confirmLabel={r.reject.confirm}
          errors={t.consoleBountyReview.errors}
        />
      )}
    </>
  );
}

/** 重复领奖，扣回… on a payout record (§5.4 B). */
export function DuplicateClawback({ entryId }: { entryId: string }) {
  const { t } = useI18n();
  const d = t.consoleBountyReview.payoutRewards.duplicate;
  return (
    <ReasonAction
      endpoint={`/api/admin/bounties/entries/${entryId}/duplicate`}
      look="text"
      label={d.label}
      title={d.title}
      subtitle={d.body}
      dialogIcon="coins"
      danger
      footStart
      reason={{ min: 3, max: 300, required: true, label: d.reason, note: d.reasonNote }}
      confirmLabel={d.confirm}
      errors={t.consoleBountyReview.errors}
    />
  );
}
