import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Made-up people, amounts and ids only. Nothing here talks to Cashfree.
const NOW = Date.parse("2026-12-22T06:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const SECRET = "synthetic-payment-secret";
const ISSUER = "https://payment-links.test";
const PHONE = "9876543210";
const EMAIL = "customer.name@example.invalid";
type Role = Doc<"staffUsers">["roles"][number];
type LinkEvent = typeof api.crm.paymentLinkEvents.recordCashfreeLinkEvent._args.event;

const testDb = () => convexTest({ modules, schema, transactionLimits: true });
type TestDb = ReturnType<typeof testDb>;

async function person(t: TestDb, name: string, roles: Role[]) {
  const email = `${name}@example.invalid`;
  const tokenIdentifier = `${ISSUER}|${name}`;
  await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: name,
      status: "linked",
      updatedAt: NOW,
    });
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name,
      roles,
      updatedAt: NOW,
    });
  });
  return t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier });
}

async function switchLinks(t: TestDb, state: "disabled" | "enabled") {
  await t.run(async (ctx) => {
    const by = { updatedAt: NOW, updatedBy: "synthetic-admin", updatedByName: "Synthetic Admin" };
    const row = await ctx.db
      .query("operationalControlStates")
      .withIndex("by_key", (q) => q.eq("key", "payments.cashfree_payment_links"))
      .first();
    if (row) {
      await ctx.db.patch("operationalControlStates", row._id, { state });
      return;
    }
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: by.updatedBy,
      activatedByName: by.updatedByName,
      key: "global",
      reason: "Synthetic activation.",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      ...by,
      key: "payments.cashfree_payment_links",
      reason: "Synthetic decision.",
      revision: 1,
      state,
    });
  });
}

const addInvoice = (t: TestDb, jobCardId: Id<"jobCards">, fields: Partial<Doc<"invoices">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("invoices", {
      balanceAmount: 1000,
      createdAt: NOW,
      createdBy: "someone",
      dueDate: "2027-01-15",
      expectedAmount: 1000,
      hasOutstandingBalance: true,
      invoiceNumber: "INV-1",
      jobCardId,
      receivedAmount: 0,
      status: "Generated",
      updatedAt: NOW,
      ...fields,
    })
  );

async function office() {
  const t = testDb();
  const jobCardId = await t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Acme",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "someone",
      jobCode: "JC-1",
      status: "Open",
      updatedAt: NOW,
    })
  );
  const [finance, invoiceId] = await Promise.all([
    person(t, "farah", ["Finance"]),
    addInvoice(t, jobCardId),
    switchLinks(t, "enabled"),
  ]);
  return { finance, invoiceId, jobCardId, t };
}

type Actor = Awaited<ReturnType<typeof person>>;
type Form = Omit<typeof api.crm.paymentLinks.prepare._args, "invoiceId" | "serverSecret">;

const FORM: Form = {
  amountMinor: 25_000,
  clientRequestId: "request-0001",
  customerEmail: EMAIL,
  customerName: "Synthetic Customer",
  customerPhone: PHONE,
  expiresInDays: 7,
  purpose: "Deposit for the synthetic trip",
  sendEmail: true,
  sendSms: true,
};

const prepare = (actor: Actor, invoiceId: Id<"invoices">, form: Partial<Form> = {}) =>
  actor.mutation(api.crm.paymentLinks.prepare, {
    ...FORM,
    ...form,
    invoiceId,
    serverSecret: SECRET,
  });

const created = (actor: Actor, id: Id<"paymentLinks">) =>
  actor.mutation(api.crm.paymentLinks.recordCreated, {
    id,
    serverSecret: SECRET,
    url: "https://payments.example.invalid/one",
  });

const notify = (t: TestDb, event: LinkEvent) =>
  t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, { event, serverSecret: SECRET });

const pay = (t: TestDb, linkId: string, amountMinor: number, paymentId = "pay-1") =>
  notify(t, {
    amountMinor,
    currency: "INR",
    kind: "payment",
    linkId,
    orderId: `order-${paymentId}`,
    paymentId,
  });

/** What the staff member is told, or the bare code of a refusal without words. */
async function refusal(attempt: Promise<unknown>) {
  const error = await attempt.then(
    () => null,
    (cause) => cause
  );
  if (!(error instanceof ConvexError)) {
    throw new Error(`Expected a refusal, got ${String(error)}`);
  }
  return error.data;
}
const refused = (status: number, message: string) => ({
  kind: "payment_link_refused",
  message,
  status,
});

