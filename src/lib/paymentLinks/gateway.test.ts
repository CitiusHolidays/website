import { describe, expect, spyOn, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { type CashfreeConfig, cashfreeRequest } from "../cashfree/client";
import type { JsonObject } from "../jsonValue";
import {
  handleCancelPaymentLink,
  handleCheckPaymentLink,
  handleCreatePaymentLink,
  type PaymentLinkDeps,
} from "./gateway";

// Made-up keys, people and answers. Every Cashfree call ends in the fake `fetch` below.
const ENV = fromPartial<NodeJS.ProcessEnv>({
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: "fake-client-secret",
  CASHFREE_ENVIRONMENT: "sandbox",
  NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
  NODE_ENV: "test",
  PAYMENT_MUTATION_SECRET: "fake-payment-secret",
  SITE_URL: "https://citius.test",
});
const PHONE = "+919876543210";
const EMAIL = "customer@example.invalid";
const LINK_URL = "https://payments.example.invalid/one";
const FORM = {
  amount: 250.75,
  clientRequestId: "request-0001",
  customerEmail: EMAIL,
  customerName: "Synthetic Customer",
  customerPhone: "9876543210",
  expiresInDays: 7,
  invoiceId: "invoice-1",
  purpose: "Deposit",
  sendEmail: false,
  sendSms: true,
};
const PREPARED = {
  customerEmail: EMAIL,
  customerPhone: PHONE,
  expiresAt: Date.parse("2026-12-29T06:00:00Z"),
  id: "link-row-1",
  idempotencyKey: "11111111-2222-4333-8444-555555555555",
  linkId: "cit_one",
  status: "creating",
  url: null,
};
const IN_TIME = Date.parse("2999-01-01T00:00:00Z");
const OVER = Date.parse("2020-01-01T00:00:00Z");
const STORED = {
  amountMinor: 25_075,
  expiresAt: IN_TIME,
  id: "link-row-1",
  linkId: "cit_one",
  paidMinor: 0,
};

const cashfreeLink = (fields: JsonObject = {}): JsonObject => ({
  link_amount: 250.75,
  link_amount_paid: 0,
  link_currency: "INR",
  link_id: "cit_one",
  link_status: "ACTIVE",
  link_url: LINK_URL,
  ...fields,
});

type Answer = { body?: JsonObject | string; status: number } | "timeout";
type Row = JsonObject;
/** What Convex answers for each function. `recordStatus` answers the status it is given. */
interface Convex {
  getForStaffAction?: Row;
  prepare?: Error | Row;
  recordCreated?: Error | Row;
  recordCreateFailed?: ((args: Row) => Row) | Error | Row;
  recordStatus?: Error | Row;
}

const DEFAULTS: Convex = {
  prepare: PREPARED,
  recordCreated: { status: "active" },
  recordCreateFailed: { status: "failed" },
};

function setup(answers: Answer[], convex: Convex = {}) {
  const sent: { body: unknown; key: string | null; method?: string; url: string }[] = [];
  const saved: [string, Row][] = [];
  const left = [...answers];
  const answerFetch = (url: string, init: RequestInit) => {
    sent.push({
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      key: new Headers(init.headers).get("x-idempotency-key"),
      method: init.method,
      url,
    });
    const answer = left.shift();
    if (!answer) {
      throw new Error("Cashfree was called once too often");
    }
    if (answer === "timeout") {
      return Promise.reject(new DOMException("Timed out", "TimeoutError"));
    }
    const { body = {}, status } = answer;
    return Promise.resolve(new Response(body === "" ? "" : JSON.stringify(body), { status }));
  };
  const functions = new Map(Object.entries({ ...DEFAULTS, ...convex }));
  const run = (ref: FunctionReference<"mutation">, args: Row, transport: { token?: string }) => {
    const name = getFunctionName(ref).replace("crm/paymentLinks:", "");
    expect(args.serverSecret).toBe("fake-payment-secret");
    expect(transport.token).toBe("verified-jwt");
    const { serverSecret: _secret, ...rest } = args;
    saved.push([name, rest]);
    const given = functions.get(name) ?? { status: rest.status };
    const answer = given instanceof Function ? given(rest) : given;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  // SAFETY: the gateway is the only caller, and each test asserts the arguments it passes.
  const deps = fromPartial<PaymentLinkDeps>({
    callCashfree: (config: CashfreeConfig, input: Parameters<typeof cashfreeRequest>[0]) =>
      // SAFETY: the client only calls it with an address and an init object.
      cashfreeRequest(input, { config, fetchImpl: answerFetch as typeof fetch }),
    env: ENV,
    read: run,
    send: run,
    tokenFor: async () => "verified-jwt",
  });
  return { deps, saved, sent };
}

function request(body?: JsonObject, headers: Record<string, string> = {}) {
  return new Request("https://citius.test/api/portal/payment-links", {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", origin: "https://citius.test", ...headers },
    method: "POST",
  });
}

async function outcome(response: Promise<Response>) {
  const settled = await response;
  expect(settled.headers.get("Cache-Control")).toBe("no-store");
  const body: {
    error?: string;
    finding?: string;
    id?: string;
    message?: string;
    newRequest?: boolean;
    status?: string;
    url?: string;
  } = await settled.json();
  return { body, status: settled.status };
}
const names = (saved: [string, Row][]) => saved.map(([name]) => name);
const NOT_FOUND: Answer = { body: { code: "link_not_found", message: "x" }, status: 404 };

/** Runs `work` and gives every line written to the server log meanwhile. */
async function logged<T>(work: () => Promise<T>) {
  const log = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const result = await work();
    return { lines: log.mock.calls.map((line) => line.join(" ")), result };
  } finally {
    log.mockRestore();
  }
}
/** A failed write whose message repeats what was typed, as a validation error can. */
class WriteError extends Error {
  constructor() {
    super(`could not write ${PHONE} ${EMAIL}`);
    this.name = "WriteError";
  }
}

describe("creating a link", () => {
  test("asks Cashfree once, with the stored id and key, and answers with the address", async () => {
    const { deps, saved, sent } = setup([{ body: cashfreeLink(), status: 200 }]);
    expect(await outcome(handleCreatePaymentLink(request(FORM), deps))).toEqual({
      body: { id: "link-row-1", status: "active", url: LINK_URL },
      status: 200,
    });
    expect(sent).toEqual([
      {
        body: {
          customer_details: {
            customer_email: EMAIL,
            customer_name: "Synthetic Customer",
            customer_phone: PHONE,
          },
          link_amount: 250.75,
          link_auto_reminders: false,
          link_currency: "INR",
          link_expiry_time: "2026-12-29T06:00:00.000Z",
          link_id: "cit_one",
          link_meta: { notify_url: "https://citius.test/api/webhooks/cashfree" },
          link_notify: { send_email: false, send_sms: true },
          link_partial_payments: false,
          link_purpose: "Deposit",
        },
        key: PREPARED.idempotencyKey,
        method: "POST",
        url: "https://sandbox.cashfree.com/pg/links",
      },
    ]);
    const { amount: _amount, ...kept } = FORM;
    expect(saved).toEqual([
      ["prepare", { ...kept, amountMinor: 25_075 }],
      ["recordCreated", { id: "link-row-1", url: LINK_URL }],
    ]);
  });

  test("a link that is already made is given back without asking Cashfree", async () => {
    const { deps, sent } = setup([], { prepare: { ...PREPARED, status: "active", url: LINK_URL } });
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect([status, body]).toEqual([200, { id: "link-row-1", status: "active", url: LINK_URL }]);
    expect(sent).toEqual([]);
  });

  test("after no answer it looks for the link by our id instead of asking for another", async () => {
    const { deps, saved, sent } = setup(["timeout", { body: cashfreeLink(), status: 200 }]);
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect([status, body]).toEqual([200, { id: "link-row-1", status: "active", url: LINK_URL }]);
    expect(sent.map(({ method, url }) => `${method} ${url.split("/pg")[1]}`)).toEqual([
      "POST /links",
      "GET /links/cit_one",
    ]);
    expect(names(saved)).toEqual(["prepare", "recordCreated"]);
  });

  test.each<[string, Answer[]]>([
    ["nothing at all", ["timeout", "timeout"]],
    ["a server error, then that it has no such link", [{ status: 502 }, NOT_FOUND]],
    ["something unreadable", [{ body: "", status: 200 }, { status: 500 }]],
    [
      "another link's details",
      [
        { body: cashfreeLink({ link_id: "cit_two" }), status: 200 },
        { body: cashfreeLink({ link_amount: 1 }), status: 200 },
      ],
    ],
    [
      "an address that is not https",
      [{ body: cashfreeLink({ link_url: "javascript:alert(1)" }), status: 200 }, "timeout"],
    ],
  ])("keeps the link as being created when Cashfree answers %s", async (_name, answers) => {
    const { deps, saved } = setup(answers);
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect(status).toBe(502);
    expect(body.error).toContain("Check status");
    expect(body.newRequest).toBeUndefined();
    expect(names(saved)).toEqual(["prepare"]);
  });

  test.each([
    [400, 400, "Check the phone, email and amount"],
    [422, 400, "Check the phone, email and amount"],
    [401, 503, "account settings"],
  ])("a %i from Cashfree is written down and told in plain words", async (from, to, words) => {
    const { deps, saved } = setup([{ body: { code: "x", message: `bad ${PHONE}` }, status: from }]);
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect(status).toBe(to);
    expect(body.error).toContain(words);
    expect(body.error).not.toContain(PHONE);
    // The link is `failed` now, so this request can never make one.
    expect(body.newRequest).toBe(true);
    expect(saved.slice(1)).toEqual([
      ["recordCreateFailed", { id: "link-row-1", reason: "refused" }],
    ]);
  });

  test("a busy Cashfree leaves the request as it was, to be sent again", async () => {
    const { deps, saved } = setup([{ status: 429 }, NOT_FOUND]);
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect(status).toBe(503);
    expect(body.error).toContain("Wait a minute, then press the button again");
    expect(body.newRequest).toBeUndefined();
    // Written down as a try that made nothing, so a later refusal can be believed.
    expect(saved.slice(1)).toEqual([["recordCreateFailed", { id: "link-row-1", reason: "busy" }]]);
    // A repeat may be the one that is held off, with the first request's link already made.
    const repeat = setup([{ status: 429 }, { body: cashfreeLink(), status: 200 }]);
    expect((await outcome(handleCreatePaymentLink(request(FORM), repeat.deps))).status).toBe(200);
  });

  test.each<[string, Answer[], Convex]>([
    ["made the link", [{ body: cashfreeLink(), status: 200 }], { recordCreated: new WriteError() }],
    ["refused the details", [{ status: 400 }], { recordCreateFailed: new WriteError() }],
  ])(
    "when Cashfree %s and that is not saved, staff hear the link may exist",
    async (_name, answers, convex) => {
      const { deps } = setup(answers, convex);
      const { lines, result } = await logged(() =>
        outcome(handleCreatePaymentLink(request(FORM), deps))
      );
      expect(result.status).toBe(502);
      expect(result.body.error).toContain("Cashfree may have made and sent this link");
      expect(result.body.error).toContain("Check status");
      expect(result.body.newRequest).toBeUndefined();
      expect(lines).toEqual(["Payment link create not saved for cit_one: WriteError"]);
    }
  );

  test("a refused repeat finds the link the first request made", async () => {
    const { deps } = setup([{ status: 409 }, { body: cashfreeLink(), status: 200 }]);
    expect((await outcome(handleCreatePaymentLink(request(FORM), deps))).status).toBe(200);
    const again = setup([{ status: 422 }, { body: cashfreeLink(), status: 200 }], {
      recordCreateFailed: { status: "creating" },
    });
    expect((await outcome(handleCreatePaymentLink(request(FORM), again.deps))).status).toBe(200);
  });

  /** Convex does not believe a refusal alone here: an earlier try may have made the link. */
  const repeat = (answers: Answer[], final = "failed") => {
    const world = setup(answers, {
      recordCreateFailed: ({ reason }) => ({
        status: reason === "refused_and_not_found" ? final : "creating",
      }),
    });
    return { ...world, result: outcome(handleCreatePaymentLink(request(FORM), world.deps)) };
  };

  test("a refused repeat is final once Cashfree says that it has no link", async () => {
    const { result, saved, sent } = repeat([{ status: 400 }, NOT_FOUND]);
    const { body, status } = await result;
    expect([status, body.newRequest]).toEqual([400, true]);
    expect(body.error).toContain("Cashfree did not accept these details, so no link was made");
    expect(saved.slice(1).map(([, { reason }]) => reason)).toEqual([
      "refused",
      "refused_and_not_found",
    ]);
    expect(sent.map(({ method }) => method)).toEqual(["POST", "GET"]);
  });

  test.each<[number, Answer, number, string]>([
    [400, "timeout", 502, "Cashfree did not accept these details, but an earlier try may have"],
    [401, { status: 401 }, 503, "did not accept this site's account settings. Tell an Admin"],
  ])(
    "a repeat refused with %i while nobody can say if there is a link tells both",
    async (refused, looked, expected, words) => {
      const { result, saved } = repeat([{ status: refused }, looked]);
      const { body, status } = await result;
      expect(status).toBe(expected);
      expect(body.error).toContain(words);
      expect(body.error).toContain("ress Check status on it below");
      expect(body.newRequest).toBeUndefined();
      expect(names(saved)).toEqual(["prepare", "recordCreateFailed"]);
    }
  );

  test("a refusal does not hide a link that turned out to be there", async () => {
    const { body, status } = await repeat([{ status: 400 }, NOT_FOUND], "active").result;
    expect(status).toBe(502);
    expect(body.newRequest).toBeUndefined();
  });

  test("a link that failed is not sent again", async () => {
    const { deps, sent } = setup([], { prepare: { ...PREPARED, status: "failed" } });
    const { body, status } = await outcome(handleCreatePaymentLink(request(FORM), deps));
    expect([status, body.newRequest]).toEqual([409, true]);
    expect(sent).toEqual([]);
  });

  test("the customer's phone and email are never logged", async () => {
    const logs = (["error", "warn", "log", "info"] as const).map((level) =>
      spyOn(console, level).mockImplementation(() => undefined)
    );
    const { deps } = setup(["timeout", "timeout"]);
    await handleCreatePaymentLink(request(FORM), deps);
    const written = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const log of logs) {
      log.mockRestore();
    }
    expect(written).not.toContain("9876543210");
    expect(written).not.toContain(EMAIL);
  });
});

