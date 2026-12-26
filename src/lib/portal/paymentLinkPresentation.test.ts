import { expect, test } from "bun:test";
import {
  amountInField,
  endedUnsettled,
  expiryText,
  leftToAsk,
  moneyText,
  newLinkDraft,
  newLinkProblems,
  type PaymentLinkFacts,
  readAmount,
  sentToText,
  shownStatus,
} from "./paymentLinkPresentation";

const NOW = Date.parse("2026-12-20T06:00:00.000Z");
const LATER = "2026-12-27T06:00:00.000Z";
const EARLIER = "2026-12-19T06:00:00.000Z";

const link = (changes: Partial<PaymentLinkFacts> = {}): PaymentLinkFacts => ({
  amountMinor: 2_500_000,
  createdAt: EARLIER,
  createdByName: "Asha Mills",
  expiresAt: LATER,
  receivedMinor: 0,
  refundedMinor: 0,
  sentTo: { email: false, emailHint: null, phoneEnding: "3210", sms: true },
  status: "active",
  ...changes,
});

/** `formatMoneyByCurrency` keeps the currency and the number on one line. */
const plain = (text: string | null | undefined) => text?.replaceAll("\u00a0", " ");

test("An amount is read as people type it, and never as another amount", () => {
  const typed: [string, number | null][] = [
    ["25000", 2_500_000],
    ["1,25,000", 12_500_000],
    ["125,000.50", 12_500_050],
    [" ₹ 25,000.5 ", 2_500_050],
    ["INR 500", 50_000],
    ["1,50", null],
    ["1.500", null],
    ["-500", null],
    ["25k", null],
    ["", null],
  ];
  expect(typed.map(([text]) => [text, readAmount(text)])).toEqual(typed);
  expect(amountInField(12_500_000)).toBe("1,25,000");
  expect(amountInField(12_500_050)).toBe("1,25,000.50");
  expect(readAmount(amountInField(1_234_567_805))).toBe(1_234_567_805);
});

test("Links that may still bring money take from what can be asked", () => {
  const links = [
    link({ amountMinor: 1_000_000 }),
    link({ amountMinor: 500_000, status: "creating" }),
    // Expired, but Cashfree has not said whether it was paid just before.
    link({ amountMinor: 200_000, expiresAt: EARLIER }),
    link({ amountMinor: 700_000, expiresAt: EARLIER, status: "expired" }),
    link({ amountMinor: 700_000, status: "cancelled" }),
    link({ amountMinor: 700_000, status: "paid" }),
  ];
  expect(leftToAsk(45_000, links)).toEqual({
    balanceMinor: 4_500_000,
    canAsk: true,
    leftMinor: 2_800_000,
    openMinor: 1_700_000,
  });
  expect(leftToAsk(0.5, []).canAsk).toBe(false);
  expect(leftToAsk(undefined, []).leftMinor).toBe(0);
  // Money can arrive for more than the balance when staff also changed it by hand.
  expect(leftToAsk(10_000, links).leftMinor).toBe(0);
});

test("A link past its time waits for a check until Cashfree has closed it", () => {
  const ended = (status: PaymentLinkFacts["status"], expiresAt = EARLIER) =>
    endedUnsettled(link({ expiresAt, status }), NOW);
  expect([ended("active"), ended("creating")]).toEqual([true, true]);
  expect([ended("active", LATER), ended("expired"), ended("paid")]).toEqual([false, false, false]);
});

test("A link reads as expired once its time is over, and its money in plain words", () => {
  expect(shownStatus(link({ expiresAt: EARLIER }), NOW)).toBe("expired");
  expect(shownStatus(link({ expiresAt: EARLIER, status: "paid" }), NOW)).toBe("paid");
  expect(expiryText(link(), NOW)).toStartWith("Open until ");
  expect(expiryText(link({ expiresAt: EARLIER }), NOW)).toStartWith("Expired ");
  expect(expiryText(link({ status: "cancelled" }), NOW)).toStartWith("Was to stay open until ");
  expect(expiryText(link({ status: "failed" }), NOW)).toBe("");
  expect(moneyText(link())).toBe("");
  expect(plain(moneyText(link({ receivedMinor: 2_500_000 })))).toBe("INR 25,000 received");
  expect(plain(moneyText(link({ receivedMinor: 1_500_000, refundedMinor: 1_000_000 })))).toBe(
    "INR 10,000 refunded, INR 15,000 kept"
  );
  expect(plain(moneyText(link({ refundedMinor: 2_500_000 })))).toBe("INR 25,000 refunded");
});

test("Who a link went to is said without the whole number or address", () => {
  const sentTo = { email: true, emailHint: "r•••@example.com", phoneEnding: "3210", sms: true };
  expect(sentToText(link({ sentTo }))).toBe(
    "Sent by text to the number ending 3210 and by email to r•••@example.com"
  );
  expect(sentToText(link({ sentTo: { ...sentTo, email: false, sms: false } }))).toBe(
    "Not texted or emailed. The customer's number ends 3210"
  );
  // Nothing says "sent" of a link that Cashfree has not confirmed or did not make.
  expect(sentToText(link({ status: "creating" }))).toBe(
    "To be sent by text to the number ending 3210"
  );
  expect(sentToText(link({ status: "failed" }))).toBe("It was for the number ending 3210");
});

test("The form starts with what is known and names what is missing", () => {
  const left = leftToAsk(45_000, []);
  const draft = newLinkDraft({ clientName: "Acme", invoiceNumber: "CIT/26/0042" }, left);
  expect(draft).toMatchObject({
    amount: "45,000",
    customerName: "Acme",
    purpose: "Invoice CIT/26/0042",
  });
  const wrong = newLinkProblems(
    { ...draft, amount: "45,000.01", customerName: " ", sendEmail: "yes" },
    left.leftMinor
  );
  expect(plain(wrong.amount)).toBe("Enter INR 45,000 or less.");
  expect(wrong.customerEmail).toBe("Enter an email address, or untick “Email the link”.");
  expect(wrong.customerName).toBe("Enter the customer's name.");
  expect(wrong.customerPhone).toStartWith("Enter a 10 digit Indian mobile number");
  expect(wrong.purpose).toBeNull();
  const phone = (customerPhone: string) =>
    newLinkProblems({ ...draft, customerPhone }, null).customerPhone;
  expect([phone("98765 43210"), phone("+91 98765-43210"), phone("+44 7911 123456")]).toEqual([
    null,
    null,
    null,
  ]);
  expect(phone("12345 67890")).not.toBeNull();
});
