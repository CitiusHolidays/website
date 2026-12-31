import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, mutation, query } from "./_generated/server";
import {
  knownIds,
  loadScopedTravellers,
  loadWritableJobCard,
  requireClientId,
  requireIdListSize,
  requireRecorder,
} from "./crm/fieldSync";
import { createActivity, PERMISSIONS, requireStaff } from "./crm/lib";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { isTravelling } from "./crm/lib/travellerCounting";
import { travelDates } from "./customerApp";
import {
  activeTravellerEntitlement,
  inviteBlockedReason,
  issueInvite,
  travellersInApp,
} from "./customerTripInvites";
import { sendCustomerMessage, TRIP_INVITE_EMAIL_CONTROL } from "./lib/customerMessages";
import { didNotArrive, phoneMessagesOff, reachablePhone } from "./lib/customerPhoneOutbox";
import { isTravellerHeld, type OpenHold, openHolds } from "./lib/customerTripAccessHolds";
import {
  emailedInviteToken,
  firstName,
  hashTripInviteToken,
  TRIP_INVITE_EMAIL_LIMIT,
} from "./lib/customerTripInvites";
import { isGuestEmail } from "./lib/guestContacts";
import { readPhoneNumber } from "./lib/phoneNumber";
import { openInviteForEmail } from "./lib/tripInviteDelivery";
import type { TripInviteEmailContent } from "./lib/tripInviteEmail";

/**
 * Operations send travellers their invite to the customer app (ADR 0020): by email, or while phone
 * messages are on, to the phone of those who agreed (docs/CUSTOMER_PHONE_MESSAGES.md). The server
 * makes the link, so staff never see it, and it is never stored: see `emailedInviteToken`. What
 * happened to each one is on `customerTripInvites:listForJobCard`.
 */

/** Far more than one trip has, and the newest come first. */
const PHONE_ROWS_READ = 5000;

const choiceArgs = {
  jobCardId: v.string(),
  /** Only these travellers; without it, everyone on the trip. */
  travellerIds: v.optional(v.array(v.string())),
};

const skipReasonValidator = v.union(
  v.literal("access_taken_away"),
  v.literal("age_not_recorded"),
  v.literal("already_in_app"),
  v.literal("cancelled"),
  v.literal("email_not_valid"),
  v.literal("minor"),
  v.literal("no_email")
);

/** Why a traveller gets no invite email, or null when they are ready for one. */
export function inviteSkipReason(traveller: Doc<"travellers">, inApp: boolean) {
  if (!isTravelling(traveller)) {
    return "cancelled" as const;
  }
  const blocked = inviteBlockedReason(traveller);
  if (blocked) {
    return blocked;
  }
  if (inApp) {
    return "already_in_app" as const;
  }
  const email = traveller.email?.trim() ?? "";
  if (!email) {
    return "no_email" as const;
  }
  return isGuestEmail(email) ? null : ("email_not_valid" as const);
}

/** Staff took the trip from this traveller: no invite, by email or by phone. */
const isTakenAway = async (
  ctx: QueryCtx | MutationCtx,
  traveller: Doc<"travellers">,
  holds: readonly OpenHold[]
) => isTravelling(traveller) && (await isTravellerHeld(ctx, holds, traveller));

type PhoneMessage = Doc<"customerPhoneMessages">;

const agreementKey = (
  travellerId: Id<"travellers">,
  contactId: Id<"customerPhoneContacts">,
  channel: string
) => [travellerId, contactId, channel].join(" ");

/**
 * The phone this traveller's invite goes to, or null for email. After a phone message that did not
 * arrive (`last`), the next press sends the email instead, for whoever has an address.
 */
async function phoneForInvite(
  ctx: QueryCtx | MutationCtx,
  traveller: Doc<"travellers">,
  last: PhoneMessage | undefined,
  agreements: ReadonlyMap<string, number>
) {
  const reach = await reachablePhone(ctx, traveller.contactNo, (contactId, channel) =>
    agreements.get(agreementKey(traveller._id, contactId, channel))
  );
  if (reach.failure !== null) {
    return null;
  }
  const emailInstead =
    last?.contactId === reach.contact._id &&
    didNotArrive(last) &&
    isGuestEmail(traveller.email?.trim() ?? "");
  return emailInstead ? null : { channel: reach.channel, to: reach.contact.phone };
}

const EMAIL_PROBLEMS = new Set<string | null>(["email_not_valid", "no_email"]);

/** Who gets an invite now, and why the others do not. `phone` is set for those not sent an email. */
async function checkByEmail(
  ctx: QueryCtx | MutationCtx,
  traveller: Doc<"travellers">,
  holds: readonly OpenHold[]
) {
  if (await isTakenAway(ctx, traveller, holds)) {
    return { phone: null, reason: "access_taken_away" as const, traveller };
  }
  const mayBeInApp = isTravelling(traveller) && !inviteBlockedReason(traveller);
  const entitlement = mayBeInApp ? await activeTravellerEntitlement(ctx, traveller._id) : null;
  return { phone: null, reason: inviteSkipReason(traveller, entitlement !== null), traveller };
}

