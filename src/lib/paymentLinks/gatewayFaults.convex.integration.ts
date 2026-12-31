import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import { fromPartial } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Cross, inEveryOrder, underEveryFault } from "../../../test-helpers/faultHarness";
import { type CashfreeConfig, cashfreeRequest } from "../cashfree/client";
import type { JsonObject } from "../jsonValue";
import { handleCancelPaymentLink, handleCreatePaymentLink, type PaymentLinkDeps } from "./gateway";

/**
 * A payment link crosses to Cashfree and back with a save on each side. It is broken at every
 * crossing and pressed again: the customer gets one link, and it is never lost or stuck here.
 * Made-up people and keys, and a pretend Cashfree that remembers what it made.
 */
const NOW = Date.parse("2026-12-22T06:00:00Z");
const SECRET = "synthetic-payment-secret";
const ISSUER = "https://payment-link-faults.test";
const ENV = fromPartial<NodeJS.ProcessEnv>({
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: "fake-client-secret",
  CASHFREE_ENVIRONMENT: "sandbox",
  NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
  NODE_ENV: "test",
  PAYMENT_MUTATION_SECRET: SECRET,
  SITE_URL: "https://citius.test",
});
const FORM = {
  amount: 1000,
  clientRequestId: "request-0001",
  customerName: "Synthetic Customer",
  customerPhone: "9876543210",
  expiresInDays: 7,
  purpose: "Deposit",
  sendEmail: false,
  sendSms: true,
};

const SENT_ID = /"link_id":"([^"]+)"/;
const LINK_PATH = /\/links\/([^/]+)(\/cancel)?$/;
const OUR_ID = /cit_\w+/;

async function office() {
  const t = convexTest({ modules, schema });
  const tokenIdentifier = `${ISSUER}|farah`;
  const email = "farah@example.invalid";
  const by = { updatedAt: NOW, updatedBy: "synthetic-admin", updatedByName: "Synthetic Admin" };
  const invoiceId = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: "farah",
      status: "linked",
      updatedAt: NOW,
    });
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name: "Farah",
      roles: ["Finance"],
      updatedAt: NOW,
    });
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
      state: "enabled",
    });
    const jobCardId = await ctx.db.insert("jobCards", {
      clientName: "Acme",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "someone",
      jobCode: "JC-1",
      status: "Open",
      updatedAt: NOW,
    });
    return await ctx.db.insert("invoices", {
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
    });
  });
  const actor = t.withIdentity({ email, issuer: ISSUER, subject: "farah", tokenIdentifier });
  /** Cashfree's own list: one link per id, whatever is asked again. */
  const links = new Map<string, "ACTIVE" | "CANCELLED">();
  const answer = (linkId: string) => {
    const status = links.get(linkId);
    return status
      ? Response.json({
          link_amount: 1000,
          link_amount_paid: 0,
          link_currency: "INR",
          link_id: linkId,
          link_status: status,
          link_url: "https://payments.example.invalid/one",
        })
      : Response.json({ code: "link_not_found" }, { status: 404 });
  };
  const cashfree = (url: string, init: RequestInit) => {
    const [, named = "", action = ""] = LINK_PATH.exec(url) ?? [];
    if (init.method === "POST" && !named) {
      const [, linkId = ""] = SENT_ID.exec(String(init.body)) ?? [];
      links.set(linkId, links.get(linkId) ?? "ACTIVE");
      return Promise.resolve(answer(linkId));
    }
    if (action && links.has(named)) {
      links.set(named, "CANCELLED");
    }
    return Promise.resolve(answer(named));
  };
  const rows = () => t.run((ctx) => ctx.db.query("paymentLinks").collect());
  return { actor, cashfree, invoiceId, links, rows, t };
}

type Office = Awaited<ReturnType<typeof office>>;

/** The routes' own way out, with each save and each call to Cashfree as one crossing. */
function crossingDeps({ actor, cashfree }: Office, cross: Cross) {
  return fromPartial<PaymentLinkDeps>({
    callCashfree: (config: CashfreeConfig, input: Parameters<typeof cashfreeRequest>[0]) =>
      cashfreeRequest(input, {
        config,
        // SAFETY: the client only calls it with an address and an init object.
        fetchImpl: ((url: string, init: RequestInit) =>
          cross(`Cashfree ${init.method} ${input.path.replace(OUR_ID, "one")}`, () =>
            cashfree(url, init)
          )) as typeof fetch,
      }),
    env: ENV,
    read: new Proxy(actor.query, {
      apply: (read, _, args: Parameters<typeof actor.query>) =>
        cross("read", () => read.call(null, ...args)),
    }),
    send: new Proxy(actor.mutation, {
      apply: (send, _, args: Parameters<typeof actor.mutation>) =>
        cross("save", () => send.call(null, ...args)),
    }),
    tokenFor: () => Promise.resolve("verified-jwt"),
  });
}

