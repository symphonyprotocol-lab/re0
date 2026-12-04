import type { Locale } from '@/i18n/locale';

/** Two halves of one line: a space between them in English, none in Chinese. */
export function joined(locale: Locale, ...parts: string[]): string {
  return parts.filter(Boolean).join(locale === 'zh' ? '' : ' ');
}
