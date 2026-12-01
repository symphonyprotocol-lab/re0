/** Work that may cost credits runs once however often its button is pressed (lib/client/one-at-a-time.ts). */
import { describe, expect, it, vi } from 'vitest';
import { oneAtATime } from '@/lib/client/one-at-a-time';

describe('one at a time', () => {
  it('runs once for two presses in the same moment, and again after it has ended', async () => {
    const run = oneAtATime();
    const add = vi.fn(async () => 'added');
    expect(await Promise.all([run(add), run(add)])).toEqual(['added', 'busy']);
    expect(add).toHaveBeenCalledTimes(1);
    expect(await run(add)).toBe('added');
  });

  it('may be tried again after it throws, and never after a result that ends it', async () => {
    const run = oneAtATime();
    await expect(run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await run(async () => 'made', (result) => result === 'made')).toBe('made');
    expect(await run(async () => 'again')).toBe('busy');
  });
});
