/**
 * The console's 新建用户 and 新建 Ree (for a user), as pure rules: what the
 * forms may send. Both exist only while `ADMIN_CREATE_ACCOUNTS` is on
 * (lib/environment.ts `adminCreateAccounts`).
 *
 * An account is one of two kinds. A `github` account is bound to a GitHub
 * login's numeric id, exactly as a first GitHub sign-in would make it, so
 * that GitHub account's owner signs in to it with no change to sign-in. A
 * `console` account has a subject no provider ever returns
 * (`console:<uuid>`), so nobody can sign in to it: the console manages it.
 */
import { DISPLAY_NAME_MAX } from '@/lib/constants';
import { EMAIL_SHAPE } from '@/lib/domain/payouts';

export const ACCOUNT_KINDS = ['github', 'console'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** The subject prefix of an account nobody can sign in to. GitHub's subjects are numbers and Google's never hold a colon. */
export const CONSOLE_SUBJECT_PREFIX = 'console:';

export function isConsoleOnlySubject(subject: string): boolean {
  return subject.startsWith(CONSOLE_SUBJECT_PREFIX);
}

/** Letters, digits and hyphens, at most 39: loose enough for old logins with a trailing or doubled hyphen, which GitHub no longer hands out. */
const GITHUB_LOGIN = /^[A-Za-z0-9-]{1,39}$/;

export function githubLogin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const login = value.trim().replace(/^@/, '');
  return GITHUB_LOGIN.test(login) ? login : null;
}

const EMAIL_MAX = 254;

export type NewAccountInput =
  | { kind: 'github'; login: string; githubId: string; name: string; email: string; lang: 'zh' | 'en' }
  | { kind: 'console'; name: string; email: string; lang: 'zh' | 'en' };

/**
 * The 新建用户 form's body. A GitHub account names the login and the id the
 * administrator confirmed (the server looks the login up again and refuses
 * when it no longer has that id); its name may be left empty for GitHub's.
 * A console account needs a name. Both need an email to show and reach.
 */
export function parseNewAccount(raw: Record<string, unknown>): NewAccountInput | { error: string } {
  const kind = raw.kind;
  if (kind !== 'github' && kind !== 'console') return { error: 'kind' };
  const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  if (!email || email.length > EMAIL_MAX || !EMAIL_SHAPE.test(email)) return { error: 'email' };
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (Array.from(name).length > DISPLAY_NAME_MAX) return { error: 'name' };
  const lang = raw.lang === 'en' ? 'en' : raw.lang === 'zh' ? 'zh' : null;
  if (!lang) return { error: 'lang' };
  if (kind === 'console') {
    if (!name) return { error: 'name' };
    return { kind, name, email, lang };
  }
  const login = githubLogin(raw.login);
  if (!login) return { error: 'github_login' };
  const githubId = typeof raw.githubId === 'string' && /^\d{1,20}$/.test(raw.githubId) ? raw.githubId : null;
  if (!githubId) return { error: 'github_unconfirmed' };
  return { kind, login, githubId, name, email, lang };
}
