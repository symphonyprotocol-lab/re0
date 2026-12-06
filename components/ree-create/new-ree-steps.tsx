'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CreateFrame, StepCard, StepFoot, type Step } from '@/components/ree-create/frame';
import { outcomeOf } from '@/components/ree-create/create';
import { KnowledgeStep, useKnowledge } from '@/components/ree-create/knowledge-step';
import { PublishCheck } from '@/components/ree-create/publish-check';
import { changedFields, mainFormOf, saveRee, stepIn, type MainForm, type SaveAnswer } from '@/components/ree-create/save';
import { AvatarField } from '@/components/ree-form/avatar-field';
import { CoverField } from '@/components/ree-form/cover-field';
import { CategoryField, DescriptionField, FeeField, NameField, PromptField, SamplesField, TagsField, VisibilityField } from '@/components/ree-form/fields';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Button, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { oneAtATime } from '@/components/content/one-at-a-time';
import { useUnsavedChanges } from '@/lib/client/unsaved';
import { api, uploadToBlob } from '@/lib/client/upload';
import { REE_LIMITS } from '@/lib/constants';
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
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  /* The time is written in the browser's own zone, so only once the page runs there. */
  const [stamp, setStamp] = useState('');
  useEffect(() => {
    setStamp((savedAt ?? new Date(ree.updatedAt)).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-GB', { hour: '2-digit', minute: '2-digit' }));
  }, [savedAt, ree.updatedAt, locale]);
  const [restarting, setRestarting] = useState<'ask' | 'busy' | null>(null);
  const knowledge = useKnowledge(ree.id);
  const [run] = useState(() => oneAtATime());
  const dirty = changedFields(form, base).length > 0 || coverEdit !== undefined;
  const shownCover = coverEdit === undefined ? cover : (coverEdit?.file ?? null);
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
            setSavedAt(new Date());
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

  /* 重新开始 (mock `#mine-restart`): the setup draft is cleared and a new one begins; this Ree stays, unpublished. */
  async function restart() {
    setRestarting('busy');
    const cleared = (await api('/api/rees/draft', { method: 'DELETE' })).ok;
    if (!cleared) {
      setRestarting(null);
      return setError({ text: t.reeCreate.results.restartFailed });
    }
    setLeaving(true);
    router.push('/rees/new');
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
  const errorNote = error && (
    <Note tone="err" role="alert">
      {error.text}{' '}
      {error.settings && (
        <Link href={settings} className="ui-link">
          {a.toSettings}
        </Link>
      )}
    </Note>
  );
  const w = t.reeCreate.wizard;
  const n = (value: number) => formatNumber(value, locale);
  const counts = knowledge.data?.counts;
  const samples = form.sampleQuestions.split('\n').filter((line) => line.trim()).length;
  /* Step 3's line (mock `.chk-l`): only what the Ree has now. */
  const ready = (
    <div className="rnew-ready">
      {counts && (
        <span className={counts.all > 0 && counts.ready === counts.all ? '' : 'is-warn'}>
          <Icon name={counts.all > 0 && counts.ready === counts.all ? 'check' : 'info'} className="" />
          {counts.all === 0 ? w.noSources : fill(w.readySources, { ready: n(counts.ready), total: n(counts.all) })}
          {counts.processing > 0 && ` · ${fill(w.readyBusy, { count: n(counts.processing) })}`}
        </span>
      )}
      <span className={form.description.trim() ? '' : 'is-warn'}>
        <Icon name={form.description.trim() ? 'check' : 'info'} className="" />
        {form.description.trim() ? w.hasIntro : w.noIntro}
      </span>
      <span className={samples ? '' : 'is-warn'}>
        <Icon name={samples ? 'check' : 'info'} className="" />
        {samples ? fill(w.samples, { count: n(samples) }) : w.noSamples}
      </span>
      <span className={shownCover ? '' : 'is-warn'}>
        <Icon name={shownCover ? 'check' : 'info'} className="" />
        {shownCover ? w.hasCover : w.noCover}
      </span>
    </div>
  );
  /* Mock `.wz-foot small`: when what is here was last saved (the Ree itself is the draft until it is published). */
  const savedLine = dirty ? (
    <small role="status">
      <Icon name="pen" className="" />
      {w.unsaved}
    </small>
  ) : (
    stamp && (
      <small role="status">
        <Icon name="check" className="" />
        {fill(w.autosaved, { time: stamp })}
      </small>
    )
  );

  return (
    <CreateFrame step={step} disabled={locked} onStep={go}>
      <div className="rnew-in-form" ref={content} tabIndex={-1} role="group" aria-label={t.reeCreate.steps[step]}>
        {step === 1 && <KnowledgeStep reeId={ree.id} knowledge={knowledge} />}
        <form
          className="rnew-in-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (step !== 3) void next();
          }}
        >
          {/* Hidden rather than gone: an open avatar crop is not lost by looking at another step. */}
          <StepCard id="rnew-basics-title" title={w.basicsTitle} lede={w.basicsLede} hidden={step !== 2}>
            <fieldset className="rnew-fields" disabled={locked}>
              {/* Mock `#mine-info`: the wizard's own field looks; 设置 keeps the settings ones. */}
              <NameField counter={false} label={w.nameLabel} value={form} onChange={update} />
              <DescriptionField counter={false} label={w.introLabel} hint={w.introHint} value={form} onChange={update} />
              <div className="rnew-media">
                <AvatarField value={form.avatarBlob} ree={{ id: ree.id, name: form.name, color: form.color }} onChange={(avatarBlob) => update({ avatarBlob })} onCropping={setCropping} />
                <CoverField id={ree.id} value={shownCover} name={form.name} color={form.color} disabled={locked} onChange={(file) => setCoverEdit(file ? { file } : null)} />
              </div>
              <CategoryField chips label={w.categoryLabel} hint={null} value={form} onChange={update} />
              <TagsField value={form} onChange={update} />
              <PromptField note={fill(w.promptMax, { max: n(REE_LIMITS.systemPrompt) })} rows={3} value={form} onChange={update} />
              <SamplesField list value={form} onChange={update} />
            </fieldset>
            {step === 2 && errorNote}
          </StepCard>
          {step === 3 && (
            <StepCard id="rnew-publish-title" title={w.publishTitle} lede={a.publishLede}>
              <fieldset className="rnew-fields" disabled={locked}>
                <VisibilityField value={form} onChange={update} hints={{ privateHint: w.privateHint, publicHint: w.publicHint }} />
                <FeeField wizard value={form} onChange={update} />
              </fieldset>
              <div className="ui-field">
                <span className="ui-field-label">{w.readyLabel}</span>
                {ready}
                {!form.isPublic && <p className="ui-field-hint" role="status">{a.publicOnly}</p>}
              </div>
              {errorNote}
            </StepCard>
          )}
          {step === 1 && errorNote}
          <StepFoot
            start={
              <>
                {step > 1 && (
                  <Button look="secondary" icon="arrowLeft" disabled={locked} onClick={() => go((step - 1) as Step)}>
                    {a.prev}
                  </Button>
                )}
                {savedLine}
                <button type="button" className="rnew-text" disabled={locked} onClick={() => setRestarting('ask')}>
                  <Icon name="refresh" className="" />
                  {t.reeCreate.before.restart}
                </button>
              </>
            }
            end={
              step < 3 ? (
                <Button type="submit" look="primary" disabled={locked} busy={saving}>
                  {saving ? a.saving : w.next[step as 1 | 2]}
                  {!saving && <Icon name="arrow" className="" />}
                </Button>
              ) : (
                <>
                  <Button look="secondary" className="rnew-draft" disabled={locked} busy={saving} onClick={() => void next()}>
                    {saving ? a.saving : w.draft}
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
              )
            }
          />
        </form>
      </div>

      <ConfirmDialog
        open={restarting !== null}
        icon="refresh"
        busy={restarting === 'busy'}
        title={t.reeSetup.wizard.restartTitle}
        body={<p>{w.restartBody}</p>}
        confirmLabel={t.reeCreate.before.restart}
        onClose={() => restarting !== 'busy' && setRestarting(null)}
        onConfirm={() => void restart()}
      />
      <PublishCheck
        open={confirming}
        name={base.name}
        fee={base.queryFee}
        knowledge={knowledge.data}
        ready={ready}
        busy={publishing}
        onClose={() => setConfirming(false)}
        onConfirm={() => void publish()}
      />
    </CreateFrame>
  );
}
