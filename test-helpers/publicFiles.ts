import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Glob, Transpiler } from "bun";

const SRC = join(import.meta.dir, "../src");
const ENDS = ["", ".tsx", ".ts", ".jsx", ".js", "/index.tsx", "/index.ts", "/index.js"];
const CODE = /\.[jt]sx?$/;
const NOT_PUBLIC = /\.test\.|^app\/(?:portal|api)\//;
const transpiler = new Transpiler({ loader: "tsx" });

function fileOf(name: string, from: string) {
  const base = name.startsWith("@/") ? join(SRC, name.slice(2)) : join(dirname(from), name);
  return name.startsWith("@/") || name.startsWith(".")
    ? ENDS.map((end) => `${base}${end}`).find(
        (file) => CODE.test(file) && existsSync(file) && statSync(file).isFile()
      )
    : undefined;
}

/** Every source file that a page outside the Staff Workspace can load, by its path in `src`. */
export function publicFiles() {
  const waiting = [...new Glob("app/**/*.{js,jsx,ts,tsx}").scanSync(SRC)]
    .filter((file) => !NOT_PUBLIC.test(file))
    .map((file) => join(SRC, file));
  const sources = new Map<string, string>();
  for (let file = waiting.pop(); file; file = waiting.pop()) {
    const path = relative(SRC, file);
    if (!sources.has(path)) {
      const source = readFileSync(file, "utf8");
      sources.set(path, source);
      for (const { path: name } of transpiler.scanImports(source)) {
        const next = fileOf(name, file);
        if (next) {
          waiting.push(next);
        }
      }
    }
  }
  return sources;
}
