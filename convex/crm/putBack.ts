import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { mutation } from "../_generated/server";
import { literalUnion } from "../lib/literalValidators";
import { PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { canGoBack, startWayBack } from "./lib/changeMarks";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { editTraveller, setCallingStatus, TRAVELLERS_AT_ONCE } from "./travellers";
import { TRAVELLER_FIELDS_NOT_ON_PASSPORT } from "./tripPassportTables";
import { takeVisaBack } from "./visa";

/** What one of the changes for many people sets. Who travels goes back with `rooms:setTravelling`. */
const FIELDS = [
  "callingStatus",
  "foodPreference",
  "guestType",
  "paymentType",
  "roomType",
  "travelBatchId",
  "travelHub",
  "visaStatus",
] as const;
type Field = (typeof FIELDS)[number];

/** Whether nobody changed this for the person since the press, and they have their earlier value again. */
async function putOneBack(
  ctx: MutationCtx,
  access: PortalAccess,
  travellerId: Id<"travellers">,
  { field, press }: { field: Field; press: string }
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  const mark = traveller && canGoBack(traveller, field, press);
  if (!mark) {
    return false;
  }
  startWayBack(ctx, press);
  if (field === "visaStatus") {
    await takeVisaBack(ctx, access, traveller, mark);
    return true;
  }
  if (field === "callingStatus") {
    // SAFETY: the mark holds what stood in this very field.
    const callingStatus = mark.had as Doc<"travellers">["callingStatus"];
    await setCallingStatus(ctx, access, { callingStatus, travellerId });
    return true;
  }
  await editTraveller(ctx, access, { [field]: mark.had, travellerId });
  const guess = TRAVELLER_FIELDS_NOT_ON_PASSPORT.find((name) => name === field);
  if (mark.wasGuess && guess) {
    const now = await ctx.db.get("travellers", travellerId);
    await patchWithE2eOwnership(ctx, "travellers", travellerId, {
      notRecordedFields: [...new Set([...(now?.notRecordedFields ?? []), guess])],
    });
  }
  return true;
}

/**
 * Takes back a change for many people, a part at a time: each gets the value they had before it, also
 * that nobody had recorded one (ADR 0023). The CRM noted that value with the press itself. Whoever was
 * changed since stays, also there and back or to the same (`lib/changeMarks`), and so does everybody
 * after a week. Each is checked and recorded like an edit of that one alone.
 */
export const putBack = mutation({
  args: {
    field: literalUnion(FIELDS),
    press: v.string(),
    travellerIds: v.array(v.string()),
  },
  handler: async (ctx, { field, press, travellerIds }) => {
    const ids = [...new Set(travellerIds)];
    if (ids.length === 0 || ids.length > TRAVELLERS_AT_ONCE) {
      throw new ConvexError(`Choose 1 to ${TRAVELLERS_AT_ONCE} people at a time.`);
    }
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (field === "visaStatus" && !access.permissions.includes(PERMISSIONS.MANAGE_VISA)) {
      throw new ConvexError("FORBIDDEN");
    }
    const changedIds: Id<"travellers">[] = [];
    for (const rawId of ids) {
      const id = ctx.db.normalizeId("travellers", rawId);
      // biome-ignore lint/performance/noAwaitInLoops: The people of a trip share its rooms and saved counts, so they change in turn.
      if (id && (await putOneBack(ctx, access, id, { field, press }))) {
        changedIds.push(id);
      }
    }
    return { changed: changedIds.length, changedIds, kept: ids.length - changedIds.length };
  },
  returns: v.object({
    changed: v.number(),
    /** Who has the earlier value again. The others were changed since, or are gone: they stay. */
    changedIds: v.array(v.id("travellers")),
    kept: v.number(),
  }),
});
