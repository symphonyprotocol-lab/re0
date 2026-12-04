/**
 * Reads the Compose files in `deploy/`. The project has no YAML parser, so
 * this knows only what those files use: block maps and lists, one-line `[]`
 * and `{}`, quoted and plain text, anchors, aliases and `<<`. Anything else is
 * an error rather than a guess, tabs, repeated keys and a second `: ` in plain
 * text among them (YAML reads that one as another key). Values stay text.
 */
export type Yaml = null | string | Yaml[] | { [key: string]: Yaml };
export type YamlMap = { [key: string]: Yaml };

interface Line {
  indent: number;
  text: string;
  number: number;
}

const KEY = /^([A-Za-z0-9_.-]+|<<):(?: (.*))?$/;

export function parseComposeYaml(source: string): YamlMap {
  const anchors = new Map<string, Yaml>();
  const lines: Line[] = [];
  source.split('\n').forEach((raw, index) => {
    if (/^\s*(#|$)/.test(raw)) return;
    if (raw.includes('\t')) throw new Error(`line ${index + 1}: a tab`);
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, text: raw.trim(), number: index + 1 });
  });
  let at = 0;

  function fail(line: Line, problem: string): never {
    throw new Error(`line ${line.number}: ${problem}`);
  }

  function quoted(text: string, line: Line): string {
    if (text.startsWith("'")) {
      if (!/^'(?:[^']|'')*'$/.test(text)) fail(line, 'single quotes that do not match');
      return text.slice(1, -1).replaceAll("''", "'");
    }
    if (!/^"[^"\\]*"$/.test(text)) fail(line, 'double quotes with an escape, or that do not match');
    return text.slice(1, -1);
  }

  function scalar(text: string, line: Line): Yaml {
    if (text === '{}') return {};
    if (text.startsWith('[')) {
      if (!text.endsWith(']')) fail(line, 'a list on more than one line');
      const items = text.slice(1, -1).match(/'(?:[^']|'')*'|"[^"\\]*"/g) ?? [];
      if (`[${items.join(', ')}]` !== text) fail(line, 'a one-line list of anything but quoted text');
      return items.map((item) => quoted(item, line));
    }
    if (text.startsWith("'") || text.startsWith('"')) return quoted(text, line);
    if (text.startsWith('*')) {
      if (!anchors.has(text.slice(1))) fail(line, 'an unknown alias');
      return structuredClone(anchors.get(text.slice(1))!);
    }
    if (/^[&{|>!%@`,\]}]/.test(text) || / #/.test(text) || /: |:$/.test(text)) fail(line, 'text that must be quoted, or YAML this does not know');
    return text;
  }

  /** What follows a key or a dash: something on the same line, or a deeper block. */
  function value(rest: string | undefined, line: Line, indent: number): Yaml {
    const anchor = /^&([a-z]+)$/.exec(rest ?? '')?.[1];
    if (rest && !anchor) return scalar(rest, line);
    const result = at < lines.length && lines[at]!.indent > indent ? block(lines[at]!.indent) : null;
    if (anchor) anchors.set(anchor, result);
    return result;
  }

  function put(map: YamlMap, merged: YamlMap, line: Line, indent: number): void {
    const [, key, rest] = KEY.exec(line.text) ?? fail(line, 'not a key');
    const result = value(rest, line, indent);
    if (key === '<<') {
      if (typeof result !== 'object' || result === null || Array.isArray(result)) fail(line, 'a merge of something that is not a map');
      Object.assign(merged, result);
    } else if (Object.hasOwn(map, key!)) {
      fail(line, `${key} twice`);
    } else {
      map[key!] = result;
    }
  }

  function block(indent: number): Yaml {
    if (lines[at]!.text.startsWith('- ')) {
      const list: Yaml[] = [];
      while (at < lines.length && lines[at]!.indent === indent && lines[at]!.text.startsWith('- ')) {
        const line = lines[at]!;
        const rest = line.text.slice(2);
        if (KEY.test(rest) && !/^['"]/.test(rest)) {
          /* A map whose first key is on the dash's own line. */
          lines[at] = { indent: indent + 2, text: rest, number: line.number };
          list.push(block(indent + 2));
        } else {
          at += 1;
          list.push(scalar(rest, line));
        }
      }
      if (at < lines.length && lines[at]!.indent > indent) fail(lines[at]!, 'unexpected indentation');
      return list;
    }
    const map: YamlMap = {};
    const merged: YamlMap = {};
    while (at < lines.length && lines[at]!.indent === indent) {
      const line = lines[at]!;
      at += 1;
      put(map, merged, line, indent);
    }
    if (at < lines.length && lines[at]!.indent > indent) fail(lines[at]!, 'unexpected indentation');
    return { ...merged, ...map };
  }

  const result = block(0);
  if (at !== lines.length) fail(lines[at]!, 'unexpected indentation');
  if (typeof result !== 'object' || result === null || Array.isArray(result)) throw new Error('not a map');
  return result;
}

const isMap = (value: Yaml | undefined): value is YamlMap => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Where a mount goes: what Compose merges volumes by. */
const target = (volume: Yaml): string => (isMap(volume) ? String(volume.target) : String(volume).split(':')[1]!);

/** The later file over the earlier one, as Compose merges the parts these files use. */
export function mergeCompose(base: YamlMap, over: YamlMap, name = ''): YamlMap {
  const result: YamlMap = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const before = result[key];
    if (isMap(before) && isMap(value)) result[key] = mergeCompose(before, value, key);
    else if (Array.isArray(before) && Array.isArray(value)) {
      if (key === 'command' || key === 'entrypoint' || key === 'test') result[key] = value;
      else if (key === 'volumes') result[key] = [...before.filter((old) => !value.some((each) => target(each) === target(old))), ...value];
      else throw new Error(`${name}.${key}: how Compose merges this list is not known here`);
    } else result[key] = value;
  }
  return result;
}
