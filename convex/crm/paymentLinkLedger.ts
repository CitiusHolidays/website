import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { applyPaymentLinkMoney } from "./invoiceCommands";
import {
  inLinkCurrency,
  netPaymentLink,
  nextLinkStatus,
  type PaymentLinkMoneyFact,
  statusWithoutMoney,
} from "./lib/paymentLinkMoney";

type Fact = Doc<"paymentLinkFacts">;

/** A link has one order, or a few when Cashfree let it be paid twice. This is far above that. */
const MAX_FACTS_READ = 500;

function allOf(facts: Fact[]) {
  if (facts.length > MAX_FACTS_READ) {
    // Refused, so Cashfree sends it again and the server log shows it: part of the facts would
    // give a wrong amount.
    throw new Error("Too many Cashfree records for one payment link");
  }
  return facts;
}

async function factsBy(ctx: QueryCtx, field: "linkId" | "orderId" | "paymentId", value: string) {
  const facts = ctx.db.query("paymentLinkFacts");
  switch (field) {
    case "linkId":
      return allOf(
        await facts.withIndex("by_linkId", (q) => q.eq("linkId", value)).take(MAX_FACTS_READ + 1)
      );
    case "orderId":
      return allOf(
        await facts.withIndex("by_orderId", (q) => q.eq("orderId", value)).take(MAX_FACTS_READ + 1)
      );
    case "paymentId":
      return allOf(
        await facts
          .withIndex("by_paymentId", (q) => q.eq("paymentId", value))
          .take(MAX_FACTS_READ + 1)
      );
    default:
      return field satisfies never;
  }
}

const present = (values: (string | undefined)[]) => [
  ...new Set(values.filter((value) => value !== undefined)),
];

/** Our ids of the links whose money a fact can move. */
export async function linkIdsTouchedBy(ctx: QueryCtx, fact: Fact) {
  const samePayment = fact.paymentId ? await factsBy(ctx, "paymentId", fact.paymentId) : [];
  const orderIds = present([fact.orderId, ...samePayment.map((other) => other.orderId)]);
  const orders = await Promise.all(orderIds.map((orderId) => factsBy(ctx, "orderId", orderId)));
  return present([fact.linkId, ...orders.flat().map((other) => other.linkId)]);
}

export async function linkByLinkId(ctx: QueryCtx, linkId: string) {
  return await ctx.db
    .query("paymentLinks")
    .withIndex("by_linkId", (q) => q.eq("linkId", linkId))
    .unique();
}

/**
 * The one link an order belongs to, by our link id, or undefined while no fact names it. When
 * Cashfree names two, one of ours comes before one we never made.
 */
async function orderOwner(ctx: QueryCtx, orderFacts: Fact[]) {
  const named = present(orderFacts.map((fact) => fact.linkId)).sort();
  if (named.length < 2) {
    return named[0];
  }
  const links = await Promise.all(named.map((linkId) => linkByLinkId(ctx, linkId)));
  return links.find((link) => link !== null)?.linkId ?? named[0];
}

/** Two links for one order should never happen, so it is reported. Provider and link ids only. */
export async function reportSharedOrder(ctx: QueryCtx, { orderId }: Fact) {
  const named = orderId
    ? present((await factsBy(ctx, "orderId", orderId)).map((fact) => fact.linkId)).sort()
    : [];
  if (named.length > 1) {
    console.error(`Cashfree named ${named.length} payment links for order ${orderId}: ${named}`);
  }
}

/** Every stored fact about one link, each once. */
export async function factsOfLink(ctx: QueryCtx, linkId: string) {
  const naming = await factsBy(ctx, "linkId", linkId);
  const orders = await Promise.all(
    present(naming.map((fact) => fact.orderId)).map(async (orderId) => {
      const orderFacts = await factsBy(ctx, "orderId", orderId);
      return (await orderOwner(ctx, orderFacts)) === linkId ? orderFacts : [];
    })
  );
  const ofOrders = orders.flat();
  const payments = present(
    ofOrders.map((fact) => (fact.kind === "payment" ? fact.paymentId : undefined))
  );
  const samePayments = await Promise.all(
    payments.map((paymentId) => factsBy(ctx, "paymentId", paymentId))
  );
  const facts = [
    ...naming.filter((fact) => fact.kind === "link_status"),
    ...ofOrders,
    ...samePayments.flat(),
  ];
  return [...new Map(facts.map((fact) => [fact._id, fact])).values()];
}

function moneyFact(fact: Fact): PaymentLinkMoneyFact[] {
  const { amountMinor, orderId, paymentId } = fact;
  if (amountMinor === undefined) {
    return [];
  }
  if (fact.kind === "refund") {
    return [
      { amountMinor, automatic: fact.automatic === true, kind: "refund", orderId, paymentId },
    ];
  }
  if (!orderId) {
    return [];
  }
  if (fact.kind === "link_order") {
    return [{ amountMinor, kind: "link_order", orderId }];
  }
  return fact.kind === "payment" && paymentId
    ? [{ amountMinor, currency: fact.currency ?? "", kind: "payment", orderId, paymentId }]
    : [];
}