describe("before anything is asked of Cashfree", () => {
  test("another site is refused", async () => {
    const env = fromPartial<Record<string, string | undefined>>(process.env);
    const { BETTER_AUTH_URL, NODE_ENV, SITE_URL } = env;
    Object.assign(env, {
      BETTER_AUTH_URL: "https://citius.test",
      NODE_ENV: "production",
      SITE_URL: "https://citius.test",
    });
    const { deps, saved, sent } = setup([]);
    const foreign = request(FORM, { origin: "https://elsewhere.test" });
    const { status } = await outcome(handleCreatePaymentLink(foreign, deps));
    for (const [key, value] of Object.entries({ BETTER_AUTH_URL, NODE_ENV, SITE_URL })) {
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
    }
    expect(status).toBe(403);
    expect([saved, sent]).toEqual([[], []]);
  });

  test.each<[string, number, PaymentLinkDeps, Request]>([
    ["no sign-in", 401, { tokenFor: async () => null }, request(FORM)],
    ["no keys", 503, { env: { ...ENV, CASHFREE_CLIENT_SECRET: "" } }, request(FORM)],
    ["no server secret", 503, { env: { ...ENV, PAYMENT_MUTATION_SECRET: "" } }, request(FORM)],
    [
      "an address Cashfree cannot notify",
      503,
      { env: { ...ENV, SITE_URL: "http://localhost:3000" } },
      request(FORM),
    ],
    ["an amount in words", 400, {}, request({ ...FORM, amount: "250" })],
    ["three decimals", 400, {}, request({ ...FORM, amount: 1.005 })],
    ["a missing choice", 400, {}, request({ ...FORM, sendSms: undefined })],
    ["too long a body", 400, {}, request({ ...FORM, purpose: "x".repeat(9000) })],
  ])("%s is refused", async (_name, expected, extra, sentRequest) => {
    const { deps, saved, sent } = setup([]);
    const { body, status } = await outcome(
      handleCreatePaymentLink(sentRequest, { ...deps, ...extra })
    );
    expect(status).toBe(expected);
    expect(body.error).toBeTruthy();
    expect([saved, sent]).toEqual([[], []]);
  });

  const refusedBy = (extra: JsonObject = {}) =>
    new ConvexError({
      kind: "payment_link_refused",
      message: "Ask for less",
      status: 409,
      ...extra,
    });

  test.each<[Error, number, string, true | undefined, string[]]>([
    [refusedBy(), 409, "Ask for less", undefined, []],
    [refusedBy({ newRequest: true }), 409, "Ask for less", true, []],
    [new ConvexError("FORBIDDEN"), 403, "You do not have access", undefined, []],
    [
      new ConvexError("Invalid payment mutation secret"),
      503,
      "unavailable right now",
      undefined,
      ["Payment link create failed: ConvexError"],
    ],
    [
      new Error(`crash with ${PHONE}`),
      503,
      "unavailable right now",
      undefined,
      ["Payment link create failed: Error"],
    ],
  ])(
    "Convex's refusal %# is told without its inner details",
    async (error, expected, words, newRequest, log) => {
      const { deps, sent } = setup([], { prepare: error });
      const { lines, result } = await logged(() =>
        outcome(handleCreatePaymentLink(request(FORM), deps))
      );
      const { body, status } = result;
      expect(lines).toEqual(log);
      expect(body.newRequest).toBe(newRequest);
      expect(status).toBe(expected);
      expect(body.error).toContain(words);
      expect(body.error).not.toContain(PHONE);
      expect(sent).toEqual([]);
    }
  );
});

