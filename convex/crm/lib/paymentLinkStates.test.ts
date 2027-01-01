import { describe, expect, test } from "bun:test";
import {
  array,
  assert as assertRule,
  constantFrom,
  integer,
  property,
  record,
  shuffledSubarray,
} from "fast-check";
import {
  MONEY_LINK_STATUSES,
  netPaymentLink,
  nextLinkStatus,
  OPEN_LINK_STATUSES,
  type PaymentLinkMoneyFact,
  type PaymentLinkStatus,
} from "./paymentLinkMoney";

/**
 * Every status a payment link can be in, against every order of news about it. The table is small
 * enough to try whole, so nothing here is a sample but the amounts. See docs/PAYMENT_LINKS.md.
 */
const UNPAID = ["creating", "failed", "active", "expired", "cancelled"] as const;
/** What Cashfree can say about a link without money. */
const NEWS = ["active", "expired", "cancelled"] as const;
const CLOSED = ["expired", "cancelled"] as const;
const NO_MONEY = { paidMinor: 0, receivedMinor: 0 };

const orders = <T>(items: readonly T[]): T[][] =>
  items.length === 0
    ? [[]]
    : items.flatMap((item, index) =>
        orders(items.toSpliced(index, 1)).map((rest) => [item, ...rest])
      );
const everyNews = [[], ...NEWS.map((one) => [one]), ...orders(NEWS)];

const oneByOne = (start: PaymentLinkStatus, news: readonly PaymentLinkStatus[]) =>
  news.reduce((status, one) => nextLinkStatus(status, [one], NO_MONEY), start);

const isOpen = (status: PaymentLinkStatus) => OPEN_LINK_STATUSES.some((open) => open === status);

describe("Every status of a payment link", () => {
  test.each(UNPAID)("%s: news gives one end, in any order, together or one by one", (start) => {
    const ends = new Set(
      orders(NEWS).flatMap((news) => [
        nextLinkStatus(start, news, NO_MONEY),
        oneByOne(start, news),
        oneByOne(start, [...news, ...news]),
      ])
    );
    expect([...ends]).toEqual(["cancelled"]);
  });

  test.each(CLOSED)("%s: no late news opens it again", (start) => {
    const opened = everyNews.filter((news) => isOpen(oneByOne(start, news)));
    expect(opened).toEqual([]);
  });

  test.each([...UNPAID, ...MONEY_LINK_STATUSES])(
    "%s: money decides, whatever else is said",
    (start) => {
      for (const news of everyNews) {
        expect(nextLinkStatus(start, news, { paidMinor: 5, receivedMinor: 5 })).toBe("paid");
        expect(nextLinkStatus(start, news, { paidMinor: 5, receivedMinor: 2 })).toBe(
          "part_refunded"
        );
        expect(nextLinkStatus(start, news, { paidMinor: 5, receivedMinor: 0 })).toBe("refunded");
      }
    }
  );
});

const amountMinor = integer({ max: 5000, min: 1 });
const orderId = constantFrom("order-1", "order-2");
const paymentId = constantFrom("pay-1", "pay-2", "pay-3");
/** A payment's id belongs to one order, as at Cashfree. */
const payment = record({ amountMinor, orderId, paymentId }).map(
  (fact): PaymentLinkMoneyFact => ({
    ...fact,
    kind: "payment",
    paymentId: `${fact.orderId}-${fact.paymentId}`,
  })
);
const refund = record({ amountMinor, automatic: constantFrom(true, false), orderId }).map(
  (fact): PaymentLinkMoneyFact => ({ ...fact, kind: "refund" })
);
const linkOrder = record({ amountMinor, orderId }).map(
  (fact): PaymentLinkMoneyFact => ({ ...fact, kind: "link_order" })
);
const settings = {
  numRuns: Number(process.env.FC_RUNS ?? 1000),
  seed: Number(process.env.FC_SEED ?? 20_261_231),
};
const history = record({
  linkOrders: array(linkOrder, { maxLength: 2 }),
  payments: array(payment, { maxLength: 4 }),
  refunds: array(refund, { maxLength: 4 }),
}).map(({ linkOrders, payments, refunds }) => [...linkOrders, ...payments, ...refunds]);

describe("The money of a payment link", () => {
  test("Is the same in whatever order the facts arrive", () => {
    assertRule(
      property(
        history.chain((facts) =>
          record({
            facts: constantFrom(facts),
            other: shuffledSubarray(facts, { minLength: facts.length }),
          })
        ),
        ({ facts, other }) => {
          expect(netPaymentLink(other)).toEqual(netPaymentLink(facts));
        }
      ),
      settings
    );
  });

  test("Is never below nothing, and never more than was paid", () => {
    assertRule(
      property(history, (facts) => {
        const { paidMinor, receivedMinor } = netPaymentLink(facts);
        return receivedMinor >= 0 && receivedMinor <= paidMinor;
      }),
      settings
    );
  });

  test("Goes down by a refund, and never up", () => {
    assertRule(
      property(history, refund, (facts, more) => {
        const before = netPaymentLink(facts);
        const after = netPaymentLink([...facts, more]);
        return after.paidMinor === before.paidMinor && after.receivedMinor <= before.receivedMinor;
      }),
      settings
    );
  });
});
