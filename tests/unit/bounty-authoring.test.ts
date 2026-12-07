/** Writing a bounty in the console (docs/design/bounties.md §9): reading the editor, the publish checks, the rules a lock keeps, slugs and drafted paraphrases. */
import { describe, expect, it } from 'vitest';
import {
  BountyAuthoringError,
  DECLINE_RUBRIC,
  bountySlug,
  lockedChangeRefusal,
  parseBountyFields,
  parseParaphrases,
  parseQuestions,
  publishProblems,
  questionProblems,
  storedRubric,
  type BountyFields,
  type PublishContext,
  type RulesNow,
} from '@/lib/domain/bounty-authoring';
import { deadlineFor } from '@/lib/domain/bounty';
import { applyFormat } from '@/components/ui/kit/editor';

const both = (zh: string, en: string) => ({ zh, en });

function fields(changes: Partial<BountyFields> = {}): BountyFields {
  return {
    subject: 'paleo',
    lang: 'en',
    title: both('白垩纪海洋爬行动物', 'Cretaceous marine reptiles'),
    scope: both('沧龙、蛇颈龙、鱼龙', 'Mosasaurs, plesiosaurs, ichthyosaurs'),
    brief: both('公告', 'Brief'),
    knowledgePoints: [both('一', 'one'), both('二', 'two'), both('三', 'three')],
    rewardCredits: 20_000,
    maxWinners: 5,
    runFeeCredits: 200,
    maxRunsPerUser: 3,
    runCooldownMinutes: 360,
    keepPublicDays: 90,
    passRule: { accuracy: 7, citation: 6 },
    deadline: '2099-12-31',
    ...changes,
  };
}

const answer = (n: number) => ({ id: null, kind: 'answer' as const, question: `Question ${n}?`, variants: [{ text: `Asked another way ${n}?`, draft: false }], referenceAnswer: `Answer ${n}.`, rubric: ['Says it'] });
const decline = (n: number) => ({ id: null, kind: 'decline' as const, question: `Out of scope ${n}?`, variants: [{ text: `Also out of scope ${n}?`, draft: false }], referenceAnswer: '', rubric: [] });

function context(changes: Partial<PublishContext> = {}): PublishContext {
  return {
    status: 'draft',
    fields: fields(),
    questions: [answer(1), answer(2), answer(3), answer(4), decline(5)],
    termsRequired: false,
    termsConfirmed: false,
    openBudget: 0,
    maxOpenBudget: 1_000_000,
    now: new Date('2026-12-07T00:00:00Z'),
    ...changes,
  };
}

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof BountyAuthoringError) return error.code;
    throw error;
  }
  return null;
};

