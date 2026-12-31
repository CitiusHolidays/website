import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { PhoneChannel } from "./phoneCountries";
import { phoneRoute, readPhoneNumber } from "./phoneNumber";

/**
 * Who may be messaged on their phone. No agreement on record means no message, and a stop closes
 * every channel until the person agrees again.
 */

type Ctx = QueryCtx | MutationCtx;
type Contact = Doc<"customerPhoneContacts">;

const syncRef = makeFunctionReference<
  "action",
  { attempt?: number; contactId: Id<"customerPhoneContacts"> },
  null
>("customerPhoneContactActions:sync");
const removeRef = makeFunctionReference<
  "action",
  { removalId: Id<"customerPhoneContactRemovals"> },
  null
>("customerPhoneContactActions:remove");

/** Longer than any request to Sent takes, so a message on its way has made its contact by then. */
const REMOVAL_DELAY_MS = 60_000;
const MAX_ROWS = 500;

export async function phoneContact(ctx: Ctx, phone: string) {
  return await ctx.db
    .query("customerPhoneContacts")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .unique();
}

async function agreedAt(ctx: Ctx, contactId: Id<"customerPhoneContacts">, channel: string) {
  const latest = await ctx.db
    .query("customerPhoneConsents")
    .withIndex("by_contactId_and_action_and_channel_and_at", (q) =>
      q.eq("contactId", contactId).eq("action", "agreed").eq("channel", channel)
    )
    .order("desc")
    .first();
  return latest?.at ?? null;
}

/** Why this person gets no message on this channel, or null when they may. */
export async function phoneConsentFailure(ctx: Ctx, contact: Contact, channel: PhoneChannel) {
  const agreed = await agreedAt(ctx, contact._id, channel);
  if (contact.stoppedAt !== undefined && contact.stoppedAt >= (agreed ?? 0)) {
    return "stopped" as const;
  }
  return agreed === null ? ("no_agreement" as const) : null;
}

/** What Sent should hold: true stops, false starts again, undefined leaves it alone. */
export async function optOutForSent(ctx: Ctx, contact: Contact) {
  if (contact.stoppedAt === undefined) {
    return;
  }
  const failures = await Promise.all(
    (["rcs", "whatsapp"] as const).map((channel) => phoneConsentFailure(ctx, contact, channel))
  );
  if (failures.every((failure) => failure !== null)) {
    return true;
  }
  return contact.resumeToldFor === contact.stoppedAt ? undefined : false;
}

async function openContact(ctx: MutationCtx, phone: string, channel: PhoneChannel, now: number) {
  const existing = await phoneContact(ctx, phone);
  if (existing) {
    return existing;
  }
  const id = await ctx.db.insert("customerPhoneContacts", {
    channel,
    createdAt: now,
    phone,
    updatedAt: now,
  });
  const contact = await ctx.db.get("customerPhoneContacts", id);
  if (!contact) {
    throw new ConvexError("PHONE_CONTACT_NOT_SAVED");
  }
  return contact;
}

/** Sent hears of it only for someone it may already know. */
export async function scheduleContactSync(ctx: MutationCtx, contact: Contact) {
  if (contact.firstMessagedAt !== undefined) {
    await ctx.scheduler.runAfter(0, syncRef, { contactId: contact._id });
  }
}

export interface PhoneConsentInput {
  /** When they said it. A time still to come counts as now. */
  at: number;
  channel: string;
  /** With its country code, however it was typed. */
  phone: string;
  place: string;
  recordedByStaffId?: Id<"staffUsers">;
  wording: string;
}

function reachablePhone(raw: string) {
  const reading = readPhoneNumber(raw);
  if (reading.kind !== "international") {
    throw new ConvexError("PHONE_COUNTRY_CODE_MISSING");
  }
  return reading.number;
}

/** Records that this person agreed to messages on this channel. */
export async function recordPhoneAgreement(
  ctx: MutationCtx,
  { channel, phone: raw, ...given }: PhoneConsentInput & { channel: PhoneChannel }
) {
  const now = Date.now();
  const at = Math.min(given.at, now);
  const contact = await openContact(ctx, reachablePhone(raw), channel, now);
  const latest = await agreedAt(ctx, contact._id, channel);
  if (latest !== null && latest >= at) {
    return contact._id;
  }
  await ctx.db.insert("customerPhoneConsents", {
    ...given,
    action: "agreed",
    at,
    channel,
    contactId: contact._id,
  });
  await ctx.db.patch("customerPhoneContacts", contact._id, { updatedAt: now });
  if (contact.stoppedAt !== undefined && at > contact.stoppedAt) {
    await scheduleContactSync(ctx, contact);
  }
  return contact._id;
}

