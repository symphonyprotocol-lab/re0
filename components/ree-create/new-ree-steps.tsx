'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CreateFrame, type Step } from '@/components/ree-create/frame';
import { outcomeOf } from '@/components/ree-create/create';
import { KnowledgeStep } from '@/components/ree-create/knowledge-step';
import { changedFields, mainFormOf, saveRee, stepIn, type MainForm, type SaveAnswer } from '@/components/ree-create/save';
import { AvatarField } from '@/components/ree-form/avatar-field';
import { CoverField, useCoverSrc } from '@/components/ree-form/cover-field';
import { CoverImage } from '@/components/ree-form/cover-image';
import { AnswerFields, CategoryFields, ColorField, FeeField, NameFields, VisibilityField } from '@/components/ree-form/fields';
import { DefaultCover } from '@/components/rees/default-cover';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Badge, Button, buttonClass, Card, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { oneAtATime } from '@/components/content/one-at-a-time';
import { useUnsavedChanges } from '@/lib/client/unsaved';
import { api, uploadToBlob } from '@/lib/client/upload';
import type { Ree } from '@/lib/services/rees';

/** Undefined: as saved. Null: removed. Otherwise a new file, with its pathname once it has been uploaded. */
type CoverEdit = { file: File; pathname?: string } | null | undefined;

/**
 * `/rees/new?ree=…`: the rest, for a Ree that exists and is not published.
 * It is an ordinary Ree: each save sends all its main fields (save.ts), and
 * publishing is its own confirmed action after one.
 *
 * All three steps are already here, so moving between them only changes the
 * address, without asking the server for the page again: edits stay, and no
 * answer has to arrive. Loading or refreshing one is checked by the server.
 */
