import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { formatCliHelp, parseCliArguments } from "../commands/cli";

/**
 * Type checks one project. On a laptop bloody-tsc goes first: TypeScript 7.1.2 rewritten in Blood, for less than half the
 * processor time. TypeScript itself keeps the last word. It runs whenever bloody-tsc finds an error or cannot
 * run, and always in CI.
 */

const VERSION = "0.2.3";
const RELEASES = "https://github.com/smolcars/bloody-tsc/releases/download";
const DOWNLOAD_LIMIT_MS = 60_000;

interface Build {
  name: string;
  sha256: string;
}

/** The maker's builds, with the hashes published beside them. */
const BUILDS = new Map<string, Build>([
  [
    "darwin-arm64",
    {
      name: `bloody-tsc-v${VERSION}-macos-arm64`,
      sha256: "31908c5b3928cc8124c5f99a10b40cc247d2ae6756759a1902a0b66113b13282",
    },
  ],
  [
    "linux-x64",
    {
      name: `bloody-tsc-v${VERSION}-linux-x64`,
      sha256: "a2671a7d5d5eacf0e59c90a41b1571011a89c24a4ef5bbb7db95694b2e7c45dc",
    },
  ],
]);

const CLI = {
  command: "bun config/release/typecheck.ts --",
  description: "Type check one TypeScript project.",
  options: [
    { description: "Path of the project's tsconfig.json", name: "project", type: "string" },
    { description: "Use only TypeScript itself, as CI does", name: "official", type: "boolean" },
  ],
} as const;

/** The program, downloaded once and kept by its hash; null when this computer has no build or no network. */
export async function findBloodyTsc({
  build = BUILDS.get(`${process.platform}-${process.arch}`),
  cache = join(homedir(), ".cache", "citius-tools"),
  releases = RELEASES,
}: {
  build?: Build;
  cache?: string;
  releases?: string;
} = {}) {
  if (!build) {
    return null;
  }
  const kept = join(cache, `bloody-tsc-${build.sha256.slice(0, 16)}`);
  const program = join(kept, build.name, "bloody-tsc");
  if (existsSync(program)) {
    return program;
  }
  mkdirSync(cache, { recursive: true });
  const folder = mkdtempSync(join(cache, "download-"));
  try {
    const response = await fetch(`${releases}/v${VERSION}/${build.name}.tar.gz`, {
      signal: AbortSignal.timeout(DOWNLOAD_LIMIT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const archive = new Uint8Array(await response.arrayBuffer());
    if (createHash("sha256").update(archive).digest("hex") !== build.sha256) {
      console.warn("The downloaded bloody-tsc is not the pinned one. It was not used.");
      return null;
    }
    const path = join(folder, "archive.tar.gz");
    writeFileSync(path, archive);
    if (spawnSync("tar", ["-xzf", path, "-C", folder]).status !== 0) {
      return null;
    }
    rmSync(path);
    // Another check may have finished the same download first. Its copy is as good.
    if (!existsSync(kept)) {
      renameSync(folder, kept);
    }
    return existsSync(program) ? program : null;
  } catch {
    return null;
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

/** True only when the quick check ran to its end and found nothing. */
export function passesQuickly(program: string, project: string, root: string) {
  const { status } = spawnSync(
    program,
    ["--noEmit", "--incremental", "false", "--project", project],
    { cwd: root, stdio: ["inherit", "ignore", "ignore"] }
  );
  return status === 0;
}

if (import.meta.main) {
  try {
    const parsed = parseCliArguments(process.argv.slice(2), CLI);
    if (parsed.help) {
      console.log(formatCliHelp(CLI));
    } else {
      const root = resolve(import.meta.dir, "../..");
      const project = String(parsed.values.project ?? "tsconfig.json");
      const program =
        parsed.values.official || process.env.CI
          ? null
          : (process.env.CITIUS_BLOODY_TSC ?? (await findBloodyTsc()));
      if (program && passesQuickly(program, project, root)) {
        console.log(`No type errors in ${project} (bloody-tsc ${VERSION}).`);
      } else {
        const compiler = join(root, "node_modules/@typescript/native/bin/tsc");
        const { status } = spawnSync("bun", [compiler, "--noEmit", "--project", project], {
          cwd: root,
          stdio: "inherit",
        });
        process.exitCode = status ?? 1;
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Type check failed");
    process.exitCode = 1;
  }
}
