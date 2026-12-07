import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";

/**
 * The Google Drive maintenance job (ADR 0021), every 15 minutes under `jobs.maintain_google_drive`:
 * retry revoking grants the CRM no longer uses, and delete the recorded temporary OCR Docs a
 * Passport Name Scan could not delete. The Drive work runs in `googleDriveMaintenanceActions`.
 */

/** Entry point dispatched by the scheduled-job gateway. */
export const runMaintenance = internalMutation({
  args: {},
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.crm.googleDriveMaintenanceActions.maintain, {});
    return null;
  },
  returns: v.null(),
});