const recordStatus = (actor: Actor, id: Id<"paymentLinks">, status: "cancelled" | "expired") =>
  actor.mutation(api.crm.paymentLinks.recordStatus, {
    byStaff: true,
    id,
    serverSecret: SECRET,
    status,
  });

const notCreated = (actor: Actor, id: Id<"paymentLinks">, reason: "not_found" | "refused") =>
  actor.mutation(api.crm.paymentLinks.recordCreateFailed, { id, reason, serverSecret: SECRET });

const invoiceOf = (t: TestDb, id: Id<"invoices">) => t.run((ctx) => ctx.db.get("invoices", id));
const linkOf = (t: TestDb, id: Id<"paymentLinks">) =>
  t.run(async (ctx) => {
    const link = await ctx.db.get("paymentLinks", id);
    if (!link) {
      throw new Error("The link is gone");
    }
    return link;
  });
const activityOf = (t: TestDb) =>
  t.run(async (ctx) => (await ctx.db.query("activityLogs").collect()).map((row) => row.message));

const cancellations = async (t: TestDb) =>
  (await activityOf(t)).filter((line) => line.includes("payment link cancelled"));

const lastActivity = async (t: TestDb) =>
  (await t.run((ctx) => ctx.db.query("activityLogs").order("desc").first()))?.message;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("making a link", () => {
  test("the link is written down first, without the customer's full phone or email", async () => {
    const { finance, invoiceId, t } = await office();
    const prepared = await prepare(finance, invoiceId);
    expect(prepared).toMatchObject({
      customerEmail: EMAIL,
      customerPhone: `+91${PHONE}`,
      status: "creating",
      url: null,
    });
    // The test database moves the clock on by a millisecond or so for each write.
    expect(prepared.expiresAt - NOW - 7 * DAY).toBeLessThan(100);
    expect(prepared.linkId).toMatch(/^cit_[a-f0-9]{32}$/);

    const stored = await t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("paymentLinks").collect(),
        await ctx.db.query("activityLogs").collect(),
      ])
    );
    expect(stored).not.toContain(PHONE);
    expect(stored).not.toContain("customer.name");
    // Kept instead: a value only our secret can make again, so numbers cannot be tried against it.
    const hmac = async (secret: string) => {
      const label = new TextEncoder().encode(`citius-payment-link-recipient-v1:${secret}`);
      const key = await crypto.subtle.importKey(
        "raw",
        await crypto.subtle.digest("SHA-256", label),
        { hash: "SHA-256", name: "HMAC" },
        false,
        ["sign"]
      );
      const text = JSON.stringify([FORM.clientRequestId, `+91${PHONE}`, EMAIL]);
      const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    };
    const { recipientDigest } = await linkOf(t, prepared.id);
    expect(recipientDigest).toBe(await hmac(SECRET));
    expect(recipientDigest).not.toBe(await hmac("another secret"));

    await created(finance, prepared.id);
    const { canManage, enabled, links } = await finance.query(api.crm.paymentLinks.listForInvoice, {
      invoiceId,
    });
    expect({ canManage, enabled, links }).toEqual({
      canManage: true,
      enabled: true,
      links: [
        {
          amountMinor: 25_000,
          canCancel: true,
          checkedAfterEnd: false,
          createdAt: new Date(prepared.expiresAt - 7 * DAY).toISOString(),
          createdByName: "farah",
          customerName: "Synthetic Customer",
          expiresAt: new Date(prepared.expiresAt).toISOString(),
          id: prepared.id,
          paidInOtherCurrency: null,
          purpose: "Deposit for the synthetic trip",
          receivedMinor: 0,
          refundedMinor: 0,
          sentTo: {
            email: true,
            emailHint: "c•••@example.invalid",
            phoneEnding: "3210",
            sms: true,
          },
          status: "active",
          url: "https://payments.example.invalid/one",
        },
      ],
    });
  });

  test("sending the same form again gives the same link and key, and other details are refused", async () => {
    const { finance, invoiceId, t } = await office();
    const first = await prepare(finance, invoiceId);
    vi.setSystemTime(NOW + 60_000);
    const again = await prepare(finance, invoiceId);
    expect(again).toEqual(first);
    expect(await refusal(prepare(finance, invoiceId, { amountMinor: 30_000 }))).toMatchObject({
      status: 409,
    });
    await created(finance, first.id);
    expect(await prepare(finance, invoiceId)).toMatchObject({
      id: first.id,
      status: "active",
      url: "https://payments.example.invalid/one",
    });
    expect(await t.run((ctx) => ctx.db.query("paymentLinks").collect())).toHaveLength(1);
  });

  test.each<[string, Partial<Form>]>([
    ["another phone with the same last four digits", { customerPhone: "9123453210" }],
    ["another email with the same first letter", { customerEmail: "cousin@example.invalid" }],
    ["no email", { customerEmail: undefined, sendEmail: false }],
    ["another name", { customerName: "Synthetic Cousin" }],
    ["another amount", { amountMinor: 25_001 }],
    ["another purpose", { purpose: "Balance for the synthetic trip" }],
    ["another expiry", { expiresInDays: 8 }],
    ["no text", { sendSms: false }],
    ["no email sent", { sendEmail: false }],
  ])(
    "the same request with %s is refused, and says the first link may be out",
    async (_name, form) => {
      const { finance, invoiceId, t } = await office();
      const { id } = await prepare(finance, invoiceId);
      for (const settle of [() => undefined, () => created(finance, id)]) {
        await settle();
        const answer = await refusal(prepare(finance, invoiceId, form));
        expect(answer).toMatchObject({ newRequest: true, status: 409 });
        expect(answer.message).toContain(
          "may already have gone to the earlier phone number or email"
        );
        expect(answer.message).toContain("Press Check status on it below, and Cancel link");
      }
      expect(await linkOf(t, id)).toMatchObject({ createAttempts: 1, status: "active" });
    }
  );

  test("the same number and address written another way are the same request", async () => {
    const { finance, invoiceId } = await office();
    const first = await prepare(finance, invoiceId);
    const again = {
      customerEmail: " Customer.Name@example.invalid",
      customerPhone: "+91 98765-43210",
    };
    expect((await prepare(finance, invoiceId, again)).id).toBe(first.id);
  });

  test("a link without a record of who it was for is never taken for the same request", async () => {
    const { finance, invoiceId, t } = await office();
    const { id } = await prepare(finance, invoiceId);
    await t.run((ctx) => ctx.db.patch("paymentLinks", id, { recipientDigest: undefined }));
    expect(await refusal(prepare(finance, invoiceId))).toMatchObject({
      newRequest: true,
      status: 409,
    });
  });

  test("corrected details after a link that failed are not told that it may be out", async () => {
    const { finance, invoiceId } = await office();
    const { id } = await prepare(finance, invoiceId);
    await notCreated(finance, id, "refused");
    const answer = await refusal(prepare(finance, invoiceId, { customerPhone: "9123453210" }));
    expect(answer).toMatchObject({ newRequest: true, status: 409 });
    expect(answer.message).toContain("was not created");
  });

  test("open links count against what the invoice still owes", async () => {
    const { finance, invoiceId, t } = await office();
    expect(await refusal(prepare(finance, invoiceId, { amountMinor: 100_001 }))).toMatchObject({
      status: 409,
    });
    const first = await prepare(finance, invoiceId, { amountMinor: 60_000 });
    expect(
      await refusal(
        prepare(finance, invoiceId, { amountMinor: 40_001, clientRequestId: "request-0002" })
      )
    ).toMatchObject({ status: 409 });
    await prepare(finance, invoiceId, { amountMinor: 40_000, clientRequestId: "request-0002" });
    expect(await refusal(prepare(finance, invoiceId, { clientRequestId: "request-0003" }))).toEqual(
      refused(409, "This invoice's open payment links already cover what it still owes")
    );

    // A cancelled link gives its share back; a paid one has already lowered the balance.
    await finance.mutation(api.crm.paymentLinks.recordStatus, {
      byStaff: true,
      id: first.id,
      serverSecret: SECRET,
      status: "cancelled",
    });
    await prepare(finance, invoiceId, { amountMinor: 60_000, clientRequestId: "request-0003" });
    expect(await lastActivity(t)).toContain("payment link cancelled");
  });

  test.each<[string, Partial<Form>]>([
    ["less than one rupee", { amountMinor: 99 }],
    ["a part of a paisa", { amountMinor: 25_000.5 }],
    ["no days", { expiresInDays: 0 }],
    ["31 days", { expiresInDays: 31 }],
    ["part of a day", { expiresInDays: 1.5 }],
    ["a phone that is too short", { customerPhone: "98765" }],
    ["a landline without its country", { customerPhone: "0221234567" }],
    ["an address that is not one", { customerEmail: "customer" }],
    ["email chosen without an address", { customerEmail: undefined }],
    ["no name", { customerName: " " }],
    ["no purpose", { purpose: "" }],
    ["too long a purpose", { purpose: "x".repeat(501) }],
    ["an unusable request id", { clientRequestId: "short" }],
  ])("refuses %s and writes nothing", async (_name, form) => {
    const { finance, invoiceId, t } = await office();
    expect(await refusal(prepare(finance, invoiceId, form))).toMatchObject({ status: 400 });
    expect(await t.run((ctx) => ctx.db.query("paymentLinks").collect())).toEqual([]);
  });

  test("after a link's end, staff check it before they make another", async () => {
    const { finance, invoiceId, t } = await office();
    const first = await prepare(finance, invoiceId, { amountMinor: 60_000 });
    await created(finance, first.id);
    vi.setSystemTime(first.expiresAt + DAY);
    const second = (amountMinor: number, clientRequestId = "request-0002") =>
      prepare(finance, invoiceId, { amountMinor, clientRequestId });
    // However little is asked for: the customer may have paid the first one just before its end.
    const answer = await refusal(second(100));
    expect(answer).toMatchObject({ status: 409 });
    expect(answer).not.toHaveProperty("newRequest");
    expect(answer.message).toContain("Press Check status on it below before you make another");
    const checked = async () =>
      (await finance.query(api.crm.paymentLinks.listForInvoice, { invoiceId })).links.find(
        ({ id }) => id === first.id
      )?.checkedAfterEnd;
    expect(await checked()).toBe(false);

    // Checked, and Cashfree still has it open or paid: what it asks for stays reserved.
    await created(finance, first.id);
    expect(await checked()).toBe(true);
    expect((await linkOf(t, first.id)).status).toBe("active");
    expect((await refusal(second(40_001))).message).toContain("Ask for at most");
    await second(40_000);
    // Checked, and closed: all of it can be asked for again.
    await recordStatus(finance, first.id, "expired");
    await second(60_000, "request-0003");
  });

  test("a check before a link's end does not count as one after it", async () => {
    const { finance, invoiceId } = await office();
    const first = await prepare(finance, invoiceId);
    await created(finance, first.id);
    vi.setSystemTime(first.expiresAt - 1000);
    await created(finance, first.id);
    vi.setSystemTime(first.expiresAt + 1000);
    expect(
      (await refusal(prepare(finance, invoiceId, { clientRequestId: "request-0002" }))).message
    ).toContain("Press Check status");
  });

  test("a settled invoice is said to be settled, not to need a check", async () => {
    const { finance, invoiceId } = await office();
    const first = await prepare(finance, invoiceId);
    vi.setSystemTime(first.expiresAt + DAY);
    await finance.mutation(api.crm.finance.updateInvoice, { invoiceId, receivedAmount: 1000 });
    expect(await refusal(prepare(finance, invoiceId, { clientRequestId: "request-0002" }))).toEqual(
      refused(409, "This invoice has nothing left to pay")
    );
  });

  test("a full number from another country is kept as it is", async () => {
    const { finance, invoiceId } = await office();
    const prepared = await prepare(finance, invoiceId, { customerPhone: "+44 7911 123456" });
    expect(prepared.customerPhone).toBe("+447911123456");
  });

  test("the switch stops new links, but not looking after the ones there are", async () => {
    const { finance, invoiceId, t } = await office();
    const { id } = await prepare(finance, invoiceId);
    await created(finance, id);
    await switchLinks(t, "disabled");
    expect(await refusal(prepare(finance, invoiceId, { clientRequestId: "request-0002" }))).toEqual(
      refused(503, "Payment links are switched off. Nothing was sent")
    );
    expect(
      await finance.query(api.crm.paymentLinks.getForStaffAction, { id, serverSecret: SECRET })
    ).toMatchObject({ status: "active" });
    const listed = await finance.query(api.crm.paymentLinks.listForInvoice, { invoiceId });
    expect(listed).toMatchObject({ enabled: false, links: [{ canCancel: true }] });
  });
});

