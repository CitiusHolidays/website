import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { PhoneChannel } from "./phoneCountries";
import { phoneRoute, readPhoneNumber } from "./phoneNumber";

/**
 * Who may be messaged on their phone. No agreement on record means no message. An agreement is one
 * Traveller's, for one channel and one number. A stop is the number's: it closes every channel for
 * everyone who shares it, until a person agrees again.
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

const SECOND_MS = 1000;

/** Sent stamps whole seconds, so times are compared in those. In the same second the stop wins. */
function stopWins(stoppedAt: number, agreedAt: number) {
  return Math.floor(stoppedAt / SECOND_MS) >= Math.floor(agreedAt / SECOND_MS);
}

/**
 * Why a person gets no message on this number, or null when they may. `agreedAt` is that person's own
 * latest yes to the channel; the stop is everyone's who shares the number.
 */
export function phoneConsentFailure(
  { stoppedAt }: Pick<Contact, "stoppedAt">,
  agreedAt: number | undefined
) {
  if (stoppedAt !== undefined && (agreedAt === undefined || stopWins(stoppedAt, agreedAt))) {
    return "stopped" as const;
  }
  return agreedAt === undefined ? ("no_agreement" as const) : null;
}

/** When this Traveller last agreed to this channel on this number. */
export async function travellerAgreedAt(
  ctx: Ctx,
  travellerId: Id<"travellers">,
  contactId: Id<"customerPhoneContacts">,
  channel: PhoneChannel
) {
  const latest = await ctx.db
    .query("customerPhoneConsents")
    .withIndex("by_travellerId_and_contactId_and_channel_and_at", (q) =>
      q.eq("travellerId", travellerId).eq("contactId", contactId).eq("channel", channel)
    )
    .order("desc")
    .first();
  return latest?.at;
}

/** What Sent should hold: true stops, false starts again, undefined leaves it alone. */
export function optOutForSent({ agreedAt, resumeToldFor, stoppedAt }: Contact) {
  if (stoppedAt === undefined) {
    return;
  }
  if (agreedAt === undefined || stopWins(stoppedAt, agreedAt)) {
    return true;
  }
  return resumeToldFor === stoppedAt ? undefined : false;
}

/**
 * Whether Sent refusing a message says nothing new: when it left, Sent had not heard yet that our last
 * stop was over (`stopNotLifted`), or a stop we know of came after.
 */
export function refusedForKnownStop(
  { stoppedAt }: Contact,
  { leftAt = 0, stopNotLifted }: Pick<Doc<"customerPhoneMessages">, "leftAt" | "stopNotLifted">
) {
  return stopNotLifted === true || (stoppedAt !== undefined && stopWins(stoppedAt, leftAt));
}

