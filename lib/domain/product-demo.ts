/**
 * What writing a narrated script still needs (lib/services/product-demo.ts):
 * a script started before videos were retired finishes as it began. Goes
 * with the abandon-exports cron.
 */
import { picoUsd } from '@/lib/domain/provider-cost';

/** The four spoken lines of every narrated video, in order: the opening and three beats. */
export const DEMO_LINE_LIMITS = [70, 76, 76, 76] as const;

export function demoSpeechText(line: string): string {
  return line.replace(/\bAPAGE\b/g, 'A Page');
}

export function demoSpeechCost(rate: number, characters: number): string {
  return picoUsd(BigInt(rate * characters) * 1_000_000n);
}

/** Characters as people count them: code points, so a Chinese character or an emoji is one. */
export function chars(text: string): number {
  return Array.from(text).length;
}

export function narrationPath(reeId: string, audioId: string): string {
  return `video-narration/${reeId}/${audioId}.wav`;
}
