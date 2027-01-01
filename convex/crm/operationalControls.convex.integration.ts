import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import type { ScheduledJob } from "../operationalScheduledJobs";
import schema from "../schema";
import { seedEarlier } from "../seedClock.fixture";
import { modules } from "../test.setup";
import {
  OPERATIONAL_CONTROL_CATALOG,
  type OperationalControlKey,
  RETIRED_PAYMENT_CONTROL_KEYS,
  resolveOperationalControl,
} from "./lib/operationalControls";
import { PRODUCTION_TEST_RECIPES, type ProductionTestRecipeId } from "./lib/productionTestRecipes";

const NOW = new Date("2026-08-19T14:00:00.000Z");
const GATEWAY_SECRET = "operational-controls-integration-secret";
const RELEASE_TARGET = {
  expectedTargetDeployment: "local-convex",
  expectedTargetEnvironment: "development",
  expectedTargetRevision: "working-tree",
} as const;
const CASHFREE_CONTROL_KEYS = [
  "payments.cashfree_new_order",
  "payments.cashfree_payment_links",
  "payments.customer_invoice_payments",
] as const;
const RETENTION_JOB_CONTROLS = [
  ["anonymise_past_travellers", "jobs.anonymise_past_travellers"],
  ["purge_activity_logs", "jobs.purge_activity_logs"],
  ["purge_inactive_customer_accounts", "jobs.purge_inactive_customer_accounts"],
  ["purge_old_feedback", "jobs.purge_old_feedback"],
  ["purge_passport_scans", "jobs.purge_passport_scans"],
  ["purge_unconverted_enquiries", "jobs.purge_unconverted_enquiries"],
  ["retire_financial_records", "jobs.retire_financial_records"],
] as const satisfies ReadonlyArray<readonly [ScheduledJob, OperationalControlKey]>;
const SCHEDULED_JOB_CONTROLS = [
  ...RETENTION_JOB_CONTROLS,
  ["check_cl_sl_leave_lapse", "jobs.check_cl_sl_leave_lapse"],
  ["cleanup_ai_runtime", "jobs.cleanup_ai_runtime"],
  ["cleanup_passenger_exports", "jobs.cleanup_passenger_exports"],
  ["cleanup_portal_rate_limits", "jobs.cleanup_portal_rate_limits"],
  ["cleanup_sacred_bharat_rate_limits", "jobs.cleanup_sacred_bharat_rate_limits"],
  ["issue_pending_booking_invoices", "jobs.issue_pending_booking_invoices"],
  ["maintain_google_drive", "jobs.maintain_google_drive"],
  ["purge_commercial_files", "jobs.purge_commercial_files"],
  ["purge_customer_app_sign_in_links", "jobs.purge_customer_app_sign_in_links"],
  ["purge_field_passport_audit", "jobs.purge_field_passport_audit"],
  ["purge_office_check_ins", "jobs.purge_office_check_ins"],
  ["purge_passport_name_scans", "jobs.purge_passport_name_scans"],
  ["reconcile_crm_metrics", "jobs.reconcile_crm_metrics"],
  ["reconcile_list_search", "jobs.reconcile_list_search"],
  ["reconcile_proposal_links", "jobs.reconcile_proposal_links"],
  ["reconcile_proposal_relations", "jobs.reconcile_proposal_relations"],
  ["reconcile_query_commercial", "jobs.reconcile_query_commercial"],
  ["run_workflow_nudges", "jobs.run_workflow_nudges"],
  ["stamp_finished_trips", "jobs.stamp_finished_trips"],
] as const satisfies ReadonlyArray<readonly [ScheduledJob, OperationalControlKey]>;

const activateOperationalControlPlane = makeFunctionReference<
  "mutation",
  {
    commandId: string;
    expectedRevision: number;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    reason: string;
  },
  {
    auditEventId: string;
    initializedControlKeys: string[];
    replayed: boolean;
    revision: number;
  }
>("crm/settings:activateOperationalControlPlane");

const listOperationalControls = makeFunctionReference<
  "query",
  { at: number },
  Array<{
    availability: "available" | "unavailable";
    effectiveEnabled: boolean | null;
    expiresAt?: number;
    key: string;
    revision: number;
    source: string;
    standardEnabled: boolean;
    state: string;
  }>
>("crm/settings:listOperationalControls");

const listOperationalEffectReceipts = makeFunctionReference<
  "query",
  { paginationOpts: { cursor: string | null; numItems: number } },
  {
    page: Array<{
      controlKey: string;
      disposition: string;
      effectId: string;
      reason: string;
    }>;
  }
>("crm/settings:listOperationalEffectReceipts");

const resolveOperationalControlsForGateway = makeFunctionReference<
  "mutation",
  {
    gatewaySecret: string;
    keys: Array<
      | "email.auth"
      | "email.auth.verification"
      | "email.crm_workflow"
      | "inbound.crm_intake"
      | "jobs.cleanup_ai_runtime"
      | "jobs.cleanup_passenger_exports"
      | "payments.cashfree_new_order"
      | "payments.cashfree_payment_links"
      | "payments.customer_invoice_payments"
      | "payments.razorpay"
      | "payments.razorpay_new_order"
    >;
    synthetic?: boolean;
    testScope?: "inbound_contact";
    testToken?: string;
  },
  { controls: Array<{ blockedBy: string[]; enabled: boolean; key: string; reason: string }> }
>("crm/settings:resolveOperationalControlsForGateway");

const runScheduledJob = makeFunctionReference<
  "action",
  { job: ScheduledJob },
  { executed: boolean }
>("operationalScheduledJobs:run");

const applyOperationalChangeSet = makeFunctionReference<
  "mutation",
  {
    changes: Array<{
      expectedRevision: number;
      key: OperationalControlKey;
      state: "default" | "disabled" | "enabled";
    }>;
    commandId: string;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    reason: string;
    restorationAfterMs?: number | null;
    restorationAt?: number | null;
  },
  {
    auditEventId: string;
    changeSetId: string;
    replayed: boolean;
    restorationAt: number | null;
  }
>("crm/settings:applyOperationalChangeSet");

const undoOperationalChangeSet = makeFunctionReference<
  "mutation",
  {
    changeSetId: string;
    commandId: string;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    reason: string;
  },
  { auditEventId: string; changeSetId: string; replayed: boolean }
>("crm/settings:undoOperationalChangeSet");

const restoreOperationalChangeSet = makeFunctionReference<
  "mutation",
  { changeSetId: string },
  { auditEventId?: string; changeSetId: string; replayed: boolean; status: string }
>("crm/settings:restoreOperationalChangeSet");

const listOperationalChangeSets = makeFunctionReference<
  "query",
  { paginationOpts: { cursor: string | null; numItems: number } },
  {
    continueCursor: string;
    isDone: boolean;
    page: Array<{
      _id: string;
      changeCount: number;
      reason: string;
      status: string;
      undoAvailable: boolean;
    }>;
  }
>("crm/settings:listOperationalChangeSets");

const listOperationalControlAudit = makeFunctionReference<
  "query",
  { paginationOpts: { cursor: string | null; numItems: number } },
  {
    continueCursor: string;
    isDone: boolean;
    page: Array<{
      action: string;
      changes: Array<{ key: string }>;
      targetDeployment: string;
      targetEnvironment: string;
      targetRevision: string;
    }>;
  }
>("crm/settings:listOperationalControlAudit");

const migrateOperationalControlCatalog = makeFunctionReference<
  "mutation",
  {
    addKeys: OperationalControlKey[];
    commandId: string;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    keepDisabled: OperationalControlKey[];
    reason: string;
  },
  { initializedControlKeys: string[]; replayed: boolean }
>("crm/settings:migrateOperationalControlCatalog");
const inspectOperationalControlCatalog = makeFunctionReference<
  "query",
  { at: number },
  { missing: { key: OperationalControlKey; onAfter: boolean; onNow: boolean }[]; rows: number }
