import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import { fromPartial } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type CashfreeConfig, CashfreeRequestError } from "@/lib/cashfree/client";
import {
  FAKE_CASHFREE_SETTINGS,
  FakeCashfreeLinks,
} from "@/lib/cashfree/fakeCashfreeLinks.fixture";
import { type Cross, underEveryFault } from "../../../test-helpers/faultHarness";
import { handlePayInvoice } from "./customerGateway";
import type { PaymentLinkDeps } from "./gateway";

/**
 * A customer presses Pay on their own invoice, and every step breaks once: they end with one page to
 * pay on, for what is due. Made-up people; Cashfree is pretend. See docs/FAULT_HARNESS.md.
 */
const NOW = Date.parse("2026-12-31T06:00:00Z");
const ISSUER = "https://citius.test";
const ASHA = `${ISSUER}|asha`;
const DUE = 150_000;
const ENV = fromPartial<NodeJS.ProcessEnv>({
  ...FAKE_CASHFREE_SETTINGS,
  NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
  NODE_ENV: "test",
  PAYMENT_MUTATION_SECRET: "synthetic-payment-secret",
  SITE_URL: ISSUER,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("PAYMENT_MUTATION_SECRET", "synthetic-payment-secret");
  // Every lost answer is logged, which is right.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function customer() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const invoiceId = await t.run(async (ctx) => {
    const at = { createdAt: NOW, updatedAt: NOW };
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "admin",
      activatedByName: "Synthetic Admin",
      key: "global",
      reason: "Synthetic activation.",
      revision: 1,
    });
    await Promise.all(
      (["payments.customer_invoice_payments", "payments.cashfree_payment_links"] as const).map(
        (key) =>
          ctx.db.insert("operationalControlStates", {
            key,
            reason: "Synthetic decision.",
            revision: 1,
            state: "enabled",
            updatedAt: NOW,
            updatedBy: "admin",
            updatedByName: "Synthetic Admin",
          })
      )
    );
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
      sellingPrice: DUE / 2,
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
      sellingPricePerPax: DUE / 2,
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
    await ctx.db.insert("userProfiles", {
      ...at,
      authUserId: ASHA,
      email: "asha@example.invalid",
      name: "Asha Example",
      phoneNumber: "+919999900001",
    });
    await ctx.db.insert("customerJourneyEntitlements", {
      ...at,
      authUserId: ASHA,
      capabilities: ["view_confirmed_trip"],
      confirmedOfferId,
      queryId,
      role: "organizer",
      source: "crm_operator_grant",
    });
    return await ctx.db.insert("invoices", {
      ...at,
      balanceAmount: DUE,
      createdBy: "someone",
      dueDate: "2027-01-15",
      expectedAmount: DUE,
      hasOutstandingBalance: true,
      invoiceNumber: "INV-1",
      jobCardId,
      receivedAmount: 0,
      status: "Generated",
    });
  });
  const asha = t.withIdentity({
    email: "asha@example.invalid",
    issuer: ISSUER,
    subject: "asha",
    tokenIdentifier: ASHA,
  });
  const links = () => t.run((ctx) => ctx.db.query("paymentLinks").collect());
  return { asha, cashfree: new FakeCashfreeLinks(), invoiceId, links };
}

type Customer = Awaited<ReturnType<typeof customer>>;

const OUR_ID = /\/links\/[^/]+/;

/** What the real client makes of a request without an answer: it may have been done, or not. */
function noAnswer<Thrown>(error: Thrown): never {
  throw error instanceof CashfreeRequestError
    ? error
    : new CashfreeRequestError({ code: "network", uncertain: true });
}

/** One press of Pay, with each save and each call to Cashfree as one crossing. */
async function pressPay({ asha, cashfree, invoiceId }: Customer, cross: Cross) {
  const response = await handlePayInvoice(
    new Request(`${ISSUER}/api/account/invoice-payments`, {
      body: JSON.stringify({ invoiceId, requestId: "11111111-1111-4111-8111-111111111111" }),
      headers: { origin: ISSUER },
      method: "POST",
    }),
    fromPartial<PaymentLinkDeps>({
      callCashfree: (_config: CashfreeConfig, input: Parameters<typeof cashfree.call>[0]) =>
        cross(`Cashfree ${input.method} ${input.path.replace(OUR_ID, "/links/one")}`, () =>
          cashfree.call(input)
        ).catch(noAnswer),
      env: ENV,
      send: new Proxy(asha.mutation, {
        apply: (send, _, args: Parameters<typeof asha.mutation>) =>
          cross("save", () => send.call(null, ...args)),
      }),
      tokenFor: () => Promise.resolve("token-of-asha"),
    })
  );
  return response.status;
}

test("Pay broken at any step and pressed again is one page, for what is due", async () => {
  const steps = await underEveryFault({
    check: async ({ cashfree, links }) => {
      const payable = cashfree.payable();
      expect(payable.map(({ amount }) => amount)).toEqual([DUE]);
      const open = (await links()).filter(({ status }) => status === "active");
      expect(open.map(({ amountMinor, linkId }) => ({ amountMinor, linkId }))).toEqual([
        { amountMinor: DUE * 100, linkId: payable[0]?.id },
      ]);
    },
    // A page they could pay on without our knowing would be money nobody expects.
    checkBroken: async ({ cashfree, links }) => {
      const known = new Set((await links()).map(({ linkId }) => linkId));
      expect(cashfree.payable().filter(({ id }) => !known.has(id))).toEqual([]);
      expect(cashfree.payable().length).toBeLessThanOrEqual(1);
    },
    start: customer,
    work: async (world, cross) => {
      await pressPay(world, cross);
    },
  });
  expect(steps).toEqual(["save", "Cashfree POST /links", "save"]);
});
