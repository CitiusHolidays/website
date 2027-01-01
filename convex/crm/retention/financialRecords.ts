import { makeFunctionReference } from "convex/server";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { internalMutation, internalQuery } from "../../_generated/server";
import { scheduleCrmMetricSync } from "../financeMetricSync";
import { deleteEntityNotifications } from "../lib/notifications";
import {
  decodePhaseCursor,
  nextPhaseCursor,
  type RetentionDecision,
  type RetentionPlan,
  reportRetentionPage,
  retentionContinuationArgs,
  retentionReportArgs,
  retentionReportResult,
  retentionRunResult,
  runRetentionPage,
} from "../lib/retentionRun";
import {
  RETENTION_PERIODS,
  type RetentionCutoff,
  retentionCutoff,
  tripEndDate,
  tripRetentionVerdict,
} from "../lib/retentionSchedule";
import { tripEndLookup } from "../lib/retentionTrips";
import { workDateFor } from "../officeCheckInVerification";
import { factsOfLink, linkByLinkId, linkIdsTouchedBy } from "../paymentLinkLedger";

/**
 * Bookings and invoices (director decision, 7 Nov 2026) are kept for eight years for tax. A
 * record is past the period when both its own date and its trip's end are before the cutoff.
 *
 * Website bookings are anonymised, not deleted: amounts, status, currency, traveller count,
 * the trip and the provider's order and payment ids stay as the payment record; the traveller
 * details, notes, payment signature and the link to the customer account go, and so do the
 * account's journey entitlements for the booking. CRM invoices hold amounts and an invoice
 * number but no personal data; one past the period is deleted with its bell rows, and the CRM
 * metrics are told. A trip without dates, a booking whose trip is gone, and an invoice whose Job
 * Card is gone keep their records.
 *
 * Payment links hold a customer's name and what the payment was for. They go with their invoice,
 * and an invoice stays while one of its links changed within the period. A link whose invoice is
 * gone follows its Job Card's trip; with no Job Card either, it goes only if no money came in on it.
 * What Cashfree notified about a link (`paymentLinkFacts`: ids and amounts, no personal data) goes
 * with the link, or on its own date when no link here knows it. What staff wrote when they marked a
 * payment as checked (`paymentReviewChecks`) goes on its own date, and so does a website payment that
 * never had a booking (`unbookedPayments`: ids and amounts, no personal data). Run by
 * `jobs.retire_financial_records`, which is off until the owner switches it on.
 */
export const ANONYMISED_BOOKING_USER_ID = "retention:anonymised";
const PAGE_SIZE = 50;
const ENTITLEMENT_LIMIT = 32;
const PHASES = [
  "bookings",
  "invoices",
  "paymentLinks",
  "paymentLinkFacts",
  "paymentReviewChecks",
  "unbookedPayments",
] as const;
/** More than an invoice may have (crm/paymentLinks); one with more is kept rather than half read. */
const LINK_LIMIT = 101;

const continuePurgeRef = makeFunctionReference<"mutation", { asOf: number; cursor: string }>(
  "crm/retention/financialRecords:continuePurge"
);

async function anonymiseBooking(ctx: MutationCtx, booking: Doc<"bookings">) {
  const entitlements = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_bookingId_authUserId", (q) => q.eq("bookingId", booking._id))
    .take(ENTITLEMENT_LIMIT);
  await Promise.all(
    entitlements.map((entitlement) => ctx.db.delete("customerJourneyEntitlements", entitlement._id))
  );
  const now = Date.now();
  await ctx.db.patch("bookings", booking._id, {
    notes: undefined,
    // Only on rows of the first payment provider. The order and payment ids stay, under both of
    // their names (lib/bookingProviderIds): they are the payment record.
    razorpaySignature: undefined,
    retentionAnonymisedAt: entitlements.length < ENTITLEMENT_LIMIT ? now : undefined,
    travelerDetails: undefined,
    updatedAt: now,
    userId: ANONYMISED_BOOKING_USER_ID,
  });
}

