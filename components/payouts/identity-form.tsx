'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { KYC_DOCUMENT_KINDS, KYC_IMAGE_MAX_BYTES, KYC_IMAGE_TYPES, KYC_LIMITS, TAX_FORMS } from '@/lib/constants';
import type { KycSlot, KycState } from '@/lib/domain/kyc';
import { api } from '@/lib/client/upload';
import { uploadKycImage } from '@/lib/client/kyc-upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { PageHead } from '@/components/ui/kit/page';
import { Icon } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Checkbox, Field, Input, Note, StateCard } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';

export interface IdentityRecord {
  legalName: string | null;
  country: string | null;
  documentKind: (typeof KYC_DOCUMENT_KINDS)[number] | null;
  documentLast4: string | null;
  documentExpires: string | null;
  taxForm: (typeof TAX_FORMS)[number] | null;
  declared: boolean;
  reason: string | null;
  /** Rejected by the daily purge because no one reviewed it within 30 days: no reviewer, no reason. */
  expired: boolean;
  createdAt: string;
  decidedAt: string | null;
  hasDocument: boolean;
  hasSelfie: boolean;
  filesDeleted: boolean;
}

type Upload = { name: string; pathname: string | null; progress: number | null };

/**
 * `/settings/identity` (prototype manual-kyc.js `userPage`): three cards --
 * identity details, the two images uploaded straight to private Blob, the
 * tax form and both declarations -- beside a guide. Read-only while the
 * submission waits and once verified; after a rejection or a
 * re-verification request the form opens again, prefilled except for the
 * images. While submissions are closed -- on arrival, or when an upload or
 * the submission is refused because they closed meanwhile -- there is no
 * form and no file picker, only the notice and the user's own status.
 */
