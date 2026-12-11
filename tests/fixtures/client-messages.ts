/**
 * Which messages the browser needs, worked out from the source with the
 * TypeScript type checker.
 *
 * The client gets only the messages a route's client code reads
 * (i18n/scope.tsx). This walks each route file's imports through server
 * modules until it reaches a `'use client'` module, then takes that module
 * and everything it imports as client code, and finds every read of the
 * dictionary in it by type, whatever the value is called: `t.posts.ask`,
 * `const { ask } = t.posts`, `labels.ask` where `labels` is a
 * `Messages['posts']`, and so on. A read is a slice, `posts.ask`, or, when
 * the code reads a namespace other than key by key (a spread, a dynamic
 * key, a hand-off to an untyped value), the whole namespace, `posts`.
 * Where the whole dictionary leaves the types this can follow, it reports
 * the place (`escapes`).
 *
 * It errs on the side of too much: a module counts whole, whichever of its
 * exports a route renders.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

import { ROOT, scopeLists } from './route-scopes';

export { ROOT, scopeLists, scopedNamespaces, wrappingLayouts } from './route-scopes';
const APP = join(ROOT, 'app');
const ROUTE_FILES = new Set(['layout.tsx', 'page.tsx', 'loading.tsx', 'error.tsx', 'not-found.tsx', 'template.tsx', 'default.tsx', 'global-error.tsx']);
/** The provider merges whole dictionaries by design; it reads nothing for a page. */
const PROVIDER = join(ROOT, 'i18n', 'client.tsx');

let state: { program: ts.Program; checker: ts.TypeChecker; options: ts.CompilerOptions; root: ts.Type; namespaces: Map<ts.Type, string>; names: string[] } | null = null;

function init() {
  if (state) return state;
  const parsed = ts.getParsedCommandLineOfConfigFile(join(ROOT, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (!parsed) throw new Error('tsconfig.json could not be read');
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const checker = program.getTypeChecker();
  const index = program.getSourceFile(join(ROOT, 'i18n', 'index.ts'));
  const alias = index?.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === 'Messages');
  if (!alias) throw new Error('i18n/index.ts has no Messages type');
  const root = checker.getTypeAtLocation(alias.name);
  const namespaces = new Map<ts.Type, string>();
  for (const prop of root.getProperties()) namespaces.set(checker.getNonNullableType(checker.getTypeOfSymbol(prop)), prop.name);
  state = { program, checker, options: parsed.options, root, namespaces, names: root.getProperties().map((p) => p.name) };
  return state;
}

export function messageNames(): string[] {
  return init().names;
}

function sourceFile(file: string): ts.SourceFile {
  const found = init().program.getSourceFile(file);
  if (!found) throw new Error(`not in the program: ${relative(ROOT, file)}`);
  return found;
}

export function isClient(file: string): boolean {
  for (const statement of sourceFile(file).statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === 'use client') return true;
  }
  return false;
}

function resolveImport(from: string, specifier: string): string | null {
  const { options } = init();
  const target = ts.resolveModuleName(specifier, from, options, ts.sys).resolvedModule?.resolvedFileName;
  if (!target || target.includes(`${sep}node_modules${sep}`) || target.endsWith('.d.ts') || !target.startsWith(ROOT)) return null;
  return target;
}

const loaded = new Map<string, string[]>();
/** The modules a file loads at run time: type-only imports and exports bring no code. */
export function imports(file: string): string[] {
  let found = loaded.get(file);
  if (found) return found;
  const targets = new Set<string>();
  const add = (specifier: ts.Expression | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    const target = resolveImport(file, specifier.text);
    if (target) targets.add(target);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = clause && (clause.isTypeOnly || (!clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((e) => e.isTypeOnly)));
      if (!typeOnly) add(node.moduleSpecifier);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier);
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
    if (ts.isTypeNode(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(sourceFile(file));
  found = [...targets];
  loaded.set(file, found);
  return found;
}

/** The names a module imports at run time, each with the module it comes from. */
export function importedNames(file: string): [string, string][] {
  const out: [string, string][] = [];
  for (const statement of sourceFile(file).statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause || statement.importClause.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const target = resolveImport(file, statement.moduleSpecifier.text);
    if (!target) continue;
    const clause = statement.importClause;
    if (clause.name) out.push([clause.name.text, target]);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) if (!element.isTypeOnly) out.push([element.name.text, target]);
    }
  }
  return out;
}

