'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useI18n } from '@/i18n/client';
import { fill, formatDate } from '@/i18n/format';
import { BOUNTY_LIMITS, BOUNTY_SUBJECTS, type BountyStatus, type BountyText, type QuestionKind, type QuestionVariant } from '@/lib/domain/bounty';
import { AUTHORING_LIMITS, DECLINE_RUBRIC, type BountyFields, type PublishProblem } from '@/lib/domain/bounty-authoring';
import { Badge, Button, Field, Input, Note, Textarea, buttonClass } from '@/components/ui/kit/parts';
import { BackLink, Fine, InlineFields, MiniInput, PageHead, Panel, Row, TextAction } from '@/components/ui/kit/records';
import { Segmented } from '@/components/ui/kit/choices';
import { EditorColumns, FieldPair, FormatToolbar, KindTag, LineAdd, LineInput, LineItem, LineList, TagInput } from '@/components/ui/kit/editor';
import { useToast } from '@/components/ui/toast';
import { CI } from '@/components/admin/console-icon';
import { ConfirmModal, Modal } from '@/components/admin/console-modal';
import { sendBountyAction, useBountyError } from '@/components/admin/bounty-actions';
import { BountyTrials, type TrialItem } from '@/components/admin/bounty-trials';

type Lang = 'zh' | 'en';

/** What the editor opens with: the record as `openBountyEditor` gives it, dates as ISO text; `id` null for a new one. */
export interface BountyEditorInitial {
  id: string | null;
  status: BountyStatus;
  revision: number;
  fields: BountyFields;
  questions: { id: string; kind: QuestionKind; question: string; variants: QuestionVariant[]; referenceAnswer: string; rubric: string[] }[];
  locked: boolean;
  slotsTaken: number;
  publishedAt: string | null;
  cancelReason: string | null;
}

interface DraftQuestion {
  key: string;
  id: string | null;
  kind: QuestionKind;
  question: string;
  variants: QuestionVariant[];
  referenceAnswer: string;
  rubric: string[];
}

type Numbers = Record<'reward' | 'fee' | 'places' | 'runs' | 'cooldown' | 'keep' | 'accuracy' | 'citation', string>;

let nextKey = 0;
const newKey = () => `new-${++nextKey}`;
const other = (lang: Lang): Lang => (lang === 'zh' ? 'en' : 'zh');
const grouped = (value: number) => value.toLocaleString('en-US');
/** A whole number as typed, with or without thousands commas; anything else is null. */
const whole = (value: string) => {
  const plain = value.trim().replace(/,/g, '');
  return /^\d+$/.test(plain) ? Number(plain) : null;
};
/** Hours as typed (decimals allowed) in whole minutes; anything else is null. */
const minutes = (value: string) => (/^\d+(\.\d+)?$/.test(value.trim()) ? Math.round(Number(value.trim()) * 60) : null);

function numbersOf(fields: BountyFields): Numbers {
  return {
    reward: grouped(fields.rewardCredits),
    fee: grouped(fields.runFeeCredits),
    places: String(fields.maxWinners),
    runs: String(fields.maxRunsPerUser),
    cooldown: String(Number((fields.runCooldownMinutes / 60).toFixed(2))),
    keep: String(fields.keepPublicDays),
    accuracy: String(fields.passRule.accuracy),
    citation: String(fields.passRule.citation),
  };
}

function draftsOf(questions: BountyEditorInitial['questions'], keys: string[] = []): DraftQuestion[] {
  return questions.map((question, index) => ({
    key: keys[index] ?? question.id,
    id: question.id,
    kind: question.kind,
    question: question.question,
    variants: question.variants,
    referenceAnswer: question.referenceAnswer,
    rubric: question.kind === 'decline' ? [] : question.rubric,
  }));
}

const blankQuestion = (): DraftQuestion => ({ key: newKey(), id: null, kind: 'answer', question: '', variants: [], referenceAnswer: '', rubric: [] });

/** What the server is sent for the questions: no keys, no empty lines. */
const questionsPayload = (questions: DraftQuestion[]) =>
  questions.map(({ id, kind, question, variants, referenceAnswer, rubric }) => ({
    id,
    kind,
    question,
    variants: variants.filter((variant) => variant.text.trim()),
    referenceAnswer: kind === 'decline' ? '' : referenceAnswer,
    rubric: kind === 'decline' ? [] : rubric.filter((line) => line.trim()),
  }));

