import { makeFunctionReference } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { resolveOperationalControl } from "../crm/lib/operationalControls";
import { phoneConsentFailure, phoneContact, travellerAgreedAt } from "./customerPhoneConsent";
import type { PhoneChannel } from "./phoneCountries";
import { phoneRoute, readPhoneNumber } from "./phoneNumber";
import { sentSettings } from "./sentSettings";

/**
 * The outbox for customers' phones, beside the email one (docs/CUSTOMER_PHONE_MESSAGES.md). Its rows
 * hold neither the number nor the words; `customerPhoneMessages` sends them.
 */

type Ctx = QueryCtx | MutationCtx;

export const PHONE_MESSAGES_CONTROL = "messages.customer_phone" as const;
/** Checks that a message was picked up, and later that its worker reported back. */
export const PHONE_RECOVERY_MS = 60_000;

const dispatchRef = makeFunctionReference<
  "action",
  { messageId: Id<"customerPhoneMessages"> },
  null
>("customerPhoneMessageActions:dispatch");
const recoverRef = makeFunctionReference<
  "mutation",
  { messageId: Id<"customerPhoneMessages"> },
  null
>("customerPhoneMessages:recover");

export async function schedulePhoneDispatch(
  ctx: MutationCtx,
  messageId: Id<"customerPhoneMessages">,
  delayMs = 0
) {
  await ctx.scheduler.runAfter(delayMs, dispatchRef, { messageId });
}

export async function schedulePhoneRecovery(
  ctx: MutationCtx,
  messageId: Id<"customerPhoneMessages">
) {
  await ctx.scheduler.runAfter(PHONE_RECOVERY_MS, recoverRef, { messageId });
}

/** Why phone messages do not leave now, or null when they do. */
export async function phoneMessagesOff(ctx: Ctx, at: number) {
  if (!sentSettings()) {
    return "provider_not_configured" as const;
  }
  const control = await resolveOperationalControl(ctx, PHONE_MESSAGES_CONTROL, { at });
  return control.enabled ? null : ("delivery_control_disabled" as const);
}

/** When one Traveller last agreed to a channel on a number, from wherever the caller has it. */
type AgreedAt = (
  contactId: Id<"customerPhoneContacts">,
  channel: PhoneChannel
) => number | undefined | Promise<number | undefined>;

/**
 * Where a message to this number would go: the channel of its country, for a person who agreed to
 * it. The reason instead, when it may not go at all.
 */
export async function reachablePhone(ctx: Ctx, raw: string | undefined, agreedAt: AgreedAt) {
  const reading = readPhoneNumber(raw ?? "");
  if (reading.kind !== "international") {
    return { failure: reading.kind };
  }
  const route = phoneRoute(reading.number);
  if (route.kind !== "channel") {
    return { failure: route.kind === "blocked" ? ("place_blocked" as const) : route.kind };
  }
  const contact = await phoneContact(ctx, reading.number);
  if (!contact) {
    return { failure: "no_agreement" as const };
  }
  const failure = phoneConsentFailure(contact, await agreedAt(contact._id, route.channel));
  return failure ? { failure } : { channel: route.channel, contact, failure };
}

/** A message that ended without arriving, as far as anyone knows. */
export function didNotArrive({
  retriedAt,
  status,
}: Pick<Doc<"customerPhoneMessages">, "retriedAt" | "status">) {
  return (
    ["refused", "skipped", "unclear"].includes(status) ||
    (status === "failed" && retriedAt === undefined)
  );
}

/**
 * Queues one invite message in the caller's transaction. Asking again for the same invite finds the
 * message already there, whatever became of it.
 */
export async function enqueuePhoneInvite(
  ctx: MutationCtx,
  {
    channel,
    inviteId,
    to,
  }: { channel: PhoneChannel; inviteId: Id<"customerTripInvites">; to: string }
) {
  const now = Date.now();
  if (await phoneMessagesOff(ctx, now)) {
    return "not_set_up" as const;
  }
  const existing = await ctx.db
    .query("customerPhoneMessages")
    .withIndex("by_inviteId", (q) => q.eq("inviteId", inviteId))
    .first();
  if (existing) {
    return "queued" as const;
  }
  const invite = await ctx.db.get("customerTripInvites", inviteId);
  if (!invite) {
    return "not_allowed" as const;
  }
  const reach = await reachablePhone(ctx, to, (contactId, wanted) =>
    travellerAgreedAt(ctx, invite.travellerId, contactId, wanted)
  );
  if (reach.failure !== null || reach.channel !== channel) {
    return "not_allowed" as const;
  }
  const messageId = await ctx.db.insert("customerPhoneMessages", {
    attempts: 0,
    channel,
    contactId: reach.contact._id,
    createdAt: now,
    inviteId,
    jobCardId: invite.jobCardId,
    nextAttemptAt: now,
    status: "queued",
    template: "trip_invite",
    travellerId: invite.travellerId,
    updatedAt: now,
  });
  await schedulePhoneDispatch(ctx, messageId);
  await schedulePhoneRecovery(ctx, messageId);
  return "queued" as const;
}