/**
 * The same while phone messages are on. App access, agreements and earlier messages are read once:
 * a trip can have 2,000 travellers, and each one's number already takes a lookup of its own.
 */
async function checkWithPhones(
  ctx: QueryCtx | MutationCtx,
  jobCardId: Id<"jobCards">,
  travellers: Doc<"travellers">[],
  holds: readonly OpenHold[]
) {
  const [inApp, messages, consents] = await Promise.all([
    travellersInApp(ctx, jobCardId),
    ctx.db
      .query("customerPhoneMessages")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .order("desc")
      .take(PHONE_ROWS_READ),
    ctx.db
      .query("customerPhoneConsents")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .order("desc")
      .take(PHONE_ROWS_READ),
  ]);
  const agreements = new Map<string, number>();
  for (const { at, channel, contactId, travellerId } of consents) {
    if (travellerId) {
      const key = agreementKey(travellerId, contactId, channel);
      agreements.set(key, Math.max(agreements.get(key) ?? 0, at));
    }
  }
  const lastTo = new Map<Id<"travellers">, PhoneMessage>();
  for (const message of messages) {
    if (message.travellerId && !lastTo.has(message.travellerId)) {
      lastTo.set(message.travellerId, message);
    }
  }
  return await Promise.all(
    travellers.map(async (traveller) => {
      const reason = (await isTakenAway(ctx, traveller, holds))
        ? ("access_taken_away" as const)
        : inviteSkipReason(traveller, inApp.has(traveller._id));
      const phone =
        reason === null || EMAIL_PROBLEMS.has(reason)
          ? await phoneForInvite(ctx, traveller, lastTo.get(traveller._id), agreements)
          : null;
      return { phone, reason: phone ? null : reason, traveller };
    })
  );
}

async function resolveChoice(
  ctx: QueryCtx | MutationCtx,
  args: { jobCardId: string; travellerIds?: string[] }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
  const { jobCardId, scope } = await loadWritableJobCard(ctx, access, args.jobCardId);
  if (scope.kind !== "jobCard") {
    throw new ConvexError("FORBIDDEN");
  }
  let travellers = await loadScopedTravellers(ctx, jobCardId, scope, undefined);
  if (args.travellerIds) {
    requireIdListSize(args.travellerIds);
    const chosen = knownIds(
      args.travellerIds,
      new Map(travellers.map((traveller) => [String(traveller._id), traveller._id]))
    );
    if (chosen.ignored > 0) {
      throw new ConvexError(
        "Someone you chose is no longer on this Job Card. Choose the travellers again"
      );
    }
    const ids = new Set(chosen.ids);
    travellers = travellers.filter((traveller) => ids.has(traveller._id));
  }
  const [holds, phonesOff] = await Promise.all([
    openHolds(ctx, jobCardId),
    phoneMessagesOff(ctx, Date.now(), "trip_invite"),
  ]);
  const checked = phonesOff
    ? await Promise.all(travellers.map((traveller) => checkByEmail(ctx, traveller, holds)))
    : await checkWithPhones(ctx, jobCardId, travellers, holds);
  return { access, checked, jobCardId };
}

async function emailsArePaused(ctx: QueryCtx | MutationCtx) {
  const control = await resolveOperationalControl(ctx, TRIP_INVITE_EMAIL_CONTROL, {
    at: Date.now(),
  });
  return !control.enabled;
}

const byName = (left: { fullName: string }, right: { fullName: string }) =>
  left.fullName.localeCompare(right.fullName);

const sentChannel = (channels: readonly Doc<"customerTripInvites">["channel"][]) =>
  channels.some((channel) => channel !== "email") ? ("phone" as const) : ("email" as const);

/** For the confirm step: how many get the invite, and who does not and why. */
export const preview = query({
  args: choiceArgs,
  handler: async (ctx, args) => {
    const { checked } = await resolveChoice(ctx, args);
    const contactable = new Set([null, "email_not_valid", "no_email"]);
    return {
      paused: await emailsArePaused(ctx),
      phoneWithoutCountryCode: checked
        .filter(({ reason, traveller }) => {
          const phone = traveller.contactNo?.trim();
          return (
            contactable.has(reason) &&
            phone &&
            readPhoneNumber(phone).kind === "country_code_missing"
          );
        })
        .map(({ traveller }) => ({ fullName: traveller.fullName, travellerId: traveller._id }))
        .sort(byName),
      recipientCount: checked.filter(({ reason }) => reason === null).length,
      skipped: checked
        .flatMap(({ reason, traveller }) =>
          reason ? [{ fullName: traveller.fullName, reason, travellerId: traveller._id }] : []
        )
        .sort(byName),
    };
  },
  returns: v.object({
    /** "Customer app invite emails" is off in Live Feature Controls: `send` refuses. */
    paused: v.boolean(),
    /** A note only: email does not need the number. */
    phoneWithoutCountryCode: v.array(
      v.object({ fullName: v.string(), travellerId: v.id("travellers") })
    ),
    recipientCount: v.number(),
    skipped: v.array(
      v.object({
        fullName: v.string(),
        reason: skipReasonValidator,
        travellerId: v.id("travellers"),
      })
    ),
  }),
});

