'use client';

import { useId, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Badge, Button, Field, Input, Note } from '@/components/ui/kit/parts';
import { Fine, Panel, TextAction, textActionClass } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { sendBountyAction } from '@/components/admin/bounty-actions';
import { RUN_STATUS_TONES } from '@/components/admin/bounty-kit';
import type { RunStatus } from '@/lib/domain/bounty';

export interface TrialItem {
  id: string;
  status: RunStatus;
  ree: string;
  score: number | null;
  passedCount: number | null;
  totalCount: number;
}

/**
 * The editor's 试跑 (docs/design/bounties.md §9): the saved questions run
 * against a Ree an administrator names, paid by re0; each trial run links to
 * its answers and gradings.
 */
export function BountyTrials({ bountyId, title, trials: initial, blocked }: { bountyId: string; title: string; trials: TrialItem[]; blocked: string | null }) {
  const { t } = useI18n();
  const r = t.consoleBounties.trials;
  const id = useId();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [ree, setRee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Kept here, not refreshed from the server: reloading the editor would read (and audit) its questions again. */
  const [trials, setTrials] = useState(initial);

  async function start() {
    setBusy(true);
    setError(null);
    const result = await sendBountyAction(`/api/admin/bounties/${bountyId}/trials`, 'POST', { ree: ree.trim() });
    setBusy(false);
    if (!result.ok) {
      const errors = r.errors as Record<string, string>;
      setError(errors[result.code] ?? (result.code === 'network' ? t.common.errors.network : t.common.errors.generic));
      return;
    }
    setTrials((current) => [{ id: String(result.data.runId), status: 'queued', ree: ree.trim(), score: null, passedCount: null, totalCount: 0 }, ...current]);
    setOpen(false);
    setRee('');
    toast(r.started);
  }

  return (
    <Panel
      title={r.title}
      actions={
        <TextAction disabled={Boolean(blocked)} title={blocked ?? undefined} onClick={() => setOpen(true)}>
          <CI name="flask" />
          {r.start}
        </TextAction>
      }
    >
      <Fine>{blocked ?? r.hint}</Fine>
      {trials.length === 0 ? (
        <Fine>{r.empty}</Fine>
      ) : (
        <ul className="cn-bt-trials">
          {trials.map((trial) => (
            <li key={trial.id}>
              <span className="cn-bt-trial-ree">{trial.ree}</span>
              <Badge tone={RUN_STATUS_TONES[trial.status]}>{r.statuses[trial.status]}</Badge>
              {trial.score !== null && <span className="ui-fine">{fill(r.score, { score: trial.score, n: trial.passedCount ?? 0, total: trial.totalCount })}</span>}
              <Link className={textActionClass()} href={`/admin/bounties/${bountyId}/runs/${trial.id}`}>
                {r.view}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={open}
        icon="flask"
        footStart
        title={fill(r.dialog.title, { title })}
        subtitle={r.dialog.body}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t.common.actions.cancel}</Button>
            <Button look="primary" busy={busy} disabled={!ree.trim()} onClick={start}>
              {r.dialog.confirm}
            </Button>
          </>
        }
      >
        <Field id={`${id}-ree`} label={r.dialog.ree}>
          <Input id={`${id}-ree`} data-autofocus="" autoComplete="off" placeholder={r.dialog.placeholder} value={ree} onChange={(event) => setRee(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && ree.trim() && !event.nativeEvent.isComposing && start()} />
        </Field>
        {error && (
          <Note tone="err" role="alert">
            {error}
          </Note>
        )}
      </Modal>
    </Panel>
  );
}
