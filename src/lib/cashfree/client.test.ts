import { describe, expect, test } from "bun:test";
import { inspect } from "node:util";
import {
  type CashfreeConfig,
  CashfreeNotConfiguredError,
  CashfreeRequestError,
  cashfreeRequest,
  readCashfreeConfig,
} from "./client";

const config: CashfreeConfig = {
  clientId: "fake-client-id",
  clientSecret: "fake-client-secret",
  environment: "sandbox",
};

const settings = (overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: "fake-client-secret",
  CASHFREE_ENVIRONMENT: "sandbox",
  NODE_ENV: "test",
  ...overrides,
});

/** A fetch that records each call and answers with what the test gives it. */
function fakeFetch(answer: (init: RequestInit) => Promise<Response> | Response) {
  const calls: { init: RequestInit; url: string }[] = [];
  const fetchImpl = Object.assign(
    async (url: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ init, url: String(url) });
      return await answer(init);
    },
    { preconnect: () => undefined }
  );
  return { calls, fetchImpl };
}

async function failureOf(run: Promise<unknown>) {
  try {
    await run;
  } catch (cause) {
    if (cause instanceof CashfreeRequestError) {
      return cause;
    }
    throw cause;
  }
  throw new Error("The request was expected to fail");
}

describe("settings", () => {
  test("are read together", () => {
    expect(readCashfreeConfig(settings())).toEqual(config);
    expect(readCashfreeConfig(settings({ CASHFREE_ENVIRONMENT: "production" }))?.environment).toBe(
      "production"
    );
  });

  test("lose the line break or spaces they were pasted with", () => {
    expect(
      readCashfreeConfig(
        settings({
          CASHFREE_CLIENT_ID: " fake-client-id ",
          CASHFREE_CLIENT_SECRET: "fake-client-secret\n",
        })
      )
    ).toEqual(config);
  });

  test.each([
    { CASHFREE_CLIENT_ID: undefined },
    { CASHFREE_CLIENT_ID: "  " },
    { CASHFREE_CLIENT_SECRET: "" },
    { CASHFREE_ENVIRONMENT: undefined },
    { CASHFREE_ENVIRONMENT: "Production" },
    { CASHFREE_ENVIRONMENT: "prod" },
    { CASHFREE_ENVIRONMENT: " sandbox" },
  ])("are not configured with %p", (overrides) => {
    expect(readCashfreeConfig(settings(overrides))).toBeNull();
  });
});

describe("cashfreeRequest", () => {
  test("sends the documented headers and body to the chosen environment", async () => {
    const { calls, fetchImpl } = fakeFetch(() => Response.json({ order_id: "cit_bk_1" }));
    const reply = await cashfreeRequest(
      {
        body: { order_amount: 200.12 },
        idempotencyKey: "3c0f8a52-0000-4000-8000-000000000000",
        method: "POST",
        path: "/orders",
      },
      { config, fetchImpl }
    );
    expect(reply).toEqual({ order_id: "cit_bk_1" });
    expect(calls[0]?.url).toBe("https://sandbox.cashfree.com/pg/orders");
    expect(calls[0]?.init).toMatchObject({
      body: '{"order_amount":200.12}',
      method: "POST",
      redirect: "error",
    });
    expect(Object.fromEntries(new Headers(calls[0]?.init.headers))).toEqual({
      accept: "application/json",
      "content-type": "application/json",
      "x-api-version": "2026-01-01",
      "x-client-id": "fake-client-id",
      "x-client-secret": "fake-client-secret",
      "x-idempotency-key": "3c0f8a52-0000-4000-8000-000000000000",
    });

    await cashfreeRequest(
      { method: "GET", path: "/orders/cit_bk_1" },
      { config: { ...config, environment: "production" }, fetchImpl }
    );
    expect(calls[1]?.url).toBe("https://api.cashfree.com/pg/orders/cit_bk_1");
    expect(calls[1]?.init.body).toBeUndefined();
  });

  test.each([
    { method: "POST" as const, status: 400, uncertain: false },
    { method: "POST" as const, status: 401, uncertain: false },
    { method: "POST" as const, status: 409, uncertain: false },
    { method: "POST" as const, status: 422, uncertain: false },
    { method: "POST" as const, status: 429, uncertain: false },
    { method: "POST" as const, status: 500, uncertain: true },
    { method: "POST" as const, status: 502, uncertain: true },
    { method: "GET" as const, status: 502, uncertain: false },
  ])("$method answered $status: uncertain $uncertain", async ({ method, status, uncertain }) => {
    const { fetchImpl } = fakeFetch(() =>
      Response.json({ code: "order_error", message: "x", type: "api_error" }, { status })
    );
    const failure = await failureOf(
      cashfreeRequest({ method, path: "/orders" }, { config, fetchImpl })
    );
    expect(failure).toMatchObject({ code: "order_error", status, uncertain });
  });

  test("a lost connection, a timeout and an unreadable reply are uncertain", async () => {
    const lost = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect(
      await failureOf(cashfreeRequest({ method: "POST", path: "/links" }, { config, ...lost }))
    ).toMatchObject({ code: "network", status: undefined, uncertain: true });

    const silent = fakeFetch(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        })
    );
    expect(
      await failureOf(
        cashfreeRequest({ method: "POST", path: "/links" }, { config, ...silent, timeoutMs: 5 })
      )
    ).toMatchObject({ code: "timeout", status: undefined, uncertain: true });

    const garbled = fakeFetch(() => new Response("<html>ok</html>"));
    expect(
      await failureOf(cashfreeRequest({ method: "POST", path: "/links" }, { config, ...garbled }))
    ).toMatchObject({ code: "unreadable_reply", status: 200, uncertain: true });
  });

  test("a failure never repeats the keys, the provider's message or customer data", async () => {
    const leaks = ["fake-client-secret", "fake-client-id", "+919999900001", "aria@example.invalid"];
    const body = { customer_phone: "+919999900001" };
    const failures = await Promise.all(
      [
        fakeFetch(() =>
          Response.json(
            { code: "bad aria@example.invalid", message: "customer_phone +919999900001 invalid" },
            { status: 400 }
          )
        ),
        fakeFetch(() => Promise.reject(new TypeError(`bad header ${leaks.join(" ")}`))),
      ].map(({ fetchImpl }) =>
        failureOf(cashfreeRequest({ body, method: "POST", path: "/orders" }, { config, fetchImpl }))
      )
    );
    for (const failure of failures) {
      const seen = `${inspect(failure)} ${JSON.stringify(failure)}`;
      expect(leaks.filter((leak) => seen.includes(leak))).toEqual([]);
    }
  });

  test("without settings nothing is sent", async () => {
    const { calls, fetchImpl } = fakeFetch(() => Response.json({}));
    const saved = process.env.CASHFREE_ENVIRONMENT;
    delete process.env.CASHFREE_ENVIRONMENT;
    try {
      await expect(
        cashfreeRequest({ method: "GET", path: "/orders/x" }, { fetchImpl })
      ).rejects.toBeInstanceOf(CashfreeNotConfiguredError);
    } finally {
      if (saved !== undefined) {
        process.env.CASHFREE_ENVIRONMENT = saved;
      }
    }
    expect(calls).toEqual([]);
  });
});
