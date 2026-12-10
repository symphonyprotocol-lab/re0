'use client';

import { useEffect, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, IconButton, Note } from '@/components/ui/kit/parts';
import { CopyField } from '@/components/ui/kit/copy-field';
import { TextAction, textActionClass } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { qrFor, shareFailed, shareLink, type DrawnQr, type ShareState } from '@/components/content/share-state';
import './share-button.css';

/**
 * 分享 and its window: the share page's link, a QR code to scan or download,
 * and the system's own sharing where the browser has it. When there is no
 * share page, the window says why. Pass `settingsHref` only to the Ree's
 * owner: it shows when they can change that there.
 *
 * `state` comes from the Ree's own fields (`shareStateOf`); it is `public`
 * outright only where every Ree listed is public and published.
 *
 * `look`: an icon, or a button with its words (`label`, else 分享).
 * `named` puts the Ree's name in the title, away from its own page.
 */
export function ShareButton({ ree, state, settingsHref, look = 'icon', label, named = false }: {
  ree: { name: string; slug: string };
  state: ShareState;
  settingsHref?: string;
  /** `raised`: the icon on a card's white, with a shadow (the Ree page's header). `secondary`: the words on a `.bt2` (a Ree's own header). */
  look?: 'icon' | 'raised' | 'button' | 'secondary';
  label?: string;
  named?: boolean;
}) {
  const { t } = useI18n();
  const d = t.share.dialog;
  const s = t.content.share;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState('');
  const [drawn, setDrawn] = useState<DrawnQr | null>(null);
  const [canShare, setCanShare] = useState(false);
  /* 复制 failed: said in the window, in amber (v47 dlg-copy), until it is opened again or a copy works. */
  const [copyFailed, setCopyFailed] = useState(false);
  const text = label ?? t.share.button;
  const shared = state === 'public';
  /* Worked out each time, never kept: another Ree or state never shows this one's link or code. */
  const link = origin ? shareLink(origin, ree.slug, state) : null;
  const qr = qrFor(link, drawn);

  useEffect(() => {
    if (!open) return;
    setCopyFailed(false);
    setOrigin(window.location.origin);
    setCanShare(typeof navigator.share === 'function');
  }, [open]);
  useEffect(() => {
    if (!open || !link) return;
    let live = true;
    const done = (image: string | null) => live && setDrawn({ link, image });
    void import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(link, { margin: 1, width: 480, errorCorrectionLevel: 'M' }))
      .then(done, () => done(null));
    return () => {
      live = false;
    };
  }, [open, link]);

  async function systemShare() {
    if (!link) return;
    try {
      await navigator.share({ title: ree.name, text: fill(d.text, { name: ree.name }), url: link });
    } catch (error) {
      if (shareFailed(error)) toast(t.common.errors.generic);
    }
  }

  const why = { unpublished: [s.unpublishedTitle, s.unpublishedBody], private: [d.privateTitle, d.privateBody], moderated: [s.moderatedTitle, d.moderatedBody], deleted: [s.moderatedTitle, s.deletedBody] };
  const [title, body] = state === 'public' ? [named ? fill(d.titleNamed, { name: ree.name }) : d.title, ''] : why[state];

  return (
    <>
      {look === 'icon' || look === 'raised' ? (
        <IconButton icon="share" flat className={look === 'raised' ? 'sharebtn-raised' : undefined} label={text} onClick={() => setOpen(true)} />
      ) : (
        <Button look={look === 'secondary' ? 'secondary' : 'white'} small icon="share" onClick={() => setOpen(true)}>
          {text}
        </Button>
      )}
      {/* v47 shareDlg: the link to copy, the code to scan, then 更多分享方式 and 打开分享页; a lock and the reason when it cannot be shared. */}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        icon={shared ? 'share' : 'lock'}
        small
        title={title}
        subtitle={shared ? d.subtitle : undefined}
        footer={
          shared ? (
            <>
              {canShare && (
                <TextAction disabled={!link} onClick={() => void systemShare()}>
                  <Icon name="share" className="" />
                  {d.system}
                </TextAction>
              )}
              <span className="sharebox-gap" aria-hidden="true" />
              <Link href={`/s/${ree.slug}`} className={buttonClass('primary')} onClick={() => setOpen(false)}>
                {d.open}
                <Icon name="arrow" className="" />
              </Link>
            </>
          ) : (state === 'private' || state === 'unpublished') && settingsHref ? (
            <Link href={settingsHref} className={buttonClass('primary')} onClick={() => setOpen(false)}>
              {d.goSettings}
            </Link>
          ) : (
            <Button look="white" onClick={() => setOpen(false)}>
              {s.gotIt}
            </Button>
          )
        }
      >
        {shared ? (
          <div className="sharebox">
            <CopyField label={d.link} value={link ?? ''} copyLabel={d.copy} copied={d.copied} failed={d.copyFailed} onResult={(copied) => setCopyFailed(!copied)} />
            {copyFailed && (
              <Note tone="warn" icon="alert" role="alert">
                {d.copyFailed}
              </Note>
            )}
            <div className="sharebox-qr">
              <span className="sharebox-code">
                {qr.state === 'ready' ? (
                  // eslint-disable-next-line @next/next/no-img-element -- drawn in the browser
                  <img src={qr.image} alt={fill(d.qrAlt, { name: ree.name })} />
                ) : qr.state === 'failed' ? (
                  <Icon name="qr" className="" />
                ) : (
                  <i className="ui-spinner" aria-hidden="true" />
                )}
              </span>
              <div>
                <b>{d.qr}</b>
                <p role="status">{qr.state === 'ready' ? d.qrHint : qr.state === 'failed' ? s.qrFailed : s.qrLoading}</p>
                {qr.state === 'ready' && (
                  <a href={qr.image} download={`${ree.slug}-share-qr.png`} className={textActionClass()}>
                    {d.downloadQr}
                  </a>
                )}
              </div>
            </div>
          </div>
        ) : (
          <p>{body}</p>
        )}
      </Dialog>
    </>
  );
}
