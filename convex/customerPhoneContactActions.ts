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
    if (!(apiKey && contact)) {
      return null;
    }
    const id = contact.sentContactId ?? (await openSentContact(apiKey, contact.phone));
    const saved = id
      ? await updateSentContact(apiKey, id, { channel: contact.channel, optOut: contact.optOut })
      : null;
    if (id && saved) {
      await ctx.runMutation(internal.customerPhoneContacts.recordSync, {
        contactId,
        resumeToldFor: contact.optOut === false ? contact.stoppedAt : undefined,
        sentContactId: id,
        stopFound: saved.optedOut && contact.optOut === undefined,
      });
      return null;
    }
    const wait = RETRY_WAITS_MINUTES[attempt];
    if (wait !== undefined) {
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
    let id: string | null | undefined = removal.sentContactId;
    if (apiKey && !id && removal.phone) {
      id = await findSentContact(apiKey, removal.phone);
    }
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
