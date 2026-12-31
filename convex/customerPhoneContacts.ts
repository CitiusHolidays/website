import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  optOutForSent,
  recordPhoneAgreement,
  recordPhoneStop,
  scheduleSentRemoval,
} from "./lib/customerPhoneConsent";
import { phoneChannelValidator } from "./lib/customerPhoneTables";

/**
 * The people behind phone messages: their agreement, their stop, and the copy of both in Sent's
 * Contacts. Nothing on a screen calls the two `record` functions yet.
 */

const saidFields = {
  phone: v.string(),
  /** Where the person said it, for example "traveller_form". */
  place: v.string(),
  recordedByStaffId: v.optional(v.id("staffUsers")),
  /** The version of the wording they were shown. */
  wording: v.string(),
};

export const recordAgreement = internalMutation({
  args: { ...saidFields, channel: phoneChannelValidator },
  handler: async (ctx, args) => {
    await recordPhoneAgreement(ctx, { ...args, at: Date.now() });
    return null;
  },
  returns: v.null(),
});

export const recordStop = internalMutation({
  args: saidFields,
  handler: async (ctx, args) => {
    await recordPhoneStop(ctx, { ...args, at: Date.now(), channel: "any" });
    return null;
  },
  returns: v.null(),
});

const KEYWORD_PLACE = "phone_reply";
const KEYWORD_WORDING = "keyword";

/** Someone answered a message with a word like STOP or START. */
export const applyKeyword = internalMutation({
  args: {
    at: v.number(),
    channel: v.string(),
    kind: v.union(v.literal("agreed"), v.literal("stopped")),
    phone: v.string(),
  },
  handler: async (ctx, { channel, kind, ...said }) => {
    const given = { ...said, place: KEYWORD_PLACE, wording: KEYWORD_WORDING };
    if (kind === "stopped") {
      await recordPhoneStop(ctx, { ...given, channel });
    } else if (channel === "rcs" || channel === "whatsapp") {
      await recordPhoneAgreement(ctx, { ...given, channel });
    }
    return null;
  },
  returns: v.null(),
});

export const forSync = internalQuery({
  args: { contactId: v.id("customerPhoneContacts") },
  handler: async (ctx, { contactId }) => {
    const contact = await ctx.db.get("customerPhoneContacts", contactId);
    if (!contact) {
      return null;
    }
    return {
      channel: contact.channel,
      optOut: await optOutForSent(ctx, contact),
      phone: contact.phone,
      sentContactId: contact.sentContactId,
      stoppedAt: contact.stoppedAt,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      channel: phoneChannelValidator,
      optOut: v.optional(v.boolean()),
      phone: v.string(),
      sentContactId: v.optional(v.string()),
      stoppedAt: v.optional(v.number()),
    })
  ),
});

export const recordSync = internalMutation({
  args: {
    contactId: v.id("customerPhoneContacts"),
    /** The stop whose end Sent has now been told about. */
    resumeToldFor: v.optional(v.number()),
    sentContactId: v.string(),
    /** Sent holds a stop that nobody reported to us. */
    stopFound: v.boolean(),
  },
  handler: async (ctx, { contactId, resumeToldFor, sentContactId, stopFound }) => {
    const contact = await ctx.db.get("customerPhoneContacts", contactId);
    if (!contact) {
      // Deleted while Sent was being asked: the contact just made there has to go as well.
      await scheduleSentRemoval(ctx, { sentContactId });
      return null;
    }
    await ctx.db.patch("customerPhoneContacts", contactId, {
      resumeToldFor: resumeToldFor ?? contact.resumeToldFor,
      sentContactId,
    });
    if (stopFound) {
      await recordPhoneStop(ctx, {
        at: Date.now(),
        channel: "any",
        phone: contact.phone,
        place: "sent_contact",
        wording: KEYWORD_WORDING,
      });
    }
    return null;
  },
  returns: v.null(),
});

const removeRef = makeFunctionReference<
  "action",
  { removalId: Id<"customerPhoneContactRemovals"> },
  null
>("customerPhoneContactActions:remove");
const MINUTE_MS = 60_000;
/** Ten tries over about five days. */
const REMOVAL_WAITS_MINUTES = [5, 30, 120, 720, 1440, 1440, 1440, 1440, 1440];

export const getRemoval = internalQuery({
  args: { removalId: v.id("customerPhoneContactRemovals") },
  handler: async (ctx, { removalId }) => {
    const removal = await ctx.db.get("customerPhoneContactRemovals", removalId);
    return removal && removal.gaveUpAt === undefined
      ? { phone: removal.phone, sentContactId: removal.sentContactId }
      : null;
  },
  returns: v.union(
    v.null(),
    v.object({ phone: v.optional(v.string()), sentContactId: v.optional(v.string()) })
  ),
});

export const recordRemoval = internalMutation({
  args: {
    done: v.boolean(),
    removalId: v.id("customerPhoneContactRemovals"),
    sentContactId: v.optional(v.string()),
  },
  handler: async (ctx, { done, removalId, sentContactId }) => {
    const removal = await ctx.db.get("customerPhoneContactRemovals", removalId);
    if (!removal) {
      return null;
    }
    if (done) {
      await ctx.db.delete("customerPhoneContactRemovals", removalId);
      return null;
    }
    const wait = REMOVAL_WAITS_MINUTES[removal.attempts];
    const known = sentContactId ?? removal.sentContactId;
    await ctx.db.patch("customerPhoneContactRemovals", removalId, {
      attempts: removal.attempts + 1,
      gaveUpAt: wait === undefined ? Date.now() : undefined,
      phone: known || wait === undefined ? undefined : removal.phone,
      sentContactId: known,
    });
    if (wait === undefined) {
      console.error("customer_phone_contact_removal_gave_up", { removalId });
    } else {
      await ctx.scheduler.runAfter(wait * MINUTE_MS, removeRef, { removalId });
    }
    return null;
  },
  returns: v.null(),
});
