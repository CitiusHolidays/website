import { RateLimiter } from "@convex-dev/rate-limiter";
import { makeFunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { loadOwnConfirmedTrip } from "./customerConfirmedTrips";
import { canonicalAuthUserId } from "./lib/authIdentity";
import { ensureCanonicalIdentityLink } from "./lib/customerIdentityAccess";
import {
  maskedPhone,
  PHONE_CODE_TRIES,
  PHONE_CODE_TTL_MS,
  phoneCodeFor,
  phoneCodeHash,
} from "./lib/customerPhoneCode";
import {
  forgetPhoneContact,
  openContact,
  phoneConsentFailure,
  recordAccountAgreement,
} from "./lib/customerPhoneConsent";
import {
  phoneMessagesOff,
  queuePhoneMessage,
  TRIP_REMINDERS_CONTROL,
} from "./lib/customerPhoneOutbox";
import { dayPlanAnnouncement } from "./lib/dayPlanReminders";
import { phoneRoute, readPhoneNumber } from "./lib/phoneNumber";
import { rateLimiterComponent } from "./lib/rateLimiterComponent";

/**
 * Trip reminders from the Travel Account (docs/CUSTOMER_PHONE_MESSAGES.md): a customer proves a phone
 * number with a code, then chooses for each confirmed trip whether to hear of a new day plan. Off is
 * always possible, also while the switch is off, the trip is gone or the number was changed.
 */

type Ctx = MutationCtx | QueryCtx;
type Reminder = Doc<"customerTripReminders">;

const DAY_MS = 86_400_000;
const WORDING = "2026-12-31";
const PLACE = "account_trip_reminders";
const MAX_REMINDERS = 200;
const ANNOUNCE_BATCH = 25;
/** A code's rows go a day after it ran out, with a number that nobody proved. */
const CODE_KEPT_MS = DAY_MS;

const limiter = new RateLimiter(rateLimiterComponent, {
  phoneCodesOverall: { kind: "fixed window", period: DAY_MS, rate: 200 },
  phoneCodesPerAccount: { kind: "fixed window", period: DAY_MS, rate: 5 },
  phoneCodesPerNumber: { kind: "fixed window", period: DAY_MS, rate: 3 },
});

const dropCodeRef = makeFunctionReference<
  "mutation",
  { codeId: Id<"customerPhoneCodes">; contactId: Id<"customerPhoneContacts"> },
  null
>("customerTripReminders:dropCode");

const authSecret = () => process.env.BETTER_AUTH_SECRET ?? "";

async function requireAccount(ctx: MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!(identity && canonicalAuthUserId(identity))) {
    throw new ConvexError("UNAUTHORIZED");
  }
  return await ensureCanonicalIdentityLink(ctx, identity);
}

async function verifiedContact(ctx: Ctx, authUserId: string) {
  const row = await ctx.db
    .query("customerVerifiedPhones")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .first();
  const contact = row && (await ctx.db.get("customerPhoneContacts", row.contactId));
  return row && contact ? { contact, row } : null;
}

async function remindersOf(ctx: Ctx, authUserId: string) {
  return await ctx.db
    .query("customerTripReminders")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .take(MAX_REMINDERS);
}

/** On, as the customer means it: a stop sent from the phone has switched it off as well. */
const isOn = (reminder: Reminder, contact: Doc<"customerPhoneContacts"> | undefined) =>
  reminder.offAt === undefined &&
  contact?._id === reminder.contactId &&
  phoneConsentFailure(contact, reminder.agreedAt) === null;

export const getMine = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, { referenceNow }) => {
    const identity = await ctx.auth.getUserIdentity();
    const authUserId = identity ? canonicalAuthUserId(identity) : null;
    if (!authUserId) {
      return { available: false, phone: null, tripsOn: [] };
    }
    const [control, verified, reminders] = await Promise.all([
      resolveOperationalControl(ctx, TRIP_REMINDERS_CONTROL, { at: referenceNow }),
      verifiedContact(ctx, authUserId),
      remindersOf(ctx, authUserId),
    ]);
    return {
      available: control.enabled,
      phone: verified && maskedPhone(verified.contact.phone),
      tripsOn: reminders
        .filter((row) => isOn(row, verified?.contact))
        .map((row) => row.confirmedOfferId),
    };
  },
  returns: v.object({
    /** Whether a reminder can be switched on. Off works regardless. */
    available: v.boolean(),
    phone: v.union(v.string(), v.null()),
    tripsOn: v.array(v.id("confirmedOffers")),
  }),
});

async function openCodes(ctx: MutationCtx, authUserId: string) {
  const codes = await ctx.db
    .query("customerPhoneCodes")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .collect();
  return codes.filter((code) => code.endedAt === undefined);
}

const refusalValidator = v.union(
  v.literal("not_available"),
  v.literal("number_not_reachable"),
  v.literal("number_stopped"),
  v.literal("number_unreadable"),
  v.literal("too_many")
);

