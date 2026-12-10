/** Touch sizes in the shared kit (components/ui/kit/kit.css). They go by the pointer, not the width. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../../components/ui/kit/kit.css'), 'utf8');
const touch = css.slice(css.indexOf('@media (pointer: coarse) {'));
const px = (text: string, rule: RegExp) => Number(rule.exec(text)?.[1]);

/** A page's own look for a select may not take away the ring that shows its focus. */
describe('a select with a look of its own', () => {
  it('still shows its focus', () => {
    const form = readFileSync(join(__dirname, '../../components/ree-form/ree-form.css'), 'utf8');
    const plain = form.indexOf('.rform-select.ui-select {');
    const focus = form.search(/\.rform-select\.ui-select:focus-within \{ box-shadow: 0 0 0 3px/);
    expect(form.slice(plain, form.indexOf('}', plain))).toContain('box-shadow: none');
    expect(focus).toBeGreaterThan(plain);
  });
});

describe('the kit under a finger', () => {
  it('lets both sizes of icon button be pressed over a 44px square', () => {
    const size = px(css, /\n\.ui-icon-btn \{[^}]*?\n\s*width: (\d+)px;/);
    const flat = px(css, /\.ui-icon-btn\.is-flat \{ width: (\d+)px;/);
    const area = /\.ui-icon-btn::before \{([^}]*)\}/.exec(touch)![1]!;
    /* A round area would leave out its corners. */
    expect(area).not.toContain('border-radius');
    expect(size + 2 * px(area, /inset: -(\d+)px/)).toBeGreaterThanOrEqual(44);
    expect(flat + 2 * px(touch, /\.ui-icon-btn\.is-flat::before \{ inset: -(\d+)px/)).toBeGreaterThanOrEqual(44);
  });

  it('writes fields and selects at 16px whatever the width, and leaves a wide desktop as it was', () => {
    expect(touch).toMatch(/\n {2}\.ui-input, \.ui-select select \{ font-size: 16px; \}/);
    expect(css).toMatch(/\n\.ui-input \{[^}]*font-size: 14\.5px;/);
  });
});
