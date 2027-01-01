import { expect, test } from "bun:test";
import {
  amountInField,
  expiryText,
  type InvoiceSums,
  indiaDay,
  invoiceSums,
  leftToAsk,
  linkStage,
  moneyText,
  needsCheck,
  newLinkDraft,
  newLinkProblems,
  otherCurrencyStep,
  PAYMENT_LINK_STAGE_WORDS,
  type PaymentLinkFacts,
  readAmount,
  sentToText,
  stageLabel,
  wasPaid,
} from "./paymentLinkPresentation";
import { getStatusPresentation } from "./statusTones";

const NOW = Date.parse("2026-12-20T06:00:00.000Z");
const LATER = "2026-12-27T06:00:00.000Z";
const EARLIER = "2026-12-19T06:00:00.000Z";

const link = (changes: Partial<PaymentLinkFacts> = {}): PaymentLinkFacts => ({
  amountMinor: 2_500_000,
  checkedAfterEnd: false,
  createdAt: EARLIER,
  createdByName: "Asha Mills",
  expiresAt: LATER,
  receivedMinor: 0,
  refundedMinor: 0,
  sentTo: { email: false, emailHint: null, phoneEnding: "3210", sms: true },
  status: "active",
  ...changes,
});

/** An invoice that still owes something, and whose Received staff left alone. */
const SUMS: InvoiceSums = { owes: true, receivedByStaff: null };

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
    // Checked after its end, and Cashfree had not closed it.
    link({ amountMinor: 200_000, checkedAfterEnd: true, expiresAt: EARLIER }),
    link({ amountMinor: 700_000, expiresAt: EARLIER, status: "expired" }),
    link({ amountMinor: 700_000, status: "cancelled" }),
    link({ amountMinor: 700_000, status: "paid" }),
  ];
  expect(leftToAsk(45_000, links, NOW)).toEqual({
    balanceMinor: 4_500_000,
    leftMinor: 2_800_000,
    notice: null,
    openMinor: 1_700_000,
  });
  // What a check found changes the row, not what is held back.
  const found = links.map((one) => ({ ...one, finding: "paid" as const }));
  expect(leftToAsk(45_000, found, NOW).leftMinor).toBe(2_800_000);
  expect(leftToAsk(undefined, [], NOW).leftMinor).toBe(0);
  // Money can arrive for more than the balance when staff also changed it by hand.
  expect(leftToAsk(10_000, links, NOW).leftMinor).toBe(0);
});

test("When no new link can be made, one sentence says why and what to do", () => {
  const notice = (balance: number, ...links: Parameters<typeof leftToAsk>[1][number][]) => {
    const said = leftToAsk(balance, links, NOW).notice;
    return said && [said.kind, plain(said.text)];
  };
  const over = { expiresAt: EARLIER };
  const all = { amountMinor: 4_500_000 };
  const closed = link({ status: "cancelled" });
  const kinds = {
    allAsked: notice(45_000, link(all)),
    allAskedUnconfirmed: notice(45_000, link({ ...all, status: "creating" })),
    notClosed: notice(45_000, link({ ...all, ...over, checkedAfterEnd: true })),
    partUnchecked: notice(45_000, link(over)),
    settled: notice(0.5, closed),
    settledFoundPaid: notice(0, { ...link(), finding: "paid" }),
    settledNotClosed: notice(0, link({ ...over, checkedAfterEnd: true })),
    settledPayable: notice(0, link()),
    settledUnchecked: notice(0, link(over)),
    settledUnconfirmed: notice(0, link({ status: "creating" })),
    tooMuch: notice(10_000, link()),
    unconfirmedEnded: notice(45_000, link({ ...over, status: "creating" })),
  };
  const twice =
    "This invoice is settled, but the customer may still pay a link below. Press Cancel link on it so they do not pay twice.";
  const check =
    "A link below has expired, but it may have been paid just before. Press Check status on it before you make a new one.";
  const everything = "Open links already ask for everything this invoice still owes.";
  expect(kinds).toEqual({
    allAsked: ["quiet", `${everything} To ask in another way, cancel one first.`],
    allAskedUnconfirmed: [
      "quiet",
      `${everything} Press Check status on the one that is not confirmed.`,
    ],
    notClosed: [
      "act",
      "A link below has expired but is not closed, so its amount cannot be asked for again yet. Press Cancel link on it.",
    ],
    partUnchecked: ["act", check],
    settled: ["quiet", "This invoice has nothing left to ask for."],
    settledFoundPaid: ["quiet", "This invoice has nothing left to ask for."],
    settledNotClosed: ["overpay", twice],
    settledPayable: ["overpay", twice],
    settledUnchecked: [
      "overpay",
      "This invoice is settled, but a link below may have been paid just before it expired. Press Check status on it.",
    ],
    settledUnconfirmed: [
      "overpay",
      "This invoice is settled, but the customer may have a link below that is not confirmed. Press Check status on it, then Cancel link if it is open.",
    ],
    tooMuch: [
      "overpay",
      "Open links ask for INR 25,000, but this invoice owes only INR 10,000. Press Cancel link on one so the customer does not pay too much.",
    ],
    unconfirmedEnded: ["act", check],
  });
});