/** Records that this person wants no more messages, on any channel. It holds for a new number too. */
export async function recordPhoneStop(
  ctx: MutationCtx,
  { channel, phone: raw, ...given }: PhoneConsentInput
) {
  const now = Date.now();
  const at = Math.min(given.at, now);
  const phone = reachablePhone(raw);
  const route = phoneRoute(phone);
  const contact = await openContact(
    ctx,
    phone,
    route.kind === "channel" ? route.channel : "whatsapp",
    now
  );
  if (contact.stoppedAt !== undefined && contact.stoppedAt >= at) {
    return contact._id;
  }
  await ctx.db.insert("customerPhoneConsents", {
    ...given,
    action: "stopped",
    at,
    channel,
    contactId: contact._id,
  });
  await ctx.db.patch("customerPhoneContacts", contact._id, { stoppedAt: at, updatedAt: now });
  await scheduleContactSync(ctx, contact);
  return contact._id;
}

/** Asks Sent to remove a contact, and keeps asking until it has. */
export async function scheduleSentRemoval(
  ctx: MutationCtx,
  known: Pick<Doc<"customerPhoneContactRemovals">, "phone" | "sentContactId">
) {
  const removalId = await ctx.db.insert("customerPhoneContactRemovals", {
    ...known,
    attempts: 0,
    createdAt: Date.now(),
  });
  await ctx.scheduler.runAfter(REMOVAL_DELAY_MS, removeRef, { removalId });
}

/** Removes everything held for one number here, drops its waiting messages and tells Sent. */
export async function forgetPhoneContact(ctx: MutationCtx, contact: Contact) {
  const [consents, messages] = await Promise.all([
    ctx.db
      .query("customerPhoneConsents")
      .withIndex("by_contactId_and_action_and_channel_and_at", (q) =>
        q.eq("contactId", contact._id)
      )
      .take(MAX_ROWS),
    ctx.db
      .query("customerPhoneMessages")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
  ]);
  const now = Date.now();
  await Promise.all([
    ...consents.map((row) => ctx.db.delete("customerPhoneConsents", row._id)),
    ...messages.map((row) =>
      ctx.db.patch(
        "customerPhoneMessages",
        row._id,
        row.status === "queued"
          ? {
              contactId: undefined,
              failureCode: "contact_deleted",
              status: "skipped",
              updatedAt: now,
            }
          : { contactId: undefined }
      )
    ),
  ]);
  await ctx.db.delete("customerPhoneContacts", contact._id);
  if (contact.sentContactId || contact.firstMessagedAt !== undefined) {
    await scheduleSentRemoval(
      ctx,
      contact.sentContactId ? { sentContactId: contact.sentContactId } : { phone: contact.phone }
    );
  }
}

/** The same for numbers as people typed them. One nobody was messaged on has nothing to remove. */
export async function forgetPhones(ctx: MutationCtx, phones: readonly (string | undefined)[]) {
  const numbers = new Set(
    phones.flatMap((phone) => {
      const reading = readPhoneNumber(phone ?? "");
      return reading.kind === "international" ? [reading.number] : [];
    })
  );
  const contacts = await Promise.all([...numbers].map((phone) => phoneContact(ctx, phone)));
  await Promise.all(
    contacts.flatMap((contact) => (contact ? [forgetPhoneContact(ctx, contact)] : []))
  );
}

/** For a Traveller past retention: their number goes too, unless it was used again since `cutoff`. */
export async function forgetUnusedPhone(
  ctx: MutationCtx,
  phone: string | undefined,
  cutoff: number
) {
  const reading = readPhoneNumber(phone ?? "");
  const contact = reading.kind === "international" ? await phoneContact(ctx, reading.number) : null;
  if (contact && contact.updatedAt < cutoff) {
    await forgetPhoneContact(ctx, contact);
  }
}
