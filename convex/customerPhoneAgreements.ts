import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { createActivity, PERMISSIONS, type PortalAccess, requireStaff } from "./crm/lib";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { loadWritableJob, travellerInGroupScope } from "./crm/tourManagerGroupScope";
import { travelDates } from "./customerApp";
import { authorizedCustomerIdentityIds } from "./lib/customerIdentityAccess";
import {
  phoneConsentFailure,
  phoneContact,
  phoneStoppedAt,
  recordPhoneAgreement,
  recordPhoneStop,
  travellerAgreedAt,
} from "./lib/customerPhoneConsent";
import { PHONE_MESSAGES_CONTROL } from "./lib/customerPhoneOutbox";
import { phoneChannelValidator } from "./lib/customerPhoneTables";
import { isTakenAway } from "./lib/customerTripAccessHolds";
import type { PhoneChannel } from "./lib/phoneCountries";
import { PHONE_MESSAGE_WORDING } from "./lib/phoneMessageWording";
import { phoneRoute, readPhoneNumber } from "./lib/phoneNumber";

/**
 * The screens where a person agrees to messages on their phone, or stops them
 * (docs/CUSTOMER_PHONE_MESSAGES.md). A yes is one Traveller's: a customer gives it for the Travellers
 * they are themselves, and staff for one Traveller who told them. Nothing here says yes for the
 * others who share a number.
 */

type Ctx = QueryCtx | MutationCtx;
type Traveller = Doc<"travellers">;

const MAX_ENTITLEMENTS = 200;
const MAX_REMINDERS = 200;
const ACCOUNT_PLACE = "account_profile";
/** How someone told staff, kept as `staff_phone_call` and so on. */
const STAFF_PLACE = "staff_";
const howValidator = v.union(
  v.literal("email"),
  v.literal("in_person"),
  v.literal("message"),
  v.literal("phone_call")
);

async function phoneMessagesAreOn(ctx: Ctx) {
  const { enabled } = await resolveOperationalControl(ctx, PHONE_MESSAGES_CONTROL, {
    at: Date.now(),
  });
  return enabled;
}

/** A number we may message, and the channel of its country. The reason instead, when we may not. */
function reachable(raw: string | undefined) {
  if (!raw?.trim()) {
    return { problem: "no_number" as const };
  }
  const reading = readPhoneNumber(raw);
  if (reading.kind !== "international") {
    return { problem: "country_code_missing" as const };
  }
  const route = phoneRoute(reading.number);
  if (route.kind !== "channel") {
    return { problem: "country_not_covered" as const };
  }
  return { channel: route.channel, number: reading.number, problem: null };
}

/** The latest yes of this Traveller on this number, and whether it stands. */
async function agreementOn(
  ctx: Ctx,
  travellerId: Id<"travellers">,
  { channel, number }: { channel: PhoneChannel; number: string }
) {
  const contact = await phoneContact(ctx, number);
  if (!contact) {
    const isStopped = (await phoneStoppedAt(ctx, number)) !== undefined;
    return { contact: null, state: isStopped ? ("stopped" as const) : ("none" as const) };
  }
  const at = await travellerAgreedAt(ctx, travellerId, contact._id, channel);
  const failure = phoneConsentFailure(contact, at);
  if (failure === null) {
    return { at, contact, state: "agreed" as const };
  }
  return { contact, state: failure === "stopped" ? ("stopped" as const) : ("none" as const) };
}

/** The Travellers the caller is, on the trips open to them. An invite they claimed says so. */
async function myTravellers(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity();
  const identityIds = identity ? await authorizedCustomerIdentityIds(ctx, identity) : [];
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("customerJourneyEntitlements")
        .withIndex("by_authUserId_and_revokedAt", (q) =>
          q.eq("authUserId", authUserId).eq("revokedAt", undefined)
        )
        .order("desc")
        .take(MAX_ENTITLEMENTS)
    )
  );
  // A trip that staff took away names nothing here either.
  const grants = pages.flat();
  const taken = await Promise.all(grants.map((grant) => isTakenAway(ctx, grant)));
  const open = grants.filter((_, index) => !taken[index]);
  const ids = new Set(open.flatMap(({ travellerId }) => travellerId ?? []));
  const rows = await Promise.all([...ids].map((id) => ctx.db.get("travellers", id)));
  return {
    identityIds,
    travellers: rows.filter(
      (row): row is Traveller => row !== null && !row.cancellation && row.isMinor === false
    ),
  };
}

/** Which of the caller's own Travellers have this number, as staff hold it. */
function onNumber(travellers: Traveller[], number: string) {
  return travellers.filter(({ contactNo }) => {
    const reading = readPhoneNumber(contactNo ?? "");
    return reading.kind === "international" && reading.number === number;
  });
}

