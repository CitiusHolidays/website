import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { enqueueNotificationEmailOutbox } from "../crm/notificationEmailOutbox";
import { tripInviteEmailEventId } from "./customerTripInvites";

/**
 * The one place a message to a customer's own address leaves from, whatever carries it. Only email
 * is set up; a phone channel is added here once the provider account exists.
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

/** Queues the message in the caller's transaction; a channel that is not set up sends nothing. */
export async function sendCustomerMessage(ctx: MutationCtx, message: CustomerMessage) {
  if (message.channel !== "email") {
    return { channel: message.channel, status: "not_set_up" as const };
  }
  const { inviteId } = message.variables;
  await enqueueNotificationEmailOutbox(ctx, {
    body: "",
    controlKeys: [TRIP_INVITE_EMAIL_CONTROL],
    entityId: inviteId,
    entityType: "customerTripInvite",
    eventId: tripInviteEmailEventId(inviteId),
    recipientPurpose: { kind: "customer_trip_invite" },
    recipients: [message.to],
    title: message.template,
  });
  return { channel: message.channel, status: "queued" as const };
}
