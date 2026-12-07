/**
 * 查重 (docs/design/bounties.md §11.2): how similar a knowledge source is to
 * each of a bounty's reference answers, for the review and appeal pages.
 * The threshold is a console setting; the result is for administrators only.
 */

export const BOUNTY_OVERLAP = { span: 8 } as const;

export function overlapText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function pieces(text: string, size: number): Set<string> {
  const found = new Set<string>();
  for (let at = 0; at + size <= text.length; at += 1) found.add(text.slice(at, at + size));
  return found;
}

/** For each reference answer, its similarity to the source (0–1); null when it cannot be measured. */
export function referenceCoverage(source: string, references: readonly string[], size: number = BOUNTY_OVERLAP.span): (number | null)[] {
  const wanted = references.map((reference) => pieces(overlapText(reference), size));
  const owners = new Map<string, number[]>();
  wanted.forEach((set, index) => {
    for (const piece of set) {
      const list = owners.get(piece);
      if (list) list.push(index);
      else owners.set(piece, [index]);
    }
  });
  const found = wanted.map(() => new Set<string>());
  if (owners.size > 0) {
    const text = overlapText(source);
    for (let at = 0; at + size <= text.length; at += 1) {
      const piece = text.slice(at, at + size);
      const list = owners.get(piece);
      if (list) for (const index of list) found[index]!.add(piece);
    }
  }
  return wanted.map((set, index) => (set.size === 0 ? null : found[index]!.size / set.size));
}
