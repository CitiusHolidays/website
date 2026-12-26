import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export const MAX_TRIP_CONTACTS = 20;

/** What staff write of a contact. */
export const tripContactWordsValidator = v.object({
  name: v.string(),
  phone: v.string(),
  role: v.string(),
  shownToTravellers: v.boolean(),
});

export const tripContactValidator = tripContactWordsValidator.extend({ id: v.id("tripContacts") });

/** A Job Card's own contacts, in the order they were added. */
export async function tripContactsOf(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const contacts = await ctx.db
    .query("tripContacts")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_TRIP_CONTACTS);
  return contacts.map(({ _id, name, phone, role, shownToTravellers }) => ({
    id: _id,
    name,
    phone,
    role,
    shownToTravellers,
  }));
}
