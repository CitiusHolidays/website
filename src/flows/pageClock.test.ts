import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runChild } from "../../test-helpers/runChild";

const ROOT = resolve(import.meta.dir, "../..");
const MINUTE_MS = 60_000;

/** Whatever asks the computer for the time or sleeps. A walk asks `pageClock.ts` instead. */
const BY_THE_WALL =
  /\b(?:performance\s*\.\s*(?:now|timeOrigin)|process\s*\.\s*(?:hrtime|uptime)|(?:Bun\s*\.\s*)?sleep(?:Sync)?\s*\(|set(?:Timeout|Interval|Immediate)\b|requestAnimationFrame|node:timers|waitFor\b|real(?:Now|After|Every|Sleep)\b|browser\/clock")/g;
const CODE_FILE = /\.tsx?$/;
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
/** How often a file may, and what for. Everything in `browser/` belongs to the clocks themselves. */
const MAY = new Map<string, number>(
  Object.entries({
    // What the happy-dom page lacks, and its timers.
    "browserGaps.ts": 6,
    // The turn in which calls to the database are answered together, and two timers of the page itself.
    "flowBackend.ts": 3,
    // A browser of its own, in another process.
    "flowBloodBrowser.ts": 10,
    "flowBrowserClient.tsx": 1,
    // `settled` of the office walks counts the work done, and has its own test.
    "flowPage.tsx": 6,
    // The one rule.
    "pageClock.ts": Number.POSITIVE_INFINITY,
  })
);

const wallReads = (code: string) => code.replaceAll(COMMENTS, "").match(BY_THE_WALL) ?? [];

test("no walk waits by the computer's clock: see pageClock.ts", () => {
  const files = readdirSync(import.meta.dir).filter(
    (name) => CODE_FILE.test(name) && !name.includes(".test.")
  );
  const found = Object.fromEntries(
    files
      .map((name) => [name, wallReads(readFileSync(join(import.meta.dir, name), "utf8"))] as const)
      .filter(([name, reads]) => reads.length > (MAY.get(name) ?? 0))
  );
  expect(files.length).toBeGreaterThan(40);
  expect(found).toEqual({});
});

test("a wait by the clock is seen however it is written", () => {
  for (const code of [
    "const end = performance.now() + 4000;",
    "await new Promise((resolve) => setTimeout(resolve, 20));",
    "await Bun.sleep(50);",
    'import { realAfter } from "./browser/clock";',
    "await vi.waitFor(() => look());",
  ]) {
    expect(wallReads(code).length, code).toBeGreaterThan(0);
  }
  expect(wallReads("// setTimeout would be wrong here\nawait settle();")).toEqual([]);
});

/** Each read the clock once, and was red or wrongly answered on a busy computer. */
const WERE_RED = [
  "each change for several people",
  "from a person to the rooms",
  "the other panels of Operations",
];
for (const name of WERE_RED) {
  test(
    `a computer that answers late changes nothing: ${name}`,
    async () => {
      const { status, stderr, stdout } = await runChild(
        "bun",
        ["scripts/run-flows.ts", "--slow", "--workers", "1", "--filter", name],
        { cwd: ROOT, env: { ...process.env, ACCEPT_BACKEND_RECORDS: "" }, timeoutMs: 3 * MINUTE_MS }
      );
      expect(stdout, stderr).toContain("1/1 flows passed");
      expect(status).toBe(0);
    },
    3 * MINUTE_MS
  );
}

const LISTENS = "Its page has gone and still listens on the window, for the next walk: ";
/** A save that was never answered keeps asking before the window closes, and every walk has one window. */
const LEFT_OVER = `
  const { installHappyDom } = await import("./src/flows/browserGaps");
  const { endOfWalk, installPageClock, lastPageIsOver, openedPage } = await import("./src/flows/pageClock");
  installHappyDom();
  installPageClock();
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const close = openedPage(() => undefined);
  window.addEventListener("beforeunload", (event) => event.preventDefault());
  const calledOff = () => undefined;
  window.addEventListener("resize", calledOff, { once: true });
  window.removeEventListener("resize", calledOff);
  document.addEventListener("click", calledOff, { once: true });
  document.dispatchEvent(new Event("click"));
  const first = asks();
  close();
  await lastPageIsOver();
  console.log(JSON.stringify([first, asks(), await endOfWalk(), await endOfWalk()]));
  process.exit(0);
`;
test("what a page leaves listening on the window is named once, and the next walk is not held", async () => {
  const { stderr, stdout } = await runChild("bun", ["-e", LEFT_OVER], { cwd: ROOT });
  expect(stdout.trim(), stderr).toBe(
    JSON.stringify([true, false, [`${LISTENS}beforeunload: (event) => event.preventDefault()`], []])
  );
});

const LATE_FAULTS = `
  const { installHappyDom } = await import("./src/flows/browserGaps");
  const { coming, endOfWalk, installPageClock, openedPage } = await import("./src/flows/pageClock");
  installHappyDom();
  installPageClock();
  openedPage(() => undefined);
  setTimeout(() => { throw new Error("first"); }, 400);
  setTimeout(() => { throw new Error("second"); }, 4000);
  const thrown = await endOfWalk();
  openedPage(() => undefined);
  coming(new Promise(() => undefined), "crm/staff:never");
  console.log(JSON.stringify([thrown, await endOfWalk(), await endOfWalk()]));
  process.exit(0);
`;
test(
  "what goes wrong after the last step is told: each late throw, and an answer that never comes",
  async () => {
    const { stderr, stdout } = await runChild("bun", ["-e", LATE_FAULTS], {
      cwd: ROOT,
      timeoutMs: MINUTE_MS,
    });
    expect(stdout.trim(), stderr).toBe(
      JSON.stringify([
        ["After its last step: first", "After its last step: second"],
        ["After its last step: The page waits for an answer that never comes: crm/staff:never"],
        [],
      ])
    );
  },
  MINUTE_MS
);

/** It works outside this thread for a while, as a password's hash does, and nothing else tells of it. */
const SCHEDULED = `
  const { installHappyDom } = await import("./src/flows/browserGaps");
  const { endOfWalk, installPageClock, settle } = await import("./src/flows/pageClock");
  installHappyDom();
  installPageClock();
  const { convexTest } = await import("convex-test");
  const { defineSchema, internalActionGeneric, makeFunctionReference, mutationGeneric } = await import("convex/server");
  await import("./src/flows/flowBackend");
  const done = [];
  const slow = {
    go: internalActionGeneric({ handler: async () => { await Bun.sleep(150); done.push("done"); } }),
    start: mutationGeneric({ handler: async ({ scheduler }) => {
      await scheduler.runAfter(0, makeFunctionReference("slow:go"));
    } }),
  };
  const backend = convexTest({
    modules: { "./_generated/api.js": async () => ({}), "./slow.ts": async () => slow },
    schema: defineSchema({}),
  });
  await backend.mutation(makeFunctionReference("slow:start"), {});
  await settle();
  console.log(JSON.stringify([done, await endOfWalk()]));
  process.exit(0);
`;
test("a page is not still while the backend goes on with something scheduled", async () => {
  const { stderr, stdout } = await runChild("bun", ["-e", SCHEDULED], { cwd: ROOT });
  expect(stdout.trim(), stderr).toBe(JSON.stringify([["done"], []]));
});