describe("who may", () => {
  test("only finance managers make or touch links, and other staff see none", async () => {
    const { finance, invoiceId, t } = await office();
    const { id } = await prepare(finance, invoiceId);
    const sales = await person(t, "sana", ["Sales"]);
    const asked = { id, serverSecret: SECRET };
    expect(await refusal(prepare(sales, invoiceId, { clientRequestId: "request-0002" }))).toBe(
      "FORBIDDEN"
    );
    expect(await refusal(sales.query(api.crm.paymentLinks.getForStaffAction, asked))).toBe(
      "FORBIDDEN"
    );
    expect(await refusal(sales.query(api.crm.paymentLinks.listForInvoice, { invoiceId }))).toBe(
      "FORBIDDEN"
    );
    expect(await refusal(t.query(api.crm.paymentLinks.listForInvoice, { invoiceId }))).toBe(
      "FORBIDDEN"
    );
  });

  test("a signed-in browser without the server's secret can do none of it", async () => {
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    const links = api.crm.paymentLinks;
    const serverSecret = "a guess";
    const attempts = [
      finance.mutation(links.prepare, { ...FORM, invoiceId, serverSecret }),
      finance.query(links.getForStaffAction, { id, serverSecret }),
      finance.mutation(links.recordCreated, { id, serverSecret, url: "https://x.invalid" }),
      finance.mutation(links.recordCreateFailed, { id, reason: "refused", serverSecret }),
      finance.mutation(links.recordStatus, { byStaff: true, id, serverSecret, status: "expired" }),
      finance.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, {
        event: { amountMinor: 1, kind: "link_order", linkId, orderId: "o" },
        serverSecret,
      }),
    ];
    for (const answer of await Promise.all(attempts.map(refusal))) {
      expect(answer).toBe("Invalid payment mutation secret");
    }
    expect((await linkOf(t, id)).status).toBe("creating");
  });
});