export async function openContact(
  ctx: MutationCtx,
  phone: string,
  channel: PhoneChannel,
  now: number
) {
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

interface PhoneConsentInput {
  /** When they said it. */
  at: number;
  /** Where they said it, for example "traveller_form". */
  place: string;
  recordedByStaffId?: Id<"staffUsers">;
  wording: string;
}

function reachableNumber(raw: string) {
  const reading = readPhoneNumber(raw);
  if (reading.kind !== "international") {
    throw new ConvexError("PHONE_COUNTRY_CODE_MISSING");
  }
  return reading.number;
}

/** Records that this Traveller agreed to messages on this channel, on the number they have now. */
export async function recordPhoneAgreement(
  ctx: MutationCtx,
  traveller: Pick<Doc<"travellers">, "_id" | "contactNo" | "jobCardId">,
  { channel, ...given }: PhoneConsentInput & { channel: PhoneChannel }
) {
  const now = Date.now();
  const { at } = given;
  if (!(at <= now)) {
    throw new ConvexError("PHONE_AGREEMENT_IN_FUTURE");
  }
  const contact = await openContact(ctx, reachableNumber(traveller.contactNo ?? ""), channel, now);
  if ((await travellerAgreedAt(ctx, traveller._id, contact._id, channel)) === at) {
    return;
  }
  await ctx.db.insert("customerPhoneConsents", {
    ...given,
    action: "agreed",
    channel,
    contactId: contact._id,
    jobCardId: traveller.jobCardId,
    travellerId: traveller._id,
  });
  const agreedAt = Math.max(contact.agreedAt ?? 0, at);
  await ctx.db.patch("customerPhoneContacts", contact._id, { agreedAt, updatedAt: now });
  if (optOutForSent({ ...contact, agreedAt }) === false) {
    await scheduleContactSync(ctx, contact);
  }
}

/** Records a yes given in the Travel Account, on a number that account has proved. */
export async function recordAccountAgreement(
  ctx: MutationCtx,
  contact: Contact,
  {
    channel,
    reminderId,
    ...given
  }: PhoneConsentInput & { channel: PhoneChannel; reminderId: Id<"customerTripReminders"> }
) {
  await ctx.db.insert("customerPhoneConsents", {
    ...given,
    action: "agreed",
    channel,
    contactId: contact._id,
    reminderId,
  });
  const agreedAt = Math.max(contact.agreedAt ?? 0, given.at);
  await ctx.db.patch("customerPhoneContacts", contact._id, { agreedAt, updatedAt: Date.now() });
  if (optOutForSent({ ...contact, agreedAt }) === false) {
    await scheduleContactSync(ctx, contact);
  }
}

/**
 * Someone answered START. A number does not say who, so it counts only when one Traveller alone ever
 * agreed on it; with several, staff ask and record it. A yes from a Travel Account counts as another
 * person: they switch their reminder on again there.
 */
export async function renewAgreementByPhone(
  ctx: MutationCtx,
  { phone, ...given }: PhoneConsentInput & { channel: PhoneChannel; phone: string }
) {
  const contact = await phoneContact(ctx, reachableNumber(phone));
  if (!contact) {
    return;
  }
  const said = await ctx.db
    .query("customerPhoneConsents")
    .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
    .take(MAX_ROWS);
  if (said.some((row) => row.reminderId)) {
    return;
  }
  const [travellerId, another] = new Set(said.flatMap((row) => row.travellerId ?? []));
  const traveller = travellerId && !another ? await ctx.db.get("travellers", travellerId) : null;
  const reading = readPhoneNumber(traveller?.contactNo ?? "");
  if (traveller && reading.kind === "international" && reading.number === contact.phone) {
    // Sent's clock may be a little ahead of ours.
    await recordPhoneAgreement(ctx, traveller, { ...given, at: Math.min(given.at, Date.now()) });
  }
}

/** Records that this number gets no more messages, on any channel, also when it is new to us. */
export async function recordPhoneStop(
  ctx: MutationCtx,
  { channel, phone: raw, ...given }: PhoneConsentInput & { channel: string; phone: string }
) {
  const now = Date.now();
  const at = Math.min(given.at, now);
  const phone = reachableNumber(raw);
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
export async function scheduleSentRemoval(ctx: MutationCtx, phone: string) {
  const removalId = await ctx.db.insert("customerPhoneContactRemovals", {
    attempts: 0,
    createdAt: Date.now(),
    phone,
  });
  await ctx.scheduler.runAfter(REMOVAL_DELAY_MS, removeRef, { removalId });
}

/** A message loses its number, and one that is still waiting is dropped. */
async function detachMessage(ctx: MutationCtx, { _id, status }: Doc<"customerPhoneMessages">) {
  await ctx.db.patch(
    "customerPhoneMessages",
    _id,
    status === "queued"
      ? {
          contactId: undefined,
          failureCode: "contact_deleted",
          status: "skipped",
          updatedAt: Date.now(),
        }
      : { contactId: undefined }
  );
}

/** Removes everything held for one number here, drops its waiting messages and tells Sent. */
export async function forgetPhoneContact(ctx: MutationCtx, contact: Contact) {
  const [codes, reminders, verified, consents, messages] = await Promise.all([
    ctx.db
      .query("customerPhoneCodes")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerTripReminders")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerVerifiedPhones")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerPhoneConsents")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerPhoneMessages")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
  ]);
  await Promise.all([
    ...codes.map((row) => ctx.db.delete("customerPhoneCodes", row._id)),
    ...reminders.map((row) => ctx.db.delete("customerTripReminders", row._id)),
    ...verified.map((row) => ctx.db.delete("customerVerifiedPhones", row._id)),
    ...consents.map((row) => ctx.db.delete("customerPhoneConsents", row._id)),
    ...messages.map((row) => detachMessage(ctx, row)),
  ]);
  await ctx.db.delete("customerPhoneContacts", contact._id);
  if (contact.firstMessagedAt !== undefined) {
    await scheduleSentRemoval(ctx, contact.phone);
  }
}

