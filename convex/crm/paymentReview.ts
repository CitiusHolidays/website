import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { openPaymentCases, PAYMENT_CASE_REASONS } from "../lib/bookingPaymentHold";
import { getVisibleJob } from "./jobCardVisibility";
import { resolveOperationalControl } from "./lib/operationalControls";
import { shouldApplyCementScope } from "./lib/recordScope";
import { PERMISSIONS } from "./lib/rolePolicy";
import { type PortalAccess, requireStaff } from "./lib/staffAccess";
import { linkByLinkId, linkIdsTouchedBy } from "./paymentLinkLedger";
import { loadWritableJob } from "./tourManagerGroupScope";

/**
 * Cashfree payments that do not match (F107, docs/PAYMENT_REVIEW.md). It reads what the payment code
 * has recorded and moves no money: refunds are made in Cashfree, and only its signed notices change a
 * booking or an invoice. A row goes when the money is settled, or when somebody marks it as checked.
 */

/** Off until an Admin switches it on. */
const CONTROL = "payments.payment_review";
/** Rows looked at for each kind, newest first. `complete` says when there were more. */
const LOOK_AT = 100;
const REASON = { max: 240, min: 3 };
const RUPEES = "INR";

const kindValidator = v.union(
  v.literal("booking_amount"),
  v.literal("booking_no_seat"),
  v.literal("booking_part_refunded"),
  v.literal("booking_paid_twice"),
  v.literal("booking_refunded"),
  v.literal("booking_trip_missing"),
  v.literal("invoice_gone"),
  v.literal("invoice_overpaid"),
  v.literal("link_not_checked"),
  v.literal("other_currency"),
  v.literal("refund_not_applied"),
  v.literal("unknown_payment")
);
type Kind = Infer<typeof kindValidator>;

const CASE_KINDS = {
  amount_mismatch: "booking_amount",
  booking_refunded: "booking_refunded",
  partly_refunded: "booking_part_refunded",
  seats_unavailable: "booking_no_seat",
  second_payment: "booking_paid_twice",
  trip_missing: "booking_trip_missing",
} satisfies Record<(typeof PAYMENT_CASE_REASONS)[number], Kind>;

const rowValidator = v.object({
  /** What is in question, in the smallest unit of `currency`. */
  amountMinor: v.union(v.number(), v.null()),
  /** Only for somebody who may mark this row. */
  canCheck: v.boolean(),
  checked: v.union(v.null(), v.object({ at: v.number(), by: v.string(), reason: v.string() })),
  currency: v.string(),
  expectedMinor: v.union(v.number(), v.null()),
  /** Names this one problem. Another amount is another problem, so a check never hides a new one. */
  id: v.string(),
  invoiceId: v.union(v.id("invoices"), v.null()),
  kind: kindValidator,
  /** The id to look for in Cashfree. */
  paymentId: v.union(v.string(), v.null()),
  refundedMinor: v.number(),
  since: v.number(),
  /** The invoice number, or the trip that was booked. */
  subject: v.union(v.string(), v.null()),
});
type Row = Infer<typeof rowValidator>;
/** Before it is known who may mark it: `jobCardId` is null for what belongs to no Job Card. */
type Found = Omit<Row, "canCheck" | "checked"> & { jobCardId: Id<"jobCards"> | null };

type Ctx = MutationCtx | QueryCtx;
interface Part {
  complete: boolean;
  found: Found[];
}

/** The first rows of a list read to one more than wanted. */
function firstOf<Item>(items: Item[]) {
  return { complete: items.length <= LOOK_AT, items: items.slice(0, LOOK_AT) };
}

async function casesOfBooking(ctx: Ctx, bookingId: Id<"bookings">): Promise<Found[]> {
  const booking = await ctx.db.get("bookings", bookingId);
  const open = booking ? openPaymentCases(booking) : [];
  if (!booking || open.length === 0) {
    return [];
  }
  const trip = await ctx.db.get("trips", booking.tripId);
  return open.map((entry) => ({
    amountMinor: entry.paidAmount ?? null,
    currency: entry.paidCurrency ?? entry.expectedCurrency,
    expectedMinor: entry.expectedAmount,
    id: `booking:${bookingId}:${entry.paymentId ?? entry.providerEventId}`,
    invoiceId: null,
    jobCardId: null,
    kind: CASE_KINDS[entry.reason],
    paymentId: entry.paymentId ?? null,
    refundedMinor: entry.refundedAmount,
    since: entry.detectedAt,
    subject: trip?.name ?? null,
  }));
}

