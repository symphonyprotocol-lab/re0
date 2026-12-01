/** 设置 · 界面语言: one request however often a language is chosen, until the page is in it; a failed save can be tried again. */
import { describe, expect, it } from 'vitest';
import { changeLanguage } from '@/components/account/language-change';
import { oneAtATime } from '@/components/content/one-at-a-time';

/** The control as the account form wires it. Each save and each refresh ends when the test says so. */
function control() {
  const run = oneAtATime();
  const saves: ((ok: boolean) => void)[] = [];
  const refreshes: (() => void)[] = [];
  const page = { failures: 0 };
  return {
    saves,
    refreshes,
    page,
    choose: () =>
      run(() =>
        changeLanguage({
          save: () => new Promise((resolve) => saves.push(resolve)),
          refresh: () => new Promise((resolve) => refreshes.push(resolve)),
          failed: () => {
            page.failures += 1;
          },
        }),
      ),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('changing the language', () => {
  it('sends one request for a held arrow key, until the refresh has ended', async () => {
    const { choose, saves, refreshes, page } = control();
    const first = choose();
    expect(await Promise.all([choose(), choose(), choose()])).toEqual([false, false, false]);
    saves[0]!(true);
    await settle();
    /* Saved, but the page is still in the old language. */
    expect(await Promise.all([choose(), choose()])).toEqual([false, false]);
    expect([saves.length, refreshes.length]).toEqual([1, 1]);
    refreshes[0]!();
    expect(await first).toBe(true);
    /* In the new language: it can be changed back. */
    const back = choose();
    expect(saves).toHaveLength(2);
    saves[1]!(true);
    await settle();
    refreshes[1]!();
    expect(await back).toBe(true);
    expect(page.failures).toBe(0);
  });

  it('says once that a save failed, refreshes nothing, and can be tried again', async () => {
    const { choose, saves, refreshes, page } = control();
    const first = choose();
    void choose();
    saves[0]!(false);
    await first;
    expect([saves.length, refreshes.length, page.failures]).toEqual([1, 0, 1]);
    const again = choose();
    expect(saves).toHaveLength(2);
    saves[1]!(true);
    await settle();
    refreshes[0]!();
    expect(await again).toBe(true);
    expect(page.failures).toBe(1);
  });
});
