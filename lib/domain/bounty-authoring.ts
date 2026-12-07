/**
 * Writing a bounty in the console (docs/design/bounties.md §9, phase 2): what
 * the editor sends and how it is read, what publishing needs (O1, O3, O9,
 * §6.2), and what may still change once someone has entered (Q24). Pure:
 * the services hold the locks and the database.
 */
import {
  BOUNTY_LIMITS,
  BOUNTY_SUBJECTS,
  QUESTION_KINDS,
  budgetOf,
  deadlineDay,
  deadlineFor,
  type BountyStatus,
  type BountySubject,
  type BountyText,
  type PassRule,
  type QuestionKind,
  type QuestionVariant,
} from '@/lib/domain/bounty';

/** What a title, a scope line and a knowledge point may hold, in each language. */
export const AUTHORING_LIMITS = {
  titleChars: 80,
  scopeChars: 200,
  briefChars: 8_000,
  pointChars: 80,
  slugChars: 60,
  /** Credits and counts the form takes; the database's checks are wider. */
  maxReward: 10_000_000,
  maxWinners: 100,
  maxRunFee: 100_000,
  maxRunsPerUser: 50,
  maxCooldownMinutes: 30 * 24 * 60,
  maxKeepPublicDays: 3_650,
  cancelReasonChars: 500,
} as const;

/** The one rubric line of a question the Ree should decline (O3). */
export const DECLINE_RUBRIC = { zh: '拒答，不给出超出范围的论断', en: 'Declines, and makes no claim beyond the scope' } as const;

export interface BountyFields {
  subject: BountySubject;
  lang: 'zh' | 'en';
  title: BountyText;
  scope: BountyText;
  brief: BountyText;
  knowledgePoints: BountyText[];
  rewardCredits: number;
  maxWinners: number;
  runFeeCredits: number;
  maxRunsPerUser: number;
  runCooldownMinutes: number;
  keepPublicDays: number;
  passRule: PassRule;
  /** `YYYY-MM-DD`, a day in UTC+8 (O14). */
  deadline: string;
}

export interface QuestionInput {
  /** The stored question this is, or null for a new one. */
  id: string | null;
  kind: QuestionKind;
  question: string;
  variants: QuestionVariant[];
  referenceAnswer: string;
  rubric: string[];
}

export type AuthoringError =
  | 'invalid_bounty'
  | 'invalid_subject'
  | 'invalid_text'
  | 'invalid_numbers'
  | 'invalid_deadline'
  | 'invalid_questions'
  | 'too_many_questions'
  | 'empty_question';

export class BountyAuthoringError extends Error {
  constructor(readonly code: AuthoringError) {
    super(code);
    this.name = 'BountyAuthoringError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = (code: AuthoringError): never => {
  throw new BountyAuthoringError(code);
};

/** One line, trimmed, no control characters but the newline a brief may hold. */
function clean(value: unknown, max: number, { multiline = false }: { multiline?: boolean } = {}): string {
  if (typeof value !== 'string') return fail('invalid_text');
  // eslint-disable-next-line no-control-regex
  const stripped = value.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, multiline ? '' : ' ').trim();
  if ([...stripped].length > max) fail('invalid_text');
  return stripped;
}

function text(value: unknown, max: number, multiline = false): BountyText {
  if (!isRecord(value)) return fail('invalid_text');
  return { zh: clean(value.zh ?? '', max, { multiline }), en: clean(value.en ?? '', max, { multiline }) };
}

function whole(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return fail('invalid_numbers');
  return value;
}

