'use client';

import { useCallback, useEffect, useState } from 'react';
import { AddKnowledgeModal } from '@/components/knowledge/add-knowledge';
import { KnowledgeDialogs, isBusy, reprocessCost, type ActionItem, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { SOURCE_ICONS } from '@/components/knowledge/shared';
import { failureLabel, StatusBadge } from '@/components/knowledge/status-badge';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, IconButton, Loading, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { latestRequest } from '@/lib/client/latest';
import { api } from '@/lib/client/upload';
import { TRASH_RETENTION_DAYS } from '@/lib/constants';
import '@/components/knowledge/ree-knowledge.css';

type Item = ActionItem & { error: string | null };
type Listed = { items: Item[]; total: number; counts: { ready: number; processing: number; failed: number; all: number } };

/**
 * The knowledge of a Ree just created: what was added and how far it has
 * got. Adding, retrying and removing are the library's own; everything else
 * is there. While something is processing, it is read again every 3 seconds.
 */
export function KnowledgeStep({ reeId }: { reeId: string }) {
  const { t, locale } = useI18n();
  const a = t.reeCreate.after;
  const k = t.knowledge;
  const toast = useToast();
  const [data, setData] = useState<Listed | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [listRequest] = useState(latestRequest);

  const load = useCallback(async () => {
    const current = listRequest();
    const result = await api<Listed>(`/api/rees/${reeId}/knowledge?size=100`);
    if (!current()) return;
    setFailed(!result.ok);
    if (result.ok) setData(result.data);
  }, [reeId, listRequest]);

  useEffect(() => {
    void load();
  }, [load]);
  const busy = (data?.counts.processing ?? 0) > 0 || (data?.items.some(isBusy) ?? false);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [busy, load]);

  const n = (value: number) => formatNumber(value, locale);
  const source = ({ error: _error, ...item }: Item): ActionItem => item;

  return (
    <section className="ui-card rform-section" aria-labelledby="rnew-knowledge-title">
      <div>
        <h2 id="rnew-knowledge-title" className="ui-h3">
          {a.knowledgeTitle}
        </h2>
        <p className="ui-small">{a.knowledgeLede}</p>
      </div>
      <Note>{fill(a.costs, { days: TRASH_RETENTION_DAYS })}</Note>
      <div className="rform-row rnew-tools">
        <Button look="dark" icon="plus" onClick={() => setAdding(true)}>
          {a.add}
        </Button>
        <Link href={`/rees/${reeId}/knowledge`} className="ui-link">
          {a.all}
        </Link>
      </div>
      {failed && (
        <Note tone="err" role="alert">
          {a.listFailed} {data && a.stale}{' '}
          <button type="button" className="ui-link" onClick={() => void load()}>
            {t.common.actions.retry}
          </button>
        </Note>
      )}
      {!data && !failed && <Loading>{t.common.actions.loading}</Loading>}
      <p className="ui-small" role="status">
        {data && data.counts.all > 0 && fill(a.summary, { total: n(data.counts.all), ready: n(data.counts.ready), busy: n(data.counts.processing), failed: n(data.counts.failed) })}
      </p>
      {data && data.items.length > 0 && (
        <ul className="rnew-sources" aria-label={a.listTitle}>
          {data.items.map((item) => (
            <li key={item.id}>
              <Icon name={SOURCE_ICONS[item.kind]} className="" />
              <div>
                <b>{item.title}</b>
                {item.status === 'failed' ? (
                  <p className="ui-small">
                    {failureLabel(t, item.error)}{' '}
                    <button type="button" className="ui-link" onClick={() => setDialog({ type: 'confirm', action: 'reprocess', items: [source(item)] })}>
                      {fill(k.retry, { credits: n(reprocessCost(item)) })}
                    </button>
                  </p>
                ) : (
                  <p className="ui-small">{t.common.kinds[item.kind]}</p>
                )}
              </div>
              <StatusBadge status={item.status} />
              <IconButton flat icon="trash" label={fill(a.remove, { title: item.title })} disabled={isBusy(item)} onClick={() => setDialog({ type: 'confirm', action: 'trash', items: [source(item)] })} />
            </li>
          ))}
        </ul>
      )}
      <AddKnowledgeModal
        open={adding}
        reeId={reeId}
        onClose={() => setAdding(false)}
        onAdded={() => {
          setAdding(false);
          toast(k.addModal.added);
          void load();
        }}
        onUnsure={() => void load()}
      />
      <KnowledgeDialogs
        reeId={reeId}
        dialog={dialog}
        onClose={() => setDialog(null)}
        onDone={(message) => {
          setDialog(null);
          toast(message);
          void load();
        }}
      />
    </section>
  );
}
