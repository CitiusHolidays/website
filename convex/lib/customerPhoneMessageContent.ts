import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { travelDates, tripPhase } from "../customerApp";
import { loadOwnConfirmedTrip } from "../customerConfirmedTrips";
import { phoneCodeFor } from "./customerPhoneCode";
import {
  currentVerifiedPhone,
  phoneConsentFailure,
  travellerAgreedAt,
} from "./customerPhoneConsent";
import { emailedInviteToken, firstName } from "./customerTripInvites";
import { phoneRoute, readPhoneNumber } from "./phoneNumber";
import { latestPublishedPlan } from "./publishedPlan";
import { openInvite, serverMadeLinkWorks } from "./tripInviteDelivery";
import { tripInviteParameters } from "./tripInviteMessage";

/**
 * What each phone message says, and whether it may still be said: looked up right before it leaves,
 * because consent, access and the trip can all change while it waits.
 */

type Message = Doc<"customerPhoneMessages">;
type Contact = Doc<"customerPhoneContacts">;
/** `secret` is the part that must never be stored: an invite's link or a code. */
type Content =
  | { failure: string }
  | { failure: null; parameters: Record<string, string>; secret: string };

const authSecret = () => process.env.BETTER_AUTH_SECRET ?? "";

async function inviteContent(
  ctx: MutationCtx,
  message: Message,
  contact: Contact
): Promise<Content> {
  const { channel, inviteId, travellerId } = message;
  if (!(inviteId && travellerId)) {
    return { failure: "invite_no_longer_valid" };
  }
  const refused = phoneConsentFailure(
    contact,
    await travellerAgreedAt(ctx, travellerId, contact._id, channel)
  );
  if (refused) {
    return { failure: refused };
  }
  const open = await openInvite(ctx, inviteId);
  const reading = readPhoneNumber(open?.traveller.contactNo ?? "");
  if (
    !open ||
    reading.kind !== "international" ||
    reading.number !== contact.phone ||
    !(await serverMadeLinkWorks(open.invite))
  ) {
    return { failure: "invite_no_longer_valid" };
  }
  const { batch } = await travelDates(ctx, open.jobCard, open.traveller);
  return {
    failure: null,
    parameters: tripInviteParameters({
      destination: (batch?.destination || open.jobCard.destination || "").trim(),
      expiresAt: open.invite.expiresAt,
      firstName: firstName(open.traveller.fullName),
    }),
    secret: await emailedInviteToken(authSecret(), inviteId),
  };
}

async function codeContent(
  ctx: MutationCtx,
  { codeId }: Message,
  { stoppedAt }: Contact
): Promise<Content> {
  const code = codeId ? await ctx.db.get("customerPhoneCodes", codeId) : null;
  if (!code || code.endedAt !== undefined || code.expiresAt <= Date.now()) {
    return { failure: "code_no_longer_valid" };
  }
  // Whoever asks has not shown yet that the number is theirs, so they cannot end its stop.
  return stoppedAt === undefined
    ? { failure: null, parameters: {}, secret: await phoneCodeFor(authSecret(), code._id) }
    : { failure: "stopped" };
}

/** Whether this reminder may speak now, on this number. */
export async function reminderFailure(
  ctx: MutationCtx,
  reminder: Doc<"customerTripReminders">,
  contact: Contact
) {
  if (reminder.offAt !== undefined) {
    return "reminder_off";
  }
  const verified = await currentVerifiedPhone(ctx, reminder.authUserId);
  if (reminder.contactId !== contact._id || verified?.contactId !== contact._id) {
    return "number_changed";
  }
  return phoneConsentFailure(contact, reminder.agreedAt);
}

async function dayPlanContent(
  ctx: MutationCtx,
  { planId, reminderId }: Message,
  contact: Contact
): Promise<Content> {
  const reminder = reminderId ? await ctx.db.get("customerTripReminders", reminderId) : null;
  if (!reminder) {
    return { failure: "reminder_off" };
  }
  const refused = await reminderFailure(ctx, reminder, contact);
  if (refused) {
    return { failure: refused };
  }
  const { authUserId, confirmedOfferId } = reminder;
  const [trip, plan, profile] = await Promise.all([
    loadOwnConfirmedTrip(ctx, authUserId, confirmedOfferId),
    planId ? ctx.db.get("itineraries", planId) : null,
    ctx.db
      .query("userProfiles")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
  ]);
  if (!trip) {
    return { failure: "no_access" };
  }
  if (tripPhase(trip.travelStartDate, trip.travelEndDate, Date.now()) === "past") {
    return { failure: "trip_over" };
  }
  const newest = plan ? await latestPublishedPlan(ctx, plan.jobCardId) : null;
  if (!(plan && newest?._id === plan._id)) {
    // The newer plan has a message of its own.
    return { failure: "newer_plan" };
  }
  return {
    failure: null,
    parameters: {
      first_name: firstName(profile?.name ?? "") || "there",
      trip: `${trip.destination} trip`,
    },
    secret: "",
  };
}

const CONTENT = {
  day_plan: dayPlanContent,
  phone_code: codeContent,
  trip_invite: inviteContent,
};

export async function phoneMessageContent(ctx: MutationCtx, message: Message, contact: Contact) {
  const route = phoneRoute(contact.phone);
  const content = await CONTENT[message.template](ctx, message, contact);
  if (
    content.failure === null &&
    !(route.kind === "channel" && route.channel === message.channel)
  ) {
    return {
      failure: message.template === "trip_invite" ? "invite_no_longer_valid" : "channel_changed",
    };
  }
  return content;
}
