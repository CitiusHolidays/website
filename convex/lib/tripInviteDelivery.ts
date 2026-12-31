import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isAppPilotOn } from "../crm/appPilot";
import { normalizeEmail } from "../crm/lib/staffAccess";
import { isTravelling } from "../crm/lib/travellerCounting";
import { didNotArrive } from "./customerPhoneOutbox";
import { phoneChannelValidator } from "./customerPhoneTables";
import { isTravellerHeld, openHolds } from "./customerTripAccessHolds";
import {
  emailedInviteToken,
  hashTripInviteToken,
  tripInviteEmailEventId,
} from "./customerTripInvites";

type Ctx = QueryCtx | MutationCtx;
type Job = Pick<Doc<"notificationEmailOutbox">, "entityId" | "entityType" | "recipient">;

const NO_LONGER_VALID = "invite_no_longer_valid";

/** The invite, its trip and its traveller, while the invite may still be sent. */
export async function openInvite(ctx: Ctx, inviteId: Id<"customerTripInvites">) {
  const invite = await ctx.db.get("customerTripInvites", inviteId);
  if (!(invite && invite.status === "pending" && invite.expiresAt > Date.now())) {
    return null;
  }
  const [jobCard, traveller, holds] = await Promise.all([
    ctx.db.get("jobCards", invite.jobCardId),
    ctx.db.get("travellers", invite.travellerId),
    openHolds(ctx, invite.jobCardId),
  ]);
  if (
    !(jobCard && isAppPilotOn(jobCard) && traveller && isTravelling(traveller)) ||
    traveller.jobCardId !== jobCard._id ||
    traveller.isMinor !== false ||
    (await isTravellerHeld(ctx, holds, traveller))
  ) {
    return null;
  }
  return { invite, jobCard, traveller };
}

/** The same for an invite email, whose address must still be the traveller's. */
export async function openInviteForEmail(ctx: Ctx, job: Job) {
  const inviteId =
    job.entityType === "customerTripInvite"
      ? ctx.db.normalizeId("customerTripInvites", job.entityId ?? "")
      : null;
  const open = inviteId ? await openInvite(ctx, inviteId) : null;
  return open && normalizeEmail(open.traveller.email ?? "") === job.recipient ? open : null;
}

/** False when the auth secret changed since: the link made now would open nothing. */
export async function serverMadeLinkWorks(invite: Doc<"customerTripInvites">) {
  const token = await emailedInviteToken(process.env.BETTER_AUTH_SECRET ?? "", invite._id);
  return (await hashTripInviteToken(token)) === invite.tokenHash;
}

/** Checked before every attempt: things change between the press and the email's turn. */
export async function tripInviteEmailFailure(ctx: MutationCtx, job: Job) {
  const open = await openInviteForEmail(ctx, job);
  return open && (await serverMadeLinkWorks(open.invite)) ? null : NO_LONGER_VALID;
}

export const inviteDeliveryValidator = v.object({
  channel: v.union(v.literal("email"), phoneChannelValidator),
  /**
   * Why it failed, or null. "may_have_arrived": some attempt got no clear answer from the service
   * that sends it, whatever ended the message later.
   */
  failure: v.union(
    v.null(),
    v.literal("may_have_arrived"),
    v.literal("no_longer_valid"),
    v.literal("not_accepted"),
    v.literal("not_set_up"),
    v.literal("paused"),
    v.literal("waited_too_long")
  ),
  status: v.union(v.literal("sending"), v.literal("sent"), v.literal("failed")),
  updatedAt: v.number(),
});

const FAILURES = new Map([
  ["attempts_exhausted", "may_have_arrived"],
  ["delivery_control_disabled", "paused"],
  ["idempotency_window_expired", "may_have_arrived"],
  [NO_LONGER_VALID, "no_longer_valid"],
  ["network_error", "may_have_arrived"],
  ["provider_not_configured", "not_set_up"],
  ["provider_unavailable", "may_have_arrived"],
  ["recipient_access_changed", "no_longer_valid"],
  ["waited_too_long", "waited_too_long"],
] as const);

/** Why a phone message was stopped here. The rest ended because something changed first. */
const PHONE_SKIPS = new Map([
  ["delivery_control_disabled", "paused"],
  ["provider_not_configured", "not_set_up"],
  ["sandbox", "not_set_up"],
  ["waited_too_long", "waited_too_long"],
] as const);

function phoneFailure({ failureCode, status }: Doc<"customerPhoneMessages">) {
  if (status === "unclear") {
    return "may_have_arrived" as const;
  }
  if (status !== "skipped") {
    return "not_accepted" as const;
  }
  const known = [...PHONE_SKIPS].find(([code]) => code === failureCode);
  return known?.[1] ?? ("no_longer_valid" as const);
}

/** What happened to an invite's phone message; null when staff sent the link themselves. */
async function phoneInviteDelivery(ctx: QueryCtx, inviteId: Id<"customerTripInvites">) {
  const message = await ctx.db
    .query("customerPhoneMessages")
    .withIndex("by_inviteId", (q) => q.eq("inviteId", inviteId))
    .first();
  if (!message) {
    return null;
  }
  const base = { channel: message.channel, updatedAt: message.updatedAt };
  if (didNotArrive(message)) {
    return { ...base, failure: phoneFailure(message), status: "failed" as const };
  }
  const waiting = message.status === "queued" || message.status === "sending";
  return { ...base, failure: null, status: waiting ? ("sending" as const) : ("sent" as const) };
}

/** What happened to an invite the server sent; null when it did not send it. */
export async function inviteDelivery(
  ctx: QueryCtx,
  { _id: inviteId, channel }: Pick<Doc<"customerTripInvites">, "_id" | "channel">
) {
  if (channel === "email") {
    return await emailInviteDelivery(ctx, inviteId);
  }
  return channel === "rcs" || channel === "whatsapp"
    ? await phoneInviteDelivery(ctx, inviteId)
    : null;
}

/** From the email delivery ledger. */
async function emailInviteDelivery(ctx: QueryCtx, inviteId: Id<"customerTripInvites">) {
  const row = await ctx.db
    .query("notificationEmailDeliveries")
    .withIndex("by_eventId", (q) => q.eq("eventId", tripInviteEmailEventId(inviteId)))
    .first();
  if (!row) {
    return null;
  }
  const base = { channel: "email" as const, updatedAt: row.updatedAt };
  if (row.status === "sent") {
    return { ...base, failure: null, status: "sent" as const };
  }
  if (row.status === "skipped" || row.status === "exhausted") {
    const known = [...FAILURES].find(([code]) => code === row.failureCode);
    const failure = row.mayHaveArrived
      ? ("may_have_arrived" as const)
      : (known?.[1] ?? ("not_accepted" as const));
    return { ...base, failure, status: "failed" as const };
  }
  return { ...base, failure: null, status: "sending" as const };
}