/** Website bookings with a payment that gave no booking, until all of it has gone back. */
async function bookingCases(ctx: Ctx): Promise<Part> {
  const read = await Promise.all(
    PAYMENT_CASE_REASONS.map((outcome) =>
      ctx.db
        .query("bookingPaymentEvents")
        .withIndex("by_outcome_and_createdAt", (q) => q.eq("outcome", outcome))
        .order("desc")
        .take(LOOK_AT + 1)
    )
  );
  const parts = read.map(firstOf);
  const bookingIds = new Set(
    parts.flatMap(({ items }) => items.flatMap((row) => row.bookingId ?? []))
  );
  const found = await Promise.all([...bookingIds].map((id) => casesOfBooking(ctx, id)));
  return { complete: parts.every(({ complete }) => complete), found: found.flat() };
}

/** How much of a payment has gone back, by the payment, or by its order when a refund names only that. */
async function refundedOf(ctx: Ctx, { orderId, paymentId }: Doc<"paymentLinkFacts">) {
  const [byPayment, byOrder] = await Promise.all([
    paymentId
      ? ctx.db
          .query("paymentLinkFacts")
          .withIndex("by_paymentId", (q) => q.eq("paymentId", paymentId))
          .take(LOOK_AT)
      : [],
    orderId
      ? ctx.db
          .query("paymentLinkFacts")
          .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
          .take(LOOK_AT)
      : [],
  ]);
  const refunds = [
    ...byPayment,
    ...byOrder.filter((fact) => !(paymentId && fact.paymentId)),
  ].filter(({ kind }) => kind === "refund");
  return {
    /** The payment itself is on record too, so the order's own note of it is the same money. */
    hasPayment: byOrder.some(({ kind }) => kind === "payment"),
    refundedMinor: refunds.reduce((sum, { amountMinor }) => sum + (amountMinor ?? 0), 0),
  };
}

/** Money that no payment link here knows, or that is not in rupees and so is on no invoice. */
async function strayPayment(ctx: Ctx, fact: Doc<"paymentLinkFacts">): Promise<Found | null> {
  const { amountMinor = 0, currency = RUPEES, kind, orderId, paymentId } = fact;
  const links = await Promise.all(
    (await linkIdsTouchedBy(ctx, fact)).map((linkId) => linkByLinkId(ctx, linkId))
  );
  const link = links.find((row) => row !== null);
  if (amountMinor === 0 || (link && currency === RUPEES)) {
    return null;
  }
  const { hasPayment, refundedMinor } = await refundedOf(ctx, fact);
  if (refundedMinor >= amountMinor || (kind === "link_order" && hasPayment)) {
    return null;
  }
  const invoice = link ? await ctx.db.get("invoices", link.invoiceId) : null;
  return {
    amountMinor,
    currency,
    expectedMinor: null,
    id: `payment:${fact.providerKey}`,
    invoiceId: invoice?._id ?? null,
    jobCardId: link?.jobCardId ?? null,
    kind: link ? "other_currency" : "unknown_payment",
    paymentId: paymentId ?? orderId ?? null,
    refundedMinor,
    since: fact.createdAt,
    subject: invoice?.invoiceNumber ?? null,
  };
}

async function strayPayments(ctx: Ctx): Promise<Part> {
  const read = await Promise.all(
    (["payment", "link_order"] as const).map((kind) =>
      ctx.db
        .query("paymentLinkFacts")
        .withIndex("by_kind_and_createdAt", (q) => q.eq("kind", kind))
        .order("desc")
        .take(LOOK_AT + 1)
    )
  );
  const parts = read.map(firstOf);
  const found = await Promise.all(
    parts.flatMap(({ items }) => items.map((fact) => strayPayment(ctx, fact)))
  );
  return {
    complete: parts.every(({ complete }) => complete),
    found: found.filter((row) => row !== null),
  };
}

function aboutLink(link: Doc<"paymentLinks">, invoice: Doc<"invoices"> | null) {
  return {
    currency: RUPEES,
    invoiceId: invoice?._id ?? null,
    jobCardId: link.jobCardId,
    paymentId: link.linkId,
    refundedMinor: link.refundedMinor,
    since: link.updatedAt,
    subject: invoice?.invoiceNumber ?? null,
  };
}

