import { type Infer, v } from "convex/values";

/** How the money of one Cashfree payment link is worked out. See docs/PAYMENT_LINKS.md. */

export const paymentLinkStatusValidator = v.union(
  v.literal("creating"),
  v.literal("active"),
  v.literal("paid"),
  v.literal("part_refunded"),
  v.literal("refunded"),
  v.literal("cancelled"),
  v.literal("expired"),
  v.literal("failed")
);
export type PaymentLinkStatus = Infer<typeof paymentLinkStatusValidator>;

/** Statuses in which the customer may still pay the link. */
export const OPEN_LINK_STATUSES = ["creating", "active"] as const;
/** Statuses that say a payment was recorded, whatever happened to it afterwards. */
export const MONEY_LINK_STATUSES = ["paid", "part_refunded", "refunded"] as const;

export type PaymentLinkMoneyFact =
  | { amountMinor: number; kind: "link_order"; orderId: string }
  | { amountMinor: number; kind: "payment"; orderId: string; paymentId: string }
  | {
      amountMinor: number;
      automatic: boolean;
      kind: "refund";
      orderId?: string;
      paymentId?: string;
    };

type Refund = Extract<PaymentLinkMoneyFact, { kind: "refund" }>;

interface LinkMoney {
  /** Everything the customer paid, before refunds. */
  paidMinor: number;
  /** What is left of it with Citius. */
  receivedMinor: number;
}

const total = (facts: readonly { amountMinor: number }[]) =>
  facts.reduce((sum, { amountMinor }) => sum + amountMinor, 0);

function netOrder(orderId: string, facts: readonly PaymentLinkMoneyFact[]): LinkMoney {
  const payments = facts.filter((fact) => fact.kind === "payment" && fact.orderId === orderId);
  const refunds = facts.filter((fact): fact is Refund => fact.kind === "refund");
  const orderRefunds = refunds.filter((refund) => refund.orderId === orderId);
  if (payments.length === 0) {
    // The link's own event does not name its payment. An automatic refund is of an extra payment
    // that event does not count, so only refunds staff made come off its amount.
    const paidMinor = total(
      facts.filter((fact) => fact.kind === "link_order" && fact.orderId === orderId)
    );
    const refunded = total(orderRefunds.filter((refund) => !refund.automatic));
    return { paidMinor, receivedMinor: Math.max(0, paidMinor - refunded) };
  }
  const kept = payments.map((payment) => {
    const named = refunds.filter(
      (refund) => payment.kind === "payment" && refund.paymentId === payment.paymentId
    );
    return Math.max(0, payment.amountMinor - total(named));
  });
  const unnamed = total(orderRefunds.filter((refund) => refund.paymentId === undefined));
  return {
    paidMinor: total(payments),
    receivedMinor: Math.max(0, kept.reduce((sum, amount) => sum + amount, 0) - unnamed),
  };
}

/** Depends only on which facts there are: their order never matters, and each is given once. */
export function netPaymentLink(facts: readonly PaymentLinkMoneyFact[]): LinkMoney {
  const orderIds = new Set(facts.flatMap((fact) => (fact.kind === "refund" ? [] : [fact.orderId])));
  const orders = [...orderIds].map((orderId) => netOrder(orderId, facts));
  return {
    paidMinor: orders.reduce((sum, order) => sum + order.paidMinor, 0),
    receivedMinor: orders.reduce((sum, order) => sum + order.receivedMinor, 0),
  };
}

/** News about a link arrives in any order; the later state in this list always wins. */
const LIFECYCLE: readonly PaymentLinkStatus[] = [
  "creating",
  "failed",
  "active",
  "expired",
  "cancelled",
];

/** A link's status once `reported` is known too. Money, once recorded, decides it from then on. */
export function nextLinkStatus(
  current: PaymentLinkStatus,
  reported: readonly PaymentLinkStatus[],
  { paidMinor, receivedMinor }: LinkMoney
): PaymentLinkStatus {
  if (paidMinor > 0) {
    if (receivedMinor === 0) {
      return "refunded";
    }
    return receivedMinor < paidMinor ? "part_refunded" : "paid";
  }
  return reported.reduce<PaymentLinkStatus>(
    (latest, status) => (LIFECYCLE.indexOf(status) > LIFECYCLE.indexOf(latest) ? status : latest),
    current
  );
}
