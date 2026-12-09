'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PublishButton } from '@/components/my-rees/publish-button';
import { ReeSettingsPreview } from '@/components/my-rees/preview-button';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { AvatarField } from '@/components/ree-form/avatar-field';
import { changeCount } from '@/components/ree-form/changes';
import { CoverField, useCoverSrc } from '@/components/ree-form/cover-field';
import { CoverImage } from '@/components/ree-form/cover-image';
import { PublishedDate } from '@/components/ree-form/published-date';
import { AnswerFields, CategoryFields, ColorField, FeeField, NameFields, PostFields, VisibilityField, type ReeFormState } from '@/components/ree-form/fields';
import { ShareStyleFields, VisitorAskFields } from '@/components/ree-form/share-fields';
import { DefaultCover } from '@/components/rees/default-cover';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Field, Input, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { dropSettingsDraft, forgetReePreview, keepSettingsDraft, keptSettingsDraft, reePreviewHref } from '@/lib/client/ree-preview';
import { useUnsavedChanges } from '@/lib/client/unsaved';
import { api, uploadToBlob } from '@/lib/client/upload';
import type { ReeCategory, ReeColor } from '@/lib/constants';
import { reeState } from '@/lib/domain/my-rees';
import { sampleQuestionList, validateReeFields, type ReeFieldError } from '@/lib/domain/ree';
import { isShareStyle, parseProductSheet, productSheetOf } from '@/lib/domain/share-style';
import { parseVisitorAskSettings } from '@/lib/domain/visitor-ask';
import type { Ree } from '@/lib/services/rees';
import { useKeepPublic } from '@/components/my-rees/keep-public-dialog';
import { BountySideCard, BountyVisibilityNote } from '@/components/ree-form/bounty-side';
import { textIn } from '@/components/bounties/words';
import type { ReeBounty } from '@/lib/services/my-bounties';
import './ree-form.css';

/** Undefined: as saved. Null: removed. Otherwise a new file, with its pathname once it has been uploaded. */
type CoverEdit = { file: File; pathname?: string } | null | undefined;
type KeptSettings = { form: ReeFormState; coverEdit: CoverEdit };

function formOf(ree: Ree): ReeFormState {
  return {
    name: ree.name,
    description: ree.description,
    avatarBlob: ree.avatarBlob,
    color: ree.color as ReeColor,
    category: ree.category as ReeCategory,
    tags: ree.tags,
    systemPrompt: ree.systemPrompt,
    sampleQuestions: ree.sampleQuestions.join('\n'),
    isPublic: ree.isPublic && !ree.moderatedAt,
    queryFee: ree.queryFee,
    publicQaEnabled: ree.publicQaEnabled,
    answersPosts: ree.answersPosts,
    visitorAskSettings: { enabled: ree.visitorAsks, perVisitor: ree.visitorAsksPerVisitor, perDay: ree.visitorAsksPerDay },
    shareStyle: isShareStyle(ree.shareStyle) ? ree.shareStyle : 'default',
    productSheet: productSheetOf(ree.productSheet),
  };
}

