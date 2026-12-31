import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { notifyStaffInApp, type PortalAccess } from "./lib";

/**
 * Tells a Job Card's SPOCs, in the app, that it now names another Tour Manager or none. Give it the
 * Job Cards as they were; it reads what they hold now.
 */
export async function notifyJobCardTourManagerChange(
  ctx: MutationCtx,
  access: PortalAccess,
  jobsBefore: readonly (Doc<"jobCards"> | null)[]
) {
  await Promise.all(
    jobsBefore.map(async (before) => {
      const job = before && (await ctx.db.get("jobCards", before._id));
      const [from, to] = [before?.tourManagerName?.trim(), job?.tourManagerName?.trim()];
      // Another assignment of the same person, or the same one under a corrected name, is no change.
      if (
        !(before && job) ||
        (from ?? "") === (to ?? "") ||
        before.tourManagerId === job.tourManagerId
      ) {
        return;
      }
      await notifyStaffInApp(
        ctx,
        access,
        [job.operationsOwnerId, job.contractingOwnerId, job.ticketingOwnerId],
        {
          body: `${job.jobCode} was changed by ${access.name}. Tour Manager: ${from || "Not set"} → ${to || "Not set"}.`,
          entityId: job._id,
          entityType: "jobCard",
          title: "Tour Manager changed",
        }
      );
    })
  );
}