test("A link past its time waits for a check until Cashfree has been asked", () => {
  const waits = (changes: Partial<PaymentLinkFacts>) =>
    needsCheck(link({ expiresAt: EARLIER, ...changes }), NOW);
  expect([waits({}), waits({ status: "creating" })]).toEqual([true, true]);
  expect([
    waits({ expiresAt: LATER }),
    waits({ checkedAfterEnd: true }),
    waits({ status: "expired" }),
    waits({ status: "paid" }),
  ]).toEqual([false, false, false, false]);
});

test("Past its time, the colour of a link asks for the step it needs", () => {
  const badge = (...facts: Parameters<typeof linkStage>) =>
    getStatusPresentation("paymentLink", PAYMENT_LINK_STAGE_WORDS[linkStage(...facts)]).badgeTone;
  const over = link({ expiresAt: EARLIER });
  expect(linkStage(over, NOW)).toBe("unchecked");
  expect(badge(over, NOW)).toBe("amber");
  expect(linkStage({ ...over, checkedAfterEnd: true }, NOW)).toBe("not_closed");
  expect(badge({ ...over, checkedAfterEnd: true }, NOW)).toBe("amber");
  expect(badge({ ...over, status: "expired" }, NOW)).toBe("gray");
  expect(badge(link(), NOW)).toBe("blue");
  expect(linkStage({ ...over, status: "paid" }, NOW, "unknown")).toBe("paid");
});

test("Until when a link could be paid is said in India time, and its money in plain words", () => {
  const over = { expiresAt: EARLIER };
  expect(expiryText(link(), NOW)).toBe("Open until 27/12/2026, 11:30 IST");
  // 19:30 the day before in London, and in the server's time.
  expect(expiryText(link({ expiresAt: "2026-12-25T19:30:00.000Z" }), NOW)).toBe(
    "Open until 26/12/2026, 01:00 IST"
  );
  expect(indiaDay(Date.parse("2026-12-25T20:00:00.000Z"))).toBe("26/12/2026");
  expect(expiryText(link(over), NOW)).toStartWith("Expired ");
  expect(expiryText(link({ status: "creating" }), NOW)).toStartWith("Expires ");
  expect(expiryText(link({ ...over, status: "creating" }), NOW)).toStartWith("Expired ");
  expect(expiryText(link({ status: "cancelled" }), NOW)).toBe("");
  expect(expiryText(link({ status: "failed" }), NOW)).toBe("");
  expect(moneyText(link(), SUMS)).toBe("");
  expect(plain(moneyText(link({ receivedMinor: 2_500_000 }), SUMS))).toBe("INR 25,000 received");
  expect(plain(moneyText(link({ receivedMinor: 1_500_000, refundedMinor: 1_000_000 }), SUMS))).toBe(
    "INR 10,000 refunded, INR 15,000 kept"
  );
  expect(plain(moneyText(link({ refundedMinor: 2_500_000 }), SUMS))).toBe("INR 25,000 refunded");
});

const dollars = (leftMinor: number, changes: Partial<PaymentLinkFacts> = {}) =>
  link({ paidInOtherCurrency: { amountMinor: 100_000, currency: "USD", leftMinor }, ...changes });
const STAFF_CHANGED: InvoiceSums = { owes: true, receivedByStaff: "INR 84,000" };
const said = (one: PaymentLinkFacts, sums: InvoiceSums) => [
  plain(moneyText(one, sums)),
  plain(otherCurrencyStep(one, sums)),
];

test("Dollars on a link: what came in and the one step, in every state", () => {
  expect(said(dollars(100_000), SUMS)).toEqual([
    "USD 1,000 received, not counted on this invoice",
    "Refund it in Cashfree and send a new link, or add its value in rupees to Received.",
  ]);
  expect(said(dollars(60_000), SUMS)).toEqual([
    "USD 1,000 received, USD 400 refunded, not counted on this invoice",
    "Refund the USD 600 in Cashfree and send a new link, or add its value in rupees to Received.",
  ]);
  expect(said(dollars(0), SUMS)).toEqual(["USD 1,000 received, all refunded", ""]);
  // Rupees on the same link are counted, so the step names only the dollars.
  expect(said(dollars(100_000, { receivedMinor: 500_000, status: "paid" }), SUMS)).toEqual([
    "INR 5,000 received. USD 1,000 received, not counted on this invoice",
    "Refund the USD 1,000 in Cashfree and send a new link, or add its value in rupees to Received.",
  ]);
  // There is no New link for a settled invoice.
  expect(said(dollars(100_000), { ...SUMS, owes: false })[1]).toBe("Refund it in Cashfree.");
  expect(said(link({ receivedMinor: 100 }), STAFF_CHANGED)).toEqual(["INR 1 received", ""]);
});

