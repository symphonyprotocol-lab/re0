/**
 * The bubble wall is on 首页 and the sign-in page, so whatever it imports is
 * in the browser's first download there: never Zod (through
 * lib/domain/home.ts it once was), the database or server code. This follows
 * the imports as the compiler reads them: what only types need is not
 * loaded, and a re-export is.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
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

function resolve(specifier: string, from: string): string | null {
  const base = specifier.startsWith('@/') ? join(ROOT, specifier.slice(2)) : specifier.startsWith('.') ? join(dirname(from), specifier) : null;
  return base && (['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end).find((path) => /\.(tsx?|css)$/.test(path) && existsSync(path)) ?? null);
}

/** Every file of ours and every package reached from `entry`. */
function reach(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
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
      else packages.add(specifier);
    }
  }
  return { files: [...files].map((path) => relative(ROOT, path)), packages: [...packages] };
}

describe('what the bubble wall loads', () => {
  it('is never Zod, the database or server code', () => {
    const { files, packages } = reach('components/home/wall.tsx');
    expect(files).toEqual(expect.arrayContaining(['components/home/wall.tsx', 'lib/domain/wall-columns.ts', 'components/ui/kit/parts.tsx']));
    expect(packages.sort()).toEqual(['react']);
    expect(files.filter((path) => /^(db|app|lib\/(services|infra|http))\//.test(path) || path === 'lib/domain/home.ts')).toEqual([]);
  });

  it('is nothing at all for the columns themselves', () => {
    expect(reach('lib/domain/wall-columns.ts')).toEqual({ files: ['lib/domain/wall-columns.ts'], packages: [] });
  });

  it('would be noticed: home.ts, which also has them, does reach Zod', () => {
    expect(reach('lib/domain/home.ts').packages).toContain('zod');
  });
});