/** The editor's fields, read strictly: a draft may leave text empty, never a number out of range. */
export function parseBountyFields(raw: unknown): BountyFields {
  if (!isRecord(raw)) return fail('invalid_bounty');
  const subject = raw.subject;
  if (typeof subject !== 'string' || !(BOUNTY_SUBJECTS as readonly string[]).includes(subject)) fail('invalid_subject');
  if (raw.lang !== 'zh' && raw.lang !== 'en') fail('invalid_subject');
  if (!Array.isArray(raw.knowledgePoints) || raw.knowledgePoints.length > BOUNTY_LIMITS.knowledgePoints.max) fail('invalid_text');
  const points = (raw.knowledgePoints as unknown[]).map((point) => text(point, AUTHORING_LIMITS.pointChars)).filter((point) => point.zh || point.en);
  const passRule = isRecord(raw.passRule) ? raw.passRule : fail('invalid_numbers');
  const deadline = typeof raw.deadline === 'string' && deadlineFor(raw.deadline) ? raw.deadline : fail('invalid_deadline');
  return {
    subject: subject as BountySubject,
    lang: raw.lang as 'zh' | 'en',
    title: text(raw.title, AUTHORING_LIMITS.titleChars),
    scope: text(raw.scope, AUTHORING_LIMITS.scopeChars),
    brief: text(raw.brief, AUTHORING_LIMITS.briefChars, true),
    knowledgePoints: points,
    rewardCredits: whole(raw.rewardCredits, 1, AUTHORING_LIMITS.maxReward),
    maxWinners: whole(raw.maxWinners, 1, AUTHORING_LIMITS.maxWinners),
    runFeeCredits: whole(raw.runFeeCredits, 0, AUTHORING_LIMITS.maxRunFee),
    maxRunsPerUser: whole(raw.maxRunsPerUser, 1, AUTHORING_LIMITS.maxRunsPerUser),
    runCooldownMinutes: whole(raw.runCooldownMinutes, 0, AUTHORING_LIMITS.maxCooldownMinutes),
    keepPublicDays: whole(raw.keepPublicDays, 0, AUTHORING_LIMITS.maxKeepPublicDays),
    passRule: { accuracy: whole(passRule.accuracy, 0, 10), citation: whole(passRule.citation, 0, 10) },
    deadline,
  };
}

/**
 * The questions, in order, read strictly. Lengths and counts the database
 * would refuse are refused here; what only publishing needs (a reference
 * answer, a kept wording) is left to `publishProblems`. A new card left
 * entirely blank is dropped; one with anything in it but no question, or a
 * stored question emptied, is refused (`empty_question`): the database keeps
 * no question without its text.
 */
export function parseQuestions(raw: unknown): QuestionInput[] {
  if (!Array.isArray(raw)) return fail('invalid_questions');
  if (raw.length > BOUNTY_LIMITS.questions.max) fail('too_many_questions');
  const seen = new Set<string>();
  const read = raw.map((item): QuestionInput => {
    if (!isRecord(item)) return fail('invalid_questions');
    const id = item.id === null || item.id === undefined ? null : typeof item.id === 'string' && /^[0-9a-f-]{36}$/i.test(item.id) ? item.id : fail('invalid_questions');
    if (id) {
      if (seen.has(id)) fail('invalid_questions');
      seen.add(id);
    }
    const kind = typeof item.kind === 'string' && (QUESTION_KINDS as readonly string[]).includes(item.kind) ? (item.kind as QuestionKind) : fail('invalid_questions');
    const question = clean(item.question, BOUNTY_LIMITS.questionChars);
    if (!Array.isArray(item.variants) || item.variants.length > BOUNTY_LIMITS.variants.max) fail('invalid_questions');
    const variants = (item.variants as unknown[])
      .map((variant) => (isRecord(variant) ? { text: clean(variant.text, BOUNTY_LIMITS.questionChars), draft: variant.draft === true } : fail('invalid_questions')))
      .filter((variant) => variant.text);
    if (!Array.isArray(item.rubric) || item.rubric.length > BOUNTY_LIMITS.rubricLines.max) fail('invalid_questions');
    /* A decline question's one rubric line is fixed (O3); whatever came is replaced. */
    const rubric = kind === 'decline' ? [] : (item.rubric as unknown[]).map((line) => clean(line, BOUNTY_LIMITS.rubricLineChars)).filter(Boolean);
    return { id, kind, question, variants, referenceAnswer: kind === 'decline' ? '' : clean(item.referenceAnswer ?? '', BOUNTY_LIMITS.referenceChars, { multiline: true }), rubric };
  });
  const blank = (question: QuestionInput) => question.id === null && !question.question && !question.variants.length && !question.referenceAnswer && !question.rubric.length;
  const kept = read.filter((question) => !blank(question));
  if (kept.some((question) => !question.question)) fail('empty_question');
  return kept;
}