type Kind = { root: true } | { root: false; namespaces: string[] } | null;

function classify(type: ts.Type | undefined): Kind {
  if (!type) return null;
  const { checker, root, namespaces } = init();
  const plain = checker.getNonNullableType(type);
  if (plain === root) return { root: true };
  const direct = namespaces.get(plain);
  if (direct) return { root: false, namespaces: [direct] };
  if (plain.isUnion()) {
    const parts = plain.types.map((part) => namespaces.get(part));
    if (parts.every(Boolean)) return { root: false, namespaces: [...new Set(parts as string[])] };
    return null;
  }
  /* Pick<Messages, …>, Partial<Messages>, Omit<…>: an object whose every property is a namespace. */
  const props = plain.getProperties();
  if (props.length > 0 && plain.flags & ts.TypeFlags.Object && props.every((prop) => namespaces.get(checker.getNonNullableType(checker.getTypeOfSymbol(prop))) === prop.name)) return { root: true };
  return null;
}

const same = (a: Kind, b: Kind) => !!a && !!b && a.root === b.root && (a.root || (!b.root && a.namespaces.join() === b.namespaces.join()));

const TRANSPARENT = new Set([ts.SyntaxKind.ParenthesizedExpression, ts.SyntaxKind.AsExpression, ts.SyntaxKind.NonNullExpression, ts.SyntaxKind.SatisfiesExpression, ts.SyntaxKind.TypeAssertionExpression]);
const CANDIDATES = new Set([
  ts.SyntaxKind.Identifier,
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.BinaryExpression,
  ts.SyntaxKind.AwaitExpression,
  ...TRANSPARENT,
]);

/** An identifier that names something rather than reading a value. */
function isNamePosition(node: ts.Identifier): boolean {
  const p = node.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.name === node) ||
    ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isPropertyAssignment(p) || ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isEnumMember(p)) && (p as { name?: ts.Node }).name === node) ||
    (ts.isBindingElement(p) && (p.name === node || p.propertyName === node)) ||
    ts.isImportSpecifier(p) ||
    ts.isImportClause(p) ||
    ts.isNamespaceImport(p) ||
    ts.isExportSpecifier(p) ||
    ts.isJsxAttribute(p) ||
    ts.isQualifiedName(p) ||
    ts.isLabeledStatement(p) ||
    ts.isBreakOrContinueStatement(p) ||
    ((ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p)) && p.tagName === node)
  );
}

const keyOf = (node: ts.Node | undefined): string | null => (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isPrivateIdentifier(node)) ? node.text : null);

export type Reads = { reads: Set<string>; escapes: string[] };
const readsOf = new Map<string, Reads>();

/**
 * The messages a module reads: `ns.key` for a slice, `ns` for a whole
 * namespace. `escapes` are places where the whole dictionary goes where
 * the types cannot follow it.
 */
