'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PublishButton } from '@/components/my-rees/publish-button';
import { ReeSettingsPreview } from '@/components/my-rees/preview-button';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { AvatarField } from '@/components/ree-form/avatar-field';
import { changeCount } from '@/components/ree-form/changes';
import { CoverField, useCoverSrc } from '@/components/ree-form/cover-field';
import { AnswerFields, CategoryFields, ColorField, FeeField, NameFields, PostFields, VisibilityField, type ReeFormState } from '@/components/ree-form/fields';
import { ShareStyleFields, VisitorAskFields } from '@/components/ree-form/share-fields';
import { DefaultCover } from '@/components/rees/default-cover';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Card, Note } from '@/components/ui/kit/parts';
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

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="ui-card rform-section">
      <h2 id={`${id}-title`} className="ui-h3">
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
export function ReeSettings({ ree, sources, header, visitorAsksToday }: { ree: Ree; sources: number; header: ReactNode; visitorAsksToday: number }) {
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
  const [cropping, setCropping] = useState(false);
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

  async function save() {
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
      const result = await api<{ error?: ReeFieldError | 'invalid_cover' }>(`/api/rees/${ree.id}`, { method: 'PATCH', json: { ...form, coverBlob, visitorAskSettings, productSheet } });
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

  async function remove() {
    setDeleting(true);
    const result = await api(`/api/rees/${ree.id}`, { method: 'DELETE' });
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

  return (
    <>
      {/* Not while saving: what it would keep is about to be saved. */}
      <ReeSettingsPreview.Provider value={saving ? undefined : preview}>{header}</ReeSettingsPreview.Provider>
      <header>
        <h1 className="ui-h1">{s.title}</h1>
        <p className="ui-small">{s.lede}</p>
      </header>
      <div className="rform-page">
        <form
          className="rform-main"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Section id="identity" title={s.identity}>
            <div className="rform-two">
              <AvatarField value={form.avatarBlob} ree={{ id: ree.id, name: form.name, color: form.color }} onChange={(avatarBlob) => update({ avatarBlob })} onCropping={setCropping} />
              <CoverField value={cover} name={form.name} color={form.color} disabled={saving} onChange={(file) => setCoverEdit(file ? { file } : null)} />
            </div>
            <ColorField value={form} onChange={update} id={ree.id} />
            <p className="ui-small">{s.imageHint}</p>
            <NameFields value={form} onChange={update} />
          </Section>

          <Section id="personality" title={s.personality}>
            <CategoryFields value={form} onChange={update} />
            <AnswerFields value={form} onChange={update}>
              {/* Written by the system; shown to others only once used here and saved. */}
              {!form.sampleQuestions.trim() && ree.suggestedQuestions.length > 0 && (
                <div className="rform-product">
                  <Note icon="sparkle">
                    <b>{t.discover.settings.suggestedTitle}</b> {t.discover.settings.suggestedBody}
                  </Note>
                  <ul className="rform-tags">
                    {ree.suggestedQuestions.map((question) => (
                      <li key={question}>
                        <Badge>{question}</Badge>
                      </li>
                    ))}
                  </ul>
                  <div className="rform-row">
                    <Button
                      small
                      icon="check"
                      onClick={() => {
                        update({ sampleQuestions: ree.suggestedQuestions.join('\n') });
                        toast(t.discover.settings.adopted);
                      }}
                    >
                      {t.discover.settings.adopt}
                    </Button>
                  </div>
                </div>
              )}
            </AnswerFields>
          </Section>

          <Section id="publishing" title={s.publishing}>
            <VisibilityField value={form} onChange={update} moderated={moderated} />
            {(state === 'published' || state === 'unpublished') && (
              <div className="rform-between">
                <div>
                  <b>{more.publishTitle}</b> <ReeStateBadge state={state} t={t} />
                  <p className="ui-small">
                    {more.publishHint} {changes > 0 && state === 'unpublished' && more.saveFirst}
                  </p>
                </div>
                <PublishButton ree={ree} />
              </div>
            )}
            <FeeField value={form} onChange={update} />
            <PostFields value={form} onChange={update} />
          </Section>

          {form.shareStyle && form.productSheet && (
            <Section id="share-style" title={t.reeSetup.shareStyle.title}>
              <ShareStyleFields style={form.shareStyle} sheet={form.productSheet} onChange={update} shareHref={state === 'published' ? `/s/${ree.slug}` : null} />
            </Section>
          )}

          {form.visitorAskSettings && (
            <Section id="visitor-asks" title={t.reeSetup.visitorAsks.title}>
              <VisitorAskFields value={form.visitorAskSettings} onChange={(visitorAskSettings) => update({ visitorAskSettings })} today={visitorAsksToday} />
            </Section>
          )}

          <Section id="danger" title={more.danger}>
            <div className="rform-between">
              <div>
                <b>{s.dangerTitle}</b>
                <p className="ui-small">{s.dangerBody}</p>
              </div>
              <Button small look="danger" icon="trash" disabled={saving} onClick={() => setConfirming(true)}>
                {s.delete}
              </Button>
            </div>
          </Section>

          <div className="rform-save">
            {error && (
              <Note tone="err" role="alert">
                {error}
              </Note>
            )}
            <div className="rform-row">
              <p className="ui-small" role="status">
                {changes > 0 ? fill(more.changes, { n: formatNumber(changes, locale) }) : more.saved}
              </p>
              <Button
                look="white"
                disabled={saving || changes === 0}
                onClick={() => {
                  setForm(baseline);
                  setCoverEdit(undefined);
                  setError('');
                  forgetReePreview(ree);
                }}
              >
                {s.discard}
              </Button>
              <Button type="submit" look="primary" icon="check" busy={saving}>
                {saving ? s.saving : s.save}
              </Button>
            </div>
          </div>
        </form>

        <aside className="rform-side" aria-label={s.overview}>
          <Card>
            <div className="rform-cover">
              {coverSrc ? (
                // eslint-disable-next-line @next/next/no-img-element -- /media, or a local file not uploaded yet
                <img src={coverSrc} alt="" />
              ) : (
                <DefaultCover name={form.name} color={form.color} />
              )}
            </div>
            <h2 className="ui-h3">{form.name.trim() || ree.name}</h2>
            {form.category && <Badge>{t.common.categories[form.category]}</Badge>}
            {form.description.trim() && <p className="ui-small">{form.description}</p>}
            <Link href={`/rees/${ree.id}/knowledge`} className="ui-link">
              <Icon name="file" className="" />
              {s.sources} {formatNumber(sources, locale)}
            </Link>
            <Link href={`/rees/${ree.id}/chat`} className="ui-link">
              <Icon name="chat" className="" />
              {s.test}
            </Link>
            {state === 'published' && (
              <Link href={`/r/${ree.slug}`} className="ui-link">
                <Icon name="external" className="" />
                {s.viewPublic}
              </Link>
            )}
          </Card>
        </aside>
      </div>
      <ConfirmDialog
        open={confirming}
        danger
        icon="trash"
        busy={deleting}
        title={fill(s.deleteTitle, { name: ree.name })}
        body={<p>{s.deleteBody}</p>}
        confirmLabel={s.delete}
        onClose={() => !deleting && setConfirming(false)}
        onConfirm={() => void remove()}
      />
    </>
  );
}