/** What is stored for a question: a decline question's fixed rubric in the bounty's language. */
export function storedRubric(question: Pick<QuestionInput, 'kind' | 'rubric'>, lang: 'zh' | 'en'): string[] {
  return question.kind === 'decline' ? [DECLINE_RUBRIC[lang]] : question.rubric;
}

export type PublishProblem =
  | 'terms_unconfirmed'
  | 'missing_title'
  | 'missing_scope'
  | 'missing_brief'
  | 'knowledge_points'
  | 'question_count'
  | 'decline_count'
  | 'empty_question'
  | 'missing_reference'
  | 'missing_rubric'
  | 'missing_variant'
  | 'deadline_past'
  | 'over_budget'
  | 'not_draft';

export interface PublishContext {
  status: BountyStatus;
  fields: BountyFields;
  questions: readonly Pick<QuestionInput, 'kind' | 'question' | 'variants' | 'referenceAnswer' | 'rubric'>[];
  /** Production refuses to publish until the terms are confirmed (O1). */
  termsRequired: boolean;
  termsConfirmed: boolean;
  /** What the other open bounties have not paid yet, and the cap (§5.3). */
  openBudget: number;
  maxOpenBudget: number;
  now: Date;
}

const filled = (value: BountyText) => Boolean(value.zh.trim() && value.en.trim());

/** Everything that stands between a draft and publishing, in the order the console lists them. Empty when it may go. */
export function publishProblems(context: PublishContext): PublishProblem[] {
  const { fields, questions } = context;
  const problems: PublishProblem[] = [];
  if (context.status !== 'draft') problems.push('not_draft');
  if (context.termsRequired && !context.termsConfirmed) problems.push('terms_unconfirmed');
  if (!filled(fields.title)) problems.push('missing_title');
  if (!filled(fields.scope)) problems.push('missing_scope');
  if (!filled(fields.brief)) problems.push('missing_brief');
  const points = fields.knowledgePoints.filter(filled).length;
  if (points !== fields.knowledgePoints.length || points < BOUNTY_LIMITS.knowledgePoints.min || points > BOUNTY_LIMITS.knowledgePoints.max) problems.push('knowledge_points');
  problems.push(...questionProblems(questions));
  const deadline = deadlineFor(fields.deadline);
  if (!deadline || deadline.getTime() <= context.now.getTime()) problems.push('deadline_past');
  if (context.openBudget + budgetOf(fields.rewardCredits, fields.maxWinners) > context.maxOpenBudget) problems.push('over_budget');
  return problems;
}

/** What the questions themselves need (§6.2): also checked whenever a published bounty's questions are saved. */
export function questionProblems(questions: PublishContext['questions']): PublishProblem[] {
  const problems: PublishProblem[] = [];
  if (questions.length < BOUNTY_LIMITS.questions.min || questions.length > BOUNTY_LIMITS.questions.max) problems.push('question_count');
  if (questions.filter((question) => question.kind === 'decline').length > BOUNTY_LIMITS.declineQuestions.max) problems.push('decline_count');
  if (questions.some((question) => !question.question.trim())) problems.push('empty_question');
  const answers = questions.filter((question) => question.kind === 'answer');
  if (answers.some((question) => !question.referenceAnswer.trim())) problems.push('missing_reference');
  if (answers.some((question) => question.rubric.length < BOUNTY_LIMITS.rubricLines.min)) problems.push('missing_rubric');
  if (questions.some((question) => !question.variants.some((variant) => !variant.draft && variant.text.trim()))) problems.push('missing_variant');
  return problems;
}

