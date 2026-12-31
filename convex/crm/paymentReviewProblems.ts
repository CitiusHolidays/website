import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  carriesPayment,
  openPaymentCases,
  type PAYMENT_CASE_REASONS,
  refundsIn,
} from "../lib/bookingPaymentHold";
import { findBookingByOrderId } from "../lib/bookingProviderIds";
import { inLinkCurrency, OPEN_LINK_STATUSES } from "./lib/paymentLinkMoney";

/**
 * What is wrong with one booking, payment, invoice or link right now, worked out from the live
 * records (docs/PAYMENT_REVIEW.md). It only reads.
 */

const RUPEES = "INR";
/** More than an invoice may have (crm/paymentLinks). */
const MAX_LINKS = 101;
/** Notices that one order, or one payment, is worked out from. Real ones have two or three. */
const MAX_NOTICES = 20;
const MAX_ORDER_NOTICES = 100;
/** Orders, and payments, that the links of one invoice are worked out from, all together. */
const MAX_INVOICE_NOTICES = 400;
/**
 * One read may touch 32,000 records and ask 4,096 times. With the limits above the heaviest record
 * takes about 20,000 and 1,000 by itself. So the first of a read always fits, and another one is
 * begun only while less than this has been used.
 */
const ROOM = { asked: 1500, documents: 5000 };