describe("cancelling in the activity log", () => {
  test("a link that was paid first is not said to be cancelled", async () => {
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    await created(finance, id);
    await pay(t, linkId, 25_000);
    expect(await recordStatus(finance, id, "cancelled")).toEqual({ status: "paid" });
    expect(await cancellations(t)).toEqual([]);
  });

  test("a cancelled link is said to be cancelled once, also when Cashfree's notice came first", async () => {
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    await created(finance, id);
    await notify(t, { kind: "link_status", linkId, status: "cancelled" });
    expect(await cancellations(t)).toEqual([]);
    await recordStatus(finance, id, "cancelled");
    await recordStatus(finance, id, "cancelled");
    expect(await cancellations(t)).toHaveLength(1);
  });
});

describe("a create request that broke off", () => {
  const failed = notCreated;

  test("a refusal settles the first attempt only: an earlier one may have made the link", async () => {
    const { finance, invoiceId } = await office();
    const once = await prepare(finance, invoiceId);
    expect(await failed(finance, once.id, "refused")).toEqual({ status: "failed" });

    const twice = { clientRequestId: "request-0002" };
    const { id } = await prepare(finance, invoiceId, twice);
    await prepare(finance, invoiceId, twice);
    expect(await failed(finance, id, "refused")).toEqual({ status: "creating" });
  });

  test("a missing link is given up only once no request can still be on its way", async () => {
    const { finance, invoiceId } = await office();
    const { id } = await prepare(finance, invoiceId);
    vi.setSystemTime(NOW + 2 * 60_000 - 1000);
    expect(await failed(finance, id, "not_found")).toEqual({ status: "creating" });
    vi.setSystemTime(NOW + 2 * 60_000 + 1000);
    expect(await failed(finance, id, "not_found")).toEqual({ status: "failed" });
    // Given up in error all the same: what Cashfree has decides.
    expect(await created(finance, id)).toEqual({ status: "active" });
  });

  test("money counts whatever the link's status says", async () => {
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    await failed(finance, id, "refused");
    expect(await pay(t, linkId, 25_000)).toEqual({ outcome: "applied" });
    expect(await linkOf(t, id)).toMatchObject({ receivedMinor: 25_000, status: "paid" });
    expect(await failed(finance, id, "refused")).toEqual({ status: "paid" });
  });
});

