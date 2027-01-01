import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import { fromPartial } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handleCashfreeWebhook } from "@/app/api/webhooks/cashfree/route";
import type { CashfreeConfig } from "@/lib/cashfree/client";
import {
  FAKE_CASHFREE_SETTINGS,
  FakeCashfreeLinks,
  type FakeRefundStatus,
  type LinkFault,
} from "@/lib/cashfree/fakeCashfreeLinks.fixture";
import { isJsonObject, type JsonObject } from "@/lib/jsonValue";
import { handlePayInvoice, handlePaymentStatus } from "./customerGateway";
import {
  handleCancelPaymentLink,
  handleCheckPaymentLink,
  handleCloseOutdatedLinks,
  handleCreatePaymentLink,
  type PaymentLinkDeps,
} from "./gateway";

/**
 * A customer paying their own invoice, as they go through it: the real routes for the customer, for
 * staff and for Cashfree's notices, over the real Convex functions. Only Cashfree is pretend, and
 * it loses, repeats, delays and reorders as asked. Every person, trip and payment is made up.
 */

const NOW = Date.parse("2026-12-31T06:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SECRET = "synthetic-payment-secret";
const ISSUER = "https://citius.test";
const CUSTOMER_CONTROL = "payments.customer_invoice_payments";
const STAFF_CONTROL = "payments.cashfree_payment_links";
const ENV = fromPartial<NodeJS.ProcessEnv>({
  ...FAKE_CASHFREE_SETTINGS,
  NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
  NODE_ENV: "test",
  PAYMENT_MUTATION_SECRET: SECRET,
  SITE_URL: ISSUER,
});
/** The agreed price of the invoice, and what has come in, in rupees. */
const AGREED = 250_000;
const RECEIVED = 100_000;
const DUE = 150_000;
const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const CONVEX_ID = /^[a-z0-9;]+$/i;

type Person = "asha" | "farah" | "ravi" | "stranger";

interface Reply {
  code?: string;
  error?: string;
  http: number;
  message?: string;
  payment?: {
    amountMinor: number;
    currency: string;
    expiresAt: string;
    madeBy: string;
    message?: string;
    openUrl: string | null;
    paymentId: string;
    refundPendingMinor?: number;
    state: string;
  };
  paymentId?: string;
}

const linkIdOf = (reply: Reply) => reply.payment?.openUrl?.split("/links/")[1] ?? "";

async function agency() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const cashfree = new FakeCashfreeLinks();
  const tokenOf = (person: Person) => `${ISSUER}|${person}`;
  const ids = await t.run(async (ctx) => {
    const at = { createdAt: NOW, updatedAt: NOW };
    const admin = { updatedAt: NOW, updatedBy: "admin", updatedByName: "Synthetic Admin" };
    await ctx.db.insert("authIdentityLinks", {
      ...at,
      canonicalAuthUserId: tokenOf("farah"),
      legacyAuthUserId: "farah",
      status: "linked",
    });
    await ctx.db.insert("staffUsers", {
      ...at,
      active: true,
      authUserId: tokenOf("farah"),
      email: "farah@example.invalid",
      emailNormalized: "farah@example.invalid",
      name: "Farah",
      roles: ["Finance"],
    });
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "admin",
      activatedByName: "Synthetic Admin",
      key: "global",
      reason: "Synthetic activation.",
      revision: 1,
    });
    for (const key of [CUSTOMER_CONTROL, STAFF_CONTROL] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: two rows.
      await ctx.db.insert("operationalControlStates", {
        ...admin,
        key,
        reason: "Synthetic decision.",
        revision: 1,
        state: "enabled",
      });
    }
    const queryId = await ctx.db.insert("queries", {
      ...at,
      clientName: "Example Family",
      contractingStatus: "Order Confirmed",
      createdBy: "someone",
      paxCount: 2,
      queryCode: "Q-1",
      queryType: "FIT",
      salesStatus: "Order Confirmed",
      travelType: "Domestic Travel",
    });
    const proposalId = await ctx.db.insert("proposals", {
      ...at,
      clientName: "Example Family",
      createdBy: "someone",
      itinerarySummary: "Kailash",
      preparedBy: "someone",
      proposalCode: "P-1",
      queryId,
      sellingPrice: AGREED / 2,
      status: "Sent",
    });
    const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
      ...at,
      airfarePerPax: 0,
      confirmedPax: 2,
      createdBy: "someone",
      landCostPerPax: 0,
      profitPerPax: 0,
      proposalId,
      queryId,
      sellingPricePerPax: AGREED / 2,
      travelStartDate: "2027-06-10",
      visaCostPerPax: 0,
    });
    await ctx.db.patch("queries", queryId, { confirmedOfferId });
    const jobCardId = await ctx.db.insert("jobCards", {
      ...at,
      clientName: "Example Family",
      confirmedPax: 2,
      createdBy: "someone",
      jobCode: "JC-1",
      queryId,
      status: "Open",
    });
    // A public trip with a list price, which no invoice may ever be asked for.
    await ctx.db.insert("trips", {
      ...at,
      availableSeats: 10,
      endDate: "2027-06-18",
      isActive: true,
      name: "Fixture Yatra",
      priceInr: 9_990_000,
      priceUsd: 99_000,
      slug: "fixture",
      startDate: "2027-06-10",
      totalSeats: 10,
    });
    const invoice = {
      ...at,
      balanceAmount: DUE,
      createdBy: "someone",
      dueDate: "2027-01-15",
      expectedAmount: AGREED,
      hasOutstandingBalance: true,
      jobCardId,
      receivedAmount: RECEIVED,
    };
    const invoiceId = await ctx.db.insert("invoices", {
      ...invoice,
      invoiceNumber: "INV-1",
      status: "Part Paid",
    });
    const draftId = await ctx.db.insert("invoices", {
      ...invoice,
      invoiceNumber: "INV-2",
      status: "Draft",
    });
    for (const [person, role] of [
      ["asha", "organizer"],
      ["ravi", "traveller"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: two people.
      await ctx.db.insert("userProfiles", {
        ...at,
        authUserId: tokenOf(person),
        email: `${person}@example.invalid`,
        name: `${person} Example`,
        phoneNumber: "+919999900001",
      });
      await ctx.db.insert("customerJourneyEntitlements", {
        ...at,
        authUserId: tokenOf(person),
        capabilities: ["view_confirmed_trip"],
        confirmedOfferId,
        queryId,
        role,
        source: "crm_operator_grant",
      });
    }
    return { confirmedOfferId, draftId, invoiceId };
  });
  const as = (person: Person) =>
    t.withIdentity({
      email: `${person}@example.invalid`,
      issuer: ISSUER,
      subject: person,
      tokenIdentifier: tokenOf(person),
    });

  /** Awaited before and after every call a route makes, to let something else happen there. */
  const hooks = { between: () => Promise.resolve() };
  function hooked<Args extends unknown[], Result>(call: (...args: Args) => Promise<Result>) {
    return async (...args: Args) => {
      await hooks.between();
      const result = await call(...args);
      await hooks.between();
      return result;
    };
  }
  /** The person's own connection, whichever way the token reached the route. */
  const deps = (person: Person | null) =>
    fromPartial<PaymentLinkDeps>({
      callCashfree: hooked((_config: CashfreeConfig, input: Parameters<typeof cashfree.call>[0]) =>
        cashfree.call(input)
      ),
      env: ENV,
      read: hooked(person ? as(person).query : t.query),
      send: hooked(person ? as(person).mutation : t.mutation),
      tokenFor: () => Promise.resolve(person && `token-of-${person}`),
    });
  const request = (body?: JsonObject, headers: Record<string, string> = { origin: ISSUER }) =>
    new Request(`${ISSUER}/api/account/invoice-payments`, {
      body: body && JSON.stringify(body),
      headers,
      method: "POST",
    });
  const read = async (response: Response): Promise<Reply> => ({
    ...(await response.json()),
    http: response.status,
  });
  let staffPresses = 0;
  return {
    as,
    cashfree,
    deps,
    fail: (): never => {
      throw new Error("The test expected a link");
    },
    hooks,
    ids,
    onlyLink: async () => {
      const [link, ...more] = await t.run((ctx) => ctx.db.query("paymentLinks").collect());
      if (!link || more.length > 0) {
        throw new Error("Expected one link");
      }
      return link._id;
    },
    pay: async (
      body: JsonObject = {},
      person: Person | null = "asha",
      headers?: Record<string, string>
    ) =>
      await read(
        await handlePayInvoice(
          request({ invoiceId: ids.invoiceId, requestId: FIRST, ...body }, headers),
          deps(person)
        )
      ),
    request,
    run: t.run,
    /** Staff press New link, Check status or Cancel link. */
    staff: {
      cancel: async (id: Id<"paymentLinks">) =>
        await read(await handleCancelPaymentLink(request(), id, deps("farah"))),
      check: async (id: Id<"paymentLinks">) =>
        await read(await handleCheckPaymentLink(request(), id, deps("farah"))),
      /** What the workspace asks for right after such an edit. */
      closeOutdated: async (person: Person = "farah") => {
        const response = await handleCloseOutdatedLinks(
          request({ invoiceId: ids.invoiceId }),
          deps(person)
        );
        return { ...(await response.json()), http: response.status };
      },
      edit: (change: { expectedAmount?: number; receivedAmount?: number }) =>
        as("farah").mutation(api.crm.finance.updateInvoice, {
          invoiceId: ids.invoiceId,
          ...change,
        }),
      link: async (amount: number) => {
        staffPresses += 1;
        return await read(
          await handleCreatePaymentLink(
            request({
              amount,
              clientRequestId: `request-${String(staffPresses).padStart(4, "0")}`,
              customerName: "Asha Example",
              customerPhone: "9999900001",
              expiresInDays: 2,
              invoiceId: ids.invoiceId,
              purpose: "Balance",
              sendEmail: false,
              sendSms: true,
            }),
            deps("farah")
          )
        );
      },
      list: () =>
        as("farah").query(api.crm.paymentLinks.listForInvoice, { invoiceId: ids.invoiceId }),
    },
    state: () =>
      t.run(async (ctx) => {
        const invoice = await ctx.db.get("invoices", ids.invoiceId);
        if (!invoice) {
          throw new Error("The invoice is gone");
        }
        return { invoice, links: await ctx.db.query("paymentLinks").collect() };
      }),
    status: async (paymentId: string, person: Person | null = "asha") =>
      await read(await handlePaymentStatus(request(), paymentId, deps(person))),
    switchTo: (state: "disabled" | "enabled", key = CUSTOMER_CONTROL) =>
      t.run(async (ctx) => {
        const rows = await ctx.db.query("operationalControlStates").collect();
        for (const row of rows.filter((entry) => entry.key === key)) {
          // biome-ignore lint/performance/noAwaitInLoops: one row.
          await ctx.db.patch("operationalControlStates", row._id, { state });
        }
      }),
    webhook: async (notice: Request) => {
      const response = await handleCashfreeWebhook(notice, {
        confirmBookingByOrderId: () => Promise.reject(new Error("not a booking")),
        getServerSecret: () => SECRET,
        markPaymentFailedByOrderId: () => Promise.reject(new Error("not a booking")),
        markRefundedByPaymentId: () => Promise.reject(new Error("not a booking")),
        recordLinkEvent: (args) =>
          t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, args),
      });
      expect(response.status).toBe(200);
    },
  };
}
type Agency = Awaited<ReturnType<typeof agency>>;