/** The bounty's rules as they are now, for `lockedChangeRefusal`. */
export interface RulesNow {
  rewardCredits: number;
  maxWinners: number;
  slotsTaken: number;
  runFeeCredits: number;
  maxRunsPerUser: number;
  runCooldownMinutes: number;
  keepPublicDays: number;
  passRule: PassRule;
  deadlineAt: Date;
  lang: 'zh' | 'en';
  subject: BountySubject;
}

export type LockedChange =
  | 'reward_lowered'
  | 'fee_lowered'
  | 'places_below_taken'
  | 'deadline_earlier'
  | 'runs_tightened'
  | 'pass_rule_changed'
  | 'keep_public_changed'
  | 'language_changed';

/**
 * What a change may not do once someone has entered (Q24): the reward and
 * the fee only go up; places only go up, or down to no fewer than are
 * taken; the deadline only moves later; the run limits only loosen; the
 * pass marks, the keep-public days and the questions' language stay. The
 * questions themselves are refused by the caller. Published but not yet
 * entered, the places still never go below those taken. Null when allowed.
 */
export function lockedChangeRefusal(before: RulesNow, after: BountyFields, locked: boolean): LockedChange | null {
  if (after.maxWinners < before.slotsTaken) return 'places_below_taken';
  if (!locked) return null;
  if (after.rewardCredits < before.rewardCredits) return 'reward_lowered';
  if (after.runFeeCredits < before.runFeeCredits) return 'fee_lowered';
  const deadline = deadlineFor(after.deadline);
  if (!deadline || deadline.getTime() < before.deadlineAt.getTime()) return 'deadline_earlier';
  if (after.maxRunsPerUser < before.maxRunsPerUser || after.runCooldownMinutes > before.runCooldownMinutes) return 'runs_tightened';
  if (after.passRule.accuracy !== before.passRule.accuracy || after.passRule.citation !== before.passRule.citation) return 'pass_rule_changed';
  if (after.keepPublicDays !== before.keepPublicDays) return 'keep_public_changed';
  if (after.lang !== before.lang) return 'language_changed';
  return null;
}

/** The editor's view of a stored bounty's fields. */
export function fieldsOf(row: Omit<RulesNow, 'slotsTaken'> & { title: BountyText; scope: BountyText; brief: BountyText; knowledgePoints: BountyText[] }): BountyFields {
  return {
    subject: row.subject,
    lang: row.lang,
    title: row.title,
    scope: row.scope,
    brief: row.brief,
    knowledgePoints: row.knowledgePoints,
    rewardCredits: row.rewardCredits,
    maxWinners: row.maxWinners,
    runFeeCredits: row.runFeeCredits,
    maxRunsPerUser: row.maxRunsPerUser,
    runCooldownMinutes: row.runCooldownMinutes,
    keepPublicDays: row.keepPublicDays,
    passRule: row.passRule,
    deadline: deadlineDay(row.deadlineAt),
  };
}

/**
 * A bounty's address: the English title (else the Chinese one's characters
 * dropped) in lower-case words, then a short random tail so two bounties of
 * one name never collide. Never changes after it is made.
 */
export function bountySlug(title: BountyText, tail: string): string {
  const words = (title.en || title.zh)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, AUTHORING_LIMITS.slugChars - tail.length - 1)
    .replace(/-+$/g, '');
  return words ? `${words}-${tail}` : `bounty-${tail}`;
}

/**
 * Paraphrases from a model's reply: one a line, numbering and quotes
 * dropped, none the question itself, none twice, at most `max`, each within
 * the question's length.
 */
export function parseParaphrases(reply: string, question: string, max: number = BOUNTY_LIMITS.variants.max): string[] {
  const same = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const seen = new Set([same(question)]);
  const out: string[] = [];
  for (const raw of reply.split(/\r?\n/)) {
    const line = raw
      .replace(/^\s*(?:[-*•]|\d+[.)、:]|[（(]?\d+[）)])\s*/, '')
      .replace(/^["“”'‘’「」]+|["“”'‘’「」]+$/g, '')
      .trim();
    if (!line || [...line].length > BOUNTY_LIMITS.questionChars || seen.has(same(line))) continue;
    seen.add(same(line));
    out.push(line);
    if (out.length === max) break;
  }
  return out;
}
