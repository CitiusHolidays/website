import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPlaywrightConfig } from "../../../playwright.config";
import { hasOwnKey, isRuntimeObject } from "../../../src/lib/runtimeValues";
import { assertPinnedDownload } from "./backend";
import { createRunEnvironment } from "./environment";
import {
  clearStoppedRun,
  freePorts,
  isRunning,
  startProcess,
  stopStartedProcesses,
} from "./processes";
import {
  problemsWithSpecs,
  REAL_BROWSER_SPECS,
  runsInMemory,
  UNUSED_SPECS,
} from "./realBrowserSpecs";

const ACTION_REFERENCE = /uses:\s+[^@\s]+@(\S+)/g;
const FLOW_PARTS = /^ {8}part: \[([^\]]+)\]/m;
const PAGE_SHARD = /^ {12}shard: --shard (\S+)$/gm;
const PART_CHOICES = /choices: \[([^\]]+)\], name: "part"/;
const QUOTED = /"([^"]+)"/g;
const WORKFLOW_PART = /^ {12}part: (\S+)$/gm;
const COMMIT = /^[a-f0-9]{40}$/;
const ROOT = resolve(import.meta.dir, "../../..");
const folders: string[] = [];

function temporaryFolder() {
  const folder = mkdtempSync(join(tmpdir(), "citius-signed-in-"));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { force: true, recursive: true });
  }
});

describe("Signed-in run", () => {
  test("Blanks every name of the checkout's env files and keeps shell keys out", () => {
    const root = temporaryFolder();
    writeFileSync(
      join(root, ".env.local"),
      "RESEND_API_KEY=real\nexport CONVEX_DEPLOYMENT=dev:x\nPAYMENT_KEY: real\n  MAPS_KEY : real\n"
    );
    const { app, backend } = createRunEnvironment({
      addresses: {
        appUrl: "http://localhost:1",
        backendSiteUrl: "http://127.0.0.1:2",
        backendUrl: "http://127.0.0.1:3",
      },
      buildFolder: ".scratch/next",
      revision: "a".repeat(40),
      root,
      shell: { ANTHROPIC_API_KEY: "real", NODE_ENV: "test", PATH: "/bin" },
    });
    expect(app.RESEND_API_KEY).toBe("");
    expect(app.CONVEX_DEPLOYMENT).toBe("");
    expect(app.PAYMENT_KEY).toBe("");
    expect(app.MAPS_KEY).toBe("");
    expect(app.ANTHROPIC_API_KEY).toBeUndefined();
    expect(app.PATH).toBe("/bin");
    expect(app.E2E_STAFF_PASSWORD).toBe(backend.E2E_STAFF_PASSWORD);
  });

  test("Refuses a backend download that is not the pinned file", () => {
    expect(() => assertPinnedDownload(new Uint8Array([1]), "0".repeat(64))).toThrow("expected 000");
  });

  test("Steps past a port that something else holds", async () => {
    const server = createServer();
    const port = await new Promise<number>((done) => {
      server.listen({ host: "127.0.0.1", port: 0 }, () => {
        const address = server.address();
        done(isRuntimeObject(address) ? address.port : 0);
      });
    });
    const [chosen] = await freePorts([port]);
    server.close();
    expect(chosen).toBeGreaterThan(port);
  });

  test("Stops what it started", async () => {
    const started = await startProcess("sleep", ["60"], {
      env: process.env,
      log: join(temporaryFolder(), "sleep.log"),
    });
    expect(isRunning(started.pid)).toBe(true);
    await stopStartedProcesses();
    expect(isRunning(started.pid)).toBe(false);
  });

  test("Clears the record of its own stopped run and keeps another target's", () => {
    const record = join(temporaryFolder(), "active-run.json");
    writeFileSync(record, JSON.stringify({ runId: "1", targetId: "development-local" }));
    clearStoppedRun(record, "development-local-signed-in-crm");
    expect(existsSync(record)).toBe(true);
    clearStoppedRun(record, "development-local");
    expect(existsSync(record)).toBe(false);
    clearStoppedRun(record, "development-local");
  });
});

