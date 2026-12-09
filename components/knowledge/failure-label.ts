import type { Messages } from '@/i18n';

/** Why a source failed, in words, from its stored code (server or client). */
export function failureLabel(t: Messages, code: string | null): string {
  const failures = t.knowledge.failures;
  return code && code in failures ? failures[code as keyof typeof failures] : failures.unknown;
}