test("When staff may have added the dollars already, nothing says that they are not counted", () => {
  expect(said(dollars(100_000), STAFF_CHANGED)).toEqual([
    "USD 1,000 received, not added automatically",
    "Received already shows INR 84,000. If that includes this payment, there is nothing more to do here. If not, refund it in Cashfree and send a new link, or add its value in rupees to Received.",
  ]);
  expect(said(dollars(100_000), { ...STAFF_CHANGED, owes: false })[1]).toBe(
    "Received already shows INR 84,000. If that includes this payment, there is nothing more to do here. If not, refund it in Cashfree."
  );
  expect(said(dollars(60_000), STAFF_CHANGED)).toEqual([
    "USD 1,000 received, USD 400 refunded, not added automatically",
    "Received already shows INR 84,000. If it includes this payment, make sure it counts only the USD 600 left. If not, refund the USD 600 in Cashfree and send a new link, or add its value in rupees to Received.",
  ]);
  expect(said(dollars(60_000), { ...STAFF_CHANGED, owes: false })[1]).toBe(
    "Received already shows INR 84,000. If it includes this payment, make sure it counts only the USD 600 left. If not, refund the USD 600 in Cashfree."
  );
  expect(said(dollars(0), STAFF_CHANGED)).toEqual(["USD 1,000 received, all refunded", ""]);
});

test("Staff can have added the payment whenever Received is not exactly the links' rupees", () => {
  const sums = (receivedAmount: number, ...received: number[]) =>
    plain(
      invoiceSums(
        { balanceAmount: 10, receivedAmount },
        received.map((receivedMinor) => ({ receivedMinor }))
      ).receivedByStaff
    );
  expect(sums(0, 0)).toBeUndefined();
  expect(sums(250.1, 15_010, 10_000)).toBeUndefined();
  // Nothing received holds no payment.
  expect(sums(0, 15_000)).toBeUndefined();
  // They lowered the links' rupees, and may have typed the value of the dollars instead.
  expect(sums(450, 50_000)).toBe("INR 450");
  expect(sums(250.09, 15_010, 10_000)).toBe("INR 250.09");
  expect(sums(250.11, 15_010, 10_000)).toBe("INR 250.11");
  expect(sums(84_000, 0)).toBe("INR 84,000");
  expect([0, 0.99, 1].map((balanceAmount) => invoiceSums({ balanceAmount }, []).owes)).toEqual([
    false,
    false,
    true,
  ]);
});

test('Received not the links\' rupees: never the plain step, never "not counted"', () => {
  for (const receivedMinor of [0, 1_500_000]) {
    for (const leftMinor of [1, 60_000, 100_000]) {
      for (const balanceAmount of [0, 66_000]) {
        const one = dollars(leftMinor, { receivedMinor });
        const words = (receivedAmount: number) =>
          said(one, invoiceSums({ balanceAmount, receivedAmount }, [one]));
        for (const paisa of receivedMinor > 0 ? [-0.01, 0.01] : [0.01]) {
          const [other, step] = words(receivedMinor / 100 + paisa);
          expect(other).toEndWith("not added automatically");
          expect(step).toStartWith("Received already shows INR ");
        }
        const [same, plainStep] = words(receivedMinor / 100);
        expect(same).toEndWith("not counted on this invoice");
        expect(plainStep).toStartWith("Refund ");
      }
    }
  }
});

test("The badge names the currency, and paid means that any money came in", () => {
  const { paidInOtherCurrency } = dollars(100_000);
  expect(stageLabel("other_currency", paidInOtherCurrency)).toBe("Paid in USD");
  expect(stageLabel("refunded", paidInOtherCurrency)).toBe("Refunded");
  const paid = (one: PaymentLinkFacts) => wasPaid(one, linkStage(one, NOW));
  expect(
    [dollars(100_000), dollars(0), link({ refundedMinor: 1, status: "refunded" })].map(paid)
  ).toEqual([true, true, true]);
  expect(wasPaid(link(), "paid_not_added")).toBe(true);
  expect([link(), link({ status: "cancelled" }), link({ expiresAt: EARLIER })].map(paid)).toEqual([
    false,
    false,
    false,
  ]);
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
  const left = leftToAsk(45_000, [], NOW);
  const draft = newLinkDraft({ clientName: "Acme", invoiceNumber: "CIT/26/0042" }, left);
  expect(draft).toMatchObject({
    amount: "45,000",
    customerName: "Acme",
    purpose: "Invoice CIT/26/0042",
  });
  const wrong = newLinkProblems(
    { ...draft, amount: "45,000.01", customerName: " ", sendEmail: "yes" },
    left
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
  // Never "Enter INR 0 or less.": other links ask for all of it.
  const taken = leftToAsk(45_000, [link({ amountMinor: 4_500_000, status: "creating" })], NOW);
  const full = newLinkProblems({ ...draft, amount: "45,000" }, taken).amount;
  expect(full).toStartWith("Open links already ask for everything this invoice still owes.");
  expect(full).toContain("Press Check status");
});
