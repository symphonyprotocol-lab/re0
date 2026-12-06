'use client';

import type { ReactNode } from 'react';
import { SOURCE_ICONS } from '@/components/knowledge/shared';
import type { KnowledgeItem, KnowledgeList } from '@/components/ree-create/knowledge-step';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatBytes, formatNumber } from '@/i18n/format';

const WEB = new Set(['page', 'site', 'github']);

/**
 * What 发布… opens (mock `#mine-check`): the Ree's sources, uploads apart
 * from the web, and the readiness line, then the confirmation. Only what
 * the site knows is shown: there is no source-policy table and no
 * self-test on this branch, so their groups and the QA section are not
 * drawn (gaps in the redesign report).
 */
export function PublishCheck({ open, name, fee, knowledge, ready, busy, onClose, onConfirm }: {
  open: boolean;
  name: string;
  fee: number;
  knowledge: KnowledgeList | null;
  /** The readiness line from step 3. */
  ready: ReactNode;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t, locale } = useI18n();
  const w = t.reeCreate.wizard;
  const a = t.reeCreate.after;
  const n = (value: number) => formatNumber(value, locale);
  const items = knowledge?.items ?? [];
  const uploads = items.filter((item) => !WEB.has(item.kind));
  const web = items.filter((item) => WEB.has(item.kind));
  const meta = (item: KnowledgeItem) => [item.fileSize ? formatBytes(item.fileSize) : null, item.kind === 'text' && item.chars > 0 ? fill(w.chars, { count: n(item.chars) }) : null, t.common.status[item.status as keyof typeof t.common.status] ?? null].filter(Boolean).join(' · ');
  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      icon="globe"
      title={fill(w.checkTitle, { name })}
      subtitle={fill(w.checkLede, { fee: n(fee) })}
      footer={
        <>
          <span className="rnew-sp" />
          <Button look="white" data-autofocus="" disabled={busy} onClick={onClose}>
            {w.notNow}
          </Button>
          <Button look="primary" icon="globe" busy={busy} onClick={onConfirm}>
            {busy ? a.publishing : w.publish}
          </Button>
        </>
      }
    >
      <div className="rnew-check">
        <section>
          <h3>
            {w.sources}
            {items.length > 0 && <small>{fill(w.sourcesCount, { count: n(items.length) })}</small>}
          </h3>
          {items.length === 0 && <Note tone="warn">{w.noKnowledge}</Note>}
          {uploads.length > 0 && (
            <div className="rnew-srcs">
              <div className="rnew-sg is-upl">
                <Icon name="upload" className="" />
                <b>{fill(w.uploaded, { count: n(uploads.length) })}</b>
              </div>
              <ul>
                {uploads.map((item) => (
                  <li key={item.id} className="rnew-srow">
                    <span className="rnew-srow-t">
                      <Icon name={SOURCE_ICONS[item.kind]} className="" />
                      {item.title}
                    </span>
                    <span className="rnew-pol is-upl">{item.kind === 'text' ? w.text : w.file}</span>
                    <span className="rnew-srow-u is-meta">{meta(item)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {web.length > 0 && (
            <>
              <p className="rnew-check-sub">{fill(w.fromWeb, { count: n(web.length) })}</p>
              <div className="rnew-srcs">
                <ul>
                  {web.map((item) => (
                    <li key={item.id} className="rnew-srow">
                      <span className="rnew-srow-t">
                        <Icon name={SOURCE_ICONS[item.kind]} className="" />
                        {item.title}
                      </span>
                      <span className="rnew-pol">{t.common.kinds[item.kind]}</span>
                      {item.source && <span className="rnew-srow-u">{item.source.replace(/^https?:\/\//, '')}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </section>
        <section>{ready}</section>
      </div>
    </Dialog>
  );
}
