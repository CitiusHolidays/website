import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { refreshRunCounts } from "./passportNameScans";

/**
 * The Google Drive maintenance job (ADR 0021), every 15 minutes under `jobs.maintain_google_drive`:
 * retry revoking grants the CRM no longer uses, and delete temporary OCR Docs a scan could not
 * delete. The Drive work runs in `googleDriveMaintenanceActions`; this records its results.
 */

const CLEARED_PER_RUN = 100;

/** Entry point dispatched by the scheduled-job gateway. */
export const runMaintenance = internalMutation({
  args: {},
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.crm.googleDriveMaintenanceActions.maintain, {});
    return null;
  },
  returns: v.null(),
});

/**
 * Clears the "temporary copy cleanup pending" mark on result rows whose temporary Doc is gone:
 * the ones just deleted, and, when the Drive listing was complete, every older marked row whose
 * Doc no longer exists. Rows whose Doc is still there stay marked.
 */
export const markTempDocsCleaned = internalMutation({
  args: {
    cutoff: v.number(),
    deletedResultIds: v.array(v.string()),
    listingComplete: v.boolean(),
    stillPresentResultIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const stillPresent = new Set(args.stillPresentResultIds);
    const deleted = await Promise.all(
      args.deletedResultIds.map(async (raw) => {
        const id = ctx.db.normalizeId("passportNameScanResults", raw);
        return id ? await ctx.db.get("passportNameScanResults", id) : null;
      })
    );
    const unlisted = args.listingComplete
      ? await ctx.db
          .query("passportNameScanResults")
          .withIndex("by_tempDocNotDeleted_and_updatedAt", (q) =>
            q.eq("tempDocNotDeleted", true).lt("updatedAt", args.cutoff)
          )
          .take(CLEARED_PER_RUN)
      : [];
    const cleared = new Map<Id<"passportNameScanResults">, Doc<"passportNameScanResults">>();
    for (const row of [...deleted, ...unlisted]) {
      if (row?.tempDocNotDeleted && !stillPresent.has(row._id)) {
        cleared.set(row._id, row);
      }
    }
    await Promise.all(
      [...cleared.keys()].map((id) =>
        ctx.db.patch("passportNameScanResults", id, { tempDocNotDeleted: undefined })
      )
    );
    const runIds = new Set([...cleared.values()].map((row) => row.runId));
    const runs = await Promise.all([...runIds].map((id) => ctx.db.get("passportNameScanRuns", id)));
    await Promise.all(runs.map((run) => (run ? refreshRunCounts(ctx, run) : null)));
    return { cleared: cleared.size };
  },
  returns: v.object({ cleared: v.number() }),
});