>("crm/settings:inspectOperationalControlCatalog");
const missingKeys = async (t: ReturnType<typeof createHarness>) =>
  (await t.query(inspectOperationalControlCatalog, { at: Date.now() })).missing.map(
    ({ key }) => key
  );

const listProductionTestRecipes = makeFunctionReference<"query", Record<string, never>, unknown[]>(
  "crm/productionTestLab:listRecipes"
);
const runProductionTestRecipes = makeFunctionReference<
  "action",
  {
    commandId: string;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    note?: string;
    recipeIds: ProductionTestRecipeId[];
  },
  {
    replayed: boolean;
    run: {
      note?: string;
      results: Array<{
        recipeId: string;
        recordedEffects: string[];
        status: string;
        steps: unknown[];
      }>;
      status: string;
    };
  }
>("crm/productionTestLab:runRecipes");
interface StoredProductionTestRun {
  recipeIds: string[];
  results?: Array<{ recipeId: string; recordedEffects: string[]; status: string }>;
  status: string;
}
const listActiveProductionTestRuns = makeFunctionReference<
  "query",
  Record<string, never>,
  StoredProductionTestRun[]
>("crm/productionTestLab:listActiveRuns");
const listProductionTestRuns = makeFunctionReference<
  "query",
  { paginationOpts: { cursor: string | null; numItems: number } },
  { page: StoredProductionTestRun[] }
>("crm/productionTestLab:listRuns");
const resumeProductionTestRun = makeFunctionReference<
  "action",
  { runId: Id<"productionTestRuns"> },
  { run: StoredProductionTestRun }
>("crm/productionTestLab:resumeRun");
const beginProductionTestRun = makeFunctionReference<
  "mutation",
  {
    commandId: string;
    expectedTargetDeployment: string;
    expectedTargetEnvironment: string;
    expectedTargetRevision: string;
    note?: string;
    recipeIds: ProductionTestRecipeId[];
  },
  { replayed: boolean; runId: Id<"productionTestRuns">; status: string }
>("crm/productionTestLab:beginRun");

function createHarness() {
  return convexTest({ modules, schema, transactionLimits: true });
}

async function seedStaff(t: ReturnType<typeof createHarness>) {
  const backToNow = seedEarlier();
  await t.run(async (ctx) => {
    for (const fixture of [
      {
        authUserId: "https://auth.citius.test|auth_admin",
        email: "admin@citius.test",
        name: "Admin",
        roles: ["Admin"],
      },
      {
        authUserId: "https://auth.citius.test|auth_director",
        email: "director@citius.test",
        name: "Director",
        roles: ["Directors"],
      },
    ] as const) {
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: fixture.authUserId,
        createdAt: NOW.getTime(),
        email: fixture.email,
        emailNormalized: fixture.email,
        name: fixture.name,
        roles: [...fixture.roles],
        updatedAt: NOW.getTime(),
      });
    }
  });
  backToNow();
}

function identity(subject: string, email: string) {
  return {
    email,
    issuer: "https://auth.citius.test",
    subject,
    tokenIdentifier: `https://auth.citius.test|${subject}`,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.OPERATIONAL_CONTROL_GATEWAY_SECRET = GATEWAY_SECRET;
  process.env.OPERATIONAL_CONTROL_SOURCE_REVISION = RELEASE_TARGET.expectedTargetRevision;
  process.env.OPERATIONAL_CONTROL_TARGET_ID = RELEASE_TARGET.expectedTargetDeployment;
  process.env.VERCEL_ENV = RELEASE_TARGET.expectedTargetEnvironment;
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.OPERATIONAL_CONTROL_GATEWAY_SECRET;
  delete process.env.OPERATIONAL_CONTROL_SOURCE_REVISION;
  delete process.env.OPERATIONAL_CONTROL_TARGET_ID;
  delete process.env.VERCEL_ENV;
});

