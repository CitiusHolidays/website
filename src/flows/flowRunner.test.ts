import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { drawnFlowFiles } from "../../scripts/run-flows";
import { runChild } from "../../test-helpers/runChild";

const ROOT = resolve(import.meta.dir, "../..");
const MINUTE_MS = 60_000;
const WALKS = "Every page in the menu";
const HOW_MANY = 19;

let folder = "";
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "citius-lost-worker-"));
});
afterAll(() => rmSync(folder, { force: true, recursive: true }));

/** Runs walks with workers that do `what` as soon as they hear a message of this kind. */
async function runWith(name: string, when: string, what: string, walks = WALKS) {
  const preload = join(folder, `${name}.ts`);
  writeFileSync(
    preload,
    `if (process.argv[1]?.endsWith("flow-worker.ts")) {
  process.on("message", (message) => { if (${when}) { ${what} } });
}
`
  );
  const { status, stderr, stdout } = await runChild(
    "bun",
    ["scripts/run-flows.ts", "--json", "--workers", "2", "--filter", walks],
    {
      cwd: ROOT,
      env: { ...process.env, BUN_OPTIONS: `--preload ${preload}` },
      timeoutMs: 2 * MINUTE_MS,
    }
  );
  const line =
    stdout
      .split("\n")
      .filter((one) => one.startsWith("{"))
      .at(-1) ?? "null";
  return { status, stderr, summary: JSON.parse(line) };
}

const NAMED =
  /^Every page in the menu .*: Worker \d \(process \d+\) ended with signal SIGKILL in the middle of this walk\.$/;
const KILLED = 'message.type === "run" && message.jobId === 3';

test(
  "a worker that is killed is named with its signal and its walk, and the others go on",
  async () => {
    const { status, stderr, summary } = await runWith(
      "killed",
      KILLED,
      'process.kill(process.pid, "SIGKILL");'
    );
    expect(summary).toMatchObject({ failed: 1, passed: HOW_MANY - 1, totalFlows: HOW_MANY });
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]).toMatch(NAMED);
    expect(stderr).toContain("ended with signal SIGKILL in the middle of");
    expect(status).toBe(1);
  },
  2 * MINUTE_MS
);

test(
  "a worker that ends before its first walk stops the run, also for who reads only the summary",
  async () => {
    const { status, summary } = await runWith(
      "early",
      'message.type === "init"',
      "process.exit(7);"
    );
    expect(summary.error).toContain("ended with exit code 7 while it had no walk in hand");
    expect(status).toBe(1);
  },
  2 * MINUTE_MS
);

/** Something is typed, and the page throws in a timer that no step of the walk waits for. */
const THROWS_LATE = `
  let owner = document.body;
  while (!Object.hasOwn(owner, "dispatchEvent")) owner = Object.getPrototypeOf(owner);
  const { dispatchEvent } = owner;
  owner.dispatchEvent = function (event) {
    if (event.type === "input") {
      owner.dispatchEvent = dispatchEvent;
      setTimeout(() => { throw new Error("The page broke late"); }, 400);
    }
    return dispatchEvent.call(this, event);
  };
`;
test(
  "a walk whose page throws after its last step is red",
  async () => {
    const walk = "Refused in workspace/officeCheckIn/OfficeSetupPanel.tsx";
    const { status, summary } = await runWith("late", 'message.type === "run"', THROWS_LATE, walk);
    expect(summary).toMatchObject({ failed: 1, passed: 0 });
    expect(summary.errors[0]).toContain("After its last step: The page broke late");
    expect(status).toBe(1);
  },
  2 * MINUTE_MS
);

test("the other browser draws the walks it can, and none that read the screen in this process", () => {
  expect(drawnFlowFiles().map((file) => basename(file))).toEqual([
    "jobCard.flow.tsx",
    "twoStaffOnePanel.flow.tsx",
  ]);
});
