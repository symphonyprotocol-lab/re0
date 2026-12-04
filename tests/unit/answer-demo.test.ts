/**
 * The sample answer (components/site/answer-demo.tsx) for someone who cannot
 * see it: there once, whole, at every moment, whatever is drawn. Announcing
 * it is checked in a browser; here, that the copy read out is a new element
 * for each question asked, which is what is announced.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DemoAnswer } from '@/components/site/answer-demo';

const FULL = 'Start with a shared language.\nUnify colors.';
const show = (props: Partial<Parameters<typeof DemoAnswer>[0]>) => renderToStaticMarkup(createElement(DemoAnswer, { text: FULL, shown: Number.POSITIVE_INFINITY, announced: true, turn: 0, ...props }));
/** What is left without anything hidden from screen readers. */
const heard = (html: string) => html.replace(/<(\w+)\b[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, '');
const drawn = (html: string) => /class="about-demo-answer"[^>]*>([\s\S]*?)<\/p>/.exec(html)![1];

describe('the sample answer', () => {
  it('is heard once and whole in the dialog: before, while and after it is typed out', () => {
    for (const shown of [0, 2, 10, FULL.length, Number.POSITIVE_INFINITY]) {
      const html = show({ shown });
      expect(heard(html), String(shown)).toBe(FULL);
      expect(drawn(html)).toBe(FULL.slice(0, shown));
      expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
    }
  });

  it('is heard once on the page, from the words that are drawn, and announces nothing', () => {
    const html = show({ announced: false });
    expect(heard(html)).toBe(FULL);
    expect(drawn(html)).toBe(FULL);
    expect(html).not.toContain('aria-hidden');
    expect(html).not.toContain('aria-live');
  });

  it('makes the copy read out again for each question asked, the same one too', () => {
    const copy = (turn: number) => {
      const root = DemoAnswer({ text: FULL, shown: 0, announced: true, turn }) as unknown as { props: { children: { props: { 'aria-live'?: string; children?: { key: string } } }[] } };
      return root.props.children.find((child) => child.props['aria-live'])!.props.children!.key;
    };
    expect(copy(1)).not.toBe(copy(2));
  });
});