export const kindValidator = v.union(
  v.literal("booking_amount"),
  v.literal("booking_no_seat"),
  v.literal("booking_not_saved"),
  v.literal("booking_part_refunded"),
  v.literal("booking_paid_twice"),
  v.literal("booking_refunded"),
  v.literal("booking_trip_missing"),
  v.literal("booking_without_payment"),
  v.literal("invoice_gone"),
  v.literal("invoice_overpaid"),
  v.literal("link_not_checked"),
  v.literal("link_overpaid"),
  v.literal("not_readable"),
  v.literal("other_currency"),
  v.literal("other_currency_added"),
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
  /** Cashfree's order, where the payment's own id does not lead to anything here. */
  orderId: v.optional(v.string()),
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
export type Source = `${"booking" | "invoice" | "link" | "payment" | "unbooked"}:${string}`;

export interface Look {
  /** Where to look again: the invoice, once, when many of its links lead to it. */
  at: Source[];
  problems: Problem[];
}
const NOTHING: Look = { at: [], problems: [] };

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
    at: [`booking:${bookingId}`],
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

/**
 * A payment for a website order that no booking carries. A booking with the same order is not enough:
 * one that was saved after the notice does not have the money. It is settled when a booking was paid
 * with it or holds it as a case, whose own row then says so, or when all of it has gone back.
 */
async function lookAtUnbooked(ctx: Ctx, id: Id<"unbookedPayments">): Promise<Look> {
  const payment = await ctx.db.get("unbookedPayments", id);
  if (!payment) {
    return NOTHING;
  }
  const { amountMinor = null, currency, orderId, paidAt, paymentId } = payment;
  const events = await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_paymentId", (q) => q.eq("paymentId", paymentId))
    .take(MAX_NOTICES + 1);
  const at: Source = `unbooked:${id}`;
  if (events.length > MAX_NOTICES) {
    return notReadable(at, { orderId, paymentId, since: paidAt });
  }
  const { refundAmount } = refundsIn(events);
  const booking = await findBookingByOrderId(ctx, orderId);
  const isBack = amountMinor !== null && refundAmount >= amountMinor;
  if (isBack || (booking && carriesPayment(booking, paymentId))) {
    return NOTHING;
  }
  const trip = booking ? await ctx.db.get("trips", booking.tripId) : null;
  const kind = booking ? "booking_without_payment" : "booking_not_saved";
  return {
    at: [at],
    problems: [
      {
        amountMinor,
        currency,
        expectedMinor: booking?.totalAmount ?? null,
        id: `${at}:${kind}:${refundAmount}`,
        invoiceId: null,
        jobCardId: null,
        kind,
        orderId,
        paymentId,
        refundedMinor: refundAmount,
        since: paidAt,
        subject: trip?.name ?? null,
      },
    ],
  };
}

async function factsBy(
  ctx: Ctx,
  field: "linkId" | "orderId" | "paymentId",
  value: string,
  limit: number
) {
  const facts = ctx.db.query("paymentLinkFacts");
  switch (field) {
    case "linkId":
      return await facts.withIndex("by_linkId", (q) => q.eq("linkId", value)).take(limit);
    case "orderId":
      return await facts.withIndex("by_orderId", (q) => q.eq("orderId", value)).take(limit);
    case "paymentId":
      return await facts.withIndex("by_paymentId", (q) => q.eq("paymentId", value)).take(limit);
    default:
      return field satisfies never;
  }
}

const present = (values: (string | undefined)[]) => [
  ...new Set(values.filter((value) => value !== undefined)),
];

const idsIn = (facts: Fact[], field: "orderId" | "paymentId") =>
  present(facts.map((fact) => fact[field]));

function grouped(facts: Fact[], field: "orderId" | "paymentId") {
  const groups = new Map<string, Fact[]>();
  for (const fact of facts) {
    const id = fact[field] ?? "";
    const group = groups.get(id) ?? [];
    group.push(fact);
    groups.set(id, group);
  }
  return groups;
}

class TooManyNotices extends Error {}

/** Every notice about each of these, or a refusal: part of them would give a wrong amount. */
async function allBy(ctx: Ctx, field: "orderId" | "paymentId", values: string[]) {
  const facts = await Promise.all(
    values.map((value) => factsBy(ctx, field, value, MAX_NOTICES + 1))
  );
  if (facts.some(({ length }) => length > MAX_NOTICES)) {
    throw new TooManyNotices(`More than ${MAX_NOTICES} notices about one ${field}`);
  }
  return facts.flat();
}

/** The first link of ours among these ids. */
async function ourLink(ctx: Ctx, linkIds: string[]) {
  const links = await Promise.all(
    linkIds.map((linkId) =>
      ctx.db
        .query("paymentLinks")
        .withIndex("by_linkId", (q) => q.eq("linkId", linkId))
        .first()
    )
  );
  return links.find((link) => link !== null) ?? null;
}

/** Money that no payment link here knows, or that is not in rupees and so is not credited. */
async function strayProblem(
  ctx: Ctx,
  {
    fact,
    link,
    orderIsNamed = false,
    refundedMinor,
  }: { fact: Fact; link: Link | null; orderIsNamed?: boolean; refundedMinor: number }
): Promise<Problem> {
  const invoice = link ? await ctx.db.get("invoices", link.invoiceId) : null;
  // From before the ledger knew better: the bare number of the link's own notice is on the invoice.
  // Any later notice about the payment puts that right, and the link then says what it was paid in.
  const added =
    link !== null &&
    orderIsNamed &&
    !link.paidInOtherCurrency &&
    link.receivedMinor + link.refundedMinor > 0;
  const ours = added ? "other_currency_added" : "other_currency";
  const kind = link ? ours : "unknown_payment";
  return {
    amountMinor: fact.amountMinor ?? 0,
    currency: fact.currency ?? RUPEES,
    expectedMinor: null,
    // Marks made before this kind had a name of its own still hold for it.
    id: `payment:${fact._id}:${link ? "other_currency" : kind}:${refundedMinor}${added ? ":named" : ""}`,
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
  if (await ourLink(ctx, present(order.map(({ linkId }) => linkId)))) {
    return NOTHING;
  }
  const at: Source[] = [`payment:${notice._id}`];
  const refunds = order.filter(({ automatic, kind }) => kind === "refund" && !automatic);
  const refundedMinor = amountsOf(refunds);
  if (refundedMinor >= (notice.amountMinor ?? 0)) {
    return { at: refunds.length > 0 ? at : [], problems: [] };
  }
  return { at, problems: [await strayProblem(ctx, { fact: notice, link: null, refundedMinor })] };
}

/**
 * All payments of one Cashfree order together. A refund that names only the order comes off its
 * payments one after another, first off those that are on an invoice, as the ledger does it.
 */
async function lookAtOrder(ctx: Ctx, order: Fact[]): Promise<Look> {
  const payments = order.filter(({ kind }) => kind === "payment");
  const [notice] = order.filter(({ kind }) => kind === "link_order");
  if (payments.length === 0) {
    return notice ? await lookAtBareOrder(ctx, notice, order) : NOTHING;
  }
  const ownLinks = order.map(({ linkId }) => linkId);
  const byPayment = grouped(
    await allBy(ctx, "paymentId", idsIn(payments, "paymentId")),
    "paymentId"
  );
  const sameAs = ({ paymentId = "" }: Fact) => byPayment.get(paymentId) ?? [];
  const elsewhere = idsIn(payments.flatMap(sameAs), "orderId").filter(
    (orderId) => orderId !== payments[0].orderId
  );
  if (elsewhere.length > MAX_ORDER_NOTICES) {
    throw new TooManyNotices(`More than ${MAX_ORDER_NOTICES} orders behind one`);
  }
  const others = grouped(await allBy(ctx, "orderId", elsewhere), "orderId");
  const read = await Promise.all(
    payments.map(async (payment) => {
      const same = sameAs(payment);
      const onOthers = idsIn(same, "orderId").flatMap((orderId) => others.get(orderId) ?? []);
      const link = await ourLink(
        ctx,
        present([payment.linkId, ...ownLinks, ...onOthers.map(({ linkId }) => linkId)])
      );
      const named = amountsOf(same.filter(({ kind }) => kind === "refund"));
      return {
        credited: link !== null && (payment.currency === undefined || inLinkCurrency(payment)),
        fact: payment,
        link,
        orderIsNamed: notice !== undefined,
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
  const open = strays.filter((entry) => (entry.fact.amountMinor ?? 0) > entry.refundedMinor);
  // Without a problem now, a later notice about an older refund could still change that.
  const again = open.length > 0 || (strays.length > 0 && byOrder.length > 0);
  return {
    at: again ? [`payment:${payments[0]._id}`] : [],
    problems: await Promise.all(open.map((entry) => strayProblem(ctx, entry))),
  };
}

/**
 * How many payments and refunds the money of some links is made of. Notices are only ever added, so
 * these two numbers name one state of it. A late second notice of a known payment changes neither.
 */
function historyOf(links: Link[], facts: ReadonlyMap<string, readonly Fact[]> | null) {
  const changedAt = Math.max(...links.map(({ updatedAt }) => updatedAt));
  if (!facts) {
    // Too many to count. A link gets a new time whenever its money changes, so that names it too.
    return { key: `at${changedAt}`, paidAt: changedAt, refundedAt: changedAt };
  }
  const own = links.flatMap(({ linkId }) => facts.get(linkId) ?? []);
  const paid = own.filter((fact) => fact.kind === "payment" && inLinkCurrency(fact));
  // As in the ledger: a payment in any currency replaces the figure of the link's own notice.
  const paidOrders = new Set(
    own.filter(({ kind }) => kind === "payment").map(({ orderId }) => orderId)
  );
  const bare = own.filter(({ kind, orderId }) => kind === "link_order" && !paidOrders.has(orderId));
  const refunds = own.filter(({ kind }) => kind === "refund");
  const latest = (some: Fact[]) =>
    some.reduce((last, { createdAt }) => Math.max(last, createdAt), 0) || changedAt;
  return {
    key: `${paid.length + bare.length}p${refunds.length}r`,
    paidAt: latest([...paid, ...bare]),
    refundedAt: latest(refunds),
  };
}

/** The notices behind each link, or null when there are too many to read in one go. */
async function noticesOf(ctx: Ctx, links: Link[]) {
  const naming = await Promise.all(
    links.map(({ linkId }) => factsBy(ctx, "linkId", linkId, MAX_NOTICES * 2 + 1))
  );
  const orderIds = idsIn(naming.flat(), "orderId");
  if (
    naming.some(({ length }) => length > MAX_NOTICES * 2) ||
    orderIds.length > MAX_INVOICE_NOTICES
  ) {
    return null;
  }
  try {
    const ofOrders = await allBy(ctx, "orderId", orderIds);
    const paymentIds = idsIn(ofOrders, "paymentId");
    if (paymentIds.length > MAX_INVOICE_NOTICES) {
      return null;
    }
    const ofPayments = await allBy(ctx, "paymentId", paymentIds);
    const byOrder = grouped(ofOrders, "orderId");
    const byPayment = grouped(ofPayments, "paymentId");
    const byLink = links.map(({ linkId }, index) => {
      const onOrders = idsIn(naming[index], "orderId").flatMap((id) => byOrder.get(id) ?? []);
      const same = idsIn(onOrders, "paymentId").flatMap((id) => byPayment.get(id) ?? []);
      const own = new Map([...onOrders, ...same].map((fact) => [fact._id, fact]));
      return [linkId, Array.from(own.values())] as const;
    });
    return new Map(byLink);
  } catch (error) {
    if (error instanceof TooManyNotices) {
      return null;
    }
    throw error;
  }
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
  const expectedMinor = Math.round(invoice.expectedAmount * 100);
  const receivedMinor = Math.round(invoice.receivedAmount * 100);
  const hasMoney = links.some((link) => link.receivedMinor > 0);
  const extraMinor = hasMoney ? Math.max(0, receivedMinor - expectedMinor) : 0;
  const over = links.filter((link) => excessOf(link) > 0);
  const overShown = sum(over.map(excessOf)) > extraMinor ? over : [];
  if (extraMinor === 0 && overShown.length === 0) {
    return [];
  }
  const withMoney = links.filter((link) => link.receivedMinor + link.refundedMinor > 0);
  const facts = await noticesOf(ctx, withMoney);
  const about = {
    currency: RUPEES,
    invoiceId: invoice._id,
    jobCardId: invoice.jobCardId,
    subject: invoice.invoiceNumber,
  };
  const problems = overShown.map((link): Problem => {
    const history = historyOf([link], facts);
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
  if (extraMinor > 0) {
    const history = historyOf(withMoney, facts);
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
  return problems;
}

/** One paid in another currency can bring in no more, and has a row of its own. */
const isPastEnd = ({ expiresAt, paidInOtherCurrency, status }: Link, now: number) =>
  OPEN_LINK_STATUSES.some((open) => open === status) && expiresAt <= now && !paidInOtherCurrency;

/** What is wrong with a link apart from its invoice's money. */
async function lookAtLinkAlone(
  ctx: Ctx,
  { invoice, link, now }: { invoice: Doc<"invoices"> | null; link: Link; now: number }
) {
  const about = {
    currency: RUPEES,
    expectedMinor: null,
    invoiceId: invoice?._id ?? null,
    jobCardId: link.jobCardId,
    paymentId: link.linkId,
    refundedMinor: link.refundedMinor,
    subject: invoice?.invoiceNumber ?? null,
  };
  const history = async () => historyOf([link], await noticesOf(ctx, [link]));
  const unappliedMinor = link.unappliedRefundMinor ?? 0;
  const problems: Problem[] = [];
  if (isPastEnd(link, now)) {
    problems.push({
      ...about,
      amountMinor: link.amountMinor,
      id: `link:${link._id}:not_checked`,
      kind: "link_not_checked",
      since: link.expiresAt,
    });
  }
  // Without an invoice there is nothing left to take a refund off.
  if (invoice && unappliedMinor > 0) {
    problems.push({
      ...about,
      amountMinor: unappliedMinor,
      id: `link:${link._id}:refund:${unappliedMinor}`,
      kind: "refund_not_applied",
      since: (await history()).refundedAt,
    });
  }
  if (!invoice && link.receivedMinor > 0) {
    const { key, paidAt } = await history();
    problems.push({
      ...about,
      amountMinor: link.receivedMinor,
      id: `link:${link._id}:gone:${link.receivedMinor}:${key}`,
      kind: "invoice_gone",
      since: paidAt,
    });
  }
  return problems;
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
    case "unbooked":
      return { id: ctx.db.normalizeId("unbookedPayments", id), name } as const;
    default:
      return null;
  }
}

/**
 * A record that cannot be worked out is on the page as that, and never keeps the others off it.
 * `known` is what can still be said about it, so that somebody can look it up.
 */
const notReadable = (at: Source, known: Partial<Problem> = {}): Look => ({
  at: [at],
  problems: [
    {
      amountMinor: null,
      currency: RUPEES,
      expectedMinor: null,
      id: `${at}:not_readable`,
      invoiceId: null,
      jobCardId: null,
      kind: "not_readable",
      paymentId: null,
      refundedMinor: 0,
      since: 0,
      subject: null,
      ...known,
    },
  ],
});

/** Works something out, or says that it cannot be, and writes the reason to the server log. */
async function orNotReadable(work: () => Promise<Look>, at: Source, known?: Partial<Problem>) {
  try {
    return await work();
  } catch (error) {
    console.error(`Payment review cannot work out ${at}`, error);
    return notReadable(at, known);
  }
}

/** Keeps the answer for each key, so an invoice that many links lead to is worked out once. */
function onceEach() {
  const answers = new Map<string, Look>();
  return async (key: string, work: () => Promise<Look>) => {
    const answer = answers.get(key) ?? (await work());
    answers.set(key, answer);
    return answer;
  };
}

/** Looks at one record after another, for one read or one step of the job. */
export function startLooking(ctx: Ctx, now: number) {
  const invoiceOnce = onceEach();
  const orderOnce = onceEach();

  const lookAtMoney = (invoice: Doc<"invoices">) => {
    const at: Source = `invoice:${invoice._id}`;
    const work = async () => {
      const problems = await overpaid(ctx, invoice);
      return { at: problems.length > 0 ? [at] : [], problems };
    };
    const { _id: invoiceId, invoiceNumber: subject, jobCardId } = invoice;
    return invoiceOnce(at, () => orNotReadable(work, at, { invoiceId, jobCardId, subject }));
  };
  const lookAtInvoice = async (id: Id<"invoices">) => {
    const invoice = await ctx.db.get("invoices", id);
    return invoice ? await lookAtMoney(invoice) : NOTHING;
  };
  const lookAtLink = async (id: Id<"paymentLinks">): Promise<Look> => {
    const link = await ctx.db.get("paymentLinks", id);
    if (!link) {
      return NOTHING;
    }
    const invoice = await ctx.db.get("invoices", link.invoiceId);
    const alone = await lookAtLinkAlone(ctx, { invoice, link, now });
    const shared = invoice ? await lookAtMoney(invoice) : NOTHING;
    return {
      at: [...(alone.length > 0 ? ([`link:${id}`] as const) : []), ...shared.at],
      problems: [...alone, ...shared.problems],
    };
  };
  const lookAtPayment = async (id: Id<"paymentLinkFacts">): Promise<Look> => {
    const fact = await ctx.db.get("paymentLinkFacts", id);
    const orderId = fact?.orderId;
    if (!(fact && orderId)) {
      return fact ? await lookAtOrder(ctx, [fact]) : NOTHING;
    }
    return await orderOnce(orderId, async () => {
      const order = await factsBy(ctx, "orderId", orderId, MAX_ORDER_NOTICES + 1);
      const work = async () => {
        if (order.length > MAX_ORDER_NOTICES) {
          throw new TooManyNotices(`More than ${MAX_ORDER_NOTICES} notices about one order`);
        }
        return await lookAtOrder(ctx, order);
      };
      // Its first notice names the order, so many payments on it make one row.
      const [{ _id, createdAt }] = order;
      return await orNotReadable(work, `payment:${_id}`, { paymentId: orderId, since: createdAt });
    });
  };
  const lookAt = async (source: string): Promise<Look> => {
    const record = recordOf(ctx, source);
    if (!record?.id) {
      return NOTHING;
    }
    switch (record.name) {
      case "booking":
        return await lookAtBooking(ctx, record.id);
      case "invoice":
        return await lookAtInvoice(record.id);
      case "link":
        return await lookAtLink(record.id);
      case "payment":
        return await lookAtPayment(record.id);
      case "unbooked":
        return await lookAtUnbooked(ctx, record.id);
      default:
        return record satisfies never;
    }
  };
  /** Everything wrong at a source, also when it is given as the id of one of its problems. */
  return (source: string) => {
    const [name, id] = source.split(":");
    // SAFETY: a source, or the id of a problem at one, starts with the source.
    return orNotReadable(() => lookAt(source), `${name}:${id}` as Source);
  };
}

/**
 * Looks at records one after another, in their order. Each one that is begun is finished, so at
 * least the first always is, and what comes next starts after it. `full` says that little room is
 * left in this read.
 */
export async function lookInOrder(
  ctx: Ctx,
  look: ReturnType<typeof startLooking>,
  sources: Source[]
) {
  const looks: Look[] = [];
  for (const source of sources) {
    // biome-ignore lint/performance/noAwaitInLoops: the next record is begun only when there is room left.
    looks.push(await look(source));
    if (await isFull(ctx)) {
      return { full: true, looks };
    }
  }
  return { full: false, looks };
}

async function isFull(ctx: Ctx) {
  const { databaseQueries, documentsRead } = await ctx.meta.getTransactionMetrics();
  return documentsRead.used > ROOM.documents || databaseQueries.used > ROOM.asked;
}
