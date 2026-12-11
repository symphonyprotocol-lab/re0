import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { canScope, clientModules, clientNamespaces, code, importedNames, isClient, messagesUnderOtherNames, ROOT, routeFiles, scopedNamespaces, serverModules, wrappingLayouts } from '../fixtures/client-messages';

/**
 * The browser gets only the message namespaces a route's client code
 * reads (i18n/scope.tsx). Every namespace sent is serialized into the
 * page's HTML: the whole dictionary sent to every page made each page about
 * 500 KB. These tests work out what each route's client code reads from its
 * imports (tests/fixtures/client-messages.ts) and hold the lists to it.
 */

const NAMES = Object.keys(messages('en'));
const ROUTES = routeFiles();
const show = (file: string) => relative(ROOT, file);
const needs = new Map(ROUTES.map((file) => [file, clientNamespaces(file, NAMES)]));

/** What a route file's own scope and its layouts' send. */
function sent(file: string): Set<string> {
  return new Set([file, ...wrappingLayouts(file)].flatMap(scopedNamespaces));
}

/**
 * Most a page may send, in bytes of JSON, either language. The whole
 * dictionary is about 390 KB; the shared frame sends about 30 KB, a legal
 * page 37 KB, and the heaviest page, settings with all its tabs, 130 KB.
 */
const BUDGET = 160_000;

describe('message scopes', () => {
  it('the whole dictionary is over the budget', () => {
    expect(Buffer.byteLength(JSON.stringify(messages('en')))).toBeGreaterThan(BUDGET);
    expect(Buffer.byteLength(JSON.stringify(messages('zh')))).toBeGreaterThan(BUDGET);
  });

  it('client code calls the whole dictionary `t`, so every namespace it reads is seen', () => {
    const elsewhere: string[] = [];
    for (const file of new Set(ROUTES.flatMap((route) => [...clientModules(route)]))) {
      for (const found of messagesUnderOtherNames(file)) elsewhere.push(`${show(file)}: ${found}`);
    }
    expect(elsewhere).toEqual([]);
  });

  it("send every namespace a route's client code reads", () => {
    const missing: string[] = [];
    for (const file of ROUTES) {
      const have = sent(file);
      for (const [name, readers] of needs.get(file)!) {
        if (!have.has(name)) missing.push(`${show(file)} needs '${name}' (read in ${readers.join(', ')})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('send nothing their client code does not read, nor what a layout already sends', () => {
    const extra: string[] = [];
    for (const file of ROUTES) {
      const own = scopedNamespaces(file);
      if (own.length === 0) continue;
      /* A layout sends what it reads, and what route files that cannot send their own read when it is the innermost layout around them; pages send the rest. */
      const readers = file.endsWith('layout.tsx') ? ROUTES.filter((other) => other === file || (!canScope(other) && wrappingLayouts(other).at(-1) === file)) : [file];
      const outer = new Set(wrappingLayouts(file).flatMap(scopedNamespaces));
      for (const name of own) {
        if (outer.has(name)) extra.push(`${show(file)} sends '${name}', which a layout around it already sends`);
        else if (!readers.some((other) => needs.get(other)!.has(name))) extra.push(`${show(file)} sends '${name}', which no client code it covers reads`);
      }
    }
    expect(extra).toEqual([]);
  });

  it(`no page sends more than ${BUDGET / 1000} KB of messages`, () => {
    const over: string[] = [];
    for (const file of ROUTES) {
      for (const locale of ['zh', 'en'] as const) {
        const t = messages(locale) as Record<string, unknown>;
        const bytes = Buffer.byteLength(JSON.stringify([...sent(file)].map((name) => t[name])));
        if (bytes > BUDGET) over.push(`${show(file)} (${locale}): ${bytes} bytes`);
      }
    }
    expect(over).toEqual([]);
  });

  it('no server code hands a client component the whole dictionary', () => {
    const handed: string[] = [];
    for (const file of serverModules(ROUTES)) {
      const clientNames = new Set(importedNames(file).filter(([, target]) => isClient(target)).map(([name]) => name));
      for (const match of code(file).matchAll(/<([A-Z]\w*)\b[^>]*?\b(\w+)=\{\s*t\s*\}/g)) {
        if (clientNames.has(match[1]!)) handed.push(`${show(file)}: <${match[1]} ${match[2]}={t}>`);
      }
    }
    expect(handed).toEqual([]);
  });
});
