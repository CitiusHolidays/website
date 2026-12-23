import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { type MutationCtx, mutation, query } from "../_generated/server";
import { createActivity } from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { requireWholeTrip } from "./tourManagerGroupScope";
import {
  MAX_TRIP_CONTACTS,
  tripContactsOf,
  tripContactValidator,
  tripContactWordsValidator,
} from "./tripContactReads";

/**
 * People to call on one trip besides its tour managers: a local agent, a hospital, an emergency
 * number. Operations keep them; Citius Connect shows them all, the customer app only those marked
 * for travellers.
 */

const MAX_CONTACT_TEXT = 120;
const CHANGED_ELSEWHERE =
  "Someone else changed this contact meanwhile, so yours is not saved. Look at theirs, then try again.";
// Three digits is enough: 112 and 108 are the numbers a traveller may need most.
const PHONE = /^\+?[\d\s()/-]*$/;

/**
 * The contact as the page last showed it. Contacts have no version, so a change names what it was
 * made on, and is refused when someone else saved something else meanwhile. A page that sends none
 * writes over it, as before.
 */
const seenArgs = { seen: v.optional(tripContactWordsValidator) };

async function requireContact(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  { contactId: rawContactId, seen }: { contactId: string; seen?: Infer<typeof seenArgs.seen> }
) {
  const contactId = ctx.db.normalizeId("tripContacts", rawContactId);
  const contact = contactId ? await ctx.db.get("tripContacts", contactId) : null;
  if (contact?.jobCardId !== job._id) {
    throw new ConvexError("This contact is no longer on the Job Card");
  }
  if (
    seen &&
    (seen.name !== contact.name ||
      seen.phone !== contact.phone ||
      seen.role !== contact.role ||
      seen.shownToTravellers !== contact.shownToTravellers)
  ) {
    throw new ConvexError(CHANGED_ELSEWHERE);
  }
  return contact;
}

function contactText(raw: string, label: string) {
  const text = raw.trim();
  if (!text || text.length > MAX_CONTACT_TEXT) {
    throw new ConvexError(`${label} must be 1 to ${MAX_CONTACT_TEXT} characters`);
  }
  return text;
}

function contactPhone(raw: string) {
  const phone = contactText(raw, "The phone number");
  if (!PHONE.test(phone) || phone.replace(/\D/g, "").length < 3) {
    throw new ConvexError(
      "Enter one phone number, digits only, with the country code if it has one"
    );
  }
  return phone;
}

export const list = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    return await tripContactsOf(ctx, job._id);
  },
  returns: v.array(tripContactValidator),
});

/** Adds a contact, or changes the one with `contactId`. */
export const save = mutation({
  args: {
    contactId: v.optional(v.string()),
    jobCardId: v.string(),
    name: v.string(),
    phone: v.string(),
    role: v.string(),
    shownToTravellers: v.boolean(),
    ...seenArgs,
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const now = Date.now();
    const fields = {
      name: contactText(args.name, "The name"),
      phone: contactPhone(args.phone),
      role: contactText(args.role, "What they help with"),
      shownToTravellers: args.shownToTravellers,
      updatedAt: now,
    };
    if (args.contactId) {
      const contact = await requireContact(ctx, job, {
        contactId: args.contactId,
        seen: args.seen,
      });
      await patchWithE2eOwnership(ctx, "tripContacts", contact._id, fields);
      await createActivity(ctx, access, {
        action: "updated",
        entityId: job._id,
        entityType: "jobCard",
        message: `${job.jobCode} trip contact ${fields.name} updated`,
      });
      return { id: contact._id };
    }
    if ((await tripContactsOf(ctx, job._id)).length >= MAX_TRIP_CONTACTS) {
      throw new ConvexError(`A trip can have ${MAX_TRIP_CONTACTS} contacts`);
    }
    const id = await insertWithE2eOwnership(ctx, "tripContacts", {
      ...fields,
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      jobCardId: job._id,
    });
    await createActivity(ctx, access, {
      action: "created",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} trip contact ${fields.name} added`,
    });
    return { id };
  },
  returns: v.object({ id: v.id("tripContacts") }),
});

export const remove = mutation({
  args: { contactId: v.string(), jobCardId: v.string(), ...seenArgs },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const contact = await requireContact(ctx, job, args);
    await ctx.db.delete("tripContacts", contact._id);
    await createActivity(ctx, access, {
      action: "deleted",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} trip contact ${contact.name} removed`,
    });
    return null;
  },
  returns: v.null(),
});
