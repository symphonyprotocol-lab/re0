'use client';

import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Field, IconButton, Input } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import './share-button.css';

/** `unpublished`: public, but not published yet. Only a public, published Ree has a share page. */
export type ShareState = 'public' | 'unpublished' | 'private' | 'moderated';

/**
 * 分享 and its window: the share page's link, a QR code to scan or download,
 * and the system's own sharing where the browser has it. When there is no
 * share page, the window says why, and points its owner to `settingsHref`
 * if they can change that there.
 *
 * `look`: an icon, or a button with its words (`label`, else 分享).
 * `named` puts the Ree's name in the title, away from its own page.
 */
export function ShareButton({ ree, state = 'public', settingsHref, look = 'icon', label, named = false }: {
  ree: { name: string; slug: string };
  state?: ShareState;
  settingsHref?: string;
  look?: 'icon' | 'button';
  label?: string;
  named?: boolean;
}) {
  const { t } = useI18n();
  const d = t.share.dialog;
  const s = t.content.share;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const text = label ?? t.share.button;
  const shared = state === 'public';

  useEffect(() => {
    if (!open || !shared) return;
    const link = `${window.location.origin}/s/${ree.slug}`;
    setUrl(link);
    setCanShare(typeof navigator.share === 'function');
    setQr(null);
    let live = true;
    void import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(link, { margin: 1, width: 480, errorCorrectionLevel: 'M' }))
      .then((data) => live && setQr(data))
      .catch(() => live && setQr(null));
    return () => {
      live = false;
    };
  }, [open, shared, ree.slug]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast(d.copied);
    } catch {
      input.current?.select();
      toast(d.copyFailed);
    }
  }

  const why = { unpublished: [s.unpublishedTitle, s.unpublishedBody], private: [d.privateTitle, d.privateBody], moderated: [s.moderatedTitle, d.moderatedBody] };
  const [title, body] = state === 'public' ? [named ? fill(d.titleNamed, { name: ree.name }) : d.title, ''] : why[state];

  return (
    <>
      {look === 'icon' ? (
        <IconButton icon="share" flat label={text} onClick={() => setOpen(true)} />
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
                /* Rejects when the sheet is closed without sharing. */
                <Button look="white" icon="share" onClick={() => void navigator.share({ title: ree.name, text: fill(d.text, { name: ree.name }), url }).catch(() => undefined)}>
                  {d.system}
                </Button>
              )}
              <Link href={`/s/${ree.slug}`} className={buttonClass('white')} onClick={() => setOpen(false)}>
                <Icon name="external" className="" />
                {d.open}
              </Link>
            </>
          ) : (
            state !== 'moderated' &&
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
                <Input id={`share-${ree.slug}`} ref={input} value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
                <Button look="primary" icon="copy" disabled={!url} onClick={() => void copy()}>
                  {d.copy}
                </Button>
              </div>
            </Field>
            <div className="sharebox-qr">
              <span className="sharebox-code">
                {/* eslint-disable-next-line @next/next/no-img-element -- drawn in the browser */}
                {qr ? <img src={qr} alt={fill(d.qrAlt, { name: ree.name })} /> : <Icon name="qr" className="" />}
              </span>
              <div>
                <h3 className="ui-h3">{d.qr}</h3>
                <p className="ui-small">{d.qrHint}</p>
                {qr && (
                  <a href={qr} download={`${ree.slug}-share-qr.png`} className={buttonClass('white', { small: true })}>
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
