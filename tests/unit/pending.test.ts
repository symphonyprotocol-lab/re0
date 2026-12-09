/**
 * Every place a post waits -- a Ree answering, the AI general answer, a
 * review, a summary -- shows the same animated line (pending.tsx): three
 * dots bouncing in turn, then the words. They used a spinner whose
 * animation was scoped to other pages, so they stood still.
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Pending as NewPending } from '@/components/content/bits';
import { Pending } from '@/components/posts/pending';

describe('Pending', () => {
  it('draws three dots, hidden from screen readers, then the words as a status', () => {
    const html = renderToStaticMarkup(createElement(Pending, { label: 'AI 正在写一个通用回答…' }));
    expect(html).toBe('<span class="pending" role="status"><span class="pending-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>AI 正在写一个通用回答…</span></span>');
  });

  it('animates the dots everywhere, and keeps them still with reduced motion', () => {
    const css = readFileSync('components/posts/posts.css', 'utf8');
    expect(css).toMatch(/\.pending-dots i \{[^}]*animation: pending-dot/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.pending-dots i \{\s*animation: none;/);
  });

  it('replaces the still spinners on the cards, and the AI answer preview has none', () => {
    const card = readFileSync('components/posts/post-card.tsx', 'utf8');
    expect(card).toContain('<Pending label=');
    for (const file of ['components/posts/post-card.tsx', 'components/posts/ai-answer.tsx']) expect(readFileSync(file, 'utf8')).not.toMatch(/is-gathering">\s*<i className="spinner" \/>/);
  });

  it('shows 试问 waiting with the shared answer part (its dots)', () => {
    const source = readFileSync('components/rees/ree-try.tsx', 'utf8');
    expect(source).toContain('<WaitingAnswer ');
    expect(source).not.toContain('className="spinner"');
  });

  it('has the same line on the new post page and its answers: three dots, then the words as a status', () => {
    const html = renderToStaticMarkup(createElement(NewPending, null, 'AI 正在写一个通用回答…'));
    expect(html).toBe('<span class="content-pending" role="status"><span class="content-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>AI 正在写一个通用回答…</span></span>');
    const css = readFileSync('components/content/bits.css', 'utf8');
    expect(css).toMatch(/\.content-dots i \{[^}]*animation: content-blink/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.content-dots i \{ animation: none;/);
    for (const file of ['components/content/ai-answer.tsx', 'components/content/post-parts.tsx']) expect(readFileSync(file, 'utf8'), file).toMatch(/<Pending>/);
    /* The post page says what is still coming in notes and dashed bubbles, as the design draws them; nothing spins in place of words. */
    for (const file of ['components/post-page/round.tsx', 'components/post-page/summary.tsx', 'components/post-page/paid-requests.tsx', 'components/content/answer.tsx', 'components/content/ai-answer.tsx', 'components/content/post-parts.tsx']) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('className="spinner"');
    }
  });
});
