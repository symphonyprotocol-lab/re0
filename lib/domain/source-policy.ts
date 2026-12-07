/**
 * The source policy (docs/design/self-test.md §4): what re0 says about
 * content fetched from a website before a Ree that uses it is published.
 * `deny`: its terms forbid republishing, so the source must go to the trash
 * first; `attribution`: the Ree's intro must credit it; `allow`: nothing to
 * tick. A host the table does not name is unverified, and the owner ticks
 * that they may use it, for that publish only.
 */

export const SOURCE_RULES = ['deny', 'attribution', 'allow'] as const;
export type SourceRule = (typeof SOURCE_RULES)[number];
/** What a fetched source's host comes under: a rule, or no row at all. */
export type SourcePolicyClass = SourceRule | 'unverified';

export interface SourcePolicyRow {
  domain: string;
  rule: SourceRule;
  creditNames: readonly string[];
  reason: string;
}

/** Knowledge kinds the owner supplied (an upload or pasted text) and the ones re0 fetched from the web. */
export const UPLOADED_KINDS = ['document', 'audio', 'text'] as const;
export const FETCHED_KINDS = ['page', 'site', 'github'] as const;
export function isFetchedKind(kind: string): kind is (typeof FETCHED_KINDS)[number] {
  return (FETCHED_KINDS as readonly string[]).includes(kind);
}

/** The host a fetched source came from, lower-case as shown (`www.mom.gov.sg`); null when its address does not parse. */
export function sourceHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
    return host || null;
  } catch {
    return null;
  }
}

/**
 * The hosts a fetched source's text came from: the address it was added
 * with and the address every page it holds was finally read from (after
 * redirects; `fetched` are those pages' addresses, from the chunk
 * locators). Unique as the policy table spells them, each kept as first
 * shown. An address that does not parse is kept as its raw text when
 * nothing else names the source.
 */
export function sourceHosts(source: string | null, fetched: readonly string[] = []): string[] {
  const hosts = new Map<string, string>();
  for (const url of [source, ...fetched]) {
    const host = sourceHost(url);
    if (host && !hosts.has(policyDomain(host))) hosts.set(policyDomain(host), host);
  }
  if (hosts.size === 0 && source) hosts.set(source, source);
  return [...hosts.values()];
}

/**
 * What governs a source read from these hosts. A denied host makes the
 * whole source denied; otherwise every attribution host must be credited
 * and every unverified one ticked. `allowed` only when every host is
 * `allow`. A host that only proxies or archives another site
 * (web.archive.org/…/mas.gov.sg) and an IP address are judged as
 * themselves: unverified unless the table names them.
 */
export function classifySource<T extends Pick<SourcePolicyRow, 'domain' | 'rule'>>(
  hosts: readonly string[],
  rows: ReadonlyMap<string, T>,
): { deny: { host: string; row: T }[]; attribution: { host: string; row: T }[]; unverified: string[]; allowed: boolean } {
  const ruled = hosts.map((host) => ({ host, row: policyFor(host, rows) }));
  const deny = ruled.filter((entry): entry is { host: string; row: T } => entry.row?.rule === 'deny');
  if (deny.length) return { deny, attribution: [], unverified: [], allowed: false };
  const attribution = ruled.filter((entry): entry is { host: string; row: T } => entry.row?.rule === 'attribution');
  const unverified = ruled.filter((entry) => !entry.row).map((entry) => entry.host);
  return { deny: [], attribution, unverified, allowed: hosts.length > 0 && !attribution.length && !unverified.length };
}

/** How the policy table spells a host: lower-case, without `www.` and a trailing dot. */
export function policyDomain(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
}

/**
 * The row that governs `host`: its own, or the nearest parent domain's
 * (`a.b.mas.gov.sg` → `mas.gov.sg`), matched on whole labels only
 * (`notmas.gov.sg` is not `mas.gov.sg`). Null: unverified.
 */
export function policyFor<T extends Pick<SourcePolicyRow, 'domain'>>(host: string, rows: ReadonlyMap<string, T>): T | null {
  const labels = policyDomain(host).split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const row = rows.get(labels.slice(i).join('.'));
    if (row) return row;
  }
  /* A bare top-level label is never a policy row; a single-label host (localhost) is matched as it is. */
  return labels.length === 1 ? rows.get(labels[0]!) ?? null : null;
}

/** Whether the intro credits the source: one of the row's credit names appears in it, ignoring case. */
export function credits(description: string, creditNames: readonly string[]): boolean {
  const text = description.toLocaleLowerCase();
  return creditNames.some((name) => name.trim() !== '' && text.includes(name.trim().toLocaleLowerCase()));
}