const isSame = (one: Doc<"paymentLinks">["paidInOtherCurrency"], other: typeof one) =>
  one?.amountMinor === other?.amountMinor &&
  one?.currency === other?.currency &&
  one?.leftMinor === other?.leftMinor;

const isForeign = (fact: Fact) => fact.kind === "payment" && !inLinkCurrency(fact);

/** A notice as it was kept: new, or one that came again, which can still add an id it had left out. */
export interface KeptNotice {
  changed: boolean;
  fact: Fact;
  isNew: boolean;
}

/** Whether a notice is about an order or payment that was paid in another currency. */
function concernsForeign(facts: Fact[], { orderId, paymentId }: Fact) {
  return facts
    .filter(isForeign)
    .some(
      (payment) =>
        (orderId !== undefined && payment.orderId === orderId) ||
        (paymentId !== undefined && payment.paymentId === paymentId)
    );
}

/** As the code before counted: a payment in another currency was dropped, and the bare number stood. */
const countedBefore = (facts: Fact[]) =>
  netPaymentLink(facts.filter((fact) => !isForeign(fact)).flatMap(moneyFact));

/**
 * The money of a link. One that the code before counted as rupees keeps that wrong amount, because
 * staff may have put the invoice right by hand. It comes off with the first new notice about any
 * payment on the link in another currency: that payment itself, its order or its refund. A notice
 * that comes again does not take it off, and neither does one about rupees.
 *
 * Only a link that already had the wrong amount keeps it. So nothing here ever adds one, also not
 * when a notice that comes again names the link for the first time.
 */
function moneyOf(link: Doc<"paymentLinks">, facts: Fact[], { changed, fact, isNew }: KeptNotice) {
  const money = netPaymentLink(facts.flatMap(moneyFact));
  const isAboutForeign = concernsForeign(facts, fact);
  if (link.paidInOtherCurrency || !money.other || (isNew && isAboutForeign)) {
    return money;
  }
  const asCounted = countedBefore(facts);
  if (asCounted.paidMinor <= money.paidMinor) {
    return money;
  }
  // What the link was worked out from last: these facts, or for news in rupees those without it.
  const earlier = [facts];
  if (changed && !isAboutForeign) {
    earlier.push(
      facts.filter(({ _id }) => _id !== fact._id),
      facts.filter(({ orderId }) => orderId !== fact.orderId)
    );
  }
  const hadMinor = link.receivedMinor + link.refundedMinor;
  return earlier.some((known) => countedBefore(known).paidMinor === hadMinor) ? asCounted : money;
}

/**
 * Works the link's money out again from every fact and moves its invoice by the difference, in
 * this transaction. Running it twice changes nothing the second time. Returns whether it changed
 * anything. `kept` is the notice that this follows from.
 */
export async function settleLink(ctx: MutationCtx, link: Doc<"paymentLinks">, kept: KeptNotice) {
  const facts = await factsOfLink(ctx, link.linkId);
  const money = moneyOf(link, facts, kept);
  const refundedMinor = money.paidMinor - money.receivedMinor;
  const known = statusWithoutMoney(
    link,
    facts.flatMap((fact) => (fact.linkStatus ? [fact.linkStatus] : []))
  );
  const status = nextLinkStatus(known, [], money);
  const statusBeforeMoney = status === known ? undefined : known;
  if (
    status === link.status &&
    isSame(money.other, link.paidInOtherCurrency) &&
    money.receivedMinor === link.receivedMinor &&
    refundedMinor === link.refundedMinor
  ) {
    return false;
  }
  const deltaMinor = money.receivedMinor - link.receivedMinor;
  // What the link's own notice had put on the invoice was another currency's number, not a refund.
  const wasOtherCurrency =
    (money.other?.amountMinor ?? 0) > (link.paidInOtherCurrency?.amountMinor ?? 0) &&
    money.paidMinor < link.receivedMinor + link.refundedMinor;
  const unappliedMinor =
    deltaMinor === 0
      ? 0
      : await applyPaymentLinkMoney(ctx, {
          deltaMinor,
          invoiceId: link.invoiceId,
          linkId: link.linkId,
          wasOtherCurrency,
        });
  await ctx.db.patch("paymentLinks", link._id, {
    paidInOtherCurrency: money.other,
    receivedMinor: money.receivedMinor,
    refundedMinor,
    status,
    statusBeforeMoney,
    unappliedRefundMinor: (link.unappliedRefundMinor ?? 0) + unappliedMinor || undefined,
    updatedAt: Date.now(),
  });
  return true;
}