/** Whether a day plan reminder of the caller's to this number is off because the number was stopped. */
async function remindersStopped(ctx: Ctx, identityIds: string[], number: string) {
  const contact = await phoneContact(ctx, number);
  if (contact?.stoppedAt === undefined) {
    return false;
  }
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("customerTripReminders")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
        .take(MAX_REMINDERS)
    )
  );
  return pages
    .flat()
    .some(
      ({ agreedAt, contactId, offAt }) =>
        offAt === undefined &&
        contactId === contact._id &&
        phoneConsentFailure(contact, agreedAt) === "stopped"
    );
}

const tripValidator = v.object({
  destination: v.string(),
  /** Whose trip it is, as the app shows it: tells apart two to one place on the same day. */
  groupName: v.string(),
  startDate: v.string(),
  travellerId: v.id("travellers"),
});

/** How a trip is named beside the tick, so that nobody has to guess which one a yes is for. */
async function tripOf(ctx: Ctx, traveller: Traveller) {
  const job = await ctx.db.get("jobCards", traveller.jobCardId);
  const { batch, travelStartDate } = job
    ? await travelDates(ctx, job, traveller)
    : { batch: null, travelStartDate: null };
  return {
    destination: (batch?.destination || job?.destination || "").trim(),
    groupName: job?.clientName ?? "",
    startDate: travelStartDate ?? "",
    travellerId: traveller._id,
  };
}

/** The caller's own Travellers on this number, each with whether its yes stands. */
async function standingOn(
  ctx: Ctx,
  travellers: Traveller[],
  reach: { channel: PhoneChannel; number: string }
) {
  const mine = onNumber(travellers, reach.number);
  const agreements = await Promise.all(mine.map(({ _id }) => agreementOn(ctx, _id, reach)));
  const isAgreed = (index: number) => agreements[index]?.state === "agreed";
  return {
    agreed: mine.filter((_, index) => isAgreed(index)),
    open: mine.filter((_, index) => !isAgreed(index)),
  };
}

/**
 * For the tick under the caller's own phone field. Null while phone messages are switched off, and
 * for someone who is no Traveller on any trip: there is nothing for them to agree to. `agreed` names
 * every trip whose yes counts now, and `open` those on this number that have none.
 */
export const getMine = query({
  args: { phone: v.string() },
  handler: async (ctx, { phone }) => {
    if (!(await phoneMessagesAreOn(ctx))) {
      return null;
    }
    const { identityIds, travellers } = await myTravellers(ctx);
    if (travellers.length === 0) {
      return null;
    }
    const reach = reachable(phone);
    if (reach.problem !== null) {
      return {
        agreed: [],
        channel: null,
        onOtherNumber: false,
        open: [],
        problem: reach.problem,
        remindersStopped: false,
      };
    }
    const { agreed, open } = await standingOn(ctx, travellers, reach);
    const count = agreed.length + open.length;
    const named = (rows: Traveller[]) => Promise.all(rows.map((row) => tripOf(ctx, row)));
    return {
      agreed: await named(agreed),
      channel: count > 0 ? reach.channel : null,
      /** Staff hold another number for some trip, which this tick does not cover. */
      onOtherNumber: count < travellers.length,
      open: await named(open),
      problem: null,
      remindersStopped: await remindersStopped(ctx, identityIds, reach.number),
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      agreed: v.array(tripValidator),
      channel: v.union(phoneChannelValidator, v.null()),
      onOtherNumber: v.boolean(),
      open: v.array(tripValidator),
      problem: v.union(
        v.null(),
        v.literal("country_code_missing"),
        v.literal("country_not_covered"),
        v.literal("no_number")
      ),
      /** Their day plan reminders to this number are off since a stop. A tick leaves them off. */
      remindersStopped: v.boolean(),
    })
  ),
});

/**
 * The caller saves another number, or none. Their yes was for the old one, so it ends there at once.
 * Like every stop it covers everyone on that number. Says whether there was a yes to end.
 */
export async function endAgreementOnOldNumber(
  ctx: MutationCtx,
  { from, to }: { from: string; to: string }
) {
  const [old, next] = [reachable(from), reachable(to)];
  if (old.problem !== null || (next.problem === null && next.number === old.number)) {
    return false;
  }
  const { travellers } = await myTravellers(ctx);
  const { agreed } = await standingOn(ctx, travellers, old);
  if (agreed.length === 0) {
    return false;
  }
  await recordPhoneStop(ctx, {
    at: Date.now(),
    channel: "any",
    phone: old.number,
    place: ACCOUNT_PLACE,
    wording: PHONE_MESSAGE_WORDING,
  });
  return true;
}

