/** `{name}` placeholders, filled from `values`; unknown names are left as they are. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

/**
 * A count's words: `forms.one` for exactly 1, `forms.other` for anything else
 * (0, 2, 1.5). Chinese strings carry the same text in both. The placeholders
 * stay the caller's job: `fill(plural(n, t.x.pages), { n })`.
 */
export function plural(n: number, forms: { one: string; other: string }): string {
  return n === 1 ? forms.one : forms.other;
}

export function formatNumber(value: number, locale: 'zh' | 'en'): string {
  return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US').format(value);
}

/** Times are shown in UTC+8 (rebuild-proposal.md 8.2, "用户侧统计"). */
export function formatDateTime(value: Date | string, locale: 'zh' | 'en'): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    timeZone: 'Asia/Kuching',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** A calendar day in UTC+8, e.g. 2026年12月2日 / December 2, 2026. */
export function formatDate(value: Date | string, locale: 'zh' | 'en'): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { timeZone: 'Asia/Kuching', year: 'numeric', month: 'long', day: 'numeric' }).format(date);
}

/** A calendar day in UTC+8 as 2026-12-02, the same in every language (the console's tables). */
export function formatDay(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuching', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** US dollars from cents, always two decimals. */
export function formatUsd(minor: number, locale: 'zh' | 'en'): string {
  return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2 }).format(minor / 100);
}

/** The same in running text ("$10 a month"): whole dollars lose their ".00" (v48); a price card keeps `formatUsd`. */
export function formatUsdInText(minor: number, locale: 'zh' | 'en'): string {
  const usd = formatUsd(minor, locale);
  return minor % 100 === 0 ? usd.replace(/\.00$/, '') : usd;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Deep string shape of a dictionary, so the English file must cover every Chinese key. */
export type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

/** "刚刚", "3 分钟前", "2 小时前", "昨天"... up to a week, then the date: how long ago `value` was, seen at `now`. */
export function formatRelative(value: Date | string, now: number, locale: 'zh' | 'en', justNow: string): string {
  const minutes = Math.max(0, Math.floor((now - new Date(value).getTime()) / 60_000));
  const zh = locale === 'zh';
  if (minutes === 0) return justNow;
  /* The design's short forms (v47): 「3 分钟前」「1 小时前」「昨天」, "3 min ago", "1h ago", "yesterday". */
  if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes} min ago`;
  if (minutes < 1_440) return zh ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / 1_440);
  if (days === 1) return zh ? '昨天' : 'yesterday';
  if (days < 7) return zh ? `${days} 天前` : `${days} days ago`;
  return formatShortDate(value, now, locale);
}

/** 「今天 14:02」/ "today 14:02" for a time today (UTC+8), else the short date (v47 ws sources). */
export function formatTodayOrDate(value: Date | string, now: number, locale: 'zh' | 'en'): string {
  const day = (date: Date | number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuching', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const date = new Date(value);
  if (day(date) !== day(now)) return formatShortDate(date, now, locale);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return locale === 'zh' ? `今天 ${time}` : `today ${time}`;
}

/** 「11 月 27 日」/ "27 Nov" this year, 「2025 年 11 月 27 日」/ "27 Nov 2025" otherwise (v47); `alwaysYear` says the year in any case. */
export function formatShortDate(value: Date | string, now: number, locale: 'zh' | 'en', options: { alwaysYear?: boolean } = {}): string {
  const parts = (date: Date | number) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date).map((part) => [part.type, part.value]));
  const at = parts(new Date(value));
  const thisYear = !options.alwaysYear && at.year === parts(now).year;
  if (locale === 'zh') return `${thisYear ? '' : `${at.year} 年 `}${Number(at.month)} 月 ${Number(at.day)} 日`;
  const month = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuching', month: 'short' }).format(new Date(value));
  return `${Number(at.day)} ${month}${thisYear ? '' : ` ${at.year}`}`;
}