async function deliver(a: Agency, linkId: string) {
  for (const notice of a.cashfree.paymentNotices(linkId)) {
    // biome-ignore lint/performance/noAwaitInLoops: Cashfree sends them one by one.
    await a.webhook(notice());
  }
}

let logged: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({
    ...FAKE_CASHFREE_SETTINGS,
    PAYMENT_MUTATION_SECRET: SECRET,
    SITE_URL: ISSUER,
  })) {
    vi.stubEnv(name, value);
  }
  logged = [];
  for (const method of ["error", "info", "log", "warn"] as const) {
    vi.spyOn(console, method).mockImplementation((...parts) => {
      logged.push(parts.map(String).join(" "));
    });
  }
  vi.stubGlobal("fetch", () => {
    throw new Error("Test forbids external requests");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("what is due", () => {
  const list = (a: Agency, person: Person, journeyId: string = a.ids.confirmedOfferId) =>
    a.as(person).query(api.customerPayments.listMyInvoices, { journeyId, referenceNow: NOW });

  test("the organizer sees the agreed price, what came in and what is due, and no draft", async () => {
    const a = await agency();
    await a.staff.link(50_000);
    expect(await list(a, "asha")).toEqual([
      {
        currency: "INR",
        dueDate: "2027-01-15",
        dueMinor: DUE * 100,
        id: a.ids.invoiceId,
        invoiceNumber: "INV-1",
        openPayments: [
          {
            amountMinor: 5_000_000,
            expiresAt: new Date(NOW + 2 * DAY).toISOString(),
            madeBy: "citius",
            paymentId: expect.stringMatching(CONVEX_ID),
            url: expect.stringContaining("https://payments-test.cashfree.com/links/"),
          },
        ],
        receivedMinor: RECEIVED * 100,
        totalMinor: AGREED * 100,
      },
    ]);
  });

  test("the way in is the organizer's alone, and only while switched on", async () => {
    const a = await agency();
    const journeys = (person: Person) =>
      a.as(person).query(api.customerPayments.listMyJourneys, {});
    expect(await journeys("asha")).toEqual([
      expect.objectContaining({ journeyId: a.ids.confirmedOfferId }),
    ]);
    expect(await journeys("ravi")).toEqual([]);
    expect(await journeys("stranger")).toEqual([]);
    const { payment } = await a.pay();
    const mine = () =>
      a.as("asha").query(api.customerPayments.getMyPayment, {
        paymentId: payment?.paymentId ?? "",
        referenceNow: NOW,
      });
    expect(await mine()).toMatchObject({ journeyId: a.ids.confirmedOfferId });
    await a.switchTo("disabled");
    expect(await journeys("asha")).toEqual([]);
    expect(await mine()).toMatchObject({ journeyId: a.ids.confirmedOfferId, state: "waiting" });
  });

  test("a traveller on the trip, another client and someone signed out get what nothing at all gets", async () => {
    const a = await agency();
    await a.pay();
    const { links } = await a.state();
    const paymentId = links[0]?._id ?? "";
    for (const person of ["ravi", "stranger"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: one person after the other.
      expect(await list(a, person)).toBeNull();
      const unknown = await a.pay({ invoiceId: "no-such-invoice" }, person);
      expect(unknown).toEqual({
        code: "not_found",
        error: "We could not find this invoice.",
        http: 404,
      });
      expect(await a.pay({}, person)).toEqual(unknown);
      expect(await a.status(paymentId, person)).toEqual(unknown);
      expect(await a.status("no-such-payment", person)).toEqual(unknown);
    }
    const signedOut = await a.pay({}, null);
    expect(signedOut).toMatchObject({ code: "signed_out", http: 401 });
    expect(await a.pay({ invoiceId: "no-such-invoice" }, null)).toEqual(signedOut);
    expect(await a.status(paymentId, null)).toEqual(signedOut);
    // The organizer cannot tell a draft from nothing either.
    expect(await a.pay({ invoiceId: a.ids.draftId })).toMatchObject({ code: "not_found" });
  });

  test("a withdrawn journey shows nothing any more", async () => {
    const a = await agency();
    await a.run(async (ctx) => {
      const rows = await ctx.db.query("customerJourneyEntitlements").collect();
      await Promise.all(
        rows.map((row) =>
          ctx.db.patch("customerJourneyEntitlements", row._id, { revokedAt: NOW - 1 })
        )
      );
    });
    expect(await list(a, "asha")).toBeNull();
    expect(await a.pay()).toMatchObject({ code: "not_found" });
  });

  test("a trip staff took away shows and takes no money, also through a grant that is still open", async () => {
    const a = await agency();
    await a.pay();
    const { links } = await a.state();
    await a.run(async (ctx) => {
      const [job, staff, grants] = await Promise.all([
        ctx.db.query("jobCards").first(),
        ctx.db.query("staffUsers").first(),
        ctx.db.query("customerJourneyEntitlements").collect(),
      ]);
      const organizer = grants.find(({ role }) => role === "organizer");
      if (!(job && organizer && staff)) {
        throw new Error("The fixture has no organizer");
      }
      await ctx.db.insert("customerTripAccessHolds", {
        authUserIds: [organizer.authUserId],
        emails: [],
        endedTripIds: [],
        jobCardId: job._id,
        takenAt: NOW,
        takenByName: "Synthetic",
        takenByStaffId: staff._id,
        takenReason: "Left the company",
      });
    });
    expect(await list(a, "asha")).toBeNull();
    expect(await a.pay()).toMatchObject({ code: "not_found" });
    expect(await a.status(links[0]?._id ?? "")).toMatchObject({ code: "not_found" });
  });

  test("an app trip id names the same journey", async () => {
    const a = await agency();
    const trip = await a.run(async (ctx) =>
      (await ctx.db.query("customerJourneyEntitlements").collect()).find(
        ({ role }) => role === "organizer"
      )
    );
    expect(await list(a, "asha", trip?._id ?? "")).toHaveLength(1);
  });
});

describe("the page to pay on", () => {
  test("asks for exactly what is due, whatever the browser sends or a trip costs", async () => {
    const a = await agency();
    const reply = await a.pay({
      amount: 1,
      amountMinor: 100,
      returnUrl: "https://attacker.example",
    });
    expect(reply).toMatchObject({
      http: 200,
      payment: { amountMinor: DUE * 100, currency: "INR", madeBy: "customer", state: "waiting" },
    });
    const link = a.cashfree.link(linkIdOf(reply));
    expect(link.amount).toBe(DUE);
    expect(link.body.link_meta).toEqual({
      notify_url: `${ISSUER}/api/webhooks/cashfree`,
      return_url: `${ISSUER}/account/payments?payment=${reply.payment?.paymentId}`,
    });
    // Cashfree texts and emails nobody: the customer is looking at the page.
    expect(link.body.link_notify).toEqual({ send_email: false, send_sms: false });
  });

  test("an open link from staff is the page, and with it no more than the rest can be asked", async () => {
    const a = await agency();
    expect(await a.staff.link(50_000)).toMatchObject({ http: 200 });
    const reply = await a.pay();
    expect(reply.payment).toMatchObject({ amountMinor: 5_000_000, madeBy: "citius" });
    expect(a.cashfree.links.size).toBe(1);
    expect(await a.staff.link(100_001)).toMatchObject({ http: 409 });
    expect(await a.staff.link(100_000)).toMatchObject({ http: 200 });

    a.cashfree.pay(linkIdOf(reply));
    await deliver(a, linkIdOf(reply));
    expect((await a.pay()).payment).toMatchObject({ amountMinor: 10_000_000, madeBy: "citius" });
  });

  test("once a staff link is paid, the customer is asked for what is left", async () => {
    const a = await agency();
    await a.staff.link(50_000);
    const first = await a.pay();
    a.cashfree.pay(linkIdOf(first));
    await deliver(a, linkIdOf(first));
    expect((await a.pay()).payment).toMatchObject({ amountMinor: 10_000_000, madeBy: "customer" });
  });

  test("staff see the customer's page in the list they have, and can cancel it", async () => {
    const a = await agency();
    await a.pay();
    const { links } = await a.staff.list();
    expect(links).toMatchObject([
      {
        amountMinor: DUE * 100,
        canCancel: true,
        createdByName: "asha Example (customer)",
        purpose: "Invoice INV-1",
        sentTo: { email: false, phoneEnding: "0001", sms: false },
        status: "active",
      },
    ]);
    expect(await a.staff.link(1000)).toMatchObject({ http: 409 });
    expect(await a.staff.cancel(await a.onlyLink())).toMatchObject({ http: 200 });
    expect(await a.staff.link(1000)).toMatchObject({ http: 200 });
    // The page of the first press is gone, and says so. A new press gets the staff link.
    expect(await a.pay()).toMatchObject({ code: "request_used", http: 409 });
    expect((await a.pay({ requestId: SECOND })).payment).toMatchObject({ amountMinor: 100_000 });
  });

  test("less is due since the page was opened: the old page closes, and a new one asks for less", async () => {
    const a = await agency();
    const old = await a.pay();
    await a.staff.edit({ receivedAmount: 200_000 });
    const reply = await a.pay({ requestId: SECOND });
    expect(reply.payment).toMatchObject({ amountMinor: 5_000_000, madeBy: "customer" });
    expect(a.cashfree.status(a.cashfree.link(linkIdOf(old)))).toBe("CANCELLED");
    expect(a.cashfree.payable()).toHaveLength(1);
  });

  test("a staff link for more than is due now is not handed out, and not cancelled behind staff's back", async () => {
    const a = await agency();
    await a.staff.link(DUE);
    await a.staff.edit({ receivedAmount: 200_000 });
    expect(await a.pay()).toMatchObject({ code: "link_out_of_date", http: 409 });
    expect(a.cashfree.payable()).toHaveLength(1);
  });

  test("nothing due, no phone, a bad request id: each says so and asks Cashfree nothing", async () => {
    const a = await agency();
    expect(await a.pay({ requestId: "asha@example.invalid" })).toMatchObject({
      code: "invalid_request",
      http: 400,
    });
    await a.run(async (ctx) => {
      const rows = await ctx.db.query("userProfiles").collect();
      await Promise.all(
        rows.map((row) => ctx.db.patch("userProfiles", row._id, { phoneNumber: "98765 43210" }))
      );
    });
    expect(await a.pay()).toMatchObject({ code: "phone_required", http: 400 });
    await a.staff.edit({ receivedAmount: AGREED });
    expect(await a.pay()).toMatchObject({ code: "nothing_due", http: 409 });
    expect(a.cashfree.requests).toEqual([]);
    expect((await a.state()).links).toEqual([]);
  });

  test("Cashfree refusing page after page stops, long before staff run out of links", async () => {
    const a = await agency();
    const codes: (string | undefined)[] = [];
    for (let index = 0; index < 7; index += 1) {
      a.cashfree.faults.push("refused");
      // biome-ignore lint/performance/noAwaitInLoops: one press after the other.
      const reply = await a.pay({ requestId: FIRST.replace("1", String(index)) });
      codes.push(reply.code);
      a.cashfree.faults.length = 0;
    }
    expect(codes).toEqual([
      ...Array.from({ length: 5 }, () => "provider_refused"),
      "too_many_tries",
      "too_many_tries",
    ]);
    expect(await a.staff.link(1000)).toMatchObject({ http: 200 });
  });
});

describe("once", () => {
  test("the same request twice at once: one link, the same reply", async () => {
    const a = await agency();
    const [left, right] = await Promise.all([a.pay(), a.pay()]);
    expect(left.http).toBe(200);
    expect(right).toEqual(left);
    expect(a.cashfree.links.size).toBe(1);
    expect((await a.state()).links).toHaveLength(1);
  });

  test("two tabs at once, each with its own id: one link", async () => {
    const a = await agency();
    const [left, right] = await Promise.all([a.pay(), a.pay({ requestId: SECOND })]);
    expect(left.http).toBe(200);
    expect(right).toEqual(left);
    expect(a.cashfree.links.size).toBe(1);
  });

  test("staff and customer at the same moment never ask for more than is due", async () => {
    const a = await agency();
    const [staff, customer] = await Promise.all([a.staff.link(DUE), a.pay()]);
    expect([staff.http, customer.http]).toContain(200);
    expect(a.cashfree.payable()).toHaveLength(1);
    expect((await a.pay({ requestId: SECOND })).payment?.amountMinor).toBe(DUE * 100);
    expect(a.cashfree.payable()).toHaveLength(1);
  });

  test.each<LinkFault>(["answer_lost", "busy", "request_lost"])(
    "%s, also for the look after it, then a retry: the same one link",
    async (fault) => {
      const a = await agency();
      a.cashfree.faults.push(fault, "request_lost");
      expect(await a.pay()).toMatchObject({ code: "provider_unavailable", http: 503 });
      const reply = await a.pay();
      expect(reply.http).toBe(200);
      expect(a.cashfree.links.size).toBe(1);
      const sent = a.cashfree.requests.filter(({ path }) => path === "/links");
      expect(new Set(sent.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1);
    }
  );

  test("a changed phone number after a lost answer finds the link that was made", async () => {
    const a = await agency();
    a.cashfree.faults.push("answer_lost", "request_lost");
    await a.pay();
    await a.run(async (ctx) => {
      const rows = await ctx.db.query("userProfiles").collect();
      await Promise.all(
        rows.map((row) => ctx.db.patch("userProfiles", row._id, { phoneNumber: "+919999900002" }))
      );
    });
    expect((await a.pay()).http).toBe(200);
    expect(a.cashfree.links.size).toBe(1);
  });

  test("paid, and the notice is late: the customer is not given another page", async () => {
    const a = await agency();
    const reply = await a.pay();
    a.cashfree.pay(linkIdOf(reply));
    for (const requestId of [FIRST, SECOND]) {
      // biome-ignore lint/performance/noAwaitInLoops: one tab after the other.
      expect(await a.pay({ requestId })).toMatchObject({
        code: "payment_processing",
        http: 409,
        paymentId: reply.payment?.paymentId,
      });
    }
    await a.staff.check(await a.onlyLink());
    // Also after the page's own time, and though a status check moved no money.
    vi.setSystemTime(NOW + 2 * DAY);
    expect(await a.pay({ requestId: SECOND })).toMatchObject({ code: "payment_processing" });
    expect(a.cashfree.links.size).toBe(1);

    await deliver(a, linkIdOf(reply));
    await deliver(a, linkIdOf(reply));
    expect((await a.state()).invoice).toMatchObject({
      balanceAmount: 0,
      receivedAmount: AGREED,
      status: "Paid",
    });
    expect(await a.pay()).toMatchObject({ code: "already_paid", http: 409 });
    expect(await a.pay({ requestId: SECOND })).toMatchObject({ code: "nothing_due" });
  });

  test("paid in dollars: nothing is added, and customer and staff are told what is true", async () => {
    const a = await agency();
    const reply = await a.pay();
    const paymentId = reply.payment?.paymentId ?? "";
    const linkId = linkIdOf(reply);
    const { receivedAmount } = (await a.state()).invoice;
    a.cashfree.pay(linkId);
    for (const notice of a.cashfree.paymentNotices(linkId, "USD").reverse()) {
      // biome-ignore lint/performance/noAwaitInLoops: Cashfree sends them one by one.
      await a.webhook(notice());
    }
    expect((await a.state()).invoice).toMatchObject({ receivedAmount });
    expect((await a.status(paymentId)).payment).toMatchObject({
      message: expect.stringContaining("not in Indian rupees"),
      openUrl: null,
      paidMinor: 0,
      state: "processing",
    });
    // Neither press gives another page: the money is with Citius already.
    expect(await a.pay()).toMatchObject({ code: "link_out_of_date" });
    expect(await a.pay({ requestId: SECOND })).toMatchObject({ code: "link_out_of_date" });
    const checked = await a.staff.check(await a.onlyLink());
    expect(checked.message).toContain(
      "paid in USD, and only payments in rupees are added automatically"
    );
    expect(checked.message).not.toContain("is added when");
    const { links } = await a.staff.list();
    expect(links).toMatchObject([{ canCancel: false, paidInOtherCurrency: { currency: "USD" } }]);
  });

  test("the notice comes before the reply was written down: the money counts once", async () => {
    const a = await agency();
    a.cashfree.faults.push("answer_lost", "request_lost");
    await a.pay();
    const [linkId = ""] = [...a.cashfree.links.keys()];
    a.cashfree.pay(linkId);
    await deliver(a, linkId);
    expect((await a.state()).invoice.receivedAmount).toBe(AGREED);
    expect(await a.pay()).toMatchObject({ code: "already_paid" });
  });

  test("an unpaid page that ran out is replaced by one", async () => {
    const a = await agency();
    const old = await a.pay();
    await vi.advanceTimersByTimeAsync(DAY);
    // The first try only settles the old page, and the press is over with it.
    expect(await a.pay()).toMatchObject({ code: "request_used" });
    const reply = await a.pay({ requestId: SECOND });
    expect(reply.http).toBe(200);
    expect(linkIdOf(reply)).not.toBe(linkIdOf(old));
    expect(a.cashfree.payable()).toHaveLength(1);
  });
});

describe("right after staff changed an invoice's sums", () => {
  const nothing = { closed: 0, http: 200, paid: 0, stillOpen: 0 };

  test.each([
    ["everything came by bank transfer", { receivedAmount: AGREED }],
    ["the price went down", { expectedAmount: AGREED - 50_000 }],
  ])("%s: the customer's open page cannot be paid any more", async (_label, change) => {
    const a = await agency();
    await a.pay();
    expect(await a.staff.closeOutdated()).toEqual(nothing);
    await a.staff.edit(change);
    expect(await a.staff.closeOutdated()).toEqual({ ...nothing, closed: 1 });
    expect(a.cashfree.payable()).toEqual([]);
    const { links } = await a.state();
    expect(links.map(({ status }) => status)).toEqual(["cancelled"]);
    expect(await a.staff.closeOutdated()).toEqual(nothing);
  });

  test("a link from staff ends when it alone asks for too much, and stays when it still fits", async () => {
    const a = await agency();
    await a.staff.link(100_000);
    await a.staff.edit({ receivedAmount: AGREED - 100_000 });
    expect(await a.staff.closeOutdated()).toEqual(nothing);
    expect(a.cashfree.payable()).toHaveLength(1);
    await a.staff.edit({ receivedAmount: AGREED - 99_999 });
    expect(await a.staff.closeOutdated()).toEqual({ ...nothing, closed: 1 });
    expect(a.cashfree.payable()).toEqual([]);
    // The rest can be paid at once, at the new sum.
    expect(await a.pay()).toMatchObject({ payment: { amountMinor: 9_999_900 } });
  });

  test("a payment that got there first is told, and no answer leaves the page open here", async () => {
    const a = await agency();
    await a.pay();
    const [page] = a.cashfree.payable();
    await a.staff.edit({ receivedAmount: AGREED });
    a.cashfree.faults.push("request_lost", "request_lost");
    expect(await a.staff.closeOutdated()).toEqual({ ...nothing, stillOpen: 1 });
    expect((await a.state()).links.map(({ status }) => status)).toEqual(["active"]);
    a.cashfree.pay(page?.id ?? a.fail());
    expect(await a.staff.closeOutdated()).toEqual({ ...nothing, paid: 1 });
  });

  test("nobody but staff who may change the invoice can end a page", async () => {
    const a = await agency();
    await a.pay();
    await a.staff.edit({ receivedAmount: AGREED });
    for (const person of ["asha", "ravi", "stranger"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: one person after the other.
      expect(await a.staff.closeOutdated(person)).toMatchObject({ http: 403 });
    }
    expect(a.cashfree.payable()).toHaveLength(1);
  });
});

describe("staff type in money by hand while pages are open", () => {
  /** Two staff links for half each, and a bank transfer that covers one of them. */
  async function halfTransferred() {
    const a = await agency();
    await a.staff.link(75_000);
    vi.advanceTimersByTime(1000);
    await a.staff.link(75_000);
    await a.staff.edit({ receivedAmount: RECEIVED + 75_000 });
    const [older = "", newer = ""] = a.cashfree.payable().map(({ id }) => id);
    return { a, newer, older };
  }
  const shown = async (a: Agency) => {
    const [invoice] =
      (await a.as("asha").query(api.customerPayments.listMyInvoices, {
        journeyId: a.ids.confirmedOfferId,
        referenceNow: Date.now(),
      })) ?? [];
    return invoice?.openPayments;
  };

  test("two staff links for more than is due together: neither is handed out or shown", async () => {
    const { a } = await halfTransferred();
    expect(await a.pay()).toMatchObject({ code: "link_out_of_date", http: 409 });
    expect(await shown(a)).toEqual([]);
    const { links } = await a.state();
    for (const link of links) {
      // biome-ignore lint/performance/noAwaitInLoops: one link after the other.
      expect((await a.status(link._id)).payment).toMatchObject({ openUrl: null });
    }
    // Staff's links are theirs to cancel. Once one is gone, the other is right again.
    expect(a.cashfree.payable()).toHaveLength(2);
    await a.staff.cancel(links[0]?._id ?? a.fail());
    expect((await a.pay()).payment).toMatchObject({ amountMinor: 7_500_000, madeBy: "citius" });
    expect(await shown(a)).toHaveLength(1);
  });

  test.each(["older", "newer"] as const)(
    "the %s of them is paid and its notice is late: the other is not handed out",
    async (which) => {
      const { a, ...links } = await halfTransferred();
      a.cashfree.pay(links[which]);
      expect(await a.pay()).toMatchObject({ code: "payment_processing", http: 409 });
      await deliver(a, links[which]);
      expect((await a.state()).invoice.receivedAmount).toBe(AGREED);
      expect(await a.pay({ requestId: SECOND })).toMatchObject({ code: "nothing_due" });
    }
  );

  test("another open link that Cashfree does not answer for: no page yet", async () => {
    const a = await agency();
    await a.staff.link(50_000);
    await a.staff.link(50_000);
    a.cashfree.faults.push("request_lost");
    expect(await a.pay()).toMatchObject({ code: "payment_unconfirmed", http: 409 });
    expect((await a.pay()).payment).toMatchObject({ amountMinor: 5_000_000 });
  });

  test("a new page is not asked for beside a link that is still being made", async () => {
    const a = await agency();
    a.cashfree.faults.push("answer_lost", "request_lost");
    await a.pay();
    // Staff raise the price and send a link for the difference, then take the raise back.
    await a.staff.edit({ expectedAmount: AGREED + 50_000 });
    expect(await a.staff.link(50_000)).toMatchObject({ http: 200 });
    await a.staff.edit({ expectedAmount: AGREED });
    const reply = await a.pay();
    expect(a.cashfree.payable().reduce((sum, { amount }) => sum + amount, 0)).toBeLessThanOrEqual(
      DUE
    );
    expect(reply.code ?? reply.payment?.madeBy).toBe("request_used");
    expect((await a.pay({ requestId: SECOND })).payment).toMatchObject({
      amountMinor: 5_000_000,
      madeBy: "citius",
    });
  });

  test.each<[string, number]>([
    ["everything", AGREED],
    ["a part", RECEIVED + 50_000],
  ])("%s by hand: pressing Pay closes the customer's old page first", async (_label, received) => {
    const a = await agency();
    const old = await a.pay();
    await a.staff.edit({ receivedAmount: received });
    vi.advanceTimersByTime(5 * 60 * MINUTE);
    const reply = await a.pay({ requestId: SECOND });
    expect(a.cashfree.status(a.cashfree.link(linkIdOf(old)))).toBe("CANCELLED");
    expect(reply.code ?? reply.payment?.amountMinor).toBe(
      received === AGREED ? "nothing_due" : 10_000_000
    );
    expect((await a.staff.list()).links.map(({ status }) => status)).toContain("cancelled");
  });

  test("the same press again after everything came by hand: nothing is due, and the page is closed", async () => {
    const a = await agency();
    await a.pay();
    await a.staff.edit({ receivedAmount: AGREED });
    expect(await a.pay()).toMatchObject({ code: "nothing_due", http: 409 });
    expect(a.cashfree.payable()).toEqual([]);
  });

  test("asking what became of a page that asks too much closes it", async () => {
    const a = await agency();
    const reply = await a.pay();
    await a.staff.edit({ receivedAmount: AGREED });
    expect((await a.status(reply.payment?.paymentId ?? "")).payment).toMatchObject({
      openUrl: null,
      state: "failed",
    });
    expect(a.cashfree.payable()).toEqual([]);
  });

  test("the old page was paid before it could be closed: the customer hears so", async () => {
    const a = await agency();
    const reply = await a.pay();
    await a.staff.edit({ receivedAmount: AGREED });
    a.cashfree.pay(linkIdOf(reply));
    expect(await a.pay({ requestId: SECOND })).toMatchObject({ code: "payment_processing" });
    expect((await a.status(reply.payment?.paymentId ?? "")).payment?.state).toBe("processing");
  });
});

describe("what the customer is told", () => {
  test("waiting, going through, paid, refund started, refunded", async () => {
    const a = await agency();
    const reply = await a.pay();
    const paymentId = reply.payment?.paymentId ?? "";
    const linkId = linkIdOf(reply);
    const told = async () => (await a.status(paymentId)).payment;
    expect(await told()).toMatchObject({ openUrl: reply.payment?.openUrl, state: "waiting" });

    a.cashfree.pay(linkId);
    expect(await told()).toMatchObject({ openUrl: null, state: "processing" });
    await deliver(a, linkId);
    expect(await told()).toMatchObject({
      message: "We have received your payment.",
      refundPendingMinor: 0,
      state: "paid",
    });

    const refund = a.cashfree.refund(linkId, "PENDING");
    await a.webhook(a.cashfree.refundNotice(linkId, refund));
    const pending = await told();
    expect(pending).toMatchObject({ refundPendingMinor: DUE * 100, state: "paid" });
    expect(pending?.message).toContain("has not been returned yet");
    expect(pending?.message).not.toContain("has been refunded");

    refund.status = "SUCCESS";
    await a.webhook(a.cashfree.refundNotice(linkId, refund));
    expect(await told()).toMatchObject({
      message: "Your payment has been refunded.",
      state: "refunded",
    });
    expect((await a.state()).invoice.balanceAmount).toBe(DUE);
  });

  test("Cashfree closed the page and its notice was lost: failed, without an address", async () => {
    for (const close of ["cancelled", "over"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: one agency after the other.
      const a = await agency();
      const reply = await a.pay();
      const link = a.cashfree.link(linkIdOf(reply));
      if (close === "cancelled") {
        link.cancelled = true;
      } else {
        // Its clock and ours need not agree.
        link.expiresAt = Date.now() - 1;
      }
      expect((await a.status(reply.payment?.paymentId ?? "")).payment).toMatchObject({
        message: "No payment was received, and this payment page is closed.",
        openUrl: null,
        state: "failed",
      });
      expect((await a.state()).links[0]?.status).toBe(
        close === "cancelled" ? "cancelled" : "expired"
      );
    }
  });

  test("a page that closed unpaid, and a payment that got there all the same", async () => {
    const a = await agency();
    const reply = await a.pay();
    const linkId = linkIdOf(reply);
    await a.staff.cancel(await a.onlyLink());
    const paymentId = reply.payment?.paymentId ?? "";
    expect((await a.status(paymentId)).payment).toMatchObject({ openUrl: null, state: "failed" });
    // Cashfree took the money after all, and says so before its notice comes.
    a.cashfree.link(linkId).paymentId = "5119999999";
    expect((await a.status(paymentId)).payment?.state).toBe("processing");
    await deliver(a, linkId);
    expect((await a.status(paymentId)).payment?.state).toBe("paid");
  });

  test("Cashfree not answering: our own record, and nothing more", async () => {
    const a = await agency();
    const reply = await a.pay();
    const paymentId = reply.payment?.paymentId ?? "";
    a.cashfree.faults.push("request_lost");
    expect((await a.status(paymentId)).payment?.state).toBe("waiting");
    a.cashfree.pay(linkIdOf(reply));
    await deliver(a, linkIdOf(reply));
    a.cashfree.faults.push("request_lost", "request_lost");
    expect((await a.status(paymentId)).payment?.state).toBe("paid");
  });
});

describe("signing in and switching off", () => {
  test("the app's bearer token is used as it is, without cookies or an origin", async () => {
    const a = await agency();
    const signedIn = a.deps("asha");
    const send = vi.spyOn(signedIn, "send");
    const reply = await handlePayInvoice(
      a.request(
        { invoiceId: a.ids.invoiceId, requestId: FIRST },
        { authorization: "Bearer app.convex.token" }
      ),
      {
        ...signedIn,
        tokenFor: () => Promise.reject(new Error("no cookie to exchange")),
      }
    );
    expect(reply.status).toBe(200);
    const tokens = send.mock.calls.map(([, , transport]) => transport?.token);
    expect(new Set(tokens)).toEqual(new Set(["app.convex.token"]));
  });

  test("a token Convex does not accept reads as signed out, so the app gets a new one", async () => {
    const a = await agency();
    const refused = JSON.stringify({ code: "InvalidAuthHeader", message: "expired" });
    const response = await handlePayInvoice(
      a.request(
        { invoiceId: a.ids.invoiceId, requestId: FIRST },
        { authorization: "Bearer old.token" }
      ),
      { ...a.deps("asha"), send: () => Promise.reject(new Error(refused)) }
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "signed_out" });
  });

  test("a page on another site cannot use the customer's cookies", async () => {
    const a = await agency();
    expect(await a.pay({}, "asha", { origin: "https://attacker.example" })).toMatchObject({
      code: "origin_not_allowed",
      http: 403,
    });
  });

  test("switched off: nothing to see and nothing to pay, but staff links and open payments go on", async () => {
    const a = await agency();
    const reply = await a.pay();
    await a.switchTo("disabled");
    expect(
      await a.as("asha").query(api.customerPayments.listMyInvoices, {
        journeyId: a.ids.confirmedOfferId,
        referenceNow: NOW,
      })
    ).toBeNull();
    expect(await a.pay()).toMatchObject({ code: "payments_off", http: 503 });
    expect(await a.pay({ invoiceId: "no-such-invoice" }, "stranger")).toMatchObject({
      code: "payments_off",
    });
    a.cashfree.pay(linkIdOf(reply));
    await deliver(a, linkIdOf(reply));
    expect((await a.status(reply.payment?.paymentId ?? "")).payment?.state).toBe("paid");
    await a.staff.edit({ expectedAmount: 300_000 });
    expect(await a.staff.link(50_000)).toMatchObject({ http: 200 });
  });

  test("the customer switch does not need the staff one", async () => {
    const a = await agency();
    await a.switchTo("disabled", STAFF_CONTROL);
    expect((await a.pay()).http).toBe(200);
    expect(await a.staff.link(1000)).toMatchObject({ http: 503 });
  });

  test("a setting is missing: off, and no name, phone, email or secret in a log or an answer", async () => {
    const a = await agency();
    const answers: Reply[] = [];
    for (const name of [
      "CASHFREE_CLIENT_ID",
      "CASHFREE_CLIENT_SECRET",
      "CASHFREE_ENVIRONMENT",
      "PAYMENT_MUTATION_SECRET",
      "SITE_URL",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one setting after the other.
      const response = await handlePayInvoice(
        a.request({ invoiceId: a.ids.invoiceId, requestId: FIRST }, {}),
        { ...a.deps("asha"), env: fromPartial<NodeJS.ProcessEnv>({ ...ENV, [name]: "" }) }
      );
      expect([name, response.status, (await response.json()).code]).toEqual([
        name,
        503,
        "payments_off",
      ]);
    }
    a.cashfree.faults.push("refused");
    answers.push(await a.pay());
    a.cashfree.faults.push("answer_lost", "request_lost");
    answers.push(await a.pay({ requestId: SECOND }));
    answers.push(await a.pay({}, "ravi"));
    const text = JSON.stringify([logged, answers]);
    for (const personal of ["asha", "Example", "99999", SECRET, "fake-client", "INV-1"]) {
      expect(text).not.toContain(personal);
    }
  });
});

/** A small repeatable generator (Lehmer), so that a failing run can be replayed by its seed. */
function dice(seed: number) {
  let state = (seed * 7919 + 1) % 2_147_483_647;
  return (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

/** What the invoice must hold, worked out from the notices and edits alone. In paise. */
class Recount {
  received = RECEIVED * 100;
  private readonly links = new Map<string, { back: Map<string, number>; paid: number }>();

  private entry(linkId: string) {
    const entry = this.links.get(linkId) ?? { back: new Map<string, number>(), paid: 0 };
    this.links.set(linkId, entry);
    return entry;
  }

  private kept(linkId: string) {
    const { back, paid } = this.entry(linkId);
    return Math.max(0, paid - [...back.values()].reduce((sum, minor) => sum + minor, 0));
  }

  private change(linkId: string, hear: () => void) {
    const before = this.kept(linkId);
    hear();
    this.received = Math.max(0, this.received + this.kept(linkId) - before);
  }

  hasHeard(linkId: string) {
    return this.entry(linkId).paid > 0;
  }

  paid(linkId: string, minor: number) {
    this.change(linkId, () => {
      this.entry(linkId).paid = minor;
    });
  }

  refunded(linkId: string, refundId: string, minor: number) {
    this.change(linkId, () => {
      this.entry(linkId).back.set(refundId, minor);
    });
  }
}

async function randomInvoice(seed: number, seen: Map<string, number>) {
  const pick = dice(seed);
  const note = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
  const a = await agency();
  a.cashfree.pause = async () => {
    for (let turns = pick(4); turns > 0; turns -= 1) {
      // biome-ignore lint/performance/noAwaitInLoops: the turns are the point.
      await Promise.resolve();
    }
  };
  const recount = new Recount();
  let expected = AGREED * 100;
  let edited = false;
  let presses = 0;
  let requestId = FIRST;
  const notices: (() => Promise<void>)[] = [];
  const newRequest = () => {
    presses += 1;
    requestId = `00000000-0000-4000-8000-${String(presses).padStart(12, "0")}`;
  };
  const minor = (rupees: number) => Math.round(rupees * 100);
  const due = () => Math.max(0, expected - recount.received);
  const asked = () => a.cashfree.payable().reduce((sum, link) => sum + minor(link.amount), 0);
  /** Paid at Cashfree, while our own records do not know it yet. */
  const unheard = () =>
    [...a.cashfree.links.values()]
      .filter(({ id, paymentId }) => paymentId && !recount.hasHeard(id))
      .reduce((sum, link) => sum + minor(link.amount), 0);
  /** Whoever changed the invoice before: with this page, no more than is due can come in. */
  const expectHandedOutRightly = () => {
    note(edited ? "handed out after an edit" : "handed out");
    expect(asked() + unheard()).toBeLessThanOrEqual(due());
  };
  /** Pages the customer opened themselves. Staff links have no return address. */
  const customerPages = () =>
    a.cashfree
      .payable()
      .filter(({ body }) => isJsonObject(body.link_meta) && Boolean(body.link_meta.return_url));
  const anyLink = () => {
    const links = [...a.cashfree.links.values()];
    return links[pick(links.length || 1)];
  };

  const customerPays = async () => {
    if (pick(3) === 0) {
      newRequest();
    }
    const reply = await a.pay({ requestId });
    note(reply.code ?? `page by ${reply.payment?.madeBy}`);
    if (reply.payment) {
      expect(reply.payment.amountMinor).toBeLessThanOrEqual(due());
      expectHandedOutRightly();
      // The customer goes on to pay, or does not.
      if (pick(3) > 0 && a.cashfree.payable().some(({ id }) => id === linkIdOf(reply))) {
        settle(linkIdOf(reply));
      }
    }
    if (reply.payment || reply.code === "nothing_due" || reply.code === "link_out_of_date") {
      // We had contact, so no page of the customer's own asks for too much any more.
      const own = customerPages().reduce((sum, link) => sum + minor(link.amount), 0);
      expect(own).toBeLessThanOrEqual(due());
    }
  };
  /** A tab left open: the customer pays what is on the screen, whatever we know by now. */
  const oldTabPays = () => {
    const [page] = customerPages();
    if (page) {
      settle(page.id);
    }
    return Promise.resolve();
  };
  const looksAtInvoices = async () => {
    const invoices = await a.as("asha").query(api.customerPayments.listMyInvoices, {
      journeyId: a.ids.confirmedOfferId,
      referenceNow: Date.now(),
    });
    if (invoices?.[0]?.openPayments.length) {
      expectHandedOutRightly();
    }
  };
  const settle = (linkId: string) => {
    a.cashfree.pay(linkId);
    note("paid");
    const amount = minor(a.cashfree.link(linkId).amount);
    for (const notice of a.cashfree.paymentNotices(linkId)) {
      notices.push(async () => {
        await a.webhook(notice());
        recount.paid(linkId, amount);
      });
    }
  };
  const refund = () => {
    const link = anyLink();
    const back = link?.refunds.reduce((sum, entry) => sum + entry.amount, 0) ?? 0;
    if (!link?.paymentId || back >= link.amount) {
      return;
    }
    const status = (["CANCELLED", "PENDING", "SUCCESS", "SUCCESS"] as const)[pick(4)] ?? "SUCCESS";
    const amount = pick(4) > 0 ? link.amount - back : Math.ceil((link.amount - back) / 2);
    const made = a.cashfree.refund(link.id, status satisfies FakeRefundStatus, amount);
    note(`refund ${status}`);
    notices.push(async () => {
      await a.webhook(a.cashfree.refundNotice(link.id, made));
      if (made.status === "SUCCESS") {
        recount.refunded(link.id, made.id, minor(made.amount));
      }
    });
  };
  const staffLink = async () => {
    const before = asked();
    // Often half of what is due, so that two links stand open side by side.
    const half = Math.floor(due() / 200);
    const amount = pick(2) === 0 && half > 0 ? half : 1000 * (1 + pick(150));
    const reply = await a.staff.link(amount);
    note(reply.http === 200 ? "staff link" : "staff link refused");
    if (reply.http === 200 && before <= due()) {
      expect(asked()).toBeLessThanOrEqual(due());
    }
  };
  const staffLooks = async () => {
    const { links } = await a.staff.list();
    const link = links[pick(links.length || 1)];
    if (link) {
      await (pick(2) === 0 ? a.staff.cancel(link.id) : a.staff.check(link.id));
    }
  };
  const staffEdits = async () => {
    edited = true;
    note("staff edit");
    const kind = pick(4);
    if (kind < 3) {
      // A bank transfer: for everything, for one of the open links, or any other sum.
      const [first] = a.cashfree.payable();
      const transfers = [due(), minor(first?.amount ?? 10_000), 1_000_000 * pick(26)];
      const typed = (recount.received + (transfers[kind] ?? 0)) / 100;
      await a.staff.edit({ receivedAmount: typed });
      recount.received = minor(typed);
    } else {
      const expectedAmount = 100_000 + 10_000 * pick(26);
      await a.staff.edit({ expectedAmount });
      expected = minor(expectedAmount);
    }
  };
  const told = async () => {
    const { links } = await a.state();
    const row = links[pick(links.length || 1)];
    if (!row) {
      return;
    }
    const { payment } = await a.status(row._id);
    note(`told ${payment?.state}`);
    if (payment?.openUrl) {
      expectHandedOutRightly();
    }
    const link = a.cashfree.links.get(row.linkId);
    const back = (link?.refunds ?? [])
      .filter(({ status }) => status === "SUCCESS")
      .reduce((sum, { amount }) => sum + amount, 0);
    if (["paid", "processing"].includes(payment?.state ?? "")) {
      expect(link?.paymentId).toBeDefined();
    }
    if (payment?.state === "refunded") {
      expect(back).toBe(link?.amount);
    }
    if (payment?.state === "failed") {
      expect(link?.paymentId).toBeUndefined();
    }
  };
  const breakSomething = () => {
    const faults = ["answer_lost", "busy", "refused", "request_lost"] as const;
    a.cashfree.faults.push(faults[pick(4)] ?? "answer_lost");
    if (pick(2) === 0) {
      a.cashfree.faults.push("request_lost");
    }
  };
  /** Each as often as it is listed. Staff edit in every other run only. */
  const actions = [
    ...Array.from({ length: 7 }, () => customerPays),
    ...Array.from({ length: 4 }, () => async () => {
      await notices[pick(notices.length || 1)]?.();
    }),
    staffLink,
    staffLink,
    oldTabPays,
    looksAtInvoices,
    staffLooks,
    staffLooks,
    seed % 2 === 0 ? staffEdits : told,
    seed % 2 === 0 ? staffEdits : told,
    seed % 2 === 0 ? staffEdits : told,
    told,
    told,
    async () => {
      refund();
      await notices.at(-1)?.();
      await told();
    },
    () => {
      vi.advanceTimersByTime((1 + pick(20)) * 60 * MINUTE);
      return Promise.resolve();
    },
  ];
  /** Money the customer ever sent, less what went back. */
  const sent = () =>
    [...a.cashfree.links.values()]
      .filter(({ paymentId }) => paymentId)
      .reduce((sum, link) => {
        const back = link.refunds.filter(({ status }) => status === "SUCCESS");
        return back.reduce((left, { amount }) => left - minor(amount), sum + minor(link.amount));
      }, 0);
  const act = async () => {
    const action = actions[pick(actions.length)] ?? told;
    if (action !== told && pick(4) === 0) {
      breakSomething();
    }
    await action();
    a.cashfree.faults.length = 0;
    const { invoice } = await a.state();
    expect(minor(invoice.receivedAmount)).toBe(recount.received);
    expect(minor(invoice.balanceAmount)).toBe(due());
    if (!edited) {
      expect(asked()).toBeLessThanOrEqual(due());
      expect(sent()).toBeLessThanOrEqual(DUE * 100);
    }
  };
  for (let step = 0; step < 24; step += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each step builds on the last.
    await (pick(6) === 0 ? Promise.all([customerPays(), customerPays()]) : act());
  }
  // In the end every notice arrives, some twice, in any order.
  for (const notice of [...notices, ...notices].sort(() => pick(3) - 1)) {
    // biome-ignore lint/performance/noAwaitInLoops: Cashfree sends them one by one.
    await notice();
  }
  const { invoice, links } = await a.state();
  expect(minor(invoice.receivedAmount)).toBe(recount.received);
  for (const link of a.cashfree.links.values()) {
    const row = links.find(({ linkId }) => linkId === link.id);
    expect(row?.amountMinor).toBe(minor(link.amount));
    expect((row?.receivedMinor ?? 0) + (row?.refundedMinor ?? 0)).toBe(
      link.paymentId ? minor(link.amount) : 0
    );
  }
}

describe("random orders of staff link, pay, retry, notice, expire, cancel, refund and staff edit", () => {
  const seen = new Map<string, number>();
  const RUNS = 240;
  const PARTS = 4;
  test.each(Array.from({ length: PARTS }, (_, part) => part))(
    "part %i: the invoice equals a separate recount, and open pages never ask for more than is due",
    async (part) => {
      const failures: string[] = [];
      for (let seed = 1 + part; seed <= RUNS; seed += PARTS) {
        vi.setSystemTime(NOW);
        try {
          // biome-ignore lint/performance/noAwaitInLoops: the runs share the clock.
          await randomInvoice(seed, seen);
        } catch (error) {
          failures.push(`seed ${seed}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      expect(failures.slice(0, 5)).toEqual([]);
    },
    60_000
  );

  test("the random orders really reached what they are here for", () => {
    for (const situation of [
      "handed out",
      "handed out after an edit",
      "page by citius",
      "page by customer",
      "already_paid",
      "link_out_of_date",
      "payment_processing",
      "payment_unconfirmed",
      "provider_refused",
      "provider_unavailable",
      "request_used",
      "nothing_due",
      "refund PENDING",
      "refund SUCCESS",
      "staff edit",
      "staff link",
      "staff link refused",
      "told failed",
      "told paid",
      "told processing",
      "told refunded",
      "told waiting",
    ]) {
      expect(seen.get(situation) ?? 0, situation).toBeGreaterThan(4);
    }
  });
});

test("independent probe: a price cut during link creation cannot return the old page", async () => {
  const a = await agency();
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const call = a.cashfree.call.bind(a.cashfree);
  vi.spyOn(a.cashfree, "call").mockImplementation(async (input) => {
    if (input.method === "POST" && input.path === "/links") {
      entered.resolve();
      await released.promise;
    }
    return await call(input);
  });
  const pending = a.pay();
  await entered.promise;
  try {
    await a.staff.edit({ expectedAmount: AGREED - 50_000 });
    expect(await a.staff.closeOutdated()).toMatchObject({ closed: 0, stillOpen: 1 });
  } finally {
    released.resolve();
  }
  const reply = await pending;
  const { invoice } = await a.state();
  expect(invoice.balanceAmount * 100).toBe(10_000_000);
  if (reply.payment?.openUrl) {
    const linkId = linkIdOf(reply);
    a.cashfree.pay(linkId);
    await deliver(a, linkId);
  }
  const after = (await a.state()).invoice;
  expect(after.receivedAmount).toBeLessThanOrEqual(after.expectedAmount);
});

const minorOf = (rupees: number) => Math.round(rupees * 100);

describe("the invoice changes while Cashfree is making the page", () => {
  const changes = {
    "a part payment typed in by staff": { receivedAmount: RECEIVED + 50_000 },
    "a price cut": { expectedAmount: AGREED - 50_000 },
    "nothing owed any more": { expectedAmount: RECEIVED },
  };
  /** The change and the clean-up after it both come before Cashfree has made the page. */
  const changeDuringCreation = (
    a: Agency,
    change: { expectedAmount?: number; receivedAmount?: number }
  ) => {
    let done = false;
    a.cashfree.pause = async () => {
      if (!done && a.cashfree.requests.at(-1)?.path === "/links") {
        done = true;
        await a.staff.edit(change);
        expect(await a.staff.closeOutdated()).toMatchObject({ closed: 0, stillOpen: 1 });
      }
    };
  };

  test.each(Object.entries(changes))(
    "%s: the customer gets no page, and none stays",
    async (_, change) => {
      const a = await agency();
      changeDuringCreation(a, change);
      const reply = await a.pay();
      expect(reply.payment).toBeUndefined();
      expect(["nothing_due", "request_used"]).toContain(reply.code);
      expect(a.cashfree.payable()).toEqual([]);
      const next = await a.pay({ requestId: SECOND });
      const { invoice } = await a.state();
      expect(next.payment?.amountMinor ?? 0).toBe(minorOf(invoice.balanceAmount));
    }
  );

  test.each(Object.entries(changes))(
    "%s: a staff link is closed, and staff read why",
    async (_, change) => {
      const a = await agency();
      changeDuringCreation(a, change);
      const reply = await a.staff.link(DUE);
      expect(reply).toMatchObject({ http: 409 });
      expect(reply.error).toContain("the link was closed and cannot be paid");
      expect(a.cashfree.payable()).toEqual([]);
      expect((await a.staff.list()).links).toMatchObject([{ status: "cancelled" }]);
    }
  );

  test("a page that Cashfree does not confirm as closed is not handed out, and goes next time", async () => {
    for (const maker of ["customer", "staff"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: two makers.
      const a = await agency();
      changeDuringCreation(a, changes["a price cut"]);
      const cancel = a.cashfree.call.bind(a.cashfree);
      let down = true;
      vi.spyOn(a.cashfree, "call").mockImplementation((input) =>
        down && input.path.endsWith("/cancel") ? Promise.reject(new Error("down")) : cancel(input)
      );
      if (maker === "customer") {
        expect(await a.pay()).toMatchObject({ code: "payment_unconfirmed" });
        down = false;
        expect(await a.pay({ requestId: SECOND })).toMatchObject({
          payment: { amountMinor: 10_000_000 },
        });
      } else {
        expect((await a.staff.link(DUE)).error).toContain("Press Cancel link on it below");
        down = false;
        await a.staff.cancel(await a.onlyLink());
      }
      const asked = a.cashfree.payable().reduce((sum, { amount }) => sum + amount, 0);
      expect(asked).toBeLessThanOrEqual(100_000);
    }
  });

  test("a page that was open already is asked about the same way", async () => {
    const a = await agency();
    const { payment } = await a.pay();
    let done = false;
    a.cashfree.pause = async () => {
      if (!done) {
        done = true;
        await a.staff.edit(changes["a price cut"]);
      }
    };
    expect(await a.pay()).toMatchObject({ code: "request_used" });
    expect(a.cashfree.payable()).toEqual([]);
    done = false;
    const later = await a.pay({ requestId: SECOND });
    a.cashfree.pause = async () => {
      if (!done) {
        done = true;
        await a.staff.edit({ expectedAmount: AGREED - 100_000 });
      }
    };
    done = false;
    const told = await a.status(later.payment?.paymentId ?? "");
    expect(told).toMatchObject({ payment: { openUrl: null, state: "failed" } });
    expect(payment?.paymentId).not.toBe(later.payment?.paymentId);
  });
});

/** The invoice changes at one random point of a step, and staff's clean-up runs there or later. */
function interruptOnce(a: Agency, pick: (sides: number) => number, note: (what: string) => void) {
  const points = { change: pick(14), cleanUp: pick(20) };
  let at = 0;
  let inside = false;
  let changed = false;
  let cleaned = false;
  const change = async () => {
    changed = true;
    const { expectedAmount, receivedAmount } = (await a.state()).invoice;
    const owed = Math.max(0, expectedAmount - receivedAmount);
    const cut = [0, Math.floor(owed / 2), Math.max(0, owed - 1000), owed + 20_000][pick(4)] ?? 0;
    await a.staff.edit(
      pick(2) === 0
        ? { expectedAmount: receivedAmount + cut }
        : { receivedAmount: Math.max(0, expectedAmount - cut) }
    );
  };
  const cleanUp = async () => {
    cleaned = true;
    await a.staff.closeOutdated();
  };
  a.hooks.between = async () => {
    if (inside) {
      return;
    }
    inside = true;
    if (!changed && at === points.change) {
      await change();
      note("changed in the middle");
    }
    if (changed && !cleaned && at >= points.cleanUp) {
      await cleanUp();
      note("cleaned up in the middle");
    }
    at += 1;
    inside = false;
  };
  /** After the step: whatever has not happened yet happens now. */
  return async () => {
    a.hooks.between = () => Promise.resolve();
    if (!changed) {
      await change();
    }
    if (!cleaned) {
      await cleanUp();
    }
  };
}

const isCustomers = ({ body }: { body: JsonObject }) =>
  isJsonObject(body.link_meta) && Boolean(body.link_meta.return_url);

/** Whatever the order was, what can still be paid is owed. Returns those pages. */
async function expectOnlyWhatIsDue(a: Agency, choice: { isStaffs: boolean }) {
  const owed = minorOf((await a.state()).invoice.balanceAmount);
  const payable = a.cashfree.payable();
  const sumOf = (links: typeof payable) =>
    links.reduce((sum, { amount }) => sum + minorOf(amount), 0);
  const staffLinks = payable.filter((link) => !isCustomers(link));
  // Staff links that fit one by one but not together are left for staff to choose from.
  choice.isStaffs ||= sumOf(staffLinks) > owed;
  if (!choice.isStaffs || payable.some(isCustomers)) {
    expect(sumOf(payable)).toBeLessThanOrEqual(owed);
  }
  return payable;
}

/** One change of the invoice at a random point inside each step, its clean-up there or later. */
async function changedInTheMiddle(seed: number, seen: Map<string, number>) {
  const pick = dice(seed);
  const note = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
  const a = await agency();
  const due = async () => minorOf((await a.state()).invoice.balanceAmount);
  let requests = 0;
  const newRequest = () => {
    requests += 1;
    return `00000000-0000-4000-8000-${String(requests).padStart(12, "0")}`;
  };
  const choice = { isStaffs: false };

  for (let step = 0; step < 6; step += 1) {
    const finish = interruptOnce(a, pick, note);
    const press = () => a.pay({ requestId: newRequest() });
    const kind = pick(5);
    let given: Reply[] = [];
    if (kind === 0) {
      // biome-ignore lint/performance/noAwaitInLoops: each step builds on the last.
      const reply = await a.staff.link(Math.max(1, Math.ceil((await due()) / 100 / (1 + pick(2)))));
      note(reply.http === 200 ? "staff link" : "staff link refused");
    } else if (kind === 1) {
      given = await Promise.all([press(), press()]);
    } else if (kind === 2) {
      const { links } = await a.state();
      const row = links[pick(links.length || 1)];
      given = row ? [await a.status(row._id)] : [];
    } else {
      given = [await press()];
    }
    await finish();
    const payable = await expectOnlyWhatIsDue(a, choice);
    // The customer pays the page they were given, if it takes money.
    const page = given.find((reply) => payable.some(({ id }) => id === linkIdOf(reply)));
    if (page) {
      note("given a page");
      expect(page.payment?.amountMinor).toBeLessThanOrEqual(await due());
      if (pick(2) === 0) {
        note("paid");
        a.cashfree.pay(linkIdOf(page));
        await deliver(a, linkIdOf(page));
        const { invoice } = await a.state();
        expect(invoice.receivedAmount).toBeLessThanOrEqual(invoice.expectedAmount);
      }
    }
    note("orders");
  }
}

describe("random changes of the invoice in the middle of each step", () => {
  const seen = new Map<string, number>();
  test.each([0, 1, 2, 3])(
    "part %i: nothing that can be paid asks for more than is due",
    async (part) => {
      const failures: string[] = [];
      for (let seed = 1 + part; seed <= 400; seed += 4) {
        vi.setSystemTime(NOW);
        try {
          // biome-ignore lint/performance/noAwaitInLoops: the runs share the clock.
          await changedInTheMiddle(seed, seen);
        } catch (error) {
          failures.push(`seed ${seed}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      expect(failures.slice(0, 5)).toEqual([]);
    },
    120_000
  );

  test("2400 orders ran, and reached what they are here for", () => {
    expect(seen.get("orders")).toBe(2400);
    for (const what of [
      "changed in the middle",
      "cleaned up in the middle",
      "given a page",
      "paid",
      "staff link",
      "staff link refused",
    ]) {
      expect(seen.get(what) ?? 0, what).toBeGreaterThan(50);
    }
  });
});
