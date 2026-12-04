/** Administrator recovery without a database: what the command accepts, where links can be made, and the page's headers. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en, zh } from '@/i18n/pages/console';
import { RECOVERY_ACTIONS } from '@/lib/domain/audit';
import { heldToken, takeFragment, TAKE_TOKEN } from '@/lib/http/recovery-token';
import { middleware } from '@/middleware';
import { cleanNote, parseArguments, parseTarget, runRecoveryCommand } from '../../scripts/admin-recovery';

const NEON = 'postgres://user:a-secret@ep-calm-lake-123.region.aws.neon.tech/main?sslmode=require';

describe('recovery command input', () => {
  it('takes only the options each command needs', () => {
    expect(parseArguments(['reset', '--account=A@Example.test', '--site=https://example.com'])).toMatchObject({ account: 'a@example.test', apply: false });
    expect(parseArguments(['transfer', '--account=a@example.test', '--to=b@example.test', '--apply'])).toMatchObject({ to: 'b@example.test', apply: true });
    for (const args of [
      [],
      ['delete', '--account=a@example.test'],
      ['status', '--apply'],
      ['reset', '--account=a@example.test'],
      ['cancel', '--account=a@example.test', '--site=https://example.com'],
      ['transfer', '--account=a@example.test'],
      ['reset', '--account=a@example.test', '--account=b@example.test', '--site=https://example.com'],
      ['reset', '--account=a@example.test', '--site=https://example.com/elsewhere'],
      ['reset', '--account=a@example.test', '--site=https://user:pw@example.com'],
      ['reset', '--account=a@example.test', '--site=javascript:alert(1)'],
    ]) {
      expect(() => parseArguments(args)).toThrow();
    }
  });

  it('names the exact database, and takes only a direct Neon endpoint or this computer', () => {
    expect(parseTarget(` ${NEON}\n`)).toMatchObject({ name: 'ep-calm-lake-123/main', local: false });
    expect(parseTarget('postgresql://u:p@127.0.0.1:5461/practice')).toMatchObject({ name: '127.0.0.1:5461/practice', local: true });
    for (const url of ['', 'not a url', 'https://example.com/main', 'postgres://u:p@localhost', 'postgres://u:p@db.example.com/main', 'postgres://u:p@ep-x.neon.tech.example.com/main', NEON.replace('-123.', '-123-pooler.')]) {
      expect(() => parseTarget(url)).toThrow();
    }
  });

  it('cleans the note and refuses anything that looks like a credential', () => {
    const target = parseTarget(NEON);
    expect(cleanNote('  Lost\u001b[31m  phone,\nidentity checked ', 10, 300, target)).toBe('Lost [31m phone, identity checked');
    expect(cleanNote('手机丢失，已按流程核实身份', 10, 300, target)).toBe('手机丢失，已按流程核实身份');
    for (const note of ['too short', 'x '.repeat(200), `the database is ${NEON}`, 'the password is a-secret', 'a token aaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      expect(() => cleanNote(note, 10, 300, target)).toThrow();
    }
  });

  it('never repeats what was typed, and does not connect after a refusal', async () => {
    const cases: [string[], string][] = [
      [['reset', `--account=${NEON}`, `--unknown=${NEON}`], NEON],
      [['reset', '--account=a@example.test', `--site=${NEON}`], NEON],
      [['status'], 'a-secret but not a url'],
      [['status'], 'postgres://user:a-secret@db.example.com/main'],
      [['reset', '--account=a@example.test', '--site=http://localhost:3000'], NEON],
      [['reset', '--account=a@example.test', '--site=http://example.com'], NEON],
      [['reset', '--account=a@example.test', '--site=https://example.com'], 'postgres://u:a-secret@localhost/main'],
    ];
    for (const [args, typed] of cases) {
      const printed: string[] = [];
      const answer = async () => typed;
      const exit = await runRecoveryCommand(args, { print: (line) => void printed.push(line), ask: answer, askHidden: answer }, async () => {
        throw new Error('connected');
      });
      expect(exit).toBe(1);
      expect(printed.join('\n')).toMatch(/^refused: /);
      expect(printed.join('\n')).not.toContain('a-secret');
    }
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx|mts|mjs)$/.test(entry.name) ? [path] : [];
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the token in the address', () => {
  function browser(hash: string) {
    const location = { hash, pathname: '/admin/recover' };
    const history = {
      replaceState: vi.fn((_state: unknown, _title: string, url: string) => {
        location.hash = new URL(url, 'https://re0.test').hash;
      }),
    };
    vi.stubGlobal('location', location);
    vi.stubGlobal('history', history);
    vi.stubGlobal('window', { location, history });
    return { location, history };
  }

  it('is taken off before anything else runs, and handed over once', () => {
    const { location, history } = browser('#the-token');
    new Function(TAKE_TOKEN)();
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/admin/recover');
    expect(location.hash).toBe('');
    expect(JSON.stringify(window)).not.toContain('the-token');
    expect(heldToken()).toBe('the-token');
    expect(heldToken()).toBe('');
  });

  it('leaves an address without one alone', () => {
    const { history } = browser('');
    new Function(TAKE_TOKEN)();
    expect(heldToken()).toBe('');
    expect(takeFragment()).toBe('');
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('is taken off again when another link is opened over the page', () => {
    const { location } = browser('#another');
    expect(takeFragment()).toBe('another');
    expect(location.hash).toBe('');
  });

  it('has the script first on the page, with the nonce', () => {
    const page = readFileSync('app/admin/recover/page.tsx', 'utf8');
    expect(page).toMatch(/first=\{<script nonce=\{nonce\}[^>]*__html: TAKE_TOKEN/);
    /* The frame puts `first` before anything else in its <main>. */
    const frame = readFileSync('components/admin/console-auth-frame.tsx', 'utf8');
    expect(frame).toMatch(/<main [^>]*>\s*\{first\}/);
  });
});