describe("money on the invoice", () => {
  test("a payment lowers the balance once and says so in the activity", async () => {
    const { finance, invoiceId, t } = await office();
    const { linkId } = await prepare(finance, invoiceId);
    expect(await pay(t, linkId, 25_000)).toEqual({ outcome: "applied" });
    expect(await pay(t, linkId, 25_000)).toEqual({ outcome: "duplicate" });
    expect(await invoiceOf(t, invoiceId)).toMatchObject({
      balanceAmount: 750,
      hasOutstandingBalance: true,
      receivedAmount: 250,
      status: "Part Paid",
    });
    await pay(t, linkId, 75_000, "pay-2");
    expect(await invoiceOf(t, invoiceId)).toMatchObject({
      balanceAmount: 0,
      hasOutstandingBalance: false,
      receivedAmount: 1000,
      status: "Paid",
    });
    const paid = (await activityOf(t)).filter((line) => line.includes("received by payment link"));
    expect(paid).toHaveLength(2);
  });

  test("a hand edit stands, and the next payment is added to it", async () => {
    const { finance, invoiceId, t } = await office();
    const { linkId } = await prepare(finance, invoiceId);
    await pay(t, linkId, 25_000);
    await finance.mutation(api.crm.finance.updateInvoice, { invoiceId, receivedAmount: 400.5 });
    await pay(t, linkId, 10_025, "pay-2");
    expect(await invoiceOf(t, invoiceId)).toMatchObject({
      balanceAmount: 499.25,
      receivedAmount: 500.75,
    });
  });

  test("a refund of money staff had already taken off stops at 0, and is told", async () => {
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    await pay(t, linkId, 25_000);
    await finance.mutation(api.crm.finance.updateInvoice, { invoiceId, receivedAmount: 100 });
    await notify(t, {
      amountMinor: 25_000,
      automatic: false,
      kind: "refund",
      paymentId: "pay-1",
      refundId: "refund-1",
    });
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ balanceAmount: 1000, receivedAmount: 0 });
    expect(await linkOf(t, id)).toMatchObject({
      receivedMinor: 0,
      refundedMinor: 25_000,
      status: "refunded",
      unappliedRefundMinor: 15_000,
    });
    expect(await lastActivity(t)).toMatch(/150.* was already off the received amount/);
  });

  test("money for nobody we know is kept, credited to no one, and joins when its link is named", async () => {
    const { finance, invoiceId, t } = await office();
    const { linkId } = await prepare(finance, invoiceId);
    const payment = {
      amountMinor: 25_000,
      currency: "INR",
      kind: "payment",
      orderId: "order-late",
      paymentId: "pay-late",
    } as const;
    expect(await notify(t, payment)).toEqual({ outcome: "unmatched" });
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 0 });
    expect(await pay(t, "cit_someone_else", 500, "pay-other")).toEqual({ outcome: "unmatched" });
    const named = {
      amountMinor: 25_000,
      kind: "link_order",
      linkId,
      orderId: "order-late",
    } as const;
    expect(await notify(t, named)).toEqual({ outcome: "applied" });
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 250 });
  });

  test.each(["0000", "zzzz"])(
    "an order also named by a link we never made (%s) still pays our link, and is reported",
    async (stray) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const payment = {
        amountMinor: 25_000,
        currency: "INR",
        kind: "payment",
        linkId: stray,
        orderId: "order-1",
        paymentId: "pay-1",
      } as const;
      for (const paymentFirst of [true, false]) {
        const { finance, invoiceId, t } = await office();
        const { linkId } = await prepare(finance, invoiceId);
        const order = {
          amountMinor: 25_000,
          kind: "link_order",
          linkId,
          orderId: "order-1",
        } as const;
        logged.mockClear();
        await notify(t, paymentFirst ? payment : order);
        await notify(t, paymentFirst ? order : payment);
        expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 250 });
        const ids = [stray, linkId].sort().join();
        expect(logged.mock.calls).toEqual([
          [`Cashfree named 2 payment links for order order-1: ${ids}`],
        ]);
      }
    }
  );

  test("a payment told twice with two link ids belongs to the link that is ours", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { finance, invoiceId, t } = await office();
    const { linkId } = await prepare(finance, invoiceId);
    await pay(t, "stray", 25_000);
    await pay(t, linkId, 25_000);
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 250 });
    // The other way round the first, which is ours, stands.
    await pay(t, linkId, 10_000, "pay-2");
    await pay(t, "stray", 10_000, "pay-2");
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 350 });
  });

  test("another currency is kept but never added to a rupee invoice", async () => {
    const { finance, invoiceId, t } = await office();
    const { linkId } = await prepare(finance, invoiceId);
    await notify(t, {
      amountMinor: 25_000,
      currency: "USD",
      kind: "payment",
      linkId,
      orderId: "order-usd",
      paymentId: "pay-usd",
    });
    expect(await invoiceOf(t, invoiceId)).toMatchObject({ receivedAmount: 0 });
    expect(await t.run((ctx) => ctx.db.query("paymentLinkFacts").collect())).toHaveLength(1);
  });
});

