import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { runReactDoctor } from "../../.claude/hooks/react-doctor.mjs";
import { formatCliHelp, parseCliArguments } from "../commands/cli";

/**
 * The quick checks on changed files, for every tool alike: git runs this before a commit, and
 * .claude/hooks/react-doctor.mjs runs it after an edit. Formatting stays with lint-staged.
 */
const ROOT = resolve(import.meta.dir, "../..");
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const OUTSIDE_OXLINT = /^(?:citius-blog|vendor|public)\//;
/** A change to a rule or to the reviewed list can move any file's result, so all of them run. */
const GUARD_SOURCE = /^(?:tools\/oxlint\/|oxlint\.config\.ts$)/;
/** The dependency scan asks the network, which a commit cannot wait for. `bun run doctor` does it. */
const DOCTOR_ON_STAGED = ["--staged", "--no-supply-chain"];
const QUICK_CLI = {
  command: "bun run guards:quick --",
  description: "Run the project's guards on the files that changed. Changes nothing.",
  options: [
    {
      description: "Check what is staged for a commit, with React Doctor",
      name: "staged",
      type: "boolean",
    },
  ],
} as const;

interface CheckResult {
  name: string;
  output: string;
  passed: boolean;
}

function gitPaths(args: readonly string[]) {
  const result = spawnSync("git", [...args, "-z"], { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.split("\0").filter(Boolean);
}

export function changedPaths(isStaged: boolean) {
  const kept = "--diff-filter=ACMR";
  return isStaged
    ? gitPaths(["diff", "--cached", "--name-only", kept])
    : [
        ...gitPaths(["diff", "HEAD", "--name-only", kept]),
        ...gitPaths(["ls-files", "--others", "--exclude-standard"]),
      ];
}

/** What to hand Oxlint: the changed code files, or everything when a guard itself changed. */
export function guardTargets(paths: readonly string[]) {
  return paths.some((path) => GUARD_SOURCE.test(path))
    ? ["."]
    : paths.filter((path) => CODE_FILE.test(path) && !OUTSIDE_OXLINT.test(path));
}

function run(name: string, args: readonly string[]) {
  const { promise, resolve: finish } = Promise.withResolvers<CheckResult>();
  const child = spawn(process.execPath, args, { cwd: ROOT });
  const output: string[] = [];
  child.stdout.on("data", (text) => output.push(String(text)));
  child.stderr.on("data", (text) => output.push(String(text)));
  child.on("error", (error) => finish({ name, output: error.message, passed: false }));
  child.on("close", (status) => finish({ name, output: output.join(""), passed: status === 0 }));
  return promise;
}

function doctorOnStaged(paths: readonly string[]): CheckResult | null {
  if (!paths.some((path) => CODE_FILE.test(path))) {
    return null;
  }
  const { kind, output, status } = runReactDoctor(ROOT, DOCTOR_ON_STAGED);
  return { name: "React Doctor", output, passed: kind === "ran" && status === 0 };
}

async function main(isStaged: boolean) {
  const paths = changedPaths(isStaged).filter((path) => existsSync(join(ROOT, path)));
  const targets = guardTargets(paths);
  const checks: Promise<CheckResult>[] = [];
  if (targets.length > 0) {
    checks.push(
      run("Guards and lint", [
        "node_modules/oxlint/bin/oxlint",
        "--config",
        "oxlint.config.ts",
        "--quiet",
        "--no-error-on-unmatched-pattern",
        ...targets,
      ])
    );
  }
  if (targets[0] === ".") {
    checks.push(run("Reviewed list", ["config/guards/ratchet.ts"]));
  }
  const doctor = isStaged ? doctorOnStaged(paths) : null;
  const results = [...(await Promise.all(checks)), ...(doctor ? [doctor] : [])];
  for (const { name, output } of results.filter(({ passed }) => !passed)) {
    console.error(`${name} found something to fix before this goes on:\n${output.trim()}\n`);
  }
  if (results.some(({ passed }) => !passed)) {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  const parsed = parseCliArguments(process.argv.slice(2), QUICK_CLI);
  if (parsed.help) {
    console.log(formatCliHelp(QUICK_CLI));
  } else {
    await main(parsed.values.staged === true);
  }
}