function Section({ id, title, danger = false, children }: { id: string; title: string; danger?: boolean; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={danger ? 'rform-section is-danger' : 'rform-section'}>
      <h2 id={`${id}-title`}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * `/rees/[id]/settings`: one form, saved as a whole; the server checks all
 * of it again. Publishing and deleting are actions of their own and use
 * what is saved. Edits survive 预览 and coming back from it.
 */
export function ReeSettings({ ree, sources, header, visitorAsksToday, bounty = null }: {
  ree: Ree;
  sources: number;
  header: ReactNode;
  visitorAsksToday: number;
  /** The bounty it won or is in (§7.2): a note under 谁能看, the 悬赏 card, and a line in the delete dialog. */
  bounty?: ReeBounty | null;
}) {
  const { t, locale } = useI18n();
  const s = t.reeSetup.settings;
  const more = t.myRees.settings;
  const router = useNavigationRouter();
  const toast = useToast();
  const [kept] = useState(() => keptSettingsDraft<KeptSettings>(ree));
  const [form, setForm] = useState<ReeFormState>(() => kept?.form ?? formOf(ree));
  const [coverEdit, setCoverEdit] = useState<CoverEdit>(kept?.coverEdit);
  /* What is saved, to tell edits apart: the server's copy, then each successful save's. */
  const [baseline, setBaseline] = useState<ReeFormState>(() => formOf(ree));
  const changes = changeCount(form, baseline) + (coverEdit === undefined ? 0 : 1);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const keepPrivate = useKeepPublic('private');
  const keepDelete = useKeepPublic('delete');
  const [cropping, setCropping] = useState(false);
  const [typed, setTyped] = useState('');
  useUnsavedChanges(changes > 0 && !deleting, s.leaveUnsaved);
  const moderated = Boolean(ree.moderatedAt);
  const state = reeState(ree);
  const cover = coverEdit === undefined ? ree.coverBlob : (coverEdit?.file ?? null);
  const coverSrc = useCoverSrc(cover);
  useEffect(() => {
    const pathname = coverEdit === null ? null : coverEdit?.pathname;
    if (pathname === ree.coverBlob) setCoverEdit(undefined);
  }, [coverEdit, ree.coverBlob]);

  /*
   * Back from 预览 the form has its edits again, so what was kept can go. The
   * browser's forward opens the preview without pressing 预览: what is
   * unsaved by then is kept as the form goes. Anywhere else, it is not.
   */
  const unsaved = useRef<KeptSettings | null>(null);
  useEffect(() => {
    unsaved.current = changes > 0 ? { form, coverEdit } : null;
  });
  const { id, ownerId } = ree;
  useEffect(() => {
    dropSettingsDraft({ id, ownerId });
    return () => {
      if (unsaved.current && window.location.pathname === `/rees/${id}/preview`) keepSettingsDraft<KeptSettings>({ id, ownerId }, unsaved.current);
    };
  }, [id, ownerId]);

  const update = (patch: Partial<ReeFormState>) => setForm((current) => ({ ...current, ...patch }));

  function preview() {
    keepSettingsDraft<KeptSettings>(ree, { form, coverEdit });
    router.push(
      reePreviewHref(
        ree,
        {
          name: form.name.trim(),
          description: form.description.trim(),
          avatarBlob: form.avatarBlob,
          color: form.color,
          category: form.category,
          tags: form.tags,
          sampleQuestions: sampleQuestionList(form.sampleQuestions),
          queryFee: Number.isFinite(form.queryFee) ? form.queryFee : null,
        },
        cover,
      ),
    );
  }

  async function save(confirmKeepPublic = false) {
    if (saving) return;
    /* An open avatar crop is used or cancelled first. */
    if (cropping) return setError(t.reeSetup.messages.crop);
    const invalid = validateReeFields(form, 3);
    if (invalid) return setError(t.reeSetup.messages[invalid.error]);
    /* Turned off, its hidden numbers are not checked: ones left invalid go back to what is saved. */
    const asked = form.visitorAskSettings;
    let visitorAskSettings = asked ? parseVisitorAskSettings(asked) : undefined;
    if (asked && !asked.enabled && typeof visitorAskSettings === 'string') visitorAskSettings = parseVisitorAskSettings({ ...formOf(ree).visitorAskSettings, enabled: false });
    if (typeof visitorAskSettings === 'string') return setError(t.reeSetup.messages[visitorAskSettings]);
    /* Checked as the server checks it; rows left wholly empty are dropped. */
    const productSheet = form.productSheet ? parseProductSheet(form.productSheet) : undefined;
    if (typeof productSheet === 'string') return setError(t.reeSetup.messages[productSheet]);
    setSaving(true);
    setError('');
    try {
      let coverBlob = coverEdit === null ? null : coverEdit?.pathname;
      if (coverEdit && !coverEdit.pathname) {
        const { file } = coverEdit;
        const upload = await uploadToBlob(file, { purpose: 'ree-cover', reeId: ree.id, contentType: file.type, size: file.size });
        if ('error' in upload) return setError(upload.error === 'invalid_cover' ? s.cover.invalid : s.cover.failed);
        coverBlob = upload.pathname;
        /* Uploaded once: saving again after an error uses it. */
        setCoverEdit({ file, pathname: coverBlob });
      }
      const result = await api<{ error?: ReeFieldError | 'invalid_cover' }>(`/api/rees/${ree.id}`, { method: 'PATCH', json: { ...form, coverBlob, visitorAskSettings, productSheet, ...(confirmKeepPublic ? { confirmKeepPublic } : {}) } });
      /* A bounty winner made private inside its keep-public period: warn first (bounties.md §11). */
      if (keepPrivate.check(result, () => save(true))) return;
      if (!result.ok) {
        const code = result.data.error;
        return setError(code === 'invalid_cover' ? s.cover.failed : code && code in t.reeSetup.messages ? t.reeSetup.messages[code] : t.common.errors.generic);
      }
      /* What was sent: hidden numbers may have gone back, and the form shows them. */
      const sent = { ...form, ...(visitorAskSettings ? { visitorAskSettings } : {}), ...(productSheet ? { productSheet } : {}) };
      setForm(sent);
      setBaseline(sent);
      forgetReePreview(ree);
      toast(s.saved);
      router.refresh();
    } catch {
      setError(t.common.errors.generic);
    } finally {
      setSaving(false);
    }
  }

  async function remove(confirmKeepPublic = false) {
    setDeleting(true);
    const result = await api(`/api/rees/${ree.id}`, { method: 'DELETE', ...(confirmKeepPublic ? { json: { confirmKeepPublic } } : {}) });
    if (keepDelete.check(result, () => remove(true))) {
      setDeleting(false);
      setConfirming(false);
      return;
    }
    if (!result.ok) {
      setDeleting(false);
      setConfirming(false);
      return setError(t.common.errors.generic);
    }
    unsaved.current = null;
    forgetReePreview(ree);
    toast(s.deleted);
    router.push('/rees');
    router.refresh();
  }

  const w = t.reeSetup.page;
  const feeBad = error !== '' && error === t.reeSetup.messages.fee;
  const m = t.reeSetup.messages;
  /* A product sheet error shows in the sheet, as the mock-up has it. */
  const sheetError = [m.product_text, m.product_link, m.product_feature, m.product_spec].includes(error) ? { text: error, link: error === m.product_link } : undefined;
  const sectionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) sectionsRef.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [error]);

  return (
    <>
      {/* Not while saving: what it would keep is about to be saved. */}
      <ReeSettingsPreview.Provider value={saving ? undefined : preview}>{header}</ReeSettingsPreview.Provider>
      <h1 className="rform-sr">{s.title}</h1>
      <div className="rform-page">
        <form
          className="rform-main"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div ref={sectionsRef} className="rform-main">
            {error && !sheetError && (
              <Note tone="err" icon="close" role="alert">
                {error}
              </Note>
            )}
            <Section id="identity" title={s.identity}>
              <div className="rform-media">
                <AvatarField page value={form.avatarBlob} ree={{ id: ree.id, name: form.name, color: form.color }} onChange={(avatarBlob) => update({ avatarBlob })} onCropping={setCropping}>
                  <ColorField swatches value={form} onChange={update} id={ree.id} />
                </AvatarField>
                <CoverField page id={ree.id} value={cover} name={form.name} color={form.color} disabled={saving} onChange={(file) => setCoverEdit(file ? { file } : null)} />
              </div>
              <NameFields page value={form} onChange={update} />
            </Section>

            <Section id="personality" title={s.personality}>
              <div className="rform-two">
                <CategoryFields page value={form} onChange={update} />
              </div>
              <AnswerFields page value={form} onChange={update}>
                {/* Written by the system; shown to others only once used here and saved. */}
                {!form.sampleQuestions.trim() && ree.suggestedQuestions.length > 0 && (
                  <div className="ui-note is-info rform-suggest">
                    <Icon name="sparkle" className="" />
                    <span>
                      <b>{t.discover.settings.suggestedTitle}</b>
                      <br />
                      {t.discover.settings.suggestedBody}
                      <ul>
                        {ree.suggestedQuestions.map((question) => (
                          <li key={question}>{question}</li>
                        ))}
                      </ul>
                    </span>
                    <Button
                      small
                      onClick={() => {
                        update({ sampleQuestions: ree.suggestedQuestions.join('\n') });
                        toast(t.discover.settings.adopted);
                      }}
                    >
                      {t.discover.settings.adopt}
                    </Button>
                  </div>
                )}
              </AnswerFields>
            </Section>

            <Section id="publishing" title={s.publishing}>
              <VisibilityField page value={form} onChange={update} moderated={moderated} />
              {!moderated && <BountyVisibilityNote bounty={bounty} published={state === 'published'} />}
              {(state === 'published' || state === 'unpublished') && (
                <div className="rform-pubrow">
                  {state === 'published' ? (
                    <>
                      <Badge tone="ok" icon="globe">
                        {w.published}
                      </Badge>
                      <PublishedDate at={ree.publishedAt} />
                    </>
                  ) : (
                    <>
                      <ReeStateBadge state={state} t={t} />
                      <span className="rform-fine">
                        {more.publishHint} {changes > 0 && more.saveFirst}
                      </span>
                    </>
                  )}
                  <span className="rform-grow" />
                  <PublishButton ree={ree} />
                </div>
              )}
              <FeeField page invalid={feeBad} value={form} onChange={update} />
              <PostFields page value={form} onChange={update} />
            </Section>

            {(form.shareStyle && form.productSheet) || form.visitorAskSettings ? (
              <Section id="share-style" title={w.share}>
                {form.shareStyle && form.productSheet && <ShareStyleFields page error={sheetError} style={form.shareStyle} sheet={form.productSheet} onChange={update} shareHref={state === 'published' ? `/s/${ree.slug}` : null} />}
                {form.visitorAskSettings && <VisitorAskFields page value={form.visitorAskSettings} onChange={(visitorAskSettings) => update({ visitorAskSettings })} today={visitorAsksToday} />}
              </Section>
            ) : null}

            <Section id="danger" title={w.danger} danger>
              {/* A winner can be unpublished here too (v47); the keep-public warning comes first. */}
              {bounty?.kind === 'won' && state === 'published' && (
                <div className="rform-dz">
                  <div>
                    <b>{t.myBounties.ree.unpublish}</b>
                    <small>{t.myBounties.ree.unpublishNote}</small>
                  </div>
                  <PublishButton ree={ree} />
                </div>
              )}
              <div className="rform-dz">
                <div>
                  <b>{s.delete}</b>
                  <small>{w.deleteBody}</small>
                </div>
                <Button small look="danger" icon="trash" disabled={saving} onClick={() => setConfirming(true)}>
                  {w.deleteButton}
                </Button>
              </div>
            </Section>
          </div>

          <div className="rform-save">
            <small role="status">
              <Icon name={changes > 0 ? 'pen' : 'check'} className="" />
              {changes > 0 ? fill(w.changes, { n: formatNumber(changes, locale) }) : w.noChanges}
            </small>
            <span className="rform-grow" />
            <Button
              disabled={saving || changes === 0}
              onClick={() => {
                setForm(baseline);
                setCoverEdit(undefined);
                setError('');
                forgetReePreview(ree);
              }}
            >
              {w.discard}
            </Button>
            <Button type="submit" look="primary" icon="check" busy={saving}>
              {saving ? s.saving : w.save}
            </Button>
          </div>
        </form>

        <aside className="rform-side" aria-label={s.overview}>
          <section className="rform-card rform-over">
            <div className="rform-cover">
              <CoverImage src={coverSrc}>
                <DefaultCover id={ree.id} name={form.name} color={form.color} />
              </CoverImage>
            </div>
            <b>{form.name.trim() || ree.name}</b>
            {form.category && <span className="rform-tagx">{t.common.categories[form.category]}</span>}
            {form.description.trim() && <p className="rform-fine rform-clamp">{form.description}</p>}
            <div className="rform-acts">
              <Link href={`/rees/${ree.id}/knowledge`} className="rform-act">
                <Icon name="notebook" className="" />
                {fill(w.sources, { n: formatNumber(sources, locale) })}
              </Link>
              <Link href={`/rees/${ree.id}/chat`} className="rform-act">
                <Icon name="msg" className="" />
                {s.test}
              </Link>
              {state === 'published' && (
                <Link href={`/r/${ree.slug}`} className="rform-act">
                  <Icon name="globe" className="" />
                  {s.viewPublic}
                </Link>
              )}
            </div>
          </section>
          {bounty && !moderated && <BountySideCard bounty={bounty} />}
        </aside>
      </div>
      <Dialog
        open={confirming}
        onClose={() => !deleting && setConfirming(false)}
        icon="trash"
        small
        title={fill(s.deleteTitle, { name: ree.name })}
        subtitle={s.deleteBody}
        footer={
          <>
            <Button data-autofocus="" disabled={deleting} onClick={() => setConfirming(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button look="danger" className="rform-danger-solid" icon="trash" busy={deleting} disabled={typed.trim() !== ree.name.trim()} onClick={() => void remove()}>
              {w.deleteDo}
            </Button>
          </>
        }
      >
        {bounty?.kind === 'entered' && (
          <Note tone="info" icon="trophy">
            {fill(t.myBounties.ree.delete, { bounty: textIn(bounty.title, locale) })}
          </Note>
        )}
        <Field id="ree-delete-name" label={w.deleteConfirm}>
          <Input id="ree-delete-name" autoComplete="off" placeholder={ree.name} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </Field>
      </Dialog>
      {keepPrivate.dialog}
      {keepDelete.dialog}
    </>
  );
}
