import { TEXT_SOURCE_LIMITS } from '@/lib/constants';

/** How long pasted text is, counted as the server counts it (`validText`): a title by characters, its content by UTF-16 units, where most emoji are two. */
export function pastedLengths(title: string, content: string): { title: number; content: number; titleOver: boolean; contentOver: boolean } {
  const lengths = { title: Array.from(title.trim()).length, content: content.trim().length };
  return { ...lengths, titleOver: lengths.title > TEXT_SOURCE_LIMITS.title, contentOver: lengths.content > TEXT_SOURCE_LIMITS.content };
}