export function messagesRead(file: string): Reads {
  const known = readsOf.get(file);
  if (known) return known;
  const result: Reads = { reads: new Set(), escapes: [] };
  readsOf.set(file, result);
  if (file === PROVIDER) return result;
  const { checker } = init();
  const sf = sourceFile(file);
  const where = (node: ts.Node) => `${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  const whole = (kind: Kind, node: ts.Node) => {
    if (!kind) return;
    if (kind.root) result.escapes.push(`${where(node)} ${node.getText(sf).slice(0, 80)}`);
    else for (const name of kind.namespaces) result.reads.add(name);
  };
  const slice = (kind: Kind, key: string | null, node: ts.Node) => {
    if (!kind || kind.root) return; // `t.posts` is itself a namespace-typed value, handled where it is used
    if (key === null) return whole(kind, node);
    for (const name of kind.namespaces) result.reads.add(`${name}.${key}`);
  };

  /** How a value of the dictionary's types is used. */
  const used = (node: ts.Expression, kind: Kind) => {
    const p = node.parent;
    if (TRANSPARENT.has(p.kind) || ts.isExpressionStatement(p) || ts.isVoidExpression(p) || ts.isTypeOfExpression(p)) return;
    if (ts.isPropertyAccessExpression(p) && p.expression === node) return slice(kind, p.name.text, p);
    if (ts.isElementAccessExpression(p) && p.expression === node) {
      /* `t.home[key]` where `key` is one of some known strings reads those. */
      const keyType = checker.getTypeAtLocation(p.argumentExpression);
      const keys = (keyType.isUnion() ? keyType.types : [keyType]).map((part) => (part.isStringLiteral() ? part.value : null));
      if (kind?.root) return keys.every((key) => key !== null) ? undefined : whole(kind, p);
      if (keys.every((key) => key !== null)) return keys.forEach((key) => slice(kind, key, p));
      return slice(kind, null, p);
    }
    if (ts.isCallExpression(p) && p.expression === node) return;
    /* Tested for truth: `t ? … : …`, `!t`, `if (t)`, `t && …`. */
    if ((ts.isConditionalExpression(p) && p.condition === node) || (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) || ((ts.isIfStatement(p) || ts.isWhileStatement(p)) && p.expression === node) || (ts.isBinaryExpression(p) && p.left === node && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) return;
    if (ts.isVariableDeclaration(p) && p.initializer === node) {
      if (ts.isObjectBindingPattern(p.name)) return; // the pattern is read on its own
      if (!p.type || same(classify(checker.getTypeAtLocation(p.type)), kind)) return;
      return whole(kind, node);
    }
    if ((ts.isConditionalExpression(p) && p.condition !== node) || (ts.isBinaryExpression(p) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.CommaToken].includes(p.operatorToken.kind))) {
      const outer = classify(checker.getTypeAtLocation(p));
      if (outer && (outer.root ? kind?.root : !kind?.root && kind?.namespaces.every((n) => outer.namespaces.includes(n)))) return;
      return whole(kind, node);
    }
    if (ts.isAwaitExpression(p)) return;
    if (ts.isSpreadElement(p) || ts.isSpreadAssignment(p) || ts.isJsxSpreadAttribute(p)) return whole(kind, node);
    /* Handed somewhere: fine when the receiving place has the same type, since reads there are found by that type. */
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(node)) {
      const signature = checker.getResolvedSignature(p);
      const declared = signature?.getDeclaration()?.parameters;
      const parameter = declared?.[Math.min(p.arguments.indexOf(node), declared.length - 1)];
      if (parameter && !parameter.dotDotDotToken && same(classify(checker.getTypeAtLocation(parameter)), kind)) return;
      return whole(kind, node);
    }
    const context = checker.getContextualType(node);
    if (context) return same(classify(context), kind) ? undefined : whole(kind, node);
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isReturnStatement(p) || ts.isArrowFunction(p) || ts.isArrayLiteralExpression(p)) return;
    return whole(kind, node);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
    if (ts.isObjectBindingPattern(node)) {
      const kind = classify(checker.getTypeAtLocation(node));
      if (kind && !kind.root) {
        for (const element of node.elements) {
          if (element.dotDotDotToken) whole(kind, element);
          else slice(kind, element.propertyName ? (ts.isComputedPropertyName(element.propertyName) ? null : keyOf(element.propertyName)) : keyOf(element.name), element);
        }
      }
    } else if (CANDIDATES.has(node.kind) && !(ts.isIdentifier(node) && isNamePosition(node))) {
      const kind = classify(checker.getTypeAtLocation(node));
      if (kind) used(node as ts.Expression, kind);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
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

/** Drops slices of namespaces that are also read whole. */
export function normalize(entries: Iterable<string>): Set<string> {
  const all = new Set(entries);
  return new Set([...all].filter((entry) => !entry.includes('.') || !all.has(entry.split('.')[0]!)));
}

/** What a route's client code reads, each read with the modules that read it. */
export function clientReads(entry: string): Map<string, string[]> {
  const needed = new Map<string, string[]>();
  for (const file of clientModules(entry)) {
    for (const read of messagesRead(file).reads) needed.set(read, [...(needed.get(read) ?? []), relative(ROOT, file)]);
  }
  const kept = normalize(needed.keys());
  return new Map([...needed].filter(([read]) => kept.has(read)));
}

/** Whether what is sent covers a read: a slice is covered by itself or its whole namespace. */
export function covers(sent: Set<string>, read: string): boolean {
  return sent.has(read) || sent.has(read.split('.')[0]!);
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

/** The default export's function, if the file declares one. */
function defaultFunction(file: string): ts.FunctionLikeDeclaration | null {
  for (const statement of sourceFile(file).statements) {
    if (ts.isFunctionDeclaration(statement) && statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return statement;
  }
  return null;
}

/**
 * Whether a route file can send its own messages: a client one cannot
 * render `<I18nScope>`, nor can one that only re-exports a component.
 */
export function canScope(file: string): boolean {
  if (isClient(file)) return false;
  if (defaultFunction(file)) return true;
  return sourceFile(file).statements.some((s) => ts.isExportAssignment(s) && ts.isCallExpression(s.expression) && ts.isIdentifier(s.expression.expression) && s.expression.expression.text === 'messagesLayout');
}

/**
 * Where a route file that sends messages renders something outside its
 * `<I18nScope>`: a component, or the `children` a layout is given. Plain
 * elements (`<html>`, `<body>`) may wrap the scope; anything that may hold
 * client code must be inside it, or that code would miss the messages.
 */
export function unscopedReturns(file: string): string[] {
  const fn = defaultFunction(file);
  if (!fn?.body || scopeLists(file).length === 0) return [];
  const sf = sourceFile(file);
  const out: string[] = [];
  const at = (node: ts.Node) => `${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  const tagOf = (node: ts.JsxElement | ts.JsxSelfClosingElement) => (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText(sf);
  const check = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = tagOf(node);
      if (tag === 'I18nScope') return;
      if (/^[A-Z]/.test(tag) && !/^(Fragment|React\.Fragment)$/.test(tag)) {
        out.push(`${at(node)} <${tag}>`);
        return;
      }
    }
    if (ts.isJsxExpression(node) && node.expression && /^(props\.)?children$/.test(node.expression.getText(sf))) out.push(`${at(node)} {children}`);
    ts.forEachChild(node, check);
  };
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) {
      let value: ts.Expression = node.expression;
      while (ts.isParenthesizedExpression(value)) value = value.expression;
      if (ts.isIdentifier(value) && value.text === 'children') out.push(`${at(node)} children`);
      else check(value);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return out;
}

/**
 * Where server code hands a client component messages as a prop: each
 * `<Tag prop={…}>` whose tag is imported from a client module and whose
 * value is the whole dictionary (`root`) or one or more namespaces of it.
 */
export function messagesHandedToClient(file: string): { at: string; tag: string; prop: string; root: boolean }[] {
  const { checker } = init();
  const sf = sourceFile(file);
  const clientNames = new Set(importedNames(file).filter(([, target]) => isClient(target)).map(([name]) => name));
  const out: { at: string; tag: string; prop: string; root: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && clientNames.has(node.tagName.getText(sf).split('.')[0]!)) {
      for (const attribute of node.attributes.properties) {
        const value = ts.isJsxAttribute(attribute) ? (attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : undefined) : attribute.expression;
        const kind = value && classify(checker.getTypeAtLocation(value));
        if (kind) out.push({ at: `${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(attribute.getStart(sf)).line + 1}`, tag: node.tagName.getText(sf), prop: ts.isJsxAttribute(attribute) ? attribute.name.getText(sf) : '{...}', root: kind.root });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}
