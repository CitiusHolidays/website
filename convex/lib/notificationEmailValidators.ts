import { v } from "convex/values";
import { operationalControlKeyValidator } from "../crm/lib/operationalControls";

export const notificationEmailMessageValidator = v.object({
  from: v.string(),
  html: v.string(),
  replyTo: v.optional(v.string()),
  subject: v.string(),
  text: v.string(),
});

export const notificationWorkKeyValidator = v.union(
  v.literal("post_tour_submission"),
  v.literal("query_intake"),
  v.literal("ticket_attention"),
  v.literal("confirmed_query_without_job_card"),
  v.literal("query_without_contracting_owner_after_24h"),
  v.literal("job_card_without_operations_owner_after_24h"),
  v.literal("departure_14d_visa_not_ready"),
  v.literal("departure_14d_ticket_not_ready"),
  v.literal("passport_expiry_blocks_departure"),
  v.literal("ticket_attention_status"),
  v.literal("invoice_overdue_balance")
);

export const notificationEmailRecipientPurposeValidator = v.union(
  v.object({ kind: v.literal("event") }),
  // The purchaser of a public website Booking. Never a staff member, even when
  // the address happens to match one.
  v.object({ kind: v.literal("customer_booking") }),
  // A traveller invited to the customer app. Never a staff member either.
  v.object({ kind: v.literal("customer_trip_invite") }),
  v.object({ key: notificationWorkKeyValidator, kind: v.literal("work") }),
  v.object({ kind: v.literal("roles"), roles: v.array(v.string()) }),
  v.object({
    field: v.union(
      v.literal("contractingOwnerId"),
      v.literal("ticketingOwnerId"),
      v.literal("operationsOwnerId"),
      v.literal("salesOwnerId"),
      v.literal("staffId")
    ),
    kind: v.literal("assignment"),
  })
);

export const notificationEmailOutboxFields = {
  attempts: v.number(),
  /** Attempts made before staff asked for the one retry, which gets its own. */
  attemptsBeforeRetry: v.optional(v.number()),
  body: v.string(),

  controlKeys: v.optional(v.array(operationalControlKeyValidator)),
  createdAt: v.number(),
  entityId: v.optional(v.string()),
  entityType: v.optional(v.string()),
  eventId: v.string(),
  failureCode: v.optional(v.string()),
  firstAttemptAt: v.optional(v.number()),
  idempotencyKey: v.string(),
  leaseExpiresAt: v.optional(v.number()),
  /** An attempt got no clear answer, so the recipient may have the email whatever comes after. */
  mayHaveArrived: v.optional(v.boolean()),
  message: v.optional(notificationEmailMessageValidator),
  nextAttemptAt: v.number(),
  providerEmailId: v.optional(v.string()),
  recipient: v.optional(v.string()),
  recipientPurposes: v.optional(v.array(notificationEmailRecipientPurposeValidator)),
  recipientStaffId: v.optional(v.id("staffUsers")),
  /** When staff asked for its one retry. Set once and kept, so nobody can ask twice. */
  retriedAt: v.optional(v.number()),
  /** Its turn at the provider is taken: `nextAttemptAt` is that turn. */
  slotReserved: v.optional(v.boolean()),
  status: v.union(
    v.literal("pending"),
    v.literal("sending"),
    v.literal("accepted"),
    v.literal("skipped"),
    v.literal("failed"),
    v.literal("uncertain")
  ),
  title: v.string(),
  updatedAt: v.number(),
};
