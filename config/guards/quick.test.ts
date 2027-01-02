import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { copyStaged, guardTargets, moveListedRenames } from "./quick";

const ROOT = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

test("Checks the changed code files, and everything when a guard changed", () => {
  expect(guardTargets(["convex/a.ts", "docs/a.md", "citius-blog/a.ts", "src/b.jsx"])).toEqual([
    "convex/a.ts",
    "src/b.jsx",
  ]);
  expect(guardTargets(["docs/a.md"])).toEqual([]);
  expect(guardTargets(["tools/oxlint/citius/allowances.json"])).toEqual(["."]);
  expect(guardTargets(["oxlint.config.ts", "src/b.jsx"])).toEqual(["."]);
});

test("Git and the editor hook run the same script", () => {
  expect(read(".husky/pre-commit")).toContain("bun config/guards/quick.ts --staged");
  expect(read(".claude/hooks/react-doctor.mjs")).toContain('"config", "guards", "quick.ts"');
});

const LIST = "tools/oxlint/citius/allowances.json";
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { force: true, recursive: true });
  }
});

/** A small project of its own, with one listed file already committed. */
async function project() {
  const root = mkdtempSync(join(tmpdir(), "citius-quick-"));
  folders.push(root);
  const git = async (...args: string[]) => {
    const author = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
    const result = await runChild("git", [...author, ...args], { cwd: root });
    expect([args[0], result.status, result.stderr]).toEqual([args[0], 0, expect.any(String)]);
    return result.stdout;
  };
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  await git("init", "-q");
  write("convex/old.ts", "export const day = (at: number) => at;\n".repeat(5));
  write("public/logo.png", "picture");
  write("src/app/globals.css", "@theme { --color-brand-dark: #1a2c4e; }\n");
  write(
    LIST,
    `${JSON.stringify({ "utc-day": { "convex/old.ts": { count: 2, reason: "Old" } } }, null, 2)}\n`
  );
  await git("add", "-A");
  await git("commit", "-q", "-m", "start");
  return { git, root, write };
}

test(
  "Reads what is staged, not what else is in the folder",
  async () => {
    const { git, root, write } = await project();
    write("convex/new.ts", "staged\n");
    await git("add", "-A");
    write("convex/new.ts", "in the folder only\n");
    write("convex/unknown.ts", "never staged\n");
    const copy = copyStaged(root);
    folders.push(copy);
    expect(readFileSync(join(copy, "convex/new.ts"), "utf8")).toBe("staged\n");
    expect(() => readFileSync(join(copy, "convex/unknown.ts"))).toThrow();
    expect(() => readFileSync(join(copy, "public/logo.png"))).toThrow();
    // Without the theme no color is unknown, and that guard says nothing at a commit.
    expect(readFileSync(join(copy, "src/app/globals.css"), "utf8")).toContain("--color-brand-dark");
  },
  CHILD_TEST_TIMEOUT_MS
);

test(
  "A renamed file takes its entry along, in the commit and in the folder, with the same count",
  async () => {
    const { git, root } = await project();
    await git("mv", "convex/old.ts", "convex/renamed.ts");
    expect(moveListedRenames(root)).toBe(true);
    const entry = { "utc-day": { "convex/renamed.ts": { count: 2, reason: "Old" } } };
    expect(JSON.parse(await git("show", `:${LIST}`))).toEqual(entry);
    expect(JSON.parse(readFileSync(join(root, LIST), "utf8"))).toEqual(entry);
    expect(moveListedRenames(root)).toBe(false);
  },
  CHILD_TEST_TIMEOUT_MS
);

/** The hook that moves the entry, and the one that runs after the commit, in a project of its own. */
async function projectWithHooks() {
  const { git, root, write } = await project();
  const quick = JSON.stringify(resolve(ROOT, "config/guards/quick.ts"));
  const move = `import { moveListedRenames } from ${quick}; moveListedRenames(process.cwd());`;
  write(".git/hooks/pre-commit", `#!/bin/sh\n"${process.execPath}" -e '${move}'\n`);
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  const after = resolve(ROOT, ".husky/post-commit");
  if (existsSync(after)) {
    copyFileSync(after, join(root, ".git/hooks/post-commit"));
    chmodSync(join(root, ".git/hooks/post-commit"), 0o755);
  }
  return { git, root, write };
}
const RENAMED = `${JSON.stringify({ "utc-day": { "convex/renamed.ts": { count: 2, reason: "Old" } } }, null, 2)}\n`;

test(
  "A rename committed by its two names leaves nothing of the old list staged",
  async () => {
    const { git } = await projectWithHooks();
    await git("mv", "convex/old.ts", "convex/renamed.ts");
    await git("commit", "-q", "-m", "rename", "--", "convex/old.ts", "convex/renamed.ts");
    expect(await git("show", `HEAD:${LIST}`)).toBe(RENAMED);
    expect(await git("show", `:${LIST}`)).toBe(RENAMED);
    expect(await git("status", "--porcelain")).toBe("");
  },
  CHILD_TEST_TIMEOUT_MS
);

test(
  "A change to the list that was staged for a later commit stays staged",
  async () => {
    const { git, write } = await projectWithHooks();
    const later = '{ "utc-day": {} }\n';
    write(LIST, later);
    await git("add", LIST);
    write("convex/other.ts", "export const other = 1;\n");
    await git("add", "convex/other.ts");
    await git("commit", "-q", "-m", "other", "--", "convex/other.ts");
    expect(await git("show", `:${LIST}`)).toBe(later);
  },
  CHILD_TEST_TIMEOUT_MS
);

test(
  "A list put back on purpose stays, when a commit is amended and when no entry moved",
  async () => {
    const { git, write } = await projectWithHooks();
    const before = await git("show", `HEAD:${LIST}`);
    write("convex/other.ts", "export const other = 1;\n");
    write(LIST, '{ "utc-day": {} }\n');
    await git("add", "-A");
    await git("commit", "-q", "-m", "other");
    await git("checkout", "-q", "HEAD~1", "--", LIST);
    write("convex/other.ts", "export const other = 2;\n");
    await git("commit", "-q", "--amend", "-m", "other", "--", "convex/other.ts");
    expect(await git("show", `:${LIST}`)).toBe(before);
    write("convex/other.ts", "export const other = 3;\n");
    await git("commit", "-q", "-m", "third", "--", "convex/other.ts");
    expect(await git("show", `:${LIST}`)).toBe(before);
  },
  CHILD_TEST_TIMEOUT_MS
);

test(
  "A rename that is amended into a commit leaves a list put back alone",
  async () => {
    const { git, root, write } = await projectWithHooks();
    const before = await git("show", `HEAD:${LIST}`);
    write("convex/other.ts", "export const other = 1;\n");
    await git("add", "-A");
    await git("commit", "-q", "-m", "other");
    await git("mv", "convex/old.ts", "convex/renamed.ts");
    await git("commit", "-q", "--amend", "-m", "x", "--", "convex/old.ts", "convex/renamed.ts");
    expect(await git("show", `HEAD:${LIST}`)).toBe(RENAMED);
    expect(await git("show", `:${LIST}`)).toBe(before);
    expect(existsSync(join(root, ".git/citius-moved-list"))).toBe(false);
  },
  CHILD_TEST_TIMEOUT_MS
);