/**
 * Sends each eligible traveller a fresh link, which ends their earlier unused one.
 * `expectedRecipientCount` is the number the sender confirmed: if it changed since, nothing is
 * sent. A repeat with the same `clientSendId` sends nothing more and returns the first count.
 */
export const send = mutation({
  args: { ...choiceArgs, clientSendId: v.string(), expectedRecipientCount: v.number() },
  handler: async (ctx, args) => {
    const clientSendId = requireClientId(args.clientSendId, "send");
    const { access, checked, jobCardId } = await resolveChoice(ctx, args);
    const createdByStaffId = requireRecorder(access);
    const earlier = await ctx.db
      .query("customerTripInvites")
      .withIndex("by_jobCardId_and_createdByStaffId_and_clientSendId", (q) =>
        q
          .eq("jobCardId", jobCardId)
          .eq("createdByStaffId", createdByStaffId)
          .eq("clientSendId", clientSendId)
      )
      .take(TRIP_INVITE_EMAIL_LIMIT);
    if (earlier.length > 0) {
      const chosen = new Set(checked.map(({ traveller }) => traveller._id));
      if (earlier.some((invite) => !chosen.has(invite.travellerId))) {
        throw new ConvexError("This send id was already used for other travellers");
      }
      return {
        channel: sentChannel(earlier.map(({ channel }) => channel)),
        recipientCount: earlier.length,
      };
    }
    const recipients = checked.filter(({ reason }) => reason === null);
    if (recipients.length !== args.expectedRecipientCount) {
      throw new ConvexError(
        `The list of travellers changed: this would now go to ${recipients.length}. Check it and send again`
      );
    }
    if (recipients.length === 0) {
      throw new ConvexError("Nobody in this choice can be invited by email");
    }
    if (recipients.length > TRIP_INVITE_EMAIL_LIMIT) {
      throw new ConvexError(`Send at most ${TRIP_INVITE_EMAIL_LIMIT} invites at a time`);
    }
    const secret = process.env.BETTER_AUTH_SECRET;
    if (!secret || (await emailsArePaused(ctx))) {
      throw new ConvexError("Invite emails are switched off. Nothing was sent");
    }
    const now = Date.now();
    await Promise.all(
      recipients.map(async ({ phone, traveller }) => {
        const { channel, to } = phone ?? { channel: "email" as const, to: traveller.email ?? "" };
        const { inviteId } = await issueInvite(ctx, {
          channel,
          clientSendId,
          createdByName: access.name,
          createdByStaffId,
          now,
          tokenHashFor: async (id) => hashTripInviteToken(await emailedInviteToken(secret, id)),
          traveller,
        });
        await sendCustomerMessage(ctx, {
          channel,
          template: "trip_invite",
          to,
          variables: { inviteId },
        });
      })
    );
    const sentBy = sentChannel(recipients.map(({ phone }) => phone?.channel ?? "email"));
    await createActivity(ctx, access, {
      action: "customer_app_invites_emailed",
      entityId: jobCardId,
      entityType: "jobCard",
      message: `Customer app invite ${sentBy === "email" ? "emailed" : "sent"} to ${recipients.length} traveller${recipients.length === 1 ? "" : "s"}`,
    });
    return { channel: sentBy, recipientCount: recipients.length };
  },
  returns: v.object({
    /** "phone" when at least one went to a phone. */
    channel: v.union(v.literal("email"), v.literal("phone")),
    recipientCount: v.number(),
  }),
});

/** The facts one invite email says, or null when the invite may no longer be sent. */
export const getEmailContent = internalQuery({
  args: { jobId: v.id("notificationEmailOutbox") },
  handler: async (ctx, { jobId }): Promise<TripInviteEmailContent | null> => {
    const job = await ctx.db.get("notificationEmailOutbox", jobId);
    const open = job ? await openInviteForEmail(ctx, job) : null;
    if (!open) {
      return null;
    }
    const dates = await travelDates(ctx, open.jobCard, open.traveller);
    return {
      destination: (dates.batch?.destination || open.jobCard.destination || "").trim(),
      endDate: dates.travelEndDate ?? "",
      expiresAt: open.invite.expiresAt,
      firstName: firstName(open.traveller.fullName),
      startDate: dates.travelStartDate ?? "",
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      destination: v.string(),
      endDate: v.string(),
      expiresAt: v.number(),
      firstName: v.string(),
      startDate: v.string(),
    })
  ),
});
