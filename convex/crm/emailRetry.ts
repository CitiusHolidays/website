import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { createActivity } from "./lib/activity";
import { canReceiveNotification } from "./lib/notificationRecipients";
import { resolveOperationalControl, resolveOperationalControls } from "./lib/operationalControls";
import { normalizeEmail, type PortalAccess, requireStaff } from "./lib/staffAccess";
import { notificationRecipientCanAccess } from "./notificationEmailAudience";
import { notificationEmailIdempotencyKey } from "./notificationEmailDelivery";
import {
  canReceiveNotificationEmailOrigin,
  canViewNotificationEmailDeliverySummary,
} from "./notificationEmailLedger";
import {
  isCustomerBookingJob,
  isTripInviteJob,
  NOTIFICATION_IDEMPOTENCY_WINDOW_MS,
  queueRetry,
  RETRY_EMAIL_CONTROL,
} from "./notificationEmailOutbox";
import { recordHrefFor } from "./notificationPaths";
import { boundedPaginationOptions, compactPageItems } from "./paginationPolicy";
import { assertReferenceNow } from "./referenceTimePolicy";

/**
 * CRM email that did not go out, for the people who may already see how email is doing: why, and one
 * retry to those of the original people who may still get it. Nothing is ever sent again by itself,
 * and no address or text of the email service is returned.
 */

type Job = Doc<"notificationEmailOutbox">;

/** An update about work is old news after this long; the person has it in their inbox here. */
const RETRY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** One update goes to a role at most; an event above this is read in part and never retried. */
const MAX_EVENT_JOBS = 200;

export const emailFailureReasonValidator = v.union(
  v.literal("address_refused"),
  v.literal("could_not_prepare"),
  v.literal("may_have_arrived"),
  v.literal("not_set_up"),
  v.literal("service_busy"),
  v.literal("service_error"),
  v.literal("switched_off"),
  v.literal("waited_too_long")
);
type FailureReason = Infer<typeof emailFailureReasonValidator>;

const REASONS = new Map<string, FailureReason>([
  ["attempts_exhausted", "service_error"],
  ["delivery_control_disabled", "switched_off"],
  ["idempotency_window_expired", "service_error"],
  ["network_error", "service_busy"],
  ["preparation_failed", "could_not_prepare"],
  ["provider_not_configured", "not_set_up"],
  ["provider_rejected", "address_refused"],
  ["provider_unavailable", "service_busy"],
  ["rate_limited", "service_busy"],
  ["waited_too_long", "waited_too_long"],
]);

/** The person may no longer get it, or never could: right as it is, so nothing failed. */
const NOT_FOR_THEM = new Set([
  "recipient_access_changed",
  "recipient_no_longer_active",
  "recipient_no_longer_identified",
]);

const stopped = (job: Job) => ["failed", "skipped", "uncertain"].includes(job.status);

/** Some attempt got no clear answer, here or from the sender before this one. */
const mayHaveArrived = (job: Job) =>
  job.mayHaveArrived === true || job.failureCode === "legacy_attempt_outcome_unknown";

function failureReason(job: Job): FailureReason | null {
  if (!stopped(job) || NOT_FOR_THEM.has(job.failureCode ?? "")) {
    return null;
  }
  return mayHaveArrived(job)
    ? "may_have_arrived"
    : (REASONS.get(job.failureCode ?? "") ?? "service_error");
}

const retryStateValidator = v.union(
  /** It can go again now, to `count` people. */
  v.literal("ready"),
  /** An Admin has not switched retries on. */
  v.literal("off"),
  /** On its way again. */
  v.literal("sending"),
  /** It had its one retry. */
  v.literal("used"),
  v.literal("may_have_arrived"),
  /** Their address is another one now, which the update may have reached some other way. */
  v.literal("address_changed"),
  v.literal("too_old"),
  /** Nobody it failed for may still get it. */
  v.literal("nobody")
);

export const failedEmailValidator = v.object({
  eventId: v.string(),
  failures: v.array(v.object({ count: v.number(), reason: emailFailureReasonValidator })),
  href: v.union(v.string(), v.null()),
  retry: v.object({ count: v.number(), state: retryStateValidator }),
  title: v.string(),
  updatedAt: v.number(),
});
type FailedEmail = Infer<typeof failedEmailValidator>;

