/**
 * Which message namespaces the browser needs, worked out from the source.
 *
 * The client gets only the namespaces a route's client code reads
 * (i18n/scope.tsx). This walks each route file's imports through server
 * modules until it reaches a `'use client'` module, then takes that module
 * and everything it imports as client code, and collects every
 * `t.<namespace>` it reads. It errs on the side of too many: a `t.posts`
 * counts wherever its `t` comes from, and a module counts whole, whichever
 * of its exports a route uses.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const ROOT = resolve(__dirname, '..', '..');
const APP = join(ROOT, 'app');
const ROUTE_FILES = new Set(['layout.tsx', 'page.tsx', 'loading.tsx', 'error.tsx', 'not-found.tsx', 'template.tsx', 'global-error.tsx']);

const sources = new Map<string, string>();
function source(file: string): string {
  let text = sources.get(file);
  if (text === undefined) {
    text = readFileSync(file, 'utf8');
    sources.set(file, text);
  }
  return text;
}

/** The code without comments, so a comment that mentions `t.posts` does not count. */
const stripped = new Map<string, string>();
export function code(file: string): string {
  let text = stripped.get(file);
  if (text === undefined) {
    text = source(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    stripped.set(file, text);
  }
  return text;
}

export function isClient(file: string): boolean {
  return /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(source(file));
}

function resolveImport(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = join(ROOT, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile() && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

/** The modules a file loads at run time: type-only imports and exports bring no code. */
const loaded = new Map<string, string[]>();
export function imports(file: string): string[] {
  let found = loaded.get(file);
  if (!found) {
    found = importsOf(file);
    loaded.set(file, found);
  }
  return found;
}

function importsOf(file: string): string[] {
  const text = code(file);
  const found = new Set<string>();
  const statements = /(?:^|[;\n])\s*(import|export)\s+(type\s+)?([^'"`;]*?)\s*from\s*['"]([^'"]+)['"]/g;
  for (const match of text.matchAll(statements)) {
    if (match[2]) continue;
    const target = resolveImport(file, match[4]!);
    if (target) found.add(target);
  }
  for (const match of text.matchAll(/(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g)) {
    const target = resolveImport(file, match[1]!);
    if (target) found.add(target);
  }
  for (const match of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const target = resolveImport(file, match[1]!);
    if (target) found.add(target);
  }
  return [...found];
}

/** The names a module imports at run time, each with the module it comes from. */
export function importedNames(file: string): [string, string][] {
  const out: [string, string][] = [];
  const statements = /(?:^|[;\n])\s*import\s+(?!type\s)([^'"`;]*?)\s*from\s*['"]([^'"]+)['"]/g;
  for (const match of code(file).matchAll(statements)) {
    const target = resolveImport(file, match[2]!);
    if (!target) continue;
    const clause = match[1]!;
    const fallback = /^\s*([A-Za-z_$][\w$]*)/.exec(clause);
    if (fallback && !clause.trimStart().startsWith('{')) out.push([fallback[1]!, target]);
    for (const part of /\{([^}]*)\}/.exec(clause)?.[1]?.split(',') ?? []) {
      const name = part.replace(/^\s*type\s+/, '').split(/\s+as\s+/).pop()!.trim();
      if (name && !/^type\s/.test(part.trim())) out.push([name, target]);
    }
  }
  return out;
}

/**
 * The namespaces a module's code reads, of those given: `t.<name>` (or
 * `t?.<name>`, `t['<name>']`), whatever `t` hangs from. Client code calls
 * the whole dictionary `t` and nothing else (`messagesUnderOtherNames`).
 */
export function namespacesRead(file: string, namespaces: readonly string[]): string[] {
  const text = code(file);
  return namespaces.filter((name) => new RegExp(`\\bt\\s*\\??\\.\\s*${name}\\b|\\bt\\s*(?:\\?\\.)?\\[\\s*['"]${name}['"]\\s*\\]`).test(text));
}

/**
 * Where a module holds the whole dictionary under a name other than `t`,
 * which `namespacesRead` would not see: a parameter or property typed
 * `Messages`, `useI18n()`'s `t` renamed, `t` assigned or passed as a prop
 * under another name.
 */
export function messagesUnderOtherNames(file: string): string[] {
  const text = code(file);
  const found: string[] = [];
  const patterns = [
    /\b(?!t\b)[A-Za-z_$][\w$]*\??\s*:\s*(?:Messages|ReturnType<typeof useI18n>\['t'\])(?!\s*\[)/g,
    /\{[^}]*\bt\s*:\s*[A-Za-z_$][\w$]*[^}]*\}\s*=\s*useI18n\(\)/g,
    /\buseI18n\(\)\s*\.\s*t\b/g,
    /(?:\bconst|\blet|\bvar)\s+[A-Za-z_$][\w$]*\s*=\s*t\s*[;\n]/g,
    /\b(?!t=)[A-Za-z_$][\w$]*=\{\s*t\s*\}/g,
    /\b(?!t\b)[A-Za-z_$][\w$]*\s*:\s*t\s*[,}]/g,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.push(match[0].trim());
  return found;
}

/** The client modules a route file renders: the `'use client'` modules it reaches through server code, and all they import. */
const clientOf = new Map<string, Set<string>>();
export function clientModules(entry: string): Set<string> {
  const known = clientOf.get(entry);
  if (known) return known;
  const server = new Set<string>();
  const client = new Set<string>();
  const visitClient = (file: string) => {
    if (client.has(file)) return;
    client.add(file);
    for (const next of imports(file)) visitClient(next);
  };
  const visitServer = (file: string) => {
    if (isClient(file)) return visitClient(file);
    if (server.has(file)) return;
    server.add(file);
    for (const next of imports(file)) visitServer(next);
  };
  visitServer(entry);
  clientOf.set(entry, client);
  return client;
}

/** The server modules the given route files load, up to the first client module on each path. */
export function serverModules(entries: string[]): Set<string> {
  const server = new Set<string>();
  const visit = (file: string) => {
    if (server.has(file) || isClient(file)) return;
    server.add(file);
    for (const next of imports(file)) visit(next);
  };
  for (const entry of entries) visit(entry);
  return server;
}

export function clientNamespaces(entry: string, namespaces: readonly string[]): Map<string, string[]> {
  const needed = new Map<string, string[]>();
  for (const file of clientModules(entry)) {
    for (const name of namespacesRead(file, namespaces)) needed.set(name, [...(needed.get(name) ?? []), relative(ROOT, file)]);
  }
  return needed;
}

/** Every route file under app/, API routes aside. */
export function routeFiles(dir = APP): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (path === join(APP, 'api')) continue;
      out.push(...routeFiles(path));
    } else if (ROUTE_FILES.has(entry)) out.push(path);
  }
  return out.sort();
}

/**
 * The layouts that wrap a route file, outermost first, its own folder's
 * included (a folder's layout wraps its page, loading, error and
 * not-found); a layout is not wrapped by itself.
 */
export function wrappingLayouts(file: string): string[] {
  const parts = relative(APP, dirname(file)).split(sep).filter(Boolean);
  const layouts: string[] = [];
  for (let depth = 0; depth <= parts.length; depth++) {
    const layout = join(APP, ...parts.slice(0, depth), 'layout.tsx');
    if (layout !== file && existsSync(layout)) layouts.push(layout);
  }
  return layouts;
}

/**
 * Whether a route file can send its own messages: a client one cannot
 * render `<I18nScope>`, nor can one that only re-exports a component.
 */
export function canScope(file: string): boolean {
  return !isClient(file) && /\bexport\s+default\s+(?:async\s+)?function\b/.test(code(file));
}

/** The namespaces a route file sends with `<I18nScope names={[...]}>`. */
export function scopedNamespaces(file: string): string[] {
  const names = new Set<string>();
  for (const match of code(file).matchAll(/<I18nScope\b[^>]*?\bnames=\{\s*\[([^\]]*)\]/g)) {
    for (const name of match[1]!.matchAll(/['"]([A-Za-z]+)['"]/g)) names.add(name[1]!);
  }
  return [...names];
}
