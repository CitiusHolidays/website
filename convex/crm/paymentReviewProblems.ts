import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { openPaymentCases, type PAYMENT_CASE_REASONS } from "../lib/bookingPaymentHold";
import { OPEN_LINK_STATUSES } from "./lib/paymentLinkMoney";
import { factsOfLink, linkByLinkId, linkIdsTouchedBy } from "./paymentLinkLedger";

/**
 * What is wrong with one booking, payment, invoice or link right now, worked out from the live
 * records (docs/PAYMENT_REVIEW.md). It only reads.
 */

const RUPEES = "INR";
/** More than an invoice may have (crm/paymentLinks), and than one order can take. */
const MAX_LINKS = 101;
const MAX_FACTS = 500;

export const kindValidator = v.union(
  v.literal("booking_amount"),
  v.literal("booking_no_seat"),
  v.literal("booking_part_refunded"),
  v.literal("booking_paid_twice"),
  v.literal("booking_refunded"),
  v.literal("booking_trip_missing"),
  v.literal("invoice_gone"),
  v.literal("invoice_overpaid"),
  v.literal("link_not_checked"),
  v.literal("link_overpaid"),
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

export const problemFields = {
  /** What is in question, in the smallest unit of `currency`. */
  amountMinor: v.union(v.number(), v.null()),
  currency: v.string(),
  expectedMinor: v.union(v.number(), v.null()),
  /**
   * Names this one problem: where it is, its kind, and the payments, refunds and amounts behind it.
   * Anything new gives another id, so a check never hides it.
   */
  id: v.string(),
  invoiceId: v.union(v.id("invoices"), v.null()),
  kind: kindValidator,
  /** The id to look for in Cashfree. */
  paymentId: v.union(v.string(), v.null()),
  refundedMinor: v.number(),
  since: v.number(),
  /** The invoice number, or the trip that was booked. */
  subject: v.union(v.string(), v.null()),
};
const problemValidator = v.object(problemFields);
/** `jobCardId` decides who may see it: null for what belongs to no Job Card. */
export type Problem = Infer<typeof problemValidator> & { jobCardId: Id<"jobCards"> | null };

type Ctx = MutationCtx | QueryCtx;
type Fact = Doc<"paymentLinkFacts">;
type Link = Doc<"paymentLinks">;

/** Where to look: the table's short name and the record's id. */
export type Source = `${"booking" | "invoice" | "link" | "payment"}:${string}`;

interface Look {
  /** Nothing is wrong now, but a notice about an older refund could still change that. */
  mayReturn?: boolean;
  problems: Problem[];
}
const NOTHING: Look = { problems: [] };

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);
const amountsOf = (facts: Fact[]) => sum(facts.map(({ amountMinor }) => amountMinor ?? 0));

/** A website booking's payments that gave no booking, until all of each has gone back. */
async function lookAtBooking(ctx: Ctx, bookingId: Id<"bookings">): Promise<Look> {
  const booking = await ctx.db.get("bookings", bookingId);
  const open = booking ? openPaymentCases(booking) : [];
  if (!booking || open.length === 0) {
    return NOTHING;
  }
  const trip = await ctx.db.get("trips", booking.tripId);
  return {
    problems: open.map((entry) => ({
      amountMinor: entry.paidAmount ?? null,
      currency: entry.paidCurrency ?? entry.expectedCurrency,
      expectedMinor: entry.expectedAmount,
      id: `booking:${bookingId}:${entry.reason}:${entry.refundedAmount}:${entry.paymentId ?? entry.providerEventId}`,
      invoiceId: null,
      jobCardId: null,
      kind: CASE_KINDS[entry.reason],
      paymentId: entry.paymentId ?? null,
      refundedMinor: entry.refundedAmount,
      since: entry.detectedAt,
      subject: trip?.name ?? null,
    })),
  };
}

async function factsOfOrder(ctx: Ctx, orderId: string) {
  return await ctx.db
    .query("paymentLinkFacts")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .take(MAX_FACTS);
}

async function refundsNaming(ctx: Ctx, paymentId: string) {
  const facts = await ctx.db
    .query("paymentLinkFacts")
    .withIndex("by_paymentId", (q) => q.eq("paymentId", paymentId))
    .take(MAX_FACTS);
  return amountsOf(facts.filter(({ kind }) => kind === "refund"));
}

async function linkOfFact(ctx: Ctx, fact: Fact) {
  const linkIds = await linkIdsTouchedBy(ctx, fact);
  const links = await Promise.all(linkIds.map((linkId) => linkByLinkId(ctx, linkId)));
  return links.find((link) => link !== null) ?? null;
}

/** Money that no payment link here knows, or that is not in rupees and so is not credited. */
async function strayProblem(
  ctx: Ctx,
  { fact, link, refundedMinor }: { fact: Fact; link: Link | null; refundedMinor: number }
): Promise<Problem> {
  const invoice = link ? await ctx.db.get("invoices", link.invoiceId) : null;
  const kind = link ? "other_currency" : "unknown_payment";
  return {
    amountMinor: fact.amountMinor ?? 0,
    currency: fact.currency ?? RUPEES,
    expectedMinor: null,
    id: `payment:${fact._id}:${kind}:${refundedMinor}`,
    invoiceId: invoice?._id ?? null,
    jobCardId: link?.jobCardId ?? null,
    kind,
    paymentId: fact.paymentId ?? fact.orderId ?? null,
    refundedMinor,
    since: fact.createdAt,
    subject: invoice?.invoiceNumber ?? null,
  };
}