describe("Signed-in specs", () => {
  const { projects = [] } = createPlaywrightConfig("signed-in", {
    BROWSER_SMOKE_BASE_URL: "http://localhost:1",
    NODE_ENV: "test",
  });
  const specs = readdirSync(join(ROOT, "e2e/specs"), { encoding: "utf8", recursive: true }).filter(
    (name) => name.endsWith(".spec.ts")
  );

  test("Names only specs that are there, so that none is left out by a wrong name", () => {
    for (const name of [...Object.keys(REAL_BROWSER_SPECS), ...UNUSED_SPECS]) {
      expect(specs).toContain(name);
    }
  });

  test("Runs each spec in memory or in a real browser, and a new one in memory", () => {
    const real = Object.keys(REAL_BROWSER_SPECS);
    const inMemory = specs.filter(runsInMemory);
    expect([...inMemory, ...real, ...UNUSED_SPECS].toSorted()).toEqual(specs.toSorted());
    expect(runsInMemory("journeys/somethingNew.spec.ts")).toBe(true);
  });

  test("Refuses a spec that nobody would run", () => {
    const read = (spec: string) => {
      const only = {
        "auth-smoke.spec.ts": "// test();",
        "live-connection.spec.ts": "/*\ntest();\n*/",
      };
      return hasOwnKey(only, spec) ? only[spec] : "test();";
    };
    const files = specs.filter((spec) => spec !== "tour-photos.spec.ts");
    expect(problemsWithSpecs([...files, "hr-leave.test.ts"], read)).toEqual([
      "hr-leave.test.ts does not end in .spec.ts, so nothing runs it",
      "auth-smoke.spec.ts holds no test",
      "live-connection.spec.ts holds no test",
      "tour-photos.spec.ts is named in realBrowserSpecs.ts and is not there",
    ]);
    expect(problemsWithSpecs(specs, () => "  test();")).toEqual([]);
  });

  test("Never retries, and measures the budgets with nothing beside them", () => {
    const { retries } = createPlaywrightConfig("signed-in", { NODE_ENV: "test" });
    expect(retries).toBe(0);
    const budgets = projects.find(({ name }) => name === "budgets");
    expect(budgets?.workers).toBe(1);
  });

  test("Gives every real browser spec to exactly one part", () => {
    const [browser, ...own] = ["real browser", "budgets", "pages"].map((part) =>
      projects.find(({ name }) => name === part)
    );
    expect(browser?.testIgnore).toEqual(own.map((project) => project?.testMatch));
  });
});

describe("Signed-in CRM workflow", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/signed-in-crm.yml"), "utf8");

  test("Runs every part, holds no secret and pins every action", () => {
    expect(workflow).toContain("workflow_call:");
    const [, choices = ""] =
      readFileSync(join(ROOT, "config/e2e/signed-in/run.ts"), "utf8").match(PART_CHOICES) ?? [];
    const parts = [...workflow.matchAll(WORKFLOW_PART)].map(([, part]) => part);
    expect(new Set(parts)).toEqual(new Set([...choices.matchAll(QUOTED)].map(([, part]) => part)));
    const [, shards = ""] = workflow.match(FLOW_PARTS) ?? [];
    const flows = [...shards.matchAll(QUOTED)].map(([, part]) => part);
    expect(flows.length).toBeGreaterThan(0);
    const pages = [...workflow.matchAll(PAGE_SHARD)].map(([, shard]) => shard);
    expect(pages).toEqual(pages.map((_, index) => `${index + 1}/${pages.length}`));
    expect(pages.length).toBe(workflow.split("part: pages\n").length - 1);
    expect(flows).toEqual(flows.map((_, index) => `${index + 1}/${flows.length}`));
    expect(workflow).not.toContain("secrets.");
    expect(workflow).not.toContain("continue-on-error");
    const actions = [...workflow.matchAll(ACTION_REFERENCE)].map(([, reference]) => reference);
    expect(actions).toHaveLength(10);
    expect(actions.every((reference) => COMMIT.test(reference ?? ""))).toBe(true);
    // Only a run on main saves a cache, so no pull request can change what another one reads.
    const saves = workflow.split("      - name: ").filter((step) => step.includes("cache/save@"));
    expect(saves).toHaveLength(2);
    for (const step of saves) {
      expect(step).toContain("if: github.ref == 'refs/heads/main' && ");
    }
  });
});
