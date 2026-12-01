'use client';

import { useId } from 'react';
import { locatorLabel, type CitationSnapshot } from '@/lib/domain/answer';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, IconButton, ReeMarkAvatar, type ReeMark } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useToast } from '@/components/ui/toast';
import { useNativeDialog } from '@/components/ui/use-native-dialog';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import './source-panel.css';

/**
 * 答案，从这里来: the passage an answer cited, as it was when it was written
 * (never the whole source), where it is, and the Ree it came from. It opens
 * over the page from the right; closing it goes back to the number that
 * opened it. `citation` null is closed. `ree` null: that Ree was deleted.
 *
 * `canOpen`: the viewer manages the knowledge, so 打开来源 opens it. The
 * source's own page checks that again.
 */
export function SourcePanel({ citation, ree, canOpen = false, onClose }: {
  citation: CitationSnapshot | null;
  ree: ReeMark | null;
  canOpen?: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const d = t.chat.drawer;
  const toast = useToast();
  const titleId = useId();
  const dialog = useNativeDialog(Boolean(citation), onClose);
  const where = citation ? locatorLabel(citation.locator, locale) : '';
  return (
    <dialog {...dialog} aria-labelledby={citation ? titleId : undefined} className={`${UI_ROOT} srcp`}>
      {citation && (
        <div className="srcp-in">
          <header className="srcp-head">
            <h2 id={titleId}>{d.title}</h2>
            <IconButton icon="close" flat label={t.common.actions.close} onClick={onClose} />
          </header>
          <div className="srcp-ree">
            {ree && <ReeMarkAvatar ree={ree} size={36} />}
            <span>
              <b>{ree?.name ?? t.chat.removedRee}</b>
              <small>{[fill(d.source, { n: citation.index }), t.common.kinds[citation.kind], where].filter(Boolean).join(' · ')}</small>
            </span>
          </div>
          <p className="srcp-title">{citation.title}</p>
          <blockquote className="srcp-text" tabIndex={0}>
            {citation.excerpt}
          </blockquote>
          <p className="ui-small">{d.note}</p>
          <div className="srcp-actions">
            {canOpen && ree && (
              <Link className={buttonClass('secondary')} href={`/rees/${ree.id}/knowledge/${citation.knowledgeId}${citation.locator.time !== undefined ? `?t=${Math.floor(citation.locator.time)}` : ''}`}>
                <Icon name="external" className="" />
                {d.open}
              </Link>
            )}
            <Button
              icon="copy"
              onClick={() =>
                void navigator.clipboard
                  .writeText(`${citation.title}${where ? ` · ${where}` : ''}\n${citation.excerpt}`)
                  .then(() => toast(t.common.actions.copied), () => toast(t.common.errors.generic))
              }
            >
              {d.copy}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
