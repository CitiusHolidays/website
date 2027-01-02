import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runReactDoctor } from "../../.claude/hooks/react-doctor.mjs";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { type AllowanceList, followRenames, listText, renamedFiles } from "./ratchet";

/**
 * The quick checks on changed files, for every tool alike: git runs this before a commit, and
 * .claude/hooks/react-doctor.mjs runs it after an edit. Formatting stays with lint-staged. A commit
 * is judged by what is staged, never by what else is in the folder.
 */
const ROOT = resolve(import.meta.dir, "../..");
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const OUTSIDE_OXLINT = /^(?:citius-blog|vendor|public)\//;
/** A change to a rule or to the reviewed list can move any file's result, so all of them run. */
const GUARD_SOURCE = /^(?:tools\/oxlint\/|oxlint\.config\.ts$)/;
const LIST = "tools/oxlint/citius/allowances.json";
/** Says to .husky/post-commit what was moved: the commit before, the old list and the new one. */
const MOVED_NOTE = "citius-moved-list";
/** What the guards read: code, the settings beside it and the theme's colors. Pictures and pages stay out. */
const READ_BY_GUARDS = /\.(?:[cm]?[jt]s|[jt]sx|jsonc?|css)$|(?:^|\/)\.gitignore$/;
/** The dependency scan asks the network, which a commit cannot wait for. `bun run doctor` does it. */
const DOCTOR_ON_STAGED = ["--staged", "--no-supply-chain"];
const QUICK_CLI = {
  command: "bun run guards:quick --",
  description:
    "Run the project's guards on the files that changed. At a commit, a renamed file keeps its place in the reviewed list.",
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

function git(root: string, args: readonly string[], input?: string) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr}`);
  }
  return result.stdout;
}

/** The staged files the guards read, in a folder of their own. */
export function copyStaged(root: string) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "citius-staged-")));
  const names = git(root, ["ls-files", "-z"])
    .split("\0")
    .filter((path) => READ_BY_GUARDS.test(path));
  git(root, ["checkout-index", "-z", "--stdin", `--prefix=${folder}/`], names.join("\0"));
  if (existsSync(join(root, "node_modules"))) {
    symlinkSync(join(root, "node_modules"), join(folder, "node_modules"), "dir");
  }
  return folder;
}

/**
 * A file that is renamed in this commit takes its entry in the reviewed list along, in the commit
 * and in the folder. Only the name changes, so no count can go up.
 */
export function moveListedRenames(root: string) {
  const note = resolve(root, git(root, ["rev-parse", "--git-path", MOVED_NOTE]).trim());
  rmSync(note, { force: true });
  const renames = renamedFiles(root, true);
  const moved = (text: string) => {
    const list: AllowanceList = JSON.parse(text);
    const isListed = Object.values(list).some((files) =>
      Object.keys(files).some((path) => renames.has(path))
    );
    return isListed ? listText(followRenames(list, renames)) : null;
  };
  if (renames.size === 0) {
    return false;
  }
  const staged = moved(git(root, ["show", `:${LIST}`]));
  if (staged) {
    const id = git(root, ["hash-object", "-w", "--stdin"], staged).trim();
    const old = git(root, ["rev-parse", `:${LIST}`]).trim();
    git(root, ["update-index", "--cacheinfo", `100644,${id},${LIST}`]);
    writeFileSync(note, `${git(root, ["rev-parse", "HEAD"]).trim()} ${old} ${id}\n`);
  }
  const inFolder = moved(readFileSync(join(root, LIST), "utf8"));
  if (inFolder) {
    writeFileSync(join(root, LIST), inFolder);
  }
  return staged !== null;
}

function run(name: string, args: readonly string[], cwd: string) {
  const { promise, resolve: finish } = Promise.withResolvers<CheckResult>();
  const child = spawn(process.execPath, args, { cwd });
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

/** Runs the guards on some files of a folder: this one, or the copy of what is staged. */
async function guard(targets: readonly string[], cwd: string) {
  const checks = [
    run(
      "Guards and lint",
      [
        "node_modules/oxlint/bin/oxlint",
        "--config",
        "oxlint.config.ts",
        "--quiet",
        "--no-error-on-unmatched-pattern",
        ...targets,
      ],
      cwd
    ),
  ];
  if (targets[0] === ".") {
    checks.push(run("Reviewed list", ["config/guards/ratchet.ts"], cwd));
  }
  return await Promise.all(checks);
}

async function guardStaged(targets: readonly string[]) {
  const folder = copyStaged(ROOT);
  try {
    return await guard(targets, folder);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

async function main(isStaged: boolean) {
  if (isStaged && moveListedRenames(ROOT)) {
    console.log(`Moved the entry of a renamed file in ${LIST}.`);
  }
  const paths = changedPaths(isStaged).filter((path) => isStaged || existsSync(join(ROOT, path)));
  const targets = guardTargets(paths);
  const results: CheckResult[] = [];
  if (targets.length > 0) {
    results.push(...(isStaged ? await guardStaged(targets) : await guard(targets, ROOT)));
  }
  const doctor = isStaged ? doctorOnStaged(paths) : null;
  results.push(...(doctor ? [doctor] : []));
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