describe("registered exact-Admin Operational Controls", () => {
  test("projects legacy effect receipts into the current Evidence contract", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await t.run(async (ctx) => {
      const testSessionId = await ctx.db.insert("operationalControlTestSessions", {
        createdAt: NOW.getTime(),
        createdBy: "legacy-admin",
        createdByName: "Legacy admin",
        expiresAt: NOW.getTime() + 60_000,
        overrides: [],
        reason: "Legacy isolated-test evidence.",
        scope: "inbound_contact",
        tokenHash: "legacy-token-hash",
      });
      await ctx.db.insert("operationalEffectReceipts", {
        controlKey: "inbound.crm_intake",
        createdAt: NOW.getTime(),
        disposition: "suppressed",
        effectId: "legacy-effect",
        reason: "test_override",
        synthetic: true,
        testSessionId,
      });
    });

    const result = await asAdmin.query(listOperationalEffectReceipts, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(result.page).toEqual([
      expect.objectContaining({
        controlKey: "inbound.crm_intake",
        disposition: "suppressed",
        effectId: "legacy-effect",
        reason: "test_override",
      }),
    ]);
    expect("synthetic" in result.page[0]).toBe(false);
    expect("testSessionId" in result.page[0]).toBe(false);
  });

  test("runs major-capability dry runs without customer or provider effects", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const asDirector = t.withIdentity(identity("auth_director", "director@citius.test"));

    expect(await asAdmin.query(listProductionTestRecipes, {})).toHaveLength(34);
    const recipeIds = PRODUCTION_TEST_RECIPES.map((recipe) => recipe.id);
    const result = await asAdmin.action(runProductionTestRecipes, {
      ...RELEASE_TARGET,
      commandId: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b",
      note: "General-purpose dry run with no live effects.",
      recipeIds,
    });
    expect(result.run).toMatchObject({
      note: "General-purpose dry run with no live effects.",
      status: "passed",
    });
    expect(result.run.results).toHaveLength(recipeIds.length);
    // Cashfree and the retention jobs are off by default, so their recipes report a skip, never an
    // effect.
    const offRecipeIds = new Set<string>([
      "cashfree_new_order",
      ...RETENTION_JOB_CONTROLS.map(([job]) => `scheduled_job:${job}`),
    ]);
    const ran = result.run.results.filter((entry) => !offRecipeIds.has(entry.recipeId));
    expect(
      result.run.results
        .filter((entry) => offRecipeIds.has(entry.recipeId))
        .map((entry) => [entry.status, entry.recordedEffects.length])
    ).toEqual(Array.from(offRecipeIds, () => ["skipped", 0]));
    expect(ran.filter((entry) => entry.status !== "passed")).toEqual([]);
    expect(ran.every((entry) => entry.recordedEffects.length > 0)).toBe(true);
    expect(result.run.results.flatMap((entry) => entry.recordedEffects).join(" ")).not.toMatch(
      /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu
    );
    expect(ran.every((entry) => entry.steps.length >= 4)).toBe(true);
    const sideEffects = await t.run(async (ctx) => ({
      authDeliveries: await ctx.db.query("authEmailDeliveries").collect(),
      authIntents: await ctx.db.query("authEmailDeliveryIntents").collect(),
      effects: await ctx.db.query("operationalEffectReceipts").collect(),
      inboundLeads: await ctx.db.query("inboundQueryIntents").collect(),
      notifications: await ctx.db.query("notifications").collect(),
      runs: await ctx.db.query("productionTestRuns").collect(),
    }));
    expect(sideEffects).toMatchObject({
      authDeliveries: [],
      authIntents: [],
      effects: [],
      inboundLeads: [],
      notifications: [],
    });
    expect(sideEffects.runs).toHaveLength(1);
    await expect(
      asDirector.action(runProductionTestRecipes, {
        ...RELEASE_TARGET,
        commandId: "0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c",
        recipeIds: ["inbound_leads"],
      })
    ).rejects.toThrow("FORBIDDEN");
  });

  test("dry-runs the Cashfree order recipe once an Admin switches new orders on", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "45454545-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for the Cashfree recipe.",
    });
    await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "payments.cashfree_new_order", state: "enabled" }],
      commandId: "46464646-1010-4010-8010-101010101010",
      reason: "Start new Cashfree orders.",
      restorationAfterMs: null,
    });
    const reachedNetwork = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("The recipe must not reach a provider");
    });
    const result = await asAdmin
      .action(runProductionTestRecipes, {
        ...RELEASE_TARGET,
        commandId: "47474747-1010-4010-8010-101010101010",
        recipeIds: ["cashfree_new_order"],
      })
      .finally(() => reachedNetwork.mockRestore());
    expect(reachedNetwork).not.toHaveBeenCalled();
    expect(result.run.results).toEqual([
      expect.objectContaining({
        recordedEffects: [
          expect.stringContaining("Cashfree new-order request suppressed"),
          expect.stringContaining("Pending booking write suppressed"),
        ],
        status: "passed",
      }),
    ]);
    expect(await t.run((ctx) => ctx.db.query("bookings").collect())).toEqual([]);
  });

  test("loads stored runs of the old payment recipe and closes an unfinished one", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const runId = await t.run((ctx) =>
      ctx.db.insert("productionTestRuns", {
        actorId: "https://auth.citius.test|auth_admin",
        actorName: "Admin",
        commandId: "48484848-1010-4010-8010-101010101010",
        recipeIds: ["razorpay_new_order"],
        startedAt: NOW.getTime(),
        status: "running",
        targetDeployment: RELEASE_TARGET.expectedTargetDeployment,
        targetEnvironment: RELEASE_TARGET.expectedTargetEnvironment,
        targetRevision: RELEASE_TARGET.expectedTargetRevision,
      })
    );
    expect(await asAdmin.query(listActiveProductionTestRuns, {})).toHaveLength(1);
    const { run } = await asAdmin.action(resumeProductionTestRun, { runId });
    expect(run).toMatchObject({
      results: [{ recipeId: "razorpay_new_order", recordedEffects: [], status: "failed" }],
      status: "failed",
    });
    const history = await asAdmin.query(listProductionTestRuns, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(history.page).toEqual([
      expect.objectContaining({ recipeIds: ["razorpay_new_order"], status: "failed" }),
    ]);
  });

  test("skips a paused major feature without recordings or business writes", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, {
        ...RELEASE_TARGET,
        changes: [{ expectedRevision: 0, key: "ai.concierge", state: "disabled" }],
        commandId: "30303030-3030-4030-8030-303030303030",
        reason: "This target has not completed release setup.",
        restorationAfterMs: null,
      })
    ).rejects.toThrow("OPERATIONAL_CONTROL_RELEASE_SETUP_REQUIRED");
    await asAdmin.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "09090909-0909-4909-8909-090909090909",
      expectedRevision: 0,
      reason: "Prepare the local target for paused Test Lab proof.",
    });
    await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "inbound.crm_intake", state: "disabled" }],
      commandId: "08080808-0808-4808-8808-080808080808",
      reason: "Pause inbound leads before running its recording-only recipe.",
      restorationAfterMs: null,
    });

    const result = await asAdmin.action(runProductionTestRecipes, {
      ...RELEASE_TARGET,
      commandId: "07070707-0707-4707-8707-070707070707",
      recipeIds: ["inbound_leads"],
    });

    expect(result.run.results).toEqual([
      expect.objectContaining({
        recipeId: "inbound_leads",
        recordedEffects: [],
        status: "skipped",
      }),
    ]);
    const businessRows = await t.run(async (ctx) => ({
      handoffs: await ctx.db.query("crmHandoffEvents").collect(),
      intents: await ctx.db.query("inboundQueryIntents").collect(),
      notifications: await ctx.db.query("notifications").collect(),
    }));
    expect(businessRows).toEqual({ handoffs: [], intents: [], notifications: [] });
  });

  test("recovers an immutable active recipe run and rejects overlapping scope", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const command = {
      ...RELEASE_TARGET,
      commandId: "0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d",
      note: "Recover this immutable inbound run after a reload.",
      recipeIds: ["inbound_leads" as const],
    };
    const active = await asAdmin.mutation(beginProductionTestRun, command);
    expect(active.status).toBe("running");

    await expect(
      asAdmin.action(runProductionTestRecipes, {
        ...RELEASE_TARGET,
        commandId: "0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e",
        recipeIds: ["inbound_leads"],
      })
    ).rejects.toThrow("PRODUCTION_TEST_RUN_ALREADY_ACTIVE");

    const recovered = await asAdmin.action(runProductionTestRecipes, command);
    expect(recovered).toMatchObject({
      replayed: true,
      run: { note: command.note, status: "passed" },
    });
    expect(recovered.run.results).toHaveLength(1);
  });

  test("closes an interrupted Test Lab run after the recovery window", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const interrupted = await asAdmin.mutation(beginProductionTestRun, {
      ...RELEASE_TARGET,
      commandId: "06060606-0606-4606-8606-060606060606",
      recipeIds: ["inbound_leads"],
    });
    vi.setSystemTime(new Date(NOW.getTime() + 16 * 60 * 1000));

    const replacement = await asAdmin.action(runProductionTestRecipes, {
      ...RELEASE_TARGET,
      commandId: "05050505-0505-4505-8505-050505050505",
      recipeIds: ["inbound_leads"],
    });

    expect(replacement.run.status).toBe("passed");
    const previous = await t.run(async (ctx) =>
      ctx.db.get("productionTestRuns", interrupted.runId)
    );
    expect(previous).toMatchObject({
      results: [expect.objectContaining({ status: "failed" })],
      status: "failed",
    });
  });

  test("rejects invalid Test Lab commands, empty selections, duplicates, and replay conflicts", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const base = {
      ...RELEASE_TARGET,
      commandId: "04040404-0404-4404-8404-040404040404",
      note: "Immutable Test Lab command.",
      recipeIds: ["inbound_leads" as const],
    };

    await expect(
      asAdmin.mutation(beginProductionTestRun, { ...base, commandId: "invalid" })
    ).rejects.toThrow("INVALID_PRODUCTION_TEST_RUN");
    await expect(
      asAdmin.mutation(beginProductionTestRun, { ...base, recipeIds: [] })
    ).rejects.toThrow("INVALID_PRODUCTION_TEST_RUN");
    await expect(
      asAdmin.mutation(beginProductionTestRun, {
        ...base,
        recipeIds: ["inbound_leads", "inbound_leads"],
      })
    ).rejects.toThrow("INVALID_PRODUCTION_TEST_RUN");
    await asAdmin.mutation(beginProductionTestRun, base);
    await expect(
      asAdmin.mutation(beginProductionTestRun, {
        ...base,
        note: "Conflicting Test Lab replay.",
      })
    ).rejects.toThrow("PRODUCTION_TEST_COMMAND_CONFLICT");
  });

  test("retires coarse state without losing incident pauses or migration provenance", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: NOW.getTime(),
        activatedBy: "release-fixture",
        activatedByName: "Release fixture",
        key: "global",
        reason: "Existing deployment fixture.",
        revision: 1,
      });
      for (const [key, state, expiresAt] of [
        ["email.auth", "disabled", undefined],
        ["files.document_preview_worker", "enabled", undefined],
        ["jobs.scheduled", "safe_default", NOW.getTime() + 60_000],
        ["payments.razorpay", "enabled", undefined],
      ] as const) {
        await ctx.db.insert("operationalControlStates", {
          expiresAt,
          key,
          reason: "Existing paused state.",
          revision: 4,
          state,
          updatedAt: NOW.getTime(),
          updatedBy: "release-fixture",
          updatedByName: "Release fixture",
        });
      }
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const before = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(before.find((entry) => entry.key === "email.auth.verification")).toMatchObject({
      effectiveEnabled: false,
      revision: 0,
    });
    expect(before.find((entry) => entry.key === "jobs.cleanup_ai_runtime")).toMatchObject({
      effectiveEnabled: false,
      revision: 0,
    });

    const migrated = await t.mutation(migrateOperationalControlCatalog, {
      ...RELEASE_TARGET,
      addKeys: await missingKeys(t),
      commandId: "0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a",
      keepDisabled: [],
      reason: "Retire coarse controls and initialize the precise catalog.",
    });
    expect(migrated.initializedControlKeys).toHaveLength(53);
    const direct = await t.run(async (ctx) => ctx.db.query("operationalControlStates").collect());
    expect(direct.filter((row) => row.key === "email.auth.verification")).toHaveLength(1);
    expect(direct.find((row) => row.key === "email.auth.verification")).toMatchObject({
      reason: "Existing paused state.",
      revision: 4,
      state: "disabled",
      updatedBy: "release-fixture",
    });
    expect(direct.find((row) => row.key === "files.document_preview_preparation")).toMatchObject({
      revision: 4,
      state: "enabled",
    });
    expect(direct.find((row) => row.key === "jobs.cleanup_ai_runtime")).toMatchObject({
      expiresAt: NOW.getTime() + 60_000,
      revision: 4,
      state: "safe_default",
    });
    // The old provider's enabled switch is not handed on: they all start at normal behavior, off.
    expect(
      direct
        .filter((row) => CASHFREE_CONTROL_KEYS.some((key) => key === row.key))
        .map(({ key, revision, state }) => ({ key, revision, state }))
        .sort((left, right) => left.key.localeCompare(right.key))
    ).toEqual(CASHFREE_CONTROL_KEYS.map((key) => ({ key, revision: 1, state: "default" })));
    expect(
      direct.some((row) =>
        ["email.auth", "files.document_preview_worker", "jobs.scheduled"].includes(row.key)
      )
    ).toBe(false);
    // The retired payment row stays as it was, for a rollback to find.
    expect(direct.find((row) => row.key === "payments.razorpay")).toMatchObject({
      revision: 4,
      state: "enabled",
    });
  });

  test("projects retained legacy activity into the current evidence contract", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("operationalControlAuditEvents", {
        action: "global_set",
        actorId: "legacy-admin",
        actorName: "Legacy Admin",
        commandId: "legacy-command",
        controlKey: "payments.razorpay",
        createdAt: NOW.getTime(),
        reason: "Retained legacy evidence.",
      });
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));

    const activity = await asAdmin.query(listOperationalControlAudit, {
      paginationOpts: { cursor: null, numItems: 12 },
    });

    expect(activity.page).toContainEqual(
      expect.objectContaining({
        action: "global_set",
        changes: [],
        targetDeployment: "Legacy target not recorded",
        targetEnvironment: "legacy",
        targetRevision: "Legacy revision not recorded",
      })
    );
  });

  test("exposes the independently recoverable catalog with configured state separate from blocking", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));

    const catalog = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });

    expect(catalog).toHaveLength(53);
    expect(catalog.map((entry) => entry.key)).toEqual(
      expect.arrayContaining([
        "email.auth.verification",
        "email.auth.password_reset",
        "email.auth.staff_setup",
        "jobs.check_cl_sl_leave_lapse",
        "jobs.cleanup_ai_runtime",
        "jobs.cleanup_passenger_exports",
        "jobs.cleanup_portal_rate_limits",
        "jobs.cleanup_sacred_bharat_rate_limits",
        "jobs.maintain_google_drive",
        "jobs.purge_commercial_files",
        "jobs.purge_customer_app_sign_in_links",
        "jobs.purge_field_passport_audit",
        "jobs.purge_office_check_ins",
        "jobs.purge_passport_name_scans",
        "jobs.reconcile_crm_metrics",
        "jobs.reconcile_list_search",
        "jobs.reconcile_proposal_links",
        "jobs.reconcile_proposal_relations",
        "jobs.reconcile_query_commercial",
        "jobs.run_workflow_nudges",
        "jobs.stamp_finished_trips",
      ])
    );
  });

  test("applies a reviewed multi-control Production Change Set atomically", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "01010101-0101-4101-8101-010101010101",
      expectedRevision: 0,
      reason: "Prepare the release-owned control state for the change-set contract.",
    });
    const longReason = `Provider maintenance details:\n${"context ".repeat(90)}`;

    const applied = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [
        { expectedRevision: 1, key: "notifications.crm_bell", state: "disabled" },
        { expectedRevision: 1, key: "inbound.sales_bell", state: "enabled" },
      ],
      commandId: "02020202-0202-4202-8202-020202020202",
      reason: longReason,
      restorationAfterMs: null,
    });

    expect(applied).toMatchObject({ replayed: false });
    const catalog = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(catalog.find((entry) => entry.key === "notifications.crm_bell")).toMatchObject({
      configuredState: "paused",
      effectiveEnabled: false,
      revision: 2,
    });
    expect(catalog.find((entry) => entry.key === "inbound.sales_bell")).toMatchObject({
      blockedBy: ["notifications.crm_bell"],
      configuredState: "available",
      effectiveEnabled: false,
      revision: 2,
    });

    const history = await asAdmin.query(listOperationalChangeSets, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(history.page[0]).toMatchObject({
      _id: applied.changeSetId,
      changeCount: 2,
      reason: longReason.trim(),
      status: "applied",
    });

    await expect(
      asAdmin.mutation(applyOperationalChangeSet, {
        ...RELEASE_TARGET,
        changes: [
          { expectedRevision: 2, key: "notifications.crm_bell", state: "enabled" },
          { expectedRevision: 1, key: "inbound.sales_bell", state: "disabled" },
        ],
        commandId: "03030303-0303-4303-8303-030303030303",
        reason: "Reject the complete set when one expected revision is stale.",
        restorationAfterMs: null,
      })
    ).rejects.toThrow("STALE_OPERATIONAL_CHANGE_SET");
    const unchanged = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(unchanged.find((entry) => entry.key === "notifications.crm_bell")).toMatchObject({
      configuredState: "paused",
      revision: 2,
    });
  });

  test("rejects malformed change sets without evidence writes and enforces command replay identity", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "31313131-3131-4131-8131-313131313131",
      expectedRevision: 0,
      reason: "Prepare release state for change-set rejection proof.",
    });
    const validChange = {
      expectedRevision: 1,
      key: "ai.concierge" as const,
      state: "disabled" as const,
    };
    const base = {
      ...RELEASE_TARGET,
      changes: [validChange],
      commandId: "32323232-3232-4232-8232-323232323232",
      reason: "Pause Concierge for replay proof.",
      restorationAfterMs: null,
    };
    const before = await t.run(async (ctx) => ({
      audits: (await ctx.db.query("operationalControlAuditEvents").collect()).length,
      changeSets: (await ctx.db.query("operationalControlChangeSets").collect()).length,
    }));

    await expect(
      asAdmin.mutation(applyOperationalChangeSet, { ...base, commandId: "not-a-command" })
    ).rejects.toThrow("INVALID_OPERATIONAL_CONTROL_COMMAND");
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, { ...base, reason: "   " })
    ).rejects.toThrow("OPERATIONAL_CONTROL_REASON_REQUIRED");
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, { ...base, changes: [] })
    ).rejects.toThrow("INVALID_OPERATIONAL_CHANGE_SET");
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, {
        ...base,
        changes: [validChange, validChange],
      })
    ).rejects.toThrow("INVALID_OPERATIONAL_CHANGE_SET");
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, {
        ...base,
        restorationAfterMs: 60_000,
      })
    ).rejects.toThrow("INVALID_OPERATIONAL_CONTROL_EXPIRY");

    const afterRejections = await t.run(async (ctx) => ({
      audits: (await ctx.db.query("operationalControlAuditEvents").collect()).length,
      changeSets: (await ctx.db.query("operationalControlChangeSets").collect()).length,
    }));
    expect(afterRejections).toEqual(before);

    const applied = await asAdmin.mutation(applyOperationalChangeSet, base);
    await expect(asAdmin.mutation(applyOperationalChangeSet, base)).resolves.toEqual({
      ...applied,
      replayed: true,
    });
    await expect(
      asAdmin.mutation(applyOperationalChangeSet, {
        ...base,
        reason: "A conflicting retry must not reuse the command.",
      })
    ).rejects.toThrow("OPERATIONAL_CONTROL_COMMAND_CONFLICT");
  });

  test("automatically restores the complete preceding state once", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "04040404-0404-4404-8404-040404040404",
      expectedRevision: 0,
      reason: "Prepare the release-owned control state for restoration proof.",
    });
    const applied = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [
        { expectedRevision: 1, key: "ai.concierge", state: "disabled" },
        { expectedRevision: 1, key: "email.crm_workflow", state: "disabled" },
      ],
      commandId: "05050505-0505-4505-8505-050505050505",
      reason: "Pause two capabilities during a bounded provider investigation.",
      restorationAt: NOW.getTime() + 30 * 60 * 1000,
    });
    expect(applied.restorationAt).toBe(NOW.getTime() + 30 * 60 * 1000);
    if (applied.restorationAt === null) {
      throw new Error("Expected the server-authoritative restoration deadline.");
    }

    vi.setSystemTime(new Date(applied.restorationAt + 1));
    const restored = await t.mutation(restoreOperationalChangeSet, {
      changeSetId: applied.changeSetId,
    });
    expect(restored).toMatchObject({ replayed: false, status: "restored" });
    await expect(
      t.mutation(restoreOperationalChangeSet, { changeSetId: applied.changeSetId })
    ).resolves.toMatchObject({ replayed: true, status: "restored" });

    const catalog = await asAdmin.query(listOperationalControls, {
      at: applied.restorationAt + 1,
    });
    expect(catalog.find((entry) => entry.key === "ai.concierge")).toMatchObject({
      configuredState: "normal",
      effectiveEnabled: true,
    });
    expect(catalog.find((entry) => entry.key === "email.crm_workflow")).toMatchObject({
      configuredState: "normal",
      effectiveEnabled: true,
    });
  });

  test("allows one-shot Undo only for the latest still-current Production Change Set", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "06060606-0606-4606-8606-060606060606",
      expectedRevision: 0,
      reason: "Prepare the release-owned control state for Undo proof.",
    });
    const applied = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "ai.journey_planner", state: "disabled" }],
      commandId: "07070707-0707-4707-8707-070707070707",
      reason: "Pause Journey Planner while checking its provider contract.",
      restorationAfterMs: null,
    });

    const undone = await asAdmin.mutation(undoOperationalChangeSet, {
      ...RELEASE_TARGET,
      changeSetId: applied.changeSetId,
      commandId: "08080808-0808-4808-8808-080808080808",
      reason: "Resume the preceding Journey Planner behavior after review.",
    });
    expect(undone).toMatchObject({ changeSetId: applied.changeSetId, replayed: false });
    await expect(
      asAdmin.mutation(undoOperationalChangeSet, {
        ...RELEASE_TARGET,
        changeSetId: applied.changeSetId,
        commandId: "09090909-0909-4909-8909-090909090909",
        reason: "A completed Undo cannot be repeated.",
      })
    ).rejects.toThrow("OPERATIONAL_CHANGE_SET_UNDO_UNAVAILABLE");

    const catalog = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(catalog.find((entry) => entry.key === "ai.journey_planner")).toMatchObject({
      configuredState: "normal",
      effectiveEnabled: true,
    });
    const activity = await asAdmin.query(listOperationalControlAudit, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(activity.page.map((event) => event.action)).toEqual([
      "change_set_undone",
      "change_set_applied",
      "plane_activated",
    ]);
    expect(activity.page[0]).toMatchObject({
      changes: [{ key: "ai.journey_planner" }],
      targetDeployment: RELEASE_TARGET.expectedTargetDeployment,
      targetEnvironment: RELEASE_TARGET.expectedTargetEnvironment,
      targetRevision: RELEASE_TARGET.expectedTargetRevision,
    });
  });

  test("lists safe missing-state behavior for Admin while denying Directors", async () => {
    const t = createHarness();
    await seedStaff(t);
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const asDirector = t.withIdentity(identity("auth_director", "director@citius.test"));

    const catalog = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(catalog.find((entry) => entry.key === "inbound.crm_intake")).toMatchObject({
      availability: "available",
      effectiveEnabled: true,
      revision: 0,
      source: "pre_activation_standard",
      state: "missing",
    });
    expect(catalog.find((entry) => entry.key === "email.crm_workflow")).toMatchObject({
      availability: "available",
      effectiveEnabled: true,
      revision: 0,
      source: "pre_activation_standard",
      state: "missing",
    });
    expect(
      catalog
        .filter((entry) => entry.availability === "available" && entry.standardEnabled)
        .every((entry) => entry.effectiveEnabled === true)
    ).toBe(true);
    // The data retention jobs are off by default, even before the control plane is active.
    const retentionKeys = new Set<string>(RETENTION_JOB_CONTROLS.map(([, key]) => key));
    expect(
      catalog
        .filter((entry) => retentionKeys.has(entry.key))
        .sort((left, right) => left.key.localeCompare(right.key))
        .map(({ effectiveEnabled, key, standardEnabled }) => ({
          effectiveEnabled,
          key,
          standardEnabled,
        }))
    ).toEqual(
      RETENTION_JOB_CONTROLS.map(([, key]) => ({
        effectiveEnabled: false,
        key,
        standardEnabled: false,
      })).sort((left, right) => left.key.localeCompare(right.key))
    );
    expect(catalog.find((entry) => entry.key === "jobs.cleanup_ai_runtime")).toMatchObject({
      availability: "available",
      effectiveEnabled: true,
      source: "pre_activation_standard",
    });
    await expect(asDirector.query(listOperationalControls, { at: NOW.getTime() })).rejects.toThrow(
      "FORBIDDEN"
    );
  });

  test("binds release-only setup to the exact target and records one atomic activation", async () => {
    const t = createHarness();
    await seedStaff(t);

    await expect(
      t.mutation(activateOperationalControlPlane, {
        ...RELEASE_TARGET,
        commandId: "10101010-1010-4010-8010-101010101010",
        expectedRevision: 0,
        expectedTargetDeployment: "wrong-target",
        reason: "This target mismatch must not initialize any live controls.",
      })
    ).rejects.toThrow("OPERATIONAL_CONTROL_TARGET_MISMATCH");

    const activated = await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "11111111-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the exact local release target for source verification.",
    });
    expect(activated.initializedControlKeys).toHaveLength(53);
    const persisted = await t.run(async (ctx) => ({
      audits: await ctx.db.query("operationalControlAuditEvents").collect(),
      markers: await ctx.db.query("operationalControlPlaneState").collect(),
      states: await ctx.db.query("operationalControlStates").collect(),
    }));
    expect(persisted.markers).toHaveLength(1);
    expect(persisted.states).toHaveLength(53);
    expect(persisted.audits).toContainEqual(
      expect.objectContaining({ action: "plane_activated", actorName: "Release setup" })
    );
  });

  test("offers Undo only for the newest still-current change set, including disjoint controls", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "12121212-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for latest-Undo proof.",
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const first = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "ai.concierge", state: "disabled" }],
      commandId: "13131313-1010-4010-8010-101010101010",
      reason: "Pause Concierge before a separate Journey Planner decision.",
      restorationAfterMs: null,
    });
    vi.setSystemTime(new Date(NOW.getTime() + 1));
    const second = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "ai.journey_planner", state: "disabled" }],
      commandId: "14141414-1010-4010-8010-101010101010",
      reason: "Pause Journey Planner as the latest operational decision.",
      restorationAfterMs: null,
    });

    const history = await asAdmin.query(listOperationalChangeSets, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(history.page.filter((row) => row.undoAvailable)).toHaveLength(1);
    expect(history.page.find((row) => row.undoAvailable)?._id).toBe(second.changeSetId);
    await expect(
      asAdmin.mutation(undoOperationalChangeSet, {
        ...RELEASE_TARGET,
        changeSetId: first.changeSetId,
        commandId: "15151515-1010-4010-8010-101010101010",
        reason: "Historical disjoint changes must remain view-only.",
      })
    ).rejects.toThrow("OPERATIONAL_CHANGE_SET_UNDO_UNAVAILABLE");
  });

  test("shows temporary state and records a diagnosable all-or-nothing restoration conflict", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "16161616-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for restoration-conflict proof.",
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    const restorationAt = NOW.getTime() + 30 * 60 * 1000;
    const applied = await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [
        { expectedRevision: 1, key: "ai.concierge", state: "disabled" },
        { expectedRevision: 1, key: "ai.journey_planner", state: "disabled" },
      ],
      commandId: "17171717-1010-4010-8010-101010101010",
      reason: "Temporarily pause both AI entry points and restore them together.",
      restorationAfterMs: 30 * 60 * 1000,
    });
    const temporaryCatalog = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
    expect(temporaryCatalog.find((row) => row.key === "ai.concierge")?.expiresAt).toBe(
      restorationAt
    );

    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (index) => index.eq("key", "ai.journey_planner"))
        .unique();
      if (!row) {
        throw new Error("Expected Journey Planner state.");
      }
      await ctx.db.patch("operationalControlStates", row._id, { revision: row.revision + 1 });
    });
    vi.setSystemTime(new Date(restorationAt + 1));
    await expect(
      t.mutation(restoreOperationalChangeSet, { changeSetId: applied.changeSetId })
    ).resolves.toMatchObject({ status: "restoration_failed" });

    const evidence = await t.run(async (ctx) => ({
      audits: await ctx.db.query("operationalControlAuditEvents").collect(),
      states: await ctx.db.query("operationalControlStates").collect(),
    }));
    expect(evidence.audits).toContainEqual(
      expect.objectContaining({
        action: "change_set_restoration_failed",
        changeSetId: applied.changeSetId,
      })
    );
    expect(evidence.states.find((row) => row.key === "ai.concierge")).toMatchObject({
      changeSetId: applied.changeSetId,
      state: "disabled",
    });
  });

  test("resolves each scheduled job independently at its real execution gateway", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "18181818-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for individual scheduled-job proof.",
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [{ expectedRevision: 1, key: "jobs.cleanup_ai_runtime", state: "disabled" }],
      commandId: "19191919-1010-4010-8010-101010101010",
      reason: "Pause only AI cleanup while leaving the other eleven scheduled jobs available.",
      restorationAfterMs: null,
    });

    expect(
      await t.mutation(resolveOperationalControlsForGateway, {
        gatewaySecret: GATEWAY_SECRET,
        keys: ["jobs.cleanup_ai_runtime", "jobs.cleanup_passenger_exports"],
      })
    ).toMatchObject({
      controls: [
        { enabled: false, key: "jobs.cleanup_ai_runtime" },
        { enabled: true, key: "jobs.cleanup_passenger_exports" },
      ],
    });
  });

  test("keeps normal mixed-deployment gateway calls compatible while retiring test overrides", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: NOW.getTime(),
        activatedBy: "release-fixture",
        activatedByName: "Release fixture",
        key: "global",
        reason: "Mixed deployment fixture.",
        revision: 1,
      });
      await ctx.db.insert("operationalControlStates", {
        key: "email.auth",
        reason: "Pause authentication email during the rolling deployment.",
        revision: 2,
        state: "disabled",
        updatedAt: NOW.getTime(),
        updatedBy: "release-fixture",
        updatedByName: "Release fixture",
      });
    });

    await expect(
      t.mutation(resolveOperationalControlsForGateway, {
        gatewaySecret: GATEWAY_SECRET,
        keys: ["email.auth"],
        synthetic: false,
      })
    ).resolves.toMatchObject({
      controls: [{ enabled: false, key: "email.auth" }],
    });
    await expect(
      t.mutation(resolveOperationalControlsForGateway, {
        gatewaySecret: GATEWAY_SECRET,
        keys: ["email.auth.verification"],
      })
    ).resolves.toMatchObject({
      controls: [{ enabled: false, key: "email.auth.verification" }],
    });
    await expect(
      t.mutation(resolveOperationalControlsForGateway, {
        gatewaySecret: GATEWAY_SECRET,
        keys: ["email.auth"],
        synthetic: true,
      })
    ).rejects.toThrow("OPERATIONAL_TEST_OVERRIDE_RETIRED");
  });

  describe("Cashfree switches", () => {
    const paymentKeys = [...CASHFREE_CONTROL_KEYS, ...RETIRED_PAYMENT_CONTROL_KEYS];
    const resolvePayments = async (t: ReturnType<typeof createHarness>) => {
      const { controls } = await t.mutation(resolveOperationalControlsForGateway, {
        gatewaySecret: GATEWAY_SECRET,
        keys: paymentKeys,
      });
      return Object.fromEntries(controls.map((control) => [control.key, control.enabled]));
    };
    const allOff = Object.fromEntries(paymentKeys.map((key) => [key, false]));
    const activatePlane = (t: ReturnType<typeof createHarness>) =>
      t.run((ctx) =>
        ctx.db.insert("operationalControlPlaneState", {
          activatedAt: NOW.getTime(),
          activatedBy: "release-fixture",
          activatedByName: "Release fixture",
          key: "global",
          reason: "Existing deployment fixture.",
          revision: 1,
        })
      );
    const storeState = (
      t: ReturnType<typeof createHarness>,
      key: string,
      state: "default" | "enabled" | "safe_default",
      expiresAt?: number
    ) =>
      t.run((ctx) =>
        ctx.db.insert("operationalControlStates", {
          expiresAt,
          key,
          reason: "Stored state fixture.",
          revision: 4,
          state,
          updatedAt: NOW.getTime(),
          updatedBy: "release-fixture",
          updatedByName: "Release fixture",
        })
      );

    test("stay off before activation, even over an enabled switch of the old provider", async () => {
      const t = createHarness();
      expect(await resolvePayments(t)).toEqual(allOff);
      for (const key of RETIRED_PAYMENT_CONTROL_KEYS) {
        await storeState(t, key, "enabled");
      }
      expect(await resolvePayments(t)).toEqual(allOff);
    });

    test("stay off after activation without a row, beside enabled old rows, and after the catalog migration", async () => {
      const t = createHarness();
      await seedStaff(t);
      await activatePlane(t);
      expect(await resolvePayments(t)).toEqual(allOff);
      for (const key of RETIRED_PAYMENT_CONTROL_KEYS) {
        await storeState(t, key, "enabled");
      }
      expect(await resolvePayments(t)).toEqual(allOff);
      await t.mutation(migrateOperationalControlCatalog, {
        ...RELEASE_TARGET,
        addKeys: await missingKeys(t),
        commandId: "41414141-1010-4010-8010-101010101010",
        keepDisabled: [],
        reason: "Add the Cashfree switches beside the old rows.",
      });
      expect(await resolvePayments(t)).toEqual(allOff);

      const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
      const listed = await asAdmin.query(listOperationalControls, { at: NOW.getTime() });
      expect(
        listed
          .filter((entry) => entry.key.startsWith("payments."))
          .map(({ effectiveEnabled, key, standardEnabled, state }) => ({
            effectiveEnabled,
            key,
            standardEnabled,
            state,
          }))
      ).toEqual(
        [...CASHFREE_CONTROL_KEYS, "payments.payment_review"].map((key) => ({
          effectiveEnabled: false,
          key,
          standardEnabled: false,
          state: "default",
        }))
      );
    });

    test.each([
      ["default", undefined, 1],
      ["safe_default", undefined, 1],
      ["enabled", NOW.getTime() - 1, 1],
      ["enabled", undefined, 2],
    ] as const)(
      "stay off for a stored %s state (expiry %s, %s rows)",
      async (state, expiresAt, copies) => {
        const t = createHarness();
        await activatePlane(t);
        for (const key of CASHFREE_CONTROL_KEYS) {
          for (let copy = 0; copy < copies; copy += 1) {
            await storeState(t, key, state, expiresAt);
          }
        }
        expect(await resolvePayments(t)).toEqual(allOff);
      }
    );

    test("turn on one at a time, only by an Admin's own change", async () => {
      const t = createHarness();
      await seedStaff(t);
      await t.mutation(activateOperationalControlPlane, {
        ...RELEASE_TARGET,
        commandId: "42424242-1010-4010-8010-101010101010",
        expectedRevision: 0,
        reason: "Initialize the local release target for the Cashfree switches.",
      });
      expect(await resolvePayments(t)).toEqual(allOff);
      const change = {
        ...RELEASE_TARGET,
        changes: [
          {
            expectedRevision: 1,
            key: "payments.cashfree_payment_links" as const,
            state: "enabled" as const,
          },
        ],
        commandId: "43434343-1010-4010-8010-101010101010",
        reason: "Start payment links.",
        restorationAfterMs: null,
      };
      await expect(
        t
          .withIdentity(identity("auth_director", "director@citius.test"))
          .mutation(applyOperationalChangeSet, change)
      ).rejects.toThrow("FORBIDDEN");
      expect(await resolvePayments(t)).toEqual(allOff);
      await t
        .withIdentity(identity("auth_admin", "admin@citius.test"))
        .mutation(applyOperationalChangeSet, change);
      expect(await resolvePayments(t)).toEqual({
        ...allOff,
        "payments.cashfree_payment_links": true,
      });
    });

    test("keep the history of the old switches readable and beyond undo", async () => {
      const t = createHarness();
      await seedStaff(t);
      await activatePlane(t);
      const oldKey = "payments.razorpay_new_order";
      await t.run(async (ctx) => {
        const target = {
          targetDeployment: RELEASE_TARGET.expectedTargetDeployment,
          targetEnvironment: RELEASE_TARGET.expectedTargetEnvironment,
          targetRevision: RELEASE_TARGET.expectedTargetRevision,
        };
        const auditEventId = await ctx.db.insert("operationalControlAuditEvents", {
          action: "change_set_applied",
          actorId: "auth_admin",
          actorName: "Admin",
          commandId: "44444444-1010-4010-8010-101010101010",
          createdAt: NOW.getTime(),
          reason: "Paused the old provider.",
          ...target,
        });
        const changeSetId = await ctx.db.insert("operationalControlChangeSets", {
          appliedAt: NOW.getTime(),
          appliedBy: "auth_admin",
          appliedByName: "Admin",
          auditEventId,
          changes: [
            {
              after: { state: "disabled" },
              appliedRevision: 5,
              before: { state: "default" },
              beforeRevision: 4,
              key: oldKey,
            },
          ],
          commandId: "44444444-1010-4010-8010-101010101010",
          reason: "Paused the old provider.",
          status: "applied",
          ...target,
        });
        await ctx.db.patch("operationalControlAuditEvents", auditEventId, { changeSetId });
        await ctx.db.insert("operationalControlStates", {
          changeSetId,
          key: oldKey,
          reason: "Paused the old provider.",
          revision: 5,
          state: "disabled",
          updatedAt: NOW.getTime(),
          updatedBy: "auth_admin",
          updatedByName: "Admin",
        });
      });
      const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
      const paginationOpts = { cursor: null, numItems: 10 };
      const history = await asAdmin.query(listOperationalChangeSets, { paginationOpts });
      expect(history.page).toEqual([
        expect.objectContaining({
          changes: [expect.objectContaining({ key: oldKey })],
          undoAvailable: false,
        }),
      ]);
      const audit = await asAdmin.query(listOperationalControlAudit, { paginationOpts });
      expect(audit.page[0]?.changes).toEqual([expect.objectContaining({ key: oldKey })]);
    });
  });

  test("suppresses and records every one of the twenty-six scheduled jobs at execution time", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "20202020-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for all scheduled-job enforcement proof.",
    });
    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: SCHEDULED_JOB_CONTROLS.map(([, key]) => ({
        expectedRevision: 1,
        key,
        state: "disabled" as const,
      })),
      commandId: "21212121-1010-4010-8010-101010101010",
      reason: "Pause all twenty-six job dispatches together to prove each named execution gate.",
      restorationAfterMs: null,
    });

    for (const [job] of SCHEDULED_JOB_CONTROLS) {
      await expect(t.action(runScheduledJob, { job })).resolves.toEqual({ executed: false });
    }
    const receipts = await t.run(async (ctx) =>
      ctx.db.query("operationalEffectReceipts").collect()
    );
    expect(receipts).toHaveLength(26);
    expect(new Set(receipts.map((receipt) => receipt.controlKey))).toEqual(
      new Set(SCHEDULED_JOB_CONTROLS.map(([, key]) => key))
    );
    expect(receipts.every((receipt) => receipt.disposition === "suppressed")).toBe(true);
  });
  test("keeps every data retention job off until the owner switches it on", async () => {
    const t = createHarness();
    await seedStaff(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("activityLogs", {
        action: "updated",
        actorId: "synthetic-actor",
        actorName: "Synthetic Actor",
        createdAt: NOW.getTime() - 800 * 24 * 60 * 60 * 1000,
        entityType: "traveller",
        message: "synthetic old log",
      });
    });
    const logs = () => t.run(async (ctx) => (await ctx.db.query("activityLogs").collect()).length);

    // Before the control plane is active: off, nothing deleted.
    for (const [job] of RETENTION_JOB_CONTROLS) {
      await expect(t.action(runScheduledJob, { job })).resolves.toEqual({ executed: false });
    }
    await t.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: "30303030-1010-4010-8010-101010101010",
      expectedRevision: 0,
      reason: "Initialize the local release target for retention default proof.",
    });
    // After activation, at Normal Behavior: still off.
    for (const [job] of RETENTION_JOB_CONTROLS) {
      await expect(t.action(runScheduledJob, { job })).resolves.toEqual({ executed: false });
    }
    expect(await logs()).toBe(1);

    const asAdmin = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await asAdmin.mutation(applyOperationalChangeSet, {
      ...RELEASE_TARGET,
      changes: [
        { expectedRevision: 1, key: "jobs.purge_activity_logs", state: "enabled" as const },
      ],
      commandId: "31313131-1010-4010-8010-101010101010",
      reason: "Owner reviewed the activity log dry run and switched the job on.",
      restorationAfterMs: null,
    });
    await expect(t.action(runScheduledJob, { job: "purge_activity_logs" })).resolves.toEqual({
      executed: true,
    });
    expect(await logs()).toBe(0);
    await expect(t.action(runScheduledJob, { job: "purge_passport_scans" })).resolves.toEqual({
      executed: false,
    });
  });
});

