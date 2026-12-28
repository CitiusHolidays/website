import { makeFunctionReference } from "convex/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import {
  type RetentionPlan,
  reportRetentionPage,
  retentionContinuationArgs,
  retentionReportArgs,
  retentionReportResult,
  retentionRunResult,
  runRetentionPage,
} from "./lib/retentionRun";
import { PASSPORT_NAME_SCAN_RETENTION_MS } from "./passportNameScanValidators";

/**
 * Passport Name Scan runs, their result rows and their application records (ADR 0021, ADR 0022)
 * are working data for one review: the names staff confirm, and the encrypted details saved with
 * them, are written to the traveller. This daily job deletes a scan 30 days after it last started,
 * with its rows (their encrypted details included) and applications, a bounded page at a time.
 * Temporary Doc records are not purged here: each stays until Drive confirms the Doc deleted. A
 * scan with more rows than one page holds keeps its run row until a later page has deleted the rest.
 */
export const PASSPORT_NAME_SCAN_RETENTION_BATCH_SIZE = 4;
export const PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE = 500;

const continuePurgeRef = makeFunctionReference<"mutation", { asOf: number; cursor: string }>(
  "crm/passportNameScanRetention:continuePurge"
);

async function plan(ctx: QueryCtx, asOf: number, cursor: string | null): Promise<RetentionPlan> {
  const page = await ctx.db
    .query("passportNameScanRuns")
    .withIndex("by_startedAt", (q) => q.lt("startedAt", asOf - PASSPORT_NAME_SCAN_RETENTION_MS))
    .paginate({ cursor, numItems: PASSPORT_NAME_SCAN_RETENTION_BATCH_SIZE });
  const decisions = await Promise.all(
    page.page.map(async (run) => {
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
