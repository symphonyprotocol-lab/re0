'use client';

import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Field, IconButton, Input } from '@/components/ui/kit/parts';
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
  /** `raised`: the icon on a card's white, with a shadow (the Ree page's header). */
  look?: 'icon' | 'raised' | 'button';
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
  const input = useRef<HTMLInputElement>(null);
  const text = label ?? t.share.button;
  const shared = state === 'public';
  /* Worked out each time, never kept: another Ree or state never shows this one's link or code. */
  const link = origin ? shareLink(origin, ree.slug, state) : null;
  const qr = qrFor(link, drawn);

  useEffect(() => {
    if (!open) return;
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

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast(d.copied);
    } catch {
      input.current?.select();
      toast(d.copyFailed);
    }
  }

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
      {look !== 'button' ? (
        <IconButton icon="share" flat className={look === 'raised' ? 'sharebtn-raised' : undefined} label={text} onClick={() => setOpen(true)} />
      ) : (
        <Button look="white" small icon="share" onClick={() => setOpen(true)}>
          {text}
        </Button>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        icon="share"
        title={title}
        subtitle={shared ? d.subtitle : ree.name}
        footer={
          shared ? (
            <>
              {canShare && (
                <Button look="white" icon="share" disabled={!link} onClick={() => void systemShare()}>
                  {d.system}
                </Button>
              )}
              <Link href={`/s/${ree.slug}`} className={buttonClass('white')} onClick={() => setOpen(false)}>
                <Icon name="external" className="" />
                {d.open}
              </Link>
            </>
          ) : (
            (state === 'private' || state === 'unpublished') &&
            settingsHref && (
              <Link href={settingsHref} className={buttonClass('primary')} onClick={() => setOpen(false)}>
                <Icon name="settings" className="" />
                {d.goSettings}
              </Link>
            )
          )
        }
      >
        {shared ? (
          <div className="sharebox">
            <Field id={`share-${ree.slug}`} label={d.link}>
              <div className="sharebox-link">
                <Input id={`share-${ree.slug}`} ref={input} value={link ?? ''} readOnly onFocus={(event) => event.currentTarget.select()} />
                <Button look="primary" icon="copy" disabled={!link} onClick={() => void copy()}>
                  {d.copy}
                </Button>
              </div>
            </Field>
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
                <h3 className="ui-h3">{d.qr}</h3>
                <p className="ui-small" role="status">
                  {qr.state === 'ready' ? d.qrHint : qr.state === 'failed' ? s.qrFailed : s.qrLoading}
                </p>
                {qr.state === 'ready' && (
                  <a href={qr.image} download={`${ree.slug}-share-qr.png`} className={buttonClass('white', { small: true })}>
                    <Icon name="download" className="" />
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
