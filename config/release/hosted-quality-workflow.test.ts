import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { PRERENDER_CHECK_ENV } from "./prerender-check";
import { TARGET_NEUTRAL_QUALITY_GATES } from "./run-target-neutral-quality";

const root = resolve(import.meta.dir, "../..");
const workflow = readFileSync(resolve(root, ".github/workflows/hosted-quality.yml"), "utf8");
const sharedQuality = readFileSync(
  resolve(root, "config/release/run-target-neutral-quality.ts"),
  "utf8"
);
const ACTION_REFERENCE_PATTERN = /uses:\s+[^@\s]+@([^\s]+)/g;
const IMMUTABLE_ACTION_REFERENCE_PATTERN = /^[a-f0-9]{40}$/;
const WORKFLOW_ENVIRONMENT_PATTERN = /^\s+environment:/m;
const TEMPLATE_DOLLAR = String.fromCodePoint(36);
const BUN_VERSION_PATTERN = /bun-version:\s*(\S+)/g;
const TRIGGER_BLOCK_PATTERN = /^on:\n((?:[ #].*\n|\n)*)/m;
const SECRET_NAME_PATTERN = /SECRET|KEY|TOKEN|PASSWORD|DEPLOYMENT/;
const BUN_PART_PATTERN = /^ {12}part: (\S+)$/gm;
const SHARD_GATES_PATTERN = /^ {12}gates: (\S+)$/gm;
const REQUIRED_SCRIPT_PATTERN = / {8}run: \|\n((?: {10}.*\n)+)/;
const DEPLOY_JOB_CONDITION_PATTERN = /^ {2}(\w+):\n(?: {4}.*\n)*? {4}if: >-\n((?: {6}.*\n)+)/gm;
const LAYOUT_JOB_PATTERN = /^ {2}public-layout:\n((?: {4}.*\n|\n)+)/m;
const PICTURE_JOB_PATTERN = /^ {2}flow-visual:\n((?: {4}.*\n|\n)+)/m;

describe("Credential-free hosted quality workflow", () => {
  test("Pins every third-party action to an immutable commit", () => {
    const references = [...workflow.matchAll(ACTION_REFERENCE_PATTERN)].map((match) => match[1]);
    // Required quality, the optional pictures and Production build each check out and install the same
    // pinned pair, and the pictures are uploaded.
    expect(references).toEqual([
      "3d3c42e5aac5ba805825da76410c181273ba90b1",
      "0c5077e51419868618aeaa5fe8019c62421857d6",
      // Each part of the Bun tests hands its coverage to the job that joins the parts.
      "b7c566a772e6b6bfb58ed0dc250532a479d7789f",
      "3d3c42e5aac5ba805825da76410c181273ba90b1",
      "0c5077e51419868618aeaa5fe8019c62421857d6",
      "9000827ccba6bdab643e8b6fd33ac0654aef8333",
      // The public pages keep the traces of a failure.
      "3d3c42e5aac5ba805825da76410c181273ba90b1",
      "0c5077e51419868618aeaa5fe8019c62421857d6",
      "b7c566a772e6b6bfb58ed0dc250532a479d7789f",
      "3d3c42e5aac5ba805825da76410c181273ba90b1",
      "0c5077e51419868618aeaa5fe8019c62421857d6",
      "b7c566a772e6b6bfb58ed0dc250532a479d7789f",
      "3d3c42e5aac5ba805825da76410c181273ba90b1",
      "0c5077e51419868618aeaa5fe8019c62421857d6",
    ]);
    expect(
      references.every((reference) => IMMUTABLE_ACTION_REFERENCE_PATTERN.test(reference ?? ""))
    ).toBe(true);
  });

  test("Takes the pictures of every older flow, keeps them, and lets nothing wait for them", () => {
    const [, job = ""] = PICTURE_JOB_PATTERN.exec(workflow) ?? [];
    expect(job).toContain("run: bun run test:flows -- --browser --screenshots-dir");
    expect(job).not.toContain("--filter");
    expect(job).toContain("actions/upload-artifact@");
    expect(job).toContain("continue-on-error: true");
    expect(workflow).toContain("needs: [quality-shard, coverage, signed-in-crm, public-layout]");
  });

  test("Is read-only, cancellable, bounded, and revision-labelled", () => {
    expect(workflow).toContain("permissions:\n  contents: read");
    expect(workflow).toContain("cancel-in-progress: true");
    expect(workflow).toContain("timeout-minutes: 15");
    expect(workflow).toContain(`${TEMPLATE_DOLLAR}{GITHUB_SHA}`);
    expect(workflow).toContain("pull_request:");
    expect(workflow).toContain("fetch-depth: 1");
  });

  test("Has no secret, provider, deployment, codegen, or hosted authenticated lane", () => {
    const normalized = workflow.toLowerCase();
    for (const forbidden of [
      "secrets.",
      "convex deploy",
      "convex codegen",
      "convex dev",
      "vercel",
      "deploy key",
      "browser_smoke_",
      "e2e_password",
    ]) {
      expect(normalized).not.toContain(forbidden);
    }
    expect(workflow).not.toMatch(WORKFLOW_ENVIRONMENT_PATTERN);
  });

  test("Runs lint, both typechecks, all tests, coverage, flows, deadcode, and doctor", () => {
    expect(workflow).toContain("bun install --frozen-lockfile");
    expect(workflow).toContain("run: bun run quality:target-neutral");
    expect(workflow).toContain("working-directory: citius-blog");
    expect(workflow).not.toContain("bun run build");
    expect(sharedQuality.match(/id: "/g)).toHaveLength(9);
    for (const required of [
      'args: ["run", "lint:all"]',
      'args: ["run", "typecheck"]',
      'args: ["run", "convex:typecheck"]',
      'args: ["run", "test", "--lane", "bun"]',
      'args: ["run", "test", "--lane", "convex"]',
      'args: ["run", "coverage:check"]',
      'args: ["run", "test:flows"]',
      'args: ["run", "deadcode:ratchet"]',
      '"--blocking",\n      "warning"',
    ]) {
      expect(sharedQuality).toContain(required);
    }
    expect(sharedQuality).not.toContain("bun run test -- config/release config/test");
    for (const excluded of [
      "diff:check",
      "assets:check",
      "automation:check",
      "ai:config-check",
      "audit-level",
      "studio-build",
      "performance:check",
    ]) {
      expect(sharedQuality).not.toContain(excluded);
    }
    expect(sharedQuality).toContain('export const PINNED_BUN_VERSION = "1.5.0"');
  });

  test("Runs every gate in exactly one parallel shard behind one Required quality check", () => {
    const shards = [...workflow.matchAll(SHARD_GATES_PATTERN)].map((match) => match[1] ?? "");
    expect(shards.length).toBeGreaterThan(1);
    const sharded = shards.flatMap((gates) => gates.split(","));
    // The Bun tests come in parts, and the coverage they measured is judged in a job of its own.
    const parts = [...workflow.matchAll(BUN_PART_PATTERN)].map((match) => match[1]);
    expect(parts).toEqual(parts.map((_, index) => `${index + 1}/${parts.length}`));
    expect(sharded.filter((gate) => gate === "bun-tests")).toHaveLength(parts.length);
    expect([...new Set(sharded), "coverage"].toSorted()).toEqual(
      TARGET_NEUTRAL_QUALITY_GATES.map((gate) => gate.id).toSorted()
    );
    expect(new Set(sharded).size).toBe(sharded.length - parts.length + 1);
    expect(workflow).toContain(`test "$(ls coverage/parts | wc -l)" = ${parts.length}`);
    expect(workflow).toContain(
      `run: bun run quality:target-neutral --only ${TEMPLATE_DOLLAR}{{ matrix.gates }}`
    );
    expect(workflow).toContain("fail-fast: false");

    const required = workflow.slice(workflow.indexOf("  target-neutral:\n"));
    expect(required).toContain("name: Required quality");
    expect(required).toContain("needs: [quality-shard, coverage, signed-in-crm, public-layout]");
    expect(required).toContain(`if: ${TEMPLATE_DOLLAR}{{ always() }}`);
    expect(required).toContain(`SHARDS: ${TEMPLATE_DOLLAR}{{ needs.quality-shard.result }}`);
    expect(required).toContain(`COVERAGE: ${TEMPLATE_DOLLAR}{{ needs.coverage.result }}`);
    expect(required).toContain(`test "${TEMPLATE_DOLLAR}{SHARDS}" = "success"`);
    expect(required).toContain(`test "${TEMPLATE_DOLLAR}{COVERAGE}" = "success"`);
  });

  test("Looks at every public page in a job that counts", () => {
    const [, job = ""] = LAYOUT_JOB_PATTERN.exec(workflow) ?? [];
    expect(job).toContain("run: bun run test:layout\n");
    expect(job).toContain("run: bunx playwright install --only-shell chromium");
    expect(job).not.toContain("continue-on-error");
  });

  test(
    "Blocks a release on the signed-in run and the public pages, whichever way they did not pass",
    async () => {
      expect(workflow).toContain(
        "  signed-in-crm:\n    name: Signed-in CRM\n    uses: ./.github/workflows/signed-in-crm.yml\n"
      );
      const required = workflow.slice(workflow.indexOf("  target-neutral:\n"));
      expect(required).toContain(`SIGNED_IN: ${TEMPLATE_DOLLAR}{{ needs.signed-in-crm.result }}`);
      const gate = required.match(REQUIRED_SCRIPT_PATTERN)?.[1] ?? "";
      const outcomes = [
        ["success", "success", "success", true],
        ["success", "failure", "success", false],
        ["success", "cancelled", "success", false],
        ["success", "skipped", "success", false],
        ["success", "", "success", false],
        ["failure", "success", "success", false],
        ["success", "success", "failure", false],
        ["success", "success", "skipped", false],
        ["success", "success", "", false],
      ] as const;
      await Promise.all(
        outcomes.map(async ([shards, signedIn, layout, passes]) => {
          // GitHub runs a step with `bash -e`, so its first failing line ends it.
          const { status } = await runChild("bash", ["-e", "-c", gate], {
            env: {
              COVERAGE: "success",
              LAYOUT: layout,
              PATH: process.env.PATH,
              SHARDS: shards,
              SIGNED_IN: signedIn,
            },
          });
          expect(status === 0, `${shards}, ${signedIn} and ${layout}`).toBe(passes);
        })
      );
    },
    CHILD_TEST_TIMEOUT_MS
  );

  test("Builds and prerenders every route with public values only", () => {
    expect(workflow).toContain("name: Production build");
    expect(workflow).toContain("run: bun run prerender:check");
    expect(workflow.match(/timeout-minutes: 15/g)).toHaveLength(2);
    const values = Object.entries(PRERENDER_CHECK_ENV);
    for (const [name, value] of values) {
      expect(name, name).not.toMatch(SECRET_NAME_PATTERN);
      expect(value.startsWith("http") ? new URL(value).hostname : value, name).not.toContain(
        "citiusholidays"
      );
    }
    expect(PRERENDER_CHECK_ENV.NEXT_PUBLIC_CONVEX_URL).toContain("prerender-check");
  });

  test("Installs the same Bun in every workflow as the package pin", () => {
    const pinned = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).engines.bun;
    for (const name of ["hosted-quality.yml", "signed-in-crm.yml", "vercel-deploy.yml"]) {
      const source = readFileSync(resolve(root, ".github/workflows", name), "utf8");
      const versions = [...source.matchAll(BUN_VERSION_PATTERN)].map((match) => match[1]);
      expect(versions.length, name).toBeGreaterThan(0);
      expect(versions, name).toEqual(versions.map(() => pinned));
    }
    expect(sharedQuality).toContain(`export const PINNED_BUN_VERSION = "${pinned}"`);
  });

  test("Reports the required check to the merge queue without deploying queue commits", () => {
    const triggers = workflow.match(TRIGGER_BLOCK_PATTERN)?.[1] ?? "";
    expect(triggers).toContain("  pull_request:\n");
    expect(triggers).toContain("  merge_group:\n    types: [checks_requested]\n");
    expect(triggers).toContain("  push:\n    branches:\n      - main\n");
    expect(workflow).toContain("name: Required quality");
    expect(workflow).toContain(
      `group: hosted-quality-${TEMPLATE_DOLLAR}{{ github.workflow }}-${TEMPLATE_DOLLAR}{{ github.ref }}`
    );

    const deploy = readFileSync(resolve(root, ".github/workflows/vercel-deploy.yml"), "utf8");
    const conditions = Object.fromEntries(
      [...deploy.matchAll(DEPLOY_JOB_CONDITION_PATTERN)].map((match) => [match[1], match[2]])
    );
    expect(Object.keys(conditions).sort()).toEqual(["preview", "production"]);
    expect(conditions.preview).toContain("github.event.workflow_run.event == 'pull_request'");
    expect(conditions.production).toContain("github.event.workflow_run.event == 'push'");
    for (const condition of Object.values(conditions)) {
      expect(condition).toContain("github.event.workflow_run.conclusion == 'success'");
      expect(condition).not.toContain("merge_group");
    }
  });
});
