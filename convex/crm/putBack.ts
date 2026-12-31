import { ConvexError, type Infer, v } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { mutation } from "../_generated/server";
import { roomTypeValidator } from "../lib/roomTypeValidators";
import { isDefined, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import {
  callingStatusValidator,
  editTraveller,
  foodPreferenceValidator,
  guestTypeValidator,
  paymentTypeValidator,
  setCallingStatus,
  TRAVELLERS_AT_ONCE,
} from "./travellers";
import { TRAVELLER_FIELDS_NOT_ON_PASSPORT } from "./tripPassportTables";
import { setVisaOf, visaStatusValidator } from "./visa";

/** What one of the changes for many people sets. A person's `before` names exactly one of them. */
const beforeValidator = v.object({
  callingStatus: v.optional(callingStatusValidator),
  foodPreference: v.optional(foodPreferenceValidator),
  guestType: v.optional(guestTypeValidator),
  paymentType: v.optional(paymentTypeValidator),
  roomType: v.optional(roomTypeValidator),
  travelBatchId: v.optional(v.string()),
  travelHub: v.optional(v.string()),
  visaStatus: v.optional(visaStatusValidator),
});

const personValidator = v.object({
  before: beforeValidator,
  notRecorded: v.boolean(),
  travellerId: v.string(),
});

/** Whether this person still had what the change gave them, and has their earlier value again. */
async function putOneBack(
  ctx: MutationCtx,
  access: PortalAccess,
  { before, notRecorded, travellerId: rawId }: Infer<typeof personValidator>,
  changedTo: string
) {
  const { callingStatus, visaStatus, ...edit } = before;
  const [field, ...others] = Object.entries(before).flatMap(([name, value]) =>
    isDefined(value) ? [name] : []
  );
  if (!field || others.length > 0) {
    throw new ConvexError("Take back one change at a time.");
  }
  const id = ctx.db.normalizeId("travellers", rawId);
  const traveller = id ? await ctx.db.get("travellers", id) : null;
  const current = new Map(Object.entries(traveller ?? {})).get(field) ?? "";
  if (!traveller || String(current) !== changedTo) {
    return false;
  }
  const travellerId = traveller._id;
  if (callingStatus) {
    await setCallingStatus(ctx, access, { callingStatus, travellerId });
  } else if (visaStatus) {
    await setVisaOf(ctx, access, { status: visaStatus, travellerId }, Date.now());
  } else {
    await editTraveller(ctx, access, { ...edit, travellerId });
  }
  const guess = TRAVELLER_FIELDS_NOT_ON_PASSPORT.find(
    (name) => name === (field === "visaStatus" ? "visaRequired" : field)
  );
  if (notRecorded && guess) {
    const now = await ctx.db.get("travellers", travellerId);
    await patchWithE2eOwnership(ctx, "travellers", travellerId, {
      notRecordedFields: [...new Set([...(now?.notRecordedFields ?? []), guess])],
    });
  }
  return true;
}

/**
 * Takes back a change for many people, a part at a time: each gets the value they had before it, also
 * that nobody had recorded one (ADR 0023). Whoever has another value than the change gave them, was
 * changed since and stays. Each is checked and recorded like an edit of that one alone.
 */
export const putBack = mutation({
  args: {
    changedTo: v.string(),
    people: v.array(personValidator),
  },
  handler: async (ctx, { changedTo, people }) => {
    if (people.length === 0 || people.length > TRAVELLERS_AT_ONCE) {
      throw new ConvexError(`Choose 1 to ${TRAVELLERS_AT_ONCE} people at a time.`);
    }
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (
      people.some(({ before }) => before.visaStatus) &&
      !access.permissions.includes(PERMISSIONS.MANAGE_VISA)
    ) {
      throw new ConvexError("FORBIDDEN");
    }
    let changed = 0;
    for (const person of people) {
      // biome-ignore lint/performance/noAwaitInLoops: The people of a trip share its rooms and saved counts, so they change in turn.
      changed += (await putOneBack(ctx, access, person, changedTo)) ? 1 : 0;
    }
    return { changed, kept: people.length - changed };
  },
  returns: v.object({
    changed: v.number(),
    /** Changed again since, or gone: they stay as they are. */
    kept: v.number(),
  }),
});