/** What the email was about, when this person may know: by its bell notice, or by who it went to. */
async function readableEvent(ctx: QueryCtx | MutationCtx, access: PortalAccess, eventId: string) {
  const noticeId = ctx.db.normalizeId("notifications", eventId);
  const notice = noticeId ? await ctx.db.get("notifications", noticeId) : null;
  if (notice && canReceiveNotification(notice, access)) {
    return { ...notice, title: notice.title };
  }
  const origin = await ctx.db
    .query("notificationEmailEventOrigins")
    .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
    .unique();
  return origin && canReceiveNotificationEmailOrigin(origin, access)
    ? { entityId: origin.entityId, entityType: origin.entityType, title: origin.label }
    : null;
}

async function eventJobs(ctx: QueryCtx | MutationCtx, eventId: string) {
  const jobs = await ctx.db
    .query("notificationEmailOutbox")
    .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
    .take(MAX_EVENT_JOBS + 1);
  // Customer email has its own screens and its own way to send again.
  return jobs.filter((job) => !(isCustomerBookingJob(job) || isTripInviteJob(job)));
}

/** Where a failed email would go now, or why it may not. */
async function retryFor(ctx: QueryCtx | MutationCtx, job: Job, now: number) {
  if (job.retriedAt !== undefined) {
    return { state: "used" as const };
  }
  if (now >= job.createdAt + RETRY_MAX_AGE_MS) {
    return { state: "too_old" as const };
  }
  const member = job.recipientStaffId ? await ctx.db.get("staffUsers", job.recipientStaffId) : null;
  if (!(member?.active && (await notificationRecipientCanAccess(ctx, member, job)))) {
    return { state: "nobody" as const };
  }
  const recipient = normalizeEmail(member.email);
  const sameAddress =
    job.idempotencyKey === (await notificationEmailIdempotencyKey(job.eventId, recipient));
  if (mayHaveArrived(job)) {
    // The service knows this email for a day after the first try and then drops a second copy. After
    // that, or at another address, it would arrive twice.
    const known =
      job.failureCode !== "legacy_attempt_outcome_unknown" &&
      job.firstAttemptAt !== undefined &&
      now < job.firstAttemptAt + NOTIFICATION_IDEMPOTENCY_WINDOW_MS &&
      sameAddress;
    if (!known) {
      return { state: "may_have_arrived" as const };
    }
  }
  if (!sameAddress) {
    return { state: "address_changed" as const };
  }
  return { recipient, state: "ready" as const };
}

/** The most useful word for a whole event: what can be done, or why nothing can. */
const STATE_ORDER = [
  "ready",
  "sending",
  "may_have_arrived",
  "address_changed",
  "used",
  "too_old",
  "nobody",
] as const;

