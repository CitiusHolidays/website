import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { formatCliHelp, parseCliArguments } from "../commands/cli";

/**
 * The old code the guards let stand (tools/oxlint/citius/allowances.json): a count and a reason per
 * file. This compares the list with every hit there is today. The list only goes down.
 */
export interface Allowance {
  count: number;
  reason: string;
}
export interface AllowanceList {
  [guard: string]: Record<string, Allowance>;
}
export interface HitCounts {
  [guard: string]: Record<string, number>;
}

interface OxlintDiagnostic {
  code?: string;
  filename: string;
  message: string;
}

const ROOT = resolve(import.meta.dir, "../..");
const LIST_PATH = join(ROOT, "tools/oxlint/citius/allowances.json");
const OXLINT = join(ROOT, "node_modules/oxlint/bin/oxlint");
/** Every guard's message ends with its page and its name. */
const GUARD_NAME = /See docs\/agents\/guards\.md, `([a-z-]+)`\.$/;
const RATCHET_CLI = {
  command: "bun run guards --",
  description:
    "Compare every guard hit in the product with the reviewed list, which only goes down.",
  options: [
    {
      description:
        "Lower the list to today's counts and follow renamed files. It never raises a count.",
      name: "write",
      type: "boolean",
    },
  ],
} as const;

/** The hits in one Oxlint report. A plugin that crashed must not read as a file without hits. */
export function countHits(diagnostics: readonly OxlintDiagnostic[]): HitCounts {
  const counts: HitCounts = {};
  for (const { code, filename, message } of diagnostics) {
    const guard = GUARD_NAME.exec(message)?.[1];
    if (guard) {
      const path = relative(ROOT, resolve(ROOT, filename));
      counts[guard] ??= {};
      counts[guard][path] = (counts[guard][path] ?? 0) + 1;
    } else if (!code || code.startsWith("citius(")) {
      throw new Error(`A guard could not read ${filename}:\n${message}`);
    }
  }
  return counts;
}

export function compareWithList(list: AllowanceList, counts: HitCounts) {
  const raised: string[] = [];
  const lowered: string[] = [];
  for (const guard of new Set([...Object.keys(list), ...Object.keys(counts)])) {
    for (const path of new Set([
      ...Object.keys(list[guard] ?? {}),
      ...Object.keys(counts[guard] ?? {}),
    ])) {
      const allowed = list[guard]?.[path]?.count ?? 0;
      const found = counts[guard]?.[path] ?? 0;
      const line = `${guard} ${path}: ${found} found, ${allowed} listed`;
      if (found > allowed) {
        raised.push(line);
      } else if (found < allowed) {
        lowered.push(line);
      }
    }
  }
  return { lowered, raised };
}

/** The list with every count brought down to what is there, and empty entries gone. */
export function lowerList(list: AllowanceList, counts: HitCounts): AllowanceList {
  const next: AllowanceList = {};
  for (const [guard, files] of Object.entries(list)) {
    const kept = Object.entries(files)
      .map(([path, { count, reason }]) => {
        const found = Math.min(count, counts[guard]?.[path] ?? 0);
        return [path, { count: found, reason }] as const;
      })
      .filter(([, { count }]) => count > 0);
    if (kept.length > 0) {
      next[guard] = Object.fromEntries(kept);
    }
  }
  return next;
}

/** The list with each entry of a renamed file under its new name. Counts and reasons stay. */
export function followRenames(
  list: AllowanceList,
  renames: ReadonlyMap<string, string>
): AllowanceList {
  return Object.fromEntries(
    Object.entries(list).map(([guard, files]) => [
      guard,
      Object.fromEntries(
        Object.entries(files)
          .map(([path, entry]) => [renames.get(path) ?? path, entry] as const)
          .sort(([left], [right]) => left.localeCompare(right))
      ),
    ])
  );
}

export const listText = (list: AllowanceList) => `${JSON.stringify(list, null, 2)}\n`;

/** Files renamed since the last commit: `git diff --name-status -z` says R, the old, the new. */
export function renamedFiles(root: string, isStaged: boolean) {
  const args = ["diff", isStaged ? "--cached" : "HEAD", "--name-status", "-z", "-M"];
  const result = spawnSync("git", [...args, "--diff-filter=R"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git could not list the renamed files: ${result.stderr}`);
  }
  const parts = result.stdout.split("\0").filter(Boolean);
  const renames = new Map<string, string>();
  for (let place = 0; place + 2 < parts.length; place += 3) {
    renames.set(parts[place + 1], parts[place + 2]);
  }
  return renames;
}

export function readList(): AllowanceList {
  return JSON.parse(readFileSync(LIST_PATH, "utf8"));
}

function readReport(report: string, errors: string): OxlintDiagnostic[] {
  try {
    const { diagnostics } = JSON.parse(report);
    if (Array.isArray(diagnostics)) {
      return diagnostics;
    }
  } catch (error) {
    throw new Error(`Oxlint gave no report.\n${errors}${report}`, { cause: error });
  }
  throw new Error("Oxlint's report has no list of diagnostics");
}

export function findHits(paths: readonly string[] = ["convex", "src"]): HitCounts {
  const result = spawnSync(
    process.execPath,
    [OXLINT, "--config", "oxlint.config.ts", "--format", "json", ...paths],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, CITIUS_GUARDS: "all" },
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  if (result.error) {
    throw new Error("Oxlint did not start", { cause: result.error });
  }
  return countHits(readReport(result.stdout, result.stderr));
}

function main(write: boolean) {
  const list = write ? followRenames(readList(), renamedFiles(ROOT, false)) : readList();
  const counts = findHits();
  const { lowered, raised } = compareWithList(list, counts);
  const missing = Object.values(list)
    .flatMap((files) => Object.entries(files))
    .filter(([path, { reason }]) => !(reason.trim() && existsSync(join(ROOT, path))))
    .map(([path]) => path);
  if (raised.length > 0) {
    console.error(
      `New hits. Fix the code as the guard's message says; run \`bun run lint\` to see each line.\n  ${raised.join("\n  ")}`
    );
  }
  if (missing.length > 0 && !write) {
    console.error(
      `Listed without a reason, or for a file that is gone:\n  ${missing.join("\n  ")}`
    );
  }
  if (write) {
    writeFileSync(LIST_PATH, listText(lowerList(list, counts)));
    console.log(`Lowered ${lowered.length} entries.`);
  } else if (lowered.length > 0) {
    console.error(
      `Fewer hits than listed, which is good. Run \`bun run guards -- --write\` to keep it so.\n  ${lowered.join("\n  ")}`
    );
  }
  if (raised.length > 0 || (!write && lowered.length + missing.length > 0)) {
    process.exitCode = 1;
    return;
  }
  const total = Object.values(counts).flatMap((files) => Object.values(files));
  console.log(`Guards passed. ${total.reduce((sum, count) => sum + count, 0)} listed old hits.`);
}

if (import.meta.main) {
  const parsed = parseCliArguments(process.argv.slice(2), RATCHET_CLI);
  if (parsed.help) {
    console.log(formatCliHelp(RATCHET_CLI));
  } else {
    main(parsed.values.write === true);
  }
}