function requireWording(wording: string) {
  if (wording !== PHONE_MESSAGE_WORDING) {
    throw new ConvexError("PHONE_WORDING_CHANGED");
  }
}

/**
 * The caller ticks or clears the box. It is for the number the box was shown for, which has to be the
 * one saved in their own profile still, and only for the Travellers they are themselves. A yes counts for the trips they were shown, so one they joined
 * meanwhile still asks. A stop is the number's, and works while phone messages are switched off too.
 */
export const chooseMine = mutation({
  args: {
    choice: v.union(
      v.object({
        channel: phoneChannelValidator,
        kind: v.literal("agree"),
        travellerIds: v.array(v.id("travellers")),
      }),
      v.object({ kind: v.literal("stop") })
    ),
    /** The number the box was shown for. The choice counts for no other one. */
    phone: v.string(),
    wording: v.string(),
  },
  handler: async (ctx, { choice, phone, wording }) => {
    const { identityIds, travellers } = await myTravellers(ctx);
    const profiles = await Promise.all(
      identityIds.map((authUserId) =>
        ctx.db
          .query("userProfiles")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
          .unique()
      )
    );
    const reach = reachable(profiles.find(Boolean)?.phoneNumber);
    if (reach.problem !== null) {
      throw new ConvexError("PHONE_NOT_REACHABLE");
    }
    const shownFor = reachable(phone);
    if (shownFor.problem !== null || shownFor.number !== reach.number) {
      throw new ConvexError("PHONE_NUMBER_CHANGED");
    }
    const { agreed, open } = await standingOn(ctx, travellers, reach);
    if (agreed.length + open.length === 0) {
      throw new ConvexError("PHONE_NOT_ON_A_TRIP");
    }
    const given = { at: Date.now(), place: ACCOUNT_PLACE, wording };
    if (choice.kind === "stop") {
      if (agreed.length > 0) {
        await recordPhoneStop(ctx, { ...given, channel: "any", phone: reach.number });
      }
      return null;
    }
    requireWording(wording);
    const { channel, travellerIds } = choice;
    if (channel !== reach.channel || !(await phoneMessagesAreOn(ctx))) {
      throw new ConvexError("PHONE_CHANNEL_CHANGED");
    }
    const shown = new Set(travellerIds);
    const mine = new Set([...agreed, ...open].map(({ _id }) => _id));
    if (travellerIds.some((id) => !mine.has(id))) {
      throw new ConvexError("PHONE_NOT_ON_A_TRIP");
    }
    const [first, ...others] = open.filter(({ _id }) => shown.has(_id));
    if (first) {
      // Alone: it may have to make the contact row that the others then share.
      await recordPhoneAgreement(ctx, first, { ...given, channel });
      await Promise.all(
        others.map((traveller) => recordPhoneAgreement(ctx, traveller, { ...given, channel }))
      );
    }
    return null;
  },
  returns: v.null(),
});

/** The Traveller, when the caller may see them; the same answer as for one that does not exist. */
async function visibleTraveller(ctx: Ctx, access: PortalAccess, rawId: string) {
  const id = ctx.db.normalizeId("travellers", rawId);
  const traveller = id ? await ctx.db.get("travellers", id) : null;
  const job = traveller && (await loadWritableJob(ctx, access, traveller.jobCardId));
  return traveller && job && travellerInGroupScope(job.scope, traveller) ? traveller : null;
}

const phoneEnding = (number: string) => number.slice(-4);

