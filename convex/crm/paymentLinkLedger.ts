import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { applyPaymentLinkMoney } from "./invoiceCommands";
import { netPaymentLink, nextLinkStatus, type PaymentLinkMoneyFact } from "./lib/paymentLinkMoney";

type Fact = Doc<"paymentLinkFacts">;

/** A link has one order, or a few when Cashfree let it be paid twice. This is far above that. */
const MAX_FACTS_READ = 500;

const INVOICE_CURRENCY = "INR";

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

/** The one link an order belongs to, by our link id, or undefined while no fact names it. */
function orderOwner(orderFacts: Fact[]) {
  return present(orderFacts.map((fact) => fact.linkId)).sort()[0];
}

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

/** Every stored fact about one link, each once. */
export async function factsOfLink(ctx: QueryCtx, linkId: string) {
  const naming = await factsBy(ctx, "linkId", linkId);
  const orders = await Promise.all(
    present(naming.map((fact) => fact.orderId)).map((orderId) => factsBy(ctx, "orderId", orderId))
  );
  const ofOrders = orders.filter((orderFacts) => orderOwner(orderFacts) === linkId).flat();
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
  return fact.kind === "payment" && paymentId && fact.currency === INVOICE_CURRENCY
    ? [{ amountMinor, kind: "payment", orderId, paymentId }]
    : [];
}

/**
 * Works the link's money out again from every fact and moves its invoice by the difference, in
 * this transaction. Running it twice changes nothing the second time. Returns whether it changed
 * anything.
 */
export async function settleLink(ctx: MutationCtx, link: Doc<"paymentLinks">) {
  const facts = await factsOfLink(ctx, link.linkId);
  const money = netPaymentLink(facts.flatMap(moneyFact));
  const refundedMinor = money.paidMinor - money.receivedMinor;
  const status = nextLinkStatus(
    link.status,
    facts.flatMap((fact) => (fact.linkStatus ? [fact.linkStatus] : [])),
    money
  );
  if (
    status === link.status &&
    money.receivedMinor === link.receivedMinor &&
    refundedMinor === link.refundedMinor
  ) {
    return false;
  }
  const deltaMinor = money.receivedMinor - link.receivedMinor;
  const unappliedMinor =
    deltaMinor === 0
      ? 0
      : await applyPaymentLinkMoney(ctx, {
          deltaMinor,
          invoiceId: link.invoiceId,
          linkId: link.linkId,
        });
  await ctx.db.patch("paymentLinks", link._id, {
    receivedMinor: money.receivedMinor,
    refundedMinor,
    status,
    updatedAt: Date.now(),
    ...(unappliedMinor > 0
      ? { unappliedRefundMinor: (link.unappliedRefundMinor ?? 0) + unappliedMinor }
      : {}),
  });
  return true;
}
