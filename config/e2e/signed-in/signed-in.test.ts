import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPlaywrightConfig } from "../../../playwright.config";
import { isRuntimeObject } from "../../../src/lib/runtimeValues";
import { assertPinnedDownload } from "./backend";
import { createRunEnvironment } from "./environment";
import {
  clearStoppedRun,
  freePorts,
  isRunning,
  startProcess,
  stopStartedProcesses,
} from "./processes";

const ACTION_REFERENCE = /uses:\s+[^@\s]+@(\S+)/g;
const GROUP_CHOICES = /choices: \[([^\]]+)\],\s+name: "group"/;
const IMPORT_SPEC = "passenger-import-export-resume.spec.ts";
const QUOTED = /"([^"]+)"/g;
const WORKFLOW_PROJECTS = /workflows: \[([^\]]+)\]/;
const WORKFLOW_GROUP = /- group: (\S+)/g;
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

describe("Signed-in schedule", () => {
  const { projects = [] } = createPlaywrightConfig("signed-in", {
    BROWSER_SMOKE_BASE_URL: "http://localhost:1",
    NODE_ENV: "test",
  });

  /** A project and all it waits for. */
  function withDependencies(name: string): string[] {
    const { dependencies = [] } = projects.find((project) => project.name === name) ?? {};
    return [name, ...dependencies.flatMap(withDependencies)];
  }

  test("Runs nothing beside the passenger import, whose saves would starve every other", () => {
    const holders = projects.filter(({ testMatch }) =>
      [testMatch].flat().join().includes(IMPORT_SPEC)
    );
    expect(holders).toHaveLength(1);
    const [{ name: importer = "", testMatch: specs } = {}] = holders;
    expect([specs].flat()).toHaveLength(1);
    const [, started = ""] =
      readFileSync(join(ROOT, "config/e2e/signed-in/run.ts"), "utf8").match(WORKFLOW_PROJECTS) ??
      [];
    const group = new Set(
      [...started.matchAll(QUOTED)].flatMap(([, name = ""]) => withDependencies(name))
    );
    expect(group).toContain(importer);
    const before = withDependencies(importer);
    const beside = [...group].filter(
      (name) => !(before.includes(name) || withDependencies(name).includes(importer))
    );
    expect(beside).toEqual([]);
  });
});

describe("Signed-in CRM workflow", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/signed-in-crm.yml"), "utf8");

  test("Runs every group, holds no secret and pins every action", () => {
    expect(workflow).toContain("workflow_call:");
    const [, choices = ""] =
      readFileSync(join(ROOT, "config/e2e/signed-in/run.ts"), "utf8").match(GROUP_CHOICES) ?? [];
    const groups = [...workflow.matchAll(WORKFLOW_GROUP)].map(([, group]) => group);
    expect(groups.length).toBeGreaterThan(1);
    expect(new Set(groups)).toEqual(
      new Set([...choices.matchAll(QUOTED)].map(([, group]) => group))
    );
    expect(workflow).not.toContain("secrets.");
    expect(workflow).not.toContain("continue-on-error");
    const actions = [...workflow.matchAll(ACTION_REFERENCE)].map(([, reference]) => reference);
    expect(actions).toHaveLength(5);
    expect(actions.every((reference) => COMMIT.test(reference ?? ""))).toBe(true);
  });
});
