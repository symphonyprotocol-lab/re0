import { answerSummary } from '@/lib/domain/ree-examples';
import { plainOf, previewOf } from '@/lib/domain/public-qa';

/**
 * 首页 (docs/design/agent-first.md §1.1), without the database: the counts
 * above the box, what the bubble wall shows, and which questions it picks.
 */

/** Public Rees (`publicRee()`), by whose they are; `total` is the two together. */
export interface HomeCounts {
  official: number;
  shared: number;
  total: number;
}

/** The counts are reused this long. */
export const HOME_COUNTS_TTL_MS = 60 * 60_000;

/** One question and one Ree's answer to it, as anyone may read them. Who asked is never part of it, so an anonymous post stays one. */
export interface WallItem {
  postId: string;
  question: string;
  ree: { id: string; slug: string; name: string; avatar: string | null; color: string };
  /** The answer's opening, as plain text without its `[n]` markers. */
  answer: string;
  /** The source that opening cites first: the post's own number and title for it. */
  source: { index: number; title: string };
}

/** How many questions the wall has at most, and how many may be one Ree's. */
export const WALL_ITEMS = 24;
export const WALL_PER_REE = 2;
/** A longer question does not fit a bubble. */
export const WALL_QUESTION_MAX = 90;
export const WALL_ANSWER_CHARS = 110;

const HAN = /\p{Script=Han}/u;
/** Japanese and Korean, which may also have Chinese characters. */
const KANA_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** A letter outside the Latin alphabet. */
const NOT_LATIN = /(?!\p{Script=Latin})\p{L}/u;
/** Words English text can hardly do without, and other languages in the Latin alphabet do not have. */
const ENGLISH = new Set(['the', 'is', 'are', 'of', 'to', 'and', 'for', 'with', 'how', 'what', 'when', 'why', 'does', 'it', 'you', 'that', 'this', 'from', 'should']);

/**
 * Whether text is written in this page's language. Judged by the words: a
 * post's `lang` is its author's account language, and people write in
 * others. When in doubt, it is not.
 */
export function writtenIn(locale: 'zh' | 'en', text: string): boolean {
  if (locale === 'zh') return HAN.test(text) && !KANA_HANGUL.test(text);
  if (NOT_LATIN.test(text)) return false;
  return new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).filter((word) => ENGLISH.has(word))).size >= 2;
}

/** What the database gives for one answer: the opening of its text, whether there is more, and its sources. */
export interface WallRow {
  postId: string;
  question: string;
  reeId: string;
  reeSlug: string;
  reeName: string;
  reeAvatar: string | null;
  reeColor: string;
  text: string;
  long: boolean;
  sources: { index: number; title: string }[];
}

/**
 * A row as a bubble, or null when it does not make one: the question too
 * long, the words in another language, or an opening that cites nothing --
 * every answer on the wall shows a source it really cites there.
 */
export function wallItem(row: WallRow, locale: 'zh' | 'en'): WallItem | null {
  const question = plainOf(row.question).replace(/\s+/g, ' ').trim();
  if (!question || Array.from(question).length > WALL_QUESTION_MAX) return null;
  const summary = answerSummary(row.text, row.long);
  const cited = /\[(\d{1,2})/.exec(summary)?.[1];
  const source = cited ? row.sources.find((entry) => entry.index === Number(cited)) : undefined;
  if (!source?.title.trim()) return null;
  const plain = summary.replace(/\s*(?:\[\d{1,2}(?:\s*[,，]\s*\d{1,2})*\])+/g, '').replace(/\s+([.,;:!?。，；：！？])/g, '$1').trim();
  /* A short English question may have none of the words; with its answer it does. A Chinese one needs Chinese in both. */
  if (!plain || !writtenIn(locale, `${question} ${plain}`) || (locale === 'zh' && !(HAN.test(question) && HAN.test(plain)))) return null;
  return {
    postId: row.postId,
    question,
    ree: { id: row.reeId, slug: row.reeSlug, name: row.reeName, avatar: row.reeAvatar, color: row.reeColor },
    answer: previewOf(plain, WALL_ANSWER_CHARS).answer,
    source: { index: source.index, title: source.title.trim() },
  };
}

/**
 * The wall from candidates in order: one per question, at most
 * `WALL_PER_REE` from one Ree, `WALL_ITEMS` in all. Every Ree's first comes
 * before any Ree's second, so whoever shows only the start shows different
 * ones.
 */
export function pickWall(rows: readonly WallRow[], locale: 'zh' | 'en'): WallItem[] {
  const questions = new Set<string>();
  const perRee = new Map<string, WallItem[]>();
  for (const row of rows) {
    const own = perRee.get(row.reeId) ?? [];
    if (own.length === WALL_PER_REE) continue;
    const item = wallItem(row, locale);
    if (!item || questions.has(item.question.toLowerCase())) continue;
    questions.add(item.question.toLowerCase());
    perRee.set(row.reeId, [...own, item]);
  }
  const rounds = Array.from({ length: WALL_PER_REE }, (_, round) => [...perRee.values()].flatMap((own) => own[round] ?? []));
  return rounds.flat().slice(0, WALL_ITEMS);
}

/** A question short enough for a chip on one line of a phone. */
const SAMPLE_MAX = 28;
const SAMPLES = 3;

/** Real questions to start from, off the wall: people have asked them, and a Ree has answered. Chinese characters are twice as wide. */
export function sampleQuestions(wall: readonly WallItem[]): string[] {
  const width = (text: string) => Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e7f ? 2 : 1), 0);
  return wall
    .map((item) => item.question)
    .filter((question) => width(question) <= SAMPLE_MAX * 1.5)
    .slice(0, SAMPLES);
}