/** Sends a code to a number, so that it can be shown to be the customer's own. */
export const requestCode = mutation({
  args: { phone: v.string() },
  handler: async (ctx, { phone }) => {
    const authUserId = await requireAccount(ctx);
    const refused = (reason: typeof refusalValidator.type) => ({
      reason,
      status: "refused" as const,
    });
    const now = Date.now();
    if (await phoneMessagesOff(ctx, now, "phone_code")) {
      return refused("not_available");
    }
    const reading = readPhoneNumber(phone);
    if (reading.kind !== "international") {
      return refused("number_unreadable");
    }
    const route = phoneRoute(reading.number);
    if (route.kind !== "channel") {
      return refused("number_not_reachable");
    }
    const { ok: accountMay } = await limiter.limit(ctx, "phoneCodesPerAccount", {
      key: authUserId,
    });
    if (!accountMay) {
      return refused("too_many");
    }
    const contact = await openContact(ctx, reading.number, route.channel, now);
    if (contact.stoppedAt !== undefined) {
      return refused("number_stopped");
    }
    const { ok: numberMay } = await limiter.limit(ctx, "phoneCodesPerNumber", {
      key: contact._id,
    });
    const { ok: dayMay } = numberMay
      ? await limiter.limit(ctx, "phoneCodesOverall")
      : { ok: false };
    if (!dayMay) {
      return refused("too_many");
    }
    for (const code of await openCodes(ctx, authUserId)) {
      // biome-ignore lint/performance/noAwaitInLoops: at most one is open
      await ctx.db.patch("customerPhoneCodes", code._id, { endedAt: now });
    }
    const codeId = await ctx.db.insert("customerPhoneCodes", {
      authUserId,
      codeHash: "",
      contactId: contact._id,
      createdAt: now,
      expiresAt: now + PHONE_CODE_TTL_MS,
      wrongTries: 0,
    });
    const code = await phoneCodeFor(authSecret(), codeId);
    await ctx.db.patch("customerPhoneCodes", codeId, {
      codeHash: await phoneCodeHash(authSecret(), codeId, code),
    });
    await queuePhoneMessage(ctx, {
      channel: route.channel,
      codeId,
      contactId: contact._id,
      template: "phone_code",
    });
    await ctx.scheduler.runAfter(PHONE_CODE_TTL_MS + CODE_KEPT_MS, dropCodeRef, {
      codeId,
      contactId: contact._id,
    });
    return { phone: maskedPhone(reading.number), status: "sent" as const };
  },
  returns: v.union(
    v.object({ phone: v.string(), status: v.literal("sent") }),
    v.object({ reason: refusalValidator, status: v.literal("refused") })
  ),
});

/** Checks a code. A wrong one is counted, so it is answered and not thrown. */
export const confirmCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const authUserId = await requireAccount(ctx);
    const now = Date.now();
    const [code] = await openCodes(ctx, authUserId);
    const contact = code ? await ctx.db.get("customerPhoneContacts", code.contactId) : null;
    if (!(code && contact) || code.expiresAt <= now) {
      return { status: "ended" as const };
    }
    const typed = args.code.replaceAll(/\D/g, "");
    if ((await phoneCodeHash(authSecret(), code._id, typed)) !== code.codeHash) {
      const wrongTries = code.wrongTries + 1;
      const isOver = wrongTries >= PHONE_CODE_TRIES;
      await ctx.db.patch("customerPhoneCodes", code._id, {
        endedAt: isOver ? now : undefined,
        wrongTries,
      });
      return isOver
        ? { status: "ended" as const }
        : { status: "wrong" as const, triesLeft: PHONE_CODE_TRIES - wrongTries };
    }
    await ctx.db.patch("customerPhoneCodes", code._id, { endedAt: now });
    const verified = await verifiedContact(ctx, authUserId);
    if (verified) {
      await ctx.db.delete("customerVerifiedPhones", verified.row._id);
    }
    await ctx.db.insert("customerVerifiedPhones", {
      authUserId,
      contactId: contact._id,
      verifiedAt: now,
    });
    // A yes was for the number of that time, so a new number starts with every reminder off.
    const moved = (await remindersOf(ctx, authUserId)).filter(
      (row) => row.offAt === undefined && row.contactId !== contact._id
    );
    await Promise.all(
      moved.map((row) =>
        ctx.db.patch("customerTripReminders", row._id, { offAt: now, updatedAt: now })
      )
    );
    return { phone: maskedPhone(contact.phone), status: "verified" as const };
  },
  returns: v.union(
    v.object({ phone: v.string(), status: v.literal("verified") }),
    v.object({ status: v.literal("wrong"), triesLeft: v.number() }),
    v.object({ status: v.literal("ended") })
  ),
});

