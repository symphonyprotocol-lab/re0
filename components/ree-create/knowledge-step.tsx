'use client';

import { useCallback, useEffect, useState } from 'react';
import { AddKnowledgePanel } from '@/components/knowledge/add-knowledge-panel';
import { KnowledgeDialogs, isBusy, type ActionItem, type Dialog } from '@/components/knowledge/knowledge-dialogs';
import { SOURCE_ICONS } from '@/components/knowledge/shared';
import { failureLabel } from '@/components/knowledge/status-badge';
import { StepCard } from '@/components/ree-create/frame';
import { Icon } from '@/components/ui/icons';
import { IconButton, Loading, Note } from '@/components/ui/kit/parts';
import { UploadRow, UploadRows, type UploadState } from '@/components/ui/kit/upload-rows';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber, plural } from '@/i18n/format';
import { latestRequest } from '@/lib/client/latest';
import { api } from '@/lib/client/upload';
import '@/components/knowledge/ree-knowledge.css';

export type KnowledgeItem = ActionItem & { error: string | null; source: string | null; pages?: number | null };
export type KnowledgeList = { items: KnowledgeItem[]; total: number; counts: { ready: number; processing: number; failed: number; all: number } };

/**
 * The knowledge of a Ree just created, oldest first, as every step reads
 * it: step 1 lists it, step 3 and the publish check count it. While
 * something is processing, it is read again every 3 seconds.
 */
export function useKnowledge(reeId: string) {
  const [data, setData] = useState<KnowledgeList | null>(null);
  const [failed, setFailed] = useState(false);
  const [listRequest] = useState(latestRequest);
  const load = useCallback(async () => {
    const current = listRequest();
    const result = await api<KnowledgeList>(`/api/rees/${reeId}/knowledge?size=100&sort=old`);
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
  return { data, failed, load };
}

const STATE: Record<string, UploadState> = { ready: 'ok', failed: 'fail', processing: 'proc', pending: 'proc' };

/** Step 1 (mock `#mine-new`): add knowledge, and what was added and how far it has got. */
export function KnowledgeStep({ reeId, knowledge }: { reeId: string; knowledge: ReturnType<typeof useKnowledge> }) {
  const { t, locale } = useI18n();
  const a = t.reeCreate.after;
  const w = t.reeCreate.wizard;
  const k = t.knowledge;
  const toast = useToast();
  const { data, failed, load } = knowledge;
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const n = (value: number) => formatNumber(value, locale);
  const source = ({ error: _error, source: _source, pages: _pages, ...item }: KnowledgeItem): ActionItem => item;
  const kind = (item: KnowledgeItem) => w.kinds[item.kind];
  /* Audio being processed is being transcribed (mock `.up.asr`); the list has no time estimate, so none is shown. */
  const transcribing = (item: KnowledgeItem) => item.kind === 'audio' && item.status === 'processing';
  const status = (item: KnowledgeItem) =>
    item.status === 'failed' ? failureLabel(t, item.error) : transcribing(item) ? w.transcribing : fill(item.status === 'ready' ? w.ready : item.status === 'pending' ? w.queued : w.busy, { kind: item.status === 'ready' && item.pages ? fill(plural(item.pages, k.lib.pages), { n: n(item.pages) }) : kind(item) });
  const size = (item: KnowledgeItem) => (item.fileSize ? formatBytes(item.fileSize) : item.kind === 'text' && item.chars > 0 ? fill(w.chars, { count: n(item.chars) }) : undefined);
  const web = (item: KnowledgeItem) => item.kind === 'page' || item.kind === 'site' || item.kind === 'github';

  return (
    <StepCard id="rnew-knowledge-title" title={w.knowledgeTitle} lede={w.knowledgeLede}>
      <AddKnowledgePanel
        reeId={reeId}
        bare
        carry
        onAdded={() => {
          toast(k.addModal.added);
          void load();
        }}
        onUnsure={() => void load()}
        tip={
          <p className="rnew-tip">
            <Icon name="shield" className="" />
            {w.rights}
          </p>
        }
        after={
          <>
            {failed && (
              <Note tone="err" role="alert">
                {a.listFailed} {data && a.stale}{' '}
                <button type="button" className="ui-link" onClick={() => void load()}>
                  {t.common.actions.retry}
                </button>
              </Note>
            )}
            {!data && !failed && <Loading>{t.common.actions.loading}</Loading>}
            {data && data.items.length > 0 && (
              <UploadRows
                label={w.listTitle}
                title={`${w.listTitle} · ${n(data.counts.all)}`}
                summary={<span role="status">{fill(w.summary, { ready: n(data.counts.ready), busy: n(data.counts.processing), failed: n(data.counts.failed) })}</span>}
              >
                {data.items.map((item) => (
                  <UploadRow
                    key={item.id}
                    state={transcribing(item) ? 'asr' : (STATE[item.status] ?? 'proc')}
                    icon={SOURCE_ICONS[item.kind]}
                    name={item.title}
                    size={size(item)}
                    url={web(item) && item.source ? item.source.replace(/^https?:\/\//, '') : undefined}
                    status={status(item)}
                    actions={
                      <>
                        {item.status === 'failed' && (
                          <button type="button" className="ui-up-act" onClick={() => setDialog({ type: 'confirm', action: 'reprocess', items: [source(item)] })}>
                            <Icon name="refresh" className="" />
                            {w.retry}
                          </button>
                        )}
                        <IconButton flat icon="trash" label={fill(a.remove, { title: item.title })} disabled={isBusy(item)} onClick={() => setDialog({ type: 'confirm', action: 'trash', items: [source(item)] })} />
                      </>
                    }
                  />
                ))}
              </UploadRows>
            )}
          </>
        }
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
    </StepCard>
  );
}
