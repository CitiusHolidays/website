import { makeFunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  clearPhoneRows,
  optOutForSent,
  recordPhoneAgreement,
  recordPhoneStop,
  recordStopByPhone,
  renewAgreementByPhone,
  scheduleContactSync,
  scheduleSentRemoval,
} from "./lib/customerPhoneConsent";
import { phoneChannelValidator } from "./lib/customerPhoneTables";

/**
 * The people behind phone messages: their agreement, their stop, and the copy of both in Sent's
 * Contacts. The screens go through `customerPhoneAgreements`; the two `record` functions here are for
 * the Convex dashboard.
 */

const saidFields = {
  /** Where the person said it, for example "traveller_form". */
  place: v.string(),
  recordedByStaffId: v.optional(v.id("staffUsers")),
  /** The version of the wording they were shown. */
  wording: v.string(),
};

/** One Traveller agreed to one channel, on the number saved for them. */
export const recordAgreement = internalMutation({
  args: {
    ...saidFields,
    /** When they agreed, not when it is recorded. One from before a stop does not end it. */
    agreedAt: v.number(),
    channel: phoneChannelValidator,
    travellerId: v.id("travellers"),
  },
  handler: async (ctx, { agreedAt, travellerId, ...given }) => {
    const traveller = await ctx.db.get("travellers", travellerId);
    if (!traveller) {
      throw new ConvexError("Traveller not found");
    }
    await recordPhoneAgreement(ctx, traveller, { ...given, at: agreedAt });
    return null;
  },
  returns: v.null(),
});

/** A stop, for everyone who shares the number. */
export const recordStop = internalMutation({
  args: { ...saidFields, phone: v.string() },
  handler: async (ctx, args) => {
    await recordPhoneStop(ctx, { ...args, at: Date.now(), channel: "any" });
    return null;
  },
  returns: v.null(),
});

/** Goes on clearing what hung off a number that was forgotten, until nothing does. */
export const clearForgotten = internalMutation({
  args: { contactId: v.id("customerPhoneContacts") },
  handler: async (ctx, { contactId }) => {
    await clearPhoneRows(ctx, contactId);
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
      await recordStopByPhone(ctx, { ...given, channel });
    } else if (channel === "rcs" || channel === "whatsapp") {
      await renewAgreementByPhone(ctx, { ...given, channel });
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
      optOut: optOutForSent(contact),
      phone: contact.phone,
      stoppedAt: contact.stoppedAt,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      channel: phoneChannelValidator,
      optOut: v.optional(v.boolean()),
      phone: v.string(),
      stoppedAt: v.optional(v.number()),
    })
  ),
});

export const recordSync = internalMutation({
  args: {
    askedAt: v.number(),
    contactId: v.id("customerPhoneContacts"),
    phone: v.string(),
    /** What Sent was told about the stop, if anything. */
    told: v.optional(v.object({ optOut: v.boolean(), stoppedAt: v.optional(v.number()) })),
    /** Sent holds a stop that nobody reported to us. */
    unknownStop: v.boolean(),
  },
  handler: async (ctx, { askedAt, contactId, phone, told, unknownStop }) => {
    const contact = await ctx.db.get("customerPhoneContacts", contactId);
    if (!contact) {
      // Deleted while Sent was being asked: the contact just made there has to go as well.
      await scheduleSentRemoval(ctx, phone);
      return null;
    }
    const resumed = told?.optOut === false;
    const patch = {
      resumeToldFor: resumed ? told.stoppedAt : contact.resumeToldFor,
      syncGaveUpAt: undefined,
    };
    await ctx.db.patch("customerPhoneContacts", contactId, patch);
    if (unknownStop) {
      await recordPhoneStop(ctx, {
        at: askedAt,
        channel: "any",
        phone,
        place: "sent_contact",
        wording: KEYWORD_WORDING,
      });
    } else if (resumed && optOutForSent({ ...contact, ...patch }) === true) {
      // They stopped again meanwhile, and what we just said may have come after that.
      await scheduleContactSync(ctx, contact);
    }
    return null;
  },
  returns: v.null(),
});

/** Leaves a trace of a change Sent never took. Our own checks keep a stop in force regardless. */
export const recordSyncGaveUp = internalMutation({
  args: { contactId: v.id("customerPhoneContacts") },
  handler: async (ctx, { contactId }) => {
    if (await ctx.db.get("customerPhoneContacts", contactId)) {
      await ctx.db.patch("customerPhoneContacts", contactId, { syncGaveUpAt: Date.now() });
      console.error("customer_phone_contact_sync_gave_up", { contactId });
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
    return removal && removal.gaveUpAt === undefined ? { phone: removal.phone } : null;
  },
  returns: v.union(v.null(), v.object({ phone: v.optional(v.string()) })),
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
    await ctx.db.patch("customerPhoneContactRemovals", removalId, {
      attempts: removal.attempts + 1,
      gaveUpAt: wait === undefined ? Date.now() : undefined,
      phone: wait === undefined ? undefined : removal.phone,
      sentContactId: sentContactId ?? removal.sentContactId,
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