/** An email that did not reach everyone, or is on its way again, when this person may know of it. */
async function stuckEmail(
  ctx: QueryCtx,
  access: PortalAccess,
  summary: Doc<"notificationEmailEventSummaries">
) {
  if (
    summary.exhausted + summary.skipped + summary.queued + summary.sending + summary.retrying ===
    0
  ) {
    return null;
  }
  const event = await readableEvent(ctx, access, summary.eventId);
  if (!event) {
    return null;
  }
  const jobs = await eventJobs(ctx, summary.eventId);
  const counts = new Map<FailureReason, number>();
  const failedJobs = jobs.filter((job) => {
    const reason = failureReason(job);
    if (reason) {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    return reason !== null;
  });
  const underWay = jobs.some(
    (job) => job.retriedAt !== undefined && !stopped(job) && job.status !== "accepted"
  );
  return failedJobs.length === 0 && !underWay ? null : { counts, event, failedJobs, underWay };
}

async function failedEmail(
  ctx: QueryCtx,
  access: PortalAccess,
  summary: Doc<"notificationEmailEventSummaries">,
  now: number,
  allowed: boolean
): Promise<FailedEmail | null> {
  const stuck = await stuckEmail(ctx, access, summary);
  if (!stuck) {
    return null;
  }
  const { counts, event, failedJobs, underWay } = stuck;
  const states = await Promise.all(failedJobs.map((job) => retryFor(ctx, job, now)));
  const ready = states.filter((one) => one.state === "ready").length;
  const found = new Set<string>([
    ...states.map((one) => one.state),
    ...(underWay ? ["sending"] : []),
  ]);
  const state = STATE_ORDER.find((one) => found.has(one)) ?? "nobody";
  return {
    eventId: summary.eventId,
    failures: [...counts].map(([reason, count]) => ({ count, reason })),
    href: recordHrefFor(event, access),
    retry:
      state === "ready" ? { count: ready, state: allowed ? "ready" : "off" } : { count: 0, state },
    title: event.title,
    updatedAt: summary.updatedAt,
  };
}

async function requireEmailOversight(ctx: QueryCtx | MutationCtx) {
  const access = await requireStaff(ctx);
  if (!canViewNotificationEmailDeliverySummary(access)) {
    throw new ConvexError("FORBIDDEN");
  }
  return access;
}

/** How many of the newest `limit` updates `listFailed` would show this person. */
export async function countStuckEmails(ctx: QueryCtx, access: PortalAccess, limit: number) {
  const newest = await ctx.db
    .query("notificationEmailEventSummaries")
    .withIndex("by_updatedAt")
    .order("desc")
    .take(limit + 1);
  const stuck = await Promise.all(
    newest.slice(0, limit).map((summary) => stuckEmail(ctx, access, summary))
  );
  return { complete: newest.length <= limit, count: compactPageItems(stuck).length };
}

/** Newest first. A page can come back short: it holds only what failed and this person may read. */
export const listFailed = query({
  args: { paginationOpts: paginationOptsValidator, referenceNow: v.number() },
  handler: async (ctx, args) => {
    const access = await requireEmailOversight(ctx);
    const now = assertReferenceNow(args.referenceNow);
    const [page, control] = await Promise.all([
      ctx.db
        .query("notificationEmailEventSummaries")
        .withIndex("by_updatedAt")
        .order("desc")
        .paginate(boundedPaginationOptions(args.paginationOpts)),
      resolveOperationalControl(ctx, RETRY_EMAIL_CONTROL, { at: now }),
    ]);
    const items = await Promise.all(
      page.page.map((summary) => failedEmail(ctx, access, summary, now, control.enabled))
    );
    return { ...page, page: compactPageItems(items) };
  },
  returns: paginationResultValidator(failedEmailValidator),
});

/**
 * Sends one failed email again, once, to those it did not reach and who may still get it. A second
 * press, also from another window, finds them asked for already and queues nobody.
 */
export const retry = mutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const access = await requireEmailOversight(ctx);
    const event = await readableEvent(ctx, access, eventId);
    if (!event) {
      throw new ConvexError("This email was not found");
    }
    const now = Date.now();
    const control = await resolveOperationalControl(ctx, RETRY_EMAIL_CONTROL, { at: now });
    if (!control.enabled) {
      throw new ConvexError("Sending again is switched off. Nothing was sent");
    }
    const jobs = await eventJobs(ctx, eventId);
    if (jobs.length > MAX_EVENT_JOBS) {
      throw new ConvexError("This email went to too many people to send again from here");
    }
    let queued = 0;
    for (const job of jobs) {
      if (failureReason(job) === null) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: the people of one email share its counts
      const [target, controls] = await Promise.all([
        retryFor(ctx, job, now),
        resolveOperationalControls(ctx, job.controlKeys ?? ["email.crm_workflow"], { at: now }),
      ]);
      if (target.state === "ready" && controls.some(({ enabled }) => enabled)) {
        await queueRetry(ctx, job, target.recipient);
        queued += 1;
      }
    }
    if (queued > 0) {
      await createActivity(ctx, access, {
        action: "notification_email_retried",
        entityId: eventId,
        entityType: "notificationEmail",
        message: `A failed email was sent again to ${queued} ${queued === 1 ? "person" : "people"}`,
      });
    }
    return { queued };
  },
  returns: v.object({ queued: v.number() }),
});
