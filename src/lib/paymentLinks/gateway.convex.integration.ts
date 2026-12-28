import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import { fromPartial } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type CashfreeConfig, cashfreeRequest } from "../cashfree/client";
import type { JsonObject } from "../jsonValue";
import {
  handleCancelPaymentLink,
  handleCheckPaymentLink,
  handleCreatePaymentLink,
  type PaymentLinkDeps,
} from "./gateway";

// The routes over the real Convex functions, with a pretend Cashfree. Made-up people and keys.
const NOW = Date.parse("2026-12-22T06:00:00Z");
const SECRET = "synthetic-payment-secret";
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
const CONTROL = "payments.cashfree_payment_links";

/** "has" is Cashfree's answer about a link it holds; a number is that HTTP status. */
type Answer = "cancelled" | "has" | "timeout" | number;

async function office() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const tokenIdentifier = "https://payment-links.test|farah";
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
      key: CONTROL,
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
  const actor = t.withIdentity({
    email,
    issuer: "https://payment-links.test",
    subject: "farah",
    tokenIdentifier,
  });

  let answers: Answer[] = [];
  const asked: string[] = [];
  const linkIds = new Set<string>();
  const link = (linkId: string, status: string): JsonObject => ({
    link_amount: 1000,
    link_amount_paid: 0,
    link_currency: "INR",
    link_id: linkId,
    link_status: status,
    link_url: "https://payments.example.invalid/one",
  });
  const answerFetch = (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const linkId = body.link_id ?? url.split("/links/")[1]?.split("/")[0];
    linkIds.add(linkId);
    asked.push(String(init.method));
    const answer = answers.shift();
    if (answer === undefined) {
      throw new Error("Cashfree was called once too often");
    }
    if (answer === "timeout") {
      return Promise.reject(new DOMException("Timed out", "TimeoutError"));
    }
    return Promise.resolve(
      answer === "has" || answer === "cancelled"
        ? Response.json(link(linkId, answer === "has" ? "ACTIVE" : "CANCELLED"))
        : Response.json({ code: "x" }, { status: answer })
    );
  };
  const deps = fromPartial<PaymentLinkDeps>({
    callCashfree: (config: CashfreeConfig, input: Parameters<typeof cashfreeRequest>[0]) =>
      // SAFETY: the client only calls it with an address and an init object.
      cashfreeRequest(input, { config, fetchImpl: answerFetch as typeof fetch }),
    env: ENV,
    read: actor.query,
    send: actor.mutation,
    tokenFor: async () => "verified-jwt",
  });
  const request = (body?: JsonObject) =>
    new Request("https://citius.test/api/portal/payment-links", {
      body: body && JSON.stringify(body),
      headers: { origin: "https://citius.test" },
      method: "POST",
    });
  const told = async (given: Answer[], response: () => Promise<Response>) => {
    answers = [...given];
    const settled = await response();
    const body: { error?: string; message?: string; newRequest?: boolean; status?: string } =
      await settled.json();
    expect(answers).toEqual([]);
    return { ...body, http: settled.status };
  };
  const rows = () => t.run((ctx) => ctx.db.query("paymentLinks").collect());
  return {
    asked,
    cancel: (id: Id<"paymentLinks">, ...given: Answer[]) =>
      told(given, () => handleCancelPaymentLink(request(), id, deps)),
    check: (id: Id<"paymentLinks">, ...given: Answer[]) =>
      told(given, () => handleCheckPaymentLink(request(), id, deps)),
    linkIds,
    log: async () =>
      (await t.run((ctx) => ctx.db.query("activityLogs").collect())).map(({ message }) => message),
    press: (form: JsonObject, ...given: Answer[]) =>
      told(given, () => handleCreatePaymentLink(request({ ...FORM, invoiceId, ...form }), deps)),
    rows,
    switchOff: () =>
      t.run(async (ctx) => {
        const control = await ctx.db
          .query("operationalControlStates")
          .withIndex("by_key", (q) => q.eq("key", CONTROL))
          .unique();
        if (control) {
          await ctx.db.patch("operationalControlStates", control._id, { state: "disabled" });
        }
      }),
    theRow: async () => {
      const [row] = await rows();
      if (!row) {
        throw new Error("No link was written down");
      }
      return row;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const NO_LINK = 404;

test("busy first, then refused: staff hear the refusal at once, and can make a corrected link", async () => {
  const { asked, press, rows, theRow } = await office();
  expect(await press({}, 429, NO_LINK)).toMatchObject({ http: 503 });
  expect(await theRow()).toMatchObject({ createAttempts: 0, status: "creating" });
  const refused = await press({}, 400);
  expect(refused).toMatchObject({ http: 400, newRequest: true });
  expect(refused.error).toContain("did not accept these details, so no link was made");
  expect((await theRow()).status).toBe("failed");
  expect(asked).toEqual(["POST", "GET", "POST"]);
  // The whole balance can be asked for again.
  const corrected = { clientRequestId: "request-0002", customerPhone: "9123456789" };
  expect(await press(corrected, "has")).toMatchObject({ http: 200, status: "active" });
  expect((await rows()).map(({ status }) => status)).toEqual(["failed", "active"]);
});

test("no answer first, then its details refused, and Cashfree has no link: the refusal is final", async () => {
  const { linkIds, press, theRow } = await office();
  expect(await press({}, "timeout", "timeout")).toMatchObject({ http: 502 });
  const refused = await press({}, 400, NO_LINK);
  expect(refused.error).toContain("did not accept these details, so no link was made");
  expect(refused.newRequest).toBe(true);
  expect((await theRow()).status).toBe("failed");
  expect(linkIds.size).toBe(1);
});

test("no answer first, then our keys refused: the first try can still go through, so its time is waited out", async () => {
  const { check, press, theRow } = await office();
  await press({}, "timeout", "timeout");
  const refused = await press({}, 401, NO_LINK);
  expect(refused).toMatchObject({ http: 503 });
  expect(refused.newRequest).toBeUndefined();
  expect(refused.error).toContain("An earlier try may have made the link");
  const { _id, status } = await theRow();
  expect(status).toBe("creating");
  expect(await press({ clientRequestId: "request-0002" })).toMatchObject({ http: 409 });
  vi.setSystemTime(NOW + 3 * 60_000);
  expect(await check(_id, NO_LINK)).toMatchObject({ status: "failed" });
});

test("no answer first, then refused, and Cashfree has the link: it is that link", async () => {
  const { linkIds, press, rows } = await office();
  await press({}, "timeout", "timeout");
  expect(await press({}, 400, "has")).toMatchObject({ http: 200, status: "active" });
  expect(await rows()).toHaveLength(1);
  expect(linkIds.size).toBe(1);
});

test("no answer first, then refused with nobody to ask: the link is kept, and no second one can be made", async () => {
  const { press, theRow } = await office();
  await press({}, "timeout", "timeout");
  const refused = await press({}, 401, 401);
  expect(refused).toMatchObject({ http: 503 });
  expect(refused.newRequest).toBeUndefined();
  expect(refused.error).toContain("An earlier try may have made the link");
  expect((await theRow()).status).toBe("creating");
  expect(await press({ clientRequestId: "request-0002" })).toMatchObject({ http: 409 });
});

test("a busy answer after one that never came does not settle anything", async () => {
  const { press, theRow } = await office();
  await press({}, "timeout", "timeout");
  await press({}, 429, NO_LINK);
  expect(await theRow()).toMatchObject({ createAttempts: 1, status: "creating" });
  // Refused once more: the first try still has to be looked up.
  expect(await press({}, 400, "has")).toMatchObject({ status: "active" });
});

test("a link Cashfree was only ever too busy for is closed by the first check", async () => {
  const { check, press, theRow } = await office();
  await press({}, 429, NO_LINK);
  const { _id } = await theRow();
  expect(await check(_id, NO_LINK)).toMatchObject({ status: "failed" });
});

test("a cancelling whose answer was lost is in the activity log once, however it is found", async () => {
  const lost = await office();
  await lost.press({}, "has");
  const { _id } = await lost.theRow();
  const cancelled = async () =>
    (await lost.log()).filter((line) => line.includes("payment link cancelled"));
  expect(await lost.cancel(_id, "timeout", "timeout")).toMatchObject({ http: 502 });
  expect(await cancelled()).toEqual([]);
  expect(await lost.cancel(_id, 400, "cancelled")).toMatchObject({ status: "cancelled" });
  expect(await cancelled()).toHaveLength(1);
  expect(await lost.cancel(_id)).toMatchObject({ status: "cancelled" });
  expect(await cancelled()).toHaveLength(1);
});

test("switched off after a try that may have gone out, staff are not told that nothing was sent", async () => {
  const { press, switchOff } = await office();
  await press({}, "timeout", "timeout");
  await switchOff();
  const off = await press({});
  expect(off).toMatchObject({ http: 503 });
  expect(off.error).toContain("the customer may already have the link");
  expect(off.error).toContain("Press Check status");
  expect(off.error).not.toContain("Nothing was sent");
  expect((await press({ clientRequestId: "request-0002" })).error).toContain("Nothing was sent");
});