const request = (path: string, body?: JsonObject) =>
  new Request(`https://citius.test/api/portal/payment-links${path}`, {
    body: body && JSON.stringify(body),
    headers: { "content-type": "application/json", origin: "https://citius.test" },
    method: "POST",
  });

const create = async (world: Office, cross: Cross) => {
  await handleCreatePaymentLink(
    request("", { ...FORM, invoiceId: world.invoiceId }),
    crossingDeps(world, cross)
  );
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
  // Every lost answer is logged, which is right.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("A payment link broken at any step and asked for again is one link, ready to pay", async () => {
  const steps = await underEveryFault({
    check: async ({ links, rows }) => {
      const [row, ...others] = await rows();
      expect(others).toEqual([]);
      expect([...links]).toEqual([[row?.linkId, "ACTIVE"]]);
      expect(row).toMatchObject({
        status: "active",
        url: "https://payments.example.invalid/one",
      });
    },
    checkBroken: async ({ links, rows }) => {
      // The customer may hold a link: staff must see it, and it must not be called off.
      const known = new Map((await rows()).map(({ linkId, status }) => [linkId, status]));
      expect([...links.keys()].map((linkId) => known.get(linkId))).not.toContain(undefined);
      expect([...links.keys()].map((linkId) => known.get(linkId))).not.toContain("failed");
    },
    start: office,
    work: create,
  });
  expect(steps).toEqual(["save", "Cashfree POST /links", "save"]);
});

test("A cancelling broken at any step and pressed again closes the link on both sides", async () => {
  const steps = await underEveryFault({
    check: async ({ links, rows, t }) => {
      expect([...links.values()]).toEqual(["CANCELLED"]);
      expect((await rows()).map(({ status }) => status)).toEqual(["cancelled"]);
      const logged = await t.run((ctx) => ctx.db.query("activityLogs").collect());
      expect(logged.filter(({ action }) => action === "payment_link_cancelled")).toHaveLength(1);
    },
    checkBroken: async ({ links, rows }) => {
      // Never closed here while the customer can still pay it.
      const [row] = await rows();
      if (row?.status === "cancelled") {
        expect([...links.values()]).toEqual(["CANCELLED"]);
      }
    },
    start: async () => {
      const world = await office();
      await create(world, (_, run) => run());
      return world;
    },
    work: async (world, cross) => {
      const [row] = await world.rows();
      await handleCancelPaymentLink(
        request("/one/cancel"),
        String(row?._id satisfies Id<"paymentLinks"> | undefined),
        crossingDeps(world, cross)
      );
    },
  });
  expect(steps).toEqual(["read", "Cashfree POST /links/one/cancel", "save"]);
});

test("Cashfree's notices end in the same money in any order, and sent twice", async () => {
  const messages = [
    {
      event: { amountMinor: 100_000, currency: "INR", kind: "payment", paymentId: "pay-1" },
      name: "payment",
    },
    { event: { amountMinor: 100_000, kind: "link_order" }, name: "paid order" },
    {
      event: { amountMinor: 40_000, automatic: false, kind: "refund", paymentId: "pay-1" },
      name: "refund",
    },
    { event: { kind: "link_status", status: "expired" }, name: "expired" },
  ] as const;
  await inEveryOrder({
    deliver: async ({ rows, t }, { event }) => {
      const [row] = await rows();
      const linkId = row?.linkId ?? "";
      const named = {
        link_order: { linkId, orderId: "order-1" },
        link_status: { linkId },
        payment: { orderId: "order-1" },
        refund: { refundId: "refund-1" },
      }[event.kind];
      await t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, {
        // SAFETY: each notice above gets the ids that its kind carries.
        event: { ...event, ...named } as never,
        serverSecret: SECRET,
      });
    },
    messages,
    result: async ({ invoiceId, rows, t }) => {
      const [[row], invoice] = await Promise.all([
        rows(),
        t.run((ctx) => ctx.db.get("invoices", invoiceId)),
      ]);
      return JSON.stringify({
        balance: invoice?.balanceAmount,
        received: invoice?.receivedAmount,
        refunded: row?.refundedMinor,
        status: row?.status,
      });
    },
    start: async () => {
      const world = await office();
      await create(world, (_, run) => run());
      return world;
    },
  });
});
