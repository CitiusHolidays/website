import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { NOT_PRODUCT, REPOSITORY } from "./changedLines";

/** Which tests are worth trying for a changed file: the ones nearest to it, nearest first. */
const SOURCE = /\.[jt]sx?$/;
const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+|require\(\s*)["']([^"']+)["']/g;
const ENDINGS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"];
export const CONVEX_TEST = /\.convex\.integration\.ts$/;
const BUN_TEST = /\.test\.[jt]sx?$/;
/** Next and Convex load these themselves, so no import shows it. */
const ALWAYS_PRODUCT = /^(?:convex|src\/app)\//;
const EXTENSION = /\.[jt]sx?$/;

interface Source {
  file: string;
  imports: string[];
  text: string;
}

export interface NearbyTests {
  bun: string[];
  convex: string[];
}

const files = (folder: string) =>
  readdirSync(join(REPOSITORY, folder), { encoding: "utf8", recursive: true })
    .map((file) => `${folder}/${file}`)
    .filter((file) => SOURCE.test(file) && !file.includes("_generated"));

function resolveImport(from: string, name: string) {
  const base = name.startsWith(".")
    ? join(dirname(from), name)
    : name.replace("@convex/", "convex/").replace("@/", "src/");
  if (
    !(base.startsWith("src/") || base.startsWith("convex/") || base.startsWith("test-helpers/"))
  ) {
    return;
  }
  const plain = base.replace(EXTENSION, "");
  return [
    ...ENDINGS.map((ending) => base + ending),
    ...ENDINGS.map((ending) => plain + ending),
  ].find((path) => SOURCE.test(path) && existsSync(join(REPOSITORY, path)));
}

function readSources(): Map<string, Source> {
  return new Map(
    ["convex", "src", "test-helpers"].flatMap(files).map((file) => {
      const text = readFileSync(join(REPOSITORY, file), "utf8");
      const imports = [...text.matchAll(IMPORT)].flatMap(
        ([, name]) => (name && resolveImport(file, name)) || []
      );
      return [file, { file, imports, text }];
    })
  );
}

/** How a Convex test names a module of the server: `api.crm.leave.`, `internal.crm.leave.`. */
function calledAs(file: string) {
  return file.startsWith("convex/")
    ? `.${relative("convex", file).replace(EXTENSION, "").replaceAll("/", ".")}.`
    : null;
}

export function findNearbyTests(limit: number) {
  const sources = readSources();
  const importedBy = new Map<string, string[]>();
  for (const { file, imports } of sources.values()) {
    for (const name of new Set(imports)) {
      importedBy.set(name, [...(importedBy.get(name) ?? []), file]);
    }
  }
  const convexTests = [...sources.values()].filter(({ file }) => CONVEX_TEST.test(file));

  /** A file that only tests import is a tool of theirs: a fault in it says nothing of the product. */
  const servesTests = (file: string, asked = new Set<string>()): boolean => {
    const users = importedBy.get(file) ?? [];
    return (
      !ALWAYS_PRODUCT.test(file) &&
      users.length > 0 &&
      users.every(
        (user) =>
          NOT_PRODUCT.test(user) ||
          user.startsWith("test-helpers/") ||
          (!asked.has(user) && servesTests(user, new Set([...asked, file])))
      )
    );
  };

  return (changed: string): NearbyTests | null => {
    if (servesTests(changed)) {
      return null;
    }
    const seen = new Set([changed]);
    const found: NearbyTests = { bun: [], convex: [] };
    let ring = [changed];
    while (ring.length > 0 && (found.bun.length < limit || found.convex.length < limit)) {
      const calls = ring.map(calledAs).filter((name) => name !== null);
      const mentions = ({ text }: Source) =>
        calls.reduce((sum, name) => sum + text.split(name).length - 1, 0) / text.length;
      const callers = convexTests
        .filter((source) => !seen.has(source.file) && mentions(source) > 0)
        .toSorted((one, other) => mentions(other) - mentions(one))
        .map(({ file }) => file);
      const next = [...callers, ...ring.flatMap((file) => importedBy.get(file) ?? [])];
      ring = [...new Set(next)].filter((file) => !seen.has(file));
      for (const file of ring) {
        seen.add(file);
      }
      found.bun.push(...ring.filter((file) => BUN_TEST.test(file)));
      found.convex.push(...ring.filter((file) => CONVEX_TEST.test(file)));
    }
    return { bun: found.bun.slice(0, limit), convex: found.convex.slice(0, limit) };
  };
}
