import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import type { VisitorAskStatus } from '@/lib/domain/visitor-ask';

/*
 * 免登录提问's steps as plain functions: what is sent and what its box says.
 * use-visitor-ask.ts keeps the state and calls these, for both looks of the
 * box. The server decides everything (lib/services/visitor-asks.ts).
 */

export type VisitorAskError = keyof Messages['posts']['visitorAsk']['errors'];

export const visitorAskUrl = (slug: string) => `/api/share/${encodeURIComponent(slug)}/ask`;

/** The body of `POST /api/share/[slug]/ask`. */
export function visitorAskBody(question: string, fingerprint: string, locale: Locale) {
  return { question, fingerprint, lang: locale === 'en' ? ('en' as const) : ('zh' as const) };
}

/** What a refused send says; anything the box has no words for is the general failure. */
export function refusedBecause(t: Messages, error: string | undefined): VisitorAskError {
  return error && Object.hasOwn(t.posts.visitorAsk.errors, error) ? (error as VisitorAskError) : 'generic';
}

export type VisitorAskSent = { outcome: 'sent' } | { outcome: 'refused'; error: VisitorAskError } | { outcome: 'failed' };

/** Sends a question. `refused` is the server's answer; `failed` is not having one. */
export async function sendVisitorAsk({ t, locale, slug, question, fingerprint, request }: { t: Messages; locale: Locale; slug: string; question: string; fingerprint: () => Promise<string>; request: typeof fetch }): Promise<VisitorAskSent> {
  try {
    const body = JSON.stringify(visitorAskBody(question, await fingerprint(), locale));
    const response = await request(visitorAskUrl(slug), { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const reply = (await response.json().catch(() => ({}))) as { error?: string };
    return response.ok ? { outcome: 'sent' } : { outcome: 'refused', error: refusedBecause(t, reply.error) };
  } catch {
    return { outcome: 'failed' };
  }
}

/** Whether one of this browser's questions may still change, so the box looks again. */
export function isWaiting(status: VisitorAskStatus | null): boolean {
  return status?.asked.some((entry) => entry.state === 'reviewing' || entry.state === 'answering') ?? false;
}

export interface VisitorAskSituation {
  status: VisitorAskStatus | null;
  error: VisitorAskError | null;
  /** The first look failed: nothing is known, and sending says what stops it, if anything. */
  unloaded: boolean;
  sending: boolean;
}

/**
 * What the box shows. A limit already reached stops it before anyone types;
 * one met while sending is said after. Signing in gets past every limit but
 * a Ree with nothing ready to answer from.
 */
export function visitorAskView({ status, error, unloaded, sending }: VisitorAskSituation) {
  const blocked = Boolean(status?.blocked);
  return {
    blocked,
    stop: error ?? status?.blocked ?? (unloaded && !status ? ('generic' as const) : null),
    /** Only the look failed: nothing was sent, so "could not be submitted" would be wrong. */
    unknown: unloaded && !status && !error,
    offersSignIn: status?.blocked !== 'not_ready',
    canSend: !blocked && !sending && (status !== null || unloaded),
    remaining: status && !blocked ? status.remaining : null,
  };
}
