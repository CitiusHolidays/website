import { RateLimiter } from "@convex-dev/rate-limiter";
import { makeFunctionReference } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import {
  notificationEmailMessageValidator,
  notificationEmailOutboxFields,
  notificationEmailRecipientPurposeValidator,
} from "../lib/notificationEmailValidators";
import { rateLimiterComponent } from "../lib/rateLimiterComponent";
import { tripInviteEmailFailure } from "../lib/tripInviteDelivery";
import {
  operationalControlKeyValidator,
  resolveOperationalControls,
} from "./lib/operationalControls";
import { normalizeEmail } from "./lib/staffAccess";
import { notificationRecipientCanAccess } from "./notificationEmailAudience";
import {
  notificationEmailIdempotencyKey,
  RESEND_DELIVERY_MAX_ATTEMPTS,
  RESEND_DELIVERY_MIN_INTERVAL_MS,
} from "./notificationEmailDelivery";
import { type DeliveryStatus, recordNotificationDeliveryOutcome } from "./notificationEmailLedger";

export const NOTIFICATION_PROVIDER_TIMEOUT_MS = 10_000;
export const NOTIFICATION_LEASE_MS = 30_000;
export const NOTIFICATION_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** An email nobody could try to send for this long is old news. It is dropped, never sent late. */
export const NOTIFICATION_MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** Off until an Admin switches it on (Live Feature Controls). */
export const RETRY_EMAIL_CONTROL = "email.crm_retry" as const;
const pacing = new RateLimiter(rateLimiterComponent, {
  crmNotificationEmail: {
    capacity: 1,
    kind: "token bucket",
    period: RESEND_DELIVERY_MIN_INTERVAL_MS,
    rate: 1,
  },
});

export const notificationEmailEnvelopeFields = {
  body: v.string(),
  controlKeys: v.optional(v.array(operationalControlKeyValidator)),
  entityId: v.optional(v.string()),
  entityType: v.optional(v.string()),
  eventId: v.string(),
  recipientPurpose: v.optional(notificationEmailRecipientPurposeValidator),
  recipients: v.array(v.string()),
  title: v.string(),
};

const envelopeValidator = v.object(notificationEmailEnvelopeFields);
export type NotificationEmailEnvelope = Infer<typeof envelopeValidator>;

const dispatchRef = makeFunctionReference<"action", { jobId: Id<"notificationEmailOutbox"> }, null>(
  "crm/notificationEmails:dispatchNotificationEmail"
);
const recoverRef = makeFunctionReference<
  "mutation",
  { jobId: Id<"notificationEmailOutbox"> },
  null
>("crm/notificationEmailOutbox:recoverNotificationEmail");

type Job = Doc<"notificationEmailOutbox">;

function terminal(job: Job) {
  return !["pending", "sending"].includes(job.status);
}

/** Still "sending" when another turn begins: that attempt had its message and never reported back. */
function withLostAttempt(job: Job): Job {
  return job.status === "sending" && job.message ? { ...job, mayHaveArrived: true } : job;
}

async function recordJobStatus(
  ctx: MutationCtx,
  job: Pick<Job, "attempts" | "eventId" | "idempotencyKey" | "mayHaveArrived">,
  status: DeliveryStatus,
  failureCode?: string
) {
  const recipientHash = job.idempotencyKey.slice(job.idempotencyKey.lastIndexOf("/") + 1);
  await recordNotificationDeliveryOutcome(ctx, {
    attempts: job.attempts,
    eventId: job.eventId,
    failureCode,
    idempotencyKey: job.idempotencyKey,
    mayHaveArrived: job.mayHaveArrived,
    recipientHash,
    status,
  });
}

async function stopJob(
  ctx: MutationCtx,
  job: Job,
  status: "failed" | "skipped" | "uncertain",
  reason: string
) {
  await ctx.db.patch("notificationEmailOutbox", job._id, {
    failureCode: reason,
    leaseExpiresAt: undefined,
    mayHaveArrived: job.mayHaveArrived,
    message: undefined,
    recipient: undefined,
    status,
    updatedAt: Date.now(),
  });
  await recordJobStatus(ctx, job, status === "skipped" ? "skipped" : "exhausted", reason);
}