/** An order of which only the link's own notice came. Automatic refunds are of money it never held. */
async function lookAtBareOrder(ctx: Ctx, notice: Fact, order: Fact[]): Promise<Look> {
  if (await linkOfFact(ctx, notice)) {
    return NOTHING;
  }
  const refunds = order.filter(({ automatic, kind }) => kind === "refund" && !automatic);
  const refundedMinor = amountsOf(refunds);
  if (refundedMinor >= (notice.amountMinor ?? 0)) {
    return { mayReturn: refunds.length > 0, problems: [] };
  }
  return { problems: [await strayProblem(ctx, { fact: notice, link: null, refundedMinor })] };
}

/**
 * All payments of one Cashfree order together. A refund that names only the order comes off its
 * payments one after another, first off those that are on an invoice, as the ledger does it.
 */
async function lookAtPayment(ctx: Ctx, factId: Id<"paymentLinkFacts">): Promise<Look> {
  const fact = await ctx.db.get("paymentLinkFacts", factId);
  if (!fact) {
    return NOTHING;
  }
  const order = fact.orderId ? await factsOfOrder(ctx, fact.orderId) : [fact];
  const payments = order.filter(({ kind }) => kind === "payment");
  const [notice] = order.filter(({ kind }) => kind === "link_order");
  if (payments.length === 0) {
    return notice ? await lookAtBareOrder(ctx, notice, order) : NOTHING;
  }
  const read = await Promise.all(
    payments.map(async (payment) => {
      const link = await linkOfFact(ctx, payment);
      const named = payment.paymentId ? await refundsNaming(ctx, payment.paymentId) : 0;
      return {
        credited: link !== null && (payment.currency ?? RUPEES) === RUPEES,
        fact: payment,
        link,
        refundedMinor: Math.min(named, payment.amountMinor ?? 0),
      };
    })
  );
  const byOrder = order.filter(({ kind, paymentId }) => kind === "refund" && !paymentId);
  let left = amountsOf(byOrder);
  const inTurn = read.sort(
    (one, other) =>
      Number(other.credited) - Number(one.credited) ||
      one.fact.providerKey.localeCompare(other.fact.providerKey)
  );
  const settled = inTurn.map((entry) => {
    const taken = Math.min(left, (entry.fact.amountMinor ?? 0) - entry.refundedMinor);
    left -= taken;
    return { ...entry, refundedMinor: entry.refundedMinor + taken };
  });
  const strays = settled.filter(({ credited }) => !credited);
  return {
    mayReturn: strays.length > 0 && byOrder.length > 0,
    problems: await Promise.all(
      strays
        .filter((entry) => (entry.fact.amountMinor ?? 0) > entry.refundedMinor)
        .map((entry) => strayProblem(ctx, entry))
    ),
  };
}

/**
 * How many payments and refunds a link's money is made of. Notices are only ever added, so these
 * two numbers name one state of it. A late second notice of a known payment changes neither.
 */
async function historyOf(ctx: Ctx, links: Link[]) {
  const facts = (await Promise.all(links.map(({ linkId }) => factsOfLink(ctx, linkId)))).flat();
  const paid = facts.filter(({ currency, kind }) => kind === "payment" && currency === RUPEES);
  const paidOrders = new Set(paid.map(({ orderId }) => orderId));
  const bare = facts.filter(
    ({ kind, orderId }) => kind === "link_order" && !paidOrders.has(orderId)
  );
  const refunds = facts.filter(({ kind }) => kind === "refund");
  const latest = (some: Fact[], otherwise: number) =>
    some.reduce((last, { createdAt }) => Math.max(last, createdAt), 0) || otherwise;
  const changedAt = Math.max(...links.map(({ updatedAt }) => updatedAt));
  return {
    key: `${paid.length + bare.length}p${refunds.length}r`,
    paidAt: latest([...paid, ...bare], changedAt),
    refundedAt: latest(refunds, changedAt),
  };
}

const excessOf = ({ amountMinor, receivedMinor }: Link) => Math.max(0, receivedMinor - amountMinor);

/**
 * An invoice that shows more than it asks for, and a link that brought more than it asked for. The
 * extra on the links is left to the invoice's own row when that row already covers all of it.
 */
