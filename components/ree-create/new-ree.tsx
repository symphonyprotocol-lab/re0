'use client';

import { useEffect, useState } from 'react';
import { attemptCreate, createPress, draftSaved, hiddenFieldFor, type Answer, type HiddenField, type LockManagerLike } from '@/components/ree-create/create';
import { CreateFrame } from '@/components/ree-create/frame';
import { forgetMarker, hasMarker } from '@/components/ree-create/marker';
import { CategoryField, DescriptionField, FeeField, NameField, PromptField, SamplesField, TagsField } from '@/components/ree-form/fields';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Badge, Button, buttonClass, Card, Note } from '@/components/ui/kit/parts';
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
 * `/rees/new` before the Ree exists: what it must have, and its example
 * questions. The whole saved draft is kept and sent, shown or not. A Ree is
 * made only by the button, never by loading the page; the rules are in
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
      case 'created':
        setCreated(result.id);
        toast(c.results.created);
        /* In place of this entry, so Back does not return to a form that would make another. */
        router.replace(`/rees/new?ree=${result.id}&step=1`);
        router.refresh();
        return;
      case 'unknown':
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
  }

  const empty = newReeDraft();
  const keepsMore = UNSEEN.some((key) => JSON.stringify(baseline[key]) !== JSON.stringify(empty[key]));

  return (
    <CreateFrame step={1}>
      {stage === 'unknown' && (
        <section className="ui-card rnew-unknown" role="alert" aria-labelledby="rnew-unknown-title">
          <h2 id="rnew-unknown-title" className="ui-h3">
            {c.unknown.title}
          </h2>
          <p>{c.unknown.body}</p>
          <div className="rform-row">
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
      <div className="rform-page">
        {/* Enter in a field sends nothing: creating takes the button. */}
        <form className="rform-main" noValidate onSubmit={(event) => event.preventDefault()}>
          <fieldset className="ui-card rform-section" disabled={locked} aria-labelledby="rnew-first-title">
            <div>
              <h2 id="rnew-first-title" className="ui-h3">{b.heading}</h2>
              <p className="ui-small">{b.lede}</p>
            </div>
            <NameField value={draft} onChange={update} />
            <CategoryField value={draft} onChange={update} />
            <SamplesField value={draft} onChange={update} optional hint={b.samplesHint} />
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

          <section className="ui-card rform-section rnew-locked" aria-labelledby="rnew-knowledge-title">
            <h2 id="rnew-knowledge-title" className="ui-h3">
              <Icon name="lock" className="" />
              {b.knowledgeTitle}
            </h2>
            <p id="rnew-knowledge-why" className="ui-small">
              {b.knowledgeLocked}
            </p>
            <div className="rform-row">
              <Button icon="plus" disabled aria-describedby="rnew-knowledge-why">
                {b.knowledgeTitle}
              </Button>
            </div>
          </section>

          {(draft.isPublic || keepsMore) && (
            <Note>
              {draft.isPublic && b.publicKept} {keepsMore && b.kept}
            </Note>
          )}

          <div className="rform-save">
            {error && (
              <Note tone="err" role="alert">
                {error}
              </Note>
            )}
            <div className="rform-row">
              <p id="rnew-not-published" className="ui-small">
                {b.notPublished}
              </p>
              <Button look="white" disabled={locked} busy={working === 'save'} onClick={() => void saveAndExit()}>
                {working === 'save' ? b.saving : b.save}
              </Button>
              <Button look="primary" icon="check" disabled={locked} busy={creating} aria-describedby="rnew-not-published" onClick={() => void create()}>
                {creating ? b.creating : b.create}
              </Button>
            </div>
          </div>
        </form>

        <aside className="rform-side rnew-side">
          <Card>
            {/* Not a default cover: that is drawn from the Ree's id, and there is none yet. */}
            <div className="rform-cover rnew-blank">
              <Icon name="image" className="" />
              <span>{b.coverLater}</span>
            </div>
            <h2 className="ui-h3">{draft.name.trim() || b.noName}</h2>
            {draft.category && <Badge>{t.common.categories[draft.category]}</Badge>}
            <Button small look="white" icon="refresh" disabled={locked} onClick={() => setConfirming('restart')}>
              {b.restart}
            </Button>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={confirming === 'restart'}
        danger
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
