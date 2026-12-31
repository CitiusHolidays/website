"use node";

import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import {
  deleteSentContact,
  findSentContact,
  openSentContact,
  updateSentContact,
} from "./lib/sentApi";
import { sentApiKey } from "./lib/sentSettings";

/** Keeps Sent's Contacts the same as ours: the number, the channel and the stop, nothing else. */

const syncRef = makeFunctionReference<
  "action",
  { attempt?: number; contactId: Id<"customerPhoneContacts"> },
  null
>("customerPhoneContactActions:sync");
const RETRY_WAITS_MINUTES = [1, 10, 60, 720];
const MINUTE_MS = 60_000;

export const sync = internalAction({
  args: { attempt: v.optional(v.number()), contactId: v.id("customerPhoneContacts") },
  handler: async (ctx, { attempt = 0, contactId }): Promise<null> => {
    const apiKey = sentApiKey();
    const contact = await ctx.runQuery(internal.customerPhoneContacts.forSync, { contactId });
    if (!contact) {
      return null;
    }
    const askedAt = Date.now();
    // Looked up by number each time: an id saved earlier can be one Sent no longer knows.
    const id = apiKey ? await openSentContact(apiKey, contact.phone) : null;
    const saved =
      apiKey && id
        ? await updateSentContact(apiKey, id, { channel: contact.channel, optOut: contact.optOut })
        : null;
    if (saved) {
      const { optOut, phone, stoppedAt } = contact;
      await ctx.runMutation(internal.customerPhoneContacts.recordSync, {
        askedAt,
        contactId,
        phone,
        told: optOut === undefined ? undefined : { optOut, stoppedAt },
        unknownStop: saved.optedOut && optOut === undefined,
      });
      return null;
    }
    const wait = RETRY_WAITS_MINUTES[attempt];
    if (wait === undefined) {
      await ctx.runMutation(internal.customerPhoneContacts.recordSyncGaveUp, { contactId });
    } else {
      await ctx.scheduler.runAfter(wait * MINUTE_MS, syncRef, { attempt: attempt + 1, contactId });
    }
    return null;
  },
  returns: v.null(),
});

export const remove = internalAction({
  args: { removalId: v.id("customerPhoneContactRemovals") },
  handler: async (ctx, { removalId }): Promise<null> => {
    const removal = await ctx.runQuery(internal.customerPhoneContacts.getRemoval, { removalId });
    if (!removal) {
      return null;
    }
    const apiKey = sentApiKey();
    const id = apiKey && removal.phone ? await findSentContact(apiKey, removal.phone) : undefined;
    // Null: Sent has no such contact, so there is nothing left to remove.
    const done = id === null || Boolean(apiKey && id && (await deleteSentContact(apiKey, id)));
    await ctx.runMutation(internal.customerPhoneContacts.recordRemoval, {
      done,
      removalId,
      sentContactId: id ?? undefined,
    });
    return null;
  },
  returns: v.null(),
});