describe("checking a link", () => {
  const check = (answers: Answer[], stored: Row, convex: Convex = {}) => {
    const world = setup(answers, { getForStaffAction: { ...STORED, ...stored }, ...convex });
    return {
      ...world,
      result: outcome(handleCheckPaymentLink(request(), "link-row-1", world.deps)),
    };
  };

  test("settles a link whose create request broke off", async () => {
    const { result, saved } = check([{ body: cashfreeLink(), status: 200 }], {
      status: "creating",
    });
    expect(await result).toEqual({ body: { status: "active" }, status: 200 });
    expect(names(saved)).toEqual(["getForStaffAction", "recordCreated"]);
  });

  test("says when Cashfree never made it, and when it is too early to tell", async () => {
    const gone = check([NOT_FOUND], { status: "creating" });
    expect((await gone.result).body).toEqual({
      message: "Cashfree never made this link. You can make a new one.",
      status: "failed",
    });
    const early = check(
      [NOT_FOUND],
      { status: "creating" },
      {
        recordCreateFailed: { status: "creating" },
      }
    );
    expect((await early.result).body).toEqual({
      message: "Cashfree has no such link yet. Check again in two minutes.",
      status: "creating",
    });
  });

  test("records an expired link, and never money", async () => {
    const expired = check([{ body: cashfreeLink({ link_status: "EXPIRED" }), status: 200 }], {
      status: "active",
    });
    expect((await expired.result).body).toEqual({ status: "expired" });

    const paid = check(
      [{ body: cashfreeLink({ link_amount_paid: "250.75", link_status: "PAID" }), status: 200 }],
      { status: "active" }
    );
    const { body } = await paid.result;
    expect([body.status, body.finding]).toEqual(["active", "paid"]);
    expect(body.message).toContain("INR 250.75 was paid on this link, but INR 0 is recorded here");
    expect(names(paid.saved)).toEqual(["getForStaffAction", "recordCreated"]);

    const known = check(
      [{ body: cashfreeLink({ link_amount_paid: 250.75, link_status: "PAID" }), status: 200 }],
      { paidMinor: 25_075, status: "paid" },
      { recordCreated: { status: "paid" } }
    );
    expect((await known.result).body).toEqual({ status: "paid" });
  });

  test("changes nothing when Cashfree does not answer", async () => {
    const unanswered = check(["timeout"], { status: "active" });
    expect((await unanswered.result).status).toBe(502);
    expect(names(unanswered.saved)).toEqual(["getForStaffAction"]);
  });

  test("an open link Cashfree does not know stays until it expires, and is then closed", async () => {
    const notFound = (answered: string) =>
      check([NOT_FOUND], { status: "active" }, { recordCreateFailed: { status: answered } });
    const early = notFound("active");
    const { body, status } = await early.result;
    expect([status, body.status, body.finding]).toEqual([200, "active", "unknown"]);
    expect(body.message).toContain("do not send it again");
    expect(body.message).toContain("Press Check status again after it expires");
    expect(early.saved[1]).toEqual([
      "recordCreateFailed",
      { id: "link-row-1", reason: "not_found" },
    ]);
    const over = (await notFound("expired").result).body;
    expect([over.status, over.finding]).toEqual(["expired", undefined]);
    expect(over.message).toContain("You can make a new one");
  });

  test("a link past its time that Cashfree still has open is to be cancelled", async () => {
    const open = check([{ body: cashfreeLink(), status: 200 }], {
      expiresAt: OVER,
      status: "active",
    });
    expect((await open.result).body.message).toContain("Press Cancel link on it");
    const paid = check([{ body: cashfreeLink({ link_amount_paid: 250.75 }), status: 200 }], {
      expiresAt: OVER,
      status: "active",
    });
    expect((await paid.result).body.message).toContain("Do not add the payment yourself");
  });

  test.each<[string, Answer, Convex]>([
    ["a link it has", { body: cashfreeLink(), status: 200 }, { recordCreated: new WriteError() }],
    ["no link", NOT_FOUND, { recordCreateFailed: new WriteError() }],
  ])(
    "when Cashfree answers with %s and that is not saved, staff are told to check again",
    async (_name, answer, convex) => {
      const { lines, result } = await logged(
        async () => await check([answer], { status: "creating" }, convex).result
      );
      expect(result.status).toBe(502);
      expect(result.body.error).toContain("could not be saved here. Press Check status again");
      expect(lines).toEqual(["Payment link check not saved for cit_one: WriteError"]);
    }
  );
});

