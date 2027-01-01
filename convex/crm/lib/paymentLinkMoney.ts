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

/** Money on a link that is not in its currency: one of its currencies when there are two, and all of it added up. */
export const otherCurrencyValidator = v.object({
  amountMinor: v.number(),
  currency: v.string(),
  /** What has not been refunded. */
  leftMinor: v.number(),
});
type OtherCurrency = Infer<typeof otherCurrencyValidator>;

/** Every link is asked for in rupees, like the invoice it is for. */
const LINK_CURRENCY = "INR";

export type PaymentLinkMoneyFact =
  | { amountMinor: number; kind: "link_order"; orderId: string }
  | { amountMinor: number; currency: string; kind: "payment"; orderId: string; paymentId: string }
  | {
      amountMinor: number;
      automatic: boolean;
      kind: "refund";
      orderId?: string;
      paymentId?: string;
    };

type Payment = Extract<PaymentLinkMoneyFact, { kind: "payment" }>;
type Refund = Extract<PaymentLinkMoneyFact, { kind: "refund" }>;

interface LinkMoney {
  /** Everything the customer paid, before refunds. */
  paidMinor: number;
  /** What is left of it with Citius. */
  receivedMinor: number;
}

const total = (facts: readonly { amountMinor: number }[]) =>
  facts.reduce((sum, { amountMinor }) => sum + amountMinor, 0);

/** Cashfree writes it in capitals. Should it ever not, it is the same money. */
export const inLinkCurrency = ({ currency }: { currency?: string }) =>
  currency?.toUpperCase() === LINK_CURRENCY;

/** `byOrder` is what refunds that name only the order take off these payments together. */
function netPayments(payments: Payment[], refunds: Refund[], byOrder: number): LinkMoney {
  const kept = payments.map(({ amountMinor, paymentId }) =>
    Math.max(0, amountMinor - total(refunds.filter((refund) => refund.paymentId === paymentId)))
  );
  return {
    paidMinor: total(payments),
    receivedMinor: Math.max(0, kept.reduce((sum, amount) => sum + amount, 0) - byOrder),
  };
}

function netOrder(orderId: string, facts: readonly PaymentLinkMoneyFact[]) {
  const payments = facts.filter(
    (fact): fact is Payment => fact.kind === "payment" && fact.orderId === orderId
  );
  const refunds = facts.filter((fact): fact is Refund => fact.kind === "refund");
  const orderRefunds = refunds.filter((refund) => refund.orderId === orderId);
  if (payments.length === 0) {
    // The link's own event does not name its payment. An automatic refund is of an extra payment
    // that event does not count, so only refunds staff made come off its amount.
    const paidMinor = total(
      facts.filter((fact) => fact.kind === "link_order" && fact.orderId === orderId)
    );
    const refunded = total(orderRefunds.filter((refund) => !refund.automatic));
    return { counted: { paidMinor, receivedMinor: Math.max(0, paidMinor - refunded) } };
  }
  // The link's own event names no currency. Once a payment does, only the payments say what came in.
  const unnamed = total(orderRefunds.filter((refund) => refund.paymentId === undefined));
  const own = payments.filter(inLinkCurrency);
  const others = payments.filter((payment) => !inLinkCurrency(payment));
  const beforeOrderRefunds = netPayments(own, refunds, 0).receivedMinor;
  return {
    counted: netPayments(own, refunds, unnamed),
    other: others.length > 0 && {
      ...netPayments(others, refunds, Math.max(0, unnamed - beforeOrderRefunds)),
      currency: others.map(({ currency }) => currency).sort()[0],
    },
  };
}

/** Depends only on which facts there are: their order never matters, and each is given once. */
export function netPaymentLink(
  facts: readonly PaymentLinkMoneyFact[]
): LinkMoney & { other?: OtherCurrency } {
  const orderIds = new Set(facts.flatMap((fact) => (fact.kind === "refund" ? [] : [fact.orderId])));
  const orders = [...orderIds].map((orderId) => netOrder(orderId, facts));
  const others = orders.flatMap(({ other }) => other || []);
  return {
    other:
      others.length > 0
        ? {
            amountMinor: others.reduce((sum, { paidMinor }) => sum + paidMinor, 0),
            currency: others.map(({ currency }) => currency).sort()[0],
            leftMinor: others.reduce((sum, { receivedMinor }) => sum + receivedMinor, 0),
          }
        : undefined,
    paidMinor: orders.reduce((sum, { counted }) => sum + counted.paidMinor, 0),
    receivedMinor: orders.reduce((sum, { counted }) => sum + counted.receivedMinor, 0),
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

const latestOf = (current: PaymentLinkStatus, reported: readonly PaymentLinkStatus[]) =>
  reported.reduce<PaymentLinkStatus>(
    (latest, status) => (LIFECYCLE.indexOf(status) > LIFECYCLE.indexOf(latest) ? status : latest),
    current
  );

const isMoneyStatus = (status: PaymentLinkStatus) =>
  MONEY_LINK_STATUSES.some((money) => money === status);

/**
 * Where a link stands apart from its money. A row that was paid before this was kept says nothing
 * about it: Cashfree had the link then, so it counts as active until something later is known.
 */
export function statusWithoutMoney(
  link: { status: PaymentLinkStatus; statusBeforeMoney?: PaymentLinkStatus },
  reported: readonly PaymentLinkStatus[]
) {
  const before = isMoneyStatus(link.status) ? (link.statusBeforeMoney ?? "active") : link.status;
  return latestOf(before, reported);
}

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
  return latestOf(current, reported);
}