/** What a link with money on it says about its invoice. */
function linkMoneyRows(link: Doc<"paymentLinks">, invoice: Doc<"invoices"> | null): Found[] {
  const about = aboutLink(link, invoice);
  if (!invoice) {
    return link.receivedMinor > 0
      ? [
          {
            ...about,
            amountMinor: link.receivedMinor,
            expectedMinor: null,
            id: `gone:${link._id}:${link.receivedMinor}`,
            kind: "invoice_gone",
          },
        ]
      : [];
  }
  const expectedMinor = Math.round(invoice.expectedAmount * 100);
  const receivedMinor = Math.round(invoice.receivedAmount * 100);
  return receivedMinor > expectedMinor
    ? [
        {
          ...about,
          amountMinor: receivedMinor,
          expectedMinor,
          // One row for an invoice, however many links brought the money.
          id: `invoice:${invoice._id}:${receivedMinor}:${expectedMinor}`,
          kind: "invoice_overpaid",
          since: invoice.updatedAt,
        },
      ]
    : [];
}

async function linkProblems(ctx: Ctx, now: number): Promise<Part> {
  const links = ctx.db.query("paymentLinks");
  const byStatus = (status: "paid" | "part_refunded") =>
    ctx.db
      .query("paymentLinks")
      .withIndex("by_status_and_updatedAt", (q) => q.eq("status", status))
      .order("desc")
      .take(LOOK_AT + 1);
  const ended = (status: "active" | "creating") =>
    ctx.db
      .query("paymentLinks")
      .withIndex("by_status_and_expiresAt", (q) => q.eq("status", status).lte("expiresAt", now))
      .order("desc")
      .take(LOOK_AT + 1);
  const read = await Promise.all([
    byStatus("paid"),
    byStatus("part_refunded"),
    links
      .withIndex("by_unappliedRefundMinor", (q) => q.gt("unappliedRefundMinor", 0))
      .order("desc")
      .take(LOOK_AT + 1),
    ended("active"),
    ended("creating"),
  ]);
  const [paid, partRefunded, unapplied, active, creating] = read.map(firstOf);
  const withInvoice = async (link: Doc<"paymentLinks">) =>
    [link, await ctx.db.get("invoices", link.invoiceId)] as const;
  const [money, refunds, open] = await Promise.all([
    Promise.all([...paid.items, ...partRefunded.items].map(withInvoice)),
    Promise.all(unapplied.items.map(withInvoice)),
    Promise.all([...active.items, ...creating.items].map(withInvoice)),
  ]);
  return {
    complete: read.every(({ length }) => length <= LOOK_AT),
    found: [
      ...money.flatMap(([link, invoice]) => linkMoneyRows(link, invoice)),
      ...refunds.map(([link, invoice]) => ({
        ...aboutLink(link, invoice),
        amountMinor: link.unappliedRefundMinor ?? 0,
        expectedMinor: null,
        id: `refund:${link._id}:${link.unappliedRefundMinor}`,
        kind: "refund_not_applied" as const,
      })),
      ...open.map(([link, invoice]) => ({
        ...aboutLink(link, invoice),
        amountMinor: link.amountMinor,
        expectedMinor: null,
        id: `link:${link._id}`,
        kind: "link_not_checked" as const,
        since: link.expiresAt,
      })),
    ],
  };
}

const mayChangeInvoices = (access: PortalAccess) =>
  access.permissions.includes(PERMISSIONS.MANAGE_FINANCE);

/** Somebody who may change invoices of the whole company, not only of Cement. */
const seesCompanyMoney = (access: PortalAccess) =>
  mayChangeInvoices(access) && !shouldApplyCementScope(access);

/** Whether this person may see a row, and mark it: like its invoice, or company money. */
async function rightsTo(ctx: Ctx, access: PortalAccess, { jobCardId, kind }: Found) {
  if (!jobCardId) {
    const sees = seesCompanyMoney(access);
    return { canCheck: sees, sees };
  }
  if (!(await getVisibleJob(ctx, access, jobCardId))) {
    return { canCheck: false, sees: false };
  }
  // A link past its end settles itself when it is checked, and until then its amount is blocked.
  const canCheck =
    kind !== "link_not_checked" &&
    mayChangeInvoices(access) &&
    (await loadWritableJob(ctx, access, jobCardId))?.scope.kind === "jobCard";
  return { canCheck, sees: true };
}

