import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { pickMessages, type MessageEntry } from '@/i18n/scope';
import {
  canScope,
  clientModules,
  clientReads,
  covers,
  messagesHandedToClient,
  messagesRead,
  ROOT,
  routeFiles,
  scopeLists,
  scopedNamespaces,
  serverModules,
  unscopedReturns,
  wrappingLayouts,
} from '../fixtures/client-messages';

/**
 * The browser gets only the messages a route's client code reads
 * (i18n/scope.tsx). Everything sent is serialized into the page's payload:
 * the whole dictionary sent to every page made each page about 500 KB.
 * These tests work out what each route's client code reads from its
 * imports, by type (tests/fixtures/client-messages.ts), and hold the lists
 * to it.
 */

const ROUTES = routeFiles();
const show = (file: string) => relative(ROOT, file);
const reads = new Map(ROUTES.map((file) => [file, clientReads(file)]));

/** What a route file's own scope sends, if it can send one, and what its layouts send. */
function sent(file: string): Set<string> {
  return new Set([...(canScope(file) ? [file] : []), ...wrappingLayouts(file)].flatMap(scopedNamespaces));
}

/** Whether some route file in `readers` reads an entry: the entry itself, or for a namespace, any of it. */
const isRead = (readers: string[], entry: string) =>
  readers.some((reader) => [...reads.get(reader)!.keys()].some((read) => read === entry || (!entry.includes('.') && read.startsWith(`${entry}.`))));

/**
 * The most the scopes on a route's way down may send, layouts and page
 * together, in bytes as they go into the HTML: a scope's messages are
 * JSON inside a JSON string there, so each counts `JSON.stringify` twice.
 * It is the messages only: what server code hands client components as
 * props (`t.posts.ask` and the like) is part of the page's own data and not
 * counted. The whole dictionary is about 390 KB of JSON; the heaviest
 * route, a Ree's settings, sends about 75 KB.
 */
const SCOPE_BUDGET = 110_000;

/** The bytes a route's scopes put in its HTML, in one language. */
function scopeBytes(file: string, locale: 'zh' | 'en'): number {
  const t = messages(locale);
  return [...(canScope(file) ? [file] : []), ...wrappingLayouts(file)]
    .map((scope) => pickMessages(t, scopedNamespaces(scope) as MessageEntry[]).t)
    .reduce((total, picked) => total + Buffer.byteLength(JSON.stringify(JSON.stringify(picked))), 0);
}

describe('what client code reads', () => {
  it('is seen by type, under any name and however it is taken apart', () => {
    const { reads: found, escapes } = messagesRead(join(ROOT, 'tests/fixtures/message-reads.tsx'));
    expect([...found].sort()).toEqual([
      'explore.tabs', // const { t: { explore } } = useI18n()
      'home.pause', // t.home[key], key: 'pause' | 'resume'
      'home.resume', // the same, and a parameter typed Messages['home']
      'login.title', // ({ login }: Pick<Messages, …>)
      'posts.ask', // const { posts } = t; const { ask } = posts
      'roles', // { ...t.roles }, in a function taking ReturnType<typeof useI18n>['t']
      'share.button', // t['share']
      'statistics.period', // passed on as a value
      'ui.footer', // const { ui: { footer } } = useI18n().t
    ]);
    expect(escapes).toEqual([]);
  });

  it('never takes the whole dictionary where its reads cannot be followed', () => {
    const escapes = [...new Set(ROUTES.flatMap((route) => [...clientModules(route)]))].flatMap((file) => messagesRead(file).escapes);
    expect(escapes).toEqual([]);
  });
});

describe('message scopes', () => {
  it('the whole dictionary is over the budget', () => {
    for (const locale of ['zh', 'en'] as const) expect(Buffer.byteLength(JSON.stringify(JSON.stringify(messages(locale))))).toBeGreaterThan(SCOPE_BUDGET);
  });

  it("send everything a route's client code reads", () => {
    const missing: string[] = [];
    for (const file of ROUTES) {
      const have = sent(file);
      for (const [read, readers] of reads.get(file)!) {
        if (!covers(have, read)) missing.push(`${show(file)} needs '${read}' (read in ${readers.join(', ')})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('send nothing the client code under them does not read, nor what a layout around them already sends', () => {
    const extra: string[] = [];
    for (const file of ROUTES) {
      const own = scopedNamespaces(file);
      if (own.length === 0) continue;
      /* A layout's messages are for every route file under it; a page's, for itself. */
      const readers = file.endsWith('layout.tsx') ? ROUTES.filter((other) => other === file || wrappingLayouts(other).includes(file)) : [file];
      const outer = new Set(wrappingLayouts(file).flatMap(scopedNamespaces));
      for (const entry of own) {
        if (covers(outer, entry)) extra.push(`${show(file)} sends '${entry}', which a layout around it already sends`);
        else if (!isRead(readers, entry)) extra.push(`${show(file)} sends '${entry}', which no client code it covers reads`);
        else if (entry.includes('.') && own.includes(entry.split('.')[0]!)) extra.push(`${show(file)} sends '${entry}' and all of '${entry.split('.')[0]}'`);
      }
    }
    expect(extra).toEqual([]);
  });

  it('send one list wherever a file sends, and around everything it renders', () => {
    const wrong: string[] = [];
    for (const file of ROUTES) {
      const lists = scopeLists(file).map((list) => JSON.stringify(list));
      if (new Set(lists).size > 1) wrong.push(`${show(file)} sends different lists: ${[...new Set(lists)].join(' and ')}`);
      for (const at of unscopedReturns(file)) wrong.push(`${at} renders outside its <I18nScope>`);
    }
    expect(wrong).toEqual([]);
  });

  it(`no route's scopes put more than ${SCOPE_BUDGET / 1000} KB of messages in its HTML`, () => {
    const over: string[] = [];
    for (const file of ROUTES) {
      for (const locale of ['zh', 'en'] as const) {
        const bytes = scopeBytes(file, locale);
        if (bytes > SCOPE_BUDGET) over.push(`${show(file)} (${locale}): ${bytes} bytes`);
      }
    }
    expect(over).toEqual([]);
  });

  it('no server code hands a client component the whole dictionary', () => {
    const handed = [...serverModules(ROUTES)].flatMap(messagesHandedToClient).filter((handoff) => handoff.root);
    expect(handed.map(({ at, tag, prop }) => `${at}: <${tag} ${prop}={…}>`)).toEqual([]);
  });
});