export function waitedTooLong(
  job: Pick<Job, "createdAt" | "firstAttemptAt" | "retriedAt">,
  now: number
) {
  const since = job.retriedAt ?? job.createdAt;
  return job.firstAttemptAt === undefined && now >= since + NOTIFICATION_MAX_WAIT_MS;
}

/**
 * Puts a stopped email back in the queue for its one retry. The caller checked that it may go and that
 * nobody asked before; the claim checks the person again when its turn comes.
 */
export async function queueRetry(ctx: MutationCtx, job: Job, recipient: string) {
  const now = Date.now();
  await ctx.db.patch("notificationEmailOutbox", job._id, {
    attemptsBeforeRetry: job.attempts,
    controlKeys: [RETRY_EMAIL_CONTROL],
    failureCode: undefined,
    // An attempt without an answer keeps the time of the first: the provider knows the email that long.
    firstAttemptAt: job.mayHaveArrived ? job.firstAttemptAt : undefined,
    leaseExpiresAt: undefined,
    nextAttemptAt: now,
    recipient,
    retriedAt: now,
    slotReserved: undefined,
    status: "pending",
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, dispatchRef, { jobId: job._id });
  await ctx.scheduler.runAfter(NOTIFICATION_LEASE_MS, recoverRef, { jobId: job._id });
}

/** Attempts of this round: a retry starts its own count. */
const attemptsNow = (job: Pick<Job, "attempts" | "attemptsBeforeRetry">) =>
  job.attempts - (job.attemptsBeforeRetry ?? 0);

export async function dropLateJob(ctx: MutationCtx, job: Job) {
  await stopJob(ctx, job, "skipped", "waited_too_long");
}

function sameEnvelope(job: Job, envelope: NotificationEmailEnvelope) {
  return (
    job.eventId === envelope.eventId &&
    job.title === envelope.title &&
    job.body === envelope.body &&
    job.entityId === envelope.entityId &&
    job.entityType === envelope.entityType
  );
}

function previousJobStatus(previous: Doc<"notificationEmailDeliveries"> | null): Job["status"] {
  if (!previous) {
    return "pending";
  }
  if (previous.status === "sent") {
    return "accepted";
  }
  if (previous.status === "skipped") {
    return "skipped";
  }
  if (previous.status === "exhausted" || previous.attempts > 0) {
    return "uncertain";
  }
  return "pending";
}

async function reuseExistingJob(
  ctx: MutationCtx,
  existing: Job,
  envelope: NotificationEmailEnvelope
) {
  if (!sameEnvelope(existing, envelope)) {
    throw new ConvexError("NOTIFICATION_EMAIL_PAYLOAD_CONFLICT");
  }
  const controlKeys = Array.from(
    new Set([
      ...(existing.controlKeys ?? ["email.crm_workflow"]),
      ...(envelope.controlKeys ?? ["email.crm_workflow"]),
    ])
  );
  const purposes = existing.recipientPurposes ?? [{ kind: "event" as const }];
  const purpose = envelope.recipientPurpose ?? { kind: "event" as const };
  if (!purposes.some((item) => JSON.stringify(item) === JSON.stringify(purpose))) {
    purposes.push(purpose);
  }
  await ctx.db.patch("notificationEmailOutbox", existing._id, {
    controlKeys,
    recipientPurposes: purposes,
  });
}

async function enqueueRecipient(
  ctx: MutationCtx,
  envelope: NotificationEmailEnvelope,
  recipient: string,
  staff: Doc<"staffUsers">[],
  delayMs: number
) {
  const now = Date.now();
  const idempotencyKey = await notificationEmailIdempotencyKey(envelope.eventId, recipient);
  const existing = await ctx.db
    .query("notificationEmailOutbox")
    .withIndex("by_deliveryKey", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) {
    await reuseExistingJob(ctx, existing, envelope);
    return existing._id;
  }
  const previous = await ctx.db
    .query("notificationEmailDeliveries")
    .withIndex("by_deliveryKey", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  const member = staff.find((row) => normalizeEmail(row.email) === recipient);
  const status = previousJobStatus(previous);
  const jobId = await ctx.db.insert("notificationEmailOutbox", {
    attempts: previous?.attempts ?? 0,
    body: envelope.body,
    controlKeys: envelope.controlKeys ?? ["email.crm_workflow"],
    createdAt: now,
    entityId: envelope.entityId,
    entityType: envelope.entityType,
    eventId: envelope.eventId,
    failureCode: status === "uncertain" ? "legacy_attempt_outcome_unknown" : undefined,
    idempotencyKey,
    nextAttemptAt: now + delayMs,
    recipient: status === "pending" ? recipient : undefined,
    recipientPurposes: [envelope.recipientPurpose ?? { kind: "event" }],
    recipientStaffId: member?._id,
    status,
    title: envelope.title,
    updatedAt: now,
  });
  if (status === "uncertain") {
    await recordJobStatus(
      ctx,
      { attempts: previous?.attempts ?? 0, eventId: envelope.eventId, idempotencyKey },
      "exhausted",
      "legacy_attempt_outcome_unknown"
    );
  }
  if (status === "pending") {
    await recordJobStatus(
      ctx,
      { attempts: 0, eventId: envelope.eventId, idempotencyKey },
      "queued"
    );
    await ctx.scheduler.runAfter(delayMs, dispatchRef, { jobId });
    await ctx.scheduler.runAfter(delayMs + NOTIFICATION_LEASE_MS, recoverRef, { jobId });
  }
  return jobId;
}

export async function enqueueNotificationEmailOutbox(
  ctx: MutationCtx,
  envelope: NotificationEmailEnvelope,
  delayMs = 0
) {
  const recipients = Array.from(new Set(envelope.recipients.map(normalizeEmail).filter(Boolean)));
  // A customer recipient is never resolved to a staff identity, even when the
  // address matches one: staff access rules must not decide customer mail.
  const staff = isCustomerPurpose(envelope.recipientPurpose)
    ? []
    : await ctx.db.query("staffUsers").collect();
  const jobIds: Id<"notificationEmailOutbox">[] = [];
  // The recipients of one event share its summary. Side by side, each would find none and add its own.
  for (const recipient of recipients) {
    // biome-ignore lint/performance/noAwaitInLoops: sequential projection is transactional
    jobIds.push(await enqueueRecipient(ctx, envelope, recipient, staff, delayMs));
  }
  return jobIds;
}

export const enqueueLegacyNotificationEmail = internalMutation({
  args: notificationEmailEnvelopeFields,
  handler: (ctx, args) => enqueueNotificationEmailOutbox(ctx, args),
  returns: v.array(v.id("notificationEmailOutbox")),
});

function isTripInvitePurpose(purpose: NotificationEmailEnvelope["recipientPurpose"]) {
  return purpose?.kind === "customer_trip_invite";
}

function isCustomerPurpose(purpose: NotificationEmailEnvelope["recipientPurpose"]) {
  return isCustomerBookingPurpose(purpose) || isTripInvitePurpose(purpose);
}

export function isTripInviteJob(job: Pick<Job, "recipientPurposes">) {
  return Boolean(job.recipientPurposes?.some(isTripInvitePurpose));
}

function isCustomerBookingPurpose(purpose: NotificationEmailEnvelope["recipientPurpose"]) {
  return purpose?.kind === "customer_booking";
}

export function isCustomerBookingJob(job: Pick<Job, "recipientPurposes">) {
  return Boolean(job.recipientPurposes?.some(isCustomerBookingPurpose));
}

async function customerBookingEligibilityFailure(ctx: MutationCtx, job: Job) {
  const bookingId =
    job.entityType === "booking" ? ctx.db.normalizeId("bookings", job.entityId ?? "") : null;
  const booking = bookingId ? await ctx.db.get("bookings", bookingId) : null;
  return booking ? null : "recipient_no_longer_identified";
}

async function recipientEligibilityFailure(ctx: MutationCtx, job: Job): Promise<string | null> {
  if (isCustomerBookingJob(job)) {
    return await customerBookingEligibilityFailure(ctx, job);
  }
  if (isTripInviteJob(job)) {
    return await tripInviteEmailFailure(ctx, job);
  }
  const mailboxCopy =
    job.entityType === "inboundQueryIntent" &&
    job.controlKeys?.includes("inbound.info_mailbox_email");
  if (job.entityType && job.entityId && !job.recipientStaffId && !mailboxCopy) {
    return "recipient_no_longer_identified";
  }
  if (!job.recipientStaffId) {
    return null;
  }
  const member = await ctx.db.get("staffUsers", job.recipientStaffId);
  if (!member?.active || normalizeEmail(member.email) !== job.recipient) {
    return "recipient_no_longer_active";
  }
  if (!(await notificationRecipientCanAccess(ctx, member, job))) {
    return "recipient_access_changed";
  }
  return null;
}

export const claimNotificationEmail = internalMutation({
  args: { jobId: v.id("notificationEmailOutbox") },
  handler: async (ctx, { jobId }) => {
    const stored = await ctx.db.get("notificationEmailOutbox", jobId);
    if (!stored || terminal(stored)) {
      return null;
    }
    const job = withLostAttempt(stored);
    const now = Date.now();
    if (waitedTooLong(job, now)) {
      await dropLateJob(ctx, job);
      return null;
    }
    if (job.leaseExpiresAt && job.leaseExpiresAt > now) {
      return null;
    }
    if (job.nextAttemptAt > now) {
      return null;
    }
    if (
      job.firstAttemptAt !== undefined &&
      now + NOTIFICATION_PROVIDER_TIMEOUT_MS >=
        job.firstAttemptAt + NOTIFICATION_IDEMPOTENCY_WINDOW_MS
    ) {
      await stopJob(ctx, job, "uncertain", "idempotency_window_expired");
      return null;
    }
    if (attemptsNow(job) >= RESEND_DELIVERY_MAX_ATTEMPTS) {
      await stopJob(ctx, job, "uncertain", "attempts_exhausted");
      return null;
    }
    const controls = await resolveOperationalControls(
      ctx,
      job.controlKeys ?? ["email.crm_workflow"],
      { at: now }
    );
    if (!controls.some((control) => control.enabled)) {
      await stopJob(ctx, job, "skipped", "delivery_control_disabled");
      return null;
    }
    const recipientFailure = await recipientEligibilityFailure(ctx, job);
    if (recipientFailure) {
      await stopJob(ctx, job, "skipped", recipientFailure);
      return null;
    }
    if (!job.slotReserved) {
      // Each email takes its own later turn. Asking again instead would wake every waiting email at the
      // same moment, for one turn, and hundreds of them would block each other.
      const slot = await pacing.limit(ctx, "crmNotificationEmail", { reserve: true });
      if (slot.retryAfter) {
        const delayMs = Math.max(1, Math.ceil(slot.retryAfter));
        await ctx.db.patch("notificationEmailOutbox", jobId, {
          nextAttemptAt: now + delayMs,
          slotReserved: slot.ok,
        });
        await ctx.scheduler.runAfter(delayMs, dispatchRef, { jobId });
        return null;
      }
    }
    const patch = {
      attempts: job.attempts + 1,
      firstAttemptAt: job.firstAttemptAt ?? now,
      leaseExpiresAt: now + NOTIFICATION_LEASE_MS,
      mayHaveArrived: job.mayHaveArrived,
      slotReserved: undefined,
      status: "sending" as const,
      updatedAt: now,
    };
    await ctx.db.patch("notificationEmailOutbox", jobId, patch);
    await recordJobStatus(ctx, { ...job, ...patch }, "sending");
    return { ...job, ...patch };
  },
  returns: v.union(
    v.object({
      ...notificationEmailOutboxFields,
      _creationTime: v.number(),
      _id: v.id("notificationEmailOutbox"),
    }),
    v.null()
  ),
});

export const recoverNotificationEmail = internalMutation({
  args: { jobId: v.id("notificationEmailOutbox") },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.db.get("notificationEmailOutbox", jobId);
    if (!job || terminal(job)) {
      return null;
    }
    const now = Date.now();
    if (waitedTooLong(job, now)) {
      await dropLateJob(ctx, job);
      return null;
    }
    if (now >= (job.firstAttemptAt ?? now) + NOTIFICATION_IDEMPOTENCY_WINDOW_MS) {
      await stopJob(ctx, withLostAttempt(job), "uncertain", "idempotency_window_expired");
      return null;
    }
    const due = Math.max(job.nextAttemptAt, job.leaseExpiresAt ?? 0);
    if (due <= now) {
      await ctx.scheduler.runAfter(0, dispatchRef, { jobId });
    }
    await ctx.scheduler.runAfter(NOTIFICATION_LEASE_MS, recoverRef, { jobId });
    return null;
  },
  returns: v.null(),
});

export const freezeNotificationEmail = internalMutation({
  args: {
    attempt: v.number(),
    jobId: v.id("notificationEmailOutbox"),
    message: notificationEmailMessageValidator,
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get("notificationEmailOutbox", args.jobId);
    if (job?.status !== "sending" || job.attempts !== args.attempt) {
      return null;
    }
    if (job.message) {
      return job.message;
    }
    await ctx.db.patch("notificationEmailOutbox", job._id, { message: args.message });
    return args.message;
  },
  returns: v.union(notificationEmailMessageValidator, v.null()),
});

async function acceptJob(ctx: MutationCtx, job: Job, providerEmailId?: string) {
  if (!providerEmailId?.trim()) {
    throw new ConvexError("NOTIFICATION_EMAIL_RECEIPT_REQUIRED");
  }
  if (job.status === "accepted") {
    return;
  }
  await ctx.db.patch("notificationEmailOutbox", job._id, {
    failureCode: undefined,
    leaseExpiresAt: undefined,
    message: undefined,
    providerEmailId,
    recipient: undefined,
    status: "accepted",
    updatedAt: Date.now(),
  });
  await recordJobStatus(ctx, job, "sent");
}

export const completeNotificationEmail = internalMutation({
  args: {
    ambiguous: v.optional(v.boolean()),
    attempt: v.number(),
    failureCode: v.optional(v.string()),
    jobId: v.id("notificationEmailOutbox"),
    providerEmailId: v.optional(v.string()),
    retryable: v.boolean(),
    status: v.union(v.literal("accepted"), v.literal("failed"), v.literal("skipped")),
  },
  handler: async (ctx, args) => {
    const stored = await ctx.db.get("notificationEmailOutbox", args.jobId);
    if (
      !(stored && Number.isInteger(args.attempt)) ||
      args.attempt < 1 ||
      args.attempt > stored.attempts
    ) {
      return null;
    }
    const job = args.ambiguous ? { ...stored, mayHaveArrived: true } : stored;
    // A real receipt for this fixed event-recipient key remains evidence even
    // after recovery claimed a newer attempt. Stale failures never undo it.
    if (args.status === "accepted") {
      await acceptJob(ctx, job, args.providerEmailId);
      return null;
    }
    if (terminal(job) || job.attempts !== args.attempt || job.status !== "sending") {
      return null;
    }
    if (args.retryable && attemptsNow(job) < RESEND_DELIVERY_MAX_ATTEMPTS) {
      const delayMs = Math.max(RESEND_DELIVERY_MIN_INTERVAL_MS, 2 ** attemptsNow(job) * 1000);
      await ctx.db.patch("notificationEmailOutbox", job._id, {
        failureCode: args.failureCode,
        leaseExpiresAt: undefined,
        mayHaveArrived: job.mayHaveArrived,
        nextAttemptAt: Date.now() + delayMs,
        status: "pending",
        updatedAt: Date.now(),
      });
      await recordJobStatus(ctx, job, "retrying", args.failureCode);
      await ctx.scheduler.runAfter(delayMs, dispatchRef, { jobId: job._id });
    } else {
      let status: "failed" | "skipped" | "uncertain" = args.ambiguous ? "uncertain" : "failed";
      if (args.status === "skipped") {
        status = "skipped";
      }
      await stopJob(ctx, job, status, args.failureCode ?? "provider_error");
    }
    return null;
  },
  returns: v.null(),
});
