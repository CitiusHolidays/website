import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { openPaymentCases, type PAYMENT_CASE_REASONS } from "../lib/bookingPaymentHold";
import { OPEN_LINK_STATUSES } from "./lib/paymentLinkMoney";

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
/** An order with more waits for its turn, like an invoice. */
const LIGHT_ORDER = 6;
/** Notices that the links of one invoice are worked out from, all together. */
const MAX_INVOICE_NOTICES = 400;
/**
 * One read may touch 32,000 records and ask 4,096 times. With the limits above, one invoice or one
 * order takes at most about 21,000 and 1,000. So none is begun once this much has been used.
 */
/** Records looked at side by side. */
const AT_ONCE = 20;
const ROOM = { asked: 1500, documents: 5000 };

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
  v.literal("not_readable"),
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
  const kind = link ? "other_currency" : "unknown_payment";
  return {
    amountMinor: fact.amountMinor ?? 0,
    currency: fact.currency ?? RUPEES,
    expectedMinor: null,
    // Once the link's own notice is there too, the ledger has added the bare number to the invoice.
    id: `payment:${fact._id}:${kind}:${refundedMinor}${link && orderIsNamed ? ":named" : ""}`,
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
  const read = await Promise.all(
    payments.map(async (payment) => {
      const same = payment.paymentId ? await allBy(ctx, "paymentId", [payment.paymentId]) : [];
      const elsewhere = present(same.map(({ orderId }) => orderId)).filter(
        (orderId) => orderId !== payment.orderId
      );
      const others = await allBy(ctx, "orderId", elsewhere);
      const link = await ourLink(
        ctx,
        present([payment.linkId, ...ownLinks, ...others.map(({ linkId }) => linkId)])
      );
      const named = amountsOf(same.filter(({ kind }) => kind === "refund"));
      return {
        credited: link !== null && (payment.currency ?? RUPEES) === RUPEES,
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
  const paid = own.filter(({ currency, kind }) => kind === "payment" && currency === RUPEES);
  const paidOrders = new Set(paid.map(({ orderId }) => orderId));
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

const idsIn = (facts: Fact[], field: "orderId" | "paymentId") =>
  present(facts.map((fact) => fact[field]));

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
    const byLink = links.map(({ linkId }, index) => {
      const orders = new Set(idsIn(naming[index], "orderId"));
      const onOrders = ofOrders.filter(({ orderId }) => orderId && orders.has(orderId));
      const payments = new Set(idsIn(onOrders, "paymentId"));
      const same = ofPayments.filter(({ paymentId }) => paymentId && payments.has(paymentId));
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

/** Runs what reads many records, one at a time and only while there is room for it. */
type Heavy = <Result>(work: () => Promise<Result>) => Promise<Result>;

/**
 * An invoice that shows more than it asks for, and a link that brought more than it asked for. The
 * extra on the links is left to the invoice's own row when that row already covers all of it.
 */
async function overpaid(ctx: Ctx, heavy: Heavy, invoice: Doc<"invoices">): Promise<Problem[]> {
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
  const facts = await heavy(() => noticesOf(ctx, withMoney));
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

const isPastEnd = ({ expiresAt, status }: Link, now: number) =>
  OPEN_LINK_STATUSES.some((open) => open === status) && expiresAt <= now;

/** What is wrong with a link apart from its invoice's money. */
async function lookAtLinkAlone(
  ctx: Ctx,
  heavy: Heavy,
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
  const history = async () => historyOf([link], await heavy(() => noticesOf(ctx, [link])));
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
    default:
      return null;
  }
}

/** Not wrong in itself: there is no room left to look at it in this read, so the next one does. */
class NoRoom extends Error {}

/** A record that cannot be worked out is on the page as that, and never keeps the others off it. */
const notReadable = (source: string): Look => {
  const [name, id] = source.split(":");
  const record = `${name}:${id}`;
  return {
    // SAFETY: a source, or the id of a problem at one, starts with the source.
    at: [record as Source],
    problems: [
      {
        amountMinor: null,
        currency: RUPEES,
        expectedMinor: null,
        id: `${record}:not_readable`,
        invoiceId: null,
        jobCardId: null,
        kind: "not_readable",
        paymentId: null,
        refundedMinor: 0,
        since: 0,
        subject: null,
      },
    ],
  };
};

/** Runs work one after another, and keeps the answer for each key, so nothing is worked out twice. */
function onceEach<Answer>() {
  const answers = new Map<string, Promise<Answer>>();
  return (key: string, work: () => Promise<Answer>) => {
    const known = answers.get(key) ?? work();
    answers.set(key, known);
    return known;
  };
}

/**
 * Looks at sources for one read or one step of the job. An invoice or order that many of them lead
 * to is worked out once. The answer is null when there was no room left for that one.
 */
export function startLooking(ctx: Ctx, now: number) {
  const invoiceOnce = onceEach<Problem[]>();
  const orderOnce = onceEach<Look>();
  let before: Promise<unknown> = Promise.resolve();
  const heavy: Heavy = (work) => {
    const mine = before.then(async () => {
      if (await isFull(ctx)) {
        throw new NoRoom();
      }
      return await work();
    });
    before = mine.catch(() => undefined);
    return mine;
  };
  const invoiceProblems = (invoice: Doc<"invoices">) =>
    invoiceOnce(invoice._id, () => overpaid(ctx, heavy, invoice));

  const lookAtInvoice = async (id: Id<"invoices">): Promise<Look> => {
    const invoice = await ctx.db.get("invoices", id);
    const problems = invoice ? await invoiceProblems(invoice) : [];
    return { at: problems.length > 0 ? [`invoice:${id}`] : [], problems };
  };
  const lookAtLink = async (id: Id<"paymentLinks">): Promise<Look> => {
    const link = await ctx.db.get("paymentLinks", id);
    if (!link) {
      return NOTHING;
    }
    const invoice = await ctx.db.get("invoices", link.invoiceId);
    const alone = await lookAtLinkAlone(ctx, heavy, { invoice, link, now });
    const shared = invoice ? await invoiceProblems(invoice) : [];
    return {
      at: [
        ...(alone.length > 0 ? ([`link:${id}`] as const) : []),
        ...(shared.length > 0 ? ([`invoice:${link.invoiceId}`] as const) : []),
      ],
      problems: [...alone, ...shared],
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
      if (order.length > MAX_ORDER_NOTICES) {
        throw new TooManyNotices(`More than ${MAX_ORDER_NOTICES} notices about one order`);
      }
      return order.length > LIGHT_ORDER
        ? await heavy(() => lookAtOrder(ctx, order))
        : await lookAtOrder(ctx, order);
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
      default:
        return record satisfies never;
    }
  };
  /** Everything wrong at a source, also when it is given as the id of one of its problems. */
  return async (source: string): Promise<Look | null> => {
    try {
      return await lookAt(source);
    } catch (error) {
      if (error instanceof NoRoom) {
        return null;
      }
      console.error(`Payment review cannot work out ${source}`, error);
      return notReadable(source);
    }
  };
}

/**
 * Looks at records in their order, some at a time, and stops when the read is full. `done` counts
 * those that were looked at, so the next read starts with the first one that was not.
 */
export async function lookInOrder(
  ctx: Ctx,
  look: ReturnType<typeof startLooking>,
  sources: Source[]
) {
  const looks: Look[] = [];
  while (looks.length < sources.length) {
    const some = sources.slice(looks.length, looks.length + AT_ONCE);
    // biome-ignore lint/performance/noAwaitInLoops: the next ones are read only when there is room left.
    const answers = await Promise.all(some.map(look));
    const missing = answers.indexOf(null);
    looks.push(
      ...answers.filter((answer) => answer !== null).slice(0, missing < 0 ? undefined : missing)
    );
    if (missing >= 0 || (await isFull(ctx))) {
      return { full: true, looks };
    }
  }
  return { full: false, looks };
}

/** Whether this read has used so much that the next record has to wait for another. */
async function isFull(ctx: Ctx) {
  const { databaseQueries, documentsRead } = await ctx.meta.getTransactionMetrics();
  return documentsRead.used > ROOM.documents || databaseQueries.used > ROOM.asked;
}
