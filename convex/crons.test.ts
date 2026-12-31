import { describe, expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { FunctionReference } from "convex/server";
import type { ActionCtx } from "./_generated/server";
import { fiscalYearEndingOn31March, isClSlLapseDay } from "./crm/leaveLapse";
import crons from "./crons";
import {
  executeScheduledJobBoundary,
  runControlledScheduledJob,
  SCHEDULED_JOBS,
} from "./operationalScheduledJobs";

interface SerializedCron {
  args: unknown[];
  name: string;
  schedule: Record<string, number | string>;
}

interface ScheduledJobMutationArgs {
  blockedBy?: string[];
  disposition?: "created" | "failed" | "suppressed";
  effectId?: string;
  enabled?: boolean;
  key?: string;
  reason?: string;
}

const EXPECTED_CRONS = {
  "anonymise past travellers": {
    args: [{}],
    name: "operationalScheduledJobs:anonymisePastTravellers",
    schedule: { cron: "15 22 * * 0", type: "cron" },
  },
  "check cl-sl leave lapse": {
    args: [{}],
    name: "operationalScheduledJobs:checkClSlLeaveLapse",
    schedule: { cron: "30 18 * * *", type: "cron" },
  },
  "clean expired ai runtime data": {
    args: [{}],
    name: "operationalScheduledJobs:cleanupAiRuntime",
    schedule: { cron: "15 2 * * *", type: "cron" },
  },
  "clean expired passenger exports": {
    args: [{}],
    name: "operationalScheduledJobs:cleanupPassengerExports",
    schedule: { minutes: 15, type: "interval" },
  },
  "clean expired portal rate limits": {
    args: [{}],
    name: "operationalScheduledJobs:cleanupPortalRateLimits",
    schedule: { hours: 1, type: "interval" },
  },
  "clean expired sacred bharat rate limits": {
    args: [{}],
    name: "operationalScheduledJobs:cleanupSacredBharatRateLimits",
    schedule: { hours: 1, type: "interval" },
  },
  "issue pending booking invoices": {
    args: [{}],
    name: "operationalScheduledJobs:issuePendingBookingInvoices",
    schedule: { hours: 1, type: "interval" },
  },
  "look for payments that do not match": {
    args: [{}],
    name: "crm/paymentReviewJob:run",
    schedule: { minutes: 10, type: "interval" },
  },
  "maintain google drive": {
    args: [{}],
    name: "operationalScheduledJobs:maintainGoogleDrive",
    schedule: { minutes: 15, type: "interval" },
  },
  "purge activity logs after a year": {
    args: [{}],
    name: "operationalScheduledJobs:purgeActivityLogs",
    schedule: { cron: "30 21 * * *", type: "cron" },
  },
  "purge customer app sign-in requests": {
    args: [{}],
    name: "operationalScheduledJobs:purgeCustomerAppSignInLinks",
    schedule: { cron: "15 20 * * *", type: "cron" },
  },
  "purge expired commercial files": {
    args: [{}],
    name: "operationalScheduledJobs:purgeCommercialFiles",
    schedule: { cron: "15 4 * * *", type: "cron" },
  },
  "purge expired office check-ins": {
    args: [{}],
    name: "operationalScheduledJobs:purgeOfficeCheckIns",
    schedule: { cron: "0 21 * * *", type: "cron" },
  },
  "purge field passport audit after trips": {
    args: [{}],
    name: "operationalScheduledJobs:purgeFieldPassportAudit",
    schedule: { cron: "0 19 * * *", type: "cron" },
  },
  "purge inactive customer accounts": {
    args: [{}],
    name: "operationalScheduledJobs:purgeInactiveCustomerAccounts",
    schedule: { cron: "45 22 * * 0", type: "cron" },
  },
  "purge old traveller feedback": {
    args: [{}],
    name: "operationalScheduledJobs:purgeOldFeedback",
    schedule: { cron: "0 22 * * 0", type: "cron" },
  },
  "purge passport name scans": {
    args: [{}],
    name: "operationalScheduledJobs:purgePassportNameScans",
    schedule: { cron: "30 20 * * *", type: "cron" },
  },
  "purge passport scans after trips": {
    args: [{}],
    name: "operationalScheduledJobs:purgePassportScans",
    schedule: { cron: "15 19 * * *", type: "cron" },
  },
  "purge unconverted enquiries": {
    args: [{}],
    name: "operationalScheduledJobs:purgeUnconvertedEnquiries",
    schedule: { cron: "45 21 * * *", type: "cron" },
  },
  "reconcile bounded crm metrics": {
    args: [{}],
    name: "operationalScheduledJobs:reconcileCrmMetrics",
    schedule: { minutes: 15, type: "interval" },
  },
  "reconcile crm list search text": {
    args: [{}],
    name: "operationalScheduledJobs:reconcileListSearch",
    schedule: { hours: 1, type: "interval" },
  },
  "reconcile proposal link projections": {
    args: [{}],
    name: "operationalScheduledJobs:reconcileProposalLinks",
    schedule: { hours: 1, type: "interval" },
  },
  "reconcile proposal relation summaries": {
    args: [{}],
    name: "operationalScheduledJobs:reconcileProposalRelations",
    schedule: { hours: 1, type: "interval" },
  },
  "reconcile query commercial projections": {
    args: [{}],
    name: "operationalScheduledJobs:reconcileQueryCommercial",
    schedule: { hours: 1, type: "interval" },
  },
  "retire old bookings and invoices": {
    args: [{}],
    name: "operationalScheduledJobs:retireFinancialRecords",
    schedule: { cron: "30 22 * * 0", type: "cron" },
  },
  "run portal workflow nudges": {
    args: [{}],
    name: "operationalScheduledJobs:runWorkflowNudges",
    schedule: { cron: "30 3 * * *", type: "cron" },
  },
  "stamp the passports of finished trips": {
    args: [{}],
    name: "operationalScheduledJobs:stampFinishedTrips",
    schedule: { cron: "15 19 * * *", type: "cron" },
  },
} satisfies Record<string, SerializedCron>;

describe("Convex cron registry", () => {
  test("Registers the exact twenty-seven internal jobs, arguments, and schedules", () => {
    // SAFETY: Convex Crons stores its serializable registry on this runtime-owned field.
    const registry = fromPartial<typeof crons & { crons: Record<string, SerializedCron> }>(
      crons
    ).crons;

    expect(Object.keys(registry).sort()).toEqual(Object.keys(EXPECTED_CRONS).sort());
    expect(registry).toEqual(EXPECTED_CRONS);
    expect(new Set(Object.keys(registry)).size).toBe(27);
    expect(Object.values(registry).every((job) => !job.name.startsWith("api."))).toBe(true);
  });

  test("The daily lapse boundary is exactly 31 March in IST", () => {
    const march30EndIst = new Date("2025-03-30T18:29:59.999Z");
    const march31StartIst = new Date("2025-03-30T18:30:00.000Z");
    const march31EndIst = new Date("2025-03-31T18:29:59.999Z");
    const april1StartIst = new Date("2025-03-31T18:30:00.000Z");

    expect(isClSlLapseDay(march30EndIst)).toBe(false);
    expect(isClSlLapseDay(march31StartIst)).toBe(true);
    expect(fiscalYearEndingOn31March(march31StartIst)).toBe("2024-2025");
    expect(isClSlLapseDay(march31EndIst)).toBe(true);
    expect(isClSlLapseDay(april1StartIst)).toBe(false);
    expect(fiscalYearEndingOn31March(april1StartIst)).toBeNull();
  });

  test("Every production-test job reaches the same mutation dispatch used by cron execution", async () => {
    const dispatches: string[] = [];
    await Promise.all(
      SCHEDULED_JOBS.map((job) =>
        executeScheduledJobBoundary(job, ({ mutationName }) => {
          dispatches.push(mutationName);
          return Promise.resolve();
        })
      )
    );

    expect(dispatches).toHaveLength(26);
    expect(new Set(dispatches).size).toBe(26);
    expect(dispatches.every((name) => name.includes(":"))).toBe(true);
  });

  test("records terminal failure evidence when a controlled job throws", async () => {
    const mutations: ScheduledJobMutationArgs[] = [];
    let call = 0;
    const testCtx = {
      runMutation: (
        _reference: FunctionReference<"mutation", "internal">,
        args: ScheduledJobMutationArgs
      ) => {
        call += 1;
        mutations.push(args);
        if (call === 1) {
          return Promise.resolve({
            blockedBy: [],
            enabled: true,
            key: "jobs.cleanup_ai_runtime",
            reason: "configured_default",
          });
        }
        if (call === 2) {
          return Promise.reject(new Error("scheduled mutation failed"));
        }
        return Promise.resolve({ replayed: false });
      },
    };
    // SAFETY: this fake implements only the ActionCtx mutation port used by the controlled job.
    const ctx = fromPartial<typeof testCtx & ActionCtx>(testCtx);

    await expect(runControlledScheduledJob(ctx, "cleanup_ai_runtime")).rejects.toThrow(
      "scheduled mutation failed"
    );

    expect(mutations).toHaveLength(3);
    expect(mutations[2]).toMatchObject({
      disposition: "failed",
      key: "jobs.cleanup_ai_runtime",
    });
  });
});
