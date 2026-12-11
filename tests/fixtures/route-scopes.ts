/**
 * The messages each route file sends (i18n/scope.tsx), read from its
 * source: cheap, with no type checking, so page render tests can use it.
 * tests/fixtures/client-messages.ts works out what the routes need.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createElement, type ReactElement, type ReactNode } from 'react';
import ts from 'typescript';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import type { Locale } from '@/i18n/locale';
import { I18nScope, type MessageEntry } from '@/i18n/scope';

export const ROOT = resolve(__dirname, '..', '..');
const APP = join(ROOT, 'app');

const parsed = new Map<string, ts.SourceFile>();
function source(file: string): ts.SourceFile {
  let found = parsed.get(file);
  if (!found) {
    found = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    parsed.set(file, found);
  }
  return found;
}

/**
 * The layouts that wrap a route file, outermost first, its own folder's
 * included (a folder's layout wraps its page, loading, error and
 * not-found); a layout is not wrapped by itself. The root's global-error
 * replaces the root layout, so nothing wraps it.
 */
export function wrappingLayouts(file: string): string[] {
  if (file === join(APP, 'global-error.tsx')) return [];
  const parts = relative(APP, dirname(file)).split(sep).filter(Boolean);
  const layouts: string[] = [];
  for (let depth = 0; depth <= parts.length; depth++) {
    const layout = join(APP, ...parts.slice(0, depth), 'layout.tsx');
    if (layout !== file && existsSync(layout)) layouts.push(layout);
  }
  return layouts;
}

/** The lists a route file sends: one per `<I18nScope names={[…]}>` or `messagesLayout([…])` in it. */
export function scopeLists(file: string): string[][] {
  const lists: string[][] = [];
  const sf = source(file);
  /* An array of strings, or a constant of this file that holds one. */
  const strings = (node: ts.Expression | undefined): string[] | null => {
    while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
    if (node && ts.isIdentifier(node)) {
      const name = node.text;
      const declaration = sf.statements.filter(ts.isVariableStatement).flatMap((s) => [...s.declarationList.declarations]).find((d) => ts.isIdentifier(d.name) && d.name.text === name);
      return declaration ? strings(declaration.initializer) : null;
    }
    if (!node || !ts.isArrayLiteralExpression(node) || !node.elements.every(ts.isStringLiteralLike)) return null;
    return node.elements.map((e) => (e as ts.StringLiteralLike).text);
  };
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(sf) === 'I18nScope') {
      const attribute = node.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText(sf) === 'names');
      const value = attribute?.initializer && ts.isJsxExpression(attribute.initializer) ? strings(attribute.initializer.expression) : null;
      lists.push(value ?? ['<not a list of strings>']);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'messagesLayout') lists.push(strings(node.arguments[0]) ?? ['<not a list of strings>']);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lists;
}

/** The messages a route file sends. */
export function scopedNamespaces(file: string): string[] {
  return [...new Set(scopeLists(file).flat())];
}

/**
 * A page's element as the route renders it, for render tests: inside an
 * empty provider and the scopes of the layouts around `route` (a path
 * under app/, e.g. 'app/(product)/(site)/legal/terms/page.tsx'), so the
 * page gets the messages it would get in the browser and no others; the
 * page's own `<I18nScope>` is part of `tree`. A message the route does not
 * send throws (i18n/client.tsx). With `page`, the route file's own scope
 * goes around `tree` too, for a component the page renders, rendered
 * without the page.
 */
export function inRoute(route: string, locale: Locale, tree: ReactNode, { page = false }: { page?: boolean } = {}): ReactElement {
  const file = join(ROOT, route);
  if (!existsSync(file)) throw new Error(`no route file ${route}`);
  const t = messages(locale);
  let element: ReactNode = tree;
  for (const layout of [...wrappingLayouts(file), ...(page ? [file] : [])].reverse()) element = createElement(I18nScope, { t, locale, names: scopedNamespaces(layout) as MessageEntry[], children: element });
  return createElement(I18nProvider, { locale, t: {}, children: element });
}
