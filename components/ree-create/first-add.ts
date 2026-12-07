/**
 * `/rees/new` before its Ree exists opens on step 1 (mock `#mine-new`): the
 * drop zone and the other kinds are there, but knowledge is kept in a Ree,
 * so the first add asks for a name instead of sending anything. What was
 * picked stays in the page; only 创建 makes the Ree (create.ts), and then
 * the same files, or the address or text, go on to the new Ree's step 1.
 */

/** The four kinds added by address or by typing. */
export type HeldPaneKind = 'page' | 'site' | 'github' | 'text';

/** An address or text whose 添加 was pressed before there was a Ree. */
export type HeldPane = { kind: HeldPaneKind; links: string; site: string; repo: string; title: string; content: string };

/** What was picked before there was a Ree: files (refused ones too, so their notes stay), the audio agreement, and one pane. */
export type Held = { files: File[]; consent: boolean; pane: HeldPane | null };

export const NOTHING_HELD: Held = { files: [], consent: false, pane: null };

/** Whether anything is waiting to be sent once there is a Ree. */
export function holdsAny(held: Held): boolean {
  return held.files.length > 0 || held.pane !== null;
}

/**
 * Where to go once the Ree is made: its step 1 when something waits to be
 * added there (it is sent from that page), otherwise the step that was asked
 * for (下一步 asks for 2).
 */
export function afterCreate(id: string, wanted: 1 | 2, held: Held): string {
  return `/rees/new?ree=${id}&step=${holdsAny(held) ? 1 : wanted}`;
}

/*
 * The hand-over, kept in this tab's memory: the page changes address in
 * place, so the next one reads it. A reload loses it, and then nothing is
 * sent: what was picked is picked again. Each is taken once, even where
 * React runs a component's effects twice.
 */
const waiting = new Map<string, Held>();
const taken = new WeakSet<Held>();

/** Hands what was picked to the Ree just made. Nothing to hand: nothing kept. */
export function handOver(reeId: string, held: Held): void {
  if (holdsAny(held)) waiting.set(reeId, held);
  else waiting.delete(reeId);
}

/** What waits for this Ree, without taking it (a component may be drawn twice). */
export function peekHandOver(reeId: string): Held | null {
  return waiting.get(reeId) ?? null;
}

/** True the first time only: the caller sends it. */
export function claimHandOver(reeId: string, held: Held): boolean {
  if (taken.has(held)) return false;
  taken.add(held);
  if (waiting.get(reeId) === held) waiting.delete(reeId);
  return true;
}