describe('recovery on the site', () => {
  it('can only use a link: nothing the site serves imports the command or writes a link', () => {
    const files = ['app', 'components', 'lib', 'i18n'].flatMap(sources).concat('middleware.ts');
    expect(files.length).toBeGreaterThan(300);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/(?:from|import)\s*\(?\s*['"][^'"]*scripts\/admin-recovery/);
      expect(text, file).not.toMatch(/\.(?:insert|update)\(\s*(?:schema\.)?adminRecovery\b/);
      expect(text, file).not.toMatch(/(?:insert into|update)\s+"?admin_recovery\b/i);
    }
  });

  it('opens the page without a session, and only that page', () => {
    const visit = (path: string) => middleware(new NextRequest(`https://re0.test${path}`));
    expect(visit('/admin/recover').headers.get('location')).toBeNull();
    for (const path of ['/admin/recover/more', '/admin/recovery', '/admin/administrators']) expect(visit(path).headers.get('location')).toContain('/admin/login');
  });

  it('sends the page uncached, with no address for other sites', async () => {
    // @ts-expect-error -- next.config.mjs is plain JavaScript without a declaration file.
    const config = (await import('@/next.config.mjs')).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
    const rules = await config.headers();
    const at = rules.findIndex((rule) => rule.source === '/admin/recover');
    /* Later rules win, so it has to come after the site-wide one. */
    expect(at).toBeGreaterThan(rules.findIndex((rule) => rule.source === '/:path*'));
    expect(rules[at]!.headers).toEqual([
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'Cache-Control', value: 'no-store' },
    ]);
  });

  it('names every recovery step in both languages', () => {
    for (const action of RECOVERY_ACTIONS) {
      expect(zh.actions[action]).toBeTruthy();
      expect(en.actions[action]).toBeTruthy();
    }
  });
});
