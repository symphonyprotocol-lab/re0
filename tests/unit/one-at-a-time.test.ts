import { describe, expect, it } from 'vitest';
import { oneAtATime } from '@/components/content/one-at-a-time';

/** An action that ends when told to, counting how often it was started. */
function held() {
  let started = 0;
  let end: (error?: Error) => void = () => {};
  return {
    action: () => {
      started += 1;
      return new Promise<void>((resolve, reject) => {
        end = (error) => (error ? reject(error) : resolve());
      });
    },
    end: (error?: Error) => end(error),
    started: () => started,
  };
}

describe('oneAtATime', () => {
  it('starts once however fast it is pressed, then again once that is done', async () => {
    const seen: boolean[] = [];
    const run = oneAtATime((busy) => seen.push(busy));
    const { action, end, started } = held();
    const first = run(action);
    expect(await Promise.all([run(action), run(action)])).toEqual([false, false]);
    expect(started()).toBe(1);
    end();
    expect(await first).toBe(true);
    const again = run(action);
    expect(started()).toBe(2);
    end();
    await again;
    expect(seen).toEqual([true, false, true, false]);
  });

  it('can be pressed again after a failure', async () => {
    const seen: boolean[] = [];
    const run = oneAtATime((busy) => seen.push(busy));
    const { action, end, started } = held();
    const failed = run(action);
    end(new Error('offline'));
    await expect(failed).rejects.toThrow('offline');
    const again = run(action);
    end();
    expect(await again).toBe(true);
    expect([started(), seen]).toEqual([2, [true, false, true, false]]);
  });

  it('keeps each button’s own', async () => {
    const a = held();
    const b = held();
    const both = [oneAtATime()(a.action), oneAtATime()(b.action)];
    expect([a.started(), b.started()]).toEqual([1, 1]);
    a.end();
    b.end();
    expect(await Promise.all(both)).toEqual([true, true]);
  });
});
