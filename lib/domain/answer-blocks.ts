/**
 * An answer's Markdown as plain data, for the new design's answers
 * (components/content/answer-text.tsx): paragraphs, headings, lists, code
 * and tables. It also decides how an answer is drawn: in a bubble, or as an
 * article (agent-first.md §1.1, 气泡和文章排版).
 */
export type AnswerBlock =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

/** A bubble holds at most this many paragraphs. */
export const BUBBLE_PARAGRAPHS = 3;

const FENCE = /^\s*```/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const ITEM = /^\s*(?:[-*]|(\d+)[.)])\s+(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const RULE = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

/** A row's cells; `\|` is a bar inside one. */
function cells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

export function answerBlocks(text: string): AnswerBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: AnswerBlock[] = [];
  const isTable = (at: number) => ROW.test(lines[at] ?? '') && RULE.test(lines[at + 1] ?? '') && cells(lines[at]!).length === cells(lines[at + 1]!).length;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (!line.trim()) {
      at += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const code: string[] = [];
      at += 1;
      while (at < lines.length && !FENCE.test(lines[at]!)) code.push(lines[at++]!);
      at += 1;
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! });
      at += 1;
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const ordered = first[1] !== undefined;
      const items: string[] = [];
      for (let item: RegExpExecArray | null = first; item; item = ITEM.exec(lines[at] ?? '')) {
        items.push(item[2]!);
        at += 1;
      }
      blocks.push({ kind: 'list', ordered, start: ordered ? Number(first[1]) : 1, items });
      continue;
    }
    if (isTable(at)) {
      const head = cells(line);
      const rows: string[][] = [];
      at += 2;
      while (ROW.test(lines[at] ?? '')) {
        const row = cells(lines[at++]!);
        rows.push(head.map((_, index) => row[index] ?? ''));
      }
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const paragraph = [line];
    at += 1;
    while (at < lines.length && lines[at]!.trim() && !FENCE.test(lines[at]!) && !HEADING.test(lines[at]!) && !ITEM.test(lines[at]!) && !isTable(at)) paragraph.push(lines[at++]!);
    blocks.push({ kind: 'paragraph', lines: paragraph });
  }
  return blocks;
}

/** Longer than a bubble holds, or with a heading, a list, code or a table in it. */
export function isArticle(blocks: readonly AnswerBlock[]): boolean {
  return blocks.length > BUBBLE_PARAGRAPHS || blocks.some((block) => block.kind !== 'paragraph');
}

export type InlineToken =
  | { kind: 'text' | 'bold' | 'italic' | 'code'; text: string }
  /** `[2]`: the answer's second source. */
  | { kind: 'cite'; index: number }
  /** `[A2]` or `[A]` in a round-table summary. */
  | { kind: 'source'; marker: string };

const TOKENS = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|\[\d{1,2}\])/g;
const TOKENS_WITH_SOURCES = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|\[\d{1,2}\]|\[[A-E]\d{0,2}\])/g;

/** One line's text. Only a summary has `sources`: elsewhere `[A]` is text. */
export function inlineTokens(text: string, sources = false): InlineToken[] {
  const tokens: InlineToken[] = [];
  let last = 0;
  for (const match of text.matchAll(sources ? TOKENS_WITH_SOURCES : TOKENS)) {
    const token = match[0];
    if (match.index > last) tokens.push({ kind: 'text', text: text.slice(last, match.index) });
    if (token.startsWith('**')) tokens.push({ kind: 'bold', text: token.slice(2, -2) });
    else if (token.startsWith('`')) tokens.push({ kind: 'code', text: token.slice(1, -1) });
    else if (token.startsWith('*')) tokens.push({ kind: 'italic', text: token.slice(1, -1) });
    else if (/^\[\d/.test(token)) tokens.push({ kind: 'cite', index: Number(token.slice(1, -1)) });
    else tokens.push({ kind: 'source', marker: token.slice(1, -1) });
    last = match.index + token.length;
  }
  if (last < text.length) tokens.push({ kind: 'text', text: text.slice(last) });
  return tokens;
}

/** An answer's text to copy or preview, without its source numbers. */
export const withoutCitations = (text: string) => text.replace(/ ?\[\d{1,2}\]/g, '');