async function switchOn(
  ctx: MutationCtx,
  authUserId: string,
  confirmedOfferId: Id<"confirmedOffers">,
  existing: Reminder | undefined
) {
  const now = Date.now();
  const [off, verified, trip] = await Promise.all([
    phoneMessagesOff(ctx, now, "day_plan"),
    verifiedContact(ctx, authUserId),
    loadOwnConfirmedTrip(ctx, authUserId, confirmedOfferId),
  ]);
  const route = verified && phoneRoute(verified.contact.phone);
  if (off || !(trip && verified) || route?.kind !== "channel") {
    return false;
  }
  const { contact } = verified;
  if (existing && isOn(existing, contact) && existing.channel === route.channel) {
    return true;
  }
  const { stoppedAt = 0 } = contact;
  const given = {
    // A yes in the same second as a stop would lose to it, and this one came after.
    agreedAt: Math.max(now, stoppedAt + 1000),
    channel: route.channel,
    contactId: contact._id,
    offAt: undefined,
    updatedAt: now,
  };
  let reminderId = existing?._id;
  if (reminderId) {
    await ctx.db.patch("customerTripReminders", reminderId, given);
  } else {
    reminderId = await ctx.db.insert("customerTripReminders", {
      ...given,
      authUserId,
      confirmedOfferId,
    });
  }
  await recordAccountAgreement(ctx, contact, {
    at: given.agreedAt,
    channel: route.channel,
    place: PLACE,
    reminderId,
    wording: WORDING,
  });
  return true;
}

/** The choice for one trip. `isOn` in the answer is how it stands now. */
export const choose = mutation({
  args: { confirmedOfferId: v.string(), wanted: v.boolean() },
  handler: async (ctx, { confirmedOfferId: rawOfferId, wanted }) => {
    const authUserId = await requireAccount(ctx);
    const confirmedOfferId = ctx.db.normalizeId("confirmedOffers", rawOfferId);
    if (!confirmedOfferId) {
      return { isOn: false };
    }
    const existing = (await remindersOf(ctx, authUserId)).find(
      (row) => row.confirmedOfferId === confirmedOfferId
    );
    if (wanted) {
      return { isOn: await switchOn(ctx, authUserId, confirmedOfferId, existing) };
    }
    if (existing && existing.offAt === undefined) {
      const now = Date.now();
      await ctx.db.patch("customerTripReminders", existing._id, { offAt: now, updatedAt: now });
    }
    return { isOn: false };
  },
  returns: v.object({ isOn: v.boolean() }),
});

/** Queues one message per reminder and plan, a few people at a time. Running it again adds none. */
export const announcePlan = internalMutation({
  args: { after: v.optional(v.number()), planId: v.id("itineraries") },
  handler: async (ctx, { after = 0, planId }) => {
    const plan = await ctx.db.get("itineraries", planId);
    const job = plan && (await ctx.db.get("jobCards", plan.jobCardId));
    const order = job?.queryId ? await ctx.db.get("queries", job.queryId) : null;
    if (!order?.confirmedOfferId || (await phoneMessagesOff(ctx, Date.now(), "day_plan"))) {
      return null;
    }
    const { confirmedOfferId } = order;
    const reminders = await ctx.db
      .query("customerTripReminders")
      .withIndex("by_confirmedOfferId", (q) =>
        q.eq("confirmedOfferId", confirmedOfferId).gt("_creationTime", after)
      )
      .take(ANNOUNCE_BATCH);
    await Promise.all(
      reminders.map(async (reminder) => {
        const told = await ctx.db
          .query("customerPhoneMessages")
          .withIndex("by_reminderId_and_planId", (q) =>
            q.eq("reminderId", reminder._id).eq("planId", planId)
          )
          .first();
        if (!told && reminder.offAt === undefined) {
          const { channel, contactId } = reminder;
          await queuePhoneMessage(ctx, {
            channel,
            contactId,
            planId,
            reminderId: reminder._id,
            template: "day_plan",
          });
        }
      })
    );
    const last = reminders[ANNOUNCE_BATCH - 1];
    if (last) {
      await ctx.scheduler.runAfter(0, dayPlanAnnouncement, { after: last._creationTime, planId });
    }
    return null;
  },
  returns: v.null(),
});

/** Whether anything but old codes still needs this number. A stop is kept for good. */
async function isInUse(ctx: MutationCtx, contact: Doc<"customerPhoneContacts">) {
  if (contact.stoppedAt !== undefined || contact.agreedAt !== undefined) {
    return true;
  }
  const [code, verified] = await Promise.all([
    ctx.db
      .query("customerPhoneCodes")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .first(),
    ctx.db
      .query("customerVerifiedPhones")
      .withIndex("by_contactId", (q) => q.eq("contactId", contact._id))
      .first(),
  ]);
  return Boolean(code || verified);
}

/** The code may be gone already, with a deleted account; the number it went to still has to go. */
export const dropCode = internalMutation({
  args: { codeId: v.id("customerPhoneCodes"), contactId: v.id("customerPhoneContacts") },
  handler: async (ctx, { codeId, contactId }) => {
    if (await ctx.db.get("customerPhoneCodes", codeId)) {
      await ctx.db.delete("customerPhoneCodes", codeId);
    }
    const contact = await ctx.db.get("customerPhoneContacts", contactId);
    if (contact && !(await isInUse(ctx, contact))) {
      await forgetPhoneContact(ctx, contact);
    }
    return null;
  },
  returns: v.null(),
});