/** For a Traveller's record. Null while phone messages are switched off. */
export const getForTraveller = query({
  args: { travellerId: v.string() },
  handler: async (ctx, { travellerId }) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    if (!(await phoneMessagesAreOn(ctx))) {
      return null;
    }
    const traveller = await visibleTraveller(ctx, access, travellerId);
    if (!traveller) {
      return null;
    }
    const base = {
      canRecord: access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS),
      isMinor: traveller.isMinor === true,
    };
    const reach = reachable(traveller.contactNo);
    if (reach.problem !== null) {
      return {
        ...base,
        channel: null,
        given: null,
        phone: "",
        phoneEnding: "",
        problem: reach.problem,
        state: "none" as const,
      };
    }
    const { at, contact, state } = {
      at: undefined,
      ...(await agreementOn(ctx, traveller._id, reach)),
    };
    const row =
      contact && at !== undefined
        ? await ctx.db
            .query("customerPhoneConsents")
            .withIndex("by_travellerId_and_contactId_and_channel_and_at", (q) =>
              q
                .eq("travellerId", traveller._id)
                .eq("contactId", contact._id)
                .eq("channel", reach.channel)
                .eq("at", at)
            )
            .first()
        : null;
    const recorder = row?.recordedByStaffId
      ? await ctx.db.get("staffUsers", row.recordedByStaffId)
      : null;
    return {
      ...base,
      channel: reach.channel,
      given: row ? { at: row.at, place: row.place, recordedByName: recorder?.name ?? null } : null,
      phone: base.canRecord ? reach.number : "",
      phoneEnding: phoneEnding(reach.number),
      problem: null,
      state,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      canRecord: v.boolean(),
      channel: v.union(phoneChannelValidator, v.null()),
      given: v.union(
        v.null(),
        v.object({
          at: v.number(),
          place: v.string(),
          recordedByName: v.union(v.string(), v.null()),
        })
      ),
      isMinor: v.boolean(),
      /**
       * The whole number, for a form to send back with what it was filled in for. Only for those who
       * may record, who already read it on the traveller's record. "" for others.
       */
      phone: v.string(),
      /** The last digits of the number, or "" without one we may message. */
      phoneEnding: v.string(),
      problem: v.union(
        v.null(),
        v.literal("country_code_missing"),
        v.literal("country_not_covered"),
        v.literal("no_number")
      ),
      /** "stopped": they, or someone who shares the number, asked for no more messages. */
      state: v.union(v.literal("agreed"), v.literal("none"), v.literal("stopped")),
    })
  ),
});

async function travellerToRecord(ctx: MutationCtx, rawId: string, seenPhone: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
  if (!access.staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  const traveller = await visibleTraveller(ctx, access, rawId);
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const reach = reachable(traveller.contactNo);
  if (reach.problem !== null || reach.number !== seenPhone) {
    throw new ConvexError(
      "This traveller's number changed, so nothing was recorded. Close this form, check the number with them and record it again"
    );
  }
  return { access, reach, staffId: access.staffId, traveller };
}

const recordArgs = {
  how: howValidator,
  /** The number the form was opened for, whole: a newer one can end in the same digits. */
  phone: v.string(),
  travellerId: v.string(),
};

/** Staff record that this Traveller told them yes, on the number saved for them. */
export const recordForTraveller = mutation({
  args: {
    ...recordArgs,
    agreedAt: v.number(),
    channel: phoneChannelValidator,
    wording: v.string(),
  },
  handler: async (ctx, args) => {
    const { access, reach, staffId, traveller } = await travellerToRecord(
      ctx,
      args.travellerId,
      args.phone
    );
    requireWording(args.wording);
    if (args.channel !== reach.channel || !(await phoneMessagesAreOn(ctx))) {
      throw new ConvexError("Phone messages changed meanwhile. Open the traveller again");
    }
    if (traveller.isMinor === true) {
      throw new ConvexError("A minor cannot agree to messages. Ask their guardian for their own");
    }
    if (args.agreedAt > Date.now()) {
      throw new ConvexError("The time they said yes cannot be in the future");
    }
    const stoppedAt = await phoneStoppedAt(ctx, reach.number);
    if (phoneConsentFailure({ stoppedAt }, args.agreedAt) !== null) {
      throw new ConvexError(
        "Someone on this number asked to stop after that time. Ask the traveller again first"
      );
    }
    await recordPhoneAgreement(ctx, traveller, {
      at: args.agreedAt,
      channel: args.channel,
      place: `${STAFF_PLACE}${args.how}`,
      recordedByStaffId: staffId,
      wording: args.wording,
    });
    await createActivity(ctx, access, {
      action: "phone_messages_agreed",
      entityId: traveller._id,
      entityType: "traveller",
      message: `${traveller.fullName} agreed to phone messages`,
    });
    return null;
  },
  returns: v.null(),
});

/** Staff record a stop. It is the number's, so it also covers everyone who shares it. */
export const withdrawForTraveller = mutation({
  args: recordArgs,
  handler: async (ctx, args) => {
    const { access, reach, staffId, traveller } = await travellerToRecord(
      ctx,
      args.travellerId,
      args.phone
    );
    await recordPhoneStop(ctx, {
      at: Date.now(),
      channel: "any",
      phone: reach.number,
      place: `${STAFF_PLACE}${args.how}`,
      recordedByStaffId: staffId,
      wording: PHONE_MESSAGE_WORDING,
    });
    await createActivity(ctx, access, {
      action: "phone_messages_stopped",
      entityId: traveller._id,
      entityType: "traveller",
      message: `Phone messages stopped for the number of ${traveller.fullName}`,
    });
    return null;
  },
  returns: v.null(),
});