describe('reading the editor', () => {
  it('takes the fields as sent and drops empty knowledge points', () => {
    const read = parseBountyFields({ ...fields(), knowledgePoints: [both('一', 'one'), both('', ''), both('二', '')] });
    expect(read.knowledgePoints).toEqual([both('一', 'one'), both('二', '')]);
    expect(read.passRule).toEqual({ accuracy: 7, citation: 6 });
  });

  it('refuses a number out of range, an unknown subject and an impossible day', () => {
    expect(refusal(() => parseBountyFields({ ...fields(), rewardCredits: 0 }))).toBe('invalid_numbers');
    expect(refusal(() => parseBountyFields({ ...fields(), maxWinners: 1.5 }))).toBe('invalid_numbers');
    expect(refusal(() => parseBountyFields({ ...fields(), passRule: { accuracy: 11, citation: 6 } }))).toBe('invalid_numbers');
    expect(refusal(() => parseBountyFields({ ...fields(), subject: 'alchemy' }))).toBe('invalid_subject');
    expect(refusal(() => parseBountyFields({ ...fields(), lang: 'fr' }))).toBe('invalid_subject');
    expect(refusal(() => parseBountyFields({ ...fields(), deadline: '2099-02-30' }))).toBe('invalid_deadline');
    expect(refusal(() => parseBountyFields({ ...fields(), title: 'not both' }))).toBe('invalid_text');
  });

  it('empties a decline question’s answer and rubric, and drops empty lines', () => {
    const [first, second] = parseQuestions([
      { ...decline(1), referenceAnswer: 'kept?', rubric: ['kept?'] },
      { ...answer(2), variants: [{ text: '  ', draft: false }, { text: 'Kept', draft: true }], rubric: ['', 'Line'] },
    ]);
    expect(first).toMatchObject({ referenceAnswer: '', rubric: [] });
    expect(second).toMatchObject({ variants: [{ text: 'Kept', draft: true }], rubric: ['Line'] });
  });

  it('refuses a repeated id, a malformed id and more than ten questions', () => {
    const id = '0f5c2a52-58a8-4e43-9a4b-1f7b0f5f1c11';
    expect(refusal(() => parseQuestions([{ ...answer(1), id }, { ...answer(2), id }]))).toBe('invalid_questions');
    expect(refusal(() => parseQuestions([{ ...answer(1), id: 'nope' }]))).toBe('invalid_questions');
    expect(refusal(() => parseQuestions(Array.from({ length: 11 }, (_, n) => answer(n))))).toBe('too_many_questions');
  });

  it('drops a new card left blank, and refuses one with content but no question', () => {
    const blank = { id: null, kind: 'answer', question: ' ', variants: [{ text: ' ', draft: true }], referenceAnswer: '', rubric: ['', ' '] };
    expect(parseQuestions([answer(1), blank, { ...blank, kind: 'decline' }, answer(2)]).map((item) => item.question)).toEqual([answer(1).question, answer(2).question]);
    expect(refusal(() => parseQuestions([{ ...blank, referenceAnswer: 'Something' }]))).toBe('empty_question');
    expect(refusal(() => parseQuestions([{ ...blank, rubric: ['A line'] }]))).toBe('empty_question');
    expect(refusal(() => parseQuestions([{ ...blank, id: '0f5c2a52-58a8-4e43-9a4b-1f7b0f5f1c11' }]))).toBe('empty_question');
  });

  it('stores a decline question’s one fixed rubric line in the bounty’s language', () => {
    expect(storedRubric({ kind: 'decline', rubric: [] }, 'zh')).toEqual([DECLINE_RUBRIC.zh]);
    expect(storedRubric({ kind: 'answer', rubric: ['A'] }, 'en')).toEqual(['A']);
  });
});

describe('the publish checks', () => {
  it('lets a complete draft go', () => {
    expect(publishProblems(context())).toEqual([]);
  });

  it('lists every problem, in the console’s order', () => {
    const problems = publishProblems(
      context({
        status: 'live',
        termsRequired: true,
        fields: fields({ title: both('只有中文', ''), scope: both('', ''), brief: both('', 'x'), knowledgePoints: [both('一', 'one')], deadline: '2026-12-01' }),
        questions: [{ ...answer(1), question: ' ' }, { ...answer(2), referenceAnswer: '', rubric: [] }, { ...answer(3), variants: [{ text: 'Draft', draft: true }] }, decline(4), decline(5), decline(6)],
        openBudget: 950_000,
      }),
    );
    expect(problems).toEqual([
      'not_draft',
      'terms_unconfirmed',
      'missing_title',
      'missing_scope',
      'missing_brief',
      'knowledge_points',
      'decline_count',
      'empty_question',
      'missing_reference',
      'missing_rubric',
      'missing_variant',
      'deadline_past',
      'over_budget',
    ]);
  });

  it('wants 5 to 10 questions and knowledge points in both languages', () => {
    expect(questionProblems([answer(1), answer(2), answer(3), answer(4)])).toEqual(['question_count']);
    expect(publishProblems(context({ fields: fields({ knowledgePoints: [both('一', 'one'), both('二', 'two'), both('三', '')] }) }))).toEqual(['knowledge_points']);
  });

  it('counts the budget against the cap, to the credit', () => {
    expect(publishProblems(context({ openBudget: 900_000 }))).toEqual([]);
    expect(publishProblems(context({ openBudget: 900_001 }))).toEqual(['over_budget']);
  });

  it('wants the terms only where they are required', () => {
    expect(publishProblems(context({ termsRequired: true, termsConfirmed: true }))).toEqual([]);
    expect(publishProblems(context({ termsRequired: false, termsConfirmed: false }))).toEqual([]);
  });
});

