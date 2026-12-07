'use client';

import { useEffect, useRef, useState } from 'react';
import { AddKnowledgePanel } from '@/components/knowledge/add-knowledge-panel';
import { attemptCreate, createPress, draftSaved, hiddenFieldFor, type Answer, type HiddenField, type LockManagerLike } from '@/components/ree-create/create';
import { afterCreate, handOver, holdsAny, NOTHING_HELD, type Held } from '@/components/ree-create/first-add';
import { CreateFrame, StepCard, StepFoot } from '@/components/ree-create/frame';
import { forgetMarker, hasMarker } from '@/components/ree-create/marker';
import { CategoryField, DescriptionField, FeeField, NameField, PromptField, SamplesField, TagsField } from '@/components/ree-form/fields';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { oneAtATime } from '@/components/content/one-at-a-time';
import { useUnsavedChanges } from '@/lib/client/unsaved';
import { api } from '@/lib/client/upload';
import { newReeDraft, validateReeFields, type ReeDraft } from '@/lib/domain/ree';

const HIDDEN = { description: DescriptionField, tags: TagsField, prompt: PromptField, fee: FeeField } as const;

/** Saved choices this step does not show. They are sent as they are. */
const UNSEEN = ['description', 'avatarBlob', 'color', 'tags', 'systemPrompt', 'queryFee'] as const;

const putDraft = (draft: ReeDraft): Promise<Answer> => api('/api/rees/draft', { method: 'PUT', json: { draft } });
const postRee = (): Promise<Answer> => api('/api/rees', { method: 'POST' });
const webLocks = () => (navigator as { locks?: LockManagerLike }).locks;

/**
 * `/rees/new` before the Ree exists. It opens on step 1 as the mock-up
 * draws it (`#mine-new`): the drop zone and the other kinds. Knowledge is
 * kept in a Ree, so the first add, or 下一步, asks for what a Ree must have
 * in a window (先起个名字: name, category, example questions); what was
 * picked waits in the page, and goes on to the Ree once it is made
 * (first-add.ts). Closing the window makes nothing. The whole saved draft
 * is kept and sent, shown or not. A Ree is made only by the window's
 * button, never by loading the page or by adding; the rules are in
 * create.ts.
 */
