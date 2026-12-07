"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import { driveAccessToken, revokePendingGrants } from "./googleDriveConnectionActions";
import { deleteStaleTempDoc, listStaleTempDocs } from "./lib/googleDriveApi";

/**
 * The Drive side of the Google Drive maintenance job (ADR 0021). Logs carry counts only.
 */

/** A temporary Doc older than this is left over: no scan step runs this long. */
export const TEMP_DOC_STALE_MS = 30 * 60 * 1000;
/**
 * Leftover Docs deleted per run, together. Each request has its own timeout, so a run stays well
 * inside the action limit; a delete Google refuses (for example, rate limited) is tried next run.
 */
const TEMP_DOCS_PER_RUN = 25;

async function cleanUpTempDocs(ctx: ActionCtx) {
  const token = await driveAccessToken(ctx);
  if (!token.ok) {
    return { deleted: 0, found: 0 };
  }
  const cutoff = Date.now() - TEMP_DOC_STALE_MS;
  let docs: Array<{ id: string; resultId?: string }>;
  try {
    docs = await listStaleTempDocs(fetch, token.token, cutoff, TEMP_DOCS_PER_RUN);
  } catch {
    return { deleted: 0, found: 0 };
  }
  const deletions = await Promise.all(
    docs.map(async (doc) => ({
      deleted: await deleteStaleTempDoc(fetch, token.token, doc.id),
      resultId: doc.resultId,
    }))
  );
  const deletedResultIds: string[] = [];
  const stillPresentResultIds: string[] = [];
  for (const { deleted, resultId } of deletions) {
    if (resultId) {
      (deleted ? deletedResultIds : stillPresentResultIds).push(resultId);
    }
  }
  await ctx.runMutation(internal.crm.googleDriveMaintenance.markTempDocsCleaned, {
    cutoff,
    deletedResultIds,
    listingComplete: docs.length < TEMP_DOCS_PER_RUN,
    stillPresentResultIds,
  });
  return { deleted: deletedResultIds.length, found: docs.length };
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