describe("deleting", () => {
  const remove = (actor: Actor, invoiceId: Id<"invoices">) =>
    actor.mutation(api.crm.finance.removeInvoice, { invoiceId });

  test("an invoice and its Job Card stay while a link is open, and for good once one was paid", async () => {
    const { finance, invoiceId, jobCardId, t } = await office();
    const admin = await person(t, "asha", ["Admin"]);
    const removeJob = () => admin.mutation(api.crm.jobCards.remove, { jobCardId });
    const { id, linkId } = await prepare(finance, invoiceId);
    expect(await refusal(remove(finance, invoiceId))).toBe(
      "This invoice has an open payment link. Cancel the link first, then delete the invoice"
    );
    expect(await refusal(removeJob())).toBe(
      "This Job Card has an open payment link. Cancel the link first, then delete the Job Card"
    );
    await finance.mutation(api.crm.paymentLinks.recordStatus, {
      byStaff: true,
      id,
      serverSecret: SECRET,
      status: "cancelled",
    });
    await pay(t, linkId, 25_000);
    await notify(t, {
      amountMinor: 25_000,
      automatic: false,
      kind: "refund",
      paymentId: "pay-1",
      refundId: "refund-1",
    });
    expect(await refusal(remove(finance, invoiceId))).toBe(
      "This invoice has a payment made by payment link, so it cannot be deleted"
    );
    expect(await refusal(removeJob())).toBe(
      "This Job Card has a payment made by payment link, so it cannot be deleted"
    );
    expect(await invoiceOf(t, invoiceId)).not.toBeNull();
  });

  test("a link Cashfree does not know is closed after its end, and stops holding the invoice", async () => {
    const { finance, invoiceId, t } = await office();
    const { expiresAt, id } = await prepare(finance, invoiceId);
    await created(finance, id);
    vi.setSystemTime(expiresAt - 1000);
    expect(await notCreated(finance, id, "not_found")).toEqual({ status: "active" });
    vi.setSystemTime(expiresAt + 1000);
    expect(await notCreated(finance, id, "refused")).toEqual({ status: "active" });
    expect(await refusal(remove(finance, invoiceId))).toContain("has an open payment link");
    expect(await notCreated(finance, id, "not_found")).toEqual({ status: "expired" });
    expect(await lastActivity(t)).toContain("closed after its time");
    await remove(finance, invoiceId);
    expect(await invoiceOf(t, invoiceId)).toBeNull();
  });

  test("a paid link Cashfree no longer knows stays paid", async () => {
    const { finance, invoiceId, t } = await office();
    const { expiresAt, id, linkId } = await prepare(finance, invoiceId);
    await created(finance, id);
    await pay(t, linkId, 25_000);
    vi.setSystemTime(expiresAt + DAY);
    expect(await notCreated(finance, id, "not_found")).toEqual({ status: "paid" });
  });

  test("an invoice whose only link was cancelled unpaid can go; late money stays on the link", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { finance, invoiceId, t } = await office();
    const { id, linkId } = await prepare(finance, invoiceId);
    await finance.mutation(api.crm.paymentLinks.recordStatus, {
      byStaff: true,
      id,
      serverSecret: SECRET,
      status: "cancelled",
    });
    await remove(finance, invoiceId);
    expect(await pay(t, linkId, 25_000)).toEqual({ outcome: "applied" });
    expect(await linkOf(t, id)).toMatchObject({ receivedMinor: 25_000, status: "paid" });
    expect(console.error).toHaveBeenCalledOnce();
  });
});