export function NewRee({ owner, initialDraft }: { owner: string; initialDraft: ReeDraft }) {
  const { t } = useI18n();
  const c = t.reeCreate;
  const b = c.before;
  const router = useNavigationRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(initialDraft);
  const [baseline, setBaseline] = useState(initialDraft);
  /* Until the tab's note has been read, nothing can be sent. */
  const [stage, setStage] = useState<'checking' | 'form' | 'unknown'>('checking');
  const [working, setWorking] = useState<'create' | 'save' | 'restart' | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<HiddenField[]>([]);
  const [confirming, setConfirming] = useState<'restart' | 'again' | null>(null);
  /* The name window, and the step it was opened for: 1 from adding, 2 from 下一步. */
  const [asking, setAsking] = useState<1 | 2 | null>(null);
  /* What was picked in the drop zone and waits for the Ree (the panel keeps it current). */
  const held = useRef<Held>(NOTHING_HELD);
  /* 重新开始 also empties the drop zone. */
  const [panelKey, setPanelKey] = useState(0);
  const [run] = useState(() => oneAtATime());
  const [press] = useState(createPress);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const creating = working === 'create';
  useUnsavedChanges(!created && (creating || dirty), creating ? b.leaveCreating : b.leave);

  useEffect(() => {
    const read = () => setStage(hasMarker(owner) ? 'unknown' : 'form');
    read();
    /* A page the browser kept for its back button comes back as it was left. */
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) read();
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, [owner]);

  const update = (patch: Partial<ReeDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const locked = stage !== 'form' || working !== null || created !== null;

  /* Asked for by adding, or by 下一步. While a result is not known, or once made, nothing opens. */
  function ask(wanted: 1 | 2) {
    if (stage !== 'form' || created) return;
    setError('');
    setAsking((current) => (current === 1 ? 1 : wanted));
  }

  function refuse(code: string) {
    const hidden = hiddenFieldFor(code);
    if (hidden) setShown((current) => (current.includes(hidden) ? current : [...current, hidden]));
    setError(code in t.reeSetup.messages ? t.reeSetup.messages[code as keyof typeof t.reeSetup.messages] : t.common.errors.generic);
  }

  async function create() {
    if (stage !== 'form') return;
    /* Checked first, the hidden fields too: what the server would refuse is said before anything is sent. */
    const invalid = validateReeFields(draft, 3);
    if (invalid) return refuse(invalid.error);
    const result = await press(async () => {
      setWorking('create');
      setError('');
      try {
        return await attemptCreate(owner, draft, { save: putDraft, post: postRee }, webLocks());
      } finally {
        setWorking(null);
      }
    });
    /* Pressed twice: the first press answers. */
    if (result === 'pressed') return;
    if (result.kind !== 'unsaved' && result.kind !== 'busy') setBaseline(draft);
    switch (result.kind) {
      case 'created': {
        setCreated(result.id);
        setAsking(null);
        toast(c.results.created);
        /* What was picked goes on to the new Ree's step 1. */
        handOver(result.id, held.current);
        /* In place of this entry, so Back does not return to a form that would make another. */
        router.replace(afterCreate(result.id, asking ?? 1, held.current));
        router.refresh();
        return;
      }
      case 'unknown':
        setAsking(null);
        return setStage('unknown');
      case 'refused':
        return refuse(result.code);
      default:
        return setError(c.results[result.kind]);
    }
  }

  async function saveAndExit() {
    if (stage !== 'form') return;
    /* An emptied fee would be kept as 0. */
    if (!Number.isFinite(draft.queryFee)) return refuse('fee');
    let saved = false;
    const ran = await run(async () => {
      setWorking('save');
      setError('');
      try {
        saved = draftSaved(await putDraft(draft), draft);
      } finally {
        setWorking(null);
      }
    });
    if (!ran) return;
    if (!saved) return setError(c.results.draftFailed);
    setBaseline(draft);
    toast(t.reeSetup.wizard.draftSaved);
    router.push('/rees');
    router.refresh();
  }

  async function restart() {
    if (stage !== 'form') return;
    let cleared = false;
    const ran = await run(async () => {
      setWorking('restart');
      setError('');
      try {
        cleared = (await api('/api/rees/draft', { method: 'DELETE' })).ok;
      } finally {
        setWorking(null);
      }
    });
    if (!ran) return;
    setConfirming(null);
    if (!cleared) return setError(c.results.restartFailed);
    const empty = newReeDraft();
    setDraft(empty);
    setBaseline(empty);
    setShown([]);
    held.current = NOTHING_HELD;
    setPanelKey((key) => key + 1);
  }

  const w = c.wizard;
  const empty = newReeDraft();
  const keepsMore = UNSEEN.some((key) => JSON.stringify(baseline[key]) !== JSON.stringify(empty[key]));

  return (
    <CreateFrame step={1}>
      {stage === 'unknown' && (
        <section className="rnew-unknown" role="alert" aria-labelledby="rnew-unknown-title">
          <h2 id="rnew-unknown-title">{c.unknown.title}</h2>
          <p>{c.unknown.body}</p>
          <div className="rnew-row">
            <Link href="/rees" className={buttonClass('dark')}>
              {c.unknown.check}
            </Link>
            <Button look="white" onClick={() => setConfirming('again')}>
              {c.unknown.again}
            </Button>
          </div>
        </section>
      )}
      {created && (
        <Note tone="ok" role="status">
          {c.results.opening}{' '}
          <Link href={`/rees/new?ree=${created}&step=1`} replace className="ui-link">
            {c.results.open}
          </Link>
        </Note>
      )}
      <div className="rnew-in-form">
        <StepCard id="rnew-knowledge-title" title={w.knowledgeTitle} lede={w.knowledgeLede}>
          <AddKnowledgePanel
            key={panelKey}
            reeId={null}
            bare
            heldRef={held}
            onNeedRee={() => ask(1)}
            onAdded={() => undefined}
            onUnsure={() => undefined}
            tip={
              <p className="rnew-tip">
                <Icon name="shield" className="" />
                {w.rights}
              </p>
            }
          />
        </StepCard>
        {error && asking === null && (
          <Note tone="err" role="alert">
            {error}
          </Note>
        )}
        <StepFoot
          start={
            <>
              <small id="rnew-not-published">
                <Icon name="lock" className="" />
                {b.notPublished}
              </small>
              <button type="button" className="rnew-text" disabled={locked} onClick={() => setConfirming('restart')}>
                <Icon name="refresh" className="" />
                {b.restart}
              </button>
            </>
          }
          end={
            <Button look="primary" disabled={locked} onClick={() => ask(2)}>
              {w.next[1]}
              <Icon name="arrow" className="" />
            </Button>
          }
        />
      </div>

      {/* 先起个名字. Enter in a field sends nothing: creating takes the button. */}
      <Dialog
        open={asking !== null}
        icon="pen"
        title={b.heading}
        subtitle={asking === 1 || holdsAny(held.current) ? b.carry : b.lede}
        dismissible={working === null}
        onClose={() => working === null && setAsking(null)}
        footer={
          <>
            <Button look="secondary" className="rnew-draft" disabled={locked} busy={working === 'save'} onClick={() => void saveAndExit()}>
              {working === 'save' ? b.saving : b.save}
            </Button>
            <Button look="primary" disabled={locked} busy={creating} aria-describedby="rnew-not-published-d" onClick={() => void create()}>
              {creating ? b.creating : b.create}
              {!creating && <Icon name="arrow" className="" />}
            </Button>
          </>
        }
      >
        <form className="rnew-in-form" noValidate onSubmit={(event) => event.preventDefault()}>
          <fieldset className="rnew-fields" disabled={locked}>
            {/* The wizard's own field looks, as on step 2 (mock `#mine-info`). */}
            <NameField focus label={w.nameLabel} value={draft} onChange={update} />
            <CategoryField chips label={w.categoryLabel} hint={null} value={draft} onChange={update} />
            <SamplesField list hint={b.samplesHint} value={draft} onChange={update} />
            {shown.length > 0 && (
              <section className="rform-product" aria-labelledby="rnew-hidden-title">
                <div>
                  <h3 id="rnew-hidden-title" className="ui-h3">
                    {b.hiddenTitle}
                  </h3>
                  <p className="ui-small">{b.hiddenBody}</p>
                </div>
                {shown.map((key) => {
                  const HiddenField = HIDDEN[key];
                  return <HiddenField key={key} value={draft} onChange={update} />;
                })}
              </section>
            )}
          </fieldset>
          <p id="rnew-not-published-d" className="ui-small">
            {b.notPublished}
          </p>
          {(draft.isPublic || keepsMore) && (
            <Note>
              {draft.isPublic && b.publicKept} {keepsMore && b.kept}
            </Note>
          )}
          {error && (
            <Note tone="err" role="alert">
              {error}
            </Note>
          )}
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirming === 'restart'}
        icon="refresh"
        busy={working === 'restart'}
        title={t.reeSetup.wizard.restartTitle}
        body={<p>{t.reeSetup.wizard.restartBody}</p>}
        confirmLabel={b.restart}
        onClose={() => working !== 'restart' && setConfirming(null)}
        onConfirm={() => void restart()}
      />
      <ConfirmDialog
        open={confirming === 'again'}
        danger
        title={c.unknown.confirmTitle}
        body={<p>{c.unknown.confirmBody}</p>}
        confirmLabel={c.unknown.confirm}
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          /* Only back to the form: creating takes another press. */
          forgetMarker();
          setConfirming(null);
          setError('');
          setStage('form');
        }}
      />
    </CreateFrame>
  );
}
