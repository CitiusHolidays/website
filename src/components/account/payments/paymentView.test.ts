import { describe, expect, test } from "bun:test";
import { CUSTOMER_PAYMENT_REFUSALS } from "@convex/lib/customerPaymentCodes";
import {
  NO_ANSWER_NOTICE,
  payHint,
  readOpenedPage,
  readPaymentStatus,
  readRefusal,
  refusalNotice,
  statusNotice,
} from "./paymentView";

const PAYMENT = {
  amountMinor: 15_000_000,
  invoiceId: "invoice_1",
  message: "Words from the server.",
  paidMinor: 0,
  state: "waiting",
};
const INVOICE = {
  dueDate: null,
  dueMinor: 15_000_000,
  id: "invoice_1",
  invoiceNumber: "INV-1",
  openPayments: [],
  receivedMinor: 0,
  totalMinor: 15_000_000,
};

describe("what the payment page says", () => {
  test("every code has a title, and shows the server's words or its own", () => {
    for (const [code, { error }] of Object.entries(CUSTOMER_PAYMENT_REFUSALS)) {
      const notice = refusalNotice(readRefusal({ code, error }));
      expect(notice.title).not.toBe("");
      expect(notice.message).toBe(error);
      expect(refusalNotice(readRefusal({ code, error: "New words." })).message).toBe("New words.");
    }
  });

  test("an answer that is not ours is a passing fault, never the words of a stranger", () => {
    for (const body of [null, "<html>", [], { code: "toString", error: "x" }, { error: "x" }]) {
      expect(readRefusal(body)).toEqual({
        code: "unavailable",
        message: CUSTOMER_PAYMENT_REFUSALS.unavailable.error,
        paymentId: undefined,
      });
    }
  });

  test("only the server's paid states read as paid, and money on its way hides Pay", () => {
    const titles = ["failed", "processing", "refunded", "waiting"].map((state) => {
      const status = readPaymentStatus({ payment: { ...PAYMENT, state } });
      return status ? statusNotice(status) : null;
    });
    expect(titles.map((notice) => notice?.title)).toEqual([
      "Not paid",
      "Payment on its way to your invoice",
      "Refunded",
      "Waiting for your payment",
    ]);
    expect(titles.map((notice) => notice?.payable)).toEqual([true, false, true, true]);
    expect(NO_ANSWER_NOTICE.payable).toBe(false);
    expect(readPaymentStatus({ payment: { ...PAYMENT, state: "PAID" } })).toBeNull();
  });

  test("a page to pay on has to be https", () => {
    const page = { amountMinor: 100, openUrl: "https://pay.example.test/1", paymentId: "p" };
    expect(readOpenedPage({ payment: page })).toEqual(page);
    expect(readOpenedPage({ payment: { ...page, openUrl: "javascript:alert(1)" } })).toBeNull();
  });

  test("a link Citius sent says to come back, and what is left", () => {
    expect(payHint(INVOICE)).toContain("come back here");
    const sent = (amountMinor: number) =>
      payHint({ ...INVOICE, openPayments: [{ amountMinor, madeBy: "citius" }] });
    expect(sent(5_000_000)).toContain("₹1,00,000.00");
    expect(sent(15_000_000)).toContain("Come back to this page");
  });
});