const snapshot = (fields: BountyFields, numbers: Numbers, questions: DraftQuestion[]) => JSON.stringify([fields, numbers, questionsPayload(questions)]);

/** A question has all that publishing needs (§6.2). */
function complete(question: DraftQuestion): boolean {
  if (!question.question.trim()) return false;
  if (!question.variants.some((variant) => !variant.draft && variant.text.trim())) return false;
  return question.kind === 'decline' || (Boolean(question.referenceAnswer.trim()) && question.rubric.some((line) => line.trim()));
}

/**
 * The bounty editor (the mockup's 管理后台 · 悬赏, admin-edit;
 * docs/design/bounties.md §9): basics, brief and questions on the left,
 * reward, rules and status on the right. Title, scope, brief and knowledge
 * points are written in both languages, one at a time; the questions in
 * the bounty's one language. Nothing is kept until 存草稿 / 保存.
 */
export function BountyEditor({ initial, termsBlocked, trials = [] }: { initial: BountyEditorInitial; termsBlocked: boolean; trials?: TrialItem[] }) {
  const { t, locale } = useI18n();
  const b = t.consoleBounties;
  const e = b.editor;
  const router = useRouter();
  const toast = useToast();
  const errorText = useBountyError();
  const id = useId();

  const [record, setRecord] = useState(initial);
  const [fields, setFields] = useState(initial.fields);
  const [numbers, setNumbers] = useState(() => numbersOf(initial.fields));
  const [questions, setQuestions] = useState(() => draftsOf(initial.questions));
  const [openKey, setOpenKey] = useState<string | null>(() => initial.questions[0]?.id ?? null);
  const [contentLang, setContentLang] = useState<Lang>(locale);
  const [baseline, setBaseline] = useState(() => snapshot(initial.fields, numbersOf(initial.fields), draftsOf(initial.questions)));
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'move' | 'delete'>(null);
  const [drafting, setDrafting] = useState<string | null>(null);
  const [problems, setProblems] = useState<PublishProblem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'end' | 'cancel' | 'delete'>(null);
  const [reason, setReason] = useState('');
  const briefRef = useRef<HTMLTextAreaElement>(null);

  const closed = record.status === 'ended' || record.status === 'cancelled';
  const questionsFixed = closed || record.locked;
  const dirty = snapshot(fields, numbers, questions) !== baseline;
  const isDraft = record.status === 'draft';

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const setText = (key: 'title' | 'scope' | 'brief', value: string) => setFields((current) => ({ ...current, [key]: { ...current[key], [contentLang]: value } }));
  const setNumber = (key: keyof Numbers, value: string) => setNumbers((current) => ({ ...current, [key]: value }));
  const updateQuestion = (key: string, change: (question: DraftQuestion) => DraftQuestion) => setQuestions((current) => current.map((question) => (question.key === key ? change(question) : question)));

  /** The fields as the server reads them; null, with the error shown, when a number is not one. */
  function fieldsPayload(): BountyFields | null {
    const values = {
      rewardCredits: whole(numbers.reward),
      runFeeCredits: whole(numbers.fee),
      maxWinners: whole(numbers.places),
      maxRunsPerUser: whole(numbers.runs),
      runCooldownMinutes: minutes(numbers.cooldown),
      keepPublicDays: whole(numbers.keep),
      accuracy: whole(numbers.accuracy),
      citation: whole(numbers.citation),
    };
    if (Object.values(values).some((value) => value === null)) {
      setError(e.errors.invalid_numbers);
      return null;
    }
    const { accuracy, citation, ...rest } = values as Record<keyof typeof values, number>;
    return { ...fields, ...rest, passRule: { accuracy, citation } };
  }

  /** Takes the server's record as the new starting point, keeping each question's card. */
  function take(view: BountyEditorInitial) {
    const keys = questions.map((question) => question.key);
    const next = draftsOf(view.questions, keys);
    setRecord(view);
    setFields(view.fields);
    setNumbers(numbersOf(view.fields));
    setQuestions(next);
    setBaseline(snapshot(view.fields, numbersOf(view.fields), next));
  }

  /**
   * Saves; the record as it now is, or null when it was refused. The first
   * save of a new bounty creates it, and the address becomes its own
   * without leaving the page.
   */
  async function save(): Promise<{ id: string; revision: number } | null> {
    const payload = fieldsPayload();
    if (!payload) return null;
    setError(null);
    setProblems([]);
    const body = { fields: payload, ...(questionsFixed ? {} : { questions: questionsPayload(questions) }) };
    const result = record.id
      ? await sendBountyAction(`/api/admin/bounties/${record.id}`, 'PATCH', { revision: record.revision, ...body })
      : await sendBountyAction('/api/admin/bounties', 'POST', body);
    if (!result.ok) {
      setError(errorText(result.code));
      return null;
    }
    const view = result.data as unknown as BountyEditorInitial;
    take(view);
    if (!record.id) window.history.replaceState(null, '', `/admin/bounties/${view.id}`);
    return { id: view.id!, revision: view.revision };
  }

  async function onSave() {
    setBusy('save');
    const saved = await save();
    setBusy(null);
    if (!saved) return;
    toast(e.saved);
  }

  async function onPublish() {
    setBusy('publish');
    const saved = dirty || !record.id ? await save() : { id: record.id, revision: record.revision };
    if (!saved) {
      setBusy(null);
      return;
    }
    const result = await sendBountyAction(`/api/admin/bounties/${saved.id}/publish`, 'POST', { revision: saved.revision });
    setBusy(null);
    if (!result.ok) {
      if (result.code === 'publish_blocked' && Array.isArray(result.data.problems)) setProblems(result.data.problems as PublishProblem[]);
      else setError(errorText(result.code));
      return;
    }
    take(result.data as unknown as BountyEditorInitial);
    toast(e.published);
  }

  async function move(kind: 'pause' | 'resume' | 'end' | 'cancel') {
    if (!record.id) return;
    setBusy('move');
    setError(null);
    const result = await sendBountyAction(`/api/admin/bounties/${record.id}/status`, 'POST', { move: kind, revision: record.revision, reason: kind === 'cancel' ? reason : undefined });
    setBusy(null);
    if (!result.ok) {
      setError(errorText(result.code));
      setDialog(null);
      return;
    }
    setRecord((current) => ({ ...current, status: result.data.status as BountyStatus, revision: Number(result.data.revision), cancelReason: kind === 'cancel' ? reason.trim() : current.cancelReason }));
    setDialog(null);
    toast(kind === 'pause' ? b.paused : kind === 'resume' ? b.resumed : kind === 'end' ? b.ended : e.cancelled);
  }

  async function remove() {
    if (!record.id) return;
    setBusy('delete');
    const result = await sendBountyAction(`/api/admin/bounties/${record.id}`, 'DELETE', { revision: record.revision });
    setBusy(null);
    setDialog(null);
    if (!result.ok) {
      setError(errorText(result.code));
      return;
    }
    setBaseline(snapshot(fields, numbers, questions));
    router.replace('/admin/bounties');
  }

  async function draftParaphrases(question: DraftQuestion) {
    setDrafting(question.key);
    const result = await sendBountyAction('/api/admin/bounties/paraphrases', 'POST', { question: question.question, lang: fields.lang, bountyId: record.id ?? undefined });
    setDrafting(null);
    if (!result.ok) {
      toast(errorText(result.code));
      return;
    }
    const drafted = (result.data.paraphrases as string[]) ?? [];
    let added = 0;
    updateQuestion(question.key, (current) => {
      const kept = current.variants.filter((variant) => !variant.draft && variant.text.trim());
      const room = BOUNTY_LIMITS.variants.max - kept.length;
      const fresh = drafted.slice(0, Math.max(0, room)).map((text) => ({ text, draft: true }));
      added = fresh.length;
      return { ...current, variants: [...kept, ...fresh] };
    });
    toast(fill(e.drafted, { n: added || drafted.length }));
  }

  /* ---- Knowledge points, in the language being written ---- */
  const points = fields.knowledgePoints;
  const missing = points.findIndex((point) => !point[contentLang].trim());
  function addPoint(value: string) {
    setFields((current) => {
      const list = current.knowledgePoints.map((point) => ({ ...point }));
      const gap = list.findIndex((point) => !point[contentLang].trim());
      if (gap >= 0) list[gap] = { ...list[gap]!, [contentLang]: value.slice(0, AUTHORING_LIMITS.pointChars) };
      else if (list.length < BOUNTY_LIMITS.knowledgePoints.max) list.push({ [contentLang]: value.slice(0, AUTHORING_LIMITS.pointChars), [other(contentLang)]: '' } as unknown as BountyText);
      return { ...current, knowledgePoints: list };
    });
  }
  const removePoint = (index: number) => setFields((current) => ({ ...current, knowledgePoints: current.knowledgePoints.filter((_, at) => at !== index) }));

  const langName = (lang: Lang) => b.langs[lang];
  const title = fields.title[locale] || fields.title[other(locale)] || (record.id ? b.untitled : e.newTitle);
  const reward = whole(numbers.reward);
  const places = whole(numbers.places);
  const statusLine = fill(e.statusLines[record.status], {
    date: record.publishedAt ? formatDate(record.publishedAt, locale) : '—',
    reason: record.cancelReason ?? '',
  });

  const head = (
    <>
      <BackLink href="/admin/bounties">{e.back}</BackLink>
      <PageHead
        title={
          <>
            {title}
            <Badge tone={record.status === 'live' ? 'ok' : record.status === 'paused' || record.status === 'full' ? 'warn' : 'mute'}>{b.statuses[record.status]}</Badge>
            {dirty && <span className="cn-bt-dirty">{e.unsaved}</span>}
          </>
        }
        actions={
          !closed && (
            <>
              <Button small busy={busy === 'save'} disabled={Boolean(busy)} onClick={onSave}>
                {isDraft ? e.saveDraft : e.save}
              </Button>
              <span className={buttonClass('secondary', { small: true, className: 'is-off' })} aria-disabled="true" title={e.previewSoon}>
                <CI name="eye" />
                {e.preview}
              </span>
              {isDraft && (
                <Button look="primary" small busy={busy === 'publish'} disabled={Boolean(busy)} onClick={onPublish}>
                  <CI name="globe" />
                  {e.publish}
                </Button>
              )}
            </>
          )
        }
      />
    </>
  );

  const notes = (
    <>
      {isDraft && termsBlocked && (
        <Note tone="warn">
          {e.termsBlocked}{' '}
          <Link className="ui-link" href="/admin/bounties/settings">
            {t.consoleBounties.settings.title}
          </Link>
        </Note>
      )}
      {problems.length > 0 && (
        <div className="cn-bt-problems" role="alert">
          <b>{e.problemsTitle}</b>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{e.problems[problem]}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <Note tone="err" role="alert">
          {error}
        </Note>
      )}
    </>
  );

  const basics = (
    <Panel title={e.basics} actions={<Segmented label={e.contentLang} value={contentLang} onChange={setContentLang} items={(['zh', 'en'] as const).map((lang) => ({ key: lang, label: langName(lang) }))} />}>
      <FieldPair>
        <Field id={`${id}-subject`} label={e.subject}>
          <select id={`${id}-subject`} className="ui-input" disabled={closed} value={fields.subject} onChange={(event) => setFields((current) => ({ ...current, subject: event.target.value as BountyFields['subject'] }))}>
            {BOUNTY_SUBJECTS.map((subject) => (
              <option key={subject} value={subject}>
                {b.subjects[subject]}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-title`} label={e.titleLabel} note={contentLang !== locale ? langName(contentLang) : undefined}>
          <Input id={`${id}-title`} autoComplete="off" lang={contentLang} disabled={closed} maxLength={AUTHORING_LIMITS.titleChars} value={fields.title[contentLang]} placeholder={fields.title[other(contentLang)] || undefined} onChange={(event) => setText('title', event.target.value)} />
        </Field>
      </FieldPair>
      <Field id={`${id}-scope`} label={e.scope} note={contentLang !== locale ? langName(contentLang) : undefined}>
        <Input id={`${id}-scope`} autoComplete="off" lang={contentLang} disabled={closed} maxLength={AUTHORING_LIMITS.scopeChars} value={fields.scope[contentLang]} placeholder={fields.scope[other(contentLang)] || undefined} onChange={(event) => setText('scope', event.target.value)} />
      </Field>
      <Field id={`${id}-points`} label={e.points} note={e.pointsNote}>
        <TagInput
          id={`${id}-points`}
          values={points.map((point) => ({ text: point[contentLang] || point[other(contentLang)], muted: !point[contentLang].trim() }))}
          onAdd={addPoint}
          onRemove={removePoint}
          placeholder={missing >= 0 ? fill(e.pointTranslate, { point: points[missing]![other(contentLang)], lang: langName(contentLang) }) : e.pointAdd}
          inputLabel={e.pointAddLabel}
          removeLabel={(point) => fill(e.pointRemove, { point })}
          maxLength={AUTHORING_LIMITS.pointChars}
          disabled={closed}
          full={missing < 0 && points.length >= BOUNTY_LIMITS.knowledgePoints.max}
        />
      </Field>
    </Panel>
  );

  const brief = (
    <Panel title={e.brief}>
      <FormatToolbar
        target={briefRef}
        value={fields.brief[contentLang]}
        onChange={(value) => setText('brief', value)}
        labels={{ toolbar: e.format, bold: e.bold, italic: e.italic, list: e.list, link: e.link }}
        note={contentLang !== locale ? `${e.markdown} · ${langName(contentLang)}` : e.markdown}
        disabled={closed}
      />
      <Textarea
        ref={briefRef}
        className="cn-bt-brief"
        rows={5}
        lang={contentLang}
        aria-label={e.brief}
        disabled={closed}
        maxLength={AUTHORING_LIMITS.briefChars}
        value={fields.brief[contentLang]}
        placeholder={fields.brief[other(contentLang)] || undefined}
        onChange={(event) => setText('brief', event.target.value)}
      />
    </Panel>
  );

  const questionsPanel = (
    <Panel
      title={e.questions}
      small={fill(e.questionsNote, { n: questions.length })}
      actions={
        <label className="cn-bt-qlang">
          <span>{e.questionsLang}</span>
          <select className="ui-input" disabled={questionsFixed} value={fields.lang} onChange={(event) => setFields((current) => ({ ...current, lang: event.target.value as Lang }))}>
            {(['zh', 'en'] as const).map((lang) => (
              <option key={lang} value={lang}>
                {langName(lang)}
              </option>
            ))}
          </select>
        </label>
      }
    >
      {record.locked ? <Note tone="info">{e.questionsLocked}</Note> : !isDraft && !closed && <Fine>{e.questionsPublished}</Fine>}
      {questions.map((question, index) => (
        <QuestionCard
          key={question.key}
          question={question}
          index={index}
          open={openKey === question.key}
          onOpen={() => setOpenKey(question.key)}
          onChange={(change) => updateQuestion(question.key, change)}
          onRemove={isDraft || !question.id ? () => setQuestions((current) => current.filter((item) => item.key !== question.key)) : undefined}
          disabled={questionsFixed}
          lang={fields.lang}
          drafting={drafting === question.key}
          onDraft={() => draftParaphrases(question)}
        />
      ))}
      {!questionsFixed && questions.length < BOUNTY_LIMITS.questions.max && (
        <Button
          small
          className="cn-bt-addq"
          onClick={() => {
            const fresh = blankQuestion();
            setQuestions((current) => [...current, fresh]);
            setOpenKey(fresh.key);
          }}
        >
          <CI name="plus" />
          {e.addQuestion}
        </Button>
      )}
      <Fine>{e.questionsFine}</Fine>
    </Panel>
  );

  const rules = (
    <Panel title={e.rules}>
      <Field id={`${id}-reward`} label={e.reward}>
        <InlineFields>
          <MiniInput id={`${id}-reward`} inputMode="numeric" disabled={closed} invalid={reward === null} value={numbers.reward} onChange={(event) => setNumber('reward', event.target.value)} />
          {e.rewardUnit}
        </InlineFields>
      </Field>
      <Field id={`${id}-fee`} label={e.fee}>
        <InlineFields>
          <MiniInput id={`${id}-fee`} inputMode="numeric" disabled={closed} invalid={whole(numbers.fee) === null} value={numbers.fee} onChange={(event) => setNumber('fee', event.target.value)} />
          credits
        </InlineFields>
      </Field>
      <Field id={`${id}-places`} label={e.places} hint={reward !== null && places !== null ? fill(e.pool, { reward: grouped(reward), places: grouped(places), pool: grouped(reward * places) }) : undefined}>
        <InlineFields>
          <MiniInput id={`${id}-places`} inputMode="numeric" disabled={closed} invalid={places === null} value={numbers.places} onChange={(event) => setNumber('places', event.target.value)} />
          {e.placesUnit}
        </InlineFields>
      </Field>
      <FieldPair>
        <Field id={`${id}-deadline`} label={e.deadline}>
          <Input id={`${id}-deadline`} type="date" disabled={closed} value={fields.deadline} onChange={(event) => setFields((current) => ({ ...current, deadline: event.target.value }))} />
        </Field>
        <Field id={`${id}-runs`} label={e.runs}>
          <Input id={`${id}-runs`} inputMode="numeric" autoComplete="off" disabled={closed} aria-invalid={whole(numbers.runs) === null || undefined} value={numbers.runs} onChange={(event) => setNumber('runs', event.target.value)} />
        </Field>
        <Field id={`${id}-cooldown`} label={e.cooldown}>
          <Input id={`${id}-cooldown`} inputMode="decimal" autoComplete="off" disabled={closed} aria-invalid={minutes(numbers.cooldown) === null || undefined} value={numbers.cooldown} onChange={(event) => setNumber('cooldown', event.target.value)} />
        </Field>
        <Field id={`${id}-keep`} label={e.keepPublic}>
          <Input id={`${id}-keep`} inputMode="numeric" autoComplete="off" disabled={closed} aria-invalid={whole(numbers.keep) === null || undefined} value={numbers.keep} onChange={(event) => setNumber('keep', event.target.value)} />
        </Field>
      </FieldPair>
      <Field id={`${id}-accuracy`} label={e.passMark} hint={e.passHint}>
        <InlineFields>
          {e.accuracy}
          <MiniInput id={`${id}-accuracy`} narrow inputMode="numeric" disabled={closed} invalid={whole(numbers.accuracy) === null} value={numbers.accuracy} onChange={(event) => setNumber('accuracy', event.target.value)} />/ 10 ·{' '}
          {e.citation}
          <MiniInput narrow inputMode="numeric" aria-label={`${e.passMark} · ${e.citation}`} disabled={closed} invalid={whole(numbers.citation) === null} value={numbers.citation} onChange={(event) => setNumber('citation', event.target.value)} />/ 10
        </InlineFields>
      </Field>
      <Fine>{e.rulesFine}</Fine>
    </Panel>
  );

  const status = (
    <Panel title={e.status}>
      <Fine>{statusLine}</Fine>
      <Row className="cn-bt-moves">
        {record.status === 'paused' ? (
          <TextAction disabled={Boolean(busy) || !record.id} onClick={() => move('resume')}>
            <CI name="play" />
            {b.actions.resume}
          </TextAction>
        ) : (
          <TextAction disabled={Boolean(busy) || record.status !== 'live'} onClick={() => move('pause')}>
            <CI name="pause" />
            {b.actions.pause}
          </TextAction>
        )}
        <TextAction danger disabled={Boolean(busy) || (record.status !== 'live' && record.status !== 'paused')} onClick={() => setDialog('end')}>
          <CI name="stop" />
          {b.actions.end}
        </TextAction>
        {!isDraft && !closed && (
          <TextAction danger disabled={Boolean(busy)} onClick={() => setDialog('cancel')}>
            <CI name="ban" />
            {e.cancel}
          </TextAction>
        )}
        {isDraft && record.id && (
          <TextAction danger disabled={Boolean(busy)} onClick={() => setDialog('delete')}>
            <CI name="trash" />
            {e.deleteDraft}
          </TextAction>
        )}
      </Row>
    </Panel>
  );

  return (
    <>
      {head}
      {notes}
      <EditorColumns
        className="cn-bt-ed"
        main={
          <>
            {basics}
            {brief}
            {questionsPanel}
          </>
        }
        side={
          <>
            {rules}
            {status}
            {record.id && !closed && <BountyTrials bountyId={record.id} title={title} trials={trials} blocked={dirty ? t.consoleBounties.trials.saveFirst : null} />}
          </>
        }
      />
      <ConfirmModal
        open={dialog === 'end'}
        danger
        icon="stop"
        busy={busy === 'move'}
        title={fill(b.endConfirm.title, { title })}
        body={b.endConfirm.body}
        confirmLabel={b.endConfirm.confirm}
        onClose={() => setDialog(null)}
        onConfirm={() => move('end')}
      />
      <ConfirmModal
        open={dialog === 'delete'}
        danger
        icon="trash"
        busy={busy === 'delete'}
        title={e.deleteDialog.title}
        body={e.deleteDialog.body}
        confirmLabel={e.deleteDialog.confirm}
        onClose={() => setDialog(null)}
        onConfirm={remove}
      />
      <Modal
        open={dialog === 'cancel'}
        danger
        icon="ban"
        footStart
        title={fill(e.cancelDialog.title, { title })}
        subtitle={e.cancelDialog.body}
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button data-autofocus="" onClick={() => setDialog(null)}>
              {t.common.actions.cancel}
            </Button>
            <Button look="danger" busy={busy === 'move'} disabled={!reason.trim()} onClick={() => move('cancel')}>
              {e.cancelDialog.confirm}
            </Button>
          </>
        }
      >
        <Field id={`${id}-reason`} label={e.cancelDialog.reason}>
          <Textarea id={`${id}-reason`} rows={3} maxLength={AUTHORING_LIMITS.cancelReasonChars} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </Modal>
    </>
  );
}

/** One question (the mockup's aq): a line when closed, every part when open. */
function QuestionCard({ question, index, open, onOpen, onChange, onRemove, disabled, lang, drafting, onDraft }: {
  question: DraftQuestion;
  index: number;
  open: boolean;
  onOpen: () => void;
  onChange: (change: (question: DraftQuestion) => DraftQuestion) => void;
  onRemove?: () => void;
  disabled: boolean;
  lang: Lang;
  drafting: boolean;
  onDraft: () => void;
}) {
  const { t } = useI18n();
  const e = t.consoleBounties.editor;
  const id = useId();
  const n = index + 1;
  const decline = question.kind === 'decline';
  const kindLabel = e.kinds[question.kind];
  const variants = question.variants;
  const rubric = question.rubric;

  if (!open) {
    const done = complete(question);
    const kept = variants.filter((variant) => variant.text.trim()).length;
    return (
      <div className="cn-aq">
        <button type="button" className="cn-aq-h" aria-label={fill(e.open, { n })} onClick={onOpen}>
          <b>{fill(e.questionNo, { n })}</b>
          <KindTag negative={decline}>{kindLabel}</KindTag>
          <span className="cn-aq-q">{question.question || '—'}</span>
          <small className={done ? 'cn-ok' : 'cn-warn'}>
            <CI name={done ? 'check' : 'alert'} />
            {done ? fill(decline ? e.summaryDecline : e.summary, { v: kept, r: rubric.filter((line) => line.trim()).length }) : e.incomplete}
          </small>
        </button>
      </div>
    );
  }

  const setVariant = (at: number, change: Partial<QuestionVariant>) => onChange((current) => ({ ...current, variants: current.variants.map((variant, i) => (i === at ? { ...variant, ...change } : variant)) }));
  const setLine = (at: number, value: string) => onChange((current) => ({ ...current, rubric: current.rubric.map((line, i) => (i === at ? value : line)) }));

  return (
    <div className="cn-aq is-open">
      <div className="cn-aq-h">
        <b>{fill(e.questionNo, { n })}</b>
        <button type="button" className="cn-aq-kind" disabled={disabled} title={fill(e.kindSwitch, { kind: e.kinds[decline ? 'answer' : 'decline'] })} onClick={() => onChange((current) => ({ ...current, kind: decline ? 'answer' : 'decline' }))}>
          <KindTag negative={decline}>{kindLabel}</KindTag>
        </button>
        <span className="cn-aq-sp" />
        {onRemove && !disabled && (
          <TextAction aria-label={fill(e.removeQuestion, { n })} title={fill(e.removeQuestion, { n })} onClick={onRemove}>
            <CI name="x" />
          </TextAction>
        )}
      </div>
      <Field id={`${id}-q`} label={e.question}>
        <Textarea id={`${id}-q`} rows={2} lang={lang} disabled={disabled} maxLength={BOUNTY_LIMITS.questionChars} value={question.question} onChange={(event) => onChange((current) => ({ ...current, question: event.target.value }))} />
      </Field>
      <div className="ui-field">
        <span className="ui-field-label">
          {e.paraphrases}
          <small>{e.paraphrasesNote}</small>
        </span>
        <LineList tone="info" label={e.paraphrases}>
          {variants.map((variant, at) => (
            <LineItem key={at} icon="refresh">
              <LineInput lang={lang} aria-label={`${e.paraphrases} ${at + 1}`} disabled={disabled} maxLength={BOUNTY_LIMITS.questionChars} value={variant.text} onChange={(event) => setVariant(at, { text: event.target.value.replace(/\s*\n\s*/g, ' ') })} />
              {variant.draft && (
                <>
                  <KindTag>{e.draft}</KindTag>
                  {!disabled && (
                    <TextAction title={e.keepLabel} onClick={() => setVariant(at, { draft: false })}>
                      <CI name="check" />
                      {e.keep}
                    </TextAction>
                  )}
                </>
              )}
              {!disabled && (
                <TextAction aria-label={e.removeLine} title={e.removeLine} onClick={() => onChange((current) => ({ ...current, variants: current.variants.filter((_, i) => i !== at) }))}>
                  <CI name="x" />
                </TextAction>
              )}
            </LineItem>
          ))}
          {!disabled && variants.length < BOUNTY_LIMITS.variants.max && (
            <LineAdd onClick={() => onChange((current) => ({ ...current, variants: [...current.variants, { text: '', draft: false }] }))}>{e.addParaphrase}</LineAdd>
          )}
        </LineList>
        {!disabled && (
          <Row>
            <Button small busy={drafting} disabled={drafting || !question.question.trim()} onClick={onDraft}>
              <CI name="spark" />
              {drafting ? e.drafting : e.draftParaphrases}
            </Button>
            <Fine>{e.draftNote}</Fine>
          </Row>
        )}
      </div>
      {decline ? (
        <Fine>{fill(e.declineRubric, { line: DECLINE_RUBRIC[lang] })}</Fine>
      ) : (
        <>
          <Field id={`${id}-a`} label={e.reference}>
            <Textarea id={`${id}-a`} rows={2} lang={lang} disabled={disabled} maxLength={BOUNTY_LIMITS.referenceChars} value={question.referenceAnswer} onChange={(event) => onChange((current) => ({ ...current, referenceAnswer: event.target.value }))} />
          </Field>
          <div className="ui-field">
            <span className="ui-field-label">
              {e.rubric}
              <small>{e.rubricNote}</small>
            </span>
            <LineList label={e.rubric}>
              {rubric.map((line, at) => (
                <LineItem key={at} icon="check">
                  <LineInput lang={lang} aria-label={`${e.rubric} ${at + 1}`} disabled={disabled} maxLength={BOUNTY_LIMITS.rubricLineChars} value={line} onChange={(event) => setLine(at, event.target.value.replace(/\s*\n\s*/g, ' '))} />
                  {!disabled && (
                    <TextAction aria-label={e.removeLine} title={e.removeLine} onClick={() => onChange((current) => ({ ...current, rubric: current.rubric.filter((_, i) => i !== at) }))}>
                      <CI name="x" />
                    </TextAction>
                  )}
                </LineItem>
              ))}
              {!disabled && rubric.length < BOUNTY_LIMITS.rubricLines.max && <LineAdd onClick={() => onChange((current) => ({ ...current, rubric: [...current.rubric, ''] }))}>{e.addRubric}</LineAdd>}
            </LineList>
          </div>
        </>
      )}
    </div>
  );
}
