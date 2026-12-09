/**
 * The bubble wall is on 首页 and the sign-in page, so whatever it imports is
 * in the browser's first download there: never Zod (through
 * lib/domain/home.ts it once was), the database or server code. This follows
 * the imports as the compiler reads and resolves them: what only types
 * need is not loaded, and a re-export is.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

/** The modules a file loads when it runs: imports, re-exports and `import()`, without the type-only ones. */
function loads(path: string): string[] {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
      const onlyTypes = clause?.isTypeOnly || (clause && !clause.name && named && named.length > 0 && named.every((element) => element.isTypeOnly));
      if (!onlyTypes) found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : null;
      if (!node.isTypeOnly && !(named && named.length > 0 && named.every((element) => element.isTypeOnly))) found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(ROOT, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, ROOT);
const cache = ts.createModuleResolutionCache(ROOT, (name) => name, config.options);

/** One of our files as the compiler finds it; null for a package. A stylesheet is not a module to it. */
function resolve(specifier: string, from: string): string | null {
  if (specifier.endsWith('.css')) {
    const path = specifier.startsWith('@/') ? join(ROOT, specifier.slice(2)) : join(dirname(from), specifier);
    return existsSync(path) ? path : null;
  }
  const found = ts.resolveModuleName(specifier, from, config.options, ts.sys, cache).resolvedModule;
  return found && !found.isExternalLibraryImport && !found.resolvedFileName.split(sep).includes('node_modules') ? found.resolvedFileName : null;
}

/** Every file of ours and every package reached from `entry`, and which of our files takes each package. */
function reach(entry: string): { files: string[]; packages: string[]; takenBy: Record<string, string[]> } {
  const files = new Set<string>();
  const takers = new Map<string, string[]>();
  const queue = [join(ROOT, entry)];
  while (queue.length) {
    const path = queue.pop()!;
    if (files.has(path)) continue;
    files.add(path);
    if (path.endsWith('.css')) continue;
    for (const specifier of loads(path)) {
      const target = resolve(specifier, path);
      /* One of ours that cannot be found would be a hole in the check. */
      if (!target && /^[@.]\//.test(specifier)) throw new Error(`${relative(ROOT, path)}: ${specifier} not found`);
      if (target) queue.push(target);
      else takers.set(specifier, [...(takers.get(specifier) ?? []), relative(ROOT, path)]);
    }
  }
  return { files: [...files].map((path) => relative(ROOT, path)), packages: [...takers.keys()], takenBy: Object.fromEntries(takers) };
}

const SERVER = /^(db|app|lib\/(services|infra|http))\//;
const NEVER = (path: string) => SERVER.test(path) || path === 'lib/domain/home.ts' || path === 'lib/domain/public-qa.ts';
const ZOD = /^zod(\/|$)/;

describe('what the bubble wall loads', () => {
  it('is never Zod, the database or server code', () => {
    const { files, packages } = reach('components/home/wall.tsx');
    expect(files).toEqual(expect.arrayContaining(['components/home/wall.tsx', 'lib/domain/wall-columns.ts', 'components/ui/kit/parts.tsx']));
    expect(packages).toEqual(['react']);
    expect(files.filter(NEVER)).toEqual([]);
  });

  it('is nothing at all for the columns themselves', () => {
    expect(reach('lib/domain/wall-columns.ts')).toEqual({ files: ['lib/domain/wall-columns.ts'], packages: [], takenBy: {} });
  });

  it('would be noticed: home.ts, which also has them, does reach Zod', () => {
    expect(reach('lib/domain/home.ts').takenBy.zod).toEqual(['lib/domain/public-qa.ts']);
  });
});

describe('what the pages around it load', () => {
  for (const entry of ['sign-in-wall', 'sign-in-waiting', 'providers']) {
    it(`is never Zod, home.ts or server code: the sign-in page’s ${entry}`, () => {
      const { files, packages } = reach(`components/login/${entry}.tsx`);
      expect(files.length).toBeGreaterThan(1);
      expect(files.filter(NEVER)).toEqual([]);
      expect(packages.filter((name) => ZOD.test(name) || !/^(react|next\/)/.test(name))).toEqual([]);
    });
  }

  it('is never home.ts, server code or Zod’s schemas: 首页’s first screen', () => {
    const { files, takenBy } = reach('components/home/hero.tsx');
    expect(files).toEqual(expect.arrayContaining(['components/home/home-ask.tsx', 'components/home/wall.tsx']));
    expect(files.filter(NEVER)).toEqual([]);
    /*
     * The one thing taken from Zod is its switch (`config`), which the root
     * layout's navigation provider sets on every page. It is not the schemas,
     * and nothing else here may take any of it.
     */
    expect(Object.entries(takenBy).filter(([name]) => ZOD.test(name))).toEqual([['zod', ['lib/client/zod-jitless.ts']]]);
    expect(readFileSync(join(ROOT, 'lib/client/zod-jitless.ts'), 'utf8').match(/^import .*$/gm)).toEqual(["import { config } from 'zod';"]);
  });
});
