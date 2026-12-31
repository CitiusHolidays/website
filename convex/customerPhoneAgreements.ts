import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { createActivity, PERMISSIONS, type PortalAccess, requireStaff } from "./crm/lib";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { loadWritableJob, travellerInGroupScope } from "./crm/tourManagerGroupScope";
import { authorizedCustomerIdentityIds } from "./lib/customerIdentityAccess";
import {
  phoneConsentFailure,
  phoneContact,
  recordPhoneAgreement,
  recordPhoneStop,
  travellerAgreedAt,
} from "./lib/customerPhoneConsent";
import { PHONE_MESSAGES_CONTROL } from "./lib/customerPhoneOutbox";
import { phoneChannelValidator } from "./lib/customerPhoneTables";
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
    return { contact: null, state: "none" as const };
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
  const ids = new Set(pages.flat().flatMap(({ travellerId }) => travellerId ?? []));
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

/**
 * For the tick under the caller's own phone field. Null while phone messages are switched off, and
 * for someone who is no Traveller on any trip: there is nothing for them to agree to.
 */
export const getMine = query({
  args: { phone: v.string() },
  handler: async (ctx, { phone }) => {
    if (!(await phoneMessagesAreOn(ctx))) {
      return null;
    }
    const { travellers } = await myTravellers(ctx);
    if (travellers.length === 0) {
      return null;
    }
    const reach = reachable(phone);
    if (reach.problem !== null) {
      return { agreed: false, channel: null, onOtherNumber: false, problem: reach.problem };
    }
    const mine = onNumber(travellers, reach.number);
    const agreements = await Promise.all(mine.map(({ _id }) => agreementOn(ctx, _id, reach)));
    return {
      agreed: mine.length > 0 && agreements.every(({ state }) => state === "agreed"),
      channel: mine.length > 0 ? reach.channel : null,
      /** Staff hold another number for some trip, which this tick does not cover. */
      onOtherNumber: mine.length < travellers.length,
      problem: null,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      agreed: v.boolean(),
      channel: v.union(phoneChannelValidator, v.null()),
      onOtherNumber: v.boolean(),
      problem: v.union(
        v.null(),
        v.literal("country_code_missing"),
        v.literal("country_not_covered"),
        v.literal("no_number")
      ),
    })
  ),
});

function requireWording(wording: string) {
  if (wording !== PHONE_MESSAGE_WORDING) {
    throw new ConvexError("PHONE_WORDING_CHANGED");
  }
}

/**
 * The caller ticks or clears the box. It is for the number saved in their own profile, and only for
 * the Travellers they are themselves. Clearing it works while phone messages are switched off too.
 */
export const chooseMine = mutation({
  args: { agree: v.boolean(), channel: phoneChannelValidator, wording: v.string() },
  handler: async (ctx, { agree, channel, wording }) => {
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
    const mine = onNumber(travellers, reach.number);
    if (mine.length === 0) {
      throw new ConvexError("PHONE_NOT_ON_A_TRIP");
    }
    const given = { at: Date.now(), place: ACCOUNT_PLACE, wording };
    const states = await Promise.all(mine.map(({ _id }) => agreementOn(ctx, _id, reach)));
    if (!agree) {
      if (states.some(({ state }) => state === "agreed")) {
        await recordPhoneStop(ctx, { ...given, channel: "any", phone: reach.number });
      }
      return null;
    }
    requireWording(wording);
    if (channel !== reach.channel || !(await phoneMessagesAreOn(ctx))) {
      throw new ConvexError("PHONE_CHANNEL_CHANGED");
    }
    const [first, ...others] = mine.filter((_, index) => states[index]?.state !== "agreed");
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

async function travellerToRecord(ctx: MutationCtx, rawId: string, seenEnding: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
  if (!access.staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  const traveller = await visibleTraveller(ctx, access, rawId);
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const reach = reachable(traveller.contactNo);
  if (reach.problem !== null || phoneEnding(reach.number) !== seenEnding) {
    throw new ConvexError("This traveller's number changed. Check it with them and try again");
  }
  return { access, reach, staffId: access.staffId, traveller };
}

const recordArgs = {
  how: howValidator,
  /** The last digits of the number the screen showed, so that a yes never lands on a newer one. */
  phoneEnding: v.string(),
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
      args.phoneEnding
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
    const { contact } = await agreementOn(ctx, traveller._id, reach);
    if (phoneConsentFailure({ stoppedAt: contact?.stoppedAt }, args.agreedAt) !== null) {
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
      args.phoneEnding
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