describe("Trip passports and what deletes them", () => {
  const PASSPORTS = "files.trip_passports";
  const DELETION = "jobs.purge_passport_scans";
  const DRIVE = "jobs.maintain_google_drive";
  type State = "default" | "disabled" | "enabled";

  async function admin() {
    const t = createHarness();
    await seedStaff(t);
    const as = t.withIdentity(identity("auth_admin", "admin@citius.test"));
    await as.mutation(activateOperationalControlPlane, {
      ...RELEASE_TARGET,
      commandId: crypto.randomUUID(),
      expectedRevision: 0,
      reason: "Prepare the local target.",
    });
    const stateOf = (key: string) =>
      t.run((ctx) =>
        ctx.db
          .query("operationalControlStates")
          .withIndex("by_key", (q) => q.eq("key", key))
          .unique()
      );
    const set = async (
      states: Partial<Record<OperationalControlKey, State>>,
      restorationAfterMs: number | null = null
    ) => {
      // SAFETY: the keys of `states` are operational control keys by its type.
      const entries = Object.entries(states) as [OperationalControlKey, State][];
      return await as.mutation(applyOperationalChangeSet, {
        ...RELEASE_TARGET,
        changes: await Promise.all(
          entries.map(async ([key, state]) => ({
            expectedRevision: (await stateOf(key))?.revision ?? 0,
            key,
            state,
          }))
        ),
        commandId: crypto.randomUUID(),
        reason: "Trip passports.",
        restorationAfterMs,
      });
    };
    return { as, set, stateOf, t };
  }

  test("cannot be switched on without the deletion, nor the deletion off while they are on", async () => {
    const { set, stateOf } = await admin();
    await expect(set({ [PASSPORTS]: "enabled" })).rejects.toThrow("Passport scan retention");
    await expect(
      set({ [DELETION]: "enabled", [DRIVE]: "disabled", [PASSPORTS]: "enabled" })
    ).rejects.toThrow("Google Drive cleanup");
    expect((await stateOf(PASSPORTS))?.state).toBe("default");
    // All in one change, as an Admin may do it.
    await set({ [DELETION]: "enabled", [PASSPORTS]: "enabled" });
    for (const off of [
      { [DELETION]: "disabled" },
      { [DELETION]: "default" },
      { [DRIVE]: "disabled" },
    ] satisfies Partial<Record<OperationalControlKey, State>>[]) {
      await expect(set(off)).rejects.toThrow("switch Trip passports off first");
    }
    expect((await stateOf(DELETION))?.state).toBe("enabled");
    await set({ [PASSPORTS]: "disabled" });
    await set({ [DELETION]: "disabled" });
  });

  test("an undo or the end of a temporary change does not get around it", async () => {
    vi.useFakeTimers();
    try {
      const { as, set, stateOf, t } = await admin();
      const halfAnHour = 30 * 60 * 1000;
      const { changeSetId } = await set({ [DELETION]: "enabled" }, halfAnHour);
      await set({ [PASSPORTS]: "enabled" });
      vi.setSystemTime(Date.now() + halfAnHour + 1);
      expect(await t.mutation(restoreOperationalChangeSet, { changeSetId })).toMatchObject({
        status: "restoration_failed",
      });
      expect((await stateOf(DELETION))?.state).toBe("enabled");

      await set({ [PASSPORTS]: "disabled" });
      await set({ [DELETION]: "disabled" });
      const off = await set({ [PASSPORTS]: "default" });
      expect(off.replayed).toBe(false);
      const both = await set({ [DELETION]: "enabled", [PASSPORTS]: "enabled" });
      // Both go back together, so nothing is left on without the deletion.
      await as.mutation(undoOperationalChangeSet, {
        ...RELEASE_TARGET,
        changeSetId: both.changeSetId,
        commandId: crypto.randomUUID(),
        reason: "Not yet.",
      });
      expect((await stateOf(PASSPORTS))?.state).toBe("default");
      expect((await stateOf(DELETION))?.state).toBe("disabled");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("adding switches at a release", () => {
  const NUDGES = "jobs.run_workflow_nudges";
  const OURS = ["files.trip_passports", "operations.automatic_rooms"] as const;
  /** The switches of the release before ours that live has no row for (read on 31 December 2026). */
  const WAITING = [
    "customer.arrival_pack",
    "messages.customer_phone",
    "messages.trip_reminders",
    "payments.customer_invoice_payments",
  ];

  /** Live as it is: one row for every other switch, the nudges switched off by hand. */
  async function live(
    nudges: "absent" | "default" | "disabled" | "expiring" | "twice" = "disabled"
  ) {
    const t = createHarness();
    const waiting = new Set<string>([...OURS, ...WAITING]);
    await t.run(async (ctx) => {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: 1,
        activatedBy: "fixture",
        activatedByName: "Fixture",
        key: "global",
        reason: "Fixture",
        revision: 1,
      });
      const row = (key: string, state: "default" | "disabled", expiresAt?: number) =>
        ctx.db.insert("operationalControlStates", {
          expiresAt,
          key,
          reason: "As on live.",
          revision: 3,
          state,
          updatedAt: 1,
          updatedBy: "fixture",
          updatedByName: "Fixture",
        });
      await Promise.all(
        OPERATIONAL_CONTROL_CATALOG.filter(({ key }) => key !== NUDGES && !waiting.has(key)).map(
          ({ key }) => row(key, "default")
        )
      );
      if (nudges !== "absent") {
        const end = nudges === "expiring" ? Date.now() + 60_000 : undefined;
        await row(NUDGES, nudges === "default" ? "default" : "disabled", end);
      }
      if (nudges === "twice") {
        await row(NUDGES, "disabled");
      }
    });
    const rows = () => t.run((ctx) => ctx.db.query("operationalControlStates").collect());
    const isOn = (key: OperationalControlKey) =>
      t.run(async (ctx) => (await resolveOperationalControl(ctx, key, { at: Date.now() })).enabled);
    const add = (
      addKeys: OperationalControlKey[],
      keepDisabled: OperationalControlKey[] = [NUDGES]
    ) =>
      t.mutation(migrateOperationalControlCatalog, {
        ...RELEASE_TARGET,
        addKeys,
        commandId: crypto.randomUUID(),
        keepDisabled,
        reason: "Add the switches of this release.",
      });
    return { add, isOn, rows, t };
  }

  test("live's state: exactly the named ones are added, all off, and no other row changes", async () => {
    const { add, isOn, rows, t } = await live();
    const before = await rows();
    const { missing } = await t.query(inspectOperationalControlCatalog, { at: Date.now() });
    expect(missing.filter(({ onAfter, onNow }) => onAfter || onNow)).toEqual([]);
    expect(missing.map(({ key }) => key)).toEqual(expect.arrayContaining([...OURS]));
    expect(await rows()).toEqual(before);

    const { initializedControlKeys } = await add(missing.map(({ key }) => key));
    expect(initializedControlKeys).toHaveLength(missing.length);
    for (const { key } of missing) {
      expect(await isOn(key)).toBe(false);
    }
    expect(await isOn(NUDGES)).toBe(false);
    const old = new Set(before.map(({ _id }) => _id));
    expect((await rows()).filter(({ _id }) => old.has(_id))).toEqual(before);
  });

  test("a switch without a row that nobody named: refused by name, and still off", async () => {
    const { add, isOn, rows, t } = await live("absent");
    const before = await rows();
    const { missing } = await t.query(inspectOperationalControlCatalog, { at: Date.now() });
    // The trap: off without a row, on with one.
    expect(missing).toContainEqual({ key: NUDGES, onAfter: true, onNow: false });
    const others = missing.map(({ key }) => key).filter((key) => key !== NUDGES);
    await expect(add(others, [])).rejects.toThrow(NUDGES);
    // Naming it does not help while it has to stay off.
    await expect(add([...others, NUDGES])).rejects.toThrow("have to be switched off");
    expect(await rows()).toEqual(before);
    expect(await isOn(NUDGES)).toBe(false);
  });

  test("a named switch that has a row already is refused by name", async () => {
    const { add, rows, t } = await live();
    const before = await rows();
    await expect(add([...(await missingKeys(t)), "jobs.purge_activity_logs"])).rejects.toThrow(
      "have a row already: jobs.purge_activity_logs"
    );
    expect(await rows()).toEqual(before);
  });

  test.each(["default", "expiring", "twice"] as const)(
    "a switch that has to stay off, stored as %s: refused, nothing changes",
    async (nudges) => {
      const { add, rows, t } = await live(nudges);
      const before = await rows();
      await expect(add(await missingKeys(t))).rejects.toThrow(NUDGES);
      expect(await rows()).toEqual(before);
    }
  );
});
