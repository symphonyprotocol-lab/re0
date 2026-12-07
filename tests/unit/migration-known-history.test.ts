/** scripts/dev/known-history.mts: applied rows with an earlier text that the local commands accept, and only those. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { planMigrations, type AppliedRow } from '../../scripts/dev/database.mjs';
import { KNOWN_HISTORY, type KnownHistory } from '../../scripts/dev/known-history.mjs';
import { localMigrations } from '../../scripts/migration-journal.mjs';

const local = localMigrations('db/migrations');
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('each entry', () => {
  it.each(KNOWN_HISTORY.map((entry) => [entry.tag, entry] as const))('%s: is the text of its commit, in this history', (_tag, entry) => {
    expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.commit).toMatch(/^[0-9a-f]{40}$/);
    /* A commit of this branch's history, not one that only some checkout has. */
    expect(() => git('merge-base', '--is-ancestor', entry.commit, 'HEAD')).not.toThrow();
    expect(sha256(git('show', `${entry.commit}:${entry.path}`))).toBe(entry.hash);
    expect(entry.reason.trim()).not.toBe('');
  });

  it.each(KNOWN_HISTORY.map((entry) => [entry.tag, entry] as const))('%s: is still needed', (_tag, entry) => {
    const migration = local.find((one) => one.tag === entry.tag);
    expect(migration?.when).toBe(entry.when);
    /* Today's file has another text, or the entry would be no use. */
    expect(migration?.hash).not.toBe(entry.hash);
  });

  it('is listed once', () => {
    expect(new Set(KNOWN_HISTORY.map((entry) => entry.tag)).size).toBe(KNOWN_HISTORY.length);
  });
});

describe('the plan', () => {
  const none = { run: [], again: [], missing: [], skipped: [], edited: [], moved: [], repeated: [], unknown: 0 };
  /** Every migration applied, with the listed ones as production recorded them. */
  const recorded = (change: (entry: KnownHistory) => Partial<AppliedRow> = () => ({})): AppliedRow[] =>
    local.map((migration) => {
      const entry = KNOWN_HISTORY.find((one) => one.tag === migration.tag);
      return entry ? { hash: entry.hash, createdAt: entry.when, ...change(entry) } : { hash: migration.hash, createdAt: migration.when };
    });

  it('accepts the listed rows as the files they are listed for', () => {
    expect(planMigrations(recorded(), local)).toEqual(none);
  });

  it('refuses them without the list', () => {
    expect(planMigrations(recorded(), local, [])).toMatchObject({ edited: KNOWN_HISTORY.map((entry) => entry.tag), unknown: 0 });
  });

  it('refuses a hash one character off', () => {
    const off = (hash: string) => `${hash.slice(0, -1)}${hash.endsWith('0') ? '1' : '0'}`;
    expect(planMigrations(recorded((entry) => ({ hash: off(entry.hash) })), local)).toMatchObject({ edited: KNOWN_HISTORY.map((entry) => entry.tag) });
  });

  it('refuses another time', () => {
    const plan = planMigrations(recorded((entry) => ({ createdAt: entry.when + 1 })), local);
    expect(plan.edited).toEqual([]);
    expect(plan.missing).toEqual(KNOWN_HISTORY.map((entry) => entry.tag));
    expect(plan.unknown).toBe(KNOWN_HISTORY.length);
  });

  it('refuses an entry for another migration', () => {
    const [first, second] = KNOWN_HISTORY;
    const swapped = [{ ...first!, tag: second!.tag }, { ...second!, tag: first!.tag }];
    expect(planMigrations(recorded(), local, swapped).edited).toEqual(expect.arrayContaining([first!.tag, second!.tag]));
  });

  it('still refuses any other edited row', () => {
    const rows = recorded();
    const other = local.findIndex((migration) => !KNOWN_HISTORY.some((entry) => entry.tag === migration.tag));
    rows[other] = { hash: 'f'.repeat(64), createdAt: local[other]!.when };
    expect(planMigrations(rows, local)).toMatchObject({ edited: [local[other]!.tag], unknown: 0 });
  });
});