async function decideBooking(
  ctx: QueryCtx,
  booking: Doc<"bookings">,
  cutoff: RetentionCutoff
): Promise<RetentionDecision> {
  if (booking.retentionAnonymisedAt !== undefined) {
    return { outcome: "already_anonymised_booking" };
  }
  if (workDateFor(booking.createdAt) >= cutoff.date) {
    return { outcome: "kept_booking_recent" };
  }
  const trip = await ctx.db.get("trips", booking.tripId);
  if (!trip) {
    return { outcome: "kept_booking_no_trip" };
  }
  const verdict = tripRetentionVerdict(
    tripEndDate({ travelEndDate: trip.endDate, travelStartDate: trip.startDate }),
    cutoff
  );
  if (verdict === "kept_undated") {
    return { outcome: "kept_booking_undated" };
  }
  if (verdict === "kept_trip_recent") {
    return { outcome: "kept_booking_recent" };
  }
  return {
    apply: async (writer) => await anonymiseBooking(writer, booking),
    outcome: "anonymised_booking",
  };
}

async function deleteLink(ctx: MutationCtx, link: Doc<"paymentLinks">) {
  const facts = await factsOfLink(ctx, link.linkId);
  await Promise.all(facts.map((fact) => ctx.db.delete("paymentLinkFacts", fact._id)));
  await ctx.db.delete("paymentLinks", link._id);
}

async function deleteInvoice(
  ctx: MutationCtx,
  invoice: Doc<"invoices">,
  links: Doc<"paymentLinks">[]
) {
  await Promise.all(links.map((link) => deleteLink(ctx, link)));
  await deleteEntityNotifications(ctx, "invoice", String(invoice._id));
  await ctx.db.delete("invoices", invoice._id);
  await scheduleCrmMetricSync(ctx, "invoices", String(invoice._id));
}

type TripEnds = ReturnType<typeof tripEndLookup>;

async function decideInvoice(
  ctx: QueryCtx,
  invoice: Doc<"invoices">,
  cutoff: RetentionCutoff,
  trips: TripEnds
): Promise<RetentionDecision> {
  const end = await trips.forJobCard(invoice.jobCardId);
  if (end === "missing") {
    return { outcome: "kept_invoice_no_job_card" };
  }
  const verdict = tripRetentionVerdict(end, cutoff);
  if (verdict === "kept_undated") {
    return { outcome: "kept_invoice_undated" };
  }
  if (verdict === "kept_trip_recent") {
    return { outcome: "kept_invoice_trip_recent" };
  }
  const links = await ctx.db
    .query("paymentLinks")
    .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoice._id))
    .order("desc")
    .take(LINK_LIMIT);
  if (links.length === LINK_LIMIT || links.some((link) => link.updatedAt >= cutoff.startMs)) {
    return { outcome: "kept_invoice_payment_link_recent" };
  }
  return {
    apply: async (writer) => await deleteInvoice(writer, invoice, links),
    outcome: "deleted_invoice",
  };
}

/** A link past the period whose invoice did not take it along. */
async function decideLink(
  ctx: QueryCtx,
  link: Doc<"paymentLinks">,
  cutoff: RetentionCutoff,
  trips: TripEnds
): Promise<RetentionDecision> {
  if (await ctx.db.get("invoices", link.invoiceId)) {
    // Kept or deleted with it: a dry run still meets the links a real run has already taken.
    return { outcome: "payment_link_follows_invoice" };
  }
  if (link.updatedAt >= cutoff.startMs) {
    return { outcome: "kept_payment_link_recent" };
  }
  const end = await trips.forJobCard(link.jobCardId);
  if (end === "missing") {
    if (link.receivedMinor + link.refundedMinor > 0 || link.paidInOtherCurrency) {
      return { outcome: "kept_payment_link_no_job_card" };
    }
  } else {
    const verdict = tripRetentionVerdict(end, cutoff);
    if (verdict === "kept_undated") {
      return { outcome: "kept_payment_link_undated" };
    }
    if (verdict === "kept_trip_recent") {
      return { outcome: "kept_payment_link_trip_recent" };
    }
  }
  return {
    apply: async (writer) => await deleteLink(writer, link),
    outcome: "deleted_payment_link",
  };
}

