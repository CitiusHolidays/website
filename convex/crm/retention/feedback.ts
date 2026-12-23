import { makeFunctionReference } from "convex/server";
import type { QueryCtx } from "../../_generated/server";
import { internalMutation, internalQuery } from "../../_generated/server";
import { deleteFeedbackResponse } from "../lib/feedbackResponseDeletion";
import {
  type RetentionPlan,
  reportRetentionPage,
  retentionContinuationArgs,
  retentionReportArgs,
  retentionReportResult,
  retentionRunResult,
  runRetentionPage,
} from "../lib/retentionRun";
import { RETENTION_PERIODS, retentionCutoff } from "../lib/retentionSchedule";

/**
 * Traveller feedback (director decision, 7 Nov 2026) is deleted three years after it was
 * submitted: the response (name, email, comments) and its photos, files and thumbnails in
 * storage, whether it came through a link or from the customer app. The feedback request
 * (`travelerFeedbackRequests`) holds no personal data and stays with
 * the Job Card. Tour managers' post-tour vendor feedback is not traveller feedback and is not
 * touched here. Run by `jobs.purge_old_feedback`, which is off until the owner switches it on.
 */
const PAGE_SIZE = 50;

const continuePurgeRef = makeFunctionReference<"mutation", { asOf: number; cursor: string }>(
  "crm/retention/feedback:continuePurge"
);

async function plan(ctx: QueryCtx, asOf: number, cursor: string | null): Promise<RetentionPlan> {
  const cutoff = retentionCutoff(asOf, RETENTION_PERIODS.feedback);
  const page = await ctx.db
    .query("travelerFeedbackResponses")
    .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff.startMs))
    .paginate({ cursor, numItems: PAGE_SIZE });
  return {
    continueCursor: page.isDone ? null : page.continueCursor,
    decisions: page.page.map((response) => ({
      apply: async (writer) => {
        await deleteFeedbackResponse(writer, response);
      },
      outcome: "deleted_traveller_feedback",
    })),
  };
}

const JOB = {
  continueRef: continuePurgeRef,
  controlKey: "jobs.purge_old_feedback",
  planner: plan,
} as const;

/** Entrypoint dispatched by the `jobs.purge_old_feedback` scheduled job. */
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