/** The number an account uses now, of those it has proved. */
export async function currentVerifiedPhone(ctx: Ctx, authUserId: string) {
  const proved = await ctx.db
    .query("customerVerifiedPhones")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .take(MAX_ROWS);
  return proved.find((row) => row.replacedAt === undefined) ?? null;
}

/** Everything through which one person, whose account is being deleted, is tied to phone numbers. */
interface PersonOnPhones {
  accountIds: ReadonlySet<string>;
  codeIds: ReadonlySet<Id<"customerPhoneCodes">>;
  reminderIds: ReadonlySet<Id<"customerTripReminders">>;
  travellerIds: ReadonlySet<Id<"travellers">>;
}

/**
 * Takes one person off a number. It stays, with any stop, for another account that proved it and for a
 * Traveller without an account who said yes on it, and so do their agreements and messages. Without
 * anyone else, everything held for the number goes.
 */
export async function leavePhoneContact(
  ctx: MutationCtx,
  contact: Contact,
  { accountIds, codeIds, reminderIds, travellerIds }: PersonOnPhones
) {
  const [proved, consents, messages] = await Promise.all([
    ctx.db
      .query("customerVerifiedPhones")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerPhoneConsents")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
    ctx.db
      .query("customerPhoneMessages")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .take(MAX_ROWS),
  ]);
  const isTheirs = (
    row: Pick<Doc<"customerPhoneMessages">, "codeId" | "reminderId" | "travellerId">
  ) =>
    (row.codeId !== undefined && codeIds.has(row.codeId)) ||
    (row.reminderId !== undefined && reminderIds.has(row.reminderId)) ||
    (row.travellerId !== undefined && travellerIds.has(row.travellerId));
  const agreed = consents.filter(
    (row) => row.action === "agreed" && (row.reminderId || row.travellerId) && !isTheirs(row)
  );
  if (agreed.length === 0 && proved.every((row) => accountIds.has(row.authUserId))) {
    await forgetPhoneContact(ctx, contact);
    return;
  }
  await Promise.all([
    ...consents.filter(isTheirs).map((row) => ctx.db.delete("customerPhoneConsents", row._id)),
    ...messages.filter(isTheirs).map((row) => detachMessage(ctx, row)),
  ]);
  await ctx.db.patch("customerPhoneContacts", contact._id, {
    agreedAt: agreed.length > 0 ? Math.max(...agreed.map(({ at }) => at)) : undefined,
    updatedAt: Date.now(),
  });
}

/** What is held for numbers as people typed them. */
export async function contactsOfPhones(ctx: Ctx, phones: readonly (string | undefined)[]) {
  const numbers = new Set(
    phones.flatMap((phone) => {
      const reading = readPhoneNumber(phone ?? "");
      return reading.kind === "international" ? [reading.number] : [];
    })
  );
  const contacts = await Promise.all([...numbers].map((phone) => phoneContact(ctx, phone)));
  return contacts.filter((contact) => contact !== null);
}

/** Forgets numbers as people typed them. One nobody was messaged on has nothing to remove. */
export async function forgetPhones(ctx: MutationCtx, phones: readonly (string | undefined)[]) {
  const contacts = await contactsOfPhones(ctx, phones);
  await Promise.all(contacts.map((contact) => forgetPhoneContact(ctx, contact)));
}

/**
 * For a Traveller past retention: what they agreed to goes, and their number too unless it was used
 * again since `cutoff`.
 */
export async function forgetUnusedPhone(
  ctx: MutationCtx,
  traveller: Pick<Doc<"travellers">, "_id" | "contactNo">,
  cutoff: number
) {
  const agreements = await ctx.db
    .query("customerPhoneConsents")
    .withIndex("by_travellerId_and_contactId_and_channel_and_at", (q) =>
      q.eq("travellerId", traveller._id)
    )
    .take(MAX_ROWS);
  await Promise.all(agreements.map((row) => ctx.db.delete("customerPhoneConsents", row._id)));
  const reading = readPhoneNumber(traveller.contactNo ?? "");
  const contact = reading.kind === "international" ? await phoneContact(ctx, reading.number) : null;
  if (!contact || contact.updatedAt >= cutoff) {
    return;
  }
  const account = await ctx.db
    .query("customerVerifiedPhones")
    .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
    .first();
  // An account that proved this number still uses it. It goes when that account does.
  if (!account) {
    await forgetPhoneContact(ctx, contact);
  }
}
