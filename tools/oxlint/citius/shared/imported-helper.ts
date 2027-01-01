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

/** The closing line of a function. `}: {` between its parameters is not one. */
const FUNCTION_END = /\n\}[;)]*(?=\r?\n|$)/;

/** Where a function is written and its source, following one file that only passes exports along. */
function definitionOf(path: string, name: string, depth = 0): { path: string; text: string } | null {
  const text = readModule(path);
  const start = text.search(new RegExp(`(?:function|const) ${name}\\b`));
  if (start >= 0) {
    const rest = text.slice(start);
    const end = rest.search(FUNCTION_END);
    return { path, text: end < 0 ? rest : rest.slice(0, end) };
  }
  if (depth > 1) {
    return null;
  }
  for (const [, names, source] of text.matchAll(/(?:export|import) \{([^}]*)\} from "([^"]+)"/g)) {
    if (new RegExp(`\\b${name}\\b`).test(names)) {
      const next = modulePath(path, source);
      return next ? definitionOf(next, name, depth + 1) : null;
    }
  }
  return null;
}

/** The source of an exported function. */
export const functionText = (path: string, name: string) => definitionOf(path, name)?.text ?? null;

const KIND = /^(?:internal)?(?:action|mutation|query)$/i;
/** What a helper answers with: `return mutation({`, `=> mutation({`, `= customMutation(mutation,`. */
const HANDS_ON = /(?:\breturn|=>|=\s*\w+\()\s*(\w+)\s*[(,]/g;

/** The kind a helper hands its definition on to, or null when it makes no Convex function. */
function wrappedKind(path: string, name: string, depth = 0): string | null {
  const found = depth > 3 ? null : definitionOf(path, name);
  for (const [, inner] of found?.text.matchAll(HANDS_ON) ?? []) {
    const alias = new RegExp(`(\\w+) as ${inner}\\b`).exec(readModule(found?.path ?? path))?.[1];
    const made = alias ?? inner;
    const kind = KIND.test(made) ? made : inner !== name && wrappedKind(found?.path ?? path, inner, depth + 1);
    if (kind) {
      return kind;
    }
  }
  return null;
}

/**
 * Which Convex function a call registers: `mutation`, `internalQuery` and so on, by its own name or
 * through a helper of ours that hands the definition on, such as `seenMutation({ ... })`.
 */
export function registeredKind(
  sourceCode: SourceCode,
  filename: string,
  call: ESTree.CallExpression
): string | null {
  const { callee } = call;
  if (callee.type !== "Identifier") {
    return null;
  }
  if (KIND.test(callee.name)) {
    return callee.name;
  }
  const [definition] = call.arguments;
  if (definition?.type !== "ObjectExpression") {
    return null;
  }
  const source = importedFrom(sourceCode, filename, callee);
  return wrappedKind(source?.path ?? filename, source?.name ?? callee.name);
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