async function isOn(ctx: Ctx, at: number) {
  return (await resolveOperationalControl(ctx, CONTROL, { at })).enabled;
}

const checkOf = (ctx: Ctx, rowId: string) =>
  ctx.db
    .query("paymentReviewChecks")
    .withIndex("by_rowId_and_undoneAt", (q) => q.eq("rowId", rowId).eq("undoneAt", undefined))
    .first();

async function visibleRows(ctx: Ctx, access: PortalAccess, now: number) {
  const parts = await Promise.all([
    seesCompanyMoney(access) ? bookingCases(ctx) : { complete: true, found: [] },
    strayPayments(ctx),
    linkProblems(ctx, now),
  ]);
  const unique = new Map(parts.flatMap(({ found }) => found.map((row) => [row.id, row] as const)));
  const rows = await Promise.all(
    [...unique.values()].map(async (row): Promise<Row | null> => {
      const { canCheck, sees } = await rightsTo(ctx, access, row);
      if (!sees) {
        return null;
      }
      const { jobCardId: _jobCardId, ...shown } = row;
      const check = await checkOf(ctx, row.id);
      return {
        ...shown,
        canCheck,
        checked: check && { at: check.checkedAt, by: check.checkedByName, reason: check.reason },
      };
    })
  );
  return {
    complete: parts.every(({ complete }) => complete),
    rows: rows.filter((row) => row !== null).sort((left, right) => right.since - left.since),
  };
}

/** For the menu: the page is in it only while it is switched on. */
export const isOpen = query({
  args: {},
  handler: async (ctx) => {
    const access = await requireStaff(ctx);
    return access.permissions.includes(PERMISSIONS.VIEW_FINANCE) && (await isOn(ctx, Date.now()));
  },
  returns: v.boolean(),
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
    const now = Date.now();
    if (!(await isOn(ctx, now))) {
      return { complete: true, on: false, rows: [] };
    }
    return { on: true, ...(await visibleRows(ctx, access, now)) };
  },
  returns: v.object({
    /** False when a kind had more than were looked at. */
    complete: v.boolean(),
    on: v.boolean(),
    rows: v.array(rowValidator),
  }),
});

/** For the Finance home: how many wait for this person. Nothing while it is switched off. */
export const waiting = query({
  args: {},
  handler: async (ctx) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
    const now = Date.now();
    if (!(await isOn(ctx, now))) {
      return { complete: true, total: 0 };
    }
    const { complete, rows } = await visibleRows(ctx, access, now);
    return { complete, total: rows.filter(({ checked }) => checked === null).length };
  },
  returns: v.object({ complete: v.boolean(), total: v.number() }),
});

/** The row as it is now, for somebody who may mark it. */
async function requireRow(ctx: MutationCtx, id: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
  const now = Date.now();
  if (!(await isOn(ctx, now))) {
    throw new ConvexError("Payment review is switched off. Nothing was changed");
  }
  const { rows } = await visibleRows(ctx, access, now);
  const row = rows.find((one) => one.id === id);
  if (!row) {
    throw new ConvexError("This payment changed or is settled. Look at the list again");
  }
  if (!(row.canCheck && access.staffId)) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, now, row, staffId: access.staffId };
}

export const markChecked = mutation({
  args: { id: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const { access, now, row, staffId } = await requireRow(ctx, args.id);
    const reason = args.reason.trim();
    if (reason.length < REASON.min || reason.length > REASON.max) {
      throw new ConvexError(`Write a reason of ${REASON.min} to ${REASON.max} characters`);
    }
    // Somebody else was first: their reason stays.
    if (!row.checked) {
      await ctx.db.insert("paymentReviewChecks", {
        checkedAt: now,
        checkedByName: access.name,
        checkedByStaffId: staffId,
        reason,
        rowId: row.id,
      });
    }
    return null;
  },
  returns: v.null(),
});

/** Takes the mark away. Who set it, why, and who took it away stay on record. */
export const undoCheck = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const { access, now, row, staffId } = await requireRow(ctx, id);
    const check = await checkOf(ctx, row.id);
    if (check) {
      await ctx.db.patch("paymentReviewChecks", check._id, {
        undoneAt: now,
        undoneByName: access.name,
        undoneByStaffId: staffId,
      });
    }
    return null;
  },
  returns: v.null(),
});
