import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type TravellerGroupScope, travellerInGroupScope } from "./tourManagerGroupScope";

const MAX_OFFICE_ANNOUNCEMENTS = 50;
/**
 * An announcement holds the id of everyone it went to. Looking past other groups' announcements
 * stops here, so one trip never reads more than 50 sent to the largest trip there is.
 */
const MAX_LOOKED_AT = 500;
const MAX_RECIPIENTS_READ = 100_000;

export const officeAnnouncementValidator = v.object({
  authorName: v.string(),
  body: v.string(),
  groupCode: v.union(v.string(), v.null()),
  id: v.id("fieldAnnouncements"),
  /** Only travellers in the caller's own groups are counted. */
  recipientCount: v.number(),
  sharedAt: v.number(),
});

/**
 * What Operations sent from the CRM, for a tour manager in Citius Connect: the newest 50 that
 * reached a traveller in their own groups, newest first. `more`: older ones may be left out.
 */
export async function officeAnnouncementsFor(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  travellers: readonly Doc<"travellers">[],
  scope: TravellerGroupScope
) {
  const mine = new Set(
    travellers
      .filter((traveller) => travellerInGroupScope(scope, traveller))
      .map((traveller) => String(traveller._id))
  );
  const reached: { recipientCount: number; row: Doc<"fieldAnnouncements"> }[] = [];
  let lookedAt = 0;
  let recipientsRead = 0;
  let more = false;
  for await (const row of ctx.db
    .query("fieldAnnouncements")
    .withIndex("by_jobCardId_and_source_and_sharedAt", (q) =>
      q.eq("jobCardId", jobCardId).eq("source", "office")
    )
    .order("desc")) {
    const recipientCount = row.recipientTravellerIds.filter((id) => mine.has(String(id))).length;
    if (
      lookedAt === MAX_LOOKED_AT ||
      recipientsRead >= MAX_RECIPIENTS_READ ||
      (recipientCount > 0 && reached.length === MAX_OFFICE_ANNOUNCEMENTS)
    ) {
      more = true;
      break;
    }
    lookedAt += 1;
    recipientsRead += row.recipientTravellerIds.length;
    if (recipientCount > 0) {
      reached.push({ recipientCount, row });
    }
  }
  const announcements = await Promise.all(
    reached.map(async ({ recipientCount, row }) => {
      const batch = row.travelBatchId ? await ctx.db.get("travelBatches", row.travelBatchId) : null;
      return {
        authorName: row.authorName,
        body: row.body,
        groupCode: batch?.batchCode ?? null,
        id: row._id,
        recipientCount,
        sharedAt: row.sharedAt,
      };
    })
  );
  return { announcements, more };
}
