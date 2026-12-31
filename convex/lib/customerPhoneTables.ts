import { defineTable } from "convex/server";
import { v } from "convex/values";
import { phoneEventStatusValidator, phoneMessageStatusValidator } from "./phoneMessageState";

export const phoneChannelValidator = v.union(v.literal("rcs"), v.literal("whatsapp"));

/** Messages to customers' phones (docs/CUSTOMER_PHONE_MESSAGES.md). */
export const customerPhoneTables = {
  /** Every agreement and stop, as it was given. Rows are only added, and go with their contact. */
  customerPhoneConsents: defineTable({
    action: v.union(v.literal("agreed"), v.literal("stopped")),
    at: v.number(),
    /** What was agreed to. A stop covers every channel; this is where it arrived. */
    channel: v.string(),
    contactId: v.id("customerPhoneContacts"),
    /** Where the person said it, for example "traveller_form". */
    place: v.string(),
    recordedByStaffId: v.optional(v.id("staffUsers")),
    /** Which wording they were shown, by its version. */
    wording: v.string(),
  }).index("by_contactId", ["contactId"]),

  /** Contacts of deleted accounts that Sent still has to remove. */
  customerPhoneContactRemovals: defineTable({
    attempts: v.number(),
    createdAt: v.number(),
    /** Set when Sent never confirmed: someone must remove it in Sent's dashboard. */
    gaveUpAt: v.optional(v.number()),
    /** Only while Sent's own id is not known yet. */
    phone: v.optional(v.string()),
    sentContactId: v.optional(v.string()),
  }),
  /**
   * One row per phone number, and the only place a number is kept for messages. It holds no name.
   * Sent keeps the same as its Contact.
   */
  customerPhoneContacts: defineTable({
    /** When they last agreed to each channel. `customerPhoneConsents` has the whole story. */
    agreedAt: v.object({ rcs: v.optional(v.number()), whatsapp: v.optional(v.number()) }),
    channel: phoneChannelValidator,
    createdAt: v.number(),
    /** Since then Sent may hold a contact for this number. */
    firstMessagedAt: v.optional(v.number()),
    /** "+" and digits. */
    phone: v.string(),
    /** The stop (`stoppedAt`) whose end Sent was told about. */
    resumeToldFor: v.optional(v.number()),
    sentContactId: v.optional(v.string()),
    /** The latest request to stop. Only an agreement after it opens a channel again. */
    stoppedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_phone", ["phone"]),

  /** Reports that came before our own record of the message id. Kept for a week at most. */
  customerPhoneMessageEvents: defineTable({
    at: v.number(),
    providerMessageId: v.string(),
    reasonCode: v.optional(v.string()),
    status: phoneEventStatusValidator,
    webhookId: v.string(),
  })
    .index("by_providerMessageId", ["providerMessageId"])
    .index("by_webhookId", ["webhookId"]),

  /** The outbox: one row per message, without the number or the words. */
  customerPhoneMessages: defineTable({
    attempts: v.number(),
    channel: phoneChannelValidator,
    /** Gone once the person's account is deleted. */
    contactId: v.optional(v.id("customerPhoneContacts")),
    createdAt: v.number(),
    failedAt: v.optional(v.number()),
    failureCode: v.optional(v.string()),
    inviteId: v.id("customerTripInvites"),
    jobCardId: v.id("jobCards"),
    leaseExpiresAt: v.optional(v.number()),
    nextAttemptAt: v.number(),
    providerMessageId: v.optional(v.string()),
    retriedAt: v.optional(v.number()),
    status: phoneMessageStatusValidator,
    statusAt: v.optional(v.number()),
    template: v.literal("trip_invite"),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
  })
    .index("by_contactId", ["contactId"])
    .index("by_inviteId", ["inviteId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_providerMessageId", ["providerMessageId"])
    .index("by_travellerId", ["travellerId"]),
};