export function IdentityForm({ open, state, record, today }: { open: boolean; state: KycState; record: IdentityRecord | null; today: string }) {
  const { t, locale } = useI18n();
  const p = t.payouts;
  const f = p.identity;
  const router = useRouter();
  const toast = useToast();
  const locked = state === 'pending' || state === 'verified';
  const [uploads, setUploads] = useState<Record<KycSlot, Upload | null>>({ document: null, selfie: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /* Submissions closed while this form was open. */
  const [interrupted, setInterrupted] = useState(false);
  const errors = f.errors as Record<string, string>;
  /* The newest pick per slot: an earlier photo that finishes uploading later does not replace it. */
  const picks = useRef<Record<KycSlot, number>>({ document: 0, selfie: 0 });

  function closedMeanwhile() {
    setInterrupted(true);
    router.refresh();
  }

  async function pick(slot: KycSlot, file: File | undefined) {
    if (!file) return;
    const ticket = ++picks.current[slot];
    const latest = () => picks.current[slot] === ticket;
    setError('');
    if (!KYC_IMAGE_TYPES[file.type] || file.size <= 0 || file.size > KYC_IMAGE_MAX_BYTES) {
      setError(errors.invalid_image!);
      return;
    }
    setUploads((current) => ({ ...current, [slot]: { name: file.name, pathname: null, progress: 0 } }));
    const result = await uploadKycImage(file, (progress) => latest() && setUploads((current) => ({ ...current, [slot]: { name: file.name, pathname: null, progress } })));
    if ('error' in result && result.error === 'kyc_closed') return closedMeanwhile();
    if (!latest()) return;
    if ('error' in result) {
      setUploads((current) => ({ ...current, [slot]: null }));
      setError(errors[result.error] ?? errors.upload!);
      return;
    }
    setUploads((current) => ({ ...current, [slot]: { name: file.name, pathname: result.pathname, progress: null } }));
  }

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    setError('');
    const result = await api<{ error?: string }>('/api/billing/kyc', {
      method: 'POST',
      json: {
        legalName: data.get('legalName'),
        country: data.get('country'),
        documentKind: data.get('documentKind'),
        documentLast4: data.get('documentLast4'),
        documentExpires: data.get('documentExpires'),
        taxForm: data.get('taxForm'),
        declared: data.has('declared'),
        consent: data.has('consent'),
        documentBlob: uploads.document?.pathname ?? null,
        selfieBlob: uploads.selfie?.pathname ?? null,
      },
    });
    setBusy(false);
    if (!result.ok && result.data.error === 'kyc_closed') return closedMeanwhile();
    if (!result.ok) {
      setError(errors[result.data.error ?? ''] ?? errors.generic!);
      return;
    }
    toast(f.submittedToast);
    router.refresh();
  }

  const uploading = Object.values(uploads).some((upload) => upload && upload.progress !== null);
  const feedback = state === 'rejected' || state === 'reset' ? (record?.reason ?? (record?.expired ? f.expiredReason : null)) : null;

  if (!open || interrupted) return <IdentityClosed state={state} record={record} interrupted={interrupted} />;

  return (
    <>
      <PageHead
        title={locked ? f.submittedTitle : f.submitTitle}
        lede={locked ? f.submittedIntro : f.submitIntro}
        aside={state !== 'none' && <KycStateTag state={state} label={p.kyc.status[state]} />}
      />
      <div className="acct-identity">
        <form
          id="manual-kyc-form"
          className="acct-main"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          <fieldset className="acct-main" disabled={locked || busy}>
            <Part index="01" title={f.section1.title} body={f.section1.body}>
              <div className="acct-two">
                <Field id="kyc-name" label={f.legalName}>
                  <Input id="kyc-name" name="legalName" required maxLength={KYC_LIMITS.legalName} autoComplete="off" placeholder={f.legalNamePlaceholder} defaultValue={record?.legalName ?? ''} />
                </Field>
                <Field id="kyc-country" label={f.country}>
                  <Input id="kyc-country" name="country" required maxLength={KYC_LIMITS.country} placeholder={f.countryPlaceholder} defaultValue={record?.country ?? ''} />
                </Field>
                <Field id="kyc-kind" label={f.documentKind}>
                  <select id="kyc-kind" name="documentKind" className="ui-input" defaultValue={record?.documentKind ?? 'passport'}>
                    {KYC_DOCUMENT_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {p.kyc.kinds[kind]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="kyc-last4" label={f.last4}>
                  <Input
                    id="kyc-last4"
                    name="documentLast4"
                    required
                    minLength={KYC_LIMITS.last4}
                    maxLength={KYC_LIMITS.last4}
                    pattern="[A-Za-z0-9]{4}"
                    title={f.last4Hint}
                    placeholder="2048"
                    autoComplete="off"
                    defaultValue={record?.documentLast4 ?? ''}
                  />
                </Field>
                <Field id="kyc-expires" label={f.expires}>
                  <Input id="kyc-expires" name="documentExpires" type="date" required min={locked ? undefined : today} defaultValue={record?.documentExpires ?? ''} />
                </Field>
              </div>
            </Part>

            <Part index="02" title={f.section2.title} body={f.section2.body}>
              <div className="acct-two">
                {(['document', 'selfie'] as const).map((slot) => {
                  const upload = uploads[slot];
                  const submitted = locked && (slot === 'document' ? record?.hasDocument : record?.hasSelfie);
                  const deleted = locked && record?.filesDeleted;
                  const status = deleted ? f.deleted : submitted ? f.submitted : upload ? (upload.progress !== null ? fill(f.uploading, { n: upload.progress }) : f.uploaded) : f.choose;
                  const detail = deleted ? f.deletedHint : upload ? upload.name : submitted ? '' : slot === 'document' ? f.documentHint : f.selfieHint;
                  return (
                    <Field key={slot} id={`kyc-${slot}`} label={slot === 'document' ? f.document : f.selfie}>
                      <label className={`acct-upload${upload?.pathname || submitted ? ' is-done' : ''}`} htmlFor={`kyc-${slot}`}>
                        {upload && upload.progress !== null ? <i className="ui-spinner" aria-hidden="true" /> : <Icon name={upload?.pathname || submitted ? 'check' : slot === 'document' ? 'file' : 'users'} className="" />}
                        <strong>{status}</strong>
                        <span>{detail}</span>
                        <input
                          id={`kyc-${slot}`}
                          type="file"
                          accept={Object.keys(KYC_IMAGE_TYPES).join(',')}
                          disabled={locked || busy}
                          onChange={(event) => {
                            void pick(slot, event.target.files?.[0]);
                            event.target.value = '';
                          }}
                        />
                      </label>
                    </Field>
                  );
                })}
              </div>
              <p className="ui-small">{f.imageHint}</p>
            </Part>

            <Part index="03" title={f.section3.title} body={f.section3.body}>
              <Field id="kyc-tax" label={f.taxForm}>
                <select id="kyc-tax" name="taxForm" className="ui-input" defaultValue={record?.taxForm ?? 'W-8BEN'}>
                  {TAX_FORMS.map((form) => (
                    <option key={form} value={form}>
                      {p.kyc.taxForms[form]}
                    </option>
                  ))}
                </select>
              </Field>
              <Checkbox name="declared" required defaultChecked={locked && record?.declared}>
                {f.declared}
              </Checkbox>
              <Checkbox name="consent" required defaultChecked={locked}>
                {f.consent}
              </Checkbox>
            </Part>
          </fieldset>
          {error && <Note tone="err" role="alert">{error}</Note>}
          {!locked && (
            <div className="acct-acts is-right">
              <Link href="/settings?tab=payouts" className={buttonClass('white')}>
                {f.cancel}
              </Link>
              <Button type="submit" look="primary" busy={busy} disabled={uploading}>
                {f.submit}
              </Button>
            </div>
          )}
        </form>
        <aside className="acct-main">
          <Section title={locked ? p.kyc.status[state] : f.guideTitle}>
            <ol className="acct-steps">
              {f.guide.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {locked && record && (
              <p className="ui-small">
                {f.lockedNote}
                <br />
                {fill(f.submittedAt, { time: formatDateTime(record.createdAt, locale) })}
                {record.decidedAt && state === 'verified' && (
                  <>
                    <br />
                    {fill(f.reviewedAt, { time: formatDateTime(record.decidedAt, locale) })}
                  </>
                )}
              </p>
            )}
            {feedback && (
              <div className="acct-quote">
                <strong>{record?.expired ? f.expiredTitle : f.feedback}</strong>
                <p className="acct-pre">{feedback}</p>
              </div>
            )}
          </Section>
          <Section title={f.protectTitle}>
            <p className="ui-small">{f.protectBody}</p>
          </Section>
        </aside>
      </div>
    </>
  );
}

/** The page while submissions are closed: what that means for this user, and their own status, read-only. */
function IdentityClosed({ state, record, interrupted }: { state: KycState; record: IdentityRecord | null; interrupted: boolean }) {
  const { t, locale } = useI18n();
  const p = t.payouts;
  const f = p.identity;
  const c = f.closed;
  const body = state === 'verified' ? c.verified : state === 'pending' ? c.pending : state === 'none' ? c.none : c.resubmit;
  const submitted = state === 'pending' || state === 'verified';
  const facts: [string, string][] = record
    ? [
        [f.legalName, record.legalName ?? '—'],
        [f.country, record.country ?? '—'],
        [f.documentKind, record.documentKind ? p.kyc.kinds[record.documentKind] : '—'],
        [f.last4, record.documentLast4 ? `•••• ${record.documentLast4}` : '—'],
        [f.expires, record.documentExpires ?? '—'],
        [f.taxForm, record.taxForm ? p.kyc.taxForms[record.taxForm] : '—'],
      ]
    : [];
  return (
    <>
      <PageHead title={f.title} aside={state !== 'none' && <KycStateTag state={state} label={p.kyc.status[state]} />} />
      {interrupted && <Note tone="err" role="alert">{c.interrupted}</Note>}
      <div className="acct-identity">
        <div className="acct-main">
          <StateCard
            icon="shield"
            title={c.title}
            body={body}
            actions={
              <Link href="/settings?tab=payouts" className={buttonClass('white', { small: true })}>
                {c.back}
              </Link>
            }
          />
          {record && (
            <Section title={c.statusTitle}>
              <p className="ui-small">
                {p.kyc.status[state]}
                {submitted && ` · ${fill(f.submittedAt, { time: formatDateTime(record.createdAt, locale) })}`}
                {state !== 'pending' && state !== 'reset' && record.decidedAt && !record.expired && ` · ${fill(f.reviewedAt, { time: formatDateTime(record.decidedAt, locale) })}`}
              </p>
              <dl className="acct-facts">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {(record.reason || record.expired) && (state === 'rejected' || state === 'reset') && (
                <div className="acct-quote">
                  <strong>{record.expired ? f.expiredTitle : f.feedback}</strong>
                  <p className="acct-pre">{record.reason ?? f.expiredReason}</p>
                </div>
              )}
            </Section>
          )}
        </div>
        <aside className="acct-main">
          <Section title={f.protectTitle}>
            <p className="ui-small">{f.protectBody}</p>
          </Section>
        </aside>
      </div>
    </>
  );
}

function KycStateTag({ state, label }: { state: KycState; label: string }) {
  return <Badge tone={state === 'verified' ? 'ok' : state === 'rejected' ? 'err' : state === 'none' ? undefined : 'warn'}>{label}</Badge>;
}

function Part({ index, title, body, children }: { index: string; title: string; body: string; children: ReactNode }) {
  return (
    <Section
      title={
        <>
          <span className="acct-index">{index}</span> {title}
        </>
      }
    >
      <p className="ui-small">{body}</p>
      {children}
    </Section>
  );
}
