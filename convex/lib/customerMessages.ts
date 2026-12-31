import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { enqueueNotificationEmailOutbox } from "../crm/notificationEmailOutbox";
import { enqueuePhoneInvite } from "./customerPhoneOutbox";
import { tripInviteEmailEventId } from "./customerTripInvites";

/**
 * The one place a message to a customer's own address leaves from, whatever carries it: the email
 * outbox, or for WhatsApp and RCS the phone outbox while phone messages are on.
 */
export interface CustomerMessage {
  channel: "email" | "rcs" | "sms" | "whatsapp";
  template: "trip_invite";
  /** An email address, or an international phone number ("+" and digits). */
  to: string;
  /** What the template is filled from. The wording is read when the message first goes out. */
  variables: { inviteId: Id<"customerTripInvites"> };
}

export const TRIP_INVITE_EMAIL_CONTROL = "email.customer_trip_invite" as const;

/**
 * Queues the message in the caller's transaction. A channel that is not set up sends nothing, and
 * neither does a phone that may not be messaged on that channel ("not_allowed").
 */
export async function sendCustomerMessage(ctx: MutationCtx, message: CustomerMessage) {
  const { channel, to } = message;
  const { inviteId } = message.variables;
  if (channel === "sms") {
    return { channel, status: "not_set_up" as const };
  }
  if (channel !== "email") {
    return { channel, status: await enqueuePhoneInvite(ctx, { channel, inviteId, to }) };
  }
  await enqueueNotificationEmailOutbox(ctx, {
    body: "",
    controlKeys: [TRIP_INVITE_EMAIL_CONTROL],
    entityId: inviteId,
    entityType: "customerTripInvite",
    eventId: tripInviteEmailEventId(inviteId),
    recipientPurpose: { kind: "customer_trip_invite" },
    recipients: [to],
    title: message.template,
  });
  return { channel, status: "queued" as const };
}
