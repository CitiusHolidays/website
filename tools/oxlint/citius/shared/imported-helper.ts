import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ESTree, SourceCode } from "@oxlint/plugins";
import { resolveVariable } from "./ast.ts";

const ENDINGS = ["", ".ts", ".tsx", ".js", "/index.ts"];
const files = new Map<string, string>();

export function readModule(path: string) {
  const known = files.get(path);
  if (known !== undefined) {
    return known;
  }
  const text = readFileSync(path, "utf8");
  files.set(path, text);
  return text;
}

function modulePath(from: string, source: string) {
  if (!source.startsWith(".")) {
    return null;
  }
  const base = resolve(dirname(from), source);
  return ENDINGS.map((ending) => base + ending).find((path) => /\.[jt]sx?$/.test(path) && existsSync(path));
}

const IMPORTS = /^(?:import|export)\s(?!type\s)[^;]*?from "(\.[^"]+)"/gm;
const NODE_DIRECTIVE = /^(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)*["']use node["']/;
const NOT_LIVE = /_generated|\.test\.|\.integration\.|\.fixture\./;
let importers: Map<string, string[]> | null = null;

function importersOf(path: string, cwd: string) {
  if (!importers) {
    importers = new Map();
    for (const name of globSync("convex/**/*.ts", { cwd })) {
      const from = join(cwd, name);
      if (!NOT_LIVE.test(name)) {
        for (const [, source] of readModule(from).matchAll(IMPORTS)) {
          const target = modulePath(from, source);
          if (target) {
            importers.set(target, [...(importers.get(target) ?? []), from]);
          }
        }
      }
    }
  }
  return importers.get(path) ?? [];
}

/** True for a "use node" file, and for a helper that only such files import. */
export function runsOnlyInNode(path: string, cwd: string, above: readonly string[] = []): boolean {
  if (NODE_DIRECTIVE.test(readModule(path))) {
    return true;
  }
  const users = importersOf(path, cwd).filter((user) => !above.includes(user));
  return users.length > 0 && users.every((user) => runsOnlyInNode(user, cwd, [...above, path]));
}

/** The source of an exported function, following one file that only passes exports along. */
export function functionText(path: string, name: string, depth = 0): string | null {
  const text = readModule(path);
  const start = text.search(new RegExp(`(?:function|const) ${name}\\b`));
  if (start >= 0) {
    const end = text.indexOf("\n}", start);
    return text.slice(start, end < 0 ? undefined : end);
  }
  if (depth > 1) {
    return null;
  }
  for (const [, names, source] of text.matchAll(/(?:export|import) \{([^}]*)\} from "([^"]+)"/g)) {
    if (new RegExp(`\\b${name}\\b`).test(names)) {
      const next = modulePath(path, source);
      return next ? functionText(next, name, depth + 1) : null;
    }
  }
  return null;
}

/** Where an imported name comes from, or null for a package or a name made in this file. */
export function importedFrom(
  sourceCode: SourceCode,
  filename: string,
  identifier: ESTree.IdentifierReference
) {
  const definition = resolveVariable(sourceCode, identifier)?.defs[0];
  if (
    definition?.type !== "ImportBinding" ||
    definition.parent?.type !== "ImportDeclaration" ||
    definition.node.type !== "ImportSpecifier" ||
    definition.node.imported.type !== "Identifier"
  ) {
    return null;
  }
  const path = modulePath(filename, definition.parent.source.value);
  return path ? { name: definition.node.imported.name, path } : null;
}

/**
 * True when a helper from another file provably leaves these fields alone: its source was found and
 * names none of them. A helper that spreads something in, or cannot be found, is not proven.
 */
export function importedHelperLeavesAlone(
  sourceCode: SourceCode,
  filename: string,
  call: ESTree.CallExpression,
  fields: readonly string[]
) {
  if (call.callee.type !== "Identifier") {
    return false;
  }
  const source = importedFrom(sourceCode, filename, call.callee);
  const text = source ? functionText(source.path, source.name) : null;
  return Boolean(
    text &&
      !/\.\.\.(?!propertiesWhen)/.test(text) &&
      !fields.some((field) => new RegExp(`\\b${field}\\b`).test(text))
  );
}
