'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AdminPublicQa } from '@/lib/services/public-qa';
import { useI18n } from '@/i18n/client';
import { Badge, StateCard } from '@/components/ui/kit/parts';
import { DataTable, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import '@/components/admin/cn-rees.css';

/**
 * A Ree's public answers in the console (the mockup's r-qa), reported ones
 * first, with why a hidden one is hidden. An administrator hides a
 * published answer or restores one an administrator or reports hid -- the
 * owner's hiding stands (both in the management log). `compact` is the
 * overview's: the question, its status and the action.
 */
export function ReePublicQaTable({ reeId, rows, compact = false }: { reeId: string; rows: AdminPublicQa[]; compact?: boolean }) {
  const { t } = useI18n();
  const r = t.consoleRees.ree.qa;
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function set(row: AdminPublicQa, show: boolean) {
    setBusy(row.id);
    try {
      const response = await fetch(`/api/admin/rees/${reeId}/public-qa/${row.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ show }) });
      toast(response.ok ? (show ? r.restored : r.hiddenDone) : r.stale);
      router.refresh();
    } catch {
      toast(t.common.errors.generic);
    } finally {
      setBusy(null);
    }
  }

  const question = (row: AdminPublicQa) => (
    <>
      {row.question}
      {row.followup && (
        <>
          {' '}
          <Badge>{r.followup}</Badge>
        </>
      )}
      {row.postHidden && <small className="cn-rees-warn">{r.postHidden}</small>}
    </>
  );
  const status = (row: AdminPublicQa) =>
    row.status === 'published' ? <Badge tone="ok">{r.status.published}</Badge> : <Badge>{row.hiddenBy ? r.hiddenBy[row.hiddenBy] : r.status.hidden}</Badge>;
  const action = (row: AdminPublicQa) =>
    row.status === 'published' ? (
      <TextAction disabled={busy === row.id} onClick={() => void set(row, false)}>
        {r.hide}
      </TextAction>
    ) : row.hiddenBy !== 'owner' ? (
      <TextAction disabled={busy === row.id} onClick={() => void set(row, true)}>
        {r.restore}
      </TextAction>
    ) : (
      <span className="ui-fine">{r.ownerHidden}</span>
    );

  if (compact)
    return (
      <DataTable
        className="cn-rees-inner"
        label={r.title}
        columns={[{ label: r.columns.question, width: 2 }, { label: r.columns.status, width: 1 }, { label: '', width: 1, actions: true }]}
        rows={rows.slice(0, 5).map((row) => [question(row), status(row), action(row)])}
      />
    );
  return (
    <DataTable
      label={r.title}
      columns={[{ label: r.columns.question, width: 1.6 }, { label: r.columns.answer, width: 2 }, { label: r.columns.status, width: 0.8 }, { label: r.columns.reports, width: 0.5 }, { label: '', width: 0.8, actions: true }]}
      rows={rows.map((row) => [question(row), <span key="answer" className="cn-rees-clip">{row.answer}</span>, status(row), row.reports, action(row)])}
    />
  );
}

/** The 公开问答 tab: what it lists, then the table; with none, 还没有公开问答. */
export function ReePublicQaTab({ reeId, rows }: { reeId: string; rows: AdminPublicQa[] }) {
  const { t } = useI18n();
  const r = t.consoleRees.ree.qa;
  if (!rows.length) return <StateCard icon="chat" title={r.empty} />;
  return (
    <section className="cn-stack">
      <p className="ui-fine">{r.lede}</p>
      <ReePublicQaTable reeId={reeId} rows={rows} />
    </section>
  );
}
