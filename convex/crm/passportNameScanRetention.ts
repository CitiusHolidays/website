import { makeFunctionReference } from "convex/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import {
  type RetentionDecision,
  type RetentionPlan,
  reportRetentionPage,
  retentionContinuationArgs,
  retentionReportArgs,
  retentionReportResult,
  retentionRunResult,
  runRetentionPage,
} from "./lib/retentionRun";
import { RETENTION_PERIODS, retentionCutoff, tripRetentionVerdict } from "./lib/retentionSchedule";
import { tripEndLookup } from "./lib/retentionTrips";

/**
 * Passport Name Scan runs, their result rows and their application records (ADR 0021, ADR 0022)
 * are working data for one review: the names staff confirm, and the encrypted details saved with
 * them, are written to the traveller. This daily job deletes a scan once its Job Card's trip ended
 * more than 90 days ago, by the same rule and period as passport scans, with its rows (their
 * encrypted details included) and applications, a bounded page at a time. A Job Card ends with its
 * latest batch; an undated trip keeps its scans. A scan whose Job Card is gone is deleted, since
 * nobody can review it. Temporary Doc records are not purged here: each stays until Drive confirms
 * the Doc deleted. A scan with more rows than one page holds keeps its run row until a later daily
 * job has deleted the rest.
 */
export const PASSPORT_NAME_SCAN_RETENTION_BATCH_SIZE = 4;
export const PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE = 500;

const continuePurgeRef = makeFunctionReference<"mutation", { asOf: number; cursor: string }>(
  "crm/passportNameScanRetention:continuePurge"
);

async function plan(ctx: QueryCtx, asOf: number, cursor: string | null): Promise<RetentionPlan> {
  const cutoff = retentionCutoff(asOf, RETENTION_PERIODS.passportScansAfterTrip);
  const trips = tripEndLookup(ctx);
  const page = await ctx.db
    .query("passportNameScanRuns")
    .paginate({ cursor, numItems: PASSPORT_NAME_SCAN_RETENTION_BATCH_SIZE });
  const decisions = await Promise.all(
    page.page.map(async (run): Promise<RetentionDecision> => {
      const end = await trips.forJobCard(run.jobCardId);
      const verdict = end === "missing" ? "expired" : tripRetentionVerdict(end, cutoff);
      if (verdict !== "expired") {
        // Decided from the trip alone, so a scan that stays costs no read of its rows.
        return { outcome: verdict };
      }
      const [rows, applications] = await Promise.all([
        ctx.db
          .query("passportNameScanResults")
          .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", run._id))
          .take(PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE + 1),
        ctx.db
          .query("passportNameScanApplications")
          .withIndex("by_runId", (q) => q.eq("runId", run._id))
          .take(PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE + 1),
      ]);
      const complete =
        rows.length <= PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE &&
        applications.length <= PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE;
      const pageRows = rows.slice(0, PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE);
      const pageApplications = applications.slice(0, PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE);
      return {
        apply: async (writer: MutationCtx) => {
          await Promise.all([
            ...pageRows.map((row) => writer.db.delete("passportNameScanResults", row._id)),
            ...pageApplications.map((application) =>
              writer.db.delete("passportNameScanApplications", application._id)
            ),
          ]);
          if (complete) {
            await writer.db.delete("passportNameScanRuns", run._id);
          }
        },
        outcome: complete ? "deleted" : "rows_deleted_run_kept",
      };
    })
  );
  return { continueCursor: page.isDone ? null : page.continueCursor, decisions };
}

const JOB = {
  continueRef: continuePurgeRef,
  controlKey: "jobs.purge_passport_name_scans",
  planner: plan,
} as const;

/** Daily entrypoint dispatched by the `jobs.purge_passport_name_scans` scheduled job. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => await runRetentionPage(ctx, JOB, Date.now(), null),
  returns: retentionRunResult,
});

/** Continues one run in a fresh transaction with the run's fixed `asOf`. */
export const continuePurge = internalMutation({
  args: retentionContinuationArgs,
  handler: async (ctx, args) => await runRetentionPage(ctx, JOB, args.asOf, args.cursor),
  returns: retentionRunResult,
});

/** Dry run: what one page of the job would do at `asOf`, as content-free counts. */
export const dryRun = internalQuery({
  args: retentionReportArgs,
  handler: async (ctx, args) =>
    await reportRetentionPage(args.secret, () => plan(ctx, args.asOf, args.cursor)),
  returns: retentionReportResult,
});
