"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import {
  driveAccessToken,
  recordLostTempDocs,
  revokePendingGrants,
} from "./googleDriveConnectionActions";
import { deleteTempDoc } from "./lib/googleDriveApi";
import { TEMP_DOC_STALE_MS } from "./passportNameScans";

/**
 * The Drive side of the Google Drive maintenance job (ADR 0021). Logs carry counts only.
 */

/**
 * Recorded leftover Docs deleted per run, together. Each request has its own timeout, so a run
 * stays well inside the action limit; a delete Google refuses backs off and is tried again later.
 */
const TEMP_DOCS_PER_RUN = 25;

/**
 * Records temporary Docs whose creation answer was lost, found by the app's private marks once no
 * scan step can still be using them. Then deletes recorded Docs, by id only, with the account that
 * created them. A record is
 * cleared only when Drive confirms the delete or says the Doc is gone, or when an Admin says they
 * deleted it by hand. Docs another account created stay recorded, as do Docs Drive refused to
 * delete on every automatic try; Settings tells an Admin to delete them in Drive.
 */
async function cleanUpTempDocs(ctx: ActionCtx) {
  const token = await driveAccessToken(ctx);
  if (!token.ok) {
    return { deleted: 0, found: 0 };
  }
  await recordLostTempDocs(ctx, token, Date.now() - TEMP_DOC_STALE_MS);
  const docs: Array<{ driveFileId: string; tempDocId: Id<"passportNameScanTempDocs"> }> =
    await ctx.runQuery(internal.crm.passportNameScans.leftoverTempDocsFor, {
      accountEmail: token.accountEmail,
      limit: TEMP_DOCS_PER_RUN,
      now: Date.now(),
    });
  const outcomes = await Promise.all(
    docs.map(async (doc) => ({
      deleted: await deleteTempDoc(fetch, token.token, doc.driveFileId),
      tempDocId: doc.tempDocId,
    }))
  );
  const deleted = outcomes.filter((outcome) => outcome.deleted).map((outcome) => outcome.tempDocId);
  const failed = outcomes.filter((outcome) => !outcome.deleted).map((outcome) => outcome.tempDocId);
  if (docs.length > 0) {
    await ctx.runMutation(internal.crm.passportNameScans.settleTempDocCleanup, { deleted, failed });
  }
  return { deleted: deleted.length, found: docs.length };
}

export const maintain = internalAction({
  args: {},
  handler: async (ctx) => {
    const [revocations, cleanup] = await Promise.all([
      revokePendingGrants(ctx, false),
      cleanUpTempDocs(ctx),
    ]);
    console.log(
      `Google Drive maintenance: ${revocations.revoked} of ${revocations.attempted} grants revoked, ${cleanup.deleted} of ${cleanup.found} temporary Docs deleted`
    );
    return null;
  },
  returns: v.null(),
});