/** How many columns the wall has and how many bubbles are in each. */
export const WALL_COLUMNS = 6;
export const WALL_ROWS = 8;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The wall's columns. With any question at all they repeat until every
 * column is full, and the columns move; plain shapes (null) only when
 * there is none.
 *
 * Each column steps through the questions its own way (another stride,
 * another start), so the columns do not read as one list. Next to each
 * other, two columns try not to show the same one in the same row; in a
 * column, the same one is never twice in a row, nor at the seam where the
 * moving column starts over. With `WALL_ROWS` questions or more, none is
 * twice in a column.
 */
export function wallColumns<T>(items: readonly T[]): { moves: boolean; columns: (T | null)[][] } {
  const count = items.length;
  if (count === 0) return { moves: false, columns: Array.from({ length: WALL_COLUMNS }, () => Array<T | null>(WALL_ROWS).fill(null)) };
  const strides = Array.from({ length: count }, (_, stride) => stride).filter((stride) => stride > 0 && gcd(stride, count) === 1);
  if (strides.length === 0) strides.push(1);
  const order = (offset: number, stride: number) => {
    const at = Array.from({ length: WALL_ROWS }, (_, row) => (offset + row * stride) % count);
    /* The moving column starts over after its last row: not with the same one. */
    if (count > 1 && at[WALL_ROWS - 1] === at[0]) at[WALL_ROWS - 1] = (offset + WALL_ROWS * stride) % count;
    return at;
  };
  const picked: { at: number[]; stride: number }[] = [];
  for (let column = 0; column < WALL_COLUMNS; column++) {
    const left = picked[column - 1];
    let best: { at: number[]; stride: number } | null = null;
    let fewest = Infinity;
    /* This column's own stride first, then the others; a start a little further on each time. */
    for (let s = 0; s < strides.length; s++) {
      const stride = strides[(column + s) % strides.length]!;
      for (let o = 0; o < count; o++) {
        const at = order((column * 5 + o) % count, stride);
        /* Above all, not the same one beside the column on its left; then not a column already there; then not its order. */
        const beside = left ? at.filter((index, row) => index === left.at[row]).length : 0;
        const again = picked.some((earlier) => earlier.at.every((index, row) => index === at[row]));
        const score = beside * 4 + (again ? 2 : 0) + (left?.stride === stride ? 1 : 0);
        if (score < fewest) [best, fewest] = [{ at, stride }, score];
      }
    }
    picked.push(best!);
  }
  return { moves: true, columns: picked.map(({ at }) => at.map((index) => items[index]!)) };
}

/** A Ree that can answer what is being typed, as 首页's box lists it. */
export interface HomeMatch {
  id: string;
  slug: string;
  name: string;
  avatar: string | null;
  color: string;
  ownerName: string;
  official: boolean;
  mine: boolean;
  answers: number;
  positiveRate: number | null;
}

/** What 首页's box gets for a question: how many Rees a search finds, and the first few. */
export interface HomeMatches {
  total: number;
  items: HomeMatch[];
}

export const HOME_MATCHES = 3;

/** Previews a minute per address and per account, at most. Provisional. */
export const PREVIEW_PER_MINUTE = 10;

/**
 * How many of a minute's searches may be previews: at most
 * `PREVIEW_PER_MINUTE`, and never more than a third of the search limit
 * itself (`shared`, the console's when it sets one), so typing cannot use
 * up what pressing 发送 needs. 0: no previews.
 */
export function previewLimit(shared: number): number {
  return Math.max(0, Math.min(PREVIEW_PER_MINUTE, Math.floor(shared / 3)));
}
