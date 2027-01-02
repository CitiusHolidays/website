import { defineTable } from "convex/server";
import { v } from "convex/values";
import { phoneEventStatusValidator, phoneMessageStatusValidator } from "./phoneMessageState";

export const phoneChannelValidator = v.union(v.literal("rcs"), v.literal("whatsapp"));

export const phoneTemplateValidator = v.union(
  v.literal("day_plan"),
  v.literal("phone_code"),
  v.literal("trip_invite")
);

/** Messages to customers' phones (docs/CUSTOMER_PHONE_MESSAGES.md). */
export const customerPhoneTables = {
  /**
   * A code sent to a number to prove that it is the customer's. The code itself is not kept: it is
   * worked out from the row's id and a server secret, and only its digest is stored.
   */
  customerPhoneCodes: defineTable({
    authUserId: v.string(),
    codeHash: v.string(),
    contactId: v.id("customerPhoneContacts"),
    createdAt: v.number(),
    /** Used, replaced by a newer code, or ended by wrong tries. */
    endedAt: v.optional(v.number()),
    expiresAt: v.number(),
    wrongTries: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_contactId", ["contactId"]),

  /** Every agreement and stop, as it was given. Rows are only added, and go with their contact. */
  customerPhoneConsents: defineTable({
    action: v.union(v.literal("agreed"), v.literal("stopped")),
    at: v.number(),
    /** What was agreed to. A stop covers every channel; this is where it arrived. */
    channel: v.string(),
    contactId: v.id("customerPhoneContacts"),
    /** With `travellerId`, on an agreement only: a number can be shared, a yes cannot. */
    jobCardId: v.optional(v.id("jobCards")),
    /** Where the person said it, for example "traveller_form". */
    place: v.string(),
    recordedByStaffId: v.optional(v.id("staffUsers")),
    /** On a yes given in the Travel Account, for the reminders of one trip. */
    reminderId: v.optional(v.id("customerTripReminders")),
    travellerId: v.optional(v.id("travellers")),
    /** Which wording they were shown, by its version. */
    wording: v.string(),
  })
    .index("by_contactId", ["contactId"])
    .index("by_contactId_and_action_and_at", ["contactId", "action", "at"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travellerId_and_contactId_and_channel_and_at", [
      "travellerId",
      "contactId",
      "channel",
      "at",
    ]),

  /** Contacts of deleted accounts that Sent still has to remove. */
  customerPhoneContactRemovals: defineTable({
    attempts: v.number(),
    createdAt: v.number(),
    /** Set when Sent never confirmed: someone must remove it in Sent's dashboard. */
    gaveUpAt: v.optional(v.number()),
    /** Kept until Sent has removed it, or we gave up: only the number finds the contact for sure. */
    phone: v.optional(v.string()),
    /** The one found last, for whoever has to remove it by hand. */
    sentContactId: v.optional(v.string()),
  }),
  /**
   * One row per phone number, and the only place a number is kept for messages. It holds no name.
   * Sent keeps the same as its Contact.
   */
  customerPhoneContacts: defineTable({
    /** The latest agreement of anyone on this number. It only decides what Sent is told. */
    agreedAt: v.optional(v.number()),
    channel: phoneChannelValidator,
    createdAt: v.number(),
    /** Since then Sent may hold a contact for this number. */
    firstMessagedAt: v.optional(v.number()),
    /** "+" and digits. */
    phone: v.string(),
    /** The stop (`stoppedAt`) whose end Sent was told about. */
    resumeToldFor: v.optional(v.number()),
    /** The latest request to stop, for everyone on this number. Only a later agreement ends it. */
    stoppedAt: v.optional(v.number()),
    /** Sent never took the latest change, after every retry. Cleared once it does. */
    syncGaveUpAt: v.optional(v.number()),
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
    codeId: v.optional(v.id("customerPhoneCodes")),
    contactId: v.optional(v.id("customerPhoneContacts")),
    createdAt: v.number(),
    failedAt: v.optional(v.number()),
    failureCode: v.optional(v.string()),
    /** With `jobCardId` and `travellerId`, on an invite only. */
    inviteId: v.optional(v.id("customerTripInvites")),
    jobCardId: v.optional(v.id("jobCards")),
    leaseExpiresAt: v.optional(v.number()),
    /** When the latest attempt left. */
    leftAt: v.optional(v.number()),
    nextAttemptAt: v.number(),
    /** The published day plan a reminder is about: one message per plan and reminder. */
    planId: v.optional(v.id("itineraries")),
    providerMessageId: v.optional(v.string()),
    reminderId: v.optional(v.id("customerTripReminders")),
    /** A digest of the first request. A retry must be the same to the letter. */
    requestDigest: v.optional(v.string()),
    retriedAt: v.optional(v.number()),
    status: phoneMessageStatusValidator,
    statusAt: v.optional(v.number()),
    /** When it left, Sent had not been told yet that this number's last stop was over. */
    stopNotLifted: v.optional(v.boolean()),
    template: phoneTemplateValidator,
    travellerId: v.optional(v.id("travellers")),
    updatedAt: v.number(),
  })
    .index("by_contactId", ["contactId"])
    .index("by_inviteId", ["inviteId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_providerMessageId", ["providerMessageId"])
    .index("by_reminderId_and_planId", ["reminderId", "planId"])
    .index("by_travellerId", ["travellerId"]),

  /**
   * The STOP of a number nobody here has any more, since its Traveller was deleted
   * (`customerPhoneStops`). It holds no number: only the keyed hash that finds it again.
   */
  customerPhoneStops: defineTable({
    phoneHash: v.string(),
    stoppedAt: v.number(),
  }).index("by_phoneHash", ["phoneHash"]),

  /** A customer's choice, per trip in their Travel Account, to hear of a new day plan by phone. */
  customerTripReminders: defineTable({
    /** The latest yes, for `channel` on `contactId`. */
    agreedAt: v.number(),
    authUserId: v.string(),
    channel: phoneChannelValidator,
    confirmedOfferId: v.id("confirmedOffers"),
    contactId: v.id("customerPhoneContacts"),
    /** Set while it is off. */
    offAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_confirmedOfferId", ["confirmedOfferId"])
    .index("by_contactId", ["contactId"]),

  /**
   * The numbers an account has proved with a code. One is in use; the ones before it stay until the
   * account is deleted, because what was agreed on them has to be found and removed then.
   */
  customerVerifiedPhones: defineTable({
    authUserId: v.string(),
    contactId: v.id("customerPhoneContacts"),
    /** Since when another number has been in use. */
    replacedAt: v.optional(v.number()),
    verifiedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_contactId", ["contactId"]),
};