export function NewReeSteps({ ree }: { ree: Ree }) {
  const { t, locale } = useI18n();
  const a = t.reeCreate.after;
  const s = t.reeSetup.settings;
  const router = useNavigationRouter();
  const step: Step = stepIn(useSearchParams());
  const toast = useToast();
  const [form, setForm] = useState<MainForm>(() => mainFormOf(ree));
  const [base, setBase] = useState<MainForm>(() => mainFormOf(ree));
  const [cover, setCover] = useState<string | null>(ree.coverBlob);
  const [coverEdit, setCoverEdit] = useState<CoverEdit>();
  const [cropping, setCropping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /* Saving turns the button off, which takes the focus from it before the window opens: it goes back here when that closes. */
  const publishButton = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !confirming && !leaving) publishButton.current?.focus();
    asked.current = confirming;
  }, [confirming, leaving]);
  const [error, setError] = useState<{ text: string; settings?: boolean } | null>(null);
  const [run] = useState(() => oneAtATime());
  const dirty = changedFields(form, base).length > 0 || coverEdit !== undefined;
  const shownCover = coverEdit === undefined ? cover : (coverEdit?.file ?? null);
  const coverSrc = useCoverSrc(shownCover);
  const go = (to: Step) => window.history.pushState(null, '', `/rees/new?ree=${ree.id}&step=${to}`);
  const settings = `/rees/${ree.id}/settings`;
  const update = (patch: Partial<MainForm>) => setForm((current) => ({ ...current, ...patch }));
  useUnsavedChanges(dirty && !leaving, a.leave);

  /* Each step starts at its own heading, read out and at the top; not on the first load. */
  const content = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    setError(null);
    content.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [step]);

  const say = (code: string) => setError({ text: code in t.reeSetup.messages ? t.reeSetup.messages[code as keyof typeof t.reeSetup.messages] : code === 'invalid_cover' ? s.cover.failed : t.common.errors.generic });

  /** True: what is in the form is what the server has. */
  async function save(): Promise<boolean> {
    if (cropping) {
      say('crop');
      return false;
    }
    let saved = false;
    await run(async () => {
      setSaving(true);
      setError(null);
      try {
        let coverBlob = coverEdit === null ? null : coverEdit?.pathname;
        if (coverEdit && !coverEdit.pathname) {
          const { file } = coverEdit;
          const upload = await uploadToBlob(file, { purpose: 'ree-cover', reeId: ree.id, contentType: file.type, size: file.size });
          if ('error' in upload) {
            setError({ text: upload.error === 'invalid_cover' ? s.cover.invalid : s.cover.failed });
            saved = false;
            return;
          }
          coverBlob = upload.pathname;
          /* Uploaded once: saving again after an error uses it. */
          setCoverEdit({ file, pathname: coverBlob });
        }
        const result = await saveRee(form, base, {
          load: () => api<SaveAnswer['data']>(`/api/rees/${ree.id}`),
          patch: (fields) => api<SaveAnswer['data']>(`/api/rees/${ree.id}`, { method: 'PATCH', json: { ...fields, coverBlob } }),
        });
        switch (result.kind) {
          case 'saved': {
            const next = mainFormOf(result.ree);
            setForm(next);
            setBase(next);
            setCover(result.ree.coverBlob);
            setCoverEdit(undefined);
            saved = true;
            return;
          }
          case 'refused':
            say(result.code);
            saved = false;
            return;
          case 'elsewhere':
            setError({ text: a.elsewhere, settings: true });
            saved = false;
            return;
          default:
            setError({ text: result.kind === 'gone' ? a.gone : a.saveFailed });
            saved = false;
            return;
        }
      } finally {
        setSaving(false);
      }
    });
    return saved;
  }

  function leave(to: string) {
    setLeaving(true);
    router.push(to);
    router.refresh();
  }

  async function next() {
    if (step === 1) return go(2);
    if (step === 2) {
      if ((dirty || cropping) && !(await save())) return;
      return go(3);
    }
    if (!(await save())) return;
    toast(a.finished);
    leave(settings);
  }

  async function publish() {
    let answer: Awaited<ReturnType<typeof api<{ error?: string; ree?: { id?: string; isPublished?: boolean } }>>> | undefined;
    await run(async () => {
      setPublishing(true);
      try {
        answer = await api<{ error?: string; ree?: { id?: string; isPublished?: boolean } }>(`/api/rees/${ree.id}/publication`, { method: 'POST', json: { isPublished: true } });
      } finally {
        setPublishing(false);
      }
    });
    if (!answer) return;
    setConfirming(false);
    if (answer.ok && answer.data.ree?.isPublished) {
      toast(t.rees.publication.publishedDone);
      return leave(settings);
    }
    const outcome = outcomeOf({ ok: answer.ok, status: answer.status, data: { error: answer.data.error } });
    if (outcome.kind !== 'refused') return setError({ text: a.publishUnknown, settings: true });
    const p = t.rees.publication;
    setError({ text: outcome.code === 'not_public' ? p.notPublic : outcome.code === 'moderated' ? p.moderated : outcome.code === 'not_found' ? a.gone : t.common.errors.generic, settings: outcome.code === 'moderated' });
  }

  const locked = saving || publishing || leaving;

  return (
    <CreateFrame step={step} disabled={locked} onStep={go}>
      <div className="rform-page">
        <div className="rform-main" ref={content} tabIndex={-1} role="group" aria-label={t.reeCreate.steps[step]}>
          {step === 1 && <KnowledgeStep reeId={ree.id} />}
          <form
            className="rform-main"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (step !== 3) void next();
            }}
          >
            {/* Hidden rather than gone: an open avatar crop is not lost by looking at another step. */}
            <fieldset className="ui-card rform-section" disabled={locked} hidden={step !== 2} aria-labelledby="rnew-basics-title">
              <div>
                <h2 id="rnew-basics-title" className="ui-h3">{t.reeCreate.steps[2]}</h2>
                <p className="ui-small">{a.basicsLede}</p>
              </div>
              <NameFields value={form} onChange={update} />
              <div className="rform-two">
                <AvatarField value={form.avatarBlob} ree={{ id: ree.id, name: form.name, color: form.color }} onChange={(avatarBlob) => update({ avatarBlob })} onCropping={setCropping} />
                <CoverField id={ree.id} value={shownCover} name={form.name} color={form.color} disabled={locked} onChange={(file) => setCoverEdit(file ? { file } : null)} />
              </div>
              <ColorField value={form} onChange={update} id={ree.id} />
              <CategoryFields value={form} onChange={update} />
              <AnswerFields value={form} onChange={update} />
            </fieldset>
            {step === 3 && (
              <fieldset className="ui-card rform-section" disabled={locked} aria-labelledby="rnew-publish-title">
                <div>
                  <h2 id="rnew-publish-title" className="ui-h3">{a.publishTitle}</h2>
                  <p className="ui-small">{a.publishLede}</p>
                </div>
                <VisibilityField value={form} onChange={update} />
                <FeeField value={form} onChange={update} />
              </fieldset>
            )}

            <div className="rform-save">
              {error && (
                <Note tone="err" role="alert">
                  {error.text}{' '}
                  {error.settings && (
                    <Link href={settings} className="ui-link">
                      {a.toSettings}
                    </Link>
                  )}
                </Note>
              )}
              <div className="rform-row">
                <p className="ui-small" role="status">
                  {step === 3 && !form.isPublic && a.publicOnly}
                </p>
                {step > 1 && (
                  <Button look="white" disabled={locked} onClick={() => go((step - 1) as Step)}>
                    {a.prev}
                  </Button>
                )}
                {step < 3 ? (
                  <Button type="submit" look="primary" disabled={locked} busy={saving}>
                    {saving ? a.saving : step === 2 && dirty ? a.saveNext : a.next}
                  </Button>
                ) : (
                  <>
                    <Button look="white" disabled={locked} busy={saving} onClick={() => void next()}>
                      {saving ? a.saving : a.finish}
                    </Button>
                    <Button
                      ref={publishButton}
                      look="primary"
                      icon="globe"
                      disabled={locked || !form.isPublic}
                      onClick={async () => {
                        if (await save()) setConfirming(true);
                      }}
                    >
                      {a.publish}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </form>
        </div>

        <aside className="rform-side rnew-side" aria-label={s.overview}>
          <Card>
            <div className="rform-cover">
              <CoverImage src={coverSrc}>
                <DefaultCover id={ree.id} name={form.name} color={form.color} />
              </CoverImage>
            </div>
            <h2 className="ui-h3">{form.name.trim() || ree.name}</h2>
            {form.category && <Badge>{t.common.categories[form.category]}</Badge>}
            <Badge>{t.rees.publication.unpublished}</Badge>
            <p className="ui-small">{t.reeCreate.before.notPublished}</p>
            <Link href={settings} className={buttonClass('white', { small: true })}>
              {a.toSettings}
            </Link>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={confirming}
        icon="globe"
        busy={publishing}
        title={fill(a.confirmTitle, { name: base.name })}
        body={<p>{fill(a.confirmBody, { fee: formatNumber(base.queryFee, locale) })}</p>}
        confirmLabel={publishing ? a.publishing : a.confirm}
        onClose={() => !publishing && setConfirming(false)}
        onConfirm={() => void publish()}
      />
    </CreateFrame>
  );
}