/** A notification past the period: it stays while a payment link here still counts it. */
async function decideFact(
  ctx: QueryCtx,
  fact: Doc<"paymentLinkFacts">
): Promise<RetentionDecision> {
  const links = await Promise.all(
    (await linkIdsTouchedBy(ctx, fact)).map((linkId) => linkByLinkId(ctx, linkId))
  );
  if (links.some((link) => link !== null)) {
    return { outcome: "payment_link_fact_follows_link" };
  }
  return {
    apply: async (writer) => await writer.db.delete("paymentLinkFacts", fact._id),
    outcome: "deleted_payment_link_fact",
  };
}

async function plan(ctx: QueryCtx, asOf: number, cursor: string | null): Promise<RetentionPlan> {
  const cutoff = retentionCutoff(asOf, RETENTION_PERIODS.bookingRecords);
  const { cursor: phaseCursor, phase } = decodePhaseCursor(cursor, PHASES);
  const page = { cursor: phaseCursor, numItems: PAGE_SIZE };
  const trips = tripEndLookup(ctx);
  switch (phase) {
    case "bookings": {
      // Few rows; anonymised bookings stay, so the scan uses a cursor over the whole table.
      const rows = await ctx.db.query("bookings").paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: await Promise.all(rows.page.map((row) => decideBooking(ctx, row, cutoff))),
      };
    }
    case "invoices": {
      const rows = await ctx.db
        .query("invoices")
        .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff.startMs))
        .paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: await Promise.all(
          rows.page.map((row) => decideInvoice(ctx, row, cutoff, trips))
        ),
      };
    }
    case "paymentLinks": {
      const rows = await ctx.db
        .query("paymentLinks")
        .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff.startMs))
        .paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: await Promise.all(rows.page.map((row) => decideLink(ctx, row, cutoff, trips))),
      };
    }
    case "paymentLinkFacts": {
      const rows = await ctx.db
        .query("paymentLinkFacts")
        .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff.startMs))
        .paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: await Promise.all(rows.page.map((row) => decideFact(ctx, row))),
      };
    }
    case "paymentReviewChecks": {
      const rows = await ctx.db
        .query("paymentReviewChecks")
        .withIndex("by_checkedAt", (q) => q.lt("checkedAt", cutoff.startMs))
        .paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: rows.page.map((row) => ({
          apply: async (writer) => await writer.db.delete("paymentReviewChecks", row._id),
          outcome: "deleted_payment_review_check",
        })),
      };
    }
    case "unbookedPayments": {
      const rows = await ctx.db
        .query("unbookedPayments")
        .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff.startMs))
        .paginate(page);
      return {
        continueCursor: nextPhaseCursor(PHASES, phase, rows),
        decisions: rows.page.map((row) => ({
          apply: async (writer) => await writer.db.delete("unbookedPayments", row._id),
          outcome: "deleted_unbooked_payment",
        })),
      };
    }
    default:
      return phase satisfies never;
  }
}

const JOB = {
  continueRef: continuePurgeRef,
  controlKey: "jobs.retire_financial_records",
  planner: plan,
} as const;

/** Entrypoint dispatched by the `jobs.retire_financial_records` scheduled job. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => await runRetentionPage(ctx, JOB, Date.now(), null),
  returns: retentionRunResult,
});

/** Continues one run in a fresh transaction with the run's fixed `asOf`. */
export const continuePurge = internalMutation({
  args: retentionContinuationArgs,
  handler: async (ctx, args) => await runRetentionPage(ctx, JOB, args.asOf, args.cursor),
  returns: retentionRunResult,
});

/** Dry run: what one page of the job would do at `asOf`, as content-free counts. */
export const dryRun = internalQuery({
  args: retentionReportArgs,
  handler: async (ctx, args) =>
    await reportRetentionPage(args.secret, () => plan(ctx, args.asOf, args.cursor)),
  returns: retentionReportResult,
});