describe('what a lock keeps', () => {
  const now: RulesNow = { ...fields(), slotsTaken: 2, deadlineAt: deadlineFor('2099-12-31')! };

  it('never lets the places go below those taken, locked or not', () => {
    expect(lockedChangeRefusal(now, fields({ maxWinners: 1 }), false)).toBe('places_below_taken');
    expect(lockedChangeRefusal(now, fields({ maxWinners: 2 }), true)).toBeNull();
  });

  it('lets anything else change before anyone enters', () => {
    expect(lockedChangeRefusal(now, fields({ rewardCredits: 1, runFeeCredits: 0, deadline: '2099-01-01', lang: 'zh' }), false)).toBeNull();
  });

  it('refuses each tightening once someone has entered', () => {
    expect(lockedChangeRefusal(now, fields({ rewardCredits: 19_999 }), true)).toBe('reward_lowered');
    expect(lockedChangeRefusal(now, fields({ runFeeCredits: 199 }), true)).toBe('fee_lowered');
    expect(lockedChangeRefusal(now, fields({ deadline: '2099-12-30' }), true)).toBe('deadline_earlier');
    expect(lockedChangeRefusal(now, fields({ maxRunsPerUser: 2 }), true)).toBe('runs_tightened');
    expect(lockedChangeRefusal(now, fields({ runCooldownMinutes: 361 }), true)).toBe('runs_tightened');
    expect(lockedChangeRefusal(now, fields({ passRule: { accuracy: 8, citation: 6 } }), true)).toBe('pass_rule_changed');
    expect(lockedChangeRefusal(now, fields({ keepPublicDays: 91 }), true)).toBe('keep_public_changed');
    expect(lockedChangeRefusal(now, fields({ lang: 'zh' }), true)).toBe('language_changed');
  });

  it('lets each loosen once someone has entered', () => {
    expect(lockedChangeRefusal(now, fields({ rewardCredits: 30_000, runFeeCredits: 300, maxWinners: 9, deadline: '2100-01-31', maxRunsPerUser: 5, runCooldownMinutes: 60, title: both('新', 'New') }), true)).toBeNull();
  });
});

describe('slugs', () => {
  it('uses the English title, else a plain fallback, with the tail', () => {
    expect(bountySlug(both('白垩纪', 'Cretaceous marine reptiles!'), 'a1b2c3')).toBe('cretaceous-marine-reptiles-a1b2c3');
    expect(bountySlug(both('白垩纪', ''), 'a1b2c3')).toBe('bounty-a1b2c3');
    expect(bountySlug(both('', 'x'.repeat(200)), 'a1b2c3').length).toBeLessThanOrEqual(60);
  });
});

describe('drafted paraphrases', () => {
  it('drops numbering, bullets, quotes, repeats and the question itself, and keeps three', () => {
    const reply = ['1. Put another way: Q?', '2) “In other words, Q?”', '- Q?', '• Put another way: Q?', '（3）Asked once more: Q?', 'And a fourth: Q?'].join('\n');
    expect(parseParaphrases(reply, 'Q?')).toEqual(['Put another way: Q?', 'In other words, Q?', 'Asked once more: Q?']);
  });

  it('gives nothing for an empty reply', () => {
    expect(parseParaphrases('\n  \n', 'Q?')).toEqual([]);
  });
});

describe('the brief’s toolbar', () => {
  it('wraps the selection, or a placeholder word, and selects what is inside', () => {
    expect(applyFormat('a word here', 2, 6, 'bold')).toEqual({ text: 'a **word** here', start: 4, end: 8 });
    expect(applyFormat('ab', 1, 1, 'italic')).toEqual({ text: 'a*text*b', start: 2, end: 6 });
    expect(applyFormat('see', 0, 3, 'link')).toEqual({ text: '[see](https://)', start: 1, end: 4 });
  });

  it('makes every selected line a list item once', () => {
    expect(applyFormat('one\ntwo\n- three', 1, 15, 'list').text).toBe('- one\n- two\n- three');
  });
});
