import { describe, expect, it } from 'vitest';
import { fill, plural } from '@/i18n/format';
import { messages } from '@/i18n';

/* English counts read right at one (final audit, v48): these used to say "1 follow-ups", "1 knowledge sources", … */
describe('English counts at one', () => {
  const t = messages('en');
  const at = (forms: { one: string; other: string }, n: number) => fill(plural(n, forms), { n });
  it.each([
    [t.posts.card.followups, '1 follow-up', '2 follow-ups'],
    [t.posts.followups.more, 'Show 1 more follow-up', 'Show 2 more follow-ups'],
    [t.posts.followups.moreAnswers, '1 more answer', '2 more answers'],
    [t.posts.images.count, '1 image', '2 images'],
    [t.posts.quote.quotedBy, 'Quoted 1 time', 'Quoted 2 times'],
    [t.discover.card.sources, '1 knowledge source', '2 knowledge sources'],
    [t.postPage.byRelevance, 'Asked 1 Ree by relevance', 'Asked 2 Rees by relevance'],
  ])('%#', (forms, one, two) => {
    expect(at(forms, 1)).toBe(one);
    expect(at(forms, 2)).toBe(two);
  });
});