describe("cancelling a link", () => {
  const cancel = (answers: Answer[], status: string, convex: Convex = {}) => {
    const world = setup(answers, { getForStaffAction: { ...STORED, status }, ...convex });
    return {
      ...world,
      result: outcome(handleCancelPaymentLink(request(), "link-row-1", world.deps)),
    };
  };
  const cancelled = { body: cashfreeLink({ link_status: "CANCELLED" }), status: 200 };

  test("cancels at Cashfree first, then here in the staff member's name", async () => {
    const { result, saved, sent } = cancel([cancelled], "active");
    expect(await result).toEqual({ body: { status: "cancelled" }, status: 200 });
    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "https://sandbox.cashfree.com/pg/links/cit_one/cancel",
    });
    expect(saved[1]).toEqual([
      "recordStatus",
      { byStaff: true, id: "link-row-1", status: "cancelled" },
    ]);
  });

  test.each<[string, Answer[], Convex]>([
    ["cancelled it", [cancelled], { recordStatus: new WriteError() }],
    ["had already closed it", [{ status: 400 }, cancelled], { recordStatus: new WriteError() }],
  ])(
    "when Cashfree %s and that is not saved, staff hear it may be cancelled",
    async (_name, answers, convex) => {
      const { lines, result } = await logged(
        async () => await cancel(answers, "active", convex).result
      );
      expect(result.status).toBe(502);
      expect(result.body.error).toContain("may already be cancelled at Cashfree");
      expect(result.body.error).toContain("Press Cancel link again");
      expect(lines).toEqual(["Payment link cancel not saved for cit_one: WriteError"]);
    }
  );

  test("a link Cashfree does not know is not said to be cancelled", async () => {
    const { result, saved } = cancel([NOT_FOUND, NOT_FOUND], "active");
    const { body, status } = await result;
    expect(status).toBe(409);
    expect(body.error).toContain("Press Check status again after it expires");
    expect(names(saved)).toEqual(["getForStaffAction"]);
  });

  test("a link that is already cancelled is not sent to Cashfree, only written down", async () => {
    const { result, saved } = cancel([], "cancelled");
    expect(await result).toEqual({ body: { status: "cancelled" }, status: 200 });
    expect(saved.slice(1)).toEqual([
      ["recordStatus", { byStaff: true, id: "link-row-1", status: "cancelled" }],
    ]);
  });

  test("a cancelling whose answer was lost is still the staff member's", async () => {
    const { result, saved } = cancel(["timeout", cancelled], "active");
    expect(await result).toEqual({ body: { status: "cancelled" }, status: 200 });
    expect(saved.at(-1)).toEqual([
      "recordStatus",
      { byStaff: true, id: "link-row-1", status: "cancelled" },
    ]);
  });

  test.each(["creating", "paid", "part_refunded", "refunded", "expired", "failed"])(
    "a link that is %s is left alone",
    async (status) => {
      const { result, saved } = cancel([], status);
      expect((await result).status).toBe(409);
      expect(names(saved)).toEqual(["getForStaffAction"]);
    }
  );

  test("when Cashfree refuses, the link's real state decides the answer", async () => {
    const refused: Answer = { status: 400 };
    const expired = cancel(
      [refused, { body: cashfreeLink({ link_status: "EXPIRED" }), status: 200 }],
      "active"
    );
    expect(await expired.result).toEqual({ body: { status: "expired" }, status: 200 });

    const paid = cancel(
      [
        refused,
        { body: cashfreeLink({ link_amount_paid: 250.75, link_status: "PAID" }), status: 200 },
      ],
      "active"
    );
    const answer = await paid.result;
    expect(answer.status).toBe(409);
    expect(answer.body.error).toContain("has been paid");

    const silent = cancel(["timeout", "timeout"], "active");
    expect((await silent.result).status).toBe(502);
    expect(names(silent.saved)).toEqual(["getForStaffAction"]);
  });
});
