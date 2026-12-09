/** A list read from the API: its items, or that it could not be read, which is not the same as none. */
export type Loaded<T> = T[] | 'failed';

export function loaded<T>(answer: { ok: boolean; data: { items?: T[] } }): Loaded<T> {
  return answer.ok && Array.isArray(answer.data.items) ? answer.data.items : 'failed';
}

/** The verified domains among them. */
export function verifiedDomains(list: Loaded<{ domain: string; status: string }>): Loaded<string> {
  return list === 'failed' ? list : list.filter((item) => item.status === 'verified').map((item) => item.domain);
}
