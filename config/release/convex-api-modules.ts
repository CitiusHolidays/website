import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  importPath,
  moduleIdentifier,
} from "../../node_modules/convex/src/cli/codegen_templates/api";
import { compareModulePaths } from "../../node_modules/convex/src/cli/codegen_templates/common";
import { formatCliHelp, parseCliArguments } from "../commands/cli";

/**
 * The list of modules in convex/_generated/api.d.ts, kept in step with the files on disk without a
 * deployment. `convex codegen` writes the same lines, but asks a deployment for the rest of the file.
 */

const API_FILE = resolve("convex/_generated/api.d.ts");
const IMPORT_LINE = /^import type \* as \w+ from "\.\.\/(.+)\.js";$/;
const LISTED_LINE = /^ {2}"?([\w/-]+)"?: typeof \w+;$/;
const PLAIN_KEY = /^\w+$/;

const MODULE_FILE = /^[^.#][^.\s]*\.(?:[jt]sx?)$/;
const SCHEMA_FILE = /^schema\.[jt]s$/;
const MODULE_WORDS = /^\s{0,100}(?:import|export)/m;

/**
 * The files a push takes as modules, by the rule of `entryPoints` in Convex's bundler, which cannot
 * be loaded outside its own command. A folder with its own convex.config.ts is another component.
 */
export function convexModuleFiles(root: string, folder = ""): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const isApart = path === "_generated" || existsSync(join(root, path, "convex.config.ts"));
      return isApart ? [] : convexModuleFiles(root, path);
    }
    const isModule =
      MODULE_FILE.test(entry.name) &&
      !SCHEMA_FILE.test(entry.name) &&
      MODULE_WORDS.test(readFileSync(join(root, path), "utf8"));
    return isModule ? [path] : [];
  });
}

const convexModules = (root = resolve("convex")) =>
  convexModuleFiles(root).sort(compareModulePaths).map(importPath);

/** What the file names that is gone, and what is there that it does not name. */
export function compareApiModules(source: string, modules: readonly string[]) {
  const lines = source.split("\n");
  const named = (pattern: RegExp) =>
    new Set(lines.flatMap((line) => pattern.exec(line)?.[1] ?? []));
  const imported = named(IMPORT_LINE);
  const listed = named(LISTED_LINE);
  const existing = new Set(modules);
  return {
    leftOver: [...new Set([...imported, ...listed])].filter((name) => !existing.has(name)),
    missing: modules.filter((name) => !(imported.has(name) && listed.has(name))),
  };
}

/** The file with exactly these modules; all else in it stays as it was. */
export function writeApiModules(source: string, modules: readonly string[]) {
  const replaceLines = (lines: string[], pattern: RegExp, next: string[]) => {
    const first = lines.findIndex((line) => pattern.test(line));
    const rest = lines.filter((line) => !pattern.test(line));
    if (first < 0) {
      throw new Error("convex/_generated/api.d.ts names no modules in the way this tool knows");
    }
    return rest.toSpliced(first, 0, ...next);
  };
  const imports = modules.map(
    (name) => `import type * as ${moduleIdentifier(name)} from "../${name}.js";`
  );
  const entries = modules.map(
    (name) =>
      `  ${PLAIN_KEY.test(name) ? name : JSON.stringify(name)}: typeof ${moduleIdentifier(name)};`
  );
  const withImports = replaceLines(source.split("\n"), IMPORT_LINE, imports);
  return replaceLines(withImports, LISTED_LINE, entries).join("\n");
}

export function checkApiModules() {
  return compareApiModules(readFileSync(API_FILE, "utf8"), convexModules());
}

const CLI = {
  command: "bun run convex:api-modules --",
  description:
    "Name the Convex modules that convex/_generated/api.d.ts lacks or still has. Reads files only.",
  options: [{ description: "Put the file right", name: "write", type: "boolean" }],
} as const;

function main() {
  const { help, values } = parseCliArguments(process.argv.slice(2), CLI);
  if (help) {
    console.log(formatCliHelp(CLI));
    return;
  }
  if (values.write) {
    writeFileSync(API_FILE, writeApiModules(readFileSync(API_FILE, "utf8"), convexModules()));
  }
  const { leftOver, missing } = checkApiModules();
  for (const name of missing) {
    console.error(`Missing from convex/_generated/api.d.ts: ${name}`);
  }
  for (const name of leftOver) {
    console.error(`Left over in convex/_generated/api.d.ts: ${name}`);
  }
  if (missing.length + leftOver.length > 0) {
    console.error(`Run ${CLI.command} --write`);
    process.exitCode = 1;
  } else {
    console.log("convex/_generated/api.d.ts names every Convex module.");
  }
}

if (import.meta.main) {
  main();
}