async function overpaid(ctx: Ctx, invoice: Doc<"invoices">): Promise<Problem[]> {
  const links = await ctx.db
    .query("paymentLinks")
    .withIndex("by_invoiceId_and_createdAt", (q) => q.eq("invoiceId", invoice._id))
    .take(MAX_LINKS);
  if (links.every((link) => link.receivedMinor === 0)) {
    return [];
  }
  const expectedMinor = Math.round(invoice.expectedAmount * 100);
  const receivedMinor = Math.round(invoice.receivedAmount * 100);
  const extraMinor = Math.max(0, receivedMinor - expectedMinor);
  const about = {
    currency: RUPEES,
    invoiceId: invoice._id,
    jobCardId: invoice.jobCardId,
    subject: invoice.invoiceNumber,
  };
  const problems: Problem[] = [];
  if (extraMinor > 0) {
    const withMoney = links.filter((link) => link.receivedMinor + link.refundedMinor > 0);
    const history = await historyOf(ctx, withMoney);
    const latest = withMoney.reduce((one, other) =>
      other.updatedAt > one.updatedAt ? other : one
    );
    problems.push({
      ...about,
      amountMinor: receivedMinor,
      expectedMinor,
      id: `invoice:${invoice._id}:overpaid:${receivedMinor}:${expectedMinor}:${history.key}`,
      kind: "invoice_overpaid",
      paymentId: latest.linkId,
      refundedMinor: sum(withMoney.map((link) => link.refundedMinor)),
      since: history.paidAt,
    });
  }
  const over = links.filter((link) => excessOf(link) > 0);
  if (sum(over.map(excessOf)) <= extraMinor) {
    return problems;
  }
  const rows = over.map(async (link): Promise<Problem> => {
    const history = await historyOf(ctx, [link]);
    return {
      ...about,
      amountMinor: link.receivedMinor,
      expectedMinor: link.amountMinor,
      id: `link:${link._id}:overpaid:${link.receivedMinor}:${history.key}`,
      kind: "link_overpaid",
      paymentId: link.linkId,
      refundedMinor: link.refundedMinor,
      since: history.paidAt,
    };
  });
  return [...problems, ...(await Promise.all(rows))];
}

async function lookAtInvoice(ctx: Ctx, invoiceId: Id<"invoices">): Promise<Look> {
  const invoice = await ctx.db.get("invoices", invoiceId);
  return invoice ? { problems: await overpaid(ctx, invoice) } : NOTHING;
}

const isPastEnd = ({ expiresAt, status }: Link, now: number) =>
  OPEN_LINK_STATUSES.some((open) => open === status) && expiresAt <= now;

async function lookAtLink(ctx: Ctx, id: Id<"paymentLinks">, now: number): Promise<Look> {
  const link = await ctx.db.get("paymentLinks", id);
  if (!link) {
    return NOTHING;
  }
  const invoice = await ctx.db.get("invoices", link.invoiceId);
  const unappliedMinor = link.unappliedRefundMinor ?? 0;
  const about = {
    currency: RUPEES,
    expectedMinor: null,
    invoiceId: invoice?._id ?? null,
    jobCardId: link.jobCardId,
    paymentId: link.linkId,
    refundedMinor: link.refundedMinor,
    subject: invoice?.invoiceNumber ?? null,
  };
  const problems = invoice ? await overpaid(ctx, invoice) : [];
  if (isPastEnd(link, now)) {
    problems.push({
      ...about,
      amountMinor: link.amountMinor,
      id: `link:${id}:not_checked`,
      kind: "link_not_checked",
      since: link.expiresAt,
    });
  }
  // Without an invoice there is nothing left to take a refund off.
  if (invoice && unappliedMinor > 0) {
    problems.push({
      ...about,
      amountMinor: unappliedMinor,
      id: `link:${id}:refund:${unappliedMinor}`,
      kind: "refund_not_applied",
      since: (await historyOf(ctx, [link])).refundedAt,
    });
  }
  if (!invoice && link.receivedMinor > 0) {
    const history = await historyOf(ctx, [link]);
    problems.push({
      ...about,
      amountMinor: link.receivedMinor,
      id: `link:${id}:gone:${link.receivedMinor}:${history.key}`,
      kind: "invoice_gone",
      since: history.paidAt,
    });
  }
  return { problems };
}

/** The record a problem's id, or a stored find, points at. The rest of an id is not read. */
function recordOf(ctx: Ctx, text: string) {
  const [name, id = ""] = text.split(":");
  switch (name) {
    case "booking":
      return { id: ctx.db.normalizeId("bookings", id), name } as const;
    case "invoice":
      return { id: ctx.db.normalizeId("invoices", id), name } as const;
    case "link":
      return { id: ctx.db.normalizeId("paymentLinks", id), name } as const;
    case "payment":
      return { id: ctx.db.normalizeId("paymentLinkFacts", id), name } as const;
    default:
      return null;
  }
}

/** Everything that is wrong at a source, also when `text` is the id of one of its problems. */
export async function lookAt(ctx: Ctx, text: string, now: number): Promise<Look> {
  const record = recordOf(ctx, text);
  if (!record?.id) {
    return NOTHING;
  }
  switch (record.name) {
    case "booking":
      return await lookAtBooking(ctx, record.id);
    case "invoice":
      return await lookAtInvoice(ctx, record.id);
    case "link":
      return await lookAtLink(ctx, record.id, now);
    case "payment":
      return await lookAtPayment(ctx, record.id);
    default:
      return record satisfies never;
  }
}
