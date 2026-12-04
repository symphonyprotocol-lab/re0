'use client';

import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Field, Input } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import type { ReeState } from '@/lib/domain/my-rees';
import './my-rees.css';

/**
 * 「分享」 and its dialog: the share page's link, a QR code to scan or
 * download, and the system's share sheet where there is one. Only a
 * published Ree has a share page; otherwise the dialog says why, and
 * where to change it.
 */
export function ShareRee({ ree, state, settingsHref, look = 'white' }: {
  ree: { name: string; slug: string };
  state: ReeState;
  settingsHref?: string;
  /** The Ree head's buttons are `secondary` (mock `.bt2`). */
  look?: 'white' | 'secondary';
}) {
  const { t } = useI18n();
  const d = t.share.dialog;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const shared = state === 'published';

  useEffect(() => {
    if (!open || !shared) return;
    const link = `${window.location.origin}/s/${ree.slug}`;
    setUrl(link);
    setCanShare(typeof navigator.share === 'function');
    let live = true;
    void import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(link, { margin: 1, width: 480, errorCorrectionLevel: 'M', color: { dark: '#20223a', light: '#ffffff' } }))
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

  async function systemShare() {
    try {
      await navigator.share({ title: ree.name, text: fill(d.text, { name: ree.name }), url });
    } catch {
      /* dismissed */
    }
  }

  const [title, body] = {
    published: [d.title, d.subtitle],
    unpublished: [t.myRees.share.unpublishedTitle, t.myRees.share.unpublishedBody],
    private: [d.privateTitle, d.privateBody],
    moderated: [t.myRees.share.moderatedTitle, d.moderatedBody],
  }[state];

  return (
    <>
      <Button small look={look} icon="share" onClick={() => setOpen(true)}>
        {t.share.button}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        icon="share"
        small
        title={title}
        subtitle={shared ? body : ree.name}
        footer={
          shared ? (
            <>
              {canShare && (
                <Button look="white" icon="share" onClick={() => void systemShare()}>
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
                {d.goSettings}
              </Link>
            )
          )
        }
      >
        {shared ? (
          <div className="myr-share">
            <Field id="myr-share-link" label={d.link}>
              <div className="myr-share-link">
                <Input id="myr-share-link" ref={input} value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
                <Button look="primary" icon="copy" disabled={!url} onClick={() => void copy()}>
                  {d.copy}
                </Button>
              </div>
            </Field>
            <div className="myr-share-qr">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser
                <img src={qr} alt={fill(d.qrAlt, { name: ree.name })} width={132} height={132} />
              ) : (
                <span className="myr-share-noqr">
                  <Icon name="qr" className="" />
                </span>
              )}
              <div>
                <h3 className="ui-h3">{d.qr}</h3>
                <p className="ui-small">{d.qrHint}</p>
                {qr && (
                  <a href={qr} download={`${ree.slug}-share-qr.png`} className={buttonClass('secondary', { small: true })}>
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
