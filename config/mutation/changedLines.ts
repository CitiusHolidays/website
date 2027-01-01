import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const REPOSITORY = join(import.meta.dirname, "../..");
const PRODUCT = /^(?:convex|src)\/.*\.[jt]sx?$/;
export const NOT_PRODUCT =
  /\.(?:test|fixture|integration|d)\.|\.setup\.|_generated|e2eDeploymentIdentity|^src\/flows\//;
const TEST = /\.test\.[jt]sx?$|\.convex\.integration\.ts$/;
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;

export type ChangedLines = Map<string, ReadonlySet<number>>;

function git(...args: string[]) {
  const { error, status, stderr, stdout } = spawnSync("git", args, {
    cwd: REPOSITORY,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (error || status !== 0) {
    throw new Error(`git ${args[0]} failed: ${error?.message ?? stderr.trim()}`);
  }
  return stdout;
}

const span = (first: number, length: number) =>
  new Set(Array.from({ length }, (_, index) => first + index));

/** The lines each product file gained, from a diff without context. */
export function linesInDiff(diff: string): ChangedLines {
  const changed: ChangedLines = new Map();
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.startsWith("+++ b/") ? line.slice("+++ b/".length) : "";
    }
    const [, first, length = "1"] = HUNK.exec(line) ?? [];
    if (first && PRODUCT.test(file) && !NOT_PRODUCT.test(file) && length !== "0") {
      const lines = span(Number(first), Number(length));
      changed.set(file, new Set([...(changed.get(file) ?? []), ...lines]));
    }
  }
  return changed;
}

/** The tests this checkout changed or added since it left `since`. */
export function changedTests(since: string) {
  const start = git("merge-base", since, "HEAD").trim();
  return [
    ...git("diff", "--name-only", "--diff-filter=d", start).split("\n"),
    ...git("ls-files", "--others", "--exclude-standard").split("\n"),
  ].filter((file) => PRODUCT.test(file) && TEST.test(file));
}

/** What this checkout changed since it left `since`, committed or not, new files too. */
export function changedLines(since: string): ChangedLines {
  const start = git("merge-base", since, "HEAD").trim();
  const changed = linesInDiff(git("diff", "--unified=0", "--no-color", "--no-ext-diff", start));
  for (const file of git("ls-files", "--others", "--exclude-standard").split("\n")) {
    if (PRODUCT.test(file) && !NOT_PRODUCT.test(file)) {
      const { length } = readFileSync(join(REPOSITORY, file), "utf8").split("\n");
      changed.set(file, span(1, length));
    }
  }
  return changed;
}
